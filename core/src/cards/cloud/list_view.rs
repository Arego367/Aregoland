//! What the open Wolke shows, for the native apps (7282b; card 10 10.5,
//! 10.6): one level of the own cloud as the page draws it — the way to it,
//! its folders, its files after the tag filter and the clean-up filter, the
//! view it opens in and the gallery's date groups. The web's `CloudScreen.tsx`
//! and `CloudFolderGalleryView.tsx` put the same answer together from
//! `indexRules` and `folderMode`; the rules below are theirs, word for word.
//!
//! * **Tags** (1253b): the typed text is split at commas; every term has to
//!   hang at the file, regardless of case. While one is typed the folders are
//!   left out (they carry no tags).
//! * **Clean-up filter** (1226b): only files whose date „may be deleted from"
//!   has come. Nothing is ever deleted by it.
//! * **Size** (2949aa): the index knows the sealed size, a person reads the
//!   plain one. The layout follows from the upload date; a copy from a house
//!   has its own layout.
//! * **Date groups** (10.6): today, yesterday, last week, last month, older —
//!   by the start of the device's day, which only the platform knows
//!   (`today`, ms).
//!
//! * **Tiles** (2949): only a picture up to 8 MB loads in full by itself
//!   (`auto`); `content` names the bytes a tile's picture was made from.
//!
//! The order of the folder names is the platform's collation, as on the web.

use serde_json::{json, Value};

use crate::cards::app::storage_limit::format_bytes;
use crate::formats::cloud_v3;
use crate::jsv::jv::{lossy, Jv};
use crate::transport::sync::json::parse_iso;
use crate::viewmodel::{Context, CoreError};

use super::index::{js_string, Pots};
use super::{folder_mode, index_rules as ir};

const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// First day the app wrote `WCv2` (2026-10-05) and `WCv3` (2026-10-25), UTC.
const WCV2_SINCE_MS: f64 = 1_791_158_400_000.0;
const WCV3_SINCE_MS: f64 = 1_792_886_400_000.0;
/// `WCv1`: magic, IV, wrap length, the wrapped key, the content's IV and tag.
const V1_OVERHEAD: f64 = (4 + 12 + 2 + 48 + 12 + 16) as f64;
/// What `WCv2` adds: a second IV, length and wrap.
const V2_EXTRA: f64 = (12 + 2 + 48) as f64;
/// `PWv1` (a copy from a house): magic, the public key, the IV and the tag.
const HOUSE_OVERHEAD: f64 = (4 + 65 + 12 + 16) as f64;

/// `GALLERY_AUTO_FULL_MAX_BYTES`.
const AUTO_FULL_MAX: f64 = 8.0 * 1024.0 * 1024.0;

/// `galleryAutoLoadsFull`; a size nobody noted counts as small.
pub fn auto_full(mime: &str, sealed: f64) -> bool {
    mime.starts_with("image/") && sealed <= AUTO_FULL_MAX
}

/// The size a person reads for a stored file. Display only.
pub fn plain_size(sealed: f64, uploaded: Option<f64>, from_house: bool) -> f64 {
    let sealed = if sealed.is_finite() { sealed.max(0.0) } else { 0.0 };
    if from_house {
        return (sealed - HOUSE_OVERHEAD).max(0.0);
    }
    match uploaded {
        Some(at) if at >= WCV3_SINCE_MS => cloud_v3::plain_size(sealed as u64) as f64,
        Some(at) if at >= WCV2_SINCE_MS => (sealed - V1_OVERHEAD - V2_EXTRA).max(0.0),
        _ => (sealed - V1_OVERHEAD).max(0.0),
    }
}

/// The terms of the tag field: split at commas, trimmed, lower case.
pub fn terms(typed: &str) -> Vec<String> {
    typed.split(',').map(|t| ir::js_trim(t).to_lowercase()).filter(|t| !t.is_empty()).collect()
}

/// Every term hangs at the file.
pub fn tagged(tags: &[String], terms: &[String]) -> bool {
    terms.iter().all(|want| tags.iter().any(|t| t.to_lowercase() == *want))
}

/// The date group of a moment; `today` = the start of the device's day.
pub fn group(at: f64, today: f64) -> &'static str {
    if at >= today {
        "today"
    } else if at >= today - DAY_MS {
        "yesterday"
    } else if at >= today - 7.0 * DAY_MS {
        "last7"
    } else if at >= today - 30.0 * DAY_MS {
        "last30"
    } else {
        "older"
    }
}

