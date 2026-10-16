use serde_json::json;
use sqlx::{FromRow, SqliteConnection};

use crate::activity::{self, Changes};
use crate::model::{Person, PersonInput};
use crate::repo::{properties, required};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

#[derive(FromRow)]
struct Row {
    id: String,
    display_name: String,
    organization: Option<String>,
    email: Option<String>,
    aliases_json: String,
    notes: Option<String>,
    is_me: bool,
    created_at: String,
    updated_at: String,
}

impl TryFrom<Row> for Person {
    type Error = CoreError;
    fn try_from(r: Row) -> Result<Self> {
        Ok(Person {
            id: r.id,
            display_name: r.display_name,
            organization: r.organization,
            email: r.email,
            aliases: serde_json::from_str(&r.aliases_json)?,
            notes: r.notes,
            is_me: r.is_me,
            created_at: r.created_at,
            updated_at: r.updated_at,
        })
    }
}

/// "Me" first, then by name.
pub async fn list(conn: &mut SqliteConnection) -> Result<Vec<Person>> {
    sqlx::query_as::<_, Row>(
        "SELECT * FROM people ORDER BY is_me DESC, display_name COLLATE NOCASE",
    )
    .fetch_all(conn)
    .await?
    .into_iter()
    .map(Person::try_from)
    .collect()
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Person> {
    sqlx::query_as::<_, Row>("SELECT * FROM people WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("person", id))?
        .try_into()
}

/// The built-in "Me" person, created by the migration.
pub async fn get_me(conn: &mut SqliteConnection) -> Result<Person> {
    sqlx::query_as::<_, Row>("SELECT * FROM people WHERE is_me = 1")
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("person", "me"))?
        .try_into()
}

struct Clean {
    display_name: String,
    organization: Option<String>,
    email: Option<String>,
    aliases: Vec<String>,
    notes: Option<String>,
}

fn clean(input: &PersonInput) -> Result<Clean> {
    let optional = |s: &Option<String>| {
        s.as_ref()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let mut aliases: Vec<String> = Vec::new();
    for alias in &input.aliases {
        let alias = alias.trim();
        if !alias.is_empty() && !aliases.iter().any(|a| a.eq_ignore_ascii_case(alias)) {
            aliases.push(alias.to_string());
        }
    }
    Ok(Clean {
        display_name: required(&input.display_name, "name_required", "Name")?,
        organization: optional(&input.organization),
        email: optional(&input.email),
        aliases,
        notes: optional(&input.notes),
    })
}

pub async fn create(conn: &mut SqliteConnection, input: &PersonInput) -> Result<Person> {
    let c = clean(input)?;
    let id = new_id();
    let now = now_iso();
    sqlx::query(
        "INSERT INTO people (id, display_name, organization, email, aliases_json, notes, is_me, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)",
    )
    .bind(&id)
    .bind(&c.display_name)
    .bind(&c.organization)
    .bind(&c.email)
    .bind(serde_json::to_string(&c.aliases)?)
    .bind(&c.notes)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "person",
        &id,
        "created",
        json!({ "displayName": c.display_name }),
    )
    .await?;
    get(conn, &id).await
}

/// Replace a person's details.
pub async fn update(conn: &mut SqliteConnection, id: &str, input: &PersonInput) -> Result<Person> {
    let before = get(conn, id).await?;
    let c = clean(input)?;
    let mut changes = Changes::new();
    changes.track("displayName", &before.display_name, &c.display_name);
    changes.track("organization", &before.organization, &c.organization);
    changes.track("email", &before.email, &c.email);
    changes.track("aliases", &before.aliases, &c.aliases);
    changes.track("notes", &before.notes, &c.notes);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE people SET display_name = ?, organization = ?, email = ?, aliases_json = ?, notes = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&c.display_name)
    .bind(&c.organization)
    .bind(&c.email)
    .bind(serde_json::to_string(&c.aliases)?)
    .bind(&c.notes)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    activity::record(conn, None, "person", id, "updated", changes.into_payload()).await?;
    get(conn, id).await
}

/// Delete a person: tasks assigned to them become unassigned and person-property
/// values pointing at them are cleared, each logged on the task. "Me" can't be deleted.
pub async fn delete(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    let person = get(conn, id).await?;
    if person.is_me {
        return Err(CoreError::invalid(
            "cannot_delete_me",
            "The built-in Me person cannot be deleted",
        ));
    }
    let assigned: Vec<String> =
        sqlx::query_scalar("SELECT id FROM tasks WHERE assignee_person_id = ?")
            .bind(id)
            .fetch_all(&mut *conn)
            .await?;
    for task_id in &assigned {
        sqlx::query("UPDATE tasks SET assignee_person_id = NULL, updated_at = ? WHERE id = ?")
            .bind(now_iso())
            .bind(task_id)
            .execute(&mut *conn)
            .await?;
        activity::record(
            conn,
            Some(task_id),
            "task",
            task_id,
            "updated",
            json!({ "changes": { "assigneePersonId": { "from": id, "to": null } }, "reason": "person_deleted" }),
        )
        .await?;
    }
    properties::clear_person_values(conn, id).await?;
    sqlx::query("DELETE FROM people WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "person",
        id,
        "deleted",
        json!({ "displayName": person.display_name }),
    )
    .await
}
