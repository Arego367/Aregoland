//! The resumable direct transfer engine's rules (3835ao; TS
//! `src/app/lib/cloud-transfer-engine.ts`, 524; card 10 10.47).
//!
//! Large files go straight between device and provider, in parts, and an
//! upload interrupted goes on where it stopped (524p „wie Torrent"). Nothing
//! lies at the Aregoland server: the progress is this device's alone
//! (`aregoland_cloud_transfer_<id>`, stays: transport), the provider keeps
//! the open multipart session.
//!
//! * **The plan**: a size cut into parts of the chunk size (at least 1; the
//!   default 8 MiB is above S3's least part size); the last part is shorter.
//! * **Whole or in parts**: in parts only with an adapter that can and a file
//!   larger than one part — else one put (no provider-side resume: a broken
//!   put starts over, an honest limit).
//! * **Resume**: stored progress is taken only when it is for this size, this
//!   chunk size and has a session. One part whose hash no longer matches
//!   (the source changed, e.g. sealed again with a new file key) makes the
//!   whole session stale: it is dropped and the upload starts over — old and
//!   new parts are never mixed (2949h). Progress for another file is cleared.
//! * **The parts to send**: a part already up with exactly this content is
//!   skipped.
//! * **Download**: by range only with an adapter that can, a known size and
//!   more than one part — else whole; an expected hash is held against the
//!   result.
//!
//! The bytes, their hashes, the adapter calls, the gate and the throttle stay
//! the web's; so does the in-memory progress of a running upload — it comes
//! here as text and goes back written.

use crate::doors::families;
use crate::jsv::jv::Jv;
use crate::viewmodel::Context;

pub const DEFAULT_CHUNK_SIZE: f64 = 8.0 * 1024.0 * 1024.0;

/// `Math.max(1, asked ?? DEFAULT_CHUNK_SIZE)`.
pub fn chunk_size(asked: Option<f64>) -> f64 {
    asked.unwrap_or(DEFAULT_CHUNK_SIZE).max(1.0)
}

/// `planChunks`: `(index, start, end)` with `end` inclusive.
pub fn plan(size: f64, chunk_size: f64) -> Vec<(u64, f64, f64)> {
    let mut out = Vec::new();
    if !(size > 0.0) {
        return out;
    }
    let cs = chunk_size.max(1.0);
    let (mut start, mut index) = (0.0, 0);
    while start < size {
        out.push((index, start, (start + cs).min(size) - 1.0));
        index += 1;
        start += cs;
    }
    out
}

/// Whole put rather than parts.
pub fn whole(resumable: bool, multipart_methods: bool, size: f64, chunk_size: f64) -> bool {
    !resumable || size <= chunk_size || !multipart_methods
}

/// With a refused write waiting on the shelf (6916): past it, an upload cut
/// off on a full store sent its confirmed parts again.
fn read(cx: &Context, id: &str) -> Option<Jv> {
    match cx.store.get(&families::AREGOLAND_CLOUD_TRANSFER_.key(id)) {
        Ok(Some(b)) if !b.is_empty() => Jv::parse(&String::from_utf8_lossy(&b)),
        _ => None,
    }
}

fn write(cx: &Context, id: &str, progress: &Jv) {
    let _ = cx.store.put(&families::AREGOLAND_CLOUD_TRANSFER_.key(id), progress.text().as_bytes());
}

/// `clearProgress`.
pub fn clear(cx: &Context, id: &str) {
    let _ = cx.store.remove(&families::AREGOLAND_CLOUD_TRANSFER_.key(id));
}

