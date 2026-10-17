//! The product rules from docs/SPEC.md, exercised through the Store API against an
//! in-memory database.

mod common;

use clueless_core::model::*;
use clueless_core::order::Placement;
use common::*;
use serde_json::json;

#[tokio::test]
async fn task_on_two_boards_has_independent_placement_and_shared_values() {
    let s = store().await;
    let (work, work_cols) = board(&s, "Work").await;
    let (home, home_cols) = board(&s, "Home").await;
    let prio = s
        .property_create(CreatePropertyInput {
            name: "Priority".into(),
            kind: PropertyType::Select,
            config: None,
            options: vec![
                NewOptionSpec {
                    label: "High".into(),
                    color_key: "signal".into(),
                },
                NewOptionSpec {
                    label: "Low".into(),
                    color_key: "indigo".into(),
                },
            ],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let high = prio.options[0].id.clone();

    let first = task(&s, "First", vec![on(&work, None)]).await;
    let shared = task(
        &s,
        "Shared",
        vec![on(&work, None), on(&home, Some(&home_cols[1]))],
    )
    .await;
    assert_eq!(shared.memberships.len(), 2);

    // Independent column and position per board.
    s.task_move(
        shared.task.id.clone(),
        work.id.clone(),
        work_cols[0].id.clone(),
        Placement::Before(first.task.id.clone()),
    )
    .await
    .unwrap();
    let on_work = membership(&s, &shared.task.id, &work.id).await;
    let on_home = membership(&s, &shared.task.id, &home.id).await;
    assert_eq!(on_work.column_id, work_cols[0].id);
    assert_eq!(on_home.column_id, home_cols[1].id);
    assert_eq!(layout(&s, &work.id).await[0].1, vec!["Shared", "First"]);

    // One value, visible from both boards.
    s.property_value_set(shared.task.id.clone(), prio.id.clone(), json!(high))
        .await
        .unwrap();
    for b in [&work, &home] {
        let view = s.board_view(b.id.clone()).await.unwrap();
        let card = view
            .cards
            .iter()
            .find(|c| c.task.id == shared.task.id)
            .unwrap();
        assert_eq!(card.values.get(&prio.id), Some(&json!(high)));
    }

    // Global fields stay in sync: renaming from anywhere renames everywhere.
    s.task_update(
        shared.task.id.clone(),
        UpdateTaskInput {
            title: Some("Renamed".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(layout(&s, &home.id).await[1]
        .1
        .contains(&"Renamed".to_string()));
}

#[tokio::test]
async fn removing_a_property_from_a_board_keeps_the_value() {
    let s = store().await;
    let (b, _) = board(&s, "Work").await;
    let est = s
        .property_create(CreatePropertyInput {
            name: "Estimate".into(),
            kind: PropertyType::Number,
            config: Some(json!({ "unit": "h" })),
            options: vec![],
            placement: Placement::End,
        })
        .await
        .unwrap();
    s.board_property_set(SetBoardPropertyInput {
        board_id: b.id.clone(),
        property_id: est.id.clone(),
        show_on_card: None,
        show_in_list: None,
    })
    .await
    .unwrap();
    let t = task(&s, "T", vec![on(&b, None)]).await;
    s.property_value_set(t.task.id.clone(), est.id.clone(), json!(3))
        .await
        .unwrap();
    assert_eq!(
        s.board_view(b.id.clone()).await.unwrap().properties.len(),
        1
    );

    s.board_property_remove(b.id.clone(), est.id.clone())
        .await
        .unwrap();

    let view = s.board_view(b.id.clone()).await.unwrap();
    assert!(view.properties.is_empty());
    let detail = s.task_get(t.task.id.clone()).await.unwrap();
    assert_eq!(detail.values.len(), 1);
    assert_eq!(detail.values[0].value, json!(3.0));
}

#[tokio::test]
async fn removing_a_task_from_one_board_keeps_it_on_the_others() {
    let s = store().await;
    let (a, _) = board(&s, "A").await;
    let (b, _) = board(&s, "B").await;
    let t = task(&s, "T", vec![on(&a, None), on(&b, None)]).await;

    s.task_remove_from_board(t.task.id.clone(), a.id.clone())
        .await
        .unwrap();

    let detail = s.task_get(t.task.id.clone()).await.unwrap();
    assert_eq!(detail.memberships.len(), 1);
    assert_eq!(detail.memberships[0].board_id, b.id);
    assert!(s.board_view(a.id.clone()).await.unwrap().cards.is_empty());
    assert_eq!(s.board_view(b.id.clone()).await.unwrap().cards.len(), 1);
}

#[tokio::test]
async fn archiving_a_board_leaves_its_tasks_in_all_tasks() {
    let s = store().await;
    let (b, _) = board(&s, "Old project").await;
    task(&s, "Keep me", vec![on(&b, None)]).await;
    task(&s, "No board", vec![]).await;

    s.board_set_archived(b.id.clone(), true).await.unwrap();

    assert!(s.boards_list(false).await.unwrap().is_empty());
    assert_eq!(s.boards_list(true).await.unwrap().len(), 1);
    let all = s.tasks_list(TaskFilter::default()).await.unwrap();
    let titles: Vec<_> = all.iter().map(|t| t.task.title.as_str()).collect();
    assert!(titles.contains(&"Keep me") && titles.contains(&"No board"));
    let orphans = s
        .tasks_list(TaskFilter {
            without_board: Some(true),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(orphans.len(), 1);
    assert_eq!(orphans[0].task.title, "No board");
    // Archived boards don't accept new tasks.
    let err = s
        .task_create(CreateTaskInput {
            title: "x".into(),
            boards: vec![on(&b, None)],
            ..Default::default()
        })
        .await
        .unwrap_err();
    assert_eq!(err.code(), "board_archived");
}

#[tokio::test]
async fn completing_moves_the_task_into_marks_complete_columns_on_every_board() {
    let s = store().await;
    let (a, a_cols) = board(&s, "A").await;
    let (b, b_cols) = board(&s, "B").await;
    // A board without a "marks complete" column never moves cards.
    let plain = s
        .board_create(CreateBoardInput {
            name: "Plain".into(),
            color_key: "lime".into(),
            columns: vec![NewColumnSpec {
                name: "List".into(),
                ..Default::default()
            }],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let existing_done = task(&s, "Already done", vec![on(&b, Some(&b_cols[2]))]).await;
    let t = task(
        &s,
        "T",
        vec![on(&a, Some(&a_cols[1])), on(&b, None), on(&plain, None)],
    )
    .await;
    assert!(s
        .task_get(existing_done.task.id.clone())
        .await
        .unwrap()
        .task
        .completed_at
        .is_some());

    // Drag into Done on board A completes the task globally.
    s.task_move(
        t.task.id.clone(),
        a.id.clone(),
        a_cols[2].id.clone(),
        Placement::End,
    )
    .await
    .unwrap();
    let detail = s.task_get(t.task.id.clone()).await.unwrap();
    assert!(detail.task.completed_at.is_some());
    assert_eq!(
        membership(&s, &t.task.id, &a.id).await.column_id,
        a_cols[2].id
    );
    // ...and lands at the top of Done on board B.
    assert_eq!(
        membership(&s, &t.task.id, &b.id).await.column_id,
        b_cols[2].id
    );
    assert_eq!(layout(&s, &b.id).await[2].1, vec!["T", "Already done"]);
    let plain_col = s.board_view(plain.id.clone()).await.unwrap().columns[0]
        .id
        .clone();
    assert_eq!(
        membership(&s, &t.task.id, &plain.id).await.column_id,
        plain_col
    );

    // Moving it out of Done on board B re-opens it; on A it goes to the top of To do.
    s.task_move(
        t.task.id.clone(),
        b.id.clone(),
        b_cols[1].id.clone(),
        Placement::End,
    )
    .await
    .unwrap();
    assert!(s
        .task_get(t.task.id.clone())
        .await
        .unwrap()
        .task
        .completed_at
        .is_none());
    assert_eq!(
        membership(&s, &t.task.id, &a.id).await.column_id,
        a_cols[0].id
    );
    assert_eq!(
        membership(&s, &t.task.id, &b.id).await.column_id,
        b_cols[1].id
    );

    // The checkbox (no origin board) moves every board.
    s.task_set_completed(t.task.id.clone(), true).await.unwrap();
    assert_eq!(
        membership(&s, &t.task.id, &a.id).await.column_id,
        a_cols[2].id
    );
    assert_eq!(
        membership(&s, &t.task.id, &b.id).await.column_id,
        b_cols[2].id
    );
    s.task_set_completed(t.task.id.clone(), false)
        .await
        .unwrap();
    assert_eq!(
        membership(&s, &t.task.id, &a.id).await.column_id,
        a_cols[0].id
    );
    assert_eq!(
        membership(&s, &t.task.id, &b.id).await.column_id,
        b_cols[0].id
    );

    // A completed task added to a board goes into its Done column.
    s.task_set_completed(t.task.id.clone(), true).await.unwrap();
    let (c, c_cols) = board(&s, "C").await;
    s.task_add_to_board(t.task.id.clone(), on(&c, Some(&c_cols[0])))
        .await
        .unwrap();
    assert_eq!(
        membership(&s, &t.task.id, &c.id).await.column_id,
        c_cols[2].id
    );
}

#[tokio::test]
async fn toggling_marks_complete_does_not_retroactively_complete() {
    let s = store().await;
    let (b, cols) = board(&s, "B").await;
    let t = task(&s, "T", vec![on(&b, Some(&cols[1]))]).await;
    s.column_update(
        cols[1].id.clone(),
        UpdateColumnInput {
            marks_complete: Some(true),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(s
        .task_get(t.task.id.clone())
        .await
        .unwrap()
        .task
        .completed_at
        .is_none());
}

#[tokio::test]
async fn checking_a_parent_cascades_to_children() {
    let s = store().await;
    let t = task(&s, "T", vec![]).await;
    let id = t.task.id.clone();
    let parent = s
        .checklist_add(id.clone(), None, "Parent".into(), Placement::End)
        .await
        .unwrap();
    let child = s
        .checklist_add(
            id.clone(),
            Some(parent.id.clone()),
            "Child".into(),
            Placement::End,
        )
        .await
        .unwrap();
    let grandchild = s
        .checklist_add(
            id.clone(),
            Some(child.id.clone()),
            "Grandchild".into(),
            Placement::End,
        )
        .await
        .unwrap();
    let sibling = s
        .checklist_add(id.clone(), None, "Other".into(), Placement::End)
        .await
        .unwrap();

    let done = |items: &[ChecklistItem], id: &str| items.iter().find(|i| i.id == id).unwrap().done;

    // Checking the parent checks its whole subtree, nothing else.
    let items = s.checklist_toggle(parent.id.clone(), true).await.unwrap();
    assert!(done(&items, &parent.id) && done(&items, &child.id) && done(&items, &grandchild.id));
    assert!(!done(&items, &sibling.id));

    // Unchecking a grandchild unchecks its ancestors, not its siblings' subtrees.
    let items = s
        .checklist_toggle(grandchild.id.clone(), false)
        .await
        .unwrap();
    assert!(!done(&items, &grandchild.id) && !done(&items, &child.id) && !done(&items, &parent.id));

    // Checking the last open child does not auto-check the parent.
    let items = s.checklist_toggle(child.id.clone(), true).await.unwrap();
    assert!(done(&items, &child.id) && done(&items, &grandchild.id));
    assert!(!done(&items, &parent.id));

    // Adding an open child under a done parent re-opens the parent.
    s.checklist_toggle(parent.id.clone(), true).await.unwrap();
    s.checklist_add(
        id.clone(),
        Some(parent.id.clone()),
        "New".into(),
        Placement::End,
    )
    .await
    .unwrap();
    let items = s.task_get(id.clone()).await.unwrap().checklist;
    assert!(!done(&items, &parent.id));

    // An item cannot move under its own descendant.
    let err = s
        .checklist_move(
            parent.id.clone(),
            Some(grandchild.id.clone()),
            Placement::End,
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_parent");

    // Deleting a parent removes its subtree.
    s.checklist_delete(parent.id.clone()).await.unwrap();
    let items = s.task_get(id).await.unwrap().checklist;
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, sibling.id);
}

#[tokio::test]
async fn deleting_a_column_requires_a_target_and_moves_cards() {
    let s = store().await;
    let (b, cols) = board(&s, "B").await;
    let t = task(&s, "T", vec![on(&b, Some(&cols[1]))]).await;
    let err = s.column_delete(cols[1].id.clone(), None).await.unwrap_err();
    assert_eq!(err.code(), "column_not_empty");
    // Moving into a "marks complete" column applies completion.
    s.column_delete(cols[1].id.clone(), Some(cols[2].id.clone()))
        .await
        .unwrap();
    let detail = s.task_get(t.task.id.clone()).await.unwrap();
    assert_eq!(detail.memberships[0].column_id, cols[2].id);
    assert!(detail.task.completed_at.is_some());
    assert_eq!(s.board_view(b.id.clone()).await.unwrap().columns.len(), 2);
}

#[tokio::test]
async fn deleting_an_option_removes_it_from_values() {
    let s = store().await;
    let tags = s
        .property_create(CreatePropertyInput {
            name: "Tags".into(),
            kind: PropertyType::MultiSelect,
            config: None,
            options: vec![
                NewOptionSpec {
                    label: "a".into(),
                    color_key: "signal".into(),
                },
                NewOptionSpec {
                    label: "b".into(),
                    color_key: "cobalt".into(),
                },
            ],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let (a, b) = (tags.options[0].id.clone(), tags.options[1].id.clone());
    let t1 = task(&s, "one", vec![]).await;
    let t2 = task(&s, "two", vec![]).await;
    s.property_value_set(t1.task.id.clone(), tags.id.clone(), json!([a, b, a]))
        .await
        .unwrap();
    s.property_value_set(t2.task.id.clone(), tags.id.clone(), json!([a]))
        .await
        .unwrap();

    s.option_delete(a.clone()).await.unwrap();

    assert_eq!(
        s.task_get(t1.task.id.clone()).await.unwrap().values[0].value,
        json!([b])
    );
    assert!(s
        .task_get(t2.task.id.clone())
        .await
        .unwrap()
        .values
        .is_empty());
}

#[tokio::test]
async fn property_values_are_validated_per_type() {
    let s = store().await;
    let t = task(&s, "T", vec![]).await;
    let mk =
        |name: &str, kind: PropertyType, config: Option<serde_json::Value>| CreatePropertyInput {
            name: name.into(),
            kind,
            config,
            options: vec![],
            placement: Placement::End,
        };
    let slider = s
        .property_create(mk(
            "Effort",
            PropertyType::Slider,
            Some(json!({ "min": 0, "max": 1, "step": 0.25 })),
        ))
        .await
        .unwrap();
    let url = s
        .property_create(mk("Link", PropertyType::Url, None))
        .await
        .unwrap();
    let date = s
        .property_create(mk("Start", PropertyType::Date, None))
        .await
        .unwrap();
    let person = s
        .property_create(mk("Reviewer", PropertyType::Person, None))
        .await
        .unwrap();
    let check = s
        .property_create(mk("Billable", PropertyType::Checkbox, None))
        .await
        .unwrap();

    let id = t.task.id.clone();
    let set =
        |p: &PropertyDef, v: serde_json::Value| s.property_value_set(id.clone(), p.id.clone(), v);

    assert_eq!(
        set(&slider, json!(0.3)).await.unwrap().unwrap().value,
        json!(0.25)
    );
    assert_eq!(
        set(&slider, json!(2)).await.unwrap_err().code(),
        "invalid_property_value"
    );
    assert!(set(&url, json!("https://example.com/x")).await.is_ok());
    assert!(set(&url, json!("javascript:alert(1)")).await.is_err());
    assert!(set(&date, json!("2026-10-16")).await.is_ok());
    assert!(set(&date, json!("16/10/2026")).await.is_err());
    let me = s.person_get_me().await.unwrap();
    assert!(set(&person, json!(me.id)).await.is_ok());
    assert_eq!(
        set(&person, json!("nobody")).await.unwrap_err().code(),
        "not_found"
    );
    assert!(set(&check, json!("yes")).await.is_err());
    // null clears.
    assert!(set(&check, json!(true)).await.unwrap().is_some());
    assert!(set(&check, serde_json::Value::Null)
        .await
        .unwrap()
        .is_none());

    // Slider config is validated too.
    assert!(s
        .property_create(mk(
            "Bad",
            PropertyType::Slider,
            Some(json!({ "min": 5, "max": 1 }))
        ))
        .await
        .is_err());
}

#[tokio::test]
async fn people_registry_and_me() {
    let s = store().await;
    let me = s.person_get_me().await.unwrap();
    assert!(me.is_me);
    assert_eq!(
        s.person_delete(me.id.clone()).await.unwrap_err().code(),
        "cannot_delete_me"
    );

    let anna = s
        .person_create(PersonInput {
            display_name: "  Anna Berg ".into(),
            organization: Some("Acme".into()),
            email: Some(" ".into()),
            aliases: vec!["Anna".into(), "anna".into(), "AB".into()],
            notes: None,
        })
        .await
        .unwrap();
    assert_eq!(anna.display_name, "Anna Berg");
    assert_eq!(anna.email, None);
    assert_eq!(anna.aliases, vec!["Anna", "AB"]);
    let people = s.people_list().await.unwrap();
    assert!(people[0].is_me);

    // Deleting a person unassigns their tasks.
    let t = s
        .task_create(CreateTaskInput {
            title: "Review".into(),
            assignee_person_id: Some(anna.id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    s.person_delete(anna.id.clone()).await.unwrap();
    assert_eq!(
        s.task_get(t.task.id.clone())
            .await
            .unwrap()
            .task
            .assignee_person_id,
        None
    );
}

#[tokio::test]
async fn due_dates_and_patches() {
    let s = store().await;
    let t = task(&s, "T", vec![]).await;
    let id = t.task.id.clone();
    let updated = s
        .task_update(
            id.clone(),
            UpdateTaskInput {
                due_at: Some(Some("2026-11-01".into())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(updated.due_at.as_deref(), Some("2026-11-01"));
    assert!(!updated.due_has_time);
    let err = s
        .task_update(
            id.clone(),
            UpdateTaskInput {
                due_at: Some(Some("2026-11-01".into())),
                due_has_time: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_due");
    let timed = s
        .task_update(
            id.clone(),
            UpdateTaskInput {
                due_at: Some(Some("2026-11-01T09:30:00Z".into())),
                due_has_time: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(timed.due_has_time);
    let cleared = s
        .task_update(
            id.clone(),
            UpdateTaskInput {
                due_at: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(cleared.due_at, None);
    assert!(!cleared.due_has_time);
    assert_eq!(
        s.task_update(
            id,
            UpdateTaskInput {
                title: Some("  ".into()),
                ..Default::default()
            }
        )
        .await
        .unwrap_err()
        .code(),
        "title_required"
    );
}

#[tokio::test]
async fn full_text_search_keeps_swedish_letters_distinct() {
    let s = store().await;
    task(&s, "Boka möte med leverantören", vec![]).await;
    task(&s, "Mota bort spam", vec![]).await;
    let t = s
        .task_create(CreateTaskInput {
            title: "Budget".into(),
            description_md: Some("Stäm av **årsbudget** med ekonomi".into()),
            ..Default::default()
        })
        .await
        .unwrap();

    let titles = |hits: Vec<SearchHit>| hits.into_iter().map(|h| h.title).collect::<Vec<_>>();
    assert_eq!(
        titles(s.search_tasks("möte".into(), None).await.unwrap()),
        vec!["Boka möte med leverantören"]
    );
    assert_eq!(
        titles(s.search_tasks("mot".into(), None).await.unwrap()),
        vec!["Mota bort spam"]
    );
    assert_eq!(
        titles(s.search_tasks("årsbud".into(), None).await.unwrap()),
        vec!["Budget"]
    );
    assert!(s.search_tasks("\"".into(), None).await.unwrap().is_empty());

    // The index follows edits and archiving.
    s.task_update(
        t.task.id.clone(),
        UpdateTaskInput {
            description_md: Some("inget".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(s
        .search_tasks("årsbud".into(), None)
        .await
        .unwrap()
        .is_empty());
    s.task_set_archived(t.task.id.clone(), true).await.unwrap();
    assert!(s
        .search_tasks("budget".into(), None)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn reordering_updates_only_the_moved_row() {
    let s = store().await;
    let (b, cols) = board(&s, "B").await;
    let mut ids = Vec::new();
    for title in ["1", "2", "3"] {
        ids.push(task(&s, title, vec![on(&b, Some(&cols[0]))]).await.task.id);
    }
    let before: Vec<String> = futures_positions(&s, &b.id, &ids).await;
    s.task_move(
        ids[2].clone(),
        b.id.clone(),
        cols[0].id.clone(),
        Placement::After(ids[0].clone()),
    )
    .await
    .unwrap();
    let after = futures_positions(&s, &b.id, &ids).await;
    assert_eq!(before[0], after[0]);
    assert_eq!(before[1], after[1]);
    assert_ne!(before[2], after[2]);
    assert_eq!(layout(&s, &b.id).await[0].1, vec!["1", "3", "2"]);
}

async fn futures_positions(
    s: &clueless_core::Store,
    board_id: &str,
    ids: &[String],
) -> Vec<String> {
    let mut out = Vec::new();
    for id in ids {
        out.push(membership(s, id, board_id).await.position);
    }
    out
}
