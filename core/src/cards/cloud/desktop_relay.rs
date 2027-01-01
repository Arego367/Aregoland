//! The relay to the „eigener PC" cloud folder (3835am; TS
//! `src/app/lib/desktop-cloud-relay.ts`, 958; card 10 10.48).
//!
//! A file goes from a phone or browser to the folder on the own PC — and
//! back — over the own devices' channel (end-to-end, the server sees nothing;
//! no server buffer when the PC is off, 373). The offer goes to every own
//! device; the PC that holds the folder says yes, the first yes wins.
//!
//! * **Which PC holds a folder**: one of the folder's — or its top folder's —
//!   „eigener PC" slots in the cloud index whose binding (`desktop_device_id`,
//!   10.4) is this device; an unbound slot counts as this device's. Only that
//!   PC answers an offer.
//! * **The pieces** of a file: 24 000 raw bytes each — coupled to the mesh's
//!   frame limit (sealed and base64 they stay below 48 000 characters); an
//!   empty file is one empty piece.
//! * **After the last piece** the PC still assembles and writes: the guard
//!   waits 30 s plus 2 s per started MB (2949am).
//! * **The hash** an offer names is kept only as 64 lower-case hex digits;
//!   anything else is no hash (an older app sends none).
//!
//! The mesh, the timers, the bytes and their reassembly stay the web's.

use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

use super::index::Pots;
use super::storage::slot_for;

pub const PROVIDER: &str = "aregoland-desktop";
pub const CHUNK_SIZE: f64 = 24_000.0;
const INACTIVITY_TIMEOUT_MS: f64 = 30_000.0;
const WRITE_ALLOWANCE_PER_MB_MS: f64 = 2_000.0;

/// `isDesktopCloudRelayMessage`.
pub fn is_message(payload: &Jv) -> bool {
    matches!(payload, Jv::Obj(_)) && payload.get("kind").is_some_and(|k| k.is_str("desktop-cloud-relay")) && matches!(payload.get("requestId"), Some(Jv::Str(_)))
}

/// `desktopRelayPieces`: `(seq, start, end exclusive, last)`.
pub fn pieces(total: f64) -> Vec<(u64, f64, f64, bool)> {
    let mut out = Vec::new();
    let (mut off, mut seq) = (0.0, 0u64);
    while off < total || seq == 0 {
        out.push((seq, off, (off + CHUNK_SIZE).min(total), off + CHUNK_SIZE >= total));
        seq += 1;
        off += CHUNK_SIZE;
    }
    out
}

/// `desktopRelayWriteAllowance`.
pub fn write_allowance(total: f64) -> f64 {
    INACTIVITY_TIMEOUT_MS + (total / 1_000_000.0).ceil() * WRITE_ALLOWANCE_PER_MB_MS
}

/// `desktopRelayOfferHash`.
pub fn offer_hash(sha: Option<&Jv>) -> Option<String> {
    let Some(Jv::Str(s)) = sha else { return None };
    let s = lossy(s);
    (s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then_some(s)
}

/// The folder and its top folder (`folderChainIds`): the provider chain is set
/// at the top folder and inherited; a cycle stops where it closes.
fn chain(pots: &Pots, folder_id: &str) -> Result<Vec<String>, CoreError> {
    let Some(first) = pots.record("folder", Some(&Jv::s(folder_id)))? else { return Ok(vec![folder_id.to_string()]) };
    let id = |r: &Jv| r.get("id").and_then(Jv::as_str).map(lossy).unwrap_or_default();
    let mut current = first;
    let mut seen: Vec<String> = Vec::new();
    while let Some(parent) = current.get("parentFolderId").filter(|p| p.truthy()).cloned() {
        if seen.contains(&id(&current)) {
            break;
        }
        seen.push(id(&current));
        match pots.record("folder", Some(&parent))? {
            Some(p) => current = p,
            None => break,
        }
    }
    let top = id(&current);
    Ok(if top == folder_id { vec![folder_id.to_string()] } else { vec![folder_id.to_string(), top] })
}

/// `desktopSlotConfigs`: the configs of this folder's (then its top
/// folder's) „eigener PC" slots bound to `me`, in the order they are tried.
pub fn slot_configs(cx: &Context, folder_id: &str, me: &str) -> Result<Vec<Jv>, CoreError> {
    let pots = Pots::new(cx);
    let mut out = Vec::new();
    for fid in chain(&pots, folder_id)? {
        let prefix = format!("{fid}:");
        for r in pots.records("providerAccountRef", "filter")? {
            let id = r.get("id").and_then(Jv::as_str).map(lossy).unwrap_or_default();
            if !id.starts_with(&prefix) || !r.get("provider").is_some_and(|p| p.is_str(PROVIDER)) {
                continue;
            }
            let config = match r.get("config") {
                Some(c @ (Jv::Obj(_) | Jv::Arr(_))) => c.clone(),
                _ => Jv::Obj(Jv::obj()),
            };
            if slot_for(Some(&config), me) {
                out.push(config);
            }
        }
    }
    Ok(out)
}
