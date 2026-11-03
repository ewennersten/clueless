//! The high-accuracy pass after a recording: the speech in each channel's temporary
//! audio, cut into pieces of at most 30 s and transcribed by the meeting's fine Whisper
//! model with the language forced to the meeting's language.

use std::path::Path;
use std::sync::Arc;

use async_trait::async_trait;
use clueless_core::extract::drop_echo;
use clueless_core::model::{Channel, FineSegment, Meeting};
use clueless_core::Store;
use tauri::{AppHandle, Runtime};

use super::diarize::{self, Diarizer, Turn};
use super::queue::Pause;
use super::{models, prefs, temp_audio};

/// Whisper's window.
pub const MAX_PIECE_MS: i64 = 30_000;
/// 16 kHz audio.
const SAMPLES_PER_MS: i64 = 16;
/// Pyannote and the VAD place their edges independently; a shorter slice is such a
/// seam, and Whisper hallucinates text on it.
const MIN_SLICE_MS: i64 = 300;
/// Bridges natural pauses (the batch value of `audio::vad`).
const VAD_REDEMPTION_MS: u32 = 2000;
/// The mic has speech during at least this share of the system channel's speech time.
const SPEAKER_MODE_OVERLAP: f64 = 0.6;
/// Echo only lags the speakers: system speech is extended this much after each region, never before.
const ECHO_TAIL_MS: i64 = 500;

pub struct Piece {
    pub start_ms: i64,
    pub end_ms: i64,
    pub samples: Vec<f32>,
}

#[async_trait]
#[allow(clippy::double_must_use)] // async_trait adds #[must_use] to the boxed futures
pub trait FineTranscriber: Send + Sync + 'static {
    /// The text of one piece; `language` is a language code, never "auto". `prompt` is
    /// Whisper's `initial_prompt` (the word list and People), the same for the whole meeting.
    async fn transcribe(&self, piece: &Piece, language: &str, prompt: Option<&str>) -> Result<String, String>;
    /// The queue ran dry: free the model.
    async fn release(&self) {}
}

/// Speech regions of `samples` (16 kHz mono), merged while a piece stays within
/// `max_ms` and cut where a single region is longer.
pub fn split_speech(samples: &[f32], max_ms: i64) -> Vec<Piece> {
    speech_pieces(samples, &speech_regions(samples).0, max_ms)
}

/// `(start_ms, end_ms)` of the speech in `samples`, and whether the VAD failed, in which
/// case the whole channel is the one region.
fn speech_regions(samples: &[f32]) -> (Vec<(i64, i64)>, bool) {
    match crate::audio::vad::get_speech_chunks(samples, VAD_REDEMPTION_MS) {
        Ok(found) => (
            found.iter().map(|s| (s.start_timestamp_ms as i64, s.end_timestamp_ms as i64)).collect(),
            false,
        ),
        Err(e) => {
            log::warn!("VAD failed ({e}); the fine pass takes the whole channel");
            (vec![(0, samples.len() as i64 / SAMPLES_PER_MS)], true)
        }
    }
}

/// The audio of `regions` as pieces (see `spans`).
fn speech_pieces(samples: &[f32], regions: &[(i64, i64)], max_ms: i64) -> Vec<Piece> {
    let len_ms = samples.len() as i64 / SAMPLES_PER_MS;
    spans(regions, len_ms, max_ms)
        .into_iter()
        .map(|(start_ms, end_ms)| Piece {
            start_ms,
            end_ms,
            samples: samples[(start_ms * SAMPLES_PER_MS) as usize..(end_ms * SAMPLES_PER_MS) as usize]
                .to_vec(),
        })
        .collect()
}

/// Regions in order with overlapping or touching ones joined.
fn merged(regions: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let mut sorted = regions.to_vec();
    sorted.sort_unstable();
    let mut out: Vec<(i64, i64)> = Vec::new();
    for (start, end) in sorted {
        match out.last_mut() {
            Some(last) if start <= last.1 => last.1 = last.1.max(end),
            _ => out.push((start, end)),
        }
    }
    out
}

