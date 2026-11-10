//! The family round (card 11 11.14; cover 4456, piece 4456e), moved into the
//! core from `src/app/lib/family-round.ts`: a child's list of its guardians,
//! held by its guardians — the rounds `aregoland_family_round` (one per child
//! id), read over every id of the child with the newest stamp winning, read
//! exactly (raw, no aliases, its own id) for a permission; the child's own
//! round; the shape a round must have (a child id, up to 8 guardian ids, up
//! to 32 sibling ids when the field is there, a stamp); the newer one wins
//! (`Date.parse` of the stamps — a stamp in another form is asked of the web);
//! the queue per line `aregoland_family_round_pending_<room>` (one round per
//! child, the newest; at most 10).
//!
//! **Start module** (card 0.134.5): the receivers, the sync pot, the pocket
//! money roles and the guardian witness read it from the start on; the
//! child's ids come from the part `childAliases` beside it.
//!
//! What stays on the web: whether this account is a child (the web runtime),
//! the time a round is stamped with, mirroring to the own devices (the pot),
//! the event.

use serde_json::{json, Value};

use crate::cards::circle::ask::{Ask, Run};
use crate::doors::{families, keys};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

const MAX_GUARDIANS: usize = 8;
const MAX_SIBLINGS: usize = 32;
const MAX_PENDING: usize = 10;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `getFamilyRound(childId)`: the round as JSON text, or null.
    Round { child: String },
    /// TS `getFamilyRoundExact(childId)`: the round as JSON text, or null.
    Exact { child: String },
    /// TS `computeOwnFamilyRound(me)` with the web's child flag and time.
    Own { me: String, child: bool, at: String },
    /// TS `loadFamilyRoundPending(room)`, as JSON text.
    Pending { room: String },
    /// The pot's state (`readState`): the rounds as a JSON text list.
    All,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `applyIncomingFamilyRound(raw)` (`round` as JSON text): `{taken, stored}`.
    Incoming { round: String, answers: Option<Value> },
    /// The pot's `applyUpsert` (the same rule, the stamp checked first): `{taken}`.
    PotUpsert { round: String, answers: Option<Value> },
    /// TS `addFamilyRoundPending(room, round)`: `{stored}`.
    AddPending { room: String, round: String },
    /// TS `removeFamilyRoundPending(room, round)`: `{stored}`.
    RemovePending { room: String, round: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "family round question")?;
        let out = match q.as_str() {
            "round" => Query::Round { child: m.string("child")? },
            "exact" => Query::Exact { child: m.string("child")? },
            "own" => Query::Own { me: m.string("me")?, child: m.bool("child")?, at: m.string("at")? },
            "pending" => Query::Pending { room: m.string("room")? },
            "all" => Query::All,
            other => return Err(format!("family round question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "family round action")?;
        let out = match op.as_str() {
            "incoming" => Action::Incoming { round: m.string("round")?, answers: m.opt_value("answers")? },
            "potUpsert" => Action::PotUpsert { round: m.string("round")?, answers: m.opt_value("answers")? },
            "addPending" => Action::AddPending { room: m.string("room")?, round: m.string("round")? },
            "removePending" => Action::RemovePending { room: m.string("room")?, round: m.string("round")? },
            other => return Err(format!("family round action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn parse(t: &str) -> Result<Jv, CoreError> {
    Jv::parse(t).ok_or_else(|| CoreError::Format("family round: not JSON".into()))
}

/// TS `readRounds` (with the shelf): an object, else `{}`.
fn rounds(cx: &Context) -> crate::transport::sync::json::JsObject<Jv> {
    let raw = cx.store.get(&keys::AREGOLAND_FAMILY_ROUND).ok().flatten().and_then(|b| String::from_utf8(b).ok());
    match raw.map_or(Some(Jv::Obj(Jv::obj())), |t| Jv::parse(&t)) {
        Some(Jv::Obj(o)) => o,
        _ => Jv::obj(),
    }
}

fn write_rounds(cx: &Context, map: &crate::transport::sync::json::JsObject<Jv>) -> bool {
    cx.store.put(&keys::AREGOLAND_FAMILY_ROUND, Jv::Obj(map.clone()).text().as_bytes()).is_ok()
}

fn nonempty_texts(v: Option<&Jv>) -> Option<&Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) if a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())) => Some(a),
        _ => None,
    }
}

