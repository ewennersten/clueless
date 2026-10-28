//! The summary model behind one small trait, answering only in schema-constrained JSON:
//! a GBNF grammar for the built-in engine, a JSON schema for Ollama.

use std::path::PathBuf;

use async_trait::async_trait;
use tauri::{AppHandle, Manager, Runtime};

use crate::database::repositories::setting::SettingsRepository;
use crate::state::AppState;
use crate::summary::llm_client::{generate_summary, LLMProvider};
use crate::summary::summary_engine::generate_with_builtin;
use crate::summary::summary_engine::models::get_model_path;

/// What the answer must look like.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    /// `clueless_core::extract::ChunkExtraction`
    Chunk,
    /// `clueless_core::extract::SummaryOutput`
    Summary,
}

impl Shape {
    pub fn grammar(self) -> &'static str {
        match self {
            Shape::Chunk => include_str!("extract.gbnf"),
            Shape::Summary => include_str!("summary.gbnf"),
        }
    }

    pub fn schema(self) -> &'static str {
        match self {
            Shape::Chunk => include_str!("extract.schema.json"),
            Shape::Summary => include_str!("summary.schema.json"),
        }
    }

    /// The OpenAI-compatible `response_format` Ollama takes.
    pub fn response_format(self) -> serde_json::Value {
        let schema: serde_json::Value =
            serde_json::from_str(self.schema()).expect("bundled schema is valid JSON");
        let name = match self {
            Shape::Chunk => "extraction",
            Shape::Summary => "summary",
        };
        serde_json::json!({ "type": "json_schema", "json_schema": { "name": name, "schema": schema } })
    }
}

#[async_trait]
#[allow(clippy::double_must_use)] // async_trait adds #[must_use] to the boxed futures
pub trait Llm: Send + Sync {
    /// The model's answer as JSON text in `shape`; parsing is the caller's job.
    async fn complete_json(&self, system: &str, user: &str, shape: Shape) -> Result<String, String>;
}

/// The summary provider and model chosen in settings.
pub struct ConfiguredLlm {
    provider: LLMProvider,
    model: String,
    ollama_endpoint: Option<String>,
    app_data_dir: PathBuf,
    client: reqwest::Client,
}

impl ConfiguredLlm {
    /// Async because the settings live in the database.
    pub async fn from_settings<R: Runtime>(app: &AppHandle<R>) -> Result<Self, String> {
        let state = app.try_state::<AppState>().ok_or("the database is not ready")?;
        let setting = SettingsRepository::get_model_config(state.db_manager.pool())
            .await
            .map_err(|e| format!("could not read the summary model settings: {e}"))?
            .ok_or("no summary model is configured")?;
        let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        Self::new(&setting.provider, &setting.model, setting.ollama_endpoint, app_data_dir)
    }

    /// `provider` as stored in settings ("builtin-ai", "ollama"); the evaluation
    /// harness builds one without an app.
    pub fn new(
        provider: &str,
        model: &str,
        ollama_endpoint: Option<String>,
        app_data_dir: PathBuf,
    ) -> Result<Self, String> {
        let provider = LLMProvider::from_str(provider)?;
        if model.trim().is_empty() {
            return Err("no summary model is configured".into());
        }
        Ok(Self {
            provider,
            model: model.to_string(),
            ollama_endpoint: ollama_endpoint.filter(|e| !e.trim().is_empty()),
            app_data_dir,
            client: reqwest::Client::new(),
        })
    }

    /// False when the built-in model's file is not downloaded. Ollama's models are the
    /// user's own and are not checked.
    pub fn is_ready(&self) -> bool {
        match self.provider {
            LLMProvider::BuiltInAI => get_model_path(&self.app_data_dir, &self.model).is_ok_and(|p| p.exists()),
            LLMProvider::Ollama => true,
        }
    }
}

