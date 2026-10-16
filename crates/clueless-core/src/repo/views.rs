use sqlx::SqliteConnection;

use crate::model::{BoardView, Task};
use crate::repo::{boards, columns, properties, tasks};
use crate::Result;

/// A board ready to render: columns, chosen properties and its (non-archived) cards
/// sorted by column, then position.
pub async fn board_view(conn: &mut SqliteConnection, board_id: &str) -> Result<BoardView> {
    let board = boards::get(conn, board_id).await?;
    let columns = columns::list(conn, board_id).await?;
    let properties = properties::list_for_board(conn, board_id).await?;
    let cards = sqlx::query_as::<_, Task>(
        "SELECT t.* FROM board_tasks bt
         JOIN tasks t ON t.id = bt.task_id
         JOIN board_columns c ON c.id = bt.column_id
         WHERE bt.board_id = ? AND t.archived_at IS NULL
         ORDER BY c.position, bt.position",
    )
    .bind(board_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(BoardView {
        board,
        columns,
        properties,
        cards: tasks::summaries(conn, cards).await?,
    })
}
