//! Temporary meeting audio. Audio may only ever live under
//! `<app cache dir>/recording-tmp/<meeting_id>/` (raw little-endian f32, 16 kHz mono)
//! and is deleted when the fine pass ends, fails or is cancelled.

use clueless_core::model::Channel;
use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};

fn file_name(channel: Channel) -> &'static str {
    match channel {
        Channel::Mic => "mic.f32",
        Channel::System => "system.f32",
    }
}

/// `<cache>/recording-tmp`
pub fn root(cache_dir: &Path) -> PathBuf {
    cache_dir.join("recording-tmp")
}

/// Ids are UUIDs; anything else (path tricks included) is rejected.
pub fn meeting_dir(root: &Path, meeting_id: &str) -> io::Result<PathBuf> {
    // 36 chars rules out the braced/urn/simple forms parse_str would also accept.
    if meeting_id.len() != 36 || uuid::Uuid::parse_str(meeting_id).is_err() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "meeting id is not a UUID",
        ));
    }
    Ok(root.join(meeting_id))
}

/// Raw little-endian f32 samples, 16 kHz mono, no header.
pub struct ChannelWriter {
    out: BufWriter<File>,
    path: PathBuf,
}

impl ChannelWriter {
    pub fn create(dir: &Path, channel: Channel) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let path = dir.join(file_name(channel));
        Ok(Self {
            out: BufWriter::new(File::create(&path)?),
            path,
        })
    }

    pub fn write(&mut self, samples: &[f32]) -> io::Result<()> {
        for s in samples {
            self.out.write_all(&s.to_le_bytes())?;
        }
        Ok(())
    }

    pub fn finish(mut self) -> io::Result<PathBuf> {
        self.out.flush()?;
        Ok(self.path)
    }
}

/// `None` when the channel was never written.
pub fn read_channel(dir: &Path, channel: Channel) -> io::Result<Option<Vec<f32>>> {
    match fs::read(dir.join(file_name(channel))) {
        Ok(bytes) => Ok(Some(
            bytes
                .chunks_exact(4)
                .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
                .collect(),
        )),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Ok if the meeting has no audio.
pub fn delete(root: &Path, meeting_id: &str) -> io::Result<()> {
    match fs::remove_dir_all(meeting_dir(root, meeting_id)?) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Meeting ids that still have a directory (e.g. after a crash); stray files and
/// non-UUID names are ignored.
pub fn leftovers(root: &Path) -> io::Result<Vec<String>> {
    let entries = match fs::read_dir(root) {
        Ok(e) => e,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut ids = Vec::new();
    for entry in entries {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            if let Some(name) = entry.file_name().to_str() {
                if meeting_dir(root, name).is_ok() {
                    ids.push(name.to_string());
                }
            }
        }
    }
    Ok(ids)
}

/// Removes the old `~/Movies/clueless-recordings` folder; `true` if it existed.
pub fn remove_legacy_recordings_folder() -> io::Result<bool> {
    let Some(dir) = dirs::video_dir().map(|d| d.join("clueless-recordings")) else {
        return Ok(false);
    };
    match fs::remove_dir_all(&dir) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    #[test]
    fn writes_and_reads_back_samples() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = meeting_dir(&root(tmp.path()), &id()).unwrap();
        let sine: Vec<f32> = (0..24_000)
            .map(|i| (i as f32 * 440.0 * std::f32::consts::TAU / 16_000.0).sin())
            .collect();
        let mut w = ChannelWriter::create(&dir, Channel::Mic).unwrap();
        w.write(&sine[..10_000]).unwrap();
        w.write(&sine[10_000..]).unwrap();
        let path = w.finish().unwrap();
        assert_eq!(path, dir.join("mic.f32"));
        assert_eq!(read_channel(&dir, Channel::Mic).unwrap(), Some(sine));
        assert_eq!(read_channel(&dir, Channel::System).unwrap(), None);
    }

    #[test]
    fn delete_removes_the_meeting_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let root = root(tmp.path());
        let id = id();
        let dir = meeting_dir(&root, &id).unwrap();
        ChannelWriter::create(&dir, Channel::System)
            .unwrap()
            .finish()
            .unwrap();
        assert!(dir.exists());
        delete(&root, &id).unwrap();
        assert!(!dir.exists());
    }

    #[test]
    fn delete_missing_is_ok() {
        let tmp = tempfile::tempdir().unwrap();
        delete(&root(tmp.path()), &id()).unwrap();
    }

    #[test]
    fn leftovers_lists_meeting_dirs_only() {
        let tmp = tempfile::tempdir().unwrap();
        let root = root(tmp.path());
        assert!(leftovers(&root).unwrap().is_empty());
        let id = id();
        ChannelWriter::create(&meeting_dir(&root, &id).unwrap(), Channel::Mic).unwrap();
        fs::write(root.join("stray.txt"), b"x").unwrap();
        assert_eq!(leftovers(&root).unwrap(), vec![id]);
    }

    #[test]
    fn meeting_dir_rejects_path_tricks() {
        let root = Path::new("/cache/recording-tmp");
        for bad in ["../x", "", "..", "a/b", "/etc"] {
            let err = meeting_dir(root, bad).unwrap_err();
            assert_eq!(err.kind(), io::ErrorKind::InvalidInput, "{bad}");
        }
    }
}
