//! Property default values: applied to tasks created on a board that shows the
//! property, never to existing tasks.

mod common;

use clueless_core::model::*;
use clueless_core::order::Placement;
use common::*;
use serde_json::{json, Value};

async fn select(s: &clueless_core::Store, name: &str) -> PropertyDef {
    s.property_create(CreatePropertyInput {
        name: name.into(),
        kind: PropertyType::Select,
        config: None,
        options: vec![
            NewOptionSpec {
                label: "Low".into(),
                color_key: "indigo".into(),
            },
            NewOptionSpec {
                label: "High".into(),
                color_key: "signal".into(),
            },
        ],
        placement: Placement::End,
    })
    .await
    .unwrap()
}

async fn show(s: &clueless_core::Store, board: &Board, property: &PropertyDef) {
    s.board_property_set(SetBoardPropertyInput {
        board_id: board.id.clone(),
        property_id: property.id.clone(),
        show_on_card: None,
        show_in_list: None,
    })
    .await
    .unwrap();
}

async fn set_default(
    s: &clueless_core::Store,
    property: &PropertyDef,
    value: Value,
) -> clueless_core::Result<PropertyDef> {
    s.property_update(
        property.id.clone(),
        UpdatePropertyInput {
            default_value: Some(Some(value)),
            ..Default::default()
        },
    )
    .await
}

fn value_of(task: &TaskDetail, property: &PropertyDef) -> Option<Value> {
    task.values
        .iter()
        .find(|v| v.property_id == property.id)
        .map(|v| v.value.clone())
}

#[tokio::test]
async fn new_tasks_on_a_board_get_the_default() {
    let s = store().await;
    let (work, _) = board(&s, "Work").await;
    let (home, _) = board(&s, "Home").await;
    let prio = select(&s, "Priority").await;
    show(&s, &work, &prio).await;
    let existing = task(&s, "Existing", vec![on(&work, None)]).await;

    let low = prio.options[0].id.clone();
    let prio = set_default(&s, &prio, json!(low)).await.unwrap();
    assert_eq!(prio.default_value, Some(json!(low)));

    let fresh = task(&s, "Fresh", vec![on(&work, None)]).await;
    assert_eq!(value_of(&fresh, &prio), Some(json!(low)));
    // Existing tasks and boards without the property are untouched.
    let existing = s.task_get(existing.task.id).await.unwrap();
    assert_eq!(value_of(&existing, &prio), None);
    let elsewhere = task(&s, "Elsewhere", vec![on(&home, None)]).await;
    assert_eq!(value_of(&elsewhere, &prio), None);
    // Adding a task to the board later doesn't apply it either.
    s.task_add_to_board(elsewhere.task.id.clone(), on(&work, None))
        .await
        .unwrap();
    let elsewhere = s.task_get(elsewhere.task.id).await.unwrap();
    assert_eq!(value_of(&elsewhere, &prio), None);

    // Clearing the default stops it.
    let prio = s
        .property_update(
            prio.id.clone(),
            UpdatePropertyInput {
                default_value: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(prio.default_value, None);
    let later = task(&s, "Later", vec![on(&work, None)]).await;
    assert_eq!(value_of(&later, &prio), None);
}

#[tokio::test]
async fn defaults_are_validated_and_follow_deletes() {
    let s = store().await;
    let (work, _) = board(&s, "Work").await;
    let prio = select(&s, "Priority").await;
    show(&s, &work, &prio).await;

    let err = set_default(&s, &prio, json!("nope")).await.unwrap_err();
    assert_eq!(err.code(), "invalid_property_value");

    let low = prio.options[0].id.clone();
    set_default(&s, &prio, json!(low)).await.unwrap();
    s.option_delete(low).await.unwrap();
    let prio = s
        .properties_list(false)
        .await
        .unwrap()
        .into_iter()
        .find(|p| p.id == prio.id)
        .unwrap();
    assert_eq!(prio.default_value, None);

    let owner = s
        .property_create(CreatePropertyInput {
            name: "Owner".into(),
            kind: PropertyType::Person,
            config: None,
            options: vec![],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let anna = s
        .person_create(PersonInput {
            display_name: "Anna".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    let owner = set_default(&s, &owner, json!(anna.id)).await.unwrap();
    assert_eq!(owner.default_value, Some(json!(anna.id)));
    s.person_delete(anna.id).await.unwrap();
    let owner = s
        .properties_list(false)
        .await
        .unwrap()
        .into_iter()
        .find(|p| p.id == owner.id)
        .unwrap();
    assert_eq!(owner.default_value, None);
}

#[tokio::test]
async fn a_narrower_slider_drops_a_default_it_no_longer_allows() {
    let s = store().await;
    let effort = s
        .property_create(CreatePropertyInput {
            name: "Effort".into(),
            kind: PropertyType::Slider,
            config: Some(json!({ "min": 0, "max": 10, "step": 1 })),
            options: vec![],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let effort = set_default(&s, &effort, json!(8)).await.unwrap();
    assert_eq!(effort.default_value, Some(json!(8.0)));
    let effort = s
        .property_update(
            effort.id.clone(),
            UpdatePropertyInput {
                config: Some(json!({ "min": 0, "max": 5, "step": 1 })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(effort.default_value, None);
}