/// The share of the system channel's speech time during which the mic has speech;
/// without headphones the mic hears the speakers (speaker mode from
/// `SPEAKER_MODE_OVERLAP`). `None` without system speech.
fn mic_share(mic: &[(i64, i64)], system: &[(i64, i64)]) -> Option<f64> {
    let (mic, system) = (merged(mic), merged(system));
    let system_ms: i64 = system.iter().map(|r| r.1 - r.0).sum();
    if system_ms == 0 {
        return None;
    }
    // shortcut: quadratic in region counts (hundreds each); a sweep if hours-long meetings crawl.
    let overlap_ms: i64 = mic
        .iter()
        .flat_map(|m| system.iter().map(move |s| (m.1.min(s.1) - m.0.max(s.0)).max(0)))
        .sum();
    Some(overlap_ms as f64 / system_ms as f64)
}

/// The mic regions minus the system regions extended by `ECHO_TAIL_MS`; parts shorter
/// than `MIN_SLICE_MS` are dropped.
fn gate_mic(mic: &[(i64, i64)], system: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let mut parts = merged(mic);
    for &(from, to) in system {
        let to = to + ECHO_TAIL_MS;
        parts = parts
            .into_iter()
            .flat_map(|(start, end)| {
                if to <= start || from >= end {
                    return vec![(start, end)];
                }
                let before = (start < from).then_some((start, from));
                let after = (to < end).then_some((to, end));
                before.into_iter().chain(after).collect()
            })
            .collect();
    }
    parts.retain(|r| r.1 - r.0 >= MIN_SLICE_MS);
    parts
}

/// `(start_ms, end_ms)` of each piece, from speech regions in order.
fn spans(regions: &[(i64, i64)], len_ms: i64, max_ms: i64) -> Vec<(i64, i64)> {
    let mut spans: Vec<(i64, i64)> = Vec::new();
    for &(start, end) in regions {
        // VAD padding can overlap the previous region; never take audio twice.
        let mut start = start.max(spans.last().map_or(0, |last| last.1)).min(len_ms);
        let end = end.min(len_ms);
        while start < end {
            let stop = end.min(start + max_ms);
            match spans.last_mut() {
                Some(last) if stop - last.0 <= max_ms => last.1 = stop,
                _ => spans.push((start, stop)),
            }
            start = stop;
        }
    }
    spans
}

/// Loads the diarizer for one fine pass; an error means "no speakers this time".
pub type DiarizerLoader = Arc<dyn Fn() -> Result<Arc<dyn Diarizer>, String> + Send + Sync>;

/// The diarization models on disk, loaded when a fine pass asks for them.
pub fn onnx_diarizer<R: Runtime>(app: AppHandle<R>) -> DiarizerLoader {
    Arc::new(move || {
        let dir = models::models_dir(&app)?;
        for m in [&diarize::SEGMENTATION, &diarize::EMBEDDING] {
            if !m.on_disk(&dir) {
                return Err(format!("the diarization model {} is not downloaded", m.name));
            }
        }
        Ok(Arc::new(diarize::OnnxDiarizer::load(&dir)?) as Arc<dyn Diarizer>)
    })
}

/// The speech of one channel (`speech`, pieces of `samples`) with a speaker (1..n) per
/// piece. Pieces are the speech cut at the diarizer's turns over the whole channel; on the
/// mic, speech outside every turn is kept without a speaker. Without a diarizer, or when it fails or finds nobody, the channel is one speaker
/// (`Talare 1`, `Rummet 1` on the mic): diarization never fails a fine pass.
async fn speaker_pieces(
    channel: Channel,
    samples: Arc<Vec<f32>>,
    speech: Vec<Piece>,
    diarizer: Option<Arc<dyn Diarizer>>,
) -> Vec<(Piece, Option<i64>)> {
    let turns = match diarizer {
        None => Vec::new(),
        Some(diarizer) => {
            let audio = samples.clone();
            // Minutes of CPU on a long meeting: not on the async threads.
            match tokio::task::spawn_blocking(move || diarizer.diarize(&audio)).await {
                Ok(Ok(turns)) => turns,
                Ok(Err(e)) => {
                    log::warn!("diarization of the {channel:?} channel failed ({e}); it is one speaker");
                    Vec::new()
                }
                Err(e) => {
                    log::warn!("diarization of the {channel:?} channel stopped ({e}); it is one speaker");
                    Vec::new()
                }
            }
        }
    };
    if turns.is_empty() {
        return speech.into_iter().map(|piece| (piece, Some(1))).collect();
    }
    let mut pieces: Vec<(Piece, Option<i64>)> =
        cut_at_turns(&speech, &turns).into_iter().map(|(p, speaker)| (p, Some(speaker))).collect();
    if channel == Channel::Mic {
        // Only a Hybrid mic is diarized. The diarizer drops voices with little speech, so a
        // short "jag tar det" would be lost: it stays as `None`, the mic's ordinal 0 ("Rummet").
        pieces.extend(uncovered(&speech, &turns).into_iter().map(|p| (p, None)));
        pieces.sort_by_key(|(p, _)| p.start_ms);
    }
    pieces
}

