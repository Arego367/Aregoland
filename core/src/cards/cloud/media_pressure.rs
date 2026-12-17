//! The preview reduction and the storage-pressure plan (5988b; TS
//! `src/app/lib/media-pressure-rules.ts` behind `media-mirror-reduce.ts`,
//! 851ag/851s/851al/870p/940/2941h/2949s; card 10 10.45). How much has to go
//! and the coldest-first order were already `offload.rs` (3835ak); this part
//! holds what the web decided by itself until 5988b:
//!
//! * **the chat origins** a reduction walks and their cloud categories
//!   (`direct` → `chatMedia`, `space` → `spaceChatMedia`);
//! * **the preview device** (851ag, 940): it reduces only with the user's
//!   leave, and only when the device list loaded, names this device and says
//!   `mirror` — when in doubt it keeps;
//! * **what may be reduced** — never the only copy: a chat medium only as a
//!   photo with its own cloud copy; a diary photo with its own cloud copy
//!   (under pressure only what the diary marks a photo); a Nest object only
//!   under pressure, held here and worth a preview; a source without own
//!   cloud copies is not listed at all;
//! * **the cache eviction** (851al, 2949s): coldest first until enough is
//!   free, only what the cloud confirms holding, and only for a known device;
//! * **the pressure plan** (851s, 870p, 940): only with a set limit; after a
//!   fresh estimate only when near it; first the cache, then the parts of
//!   started transfers, then — only with leave — the coldest originals until
//!   enough is free; without leave the notice instead;
//! * **the notice** (940, 2941h): a full device is told unless the app may
//!   clean up itself with the cloud on.
//!
//! Numbers compare as JavaScript's do (`NaN` never ≤ 0).

use super::offload::pressure_to_free;

/// The chat origins and their cloud categories.
pub const ORIGINS: [(&str, &str); 2] = [("direct", "chatMedia"), ("space", "spaceChatMedia")];

/// 940: without leave nothing is reduced on a preview device.
pub fn mirror_start(allowed: bool) -> bool {
    allowed
}

/// A preview device is confirmed only by a loaded list that names it as `mirror`.
pub fn mirror_device(identity: bool, listed: bool, found: bool, mode: Option<&str>) -> bool {
    identity && listed && found && mode == Some("mirror")
}

/// A source is listed only when the cloud holds own copies of it.
pub fn source_wanted(own: f64) -> bool {
    own != 0.0
}

/// The facts about one held medium.
pub struct Held<'a> {
    pub kind: Option<&'a str>,
    pub own: bool,
    pub photo: bool,
    pub local: bool,
    pub preview: bool,
}

/// May this medium be reduced on `way` (`mirror`/`pressure`) from `from` (`chat`/`diary`/`nest`)?
pub fn reduce_pick(way: &str, from: &str, h: &Held) -> bool {
    match from {
        "chat" => h.kind == Some("photo") && h.own,
        "diary" => (way != "pressure" || h.photo) && h.own,
        _ => way == "pressure" && h.local && h.preview,
    }
}

/// The cache eviction's move for one entry: `stop`, `skip`, `check` (ask the cloud) or `drop`.
pub fn cache_step(to_free: f64, freed: f64, owner: bool, confirmed: Option<bool>) -> &'static str {
    if freed >= to_free {
        return "stop";
    }
    if !owner {
        return "skip";
    }
    match confirmed {
        None => "check",
        Some(false) => "skip",
        Some(true) => "drop",
    }
}

/// The facts the pressure plan is asked with.
pub struct Facts {
    pub limit_set: bool,
    pub near: bool,
    pub limit: Option<f64>,
    pub usage: Option<f64>,
    pub to_free: f64,
    pub freed: f64,
    pub allowed: bool,
}

/// The pressure plan's next move from `at`, and what is still to free (`None`: not said).
pub fn pressure_next(at: &str, f: &Facts) -> (&'static str, Option<f64>) {
    match at {
        "start" => (if f.limit_set { "estimate" } else { "stop" }, None),
        "estimated" => {
            let (Some(limit), Some(usage)) = (f.limit, f.usage) else { return ("stop", None) };
            if !f.near {
                return ("stop", None);
            }
            let t = pressure_to_free(usage, limit);
            (if t <= 0.0 { "stop" } else { "cache" }, Some(t))
        }
        _ => {
            let t = f.to_free - f.freed;
            if t <= 0.0 {
                return ("stop", Some(t));
            }
            let then = match at {
                "cache" => "parts",
                "parts" if f.allowed => "reduce",
                "parts" => "notice",
                _ => "next",
            };
            (then, Some(t))
        }
    }
}

/// 940/2941h: is a full device told?
pub fn notice_gate(cloud_off: bool, allowed: bool) -> bool {
    cloud_off || !allowed
}
