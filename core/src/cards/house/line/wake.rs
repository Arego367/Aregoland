//! Wake-up calls out of a house (cover 880, 1296; `space-wake.ts`, and the
//! wake preference of `spaces-domain.ts`): with the app closed the recipient
//! can no longer filter, so the SENDER must not wake in the first place.
//! Every member publishes their preference for a house in the roster
//! (`SpaceMember.wake`, unsigned on purpose — it only makes a device quieter
//! or louder for its own person), and the sender reads it before waking.
//!
//! * `normalizeSpaceWakePref` / `mayWake` (and `memberWakePref` on them,
//!   which the web keeps as `normalizeSpaceWakePref(member?.wake)`) — the one rule,
//!   asked by the running app's notices and by the sender alike. Unknown or
//!   missing is „Nur Erwähnungen", never „Alle".
//! * `selectSpaceWakeTargets` — whom one event wakes: class beats
//!   preference, important first, the cap roams with a pointer per house,
//!   the call reaches the PERSON (breadth-first over their proven devices).
//! * `wakeSpaceMembers` (action) — the selection on the stored pointer
//!   `aregoland_space_wake_cursor`, moved on by the people reached.
//! * `publishSpaceWakePref` / `reassertSpaceWakePref` (actions) — the own
//!   preference into the own member entry of the roster and the members it
//!   goes to directly (the founder first, then the most recently active, at
//!   most 50); `applyIncomingWakePref` (action) — a member's own preference
//!   from any of its proven devices, never this device's own, its stamp
//!   clamped against the future; `isSpaceWakePrefMessage`.
//!
//! The roster writes touch nothing else of the house (no version, no probe)
//! and read the stored houses raw, not through the loader (a write-back of
//! the loader's lifts would materialize old records). An action that needs
//! an answer of the web (`Date.parse` beyond ISO, this device's identity in
//! the house) answers `{need}` and writes nothing until it is asked again.

use serde_json::{json, Value};

use super::super::js::{self, answer, R};
use super::super::sync::ask::{iso_of, Ask};
use super::super::sync::members::{self as mb, device_ids, dot, has_device, opt, same, truthy};
use super::super::sync::roster::narrow;
use crate::cards::people::js::{self as pjs};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// `SPACE_WAKE_BUDGET` (`push-wakeup.ts`): the house's share of the server's
/// five wake-up calls per minute and sender.
pub const SPACE_WAKE_BUDGET: f64 = 2.0;
/// `WAKE_PREF_DIRECT_FANOUT_MAX`.
pub const DIRECT_FANOUT_MAX: usize = 50;
const DEFAULT_PREF: &str = "mentions";
const FIVE_MIN_MS: f64 = 5.0 * 60.0 * 1000.0;

pub fn query(cx: &Context, op: &str, m: &mut Members) -> Option<R<Value>> {
    let mut r = || -> R<Value> {
        Ok(match op {
            "normalizeSpaceWakePref" => Value::String(normalize(js::arg(m, "value")?.as_ref()).into()),
            "mayWake" => {
                let (pref, cls) = (js::arg(m, "pref")?, js::arg(m, "cls")?);
                Value::Bool(may_wake(pref.as_ref(), cls.as_ref()))
            }
            "selectSpaceWakeTargets" => {
                let (space, me, targets, cursor) = (js::arg(m, "space")?, js::arg(m, "selfDeviceId")?, js::arg(m, "targets")?, js::arg(m, "cursor")?);
                let cap = js::arg(m, "cap")?;
                let cap = match cap { None => SPACE_WAKE_BUDGET, c => pjs::number(c.as_ref()) };
                select(space.as_ref(), me.as_ref(), targets.as_ref(), cursor.as_ref(), cap)?.value()
            }
            "isSpaceWakePrefMessage" => Value::Bool(is_message(js::arg(m, "payload")?.as_ref())),
            // The pointer as `readCursors()[spaceId] ?? 0` gives it.
            "spaceWakeCursor" => answer(Some(cursor_of(cx, js::arg(m, "spaceId")?.as_ref())?)),
            _ => return Err(super::super::unknown("line", op)),
        })
    };
    match op {
        "normalizeSpaceWakePref" | "mayWake" | "selectSpaceWakeTargets" | "isSpaceWakePrefMessage" | "spaceWakeCursor" => Some(r()),
        _ => None,
    }
}

pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    let answers = m.opt_value("answers").map_err(super::super::bad)?;
    let mut ask = Ask::new(answers).map_err(super::super::bad)?;
    let out = match op {
        "wakeSpaceMembers" => {
            let (space, me, targets, cap) = (js::arg(m, "space")?, js::arg(m, "selfDeviceId")?, js::arg(m, "targets")?, js::arg(m, "cap")?);
            let cap = match cap { None => SPACE_WAKE_BUDGET, c => pjs::number(c.as_ref()) };
            wake_members(cx, space.as_ref(), me.as_ref(), targets.as_ref(), cap)?
        }
        "publishSpaceWakePref" => {
            let (id, wake) = (js::arg(m, "spaceId")?, js::arg(m, "wake")?);
            publish(cx, &mut ask, id.as_ref(), wake, None)?
        }
        "reassertSpaceWakePref" => {
            let (id, pref) = (js::arg(m, "spaceId")?, js::arg(m, "localPref")?);
            publish(cx, &mut ask, id.as_ref(), pref.clone(), Some(pref.as_ref()))?
        }
        "applyIncomingWakePref" => {
            let (payload, sender) = (js::arg(m, "payload")?, js::arg(m, "senderDeviceId")?);
            Value::Bool(apply_incoming(cx, &mut ask, payload.as_ref(), sender.as_ref())?)
        }
        "resetSpaceWakeCursorForTests" => {
            pjs::drop(cx, &keys::AREGOLAND_SPACE_WAKE_CURSOR);
            Value::Null
        }
        _ => return Err(super::super::unknown("line", op)),
    };
    ask.finish(Ok(out))
}

// ── the preference ─────────────────────────────────────────────────────────

/// `normalizeSpaceWakePref(value)`.
pub fn normalize(v: Option<&Jv>) -> &'static str {
    match v {
        Some(s) if s.is_str("all") => "all",
        Some(s) if s.is_str("mentions") => "mentions",
        Some(s) if s.is_str("muted") => "muted",
        _ => DEFAULT_PREF,
    }
}

/// `mayWake(pref, cls)`.
pub fn may_wake(pref: Option<&Jv>, cls: Option<&Jv>) -> bool {
    match pref {
        Some(p) if p.is_str("muted") => false,
        Some(p) if p.is_str("mentions") => matches!(cls, Some(c) if c.is_str("important")),
        _ => true,
    }
}

/// `memberWakePref(member)` = `normalizeSpaceWakePref(member?.wake)`.
pub fn member_pref(member: Option<&Jv>) -> R<&'static str> {
    Ok(normalize(opt(member, "wake")?.as_ref()))
}

/// `isSpaceWakePrefMessage(payload)`.
pub fn is_message(p: Option<&Jv>) -> bool {
    matches!(p, Some(o @ (Jv::Obj(_) | Jv::Arr(_))) if o.get("kind").is_some_and(|k| k.is_str("space-wake-pref")))
}

// ── the selection ──────────────────────────────────────────────────────────

pub struct Selection {
    pub devices: Vec<Jv>,
    pub people: usize,
}

impl Selection {
    pub fn value(&self) -> Value {
        Value::String(format!("{{\"devices\":{},\"people\":{}}}", Jv::Arr(self.devices.clone()).text(), self.people))
    }
}

/// A key as a `Map`/`Set` holds it: primitives by value; an object only as
/// the very object — a member's id object is the same object wherever that
/// member is met (`who` = its place in the roster).
#[derive(Clone)]
struct Key {
    v: Jv,
    who: Option<usize>,
}

