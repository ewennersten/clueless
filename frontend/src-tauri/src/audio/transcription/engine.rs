// audio/transcription/engine.rs
//
// TranscriptionEngine enum and loading the live model of a recording.

use super::provider::TranscriptionProvider;
use log::info;
use std::sync::Arc;

// ============================================================================
// TRANSCRIPTION ENGINE ENUM
// ============================================================================

// Transcription engine abstraction to support multiple providers
#[derive(Clone)]
pub enum TranscriptionEngine {
    Whisper(Arc<crate::whisper_engine::WhisperEngine>),  // Direct access (backward compat)
    Parakeet(Arc<crate::parakeet_engine::ParakeetEngine>), // Direct access (backward compat)
    Provider(Arc<dyn TranscriptionProvider>),  // Trait-based (preferred for new code)
}

impl TranscriptionEngine {
    /// Check if the engine has a model loaded
    pub async fn is_model_loaded(&self) -> bool {
        match self {
            Self::Whisper(engine) => engine.is_model_loaded().await,
            Self::Parakeet(engine) => engine.is_model_loaded().await,
            Self::Provider(provider) => provider.is_model_loaded().await,
        }
    }

    /// Get the current model name
    pub async fn get_current_model(&self) -> Option<String> {
        match self {
            Self::Whisper(engine) => engine.get_current_model().await,
            Self::Parakeet(engine) => engine.get_current_model().await,
            Self::Provider(provider) => provider.get_current_model().await,
        }
    }

    /// Get the provider name for logging
    pub fn provider_name(&self) -> &str {
        match self {
            Self::Whisper(_) => "Whisper (direct)",
            Self::Parakeet(_) => "Parakeet (direct)",
            Self::Provider(provider) => provider.provider_name(),
        }
    }

    /// Free the model's memory (after a recording).
    pub async fn unload_model(&self) {
        match self {
            Self::Whisper(engine) => {
                engine.unload_model().await;
            }
            Self::Parakeet(engine) => {
                engine.unload_model().await;
            }
            Self::Provider(_) => {}
        }
    }
}

// ============================================================================
// LIVE MODEL
// ============================================================================

/// Load `model` (a meetings live model, see `meetings::models`) into its engine.
/// Live models run on Parakeet; a Whisper model name falls back to the Whisper engine.
pub async fn load_live_engine(model: &str) -> Result<TranscriptionEngine, String> {
    if crate::meetings::models::uses_whisper(model) {
        crate::whisper_engine::commands::whisper_init().await?;
        let engine = crate::whisper_engine::commands::WHISPER_ENGINE
            .lock()
            .unwrap()
            .clone()
            .ok_or("Whisper engine is not initialized")?;
        engine
            .discover_models()
            .await
            .map_err(|e| format!("Failed to discover Whisper models: {e}"))?;
        if engine.get_current_model().await.as_deref() != Some(model) {
            engine
                .load_model(model)
                .await
                .map_err(|e| format!("Failed to load model '{model}': {e}"))?;
        }
        info!("Live model '{model}' ready on Whisper");
        Ok(TranscriptionEngine::Whisper(engine))
    } else {
        crate::parakeet_engine::commands::parakeet_init().await?;
        let engine = crate::parakeet_engine::commands::PARAKEET_ENGINE
            .lock()
            .unwrap()
            .clone()
            .ok_or("Parakeet engine is not initialized")?;
        engine
            .discover_models()
            .await
            .map_err(|e| format!("Failed to discover Parakeet models: {e}"))?;
        // Skips the reload when `model` is already loaded.
        engine
            .load_model(model)
            .await
            .map_err(|e| format!("Failed to load model '{model}': {e}"))?;
        info!("Live model '{model}' ready on Parakeet");
        Ok(TranscriptionEngine::Parakeet(engine))
    }
}
