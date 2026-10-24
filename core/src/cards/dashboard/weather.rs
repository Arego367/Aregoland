//! What the weather mini display shows and the stored data behind it (card 3
//! 3.4, 3.12, 3.14, 3.15, 3.17), moved into the core from
//! `src/app/lib/weather.ts` (3642q): the places (`aregoland_weather_locations`)
//! with their removal markers (`aregoland_weather_removed`) and the device
//! sync's value, merge and apply, the active place, the cached forecast's
//! read and shape check, the header hours, the view configuration, the next
//! hours, the stale rule and today at the place.
//!
//! **Privacy line** (the head of `weather.ts`): the places live on the
//! device. Home and hand-searched cities travel end-to-end between the own
//! devices (the pot `setting_weather_locations`); the GPS entry stays on this
//! device and is never part of the synced value.
//!
//! What stays on the web: every fetch (through our server, coarse
//! coordinates), the cache WRITES (the store door's silent background way,
//! `writeLocalBackground` — a lost cache write must not move the rejection
//! count a running sync looks at), the air/marine/climate cache reads of the
//! weather screen, the pollers (timers, visibility), the native widget and
//! GPS, and the change events. An action answers what changed; the adapter
//! fires the events, pushes the widget and stops the pollers it names.
//!
//! The stored records keep their form byte for byte: a place is always
//! written in the shape check's member order, strings as UTF-16 code units.

use serde::Serialize;
use serde_json::{json, Value};

use super::jsval::{self, obj, J};
use crate::jsv::wire::Members;
use super::{device, drop_local, num_value, place_local, read_local, write_local, Placed};
use crate::doors::{families, keys, LocalKey};
use crate::js::{iso, js_num, parse_iso};
use crate::viewmodel::{Context, CoreError};

const GPS_ID: &str = "gps";
const HOME_ID: &str = "home";
/// Upper bounds for received/stored entries (robustness, not a product limit).
const MAX_LOCATIONS: usize = 50;
const MAX_TEXT: usize = 120;
const MAX_ID: usize = 64;
const MAX_REMOVED: usize = 100;
/// GPS coordinates are kept coarse (~1 km): only an approximate place was asked for.
const GPS_DECIMALS: i32 = 2;

/// The configurable weather values, in their default order (411: after the
/// current card the hourly course, then the week, then everything else).
pub const VALUE_DEFAULTS: [&str; 19] = [
    "current", "hourly", "weekly", "uv", "sun", "moon", "cloud_cover", "apparent_temperature", "pressure", "visibility",
    "wind_direction", "wind_gusts", "dew_point", "sunshine_duration", "cloud_layers", "air_quality", "pollen", "marine",
    "climate",
];
/// Hours previewed in the start page's header by default (438).
pub const HEADER_HOURS_DEFAULT: f64 = 3.0;
pub const HEADER_HOURS_MAX: f64 = 6.0;
/// Older than this, a snapshot is shown dimmed and with its date (3 h).
pub const STALE_AFTER_MS: f64 = 3.0 * 60.0 * 60.0 * 1000.0;

const FORECAST_CURRENT_FIELDS: [&str; 16] = [
    "temperature", "windSpeed", "weatherCode", "uvIndex", "humidity", "precipitation", "cloudCover", "apparentTemperature",
    "surfacePressure", "visibility", "windDirection", "windGusts", "dewPoint", "cloudCoverLow", "cloudCoverMid",
    "cloudCoverHigh",
];
const FORECAST_HOURLY_FIELDS: [&str; 8] =
    ["time", "temperature", "weatherCode", "precipitationProbability", "precipitation", "humidity", "snowfall", "isDay"];
const FORECAST_DAILY_FIELDS: [&str; 11] = [
    "time", "weatherCode", "temperatureMax", "temperatureMin", "precipitationProbabilityMax", "uvIndexMax", "sunrise",
    "sunset", "precipitationSum", "snowfallSum", "sunshineDuration",
];

// ── the wire ────────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub enum WeatherAction {
    /// `addLocation(loc)` — `loc` as JSON text; `suffix` is the adapter's
    /// `Math.random().toString(36).slice(2, 6)` (drawn only for a city).
    Add { loc: String, suffix: String },
    /// `removeLocation(id)`.
    Remove { id: String },
    /// `setActiveLocationId(id)`.
    SetActive { id: Option<String> },
    /// The write half of `nameGpsLocation`: the town (JSON text) onto the
    /// same position. Answers `true` when the name stands there, `null` when not.
    GpsName { entry: String, name: String },
    /// `internalApplySyncableLocations(value)` — the received value as JSON text.
    Apply { value: String },
    /// `loadCachedSnapshot(id)` — an action because a malformed cache is dropped.
    Snapshot { id: String },
    /// `saveWeatherView(device, items)` — the caller's list as JSON text.
    ViewSave { device: Option<String>, items: String },
    /// `resetWeatherView(device)`: answers the view loaded after.
    ViewReset { device: Option<String> },
    /// `saveWeatherHeaderHours(device, hours)`.
    HoursSave { device: Option<String>, hours: Value },
}

