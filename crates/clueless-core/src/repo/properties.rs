//! The global property library, select/tag options, which properties each board
//! shows, and the per-task values (which belong to the task, not the board).

use std::collections::HashMap;

use serde_json::{json, Map, Value};
use sqlx::{FromRow, SqliteConnection};

use crate::activity::{self, Changes};
use crate::model::{
    BoardProperty, BoardPropertyView, CreatePropertyInput, NewOptionSpec, PropertyDef,
    PropertyOption, PropertyType, PropertyValue, SetBoardPropertyInput, UpdateOptionInput,
    UpdatePropertyInput,
};
use crate::order::{self, Placement};
use crate::repo::{boards, color, people, required, siblings, tasks, views};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

const DEF_SIBLINGS: &str = "SELECT id, position FROM property_defs ORDER BY position";
const OPTION_SIBLINGS: &str =
    "SELECT id, position FROM property_options WHERE property_id = ? ORDER BY position";
const BOARD_SIBLINGS: &str =
    "SELECT property_id, position FROM board_properties WHERE board_id = ? ORDER BY position";

#[derive(FromRow)]
struct DefRow {
    id: String,
    name: String,
    #[sqlx(rename = "type")]
    kind: String,
    config_json: String,
    default_json: Option<String>,
    position: String,
    archived_at: Option<String>,
    created_at: String,
    updated_at: String,
}

fn into_def(row: DefRow, options: Vec<PropertyOption>) -> Result<PropertyDef> {
    let kind = PropertyType::parse(&row.kind).ok_or_else(|| {
        CoreError::invalid(
            "invalid_property_type",
            format!("unknown type {}", row.kind),
        )
    })?;
    Ok(PropertyDef {
        id: row.id,
        name: row.name,
        kind,
        config: serde_json::from_str(&row.config_json)?,
        default_value: row
            .default_json
            .map(|raw| serde_json::from_str(&raw))
            .transpose()?,
        position: row.position,
        archived_at: row.archived_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
        options,
    })
}

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

pub async fn list(conn: &mut SqliteConnection, include_archived: bool) -> Result<Vec<PropertyDef>> {
    let sql = if include_archived {
        "SELECT * FROM property_defs ORDER BY position"
    } else {
        "SELECT * FROM property_defs WHERE archived_at IS NULL ORDER BY position"
    };
    let rows = sqlx::query_as::<_, DefRow>(sql)
        .fetch_all(&mut *conn)
        .await?;
    let mut options: HashMap<String, Vec<PropertyOption>> = HashMap::new();
    for option in sqlx::query_as::<_, PropertyOption>(
        "SELECT * FROM property_options ORDER BY property_id, position",
    )
    .fetch_all(&mut *conn)
    .await?
    {
        options
            .entry(option.property_id.clone())
            .or_default()
            .push(option);
    }
    rows.into_iter()
        .map(|row| {
            let opts = options.remove(&row.id).unwrap_or_default();
            into_def(row, opts)
        })
        .collect()
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<PropertyDef> {
    let row = sqlx::query_as::<_, DefRow>("SELECT * FROM property_defs WHERE id = ?")
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or_else(|| CoreError::not_found("property", id))?;
    let options = sqlx::query_as::<_, PropertyOption>(
        "SELECT * FROM property_options WHERE property_id = ? ORDER BY position",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?;
    into_def(row, options)
}

fn number(config: &Map<String, Value>, key: &str) -> Result<Option<f64>> {
    match config.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_f64()
            .filter(|n| n.is_finite())
            .map(Some)
            .ok_or_else(|| {
                CoreError::invalid("invalid_property_config", format!("{key} must be a number"))
            }),
    }
}

/// Normalize and validate a property's type-specific config.
fn validate_config(kind: PropertyType, config: Option<&Value>) -> Result<Value> {
    let empty = Map::new();
    let map = match config {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(map)) => map,
        Some(_) => {
            return Err(CoreError::invalid(
                "invalid_property_config",
                "config must be an object",
            ))
        }
    };
    let unit = match map.get("unit") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(_) => {
            return Err(CoreError::invalid(
                "invalid_property_config",
                "unit must be a string",
            ))
        }
    };
    Ok(match kind {
        PropertyType::Slider => {
            let min = number(map, "min")?.unwrap_or(0.0);
            let max = number(map, "max")?.unwrap_or(10.0);
            let step = number(map, "step")?.unwrap_or(1.0);
            if min >= max {
                return Err(CoreError::invalid(
                    "invalid_property_config",
                    "slider min must be below max",
                ));
            }
            if step <= 0.0 {
                return Err(CoreError::invalid(
                    "invalid_property_config",
                    "slider step must be positive",
                ));
            }
            json!({ "min": min, "max": max, "step": step, "unit": unit })
        }
        PropertyType::Number => json!({ "unit": unit }),
        _ => json!({}),
    })
}

