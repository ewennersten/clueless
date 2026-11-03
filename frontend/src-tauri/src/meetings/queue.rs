//! Work after a recording: the fine pass and analysis run one meeting at a time,
//! oldest first, and wait while a recording is running. Temporary audio is deleted
//! when a meeting's fine pass ends or fails, and at startup for anything a crash left.

use std::panic::AssertUnwindSafe;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::FutureExt;
use clueless_core::model::{Meeting, MeetingStatus, TranscriptQuality};
use clueless_core::Store;
use tauri::{AppHandle, Manager, Runtime};
use tokio::sync::{mpsc, watch};

use super::analysis;
use super::fine_pass::{self, FineTranscriber};
use super::recorder::{Notice, Notify};
use super::temp_audio;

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

    /// The queue with the app's worker behind it.
    pub fn spawn<R: Runtime>(app: AppHandle<R>) -> Self {
        let (queue, jobs) = Self::new();
        let store = super::recorder::store(&app).map_err(|e| e.message);
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string());
        match (store, cache) {
            (Ok(store), Ok(cache)) => {
                let worker = Worker {
                    store,
                    audio_root: temp_audio::root(&cache),
                    transcriber: Arc::new(fine_pass::WhisperFine { app: app.clone() }),
                    diarizer: fine_pass::onnx_diarizer(app.clone()),
                    llm: analysis::configured_llm(app.clone()),
                    notify: super::recorder::notifier(&app),
                };
                tauri::async_runtime::spawn(worker.run(jobs, queue.gate()));
            }
            (Err(e), _) | (_, Err(e)) => log::error!("meetings will not be processed: {e}"),
        }
        queue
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
    pub fn gate(&self) -> Gate {
        Gate(self.recording.subscribe())
    }
}

/// Where the worker waits while a recording runs.
pub struct Gate(watch::Receiver<bool>);

impl Gate {
    /// Returns at once when no recording runs.
    pub async fn wait_idle(&mut self) {
        // Err only when the queue is gone; then nothing records either.
        let _ = self.0.wait_for(|recording| !recording).await;
    }

    pub fn is_recording(&self) -> bool {
        *self.0.borrow()
    }
}

/// A pause point inside a job: while a recording runs the meeting shows as waiting.
pub struct Pause<'a> {
    worker: &'a Worker,
    meeting_id: &'a str,
    gate: &'a mut Gate,
}

impl Pause<'_> {
    pub async fn wait(&mut self) {
        if !self.gate.is_recording() {
            return;
        }
        self.worker.set_state(self.meeting_id, MeetingStatus::Waiting, None).await;
        self.gate.wait_idle().await;
        self.worker.set_state(self.meeting_id, MeetingStatus::Processing, None).await;
    }
}

/// Analysis pauses before each model call too.
#[async_trait::async_trait]
impl analysis::Checkpoint for Pause<'_> {
    async fn wait(&mut self) {
        Pause::wait(self).await
    }
}

pub struct Worker {
    pub store: Store,
    pub audio_root: PathBuf,
    pub transcriber: Arc<dyn FineTranscriber>,
    pub diarizer: fine_pass::DiarizerLoader,
    pub llm: analysis::LlmLoader,
    pub notify: Notify,
}

impl Worker {
    /// Jobs in arrival order until the queue is gone.
    pub async fn run(self, mut jobs: mpsc::UnboundedReceiver<Job>, mut gate: Gate) {
        while let Some(job) = jobs.recv().await {
            let id = match &job {
                Job::Full(id) | Job::AnalysisOnly(id) => id.clone(),
            };
            // A panic in one job must not stop the queue or leave its audio behind.
            let done = AssertUnwindSafe(self.process(job, &mut gate)).catch_unwind().await;
            if done.is_err() {
                log::error!("processing of meeting {id} panicked; the live transcript stays");
                self.delete_audio(&id);
                if let Ok(detail) = self.store.meeting_get(id.clone()).await {
                    let rough = (detail.meeting.transcript != TranscriptQuality::Fine)
                        .then_some(TranscriptQuality::Rough);
                    if let Some(meeting) = self.set_state(&id, MeetingStatus::Ready, rough).await {
                        (self.notify)(Notice::Ready(meeting));
                    }
                }
            }
            if jobs.is_empty() {
                self.transcriber.release().await;
            }
        }
    }

