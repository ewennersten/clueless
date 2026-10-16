//! Fractional index keys for ordering.
//!
//! A port of the `fractional-indexing` algorithm by rocicorp (CC0), used with the
//! base-62 digit set. Keys compare correctly as plain byte strings, which matches
//! SQLite's default BINARY collation, so `ORDER BY position` just works and moving an
//! item only rewrites that item's key.

use serde::Deserialize;
use ts_rs::TS;

use crate::error::{CoreError, Result};

const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ZERO: u8 = b'0';
const SMALLEST_INTEGER: &str = "A00000000000000000000000000";

fn digit_index(c: u8) -> Result<usize> {
    DIGITS
        .iter()
        .position(|&d| d == c)
        .ok_or_else(|| invalid_key(format!("invalid digit {:?}", c as char)))
}

fn invalid_key(message: String) -> CoreError {
    CoreError::invalid("invalid_order_key", message)
}

/// Midpoint between fractional parts `a` and `b` (`b == None` means "no upper bound").
fn midpoint(a: &[u8], b: Option<&[u8]>) -> Result<Vec<u8>> {
    if let Some(b) = b {
        if a >= b {
            return Err(invalid_key("midpoint: a must be < b".into()));
        }
    }
    if a.last() == Some(&ZERO) || b.and_then(|b| b.last()) == Some(&ZERO) {
        return Err(invalid_key("midpoint: trailing zero".into()));
    }
    if let Some(b) = b {
        // Length of the common prefix, treating `a` as padded with zeros.
        let mut n = 0;
        while n < b.len() && *a.get(n).unwrap_or(&ZERO) == b[n] {
            n += 1;
        }
        if n > 0 {
            let rest_a = if n < a.len() { &a[n..] } else { &[][..] };
            let mut out = b[..n].to_vec();
            out.extend(midpoint(rest_a, Some(&b[n..]))?);
            return Ok(out);
        }
    }
    let digit_a = match a.first() {
        Some(&c) => digit_index(c)?,
        None => 0,
    };
    let digit_b = match b {
        Some(b) => digit_index(b[0])?,
        None => DIGITS.len(),
    };
    if digit_b - digit_a > 1 {
        let mid = (digit_a + digit_b).div_ceil(2); // round half up, like Math.round
        Ok(vec![DIGITS[mid]])
    } else if let Some(b) = b.filter(|b| b.len() > 1) {
        Ok(vec![b[0]])
    } else {
        let rest_a = if a.len() > 1 { &a[1..] } else { &[][..] };
        let mut out = vec![DIGITS[digit_a]];
        out.extend(midpoint(rest_a, None)?);
        Ok(out)
    }
}

fn integer_length(head: u8) -> Result<usize> {
    match head {
        b'a'..=b'z' => Ok((head - b'a') as usize + 2),
        b'A'..=b'Z' => Ok((b'Z' - head) as usize + 2),
        _ => Err(invalid_key(format!(
            "invalid order key head {:?}",
            head as char
        ))),
    }
}

fn integer_part(key: &[u8]) -> Result<&[u8]> {
    let len = integer_length(*key.first().ok_or_else(|| invalid_key("empty key".into()))?)?;
    if len > key.len() {
        return Err(invalid_key("order key too short".into()));
    }
    Ok(&key[..len])
}

fn validate_key(key: &[u8]) -> Result<()> {
    if key == SMALLEST_INTEGER.as_bytes() {
        return Err(invalid_key("order key is the smallest integer".into()));
    }
    let int = integer_part(key)?;
    let frac = &key[int.len()..];
    if frac.last() == Some(&ZERO) {
        return Err(invalid_key("order key has a trailing zero".into()));
    }
    for &c in key {
        digit_index(c)?;
    }
    Ok(())
}

fn increment_integer(x: &[u8]) -> Result<Option<Vec<u8>>> {
    let head = x[0];
    let mut digs = x[1..].to_vec();
    let mut carry = true;
    for d in digs.iter_mut().rev() {
        if !carry {
            break;
        }
        let next = digit_index(*d)? + 1;
        if next == DIGITS.len() {
            *d = ZERO;
        } else {
            *d = DIGITS[next];
            carry = false;
        }
    }
    if !carry {
        let mut out = vec![head];
        out.extend(digs);
        return Ok(Some(out));
    }
    if head == b'Z' {
        return Ok(Some(vec![b'a', ZERO]));
    }
    if head == b'z' {
        return Ok(None);
    }
    let h = head + 1;
    if h > b'a' {
        digs.push(ZERO);
    } else {
        digs.pop();
    }
    let mut out = vec![h];
    out.extend(digs);
    Ok(Some(out))
}