impl Key {
    fn eq(&self, o: &Key) -> bool {
        match (&self.v, &o.v) {
            (Jv::Obj(_) | Jv::Arr(_), _) | (_, Jv::Obj(_) | Jv::Arr(_)) => self.who.is_some() && self.who == o.who,
            (a, b) => a.strict_eq(b),
        }
    }
}

fn holds(set: &[Key], k: &Key) -> bool {
    set.iter().any(|x| x.eq(k))
}

/// `[...ids].sort()` started at the pointer (`rotate`): the default sort by
/// `String()` in UTF-16 order, stable; start `((cursor % n) + n) % n` as
/// `slice` reads it.
fn rotate<T: Clone>(ids: &[(Jv, T)], cursor: f64) -> Vec<(Jv, T)> {
    if ids.len() <= 1 {
        return ids.to_vec();
    }
    let mut sorted = ids.to_vec();
    sorted.sort_by(|a, b| js::string_of(Some(&a.0)).cmp(&js::string_of(Some(&b.0))));
    let n = sorted.len() as f64;
    let start = ((cursor % n) + n) % n;
    let start = if start.is_nan() { 0 } else { (start.trunc() as usize).min(sorted.len()) };
    let mut out = sorted[start..].to_vec();
    out.extend_from_slice(&sorted[..start]);
    out
}

struct Person {
    anchor: Key,
    devices: Vec<Jv>,
}

