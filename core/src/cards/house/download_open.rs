//! House cloud, slice f (card 6 6.141 part 8f, 4015f): opening a bound entry —
//! the decisions of `space-download-open.ts` (1081b, 1215b/c/n).
//!
//! The ONE way to the plain bytes of a bound entry; they come to be only in
//! memory, as a short-lived object address for our own `<img>`/`<video>`/
//! `<audio>`/text view. The web keeps the IndexedDB, the network, the AES, the
//! hashing and the object addresses; this answers what the flow decides:
//!
//! * **How it is shown** (`viewerShapeFor`): SVG as text (an object address is
//!   same-origin and an SVG may carry script), PDF and anything unknown not
//!   at all — never handed on to another app (S16).
//! * **The gate** (`openGate`): not bound → no; locked → nothing (S16).
//! * **The way** (`openRoute`): no entitlement for the record's key
//!   generation → stop (and ask the house anew); a chunked entry where a
//!   service worker answers ranges → the stream; else the blob way.
//! * **What this device carries on the blob way** (`blobViewLimitBytes`,
//!   `openBlobFits`): half the device memory the browser reports, less the
//!   measured 300 MiB peak; 1 GiB where it reports none; never above the
//!   browser's 2 GiB wall, never below 0 — said BEFORE the attempt (P14).
//! * **The chunk reader** (`openReader`, `openVerifyDue`): everything here,
//!   cleared by the system (it lay here, nothing is left), unfinished again;
//!   the whole hash only once, when every piece lies here.
//! * **What is told** (`openStoreIssue`, `openUnreachable`, `openFailDrops`,
//!   `openMime`): why a content could not stay, "cleared" rather than
//!   "unreachable", wrong bytes drop what was stored but a broken connection
//!   keeps it for going on.

use super::js;
use super::roles::{Run, S};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 13] = [
    "viewerShapeFor", "blobViewLimitBytes", "openGate", "openRoute", "openBlobFits", "openReader", "openVerifyDue", "openStoreIssue", "openUnreachable", "openMime",
    // 5201i: a cached copy that does not open, the whole file's hash, a failed gathering.
    "openCachedFailed", "openWhole", "openGatherFailed",
];

/// The measured wall of a blob: from here it cannot be read, not even a slice.
pub const BLOB_VIEW_MAX_BYTES: f64 = 2.0 * 1024.0 * 1024.0 * 1024.0;
/// The blob way's peak lies about this much above the file (1215d).
const BLOB_PEAK_OVERHEAD_BYTES: f64 = 300.0 * 1024.0 * 1024.0;
/// The share of the device memory the renderer gets.
const RENDERER_MEMORY_SHARE: f64 = 0.5;
/// Where the device does not say (Firefox, Safari).
const BLOB_VIEW_UNKNOWN_MAX_BYTES: f64 = 1024.0 * 1024.0 * 1024.0;

/// `viewerShapeFor(mimeType)`.
fn shape(mime: Option<&Jv>) -> S<&'static str> {
    let text: U16 = if !jsx::truthy(mime) {
        U16::new()
    } else {
        match mime {
            Some(Jv::Str(t)) => jsx::to_lower(t),
            // `(mimeType || '').toLowerCase` of what is no text
            _ => return Err(pjs::type_err().into()),
        }
    };
    let head = text.split(|u| *u == u16::from(b';')).next().unwrap_or(&[]);
    let m = crate::jsv::jv::lossy(jsx::trim(head));
    Ok(if m == "image/svg+xml" {
        "text"
    } else if m.starts_with("image/") {
        "image"
    } else if m.starts_with("video/") {
        "video"
    } else if m.starts_with("audio/") {
        "audio"
    } else if m.starts_with("text/") || m == "application/json" || m == "application/xml" {
        "text"
    } else {
        "none"
    })
}

/// `blobViewLimitBytes()` with `navigator.deviceMemory` handed in.
fn blob_limit(memory: Option<&Jv>) -> f64 {
    let from_device = match memory {
        Some(Jv::Num(gib)) if *gib > 0.0 => (gib * 1024.0 * 1024.0 * 1024.0 * RENDERER_MEMORY_SHARE).floor() - BLOB_PEAK_OVERHEAD_BYTES,
        _ => BLOB_VIEW_UNKNOWN_MAX_BYTES,
    };
    // `Math.max(0, Math.min(MAX, fromDevice))`
    0f64.max(BLOB_VIEW_MAX_BYTES.min(from_device))
}

fn obj(members: &[(&str, Option<Jv>)]) -> Jv {
    let mut o = Lit::new();
    for (k, v) in members {
        o.set(k, v.clone());
    }
    o.done()
}

