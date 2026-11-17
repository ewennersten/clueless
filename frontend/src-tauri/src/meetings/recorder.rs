//! The recorder: at most one recording, owned by a meeting row. Live segments are
//! stored as they arrive, audio goes only to the meeting's temporary directory (unless
//! "never keep audio" is on), and on stop the meeting waits for the processing queue.
//!
//! [`Recorder`] holds the rules and is tested with a fake [`Capture`]; [`LiveCapture`]
//! wraps the audio pipeline (`audio::recording_commands`), and the functions at the
//! bottom are what the commands, the tray and the shortcut call.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use clueless_core::model::{
    Channel, CreateMeetingInput, Meeting, MeetingPrefs, MeetingStatus, ModelPair, NewSegment,
    Pass, RecordingStatus, Segment,
};
use clueless_core::{CommandError, Store};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::sync::{mpsc, oneshot};

use super::queue::{Job, ProcessingQueue};
use super::temp_audio::{self, ChannelWriter};
use super::{models, prefs};
use crate::audio::pipeline::AudioSink;
use crate::audio::{RecordingOptions, TranscriptUpdate};
use crate::state::AppState;

/// `{ meetingId }` after each stored segment and every status change of a meeting.
pub const MEETING_CHANGED_EVENT: &str = "clueless://meeting-changed";
/// [`RecordingStatus`] on start, pause, resume and stop.
pub const RECORDING_STATUS_EVENT: &str = "clueless://recording-status";
/// A [`CommandError`] when a start from the tray or the shortcut failed (the main
/// window toasts it; `model_missing` opens the models settings instead).
pub const RECORDING_START_FAILED_EVENT: &str = "clueless://recording-start-failed";

/// Audio capture with live transcription.
#[async_trait]
#[allow(clippy::double_must_use)] // async_trait adds #[must_use] to the boxed futures
pub trait Capture: Send + Sync + 'static {
    /// Load `live_model` and start both channels. `audio_sink` receives each channel's
    /// 16 kHz audio; `updates` receives every live transcript update until `stop` returns.
    /// Returns the opened microphone ("Name (input)"), `None` without one.
    async fn start(
        &self,
        live_model: &str,
        audio_sink: Option<AudioSink>,
        updates: mpsc::UnboundedSender<TranscriptUpdate>,
    ) -> Result<Option<String>, CommandError>;
    /// Stop capture; returns once every captured chunk is transcribed.
    async fn stop(&self);
    fn set_paused(&self, paused: bool) -> Result<(), String>;
    /// Record from `device` (`None` = the system default) from now on; returns the
    /// opened microphone. Errors: `not_recording`, `mic_unavailable`, `mic_switch_busy`.
    async fn switch_mic(&self, device: Option<String>) -> Result<String, CommandError>;
    /// Store `device` as the preferred microphone (the Settings preference).
    async fn save_mic_preference(&self, device: Option<String>);
}

pub enum Notice {
    MeetingChanged(String),
    Status(RecordingStatus),
    /// Processing finished: tell the user.
    Ready(Meeting),
}

pub type Notify = Arc<dyn Fn(Notice) + Send + Sync>;

fn error(code: &str, message: impl Into<String>) -> CommandError {
    CommandError { code: code.into(), message: message.into() }
}

fn not_recording() -> CommandError {
    error("not_recording", "no recording is running")
}

fn failed(message: impl ToString) -> CommandError {
    error("recording_failed", message.to_string())
}

/// A finished live result as a segment; partial and empty results are not stored.
pub fn live_segment(update: &TranscriptUpdate) -> Option<NewSegment> {
    if update.is_partial || update.text.trim().is_empty() {
        return None;
    }
    let channel = match update.source.as_str() {
        "mic" => Channel::Mic,
        "system" => Channel::System,
        other => {
            log::warn!("transcript update from unknown source {other:?}");
            return None;
        }
    };
    let ms = |seconds: f64| (seconds * 1000.0).round() as i64;
    Some(NewSegment {
        channel,
        pass: Pass::Live,
        start_ms: ms(update.audio_start_time),
        end_ms: ms(update.audio_end_time),
        text: update.text.clone(),
    })
}

/// The `transcript-update` listener's work for one update of `meeting_id`.
pub async fn store_live_update(
    store: &Store,
    meeting_id: &str,
    update: &TranscriptUpdate,
) -> clueless_core::Result<Option<Segment>> {
    match live_segment(update) {
        Some(segment) => store.segment_append(meeting_id.into(), segment).await.map(Some),
        None => Ok(None),
    }
}