/// `selectSpaceWakeTargets(space, selfDeviceId, targets, cursor, cap)`.
pub fn select(space: Option<&Jv>, me_id: Option<&Jv>, targets: Option<&Jv>, cursor: Option<&Jv>, cap: f64) -> R<Selection> {
    if cap <= 0.0 {
        return Ok(Selection { devices: Vec::new(), people: 0 });
    }
    let cursor = pjs::number(cursor);
    let mut removed: Vec<Option<Jv>> = Vec::new();
    for r in mb::or_empty(dot(space, "removedMembers")?.as_ref())? {
        let id = opt(Some(&r), "deviceId")?;
        if truthy(id.as_ref()) && !removed.iter().any(|x| same(x.as_ref(), id.as_ref())) {
            removed.push(id);
        }
    }
    let is_removed = |id: &Jv| removed.iter().any(|r| same(r.as_ref(), Some(id)));
    let mut members: Vec<Jv> = Vec::new();
    for m in mb::or_empty(dot(space, "members")?.as_ref())? {
        if !truthy(opt(Some(&m), "deviceId")?.as_ref()) {
            continue;
        }
        members.push(narrow(Some(&m), &removed)?.unwrap_or(m));
    }
    // Device → member: the member id beats a sibling claim of somebody else;
    // a repeated member id is the last one's.
    let mut by_device: Vec<(Key, usize)> = Vec::new();
    let mut put = |k: Key, i: usize, replace: bool| {
        if let Some(slot) = by_device.iter_mut().find(|(x, _)| x.eq(&k)) {
            if replace {
                slot.1 = i;
            }
        } else {
            by_device.push((k, i));
        }
    };
    for (i, m) in members.iter().enumerate() {
        put(Key { v: dot(Some(m), "deviceId")?.unwrap_or(Jv::Null), who: Some(i) }, i, true);
    }
    for (i, m) in members.iter().enumerate() {
        for id in device_ids(m)?.into_iter().flatten() {
            put(Key { v: id, who: Some(i) }, i, false);
        }
    }
    let member_for = |id: &Jv| -> Option<usize> {
        let k = Key { v: id.clone(), who: None };
        by_device.iter().find(|(x, _)| x.eq(&k)).map(|(_, i)| *i)
    };
    let me = me_id.and_then(|id| member_for(id));

    let allowed = |ids: Option<Jv>, cls: &str| -> R<Vec<Person>> {
        let mut out: Vec<Person> = Vec::new();
        let list = match ids {
            None | Some(Jv::Null) => Vec::new(),
            Some(v) => mb::iterate(&v)?,
        };
        for id in list {
            if !id.truthy() || is_removed(&id) {
                continue;
            }
            let member = member_for(&id);
            let mine = match member {
                Some(i) => match me {
                    Some(j) => i == j || dot(Some(&members[i]), "deviceId")?.zip(dot(Some(&members[j]), "deviceId")?).is_some_and(|(a, b)| a.strict_eq(&b)),
                    None => false,
                },
                None => same(Some(&id), me_id),
            };
            if mine {
                continue;
            }
            let pref = match member {
                Some(i) => member_pref(Some(&members[i]))?,
                None => DEFAULT_PREF,
            };
            if !may_wake(Some(&Jv::s(pref)), Some(&Jv::s(cls))) {
                continue;
            }
            let anchor = match member {
                Some(i) => Key { v: dot(Some(&members[i]), "deviceId")?.unwrap_or(Jv::Null), who: Some(i) },
                None => Key { v: id.clone(), who: None },
            };
            if out.iter().any(|p| p.anchor.eq(&anchor)) {
                continue;
            }
            let devices = match member {
                Some(i) => device_ids(&members[i])?.into_iter().map(|d| d.unwrap_or(Jv::Null)).collect(),
                None => vec![id.clone()],
            };
            out.push(Person { anchor, devices });
        }
        Ok(out)
    };
    let roam = |people: Vec<Person>| -> Vec<Person> {
        let keyed: Vec<(Jv, usize)> = people.iter().enumerate().map(|(i, p)| (p.anchor.v.clone(), i)).collect();
        let mut slots: Vec<Option<Person>> = people.into_iter().map(Some).collect();
        rotate(&keyed, cursor).into_iter().filter_map(|(_, i)| slots[i].take()).collect()
    };
    let important = roam(allowed(dot(targets, "important")?, "important")?);
    let chat = roam(allowed(dot(targets, "chat")?, "chat")?);
    let mut order: Vec<Person> = Vec::new();
    let mut queued: Vec<Key> = Vec::new();
    for p in important.into_iter().chain(chat) {
        if holds(&queued, &p.anchor) {
            continue;
        }
        queued.push(p.anchor.clone());
        order.push(p);
    }

    let mut devices: Vec<Jv> = Vec::new();
    let mut sent: Vec<Key> = Vec::new();
    let mut reached: Vec<Key> = Vec::new();
    let rounds = order.iter().map(|p| p.devices.len()).max().unwrap_or(0);
    let mut round = 0;
    while round < rounds && (devices.len() as f64) < cap {
        for p in &order {
            if devices.len() as f64 >= cap {
                break;
            }
            let keyed: Vec<(Jv, ())> = p.devices.iter().map(|d| (d.clone(), ())).collect();
            let Some((id, _)) = rotate(&keyed, cursor).into_iter().nth(round) else { continue };
            let k = Key { v: id.clone(), who: p.anchor.who };
            if !id.truthy() || holds(&sent, &k) {
                continue;
            }
            sent.push(k);
            devices.push(id);
            if !holds(&reached, &p.anchor) {
                reached.push(p.anchor.clone());
            }
        }
        round += 1;
    }
    Ok(Selection { devices, people: reached.len() })
}

// ── the roaming pointer ────────────────────────────────────────────────────

/// `readCursors()`: the stored map when it parses to an object (an array
/// counts, as `typeof` says), else `{}`.
fn cursors(cx: &Context) -> Jv {
    match pjs::committed(cx, &keys::AREGOLAND_SPACE_WAKE_CURSOR).as_deref().map(pjs::parse_stored) {
        None => Jv::Obj(Jv::obj()),
        Some(Some(v @ (Jv::Obj(_) | Jv::Arr(_)))) => v,
        Some(_) => Jv::Obj(Jv::obj()),
    }
}

