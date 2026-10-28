use serde::{Deserialize, Serialize};

/// A decision or open question as the model returns it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RawItem {
    pub text: String,
    pub quote: String,
}

/// A suggested task as the model returns it. Empty strings mean "not said".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RawTask {
    pub title: String,
    pub description: String,
    /// "", "speaker" (the quote's speaker commits) or a name.
    pub owner: String,
    /// "" or the due date as said ("fredag", "4 nov").
    pub due: String,
    /// "" or one of the board names the model was given.
    pub board: String,
    pub quote: String,
}

/// The model's answer for one chunk of the transcript.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChunkExtraction {
    pub summary: String,
    pub decisions: Vec<RawItem>,
    pub questions: Vec<RawItem>,
    pub tasks: Vec<RawTask>,
}

/// The model's summary of the whole meeting.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SummaryOutput {
    pub summary: String,
}
