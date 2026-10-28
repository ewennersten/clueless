// src/audio/mod.rs
pub mod audio_processing;
pub mod ffmpeg;
pub mod vad;

// Modularized device management
pub mod devices;
pub mod capture;

// NEW: Device detection and diagnostics for adaptive buffering
pub mod device_detection;
pub mod diagnostics;
pub mod ffmpeg_mixer;  // NEW: FFmpeg-style adaptive audio mixer

// New simplified audio system
pub mod recording_state;
pub mod pipeline;
pub mod stream;
pub mod recording_manager;
pub mod recording_commands;
pub mod recording_preferences;
pub mod buffer_pool;
pub mod hardware_detector;
pub mod async_logger;
pub mod batch_processor;
pub mod device_monitor;  // NEW: Device disconnect/reconnect monitoring

// Transcription module (provider abstraction, engine management, worker pool)
pub mod transcription;

// Shared utilities: engine lifecycle lock, batch helpers
pub(crate) mod common;

pub use devices::{
    default_input_device, default_output_device, get_device_and_config, list_audio_devices,
    parse_audio_device, trigger_audio_permission,
    AudioDevice, AudioTranscriptionEngine, DeviceControl, DeviceType,
    LAST_AUDIO_CAPTURE,
};

// Export system audio capture functionality
pub use capture::{
    SystemAudioCapture, SystemAudioStream,
    start_system_audio_capture, list_system_audio_devices,
    check_system_audio_permissions
};

// Export new simplified components
pub use recording_state::{RecordingState, AudioChunk, ProcessedAudioChunk, AudioError, DeviceType as RecordingDeviceType};
pub use pipeline::{AudioPipelineManager};
pub use stream::{AudioStreamManager};
pub use recording_manager::{RecordingManager};
pub use recording_commands::{is_recording, RecordingOptions, TranscriptUpdate};
pub use recording_preferences::RecordingPreferences;
pub use buffer_pool::{AudioBufferPool, PooledBuffer};
pub use hardware_detector::{HardwareProfile, AdaptiveWhisperConfig, PerformanceTier, GpuType};
pub use device_monitor::{AudioDeviceMonitor, DeviceEvent, DeviceMonitorType};

// Export device detection and diagnostics
pub use device_detection::{InputDeviceKind, calculate_buffer_timeout};
pub use diagnostics::{
    log_device_capabilities, log_detection_summary, log_buffer_health,
    log_mixer_status, log_performance_summary
};

// Export FFmpeg mixer
pub use ffmpeg_mixer::{FFmpegAudioMixer, BufferStats, RNNOISE_APPLY_ENABLED};

pub use vad::{extract_speech_16k};