/// `readCursors()[spaceId] ?? 0`.
fn cursor_of(cx: &Context, space_id: Option<&Jv>) -> R<Jv> {
    let all = cursors(cx);
    let v = pjs::index(Some(&all), &pjs::key_of(space_id))?;
    Ok(match v {
        None | Some(Jv::Null) => Jv::Num(0.0),
        Some(v) => v,
    })
}

/// `writeCursor(spaceId, value)`: `value % 1_000_000` under the house id; a
/// refused write costs one round at the old start.
fn write_cursor(cx: &Context, space_id: Option<&Jv>, value: Jv) {
    let mut all = cursors(cx);
    let n = pjs::number(Some(&value)) % 1_000_000.0;
    if pjs::set_member(&mut all, &pjs::key_of(space_id), Jv::Num(n)).is_ok() {
        pjs::write(cx, &keys::AREGOLAND_SPACE_WAKE_CURSOR, &all.text());
    }
}

/// `wakeSpaceMembers` after its own gates (an identity, a living house, a
/// signing key — the web's): the devices to call, the pointer moved on by
/// the people reached.
fn wake_members(cx: &Context, space: Option<&Jv>, me: Option<&Jv>, targets: Option<&Jv>, cap: f64) -> R<Value> {
    let id = dot(space, "id")?;
    let cursor = cursor_of(cx, id.as_ref())?;
    let picked = select(space, me, targets, Some(&cursor), cap)?;
    if picked.people > 0 {
        write_cursor(cx, id.as_ref(), pjs::plus_num(Some(&cursor), picked.people as f64));
    }
    Ok(Value::String(Jv::Arr(picked.devices).text()))
}

// ── the own preference in the roster ───────────────────────────────────────

/// `readRawSpaces()`: the stored houses as parsed, `[]` for anything else.
fn raw_spaces(cx: &Context) -> Vec<Jv> {
    match pjs::committed(cx, &keys::AREGOLAND_SPACES).as_deref().map(pjs::parse_stored) {
        Some(Some(Jv::Arr(a))) => a,
        _ => Vec::new(),
    }
}

