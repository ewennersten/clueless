use std::sync::Arc;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use anyhow::Result;
use log::{debug, error, info, warn};
use crate::batch_audio_metric;
use super::batch_processor::AudioMetricsBatcher;
use clueless_core::model::Channel;
use rubato::{FftFixedIn, Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction};

use super::devices::AudioDevice;
use super::recording_state::{AudioChunk, AudioError, RecordingState, DeviceType};
use super::audio_processing::{audio_to_mono, LoudnessNormalizer, NoiseSuppressionProcessor, HighPassFilter};
use super::vad::{ContinuousVadProcessor, SpeechSegment};

/// Receives each channel's 16 kHz mono samples, after resampling and before VAD.
pub type AudioSink = Box<dyn FnMut(Channel, &[f32]) + Send>;

/// Rate the VAD, the ASR engines and the sink work at.
const CHANNEL_SAMPLE_RATE: u32 = 16000;

/// How long a silence must last before the VAD closes a speech segment, and
/// therefore how long the audio clips handed to the ASR engine are.
///
/// Live-path policy: 500ms (established live-transcription policy).
/// The batch path (the fine pass, `meetings/fine_pass.rs`) uses 2000ms instead —
/// they have no latency requirement, so they optimize purely for ASR request
/// length. The live path cannot: with continuous audio (e.g. a podcast played
/// as system audio) a 2000ms redemption keeps one VAD segment open
/// indefinitely, withholds live transcript emission, and overruns the
/// accumulated-speech-buffer warning threshold. Bounded live segmentation
/// during continuous speech is tracked separately in #756.
const VAD_REDEMPTION_TIME_MS: u32 = 500;

/// A mic chunk this far (s) ahead of the audio emitted so far means the mic was
/// closed (a swap); the gap is filled with silence. Smaller drift is jitter.
const MIC_GAP_PAD_S: f64 = 0.5;

/// One capture channel (mic or system) with its own 16 kHz resampler and VAD,
/// so each channel is segmented and transcribed on its own.
struct ChannelProcessor {
    channel: Channel,
    input_rate: u32,
    /// `None` when the input already is 16 kHz.
    resampler: Option<FftFixedIn<f32>>,
    /// Input samples waiting for a full resampler chunk.
    pending: Vec<f32>,
    /// Resampler delay still to drop from the start of the output.
    skip: usize,
    vad: ContinuousVadProcessor,
    /// Whether the first chunk has arrived (and the time before it was padded).
    started: bool,
    /// 16 kHz samples handed to the sink and the VAD; sample 0 is recording time 0.
    emitted: u64,
}

impl ChannelProcessor {
    fn new(channel: Channel, input_rate: u32) -> Result<Self> {
        let mut processor = Self {
            channel,
            input_rate,
            resampler: None,
            pending: Vec::new(),
            skip: 0,
            vad: ContinuousVadProcessor::new(CHANNEL_SAMPLE_RATE, VAD_REDEMPTION_TIME_MS)?,
            started: false,
            emitted: 0,
        };
        processor.set_input_rate(input_rate)?;
        Ok(processor)
    }

    /// A new resampler for `rate` (a mic switch can change it); the VAD is kept.
    fn set_input_rate(&mut self, rate: u32) -> Result<()> {
        self.resampler = (rate != CHANNEL_SAMPLE_RATE)
            .then(|| {
                // 10 ms input chunks.
                FftFixedIn::<f32>::new(rate as usize, CHANNEL_SAMPLE_RATE as usize, rate as usize / 100, 1, 1)
            })
            .transpose()?;
        self.skip = self.resampler.as_ref().map_or(0, |r| r.output_delay());
        self.input_rate = rate;
        Ok(())
    }

    /// Resamples `samples` (at `rate`) to 16 kHz, hands the result to the sink and
    /// the VAD, and returns finished speech segments. `flush` drains the resampler
    /// and the VAD.
    fn feed(&mut self, samples: &[f32], rate: u32, flush: bool, sink: &mut Option<AudioSink>) -> Result<Vec<SpeechSegment>> {
        let mut resampled = Vec::new();
        if rate != self.input_rate {
            // The old rate's leftovers first.
            resampled = self.resample(&[], true)?;
            self.set_input_rate(rate)?;
        }
        resampled.extend(self.resample(samples, flush)?);
        self.emitted += resampled.len() as u64;
        if let Some(sink) = sink.as_mut() {
            if !resampled.is_empty() {
                sink(self.channel, &resampled);
            }
        }
        let mut segments = self.vad.process_audio(&resampled)?;
        if flush {
            segments.extend(self.vad.flush()?);
        }
        Ok(segments)
    }

    fn resample(&mut self, samples: &[f32], flush: bool) -> Result<Vec<f32>> {
        let Some(resampler) = self.resampler.as_mut() else {
            return Ok(samples.to_vec());
        };
        self.pending.extend_from_slice(samples);
        let mut out = Vec::new();
        let mut used = 0;
        while self.pending.len() - used >= resampler.input_frames_next() {
            let n = resampler.input_frames_next();
            out.extend(resampler.process(&[&self.pending[used..used + n]], None)?.remove(0));
            used += n;
        }
        self.pending.drain(..used);
        if flush && !self.pending.is_empty() {
            out.extend(resampler.process_partial(Some(&[&self.pending[..]]), None)?.remove(0));
            self.pending.clear();
        }
        let skip = self.skip.min(out.len());
        self.skip -= skip;
        out.drain(..skip);
        Ok(out)
    }
}

/// Simplified audio capture without broadcast channels
#[derive(Clone)]
pub struct AudioCapture {
    device: Arc<AudioDevice>,
    state: Arc<RecordingState>,
    sample_rate: u32,        // Original device sample rate
    channels: u16,
    chunk_counter: Arc<std::sync::atomic::AtomicU64>,
    device_type: DeviceType,
    recording_sender: Option<mpsc::UnboundedSender<AudioChunk>>,
    needs_resampling: bool,  // Flag if resampling is required
    // CRITICAL FIX: Persistent resampler to preserve energy across chunks
    resampler: Arc<std::sync::Mutex<Option<SincFixedIn<f32>>>>,
    // Buffering for variable-size chunks → fixed-size resampler input
    resampler_input_buffer: Arc<std::sync::Mutex<Vec<f32>>>,
    resampler_chunk_size: usize,  // Fixed chunk size for resampler (512 samples)
    // Audio enhancement processors (microphone only)
    noise_suppressor: Arc<std::sync::Mutex<Option<NoiseSuppressionProcessor>>>,
    high_pass_filter: Arc<std::sync::Mutex<Option<HighPassFilter>>>,
    // EBU R128 normalizer for microphone audio (per-device, stateful)
    normalizer: Arc<std::sync::Mutex<Option<LoudnessNormalizer>>>,
    // Note: Using global recording timestamp for synchronization
}

