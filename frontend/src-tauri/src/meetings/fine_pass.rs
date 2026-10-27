//! The high-accuracy pass after a recording: the speech in each channel's temporary
//! audio, cut into pieces of at most 30 s and transcribed by the meeting's fine Whisper
//! model with the language forced to the meeting's language.

use std::path::Path;

use async_trait::async_trait;
use clueless_core::model::{Channel, FineSegment, Meeting};
use tauri::{AppHandle, Runtime};

use super::queue::Pause;
use super::{models, prefs, temp_audio};

/// Whisper's window.
pub const MAX_PIECE_MS: i64 = 30_000;
/// 16 kHz audio.
const SAMPLES_PER_MS: i64 = 16;
/// Bridges natural pauses (the batch value of `audio::vad`).
const VAD_REDEMPTION_MS: u32 = 2000;

pub struct Piece {
    pub start_ms: i64,
    pub end_ms: i64,
    pub samples: Vec<f32>,
}

#[async_trait]
#[allow(clippy::double_must_use)] // async_trait adds #[must_use] to the boxed futures
pub trait FineTranscriber: Send + Sync + 'static {
    /// The text of one piece; `language` is a language code, never "auto".
    async fn transcribe(&self, piece: &Piece, language: &str) -> Result<String, String>;
    /// The queue ran dry: free the model.
    async fn release(&self) {}
}

/// Speech regions of `samples` (16 kHz mono), merged while a piece stays within
/// `max_ms` and cut where a single region is longer.
pub fn split_speech(samples: &[f32], max_ms: i64) -> Vec<Piece> {
    let len_ms = samples.len() as i64 / SAMPLES_PER_MS;
    let regions: Vec<(i64, i64)> =
        match crate::audio::vad::get_speech_chunks(samples, VAD_REDEMPTION_MS) {
            Ok(found) => found
                .iter()
                .map(|s| (s.start_timestamp_ms as i64, s.end_timestamp_ms as i64))
                .collect(),
            Err(e) => {
                log::warn!("VAD failed ({e}); the fine pass takes the whole channel");
                vec![(0, len_ms)]
            }
        };
    spans(&regions, len_ms, max_ms)
        .into_iter()
        .map(|(start_ms, end_ms)| Piece {
            start_ms,
            end_ms,
            samples: samples[(start_ms * SAMPLES_PER_MS) as usize..(end_ms * SAMPLES_PER_MS) as usize]
                .to_vec(),
        })
        .collect()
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

/// Fine segments of both channels (`speaker` is set by diarization later). Waits at
/// `pause` before every piece, so a new recording gets the machine to itself.
// shortcut: a channel is read whole (~230 MB per hour); stream it if meetings get long.
pub async fn run(
    transcriber: &dyn FineTranscriber,
    meeting: &Meeting,
    dir: &Path,
    pause: &mut Pause<'_>,
) -> Result<Vec<FineSegment>, String> {
    let mut segments = Vec::new();
    for channel in [Channel::Mic, Channel::System] {
        let Some(samples) = temp_audio::read_channel(dir, channel).map_err(|e| e.to_string())?
        else {
            continue;
        };
        for piece in split_speech(&samples, MAX_PIECE_MS) {
            pause.wait().await;
            let text = transcriber.transcribe(&piece, &meeting.language).await?;
            let text = text.trim();
            if !text.is_empty() {
                segments.push(FineSegment {
                    channel,
                    speaker: None,
                    start_ms: piece.start_ms,
                    end_ms: piece.end_ms,
                    text: text.into(),
                });
            }
        }
    }
    Ok(segments)
}

/// The app's fine model on the Whisper engine. The model follows the meeting's
/// language and is loaded only when it is not loaded already.
pub struct WhisperFine<R: Runtime> {
    pub app: AppHandle<R>,
}

#[async_trait]
impl<R: Runtime> FineTranscriber for WhisperFine<R> {
    async fn transcribe(&self, piece: &Piece, language: &str) -> Result<String, String> {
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
            .transcribe_audio(piece.samples.clone(), Some(language.into()))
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

    #[test]
    fn silence_gives_no_pieces() {
        assert!(split_speech(&vec![0.0; 16_000 * 20], MAX_PIECE_MS).is_empty());
        assert!(split_speech(&[], MAX_PIECE_MS).is_empty());
    }
}
