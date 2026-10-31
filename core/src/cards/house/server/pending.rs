//! This device's own join marks and a child's held answers (`spaces-api.ts`,
//! card 6 part 2d-2, 4009b).
//!
//! * The marks `aregoland_pending_join_requests` — the 1157 proof that THIS
//!   device asked. Read through the door (2158t: a shelved mark is a real
//!   request). The reconcile (1220) stamps `closed_at` on a mark the server no
//!   longer holds open and takes it off one it holds again; an answer waiting
//!   at the house counts as open. No mark is ever removed by it.
//! * The held answers `aregoland_held_join_responses` (1211) — a founder's
//!   yes to a child whose guardian has not agreed yet: the newest per house,
//!   at most eight, none older than thirty days. Since 1297 only a marker:
//!   the answer itself is fetched from the server again.

use serde_json::Value;

use super::joins::own_requests;
use super::{ret, Run};
use crate::transport::sync::json::iso;
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 7] = [
    "loadPendingRequests",
    "savePendingRequest",
    "removePendingRequest",
    "reconcilePendingRequests",
    "holdJoinResponse",
    "peekHeldJoinResponseFounder",
    "takeHeldJoinResponse",
];

/// The ops that keep a record — actions as well.
pub const WRITERS: [&str; 5] = ["savePendingRequest", "removePendingRequest", "reconcilePendingRequests", "holdJoinResponse", "takeHeldJoinResponse"];

/// `HELD_JOIN_RESPONSES_MAX`.
const HELD_MAX: usize = 8;
/// `HELD_JOIN_RESPONSE_TTL_MS`: the server clears an answered row after the same time.
const HELD_TTL_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "loadPendingRequests" => ret(Some(Jv::Arr(load_marks(r)))),
        "savePendingRequest" => {
            let req = js::arg(m, "req")?;
            let space = pjs::index(req.as_ref(), "space_id")?;
            let mut list = without(load_marks(r), space.as_ref())?;
            list.push(req.unwrap_or(Jv::Null));
            write_marks(r, &list);
            Ok(Value::Null)
        }
        "removePendingRequest" => {
            let space = js::arg(m, "spaceId")?;
            let list = without(load_marks(r), space.as_ref())?;
            write_marks(r, &list);
            Ok(Value::Null)
        }
        "reconcilePendingRequests" => reconcile(r, m),
        "holdJoinResponse" => {
            let (space, msg) = (js::arg(m, "spaceId")?, js::arg(m, "msg")?);
            if !pjs::truthy(space.as_ref()) {
                return Ok(Value::Null);
            }
            let mut list = held_without(load_held(r), space.as_ref());
            let mut h = Jv::obj();
            h.set("space_id", space.unwrap_or(Jv::Null));
            h.set("held_at", Jv::Num(r.at));
            h.set("msg", msg.unwrap_or(Jv::Null));
            list.push(Jv::Obj(h));
            let keep = list.len().saturating_sub(HELD_MAX);
            save_held(r, &list[keep..]);
            Ok(Value::Null)
        }
        "peekHeldJoinResponseFounder" => {
            let space = js::arg(m, "spaceId")?;
            let hit = load_held(r).into_iter().find(|h| js::opt(Some(h), "space_id").is_some_and(|s| space.as_ref().is_some_and(|x| js::same(&s, x))));
            let founder = hit.and_then(|h| js::opt(js::opt(Some(&h), "msg").as_ref(), "gruender_id"));
            ret(Some(match founder {
                Some(Jv::Str(s)) => Jv::Str(s),
                _ => js::s(""),
            }))
        }
        "takeHeldJoinResponse" => {
            let space = js::arg(m, "spaceId")?;
            let list = load_held(r);
            let hit = list.iter().find(|h| held_is(h, space.as_ref())).cloned();
            // Written back also without a hit: the expired ones go from the disk too.
            save_held(r, &held_without(list, space.as_ref()));
            ret(Some(hit.and_then(|h| js::opt(Some(&h), "msg")).unwrap_or(Jv::Null)))
        }
        _ => Err(super::super::unknown("server", op)),
    }
}

/// `loadPendingRequests()`: the stored list, `[]` when it is none.
pub(super) fn load_marks(r: &Run) -> Vec<Jv> {
    match pjs::read(r.cx, &keys::AREGOLAND_PENDING_JOIN_REQUESTS).and_then(|t| Jv::parse(&t)) {
        Some(Jv::Arr(a)) => a,
        _ => vec![],
    }
}