pub async fn create(
    conn: &mut SqliteConnection,
    input: &CreatePropertyInput,
) -> Result<PropertyDef> {
    let name = required(&input.name, "name_required", "Property name")?;
    let config = validate_config(input.kind, input.config.as_ref())?;
    if !input.options.is_empty() && !input.kind.has_options() {
        return Err(CoreError::invalid(
            "options_not_supported",
            "Only select and tag properties have options",
        ));
    }
    let id = new_id();
    let position = order::place(
        &siblings(conn, DEF_SIBLINGS, &[]).await?,
        &input.placement,
        &id,
    )?;
    let now = now_iso();
    sqlx::query(
        "INSERT INTO property_defs (id, name, type, config_json, position, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?)",
    )
    .bind(&id)
    .bind(&name)
    .bind(input.kind.as_str())
    .bind(config.to_string())
    .bind(&position)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "property",
        &id,
        "created",
        json!({ "name": name, "type": input.kind }),
    )
    .await?;
    for option in &input.options {
        create_option(conn, &id, option, &Placement::End).await?;
    }
    get(conn, &id).await
}

/// The type of a property never changes; name, config and default value can.
pub async fn update(
    conn: &mut SqliteConnection,
    id: &str,
    input: &UpdatePropertyInput,
) -> Result<PropertyDef> {
    let before = get(conn, id).await?;
    let name = match &input.name {
        Some(name) => required(name, "name_required", "Property name")?,
        None => before.name.clone(),
    };
    let config = match &input.config {
        Some(config) => validate_config(before.kind, Some(config))?,
        None => before.config.clone(),
    };
    let checked = PropertyDef {
        config: config.clone(),
        ..before.clone()
    };
    let default_value = match &input.default_value {
        Some(Some(value)) if !value.is_null() => {
            Some(validate_value(conn, &checked, value).await?).filter(|v| !v.is_null())
        }
        Some(_) => None,
        // A config change (say, a narrower slider range) drops a default it no
        // longer allows.
        None => match &before.default_value {
            Some(value) => validate_value(conn, &checked, value).await.ok(),
            None => None,
        },
    };
    let mut changes = Changes::new();
    changes.track("name", &before.name, &name);
    changes.track("config", &before.config, &config);
    changes.track("defaultValue", &before.default_value, &default_value);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE property_defs SET name = ?, config_json = ?, default_json = ?, updated_at = ? WHERE id = ?",
    )
    .bind(&name)
    .bind(config.to_string())
    .bind(default_value.as_ref().map(Value::to_string))
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "property",
        id,
        "updated",
        changes.into_payload(),
    )
    .await?;
    get(conn, id).await
}

pub async fn reorder(
    conn: &mut SqliteConnection,
    id: &str,
    placement: &Placement,
) -> Result<PropertyDef> {
    get(conn, id).await?;
    let position = order::place(&siblings(conn, DEF_SIBLINGS, &[]).await?, placement, id)?;
    sqlx::query("UPDATE property_defs SET position = ?, updated_at = ? WHERE id = ?")
        .bind(&position)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "property",
        id,
        "moved",
        json!({ "position": position }),
    )
    .await?;
    get(conn, id).await
}

/// Archiving hides a property everywhere but keeps every task's value.
pub async fn set_archived(
    conn: &mut SqliteConnection,
    id: &str,
    archived: bool,
) -> Result<PropertyDef> {
    let before = get(conn, id).await?;
    if before.archived_at.is_some() == archived {
        return Ok(before);
    }
    let now = now_iso();
    sqlx::query("UPDATE property_defs SET archived_at = ?, updated_at = ? WHERE id = ?")
        .bind(archived.then_some(&now))
        .bind(&now)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    let action = if archived { "archived" } else { "unarchived" };
    activity::record(conn, None, "property", id, action, json!({})).await?;
    get(conn, id).await
}

