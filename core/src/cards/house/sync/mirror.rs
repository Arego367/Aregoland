//! A house between the person's own devices (4459i; card 6, 3505/3505s/
//! 3606), moved into the core from `own-house-mirror.ts`:
//!
//! * the content hash of a house state (`ownHash`: cyrb53 over UTF-16
//!   units, base 36 — a fingerprint, not a security check);
//! * a scan (`ownScan`): the marks that go (a leave after 30 days, a house
//!   ended or cleared here at once), the houses whose state changed since the
//!   last entry written or received, a house left here sent again only after
//!   a re-join, and the echo brake (saves within 30 s of a received state
//!   count as its echo; after 3 in a row the house waits for a quiet moment);
//! * the entries: a leave (`ownLeft`), a death (`ownEnded`), the recent
//!   deaths offered (`ownRecent`, as long as a leave), which entries wait in
//!   the outbox (`ownVolatile`: the leave and the death only);
//! * a received entry: its form (`ownIsItem`), a leave (`ownLeftPlan`: only
//!   MY membership, signed during it, newer than a leave kept), a death
//!   (`ownEndedPlan`: of a house held here and not dead yet), a state
//!   (`ownStatePlan`: not the same hash, not left here unless re-joined since,
//!   not cleared here);
//! * what this device offers (`ownOffered`) and which houses it has not
//!   offered yet (`ownNotMirrored`).
//!
//! What stays on the web: which identity this device has in a house, the
//! house state as a sibling gets it (`buildSyncPayload`), the stores, the
//! appliers and the held states, the leave's and death's signature checks,
//! the purge, the timers and the diagnostics lines. `Date.parse` of a join
//! time beyond ISO is asked through [`super::ask`].

use serde_json::Value;

use super::ask::{iso_of, Ask, Run};
use super::members::{same, truthy};
use super::{arg, text};
use crate::cards::cooking::jsx;
use crate::cards::house::leave::leave_is_current;
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

/// A leave record is offered on for this long, then it goes.
pub const LEFT_KEEP_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// Saves this soon after a received state count as its echo.
pub const ECHO_WINDOW_MS: f64 = 30_000.0;
/// So many echoes in a row, then this house waits for a quiet moment.
pub const MAX_ECHOES: f64 = 3.0;

/// The ops of this file.
pub const OPS: [&str; 12] = [
    "ownHash", "ownScan", "ownLeft", "ownEnded", "ownRecent", "ownVolatile", "ownIsItem", "ownLeftPlan", "ownEndedPlan", "ownStatePlan", "ownOffered",
    "ownNotMirrored",
];

/// cyrb53 of a text's UTF-16 units, as `hashText`.
pub fn cyrb53(text: &[u16]) -> String {
    let (mut h1, mut h2): (u32, u32) = (0xdeadbeef, 0x41c6ce57);
    for &ch in text {
        h1 = (h1 ^ ch as u32).wrapping_mul(2654435761);
        h2 = (h2 ^ ch as u32).wrapping_mul(1597334677);
    }
    h1 = (h1 ^ (h1 >> 16)).wrapping_mul(2246822507) ^ (h2 ^ (h2 >> 13)).wrapping_mul(3266489909);
    h2 = (h2 ^ (h2 >> 16)).wrapping_mul(2246822507) ^ (h1 ^ (h1 >> 13)).wrapping_mul(3266489909);
    let mut n = 4294967296u64 * (2097151 & h2) as u64 + h1 as u64;
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

fn get<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    v.and_then(|v| v.get(k))
}

fn obj_entries(v: Option<&Jv>) -> Vec<(String, Jv)> {
    match v {
        Some(Jv::Obj(o)) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
        _ => Vec::new(),
    }
}

fn list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

fn has_id(ids: &[Jv], id: &str) -> bool {
    ids.iter().any(|x| x.is_str(id))
}

/// `` `${prefix}${v}` ``.
fn tagged(prefix: &str, v: Option<&Jv>) -> Jv {
    let mut t: U16 = u16s(prefix);
    t.extend(jsx::to_js_string(v));
    Jv::Str(t)
}

fn mark(updated: Jv, from: Option<&Jv>, hash: Option<&Jv>, left: Option<&Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("updatedAt", updated);
    o.set("from", from.cloned().unwrap_or(Jv::Null));
    o.set("hash", hash.cloned().unwrap_or(Jv::Null));
    if let Some(l) = left {
        o.set("left", l.clone());
    }
    Jv::Obj(o)
}

