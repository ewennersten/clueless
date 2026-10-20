//! Card fields: a board sets which built-in fields its cards show; a task overrides
//! any field on every board it is on.

mod common;

use std::collections::BTreeMap;

use clueless_core::model::*;
use clueless_core::order::Placement;
use common::*;

#[tokio::test]
async fn boards_default_to_all_but_the_description() {
    let s = store().await;
    let (work, _) = board(&s, "Work").await;
    let (home, _) = board(&s, "Home").await;
    let view = s.board_view(work.id.clone()).await.unwrap();
    assert_eq!(view.card_fields, CardFields::default());
    assert!(view.card_fields.assignee && view.card_fields.due && view.card_fields.checklist);
    assert!(!view.card_fields.description);

    let fields = s
        .board_card_field_set(work.id.clone(), CardField::Description, true)
        .await
        .unwrap();
    assert!(fields.description);
    let fields = s
        .board_card_field_set(work.id.clone(), CardField::Due, false)
        .await
        .unwrap();
    assert!(fields.description && !fields.due);
    assert_eq!(
        s.board_view(work.id.clone()).await.unwrap().card_fields,
        fields
    );
    // Other boards keep their own.
    assert_eq!(
        s.board_view(home.id).await.unwrap().card_fields,
        CardFields::default()
    );

    let err = s
        .board_card_field_set("nope".into(), CardField::Due, true)
        .await
        .unwrap_err();
    assert_eq!(err.code(), "not_found");
}

#[tokio::test]
async fn task_overrides_apply_on_every_board_and_can_be_cleared() {
    let s = store().await;
    let (work, _) = board(&s, "Work").await;
    let (home, _) = board(&s, "Home").await;
    let kund = s
        .property_create(CreatePropertyInput {
            name: "Customer".into(),
            kind: PropertyType::Text,
            config: None,
            options: vec![],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let t = task(&s, "Call", vec![on(&work, None), on(&home, None)]).await;
    let id = t.task.id.clone();
    assert!(t.card_fields.is_empty());

    s.task_card_field_set(id.clone(), "assignee".into(), Some(false))
        .await
        .unwrap();
    let fields = s
        .task_card_field_set(id.clone(), format!("property:{}", kund.id), Some(true))
        .await
        .unwrap();
    let expected = BTreeMap::from([
        ("assignee".to_string(), false),
        (format!("property:{}", kund.id), true),
    ]);
    assert_eq!(fields, expected);
    assert_eq!(s.task_get(id.clone()).await.unwrap().card_fields, expected);
    for b in [&work, &home] {
        let view = s.board_view(b.id.clone()).await.unwrap();
        let card = view.cards.iter().find(|c| c.task.id == id).unwrap();
        assert_eq!(card.card_fields, expected);
    }

    // None follows the boards again.
    let fields = s
        .task_card_field_set(id.clone(), "assignee".into(), None)
        .await
        .unwrap();
    assert_eq!(fields.len(), 1);

    for bad in ["title", "property:nope", ""] {
        let err = s
            .task_card_field_set(id.clone(), bad.into(), Some(true))
            .await
            .unwrap_err();
        assert_eq!(err.code(), "invalid_card_field", "{bad}");
    }
}

#[tokio::test]
async fn cards_carry_their_checklist_parents_first() {
    let s = store().await;
    let (work, _) = board(&s, "Work").await;
    let t = task(&s, "Ship", vec![on(&work, None)]).await;
    let id = t.task.id.clone();
    let parent = s
        .checklist_add(id.clone(), None, "Prepare".into(), Placement::End)
        .await
        .unwrap();
    s.checklist_add(
        id.clone(),
        Some(parent.id.clone()),
        "Pack".into(),
        Placement::End,
    )
    .await
    .unwrap();
    s.checklist_add(id.clone(), None, "Send".into(), Placement::End)
        .await
        .unwrap();
    s.checklist_toggle(parent.id.clone(), true).await.unwrap();

    let view = s.board_view(work.id).await.unwrap();
    let card = view.cards.iter().find(|c| c.task.id == id).unwrap();
    let items: Vec<(&str, bool)> = card
        .checklist
        .iter()
        .map(|i| (i.text.as_str(), i.done))
        .collect();
    assert_eq!(items, [("Prepare", true), ("Send", false), ("Pack", true)]);
    assert_eq!((card.checklist_done, card.checklist_total), (2, 3));
}
