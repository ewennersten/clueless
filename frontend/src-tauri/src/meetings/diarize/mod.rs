//! On-device speaker diarization of the system channel (the other participants):
//! pyannote segmentation-3.0 finds who of up to three speakers talks in each 10 s window,
//! WeSpeaker ResNet34 embeds each of them, and clustering links them across windows.

mod cluster;
mod embedding;
mod segmentation;

use std::borrow::Cow;
use std::path::{Path, PathBuf};

use ort::session::Session;

pub use cluster::cluster;
use embedding::Embedder;
use segmentation::{Segmenter, WINDOW};

/// A stretch of speech by one speaker. Speakers are 1..n by first appearance.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Turn {
    pub start_ms: i64,
    pub end_ms: i64,
    pub speaker: u32,
}

pub trait Diarizer: Send + Sync {
    /// Speaker turns of 16 kHz mono audio, ordered by start.
    fn diarize(&self, samples: &[f32]) -> Result<Vec<Turn>, String>;
}

/// A pinned model file on Hugging Face, stored at `<models>/diarization/<name>/<file>`.
pub struct ModelFile {
    pub name: &'static str,
    url: &'static str,
    file: &'static str,
    bytes: u64,
    sha256: &'static str,
}

// Sizes and SHA-256 are the Hugging Face LFS ids at the pinned revisions.
pub const SEGMENTATION: ModelFile = ModelFile {
    name: "pyannote-segmentation-3.0",
    url: "https://huggingface.co/onnx-community/pyannote-segmentation-3.0/resolve/733a93b6473d019a773298e08cefa686894b1854/onnx/model.onnx",
    file: "model.onnx",
    bytes: 5_986_908,
    sha256: "057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25",
};

pub const EMBEDDING: ModelFile = ModelFile {
    name: "wespeaker-resnet34-lm",
    url: "https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/f0c48c298fd835726c27956a5d617bad7115627e/voxceleb_resnet34_LM.onnx",
    file: "voxceleb_resnet34_LM.onnx",
    bytes: 26_530_309,
    sha256: "7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068",
};

pub fn model(name: &str) -> Option<&'static ModelFile> {
    [&SEGMENTATION, &EMBEDDING].into_iter().find(|m| m.name == name)
}

impl ModelFile {
    pub fn path(&self, models_dir: &Path) -> PathBuf {
        models_dir.join("diarization").join(self.name).join(self.file)
    }

    pub fn size_mb(&self) -> u32 {
        self.bytes.div_ceil(1 << 20) as u32
    }

    /// Present at its exact size (it only gets its real name after the hash check).
    pub fn on_disk(&self, models_dir: &Path) -> bool {
        std::fs::metadata(self.path(models_dir)).is_ok_and(|m| m.len() == self.bytes)
    }

    /// Downloads to `<file>.part`, checks size and SHA-256, then moves it into place.
    pub async fn download(&self, models_dir: &Path) -> Result<(), String> {
        fetch(self.url, &self.path(models_dir), self.bytes, self.sha256).await
    }
}

async fn fetch(url: &str, dest: &Path, bytes: u64, sha256: &str) -> Result<(), String> {
    let mut part = dest.as_os_str().to_owned();
    part.push(".part");
    let part = PathBuf::from(part);
    let result = fetch_to(url, dest, &part, bytes, sha256).await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&part).await;
    }
    result
}

