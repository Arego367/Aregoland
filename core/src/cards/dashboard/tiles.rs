//! The module tiles of the start page, per device (card 3 3.3 „Tile
//! configuration", 0.1.22), moved into the core from
//! `src/app/lib/dashboard-tiles.ts` and the two validation tables of
//! `src/app/lib/tile-personalization.ts` (3642q). The web's files are
//! adapters over this since; their comments keep the reasons for what stays
//! there, this file keeps the rules.
//!
//! What stays on the web: the tile images (IndexedDB, decoding and scaling
//! in the browser), the icon components and tone classes, the two change
//! events (fired by the adapter after a write), the storage listeners, and
//! the storage probe before the orphan sweep (a browser call that throws
//! while the storage is locked).
//!
//! Which tile is SHOWN is card 0's gate (`isTileShown`); this part keeps the
//! person's list, hidden tiles included, so a tile keeps its place when the
//! level rises later.

use serde_json::{json, Value};

use super::jsval::{self, obj, J};
use crate::jsv::wire::Members;
use super::{device, drop_local, read_local, write_local};
use crate::doors::{families, LocalKey};
use crate::viewmodel::{Context, CoreError};

/// The tiles in their standard order.
pub const DEFAULT_ORDER: [&str; 11] = [
    "menschen", "calendar",
    // Kochen stands beside Alltag, whose meals it plans (0.1.106).
    "cooking", "kreis", "community", "world", "discover", "money", "cloud",
    // 749: the diary lies LAST by default (Aras) — anyone can move it forward
    // in the start-page settings. Only the default place; a stored order of a
    // person stays untouched.
    "diary",
    // 597: the vault — the tenth tile (Aras, F1 in 597l: a tile of its own,
    // because 2FA codes are needed several times a day). Appended like the diary.
    "passwords",
];

/// Longest own tile name (the input caps at the same length).
pub const LABEL_MAX: usize = 24;

