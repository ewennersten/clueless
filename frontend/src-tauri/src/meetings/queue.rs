//! Work after a recording: the fine pass and analysis run one meeting at a time,
//! oldest first, and wait while a recording is running.

use tokio::sync::{mpsc, watch};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Job {
    /// Fine pass on the temporary audio, then analysis.
    Full(String),
    /// Analysis of the live transcript only (no audio was kept).
    AnalysisOnly(String),
}

/// Hands finished recordings to the worker and tells it whether a recording runs.
pub struct ProcessingQueue {
    jobs: mpsc::UnboundedSender<Job>,
    recording: watch::Sender<bool>,
}

impl ProcessingQueue {
    /// The queue and the receiving end of its jobs (the worker's input).
    pub fn new() -> (Self, mpsc::UnboundedReceiver<Job>) {
        let (jobs, receiver) = mpsc::unbounded_channel();
        let (recording, _) = watch::channel(false);
        (Self { jobs, recording }, receiver)
    }

    pub fn enqueue(&self, job: Job) {
        if let Err(e) = self.jobs.send(job) {
            log::warn!("processing queue is closed, dropped {:?}", e.0);
        }
    }

    pub fn set_recording(&self, active: bool) {
        self.recording.send_replace(active);
    }

    /// Follows `set_recording`, for the worker.
    pub fn recording(&self) -> watch::Receiver<bool> {
        self.recording.subscribe()
    }
}
