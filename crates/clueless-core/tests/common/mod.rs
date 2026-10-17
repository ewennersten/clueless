#![allow(dead_code)]

use clueless_core::model::*;
use clueless_core::order::Placement;
use clueless_core::{db, Store};

pub async fn store() -> Store {
    Store::new(db::in_memory().await.expect("in-memory database"))
}

/// A board with columns To do / Doing / Done (Done marks complete).
pub async fn board(store: &Store, name: &str) -> (Board, Vec<Column>) {
    let board = store
        .board_create(CreateBoardInput {
            name: name.into(),
            color_key: "cobalt".into(),
            columns: vec![
                NewColumnSpec {
                    name: "To do".into(),
                    ..Default::default()
                },
                NewColumnSpec {
                    name: "Doing".into(),
                    ..Default::default()
                },
                NewColumnSpec {
                    name: "Done".into(),
                    marks_complete: true,
                    ..Default::default()
                },
            ],
            placement: Placement::End,
        })
        .await
        .expect("board");
    let view = store.board_view(board.id.clone()).await.expect("view");
    (board, view.columns)
}

pub fn on(board: &Board, column: Option<&Column>) -> BoardPlacement {
    BoardPlacement {
        board_id: board.id.clone(),
        column_id: column.map(|c| c.id.clone()),
        placement: Placement::End,
    }
}

pub async fn task(store: &Store, title: &str, boards: Vec<BoardPlacement>) -> TaskDetail {
    store
        .task_create(CreateTaskInput {
            title: title.into(),
            boards,
            ..Default::default()
        })
        .await
        .expect("task")
}

pub async fn membership(store: &Store, task_id: &str, board_id: &str) -> Membership {
    store
        .task_get(task_id.into())
        .await
        .unwrap()
        .memberships
        .into_iter()
        .find(|m| m.board_id == board_id)
        .expect("membership")
}

/// Card titles per column on a board, in order.
pub async fn layout(store: &Store, board_id: &str) -> Vec<(String, Vec<String>)> {
    let view = store.board_view(board_id.into()).await.unwrap();
    view.columns
        .iter()
        .map(|col| {
            let titles = view
                .cards
                .iter()
                .filter(|c| {
                    c.memberships
                        .iter()
                        .any(|m| m.board_id == board_id && m.column_id == col.id)
                })
                .map(|c| c.task.title.clone())
                .collect();
            (col.name.clone(), titles)
        })
        .collect()
}