fn decrement_integer(x: &[u8]) -> Result<Option<Vec<u8>>> {
    let head = x[0];
    let max_digit = *DIGITS.last().expect("non-empty digit set");
    let mut digs = x[1..].to_vec();
    let mut borrow = true;
    for d in digs.iter_mut().rev() {
        if !borrow {
            break;
        }
        let idx = digit_index(*d)?;
        if idx == 0 {
            *d = max_digit;
        } else {
            *d = DIGITS[idx - 1];
            borrow = false;
        }
    }
    if !borrow {
        let mut out = vec![head];
        out.extend(digs);
        return Ok(Some(out));
    }
    if head == b'a' {
        return Ok(Some(vec![b'Z', max_digit]));
    }
    if head == b'A' {
        return Ok(None);
    }
    let h = head - 1;
    if h < b'Z' {
        digs.push(max_digit);
    } else {
        digs.pop();
    }
    let mut out = vec![h];
    out.extend(digs);
    Ok(Some(out))
}

/// A key strictly between `a` and `b`. `None` means unbounded on that side.
pub fn key_between(a: Option<&str>, b: Option<&str>) -> Result<String> {
    let a = a.map(str::as_bytes);
    let b = b.map(str::as_bytes);
    if let Some(a) = a {
        validate_key(a)?;
    }
    if let Some(b) = b {
        validate_key(b)?;
    }
    if let (Some(a), Some(b)) = (a, b) {
        if a >= b {
            return Err(invalid_key("key_between: a must be < b".into()));
        }
    }

    let key = match (a, b) {
        (None, None) => b"a0".to_vec(),
        (None, Some(b)) => {
            let ib = integer_part(b)?;
            let fb = &b[ib.len()..];
            if ib == SMALLEST_INTEGER.as_bytes() {
                let mut out = ib.to_vec();
                out.extend(midpoint(&[], Some(fb))?);
                out
            } else if ib < b {
                ib.to_vec()
            } else {
                decrement_integer(ib)?
                    .ok_or_else(|| invalid_key("cannot decrement any more".into()))?
            }
        }
        (Some(a), None) => {
            let ia = integer_part(a)?;
            let fa = &a[ia.len()..];
            match increment_integer(ia)? {
                Some(i) => i,
                None => {
                    let mut out = ia.to_vec();
                    out.extend(midpoint(fa, None)?);
                    out
                }
            }
        }
        (Some(a), Some(b)) => {
            let ia = integer_part(a)?;
            let fa = &a[ia.len()..];
            let ib = integer_part(b)?;
            let fb = &b[ib.len()..];
            if ia == ib {
                let mut out = ia.to_vec();
                out.extend(midpoint(fa, Some(fb))?);
                out
            } else {
                let i = increment_integer(ia)?
                    .ok_or_else(|| invalid_key("cannot increment any more".into()))?;
                if i.as_slice() < b {
                    i
                } else {
                    let mut out = ia.to_vec();
                    out.extend(midpoint(fa, None)?);
                    out
                }
            }
        }
    };
    Ok(String::from_utf8(key).expect("digits are ASCII"))
}

/// Where to put an item among its siblings.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, TS)]
#[serde(tag = "kind", content = "id", rename_all = "snake_case")]
#[ts(export)]
pub enum Placement {
    /// Before every sibling.
    Start,
    /// After every sibling.
    #[default]
    End,
    /// Directly before the sibling with this id.
    Before(String),
    /// Directly after the sibling with this id.
    After(String),
}

