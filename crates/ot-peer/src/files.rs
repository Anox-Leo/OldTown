use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use anyhow::{Context, Result};
use ot_core::{ChunkSink, ChunkSource, KeyringError, SecretStore};
use zeroize::Zeroizing;

pub struct Dir(pub PathBuf);

impl SecretStore for Dir {
    fn get(&self, name: &str) -> Result<Option<Zeroizing<Vec<u8>>>, KeyringError> {
        Ok(fs::read(self.0.join(name)).ok().map(Zeroizing::new))
    }

    fn put(&self, name: &str, value: &[u8]) -> Result<(), KeyringError> {
        write(&self.0.join(name), value).map_err(|e| KeyringError(e.to_string()))
    }

    fn delete(&self, name: &str) -> Result<(), KeyringError> {
        let _ = fs::remove_file(self.0.join(name));
        Ok(())
    }
}

pub fn write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut part = path.as_os_str().to_owned();
    part.push(".part");
    fs::write(&part, data)?;
    fs::rename(part, path)
}

pub struct Source(Vec<u8>);

impl Source {
    pub fn read(path: &Path) -> Result<Self> {
        Ok(Self(fs::read(path).with_context(|| path.display().to_string())?))
    }
}

impl ChunkSource for Source {
    fn size(&self) -> u64 {
        self.0.len() as u64
    }

    fn read_at(&self, offset: u64, len: u32) -> Result<Vec<u8>, String> {
        let rest = usize::try_from(offset).ok().and_then(|o| self.0.get(o..)).unwrap_or_default();
        Ok(rest.iter().take(len as usize).copied().collect())
    }
}

pub struct Sink {
    path: PathBuf,
    data: Mutex<Vec<u8>>,
}

impl Sink {
    pub fn new(path: PathBuf) -> Self {
        Self { path, data: Mutex::default() }
    }
}

impl ChunkSink for Sink {
    fn write_at(&self, offset: u64, chunk: &[u8]) -> Result<(), String> {
        let start = usize::try_from(offset).map_err(|e| e.to_string())?;
        let end = start + chunk.len();
        let mut data = self.data.lock().unwrap_or_else(PoisonError::into_inner);
        if data.len() < end {
            data.resize(end, 0);
        }
        data[start..end].copy_from_slice(chunk);
        Ok(())
    }

    fn finish(&self) -> Result<(), String> {
        let data = self.data.lock().unwrap_or_else(PoisonError::into_inner);
        write(&self.path, &data).map_err(|e| e.to_string())
    }

    fn abort(&self) {}
}

pub fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some("jpg") => "image/jpeg",
        Some("png") => "image/png",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("webm") => "video/webm",
        Some("txt") => "text/plain",
        Some("html") => "text/html",
        Some("zip") => "application/zip",
        _ => "application/octet-stream",
    }
}