/// Stores updates in arrival order until `close` fires and the channel is drained.
async fn write_live_segments(
    store: Store,
    meeting_id: String,
    mut updates: mpsc::UnboundedReceiver<TranscriptUpdate>,
    mut close: oneshot::Receiver<()>,
    notify: Notify,
) {
    let mut closing = false;
    loop {
        let update = if closing {
            updates.recv().await
        } else {
            tokio::select! {
                update = updates.recv() => update,
                _ = &mut close => {
                    closing = true;
                    updates.close();
                    continue;
                }
            }
        };
        let Some(update) = update else { break };
        match store_live_update(&store, &meeting_id, &update).await {
            Ok(Some(_)) => notify(Notice::MeetingChanged(meeting_id.clone())),
            Ok(None) => {}
            Err(e) => log::warn!("live segment of {meeting_id} not stored: {e}"),
        }
    }
}

struct TempAudio {
    mic: ChannelWriter,
    system: ChannelWriter,
}

/// Shared by the pipeline's sink and the recorder, which finishes the files on stop.
type SharedAudio = Arc<Mutex<Option<TempAudio>>>;

fn audio_sink(audio: SharedAudio) -> AudioSink {
    Box::new(move |channel, samples| {
        let mut guard = audio.lock().unwrap_or_else(|e| e.into_inner());
        let Some(writers) = guard.as_mut() else { return };
        let writer = match channel {
            Channel::Mic => &mut writers.mic,
            Channel::System => &mut writers.system,
        };
        if let Err(e) = writer.write(samples) {
            // The meeting keeps its live transcript; the fine pass gets what was written.
            log::warn!("temporary audio: {e}; no more audio is kept for this meeting");
            *guard = None;
        }
    })
}

fn finish_audio(audio: &SharedAudio) {
    let taken = audio.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(TempAudio { mic, system }) = taken {
        for writer in [mic, system] {
            if let Err(e) = writer.finish() {
                log::warn!("temporary audio: {e}");
            }
        }
    }
}

struct Active {
    meeting_id: String,
    started_at: String,
    paused: bool,
    mic_device: Option<String>,
    /// `None` when no audio is kept.
    audio: Option<SharedAudio>,
    writer: tokio::task::JoinHandle<()>,
    close: oneshot::Sender<()>,
}

impl Active {
    fn status(&self) -> RecordingStatus {
        RecordingStatus {
            meeting_id: Some(self.meeting_id.clone()),
            paused: self.paused,
            started_at: Some(self.started_at.clone()),
            mic_device: self.mic_device.clone(),
        }
    }
}

pub struct Recorder<C> {
    capture: C,
    queue: ProcessingQueue,
    audio_root: PathBuf,
    notify: Notify,
    /// Held for the whole of start and stop, so they never interleave.
    active: tokio::sync::Mutex<Option<Active>>,
    /// Readable without waiting for a start or stop in progress.
    status: Mutex<RecordingStatus>,
}

impl<C: Capture> Recorder<C> {
    pub fn new(capture: C, queue: ProcessingQueue, audio_root: PathBuf, notify: Notify) -> Self {
        Self {
            capture,
            queue,
            audio_root,
            notify,
            active: tokio::sync::Mutex::new(None),
            status: Mutex::new(RecordingStatus::default()),
        }
    }