impl AudioCapture {
    pub fn new(
        device: Arc<AudioDevice>,
        state: Arc<RecordingState>,
        sample_rate: u32,
        channels: u16,
        device_type: DeviceType,
        recording_sender: Option<mpsc::UnboundedSender<AudioChunk>>,
    ) -> Self {
        // CRITICAL FIX: Detect if resampling is needed
        // Pipeline expects 48kHz, but Bluetooth devices often report 8kHz, 16kHz, or 44.1kHz
        const TARGET_SAMPLE_RATE: u32 = 48000;
        let needs_resampling = sample_rate != TARGET_SAMPLE_RATE;

        // Detect device kind (Bluetooth vs Wired) for adaptive processing
        // Use reasonable defaults for buffer size (512 samples is typical)
        let device_kind = super::device_detection::InputDeviceKind::detect(&device.name, 512, sample_rate);

        if needs_resampling {
            warn!(
                "⚠️ SAMPLE RATE MISMATCH DETECTED ⚠️"
            );
            warn!(
                "🔄 [{:?}] Audio device '{}' ({:?}) reports {} Hz (pipeline expects {} Hz)",
                device_type, device.name, device_kind, sample_rate, TARGET_SAMPLE_RATE
            );
            warn!(
                "🔄 Automatic resampling will be applied: {} Hz → {} Hz",
                sample_rate, TARGET_SAMPLE_RATE
            );

            // Log which resampling strategy will be used
            let ratio = TARGET_SAMPLE_RATE as f64 / sample_rate as f64;
            let strategy = if ratio >= 2.0 {
                "High-quality upsampling (sinc_len=512, Cubic interpolation)"
            } else if ratio >= 1.5 {
                "Moderate upsampling (sinc_len=384, Cubic)"
            } else if ratio > 1.0 {
                "Small upsampling (sinc_len=256, Linear)"
            } else if ratio <= 0.5 {
                "Anti-aliased downsampling (sinc_len=512, Cubic)"
            } else {
                "Moderate downsampling (sinc_len=384, Linear)"
            };
            info!("   Resampling strategy: {}", strategy);
        } else {
            info!(
                "✅ [{:?}] Audio device '{}' ({:?}) uses {} Hz (matches pipeline)",
                device_type, device.name, device_kind, sample_rate
            );
        }

        // Initialize audio enhancement processors for MICROPHONE ONLY
        // System audio doesn't need enhancement (already clean)
        let (noise_suppressor, high_pass_filter, normalizer) = if matches!(device_type, DeviceType::Microphone) {
            // Initialize noise suppression (RNNoise) at 48kHz - CONDITIONAL based on flag
            let ns = if super::ffmpeg_mixer::RNNOISE_APPLY_ENABLED {
                match NoiseSuppressionProcessor::new(TARGET_SAMPLE_RATE) {
                    Ok(processor) => {
                        info!("✅ RNNoise noise suppression ENABLED for microphone '{}' (10-15 dB reduction)", device.name);
                        Some(processor)
                    }
                    Err(e) => {
                        warn!("⚠️ Failed to create noise suppressor: {}, continuing without noise suppression", e);
                        None
                    }
                }
            } else {
                info!("ℹ️ RNNoise noise suppression DISABLED for microphone '{}' (flag: RNNOISE_APPLY_ENABLED=false)", device.name);
                info!("   Whisper handles noise well internally - RNNoise is optional");
                None
            };

            // Initialize high-pass filter (removes rumble below 80 Hz)
            let hpf = {
                let filter = HighPassFilter::new(TARGET_SAMPLE_RATE, 80.0);
                info!("✅ High-pass filter initialized for microphone '{}' (cutoff: 80 Hz)", device.name);
                Some(filter)
            };

            // Initialize EBU R128 normalizer (professional loudness standard)
            let norm = match LoudnessNormalizer::new(1, TARGET_SAMPLE_RATE) {
                Ok(normalizer) => {
                    info!("✅ EBU R128 normalizer initialized for microphone '{}' (target: -23 LUFS)", device.name);
                    Some(normalizer)
                }
                Err(e) => {
                    warn!("⚠️ Failed to create normalizer for microphone: {}, normalization disabled", e);
                    None
                }
            };

            (ns, hpf, norm)
        } else {
            // System audio: no enhancement needed
            info!("ℹ️ System audio '{}' captured raw (no enhancement)", device.name);
            (None, None, None)
        };

        // CRITICAL FIX: Initialize persistent resampler to preserve energy across chunks
        // Creating a new resampler per chunk causes energy amplification and incorrect output sizes
        // Use fixed chunk size of 512 samples with buffering for variable-size input
        const RESAMPLER_CHUNK_SIZE: usize = 512;

        let resampler = if needs_resampling {
            let ratio = TARGET_SAMPLE_RATE as f64 / sample_rate as f64;

            // Adaptive parameters based on sample rate ratio (same logic as resample_audio)
            let (sinc_len, interpolation_type, oversampling) = if ratio >= 2.0 {
                (512, SincInterpolationType::Cubic, 512)
            } else if ratio >= 1.5 {
                (384, SincInterpolationType::Cubic, 384)
            } else if ratio > 1.0 {
                (256, SincInterpolationType::Linear, 256)
            } else if ratio <= 0.5 {
                (512, SincInterpolationType::Cubic, 512)
            } else {
                (384, SincInterpolationType::Linear, 384)
            };

            let params = SincInterpolationParameters {
                sinc_len,
                f_cutoff: 0.95,
                interpolation: interpolation_type,
                oversampling_factor: oversampling,
                window: WindowFunction::BlackmanHarris2,
            };

            match SincFixedIn::<f32>::new(
                ratio,
                2.0,  // Maximum relative deviation
                params,
                RESAMPLER_CHUNK_SIZE,
                1,    // Mono
            ) {
                Ok(resampler) => {
                    info!("✅ Persistent resampler initialized for '{}' ({}Hz → {}Hz, chunk_size={})",
                          device.name, sample_rate, TARGET_SAMPLE_RATE, RESAMPLER_CHUNK_SIZE);
                    info!("   Buffering enabled for variable-size chunks (e.g., 320, 512, 1024, etc.)");
                    Some(resampler)
                }
                Err(e) => {
                    warn!("⚠️ Failed to create persistent resampler: {}, will use fallback", e);
                    None
                }
            }
        } else {
            None
        };

        Self {
            device,
            state,
            sample_rate,
            channels,
            chunk_counter: Arc::new(std::sync::atomic::AtomicU64::new(0)),
            device_type,
            recording_sender,
            needs_resampling,
            resampler: Arc::new(std::sync::Mutex::new(resampler)),
            resampler_input_buffer: Arc::new(std::sync::Mutex::new(Vec::with_capacity(RESAMPLER_CHUNK_SIZE * 2))),
            resampler_chunk_size: RESAMPLER_CHUNK_SIZE,
            noise_suppressor: Arc::new(std::sync::Mutex::new(noise_suppressor)),
            high_pass_filter: Arc::new(std::sync::Mutex::new(high_pass_filter)),
            normalizer: Arc::new(std::sync::Mutex::new(normalizer)),
            // Using global recording time for sync
        }
    }