#[derive(Debug, Clone)]
pub enum WeatherQuery {
    /// `loadLocations()` (JSON text).
    Locations {},
    /// `getActiveLocationId()`.
    ActiveId {},
    /// `getActiveLocation()` (JSON text, `"null"` for none).
    Active {},
    /// `locationStillStands(loc)`.
    StillStands { loc: String },
    /// `syncedLocationsValue()` (JSON text).
    SyncValue {},
    /// `parseSyncedLocations(value)` (JSON text in, JSON text out).
    Parse { value: String },
    /// `mergeSyncedLocations(local, incoming)` (JSON text in, JSON text out).
    Merge { local: String, incoming: String },
    /// `loadWeatherView(device)` (JSON text).
    View { device: Option<String> },
    /// `loadWeatherHeaderHours(device)`.
    Hours { device: Option<String> },
    /// `upcomingHours(snap, count)` at the clock's time (JSON text out).
    Upcoming { snap: String, count: Value },
    /// `isSnapshotStale({fetchedAt}, now)`; no `now` is the clock's.
    Stale { fetched_at: Value, now: Option<f64> },
    /// `placeToday(snap, now)` — only the snapshot's `utcOffsetSeconds` counts.
    PlaceToday { offset: Value, now: Option<f64> },
    /// The tables: value defaults, header hours, the stale limit.
    Tables {},
}

impl WeatherAction {
    pub(super) fn read(v: Value) -> Result<WeatherAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "weather action")?;
        let a = match op.as_str() {
            "add" => WeatherAction::Add { loc: m.string("loc")?, suffix: m.string("suffix")? },
            "remove" => WeatherAction::Remove { id: m.string("id")? },
            "setActive" => WeatherAction::SetActive { id: m.opt_string("id")? },
            "gpsName" => WeatherAction::GpsName { entry: m.string("entry")?, name: m.string("name")? },
            "apply" => WeatherAction::Apply { value: m.string("value")? },
            "snapshot" => WeatherAction::Snapshot { id: m.string("id")? },
            "viewSave" => WeatherAction::ViewSave { device: m.opt_string("device")?, items: m.string("items")? },
            "viewReset" => WeatherAction::ViewReset { device: m.opt_string("device")? },
            "hoursSave" => WeatherAction::HoursSave { device: m.opt_string("device")?, hours: m.value("hours").unwrap_or(Value::Null) },
            other => return Err(format!("weather action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl WeatherQuery {
    pub(super) fn read(v: Value) -> Result<WeatherQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "weather query")?;
        let a = match q.as_str() {
            "locations" => WeatherQuery::Locations {},
            "activeId" => WeatherQuery::ActiveId {},
            "active" => WeatherQuery::Active {},
            "stillStands" => WeatherQuery::StillStands { loc: m.string("loc")? },
            "syncValue" => WeatherQuery::SyncValue {},
            "parse" => WeatherQuery::Parse { value: m.string("value")? },
            "merge" => WeatherQuery::Merge { local: m.string("local")?, incoming: m.string("incoming")? },
            "view" => WeatherQuery::View { device: m.opt_string("device")? },
            "hours" => WeatherQuery::Hours { device: m.opt_string("device")? },
            "upcoming" => WeatherQuery::Upcoming { snap: m.string("snap")?, count: m.value("count").unwrap_or(Value::Null) },
            "stale" => WeatherQuery::Stale { fetched_at: m.value("fetchedAt").unwrap_or(Value::Null), now: m.opt_number("now")? },
            "placeToday" => WeatherQuery::PlaceToday { offset: m.value("offset").unwrap_or(Value::Null), now: m.opt_number("now")? },
            "tables" => WeatherQuery::Tables {},
            other => return Err(format!("weather query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherRead {
    /// `loadLocations()` as JSON text.
    pub locations: String,
    pub active_id: Option<String>,
}

// ── places ──────────────────────────────────────────────────────────────────

/// A shape-checked place.
#[derive(Debug, Clone)]
struct Loc {
    id: Vec<u16>,
    kind: &'static str,
    name: Vec<u16>,
    latitude: f64,
    longitude: f64,
    short_label: Option<Vec<u16>>,
    timezone: Option<Vec<u16>>,
    updated_at: Option<f64>,
}

impl Loc {
    /// The record in the shape check's member order.
    fn to_j(&self) -> J {
        let mut m = vec![
            ("id", J::Str(self.id.clone())),
            ("kind", jsval::s(self.kind)),
            ("name", J::Str(self.name.clone())),
            ("latitude", J::Num(self.latitude)),
            ("longitude", J::Num(self.longitude)),
        ];
        if let Some(s) = &self.short_label {
            m.push(("shortLabel", J::Str(s.clone())));
        }
        if let Some(t) = &self.timezone {
            m.push(("timezone", J::Str(t.clone())));
        }
        if let Some(u) = self.updated_at {
            m.push(("updatedAt", J::Num(u)));
        }
        obj(m)
    }

    fn id_is(&self, id: &str) -> bool {
        self.id.iter().copied().eq(id.encode_utf16())
    }
}

/// `cleanText`: a string, trimmed, at most 120 code units — or nothing.
fn clean_text(v: Option<&J>) -> Option<Vec<u16>> {
    let u = jsval::head_units(jsval::trim_units(v?.units()?), MAX_TEXT);
    (!u.is_empty()).then(|| u.to_vec())
}

/// `isCoord`: a finite number within ±max.
fn coord(v: Option<&J>, max: f64) -> Option<f64> {
    v?.num().filter(|n| n.is_finite() && n.abs() <= max)
}

/// `sanitizeLocation`: shape-check one stored or received place. Fixed ids
/// belong to their kind (`gps` ↔ gps, `home` ↔ home), so a received entry
/// can never collide with this device's own GPS entry.
fn sanitize(raw: &J) -> Option<Loc> {
    if !matches!(raw, J::Obj(_) | J::Arr(_)) {
        return None;
    }
    let id = raw.member("id").and_then(J::units).map(<[u16]>::to_vec).unwrap_or_default();
    if id.is_empty() || id.len() > MAX_ID {
        return None;
    }
    let kind = match raw.member("kind") {
        Some(k) if k.is_str("home") => "home",
        Some(k) if k.is_str("manual") => "manual",
        Some(k) if k.is_str("gps") => "gps",
        _ => return None,
    };
    let is = |t: &str| id.iter().copied().eq(t.encode_utf16());
    if (kind == "gps") != is(GPS_ID) || (kind == "home") != is(HOME_ID) {
        return None;
    }
    let latitude = coord(raw.member("latitude"), 90.0)?;
    let longitude = coord(raw.member("longitude"), 180.0)?;
    // The GPS entry may be nameless (no town found); every other needs a name.
    let name = match kind {
        "gps" => clean_text(raw.member("name")).unwrap_or_default(),
        _ => clean_text(raw.member("name"))?,
    };
    let updated_at = raw.member("updatedAt").and_then(J::num).filter(|n| n.is_finite() && *n > 0.0);
    Some(Loc {
        id,
        kind,
        name,
        latitude,
        longitude,
        short_label: clean_text(raw.member("shortLabel")),
        timezone: clean_text(raw.member("timezone")),
        updated_at,
    })
}

/// `sanitizeLocations`: broken elements and repeated ids are skipped.
fn sanitize_all(raw: Option<&J>, max: usize) -> Vec<Loc> {
    let Some(J::Arr(items)) = raw else { return Vec::new() };
    let mut out: Vec<Loc> = Vec::new();
    for item in items {
        let Some(loc) = sanitize(item) else { continue };
        if out.iter().any(|l| l.id == loc.id) {
            continue;
        }
        out.push(loc);
        if out.len() >= max {
            break;
        }
    }
    out
}

fn load_locations(cx: &Context) -> Vec<Loc> {
    let Some(raw) = read_local(cx, &keys::AREGOLAND_WEATHER_LOCATIONS).filter(|r| !r.is_empty()) else { return Vec::new() };
    sanitize_all(jsval::parse(&raw).as_ref(), usize::MAX)
}

fn list_text(list: &[J]) -> String {
    jsval::stringify(&J::Arr(list.to_vec()))
}

/// `saveLocations`: `false` only when it lies nowhere — a list the full store
/// refused but the shelf caught is read back through the shelf and counts.
/// Nothing changed when nothing landed (no change event then, else the sync
/// would offer the unchanged list as new).
fn save_locations(cx: &Context, list: &[J]) -> bool {
    place_local(cx, &keys::AREGOLAND_WEATHER_LOCATIONS, &list_text(list)) != Placed::Nowhere
}

// ── removal markers ─────────────────────────────────────────────────────────

/// A removed synced place: its id and when it was removed (ms).
#[derive(Debug, Clone)]
struct Removed {
    id: J,
    at: f64,
}

/// SameValueZero, as a `Map` compares its keys.
fn same_key(a: &J, b: &J) -> bool {
    match (a, b) {
        (J::Num(x), J::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        (J::Str(x), J::Str(y)) => x == y,
        (J::Bool(x), J::Bool(y)) => x == y,
        (J::Null, J::Null) => true,
        _ => false,
    }
}

/// An insertion-ordered `Map` from id to time.
#[derive(Default)]
struct RemovedMap(Vec<Removed>);

impl RemovedMap {
    fn get(&self, id: &J) -> Option<f64> {
        self.0.iter().find(|r| same_key(&r.id, id)).map(|r| r.at)
    }
    fn set(&mut self, id: &J, at: f64) {
        match self.0.iter_mut().find(|r| same_key(&r.id, id)) {
            Some(r) => r.at = at,
            None => self.0.push(Removed { id: id.clone(), at }),
        }
    }
    fn delete(&mut self, id: &J) {
        self.0.retain(|r| !same_key(&r.id, id));
    }
}

/// `Math.max(a, b)`.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_positive() { a } else { b }
    } else {
        a.max(b)
    }
}

/// `Math.min(a, b)`.
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_negative() { a } else { b }
    } else {
        a.min(b)
    }
}

/// `Math.round(x)`: the nearest integer, halves up, `-0` kept.
fn js_round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}