async fn fetch_to(url: &str, dest: &Path, part: &Path, bytes: u64, sha256: &str) -> Result<(), String> {
    use tokio::io::AsyncWriteExt;
    if let Some(dir) = dest.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(|e| e.to_string())?;
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("Clueless/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("download failed: {e}"))?;
    let mut file = tokio::fs::File::create(part).await.map_err(|e| e.to_string())?;
    let mut written = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("download failed: {e}"))? {
        written += chunk.len() as u64;
        if written > bytes {
            return Err(format!("{url} is larger than the pinned {bytes} bytes"));
        }
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    if written != bytes {
        return Err(format!("{url} has {written} bytes, expected {bytes}"));
    }
    crate::parakeet_engine::parakeet_engine::verify_sha256(part, url, sha256)
        .await
        .map_err(|e| e.to_string())?;
    tokio::fs::rename(part, dest).await.map_err(|e| e.to_string())
}

fn session(path: &Path) -> Result<Session, String> {
    crate::ensure_onnx_runtime_available().map_err(|e| e.to_string())?;
    Session::builder()
        .and_then(|b| b.commit_from_file(path))
        .map_err(|e| format!("loading {}: {e}", path.display()))
}

const SAMPLES_PER_MS: f64 = 16.0;
/// Windows overlap by half; each one owns the middle of its overlap with the next.
const HOP: usize = WINDOW / 2;
/// A local speaker needs this much speech in a window to get an embedding.
const MIN_SPEECH_SAMPLES: usize = 16_000;
/// Cosine distance (average linkage) below which clusters merge; raised from 0.6 after
/// the first real meeting split ~6 people into 30. Tuned in manual check (c).
const THRESHOLD: f32 = 0.7;
const MIN_GAP_MS: i64 = 500;

pub struct OnnxDiarizer {
    segmenter: Segmenter,
    embedder: Embedder,
}

impl OnnxDiarizer {
    /// `models_dir` is the app's models directory (`<app data>/models`).
    pub fn load(models_dir: &Path) -> Result<Self, String> {
        Ok(Self {
            segmenter: Segmenter::load(&SEGMENTATION.path(models_dir))?,
            embedder: Embedder::load(&EMBEDDING.path(models_dir))?,
        })
    }
}

impl Diarizer for OnnxDiarizer {
    fn diarize(&self, samples: &[f32]) -> Result<Vec<Turn>, String> {
        // A NaN would reach the embeddings and make every cluster distance incomparable.
        let samples = &*finite(samples);
        let len = samples.len();
        let mut embeddings = Vec::new();
        // (start, end, embedding index), in samples.
        let mut pieces: Vec<(usize, usize, usize)> = Vec::new();
        let mut start = 0;
        while start < len {
            let last = start + WINDOW >= len;
            let mut window = samples[start..len.min(start + WINDOW)].to_vec();
            window.resize(WINDOW, 0.0);
            let (frames, step) = self.segmenter.activity(&window)?;
            let own_from = if start == 0 { 0 } else { start + (WINDOW - HOP) / 2 };
            let own_to = if last { len } else { start + HOP + (WINDOW - HOP) / 2 };
            let span = |i: usize| {
                let at = |f: usize| (start + (f as f64 * step) as usize).min(len);
                (at(i), at(i + 1))
            };
            for speaker in 0..3 {
                let active: Vec<usize> = (0..frames.len()).filter(|&i| frames[i][speaker]).collect();
                let speech: Vec<f32> = active
                    .iter()
                    .flat_map(|&i| {
                        let (a, b) = span(i);
                        samples[a..b].iter().copied()
                    })
                    .collect();
                // shortcut: a local speaker with under 1 s in a window is dropped, not
                // assigned to the nearest cluster; revisit if short replies go unlabelled.
                if speech.len() < MIN_SPEECH_SAMPLES {
                    continue;
                }
                let index = embeddings.len();
                embeddings.push(self.embedder.embed(&speech)?);
                for run in active.chunk_by(|a, b| b - a == 1) {
                    let (from, to) = (span(run[0]).0.max(own_from), span(run[run.len() - 1]).1.min(own_to));
                    if from < to {
                        pieces.push((from, to, index));
                    }
                }
            }
            if last {
                break;
            }
            start += HOP;
        }
        let labels = cluster(&embeddings, THRESHOLD);
        let ms = |s: usize| (s as f64 / SAMPLES_PER_MS).round() as i64;
        let raw = pieces
            .into_iter()
            .map(|(from, to, i)| Turn { start_ms: ms(from), end_ms: ms(to), speaker: labels[i] })
            .collect();
        Ok(number_by_first_appearance(merge_turns(raw, MIN_GAP_MS)))
    }
}

/// `samples` with NaN and infinite values set to silence (borrowed when there are none).
fn finite(samples: &[f32]) -> Cow<'_, [f32]> {
    if samples.iter().all(|s| s.is_finite()) {
        Cow::Borrowed(samples)
    } else {
        Cow::Owned(samples.iter().map(|&s| if s.is_finite() { s } else { 0.0 }).collect())
    }
}

/// Sorts turns by start and joins a turn into the previous one when it is the same
/// speaker and starts less than `min_gap_ms` after it ends.
pub fn merge_turns(mut raw: Vec<Turn>, min_gap_ms: i64) -> Vec<Turn> {
    raw.sort_by_key(|t| (t.start_ms, t.end_ms));
    let mut out: Vec<Turn> = Vec::with_capacity(raw.len());
    for t in raw {
        match out.last_mut() {
            Some(prev) if prev.speaker == t.speaker && t.start_ms - prev.end_ms < min_gap_ms => {
                prev.end_ms = prev.end_ms.max(t.end_ms);
            }
            _ => out.push(t),
        }
    }
    out
}

