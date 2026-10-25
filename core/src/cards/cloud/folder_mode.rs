//! The view mode of a cloud folder (card 10.6, 1228a; TS
//! `src/app/lib/cloud-folder-mode.ts`) and the bookmark mode of the open top
//! folder (10.1).
//!
//! Every folder shows in the mode that suits its content:
//!   * `list`          — the file table (default for mixed and document folders)
//!   * `gallery`       — a grid of previews with date clusters
//!   * `video-gallery` — a grid with length overlay and tap-to-play
//!
//! The first opening guesses from the MIME mix (at least 60 % of one kind,
//! else the list); a choice the person made for the folder overrides the
//! guess and stays on this device (`aregoland.cloud.folderMode.v1.<id>`,
//! view state of this device — it does not travel).

use crate::doors::families;
use crate::jsv::jv::{type_error, Jv};
use crate::viewmodel::{Context, CoreError};

use super::index::js_string;

/// At least 60 % of one kind, else the list.
const AUTO_THRESHOLD: f64 = 0.6;

const MODES: [&str; 3] = ["list", "gallery", "video-gallery"];

/// `loadFolderModeOverride`: the stored choice, read with a refused write's
/// shelf (`readLocal`, 2949) — a value the store just refused still counts.
/// Anything but the three modes is no choice.
pub fn load(cx: &Context, folder_id: Option<&Jv>) -> Option<&'static str> {
    let key = families::AREGOLAND_CLOUD_FOLDERMODE_V1_.key(&js_string(folder_id));
    let raw = cx.store.get(&key).ok().flatten()?;
    MODES.into_iter().find(|m| m.as_bytes() == raw.as_slice())
}

/// `saveFolderModeOverride`: store the choice, or drop it (`null`, also when
/// the folder is deleted) to bring the guess back. A refused write is fine:
/// the screen falls back to the guess.
pub fn save(cx: &Context, folder_id: Option<&Jv>, mode: Option<&Jv>) {
    let key = families::AREGOLAND_CLOUD_FOLDERMODE_V1_.key(&js_string(folder_id));
    match mode {
        Some(Jv::Null) => {
            let _ = cx.store.remove(&key);
        }
        // `localStorage.setItem` stores `String(mode)` (even `undefined`).
        other => {
            let _ = cx.store.put(&key, js_string(other).as_bytes());
        }
    }
}

/// `mt.startsWith(prefix)` of `mt = m.toLowerCase()`. Only an ASCII letter
/// lowercases to an ASCII letter alone (`İ` becomes `i` + a combining dot),
/// so comparing the first units ASCII-lowercased is exact.
fn lower_starts_with(s: &[u16], prefix: &str) -> bool {
    s.len() >= prefix.len() && s.iter().zip(prefix.bytes()).all(|(&u, p)| u < 0x80 && (u as u8).to_ascii_lowercase() == p)
}

/// `detectFolderMode`: the guess from the MIME mix.
pub fn detect(mimes: &[Jv]) -> Result<&'static str, CoreError> {
    if mimes.is_empty() {
        return Ok("list");
    }
    let (mut images, mut videos) = (0.0_f64, 0.0_f64);
    for m in mimes {
        // `(m || '').toLowerCase()` — a truthy non-text has no toLowerCase.
        let mt: &[u16] = match m {
            v if !v.truthy() => &[],
            Jv::Str(s) => s,
            _ => return Err(type_error("(m || \"\").toLowerCase is not a function")),
        };
        if lower_starts_with(mt, "image/") {
            images += 1.0;
        } else if lower_starts_with(mt, "video/") {
            videos += 1.0;
        }
    }
    let total = mimes.len() as f64;
    if videos / total >= AUTO_THRESHOLD && videos >= images {
        return Ok("video-gallery");
    }
    if (images + videos) / total >= AUTO_THRESHOLD && images >= videos {
        return Ok("gallery");
    }
    Ok("list")
}

/// `resolveFolderMode`: the choice, else the guess; no folder → the list.
pub fn resolve(cx: &Context, folder_id: Option<&Jv>, mimes: &[Jv]) -> Result<&'static str, CoreError> {
    if !folder_id.is_some_and(Jv::truthy) {
        return Ok("list");
    }
    if let Some(m) = load(cx, folder_id) {
        return Ok(m);
    }
    detect(mimes)
}

/// `topFolderBookmarkMode`: the bookmark mode hangs on the top folder itself,
/// so it is looked up in the TOP-level list — inside the top folder the
/// screen's own list holds its children, where the top folder never appears.
/// The same lookup for every depth below it. No top folder (the cloud root,
/// `null`) → false.
pub fn top_bookmark(tops: &[Jv], top_id: Option<&Jv>) -> Result<bool, CoreError> {
    if matches!(top_id, Some(Jv::Null)) {
        return Ok(false);
    }
    for f in tops {
        let id = f.prop("id")?;
        let hit = match (id, top_id) {
            (None, None) => true,
            (Some(a), Some(b)) => a.strict_eq(b),
            _ => false,
        };
        if hit {
            return Ok(matches!(f.prop("bookmark_mode")?, Some(Jv::Bool(true))));
        }
    }
    Ok(false)
}
