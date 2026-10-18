//! Saved list view settings per board.

mod common;

use clueless_core::model::*;
use clueless_core::order::Placement;
use common::*;
use serde_json::json;

#[tokio::test]
async fn list_settings_default_to_grouping_by_column_and_persist() {
    let s = store().await;
    let (work, _) = board(&s, "Work").await;
    let view = s.board_view(work.id.clone()).await.unwrap();
    assert_eq!(view.list_settings, ListSettings::default());
    assert_eq!(view.list_settings.group_by.as_deref(), Some("column"));

    let prio = s
        .property_create(CreatePropertyInput {
            name: "Priority".into(),
            kind: PropertyType::Select,
            config: None,
            options: vec![NewOptionSpec {
                label: "Low".into(),
                color_key: "indigo".into(),
            }],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let field = format!("property:{}", prio.id);
    let settings = ListSettings {
        sort: vec![ListSort {
            field: field.clone(),
            descending: true,
        }],
        filters: vec![ListFilter {
            field: field.clone(),
            op: FilterOp::IsNot,
            value: Some(json!([prio.options[0].id])),
        }],
        group_by: Some(field.clone()),
        hidden: vec!["due".into()],
    };
    s.board_list_settings_set(work.id.clone(), settings.clone())
        .await
        .unwrap();
    let view = s.board_view(work.id.clone()).await.unwrap();
    assert_eq!(view.list_settings, settings);

    // Saving again replaces the settings.
    s.board_list_settings_set(work.id.clone(), ListSettings::default())
        .await
        .unwrap();
    let view = s.board_view(work.id).await.unwrap();
    assert_eq!(view.list_settings, ListSettings::default());
}

#[tokio::test]
async fn list_settings_reject_unknown_fields_and_ungroupable_fields() {
    let s = store().await;
    let (work, _) = board(&s, "Work").await;
    let err = s
        .board_list_settings_set(
            work.id.clone(),
            ListSettings {
                sort: vec![ListSort {
                    field: "property:nope".into(),
                    descending: false,
                }],
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_list_field");

    let err = s
        .board_list_settings_set(
            work.id.clone(),
            ListSettings {
                group_by: Some("title".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_list_group");
}