fn parts(progress: &Jv) -> Vec<Jv> {
    match progress.get("parts") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// What to do with the stored progress of `id`.
pub enum Resume {
    /// Go on in this session (the progress as stored).
    Resume(Jv),
    /// The source changed: drop this session at the provider and start over
    /// (the progress is cleared already).
    Stale(Jv),
    /// Start a new session (progress for another file was cleared).
    Fresh,
}

pub fn resume(cx: &Context, id: &str, size: f64, chunk_size: f64, hashes: &[String]) -> Resume {
    let progress = read(cx, id);
    let fits = progress.as_ref().is_some_and(|p| {
        matches!(p.get("size"), Some(Jv::Num(n)) if *n == size)
            && matches!(p.get("chunkSize"), Some(Jv::Num(n)) if *n == chunk_size)
            && p.get("uploadId").is_some_and(Jv::truthy)
    });
    let progress = match progress {
        Some(p) if fits => p,
        other => {
            // `if (progress) clearProgress(…)`: what was stored is no session for this file.
            if other.as_ref().is_some_and(Jv::truthy) {
                clear(cx, id);
            }
            return Resume::Fresh;
        }
    };
    let stale = parts(&progress).iter().any(|p| {
        let hash = match p.get("partNumber") {
            Some(Jv::Num(n)) if n.fract() == 0.0 && *n >= 1.0 && *n <= hashes.len() as f64 => Some(&hashes[*n as usize - 1]),
            _ => None,
        };
        !hash.is_some_and(|h| p.get("sha256").is_some_and(|s| s.is_str(h)))
    });
    if stale {
        clear(cx, id);
        return Resume::Stale(progress);
    }
    Resume::Resume(progress)
}

/// A fresh session's progress, stored.
pub fn begin(cx: &Context, id: &str, key: &str, size: f64, chunk_size: f64, upload_id: &str, now: i64) -> Jv {
    let mut o = Jv::obj();
    o.set("v", Jv::Num(1.0));
    o.set("key", Jv::s(key));
    o.set("size", Jv::Num(size));
    o.set("chunkSize", Jv::Num(chunk_size));
    o.set("uploadId", Jv::s(upload_id));
    o.set("parts", Jv::Arr(Vec::new()));
    o.set("updatedAt", Jv::Num(now as f64));
    let p = Jv::Obj(o);
    write(cx, id, &p);
    p
}

/// A part confirmed: it replaces an earlier record of the same number, the
/// progress is stamped and stored.
pub fn part_done(cx: &Context, id: &str, progress: &Jv, part_number: f64, etag: &str, sha256: &str, now: i64) -> Jv {
    let mut kept: Vec<Jv> = parts(progress).into_iter().filter(|p| !matches!(p.get("partNumber"), Some(Jv::Num(n)) if *n == part_number)).collect();
    let mut rec = Jv::obj();
    rec.set("partNumber", Jv::Num(part_number));
    rec.set("etag", Jv::s(etag));
    rec.set("sha256", Jv::s(sha256));
    kept.push(Jv::Obj(rec));
    let Jv::Obj(mut o) = progress.clone() else { return progress.clone() };
    o.set("parts", Jv::Arr(kept));
    o.set("updatedAt", Jv::Num(now as f64));
    let p = Jv::Obj(o);
    write(cx, id, &p);
    p
}

/// Per planned part: is it already up with exactly this content? (The last
/// record of a number counts.)
pub fn skip(progress: &Jv, hashes: &[String]) -> Vec<bool> {
    let done = parts(progress);
    hashes
        .iter()
        .enumerate()
        .map(|(i, h)| {
            let number = (i + 1) as f64;
            done.iter().rev().find(|p| matches!(p.get("partNumber"), Some(Jv::Num(n)) if *n == number)).is_some_and(|p| p.get("sha256").is_some_and(|s| s.is_str(h)))
        })
        .collect()
}

/// Download by range rather than whole.
pub fn by_range(range_capable: bool, size: Option<f64>, chunk_size: f64) -> bool {
    range_capable && size.is_some_and(|s| s != 0.0 && !s.is_nan() && s > chunk_size)
}

/// The integrity check of a download; `Some` = the refusal's text.
pub fn integrity(actual: &str, expected: &str) -> Option<String> {
    (!expected.is_empty() && actual != expected).then(|| format!("cloud_transfer_integrity_mismatch: {actual} != {expected}"))
}