/// How many tasks outside the trash have a value for the property.
pub async fn value_count(conn: &mut SqliteConnection, id: &str) -> Result<u32> {
    get(conn, id).await?;
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM task_property_values v JOIN tasks t ON t.id = v.task_id
         WHERE v.property_id = ? AND t.deleted_at IS NULL",
    )
    .bind(id)
    .fetch_one(&mut *conn)
    .await?;
    Ok(count as u32)
}

/// Delete a property for good: the cascades remove its options, its place on boards
/// and every task's value; card overrides and list settings that name it are dropped.
/// Its history (rows about it or naming it) goes too, leaving one bare "deleted" row.
pub async fn delete(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    get(conn, id).await?;
    let field = format!("property:{id}");
    sqlx::query("DELETE FROM task_card_fields WHERE field = ?")
        .bind(&field)
        .execute(&mut *conn)
        .await?;
    views::drop_field(conn, &field).await?;
    sqlx::query(
        "DELETE FROM activity_log WHERE (entity_type = 'property' AND entity_id = ?1)
         OR json_extract(payload_json, '$.propertyId') = ?1",
    )
    .bind(id)
    .execute(&mut *conn)
    .await?;
    sqlx::query("DELETE FROM property_defs WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(conn, None, "property", id, "deleted", json!({})).await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Options (select / multi_select)
// ---------------------------------------------------------------------------

async fn get_option(conn: &mut SqliteConnection, id: &str) -> Result<PropertyOption> {
    sqlx::query_as::<_, PropertyOption>("SELECT * FROM property_options WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("property option", id))
}

pub async fn create_option(
    conn: &mut SqliteConnection,
    property_id: &str,
    input: &NewOptionSpec,
    placement: &Placement,
) -> Result<PropertyOption> {
    let property = get(conn, property_id).await?;
    if !property.kind.has_options() {
        return Err(CoreError::invalid(
            "options_not_supported",
            "Only select and tag properties have options",
        ));
    }
    let label = required(&input.label, "label_required", "Option label")?;
    let color_key = color(&input.color_key, "Option color")?;
    let id = new_id();
    let position = order::place(
        &siblings(conn, OPTION_SIBLINGS, &[property_id]).await?,
        placement,
        &id,
    )?;
    sqlx::query(
        "INSERT INTO property_options (id, property_id, label, color_key, position) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(property_id)
    .bind(&label)
    .bind(&color_key)
    .bind(&position)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "property_option",
        &id,
        "created",
        json!({ "propertyId": property_id, "label": label, "colorKey": color_key }),
    )
    .await?;
    get_option(conn, &id).await
}

pub async fn update_option(
    conn: &mut SqliteConnection,
    id: &str,
    input: &UpdateOptionInput,
) -> Result<PropertyOption> {
    let before = get_option(conn, id).await?;
    let label = match &input.label {
        Some(label) => required(label, "label_required", "Option label")?,
        None => before.label.clone(),
    };
    let color_key = match &input.color_key {
        Some(key) => color(key, "Option color")?,
        None => before.color_key.clone(),
    };
    let mut changes = Changes::new();
    changes.track("label", &before.label, &label);
    changes.track("colorKey", &before.color_key, &color_key);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query("UPDATE property_options SET label = ?, color_key = ? WHERE id = ?")
        .bind(&label)
        .bind(&color_key)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "property_option",
        id,
        "updated",
        changes.into_payload(),
    )
    .await?;
    get_option(conn, id).await
}

pub async fn reorder_option(
    conn: &mut SqliteConnection,
    id: &str,
    placement: &Placement,
) -> Result<PropertyOption> {
    let option = get_option(conn, id).await?;
    let position = order::place(
        &siblings(conn, OPTION_SIBLINGS, &[&option.property_id]).await?,
        placement,
        id,
    )?;
    sqlx::query("UPDATE property_options SET position = ? WHERE id = ?")
        .bind(&position)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "property_option",
        id,
        "moved",
        json!({ "position": position }),
    )
    .await?;
    get_option(conn, id).await
}

/// `value` without the option or person `id`: `None` when it doesn't refer to it,
/// `Some(None)` when nothing is left.
fn without_reference(value: &Value, id: &str) -> Option<Option<Value>> {
    match value {
        Value::String(s) if s == id => Some(None),
        Value::Array(items) if items.iter().any(|v| v.as_str() == Some(id)) => {
            let kept: Vec<Value> = items
                .iter()
                .filter(|v| v.as_str() != Some(id))
                .cloned()
                .collect();
            Some((!kept.is_empty()).then_some(Value::Array(kept)))
        }
        _ => None,
    }
}

/// Replace a property's default value (after an option or person it referred to
/// was deleted) and log it.
async fn set_default(
    conn: &mut SqliteConnection,
    property: &PropertyDef,
    value: Option<&Value>,
    reason: &str,
) -> Result<()> {
    sqlx::query("UPDATE property_defs SET default_json = ?, updated_at = ? WHERE id = ?")
        .bind(value.map(Value::to_string))
        .bind(now_iso())
        .bind(&property.id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "property",
        &property.id,
        "updated",
        json!({ "defaultValue": { "from": property.default_value, "to": value }, "reason": reason }),
    )
    .await
}

/// Delete an option and remove it from every task value in the same transaction.
pub async fn delete_option(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    let option = get_option(conn, id).await?;
    let values = sqlx::query_as::<_, (String, String)>(
        "SELECT task_id, value_json FROM task_property_values WHERE property_id = ?",
    )
    .bind(&option.property_id)
    .fetch_all(&mut *conn)
    .await?;
    for (task_id, value_json) in values {
        let value: Value = serde_json::from_str(&value_json)?;
        if let Some(next) = without_reference(&value, id) {
            write_value(
                conn,
                &task_id,
                &option.property_id,
                Some(&value),
                &next.unwrap_or(Value::Null),
                Some("option_deleted"),
            )
            .await?;
        }
    }
    let property = get(conn, &option.property_id).await?;
    if let Some(default) = &property.default_value {
        if let Some(next) = without_reference(default, id) {
            set_default(conn, &property, next.as_ref(), "option_deleted").await?;
        }
    }
    sqlx::query("DELETE FROM property_options WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "property_option",
        id,
        "deleted",
        json!({ "propertyId": option.property_id, "label": option.label }),
    )
    .await
}

// ---------------------------------------------------------------------------
// Board selection
// ---------------------------------------------------------------------------

fn board_property_entity(board_id: &str, property_id: &str) -> String {
    format!("{board_id}:{property_id}")
}

/// The board's chosen properties in display order.
pub async fn list_for_board(
    conn: &mut SqliteConnection,
    board_id: &str,
) -> Result<Vec<BoardPropertyView>> {
    let selections = sqlx::query_as::<_, BoardProperty>(
        "SELECT bp.* FROM board_properties bp JOIN property_defs p ON p.id = bp.property_id
         WHERE bp.board_id = ? AND p.archived_at IS NULL ORDER BY bp.position",
    )
    .bind(board_id)
    .fetch_all(&mut *conn)
    .await?;
    let mut out = Vec::with_capacity(selections.len());
    for board_property in selections {
        let property = get(conn, &board_property.property_id).await?;
        out.push(BoardPropertyView {
            board_property,
            property,
        });
    }
    Ok(out)
}

/// Show a property on a board (appended at the end), or update its visibility flags.
pub async fn set_on_board(
    conn: &mut SqliteConnection,
    input: &SetBoardPropertyInput,
) -> Result<BoardProperty> {
    boards::get(conn, &input.board_id).await?;
    get(conn, &input.property_id).await?;
    let existing = sqlx::query_as::<_, BoardProperty>(
        "SELECT * FROM board_properties WHERE board_id = ? AND property_id = ?",
    )
    .bind(&input.board_id)
    .bind(&input.property_id)
    .fetch_optional(&mut *conn)
    .await?;
    let entity = board_property_entity(&input.board_id, &input.property_id);
    let show_on_card = input.show_on_card.unwrap_or(true);
    let show_in_list = input.show_in_list.unwrap_or(true);
    match existing {
        Some(before) => {
            let mut changes = Changes::new();
            changes.track("showOnCard", &before.show_on_card, &show_on_card);
            changes.track("showInList", &before.show_in_list, &show_in_list);
            if !changes.is_empty() {
                sqlx::query(
                    "UPDATE board_properties SET show_on_card = ?, show_in_list = ? WHERE board_id = ? AND property_id = ?",
                )
                .bind(show_on_card)
                .bind(show_in_list)
                .bind(&input.board_id)
                .bind(&input.property_id)
                .execute(&mut *conn)
                .await?;
                activity::record(
                    conn,
                    None,
                    "board_property",
                    &entity,
                    "updated",
                    changes.into_payload(),
                )
                .await?;
            }
        }
        None => {
            let position = order::place(
                &siblings(conn, BOARD_SIBLINGS, &[&input.board_id]).await?,
                &Placement::End,
                &input.property_id,
            )?;
            sqlx::query(
                "INSERT INTO board_properties (board_id, property_id, position, show_on_card, show_in_list)
                 VALUES (?, ?, ?, ?, ?)",
            )
            .bind(&input.board_id)
            .bind(&input.property_id)
            .bind(&position)
            .bind(show_on_card)
            .bind(show_in_list)
            .execute(&mut *conn)
            .await?;
            activity::record(
                conn,
                None,
                "board_property",
                &entity,
                "added",
                json!({ "boardId": input.board_id, "propertyId": input.property_id }),
            )
            .await?;
        }
    }
    Ok(sqlx::query_as::<_, BoardProperty>(
        "SELECT * FROM board_properties WHERE board_id = ? AND property_id = ?",
    )
    .bind(&input.board_id)
    .bind(&input.property_id)
    .fetch_one(&mut *conn)
    .await?)
}

/// Stop showing a property on a board. Task values are kept.
pub async fn remove_from_board(
    conn: &mut SqliteConnection,
    board_id: &str,
    property_id: &str,
) -> Result<()> {
    let result = sqlx::query("DELETE FROM board_properties WHERE board_id = ? AND property_id = ?")
        .bind(board_id)
        .bind(property_id)
        .execute(&mut *conn)
        .await?;
    if result.rows_affected() == 0 {
        return Err(CoreError::not_found(
            "board property",
            board_property_entity(board_id, property_id),
        ));
    }
    activity::record(
        conn,
        None,
        "board_property",
        &board_property_entity(board_id, property_id),
        "removed",
        json!({ "boardId": board_id, "propertyId": property_id }),
    )
    .await
}

pub async fn reorder_on_board(
    conn: &mut SqliteConnection,
    board_id: &str,
    property_id: &str,
    placement: &Placement,
) -> Result<BoardProperty> {
    let position = order::place(
        &siblings(conn, BOARD_SIBLINGS, &[board_id]).await?,
        placement,
        property_id,
    )?;
    let result = sqlx::query(
        "UPDATE board_properties SET position = ? WHERE board_id = ? AND property_id = ?",
    )
    .bind(&position)
    .bind(board_id)
    .bind(property_id)
    .execute(&mut *conn)
    .await?;
    if result.rows_affected() == 0 {
        return Err(CoreError::not_found(
            "board property",
            board_property_entity(board_id, property_id),
        ));
    }
    activity::record(
        conn,
        None,
        "board_property",
        &board_property_entity(board_id, property_id),
        "moved",
        json!({ "position": position }),
    )
    .await?;
    Ok(sqlx::query_as::<_, BoardProperty>(
        "SELECT * FROM board_properties WHERE board_id = ? AND property_id = ?",
    )
    .bind(board_id)
    .bind(property_id)
    .fetch_one(&mut *conn)
    .await?)
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

fn invalid_value(message: impl Into<String>) -> CoreError {
    CoreError::invalid("invalid_property_value", message)
}

/// Check `value` against the property's type and return its normalized form.
async fn validate_value(
    conn: &mut SqliteConnection,
    property: &PropertyDef,
    value: &Value,
) -> Result<Value> {
    let option_ids: Vec<&str> = property.options.iter().map(|o| o.id.as_str()).collect();
    Ok(match property.kind {
        PropertyType::Select => {
            let id = value
                .as_str()
                .ok_or_else(|| invalid_value("select value must be an option id"))?;
            if !option_ids.contains(&id) {
                return Err(invalid_value(format!("unknown option {id}")));
            }
            Value::String(id.to_string())
        }
        PropertyType::MultiSelect => {
            let items = value
                .as_array()
                .ok_or_else(|| invalid_value("tags value must be a list of option ids"))?;
            let mut out: Vec<Value> = Vec::new();
            for item in items {
                let id = item
                    .as_str()
                    .ok_or_else(|| invalid_value("tags value must be a list of option ids"))?;
                if !option_ids.contains(&id) {
                    return Err(invalid_value(format!("unknown option {id}")));
                }
                if !out.iter().any(|v| v.as_str() == Some(id)) {
                    out.push(Value::String(id.to_string()));
                }
            }
            if out.is_empty() {
                Value::Null
            } else {
                Value::Array(out)
            }
        }
        PropertyType::Checkbox => Value::Bool(
            value
                .as_bool()
                .ok_or_else(|| invalid_value("checkbox value must be true or false"))?,
        ),
        PropertyType::Number => {
            let n = value
                .as_f64()
                .filter(|n| n.is_finite())
                .ok_or_else(|| invalid_value("value must be a number"))?;
            json!(n)
        }
        PropertyType::Slider => {
            let n = value
                .as_f64()
                .filter(|n| n.is_finite())
                .ok_or_else(|| invalid_value("value must be a number"))?;
            let min = property.config["min"].as_f64().unwrap_or(0.0);
            let max = property.config["max"].as_f64().unwrap_or(10.0);
            let step = property.config["step"].as_f64().unwrap_or(1.0);
            if n < min || n > max {
                return Err(invalid_value(format!(
                    "value must be between {min} and {max}"
                )));
            }
            let snapped = (min + ((n - min) / step).round() * step).clamp(min, max);
            // Avoid float noise like 0.30000000000000004 in stored JSON.
            json!((snapped * 1e9).round() / 1e9)
        }
        PropertyType::Text => Value::String(
            value
                .as_str()
                .ok_or_else(|| invalid_value("text value must be a string"))?
                .to_string(),
        ),
        PropertyType::Date => {
            let s = value
                .as_str()
                .ok_or_else(|| invalid_value("date value must be a string"))?;
            let ok = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
                || chrono::DateTime::parse_from_rfc3339(s).is_ok();
            if !ok {
                return Err(invalid_value(format!("invalid date {s}")));
            }
            Value::String(s.to_string())
        }
        PropertyType::Person => {
            let id = value
                .as_str()
                .ok_or_else(|| invalid_value("person value must be a person id"))?;
            people::get(conn, id).await?;
            Value::String(id.to_string())
        }
        PropertyType::Url => {
            let s = value
                .as_str()
                .ok_or_else(|| invalid_value("url value must be a string"))?
                .trim();
            let url = url::Url::parse(s).map_err(|_| invalid_value(format!("invalid URL {s}")))?;
            if !matches!(url.scheme(), "http" | "https" | "mailto") {
                return Err(invalid_value("URL must use http, https or mailto"));
            }
            Value::String(s.to_string())
        }
    })
}

async fn current_value(
    conn: &mut SqliteConnection,
    task_id: &str,
    property_id: &str,
) -> Result<Option<Value>> {
    let raw: Option<String> = sqlx::query_scalar(
        "SELECT value_json FROM task_property_values WHERE task_id = ? AND property_id = ?",
    )
    .bind(task_id)
    .bind(property_id)
    .fetch_optional(&mut *conn)
    .await?;
    raw.map(|r| serde_json::from_str(&r).map_err(Into::into))
        .transpose()
}

/// Store (or, for `Value::Null`, clear) a value and log it.
async fn write_value(
    conn: &mut SqliteConnection,
    task_id: &str,
    property_id: &str,
    before: Option<&Value>,
    value: &Value,
    reason: Option<&str>,
) -> Result<()> {
    if value.is_null() {
        sqlx::query("DELETE FROM task_property_values WHERE task_id = ? AND property_id = ?")
            .bind(task_id)
            .bind(property_id)
            .execute(&mut *conn)
            .await?;
    } else {
        sqlx::query(
            "INSERT INTO task_property_values (task_id, property_id, value_json, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (task_id, property_id) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        )
        .bind(task_id)
        .bind(property_id)
        .bind(value.to_string())
        .bind(now_iso())
        .execute(&mut *conn)
        .await?;
    }
    activity::record(
        conn,
        Some(task_id),
        "property_value",
        property_id,
        if value.is_null() { "cleared" } else { "set" },
        json!({ "propertyId": property_id, "from": before, "to": value, "reason": reason }),
    )
    .await
}

/// Give a new task the default value of every property shown on `board_id` that
/// has one, unless the task already has a value (from an earlier board).
pub(crate) async fn apply_defaults(
    conn: &mut SqliteConnection,
    task_id: &str,
    board_id: &str,
) -> Result<()> {
    for view in list_for_board(conn, board_id).await? {
        let Some(default) = &view.property.default_value else {
            continue;
        };
        if current_value(conn, task_id, &view.property.id)
            .await?
            .is_some()
        {
            continue;
        }
        // Re-check: a person default may point at someone deleted since.
        let Ok(value) = validate_value(conn, &view.property, default).await else {
            continue;
        };
        if !value.is_null() {
            write_value(
                conn,
                task_id,
                &view.property.id,
                None,
                &value,
                Some("default"),
            )
            .await?;
        }
    }
    Ok(())
}

/// Set a task's value for a property. `null` (or an empty tag list) clears it.
pub async fn set_value(
    conn: &mut SqliteConnection,
    task_id: &str,
    property_id: &str,
    value: &Value,
) -> Result<Option<PropertyValue>> {
    tasks::get(conn, task_id).await?;
    let property = get(conn, property_id).await?;
    if property.archived_at.is_some() {
        return Err(CoreError::invalid(
            "property_archived",
            "The property is archived",
        ));
    }
    let normalized = if value.is_null() {
        Value::Null
    } else {
        validate_value(conn, &property, value).await?
    };
    let before = current_value(conn, task_id, property_id).await?;
    if before.as_ref() == Some(&normalized) || (before.is_none() && normalized.is_null()) {
        return value_row(conn, task_id, property_id).await;
    }
    write_value(
        conn,
        task_id,
        property_id,
        before.as_ref(),
        &normalized,
        None,
    )
    .await?;
    value_row(conn, task_id, property_id).await
}

async fn value_row(
    conn: &mut SqliteConnection,
    task_id: &str,
    property_id: &str,
) -> Result<Option<PropertyValue>> {
    let row = sqlx::query_as::<_, (String, String)>(
        "SELECT value_json, updated_at FROM task_property_values WHERE task_id = ? AND property_id = ?",
    )
    .bind(task_id)
    .bind(property_id)
    .fetch_optional(&mut *conn)
    .await?;
    row.map(|(value_json, updated_at)| {
        Ok(PropertyValue {
            task_id: task_id.to_string(),
            property_id: property_id.to_string(),
            value: serde_json::from_str(&value_json)?,
            updated_at,
        })
    })
    .transpose()
}

pub async fn values_for_task(
    conn: &mut SqliteConnection,
    task_id: &str,
) -> Result<Vec<PropertyValue>> {
    let rows = sqlx::query_as::<_, (String, String, String)>(
        "SELECT v.property_id, v.value_json, v.updated_at FROM task_property_values v
         JOIN property_defs p ON p.id = v.property_id
         WHERE v.task_id = ? ORDER BY p.position",
    )
    .bind(task_id)
    .fetch_all(conn)
    .await?;
    rows.into_iter()
        .map(|(property_id, value_json, updated_at)| {
            Ok(PropertyValue {
                task_id: task_id.to_string(),
                property_id,
                value: serde_json::from_str(&value_json)?,
                updated_at,
            })
        })
        .collect()
}

/// Remove every value pointing at a deleted person (person-type properties).
pub(crate) async fn clear_person_values(
    conn: &mut SqliteConnection,
    person_id: &str,
) -> Result<()> {
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT v.task_id, v.property_id FROM task_property_values v
         JOIN property_defs p ON p.id = v.property_id
         WHERE p.type = 'person' AND v.value_json = ?",
    )
    .bind(Value::String(person_id.to_string()).to_string())
    .fetch_all(&mut *conn)
    .await?;
    let defaults: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM property_defs WHERE type = 'person' AND default_json = ?",
    )
    .bind(Value::String(person_id.to_string()).to_string())
    .fetch_all(&mut *conn)
    .await?;
    for id in defaults {
        let property = get(conn, &id).await?;
        set_default(conn, &property, None, "person_deleted").await?;
    }
    let before = Value::String(person_id.to_string());
    for (task_id, property_id) in rows {
        write_value(
            conn,
            &task_id,
            &property_id,
            Some(&before),
            &Value::Null,
            Some("person_deleted"),
        )
        .await?;
    }
    Ok(())
}