/// TS `isValidRoundShape`.
fn valid(r: &Jv) -> bool {
    if !r.truthy() || !r.get("childId").and_then(Jv::as_str).is_some_and(|s| !s.is_empty()) {
        return false;
    }
    let Some(guardians) = nonempty_texts(r.get("guardianIds")) else { return false };
    // siblingIds-optional: a round without the field is whole.
    if let Some(s) = r.get("siblingIds") {
        match nonempty_texts(Some(s)) {
            Some(a) if a.len() <= MAX_SIBLINGS => {}
            _ => return false,
        }
    }
    guardians.len() <= MAX_GUARDIANS && r.get("updatedAt").is_some_and(|u| u.as_str().is_some())
}

/// `String(v)`, `undefined` for a missing member.
fn text_of(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(v) => crate::js::js_string(&v.to_value()),
    }
}

/// `Date.parse(v)` (the web asked where the core does not read it).
fn date(ask: &mut Ask, v: Option<&Jv>) -> f64 {
    let t = text_of(v);
    ask.date_parse(&t.encode_utf16().collect::<Vec<u16>>()).unwrap_or(f64::NAN)
}

/// The LWW rule: the local round stands when its stamp is not older.
fn local_stands(ask: &mut Ask, local: Option<&Jv>, incoming: &Jv) -> bool {
    let Some(l) = local.filter(|l| l.truthy()) else { return false };
    let mine = date(ask, l.get("updatedAt"));
    let theirs = date(ask, incoming.get("updatedAt"));
    mine >= if theirs.is_nan() || theirs == 0.0 { 0.0 } else { theirs }
}

/// The member key a value names (`map[r.childId]`).
fn key_of(r: &Jv) -> String {
    text_of(r.get("childId"))
}

/// The primitive of `x ?? ""` for `>`: strings stay, objects and lists are
/// their `String(…)`, anything else a number.
enum Prim {
    Str(Vec<u16>),
    Num(f64),
}

fn prim(v: Option<&Jv>) -> Prim {
    match v {
        None | Some(Jv::Null) => Prim::Str(Vec::new()),
        Some(Jv::Str(s)) => Prim::Str(s.clone()),
        Some(Jv::Num(n)) => Prim::Num(*n),
        Some(Jv::Bool(b)) => Prim::Num(if *b { 1.0 } else { 0.0 }),
        Some(o) => Prim::Str(crate::js::js_string(&o.to_value()).encode_utf16().collect()),
    }
}

/// `(a.updatedAt ?? "") > (b.updatedAt ?? "")`.
fn newer(a: &Jv, b: &Jv) -> bool {
    match (prim(a.get("updatedAt")), prim(b.get("updatedAt"))) {
        (Prim::Str(x), Prim::Str(y)) => x > y,
        (x, y) => {
            let n = |p: Prim| match p {
                Prim::Num(n) => n,
                Prim::Str(s) => crate::js::js_number(&Value::String(lossy(&s))),
            };
            let (x, y) = (n(x), n(y));
            !x.is_nan() && !y.is_nan() && x > y
        }
    }
}

/// TS `getFamilyRound`: the round under the id, else the newest over the child's ids.
fn round(cx: &Context, child: &str) -> Result<Option<Jv>, CoreError> {
    let map = rounds(cx);
    if let Some(d) = map.get(child).filter(|d| d.truthy()) {
        return Ok(Some(d.clone()));
    }
    let aliases = super::child_aliases::query(cx, super::child_aliases::Query::Aliases { child: child.to_string(), group: None, al_id: None })?;
    let mut best: Option<Jv> = None;
    for alias in aliases.as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
        let Some(a) = alias.as_str() else { continue };
        let Some(r) = map.get(a).filter(|r| r.truthy()) else { continue };
        if best.as_ref().is_none_or(|b| newer(r, b)) {
            best = Some(r.clone());
        }
    }
    Ok(best)
}

/// TS `getFamilyRoundExact`: raw (what the store committed), its own id, whole.
fn exact(cx: &Context, child: &str) -> Option<Jv> {
    if child.is_empty() {
        return None;
    }
    let raw = cx.store.get_committed(&keys::AREGOLAND_FAMILY_ROUND).ok().flatten().and_then(|b| String::from_utf8(b).ok());
    let map = match raw.map_or(Some(Jv::Obj(Jv::obj())), |t| Jv::parse(&t)) {
        Some(Jv::Obj(o)) => o,
        _ => return None,
    };
    let r = map.get(child)?;
    (valid(r) && r.get("childId").is_some_and(|c| c.is_str(child))).then(|| r.clone())
}

