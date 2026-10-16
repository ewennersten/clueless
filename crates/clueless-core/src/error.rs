use serde::Serialize;
use ts_rs::TS;

/// Errors raised by the domain layer.
///
/// `Validation` and `NotFound` carry a stable `code` that the frontend maps to a
/// translated message; the `message` is for logs and developers.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("{entity} not found: {id}")]
    NotFound { entity: &'static str, id: String },

    #[error("{message}")]
    Validation { code: &'static str, message: String },

    #[error("database error: {0}")]
    Db(#[from] sqlx::Error),

    #[error("migration error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),

    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

impl CoreError {
    pub fn not_found(entity: &'static str, id: impl Into<String>) -> Self {
        CoreError::NotFound {
            entity,
            id: id.into(),
        }
    }

    pub fn invalid(code: &'static str, message: impl Into<String>) -> Self {
        CoreError::Validation {
            code,
            message: message.into(),
        }
    }

    /// Stable machine-readable code, used as an i18n key on the frontend.
    pub fn code(&self) -> &'static str {
        match self {
            CoreError::NotFound { .. } => "not_found",
            CoreError::Validation { code, .. } => code,
            CoreError::Db(_) | CoreError::Migrate(_) => "database",
            CoreError::Json(_) => "invalid_json",
        }
    }
}

pub type Result<T> = std::result::Result<T, CoreError>;

/// Error shape returned by every Clueless Tauri command.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct CommandError {
    pub code: String,
    pub message: String,
}

impl From<CoreError> for CommandError {
    fn from(err: CoreError) -> Self {
        CommandError {
            code: err.code().to_string(),
            message: err.to_string(),
        }
    }
}