/// `spaces.findIndex(s => s?.id === spaceId)`.
fn find_space(spaces: &[Jv], id: Option<&Jv>) -> R<Option<usize>> {
    for (i, s) in spaces.iter().enumerate() {
        if same(opt(Some(s), "id")?.as_ref(), id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `Date.parse(v) || 0` (a missing answer: 0 until asked again).
fn stamp(ask: &mut Ask, v: Option<&Jv>) -> f64 {
    match ask.parse_of(v) {
        Some(n) if n != 0.0 && !n.is_nan() => n,
        _ => 0.0,
    }
}

/// This device's id in the house (`hausIdentity(spaceId)?.deviceId`), asked.
fn my_id(ask: &mut Ask, space_id: Option<&Jv>) -> Option<Jv> {
    let arg = Value::String(space_id.cloned().unwrap_or(Jv::Null).text());
    match ask.rule("myDeviceId", vec![arg])? {
        Value::String(t) => Some(Jv::Str(crate::jsv::jv::u16s(&t))),
        Value::Null => None,
        other => Some(Jv::from_value(&other)),
    }
}

/// `applyWakePref(spaceId, deviceId, wake, wakeAt)` as a plan: the houses
/// text to write, or `None` when nothing changes. Written only once the run
/// needs no answer any more.
fn plan_pref(cx: &Context, ask: &mut Ask, space_id: Option<&Jv>, device: Option<&Jv>, wake: Option<Jv>, wake_at: Jv) -> R<Option<String>> {
    let mut spaces = raw_spaces(cx);
    let Some(idx) = find_space(&spaces, space_id)? else { return Ok(None) };
    let members = match dot(Some(&spaces[idx]), "members")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(m) => m,
    };
    let list = mb::elements(Some(&members))?.clone();
    let mut m_idx = None;
    for (i, m) in list.iter().enumerate() {
        if same(opt(Some(m), "deviceId")?.as_ref(), device) {
            m_idx = Some(i);
            break;
        }
    }
    let Some(m_idx) = m_idx else { return Ok(None) };
    let cur = &list[m_idx];
    let cur_at = dot(Some(cur), "wakeAt")?;
    let cur_stamp = if truthy(cur_at.as_ref()) { stamp(ask, cur_at.as_ref()) } else { 0.0 };
    if cur_stamp >= stamp(ask, Some(&wake_at)) {
        return Ok(None);
    }
    let mut next_member = cur.spread();
    match wake {
        Some(w) => next_member.set("wake", w),
        // `{...cur, wake: undefined}`: the member is kept and JSON leaves it out.
        None => {
            next_member.remove("wake");
        }
    }
    next_member.set("wakeAt", wake_at);
    let mut next_members = list;
    next_members[m_idx] = Jv::Obj(next_member);
    let mut house = spaces[idx].spread();
    house.set("members", Jv::Arr(next_members));
    spaces[idx] = Jv::Obj(house);
    Ok(Some(Jv::Arr(spaces).text()))
}

/// `directFanoutTargets(space, myId)`: the founder first (when a member
/// holds him), then by `lastSeen`, newest first, at most 50.
fn fanout(ask: &mut Ask, space: Option<&Jv>, me: &Jv) -> R<Vec<Jv>> {
    let mut members: Vec<Jv> = Vec::new();
    for m in mb::or_empty(opt(space, "members")?.as_ref())? {
        let id = opt(Some(&m), "deviceId")?;
        if truthy(id.as_ref()) && !same(id.as_ref(), Some(me)) {
            members.push(m);
        }
    }
    let mut stamped = Vec::with_capacity(members.len());
    for m in &members {
        let seen = dot(Some(m), "lastSeen")?;
        let s = if truthy(seen.as_ref()) { stamp(ask, seen.as_ref()) } else { 0.0 };
        stamped.push((s, m.clone()));
    }
    stamped.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut picked: Vec<Jv> = Vec::new();
    let founder = opt(space, "founderId")?;
    if truthy(founder.as_ref()) && !same(founder.as_ref(), Some(me)) {
        let mut held = false;
        for m in &members {
            if has_device(m, founder.as_ref())? {
                held = true;
                break;
            }
        }
        if held {
            picked.push(founder.clone().unwrap());
        }
    }
    for (_, m) in stamped {
        if picked.len() >= DIRECT_FANOUT_MAX {
            break;
        }
        let id = dot(Some(&m), "deviceId")?;
        if !pjs::includes(&Jv::Arr(picked.clone()), id.as_ref())? {
            picked.push(id.unwrap_or(Jv::Null));
        }
    }
    Ok(picked)
}

/// `publishSpaceWakePref(spaceId, wake)`; with `reassert` = the local
/// preference, `reassertSpaceWakePref` before it. Answers `null` (nothing
/// goes out) or `{message, targets}` for the web to send.
fn publish(cx: &Context, ask: &mut Ask, space_id: Option<&Jv>, wake: Option<Jv>, reassert: Option<Option<&Jv>>) -> R<Value> {
    if !truthy(space_id) {
        return Ok(Value::Null);
    }
    let Some(me) = my_id(ask, space_id) else { return Ok(Value::Null) };
    if !me.truthy() {
        return Ok(Value::Null);
    }
    let spaces = raw_spaces(cx);
    let space = find_space(&spaces, space_id)?.map(|i| spaces[i].clone());
    let mut mine: Option<Jv> = None;
    for m in mb::or_empty(opt(space.as_ref(), "members")?.as_ref())? {
        if m.truthy() && has_device(&m, Some(&me))? {
            mine = Some(m);
            break;
        }
    }
    if let Some(local) = reassert {
        let Some(entry) = &mine else { return Ok(Value::Null) };
        let published = dot(Some(entry), "wake")?;
        if !truthy(published.as_ref()) && local.is_some_and(|p| p.is_str(DEFAULT_PREF)) {
            return Ok(Value::Null);
        }
        if local.is_some_and(|p| p.is_str(member_pref(Some(entry)).unwrap_or(DEFAULT_PREF))) {
            return Ok(Value::Null);
        }
    }
    let member_id = match &mine {
        Some(m) => match dot(Some(m), "deviceId")? {
            None | Some(Jv::Null) => me.clone(),
            Some(id) => id,
        },
        None => me.clone(),
    };
    let wake_at = iso_of(cx.clock.now() as f64);
    // The targets are read on the houses as they stood before the write.
    let targets = fanout(ask, space.as_ref(), &member_id)?;
    let Some(text) = plan_pref(cx, ask, space_id, Some(&member_id), wake.clone(), wake_at.clone())? else { return Ok(Value::Null) };
    if !ask_is_complete(ask) || !pjs::write(cx, &keys::AREGOLAND_SPACES, &text) {
        return Ok(Value::Null);
    }
    let mut message = Jv::obj();
    message.set("kind", Jv::s("space-wake-pref"));
    message.set("space_id", space_id.cloned().unwrap_or(Jv::Null));
    message.set("device_id", member_id);
    if let Some(w) = wake {
        message.set("wake", w);
    }
    message.set("wake_at", wake_at);
    Ok(json!({ "message": Jv::Obj(message).text(), "targets": Jv::Arr(targets).text() }))
}

/// No answer of the web is missing: the run may write.
fn ask_is_complete(ask: &Ask) -> bool {
    !ask.needs()
}

/// `applyIncomingWakePref(payload, senderDeviceId)`: `true` when the roster
/// took it (the web then tells the screens).
fn apply_incoming(cx: &Context, ask: &mut Ask, p: Option<&Jv>, sender: Option<&Jv>) -> R<bool> {
    if !truthy(sender) {
        return Ok(false);
    }
    let device = dot(p, "device_id")?;
    if !matches!(&device, Some(Jv::Str(s)) if !s.is_empty()) {
        return Ok(false);
    }
    let space_id = dot(p, "space_id")?;
    if !matches!(&space_id, Some(Jv::Str(s)) if !s.is_empty()) {
        return Ok(false);
    }
    let at = dot(p, "wake_at")?;
    let Some(Jv::Str(at_text)) = &at else { return Ok(false) };
    let parsed = ask.date_parse(at_text);
    if !matches!(parsed, Some(n) if n != 0.0 && !n.is_nan()) {
        return Ok(false);
    }
    if !same(device.as_ref(), sender) {
        let spaces = raw_spaces(cx);
        let claim = find_space(&spaces, space_id.as_ref())?.map(|i| spaces[i].clone());
        let mut claimed = None;
        for m in mb::or_empty(opt(claim.as_ref(), "members")?.as_ref())? {
            if same(opt(Some(&m), "deviceId")?.as_ref(), device.as_ref()) {
                claimed = Some(m);
                break;
            }
        }
        match claimed {
            Some(c) if has_device(&c, sender)? => {}
            _ => return Ok(false),
        }
    }
    let me = my_id(ask, space_id.as_ref());
    if me.as_ref().is_some_and(Jv::truthy) && same(sender, me.as_ref()) {
        return Ok(false);
    }
    let now = cx.clock.now() as f64;
    let stamp = parsed.unwrap_or(f64::NAN);
    let clamped = if stamp > now + FIVE_MIN_MS { iso_of(now) } else { at.clone().unwrap() };
    let wake = Jv::s(normalize(dot(p, "wake")?.as_ref()));
    let Some(text) = plan_pref(cx, ask, space_id.as_ref(), device.as_ref(), Some(wake), clamped)? else { return Ok(false) };
    if !ask_is_complete(ask) {
        return Ok(false);
    }
    Ok(pjs::write(cx, &keys::AREGOLAND_SPACES, &text))
}