    /// Process audio data directly from callback
    pub fn process_audio_data(&self, data: &[f32]) {
        // Check if still recording
        if !self.state.is_recording() {
            return;
        }

        // Convert to mono if needed
        let mut mono_data = if self.channels > 1 {
            audio_to_mono(data, self.channels)
        } else {
            data.to_vec()
        };

        // CRITICAL FIX: Resample to 48kHz if device uses different sample rate
        // This fixes Bluetooth devices (like Sony WH-1000XM4) that report 16kHz or 44.1kHz
        // Without this, audio is sped up 3x and VAD fails
        //
        // IMPORTANT: Uses PERSISTENT resampler with BUFFERING to preserve energy across chunks
        // Creating a new resampler per chunk causes energy amplification (173.5% RMS)
        // Buffering handles variable chunk sizes (320, 512, 1024, etc.) by accumulating to fixed 512-sample chunks
        const TARGET_SAMPLE_RATE: u32 = 48000;
        if self.needs_resampling {
            let before_len = mono_data.len();
            let before_rms = if !mono_data.is_empty() {
                (mono_data.iter().map(|&x| x * x).sum::<f32>() / mono_data.len() as f32).sqrt()
            } else {
                0.0
            };

            // Use persistent resampler with buffering to handle variable chunk sizes
            let mut resampled_output = Vec::new();
            let mut used_persistent_resampler = false;

            if let Ok(mut buffer_lock) = self.resampler_input_buffer.lock() {
                // Add new samples to buffer
                buffer_lock.extend_from_slice(&mono_data);

                // Process complete chunks through the resampler
                if let Ok(mut resampler_lock) = self.resampler.lock() {
                    if let Some(ref mut resampler) = *resampler_lock {
                        used_persistent_resampler = true;

                        // Process as many complete chunks as we have
                        while buffer_lock.len() >= self.resampler_chunk_size {
                            // Extract exactly chunk_size samples
                            let chunk: Vec<f32> = buffer_lock.drain(0..self.resampler_chunk_size).collect();

                            // Rubato expects input as Vec<Vec<f32>> (one Vec per channel)
                            let waves_in = vec![chunk];

                            match resampler.process(&waves_in, None) {
                                Ok(mut waves_out) => {
                                    if let Some(output) = waves_out.pop() {
                                        resampled_output.extend_from_slice(&output);
                                    }
                                }
                                Err(e) => {
                                    warn!("⚠️ Persistent resampler processing failed: {}", e);
                                    used_persistent_resampler = false;
                                    break;
                                }
                            }
                        }
                        // Remaining samples in buffer will be processed in next iteration
                    }
                }
            }

            // CRITICAL: Only update mono_data if we got output from persistent resampler
            // If buffer is accumulating (< 512 samples), skip this chunk - data is safely buffered
            // and will be processed in next iteration with proper resampling
            let has_resampled_output = !resampled_output.is_empty();

            if has_resampled_output {
                mono_data = resampled_output;
            } else if !used_persistent_resampler {
                // Only fallback if persistent resampler is not available at all
                mono_data = super::audio_processing::resample_audio(
                    &mono_data,
                    self.sample_rate,
                    TARGET_SAMPLE_RATE,
                );
            } else {
                // Buffering: samples are accumulating in buffer, waiting for 512-sample chunk
                // Don't send partial/unprocessed data - return early
                // Audio is NOT lost - it's in the buffer and will be processed next iteration
                return;
            }

            // Log resampling only occasionally to avoid spam
            let chunk_id = self.chunk_counter.load(std::sync::atomic::Ordering::SeqCst);
            if chunk_id % 100 == 0 && has_resampled_output {
                let after_len = mono_data.len();
                let after_rms = if !mono_data.is_empty() {
                    (mono_data.iter().map(|&x| x * x).sum::<f32>() / mono_data.len() as f32).sqrt()
                } else {
                    0.0
                };
                let ratio = TARGET_SAMPLE_RATE as f64 / self.sample_rate as f64;
                let rms_preservation = if before_rms > 0.0 { (after_rms / before_rms) * 100.0 } else { 100.0 };

                let buffer_size = if let Ok(buf) = self.resampler_input_buffer.lock() {
                    buf.len()
                } else {
                    0
                };

                info!(
                    "🔄 [{:?}] Persistent buffered resampler: {}Hz → {}Hz (ratio: {:.2}x)",
                    self.device_type,
                    self.sample_rate,
                    TARGET_SAMPLE_RATE,
                    ratio
                );
                info!(
                    "   Chunk {}: {} → {} samples, RMS preservation: {:.1}%, buffer: {}",
                    chunk_id,
                    before_len,
                    after_len,
                    rms_preservation,
                    buffer_size
                );
            }
        }

        // AUDIO ENHANCEMENT PIPELINE (Microphone Only)
        // Processing order is critical: high-pass → noise suppression → normalization
        // This ensures noise is removed before being amplified by the normalizer
        if matches!(self.device_type, DeviceType::Microphone) {
            // STEP 1: Apply high-pass filter to remove low-frequency rumble (< 80 Hz)
            if let Ok(mut hpf_lock) = self.high_pass_filter.lock() {
                if let Some(ref mut filter) = *hpf_lock {
                    mono_data = filter.process(&mono_data);
                }
            }

            // STEP 2: Apply RNNoise noise suppression (10-15 dB reduction) - CONDITIONAL
            if super::ffmpeg_mixer::RNNOISE_APPLY_ENABLED {
                if let Ok(mut ns_lock) = self.noise_suppressor.lock() {
                    if let Some(ref mut suppressor) = *ns_lock {
                        let before_len = mono_data.len();
                        mono_data = suppressor.process(&mono_data);
                        let after_len = mono_data.len();

                        // CRITICAL MONITORING: Track buffer health
                        let chunk_id = self.chunk_counter.load(std::sync::atomic::Ordering::SeqCst);
                        if chunk_id % 100 == 0 {
                            let buffered = suppressor.buffered_samples();
                            let length_delta = (before_len as i32 - after_len as i32).abs();

                            debug!("🔇 Noise suppression health: in={}, out={}, delta={}, buffered={}, RMS={:.4}",
                                   before_len, after_len, length_delta, buffered,
                                   if !mono_data.is_empty() {
                                       (mono_data.iter().map(|&x| x * x).sum::<f32>() / mono_data.len() as f32).sqrt()
                                   } else { 0.0 });

                            // WARN if accumulating samples (potential latency buildup)
                            if buffered > 1000 {
                                warn!("⚠️ RNNoise accumulating samples: {} buffered (potential latency issue!)",
                                      buffered);
                            }

                            // WARN if significant length mismatch
                            if length_delta > 50 {
                                warn!("⚠️ RNNoise length mismatch: input={} output={} (delta={})",
                                      before_len, after_len, length_delta);
                            }
                        }
                    }
                }
            }

            // STEP 3: Apply EBU R128 normalization (professional loudness standard)
            if let Ok(mut normalizer_lock) = self.normalizer.lock() {
                if let Some(ref mut normalizer) = *normalizer_lock {
                    mono_data = normalizer.normalize_loudness(&mono_data);

                    // Log normalization occasionally for debugging
                    let chunk_id = self.chunk_counter.load(std::sync::atomic::Ordering::SeqCst);
                    if chunk_id % 200 == 0 && !mono_data.is_empty() {
                        let rms = (mono_data.iter().map(|&x| x * x).sum::<f32>() / mono_data.len() as f32).sqrt();
                        let peak = mono_data.iter().map(|&x| x.abs()).fold(0.0f32, f32::max);
                        debug!("🎤 After normalization chunk {}: RMS={:.4}, Peak={:.4}", chunk_id, rms, peak);
                    }
                }
            }
        }

        // Create audio chunk with stream-specific timestamp (get ID first for logging)
        let chunk_id = self.chunk_counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);