#[async_trait]
impl Llm for ConfiguredLlm {
    async fn complete_json(&self, system: &str, user: &str, shape: Shape) -> Result<String, String> {
        match self.provider {
            LLMProvider::BuiltInAI => generate_with_builtin(
                &self.app_data_dir,
                &self.model,
                system,
                user,
                None,
                Some(shape.grammar()),
            )
            .await
            .map_err(|e| e.to_string()),
            LLMProvider::Ollama => generate_summary(
                &self.client,
                &self.provider,
                &self.model,
                system,
                user,
                self.ollama_endpoint.as_deref(),
                None,
                None,
                Some(shape.response_format()),
            )
            .await
            .map(|completion| completion.content),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use clueless_core::extract::{ChunkExtraction, SummaryOutput};
    use serde_json::{json, Value};

    /// The smallest value a schema accepts: required keys only, empty strings, and
    /// one element per array so nested objects are covered too.
    fn minimal(schema: &Value) -> Value {
        match schema["type"].as_str() {
            Some("object") => {
                let properties = schema["properties"].as_object().unwrap();
                let required: Vec<&str> =
                    schema["required"].as_array().unwrap().iter().map(|k| k.as_str().unwrap()).collect();
                assert_eq!(schema["additionalProperties"], json!(false));
                assert_eq!(
                    properties.keys().map(String::as_str).collect::<std::collections::BTreeSet<_>>(),
                    required.iter().copied().collect(),
                    "every property is required"
                );
                Value::Object(required.iter().map(|k| (k.to_string(), minimal(&properties[*k]))).collect())
            }
            Some("array") => json!([minimal(&schema["items"])]),
            Some("string") => json!(""),
            other => panic!("unexpected schema type {other:?}"),
        }
    }

    fn sample(shape: Shape) -> Value {
        minimal(&serde_json::from_str(shape.schema()).unwrap())
    }

    #[test]
    fn schemas_match_raw_structs() {
        let chunk = sample(Shape::Chunk);
        let parsed: ChunkExtraction = serde_json::from_value(chunk.clone()).unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), chunk);

        let summary = sample(Shape::Summary);
        let parsed: SummaryOutput = serde_json::from_value(summary.clone()).unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), summary);

        let extra = r#"{"summary":"","decisions":[],"questions":[],"tasks":[],"x":1}"#;
        assert!(serde_json::from_str::<ChunkExtraction>(extra).is_err());
    }

    #[test]
    fn grammars_name_exactly_the_schema_keys() {
        for shape in [Shape::Chunk, Shape::Summary] {
            let mut keys = std::collections::BTreeSet::new();
            collect_keys(&sample(shape), &mut keys);
            // Key literals look like "\"name\":" in GBNF.
            let grammar_keys: std::collections::BTreeSet<String> = shape
                .grammar()
                .split("\"\\\"")
                .filter_map(|piece| piece.split_once("\\\":\"").map(|(key, _)| key))
                .filter(|key| key.chars().all(|c| c.is_ascii_lowercase() || c == '_'))
                .map(String::from)
                .collect();
            assert_eq!(grammar_keys, keys, "{shape:?}");
        }
    }

    fn collect_keys(value: &Value, keys: &mut std::collections::BTreeSet<String>) {
        match value {
            Value::Object(map) => map.iter().for_each(|(k, v)| {
                keys.insert(k.clone());
                collect_keys(v, keys);
            }),
            Value::Array(items) => items.iter().for_each(|v| collect_keys(v, keys)),
            _ => {}
        }
    }

    #[test]
    fn response_format_names_the_shape() {
        let format = Shape::Chunk.response_format();
        assert_eq!(format["type"], "json_schema");
        assert_eq!(format["json_schema"]["name"], "extraction");
        assert_eq!(format["json_schema"]["schema"]["required"][0], "summary");
        assert_eq!(Shape::Summary.response_format()["json_schema"]["name"], "summary");
    }

    #[test]
    fn missing_model_is_a_clear_error() {
        let err = ConfiguredLlm::new("ollama", " ", None, PathBuf::new()).err().unwrap();
        assert_eq!(err, "no summary model is configured");
        assert!(ConfiguredLlm::new("openai", "gpt", None, PathBuf::new()).is_err());
        assert!(ConfiguredLlm::new("builtin-ai", "qwen3.5:4b", None, PathBuf::new()).is_ok());
    }
}