pub(super) fn run(_r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let yes = |v: &Option<Jv>| jsx::truthy(v.as_ref());
    Ok(Some(match op {
        "viewerShapeFor" => Jv::s(shape(a("mimeType")?.as_ref())?),
        "blobViewLimitBytes" => Jv::Num(blob_limit(a("deviceMemory")?.as_ref())),
        // `entry.access !== 'bound'` → no; `isAppLockedNow()` → nothing.
        "openGate" => {
            let (access, locked) = (a("access")?, a("locked")?);
            if !matches!(access.as_ref(), Some(Jv::Str(t)) if *t == u16s("bound")) {
                Jv::s("not_bound")
            } else if yes(&locked) {
                Jv::s("locked")
            } else {
                Jv::Null
            }
        }
        // after the key: none → stop; a plan and a range server → the stream.
        "openRoute" => {
            let (key, plan, streaming) = (a("hasKey")?, a("planned")?, a("streaming")?);
            Jv::s(if !yes(&key) {
                "no_entitlement"
            } else if yes(&plan) && yes(&streaming) {
                "stream"
            } else {
                "blob"
            })
        }
        // `entry.sizeBytes > blobViewLimitBytes()`
        "openBlobFits" => {
            let (size, memory) = (a("sizeBytes")?, a("deviceMemory")?);
            let limit = blob_limit(memory.as_ref());
            obj(&[("limitBytes", Some(Jv::Num(limit))), ("tooLarge", Some(Jv::Bool(jsx::gt(size.as_ref(), Some(&Jv::Num(limit))))))])
        }
        // the chunk reader's start: what lies here, and what that means.
        "openReader" => {
            let (count, have, kept) = (a("chunkCount")?, a("have")?, a("keptBefore")?);
            // `have.size >= plan.chunkCount` (NaN never reaches)
            let had = pjs::number(have.as_ref()) >= pjs::number(count.as_ref());
            let none = jsx::same(have.as_ref(), Some(&Jv::Num(0.0)));
            obj(&[
                ("hadEverything", Some(Jv::Bool(had))),
                ("wasEvicted", Some(Jv::Bool(none && yes(&kept)))),
                ("markPending", Some(Jv::Bool(!had))),
            ])
        }
        // `maybeVerifyWhole`: once, in the background, when every piece lies here.
        "openVerifyDue" => {
            let (auto, verifying, verified, have, count) = (a("autoVerify")?, a("verifying")?, a("alreadyVerified")?, a("have")?, a("chunkCount")?);
            Jv::Bool(yes(&auto) && !yes(&verifying) && !yes(&verified) && !jsx::lt(have.as_ref(), count.as_ref()))
        }
        // `reportStoreIssue`: a full store names its reason and bound, anything else is `error`.
        "openStoreIssue" => {
            let (space, entry, full, reason, capacity) = (a("spaceId")?, a("entryId")?, a("full")?, a("reason")?, a("capacityBytes")?);
            let full = yes(&full);
            obj(&[
                ("spaceId", space),
                ("entryId", entry),
                ("reason", if full { reason } else { Some(Jv::s("error")) }),
                ("capacityBytes", if full { capacity } else { None }),
            ])
        }
        // `!stored && wasKeptOnDevice(…)` — cleared by the system, not "never here";
        // and when reading pieces failed: unreachable keeps what lies here.
        "openUnreachable" => {
            let (stored, kept) = (a("stored")?, a("kept")?);
            obj(&[("wasEvicted", Some(Jv::Bool(!yes(&stored) && yes(&kept))))])
        }
        // The copy on this device does not open though its key generation and hash fit the record:
        // it is broken — dropped and fetched from the house again.
        "openCachedFailed" => obj(&[("drop", Some(Jv::Bool(true))), ("fetch", Some(Jv::Bool(true)))]),
        // All pieces here: only the SHA-256 over the whole says they are the promised file. On a
        // mismatch everything goes; the reader that gathers for the viewer also fails.
        "openWhole" => {
            let (h, want, gather) = (a("hash")?, a("contentHash")?, a("gather")?);
            let ok = super::sync::members::same(h.as_ref(), want.as_ref());
            obj(&[
                ("finish", Some(Jv::Bool(ok))),
                ("drop", Some(Jv::Bool(!ok))),
                ("error", Some(if !ok && yes(&gather) { Jv::s("space_download_hash_mismatch") } else { Jv::Null })),
            ])
        }
        // Reading the pieces failed: wrong bytes drop what lies here; an abort (no bridge, no
        // network) keeps it — the next open goes on from there.
        "openGatherFailed" => {
            let unreachable = a("unreachable")?;
            Jv::Bool(!yes(&unreachable))
        }
        "openMime" => {
            let mime = a("mimeType")?;
            if yes(&mime) { mime.unwrap() } else { Jv::s("application/octet-stream") }
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn svg_is_text_and_pdf_is_nothing() {
        assert_eq!(shape(Some(&Jv::s(" Image/SVG+XML; x"))).ok(), Some("text"));
        assert_eq!(shape(Some(&Jv::s("application/pdf"))).ok(), Some("none"));
        assert_eq!(shape(None).ok(), Some("none"));
        assert!(shape(Some(&Jv::Num(5.0))).is_err());
    }

    #[test]
    fn the_limit_never_passes_the_wall() {
        assert_eq!(blob_limit(Some(&Jv::Num(64.0))), BLOB_VIEW_MAX_BYTES);
        assert_eq!(blob_limit(Some(&Jv::Num(0.25))), 0.0);
        assert_eq!(blob_limit(None), BLOB_VIEW_UNKNOWN_MAX_BYTES);
        assert_eq!(blob_limit(Some(&Jv::Num(f64::MAX))), BLOB_VIEW_MAX_BYTES);
    }
}