/// `start_ms..end_ms` of `piece`, which must lie inside it.
fn slice(piece: &Piece, start_ms: i64, end_ms: i64) -> Piece {
    let from = ((start_ms - piece.start_ms) * SAMPLES_PER_MS) as usize;
    let to = ((end_ms - piece.start_ms) * SAMPLES_PER_MS) as usize;
    Piece { start_ms, end_ms, samples: piece.samples[from..to].to_vec() }
}

/// The parts of each speech piece that no turn covers, at least `MIN_SLICE_MS` long.
fn uncovered(speech: &[Piece], turns: &[Turn]) -> Vec<Piece> {
    let covered = merged(&turns.iter().map(|t| (t.start_ms, t.end_ms)).collect::<Vec<_>>());
    let mut parts = Vec::new();
    for piece in speech {
        let mut at = piece.start_ms;
        for &(from, to) in covered.iter().filter(|c| c.1 > piece.start_ms && c.0 < piece.end_ms) {
            if from > at {
                parts.push((piece, at, from));
            }
            at = at.max(to);
        }
        parts.push((piece, at, piece.end_ms));
    }
    parts
        .into_iter()
        .filter(|&(_, start, end)| end - start >= MIN_SLICE_MS)
        .map(|(piece, start, end)| slice(piece, start, end))
        .collect()
}

/// The part of each speech piece inside each turn, labelled with the turn's speaker.
/// Pieces stay within 30 s because they are cut from pieces that are. Slices under
/// `MIN_SLICE_MS` join a touching slice of the same speaker, or are dropped.
fn cut_at_turns(speech: &[Piece], turns: &[Turn]) -> Vec<(Piece, i64)> {
    let mut pieces = Vec::new();
    // shortcut: turns of different speakers that overlap transcribe the shared audio once
    // per speaker; the manual diarization check decides whether that needs handling.
    for turn in turns {
        for piece in speech {
            let start = turn.start_ms.max(piece.start_ms);
            let end = turn.end_ms.min(piece.end_ms);
            if end > start {
                pieces.push((slice(piece, start, end), i64::from(turn.speaker)));
            }
        }
    }
    pieces.sort_by_key(|(piece, _)| piece.start_ms);
    while let Some(i) = pieces.iter().position(|(p, _)| p.end_ms - p.start_ms < MIN_SLICE_MS) {
        let (sliver, speaker) = pieces.remove(i);
        let fits = |p: &Piece| p.end_ms - p.start_ms + (sliver.end_ms - sliver.start_ms) <= MAX_PIECE_MS;
        if i > 0 && pieces[i - 1].1 == speaker && pieces[i - 1].0.end_ms == sliver.start_ms && fits(&pieces[i - 1].0) {
            let prev = &mut pieces[i - 1].0;
            prev.end_ms = sliver.end_ms;
            prev.samples.extend(sliver.samples);
        } else if i < pieces.len()
            && pieces[i].1 == speaker
            && pieces[i].0.start_ms == sliver.end_ms
            && fits(&pieces[i].0)
        {
            let next = &mut pieces[i].0;
            next.start_ms = sliver.start_ms;
            next.samples.splice(0..0, sliver.samples);
        }
    }
    pieces
}

/// `parts` (from `gate_mic`, in order) grouped so that no group spans system speech:
/// parts in one silence form a group, and a group becomes pieces on its own.
fn silence_groups(parts: &[(i64, i64)], system: &[(i64, i64)]) -> Vec<Vec<(i64, i64)>> {
    let mut groups: Vec<Vec<(i64, i64)>> = Vec::new();
    for &part in parts {
        let same_silence = |last: &(i64, i64)| {
            !system.iter().any(|s| s.0 < part.0 && s.1 + ECHO_TAIL_MS > last.1)
        };
        match groups.last_mut() {
            Some(group) if group.last().is_some_and(same_silence) => group.push(part),
            _ => groups.push(vec![part]),
        }
    }
    groups
}