fn pending(cx: &Context, room: &str) -> Vec<Jv> {
    let key = families::AREGOLAND_FAMILY_ROUND_PENDING_.key(room);
    let raw = cx.store.get(&key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `writeLocalList`: an empty list is dropped; `true` when stored.
fn save_pending(cx: &Context, room: &str, list: &[Jv]) -> bool {
    let key = families::AREGOLAND_FAMILY_ROUND_PENDING_.key(room);
    if list.is_empty() {
        let _ = cx.store.remove(&key);
        return true;
    }
    cx.store.put(&key, Jv::Arr(list.to_vec()).text().as_bytes()).is_ok()
}

/// `p.childId === round.childId` on a queued entry (`null` throws, as it did).
fn same_child(p: &Jv, r: &Jv) -> Result<bool, CoreError> {
    Ok(match (p.prop("childId")?, r.get("childId")) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    })
}

fn incoming(cx: &Context, ask: &mut Ask, r: &Jv) -> Run<Value> {
    if !valid(r) {
        return Ok(json!({ "taken": false }));
    }
    let mut map = rounds(cx);
    let k = key_of(r);
    let stands = local_stands(ask, map.get(&k), r);
    ask.check()?;
    if stands {
        return Ok(json!({ "taken": false }));
    }
    map.set(&k, r.clone());
    if !write_rounds(cx, &map) {
        return Ok(json!({ "taken": false }));
    }
    Ok(json!({ "taken": true }))
}

fn pot_upsert(cx: &Context, ask: &mut Ask, r: &Jv) -> Run<Value> {
    let mut map = rounds(cx);
    let k = key_of(r);
    let stands = local_stands(ask, map.get(&k), r);
    ask.check()?;
    if stands || !valid(r) {
        return Ok(json!({ "taken": false }));
    }
    map.set(&k, r.clone());
    write_rounds(cx, &map);
    Ok(json!({ "taken": true }))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Round { child } => round(cx, &child)?.map_or(Value::Null, |r| json!(r.text())),
        Query::Exact { child } => exact(cx, &child).map_or(Value::Null, |r| json!(r.text())),
        Query::Own { me, child, at } => {
            if !child {
                return Ok(Value::Null);
            }
            let guardians = super::identity::query(cx, super::identity::Query::Guardians)?;
            let guardians = guardians.as_str().and_then(Jv::parse).unwrap_or(Jv::Arr(Vec::new()));
            let mut o = Jv::obj();
            o.set("childId", Jv::s(&me));
            o.set("guardianIds", guardians);
            o.set("siblingIds", Jv::Arr(Vec::new()));
            o.set("sentBy", Jv::s(&me));
            o.set("updatedAt", Jv::s(&at));
            json!(Jv::Obj(o).text())
        }
        Query::Pending { room } => json!(Jv::Arr(pending(cx, &room)).text()),
        Query::All => json!(Jv::Arr(rounds(cx).iter().map(|(_, v)| v.clone()).collect()).text()),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::Incoming { round, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = parse(&round)?;
            let run = incoming(cx, &mut ask, &r);
            ask.finish(run)?
        }
        Action::PotUpsert { round, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = parse(&round)?;
            let run = pot_upsert(cx, &mut ask, &r);
            ask.finish(run)?
        }
        Action::AddPending { room, round } => {
            let r = parse(&round)?;
            let mut queue = Vec::new();
            for p in pending(cx, &room) {
                if !same_child(&p, &r)? {
                    queue.push(p);
                }
            }
            queue.push(r);
            let keep = queue.split_off(queue.len().saturating_sub(MAX_PENDING));
            json!({ "stored": save_pending(cx, &room, &keep) })
        }
        Action::RemovePending { room, round } => {
            let r = parse(&round)?;
            let mut queue = Vec::new();
            for p in pending(cx, &room) {
                let same_stamp = match (p.prop("updatedAt")?, r.get("updatedAt")) {
                    (None, None) => true,
                    (Some(a), Some(b)) => a.strict_eq(b),
                    _ => false,
                };
                if !(same_child(&p, &r)? && same_stamp) {
                    queue.push(p);
                }
            }
            json!({ "stored": save_pending(cx, &room, &queue) })
        }
    };
    Ok((answer, false))
}
