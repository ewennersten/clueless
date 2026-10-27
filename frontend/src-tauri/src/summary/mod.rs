/// Summary module - handles all meeting summary generation functionality
///
/// This module contains:
/// - LLM client for the local providers (built-in engine and Ollama)
/// - Processor for chunking transcripts and generating summaries
/// - Templates for structured meeting summary generation
/// - Template commands for the frontend

// The summary pipeline has no caller until the phase 2 extraction task wires it up again.
#[allow(dead_code)]
pub mod llm_client;
#[allow(dead_code)]
pub mod processor;
pub mod summary_engine;
pub mod template_commands;
pub mod templates;

// Re-export template commands
pub use template_commands::{
    __cmd__api_get_template_details, __cmd__api_list_templates, __cmd__api_validate_template,
    __tauri_command_name_api_get_template_details, __tauri_command_name_api_list_templates,
    __tauri_command_name_api_validate_template,
    api_get_template_details, api_list_templates, api_validate_template,
};

// Re-export commonly used items
pub use llm_client::LLMProvider;
pub use processor::{chunk_text, extract_meeting_name_from_markdown, rough_token_count};