    pub fn status(&self) -> RecordingStatus {
        self.status.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn publish(&self, status: RecordingStatus) {
        *self.status.lock().unwrap_or_else(|e| e.into_inner()) = status.clone();
        (self.notify)(Notice::Status(status));
    }

    /// Create a `recording` meeting and start capture. `language` `None` (or blank)
    /// means `prefs.default_language`; `missing` lists the models of a pair that are
    /// not downloaded. Errors: `already_recording`, `model_missing`, `mic_unavailable`,
    /// `recording_failed`.
    pub async fn start(
        &self,
        store: &Store,
        prefs: &MeetingPrefs,
        language: Option<String>,
        missing: impl FnOnce(&ModelPair) -> Vec<String>,
    ) -> Result<Meeting, CommandError> {
        let mut active = self.active.lock().await;
        if active.is_some() {
            return Err(error("already_recording", "a recording is already running"));
        }
        let language = language
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .unwrap_or_else(|| prefs.default_language.clone());
        let pair = models::for_language(prefs, &language);
        let missing = missing(&pair);
        if !missing.is_empty() {
            return Err(error(
                "model_missing",
                format!("not downloaded: {}", missing.join(", ")),
            ));
        }

        // Earlier meetings' processing pauses from here on.
        self.queue.set_recording(true);
        let meeting = match store.meeting_create(CreateMeetingInput { title: None, language }).await {
            Ok(meeting) => meeting,
            Err(e) => {
                self.queue.set_recording(false);
                return Err(e.into());
            }
        };
        match self.begin(store, &meeting, &pair.live, !prefs.never_keep_audio).await {
            Ok(started) => *active = Some(started),
            Err(e) => {
                self.queue.set_recording(false);
                if let Err(err) = temp_audio::delete(&self.audio_root, &meeting.id) {
                    log::warn!("temporary audio of {}: {err}", meeting.id);
                }
                if let Err(err) = store.meeting_delete(meeting.id.clone()).await {
                    log::warn!("could not remove the meeting of a failed start: {err}");
                }
                return Err(e);
            }
        }
        if let Some(started) = active.as_ref() {
            self.publish(started.status());
        }
        (self.notify)(Notice::MeetingChanged(meeting.id.clone()));
        Ok(meeting)
    }

    async fn begin(
        &self,
        store: &Store,
        meeting: &Meeting,
        live_model: &str,
        keep_audio: bool,
    ) -> Result<Active, CommandError> {
        let audio = if keep_audio {
            let dir = temp_audio::meeting_dir(&self.audio_root, &meeting.id).map_err(failed)?;
            Some(Arc::new(Mutex::new(Some(open_audio(&dir).map_err(failed)?))))
        } else {
            None
        };
        let (updates, received) = mpsc::unbounded_channel();
        let mic_device = self
            .capture
            .start(live_model, audio.clone().map(audio_sink), updates)
            .await?;
        let (close, closed) = oneshot::channel();
        let writer = tokio::spawn(write_live_segments(
            store.clone(),
            meeting.id.clone(),
            received,
            closed,
            self.notify.clone(),
        ));
        Ok(Active {
            meeting_id: meeting.id.clone(),
            started_at: meeting.started_at.clone(),
            paused: false,
            mic_device,
            audio,
            writer,
            close,
        })
    }

    /// Stop capture, store the last live segments, end the meeting and queue it
    /// (`Job::Full` with audio, `Job::AnalysisOnly` without). Error: `not_recording`.
    pub async fn stop(&self, store: &Store) -> Result<(), CommandError> {
        let mut active = self.active.lock().await;
        let stopped = active.take().ok_or_else(not_recording)?;
        self.capture.stop().await;
        let _ = stopped.close.send(());
        if let Err(e) = stopped.writer.await {
            log::warn!("live segment writer of {}: {e}", stopped.meeting_id);
        }
        if let Some(audio) = &stopped.audio {
            finish_audio(audio);
        }
        self.publish(RecordingStatus::default());

        let id = stopped.meeting_id;
        let ended = match store.meeting_end(id.clone()).await {
            Ok(_) => store
                .meeting_set_state(id.clone(), MeetingStatus::Waiting, None)
                .await
                .map(drop),
            Err(e) => Err(e),
        };
        // Queued even when the DB write failed, so the audio is still processed and deleted.
        self.queue.enqueue(match stopped.audio {
            Some(_) => Job::Full(id.clone()),
            None => Job::AnalysisOnly(id.clone()),
        });
        self.queue.set_recording(false);
        (self.notify)(Notice::MeetingChanged(id));
        ended.map_err(Into::into)
    }

    /// "Run analysis again": the meeting waits for the queue to analyse its current
    /// transcript and notes. Errors: `not_found`, `busy` (recording, or already
    /// waiting for or in processing).
    pub async fn reanalyze(&self, store: &Store, id: String) -> Result<(), CommandError> {
        let meeting = store.meeting_get(id.clone()).await?.meeting;
        if meeting.status != MeetingStatus::Ready {
            return Err(error("busy", format!("the meeting is {:?}", meeting.status)));
        }
        store.meeting_set_state(id.clone(), MeetingStatus::Waiting, None).await?;
        self.queue.enqueue(Job::AnalysisOnly(id.clone()));
        (self.notify)(Notice::MeetingChanged(id));
        Ok(())
    }

    /// Pause or resume. Error: `not_recording`.
    pub async fn set_paused(&self, paused: bool) -> Result<(), CommandError> {
        let mut active = self.active.lock().await;
        let running = active.as_mut().ok_or_else(not_recording)?;
        if running.paused != paused {
            self.capture.set_paused(paused).map_err(failed)?;
            running.paused = paused;
        }
        self.publish(running.status());
        Ok(())
    }

    /// Record from another microphone (`None` = the system default) in the same
    /// meeting and audio file, and keep it as the preferred microphone. On an error
    /// the status and the preference stay as they were. Errors: `not_recording`,
    /// `mic_unavailable`, `mic_switch_busy`.
    pub async fn switch_mic(&self, device: Option<String>) -> Result<RecordingStatus, CommandError> {
        // Blank is the system default too, and is stored as `None`.
        let device = device.filter(|d| !d.trim().is_empty());
        let meeting_id = self.active.lock().await.as_ref().ok_or_else(not_recording)?.meeting_id.clone();
        // Not under `active`: a slow device must not hold up stop or pause.
        let opened = self.capture.switch_mic(device.clone()).await?;
        let mut active = self.active.lock().await;
        let running = active
            .as_mut()
            .filter(|running| running.meeting_id == meeting_id)
            .ok_or_else(not_recording)?;
        self.capture.save_mic_preference(device).await;
        running.mic_device = Some(opened);
        let status = running.status();
        self.publish(status.clone());
        Ok(status)
    }

    /// The disconnect fallback opened `device` ("Name (input)"): the status follows;
    /// the preference stays the user's choice. Does nothing when idle.
    pub async fn follow_mic(&self, device: String) {
        if let Some(running) = self.active.lock().await.as_mut() {
            running.mic_device = Some(device);
            self.publish(running.status());
        }
    }
}

fn open_audio(dir: &Path) -> std::io::Result<TempAudio> {
    Ok(TempAudio {
        mic: ChannelWriter::create(dir, Channel::Mic)?,
        system: ChannelWriter::create(dir, Channel::System)?,
    })
}

// ---------------------------------------------------------------------------
// The app's recorder
// ---------------------------------------------------------------------------

/// The real capture: the audio pipeline with live transcription.
pub struct LiveCapture {
    app: AppHandle,
}

#[async_trait]
impl Capture for LiveCapture {
    async fn start(
        &self,
        live_model: &str,
        audio_sink: Option<AudioSink>,
        updates: mpsc::UnboundedSender<TranscriptUpdate>,
    ) -> Result<Option<String>, CommandError> {
        let options = RecordingOptions { live_model: live_model.into(), audio_sink, updates };
        crate::audio::recording_commands::start(self.app.clone(), options).await
    }

