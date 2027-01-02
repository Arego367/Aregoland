//! The native apps' chat media store (cover 6147, part 6147ef; card 0.133,
//! „The media store"; CEO decision 6147ef): where a file's bytes lie on the
//! device, the web's `chat-media.ts` IndexedDB store. The history keeps only
//! the `mediaId`; the bytes lie here, sealed, and only this door writes them.
//!
//! * **Where:** a folder beside the profile's store file (`<store>.media`),
//!   one sub-folder per medium named by a hash of its id (the id itself is
//!   not on the disk in the clear).
//! * **Sealed:** every window and the meta with AES-256-GCM under a key
//!   derived from the profile's seal key (HKDF-SHA-256, info
//!   `aregoland-media-store/v1`) — the platform keystore's key, so the files
//!   are as closed as the profile; the AAD binds each piece to its medium and
//!   place (a window moved to another medium or place does not open).
//! * **In windows:** a medium is written and read in windows of at most
//!   [`MEDIA_WINDOW`] bytes, so no file ever has to lie in memory whole;
//!   [`AppCore::media_seal`] closes it with its meta once every window is
//!   there — a medium without its meta is not there (`media_meta` is null).
//! * **Writes** go to a temp file and are renamed into place: a crash leaves
//!   the old state or the new, never half a window.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use zeroize::Zeroizing;

use crate::crypto;
use crate::ffi::{AppCore, CoreFault};
use crate::formats::media_clean::{MediaCleaner, Part, Step};

/// The largest window, in bytes: one part of the incoming chunk store (400
/// wire chunks of 10,500 bytes, 4,200,000 — 6147et), so a streamed file's
/// parts are its windows and are never copied.
pub const MEDIA_WINDOW: u32 = (crate::cards::app::file_chunk_store::PART_CHUNKS * crate::cards::app::file_chunk_store::WIRE_CHUNK_RAW) as u32;
const SEAL_V1: u8 = 1;
const META: &str = "meta";

/// The media folder of one profile and its key.
pub struct MediaFiles {
    dir: PathBuf,
    key: Zeroizing<Vec<u8>>,
}

fn store(e: impl std::fmt::Display) -> CoreFault {
    CoreFault::Store { detail: format!("media: {e}") }
}

fn bad(detail: &str) -> CoreFault {
    CoreFault::Format { detail: format!("media: {detail}") }
}

impl MediaFiles {
    /// The media folder beside the store file at `store_path`, its key from the profile's seal key.
    pub fn new(store_path: &str, seal_key: &[u8; 32]) -> Result<MediaFiles, CoreFault> {
        let key = crypto::hkdf_sha256(seal_key, &[], b"aregoland-media-store/v1", 32).map_err(|e| store(format!("{e:?}")))?;
        Ok(MediaFiles { dir: PathBuf::from(format!("{store_path}.media")), key: Zeroizing::new(key.to_vec()) })
    }

    fn slot(media_id: &str) -> String {
        crypto::b64url(&crypto::sha256(&[b"aregoland-media-id/v1|".as_slice(), media_id.as_bytes()])).chars().take(32).collect()
    }

    fn folder(&self, media_id: &str) -> PathBuf {
        self.dir.join(Self::slot(media_id))
    }