    /// `Processing` → fine pass (`Full` only) → audio deleted → analysis → `Ready`.
    /// A failed pass keeps the live transcript, marked rough.
    async fn process(&self, job: Job, gate: &mut Gate) {
        let (id, fine) = match job {
            Job::Full(id) => (id, true),
            Job::AnalysisOnly(id) => (id, false),
        };
        // The meeting is already `waiting` here.
        gate.wait_idle().await;
        let detail = match self.store.meeting_get(id.clone()).await {
            Ok(detail) => detail,
            Err(e) => {
                log::info!("skipped the job of meeting {id}: {e}");
                self.delete_audio(&id);
                return;
            }
        };
        self.set_state(&id, MeetingStatus::Processing, None).await;
        let mut pause = Pause { worker: self, meeting_id: &id, gate };

        let live_text = !detail.segments.is_empty();
        let pass = if fine {
            Some(self.fine_pass(&detail.meeting, live_text, &mut pause).await)
        } else {
            None
        };
        self.delete_audio(&id);
        if let Some(Err(e)) = pass {
            log::warn!("fine pass of {id} failed, the live transcript stays: {e}");
            let rough = Some(TranscriptQuality::Rough);
            if self.set_state(&id, MeetingStatus::Processing, rough).await.is_none() {
                return; // deleted meanwhile: nothing to analyse
            }
        }

        // Also without a transcript: notes alone are analysed (`analyze` skips an
        // empty meeting, and one deleted during the pause).
        pause.wait().await;
        if let Err(e) = analysis::analyze(&self.store, &self.llm, &id, &mut pause).await {
            log::warn!("analysis of meeting {id} not stored: {e}");
        }
        if let Some(meeting) = self.set_state(&id, MeetingStatus::Ready, None).await {
            (self.notify)(Notice::Ready(meeting));
        }
    }

    /// Replaces the transcript; `Ok(true)` when it has text. No text at all while the
    /// live transcript had some counts as a failure (the live one is kept).
    async fn fine_pass(&self, meeting: &Meeting, live_text: bool, pause: &mut Pause<'_>) -> Result<bool, String> {
        let dir = temp_audio::meeting_dir(&self.audio_root, &meeting.id).map_err(|e| e.to_string())?;
        let diarizer = match (self.diarizer)() {
            Ok(diarizer) => Some(diarizer),
            Err(e) => {
                log::warn!("no speaker separation for meeting {}: {e}", meeting.id);
                None
            }
        };
        let prompt = fine_pass::prompt_for(&self.store, meeting).await;
        let segments = fine_pass::run(&*self.transcriber, diarizer, meeting, &dir, pause, prompt.as_deref()).await?;
        if segments.is_empty() && live_text {
            return Err("the fine pass found no speech".into());
        }
        let fine_text = !segments.is_empty();
        self.store
            .transcript_replace(meeting.id.clone(), segments)
            .await
            .map_err(|e| e.to_string())?;
        Ok(fine_text)
    }

    fn delete_audio(&self, id: &str) {
        if let Err(e) = temp_audio::delete(&self.audio_root, id) {
            log::error!("temporary audio of {id} not deleted: {e}");
        }
    }

    async fn set_state(&self, id: &str, status: MeetingStatus, transcript: Option<TranscriptQuality>) -> Option<Meeting> {
        match self.store.meeting_set_state(id.into(), status, transcript).await {
            Ok(meeting) => {
                (self.notify)(Notice::MeetingChanged(id.into()));
                Some(meeting)
            }
            Err(e) => {
                log::warn!("meeting {id} not set to {status:?}: {e}");
                None
            }
        }
    }
}

async fn unfinished(store: &Store) -> Vec<Meeting> {
    store.meetings_unfinished().await.unwrap_or_else(|e| {
        log::error!("unfinished meetings not read: {e}");
        Vec::new()
    })
}

/// A live transcript whose audio is still waiting for the fine pass, which can no
/// longer run: marked rough. A meeting without audio ("never keep audio") never had a
/// fine pass to lose, so its transcript stays live.
fn rough_if_audio_left(audio_root: &Path, meeting: &Meeting) -> Option<TranscriptQuality> {
    let has_audio = temp_audio::meeting_dir(audio_root, &meeting.id).is_ok_and(|dir| dir.exists());
    (meeting.transcript == TranscriptQuality::Live && has_audio).then_some(TranscriptQuality::Rough)
}

/// After a crash: no meeting keeps temporary audio, unfinished meetings keep their
/// live transcript (rough when its audio was left, see [`rough_if_audio_left`]) and are
/// analysed again. Runs before the recorder exists, so no new audio is touched.
pub async fn sweep(store: &Store, audio_root: &Path, queue: &ProcessingQueue) {
    for meeting in unfinished(store).await {
        let transcript = rough_if_audio_left(audio_root, &meeting);
        match store.meeting_set_state(meeting.id.clone(), MeetingStatus::Waiting, transcript).await {
            Ok(_) => queue.enqueue(Job::AnalysisOnly(meeting.id)),
            Err(e) => log::warn!("unfinished meeting {} not requeued: {e}", meeting.id),
        }
    }
    // Every directory goes: the unfinished meetings' and those of deleted meetings.
    match temp_audio::leftovers(audio_root) {
        Ok(ids) => ids.iter().for_each(|id| {
            if let Err(e) = temp_audio::delete(audio_root, id) {
                log::error!("temporary audio of {id} not deleted: {e}");
            }
        }),
        Err(e) => log::error!("leftover temporary audio not listed: {e}"),
    }
}