/// The 8 palette tones of theme.css (0.1.4): same lightness, only the hue.
pub const TONES: [&str; 8] = ["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];

/// The curated icon set's keys (the key is stored; the web maps it to an icon).
pub const ICONS: [&str; 28] = [
    "users", "usersRound", "calendar", "layoutGrid", "heartHandshake", "globe", "euro", "cloud", "home", "star", "heart",
    "bell", "camera", "music", "gamepad", "book", "message", "phone", "image", "map", "shoppingBag", "gift", "sun",
    "moon", "smile", "compass", "palette", "rocket",
];

/// The names JavaScript's `in` finds on every plain object through its
/// prototype. `isTileIconKey` asks `v in TILE_ICON_SET`, so these pass too —
/// kept as the web did it (3642q finding: a stored icon „toString" survives
/// the loader).
const OBJECT_PROTOTYPE: [&str; 12] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

#[derive(Debug, Clone)]
pub enum TilesAction {
    /// `saveDashboardTilePrefs(prefs)` — the caller's list as its JSON text.
    Save { device: Option<String>, prefs: String },
    /// `resetDashboardTilePrefs()`.
    Reset { device: Option<String> },
    /// `saveDashboardColumns(cols)`.
    SaveColumns { device: Option<String>, cols: Value },
}

#[derive(Debug, Clone)]
pub enum TilesQuery {
    /// `loadDashboardTilePrefs()` — as JSON text (the members in the loader's order).
    Prefs { device: Option<String> },
    /// `loadDashboardColumns()`.
    Columns { device: Option<String> },
    /// `normalizeTileLabel(label)` — the label as JSON text (absent is
    /// `undefined`); the answer is JSON text or `null`.
    Label { label: Option<String> },
    /// `isDashboardStorageKey(key)`.
    StorageKey { key: Option<String> },
    /// `isIconTone(v)` — `v` as JSON text (absent is `undefined`).
    Tone { v: Option<String> },
    /// `isTileIconKey(v)`.
    Icon { v: Option<String> },
    /// The orphan sweep's decision (`pruneOrphanTileImages`): `null` = touch
    /// nothing, else the tiles whose image stays.
    ImageKeep { device: Option<String> },
    /// The tables: default order, label limit, tones, icon keys.
    Tables {},
}

impl TilesAction {
    pub(super) fn read(v: Value) -> Result<TilesAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "tiles action")?;
        let a = match op.as_str() {
            "save" => TilesAction::Save { device: m.opt_string("device")?, prefs: m.string("prefs")? },
            "reset" => TilesAction::Reset { device: m.opt_string("device")? },
            "saveColumns" => TilesAction::SaveColumns { device: m.opt_string("device")?, cols: m.value("cols").unwrap_or(Value::Null) },
            other => return Err(format!("tiles action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl TilesQuery {
    pub(super) fn read(v: Value) -> Result<TilesQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "tiles query")?;
        let a = match q.as_str() {
            "prefs" => TilesQuery::Prefs { device: m.opt_string("device")? },
            "columns" => TilesQuery::Columns { device: m.opt_string("device")? },
            "label" => TilesQuery::Label { label: m.opt_string("label")? },
            "storageKey" => TilesQuery::StorageKey { key: m.opt_string("key")? },
            "tone" => TilesQuery::Tone { v: m.opt_string("v")? },
            "icon" => TilesQuery::Icon { v: m.opt_string("v")? },
            "imageKeep" => TilesQuery::ImageKeep { device: m.opt_string("device")? },
            "tables" => TilesQuery::Tables {},
            other => return Err(format!("tiles query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

fn tiles_key(d: Option<String>) -> Option<LocalKey> {
    device(d).map(|d| families::AREGOLAND_DASHBOARD_TILES_V1_.key(&d))
}

fn columns_key(d: Option<String>) -> Option<LocalKey> {
    device(d).map(|d| families::AREGOLAND_DASHBOARD_COLUMNS_V1_.key(&d))
}

/// `normalizeTileLabel`: trimmed, at most [`LABEL_MAX`] code units, trimmed
/// again, and nothing when nothing is left (then the default name shows). The
/// same rule on save and on load, so a whitespace-only or overlong name looks
/// the same in this session as after a restart (2942k).
pub(crate) fn normalize_label(label: Option<&J>) -> Option<Vec<u16>> {
    let u = label?.units()?;
    let t = jsval::trim_units(jsval::head_units(jsval::trim_units(u), LABEL_MAX));
    (!t.is_empty()).then(|| t.to_vec())
}

/// `isIconTone`.
pub(crate) fn is_tone(v: Option<&J>) -> bool {
    v.is_some_and(|j| TONES.iter().any(|t| j.is_str(t)))
}

/// `isTileIconKey`: `typeof v === "string" && v in TILE_ICON_SET`.
pub(crate) fn is_icon(v: Option<&J>) -> bool {
    v.is_some_and(|j| j.units().is_some() && (ICONS.iter().any(|k| j.is_str(k)) || OBJECT_PROTOTYPE.iter().any(|k| j.is_str(k))))
}

fn defaults() -> Vec<J> {
    DEFAULT_ORDER.iter().map(|id| obj(vec![("id", jsval::s(id)), ("visible", J::Bool(true))])).collect()
}

/// `loadDashboardTilePrefs`: the stored list read through the shelf, only
/// known tiles once each with valid personalisation; anything unreadable is
/// the default list.
pub(crate) fn load(cx: &Context, d: Option<String>) -> Vec<J> {
    let Some(key) = tiles_key(d) else { return defaults() };
    let Some(raw) = read_local(cx, &key).filter(|r| !r.is_empty()) else { return defaults() };
    let Some(J::Arr(parsed)) = jsval::parse(&raw) else { return defaults() };
    let mut result: Vec<(usize, J)> = Vec::new();
    let mut seen = [false; DEFAULT_ORDER.len()];
    for entry in &parsed {
        if !matches!(entry, J::Obj(_) | J::Arr(_)) {
            continue;
        }
        let Some(idx) = entry.member("id").and_then(|id| DEFAULT_ORDER.iter().position(|t| id.is_str(t))) else { continue };
        if seen[idx] {
            continue;
        }
        seen[idx] = true;
        let mut pref = vec![("id", jsval::s(DEFAULT_ORDER[idx])), ("visible", J::Bool(!matches!(entry.member("visible"), Some(J::Bool(false)))))];
        // 725: personalisation taken over (only valid values).
        if let Some(label) = normalize_label(entry.member("customLabel")) {
            pref.push(("customLabel", J::Str(label)));
        }
        if is_tone(entry.member("customTone")) {
            pref.push(("customTone", entry.member("customTone").cloned().unwrap_or(J::Null)));
        }
        if is_icon(entry.member("customIcon")) {
            pref.push(("customIcon", entry.member("customIcon").cloned().unwrap_or(J::Null)));
        }
        if matches!(entry.member("hasImage"), Some(J::Bool(true))) {
            pref.push(("hasImage", J::Bool(true)));
        }
        result.push((idx, obj(pref)));
    }
    // 609: tiles added since the list was stored go to their STANDARD place
    // (Kreis right after Alltag), not to the end — also in a stored order. The
    // anchor is the last standard predecessor already in the list.
    for (default_idx, id) in DEFAULT_ORDER.iter().enumerate() {
        if seen[default_idx] {
            continue;
        }
        seen[default_idx] = true;
        let mut insert_at = 0;
        for (i, (pos, _)) in result.iter().enumerate() {
            if *pos < default_idx {
                insert_at = i + 1;
            }
        }
        result.insert(insert_at, (default_idx, obj(vec![("id", jsval::s(id)), ("visible", J::Bool(true))])));
    }
    result.into_iter().map(|(_, p)| p).collect()
}

fn columns(cx: &Context, d: Option<String>) -> i64 {
    match columns_key(d) {
        Some(key) if read_local(cx, &key).as_deref() == Some("3") => 3,
        _ => 2,
    }
}

pub fn query(cx: &Context, q: TilesQuery) -> Result<Value, CoreError> {
    let text_arg = |t: Option<String>| -> Result<Option<J>, CoreError> {
        match t {
            None => Ok(None),
            Some(t) => jsval::parse(&t).map(Some).ok_or_else(|| CoreError::Format("tiles: argument is no JSON".into())),
        }
    };
    Ok(match q {
        TilesQuery::Prefs { device } => json!(jsval::stringify(&J::Arr(load(cx, device)))),
        TilesQuery::Columns { device } => json!(columns(cx, device)),
        TilesQuery::Label { label } => match normalize_label(text_arg(label)?.as_ref()) {
            Some(l) => json!(jsval::stringify(&J::Str(l))),
            None => Value::Null,
        },
        TilesQuery::StorageKey { key } => json!(match key {
            None => true,
            Some(k) => k.starts_with(families::AREGOLAND_DASHBOARD_TILES_V1_.prefix()) || k.starts_with(families::AREGOLAND_DASHBOARD_COLUMNS_V1_.prefix()),
        }),
        TilesQuery::Tone { v } => json!(is_tone(text_arg(v)?.as_ref())),
        TilesQuery::Icon { v } => json!(is_icon(text_arg(v)?.as_ref())),
        TilesQuery::ImageKeep { device } => {
            let Some(key) = tiles_key(device.clone()) else { return Ok(Value::Null) };
            // Neither when the prefs cannot be read in full (not a JSON
            // list): the defaults name no image, and every image would count
            // as an orphan (2942k).
            if let Some(raw) = read_local(cx, &key).filter(|r| !r.is_empty()) {
                if !matches!(jsval::parse(&raw), Some(J::Arr(_))) {
                    return Ok(Value::Null);
                }
            }
            json!(load(cx, device)
                .iter()
                .filter(|p| matches!(p.member("hasImage"), Some(J::Bool(true))))
                .filter_map(|p| p.member("id").and_then(J::lossy))
                .collect::<Vec<_>>())
        }
        TilesQuery::Tables {} => json!({
            "defaultOrder": DEFAULT_ORDER,
            "labelMax": LABEL_MAX,
            "tones": TONES,
            "icons": ICONS,
        }),
    })
}

/// The actions answer whether the device had a key — then the web fires its
/// change event (as it did after a write that did not throw).
pub fn act(cx: &Context, a: TilesAction) -> Value {
    match a {
        TilesAction::Save { device, prefs } => {
            let Some(key) = tiles_key(device) else { return json!(false) };
            // A store that refuses keeps it on the web's shelf; the default
            // applies when nothing landed — silently, as before.
            let _ = write_local(cx, &key, &prefs);
            json!(true)
        }
        TilesAction::Reset { device } => {
            let Some(key) = tiles_key(device) else { return json!(false) };
            drop_local(cx, &key);
            json!(true)
        }
        TilesAction::SaveColumns { device, cols } => {
            let Some(key) = columns_key(device) else { return json!(false) };
            let _ = write_local(cx, &key, &jsval::to_js_string(&jsval::from_value(&cols)));
            json!(true)
        }
    }
}
