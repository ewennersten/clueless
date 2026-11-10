//! Deleting a property for good (docs/SPEC.md §2 "Custom properties").

mod common;

use clueless_core::model::*;
use clueless_core::order::Placement;
use clueless_core::Store;
use common::*;
use serde_json::json;

async fn count(s: &Store, sql: &str, id: &str) -> i64 {
    sqlx::query_scalar(sql)
        .bind(id)
        .fetch_one(s.pool())
        .await
        .unwrap()
}

async fn select(s: &Store, name: &str) -> PropertyDef {
    s.property_create(CreatePropertyInput {
        name: name.into(),
        kind: PropertyType::Select,
        config: None,
        options: vec![NewOptionSpec {
            label: "High".into(),
            color_key: "cobalt".into(),
        }],
        placement: Placement::End,
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn delete_removes_the_property_its_values_and_every_reference() {
    let s = store().await;
    let (b, cols) = board(&s, "B").await;
    let prio = select(&s, "Priority").await;
    let keep = select(&s, "Keep").await;
    let field = format!("property:{}", prio.id);
    let high = prio.options[0].id.clone();

    for p in [&prio, &keep] {
        s.board_property_set(SetBoardPropertyInput {
            board_id: b.id.clone(),
            property_id: p.id.clone(),
            show_on_card: None,
            show_in_list: None,
        })
        .await
        .unwrap();
    }
    let t = task(&s, "A", vec![on(&b, Some(&cols[0]))]).await.task.id;
    let trashed = task(&s, "B", vec![on(&b, Some(&cols[0]))]).await.task.id;
    for id in [&t, &trashed] {
        s.property_value_set(id.clone(), prio.id.clone(), json!(high))
            .await
            .unwrap();
    }
    s.property_value_set(t.clone(), keep.id.clone(), json!(keep.options[0].id))
        .await
        .unwrap();
    s.tasks_trash(vec![trashed.clone()]).await.unwrap();
    s.task_card_field_set(t.clone(), field.clone(), Some(false))
        .await
        .unwrap();
    let keep_field = format!("property:{}", keep.id);
    s.board_list_settings_set(
        b.id.clone(),
        ListSettings {
            sort: vec![
                ListSort {
                    field: field.clone(),
                    descending: false,
                },
                ListSort {
                    field: "due".into(),
                    descending: true,
                },
            ],
            filters: vec![ListFilter {
                field: field.clone(),
                op: FilterOp::Is,
                value: Some(json!(high)),
            }],
            group_by: Some(field.clone()),
            hidden: vec![field.clone(), keep_field.clone()],
        },
    )
    .await
    .unwrap();

    // Only tasks outside the trash count.
    assert_eq!(s.property_value_count(prio.id.clone()).await.unwrap(), 1);

    s.property_delete(prio.id.clone()).await.unwrap();

    assert!(s
        .properties_list(true)
        .await
        .unwrap()
        .iter()
        .all(|p| p.id != prio.id));
    for sql in [
        "SELECT COUNT(*) FROM property_options WHERE property_id = ?",
        "SELECT COUNT(*) FROM board_properties WHERE property_id = ?",
        "SELECT COUNT(*) FROM task_property_values WHERE property_id = ?",
    ] {
        assert_eq!(count(&s, sql, &prio.id).await, 0, "{sql}");
    }
    assert_eq!(
        count(
            &s,
            "SELECT COUNT(*) FROM task_card_fields WHERE field = ?",
            &field
        )
        .await,
        0
    );
    // The other property and its value are untouched.
    let detail = s.task_get(t.clone()).await.unwrap();
    assert!(detail.values.iter().any(|v| v.property_id == keep.id));
    assert!(detail.values.iter().all(|v| v.property_id != prio.id));

    let view = s.board_view(b.id.clone()).await.unwrap();
    assert_eq!(view.properties.len(), 1);
    assert_eq!(
        view.list_settings,
        ListSettings {
            sort: vec![ListSort {
                field: "due".into(),
                descending: true,
            }],
            filters: vec![],
            group_by: Some("column".into()),
            hidden: vec![keep_field],
        }
    );
    // The cleaned settings save again.
    s.board_list_settings_set(b.id.clone(), view.list_settings)
        .await
        .unwrap();

    // History naming the property is purged; one bare "deleted" row stays.
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT entity_type, action FROM activity_log
         WHERE entity_id = ?1 OR json_extract(payload_json, '$.propertyId') = ?1",
    )
    .bind(&prio.id)
    .fetch_all(s.pool())
    .await
    .unwrap();
    assert_eq!(rows, vec![("property".into(), "deleted".into())]);
}

#[tokio::test]
async fn delete_and_count_unknown_property_is_not_found() {
    let s = store().await;
    assert_eq!(
        s.property_delete("nope".into()).await.unwrap_err().code(),
        "not_found"
    );
    assert_eq!(
        s.property_value_count("nope".into())
            .await
            .unwrap_err()
            .code(),
        "not_found"
    );
}
