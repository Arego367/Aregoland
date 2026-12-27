//! The ids a child is known under, from the guardian side (card 2.5.8;
//! 3642o guardian side part 3d, 3900ag), moved into the core from
//! `src/app/lib/child-device-aliases.ts` (one child with several devices: its
//! own account's devices, the server's linked child rows and the rows this
//! device remembered `aregoland_child_alias_memory` — joined over their group
//! and their AL-ID until nothing new comes, at most 32 —; the memory read from
//! every shape, rows remembered with the join kept alive and the rows that
//! hang on nothing any more pruned, at most 200, and merged from a sister
//! device without ever taking another AL-ID), `child-alias-memory-sync.ts`
//! (what its pot carries) and `child-cloud-log.ts` (the clouds a child added,
//! `aregoland_child_cloud_log`: one per child and provider, at most 30 per
//! child and 150 in all, bounded texts).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: every
//! screen that names a child asks from the start.
//!
//! What stays on the web: the sync engine (the pot, its announcements), which
//! children are self-determined (card 4), a notice's drawn id, the events.

use std::collections::HashSet;

use serde_json::{json, Value};

use crate::doors::keys;
use crate::formats::pins::js_trim;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::transport::delivery::json::iso;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::{Context, CoreError};

const MAX_MEMORY: usize = 200;
const MAX_ALIASES: usize = 32;
const MAX_PER_CHILD: usize = 30;
const MAX_ENTRIES: usize = 150;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `childAliasMap` (4456bu): each text child id once, its aliases (with
    /// its group and AL-ID unless `plain`), as JSON text.
    AliasMap { rows: Vec<Value>, plain: bool },
    /// TS `rawChildRows`: the server's rows with a text child id, as JSON text.
    RawRows { raw: Value },
    /// The first of `aliases` under which a value stands (`held`), or null (4456bt).
    FirstWithValue { aliases: Vec<String>, held: Vec<String> },
    /// A cloud notice's id: the given one, else `cloud_<now in base 36>_<rand>`.
    CloudId { given: Option<String>, now: f64, rand: String },
    /// TS `childDeviceAliases`.
    Aliases { child: String, group: Option<String>, al_id: Option<String> },
    /// TS `readChildAliasMemory` (the pot's state), as JSON text.
    Memory,
    /// The memory items of these ids (TS `announce`), as JSON text.
    MemoryItems { ids: Vec<String> },
    /// The children the cloud log names (for the web's self-determination check).
    CloudChildren,
    /// TS `loadChildCloudLog` without the self-determined children.
    CloudLog { self_determined: Vec<String> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `rememberChildAliases` (`rows` as JSON text): `{saved, stored, text, learned}`.
    Remember { rows: String },
    /// TS `mergeChildAliasMemory` (`item` as JSON text).
    Merge { item: String },
    /// TS `addChildCloudNotice` with the id the web drew.
    CloudAdd { notice: String, id: String, self_determined: Vec<String> },
    /// TS `removeChildCloudNotice`.
    CloudRemove { id: String, self_determined: Vec<String> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "child aliases question")?;
        let out = match q.as_str() {
            "aliases" => Query::Aliases { child: m.string("child")?, group: m.opt_string("group")?, al_id: m.opt_string("alId")? },
            "memory" => Query::Memory,
            "memoryItems" => Query::MemoryItems { ids: m.strings("ids")? },
            "cloudChildren" => Query::CloudChildren,
            "aliasMap" => Query::AliasMap { rows: m.list("rows")?, plain: m.bool("plain")? },
            "rawRows" => Query::RawRows { raw: m.opt_value("raw")?.unwrap_or(Value::Null) },
            "firstWithValue" => Query::FirstWithValue { aliases: m.strings("aliases")?, held: m.strings("held")? },
            "cloudId" => Query::CloudId { given: m.opt_string("given")?, now: m.number("now")?, rand: m.string("rand")? },
            "cloudLog" => Query::CloudLog { self_determined: m.strings("selfDetermined")? },
            other => return Err(format!("child aliases question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "child aliases action")?;
        let out = match op.as_str() {
            "remember" => Action::Remember { rows: m.string("rows")? },
            "merge" => Action::Merge { item: m.string("item")? },
            "cloudAdd" => Action::CloudAdd { notice: m.string("notice")?, id: m.string("id")?, self_determined: m.strings("selfDetermined")? },
            "cloudRemove" => Action::CloudRemove { id: m.string("id")?, self_determined: m.strings("selfDetermined")? },
            other => return Err(format!("child aliases action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// TS `trimmed`: a text trimmed as JavaScript trims, anything else "".
fn trimmed(v: Option<&Jv>) -> String {
    match v {
        Some(Jv::Str(s)) => js_trim(&lossy(s)).to_string(),
        _ => String::new(),
    }
}

fn read(cx: &Context, key: &crate::doors::LocalKey) -> Option<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() { None } else { Jv::parse(&raw) }
}

/// TS `ownDeviceId`.
fn own_device_id(cx: &Context) -> String {
    let id = read(cx, &keys::AREGOLAND_IDENTITY).and_then(|v| v.get("deviceId").cloned());
    match id {
        Some(Jv::Str(s)) if !s.is_empty() => js_trim(&lossy(&s)).to_string(),
        _ => String::new(),
    }
}

/// TS `ownAccountDeviceIds` — also the sender gate's (card 4, `menschen.rs`, 6838).
pub(crate) fn own_account_ids(cx: &Context) -> Vec<String> {
    // Past the shelf (6916): a device the store did not take is not mine yet.
    let raw = cx.store.get_committed(&keys::AREGOLAND_ACCOUNT_DEVICES).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    let Some(Jv::Obj(o)) = Jv::parse(&raw) else { return Vec::new() };
    let mut out = Vec::new();
    for (k, v) in o.iter() {
        let from_key = js_trim(k).to_string();
        if !from_key.is_empty() {
            out.push(from_key.clone());
        }
        let from_value = trimmed(v.get("deviceId"));
        if !from_value.is_empty() && from_value != from_key {
            out.push(from_value);
        }
    }
    out
}

/// A remembered row (TS `RememberedRow`).
#[derive(Debug, Clone)]
struct Row {
    groups: Vec<Jv>,
    al_id: Option<String>,
    seen_at: String,
    changed_at: Option<String>,
}

impl Row {
    fn to_jv(&self) -> Jv {
        let mut o = Jv::obj();
        o.set("groups", Jv::Arr(self.groups.clone()));
        o.set("alId", self.al_id.as_deref().map_or(Jv::Null, Jv::s));
        o.set("seenAt", Jv::s(&self.seen_at));
        if let Some(c) = &self.changed_at {
            o.set("changedAt", Jv::s(c));
        }
        Jv::Obj(o)
    }
    /// `r.groups.length ? r.groups : [childId]`, as texts trimmed.
    fn group_texts(&self, id: &str) -> Vec<String> {
        if self.groups.is_empty() { vec![id.to_string()] } else { self.groups.iter().map(|g| trimmed(Some(g))).collect() }
    }
}

fn opt(s: String) -> Option<String> {
    if s.is_empty() { None } else { Some(s) }
}

/// TS `readMemory`.
fn memory(cx: &Context) -> JsObject<Row> {
    let mut out = JsObject::new();
    let Some(Jv::Obj(o)) = read(cx, &keys::AREGOLAND_CHILD_ALIAS_MEMORY) else { return out };
    for (id, v) in o.iter() {
        if !matches!(v, Jv::Obj(_) | Jv::Arr(_)) {
            continue;
        }
        let groups = match v.get("groups") {
            Some(Jv::Arr(a)) => a.iter().filter(|g| !trimmed(Some(g)).is_empty()).cloned().collect(),
            _ => Vec::new(),
        };
        out.set(id, Row { groups, al_id: opt(trimmed(v.get("alId"))), seen_at: trimmed(v.get("seenAt")), changed_at: opt(trimmed(v.get("changedAt"))) });
    }
    out
}

/// TS `writeMemory` (`placeLocal` !== "nowhere": the web asks the shelf).
fn save_memory(cx: &Context, map: &JsObject<Row>) -> Value {
    let mut o = Jv::obj();
    for (k, r) in map.iter() {
        o.set(k, r.to_jv());
    }
    let t = Jv::Obj(o).text();
    json!({ "saved": true, "stored": cx.store.put(&keys::AREGOLAND_CHILD_ALIAS_MEMORY, t.as_bytes()).is_ok(), "text": t })
}

fn item(id: &str, r: &Row) -> Jv {
    let mut o = Jv::obj();
    o.set("childId", Jv::s(id));
    o.set("groups", Jv::Arr(r.groups.clone()));
    o.set("alId", r.al_id.as_deref().map_or(Jv::Null, Jv::s));
    o.set("changedAt", Jv::s(r.changed_at.as_deref().filter(|c| !c.is_empty()).unwrap_or(&r.seen_at)));
    Jv::Obj(o)
}

fn has(list: &[Jv], g: &str) -> bool {
    list.iter().any(|x| x.is_str(g))
}

fn last(list: Vec<Jv>, n: usize) -> Vec<Jv> {
    let from = list.len().saturating_sub(n);
    list[from..].to_vec()
}

/// TS `childDeviceAliases`.
/// `n.toString(36)` for a whole, non-negative time.
fn base36(n: f64) -> String {
    let mut n = if n.is_finite() && n >= 0.0 { n.trunc() as u64 } else { 0 };
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    loop {
        out.push(digits[(n % 36) as usize]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

fn aliases(cx: &Context, child: &str, group: Option<&str>, al_id: Option<&str>) -> Vec<String> {
    let me = js_trim(child).to_string();
    if me.is_empty() {
        return Vec::new();
    }
    let own = own_account_ids(cx);
    if me == own_device_id(cx) || own.contains(&me) {
        return capped(std::iter::once(me).chain(own).collect());
    }
    // The server's rows, then the remembered ones.
    let mut rows: Vec<(String, String, String)> = Vec::new();
    if let Some(Jv::Arr(list)) = read(cx, &keys::AREGOLAND_LINKED_CHILDREN) {
        for r in &list {
            rows.push((trimmed(r.get("childId")), trimmed(r.get("groupId")), trimmed(r.get("alId"))));
        }
    }
    for (id, r) in memory(cx).iter() {
        let groups: Vec<Jv> = if r.groups.is_empty() { vec![Jv::s(id)] } else { r.groups.clone() };
        for g in groups {
            rows.push((js_trim(id).to_string(), trimmed(Some(&g)), r.al_id.as_deref().map(|a| js_trim(a).to_string()).unwrap_or_default()));
        }
    }
    let mut ids: Vec<String> = vec![me.clone()];
    let mut groups: HashSet<String> = HashSet::new();
    let mut al_ids: HashSet<String> = HashSet::new();
    if let Some(g) = group.map(js_trim).filter(|g| !g.is_empty()) {
        groups.insert(g.to_string());
    }
    if let Some(a) = al_id.map(js_trim).filter(|a| !a.is_empty()) {
        al_ids.insert(a.to_string());
    }
    for _ in 0..MAX_ALIASES {
        let mut grown = false;
        for (id, g, a) in &rows {
            if id.is_empty() {
                continue;
            }
            let g = if g.is_empty() { id.clone() } else { g.clone() };
            let belongs = ids.contains(id) || groups.contains(&g) || (!a.is_empty() && al_ids.contains(a));
            if !belongs {
                continue;
            }
            if !ids.contains(id) {
                ids.push(id.clone());
                grown = true;
            }
            if groups.insert(g) {
                grown = true;
            }
            if !a.is_empty() && al_ids.insert(a.clone()) {
                grown = true;
            }
        }
        if !grown {
            break;
        }
    }
    capped(std::iter::once(me).chain(ids).collect())
}

/// TS `capped`.
fn capped(ids: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        let v = js_trim(&id).to_string();
        if v.is_empty() || out.contains(&v) {
            continue;
        }
        out.push(v);
        if out.len() >= MAX_ALIASES {
            break;
        }
    }
    out
}

/// TS `rememberChildAliases`.
fn remember(cx: &Context, rows: &[Jv]) -> Value {
    let mut map = memory(cx);
    let now = iso(cx.clock.now());
    let mut learned: Vec<String> = Vec::new();
    for row in rows {
        let id = trimmed(row.get("childId"));
        if id.is_empty() {
            continue;
        }
        let group = opt(trimmed(row.get("groupId"))).unwrap_or_else(|| id.clone());
        let al = trimmed(row.get("alId"));
        let before = map.get(&id).cloned();
        let mut groups = before.as_ref().map(|b| b.groups.clone()).unwrap_or_default();
        if !has(&groups, &group) {
            groups.push(Jv::s(&group));
        }
        let is_new = before.as_ref().is_none_or(|b| groups.len() != b.groups.len() || (!al.is_empty() && b.al_id.is_none()));
        if is_new && !learned.contains(&id) {
            learned.push(id.clone());
        }
        let changed_at = if is_new { Some(now.clone()) } else { before.as_ref().and_then(|b| b.changed_at.clone()) };
        map.set(&id, Row {
            groups: last(groups, MAX_ALIASES),
            al_id: opt(al.clone()).or_else(|| before.as_ref().and_then(|b| b.al_id.clone())),
            seen_at: now.clone(),
            changed_at,
        });
    }
    // Keep alive what hangs on the rows seen now, over groups and AL-IDs.
    let mut live_groups: HashSet<String> = HashSet::new();
    let mut live_al: HashSet<String> = HashSet::new();
    let join = |gs: &[String], al: Option<&str>, lg: &mut HashSet<String>, la: &mut HashSet<String>| -> bool {
        let mut grown = false;
        for g in gs {
            let w = js_trim(g).to_string();
            if !w.is_empty() && lg.insert(w) {
                grown = true;
            }
        }
        if let Some(a) = al.map(js_trim).filter(|a| !a.is_empty()) {
            if la.insert(a.to_string()) {
                grown = true;
            }
        }
        grown
    };
    for row in rows {
        let id = trimmed(row.get("childId"));
        if id.is_empty() {
            continue;
        }
        let mut gs = vec![opt(trimmed(row.get("groupId"))).unwrap_or_else(|| id.clone())];
        if let Some(r) = map.get(&id) {
            gs.extend(r.groups.iter().map(|g| match g { Jv::Str(s) => lossy(s), _ => String::new() }));
        }
        let al = opt(trimmed(row.get("alId"))).or_else(|| map.get(&id).and_then(|r| r.al_id.clone()));
        join(&gs, al.as_deref(), &mut live_groups, &mut live_al);
    }
    let bound = map.len() * (MAX_ALIASES + 1) + rows.len() * 2 + 2;
    for _ in 0..bound {
        let mut grown = false;
        for (id, r) in map.iter() {
            let gs = r.group_texts(id);
            let hangs = gs.iter().any(|g| live_groups.contains(g)) || r.al_id.as_deref().map(js_trim).is_some_and(|a| !a.is_empty() && live_al.contains(a));
            if !hangs {
                continue;
            }
            let raw: Vec<String> = if r.groups.is_empty() { vec![id.to_string()] } else { r.groups.iter().map(|g| match g { Jv::Str(s) => lossy(s), _ => String::new() }).collect() };
            if join(&raw, r.al_id.as_deref(), &mut live_groups, &mut live_al) {
                grown = true;
            }
        }
        if !grown {
            break;
        }
    }
    map.retain(|id, r| r.group_texts(id).iter().any(|g| live_groups.contains(g)));
    if map.len() > MAX_MEMORY {
        let mut ids: Vec<(String, String)> = map.iter().map(|(k, r)| (k.to_string(), r.seen_at.clone())).collect();
        ids.sort_by(|a, b| a.1.cmp(&b.1));
        let n = ids.len() - MAX_MEMORY;
        for (id, _) in ids.into_iter().take(n) {
            map.remove(&id);
        }
    }
    let mut out = save_memory(cx, &map);
    out["learned"] = json!(learned);
    out
}

/// TS `mergeChildAliasMemory`: `{merged:false}` or the save answer.
fn merge(cx: &Context, raw: &Jv) -> Value {
    let no = json!({ "merged": false });
    let id = trimmed(raw.get("childId"));
    let Some(Jv::Arr(groups_in)) = raw.get("groups") else { return no };
    if id.is_empty() {
        return no;
    }
    let incoming: Vec<String> = groups_in.iter().map(|g| trimmed(Some(g))).filter(|g| !g.is_empty()).collect();
    if incoming.is_empty() {
        return no;
    }
    let al = trimmed(raw.get("alId"));
    let mut map = memory(cx);
    let before = map.get(&id).cloned();
    if let Some(b) = &before {
        if let Some(have) = &b.al_id {
            if !al.is_empty() && *have != al {
                return no;
            }
        }
    }
    let mut groups = before.as_ref().map(|b| b.groups.clone()).unwrap_or_default();
    let mut changed = before.is_none();
    for g in &incoming {
        if !has(&groups, g) {
            groups.push(Jv::s(g));
            changed = true;
        }
    }
    if !al.is_empty() && before.as_ref().is_none_or(|b| b.al_id.is_none()) {
        changed = true;
    }
    if !changed {
        return no;
    }
    let now = iso(cx.clock.now());
    let theirs = trimmed(raw.get("changedAt"));
    let prev_changed = before.as_ref().and_then(|b| b.changed_at.clone()).unwrap_or_default();
    let later = !theirs.is_empty() && theirs.encode_utf16().cmp(prev_changed.encode_utf16()) == std::cmp::Ordering::Greater;
    map.set(&id, Row {
        groups: last(groups, MAX_ALIASES),
        al_id: before.as_ref().and_then(|b| b.al_id.clone()).or_else(|| opt(al.clone())),
        seen_at: before.as_ref().map(|b| b.seen_at.clone()).filter(|s| !s.is_empty()).or_else(|| opt(theirs.clone())).unwrap_or_else(|| now.clone()),
        changed_at: Some(if later { theirs } else { now }),
    });
    if map.len() > MAX_MEMORY {
        return no;
    }
    let mut out = save_memory(cx, &map);
    out["merged"] = json!(true);
    out
}

// ── The cloud log ───────────────────────────────────────────────────────────

/// TS `loadChildCloudLog`: the stored list without the self-determined children.
fn cloud_log(cx: &Context, self_determined: &[String]) -> Vec<Jv> {
    let Some(Jv::Arr(list)) = read(cx, &keys::AREGOLAND_CHILD_CLOUD_LOG) else { return Vec::new() };
    // An entry without a text child id made the old self-determination question
    // throw, and the read's `catch` gave an empty log: so it does here.
    if list.iter().any(|n| !matches!(n.get("childId"), Some(Jv::Str(_)))) {
        return Vec::new();
    }
    list.into_iter().filter(|n| !matches!(n.get("childId"), Some(Jv::Str(s)) if self_determined.contains(&lossy(s)))).collect()
}

/// `String(x ?? "").slice(0, n)` in UTF-16 units.
fn bounded(v: Option<&Jv>, n: usize) -> Jv {
    let s: Vec<u16> = match v {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Str(s)) => s.clone(),
        Some(other) => crate::jsv::jv::u16s(&crate::js::js_string(&other.to_value())),
    };
    Jv::Str(s.into_iter().take(n).collect())
}

fn save_log(cx: &Context, list: &[Jv]) -> Value {
    let t = Jv::Arr(list.to_vec()).text();
    json!({ "stored": cx.store.put(&keys::AREGOLAND_CHILD_CLOUD_LOG, t.as_bytes()).is_ok() })
}

fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Aliases { child, group, al_id } => json!(aliases(cx, &child, group.as_deref(), al_id.as_deref())),
        Query::Memory => {
            let items: Vec<Jv> = memory(cx).iter().map(|(id, r)| item(id, r)).collect();
            json!(Jv::Arr(items).text())
        }
        Query::MemoryItems { ids } => {
            let map = memory(cx);
            let items: Vec<Jv> = ids.iter().filter_map(|id| map.get(id).map(|r| item(id, r))).collect();
            json!(Jv::Arr(items).text())
        }
        Query::CloudChildren => {
            let mut out: Vec<String> = Vec::new();
            if let Some(Jv::Arr(list)) = read(cx, &keys::AREGOLAND_CHILD_CLOUD_LOG) {
                for n in &list {
                    if let Some(Jv::Str(s)) = n.get("childId") {
                        let c = lossy(s);
                        if !out.contains(&c) {
                            out.push(c);
                        }
                    }
                }
            }
            json!(out)
        }
        Query::AliasMap { rows, plain } => {
            let mut out = JsObject::new();
            for r in &rows {
                let Some(child) = r.get("childId").and_then(Value::as_str) else { continue };
                if out.contains(child) {
                    continue;
                }
                // `typeof hint.groupId === "string"` — only a text is handed on.
                let text = |k: &str| if plain { None } else { r.get(k).and_then(Value::as_str) };
                let list = aliases(cx, child, text("groupId"), text("alId"));
                out.set(child, Jv::Arr(list.iter().map(|a| Jv::s(a)).collect()));
            }
            json!(Jv::Obj(out).text())
        }
        Query::RawRows { raw } => {
            let mut out = Vec::new();
            for r in raw.as_array().into_iter().flatten() {
                let Some(child) = r.get("child_id").and_then(Value::as_str).filter(|c| !c.is_empty()) else { continue };
                let mut o = JsObject::new();
                o.set("childId", Jv::s(child));
                // `group_id` / `al_id` as they stand; absent ones stay out, as `undefined` does.
                if let Some(g) = r.get("group_id") {
                    o.set("groupId", Jv::from_value(g));
                }
                if let Some(a) = r.get("al_id") {
                    o.set("alId", Jv::from_value(a));
                }
                out.push(Jv::Obj(o));
            }
            json!(Jv::Arr(out).text())
        }
        Query::FirstWithValue { aliases, held } => aliases.into_iter().find(|a| held.contains(a)).map_or(Value::Null, Value::String),
        Query::CloudId { given, now, rand } => json!(given.unwrap_or_else(|| format!("cloud_{}_{}", base36(now), rand))),
        Query::CloudLog { self_determined } => json!(Jv::Arr(cloud_log(cx, &self_determined)).text()),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::Remember { rows } => {
            let Some(Jv::Arr(list)) = Jv::parse(&rows) else { return Ok((Value::Null, false)) };
            remember(cx, &list)
        }
        Action::Merge { item: raw } => {
            let v = Jv::parse(&raw).unwrap_or(Jv::Null);
            merge(cx, &v)
        }
        Action::CloudAdd { notice, id, self_determined } => {
            let n = Jv::parse(&notice).ok_or_else(|| CoreError::Format("child aliases: `notice` is no JSON text".into()))?;
            let mut list: Vec<Jv> = cloud_log(cx, &self_determined)
                .into_iter()
                .filter(|e| !(same(e.get("childId"), n.get("childId")) && same(e.get("provider"), n.get("provider"))))
                .collect();
            let mut e = Jv::obj();
            e.set("id", n.get("id").cloned().filter(|i| !matches!(i, Jv::Null)).unwrap_or_else(|| Jv::s(&id)));
            e.set("noticedAt", n.get("noticedAt").cloned().filter(|i| !matches!(i, Jv::Null)).unwrap_or(Jv::Num(cx.clock.now() as f64)));
            if let Some(c) = n.get("childId") {
                e.set("childId", c.clone());
            }
            e.set("provider", bounded(n.get("provider"), 32));
            e.set("label", bounded(n.get("label"), 200));
            let entry = Jv::Obj(e);
            list.push(entry.clone());
            let child = entry.get("childId").cloned();
            let mut own = list.iter().filter(|x| same(x.get("childId"), child.as_ref())).count();
            while own > MAX_PER_CHILD {
                if let Some(p) = list.iter().position(|x| same(x.get("childId"), child.as_ref())) {
                    list.remove(p);
                }
                own -= 1;
            }
            while list.len() > MAX_ENTRIES {
                list.remove(0);
            }
            let mut out = save_log(cx, &list);
            out["entry"] = json!(entry.text());
            out
        }
        Action::CloudRemove { id, self_determined } => {
            let list: Vec<Jv> = cloud_log(cx, &self_determined).into_iter().filter(|n| !n.get("id").is_some_and(|i| i.is_str(&id))).collect();
            save_log(cx, &list)
        }
    };
    Ok((answer, false))
}