/// The word list and People as the meeting's `initial_prompt`; without one (or when the
/// store fails) the pass runs unprompted.
pub async fn prompt_for(store: &Store, meeting: &Meeting) -> Option<String> {
    match store.vocabulary_prompt(meeting.language.clone()).await {
        Ok(prompt) => prompt.text,
        Err(e) => {
            log::warn!("no word list for meeting {}: {e}", meeting.id);
            None
        }
    }
}

/// Fine segments of both channels: the system channel by diarized speaker, the mic by
/// diarized room voice in a Hybrid meeting (speech outside every voice as `speaker: None`)
/// and as `speaker: None` otherwise, minus mic
/// lines that only repeat what the system channel said. One diarizer serves both channels.
/// Without headphones the mic hears the speakers; when the mic has speech during most of
/// the system channel's speech (speaker mode) it is transcribed only where the system
/// channel is silent.
/// Waits at `pause` before every piece, so a new recording gets the machine to itself.
// shortcut: a channel is read whole (~230 MB per hour) and the system channel stays in
// memory while the mic is transcribed (~460 MB per hour in all); stream if meetings get long.
pub async fn run(
    transcriber: &dyn FineTranscriber,
    diarizer: Option<Arc<dyn Diarizer>>,
    meeting: &Meeting,
    dir: &Path,
    pause: &mut Pause<'_>,
    prompt: Option<&str>,
) -> Result<Vec<FineSegment>, String> {
    let mut segments = Vec::new();
    let system = temp_audio::read_channel(dir, Channel::System).map_err(|e| e.to_string())?;
    let system_regions = system.as_deref().map(speech_regions);
    if let Some(samples) = temp_audio::read_channel(dir, Channel::Mic).map_err(|e| e.to_string())? {
        let (regions, vad_failed) = speech_regions(&samples);
        // A failed VAD made the whole channel one region: that says nothing about overlap.
        let share = match &system_regions {
            Some((sys, false)) if !vad_failed => mic_share(&regions, sys),
            _ => None,
        };
        let pieces: Vec<Piece> = match (share, &system_regions) {
            (Some(share), Some((sys, _))) if share >= SPEAKER_MODE_OVERLAP => {
                log::info!(
                    "Speaker mode: mic speech overlaps {:.0}% of system speech; the mic is transcribed only where the system channel is silent",
                    share * 100.0
                );
                // Parts in one silence make pieces together; a piece never bridges system speech.
                silence_groups(&gate_mic(&regions, sys), sys)
                    .iter()
                    .flat_map(|group| speech_pieces(&samples, group, MAX_PIECE_MS))
                    .collect()
            }
            _ => {
                if let Some(share) = share {
                    log::info!("Headset mode: mic speech overlaps {:.0}% of system speech", share * 100.0);
                }
                speech_pieces(&samples, &regions, MAX_PIECE_MS)
            }
        };
        let pieces = if meeting.hybrid {
            // As before the system channel's diarization.
            pause.wait().await;
            speaker_pieces(Channel::Mic, Arc::new(samples), pieces, diarizer.clone()).await
        } else {
            // A Remote mic must stay `None`: `replace_transcript` would make `Some(n)` mic speaker n.
            pieces.into_iter().map(|p| (p, None)).collect()
        };
        transcribe_pieces(transcriber, meeting, pause, prompt, Channel::Mic, pieces, &mut segments).await?;
    }
    if let (Some(samples), Some((regions, _))) = (system, system_regions) {
        // Diarization is heavy too: a new recording gets the machine first.
        pause.wait().await;
        let speech = speech_pieces(&samples, &regions, MAX_PIECE_MS);
        let pieces = speaker_pieces(Channel::System, Arc::new(samples), speech, diarizer).await;
        transcribe_pieces(transcriber, meeting, pause, prompt, Channel::System, pieces, &mut segments).await?;
    }
    let mut segments = drop_echo(segments);
    renumber_speakers(&mut segments);
    Ok(segments)
}

/// Renumbers the speakers of each channel 1..n in order of first appearance (by start,
/// then the existing order), so dropped lines leave no gaps. Segments without a speaker
/// (a Remote meeting's mic) stay as they are.
fn renumber_speakers(segments: &mut [FineSegment]) {
    let mut order: Vec<usize> = (0..segments.len()).filter(|&i| segments[i].speaker.is_some()).collect();
    order.sort_by_key(|&i| segments[i].start_ms);
    let mut seen: Vec<(Channel, i64)> = Vec::new();
    for i in order {
        if let Some(old) = segments[i].speaker {
            let key = (segments[i].channel, old);
            if !seen.contains(&key) {
                seen.push(key);
            }
            let place = seen.iter().filter(|s| s.0 == key.0).position(|&s| s == key).unwrap();
            segments[i].speaker = Some(place as i64 + 1);
        }
    }
}