/// At quit: a running recording is ended, every meeting whose audio still waits is
/// marked rough now (the startup sweep finds no audio to tell it by), and all temporary
/// audio is deleted.
pub async fn quit(store: Option<&Store>, audio_root: &Path, recording: Option<String>) {
    if let Some(store) = store {
        if let Some(id) = recording {
            if let Err(e) = store.meeting_end(id.clone()).await {
                log::warn!("recording {id} not ended at quit: {e}");
            }
        }
        for meeting in unfinished(store).await {
            if let Some(rough) = rough_if_audio_left(audio_root, &meeting) {
                if let Err(e) = store.meeting_set_state(meeting.id.clone(), meeting.status, Some(rough)).await {
                    log::warn!("meeting {} not marked rough at quit: {e}", meeting.id);
                }
            }
        }
    }
    match std::fs::remove_dir_all(audio_root) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => log::error!("temporary audio not deleted at quit: {e}"),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meetings::analysis::tests::FakeLlm;
    use crate::meetings::diarize::{Diarizer, Turn};
    use crate::meetings::fine_pass::tests::speech;
    use crate::meetings::fine_pass::Piece;
    use async_trait::async_trait;
    use clueless_core::model::{
        Channel, CreateMeetingInput, FineSegment, NewSegment, Pass, PersonInput, UpdateMeetingInput,
    };
    use std::sync::Mutex;
    use std::time::Duration;
    use temp_audio::ChannelWriter;

    /// Something the fake does on its first piece.
    enum Hook {
        StartRecording(Arc<ProcessingQueue>),
        DeleteMeeting(Store, String),
    }

    /// Answers "fint" (or fails, or hears nothing; panics for German) and records the
    /// language of every piece it saw.
    #[derive(Default)]
    struct Fake {
        fail: bool,
        silent: bool,
        /// Answers this instead of "fint".
        says: Option<&'static str>,
        hook: Mutex<Option<Hook>>,
        seen: Mutex<Vec<String>>,
        /// The initial prompt of every piece.
        prompts: Mutex<Vec<Option<String>>>,
    }

    #[async_trait]
    impl FineTranscriber for Arc<Fake> {
        async fn transcribe(&self, _piece: &Piece, language: &str, prompt: Option<&str>) -> Result<String, String> {
            self.seen.lock().unwrap().push(language.into());
            self.prompts.lock().unwrap().push(prompt.map(String::from));
            let hook = self.hook.lock().unwrap().take();
            match hook {
                Some(Hook::StartRecording(queue)) => queue.set_recording(true),
                Some(Hook::DeleteMeeting(store, id)) => store.meeting_delete(id).await.unwrap(),
                None => {}
            }
            assert_ne!(language, "de", "the fake transcriber panics for German");
            match (self.fail, self.silent) {
                (true, _) => Err("model failed".into()),
                (_, true) => Ok("  ".into()),
                _ => Ok(self.says.unwrap_or(" fint ").into()),
            }
        }
    }

    async fn status(store: &Store, id: &str) -> MeetingStatus {
        store.meeting_get(id.into()).await.unwrap().meeting.status
    }

    /// Polls until the meeting has `want` (the worker runs in another task).
    async fn reaches(store: &Store, id: &str, want: MeetingStatus) {
        for _ in 0..500 {
            if status(store, id).await == want {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("meeting never became {want:?}");
    }

    struct Setup {
        worker: Worker,
        fake: Arc<Fake>,
        store: Store,
        root: PathBuf,
        notices: Arc<Mutex<Vec<String>>>,
        _tmp: tempfile::TempDir,
    }

    async fn setup(fail: bool) -> Setup {
        setup_with(Fake { fail, ..Fake::default() }).await
    }

    async fn setup_with(fake: Fake) -> Setup {
        let tmp = tempfile::tempdir().unwrap();
        let root = temp_audio::root(tmp.path());
        let store = Store::new(clueless_core::db::in_memory().await.unwrap());
        let fake = Arc::new(fake);
        let notices = Arc::new(Mutex::new(Vec::new()));
        let seen = notices.clone();
        let notify: Notify = Arc::new(move |notice| {
            seen.lock().unwrap().push(match notice {
                Notice::MeetingChanged(id) => format!("changed {id}"),
                Notice::Ready(meeting) => format!("ready {}", meeting.id),
                Notice::Status(_) => "status".into(),
            })
        });
        let worker = Worker {
            store: store.clone(),
            audio_root: root.clone(),
            transcriber: Arc::new(fake.clone()),
            diarizer: Arc::new(|| Err("no diarization models in tests".into())),
            llm: Arc::new(|| async { Err::<Arc<dyn analysis::Llm>, _>("no summary model in tests".to_string()) }.boxed()),
            notify,
        };
        Setup { worker, fake, store, root, notices, _tmp: tmp }
    }

    /// A stopped meeting with one live segment and `audio` on both channels.
    async fn meeting(s: &Setup, language: &str, audio: &[f32], live: bool) -> String {
        let id = s
            .store
            .meeting_create(CreateMeetingInput { title: None, language: language.into() })
            .await
            .unwrap()
            .id;
        if live {
            let segment = NewSegment {
                channel: Channel::Mic,
                pass: Pass::Live,
                start_ms: 0,
                end_ms: 1000,
                text: "grovt".into(),
            };
            s.store.segment_append(id.clone(), segment).await.unwrap();
        }
        s.store.meeting_set_state(id.clone(), MeetingStatus::Waiting, None).await.unwrap();
        write_audio(&s.root, &id, audio);
        id
    }

    fn write_audio(root: &Path, id: &str, audio: &[f32]) {
        let dir = temp_audio::meeting_dir(root, id).unwrap();
        for channel in [Channel::Mic, Channel::System] {
            let mut writer = ChannelWriter::create(&dir, channel).unwrap();
            writer.write(audio).unwrap();
            writer.finish().unwrap();
        }
    }

    /// The mic speaks after the system channel is done (a headset), so the fine pass is
    /// not in speaker mode and transcribes both channels.
    fn write_headset_mic(root: &Path, id: &str) {
        let mut mic = vec![0.0; 8 * 16_000];
        mic.extend(speech(4.0));
        write_mic(root, id, &mic);
    }

    fn write_mic(root: &Path, id: &str, audio: &[f32]) {
        let dir = temp_audio::meeting_dir(root, id).unwrap();
        let mut writer = ChannelWriter::create(&dir, Channel::Mic).unwrap();
        writer.write(audio).unwrap();
        writer.finish().unwrap();
    }

    /// A stopped meeting, Hybrid or not, with one live mic segment and `speech(12.0)` on
    /// the mic only: the link runs through the room equipment.
    async fn room_meeting(s: &Setup, hybrid: bool) -> String {
        let input = CreateMeetingInput { title: None, language: "sv".into() };
        let id = s.store.meeting_create(input).await.unwrap().id;
        let update = UpdateMeetingInput { hybrid: Some(hybrid), ..Default::default() };
        s.store.meeting_update(id.clone(), update).await.unwrap();
        let segment = NewSegment { channel: Channel::Mic, pass: Pass::Live, start_ms: 0, end_ms: 1000, text: "grovt".into() };
        s.store.segment_append(id.clone(), segment).await.unwrap();
        s.store.meeting_set_state(id.clone(), MeetingStatus::Waiting, None).await.unwrap();
        write_mic(&s.root, &id, &speech(12.0));
        id
    }

    fn audio_exists(root: &Path, id: &str) -> bool {
        temp_audio::meeting_dir(root, id).unwrap().exists()
    }

    fn gate() -> (ProcessingQueue, Gate) {
        let (queue, _) = ProcessingQueue::new();
        let gate = queue.gate();
        (queue, gate)
    }

    #[tokio::test(start_paused = true)]
    async fn gate_waits_while_recording() {
        let (queue, mut gate) = gate();
        gate.wait_idle().await; // not recording: returns at once

        queue.set_recording(true);
        let mut gate = queue.gate();
        let waiting = tokio::spawn(async move { gate.wait_idle().await });
        tokio::time::advance(Duration::from_secs(1)).await;
        tokio::task::yield_now().await;
        assert!(!waiting.is_finished());

        queue.set_recording(false);
        tokio::time::timeout(Duration::from_secs(1), waiting).await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn full_job_replaces_transcript_and_deletes_audio() {
        let mut s = setup(false).await;
        let llm = FakeLlm::new(&[r#"{"summary":"Kort möte.","decisions":[],"questions":[],"tasks":[]}"#]);
        s.worker.llm = llm.loader();
        let id = meeting(&s, "sv", &speech(12.0), true).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        let detail = s.store.meeting_get(id.clone()).await.unwrap();
        assert_eq!(detail.meeting.status, MeetingStatus::Ready);
        assert_eq!(detail.meeting.summary.as_deref(), Some("Kort möte."), "analysed after the fine pass");
        assert_eq!(detail.meeting.transcript, TranscriptQuality::Fine);
        assert!(!detail.segments.is_empty());
        assert!(detail.segments.iter().all(|seg| seg.pass == Pass::Fine && seg.text == "fint"));
        assert!(detail.segments.iter().any(|seg| seg.channel == Channel::System));
        assert!(s.fake.seen.lock().unwrap().iter().all(|l| l == "sv"));
        assert!(!audio_exists(&s.root, &id));
        assert_eq!(s.notices.lock().unwrap().last(), Some(&format!("ready {id}")));
    }

    #[tokio::test]
    async fn every_piece_gets_the_word_list_and_people_as_prompt() {
        let s = setup(false).await;
        s.store.vocabulary_add("Clueless".into()).await.unwrap();
        let input = PersonInput {
            display_name: "Björn".into(),
            organization: None,
            email: None,
            aliases: vec!["Bjorn".into()],
            notes: None,
        };
        s.store.person_create(input).await.unwrap();
        let expected = s.store.vocabulary_prompt("sv".into()).await.unwrap().text;
        assert!(expected.as_deref().is_some_and(|t| t.starts_with("Ord och namn: Clueless, ") && t.ends_with("Björn, Bjorn")));

        let id = meeting(&s, "sv", &speech(12.0), true).await;
        write_headset_mic(&s.root, &id);
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id), &mut gate).await;
        let prompts = s.fake.prompts.lock().unwrap().clone();
        assert!(prompts.len() >= 2, "both channels were transcribed");
        assert!(prompts.iter().all(|p| *p == expected), "{prompts:?}");
    }

    struct TwoTurns;

    impl Diarizer for TwoTurns {
        fn diarize(&self, _samples: &[f32]) -> Result<Vec<Turn>, String> {
            Ok(vec![
                // Silero hears speech from about 0.45 s to 1.6 s in `speech()`.
                Turn { start_ms: 0, end_ms: 800, speaker: 1 },
                Turn { start_ms: 800, end_ms: 9_000, speaker: 2 },
            ])
        }
    }

    /// The speakers (ordinals) of the transcript's system segments, in order.
    async fn system_speakers(store: &Store, id: &str) -> Vec<i64> {
        speakers_of(store, id, Channel::System).await
    }

    /// The speakers (ordinals) of the transcript's segments on `channel`, in order.
    async fn speakers_of(store: &Store, id: &str, channel: Channel) -> Vec<i64> {
        let detail = store.meeting_get(id.into()).await.unwrap();
        let ordinal = |speaker_id: &Option<String>| {
            detail.speakers.iter().find(|s| Some(&s.id) == speaker_id.as_ref()).map(|s| s.ordinal)
        };
        let segments = detail.segments.iter().filter(|seg| seg.channel == channel);
        segments.map(|seg| ordinal(&seg.speaker_id).expect("a listed speaker")).collect()
    }

    /// The ordinals of the mic speakers `detail` lists.
    async fn listed_mic_speakers(store: &Store, id: &str) -> Vec<i64> {
        let detail = store.meeting_get(id.into()).await.unwrap();
        let mut ordinals: Vec<i64> = detail.speakers.iter().filter(|s| s.channel == Channel::Mic).map(|s| s.ordinal).collect();
        ordinals.sort_unstable();
        ordinals
    }

    #[tokio::test]
    async fn hybrid_meeting_diarizes_the_mic() {
        let mut s = setup(false).await;
        s.worker.diarizer = Arc::new(|| Ok(Arc::new(TwoTurns) as Arc<dyn Diarizer>));
        let (_queue, mut gate) = gate();

        let hybrid = room_meeting(&s, true).await;
        s.worker.process(Job::Full(hybrid.clone()), &mut gate).await;
        assert_eq!(s.store.meeting_get(hybrid.clone()).await.unwrap().meeting.transcript, TranscriptQuality::Fine);
        assert_eq!(speakers_of(&s.store, &hybrid, Channel::Mic).await, vec![1, 2], "two room voices");
        assert_eq!(listed_mic_speakers(&s.store, &hybrid).await, vec![1, 2], "no ordinal-0 mic speaker");

        // Remote: the mic is not diarized and stays on ordinal 0 (as `speaker: None`).
        let remote = room_meeting(&s, false).await;
        s.worker.process(Job::Full(remote.clone()), &mut gate).await;
        let mic = speakers_of(&s.store, &remote, Channel::Mic).await;
        assert!(!mic.is_empty() && mic.iter().all(|&o| o == 0), "{mic:?}");
        assert_eq!(listed_mic_speakers(&s.store, &remote).await, vec![0], "no mic speaker with ordinal ≥ 1");
    }

    struct OneShortTurn;

    impl Diarizer for OneShortTurn {
        fn diarize(&self, _samples: &[f32]) -> Result<Vec<Turn>, String> {
            // Covers only the start of the speech (about 0.45 s to 1.6 s in `speech()`).
            Ok(vec![Turn { start_ms: 0, end_ms: 800, speaker: 1 }])
        }
    }

    #[tokio::test]
    async fn hybrid_room_speech_outside_every_voice_lands_on_the_unnamed_mic() {
        let mut s = setup(false).await;
        s.worker.diarizer = Arc::new(|| Ok(Arc::new(OneShortTurn) as Arc<dyn Diarizer>));
        let id = room_meeting(&s, true).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        assert_eq!(speakers_of(&s.store, &id, Channel::Mic).await, vec![1, 0], "the rest is kept on ordinal 0");
        let detail = s.store.meeting_get(id).await.unwrap();
        let rest = detail.speakers.iter().find(|x| x.channel == Channel::Mic && x.ordinal == 0).unwrap();
        assert_eq!(rest.person_id, None, "Rummet, never Me");
    }

    #[tokio::test]
    async fn hybrid_without_diarizer_is_one_room_voice() {
        let s = setup(false).await;
        let id = room_meeting(&s, true).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        let mic = speakers_of(&s.store, &id, Channel::Mic).await;
        assert!(!mic.is_empty() && mic.iter().all(|&o| o == 1), "{mic:?}");
    }

    #[tokio::test]
    async fn speaker_mode_transcribes_only_the_system_channel_here() {
        let mut s = setup_with(Fake { says: Some("vi behöver skicka offerten"), ..Fake::default() }).await;
        s.worker.diarizer = Arc::new(|| Ok(Arc::new(TwoTurns) as Arc<dyn Diarizer>));
        // Both channels carry the same audio, so the mic speaks during all of the system's
        // speech: speaker mode cuts the mic away before it is transcribed.
        let id = meeting(&s, "sv", &speech(12.0), true).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        let detail = s.store.meeting_get(id.clone()).await.unwrap();
        assert_eq!(detail.meeting.transcript, TranscriptQuality::Fine);
        assert!(detail.segments.iter().all(|seg| seg.channel == Channel::System), "the mic is cut away");
        assert_eq!(s.fake.seen.lock().unwrap().len(), 2, "only the two system pieces were transcribed");
        assert_eq!(system_speakers(&s.store, &id).await, vec![1, 2]);
    }

    #[tokio::test]
    async fn fine_pass_drops_a_mic_line_that_repeats_the_system_outside_speaker_mode() {
        let s = setup_with(Fake { says: Some("vi behöver skicka offerten"), ..Fake::default() }).await;
        let id = meeting(&s, "sv", &speech(12.0), true).await;
        // The system speech is about 0.45 to 1.63 s. The mic speaks from 1.13 s to 1.98 s:
        // half a second of overlap is 42 % of the system speech (under speaker mode's 60 %)
        // and 59 % of the mic line (over the echo rule's 50 %).
        let dir = temp_audio::meeting_dir(&s.root, &id).unwrap();
        let mut mic = vec![0.0; 680 * 16];
        mic.extend(speech(1.3));
        let mut writer = ChannelWriter::create(&dir, Channel::Mic).unwrap();
        writer.write(&mic).unwrap();
        writer.finish().unwrap();
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        let detail = s.store.meeting_get(id).await.unwrap();
        assert_eq!(s.fake.seen.lock().unwrap().len(), 2, "the mic was transcribed as well");
        assert!(!detail.segments.is_empty());
        assert!(detail.segments.iter().all(|seg| seg.channel == Channel::System), "drop_echo removed the mic line");
    }

    #[tokio::test]
    async fn without_diarization_models_the_system_channel_is_talare_1() {
        let s = setup(false).await;
        let id = meeting(&s, "sv", &speech(12.0), true).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        assert_eq!(s.store.meeting_get(id.clone()).await.unwrap().meeting.transcript, TranscriptQuality::Fine);
        let speakers = system_speakers(&s.store, &id).await;
        assert!(!speakers.is_empty() && speakers.iter().all(|&o| o == 1), "{speakers:?}");
    }

    #[tokio::test]
    async fn failed_fine_pass_marks_rough_and_deletes_audio() {
        let s = setup(true).await;
        let id = meeting(&s, "sv", &speech(12.0), true).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        let detail = s.store.meeting_get(id.clone()).await.unwrap();
        assert_eq!(detail.meeting.status, MeetingStatus::Ready);
        assert_eq!(detail.meeting.transcript, TranscriptQuality::Rough);
        assert_eq!(detail.segments.len(), 1);
        assert_eq!(detail.segments[0].text, "grovt");
        assert!(!audio_exists(&s.root, &id));
    }

    #[tokio::test]
    async fn jobs_run_oldest_first() {
        let s = setup(false).await;
        let a = meeting(&s, "sv", &speech(6.0), true).await;
        let b = meeting(&s, "en", &speech(6.0), true).await;
        let (queue, jobs) = ProcessingQueue::new();
        let gate = queue.gate();
        queue.enqueue(Job::Full(a.clone()));
        queue.enqueue(Job::Full(b.clone()));
        drop(queue);
        let Setup { worker, fake, store, .. } = s;
        worker.run(jobs, gate).await;

        let seen = fake.seen.lock().unwrap().clone();
        let first_en = seen.iter().position(|l| l == "en").expect("B was transcribed");
        assert!(first_en > 0 && seen[..first_en].iter().all(|l| l == "sv"), "{seen:?}");
        assert!(seen[first_en..].iter().all(|l| l == "en"), "{seen:?}");
        for id in [a, b] {
            assert_eq!(store.meeting_get(id).await.unwrap().meeting.status, MeetingStatus::Ready);
        }
    }

    #[tokio::test]
    async fn deleted_meeting_job_is_skipped() {
        let s = setup(false).await;
        let id = uuid::Uuid::new_v4().to_string();
        write_audio(&s.root, &id, &speech(6.0));
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        assert!(!audio_exists(&s.root, &id));
        assert!(s.fake.seen.lock().unwrap().is_empty());
        assert!(s.store.meetings_list().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn empty_meeting_ends_ready() {
        let s = setup(false).await;
        let id = meeting(&s, "sv", &vec![0.0; 16_000 * 5], false).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        let detail = s.store.meeting_get(id.clone()).await.unwrap();
        assert_eq!(detail.meeting.status, MeetingStatus::Ready);
        assert_ne!(detail.meeting.transcript, TranscriptQuality::Rough);
        assert!(detail.segments.is_empty());
        assert!(s.fake.seen.lock().unwrap().is_empty(), "silence is never transcribed");
        assert!(!audio_exists(&s.root, &id));
    }

    #[tokio::test]
    async fn startup_sweep_cleans_leftovers_and_marks_rough() {
        let s = setup(false).await;
        // Left recording by a crash, with its audio.
        let crashed = s
            .store
            .meeting_create(CreateMeetingInput { title: None, language: "sv".into() })
            .await
            .unwrap()
            .id;
        write_audio(&s.root, &crashed, &[0.5; 160]);
        // Crashed after the fine pass replaced the transcript.
        let fine = meeting(&s, "sv", &[0.5; 160], false).await;
        let segment = FineSegment {
            channel: Channel::Mic,
            speaker: None,
            start_ms: 0,
            end_ms: 1000,
            text: "fint".into(),
        };
        s.store.transcript_replace(fine.clone(), vec![segment]).await.unwrap();
        // Audio of a meeting that no longer exists.
        let gone = uuid::Uuid::new_v4().to_string();
        write_audio(&s.root, &gone, &[0.5; 160]);

        let (queue, mut jobs) = ProcessingQueue::new();
        sweep(&s.store, &s.root, &queue).await;

        assert!(temp_audio::leftovers(&s.root).unwrap().is_empty());
        let crashed_meeting = s.store.meeting_get(crashed.clone()).await.unwrap().meeting;
        assert_eq!(crashed_meeting.transcript, TranscriptQuality::Rough);
        assert_eq!(crashed_meeting.status, MeetingStatus::Waiting);
        let fine_meeting = s.store.meeting_get(fine.clone()).await.unwrap().meeting;
        assert_eq!(fine_meeting.transcript, TranscriptQuality::Fine);
        assert_eq!(jobs.try_recv().unwrap(), Job::AnalysisOnly(crashed));
        assert_eq!(jobs.try_recv().unwrap(), Job::AnalysisOnly(fine));
        assert!(jobs.try_recv().is_err());
    }

    #[tokio::test]
    async fn startup_sweep_keeps_a_never_keep_audio_transcript_live() {
        let s = setup(false).await;
        // "Never keep audio": a live transcript and no audio directory, crashed while waiting.
        let id = s
            .store
            .meeting_create(CreateMeetingInput { title: None, language: "sv".into() })
            .await
            .unwrap()
            .id;
        let segment = NewSegment { channel: Channel::Mic, pass: Pass::Live, start_ms: 0, end_ms: 1000, text: "grovt".into() };
        s.store.segment_append(id.clone(), segment).await.unwrap();
        s.store.meeting_set_state(id.clone(), MeetingStatus::Waiting, None).await.unwrap();

        let (queue, mut jobs) = ProcessingQueue::new();
        sweep(&s.store, &s.root, &queue).await;

        assert_eq!(s.store.meeting_get(id.clone()).await.unwrap().meeting.transcript, TranscriptQuality::Live);
        assert_eq!(jobs.try_recv().unwrap(), Job::AnalysisOnly(id));
    }

    #[tokio::test]
    async fn quit_ends_the_recording_marks_waiting_audio_rough_and_deletes_it() {
        let s = setup(false).await;
        let recording = s
            .store
            .meeting_create(CreateMeetingInput { title: None, language: "sv".into() })
            .await
            .unwrap()
            .id;
        write_audio(&s.root, &recording, &[0.5; 160]);
        let waiting = meeting(&s, "sv", &[0.5; 160], true).await;
        let no_audio = meeting(&s, "sv", &[0.5; 160], true).await;
        temp_audio::delete(&s.root, &no_audio).unwrap();

        quit(Some(&s.store), &s.root, Some(recording.clone())).await;

        assert!(!s.root.exists(), "no temporary audio outlives the app");
        let store = &s.store;
        let get = |id: String| async move { store.meeting_get(id).await.unwrap().meeting };
        let ended = get(recording).await;
        assert!(ended.ended_at.is_some());
        assert_eq!(ended.transcript, TranscriptQuality::Rough);
        assert_eq!(get(waiting.clone()).await.transcript, TranscriptQuality::Rough);
        assert_eq!(get(waiting).await.status, MeetingStatus::Waiting);
        assert_eq!(get(no_audio).await.transcript, TranscriptQuality::Live);
    }

    #[tokio::test]
    async fn paused_job_shows_waiting_then_finishes() {
        let s = setup(false).await;
        let id = meeting(&s, "sv", &speech(6.0), true).await;
        write_headset_mic(&s.root, &id);
        let queue = Arc::new(ProcessingQueue::new().0);
        // A second recording starts during the first piece; the next piece waits for it.
        *s.fake.hook.lock().unwrap() = Some(Hook::StartRecording(queue.clone()));
        queue.set_recording(true);
        let mut gate = queue.gate();
        let Setup { worker, fake, store, .. } = s;
        let task = tokio::spawn({
            let id = id.clone();
            async move { worker.process(Job::Full(id), &mut gate).await }
        });

        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(status(&store, &id).await, MeetingStatus::Waiting);
        assert!(fake.seen.lock().unwrap().is_empty(), "nothing runs while recording");

        queue.set_recording(false);
        let mut paused = false;
        for _ in 0..500 {
            let seen = fake.seen.lock().unwrap().len();
            if seen == 1 && status(&store, &id).await == MeetingStatus::Waiting {
                paused = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(paused, "a pause between pieces shows the meeting as waiting");
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(fake.seen.lock().unwrap().len(), 1);

        queue.set_recording(false);
        task.await.unwrap();
        reaches(&store, &id, MeetingStatus::Ready).await;
        let meeting = store.meeting_get(id).await.unwrap().meeting;
        assert_eq!(meeting.transcript, TranscriptQuality::Fine);
        assert!(fake.seen.lock().unwrap().len() >= 2);
    }

    #[tokio::test]
    async fn analysis_pauses_between_chunks_while_recording() {
        let mut s = setup(false).await;
        let filler = "Vi pratar vidare om hur arbetet med planeringen ska gå till framöver.";
        let segments = (0..250)
            .map(|i| FineSegment {
                channel: Channel::System,
                speaker: Some(1),
                start_ms: i * 4_000,
                end_ms: i * 4_000 + 3_000,
                text: filler.into(),
            })
            .collect();
        let input = CreateMeetingInput { title: None, language: "sv".into() };
        let id = s.store.meeting_create(input).await.unwrap().id;
        s.store.transcript_replace(id.clone(), segments).await.unwrap();
        s.store.meeting_set_state(id.clone(), MeetingStatus::Waiting, None).await.unwrap();
        let ctx = analysis::context(&s.store, &id).await.unwrap().unwrap();
        use clueless_core::extract::{chunks, CHUNK_CHARS, CHUNK_OVERLAP};
        let n = chunks(&ctx, CHUNK_CHARS, CHUNK_OVERLAP).len();
        assert!(n >= 2, "{n} chunks");

        let empty = r#"{"summary":"","decisions":[],"questions":[],"tasks":[]}"#;
        let llm = FakeLlm::new(&vec![empty; n]);
        let queue = Arc::new(ProcessingQueue::new().0);
        let recording = queue.clone();
        // A new recording starts while chunk 1 is with the model.
        *llm.on_first_call.lock().unwrap() = Some(Box::new(move || recording.set_recording(true)));
        s.worker.llm = llm.loader();
        let mut gate = queue.gate();
        let Setup { worker, store, .. } = s;
        let task = tokio::spawn({
            let id = id.clone();
            async move { worker.process(Job::AnalysisOnly(id), &mut gate).await }
        });

        let calls = || llm.calls.load(std::sync::atomic::Ordering::SeqCst);
        let mut paused = false;
        for _ in 0..500 {
            if calls() == 1 && status(&store, &id).await == MeetingStatus::Waiting {
                paused = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(paused, "the meeting waits after chunk 1 while recording");
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(calls(), 1, "chunk 2 is not sent while recording");

        queue.set_recording(false);
        task.await.unwrap();
        assert_eq!(status(&store, &id).await, MeetingStatus::Ready);
        assert_eq!(calls(), n);
    }

    #[tokio::test]
    async fn panicking_job_cleans_up_and_worker_continues() {
        let s = setup(false).await;
        let a = meeting(&s, "de", &speech(6.0), true).await;
        let b = meeting(&s, "sv", &speech(6.0), true).await;
        let (queue, jobs) = ProcessingQueue::new();
        let gate = queue.gate();
        queue.enqueue(Job::Full(a.clone()));
        queue.enqueue(Job::Full(b.clone()));
        drop(queue);
        let Setup { worker, store, root, .. } = s;
        worker.run(jobs, gate).await;

        let a_meeting = store.meeting_get(a.clone()).await.unwrap().meeting;
        assert_eq!(a_meeting.status, MeetingStatus::Ready);
        assert_eq!(a_meeting.transcript, TranscriptQuality::Rough);
        assert!(!audio_exists(&root, &a));
        let b_meeting = store.meeting_get(b.clone()).await.unwrap().meeting;
        assert_eq!(b_meeting.status, MeetingStatus::Ready);
        assert_eq!(b_meeting.transcript, TranscriptQuality::Fine);
        assert!(!audio_exists(&root, &b));
    }

    #[tokio::test]
    async fn meeting_deleted_mid_pass_is_dropped() {
        let s = setup(false).await;
        let id = meeting(&s, "sv", &speech(6.0), true).await;
        *s.fake.hook.lock().unwrap() = Some(Hook::DeleteMeeting(s.store.clone(), id.clone()));
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        assert!(s.store.meeting_get(id.clone()).await.is_err());
        assert!(!audio_exists(&s.root, &id));
        assert!(!s.notices.lock().unwrap().contains(&format!("ready {id}")));
    }

    #[tokio::test]
    async fn silent_fine_pass_keeps_the_live_transcript_as_rough() {
        let s = setup_with(Fake { silent: true, ..Fake::default() }).await;
        let id = meeting(&s, "sv", &speech(6.0), true).await;
        let (_queue, mut gate) = gate();
        s.worker.process(Job::Full(id.clone()), &mut gate).await;

        let detail = s.store.meeting_get(id.clone()).await.unwrap();
        assert!(!s.fake.seen.lock().unwrap().is_empty());
        assert_eq!(detail.meeting.status, MeetingStatus::Ready);
        assert_eq!(detail.meeting.transcript, TranscriptQuality::Rough);
        assert_eq!(detail.segments.len(), 1);
        assert_eq!(detail.segments[0].text, "grovt");
        assert!(!audio_exists(&s.root, &id));
    }
}
