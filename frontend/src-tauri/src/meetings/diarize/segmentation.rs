//! pyannote segmentation-3.0: who of up to three local speakers talks in each frame of a
//! 10 s window.

use std::path::Path;
use std::sync::Mutex;

use ort::session::Session;
use ort::value::Tensor;

/// The model's window: 10 s at 16 kHz.
pub const WINDOW: usize = 160_000;

/// Powerset classes of segmentation-3.0: ∅, s1, s2, s3, s1+s2, s1+s3, s2+s3.
const POWERSET: [[bool; 3]; 7] = [
    [false, false, false],
    [true, false, false],
    [false, true, false],
    [false, false, true],
    [true, true, false],
    [true, false, true],
    [false, true, true],
];

pub struct Segmenter(Mutex<Session>);

impl Segmenter {
    pub fn load(path: &Path) -> Result<Self, String> {
        super::session(path).map(|s| Self(Mutex::new(s)))
    }

    /// Activity of the three local speakers per frame of one window (`WINDOW` samples),
    /// and the frame step in samples (read from the output length, about 270).
    pub fn activity(&self, window: &[f32]) -> Result<(Vec<[bool; 3]>, f64), String> {
        let input = Tensor::from_array(([1usize, 1, WINDOW], window.to_vec())).map_err(|e| e.to_string())?;
        let mut session = self.0.lock().map_err(|e| e.to_string())?;
        let outputs = session.run(ort::inputs![input]).map_err(|e| e.to_string())?;
        let (shape, logits) = outputs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let (frames, classes) = (shape[1] as usize, shape[2] as usize);
        if classes != POWERSET.len() || frames == 0 {
            return Err(format!("unexpected segmentation output shape {shape:?}"));
        }
        Ok((decode(logits, classes), WINDOW as f64 / frames as f64))
    }
}

/// Argmax per frame, mapped to the speakers of that powerset class.
fn decode(logits: &[f32], classes: usize) -> Vec<[bool; 3]> {
    logits
        .chunks_exact(classes)
        .map(|frame| {
            let best = (0..classes).max_by(|&a, &b| frame[a].total_cmp(&frame[b])).unwrap_or(0);
            POWERSET[best]
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn powerset_decodes_overlap_into_both_speakers() {
        let logits = [
            9.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, // silence
            0.0, 0.0, 9.0, 0.0, 0.0, 0.0, 0.0, // s2
            0.0, 0.0, 0.0, 0.0, 0.0, 9.0, 0.0, // s1 + s3
        ];
        assert_eq!(
            decode(&logits, 7),
            vec![[false, false, false], [false, true, false], [true, false, true]]
        );
    }
}