    async fn stop(&self) {
        crate::audio::recording_commands::stop(&self.app).await
    }

    fn set_paused(&self, paused: bool) -> Result<(), String> {
        crate::audio::recording_commands::set_paused(paused)
    }

    async fn switch_mic(&self, device: Option<String>) -> Result<String, CommandError> {
        crate::audio::recording_commands::switch_mic(&self.app, device).await
    }

    async fn save_mic_preference(&self, device: Option<String>) {
        use crate::audio::recording_preferences::{load_recording_preferences, save_recording_preferences, RecordingPreferences};
        let saved = match load_recording_preferences(&self.app).await {
            Ok(prefs) => {
                let prefs = RecordingPreferences { preferred_mic_device: device, ..prefs };
                save_recording_preferences(&self.app, &prefs).await
            }
            Err(e) => Err(e),
        };
        if let Err(e) = saved {
            log::warn!("the chosen microphone is not kept as the preference: {e}");
        }
    }
}

/// Managed state: the app's recorder.
pub struct MeetingsState {
    pub recorder: Recorder<LiveCapture>,
}

impl MeetingsState {
    pub fn new(app: &AppHandle, audio_root: PathBuf, queue: ProcessingQueue) -> Self {
        let capture = LiveCapture { app: app.clone() };
        Self { recorder: Recorder::new(capture, queue, audio_root, notifier(app)) }
    }
}

/// Events, tray and notifications for the recorder's and the queue's notices.
pub(crate) fn notifier<R: Runtime>(app: &AppHandle<R>) -> Notify {
    let events = app.clone();
    Arc::new(move |notice| match notice {
        Notice::MeetingChanged(meeting_id) => {
            let _ = events.emit(MEETING_CHANGED_EVENT, serde_json::json!({ "meetingId": meeting_id }));
            let app = events.clone();
            tauri::async_runtime::spawn(async move { crate::tray::refresh_inbox(&app).await });
        }
        Notice::Status(status) => {
            crate::tray::set_recording_indicator(&events, status.meeting_id.is_some());
            crate::tray::update_tray_menu(&events);
            let _ = events.emit(RECORDING_STATUS_EVENT, &status);
        }
        Notice::Ready(meeting) => {
            let prefs = prefs::load(&events);
            let failed = meeting.analysis_error.is_some();
            notify_if_ready(&prefs, || crate::notifications::meeting_ready(&events, meeting.title.as_deref(), failed));
        }
    })
}

/// Runs `send` unless the user turned "notify when a meeting is ready" off. macOS
/// Do Not Disturb is left to the system's notification center.
fn notify_if_ready(prefs: &MeetingPrefs, send: impl FnOnce()) {
    if prefs.notify_ready {
        send();
    }
}

pub(crate) fn store<R: Runtime>(app: &AppHandle<R>) -> Result<Store, CommandError> {
    app.try_state::<AppState>()
        .map(|state| Store::new(state.db_manager.pool().clone()))
        .ok_or_else(|| failed("the database is not ready"))
}

fn recorder<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, MeetingsState>, CommandError> {
    app.try_state::<MeetingsState>()
        .ok_or_else(|| failed("the recorder is not available"))
}

pub async fn start<R: Runtime>(app: &AppHandle<R>, language: Option<String>) -> Result<Meeting, CommandError> {
    let store = store(app)?;
    let prefs = prefs::load(app);
    recorder(app)?
        .recorder
        .start(&store, &prefs, language, |pair| models::missing(app, pair))
        .await
}

pub async fn stop<R: Runtime>(app: &AppHandle<R>) -> Result<(), CommandError> {
    let store = store(app)?;
    recorder(app)?.recorder.stop(&store).await
}

pub async fn set_paused<R: Runtime>(app: &AppHandle<R>, paused: bool) -> Result<(), CommandError> {
    recorder(app)?.recorder.set_paused(paused).await
}

pub async fn switch_mic<R: Runtime>(app: &AppHandle<R>, device: Option<String>) -> Result<RecordingStatus, CommandError> {
    recorder(app)?.recorder.switch_mic(device).await
}

/// See [`Recorder::follow_mic`].
pub async fn follow_mic<R: Runtime>(app: &AppHandle<R>, device: String) {
    if let Ok(state) = recorder(app) {
        state.recorder.follow_mic(device).await;
    }
}

pub async fn reanalyze<R: Runtime>(app: &AppHandle<R>, id: String) -> Result<(), CommandError> {
    let store = store(app)?;
    recorder(app)?.recorder.reanalyze(&store, id).await
}

pub fn status<R: Runtime>(app: &AppHandle<R>) -> RecordingStatus {
    recorder(app).map(|state| state.recorder.status()).unwrap_or_default()
}

/// Where a failed start from the tray or the shortcut goes: a missing model opens the
/// models settings; anything else is a toast in the main window (`None`).
fn start_failure_page(e: &CommandError) -> Option<&'static str> {
    (e.code == "model_missing").then_some("/settings#models")
}