        // RAW AUDIO: No gain applied here - will be applied AFTER mixing
        // This prevents amplifying system audio bleed-through in the microphone

        // DIAGNOSTIC: Log audio levels for debugging (especially mic issues)
        // if chunk_id % 100 == 0 && !mono_data.is_empty() {
        //     let raw_rms = (mono_data.iter().map(|&x| x * x).sum::<f32>() / mono_data.len() as f32).sqrt();
        //     let raw_peak = mono_data.iter().map(|&x| x.abs()).fold(0.0f32, f32::max);

        //         info!("🎙️ [{:?}] Chunk {} - Raw: RMS={:.6}, Peak={:.6}",
        //               self.device_type, chunk_id, raw_rms, raw_peak);

        //     // Warn if microphone is completely silent
        //     if matches!(self.device_type, DeviceType::Microphone) && raw_rms == 0.0 && raw_peak == 0.0 {
        //         warn!("⚠️ Microphone producing ZERO audio - check permissions or hardware!");
        //     }
        // }
        // else if chunk_id % 100 == 0 && matches!(self.device_type, DeviceType::System) {
        //     let raw_rms = (mono_data.iter().map(|&x| x * x).sum::<f32>() / mono_data.len() as f32).sqrt();
        //     let raw_peak = mono_data.iter().map(|&x| x.abs()).fold(0.0f32, f32::max);
        //     info!("🔊 [{:?}] Chunk {} - Raw: RMS={:.6}, Peak={:.6}",
        //       self.device_type, chunk_id, raw_rms, raw_peak);
            
        //     // Warn if system audio is completely silent
        //     if raw_rms == 0.0 && raw_peak == 0.0 {
        //         warn!("⚠️ System audio producing ZERO audio - check permissions or hardware!");
        //     }
        // }

        // Recording time without pauses: chunks are dropped while paused, so the
        // channels' audio (and the pipeline's mic gap check) skip pauses too.
        let timestamp = self.state.get_active_recording_duration().unwrap_or(0.0);

        // RAW AUDIO CHUNK: No gain applied - will be mixed and gained downstream
        // Use 48kHz if we resampled, otherwise use original rate
        let audio_chunk = AudioChunk {
            data: mono_data,  // Raw audio (resampled if needed), no gain yet
            sample_rate: if self.needs_resampling { 48000 } else { self.sample_rate },
            timestamp,
            chunk_id,
            device_type: self.device_type.clone(),
        };

        // Send to the pipeline, which keeps mic and system as separate channels
        // (16 kHz audio sink + per-channel VAD + transcription)
        if let Err(e) = self.state.send_audio_chunk(audio_chunk) {
            // Check if this is the "pipeline not ready" error
            if e.to_string().contains("Audio pipeline not ready") {
                // This is expected during initialization, just log it as debug
                debug!("Audio pipeline not ready yet, skipping chunk {}", chunk_id);
                return;
            }

            warn!("Failed to send audio chunk: {}", e);
            // More specific error handling based on failure reason
            let error = if e.to_string().contains("channel closed") {
                AudioError::ChannelClosed
            } else if e.to_string().contains("full") {
                AudioError::BufferOverflow
            } else {
                AudioError::ProcessingFailed
            };
            self.state.report_error(error);
        } else {
            debug!("Sent audio chunk {} ({} samples)", chunk_id, data.len());
        }
    }

    /// Handle stream errors with enhanced disconnect detection
    pub fn handle_stream_error(&self, error: cpal::StreamError) {
        error!("Audio stream error for {}: {}", self.device.name, error);

        let error_str = error.to_string().to_lowercase();

        // Enhanced error detection for device disconnection
        let audio_error = if error_str.contains("device is no longer available")
            || error_str.contains("device not found")
            || error_str.contains("device disconnected")
            || error_str.contains("no such device")
            || error_str.contains("device unavailable")
            || error_str.contains("device removed")
        {
            warn!("🔌 Device disconnect detected for: {}", self.device.name);
            AudioError::DeviceDisconnected
        } else if error_str.contains("permission") || error_str.contains("access denied") {
            AudioError::PermissionDenied
        } else if error_str.contains("channel closed") {
            AudioError::ChannelClosed
        } else if error_str.contains("stream") && error_str.contains("failed") {
            AudioError::StreamFailed
        } else {
            warn!("Unknown audio error: {}", error);
            AudioError::StreamFailed
        };

        self.state.report_error(audio_error);
    }
}

/// VAD-driven audio processing pipeline
/// Uses Voice Activity Detection to segment speech in real-time and send only speech to Whisper
pub struct AudioPipeline {
    receiver: mpsc::UnboundedReceiver<AudioChunk>,
    transcription_sender: mpsc::UnboundedSender<AudioChunk>,
    state: Arc<RecordingState>,
    mic: ChannelProcessor,
    system: ChannelProcessor,
    audio_sink: Option<AudioSink>,
    chunk_id_counter: u64,
    // Performance optimization: reduce logging frequency
    last_summary_time: std::time::Instant,
    processed_chunks: u64,
    // Smart batching for audio metrics
    metrics_batcher: Option<AudioMetricsBatcher>,
}