/// Renumbers speakers 1..n in the order they first speak (`turns` sorted by start).
fn number_by_first_appearance(mut turns: Vec<Turn>) -> Vec<Turn> {
    let mut seen: Vec<u32> = Vec::new();
    for t in &mut turns {
        t.speaker = match seen.iter().position(|&s| s == t.speaker) {
            Some(p) => p as u32 + 1,
            None => {
                seen.push(t.speaker);
                seen.len() as u32
            }
        };
    }
    turns
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(start_ms: i64, end_ms: i64, speaker: u32) -> Turn {
        Turn { start_ms, end_ms, speaker }
    }

    #[test]
    fn merge_turns_joins_short_gaps() {
        let raw = vec![
            turn(1_800, 3_000, 1), // out of order on purpose
            turn(0, 1_500, 1),     // 300 ms gap → joined
            turn(3_600, 4_000, 1), // 600 ms gap → kept apart
            turn(4_100, 5_000, 2), // another speaker in between
            turn(5_200, 6_000, 1),
        ];
        assert_eq!(
            merge_turns(raw, 500),
            vec![turn(0, 3_000, 1), turn(3_600, 4_000, 1), turn(4_100, 5_000, 2), turn(5_200, 6_000, 1)]
        );
    }

    #[test]
    fn speakers_numbered_by_first_appearance() {
        let turns = vec![turn(0, 1_000, 3), turn(1_000, 2_000, 1), turn(2_000, 3_000, 3), turn(3_000, 4_000, 2)];
        let speakers: Vec<u32> = number_by_first_appearance(turns).iter().map(|t| t.speaker).collect();
        assert_eq!(speakers, vec![1, 2, 1, 3]);
    }

    #[test]
    fn non_finite_samples_do_not_poison_clustering() {
        let clean = [0.1, -0.2, 0.3];
        assert!(matches!(finite(&clean), std::borrow::Cow::Borrowed(_)), "clean audio is not copied");
        let dirty = [0.1, f32::NAN, f32::INFINITY, f32::NEG_INFINITY, -0.2];
        assert_eq!(finite(&dirty).as_ref(), [0.1, 0.0, 0.0, 0.0, -0.2]);
    }

    #[test]
    fn models_are_pinned_on_hugging_face() {
        for m in [&SEGMENTATION, &EMBEDDING] {
            assert!(m.url.starts_with("https://huggingface.co/") && !m.url.contains("/resolve/main/"), "{}", m.name);
            assert!(m.url.ends_with(m.file) && m.sha256.len() == 64, "{}", m.name);
        }
    }

    /// Serves `body` once over HTTP on a local port and returns its URL.
    fn serve_once(body: &'static [u8]) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/model.onnx", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0u8; 4096]);
            let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(body).unwrap();
        });
        url
    }

    #[tokio::test]
    async fn download_lands_only_after_the_hash_matches() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("diarization/x/model.onnx");
        let part = dir.path().join("diarization/x/model.onnx.part");
        // sha256("abc")
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

        let err = fetch(&serve_once(b"abd"), &dest, 3, abc).await.unwrap_err();
        assert!(err.contains("checksum"), "{err}");
        assert!(!dest.exists() && !part.exists());

        let err = fetch(&serve_once(b"abcd"), &dest, 3, abc).await.unwrap_err();
        assert!(err.contains("larger"), "{err}");
        assert!(!dest.exists() && !part.exists());

        fetch(&serve_once(b"abc"), &dest, 3, abc).await.unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"abc");
        assert!(!part.exists());
    }

    /// Local check on real audio:
    /// `CLUELESS_DIARIZE_MODELS=<dir with diarization/…> CLUELESS_DIARIZE_WAV=<16 kHz mono
    /// 16-bit WAV> cargo test -p clueless --lib diarize_smoke -- --ignored --nocapture`
    #[test]
    #[ignore = "needs the real models and a WAV file"]
    fn diarize_smoke() {
        let models = std::env::var("CLUELESS_DIARIZE_MODELS").expect("CLUELESS_DIARIZE_MODELS");
        let wav = std::fs::read(std::env::var("CLUELESS_DIARIZE_WAV").expect("CLUELESS_DIARIZE_WAV")).unwrap();
        let data = wav.windows(4).position(|w| w == b"data").expect("no data chunk") + 8;
        let samples: Vec<f32> = wav[data..]
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
            .collect();
        let diarizer = OnnxDiarizer::load(Path::new(&models)).unwrap();
        let started = std::time::Instant::now();
        let turns = diarizer.diarize(&samples).unwrap();
        println!("{:.1} s of audio in {:?}", samples.len() as f64 / 16_000.0, started.elapsed());
        for t in &turns {
            println!("{:>8.2} – {:>8.2}  Talare {}", t.start_ms as f64 / 1000.0, t.end_ms as f64 / 1000.0, t.speaker);
        }
        assert!(!turns.is_empty());
    }
}
