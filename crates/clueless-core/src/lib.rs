//! Clueless domain model and persistence.
//!
//! Product rules are specified in `docs/SPEC.md`. The layering is:
//! - [`repo`]: one module per aggregate, working on a `&mut SqliteConnection` inside a
//!   caller-owned transaction. Every mutating function writes `activity_log`.
//! - [`store::Store`]: the transaction boundary, one method per Tauri command.
//! - [`model`]: types shared with the frontend (exported to TypeScript with ts-rs).

pub mod activity;
pub mod correct;
pub mod db;
pub mod error;
pub mod extract;
pub mod model;
pub mod order;
pub mod repo;
pub mod store;
pub mod util;
pub mod vocabulary_prompt;

pub use error::{CommandError, CoreError, Result};
pub use store::Store;

/// All migrations of the app database, Meetily's baseline included.
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");