impl AudioPipeline {
    pub fn new(
        receiver: mpsc::UnboundedReceiver<AudioChunk>,
        transcription_sender: mpsc::UnboundedSender<AudioChunk>,
        state: Arc<RecordingState>,
        target_chunk_duration_ms: u32,
        sample_rate: u32,
        mic_device_name: String,
        mic_device_kind: super::device_detection::InputDeviceKind,
        system_device_name: String,
        system_device_kind: super::device_detection::InputDeviceKind,
        audio_sink: Option<AudioSink>,
    ) -> Result<Self> {
        // Log device characteristics for adaptive buffering
        info!("🎛️ AudioPipeline initializing with device characteristics:");
        info!("   Mic: '{}' ({:?}) - Buffer: {:?}",
              mic_device_name, mic_device_kind, mic_device_kind.buffer_timeout());
        info!("   System: '{}' ({:?}) - Buffer: {:?}",
              system_device_name, system_device_kind, system_device_kind.buffer_timeout());

        // Device kind information can be used for adaptive buffering in the future
        // For now, we log it for monitoring and potential optimization
        let _ = (mic_device_name, mic_device_kind, system_device_name, system_device_kind);

        // One resampler + VAD per channel (`ChannelProcessor`), so mic ("me") and
        // system audio ("others") are segmented and transcribed apart.
        //
        // Redemption time is how long a silence must last before the VAD closes a
        // speech segment, so it decides how long the audio clips handed to the ASR
        // engine are. Conversational speech pauses constantly for breath and
        // mid-sentence thought, and every pause longer than this becomes a segment
        // boundary and therefore a separate transcription request.
        //
        // This was 400ms, which fragmented a 26-minute meeting into 322 requests with
        // a median length of 3.5s. Whisper is a fixed 30-second-window model: below
        // that it zero-pads the window and leans on its language-model prior, which
        // was trained on web subtitles, so short clips come back as memorised
        // boilerplate ("subscribe to the channel", "thank you") instead of speech.
        // Measured on a real recording, 47% of segment boundaries sat in the
        // 0.42-0.75s range that a longer redemption bridges.
        //
        // 500ms is the live-path policy (see the constant's doc comment). The
        // batch value (2000ms, the fine pass in `meetings/fine_pass.rs`) was tried here
        // first, but under continuous system audio it kept a VAD segment open
        // indefinitely and withheld live transcript emission, so live and batch
        // deliberately diverge. Bounded live segments under continuous speech
        // are tracked in #756.
        let mic = ChannelProcessor::new(Channel::Mic, sample_rate)?;
        let system = ChannelProcessor::new(Channel::System, sample_rate)?;
        info!(
            "VAD-driven pipeline: segments dispatched per speech burst and channel (redemption_time={}ms)",
            VAD_REDEMPTION_TIME_MS
        );

        // Note: target_chunk_duration_ms is ignored - VAD controls segmentation now
        let _ = target_chunk_duration_ms;

        Ok(Self {
            receiver,
            transcription_sender,
            state,
            mic,
            system,
            audio_sink,
            chunk_id_counter: 0,
            // Performance optimization: reduce logging frequency
            last_summary_time: std::time::Instant::now(),
            processed_chunks: 0,
            // Initialize metrics batcher for smart batching
            metrics_batcher: Some(AudioMetricsBatcher::new()),
        })
    }

    /// Feeds one capture chunk to its channel (`None` flushes the channel) and
    /// sends the finished speech segments to transcription.
    fn feed(&mut self, device_type: DeviceType, chunk: Option<&AudioChunk>) {
        let channel = match device_type {
            DeviceType::Microphone => &mut self.mic,
            DeviceType::System => &mut self.system,
        };
        let mut segments = Vec::new();
        let (samples, rate, flush) = match chunk {
            Some(chunk) => {
                // Silence (sink and VAD alike) keeps both channels on the recording
                // timeline: before a channel's first chunk, so mic and system share
                // time 0, and where the mic was closed for a swap.
                let gap_s = chunk.timestamp - channel.emitted as f64 / CHANNEL_SAMPLE_RATE as f64;
                let mut left = (gap_s.max(0.0) * chunk.sample_rate as f64).round() as usize;
                if !channel.started {
                    channel.started = true;
                    if left > 0 {
                        info!("{:?} channel starts {:.2}s into the recording; padded with silence", device_type, gap_s);
                    }
                } else if device_type == DeviceType::Microphone && gap_s > MIC_GAP_PAD_S {
                    info!("Mic gap of {:.2}s padded with silence", gap_s);
                } else {
                    left = 0;
                }
                if left > 0 {
                    // In 1 s blocks: a long outage must not allocate the whole gap at once.
                    let silence = vec![0.0; chunk.sample_rate as usize];
                    while left > 0 {
                        let n = left.min(silence.len());
                        match channel.feed(&silence[..n], chunk.sample_rate, false, &mut self.audio_sink) {
                            Ok(padded) => segments.extend(padded),
                            Err(e) => warn!("⚠️ [{:?}] VAD/resample error: {}", device_type, e),
                        }
                        left -= n;
                    }
                }
                (&chunk.data[..], chunk.sample_rate, false)
            }
            None => (&[][..], channel.input_rate, true),
        };
        match channel.feed(samples, rate, flush, &mut self.audio_sink) {
            Ok(fed) => segments.extend(fed),
            Err(e) => {
                warn!("⚠️ [{:?}] VAD/resample error: {}", device_type, e);
                return;
            }
        }
        for segment in segments {
            let duration_ms = segment.end_timestamp_ms - segment.start_timestamp_ms;
            if segment.samples.len() < 800 {  // Minimum 50ms at 16kHz - matches Parakeet capability
                debug!("⏭️ Dropping short VAD segment: {:.1}ms ({} samples < 800)",
                       duration_ms, segment.samples.len());
                continue;
            }
            info!("📤 Sending [{:?}] VAD segment: {:.1}ms, {} samples",
                  device_type, duration_ms, segment.samples.len());
            let transcription_chunk = AudioChunk {
                data: segment.samples,
                sample_rate: CHANNEL_SAMPLE_RATE,
                timestamp: segment.start_timestamp_ms / 1000.0, // channel time is recording time
                chunk_id: self.chunk_id_counter,
                device_type: device_type.clone(),
            };
            if let Err(e) = self.transcription_sender.send(transcription_chunk) {
                warn!("Failed to send VAD segment: {}", e);
            } else {
                self.chunk_id_counter += 1;
            }
        }
    }

