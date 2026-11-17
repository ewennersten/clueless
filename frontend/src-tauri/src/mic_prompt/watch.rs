//! The mic prompt's state machine: once-a-second snapshots of the apps using the
//! microphone in, Show/Hide actions out. Pure and platform-free; the sampler and
//! the window live elsewhere.

use std::collections::HashMap;
use std::time::{Duration, Instant};

/// An app must hold the mic this long before its call starts.
pub const START_AFTER: Duration = Duration::from_secs(2);
/// A call ends when its app has been off the mic this long.
pub const END_AFTER: Duration = Duration::from_secs(5);
/// An unanswered banner hides after this long.
pub const PROMPT_FOR: Duration = Duration::from_secs(20);

#[derive(Clone, Debug, PartialEq)]
pub struct MicUser {
    pub bundle_id: String,
    pub name: Option<String>,
}

pub struct Context<'a> {
    pub enabled: bool,
    pub recording: bool,
    pub ignored: &'a [String],
}

#[derive(Debug, PartialEq)]
pub enum Action {
    Show(MicUser),
    Hide,
}

struct Call {
    first_seen: Instant,
    last_seen: Instant,
    /// The call has started and had its one chance to ask (shown or not).
    asked: bool,
}

#[derive(Default)]
pub struct MicWatch {
    calls: HashMap<String, Call>,
    /// Bundle id of the banner on screen and when it was shown.
    shown: Option<(String, Instant)>,
}

impl MicWatch {
    pub fn new() -> Self {
        Self::default()
    }

    /// One poll. `users` are the apps using the mic right now (Clueless excluded,
    /// one per bundle id).
    pub fn tick(&mut self, now: Instant, users: &[MicUser], cx: &Context) -> Vec<Action> {
        let mut actions = Vec::new();

        // A started call survives gaps shorter than END_AFTER; one still waiting
        // for START_AFTER must be seen on every tick, so any absence resets it.
        self.calls.retain(|id, c| {
            if c.asked {
                now - c.last_seen < END_AFTER
            } else {
                users.iter().any(|u| &u.bundle_id == id)
            }
        });

        let hide = self.shown.as_ref().is_some_and(|(id, at)| {
            cx.recording || !self.calls.contains_key(id) || now - *at >= PROMPT_FOR
        });
        if hide {
            self.shown = None;
            actions.push(Action::Hide);
        }

        for user in users {
            let call = self.calls.entry(user.bundle_id.clone()).or_insert(Call {
                first_seen: now,
                last_seen: now,
                asked: false,
            });
            call.last_seen = now;
            if call.asked || now - call.first_seen < START_AFTER {
                continue;
            }
            // Whether or not it shows, this call has used its one chance.
            call.asked = true;
            if cx.enabled
                && !cx.recording
                && self.shown.is_none()
                && !cx.ignored.contains(&user.bundle_id)
            {
                self.shown = Some((user.bundle_id.clone(), now));
                actions.push(Action::Show(user.clone()));
            }
        }

        actions
    }

    /// The user answered (any answer) or the banner was closed: hide without
    /// asking again this call. Returns the bundle id that was showing.
    pub fn answered(&mut self) -> Option<String> {
        self.shown.take().map(|(id, _)| id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEAMS: &str = "com.microsoft.teams2";
    const ZOOM: &str = "us.zoom.xos";

    fn user(id: &str) -> MicUser {
        MicUser {
            bundle_id: id.into(),
            name: None,
        }
    }

    fn cx(ignored: &[String]) -> Context<'_> {
        Context {
            enabled: true,
            recording: false,
            ignored,
        }
    }

    /// Ticks once per second from t=`from` to t=`to` (inclusive) with `users`
    /// present, collecting the actions with their second.
    fn run(
        w: &mut MicWatch,
        base: Instant,
        from: u64,
        to: u64,
        users: &[MicUser],
    ) -> Vec<(u64, Action)> {
        let mut out = Vec::new();
        for s in from..=to {
            let now = base + Duration::from_secs(s);
            for a in w.tick(now, users, &cx(&[])) {
                out.push((s, a));
            }
        }
        out
    }

    #[test]
    fn asks_after_two_seconds_of_use() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        assert_eq!(run(&mut w, base, 0, 1, &[user(TEAMS)]), vec![]);
        assert_eq!(
            run(&mut w, base, 2, 2, &[user(TEAMS)]),
            vec![(2, Action::Show(user(TEAMS)))]
        );
    }