/// Was the leave overtaken by a re-join (a membership that began after it)?
fn rejoined(ask: &mut Ask, left: Option<&Jv>, row: Option<&Jv>) -> Run<bool> {
    Ok(truthy(row) && !leave_is_current(ask, left, row)?)
}

/// `left.left_at >= other.left_at` as JavaScript compares the two.
fn not_older(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x >= y,
        _ => pjs::number(a) >= pjs::number(b),
    }
}

/// A scan: the marks after it, the entries to send and the echo counts.
fn scan(ask: &mut Ask, m: &mut Members) -> Run<Jv> {
    let (meta, houses, dead, deleted, received, echoes_in) = (arg(m, "meta")?, arg(m, "houses")?, arg(m, "dead")?, arg(m, "deleted")?, arg(m, "received")?, arg(m, "echoes")?);
    let now = pjs::number(arg(m, "now")?.as_ref());
    let (dead, deleted) = (list(dead.as_ref()), list(deleted.as_ref()));
    let mut marks = match meta {
        Some(Jv::Obj(o)) => o,
        _ => Jv::obj(),
    };
    let mut echoes = match echoes_in {
        Some(Jv::Obj(o)) => o,
        _ => Jv::obj(),
    };
    let mut changed = false;
    for (id, mk) in obj_entries(Some(&Jv::Obj(marks.clone()))) {
        // A leave is offered on for a while; the mark of a house that ended
        // or was cleared here goes at once (3606).
        let gone = match get(Some(&mk), "left").filter(|l| l.truthy()) {
            Some(l) => now - pjs::number(get(Some(l), "left_at")) > LEFT_KEEP_MS,
            None => has_id(&dead, &id) || has_id(&deleted, &id),
        };
        if gone {
            marks.remove(&id);
            changed = true;
        }
    }
    let mut sends = Vec::new();
    let mut stopped = Vec::new();
    for h in list(houses.as_ref()) {
        let id = match get(Some(&h), "id").and_then(Jv::as_str) {
            Some(s) => crate::jsv::jv::lossy(s),
            None => continue,
        };
        let prev = marks.get(&id).cloned();
        if prev.is_some() && same(get(prev.as_ref(), "hash"), get(Some(&h), "hash")) {
            continue;
        }
        if let Some(left) = get(prev.as_ref(), "left").filter(|l| l.truthy()) {
            // Left here (the clearing may still run) — only a re-join sends it again.
            if !rejoined(ask, Some(left), get(Some(&h), "row"))? {
                continue;
            }
        }
        let got = get(received.as_ref(), &id).filter(|v| !matches!(v, Jv::Null)).map(|v| pjs::number(Some(v)));
        if got.is_some_and(|at| now - at < ECHO_WINDOW_MS) {
            let n = match echoes.get(&id) {
                Some(Jv::Num(x)) => *x,
                _ => 0.0,
            } + 1.0;
            echoes.set(&id, Jv::Num(n));
            if n > MAX_ECHOES {
                if n == MAX_ECHOES + 1.0 {
                    stopped.push(Jv::s(&id));
                }
                continue;
            }
        } else {
            echoes.remove(&id);
        }
        let updated = iso_of(now);
        marks.set(&id, mark(updated.clone(), get(Some(&h), "from"), get(Some(&h), "hash"), None));
        changed = true;
        let mut s = Jv::obj();
        s.set("id", Jv::s(&id));
        s.set("updatedAt", updated);
        s.set("from", get(Some(&h), "from").cloned().unwrap_or(Jv::Null));
        s.set("hash", get(Some(&h), "hash").cloned().unwrap_or(Jv::Null));
        sends.push(Jv::Obj(s));
    }
    let mut o = Jv::obj();
    o.set("meta", Jv::Obj(marks));
    o.set("changed", Jv::Bool(changed));
    o.set("sends", Jv::Arr(sends));
    o.set("echoes", Jv::Obj(echoes));
    o.set("stopped", Jv::Arr(stopped));
    Ok(Jv::Obj(o))
}

/// The death entry of a house closed or learnt here (`ended:<died_at>`).
fn ended_item(death: &Jv) -> Jv {
    let died = get(Some(death), "died_at");
    let mut o = Jv::obj();
    o.set("id", get(Some(death), "space_id").cloned().unwrap_or(Jv::Null));
    o.set("updatedAt", iso_of(pjs::number(died)));
    o.set("from", get(Some(death), "founder_id").cloned().unwrap_or(Jv::Null));
    o.set("hash", tagged("ended:", died));
    o.set("ended", death.clone());
    Jv::Obj(o)
}

