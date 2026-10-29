//! The Kreis area switches (card 11 11.17, 757/2950c/3329at/3382ap), moved
//! into the core from `src/app/lib/group-areas.ts` and
//! `src/app/lib/group-area-gate.ts` (4005, part of 3642x). The two web files
//! are adapters over this since; they keep the change event, the device
//! sync's pot `group_areas` and its broadcasts, and the send event to the
//! members.
//!
//! Four records:
//!
//! * `aregoland_group_area_config` — `{ <groupId>: {groupId, enabled,
//!   updatedAt, setBy} }`, the areas a group OFFERS. A shared property: the
//!   owner switches, every member's card follows, last writer wins over
//!   `updatedAt` read as milliseconds with the stamp rule of 2950c
//!   ([`super::stamp`]). From a member, `setBy` is the bound sender, never
//!   what the packet claims.
//! * `aregoland_group_area_hidden`, `aregoland_group_area_order` — `{
//!   <groupId>: [area…] }`, MY hiding and MY order. They never travel.
//! * `aregoland_group_areas_pending_<room>` — the states still to be sent to
//!   a member's device on that line, one per group.
//!
//! The owner gate ([`may_change`], 3329at): only the entry with the role
//! `owner` in this device's member list (card 11's `groups`, read from the
//! store), or a device the web proves to be that owner's account
//! (`isSenderAccountProven`, asked with `{need}` through [`Ask`]).
//!
//! It lives in the START module beside `groups` (card 0.134.5): the
//! receivers, the group packets' meta (`groupWireMeta`), a group's teardown
//! and move and the sync pot read and write it synchronously from the start.
//!
//! The stores are read the way JavaScript read them: a stored text that is
//! no JSON object reads as `{}`, any value may stand under a group; where the
//! web code threw a `TypeError` (a `null` in a pending list) the core refuses
//! with the card 4 rule the adapter throws as `TypeError`. A group id named
//! like a member of `Object.prototype` reads as its function (a function is
//! truthy, has no members and `JSON.stringify` leaves it out) or, for
//! `__proto__`, as `Object.prototype` itself.

use serde_json::{json, Value};

use super::ask::{Ask, Run};
use super::groups::{self, iso};
use super::stamp;
use crate::cards::people::js;
use crate::doors::{families, keys, LocalKey};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// `GROUP_AREA_KEYS`: every area in the order a group card shows it.
pub const AREA_KEYS: [&str; 11] = ["events", "tasks", "lists", "moments", "pinboard", "costs", "budget", "polls", "bring", "food", "timetable"];

/// The function names `Object.prototype` answers (`__proto__` aside).
const PROTO_FUNCTIONS: [&str; 11] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "toLocaleString",
];