    /// Run the VAD-driven audio processing pipeline
    pub async fn run(mut self) -> Result<()> {
        info!("VAD-driven audio pipeline started - segments sent in real-time based on speech detection");

        // CRITICAL FIX: Continue processing until channel is closed, not based on recording state
        // This ensures ALL chunks are processed during shutdown, fixing premature meeting completion
        // Previous bug: Loop checked `while self.state.is_recording()` which caused early exit when
        // stop_recording() was called, losing flush signals and remaining chunks in the pipeline
        loop {
            // Receive audio chunks with timeout
            match tokio::time::timeout(
                std::time::Duration::from_millis(50), // Shorter timeout for responsiveness
                self.receiver.recv()
            ).await {
                Ok(Some(chunk)) => {
                    // PERFORMANCE: Check for flush signal (special chunk with ID >= u64::MAX - 10)
                    // Multiple flush signals may be sent to ensure processing
                    if chunk.chunk_id >= u64::MAX - 10 {
                        info!("📥 Received FLUSH signal #{} - flushing VAD processor", u64::MAX - chunk.chunk_id);
                        self.flush_remaining_audio();
                        // Continue processing to handle any remaining chunks
                        continue;
                    }

                    // PERFORMANCE OPTIMIZATION: Eliminate per-chunk logging overhead
                    // Logging in hot paths causes severe performance degradation
                    self.processed_chunks += 1;

                    // Smart batching: collect metrics instead of logging every chunk
                    if let Some(ref batcher) = self.metrics_batcher {
                        let avg_level = chunk.data.iter().map(|&x| x.abs()).sum::<f32>() / chunk.data.len() as f32;
                        let duration_ms = chunk.data.len() as f64 / chunk.sample_rate as f64 * 1000.0;

                        batch_audio_metric!(
                            Some(batcher),
                            chunk.chunk_id,
                            chunk.data.len(),
                            duration_ms,
                            avg_level
                        );
                    }

                    // CRITICAL: Log summary only every 200 chunks OR every 60 seconds (99.5% reduction)
                    // This eliminates I/O overhead in the audio processing hot path
                    // Use performance-optimized debug macro that compiles to nothing in release builds
                    if self.processed_chunks % 200 == 0 || self.last_summary_time.elapsed().as_secs() >= 60 {
                        perf_debug!("Pipeline processed {} chunks, current chunk: {} ({} samples)",
                                   self.processed_chunks, chunk.chunk_id, chunk.data.len());
                        self.last_summary_time = std::time::Instant::now();
                    }

                    // Each channel is resampled, sunk and VAD-segmented on its own.
                    self.feed(chunk.device_type.clone(), Some(&chunk));
                }
                Ok(None) => {
                    info!("Audio pipeline: sender closed after processing {} chunks", self.processed_chunks);
                    break;
                }
                Err(_) => {
                    // Timeout - just continue, VAD handles all segmentation
                    continue;
                }
            }
        }

        // Flush any remaining VAD segments
        self.flush_remaining_audio();

        info!("VAD-driven audio pipeline ended");
        Ok(())
    }

    fn flush_remaining_audio(&mut self) {
        info!("Flushing remaining audio from pipeline (processed {} chunks)", self.processed_chunks);
        self.feed(DeviceType::Microphone, None);
        self.feed(DeviceType::System, None);
    }

}

/// Simple audio pipeline manager
pub struct AudioPipelineManager {
    pipeline_handle: Option<JoinHandle<Result<()>>>,
    audio_sender: Option<mpsc::UnboundedSender<AudioChunk>>,
}

impl AudioPipelineManager {
    pub fn new() -> Self {
        Self {
            pipeline_handle: None,
            audio_sender: None,
        }
    }

    /// Start the audio pipeline with device information for adaptive buffering
    pub fn start(
        &mut self,
        state: Arc<RecordingState>,
        transcription_sender: mpsc::UnboundedSender<AudioChunk>,
        target_chunk_duration_ms: u32,
        sample_rate: u32,
        mic_device_name: String,
        mic_device_kind: super::device_detection::InputDeviceKind,
        system_device_name: String,
        system_device_kind: super::device_detection::InputDeviceKind,
        audio_sink: Option<AudioSink>,
    ) -> Result<()> {
        // Log device information for adaptive buffering
        info!("🎙️ Starting pipeline with device info:");
        info!("   Microphone: '{}' ({:?})", mic_device_name, mic_device_kind);
        info!("   System Audio: '{}' ({:?})", system_device_name, system_device_kind);

        // Create audio processing channel
        let (audio_sender, audio_receiver) = mpsc::unbounded_channel::<AudioChunk>();


        let pipeline = AudioPipeline::new(
            audio_receiver,
            transcription_sender,
            state.clone(),
            target_chunk_duration_ms,
            sample_rate,
            mic_device_name,
            mic_device_kind,
            system_device_name,
            system_device_kind,
            audio_sink,
        )?;
        state.set_audio_sender(audio_sender.clone());

        let handle = tokio::spawn(async move {
            pipeline.run().await
        });

        self.pipeline_handle = Some(handle);
        self.audio_sender = Some(audio_sender);

        info!("Audio pipeline manager started (mic and system kept as separate channels)");
        Ok(())
    }

    /// Stop the audio pipeline
    pub async fn stop(&mut self) -> Result<()> {
        // Drop the sender to close the pipeline
        self.audio_sender = None;

        // Wait for pipeline to finish
        if let Some(handle) = self.pipeline_handle.take() {
            match handle.await {
                Ok(result) => result,
                Err(e) => {
                    error!("Pipeline task failed: {}", e);
                    Ok(())
                }
            }
        } else {
            Ok(())
        }
    }

    /// Force immediate flush of accumulated audio and stop pipeline
    /// PERFORMANCE CRITICAL: Eliminates 30+ second shutdown delays
    pub async fn force_flush_and_stop(&mut self) -> Result<()> {
        info!("🚀 Force flushing pipeline - processing ALL accumulated audio immediately");

        // If we have a sender, send a special flush signal first
        if let Some(sender) = &self.audio_sender {
            // Create a special flush chunk to trigger immediate processing
            let flush_chunk = AudioChunk {
                data: vec![], // Empty data signals flush
                sample_rate: 16000,
                timestamp: 0.0,
                chunk_id: u64::MAX, // Special ID to indicate flush
                device_type: super::recording_state::DeviceType::Microphone,
            };

            if let Err(e) = sender.send(flush_chunk) {
                warn!("Failed to send flush signal: {}", e);
            } else {
                info!("📤 Sent flush signal to pipeline");

                // PERFORMANCE OPTIMIZATION: Reduced wait time from 50ms to 20ms
                // Pipeline should process flush signal very quickly
                tokio::time::sleep(tokio::time::Duration::from_millis(20)).await;

                // Send multiple flush signals to ensure the pipeline catches it
                // This aggressive approach eliminates shutdown delay issues
                for i in 0..3 {
                    let additional_flush = AudioChunk {
                        data: vec![],
                        sample_rate: 16000,
                        timestamp: 0.0,
                        chunk_id: u64::MAX - (i as u64),
                        device_type: super::recording_state::DeviceType::Microphone,
                    };
                    let _ = sender.send(additional_flush);
                }

                info!("📤 Sent additional flush signals for reliability");
                tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;
            }
        }

        // Now stop normally
        self.stop().await
    }
}

