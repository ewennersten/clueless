//! WeSpeaker ResNet34-LM speaker embeddings from Kaldi-style 80-bin fbank features.

use std::path::Path;
use std::sync::Mutex;

use ort::session::Session;
use ort::value::Tensor;

pub const MEL_BINS: usize = 80;

const FRAME: usize = 400; // 25 ms
const SHIFT: usize = 160; // 10 ms
const FFT: usize = 512;

/// Kaldi `compute-fbank` features as WeSpeaker computes them (torchaudio
/// `kaldi.fbank`): 25 ms window, 10 ms hop, dither 0, DC removal, pre-emphasis 0.97,
/// 512-point power spectrum, 80 mel bins from 20 Hz to 8 kHz, `snip_edges`. The window is
/// Hamming rather than Kaldi's default Povey, because WeSpeaker trained with Hamming.
pub fn fbank(samples: &[f32]) -> Vec<[f32; MEL_BINS]> {
    if samples.len() < FRAME {
        return Vec::new();
    }
    let window: Vec<f32> = (0..FRAME)
        .map(|i| 0.54 - 0.46 * (2.0 * std::f32::consts::PI * i as f32 / (FRAME - 1) as f32).cos())
        .collect();
    let banks = mel_banks();
    let fft = realfft::RealFftPlanner::<f32>::new().plan_fft_forward(FFT);
    let mut input = fft.make_input_vec();
    let mut spectrum = fft.make_output_vec();
    (0..1 + (samples.len() - FRAME) / SHIFT)
        .map(|f| {
            let frame = &samples[f * SHIFT..f * SHIFT + FRAME];
            let mean = frame.iter().sum::<f32>() / FRAME as f32;
            input.fill(0.0);
            for i in 0..FRAME {
                let previous = frame[i.saturating_sub(1)] - mean;
                input[i] = ((frame[i] - mean) - 0.97 * previous) * window[i];
            }
            fft.process(&mut input, &mut spectrum).expect("fft buffers sized by the plan");
            let power: Vec<f32> = spectrum.iter().map(|c| c.norm_sqr()).collect();
            let mut out = [0f32; MEL_BINS];
            for (o, bank) in out.iter_mut().zip(&banks) {
                let energy: f32 = bank.iter().zip(&power).map(|(w, p)| w * p).sum();
                *o = energy.max(f32::EPSILON).ln();
            }
            out
        })
        .collect()
}

/// Kaldi's triangular mel filters over the first `FFT / 2` bins.
fn mel_banks() -> Vec<Vec<f32>> {
    let mel = |hz: f32| 1127.0 * (1.0 + hz / 700.0).ln();
    let (low, high) = (mel(20.0), mel(8_000.0));
    let delta = (high - low) / (MEL_BINS + 1) as f32;
    (0..MEL_BINS)
        .map(|m| {
            let (left, center, right) = (low + m as f32 * delta, low + (m + 1) as f32 * delta, low + (m + 2) as f32 * delta);
            (0..FFT / 2)
                .map(|i| {
                    let x = mel(i as f32 * 16_000.0 / FFT as f32);
                    ((x - left) / (center - left)).min((right - x) / (right - center)).max(0.0)
                })
                .collect()
        })
        .collect()
}

pub struct Embedder(Mutex<Session>);

impl Embedder {
    pub fn load(path: &Path) -> Result<Self, String> {
        super::session(path).map(|s| Self(Mutex::new(s)))
    }

    /// One embedding for 16 kHz mono speech.
    pub fn embed(&self, samples: &[f32]) -> Result<Vec<f32>, String> {
        // WeSpeaker feeds 16-bit scale samples and subtracts the per-utterance mean (CMN).
        let scaled: Vec<f32> = samples.iter().map(|s| s * 32768.0).collect();
        let feats = fbank(&scaled);
        if feats.is_empty() {
            return Err("too little audio for an embedding".into());
        }
        let mut mean = [0f32; MEL_BINS];
        for frame in &feats {
            for (m, v) in mean.iter_mut().zip(frame) {
                *m += v / feats.len() as f32;
            }
        }
        let flat: Vec<f32> = feats
            .iter()
            .flat_map(|frame| frame.iter().zip(&mean).map(|(v, m)| v - m))
            .collect();
        let input = Tensor::from_array(([1usize, feats.len(), MEL_BINS], flat)).map_err(|e| e.to_string())?;
        let mut session = self.0.lock().map_err(|e| e.to_string())?;
        let outputs = session.run(ort::inputs![input]).map_err(|e| e.to_string())?;
        let (_, embedding) = outputs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        Ok(embedding.to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fbank_shape() {
        let tone: Vec<f32> = (0..16_000).map(|i| (i as f32 * 0.05).sin() * 1000.0).collect();
        let feats = fbank(&tone);
        assert_eq!((feats.len(), feats[0].len()), (98, 80));
        assert!(feats.iter().flatten().all(|v| v.is_finite()));
        // Shorter than one 25 ms window: no frames.
        assert!(fbank(&tone[..399]).is_empty());
    }
}