fn show_start_failure<R: Runtime>(app: &AppHandle<R>, e: &CommandError) {
    log::warn!("recording did not start ({}): {}", e.code, e.message);
    match start_failure_page(e) {
        Some(page) => crate::tray::show_main_window_at(app, page),
        None => {
            crate::tray::focus_main_window(app);
            let _ = app.emit(RECORDING_START_FAILED_EVENT, e);
        }
    }
}

/// Start from the tray or the shortcut, and bring up the meeting page.
pub async fn start_and_show<R: Runtime>(app: &AppHandle<R>) {
    match start(app, None).await {
        Ok(meeting) => crate::tray::show_main_window_at(app, &format!("/meeting?id={}", meeting.id)),
        Err(e) => show_start_failure(app, &e),
    }
}

/// Start from the mic prompt: a failure goes where [`start_and_show`]'s does, but a
/// success leaves the main window alone so the meeting app keeps focus. Returns
/// whether it started.
pub(crate) async fn start_quietly<R: Runtime>(app: &AppHandle<R>) -> bool {
    match start(app, None).await {
        Ok(_) => true,
        Err(e) => {
            show_start_failure(app, &e);
            false
        }
    }
}

/// The recording shortcut: start when idle, stop when recording.
pub async fn toggle<R: Runtime>(app: &AppHandle<R>) {
    if status(app).meeting_id.is_some() {
        if let Err(e) = stop(app).await {
            log::warn!("recording did not stop ({}): {}", e.code, e.message);
        }
    } else {
        start_and_show(app).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    /// Samples the fake capture writes to each channel at start.
    const SAMPLES: [f32; 3] = [0.25, -0.5, 1.0];

    /// The mic the fake opens at start (and for a switch to the system default).
    const DEFAULT_MIC: &str = "MacBook Pro Microphone (input)";

    #[derive(Default)]
    struct Fake {
        started: AtomicBool,
        updates: Mutex<Option<mpsc::UnboundedSender<TranscriptUpdate>>>,
        sink: Mutex<Option<AudioSink>>,
        /// Every `switch_mic` call.
        switches: Mutex<Vec<Option<String>>>,
        /// Returned by the next `switch_mic` instead of switching.
        switch_error: Mutex<Option<CommandError>>,
        /// Every saved mic preference.
        saved: Mutex<Vec<Option<String>>>,
    }

    #[async_trait]
    impl Capture for Arc<Fake> {
        async fn start(
            &self,
            _live_model: &str,
            audio_sink: Option<AudioSink>,
            updates: mpsc::UnboundedSender<TranscriptUpdate>,
        ) -> Result<Option<String>, CommandError> {
            self.started.store(true, Ordering::SeqCst);
            if let Some(mut sink) = audio_sink {
                sink(Channel::Mic, &SAMPLES);
                sink(Channel::System, &SAMPLES);
                *self.sink.lock().unwrap() = Some(sink);
            }
            // Arrives while recording; must be stored by the time stop returns.
            updates.send(update("mic", false)).unwrap();
            *self.updates.lock().unwrap() = Some(updates);
            Ok(Some(DEFAULT_MIC.into()))
        }

        async fn stop(&self) {
            self.updates.lock().unwrap().take();
            self.sink.lock().unwrap().take();
        }

        fn set_paused(&self, _paused: bool) -> Result<(), String> {
            Ok(())
        }

        async fn switch_mic(&self, device: Option<String>) -> Result<String, CommandError> {
            self.switches.lock().unwrap().push(device.clone());
            if let Some(e) = self.switch_error.lock().unwrap().take() {
                return Err(e);
            }
            // The new mic's audio goes on in the same writer.
            if let Some(sink) = self.sink.lock().unwrap().as_mut() {
                sink(Channel::Mic, &SAMPLES);
            }
            Ok(device.unwrap_or_else(|| DEFAULT_MIC.into()))
        }

        async fn save_mic_preference(&self, device: Option<String>) {
            self.saved.lock().unwrap().push(device);
        }
    }

    fn update(source: &str, is_partial: bool) -> TranscriptUpdate {
        TranscriptUpdate {
            text: "Offerten skickas på fredag".into(),
            timestamp: "10:00:00".into(),
            source: source.into(),
            sequence_id: 1,
            chunk_start_time: 1.2346,
            is_partial,
            confidence: 0.9,
            audio_start_time: 1.2346,
            audio_end_time: 3.0,
            duration: 1.7654,
        }
    }

    struct Setup {
        recorder: Recorder<Arc<Fake>>,
        fake: Arc<Fake>,
        store: Store,
        jobs: mpsc::UnboundedReceiver<Job>,
        root: PathBuf,
        _tmp: tempfile::TempDir,
    }

    async fn setup() -> Setup {
        let tmp = tempfile::tempdir().unwrap();
        let root = temp_audio::root(tmp.path());
        let store = Store::new(clueless_core::db::in_memory().await.unwrap());
        let (queue, jobs) = ProcessingQueue::new();
        let fake = Arc::new(Fake::default());
        let recorder = Recorder::new(fake.clone(), queue, root.clone(), Arc::new(|_| {}));
        Setup { recorder, fake, store, jobs, root, _tmp: tmp }
    }

    fn none_missing(_: &ModelPair) -> Vec<String> {
        Vec::new()
    }

    #[tokio::test]
    async fn start_creates_a_recording_meeting() {
        let s = setup().await;
        let meeting = s
            .recorder
            .start(&s.store, &MeetingPrefs::default(), None, none_missing)
            .await
            .unwrap();
        assert_eq!(meeting.status, MeetingStatus::Recording);
        assert_eq!(meeting.language, "sv");
        assert!(s.fake.started.load(Ordering::SeqCst));
        assert_eq!(s.recorder.status().meeting_id.as_deref(), Some(meeting.id.as_str()));
    }

    #[tokio::test]
    async fn second_start_is_rejected() {
        let s = setup().await;
        let prefs = MeetingPrefs::default();
        s.recorder.start(&s.store, &prefs, None, none_missing).await.unwrap();
        let err = s
            .recorder
            .start(&s.store, &prefs, Some("en".into()), none_missing)
            .await
            .unwrap_err();
        assert_eq!(err.code, "already_recording");
        assert_eq!(s.store.meetings_list().await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn start_with_missing_model_fails_before_capture() {
        let s = setup().await;
        let err = s
            .recorder
            .start(&s.store, &MeetingPrefs::default(), None, |pair| vec![pair.live.clone()])
            .await
            .unwrap_err();
        assert_eq!(err.code, "model_missing");
        assert!(err.message.contains("pianissimo-sv-int8"), "{}", err.message);
        assert!(!s.fake.started.load(Ordering::SeqCst));
        assert!(s.store.meetings_list().await.unwrap().is_empty());
        assert_eq!(s.recorder.status(), RecordingStatus::default());
    }

    #[tokio::test]
    async fn stop_ends_meeting_and_enqueues() {
        let mut s = setup().await;
        let id = s
            .recorder
            .start(&s.store, &MeetingPrefs::default(), None, none_missing)
            .await
            .unwrap()
            .id;
        s.recorder.stop(&s.store).await.unwrap();

        let detail = s.store.meeting_get(id.clone()).await.unwrap();
        assert!(detail.meeting.ended_at.is_some());
        assert_eq!(detail.meeting.status, MeetingStatus::Waiting);
        assert_eq!(detail.segments.len(), 1, "the update sent while recording is stored");
        assert_eq!(s.jobs.try_recv().unwrap(), Job::Full(id.clone()));
        assert_eq!(s.recorder.status(), RecordingStatus::default());

        let dir = temp_audio::meeting_dir(&s.root, &id).unwrap();
        for channel in [Channel::Mic, Channel::System] {
            assert_eq!(temp_audio::read_channel(&dir, channel).unwrap(), Some(SAMPLES.to_vec()));
        }
        assert_eq!(s.recorder.stop(&s.store).await.unwrap_err().code, "not_recording");
    }

    #[tokio::test]
    async fn never_keep_audio_writes_nothing() {
        let mut s = setup().await;
        let prefs = MeetingPrefs { never_keep_audio: true, ..MeetingPrefs::default() };
        let id = s.recorder.start(&s.store, &prefs, None, none_missing).await.unwrap().id;
        s.recorder.stop(&s.store).await.unwrap();
        assert!(!temp_audio::meeting_dir(&s.root, &id).unwrap().exists());
        assert_eq!(s.jobs.try_recv().unwrap(), Job::AnalysisOnly(id));
    }

    #[tokio::test]
    async fn reanalyze_rejects_recording_meeting() {
        let mut s = setup().await;
        let id = s.recorder.start(&s.store, &MeetingPrefs::default(), None, none_missing).await.unwrap().id;
        assert_eq!(s.recorder.reanalyze(&s.store, id.clone()).await.unwrap_err().code, "busy");
        let missing = uuid::Uuid::new_v4().to_string();
        assert_eq!(s.recorder.reanalyze(&s.store, missing).await.unwrap_err().code, "not_found");

        s.recorder.stop(&s.store).await.unwrap();
        assert_eq!(s.jobs.try_recv().unwrap(), Job::Full(id.clone()));
        // Waiting for the queue, then processing: still busy.
        assert_eq!(s.recorder.reanalyze(&s.store, id.clone()).await.unwrap_err().code, "busy");
        s.store.meeting_set_state(id.clone(), MeetingStatus::Processing, None).await.unwrap();
        assert_eq!(s.recorder.reanalyze(&s.store, id.clone()).await.unwrap_err().code, "busy");
        assert!(s.jobs.try_recv().is_err(), "nothing queued while busy");

        s.store.meeting_set_state(id.clone(), MeetingStatus::Ready, None).await.unwrap();
        s.recorder.reanalyze(&s.store, id.clone()).await.unwrap();
        assert_eq!(s.store.meeting_get(id.clone()).await.unwrap().meeting.status, MeetingStatus::Waiting);
        assert_eq!(s.jobs.try_recv().unwrap(), Job::AnalysisOnly(id));
    }

    #[test]
    fn ready_notification_follows_the_preference() {
        let mut sent = 0;
        notify_if_ready(&MeetingPrefs { notify_ready: false, ..MeetingPrefs::default() }, || sent += 1);
        assert_eq!(sent, 0, "turned off: nothing is sent");
        notify_if_ready(&MeetingPrefs::default(), || sent += 1);
        assert_eq!(sent, 1, "on by default");
    }

    #[tokio::test]
    async fn pause_and_resume_need_a_recording() {
        let s = setup().await;
        assert_eq!(s.recorder.set_paused(true).await.unwrap_err().code, "not_recording");
        s.recorder
            .start(&s.store, &MeetingPrefs::default(), None, none_missing)
            .await
            .unwrap();
        s.recorder.set_paused(true).await.unwrap();
        assert!(s.recorder.status().paused);
        s.recorder.set_paused(false).await.unwrap();
        assert!(!s.recorder.status().paused);
    }

    const JABRA: &str = "Jabra Evolve2 65 (input)";

    #[tokio::test]
    async fn switch_mic_keeps_the_meeting_and_writer() {
        let s = setup().await;
        let id = s.recorder.start(&s.store, &MeetingPrefs::default(), None, none_missing).await.unwrap().id;
        assert_eq!(s.recorder.status().mic_device.as_deref(), Some(DEFAULT_MIC), "start reports the opened mic");

        let status = s.recorder.switch_mic(Some(JABRA.into())).await.unwrap();
        assert_eq!(status.meeting_id.as_deref(), Some(id.as_str()));
        assert_eq!(status.mic_device.as_deref(), Some(JABRA));
        assert_eq!(s.recorder.status(), status);
        assert_eq!(*s.fake.switches.lock().unwrap(), vec![Some(JABRA.to_string())]);
        assert_eq!(*s.fake.saved.lock().unwrap(), vec![Some(JABRA.to_string())]);
        assert_eq!(s.store.meetings_list().await.unwrap().len(), 1);
        let meeting = s.store.meeting_get(id.clone()).await.unwrap().meeting;
        assert_eq!(meeting.status, MeetingStatus::Recording);

        s.recorder.stop(&s.store).await.unwrap();
        // One mic file holding the audio from before and after the switch: the writer was not re-created.
        let dir = temp_audio::meeting_dir(&s.root, &id).unwrap();
        assert_eq!(temp_audio::read_channel(&dir, Channel::Mic).unwrap(), Some([SAMPLES, SAMPLES].concat()));
    }

    #[tokio::test]
    async fn switch_mic_when_idle_is_not_recording() {
        let s = setup().await;
        assert_eq!(s.recorder.switch_mic(None).await.unwrap_err().code, "not_recording");
        assert!(s.fake.switches.lock().unwrap().is_empty());
        assert!(s.fake.saved.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn failed_switch_keeps_the_current_mic() {
        let s = setup().await;
        s.recorder.start(&s.store, &MeetingPrefs::default(), None, none_missing).await.unwrap();
        let before = s.recorder.status();
        *s.fake.switch_error.lock().unwrap() = Some(error("mic_unavailable", "unplugged"));
        assert_eq!(s.recorder.switch_mic(Some(JABRA.into())).await.unwrap_err().code, "mic_unavailable");
        assert_eq!(s.recorder.status(), before);
        assert!(s.fake.saved.lock().unwrap().is_empty(), "the preference is unchanged");
    }

    #[tokio::test]
    async fn switch_while_fallback_runs_is_busy() {
        let s = setup().await;
        s.recorder.start(&s.store, &MeetingPrefs::default(), None, none_missing).await.unwrap();
        *s.fake.switch_error.lock().unwrap() = Some(error("mic_switch_busy", "a switch is running"));
        assert_eq!(s.recorder.switch_mic(Some(JABRA.into())).await.unwrap_err().code, "mic_switch_busy");
        assert_eq!(s.fake.switches.lock().unwrap().len(), 1, "not retried");
        assert_eq!(s.recorder.status().mic_device.as_deref(), Some(DEFAULT_MIC));
    }

    #[tokio::test]
    async fn blank_device_is_the_system_default() {
        let s = setup().await;
        s.recorder.start(&s.store, &MeetingPrefs::default(), None, none_missing).await.unwrap();
        let status = s.recorder.switch_mic(Some("  ".into())).await.unwrap();
        assert_eq!(status.mic_device.as_deref(), Some(DEFAULT_MIC));
        assert_eq!(*s.fake.switches.lock().unwrap(), vec![None]);
        assert_eq!(*s.fake.saved.lock().unwrap(), vec![None], "saved as the system default, not \"\"");
    }

    #[tokio::test]
    async fn status_follows_the_disconnect_fallback() {
        let s = setup().await;
        s.recorder.follow_mic(JABRA.into()).await;
        assert_eq!(s.recorder.status(), RecordingStatus::default(), "idle: nothing to follow");
        s.recorder.start(&s.store, &MeetingPrefs::default(), None, none_missing).await.unwrap();
        s.recorder.follow_mic(JABRA.into()).await;
        assert_eq!(s.recorder.status().mic_device.as_deref(), Some(JABRA));
        assert!(s.fake.saved.lock().unwrap().is_empty(), "a fallback is not the user's choice");
    }

    #[tokio::test]
    async fn switch_while_paused_stays_paused() {
        let s = setup().await;
        s.recorder.start(&s.store, &MeetingPrefs::default(), None, none_missing).await.unwrap();
        s.recorder.set_paused(true).await.unwrap();
        let status = s.recorder.switch_mic(Some(JABRA.into())).await.unwrap();
        assert!(status.paused);
        assert_eq!(status.mic_device.as_deref(), Some(JABRA));
    }

    #[tokio::test]
    async fn failed_tray_start_opens_models_only_when_a_model_is_missing() {
        let s = setup().await;
        let prefs = MeetingPrefs::default();
        let missing = s.recorder.start(&s.store, &prefs, None, |pair| vec![pair.live.clone()]).await.unwrap_err();
        assert_eq!(start_failure_page(&missing), Some("/settings#models"));
        s.recorder.start(&s.store, &prefs, None, none_missing).await.unwrap();
        let busy = s.recorder.start(&s.store, &prefs, None, none_missing).await.unwrap_err();
        assert_eq!(busy.code, "already_recording");
        assert_eq!(start_failure_page(&busy), None, "toasted in the main window");
    }

    /// The capture events the main window toasts (`lib/desktop.ts`) are the ones Rust emits.
    #[test]
    fn capture_event_names_match_the_frontend() {
        let desktop = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/lib/desktop.ts")).unwrap();
        let rust = [include_str!("../audio/recording_commands.rs"), include_str!("../audio/transcription/worker.rs")].concat();
        for name in [
            "recording-error",
            "mic-unavailable",
            "transcription-error",
            "mic-swap-failed",
            "mic-fell-back",
            "mic-recovery-exhausted",
            "transcription-warning",
        ] {
            assert!(rust.contains(&format!("\"{name}\"")), "{name} is not emitted in Rust");
            assert!(desktop.contains(&format!("'{name}'")), "{name} missing from lib/desktop.ts");
        }
        assert!(desktop.contains(&format!("'{RECORDING_START_FAILED_EVENT}'")), "lib/desktop.ts");
    }

    #[tokio::test]
    async fn live_update_is_stored_with_channel() {
        let store = Store::new(clueless_core::db::in_memory().await.unwrap());
        let id = store
            .meeting_create(CreateMeetingInput { title: None, language: "sv".into() })
            .await
            .unwrap()
            .id;
        let segment = store_live_update(&store, &id, &update("system", false))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(segment.channel, Channel::System);
        assert_eq!(segment.pass, Pass::Live);
        assert_eq!((segment.start_ms, segment.end_ms), (1235, 3000));
        assert!(store_live_update(&store, &id, &update("system", true)).await.unwrap().is_none());
        let mut blank = update("mic", false);
        blank.text = "  ".into();
        assert!(store_live_update(&store, &id, &blank).await.unwrap().is_none());
        assert_eq!(store.meeting_get(id).await.unwrap().segments.len(), 1);
    }
}