/// `canonicalRemoved`: newest first, then id; at most 100 — both sides
/// serialise alike.
fn canonical(map: RemovedMap) -> Vec<Removed> {
    let mut list = map.0;
    list.sort_by(|a, b| {
        let d = b.at - a.at;
        if d < 0.0 {
            std::cmp::Ordering::Less
        } else if d > 0.0 {
            std::cmp::Ordering::Greater
        } else if jsval::js_gt(Some(&b.id), Some(&a.id)) {
            std::cmp::Ordering::Less
        } else if jsval::js_gt(Some(&a.id), Some(&b.id)) {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    list.truncate(MAX_REMOVED);
    list
}

fn removed_j(list: &[Removed]) -> J {
    J::Arr(list.iter().map(|r| obj(vec![("id", r.id.clone()), ("removedAt", J::Num(r.at))])).collect())
}

/// `sanitizeRemoved`.
fn sanitize_removed(raw: Option<&J>) -> Vec<Removed> {
    let Some(J::Arr(items)) = raw else { return Vec::new() };
    let mut map = RemovedMap::default();
    for item in items {
        if !matches!(item, J::Obj(_) | J::Arr(_)) {
            continue;
        }
        let Some(id) = item.member("id").filter(|id| id.units().is_some_and(|u| !u.is_empty() && u.len() <= MAX_ID) && !id.is_str(GPS_ID)) else { continue };
        let Some(at) = item.member("removedAt").and_then(J::num).filter(|n| n.is_finite() && *n > 0.0) else { continue };
        let before = map.get(id).unwrap_or(0.0);
        map.set(id, js_max(before, at));
    }
    canonical(map)
}

fn load_removed(cx: &Context) -> Vec<Removed> {
    match read_local(cx, &keys::AREGOLAND_WEATHER_REMOVED).filter(|r| !r.is_empty()) {
        Some(raw) => sanitize_removed(jsval::parse(&raw).as_ref()),
        None => Vec::new(),
    }
}

fn save_removed(cx: &Context, list: &[Removed]) -> bool {
    if list.is_empty() {
        drop_local(cx, &keys::AREGOLAND_WEATHER_REMOVED);
        return true;
    }
    place_local(cx, &keys::AREGOLAND_WEATHER_REMOVED, &jsval::stringify(&removed_j(list))) != Placed::Nowhere
}

// ── the active place ────────────────────────────────────────────────────────

fn active_id(cx: &Context) -> Option<String> {
    read_local(cx, &keys::AREGOLAND_WEATHER_ACTIVE_ID)
}

/// `setActiveLocationId`: removing makes room instead of using it, so it
/// always goes.
fn set_active(cx: &Context, id: Option<&str>) -> bool {
    match id.filter(|i| !i.is_empty()) {
        Some(i) => write_local(cx, &keys::AREGOLAND_WEATHER_ACTIVE_ID, i),
        None => {
            drop_local(cx, &keys::AREGOLAND_WEATHER_ACTIVE_ID);
            true
        }
    }
}

fn active_location(cx: &Context) -> Option<Loc> {
    let id = active_id(cx).filter(|i| !i.is_empty());
    let list = load_locations(cx);
    if let Some(id) = id {
        if let Some(hit) = list.iter().find(|l| l.id_is(&id)) {
            return Some(hit.clone());
        }
    }
    list.into_iter().next()
}

/// The weather/air/marine/climate caches of a place. Fixed ids are reused:
/// the old position's cache must go, else the display shows the old place's
/// weather under the new name until the first forecast (audit 103/3.6).
fn clear_caches(cx: &Context, id: &str) {
    for fam in [&families::AREGOLAND_WEATHER_CACHE_, &families::AREGOLAND_AIR_CACHE_, &families::AREGOLAND_MARINE_CACHE_, &families::AREGOLAND_CLIMATE_CACHE_] {
        if !id.is_empty() {
            drop_local(cx, &fam.key(id));
        }
    }
}

fn units_text(u: &[u16]) -> String {
    String::from_utf16_lossy(u)
}

// ── the device sync (483m, 2942) ────────────────────────────────────────────
//
// Merge per entry, not per list: each entry carries its own `updatedAt`, and
// a removed entry leaves a marker (`removedAt`). Two devices that each add a
// city offline both keep both; a city removed on one device does not come
// back from a sibling that still lists it.

/// One side of a merge: places as the caller holds them (kept as they are)
/// and the markers.
struct Side {
    locations: Vec<J>,
    removed: Vec<(J, J)>,
}

fn side(v: &J) -> Result<Side, CoreError> {
    let bad = || CoreError::Format("weather merge: a side has no locations/removed list".into());
    let Some(J::Arr(locations)) = v.member("locations") else { return Err(bad()) };
    let Some(J::Arr(removed)) = v.member("removed") else { return Err(bad()) };
    let removed = removed
        .iter()
        .map(|r| match r {
            J::Obj(_) | J::Arr(_) => Ok((r.member("id").cloned().unwrap_or(J::Null), r.member("removedAt").cloned().unwrap_or(J::Null))),
            _ => Err(CoreError::Format("weather merge: a marker is no object".into())),
        })
        .collect::<Result<_, _>>()?;
    if locations.iter().any(|l| !matches!(l, J::Obj(_) | J::Arr(_))) {
        return Err(CoreError::Format("weather merge: a place is no object".into()));
    }
    Ok(Side { locations: locations.clone(), removed })
}

fn id_of(l: &J) -> J {
    l.member("id").cloned().unwrap_or(J::Null)
}

/// `x ?? 0`.
fn or_zero(v: Option<&J>) -> J {
    match v {
        None | Some(J::Null) => J::Num(0.0),
        Some(x) => x.clone(),
    }
}

/// `mergeSyncedLocations`: newer `updatedAt` wins per id (a tie goes to
/// `incoming`); a marker at least as new as an entry removes it. Order:
/// `incoming`'s order first, then entries only `local` has — so once a device
/// has everything, merging the same state again yields exactly it (no
/// ping-pong between devices).
fn merge(local: Side, incoming: Side) -> (Vec<J>, Vec<Removed>) {
    let mut removed_at = RemovedMap::default();
    for (id, at) in local.removed.iter().chain(incoming.removed.iter()) {
        let before = removed_at.get(id).unwrap_or(0.0);
        removed_at.set(id, js_max(before, jsval::to_number(at)));
    }
    // `new Map(list.map(l => [l.id, l]))`: the last of an id wins.
    let by_id = |list: &[J], id: &J| list.iter().rev().find(|l| same_key(&id_of(l), id)).cloned();
    let mut order: Vec<J> = incoming.locations.iter().map(id_of).collect();
    for l in &local.locations {
        let id = id_of(l);
        if !incoming.locations.iter().any(|x| same_key(&id_of(x), &id)) {
            order.push(id);
        }
    }
    let mut locations = Vec::new();
    for id in order {
        let a = by_id(&incoming.locations, &id);
        let b = by_id(&local.locations, &id);
        let winner = match (a, b) {
            (Some(a), Some(b)) => {
                if jsval::js_gt(Some(&or_zero(b.member("updatedAt"))), Some(&or_zero(a.member("updatedAt")))) {
                    b
                } else {
                    a
                }
            }
            (Some(a), None) => a,
            (None, Some(b)) => b,
            (None, None) => continue,
        };
        let gone = removed_at.get(&id);
        if let Some(g) = gone {
            // `gone >= (winner.updatedAt ?? 0)`.
            if g >= jsval::to_number(&or_zero(winner.member("updatedAt"))) {
                continue;
            }
            // The entry is newer than its removal: it was added again.
            removed_at.delete(&id);
        }
        locations.push(winner);
    }
    (locations, canonical(removed_at))
}

fn merged_text(locations: Vec<J>, removed: &[Removed]) -> String {
    jsval::stringify(&obj(vec![("locations", J::Arr(locations)), ("removed", removed_j(removed))]))
}

/// `parseSyncedLocations`: format 2 or a legacy bare array; `None` if unusable.
/// The GPS entry never comes in.
fn parse_synced(value: &J) -> Option<(Vec<Loc>, Vec<Removed>)> {
    let strip = |list: Vec<Loc>| list.into_iter().filter(|l| l.kind != "gps").collect::<Vec<_>>();
    match value {
        J::Arr(_) => Some((strip(sanitize_all(Some(value), MAX_LOCATIONS)), Vec::new())),
        J::Obj(_) if matches!(value.member("v"), Some(J::Num(n)) if *n == 2.0) => {
            Some((strip(sanitize_all(value.member("locations"), MAX_LOCATIONS)), sanitize_removed(value.member("removed"))))
        }
        _ => None,
    }
}

fn loc_side(locations: &[Loc], removed: &[Removed]) -> Side {
    Side { locations: locations.iter().map(Loc::to_j).collect(), removed: removed.iter().map(|r| (r.id.clone(), J::Num(r.at))).collect() }
}

// ── the forecast cache ──────────────────────────────────────────────────────

fn is_obj(v: Option<&J>) -> bool {
    matches!(v, Some(J::Obj(_) | J::Arr(_)))
}

fn is_num(v: Option<&J>) -> bool {
    matches!(v, Some(J::Num(_)))
}

fn is_arr(v: Option<&J>) -> bool {
    matches!(v, Some(J::Arr(_)))
}

/// `isWeatherSnapshot`: a cache written by an older build (missing a series,
/// other field types) does not pass.
fn is_snapshot(v: &J) -> bool {
    let v = Some(v);
    if !is_obj(v) || !is_num(member(v, "fetchedAt")) || !matches!(member(v, "timezone"), Some(J::Str(_))) || !is_num(member(v, "utcOffsetSeconds")) {
        return false;
    }
    let (current, hourly, daily) = (member(v, "current"), member(v, "hourly"), member(v, "daily"));
    if !is_obj(current) || !is_obj(hourly) || !is_obj(daily) {
        return false;
    }
    if !matches!(member(current, "time"), Some(J::Str(_))) || !matches!(member(current, "isDay"), Some(J::Bool(_))) {
        return false;
    }
    FORECAST_CURRENT_FIELDS.iter().all(|k| is_num(member(current, k)))
        && FORECAST_HOURLY_FIELDS.iter().all(|k| is_arr(member(hourly, k)))
        && FORECAST_DAILY_FIELDS.iter().all(|k| is_arr(member(daily, k)))
}

/// `v[i]`: a list's element, an object's member named `i`, a string's code
/// unit; anything else has none.
fn index(v: &J, i: usize) -> Option<J> {
    match v {
        J::Arr(a) => a.get(i).cloned(),
        J::Obj(o) => o.get(&i.to_string()).cloned(),
        J::Str(u) => u.get(i).map(|c| J::Str(vec![*c])),
        _ => None,
    }
}

fn member<'a>(v: Option<&'a J>, k: &str) -> Option<&'a J> {
    v.and_then(|x| x.member(k))
}

/// `loadCachedSnapshot`: the stored text when it has the snapshot's shape;
/// a malformed one is dropped and the next fetch writes a fresh one.
fn snapshot(cx: &Context, id: &str) -> Option<String> {
    let key = families::AREGOLAND_WEATHER_CACHE_.key(id);
    let raw = read_local(cx, &key).filter(|r| !r.is_empty())?;
    if jsval::parse(&raw).is_some_and(|v| is_snapshot(&v)) {
        return Some(raw);
    }
    drop_local(cx, &key);
    None
}

/// The next `count` full hours from the snapshot (from the coming hour on,
/// past ones skipped). `timezone=auto` gives the stamps as the place's local
/// time WITHOUT an offset; read as the browser's local time the filter would
/// shift by the zone difference (same fix as air quality/marine, audit 586s).
/// Subtracting the API's offset gives the true UTC instant. An old cache
/// without the field counts as offset 0 (it corrects itself with the next
/// forecast).
fn upcoming(snap: &J, count: &J, now: f64) -> Result<J, CoreError> {
    let count = jsval::to_number(count);
    if count <= 0.0 {
        return Ok(J::Arr(Vec::new()));
    }
    let offset = snap.member("utcOffsetSeconds").and_then(J::num).unwrap_or(0.0);
    let hourly = snap.member("hourly").filter(|h| !matches!(h, J::Null)).ok_or_else(|| CoreError::Format("upcoming: no hourly".into()))?;
    let times = match hourly.member("time") {
        None | Some(J::Null) => return Err(CoreError::Format("upcoming: no hourly.time".into())),
        Some(J::Arr(t)) => t,
        // Not a list: JavaScript's loop finds no length to run over (a string
        // would be walked by code unit — no forecast stores one).
        Some(_) => return Ok(J::Arr(Vec::new())),
    };
    // `hourly[series][i] ?? 0` — a missing series throws in JavaScript.
    let at = |series: &str, i: usize| -> Result<J, CoreError> {
        match hourly.member(series) {
            None | Some(J::Null) => Err(CoreError::Format(format!("upcoming: no {series}"))),
            Some(x) => Ok(or_zero(index(x, i).as_ref())),
        }
    };
    let mut out = Vec::new();
    for (i, stamp) in times.iter().enumerate() {
        if (out.len() as f64) >= count {
            break;
        }
        let text = format!("{}Z", jsval::to_js_string(stamp));
        let Some(ms) = parse_iso(&text) else { continue };
        let t = ms as f64 - offset * 1000.0;
        if t <= now {
            continue;
        }
        // `(hourly.isDay?.[i] ?? 1) === 1`.
        let day = match hourly.member("isDay") {
            None | Some(J::Null) => None,
            Some(x) => index(x, i),
        };
        let is_day = match day {
            None | Some(J::Null) => true,
            Some(J::Num(n)) => n == 1.0,
            Some(_) => false,
        };
        out.push(obj(vec![
            ("index", J::Num(i as f64)),
            ("iso", stamp.clone()),
            ("weatherCode", at("weatherCode", i)?),
            ("temperature", at("temperature", i)?),
            ("precipitationProbability", at("precipitationProbability", i)?),
            ("isDay", J::Bool(is_day)),
        ]));
    }
    Ok(J::Arr(out))
}

// ── per-device settings ─────────────────────────────────────────────────────

fn device_suffix(d: Option<String>) -> String {
    device(d).unwrap_or_else(|| "default".into())
}

fn view_key(d: Option<String>) -> LocalKey {
    families::AREGOLAND_WEATHER_VIEW_V1_.key(&device_suffix(d))
}

fn hours_key(d: Option<String>) -> LocalKey {
    families::AREGOLAND_WEATHER_HEADERHOURS_V1_.key(&device_suffix(d))
}

/// `loadWeatherView`: values that came after the last save are appended with
/// `visible: true`, so nobody „loses" them when the app gets new data fields.
fn load_view(cx: &Context, d: Option<String>) -> J {
    let mut stored: Vec<&J> = Vec::new();
    let parsed = read_local(cx, &view_key(d)).filter(|r| !r.is_empty()).and_then(|r| jsval::parse(&r));
    if let Some(J::Arr(items)) = &parsed {
        stored = items.iter().filter(|x| jsval::truthy(Some(x)) && matches!(x.member("id"), Some(J::Str(_))) && matches!(x.member("visible"), Some(J::Bool(_)))).collect();
    }
    let mut result = Vec::new();
    let mut seen = [false; VALUE_DEFAULTS.len()];
    for item in stored {
        let Some(idx) = item.member("id").and_then(|id| VALUE_DEFAULTS.iter().position(|v| id.is_str(v))) else { continue };
        if seen[idx] {
            continue;
        }
        seen[idx] = true;
        result.push(obj(vec![("id", jsval::s(VALUE_DEFAULTS[idx])), ("visible", item.member("visible").cloned().unwrap_or(J::Null))]));
    }
    for (idx, id) in VALUE_DEFAULTS.iter().enumerate() {
        if !seen[idx] {
            result.push(obj(vec![("id", jsval::s(id)), ("visible", J::Bool(true))]));
        }
    }
    J::Arr(result)
}

/// `parseInt(s, 10)`: leading white space, a sign, decimal digits; NaN when none.
fn parse_int(s: &str) -> f64 {
    let t = s.trim_start_matches(|c: char| u16::try_from(c as u32).is_ok_and(jsval::is_space_unit));
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return f64::NAN;
    }
    let n: f64 = digits.parse().unwrap_or(f64::NAN);
    if neg { -n } else { n }
}