fn recent(deaths: Option<&Jv>, now: f64) -> Vec<Jv> {
    list(deaths).into_iter().filter(|d| now - pjs::number(get(Some(d), "died_at")) <= LEFT_KEEP_MS).collect()
}

/// `isItem`: an id, an author and a hash, and a leave, a death or a state.
fn is_item(i: Option<&Jv>) -> bool {
    let s = |k: &str| get(i, k).and_then(Jv::as_str);
    matches!(i, Some(Jv::Obj(_)))
        && s("id").is_some_and(|x| !x.is_empty())
        && s("from").is_some_and(|x| !x.is_empty())
        && s("hash").is_some()
        && (truthy(get(i, "left")) || truthy(get(i, "ended")) || matches!(get(i, "payload"), Some(Jv::Obj(_) | Jv::Arr(_))))
}

fn plan(word: &str, meta: Option<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("do", Jv::s(word));
    if let Some(m) = meta {
        o.set("meta", m);
    }
    Jv::Obj(o)
}

fn op_of(ask: &mut Ask, op: &str, m: &mut Members) -> Run<Value> {
    Ok(match op {
        "ownHash" => {
            let t = arg(m, "text")?;
            Value::String(cyrb53(&jsx::to_js_string(t.as_ref())))
        }
        "ownScan" => text(scan(ask, m)?),
        "ownLeft" => {
            // `null` when the leave is not of this house.
            let (space, leave, now) = (arg(m, "spaceId")?, arg(m, "leave")?, arg(m, "now")?);
            if !truthy(space.as_ref()) || !same(get(leave.as_ref(), "space_id"), space.as_ref()) {
                return Ok(text(Jv::Null));
            }
            let l = leave.unwrap_or(Jv::Null);
            let updated = iso_of(pjs::number(now.as_ref()));
            let (from, hash) = (get(Some(&l), "device_id").cloned(), tagged("left:", get(Some(&l), "left_at")));
            let mut item = Jv::obj();
            item.set("id", space.clone().unwrap_or(Jv::Null));
            item.set("updatedAt", updated.clone());
            item.set("from", from.clone().unwrap_or(Jv::Null));
            item.set("hash", hash.clone());
            item.set("left", l.clone());
            let mut o = Jv::obj();
            o.set("item", Jv::Obj(item));
            o.set("meta", mark(updated, from.as_ref(), Some(&hash), Some(&l)));
            text(Jv::Obj(o))
        }
        "ownEnded" => text(ended_item(&arg(m, "death")?.unwrap_or(Jv::Null))),
        "ownRecent" => {
            let (deaths, now) = (arg(m, "deaths")?, pjs::number(arg(m, "now")?.as_ref()));
            text(Jv::Arr(recent(deaths.as_ref(), now)))
        }
        "ownVolatile" => {
            let i = arg(m, "item")?;
            Value::Bool(!truthy(get(i.as_ref(), "left")) && !truthy(get(i.as_ref(), "ended")))
        }
        "ownIsItem" => Value::Bool(is_item(arg(m, "item")?.as_ref())),
        "ownLeftPlan" => {
            // `refuse`, `verify` (the house is held here: check the signature
            // first) or `write`; with the mark to keep.
            let (item, known, row, held) = (arg(m, "item")?, arg(m, "known")?, arg(m, "row")?, arg(m, "held")?);
            let left = get(item.as_ref(), "left");
            let keep = mark(get(item.as_ref(), "updatedAt").cloned().unwrap_or(Jv::Null), get(item.as_ref(), "from"), get(item.as_ref(), "hash"), left);
            let word = if !same(get(left, "space_id"), get(item.as_ref(), "id")) {
                "refuse"
            } else if get(known.as_ref(), "left").is_some_and(Jv::truthy) && not_older(get(get(known.as_ref(), "left"), "left_at"), get(left, "left_at")) {
                "refuse"
            } else if truthy(held.as_ref()) {
                // Only MY membership, and only one the leave was signed during.
                let r = row.as_ref().filter(|r| truthy(Some(r)));
                if r.is_none() || !same(get(r, "deviceId"), get(left, "member_id")) || !leave_is_current(ask, left, r)? {
                    "refuse"
                } else {
                    "verify"
                }
            } else {
                "write"
            };
            text(plan(word, Some(keep)))
        }
        "ownEndedPlan" => {
            let (item, dead, held) = (arg(m, "item")?, arg(m, "dead")?, arg(m, "held")?);
            let ok = same(get(get(item.as_ref(), "ended"), "space_id"), get(item.as_ref(), "id")) && !truthy(dead.as_ref()) && truthy(held.as_ref());
            Value::Bool(ok)
        }
        "ownStatePlan" => {
            // `refuse`, `apply`, or `again` (re-joined: the re-creation guard lifted first); with the mark.
            let (item, known, row, deleted) = (arg(m, "item")?, arg(m, "known")?, arg(m, "row")?, arg(m, "deleted")?);
            let keep = mark(get(item.as_ref(), "updatedAt").cloned().unwrap_or(Jv::Null), get(item.as_ref(), "from"), get(item.as_ref(), "hash"), None);
            let k = known.as_ref().filter(|k| truthy(Some(k)));
            let word = if k.is_some() && same(get(k, "hash"), get(item.as_ref(), "hash")) {
                "refuse"
            } else if let Some(left) = get(k, "left").filter(|l| l.truthy()) {
                if rejoined(ask, Some(left), row.as_ref())? { "again" } else { "refuse" }
            } else if truthy(deleted.as_ref()) {
                "refuse"
            } else {
                "apply"
            };
            text(plan(word, Some(keep)))
        }
        "ownOffered" => {
            // Every house held here (not left), the recent deaths, the leaves kept.
            let (meta, houses, deaths, now) = (arg(m, "meta")?, arg(m, "houses")?, arg(m, "deaths")?, pjs::number(arg(m, "now")?.as_ref()));
            let mut out = Vec::new();
            let mut here: Vec<Jv> = Vec::new();
            for h in list(houses.as_ref()) {
                let id = get(Some(&h), "id").cloned().unwrap_or(Jv::Null);
                let mk = id.as_str().and_then(|s| get(meta.as_ref(), &crate::jsv::jv::lossy(s))).cloned();
                if truthy(get(mk.as_ref(), "left")) {
                    continue;
                }
                here.push(id.clone());
                let fresh = mk.is_some() && same(get(mk.as_ref(), "hash"), get(Some(&h), "hash"));
                let mut o = Jv::obj();
                o.set("id", id);
                o.set("updatedAt", if fresh { get(mk.as_ref(), "updatedAt").cloned().unwrap_or(Jv::Null) } else { Jv::s("") });
                o.set("from", get(Some(&h), "from").cloned().unwrap_or(Jv::Null));
                o.set("hash", get(Some(&h), "hash").cloned().unwrap_or(Jv::Null));
                out.push(Jv::Obj(o));
            }
            let mut ended: Vec<Jv> = Vec::new();
            for d in recent(deaths.as_ref(), now) {
                ended.push(get(Some(&d), "space_id").cloned().unwrap_or(Jv::Null));
                out.push(ended_item(&d));
            }
            for (id, mk) in obj_entries(meta.as_ref()) {
                let Some(left) = get(Some(&mk), "left").filter(|l| l.truthy()) else { continue };
                if has_id(&here, &id) || has_id(&ended, &id) {
                    continue;
                }
                let mut o = Jv::obj();
                o.set("id", Jv::s(&id));
                o.set("updatedAt", get(Some(&mk), "updatedAt").cloned().unwrap_or(Jv::Null));
                o.set("from", get(Some(&mk), "from").cloned().unwrap_or(Jv::Null));
                o.set("hash", get(Some(&mk), "hash").cloned().unwrap_or(Jv::Null));
                o.set("left", left.clone());
                out.push(Jv::Obj(o));
            }
            text(Jv::Arr(out))
        }
        "ownNotMirrored" => {
            let (meta, houses) = (arg(m, "meta")?, arg(m, "houses")?);
            let mut out = Vec::new();
            for h in list(houses.as_ref()) {
                let id = get(Some(&h), "id").cloned().unwrap_or(Jv::Null);
                let mk = id.as_str().and_then(|s| get(meta.as_ref(), &crate::jsv::jv::lossy(s))).cloned();
                if !truthy(get(mk.as_ref(), "left")) && !(mk.is_some() && same(get(mk.as_ref(), "hash"), get(Some(&h), "hash"))) {
                    out.push(id);
                }
            }
            text(Jv::Arr(out))
        }
        _ => unreachable!(),
    })
}

pub fn run(ask: &mut Ask, op: &str, m: &mut Members) -> Option<Run<Value>> {
    if !OPS.contains(&op) {
        return None;
    }
    Some(op_of(ask, op, m))
}
