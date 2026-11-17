//! The guardian's mirror of what he set at a child (card 2.5.8; 3642o
//! guardian side part 2c, 3900s), moved into the core from
//! `src/app/lib/guardian-mirror.ts` (cover 1707: the child's settings
//! `aregoland_child_guardian_settings` with their per-category stamps `_at`,
//! the visible calendar layers `aregoland_child_visible_spaces`, written by an
//! own action or taken from outside — a sister device or the child's report —
//! by the later stamp per category, a stamp far in the future refused (2949);
//! the child's report read back into a value; the selection of the family tab
//! merged with another guardian's; what the two sync pots carry; what belongs
//! to no linked child any more dropped) and `src/app/lib/guardian-calendar-scope.ts`
//! (1774: which houses a guardian's layer choice reaches — the houses the child
//! shares with a guardian device, the ones hidden from it, the ones shared
//! with the child).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! family tab, the child's report and the device sync read it from the start.
//!
//! Since 4456bp also the rules the web kept around them: the categories
//! (`keys`, `isKey`; the delivery part takes them from here too), the guard
//! before each mirror call (`admits`), the ids whose mirrors stay when a
//! child was unlinked — none dropped while the server has children this
//! device does not list yet (`keepIds`), the pots' ids, times and shape checks
//! (`potId`, `potAt`, `shapeOk`).
//!
//! What stays on the web: the sync engine (the pots, `syncUpsert`, the event),
//! the child's ids and its group (`childDeviceAliases`, card 2 part 3, 3900c),
//! the linked children, the strict reading of a reward (card 5), the FSK
//! catalogue, the call grants, the guardian devices and the house list.

use serde_json::{json, Value};

use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::delivery::json::parse_iso;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::{Context, CoreError};

/// TS `MIRROR_SETTING_KEYS` — `calls` lies with the server, `visible_spaces` has its own store.
pub const MIRROR_SETTING_KEYS: [&str; 12] = [
    "language", "start_screen", "notifications", "quiet_hours", "room_likes", "call_votes", "world", "allow_links", "space_search", "strangers", "fsk", "rewards",
];
const AT_FIELD: &str = "_at";
const SPACES_AT: &str = "visible_spaces";
/// The device sync's tolerance for a stamp in the future (`MAX_FUTURE_SKEW_MS`, 710e).
const MAX_FUTURE_SKEW_MS: f64 = 5.0 * 60.0 * 1000.0;