pub(super) fn write_marks(r: &Run, list: &[Jv]) {
    if r.write {
        pjs::write(r.cx, &keys::AREGOLAND_PENDING_JOIN_REQUESTS, &Jv::Arr(list.to_vec()).text());
    }
}

/// `list.filter(r => r.space_id !== id)` — a mark that is no object throws, as in the web.
pub(super) fn without(list: Vec<Jv>, id: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::with_capacity(list.len());
    for x in list {
        let s = pjs::index(Some(&x), "space_id")?;
        if !strict_eq(s.as_ref(), id) {
            out.push(x);
        }
    }
    Ok(out)
}

/// `a === b` with `undefined` as `None`.
fn strict_eq(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

fn reconcile(r: &mut Run, m: &mut Members) -> R<Value> {
    let (user, key) = (js::arg(m, "userId")?, js::arg(m, "key")?);
    let only = js::arg(m, "onlySpaceIds")?;
    let list = load_marks(r);
    if list.is_empty() {
        return ret(Some(Jv::Arr(list)));
    }
    let Some(stand) = own_requests(r, user.as_ref(), key.as_ref())? else { return Ok(Value::Null) };
    let Some((open_ids, responses)) = stand else { return ret(Some(Jv::Null)) };
    // 1220: an answer waiting at the house keeps its request open.
    let mut open = open_ids;
    open.extend(responses.iter().filter_map(|x| js::opt(Some(x), "space_id")));
    let is_open = |id: Option<&Jv>| id.is_some_and(|id| open.iter().any(|o| o.strict_eq(id)));
    // 3301 (H1): only the houses asked under this identity.
    let only: Option<Vec<Jv>> = match only {
        Some(Jv::Arr(a)) => Some(a),
        _ => None,
    };
    let mut changed = false;
    let mut next = Vec::with_capacity(list.len());
    for x in list {
        let space = pjs::index(Some(&x), "space_id")?;
        if let Some(only) = &only {
            if !space.as_ref().is_some_and(|s| only.iter().any(|o| o.strict_eq(s))) {
                next.push(x);
                continue;
            }
        }
        let closed = pjs::index(Some(&x), "closed_at")?;
        if is_open(space.as_ref()) {
            if !pjs::truthy(closed.as_ref()) {
                next.push(x);
                continue;
            }
            // Open again: the reason is done with and goes.
            changed = true;
            next.push(Jv::Obj(js::rest(&x, &["closed_at"])));
            continue;
        }
        if pjs::truthy(closed.as_ref()) {
            next.push(x);
            continue;
        }
        changed = true;
        let mut o = x.spread();
        o.set("closed_at", Jv::Str(crate::jsv::jv::u16s(&iso(r.at as i64))));
        next.push(Jv::Obj(o));
    }
    if changed {
        write_marks(r, &next);
    }
    ret(Some(Jv::Arr(next)))
}

/// `loadHeldJoinResponses()`: the well-formed ones younger than thirty days.
fn load_held(r: &Run) -> Vec<Jv> {
    let Some(Jv::Arr(list)) = pjs::read(r.cx, &keys::AREGOLAND_HELD_JOIN_RESPONSES).and_then(|t| Jv::parse(&t)) else { return vec![] };
    let oldest = r.at - HELD_TTL_MS;
    list.into_iter()
        .filter(|h| {
            matches!(h, Jv::Obj(_) | Jv::Arr(_))
                && matches!(js::opt(Some(h), "space_id"), Some(Jv::Str(_)))
                && matches!(js::opt(Some(h), "held_at"), Some(Jv::Num(n)) if n >= oldest)
                && js::opt(Some(h), "msg").is_some_and(|m| m.truthy() && js::is_object(Some(&m)))
        })
        .collect()
}

fn held_is(h: &Jv, id: Option<&Jv>) -> bool {
    strict_eq(js::opt(Some(h), "space_id").as_ref(), id)
}

fn held_without(list: Vec<Jv>, id: Option<&Jv>) -> Vec<Jv> {
    list.into_iter().filter(|h| !held_is(h, id)).collect()
}

/// `saveHeldJoinResponses`: an empty list removes the record.
fn save_held(r: &Run, list: &[Jv]) {
    if !r.write {
        return;
    }
    if list.is_empty() {
        pjs::drop(r.cx, &keys::AREGOLAND_HELD_JOIN_RESPONSES);
    } else {
        pjs::write(r.cx, &keys::AREGOLAND_HELD_JOIN_RESPONSES, &Jv::Arr(list.to_vec()).text());
    }
}