/// `loadWeatherHeaderHours`: within 0…MAX, the default when unreadable.
fn load_hours(cx: &Context, d: Option<String>) -> f64 {
    let Some(raw) = read_local(cx, &hours_key(d)) else { return HEADER_HOURS_DEFAULT };
    let n = parse_int(&raw);
    if n.is_nan() {
        return HEADER_HOURS_DEFAULT;
    }
    js_max(0.0, js_min(HEADER_HOURS_MAX, n))
}

// ── the faces ───────────────────────────────────────────────────────────────

fn arg(text: &str, what: &str) -> Result<J, CoreError> {
    jsval::parse(text).ok_or_else(|| CoreError::Format(format!("weather {what}: no JSON")))
}

fn locations_j(list: &[Loc]) -> Vec<J> {
    list.iter().map(Loc::to_j).collect()
}

pub fn read(cx: &Context) -> WeatherRead {
    WeatherRead { locations: list_text(&locations_j(&load_locations(cx))), active_id: active_id(cx) }
}

pub fn query(cx: &Context, q: WeatherQuery) -> Result<Value, CoreError> {
    Ok(match q {
        WeatherQuery::Locations {} => json!(list_text(&locations_j(&load_locations(cx)))),
        WeatherQuery::ActiveId {} => json!(active_id(cx)),
        WeatherQuery::Active {} => json!(match active_location(cx) {
            Some(l) => jsval::stringify(&l.to_j()),
            None => "null".to_string(),
        }),
        WeatherQuery::StillStands { loc } => {
            // Same id, same coordinates — a fetch for `loc` may still be stored.
            let loc = arg(&loc, "stillStands")?;
            json!(load_locations(cx).iter().find(|l| loc.member("id").is_some_and(|id| id.units() == Some(&l.id[..]))).is_some_and(|cur| {
                loc.member("latitude").and_then(J::num) == Some(cur.latitude) && loc.member("longitude").and_then(J::num) == Some(cur.longitude)
            }))
        }
        WeatherQuery::SyncValue {} => {
            // What this device offers to its siblings: everything except the GPS entry.
            let locations: Vec<J> = load_locations(cx).iter().filter(|l| l.kind != "gps").map(Loc::to_j).collect();
            json!(jsval::stringify(&obj(vec![("v", J::Num(2.0)), ("locations", J::Arr(locations)), ("removed", removed_j(&load_removed(cx)))])))
        }
        WeatherQuery::Parse { value } => json!(match parse_synced(&arg(&value, "parse")?) {
            Some((locations, removed)) => merged_text(locations_j(&locations), &removed),
            None => "null".to_string(),
        }),
        WeatherQuery::Merge { local, incoming } => {
            let (locations, removed) = merge(side(&arg(&local, "merge")?)?, side(&arg(&incoming, "merge")?)?);
            json!(merged_text(locations, &removed))
        }
        WeatherQuery::View { device } => json!(jsval::stringify(&load_view(cx, device))),
        WeatherQuery::Hours { device } => num_value(load_hours(cx, device)),
        WeatherQuery::Upcoming { snap, count } => json!(jsval::stringify(&upcoming(&arg(&snap, "upcoming")?, &jsval::from_value(&count), cx.clock.now() as f64)?)),
        WeatherQuery::Stale { fetched_at, now } => {
            let now = now.unwrap_or(cx.clock.now() as f64);
            json!(now - jsval::to_number(&jsval::from_value(&fetched_at)) > STALE_AFTER_MS)
        }
        WeatherQuery::PlaceToday { offset, now } => {
            // Today's date at the place, from the snapshot's UTC offset — not
            // the device date (a place west of the device can still be on
            // yesterday).
            let now = now.unwrap_or(cx.clock.now() as f64);
            let offset = offset.as_f64().unwrap_or(0.0);
            let at = (now + offset * 1000.0).trunc();
            json!(iso(at as i64)[..10])
        }
        WeatherQuery::Tables {} => json!({
            "valueDefaults": VALUE_DEFAULTS,
            "headerHoursDefault": num_value(HEADER_HOURS_DEFAULT),
            "headerHoursMax": num_value(HEADER_HOURS_MAX),
            "staleAfterMs": num_value(STALE_AFTER_MS),
        }),
    })
}

