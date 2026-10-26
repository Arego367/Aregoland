//! Offload and previews (3835ak; TS `cloud-offload.ts`, `cloud-preview-store.ts`,
//! `cloud-preview.ts`, `media-mirror-reduce.ts`; card 10 10.45).
//!
//! * **A folder's offload filter** (577d): three kinds (photos, videos,
//!   documents — by the file's content type, as the cloud statistics count
//!   them) and own extensions (lower case, without a dot). A file is offloaded
//!   when its kind is chosen or its extension listed; an empty filter
//!   offloads nothing. Read forgivingly from any stored shape.
//! * **The clean-up plan** of a device: held here and in the cloud → may be
//!   freed; held here only → upload first; not held here → nothing to do. The
//!   loop itself (existence, fingerprint, the keys that hold now) stays the
//!   web's — every step of it asks the provider or the cache. Nothing is
//!   freed automatically, and nothing hard-deleted.
//! * **A stored preview** is this reader's only when it is its own, and only
//!   while it was made from the content the reader asks about (2949): made
//!   from other content it is stale and goes.
//! * **A preview companion**, once opened, is used only as a data URL.
//! * **Under storage pressure** (851s): what has to go to come under 80 % of
//!   the set limit, and the candidates coldest first.

use crate::formats::cloud::parse_iso_ms;
use crate::jsv::jv::{lossy, Jv};

const KINDS: [&str; 3] = ["photos", "videos", "documents"];
const PRESSURE_TARGET_RATIO: f64 = 0.8;

/// JavaScript's `String.prototype.trim` white space.
fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// `normalizeExtension`: trimmed, lower case, leading dots off.
pub fn normalize_extension(raw: &str) -> String {
    raw.trim_matches(js_space).to_lowercase().trim_start_matches('.').to_string()
}

/// `extensionOf`: after the last dot, lower case; none for a leading or
/// trailing dot or no dot.
pub fn extension_of(name: &str) -> String {
    let units: Vec<u16> = name.encode_utf16().collect();
    match units.iter().rposition(|u| *u == b'.' as u16) {
        Some(dot) if dot > 0 && dot != units.len() - 1 => lossy(&units[dot + 1..]).to_lowercase(),
        _ => String::new(),
    }
}

/// A folder's offload filter.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Filter {
    pub kinds: Vec<&'static str>,
    pub extensions: Vec<String>,
}

impl Filter {
    pub fn is_empty(&self) -> bool {
        self.kinds.is_empty() && self.extensions.is_empty()
    }

    pub fn to_jv(&self) -> Jv {
        let mut o = Jv::obj();
        o.set("kinds", Jv::Arr(self.kinds.iter().map(|k| Jv::s(k)).collect()));
        o.set("extensions", Jv::Arr(self.extensions.iter().map(|e| Jv::s(e)).collect()));
        Jv::Obj(o)
    }
}

/// `normalizeOffloadFilter`: known kinds and non-empty extensions, each once.
pub fn normalize_filter(raw: Option<&Jv>) -> Filter {
    let Some(Jv::Obj(_)) = raw else { return Filter::default() };
    let raw = raw.unwrap();
    let mut f = Filter::default();
    if let Some(Jv::Arr(kinds)) = raw.get("kinds") {
        for k in kinds {
            if let Some(kind) = KINDS.iter().find(|n| k.is_str(n)) {
                if !f.kinds.contains(kind) {
                    f.kinds.push(kind);
                }
            }
        }
    }
    if let Some(Jv::Arr(exts)) = raw.get("extensions") {
        for e in exts {
            let ext = match e {
                Jv::Str(s) => normalize_extension(&lossy(s)),
                _ => String::new(),
            };
            if !ext.is_empty() && !f.extensions.contains(&ext) {
                f.extensions.push(ext);
            }
        }
    }
    f
}

/// `areaForMime`: the kind of a content type.
pub fn kind_of_mime(mime: &str) -> &'static str {
    let mime = mime.to_lowercase();
    if mime.starts_with("image/") {
        "photos"
    } else if mime.starts_with("video/") {
        "videos"
    } else {
        "documents"
    }
}

/// `fileMatchesOffloadFilter`.
pub fn matches(filter: &Filter, name: &str, mime: &str) -> bool {
    if filter.kinds.contains(&kind_of_mime(mime)) {
        return true;
    }
    let ext = extension_of(name);
    !ext.is_empty() && filter.extensions.contains(&ext)
}

/// One file of the plan: held here, in the cloud, its size.
pub struct Held {
    pub cached_locally: bool,
    pub in_cloud: bool,
    pub size: f64,
}

/// `planOffloadCleanup`: the entries' places per class, and the bytes
/// (`size || 0` — an unknown size counts nothing).
pub struct Plan {
    pub cleanable: Vec<usize>,
    pub needs_upload: Vec<usize>,
    pub already_clean: Vec<usize>,
    pub cleanable_bytes: f64,
    pub needs_upload_bytes: f64,
}

pub fn plan(entries: &[Held]) -> Plan {
    let mut p = Plan { cleanable: Vec::new(), needs_upload: Vec::new(), already_clean: Vec::new(), cleanable_bytes: 0.0, needs_upload_bytes: 0.0 };
    let bytes = |s: f64| if s.is_nan() { 0.0 } else { s };
    for (i, e) in entries.iter().enumerate() {
        if !e.cached_locally {
            // No copy on this device — nothing to clean here.
            if e.in_cloud {
                p.already_clean.push(i);
            }
            continue;
        }
        if e.in_cloud {
            p.cleanable.push(i);
            p.cleanable_bytes += bytes(e.size);
        } else {
            p.needs_upload.push(i);
            p.needs_upload_bytes += bytes(e.size);
        }
    }
    p
}

/// `previewEntryState`: `none`, `stale` or `take`.
pub fn preview_entry(entry: Option<&Jv>, owner: &str, content_key: Option<&str>) -> &'static str {
    let Some(e @ Jv::Obj(_)) = entry else { return "none" };
    if !e.get("ownerDeviceId").is_some_and(|o| o.is_str(owner)) {
        return "none";
    }
    let stored = e.get("contentKey").filter(|k| k.truthy());
    match (content_key.filter(|k| !k.is_empty()), stored) {
        (Some(want), Some(have)) if !have.is_str(want) => "stale",
        _ => "take",
    }
}

/// `isPreviewDataUrl`.
pub fn is_data_url(text: &str) -> bool {
    text.starts_with("data:")
}

/// `pressureToFree`.
pub fn pressure_to_free(usage: f64, limit: f64) -> f64 {
    usage - limit * PRESSURE_TARGET_RATIO
}

/// `coldestFirst`: the places of `stamps` oldest first (an unreadable time
/// counts as 0); ties keep their order.
pub fn coldest_order(stamps: &[String]) -> Vec<usize> {
    let ms = |s: &str| parse_iso_ms(s).unwrap_or(0);
    let mut order: Vec<usize> = (0..stamps.len()).collect();
    order.sort_by_key(|&i| ms(&stamps[i]));
    order
}