    #[test]
    fn a_blip_never_asks() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        assert_eq!(run(&mut w, base, 0, 0, &[user(TEAMS)]), vec![]);
        assert_eq!(run(&mut w, base, 1, 10, &[]), vec![]);
    }

    #[test]
    fn a_flicker_restarts_the_two_seconds() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        run(&mut w, base, 0, 1, &[user(TEAMS)]);
        run(&mut w, base, 2, 2, &[]);
        // Seen again from t=3: asks at t=5, not t=4.
        let got = run(&mut w, base, 3, 5, &[user(TEAMS)]);
        assert_eq!(got, vec![(5, Action::Show(user(TEAMS)))]);
    }

    #[test]
    fn asks_once_per_call() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        let got = run(&mut w, base, 0, 22, &[user(TEAMS)]);
        assert_eq!(got, vec![(2, Action::Show(user(TEAMS))), (22, Action::Hide)]);
        assert_eq!(run(&mut w, base, 23, 60, &[user(TEAMS)]), vec![]);
    }

    #[test]
    fn a_short_gap_is_the_same_call() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        let got = run(&mut w, base, 0, 2, &[user(TEAMS)]);
        assert_eq!(got, vec![(2, Action::Show(user(TEAMS)))]);
        assert_eq!(w.answered().as_deref(), Some(TEAMS));
        // Absent at t=3, 4, 5 (gap of 4 s by t=6), then back.
        assert_eq!(run(&mut w, base, 3, 5, &[]), vec![]);
        assert_eq!(run(&mut w, base, 6, 30, &[user(TEAMS)]), vec![]);
    }

    #[test]
    fn a_new_call_asks_again() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        run(&mut w, base, 0, 2, &[user(TEAMS)]);
        w.answered();
        // Absent from t=3 for 6 s: the call ended at t=7.
        assert_eq!(run(&mut w, base, 3, 8, &[]), vec![]);
        let got = run(&mut w, base, 9, 11, &[user(TEAMS)]);
        assert_eq!(got, vec![(11, Action::Show(user(TEAMS)))]);
    }

    #[test]
    fn call_end_hides_the_banner() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        run(&mut w, base, 0, 2, &[user(TEAMS)]);
        // Last seen at t=2; absent for 5 s at t=7.
        assert_eq!(run(&mut w, base, 3, 6, &[]), vec![]);
        assert_eq!(run(&mut w, base, 7, 7, &[]), vec![(7, Action::Hide)]);
    }

    #[test]
    fn recording_hides_the_banner() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        run(&mut w, base, 0, 2, &[user(TEAMS)]);
        let recording = Context {
            enabled: true,
            recording: true,
            ignored: &[],
        };
        let at = base + Duration::from_secs(3);
        assert_eq!(w.tick(at, &[user(TEAMS)], &recording), vec![Action::Hide]);
    }

    #[test]
    fn a_new_app_is_never_asked_while_recording() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        let recording = Context {
            enabled: true,
            recording: true,
            ignored: &[],
        };
        for s in 0..=5 {
            let at = base + Duration::from_secs(s);
            assert_eq!(w.tick(at, &[user(ZOOM)], &recording), vec![]);
        }
        // Recording stops mid-call: that call already used its chance.
        assert_eq!(run(&mut w, base, 6, 10, &[user(ZOOM)]), vec![]);
    }

    #[test]
    fn disabled_never_asks() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        let off = Context {
            enabled: false,
            recording: false,
            ignored: &[],
        };
        for s in 0..=5 {
            let at = base + Duration::from_secs(s);
            assert_eq!(w.tick(at, &[user(TEAMS)], &off), vec![]);
        }
    }

    #[test]
    fn ignored_never_asks_but_others_still_do() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        let ignored = vec![TEAMS.to_string()];
        let both = [user(TEAMS), user(ZOOM)];
        let mut got = Vec::new();
        for s in 0..=2 {
            got.extend(w.tick(base + Duration::from_secs(s), &both, &cx(&ignored)));
        }
        assert_eq!(got, vec![Action::Show(user(ZOOM))]);
    }

    #[test]
    fn one_banner_at_a_time() {
        let (mut w, base) = (MicWatch::new(), Instant::now());
        let teams = [user(TEAMS)];
        let both = [user(TEAMS), user(ZOOM)];
        assert_eq!(
            run(&mut w, base, 0, 2, &teams),
            vec![(2, Action::Show(user(TEAMS)))]
        );
        // Zoom starts at t=3 and its call starts at t=5, with Teams still showing.
        assert_eq!(run(&mut w, base, 3, 8, &both), vec![]);
        assert_eq!(w.answered().as_deref(), Some(TEAMS));
        // It was marked asked, not queued.
        assert_eq!(run(&mut w, base, 9, 30, &both), vec![]);
    }

    #[test]
    fn answered_without_a_banner_is_none() {
        assert_eq!(MicWatch::new().answered(), None);
    }
}