impl Default for AudioPipelineManager {
    fn default() -> Self {
        Self::new()
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_live_vad_redemption_matches_pro_policy() {
        // Live uses the established 500ms pause policy; it does not bound
        // uninterrupted speech. The batch fine pass uses 2000ms.
        // See #679 and #756.
        assert_eq!(VAD_REDEMPTION_TIME_MS, 500);
    }

    /// Voiced tone with gliding pitch (20 harmonics at 1/h) and a 4 Hz syllable
    /// envelope; Silero classifies it as speech (noise or a steady tone it does not).
    fn speech_like(seconds: f32, rate: u32) -> Vec<f32> {
        use std::f32::consts::PI;
        (0..(seconds * rate as f32) as usize)
            .map(|i| {
                let t = i as f32 / rate as f32;
                let phase = 2.0 * PI * (140.0 + 30.0 * (3.0 * t).sin()) * t;
                let voiced: f32 = (1..=20).map(|h| (h as f32 * phase).sin() / h as f32).sum();
                0.3 * (PI * 4.0 * t).sin().abs() * voiced
            })
            .collect()
    }

    #[tokio::test]
    async fn channels_are_vad_segmented_separately() {
        use super::super::device_detection::InputDeviceKind;

        let (audio_tx, audio_rx) = mpsc::unbounded_channel();
        let (transcription_tx, mut transcription_rx) = mpsc::unbounded_channel();
        let sunk = Arc::new(std::sync::Mutex::new((0usize, 0usize)));
        let sink_counts = sunk.clone();
        let sink: AudioSink = Box::new(move |channel, samples| {
            let mut counts = sink_counts.lock().unwrap();
            match channel {
                Channel::Mic => counts.0 += samples.len(),
                Channel::System => counts.1 += samples.len(),
            }
        });
        let pipeline = AudioPipeline::new(
            audio_rx,
            transcription_tx,
            RecordingState::new(),
            0,
            48000,
            String::new(),
            InputDeviceKind::Unknown,
            String::new(),
            InputDeviceKind::Unknown,
            Some(sink),
        )
        .unwrap();

        // 2 s of speech on the mic only, then 2 s on system only (10 ms chunks).
        let speech = speech_like(2.0, 48000);
        for (device_type, start) in [(DeviceType::Microphone, 0.0), (DeviceType::System, 2.0)] {
            for (i, data) in speech.chunks(480).enumerate() {
                audio_tx
                    .send(AudioChunk {
                        data: data.to_vec(),
                        sample_rate: 48000,
                        timestamp: start + i as f64 * 0.01,
                        chunk_id: i as u64,
                        device_type: device_type.clone(),
                    })
                    .unwrap();
            }
        }
        drop(audio_tx);
        pipeline.run().await.unwrap();

        let mut chunks = Vec::new();
        while let Ok(chunk) = transcription_rx.try_recv() {
            chunks.push(chunk);
        }
        let mic: Vec<f64> = chunks.iter().filter(|c| c.device_type == DeviceType::Microphone).map(|c| c.timestamp).collect();
        let sys: Vec<f64> = chunks.iter().filter(|c| c.device_type == DeviceType::System).map(|c| c.timestamp).collect();
        assert!(!mic.is_empty() && mic.iter().all(|&t| t < 2.0), "mic segments: {mic:?}");
        // Recording times; the VAD starts a segment 300 ms before its speech.
        assert!(!sys.is_empty() && sys.iter().all(|&t| t >= 1.65), "system segments: {sys:?}");
        assert!(chunks.iter().all(|c| c.sample_rate == 16000));

        // The system channel starts 2 s in, so it leads with 2 s of silence.
        let (mic_samples, sys_samples) = *sunk.lock().unwrap();
        for (n, expected) in [(mic_samples, 32_000), (sys_samples, 64_000)] {
            assert!((n as i64 - expected).abs() < 800, "sink got {n} samples, expected ~{expected}");
        }
    }

    /// After a mic switch the new device's chunks can come at another rate.
    #[tokio::test]
    async fn mic_channel_follows_a_new_sample_rate() {
        use super::super::device_detection::InputDeviceKind;

        let (_audio_tx, audio_rx) = mpsc::unbounded_channel();
        let (transcription_tx, mut transcription_rx) = mpsc::unbounded_channel();
        let sunk = Arc::new(std::sync::Mutex::new(0usize));
        let sink_count = sunk.clone();
        let sink: AudioSink = Box::new(move |_, samples| *sink_count.lock().unwrap() += samples.len());
        let mut pipeline = AudioPipeline::new(
            audio_rx,
            transcription_tx,
            RecordingState::new(),
            0,
            48000,
            String::new(),
            InputDeviceKind::Unknown,
            String::new(),
            InputDeviceKind::Unknown,
            Some(sink),
        )
        .unwrap();

        // 2 s of speech at 48 kHz, then 2 s at 16 kHz (10 ms chunks).
        let mut chunk_id = 0;
        for rate in [48000, 16000] {
            *sunk.lock().unwrap() = 0;
            for data in speech_like(2.0, rate).chunks(rate as usize / 100) {
                let chunk = AudioChunk {
                    data: data.to_vec(),
                    sample_rate: rate,
                    timestamp: chunk_id as f64 * 0.01,
                    chunk_id,
                    device_type: DeviceType::Microphone,
                };
                pipeline.feed(DeviceType::Microphone, Some(&chunk));
                chunk_id += 1;
            }
            let n = *sunk.lock().unwrap();
            assert!((n as f64 - 32_000.0).abs() <= 320.0, "{rate} Hz: sink got {n} samples, expected ~32000");
        }
        pipeline.feed(DeviceType::Microphone, None);

        let mut chunks = Vec::new();
        while let Ok(chunk) = transcription_rx.try_recv() {
            chunks.push(chunk);
        }
        assert!(chunks.iter().all(|c| c.sample_rate == 16000));
        // Speech runs to 4 s; at the old rate the 16 kHz half would shrink to a third (ending at ≈ 2.7 s).
        let end = chunks.iter().map(|c| c.timestamp + c.data.len() as f64 / 16000.0).fold(0.0, f64::max);
        assert!(end > 3.9, "transcribed speech ends at {end:.2} s, expected ~4 s");
    }

    /// A 48 kHz pipeline whose sink collects the mic channel's 16 kHz samples.
    fn mic_pipeline() -> (AudioPipeline, Arc<std::sync::Mutex<Vec<f32>>>) {
        channel_pipeline(Channel::Mic)
    }

    /// A 48 kHz pipeline whose sink collects `sunk_channel`'s 16 kHz samples.
    fn channel_pipeline(sunk_channel: Channel) -> (AudioPipeline, Arc<std::sync::Mutex<Vec<f32>>>) {
        use super::super::device_detection::InputDeviceKind;

        let (_audio_tx, audio_rx) = mpsc::unbounded_channel();
        let (transcription_tx, _transcription_rx) = mpsc::unbounded_channel();
        let sunk = Arc::new(std::sync::Mutex::new(Vec::new()));
        let collected = sunk.clone();
        let sink: AudioSink = Box::new(move |channel, samples| {
            if channel == sunk_channel {
                collected.lock().unwrap().extend_from_slice(samples);
            }
        });
        let pipeline = AudioPipeline::new(
            audio_rx,
            transcription_tx,
            RecordingState::new(),
            0,
            48000,
            String::new(),
            InputDeviceKind::Unknown,
            String::new(),
            InputDeviceKind::Unknown,
            Some(sink),
        )
        .unwrap();
        (pipeline, sunk)
    }

    /// `seconds` of a constant (non-silent) 48 kHz signal in 10 ms chunks,
    /// chunk `i` stamped `start + i * step`.
    fn feed_on(pipeline: &mut AudioPipeline, device_type: DeviceType, start: f64, step: f64, seconds: f64) {
        for i in 0..(seconds * 100.0).round() as usize {
            let chunk = AudioChunk {
                data: vec![0.5; 480],
                sample_rate: 48000,
                timestamp: start + i as f64 * step,
                chunk_id: i as u64,
                device_type: device_type.clone(),
            };
            pipeline.feed(device_type.clone(), Some(&chunk));
        }
    }

    fn feed_mic(pipeline: &mut AudioPipeline, start: f64, step: f64, seconds: f64) {
        feed_on(pipeline, DeviceType::Microphone, start, step, seconds);
    }

    /// Both channels start at recording time 0: a channel whose first chunk comes
    /// t s in (stream setup, or a recording that gains a mic later) leads with t s
    /// of silence, even under the mic gap threshold.
    #[tokio::test]
    async fn a_channel_starts_at_recording_time_zero() {
        for (device_type, channel) in [(DeviceType::Microphone, Channel::Mic), (DeviceType::System, Channel::System)] {
            for start in [0.4, 3.0] {
                let (mut pipeline, sunk) = channel_pipeline(channel);
                feed_on(&mut pipeline, device_type.clone(), start, 0.01, 1.0);
                pipeline.feed(device_type.clone(), None);

                let samples = sunk.lock().unwrap();
                let expected = ((start + 1.0) * 16_000.0) as i64;
                assert!((samples.len() as i64 - expected).abs() <= 160, "{device_type:?} at {start} s: sink got {} samples, expected ~{expected}", samples.len());
                let leading = samples.iter().take_while(|x| x.abs() < 1e-3).count() as i64;
                let expected = (start * 16_000.0) as i64;
                assert!((leading - expected).abs() <= 160, "{device_type:?} at {start} s: {leading} leading silent samples, expected ~{expected}");
            }
        }
    }

    fn silent(samples: &[f32]) -> usize {
        samples.iter().filter(|x| x.abs() < 1e-3).count()
    }

    /// While the mic is closed for a swap no chunks arrive; the gap is filled with
    /// silence so later mic audio keeps its place on the recording timeline.
    #[tokio::test]
    async fn mic_gap_is_padded_with_silence() {
        let (mut pipeline, sunk) = mic_pipeline();
        feed_mic(&mut pipeline, 0.0, 0.01, 1.0);
        feed_mic(&mut pipeline, 4.0, 0.01, 1.0); // 3 s without mic chunks
        pipeline.feed(DeviceType::Microphone, None);

        let samples = sunk.lock().unwrap();
        assert!((samples.len() as i64 - 80_000).abs() <= 160, "sink got {} samples, expected ~80000", samples.len());
        let zeros = silent(&samples);
        assert!((zeros as i64 - 48_000).abs() <= 160, "{zeros} silent samples, expected ~48000");
    }

    /// Jitter under the threshold pads nothing, and a mic that runs ahead of the
    /// clock is neither padded backwards nor trimmed.
    #[tokio::test]
    async fn mic_jitter_and_bursts_are_not_padded() {
        let (mut pipeline, sunk) = mic_pipeline();
        feed_mic(&mut pipeline, 0.0, 0.0, 1.0); // a burst: 1 s of audio all stamped 0 s
        feed_mic(&mut pipeline, 1.4, 0.01, 1.0); // 0.4 s late
        pipeline.feed(DeviceType::Microphone, None);

        let samples = sunk.lock().unwrap();
        assert!((samples.len() as i64 - 32_000).abs() <= 160, "sink got {} samples, expected ~32000", samples.len());
        assert!(silent(&samples) <= 160, "{} silent samples, expected none", silent(&samples));
    }

    /// Chunks are dropped while paused and the temp files skip the pause, so the
    /// capture's chunk timestamps must skip it too or the pause would be padded.
    #[tokio::test]
    async fn a_pause_is_not_padded() {
        use super::super::devices::configuration::DeviceType as IoType;

        let state = RecordingState::new();
        state.start_recording().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        state.set_audio_sender(tx);
        let capture = AudioCapture::new(
            Arc::new(AudioDevice::new("Test mic".into(), IoType::Input)),
            state.clone(),
            48000,
            1,
            DeviceType::Microphone,
            None,
        );
        let block = vec![0.5; 4800]; // 100 ms
        capture.process_audio_data(&block);
        state.pause_recording().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(700));
        capture.process_audio_data(&block); // dropped while paused
        state.resume_recording().unwrap();
        capture.process_audio_data(&block);

        let (mut pipeline, sunk) = mic_pipeline();
        let mut sent = 0;
        let mut first = None;
        while let Ok(chunk) = rx.try_recv() {
            sent += chunk.data.len();
            first.get_or_insert(chunk.timestamp);
            pipeline.feed(DeviceType::Microphone, Some(&chunk));
        }
        pipeline.feed(DeviceType::Microphone, None);
        assert_eq!(sent, 9600, "the paused block must be dropped");

        // The capture's setup before the first block is the channel's leading silence.
        let lead = (first.unwrap() * 16_000.0).round() as i64;
        let n = sunk.lock().unwrap().len();
        assert!((n as i64 - lead - sent as i64 / 3).abs() <= 160, "sink got {n} samples for {sent} at 48 kHz after {lead} of lead");
    }
}