#[derive(Debug, Clone)]
pub enum SwitchesAction {
    /// `setGroupAreaEnabled(id, area, on, setBy)`.
    Set { id: String, area: String, on: bool, set_by: String },
    /// `setGroupAreasEnabled(id, areas, setBy)`.
    SetAll { id: String, areas: Vec<String>, set_by: String },
    /// `applyIncomingGroupAreaConfig(incoming, sender)` — `incoming` as JSON text.
    Apply { incoming: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// `applyGroupAreasFromWire(id, wire, sender)` — the owner gate, then [`Self::Apply`].
    FromWire { id: String, wire: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// `setGroupAreaHidden(id, area, hidden)`.
    Hide { id: String, area: String, hidden: bool },
    /// `setGroupAreaOrder(id, order)`.
    SetOrder { id: String, order: Vec<String> },
    /// `resetGroupAreaOrder(id)`.
    ResetOrder { id: String },
    /// `removeGroupAreaState(id)`; `applying` = a removal note of my own device is applied.
    Remove { id: String, applying: bool },
    /// `moveGroupAreaState(from, to)`.
    Move { from: String, to: String },
    /// `addGroupAreasPending(room, config)` — `config` as JSON text.
    AddPending { room: String, config: String },
    /// `removeGroupAreasPending(room, id, updatedAt)`.
    RemovePending { room: String, id: String, updated_at: String },
}

#[derive(Debug, Clone)]
pub enum SwitchesQuery {
    /// `loadGroupAreaConfig(id)`.
    Config { id: String },
    /// `enabledGroupAreas(id)`.
    Enabled { id: String },
    /// `hiddenGroupAreas(id)`.
    Hidden { id: String },
    /// `groupAreaOrder(id)`.
    Order { id: String },
    /// `isDefaultGroupAreaOrder(id)`.
    IsDefault { id: String },
    /// `visibleGroupAreas(id, activity)` — `activity` as JSON text.
    Visible { id: String, activity: String },
    /// `mayChangeGroupAreas(id, sender)`.
    MayChange { id: String, sender: String, answers: Option<Value> },
    /// The pot's `readState`: every stored config.
    State {},
    /// `id in configs` (the pot's removal note).
    Has { id: String },
    /// `loadGroupAreasPending(room)`.
    Pending { room: String },
    /// `listGroupAreasPendingRooms()`.
    Rooms {},
}

fn strings(m: &mut Members, k: &str) -> Result<Vec<String>, String> {
    m.strings(k)
}

impl SwitchesAction {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (op, mut m) = Members::tagged(v, "op", "areaSwitches action")?;
        // Every action comes through the adapters' asking loop (`circleAct`);
        // only the two that ask use the answers.
        let answers = m.value("answers");
        let a = match op.as_str() {
            "set" => SwitchesAction::Set { id: m.string("id")?, area: m.string("area")?, on: m.bool("on")?, set_by: m.string("setBy")? },
            "setAll" => SwitchesAction::SetAll { id: m.string("id")?, areas: strings(&mut m, "areas")?, set_by: m.string("setBy")? },
            "apply" => SwitchesAction::Apply { incoming: m.opt_string("incoming")?, sender: m.opt_string("sender")?, answers },
            "fromWire" => SwitchesAction::FromWire { id: m.string("id")?, wire: m.opt_string("wire")?, sender: m.opt_string("sender")?, answers },
            "hide" => SwitchesAction::Hide { id: m.string("id")?, area: m.string("area")?, hidden: m.bool("hidden")? },
            "setOrder" => SwitchesAction::SetOrder { id: m.string("id")?, order: strings(&mut m, "order")? },
            "resetOrder" => SwitchesAction::ResetOrder { id: m.string("id")? },
            "remove" => SwitchesAction::Remove {
                id: m.string("id")?,
                applying: match m.value("applying") {
                    None | Some(Value::Null) => false,
                    Some(Value::Bool(b)) => b,
                    Some(_) => return Err("areaSwitches: `applying` is no boolean".into()),
                },
            },
            "move" => SwitchesAction::Move { from: m.string("from")?, to: m.string("to")? },
            "addPending" => SwitchesAction::AddPending { room: m.string("room")?, config: m.string("config")? },
            "removePending" => SwitchesAction::RemovePending { room: m.string("room")?, id: m.string("id")?, updated_at: m.string("updatedAt")? },
            other => return Err(format!("areaSwitches action: unknown op `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl SwitchesQuery {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (q, mut m) = Members::tagged(v, "q", "areaSwitches query")?;
        let out = match q.as_str() {
            "config" => SwitchesQuery::Config { id: m.string("id")? },
            "enabled" => SwitchesQuery::Enabled { id: m.string("id")? },
            "hidden" => SwitchesQuery::Hidden { id: m.string("id")? },
            "order" => SwitchesQuery::Order { id: m.string("id")? },
            "isDefault" => SwitchesQuery::IsDefault { id: m.string("id")? },
            "visible" => SwitchesQuery::Visible { id: m.string("id")?, activity: m.string("activity")? },
            "mayChange" => SwitchesQuery::MayChange { id: m.string("id")?, sender: m.string("sender")?, answers: m.value("answers") },
            "state" => SwitchesQuery::State {},
            "has" => SwitchesQuery::Has { id: m.string("id")? },
            "pending" => SwitchesQuery::Pending { room: m.string("room")? },
            "rooms" => SwitchesQuery::Rooms {},
            other => return Err(format!("areaSwitches query: unknown q `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the records as JavaScript reads them ────────────────────────────────────

/// `JSON.parse(readLocal(key) ?? "{}")`, kept only when it is a plain object.
fn read_map(cx: &Context, key: &LocalKey) -> Jv {
    match js::read(cx, key).as_deref().and_then(Jv::parse) {
        Some(v @ Jv::Obj(_)) => v,
        _ => Jv::Obj(Jv::obj()),
    }
}

fn configs(cx: &Context) -> Jv {
    read_map(cx, &keys::AREGOLAND_GROUP_AREA_CONFIG)
}

/// `writeLocal(key, JSON.stringify(map))`: `true` = stored.
fn write_map(cx: &Context, key: &LocalKey, map: &Jv) -> bool {
    js::write(cx, key, &map.text())
}

/// What `map[id]` holds for an own member, `None` otherwise.
fn own(map: &Jv, id: &str) -> Option<Jv> {
    match map {
        Jv::Obj(o) => o.get(id).cloned(),
        _ => None,
    }
}

/// `map[id] = v` on a plain object: `__proto__` without an own member sets the
/// prototype, which no write keeps.
fn put(map: &mut Jv, id: &str, v: Jv) -> Result<(), CoreError> {
    if id == "__proto__" && own(map, id).is_none() {
        return Ok(());
    }
    js::set_member(map, id, v)
}

/// `map[to] = map[from]` where `map[from]` is no own member: a function is
/// left out by `JSON.stringify` (the member `to` goes), `Object.prototype`
/// stands as `{}`.
fn put_inherited(map: &mut Jv, from: &str, to: &str) -> Result<(), CoreError> {
    if PROTO_FUNCTIONS.contains(&from) {
        if to != "__proto__" {
            js::delete_member(map, to)?;
        }
        return Ok(());
    }
    put(map, to, Jv::Obj(Jv::obj()))
}

/// `sanitize(keys)`: the known areas of an array, once each, in its order.
fn sanitize(v: Option<&Jv>) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    if let Some(Jv::Arr(a)) = v {
        for k in a {
            if let Some(&known) = AREA_KEYS.iter().find(|n| k.is_str(n)) {
                if !out.contains(&known) {
                    out.push(known);
                }
            }
        }
    }
    out
}

/// `GROUP_AREA_KEYS.filter((k) => list.includes(k))`.
fn canonical<S: AsRef<str>>(list: &[S]) -> Vec<&'static str> {
    AREA_KEYS.iter().copied().filter(|k| list.iter().any(|x| x.as_ref() == *k)).collect()
}

fn keys_jv(list: &[&str]) -> Jv {
    Jv::Arr(list.iter().map(|k| Jv::s(k)).collect())
}

/// `readConfigs()[id]?.enabled` sanitized.
fn enabled_in(map: &Jv, id: &str) -> Result<Vec<&'static str>, CoreError> {
    let entry = groups::get(map, id)?;
    Ok(sanitize(groups::chain(entry.as_ref(), "enabled")?.as_ref()))
}

/// `sanitize(readX()[id])` of a personal record.
fn personal(cx: &Context, key: &LocalKey, id: &str) -> Result<Vec<&'static str>, CoreError> {
    Ok(sanitize(groups::get(&read_map(cx, key), id)?.as_ref()))
}

/// `{groupId, enabled, updatedAt: now, setBy}`.
fn config_of(cx: &Context, id: &str, enabled: &[&str], set_by: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("groupId", Jv::s(id));
    o.set("enabled", keys_jv(enabled));
    o.set("updatedAt", iso(cx.clock.now() as f64));
    o.set("setBy", Jv::s(set_by));
    Jv::Obj(o)
}

/// Store a new own config; `None` when the store refused it (1409f).
fn store_config(cx: &Context, id: &str, config: Jv) -> Result<Option<Jv>, CoreError> {
    let mut map = configs(cx);
    put(&mut map, id, config.clone())?;
    Ok(write_map(cx, &keys::AREGOLAND_GROUP_AREA_CONFIG, &map).then_some(config))
}

fn order_of(stored: Vec<&'static str>) -> Vec<&'static str> {
    if stored.is_empty() {
        return AREA_KEYS.to_vec();
    }
    let mut full = stored.clone();
    full.extend(AREA_KEYS.iter().copied().filter(|k| !stored.contains(k)));
    full
}

// ── the shared switches ─────────────────────────────────────────────────────

fn set_enabled(cx: &Context, id: &str, area: &str, on: bool, set_by: &str) -> Result<Option<Jv>, CoreError> {
    let current = enabled_in(&configs(cx), id)?;
    let has = current.iter().any(|k| *k == area);
    if on == has {
        return Ok(None);
    }
    let next: Vec<&str> = if on { current.iter().copied().chain(std::iter::once(area)).collect() } else { current.iter().copied().filter(|k| *k != area).collect() };
    let config = config_of(cx, id, &canonical(&next), set_by);
    store_config(cx, id, config)
}

/// `applyIncomingGroupAreaConfig(incoming, sender)`: `true` = taken and stored.
fn apply(cx: &Context, ask: &mut Ask, incoming: Option<&Jv>, sender: Option<&str>) -> Run<bool> {
    let Some(inc) = incoming.filter(|v| v.truthy()) else { return Ok(false) };
    let group_id = groups::member(inc, "groupId")?;
    let Some(Jv::Str(gid)) = group_id else { return Ok(false) };
    let updated_at = groups::member(inc, "updatedAt")?;
    let now = cx.clock.now() as f64;
    if !stamp::acceptable(ask, updated_at.as_ref(), now) {
        return Ok(false);
    }
    let id = crate::jsv::jv::lossy(&gid);
    let mut map = configs(cx);
    if let Some(local) = groups::get(&map, &id)?.filter(Jv::truthy) {
        let here = groups::member(&local, "updatedAt")?;
        if !stamp::newer(ask, updated_at.as_ref(), here.as_ref(), now) {
            return Ok(false);
        }
    }
    ask.check()?;
    let set_by = match sender {
        Some(s) => Jv::s(s),
        None => match groups::member(inc, "setBy")? {
            Some(v @ Jv::Str(_)) => v,
            _ => Jv::s(""),
        },
    };
    let mut o = Jv::obj();
    o.set("groupId", Jv::Str(gid));
    o.set("enabled", keys_jv(&sanitize(groups::member(inc, "enabled")?.as_ref())));
    o.set("updatedAt", updated_at.expect("an acceptable stamp is a string"));
    o.set("setBy", set_by);
    put(&mut map, &id, Jv::Obj(o))?;
    Ok(write_map(cx, &keys::AREGOLAND_GROUP_AREA_CONFIG, &map))
}

/// `mayChangeGroupAreas(id, sender)` (3329at): the owner in my member list,
/// or a device proven to be the owner's account.
fn may_change(cx: &Context, ask: &mut Ask, id: &str, sender: &str) -> Run<bool> {
    if id.is_empty() || sender.is_empty() {
        return Ok(false);
    }
    let sender_jv = Jv::s(sender);
    for m in groups::load_members(cx, id)? {
        if !js::is_text(groups::member(&m, "role")?.as_ref(), "owner") {
            continue;
        }
        let device = groups::member(&m, "deviceId")?;
        if js::is_text(device.as_ref(), sender) || ask.account_proven(device.as_ref(), Some(&sender_jv)) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `applyGroupAreasFromWire(id, wire, sender)` (3382ap).
fn from_wire(cx: &Context, ask: &mut Ask, id: &str, wire: Option<&Jv>, sender: Option<&str>) -> Run<bool> {
    let Some(w) = wire.filter(|v| matches!(v, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(false) };
    let Some(sender) = sender.filter(|s| !s.is_empty()) else { return Ok(false) };
    let enabled = groups::member(w, "enabled")?;
    let updated_at = groups::member(w, "updatedAt")?;
    let (Some(Jv::Arr(list)), Some(stamp @ Jv::Str(_))) = (enabled, updated_at) else { return Ok(false) };
    if !may_change(cx, ask, id, sender)? {
        return Ok(false);
    }
    let mut o = Jv::obj();
    o.set("groupId", Jv::s(id));
    o.set("enabled", Jv::Arr(list.into_iter().filter(|k| matches!(k, Jv::Str(_))).collect()));
    o.set("updatedAt", stamp);
    o.set("setBy", Jv::s(sender));
    apply(cx, ask, Some(&Jv::Obj(o)), Some(sender))
}

// ── the personal records ────────────────────────────────────────────────────

/// `setGroupAreaHidden(id, area, hidden)`: `true` = the change event fires.
fn hide(cx: &Context, id: &str, area: &str, hidden: bool) -> Result<bool, CoreError> {
    let key = &keys::AREGOLAND_GROUP_AREA_HIDDEN;
    let mut map = read_map(cx, key);
    let current = sanitize(groups::get(&map, id)?.as_ref());
    let has = current.iter().any(|k| *k == area);
    if hidden == has {
        return Ok(false);
    }
    let next: Vec<&str> = if hidden { current.iter().copied().chain(std::iter::once(area)).collect() } else { current.iter().copied().filter(|k| *k != area).collect() };
    if next.is_empty() {
        js::delete_member(&mut map, id)?;
    } else {
        put(&mut map, id, keys_jv(&canonical(&next)))?;
    }
    write_map(cx, key, &map);
    Ok(true)
}

/// `setGroupAreaOrder(id, order)`: `true` = the change event fires.
fn set_order(cx: &Context, id: &str, order: &[String]) -> Result<bool, CoreError> {
    if id.is_empty() {
        return Ok(false);
    }
    let clean = sanitize(Some(&Jv::Arr(order.iter().map(|s| Jv::s(s)).collect())));
    let full = order_of(clean);
    let key = &keys::AREGOLAND_GROUP_AREA_ORDER;
    let mut map = read_map(cx, key);
    if full == AREA_KEYS {
        if !js::has_in(&map, id)? {
            return Ok(false);
        }
        js::delete_member(&mut map, id)?;
    } else {
        put(&mut map, id, keys_jv(&full))?;
    }
    write_map(cx, key, &map);
    Ok(true)
}

/// `resetGroupAreaOrder(id)`: `true` = the change event fires.
fn reset_order(cx: &Context, id: &str) -> Result<bool, CoreError> {
    let key = &keys::AREGOLAND_GROUP_AREA_ORDER;
    let mut map = read_map(cx, key);
    if !js::has_in(&map, id)? {
        return Ok(false);
    }
    js::delete_member(&mut map, id)?;
    write_map(cx, key, &map);
    Ok(true)
}

/// `visibleGroupAreas(id, activity)`: switched on or active, not hidden, in my order.
fn visible(cx: &Context, id: &str, activity: &Jv) -> Result<Vec<&'static str>, CoreError> {
    let enabled = enabled_in(&configs(cx), id)?;
    let hidden = personal(cx, &keys::AREGOLAND_GROUP_AREA_HIDDEN, id)?;
    let order = order_of(personal(cx, &keys::AREGOLAND_GROUP_AREA_ORDER, id)?);
    let mut out = Vec::new();
    for k in order {
        let active = matches!(groups::get(activity, k)?, Some(Jv::Bool(true)));
        if (enabled.contains(&k) || active) && !hidden.contains(&k) {
            out.push(k);
        }
    }
    Ok(out)
}

// ── the pending outbox per line ─────────────────────────────────────────────

fn pending_key(room: &str) -> LocalKey {
    families::AREGOLAND_GROUP_AREAS_PENDING_.key(room)
}

/// `readLocalList(PENDING_PREFIX + room)`: the stored array, `[]` for anything else.
fn pending(cx: &Context, room: &str) -> Vec<Jv> {
    match js::read(cx, &pending_key(room)).as_deref().filter(|t| !t.is_empty()).and_then(Jv::parse) {
        Some(Jv::Arr(items)) => items,
        _ => Vec::new(),
    }
}

/// `writeLocalList(key, items)`: an empty list goes; `true` = stored.
fn write_pending(cx: &Context, room: &str, items: Vec<Jv>) -> bool {
    let key = pending_key(room);
    if items.is_empty() {
        js::drop(cx, &key);
        return true;
    }
    js::write(cx, &key, &Jv::Arr(items).text())
}

/// `listGroupAreasPendingRooms()`.
fn rooms(cx: &Context) -> Vec<String> {
    let prefix = families::AREGOLAND_GROUP_AREAS_PENDING_.prefix();
    cx.store.members(&families::AREGOLAND_GROUP_AREAS_PENDING_).unwrap_or_default().iter().map(|k| k.name()[prefix.len()..].to_string()).collect()
}

/// `items.filter((c) => keep(c))` over `c.groupId` — a `null` throws.
fn filter_pending(items: &[Jv], mut keep: impl FnMut(&Jv) -> Result<bool, CoreError>) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::with_capacity(items.len());
    for c in items {
        if keep(c)? {
            out.push(c.clone());
        }
    }
    Ok(out)
}

fn add_pending(cx: &Context, room: &str, config: &Jv) -> Result<bool, CoreError> {
    let rest = filter_pending(&pending(cx, room), |c| Ok(!js::same(groups::member(c, "groupId")?.as_ref(), groups::member(config, "groupId")?.as_ref())))?;
    let mut next = rest;
    next.push(config.clone());
    Ok(write_pending(cx, room, next))
}

fn remove_pending(cx: &Context, room: &str, id: &str, updated_at: &str) -> Result<(), CoreError> {
    let rest = filter_pending(&pending(cx, room), |c| {
        Ok(!(js::is_text(groups::member(c, "groupId")?.as_ref(), id) && js::is_text(groups::member(c, "updatedAt")?.as_ref(), updated_at)))
    })?;
    write_pending(cx, room, rest);
    Ok(())
}

// ── a group's clean-up and move ─────────────────────────────────────────────

/// `removeGroupAreaState(id)`: what the adapter does after it — the change
/// event, the removal note to my devices, and the `TypeError` a pending list
/// threw after the records were written.
fn remove(cx: &Context, id: &str, applying: bool) -> Result<Value, CoreError> {
    if id.is_empty() {
        return Ok(json!({ "notify": false, "syncRemove": false }));
    }
    let mut map = configs(cx);
    let mut had_config = js::has_in(&map, id)?;
    if had_config {
        js::delete_member(&mut map, id)?;
        if !write_map(cx, &keys::AREGOLAND_GROUP_AREA_CONFIG, &map) {
            had_config = false;
        }
    }
    let mut had_personal = false;
    for key in [&keys::AREGOLAND_GROUP_AREA_HIDDEN, &keys::AREGOLAND_GROUP_AREA_ORDER] {
        let mut map = read_map(cx, key);
        if js::has_in(&map, id)? {
            had_personal = true;
            js::delete_member(&mut map, id)?;
            write_map(cx, key, &map);
        }
    }
    let mut out = json!({ "notify": had_config || had_personal, "syncRemove": had_config && !applying });
    for room in rooms(cx) {
        let items = pending(cx, &room);
        match filter_pending(&items, |c| Ok(!js::is_text(groups::member(c, "groupId")?.as_ref(), id))) {
            Ok(keep) => {
                if keep.len() != items.len() {
                    write_pending(cx, &room, keep);
                }
            }
            Err(CoreError::Refused(r)) if r == js::TYPE_ERROR => {
                out["throws"] = json!("TypeError");
                break;
            }
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

/// `moveGroupAreaState(from, to)` (1414): `n` records rewritten, and the
/// config the device sync announces under the new id.
fn move_state(cx: &Context, from: &str, to: &str) -> Result<Value, CoreError> {
    if from.is_empty() || to.is_empty() || from == to {
        return Ok(json!({ "n": 0 }));
    }
    let mut n = 0;
    let mut out = json!({});
    let mut map = configs(cx);
    if let Some(config) = groups::get(&map, from)?.filter(Jv::truthy) {
        let mut moved = config.spread();
        moved.set("groupId", Jv::s(to));
        moved.set("updatedAt", iso(cx.clock.now() as f64));
        let moved = Jv::Obj(moved);
        js::delete_member(&mut map, from)?;
        put(&mut map, to, moved.clone())?;
        if write_map(cx, &keys::AREGOLAND_GROUP_AREA_CONFIG, &map) {
            n += 1;
            out["moved"] = json!(moved.text());
        }
    }
    for key in [&keys::AREGOLAND_GROUP_AREA_HIDDEN, &keys::AREGOLAND_GROUP_AREA_ORDER] {
        let mut map = read_map(cx, key);
        if js::has_in(&map, from)? {
            match own(&map, from) {
                Some(v) => put(&mut map, to, v)?,
                None => put_inherited(&mut map, from, to)?,
            }
            js::delete_member(&mut map, from)?;
            if write_map(cx, key, &map) {
                n += 1;
            }
        }
    }
    out["n"] = json!(n);
    Ok(out)
}

// ── the JSON face ───────────────────────────────────────────────────────────

fn parsed(t: Option<&str>) -> Result<Option<Jv>, CoreError> {
    match t {
        None => Ok(None),
        Some(t) => Ok(Some(js::parse(t)?)),
    }
}

fn names(list: &[&str]) -> Value {
    json!(list)
}

pub fn act(cx: &Context, a: SwitchesAction) -> Result<Value, CoreError> {
    Ok(match a {
        SwitchesAction::Set { id, area, on, set_by } => match set_enabled(cx, &id, &area, on, &set_by)? {
            Some(c) => json!(c.text()),
            None => Value::Null,
        },
        SwitchesAction::SetAll { id, areas, set_by } => {
            let config = config_of(cx, &id, &canonical(&areas), &set_by);
            match store_config(cx, &id, config)? {
                Some(c) => json!(c.text()),
                None => Value::Null,
            }
        }
        SwitchesAction::Apply { incoming, sender, answers } => {
            let incoming = parsed(incoming.as_deref())?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = apply(cx, &mut ask, incoming.as_ref(), sender.as_deref()).map(|b| json!(b));
            ask.finish(r)?
        }
        SwitchesAction::FromWire { id, wire, sender, answers } => {
            let wire = parsed(wire.as_deref())?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = from_wire(cx, &mut ask, &id, wire.as_ref(), sender.as_deref()).map(|b| json!(b));
            ask.finish(r)?
        }
        SwitchesAction::Hide { id, area, hidden } => json!(hide(cx, &id, &area, hidden)?),
        SwitchesAction::SetOrder { id, order } => json!(set_order(cx, &id, &order)?),
        SwitchesAction::ResetOrder { id } => json!(reset_order(cx, &id)?),
        SwitchesAction::Remove { id, applying } => remove(cx, &id, applying)?,
        SwitchesAction::Move { from, to } => move_state(cx, &from, &to)?,
        SwitchesAction::AddPending { room, config } => json!(add_pending(cx, &room, &js::parse(&config)?)?),
        SwitchesAction::RemovePending { room, id, updated_at } => {
            remove_pending(cx, &room, &id, &updated_at)?;
            Value::Null
        }
    })
}

pub fn query(cx: &Context, q: SwitchesQuery) -> Result<Value, CoreError> {
    Ok(match q {
        SwitchesQuery::Config { id } => match own(&configs(cx), &id) {
            None | Some(Jv::Null) => Value::Null,
            Some(c) => json!(c.text()),
        },
        SwitchesQuery::Enabled { id } => names(&enabled_in(&configs(cx), &id)?),
        SwitchesQuery::Hidden { id } => names(&personal(cx, &keys::AREGOLAND_GROUP_AREA_HIDDEN, &id)?),
        SwitchesQuery::Order { id } => names(&order_of(personal(cx, &keys::AREGOLAND_GROUP_AREA_ORDER, &id)?)),
        SwitchesQuery::IsDefault { id } => json!(order_of(personal(cx, &keys::AREGOLAND_GROUP_AREA_ORDER, &id)?) == AREA_KEYS),
        SwitchesQuery::Visible { id, activity } => names(&visible(cx, &id, &js::parse(&activity)?)?),
        SwitchesQuery::MayChange { id, sender, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = may_change(cx, &mut ask, &id, &sender).map(|b| json!(b));
            ask.finish(r)?
        }
        SwitchesQuery::State {} => match configs(cx) {
            Jv::Obj(o) => Value::Array(o.iter().map(|(_, c)| json!(c.text())).collect()),
            _ => Value::Array(Vec::new()),
        },
        SwitchesQuery::Has { id } => json!(js::has_in(&configs(cx), &id)?),
        SwitchesQuery::Pending { room } => json!(Jv::Arr(pending(cx, &room)).text()),
        SwitchesQuery::Rooms {} => json!(rooms(cx)),
    })
}
