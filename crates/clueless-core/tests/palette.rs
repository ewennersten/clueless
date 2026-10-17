//! The board palette: only the design's ten color keys are accepted, and the
//! phase 1B migration maps the old keys onto them.

mod common;

use clueless_core::model::*;
use clueless_core::order::Placement;
use common::*;

#[tokio::test]
async fn colors_outside_the_palette_are_rejected() {
    let s = store().await;
    let err = s
        .board_create(CreateBoardInput {
            name: "Work".into(),
            color_key: "blue".into(),
            columns: vec![],
            placement: Placement::End,
        })
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_color");

    let (work, cols) = board(&s, "Work").await;
    let err = s
        .board_update(
            work.id.clone(),
            UpdateBoardInput {
                name: None,
                color_key: Some("teal".into()),
            },
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_color");

    let err = s
        .column_update(
            cols[0].id.clone(),
            UpdateColumnInput {
                color_key: Some(Some("nope".into())),
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_color");
    // Clearing a column color is still allowed.
    let col = s
        .column_update(
            cols[0].id.clone(),
            UpdateColumnInput {
                color_key: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(col.color_key, None);

    let err = s
        .property_create(CreatePropertyInput {
            name: "Priority".into(),
            kind: PropertyType::Select,
            config: None,
            options: vec![NewOptionSpec {
                label: "High".into(),
                color_key: "red".into(),
            }],
            placement: Placement::End,
        })
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_color");
}

#[tokio::test]
async fn migration_maps_old_keys_to_the_design_palette() {
    let s = store().await;
    let (work, cols) = board(&s, "Work").await;
    let prio = s
        .property_create(CreatePropertyInput {
            name: "Priority".into(),
            kind: PropertyType::Select,
            config: None,
            options: vec![NewOptionSpec {
                label: "High".into(),
                color_key: "signal".into(),
            }],
            placement: Placement::End,
        })
        .await
        .unwrap();

    // Put pre-1B keys back, bypassing validation, and rerun the migration.
    let pool = s.pool();
    sqlx::query("UPDATE boards SET color_key = 'teal' WHERE id = ?")
        .bind(&work.id)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("UPDATE board_columns SET color_key = 'mystery' WHERE id = ?")
        .bind(&cols[0].id)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("UPDATE property_options SET color_key = 'red' WHERE id = ?")
        .bind(&prio.options[0].id)
        .execute(pool)
        .await
        .unwrap();
    sqlx::raw_sql(include_str!(
        "../migrations/20261017000000_design_palette.sql"
    ))
    .execute(pool)
    .await
    .unwrap();

    let view = s.board_view(work.id.clone()).await.unwrap();
    assert_eq!(view.board.color_key, "pine");
    assert_eq!(view.columns[0].color_key.as_deref(), Some("cobalt"));
    assert_eq!(view.columns[1].color_key, None);
    let props = s.properties_list(false).await.unwrap();
    let option = &props.iter().find(|p| p.id == prio.id).unwrap().options[0];
    assert_eq!(option.color_key, "signal");
}