/// Compute the key for `moving_id` given its siblings `(id, key)` sorted by key.
///
/// The moving item itself is ignored if it appears among the siblings, so the same
/// function serves both inserts and moves.
pub fn place(
    siblings: &[(String, String)],
    placement: &Placement,
    moving_id: &str,
) -> Result<String> {
    let others: Vec<&(String, String)> =
        siblings.iter().filter(|(id, _)| id != moving_id).collect();
    let index_of = |target: &str| {
        others
            .iter()
            .position(|(id, _)| id == target)
            .ok_or_else(|| CoreError::not_found("sibling", target))
    };
    let (prev, next) = match placement {
        Placement::Start => (None, others.first().map(|(_, k)| k.as_str())),
        Placement::End => (others.last().map(|(_, k)| k.as_str()), None),
        Placement::Before(target) => {
            let i = index_of(target)?;
            (
                i.checked_sub(1).map(|p| others[p].1.as_str()),
                Some(others[i].1.as_str()),
            )
        }
        Placement::After(target) => {
            let i = index_of(target)?;
            (
                Some(others[i].1.as_str()),
                others.get(i + 1).map(|(_, k)| k.as_str()),
            )
        }
    };
    key_between(prev, next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn matches_reference_vectors() {
        // Vectors from the reference implementation's test suite.
        assert_eq!(key_between(None, None).unwrap(), "a0");
        assert_eq!(key_between(None, Some("a0")).unwrap(), "Zz");
        assert_eq!(key_between(Some("a0"), None).unwrap(), "a1");
        assert_eq!(key_between(Some("a0"), Some("a1")).unwrap(), "a0V");
        assert_eq!(key_between(Some("a1"), Some("a2")).unwrap(), "a1V");
        assert_eq!(key_between(Some("a0V"), Some("a1")).unwrap(), "a0l");
        assert_eq!(key_between(Some("Zz"), Some("a0")).unwrap(), "ZzV");
        assert_eq!(key_between(Some("Zz"), Some("a1")).unwrap(), "a0");
        assert_eq!(key_between(None, Some("Y00")).unwrap(), "Xzzz");
        assert_eq!(key_between(Some("bzz"), None).unwrap(), "c000");
        assert_eq!(key_between(Some("a0"), Some("a0V")).unwrap(), "a0G");
        assert_eq!(key_between(Some("a0"), Some("a0G")).unwrap(), "a08");
        assert_eq!(key_between(Some("b125"), Some("b129")).unwrap(), "b127");
        assert_eq!(key_between(Some("a0"), Some("a1V")).unwrap(), "a1");
        assert_eq!(key_between(Some("Zz"), Some("a01")).unwrap(), "a0");
        assert_eq!(key_between(None, Some("a0V")).unwrap(), "a0");
        assert_eq!(key_between(None, Some("b999")).unwrap(), "b99");
        assert_eq!(
            key_between(Some("zzzzzzzzzzzzzzzzzzzzzzzzzzy"), None).unwrap(),
            "zzzzzzzzzzzzzzzzzzzzzzzzzzz"
        );
        assert_eq!(
            key_between(Some("zzzzzzzzzzzzzzzzzzzzzzzzzzz"), None).unwrap(),
            "zzzzzzzzzzzzzzzzzzzzzzzzzzzV"
        );
    }

    #[test]
    fn smallest_integer_is_27_chars() {
        assert_eq!(SMALLEST_INTEGER.len(), integer_length(b'A').unwrap());
    }

    #[test]
    fn rejects_invalid_input() {
        assert!(key_between(None, Some("A00000000000000000000000000")).is_err());
        assert!(key_between(None, Some("a00")).is_err());
        assert!(key_between(Some("a1"), Some("a0")).is_err());
        assert!(key_between(Some("a0"), Some("a0")).is_err());
        assert!(key_between(Some("0"), Some("1")).is_err());
    }

    #[test]
    fn place_handles_every_variant() {
        let sib = vec![
            ("x".to_string(), "a0".to_string()),
            ("y".to_string(), "a1".to_string()),
        ];
        let start = place(&sib, &Placement::Start, "n").unwrap();
        assert!(start.as_str() < "a0");
        let end = place(&sib, &Placement::End, "n").unwrap();
        assert!(end.as_str() > "a1");
        let before_y = place(&sib, &Placement::Before("y".into()), "n").unwrap();
        assert!("a0" < before_y.as_str() && before_y.as_str() < "a1");
        let after_x = place(&sib, &Placement::After("x".into()), "n").unwrap();
        assert!("a0" < after_x.as_str() && after_x.as_str() < "a1");
        // Moving an item ignores its own old key.
        let moved = place(&sib, &Placement::Start, "y").unwrap();
        assert!(moved.as_str() < "a0");
        assert!(place(&sib, &Placement::After("missing".into()), "n").is_err());
        assert_eq!(place(&[], &Placement::End, "n").unwrap(), "a0");
    }

    proptest! {
        /// Repeated random insertions always keep the list strictly sorted.
        #[test]
        fn random_insertions_stay_sorted(choices in proptest::collection::vec(0usize..1000, 1..200)) {
            let mut keys: Vec<String> = Vec::new();
            for c in choices {
                let i = if keys.is_empty() { 0 } else { c % (keys.len() + 1) };
                let prev = if i == 0 { None } else { Some(keys[i - 1].as_str()) };
                let next = keys.get(i).map(String::as_str);
                let k = key_between(prev, next).unwrap();
                if let Some(p) = prev { prop_assert!(p < k.as_str()); }
                if let Some(n) = next { prop_assert!(k.as_str() < n); }
                keys.insert(i, k);
            }
            prop_assert!(keys.windows(2).all(|w| w[0] < w[1]));
        }
    }
}