    fn seal(&self, aad: &str, plain: &[u8]) -> Result<Vec<u8>, CoreFault> {
        let nonce = crypto::random::<12>().map_err(|e| store(format!("{e:?}")))?;
        let ct = crypto::aes_gcm_encrypt(&self.key, &nonce, aad.as_bytes(), plain).map_err(|e| store(format!("{e:?}")))?;
        let mut out = Vec::with_capacity(1 + 12 + ct.len());
        out.push(SEAL_V1);
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&ct);
        Ok(out)
    }

    fn open(&self, aad: &str, sealed: &[u8]) -> Result<Vec<u8>, CoreFault> {
        if sealed.len() < 1 + 12 + 16 || sealed[0] != SEAL_V1 {
            return Err(store("unknown seal format"));
        }
        crypto::aes_gcm_decrypt(&self.key, &sealed[1..13], aad.as_bytes(), &sealed[13..]).map(|p| p.to_vec()).map_err(|_| store("a piece does not open"))
    }

    fn write(path: &Path, bytes: &[u8]) -> Result<(), CoreFault> {
        let tmp = path.with_extension("tmp");
        let mut file = fs::File::create(&tmp).map_err(store)?;
        file.write_all(bytes).map_err(store)?;
        // 6781: on the disk before the name is, or a power cut leaves the name with an empty file.
        file.sync_all().map_err(store)?;
        drop(file);
        fs::rename(&tmp, path).map_err(store)
    }

    fn read(path: &Path) -> Result<Option<Vec<u8>>, CoreFault> {
        match fs::read(path) {
            Ok(b) => Ok(Some(b)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(store(e)),
        }
    }

    pub fn put_window(&self, media_id: &str, index: u32, bytes: &[u8]) -> Result<(), CoreFault> {
        if media_id.is_empty() {
            return Err(bad("no media id"));
        }
        if bytes.len() > MEDIA_WINDOW as usize {
            return Err(bad("window larger than MEDIA_WINDOW"));
        }
        let slot = Self::slot(media_id);
        let folder = self.folder(media_id);
        fs::create_dir_all(&folder).map_err(store)?;
        // A window written again unseals the medium until it is sealed anew.
        let _ = fs::remove_file(folder.join(META));
        let sealed = self.seal(&format!("{slot}|{index}"), bytes)?;
        Self::write(&folder.join(format!("{index}.w")), &sealed)
    }

    pub fn read_window(&self, media_id: &str, index: u32) -> Result<Option<Vec<u8>>, CoreFault> {
        let slot = Self::slot(media_id);
        match Self::read(&self.folder(media_id).join(format!("{index}.w")))? {
            Some(sealed) => self.open(&format!("{slot}|{index}"), &sealed).map(Some),
            None => Ok(None),
        }
    }

    /// Closes the medium: every window `0..windows` must be there and their
    /// plain sizes must add up to `size`; the meta (with the id) is written last.
    pub fn seal_medium(&self, media_id: &str, meta: &str) -> Result<bool, CoreFault> {
        let mut m: serde_json::Map<String, serde_json::Value> = match serde_json::from_str(meta) {
            Ok(serde_json::Value::Object(o)) => o,
            _ => return Err(bad("meta is no JSON object")),
        };
        let size = m.get("size").and_then(serde_json::Value::as_u64).ok_or_else(|| bad("meta has no size"))?;
        let windows = m.get("windows").and_then(serde_json::Value::as_u64).ok_or_else(|| bad("meta has no windows"))?;
        let mut total: u64 = 0;
        for i in 0..windows {
            let Some(w) = self.read_window(media_id, i as u32)? else { return Ok(false) };
            total += w.len() as u64;
        }
        if total != size {
            return Ok(false);
        }
        m.insert("id".into(), serde_json::Value::String(media_id.to_string()));
        let slot = Self::slot(media_id);
        let sealed = self.seal(&format!("{slot}|{META}"), serde_json::Value::Object(m).to_string().as_bytes())?;
        let folder = self.folder(media_id);
        // An empty file has no window that made the folder.
        fs::create_dir_all(&folder).map_err(store)?;
        Self::write(&folder.join(META), &sealed)?;
        Ok(true)
    }

    pub fn meta(&self, media_id: &str) -> Result<Option<String>, CoreFault> {
        let slot = Self::slot(media_id);
        match Self::read(&self.folder(media_id).join(META))? {
            Some(sealed) => Ok(Some(String::from_utf8(self.open(&format!("{slot}|{META}"), &sealed)?).map_err(store)?)),
            None => Ok(None),
        }
    }

    pub fn drop_medium(&self, media_id: &str) -> Result<bool, CoreFault> {
        let folder = self.folder(media_id);
        if !folder.exists() {
            return Ok(false);
        }
        fs::remove_dir_all(&folder).map_err(store)?;
        Ok(true)
    }

    /// A picked file kept as `from` without what its camera wrote into it
    /// (`formats::media_clean`, 3405): the medium that may leave the device —
    /// `from` itself where nothing has to go, else `to` with the meta of
    /// `from`, and `from` is gone. None: the file claims a format it breaks;
    /// it is gone as well. Window by window, never the whole file in memory.
    pub fn clean_medium(&self, from: &str, to: &str) -> Result<Option<String>, CoreFault> {
        let meta = self.meta(from)?.ok_or_else(|| bad("no such medium"))?;
        let mut meta: serde_json::Map<String, serde_json::Value> = serde_json::from_str(&meta).map_err(store)?;
        let size = meta.get("size").and_then(serde_json::Value::as_u64).ok_or_else(|| bad("meta has no size"))?;
        let mut cleaner = MediaCleaner::new(size);
        let mut bytes = None;
        let parts = loop {
            match cleaner.next(bytes.take()) {
                Step::Read(a, b) => {
                    let mut out = Vec::new();
                    self.each_piece(from, a, b, &mut |piece| {
                        out.extend_from_slice(piece);
                        Ok(())
                    })?;
                    bytes = Some(out);
                }
                Step::AsIs => return Ok(Some(from.to_string())),
                Step::Refused(_) => {
                    self.drop_medium(from)?;
                    return Ok(None);
                }
                Step::Done(parts) => break parts,
            }
        };
        let mut w = WindowWriter { files: self, id: to, held: Vec::new(), windows: 0, size: 0 };
        let written = (|| {
            for p in parts {
                match p {
                    Part::Range(a, b) => self.each_piece(from, a, b, &mut |piece| w.add(piece))?,
                    Part::Made(b) => w.add(&b)?,
                    Part::Zeros(n) => {
                        let zeros = vec![0u8; n.min(u64::from(MEDIA_WINDOW)) as usize];
                        let mut left = n;
                        while left > 0 {
                            let now = left.min(zeros.len() as u64);
                            w.add(&zeros[..now as usize])?;
                            left -= now;
                        }
                    }
                }
            }
            w.end()?;
            meta.insert("size".into(), w.size.into());
            meta.insert("windows".into(), w.windows.into());
            self.seal_medium(to, &serde_json::Value::Object(meta).to_string())
        })();
        if !matches!(written, Ok(true)) {
            // A full disk leaves no half medium; what was picked stays the caller's to drop.
            let _ = self.drop_medium(to);
            return Err(written.err().unwrap_or_else(|| store("the cleaned medium is not whole")));
        }
        self.drop_medium(from)?;
        Ok(Some(to.to_string()))
    }

    /// `[from, to)` of a medium whose windows are all full but the last, piece by piece.
    fn each_piece(&self, media_id: &str, from: u64, to: u64, take: &mut dyn FnMut(&[u8]) -> Result<(), CoreFault>) -> Result<(), CoreFault> {
        let per = u64::from(MEDIA_WINDOW);
        let mut at = from;
        while at < to {
            let window = self.read_window(media_id, (at / per) as u32)?.ok_or_else(|| store("a window is missing"))?;
            let start = (at % per) as usize;
            let end = window.len().min(start + (to - at).min(per) as usize);
            let piece = window.get(start..end).filter(|p| !p.is_empty()).ok_or_else(|| store("a window is short"))?;
            take(piece)?;
            at += piece.len() as u64;
        }
        Ok(())
    }

    /// The ids of every sealed medium (read from their metas).
    pub fn ids(&self) -> Result<Vec<String>, CoreFault> {
        let mut out = Vec::new();
        let Ok(entries) = fs::read_dir(&self.dir) else { return Ok(out) };
        for e in entries.flatten() {
            let slot = e.file_name().to_string_lossy().to_string();
            let Ok(Some(sealed)) = Self::read(&e.path().join(META)) else { continue };
            let Ok(plain) = self.open(&format!("{slot}|{META}"), &sealed) else { continue };
            if let Ok(serde_json::Value::Object(o)) = serde_json::from_slice::<serde_json::Value>(&plain) {
                if let Some(id) = o.get("id").and_then(serde_json::Value::as_str) {
                    out.push(id.to_string());
                }
            }
        }
        Ok(out)
    }
}