/// Transcribes each piece of one channel into `segments`, skipping empty text.
async fn transcribe_pieces(
    transcriber: &dyn FineTranscriber,
    meeting: &Meeting,
    pause: &mut Pause<'_>,
    prompt: Option<&str>,
    channel: Channel,
    pieces: Vec<(Piece, Option<i64>)>,
    segments: &mut Vec<FineSegment>,
) -> Result<(), String> {
    for (piece, speaker) in pieces {
        pause.wait().await;
        let text = transcriber.transcribe(&piece, &meeting.language, prompt).await?;
        let text = text.trim();
        if !text.is_empty() {
            segments.push(FineSegment {
                channel,
                speaker,
                start_ms: piece.start_ms,
                end_ms: piece.end_ms,
                text: text.into(),
            });
        }
    }
    Ok(())
}

/// The app's fine model on the Whisper engine. The model follows the meeting's
/// language and is loaded only when it is not loaded already.
pub struct WhisperFine<R: Runtime> {
    pub app: AppHandle<R>,
}

#[async_trait]
impl<R: Runtime> FineTranscriber for WhisperFine<R> {
    async fn transcribe(&self, piece: &Piece, language: &str, prompt: Option<&str>) -> Result<String, String> {
        if language.trim().is_empty() || language.starts_with("auto") {
            return Err(format!("the fine pass needs a language, got {language:?}"));
        }
        let model = models::for_language(&prefs::load(&self.app), language).fine;
        crate::whisper_engine::commands::whisper_init().await?;
        let engine = crate::whisper_engine::commands::WHISPER_ENGINE
            .lock()
            .unwrap()
            .clone()
            .ok_or("Whisper engine is not initialized")?;
        if engine.get_current_model().await.as_deref() != Some(model.as_str()) {
            engine
                .discover_models()
                .await
                .map_err(|e| format!("Failed to discover Whisper models: {e}"))?;
            engine
                .load_model(&model)
                .await
                .map_err(|e| format!("Failed to load model '{model}': {e}"))?;
        }
        engine
            .transcribe_audio(piece.samples.clone(), Some(language.into()), prompt.map(String::from))
            .await
            .map_err(|e| e.to_string())
    }