fn text(r: &Jv, k: &str) -> Option<String> {
    match r.get(k) {
        Some(Jv::Str(s)) => Some(lossy(s)).filter(|s| !s.is_empty()),
        _ => None,
    }
}

/// A stamp as ms: a positive number, or an ISO text of older records.
fn ms(r: &Jv, k: &str) -> Option<f64> {
    match r.get(k) {
        Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => Some(*n),
        Some(Jv::Str(s)) => parse_iso(&lossy(s)).map(|m| m as f64),
        _ => None,
    }
}

fn number(r: &Jv, k: &str) -> f64 {
    match r.get(k) {
        Some(Jv::Num(n)) => *n,
        _ => 0.0,
    }
}

/// What the page asks for. `folder` = the open one, `None` at the top level.
pub struct Ask<'a> {
    pub folder: Option<&'a str>,
    pub tags: &'a str,
    pub ready: bool,
    pub now: f64,
    pub today: f64,
}

/// `null` = the folder is not there (any more).
pub fn view(cx: &Context, ask: &Ask) -> Result<Value, CoreError> {
    let pots = Pots::new(cx);
    let all = pots.records("folder", "filter")?;
    let tree = ir::effective_parents(&all);
    let name_of = |id: &str| all.iter().find(|r| js_string(r.get("id")) == id).and_then(|r| text(r, "name")).unwrap_or_default();

    let mut path = Vec::new();
    if let Some(open) = ask.folder {
        if !tree.has(open) {
            return Ok(Value::Null);
        }
        // The parents are free of cycles (`effective_parents`), so this ends.
        let mut at = Some(open);
        while let Some(id) = at {
            path.push(json!({ "id": id, "name": name_of(id) }));
            at = tree.parent(id);
        }
        path.reverse();
    }

    let terms = terms(ask.tags);
    let folders: Vec<Value> = if terms.is_empty() {
        ir::children(cx, ask.folder)?.iter().map(|r| json!({ "id": js_string(r.get("id")), "name": text(r, "name").unwrap_or_default() })).collect()
    } else {
        Vec::new()
    };

    let held = match ask.folder {
        Some(open) => ir::files(&pots, open, None)?,
        None => Vec::new(),
    };
    let tag_map = ir::tag_map(&pots)?;
    let mut files = Vec::new();
    // Bookmarks have no bytes of ours: they neither count for the view nor stand in the gallery.
    let mut mimes = Vec::new();
    for r in &held {
        let id = js_string(r.get("id"));
        let mime = text(r, "mimeType").unwrap_or_default();
        let link = text(r, "externalUrl").is_some();
        if !link {
            mimes.push(Jv::s(&mime));
        }
        let tags = tag_map.iter().find(|(f, _)| *f == id).map(|(_, t)| t.clone()).unwrap_or_default();
        let may = text(r, "deletableAfter").and_then(|d| parse_iso(&d).map(|m| m as f64));
        let ready = may.is_some_and(|m| m <= ask.now);
        if (ask.ready && !ready) || !tagged(&tags, &terms) {
            continue;
        }
        let created = ms(r, "createdAt");
        let house = text(r, "sourceSpaceId");
        files.push(json!({
            "id": id,
            "name": text(r, "name").unwrap_or_default(),
            "mime": if mime.is_empty() { "application/octet-stream" } else { mime.as_str() },
            "size": format_bytes(plain_size(number(r, "sizeBytes"), created, house.is_some())),
            "auto": auto_full(&mime, number(r, "sizeBytes")),
            "content": text(r, "storageKey"),
            "created": created,
            "group": group(created.unwrap_or(0.0), ask.today),
            "link": link,
            "house": house.map(|h| text(r, "sourceSpaceName").unwrap_or(h)),
            "received": ms(r, "receivedAt").or(created),
            "deletable": may,
            "ready": ready,
            "tags": tags,
        }));
    }
    let open = ask.folder.map(Jv::s);
    Ok(json!({
        "path": path,
        "folders": folders,
        "files": files,
        "any": !held.is_empty(),
        "mode": folder_mode::resolve(cx, open.as_ref(), &mimes)?,
    }))
}