/// A medium written from pieces of any size: full windows, the last one shorter.
struct WindowWriter<'a> {
    files: &'a MediaFiles,
    id: &'a str,
    held: Vec<u8>,
    windows: u32,
    size: u64,
}

impl WindowWriter<'_> {
    fn add(&mut self, mut bytes: &[u8]) -> Result<(), CoreFault> {
        while !bytes.is_empty() {
            let room = MEDIA_WINDOW as usize - self.held.len();
            let (now, rest) = bytes.split_at(room.min(bytes.len()));
            self.held.extend_from_slice(now);
            bytes = rest;
            if self.held.len() == MEDIA_WINDOW as usize {
                self.end()?;
            }
        }
        Ok(())
    }

    /// Writes what is held as the next window.
    fn end(&mut self) -> Result<(), CoreFault> {
        if self.held.is_empty() {
            return Ok(());
        }
        self.files.put_window(self.id, self.windows, &self.held)?;
        self.windows += 1;
        self.size += self.held.len() as u64;
        self.held.clear();
        Ok(())
    }
}

#[uniffi::export]
impl AppCore {
    /// The largest window [`AppCore::media_put_window`] takes, in bytes.
    pub fn media_window(&self) -> u32 {
        MEDIA_WINDOW
    }

    /// Writes window `index` of the medium `media_id` (at most [`MEDIA_WINDOW`] bytes), sealed.
    pub fn media_put_window(&self, media_id: String, index: u32, bytes: Vec<u8>) -> Result<(), CoreFault> {
        self.media().put_window(&media_id, index, &bytes)
    }

    /// Window `index` of the medium, opened; null when it is not there.
    pub fn media_read_window(&self, media_id: String, index: u32) -> Result<Option<Vec<u8>>, CoreFault> {
        self.media().read_window(&media_id, index)
    }

    /// Closes the medium with its meta (`{size, windows, name?, mime?, sha?}`);
    /// false when a window is missing or the sizes do not add up.
    pub fn media_seal(&self, media_id: String, meta: String) -> Result<bool, CoreFault> {
        self.media().seal_medium(&media_id, &meta)
    }

    /// The sealed medium's meta (with its `id`), or null while it is not whole.
    pub fn media_meta(&self, media_id: String) -> Result<Option<String>, CoreFault> {
        self.media().meta(&media_id)
    }

    /// Removes the medium; true when there was one.
    pub fn media_drop(&self, media_id: String) -> Result<bool, CoreFault> {
        self.media().drop_medium(&media_id)
    }

    /// The picked file kept as `media_id` without place, time and device of
    /// its camera (3405): the id of the medium that may leave the device —
    /// the same one where nothing has to go, else `clean_id` in its place.
    /// Null when the file is broken; then none of it is kept.
    pub fn media_clean(&self, media_id: String, clean_id: String) -> Result<Option<String>, CoreFault> {
        self.media().clean_medium(&media_id, &clean_id)
    }

    /// The ids of every whole medium on this device.
    pub fn media_ids(&self) -> Result<Vec<String>, CoreFault> {
        self.media().ids()
    }
}