    async fn release(&self) {
        let engine = crate::whisper_engine::commands::WHISPER_ENGINE.lock().unwrap().clone();
        if let Some(engine) = engine {
            engine.unload_model().await;
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Speech-like bursts: 5 s of harmonics, 5 s of silence, repeated (16 kHz).
    pub(crate) fn speech(seconds: f32) -> Vec<f32> {
        (0..(seconds * 16_000.0) as usize)
            .map(|i| {
                let t = i as f32 / 16_000.0;
                if t % 10.0 >= 5.0 {
                    return 0.0;
                }
                let f = 200.0 + (t * 50.0).sin() * 100.0;
                let tau = std::f32::consts::TAU;
                (0.3 + 0.1 * (t * 5.0).sin())
                    * (0.5 * (tau * f * t).sin()
                        + 0.3 * (tau * 2.0 * f * t).sin()
                        + 0.2 * (tau * 3.0 * f * t).sin())
            })
            .collect()
    }

    #[test]
    fn pieces_are_at_most_30_s() {
        let audio = speech(95.0);
        // Silero hears only the first burst of this synthetic signal as speech, so the
        // cutting and merging is checked on `spans` below.
        let pieces = split_speech(&audio, MAX_PIECE_MS);
        assert!(!pieces.is_empty());
        for p in &pieces {
            assert!(p.end_ms > p.start_ms && p.end_ms - p.start_ms <= MAX_PIECE_MS);
            assert_eq!(p.samples.len() as i64, (p.end_ms - p.start_ms) * SAMPLES_PER_MS);
        }
        assert!(pieces.windows(2).all(|w| w[0].end_ms <= w[1].start_ms));

        // One region longer than a piece is cut; short ones next to each other merge.
        let spans = spans(&[(0, 70_000), (71_000, 75_000), (76_000, 80_000)], 80_000, MAX_PIECE_MS);
        assert_eq!(spans, vec![(0, 30_000), (30_000, 60_000), (60_000, 80_000)]);
    }

    struct Fixed(Result<Vec<Turn>, String>);

    impl Diarizer for Fixed {
        fn diarize(&self, _samples: &[f32]) -> Result<Vec<Turn>, String> {
            self.0.clone()
        }
    }

    fn turn(start_ms: i64, end_ms: i64, speaker: u32) -> Turn {
        Turn { start_ms, end_ms, speaker }
    }

    fn labelled<S: Copy>(pieces: &[(Piece, S)]) -> Vec<(i64, i64, S)> {
        pieces.iter().map(|(p, speaker)| (p.start_ms, p.end_ms, *speaker)).collect()
    }

    #[test]
    fn system_pieces_follow_turns() {
        // One 9 s stretch of speech, spoken by speaker 1 until 4 s and by speaker 2 after.
        let samples: Vec<f32> = (0..9_000 * SAMPLES_PER_MS).map(|i| i as f32).collect();
        let speech = [Piece { start_ms: 0, end_ms: 9_000, samples: samples.clone() }];
        let pieces = cut_at_turns(&speech, &[turn(0, 4_000, 1), turn(4_000, 9_000, 2)]);
        assert_eq!(labelled(&pieces), vec![(0, 4_000, 1), (4_000, 9_000, 2)]);
        // Each piece carries exactly its own audio.
        assert_eq!(pieces[1].0.samples, samples[4_000 * 16..]);

        // Silence between turns is not transcribed, and turns past the audio are cut.
        let pieces = cut_at_turns(&speech, &[turn(1_000, 2_000, 1), turn(8_000, 20_000, 2)]);
        assert_eq!(labelled(&pieces), vec![(1_000, 2_000, 1), (8_000, 9_000, 2)]);
    }

    #[test]
    fn sliver_slices_are_merged_or_dropped() {
        let samples: Vec<f32> = (0..10_000 * SAMPLES_PER_MS).map(|i| i as f32).collect();
        let speech = [Piece { start_ms: 0, end_ms: 10_000, samples: samples.clone() }];

        // 100 ms of speaker 2 touches the next slice of speaker 2: merged into it.
        let cut = cut_at_turns(&speech, &[turn(0, 3_000, 1), turn(3_000, 3_100, 2), turn(3_100, 6_000, 2)]);
        assert_eq!(labelled(&cut), vec![(0, 3_000, 1), (3_000, 6_000, 2)]);
        assert_eq!(cut[1].0.samples, samples[3_000 * 16..6_000 * 16]);

        // It merges backwards as well, and the audio stays contiguous.
        let cut = cut_at_turns(&speech, &[turn(0, 3_000, 1), turn(3_000, 6_000, 2), turn(6_000, 6_200, 2)]);
        assert_eq!(labelled(&cut), vec![(0, 3_000, 1), (3_000, 6_200, 2)]);
        assert_eq!(cut[1].0.samples, samples[3_000 * 16..6_200 * 16]);

        // Between two other speakers, or alone, there is nothing to merge into: dropped.
        let cut = cut_at_turns(&speech, &[turn(0, 3_000, 1), turn(3_000, 3_200, 2), turn(3_200, 6_000, 1)]);
        assert_eq!(labelled(&cut), vec![(0, 3_000, 1), (3_200, 6_000, 1)]);
        assert!(cut_at_turns(&speech, &[turn(1_000, 1_299, 1)]).is_empty());
        // 300 ms is long enough.
        assert_eq!(labelled(&cut_at_turns(&speech, &[turn(1_000, 1_300, 1)])), vec![(1_000, 1_300, 1)]);

        // A merge never makes a piece longer than Whisper's window.
        let long = [
            Piece { start_ms: 0, end_ms: 30_000, samples: vec![0.0; 30_000 * 16] },
            Piece { start_ms: 30_000, end_ms: 30_100, samples: vec![0.0; 100 * 16] },
        ];
        let cut = cut_at_turns(&long, &[turn(0, 30_100, 1)]);
        assert_eq!(labelled(&cut), vec![(0, 30_000, 1)]);
    }

    #[tokio::test]
    async fn system_pieces_use_the_diarizer_on_detected_speech() {
        // Silero hears speech from about 0.45 s to 1.6 s in this signal.
        let audio = Arc::new(speech(12.0));
        let turns = Fixed(Ok(vec![turn(0, 1_000, 1), turn(1_000, 9_000, 2)]));
        let got = labelled(&speaker_pieces(Channel::System, audio.clone(), split_speech(&audio, MAX_PIECE_MS), Some(Arc::new(turns))).await);
        assert_eq!(got.len(), 2, "{got:?}");
        assert_eq!((got[0].1, got[0].2), (1_000, Some(1)));
        assert_eq!((got[1].0, got[1].2), (1_000, Some(2)));
    }

    #[tokio::test]
    async fn hybrid_mic_keeps_speech_outside_every_turn_without_a_speaker() {
        let audio = Arc::new(vec![0.0; 2_000 * SAMPLES_PER_MS as usize]);
        let speech = || vec![Piece { start_ms: 0, end_ms: 2_000, samples: audio.to_vec() }];
        let diarizer = || Some(Arc::new(Fixed(Ok(vec![turn(0, 800, 1)]))) as Arc<dyn Diarizer>);
        // The mic (only diarized in a Hybrid meeting) keeps what the diarizer left out.
        let mic = speaker_pieces(Channel::Mic, audio.clone(), speech(), diarizer()).await;
        assert_eq!(labelled(&mic), vec![(0, 800, Some(1)), (800, 2_000, None)]);
        assert_eq!(mic[1].0.samples.len(), 1_200 * SAMPLES_PER_MS as usize);
        // The system channel drops it, as before.
        let system = speaker_pieces(Channel::System, audio.clone(), speech(), diarizer()).await;
        assert_eq!(labelled(&system), vec![(0, 800, Some(1))]);
        // A remainder under MIN_SLICE_MS is a seam, not speech.
        let short = vec![Piece { start_ms: 0, end_ms: 1_000, samples: audio[..1_000 * 16].to_vec() }];
        let mic = speaker_pieces(Channel::Mic, audio.clone(), short, diarizer()).await;
        assert_eq!(labelled(&mic), vec![(0, 800, Some(1))]);
    }

    #[tokio::test]
    async fn without_turns_the_system_channel_is_one_speaker() {
        let audio = Arc::new(speech(12.0));
        let plain = labelled(&speaker_pieces(Channel::System, audio.clone(), split_speech(&audio, MAX_PIECE_MS), None).await);
        assert!(!plain.is_empty() && plain.iter().all(|p| p.2 == Some(1)));
        let spans: Vec<_> = split_speech(&audio, MAX_PIECE_MS).iter().map(|p| (p.start_ms, p.end_ms)).collect();
        assert_eq!(plain.iter().map(|p| (p.0, p.1)).collect::<Vec<_>>(), spans);

        // A diarizer that fails or hears nobody changes nothing.
        for fixed in [Fixed(Err("model broke".into())), Fixed(Ok(vec![]))] {
            let got = labelled(&speaker_pieces(Channel::System, audio.clone(), split_speech(&audio, MAX_PIECE_MS), Some(Arc::new(fixed))).await);
            assert_eq!(got, plain);
        }
    }

    #[tokio::test]
    async fn turns_past_the_audio_or_empty_are_clipped() {
        let audio = Arc::new(speech(12.0));
        // Turns reach past the audio, and one is empty.
        let turns = Fixed(Ok(vec![turn(0, 100_000, 1), turn(50_000, 50_000, 2)]));
        let got = labelled(&speaker_pieces(Channel::System, audio.clone(), split_speech(&audio, MAX_PIECE_MS), Some(Arc::new(turns))).await);
        assert!(!got.is_empty());
        assert!(got.iter().all(|&(a, b, s)| s == Some(1) && b > a && b - a <= MAX_PIECE_MS && b <= 12_000));
    }

    #[test]
    fn speaker_mode_needs_the_mic_over_the_system_speech() {
        let system = [(2_000, 8_000), (12_000, 20_000)];
        let speaker_mode = |mic: &[(i64, i64)]| mic_share(mic, &system).is_some_and(|s| s >= SPEAKER_MODE_OVERLAP);
        // The mic covers most of the system speech: the speakers are heard.
        assert!(mic_share(&[(0, 9_000), (11_000, 21_000)], &system).is_some_and(|share| share > 0.99));
        assert!(!speaker_mode(&[(2_000, 8_000)])); // 6/14
        assert!(speaker_mode(&[(2_000, 8_000), (12_000, 17_000)])); // 11/14
        // A headset: the mic speaks only in the system's silences.
        assert_eq!(mic_share(&[(0, 1_500), (9_000, 11_000), (21_000, 30_000)], &system), Some(0.0));
        // Overlapping mic regions are not counted twice.
        assert_eq!(mic_share(&[(2_000, 5_000), (4_000, 6_000)], &system), Some(4.0 / 14.0));
        // No system speech.
        assert!(mic_share(&[(0, 30_000)], &[]).is_none());
        assert!(mic_share(&[], &[]).is_none());
    }

    #[test]
    fn the_mic_is_cut_where_the_system_speaks() {
        let system = [(2_000, 8_000), (12_000, 20_000)];
        // The echo tail follows each system region; nothing is cut before it.
        assert_eq!(gate_mic(&[(0, 30_000)], &system), vec![(0, 2_000), (8_500, 12_000), (20_500, 30_000)]);
        // A gap under MIN_SLICE_MS after the tail is dropped.
        assert_eq!(gate_mic(&[(0, 30_000)], &[(2_000, 8_000), (8_700, 20_000)]), vec![(0, 2_000), (20_500, 30_000)]);
        // Mic speech entirely inside system speech: nothing.
        assert!(gate_mic(&[(3_000, 7_000), (13_000, 19_000)], &system).is_empty());
        // Mic speech away from the system is untouched.
        assert_eq!(gate_mic(&[(25_000, 28_000)], &system), vec![(25_000, 28_000)]);
        // Overlapping mic regions are cut as one, so no audio is taken twice.
        assert_eq!(
            gate_mic(&[(0, 5_000), (3_000, 30_000)], &system),
            vec![(0, 2_000), (8_500, 12_000), (20_500, 30_000)]
        );
    }

    #[test]
    fn gated_parts_become_pieces_per_silence() {
        let system = [(5_000, 8_000)];
        let pieces = |mic: &[(i64, i64)]| -> Vec<(i64, i64)> {
            let groups = silence_groups(&gate_mic(mic, &system), &system);
            groups.iter().flat_map(|g| spans(g, 60_000, MAX_PIECE_MS)).collect()
        };
        // Two parts in one silence make one piece.
        assert_eq!(pieces(&[(0, 1_000), (2_000, 3_000)]), vec![(0, 3_000)]);
        // Parts on either side of the system speech stay apart, however short the gap.
        assert_eq!(pieces(&[(0, 20_000)]), vec![(0, 5_000), (8_500, 20_000)]);
        assert_eq!(pieces(&[(0, 4_000), (9_000, 12_000), (13_000, 14_000)]), vec![(0, 4_000), (9_000, 14_000)]);
    }

    #[test]
    fn speakers_are_renumbered_without_gaps() {
        let segment = |channel, speaker, start_ms| FineSegment {
            channel,
            speaker,
            start_ms,
            end_ms: start_ms + 500,
            text: "x".into(),
        };
        // The mic comes first in the list but speaks in between.
        let mut segments = vec![
            segment(Channel::Mic, None, 1_500),
            segment(Channel::System, Some(4), 0),
            segment(Channel::System, Some(2), 1_000),
            segment(Channel::System, Some(4), 2_000),
            segment(Channel::System, Some(9), 3_000),
        ];
        renumber_speakers(&mut segments);
        let speakers: Vec<_> = segments.iter().map(|s| s.speaker).collect();
        assert_eq!(speakers, vec![None, Some(1), Some(2), Some(1), Some(3)]);
    }

    #[test]
    fn speakers_are_renumbered_per_channel() {
        let segment = |channel, speaker, start_ms| FineSegment {
            channel,
            speaker,
            start_ms,
            end_ms: start_ms + 500,
            text: "x".into(),
        };
        let mut segments = vec![
            segment(Channel::Mic, Some(3), 0),
            segment(Channel::System, Some(5), 1_000),
            segment(Channel::Mic, Some(7), 2_000),
            segment(Channel::System, Some(2), 3_000),
            segment(Channel::Mic, None, 4_000),
        ];
        renumber_speakers(&mut segments);
        let speakers: Vec<_> = segments.iter().map(|s| s.speaker).collect();
        assert_eq!(speakers, vec![Some(1), Some(1), Some(2), Some(2), None]);
    }

    #[test]
    fn silence_gives_no_pieces() {
        assert!(split_speech(&vec![0.0; 16_000 * 20], MAX_PIECE_MS).is_empty());
        assert!(split_speech(&[], MAX_PIECE_MS).is_empty());
    }
}