/// What a place writer changed: `locations` (the list landed: the web fires
/// `aregoland-weather-locations-changed` and pushes the widget), `active`
/// (the active place was set: `aregoland-weather-active-changed`), `stop`
/// (places whose poller must stop).
fn changed(ret: Value, locations: bool, active: bool, stop: Vec<String>) -> Value {
    json!({ "ret": ret, "locations": locations, "active": active, "stop": stop })
}

pub fn act(cx: &Context, a: WeatherAction) -> Result<Value, CoreError> {
    Ok(match a {
        WeatherAction::Add { loc, suffix } => {
            let J::Obj(mut entry) = arg(&loc, "add")? else { return Err(CoreError::Format("weather add: no object".into())) };
            let list = load_locations(cx);
            let now = cx.clock.now() as f64;
            let kind = entry.get("kind").cloned();
            let next: Vec<J>;
            if kind.as_ref().is_some_and(|k| k.is_str("gps")) {
                // The GPS entry only once — a new position replaces the old.
                // Made without a name (nameGpsLocation looks for the town
                // afterwards), coordinates coarse.
                let factor = 10f64.powi(GPS_DECIMALS);
                let round = |v: Option<&J>| J::Num(js_round(v.map_or(f64::NAN, jsval::to_number) * factor) / factor);
                let (lat, lon) = (round(entry.get("latitude")), round(entry.get("longitude")));
                entry.set("id", jsval::s(GPS_ID));
                entry.set("name", jsval::s(""));
                entry.set("latitude", lat);
                entry.set("longitude", lon);
                let mut n = vec![J::Obj(entry.clone())];
                n.extend(list.iter().filter(|l| l.kind != "gps").map(Loc::to_j));
                next = n;
            } else if kind.as_ref().is_some_and(|k| k.is_str("home")) {
                // The home entry only once too.
                entry.set("id", jsval::s(HOME_ID));
                entry.set("updatedAt", J::Num(now));
                let mut n = vec![J::Obj(entry.clone())];
                n.extend(list.iter().filter(|l| l.kind != "home").map(Loc::to_j));
                next = n;
            } else {
                entry.set("id", jsval::s(&format!("loc-{}-{suffix}", js_num(now))));
                entry.set("updatedAt", J::Num(now));
                let mut n: Vec<J> = list.iter().map(Loc::to_j).collect();
                n.push(J::Obj(entry.clone()));
                next = n;
            }
            let Some(checked) = sanitize(&J::Obj(entry)) else { return Ok(changed(json!("null"), false, false, vec![])) };
            let id = units_text(&checked.id);
            if id == GPS_ID || id == HOME_ID {
                clear_caches(cx, &id);
            }
            // A re-added id is no longer removed.
            let removed = load_removed(cx);
            if removed.iter().any(|r| r.id.units() == Some(&checked.id[..])) {
                let rest: Vec<Removed> = removed.into_iter().filter(|r| r.id.units() != Some(&checked.id[..])).collect();
                save_removed(cx, &rest);
            }
            let stored: Vec<J> = next.iter().map(|l| if l.member("id").and_then(J::units) == Some(&checked.id[..]) { checked.to_j() } else { l.clone() }).collect();
            if !save_locations(cx, &stored) {
                return Ok(changed(json!("null"), false, false, vec![]));
            }
            changed(json!(jsval::stringify(&checked.to_j())), true, false, vec![])
        }
        WeatherAction::Remove { id } => {
            // Synced entries leave a removal marker for the other devices.
            let all = load_locations(cx);
            let target = all.iter().find(|l| l.id_is(&id)).cloned();
            let list: Vec<Loc> = all.into_iter().filter(|l| !l.id_is(&id)).collect();
            let mut ok = true;
            if let Some(t) = target.filter(|t| t.kind != "gps") {
                let mut map = RemovedMap(load_removed(cx));
                map.set(&J::Str(t.id.clone()), cx.clock.now() as f64);
                // Marker first: the list change event makes the sync read both.
                ok = save_removed(cx, &canonical(map));
            }
            let saved = save_locations(cx, &locations_j(&list));
            ok = saved && ok;
            clear_caches(cx, &id);
            let mut active = false;
            if active_id(cx).as_deref() == Some(id.as_str()) {
                set_active(cx, list.first().map(|l| units_text(&l.id)).as_deref());
                active = true;
            }
            changed(json!(ok), saved, active, vec![id])
        }
        WeatherAction::SetActive { id } => changed(json!(set_active(cx, id.as_deref())), false, true, vec![]),
        WeatherAction::GpsName { entry, name } => {
            // Only onto the same position: a newer GPS fix in between keeps
            // its own lookup.
            let entry = arg(&entry, "gpsName")?;
            let list = load_locations(cx);
            let Some(current) = list.iter().find(|l| l.id_is(GPS_ID)) else { return Ok(changed(Value::Null, false, false, vec![])) };
            if entry.member("latitude").and_then(J::num) != Some(current.latitude) || entry.member("longitude").and_then(J::num) != Some(current.longitude) {
                return Ok(changed(Value::Null, false, false, vec![]));
            }
            let Some(J::Str(name_units)) = jsval::parse(&name) else { return Err(CoreError::Format("weather gpsName: the name is no JSON string".into())) };
            if current.name == name_units {
                return Ok(changed(json!(true), false, false, vec![]));
            }
            let renamed: Vec<J> = list
                .iter()
                .map(|l| {
                    let mut l2 = l.clone();
                    if l.id_is(GPS_ID) {
                        l2.name = name_units.clone();
                    }
                    l2.to_j()
                })
                .collect();
            let saved = save_locations(cx, &renamed);
            changed(if saved { json!(true) } else { Value::Null }, saved, false, vec![])
        }
        WeatherAction::Apply { value } => {
            // Received from a sibling: applied WITHOUT a new broadcast (the
            // engine's echo guard covers the change event; a merged result
            // that differs from what arrived is offered back on purpose —
            // that is how both devices converge). The local GPS entry keeps
            // its place.
            let Some((in_locs, in_removed)) = parse_synced(&arg(&value, "apply")?) else { return Ok(changed(json!(true), false, false, vec![])) };
            let all = load_locations(cx);
            let gps_index = all.iter().position(|l| l.kind == "gps");
            let gps = gps_index.map(|i| all[i].clone());
            let local_synced: Vec<Loc> = all.iter().filter(|l| l.kind != "gps").cloned().collect();
            let (merged, removed) = merge(loc_side(&local_synced, &load_removed(cx)), loc_side(&in_locs, &in_removed));
            // An entry that left, or got other coordinates (`home` moved),
            // must not keep showing the old place's weather from its cache.
            let mut stop = Vec::new();
            for old in &local_synced {
                let now = merged.iter().rev().find(|l| l.member("id").and_then(J::units) == Some(&old.id[..]));
                let moved = match now {
                    None => true,
                    Some(n) => n.member("latitude").and_then(J::num) != Some(old.latitude) || n.member("longitude").and_then(J::num) != Some(old.longitude),
                };
                if moved {
                    let id = units_text(&old.id);
                    clear_caches(cx, &id);
                    stop.push(id);
                }
            }
            let list: Vec<J> = match (gps, gps_index) {
                (Some(g), Some(0)) => std::iter::once(g.to_j()).chain(merged).collect(),
                (Some(g), _) => merged.into_iter().chain(std::iter::once(g.to_j())).collect(),
                _ => merged,
            };
            // Markers first: the list's change event makes the sync read both.
            let removed_ok = save_removed(cx, &removed);
            let list_ok = save_locations(cx, &list);
            let mut active = false;
            if let Some(id) = active_id(cx).filter(|i| !i.is_empty()) {
                let units: Vec<u16> = id.encode_utf16().collect();
                if !list.iter().any(|l| l.member("id").and_then(J::units) == Some(&units[..])) {
                    let first = list.first().and_then(|l| l.member("id")).and_then(J::lossy);
                    set_active(cx, first.as_deref());
                    active = true;
                }
            }
            changed(json!(list_ok && removed_ok), list_ok, active, stop)
        }
        WeatherAction::Snapshot { id } => json!(snapshot(cx, &id)),
        WeatherAction::ViewSave { device, items } => json!(write_local(cx, &view_key(device), &items)),
        WeatherAction::ViewReset { device } => {
            drop_local(cx, &view_key(device.clone()));
            json!(jsval::stringify(&load_view(cx, device)))
        }
        WeatherAction::HoursSave { device, hours } => {
            let clamped = js_max(0.0, js_min(HEADER_HOURS_MAX, js_round(jsval::to_number(&jsval::from_value(&hours)))));
            json!(write_local(cx, &hours_key(device), &jsval::num_string(clamped)))
        }
    })
}
