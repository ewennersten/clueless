/// Local LLMs for meeting analysis: the built-in llama.cpp engine (`summary_engine`)
/// and the client that talks to it or to Ollama (`llm_client`).
pub mod llm_client;
pub mod summary_engine;

pub use llm_client::LLMProvider;