/// One child as the web knows it: its ids (`childDeviceAliases`) and its group.
#[derive(Debug, Clone, Default)]
pub struct Who {
    pub child: String,
    pub aliases: Vec<String>,
    pub group: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// The stored houses that have an id (4456bt; `raw` the stored text), as JSON text.
    ScopeSpaces { raw: Option<String> },
    /// The categories the mirror holds (4456bp).
    Keys,
    /// Is this name one of them?
    IsKey { key: String },
    /// The guard before one mirror call (`what`: write, adopt, writeSpaces, adoptSpaces, reported).
    Admits { what: String, args: Value },
    /// The ids whose mirrors stay, or null while the server has children this device does not list.
    KeepIds { rows: Vec<Value>, server_children: f64 },
    /// The pot id of an entry (`pot`: setting or spaces).
    PotId { pot: String, item: Value },
    /// The pot's time of an entry (`at` as it stands, else "").
    PotAt { item: Value },
    /// Does a sister's entry have the pot's shape?
    ShapeOk { pot: String, item: Value },
    /// TS `mirrorKeyFor` over a map the web holds (`map` as JSON text).
    KeyFor { map: String, who: Who },
    /// TS `mergeVisibleSpacesSelection`.
    Merge { own: Vec<Value>, offered: Vec<Value>, held: Option<Vec<Value>>, next: Vec<Value> },
    /// The child ids under which both stores hold something (for `spacesState`).
    Ids,
    /// What the pot `child_guardian_setting` carries (`readState`), as JSON text.
    SettingState,
    /// What the pot `child_visible_spaces` carries; `who` per child id of `ids`.
    SpacesState { who: Vec<Who> },
    /// TS `scopeGuardianSpaceFilter`.
    ScopeFilter { list: Option<Vec<Value>>, spaces: Value, guardians: Vec<String> },
    /// TS `hiddenGuardianSpaces`.
    Hidden { list: Option<Vec<Value>>, spaces: Value, guardians: Vec<String> },
    /// TS `spacesSharedWithChild`: the positions of the shared houses.
    Shared { spaces: Value, children: Vec<Value> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `writeGuardianSettingsMirror` (`patch` as JSON text, in its order).
    Write { who: Who, patch: String, at: String },
    /// TS `adoptGuardianSetting`.
    Adopt { who: Who, key: String, value: Option<String>, at: String },
    /// TS `writeVisibleSpacesMirror`.
    WriteSpaces { who: Who, ids: Value, at: String },
    /// TS `adoptVisibleSpaces`.
    AdoptSpaces { who: Who, ids: Value, at: String },
    /// TS `adoptReportedSetting`; `reward` is the web's strict reading of a reward payload.
    Reported { who: Who, kind: String, payload: String, at: String, reward: Option<String>, levels: Vec<f64> },
    /// TS `dropMirrorsOfUnlinkedChildren` past its guard: everything not under `keep` goes.
    Drop { keep: Vec<String> },
}

fn who(m: &mut Members, k: &str) -> Result<Who, String> {
    let v = m.required(k)?;
    who_of(v)
}

fn who_of(v: Value) -> Result<Who, String> {
    let mut w = Members::object(v, "guardian mirror child")?;
    let out = Who {
        child: w.string("child")?,
        aliases: w.strings("aliases")?,
        group: match w.opt_value("group")? {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => Some(s),
            Some(_) => return Err("guardian mirror child: `group` is no text".into()),
        },
    };
    w.done()?;
    Ok(out)
}

fn opt_list(m: &mut Members, k: &str) -> Result<Option<Vec<Value>>, String> {
    match m.required(k)? {
        Value::Null => Ok(None),
        Value::Array(a) => Ok(Some(a)),
        _ => Err(format!("guardian mirror: `{k}` is no list")),
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian mirror question")?;
        let out = match q.as_str() {
            "keys" => Query::Keys,
            "isKey" => Query::IsKey { key: m.string("key")? },
            "admits" => Query::Admits { what: m.string("what")?, args: m.required("args")? },
            "keepIds" => Query::KeepIds { rows: m.list("rows")?, server_children: m.number("serverChildCount")? },
            "potId" => Query::PotId { pot: m.string("pot")?, item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "potAt" => Query::PotAt { item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "shapeOk" => Query::ShapeOk { pot: m.string("pot")?, item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "keyFor" => Query::KeyFor { map: m.string("map")?, who: who(&mut m, "who")? },
            "merge" => Query::Merge { own: m.list("own")?, offered: m.list("offered")?, held: opt_list(&mut m, "held")?, next: m.list("next")? },
            "ids" => Query::Ids,
            "settingState" => Query::SettingState,
            "spacesState" => Query::SpacesState { who: m.list("who")?.into_iter().map(who_of).collect::<Result<_, _>>()? },
            "scopeSpaces" => Query::ScopeSpaces { raw: m.opt_string("raw")? },
            "scopeFilter" => Query::ScopeFilter { list: opt_list(&mut m, "list")?, spaces: m.required("spaces")?, guardians: m.strings("guardians")? },
            "hidden" => Query::Hidden { list: opt_list(&mut m, "list")?, spaces: m.required("spaces")?, guardians: m.strings("guardians")? },
            "shared" => Query::Shared { spaces: m.required("spaces")?, children: m.list("children")? },
            other => return Err(format!("guardian mirror question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian mirror action")?;
        let out = match op.as_str() {
            "write" => Action::Write { who: who(&mut m, "who")?, patch: m.string("patch")?, at: m.string("at")? },
            "adopt" => Action::Adopt { who: who(&mut m, "who")?, key: m.string("key")?, value: m.opt_string("value")?, at: m.string("at")? },
            "writeSpaces" => Action::WriteSpaces { who: who(&mut m, "who")?, ids: m.required("ids")?, at: m.string("at")? },
            "adoptSpaces" => Action::AdoptSpaces { who: who(&mut m, "who")?, ids: m.required("ids")?, at: m.string("at")? },
            "reported" => Action::Reported {
                who: who(&mut m, "who")?,
                kind: m.string("kind")?,
                payload: m.string("payload")?,
                at: m.string("at")?,
                reward: m.opt_string("reward")?,
                levels: m.list("levels")?.iter().map(|l| l.as_f64().ok_or("guardian mirror: a level is no number")).collect::<Result<_, _>>()?,
            },
            "drop" => Action::Drop { keep: m.strings("keep")? },
            other => return Err(format!("guardian mirror action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── The stores ──────────────────────────────────────────────────────────────

/// TS `readMap`: the stored object, or empty (an array or anything else is empty).
fn read_map(cx: &Context, key: &crate::doors::LocalKey) -> JsObject<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_else(|| "{}".into());
    match Jv::parse(&raw) {
        Some(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

fn write_map(cx: &Context, key: &crate::doors::LocalKey, map: JsObject<Jv>) -> bool {
    cx.store.put(key, Jv::Obj(map).text().as_bytes()).is_ok()
}

fn is_mirror_key(k: &str) -> bool {
    MIRROR_SETTING_KEYS.contains(&k)
}

/// TS `tsMs`: `Date.parse`, 0 where it is not a number.
fn ts_ms(iso: &str) -> f64 {
    if iso.is_empty() {
        return 0.0;
    }
    parse_iso(iso).filter(|n| n.is_finite()).unwrap_or(0.0)
}

/// TS `isFutureStamp` (2949 J F12).
fn is_future(cx: &Context, at: &str) -> bool {
    ts_ms(at) > cx.clock.now() as f64 + MAX_FUTURE_SKEW_MS
}

/// `map[k] !== undefined && map[k] !== null`.
fn held(map: &JsObject<Jv>, k: &str) -> bool {
    !matches!(map.get(k), None | Some(Jv::Null))
}

/// TS `mirrorKeyFor`: the existing id of this child wins, else its group, else itself.
fn key_for(map: &JsObject<Jv>, who: &Who) -> String {
    for alias in &who.aliases {
        if held(map, alias) {
            return alias.clone();
        }
    }
    who.group.clone().filter(|g| !g.is_empty()).unwrap_or_else(|| who.child.clone())
}

/// TS `stampOf`.
fn stamp_of(entry: Option<&Jv>, key: &str) -> String {
    match entry.and_then(|e| e.get(AT_FIELD)) {
        Some(at @ Jv::Obj(_)) => match at.get(key) {
            Some(Jv::Str(s)) => crate::jsv::jv::lossy(s),
            _ => String::new(),
        },
        _ => String::new(),
    }
}

/// TS `heldMs`: a stamp in the future does not count.
fn held_ms(cx: &Context, entry: Option<&Jv>, key: &str) -> f64 {
    let at = stamp_of(entry, key);
    if is_future(cx, &at) { 0.0 } else { ts_ms(&at) }
}

/// TS `putSetting`: the value with its stamp, nothing distributed.
/// `value` `None` is JavaScript's `undefined`: the member is left out of the stored text.
fn put_setting(cx: &Context, who: &Who, key: &str, value: Option<Jv>, at: &str) -> bool {
    let mut map = read_map(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS);
    let store_key = key_for(&map, who);
    let prev = match map.get(&store_key) {
        Some(p @ (Jv::Obj(_) | Jv::Arr(_))) => p.clone(),
        _ => Jv::Obj(JsObject::new()),
    };
    let mut next = prev.spread();
    let mut stamps = match prev.get(AT_FIELD) {
        None | Some(Jv::Null) => JsObject::new(),
        Some(s) => s.spread(),
    };
    stamps.set(key, Jv::s(at));
    next.set(AT_FIELD, Jv::Obj(stamps));
    if key != SPACES_AT {
        match value {
            Some(v) => next.set(key, v),
            None => {
                next.remove(key);
            }
        }
    }
    map.set(&store_key, Jv::Obj(next));
    write_map(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, map)
}

/// TS `adoptGuardianSetting`: the later stamp per category, whole.
fn adopt(cx: &Context, who: &Who, key: &str, value: Option<Jv>, at: &str) -> bool {
    if who.child.is_empty() || !is_mirror_key(key) || at.is_empty() || is_future(cx, at) {
        return false;
    }
    let map = read_map(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS);
    if held_ms(cx, map.get(&key_for(&map, who)), key) >= ts_ms(at) {
        return false;
    }
    put_setting(cx, who, key, value, at)
}

/// TS `putSpaces`: `None` takes the list away under every id of the child.
fn put_spaces(cx: &Context, who: &Who, ids: Option<Jv>, at: &str) -> bool {
    let mut map = read_map(cx, &keys::AREGOLAND_CHILD_VISIBLE_SPACES);
    match ids {
        None => {
            for alias in &who.aliases {
                map.remove(alias);
            }
            if let Some(g) = who.group.as_deref().filter(|g| !g.is_empty()) {
                map.remove(g);
            }
        }
        Some(list) => {
            let k = key_for(&map, who);
            map.set(&k, list);
        }
    }
    if !write_map(cx, &keys::AREGOLAND_CHILD_VISIBLE_SPACES, map) {
        return false;
    }
    put_setting(cx, who, SPACES_AT, None, at)
}

/// TS `adoptVisibleSpaces`; `ids` already checked to be a list or null.
fn adopt_spaces(cx: &Context, who: &Who, ids: Option<Vec<Jv>>, at: &str) -> bool {
    if who.child.is_empty() || at.is_empty() || is_future(cx, at) {
        return false;
    }
    let settings = read_map(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS);
    if held_ms(cx, settings.get(&key_for(&settings, who)), SPACES_AT) >= ts_ms(at) {
        return false;
    }
    put_spaces(cx, who, ids.map(|l| Jv::Arr(l.into_iter().filter(|x| matches!(x, Jv::Str(_))).collect())), at)
}

/// A list or null from the border; anything else is `Err(())` (the web's `false`).
fn list_or_null(v: &Value) -> Result<Option<Vec<Jv>>, ()> {
    match v {
        Value::Null => Ok(None),
        Value::Array(a) => Ok(Some(a.iter().map(Jv::from_value).collect())),
        _ => Err(()),
    }
}

/// TS `parseReportedValue` (the reward read by the web, card 5).
fn parse_reported(key: &str, payload: &str, reward: Option<&str>, levels: &[f64]) -> Option<Jv> {
    match key {
        "language" | "start_screen" => (!payload.is_empty()).then(|| Jv::s(payload)),
        "world" => matches!(payload, "on" | "limited" | "off").then(|| Jv::s(payload)),
        "room_likes" | "call_votes" | "allow_links" | "space_search" | "strangers" => match payload {
            "true" => Some(Jv::Bool(true)),
            "false" => Some(Jv::Bool(false)),
            _ => None,
        },
        "notifications" | "quiet_hours" => match Jv::parse(payload) {
            Some(o @ Jv::Obj(_)) => Some(o),
            _ => None,
        },
        "fsk" => {
            // 2943 D14: only a level of the catalogue and a readable stamp.
            let v = Jv::parse(payload)?;
            let (Some(Jv::Num(level)), Some(Jv::Str(ts))) = (v.get("level"), v.get("ts")) else { return None };
            let ts = crate::jsv::jv::lossy(ts);
            if !levels.contains(level) || parse_iso(&ts).is_none_or(|n| !n.is_finite()) {
                return None;
            }
            let mut o = JsObject::new();
            o.set("level", Jv::Num(*level));
            o.set("ts", Jv::s(&ts));
            Some(Jv::Obj(o))
        }
        "rewards" => reward.and_then(Jv::parse).filter(|r| !matches!(r, Jv::Null)),
        _ => None,
    }
}

fn item(who: &Who, key: &str, value: &Jv, at: &str) -> Value {
    json!({ "childId": who.child, "key": key, "value": value.to_value(), "at": at })
}

// ── The calendar scope (1774) ───────────────────────────────────────────────

fn devices_of(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(x) => x.iterate(),
    }
}

fn truthy_str(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(crate::jsv::jv::lossy(s)),
        _ => None,
    }
}

/// TS `spaceHasAnyDevice`: a member, or one of a member's devices, is one of `ids`.
fn has_any_device(space: &Jv, ids: &[String]) -> Result<bool, CoreError> {
    if ids.is_empty() {
        return Ok(false);
    }
    for member in devices_of(space.get("members"))? {
        if truthy_str(member.get("deviceId")).is_some_and(|d| ids.contains(&d)) {
            return Ok(true);
        }
        for device in devices_of(member.get("memberDevices").and_then(|d| d.get("devices")))? {
            if truthy_str(device.get("deviceId")).is_some_and(|d| ids.contains(&d)) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn spaces_of(v: &Value) -> Result<Vec<Jv>, CoreError> {
    Jv::from_value(v).iterate()
}

/// `id` of a house as a JavaScript truthy value, and as a text for comparing.
fn space_id(space: &Jv) -> Option<Jv> {
    space.get("id").filter(|i| i.truthy()).cloned()
}

fn push_unique(out: &mut Vec<Jv>, v: Jv) {
    if !out.iter().any(|x| same_value(x, &v)) {
        out.push(v);
    }
}

/// SameValueZero for the members of a `Set` (two parsed objects are never the same).
fn same_value(a: &Jv, b: &Jv) -> bool {
    match (a, b) {
        (Jv::Num(x), Jv::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        _ => a.strict_eq(b),
    }
}

/// JS truthiness of a JSON value (`undefined` = absent = falsy).
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `isMirrorKey(k)` with `includes`: only a text can be one.
fn names_mirror_key(k: Option<&Value>) -> bool {
    k.and_then(Value::as_str).is_some_and(is_mirror_key)
}

/// `ids === null || Array.isArray(ids)` (absent is neither).
fn ids_shape(ids: Option<&Value>) -> bool {
    matches!(ids, Some(Value::Null) | Some(Value::Array(_)))
}

/// The guards before each mirror call, as the web had them.
fn admits(what: &str, a: &Value) -> Result<bool, CoreError> {
    let g = |k: &str| a.get(k);
    Ok(match what {
        "write" => truthy(g("childId")),
        "adopt" => truthy(g("childId")) && names_mirror_key(g("key")) && truthy(g("at")),
        "writeSpaces" => truthy(g("childId")) && ids_shape(g("ids")),
        "adoptSpaces" => truthy(g("childId")) && ids_shape(g("ids")) && truthy(g("at")),
        "reported" => g("payload").is_some_and(Value::is_string),
        other => return Err(CoreError::Format(format!("guardian mirror: unknown guard `{other}`"))),
    })
}

/// The ids whose mirrors stay: each row's group, then its aliases, once each.
fn keep_ids(rows: &[Value], server_children: f64) -> Value {
    if server_children > 0.0 && rows.is_empty() {
        return Value::Null;
    }
    let mut keep: Vec<String> = Vec::new();
    let mut add = |id: &str| {
        if !keep.iter().any(|k| k == id) {
            keep.push(id.to_string());
        }
    };
    for row in rows {
        if let Some(g) = row.get("groupId").and_then(Value::as_str).filter(|g| !g.is_empty()) {
            add(g);
        }
        for alias in row.get("aliases").and_then(Value::as_array).into_iter().flatten() {
            if let Some(a) = alias.as_str() {
                add(a);
            }
        }
    }
    json!(keep)
}

/// `${childId}|${key}` when both are truthy (setting), `childId ?? ""` (spaces).
fn pot_id(pot: &str, item: &Value) -> Result<Value, CoreError> {
    let child = item.get("childId");
    Ok(match pot {
        "setting" => {
            let key = item.get("key");
            if truthy(child) && truthy(key) { json!(format!("{}|{}", crate::js::js_string(child.unwrap()), crate::js::js_string(key.unwrap()))) } else { json!("") }
        }
        "spaces" => match child {
            None | Some(Value::Null) => json!(""),
            Some(c) => c.clone(),
        },
        other => return Err(CoreError::Format(format!("guardian mirror: unknown pot `{other}`"))),
    })
}

fn shape_ok(pot: &str, item: &Value) -> Result<bool, CoreError> {
    let present = truthy(Some(item));
    Ok(match pot {
        // `isMirrorKey(String(item.key))`.
        "setting" => present && is_mirror_key(&item.get("key").map_or_else(|| "undefined".to_string(), crate::js::js_string)),
        "spaces" => present && ids_shape(item.get("ids")),
        other => return Err(CoreError::Format(format!("guardian mirror: unknown pot `{other}`"))),
    })
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Keys => json!(MIRROR_SETTING_KEYS),
        Query::IsKey { key } => json!(MIRROR_SETTING_KEYS.contains(&key.as_str())),
        Query::Admits { what, args } => json!(admits(&what, &args)?),
        Query::KeepIds { rows, server_children } => keep_ids(&rows, server_children),
        Query::PotId { pot, item } => pot_id(&pot, &item)?,
        Query::PotAt { item } => match item.get("at") {
            None | Some(Value::Null) => json!(""),
            Some(a) => a.clone(),
        },
        Query::ShapeOk { pot, item } => json!(shape_ok(&pot, &item)?),
        Query::KeyFor { map, who } => {
            let map = match Jv::parse(&map) {
                Some(Jv::Obj(o)) => o,
                _ => JsObject::new(),
            };
            json!(key_for(&map, &who))
        }
        Query::Merge { own, offered, held, next } => {
            let has = |l: &[Value], v: &Value| l.iter().any(|x| same_value(&Jv::from_value(x), &Jv::from_value(v)));
            let foreign: Vec<Value> = held.unwrap_or_default().into_iter().filter(|id| !has(&own, id)).collect();
            if foreign.is_empty() && offered.iter().all(|id| has(&next, id)) {
                return Ok(Value::Null);
            }
            let chosen: Vec<Value> = next.into_iter().filter(|id| has(&offered, id)).collect();
            let mut out = chosen.clone();
            out.extend(foreign.into_iter().filter(|id| !has(&chosen, id)));
            json!(out)
        }
        Query::Ids => {
            let s = read_map(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS);
            let v = read_map(cx, &keys::AREGOLAND_CHILD_VISIBLE_SPACES);
            json!({ "settings": s.keys().collect::<Vec<_>>(), "spaces": v.keys().collect::<Vec<_>>() })
        }
        Query::SettingState => {
            let mut out: Vec<Jv> = Vec::new();
            for (child, raw) in read_map(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS).iter() {
                if !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
                    continue;
                }
                for key in MIRROR_SETTING_KEYS {
                    let Some(value) = raw.get(key) else { continue };
                    let mut o = JsObject::new();
                    o.set("childId", Jv::s(child));
                    o.set("key", Jv::s(key));
                    o.set("value", value.clone());
                    o.set("at", Jv::s(&stamp_of(Some(raw), key)));
                    out.push(Jv::Obj(o));
                }
            }
            json!(Jv::Arr(out).text())
        }
        Query::SpacesState { who } => {
            let settings = read_map(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS);
            let spaces = read_map(cx, &keys::AREGOLAND_CHILD_VISIBLE_SPACES);
            let of = |child: &str| who.iter().find(|w| w.child == child).cloned().unwrap_or_else(|| Who { child: child.into(), ..Who::default() });
            let mut out: Vec<Jv> = Vec::new();
            for (child, ids) in spaces.iter() {
                if !matches!(ids, Jv::Arr(_)) {
                    continue;
                }
                let w = of(child);
                let mut o = JsObject::new();
                o.set("childId", Jv::s(child));
                o.set("ids", ids.clone());
                o.set("at", Jv::s(&stamp_of(settings.get(&key_for(&settings, &w)), SPACES_AT)));
                out.push(Jv::Obj(o));
            }
            // Taken back: stamped, but no list under any id of the child.
            for (child, raw) in settings.iter() {
                if !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
                    continue;
                }
                let w = of(child);
                if w.aliases.iter().any(|a| held(&spaces, a)) {
                    continue;
                }
                let at = stamp_of(Some(raw), SPACES_AT);
                if !at.is_empty() {
                    let mut o = JsObject::new();
                    o.set("childId", Jv::s(child));
                    o.set("ids", Jv::Null);
                    o.set("at", Jv::s(&at));
                    out.push(Jv::Obj(o));
                }
            }
            json!(Jv::Arr(out).text())
        }
        Query::ScopeSpaces { raw } => {
            // `JSON.parse(raw ?? "[]")`, a list, only entries with a text id.
            let list = match Jv::parse(raw.as_deref().unwrap_or("[]")) {
                Some(Jv::Arr(items)) => items.into_iter().filter(|s| s.truthy() && s.get("id").is_some_and(|i| i.as_str().is_some())).collect(),
                _ => Vec::new(),
            };
            json!(Jv::Arr(list).text())
        }
        Query::ScopeFilter { list, spaces, guardians } => {
            let Some(list) = list else { return Ok(Value::Null) };
            let mut out: Vec<Jv> = Vec::new();
            for id in &list {
                push_unique(&mut out, Jv::from_value(id));
            }
            for space in spaces_of(&spaces)? {
                if let Some(id) = space_id(&space) {
                    if !has_any_device(&space, &guardians)? {
                        push_unique(&mut out, id);
                    }
                }
            }
            json!(Jv::Arr(out).text())
        }
        Query::Hidden { list, spaces, guardians } => {
            let Some(list) = list else { return Ok(json!([])) };
            let allowed: Vec<Jv> = list.iter().map(Jv::from_value).collect();
            let mut out = Vec::new();
            for space in spaces_of(&spaces)? {
                let Some(id) = space_id(&space) else { continue };
                if allowed.iter().any(|a| same_value(a, &id)) || !has_any_device(&space, &guardians)? {
                    continue;
                }
                let name = match space.get("name") {
                    Some(n @ Jv::Str(_)) => n.to_value(),
                    _ => json!(""),
                };
                out.push(json!({ "id": id.to_value(), "name": name }));
            }
            json!(out)
        }
        Query::Shared { spaces, children } => {
            let ids: Vec<String> = children.iter().filter(|c| Jv::from_value(c).truthy()).filter_map(|c| c.as_str().map(str::to_string)).collect();
            let mut out = Vec::new();
            for (n, space) in spaces_of(&spaces)?.iter().enumerate() {
                if has_any_device(space, &ids)? {
                    out.push(n);
                }
            }
            json!(out)
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::Write { who, patch, at } => {
            if who.child.is_empty() {
                return Ok((json!({ "ok": false, "items": [] }), false));
            }
            let Some(Jv::Obj(patch)) = Jv::parse(&patch) else { return Err(CoreError::Format("guardian mirror: `patch` is no object".into())) };
            let mut ok = true;
            let mut items = Vec::new();
            for (key, value) in patch.iter() {
                if !is_mirror_key(key) {
                    continue;
                }
                if !put_setting(cx, &who, key, Some(value.clone()), &at) {
                    ok = false;
                    continue;
                }
                items.push(item(&who, key, value, &at));
            }
            json!({ "ok": ok, "items": items })
        }
        Action::Adopt { who, key, value, at } => {
            let value = match value {
                None => None,
                Some(t) => Some(Jv::parse(&t).ok_or_else(|| CoreError::Format("guardian mirror: `value` is no JSON text".into()))?),
            };
            json!(adopt(cx, &who, &key, value, &at))
        }
        Action::WriteSpaces { who, ids, at } => {
            let Ok(ids) = list_or_null(&ids) else { return Ok((json!(false), false)) };
            if who.child.is_empty() {
                return Ok((json!(false), false));
            }
            json!(put_spaces(cx, &who, ids.map(Jv::Arr), &at))
        }
        Action::AdoptSpaces { who, ids, at } => {
            let Ok(ids) = list_or_null(&ids) else { return Ok((json!(false), false)) };
            json!(adopt_spaces(cx, &who, ids, &at))
        }
        Action::Reported { who, kind, payload, at, reward, levels } => {
            if kind == SPACES_AT {
                let ids = match Jv::parse(&payload) {
                    Some(Jv::Null) => None,
                    Some(Jv::Arr(a)) => Some(a.into_iter().filter(|x| matches!(x, Jv::Str(_))).collect::<Vec<_>>()),
                    _ => return Ok((Value::Null, false)),
                };
                if !adopt_spaces(cx, &who, ids.clone(), &at) {
                    return Ok((Value::Null, false));
                }
                json!({ "pot": "spaces", "item": { "childId": who.child, "ids": ids.map(|l| Jv::Arr(l).to_value()), "at": at } })
            } else {
                if !is_mirror_key(&kind) {
                    return Ok((Value::Null, false));
                }
                let Some(value) = parse_reported(&kind, &payload, reward.as_deref(), &levels) else { return Ok((Value::Null, false)) };
                if !adopt(cx, &who, &kind, Some(value.clone()), &at) {
                    return Ok((Value::Null, false));
                }
                json!({ "pot": "setting", "item": item(&who, &kind, &value, &at) })
            }
        }
        Action::Drop { keep } => {
            let mut changed = false;
            for key in [&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, &keys::AREGOLAND_CHILD_VISIBLE_SPACES] {
                let mut map = read_map(cx, key);
                let gone: Vec<String> = map.keys().filter(|id| !keep.iter().any(|k| k == id)).map(str::to_string).collect();
                if gone.is_empty() {
                    continue;
                }
                for id in &gone {
                    map.remove(id);
                }
                if write_map(cx, key, map) {
                    changed = true;
                }
            }
            json!(changed)
        }
    };
    Ok((answer, false))
}
