//! How a house's death travels (card 6.87, 1213; 6.141 part 4f, 4011f) —
//! `space-death-sync.ts`. The death notice and its acknowledgement ride in the
//! house-sync envelope; the death book (`death.rs`) holds what is owed.
//!
//! * The shapes: `space-death` with a house id and a death; `space-death-ack`
//!   with a house id only — who acknowledges is the envelope's sender.
//! * The founder's broadcast: every other member into the outbox (never me,
//!   never `aregoland`), the forward marked done, the outbox flushed.
//! * The receive path: the house id from the envelope; already dead → only
//!   acknowledged again (every time — a lost acknowledgement must be able to
//!   come again); a house unknown here or a death that fails the check against
//!   the LOCAL founder → nothing; recorded once → acknowledged, and the forward
//!   round: the other members (not the sender) into this device's outbox.
//! * An acknowledgement taken in: only the envelope's sender leaves the outbox.
//! * The flush's selection: every open delivery, or one house's.
//! * The answer to a peer that writes to a dead house: the death, at most once
//!   a minute per peer and house (the brake lives here, in memory, as on the
//!   web).
//!
//! What the book's writers did comes back as an ordered list of `events` —
//! `changed`, `died`, `ack`, `flush` — which the web carries out in that order;
//! the sending itself (sealing, the server, the network) stays on the web.

use std::cell::RefCell;
use std::collections::HashMap;
use std::collections::HashSet;

use super::death::{self, Wrote};
use super::js;
use super::roles::{Run, S};
use super::sync::members::{dot, opt, same, truthy};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 7] = [
    "isSpaceDeathMessage", "isSpaceDeathAckMessage", "broadcastSpaceDeath", "applyIncomingSpaceDeath", "applyIncomingSpaceDeathAck",
    "deathDeliveries", "answerWithSpaceDeath",
];
/// The ops that change the book: their last round is an action. Each answers
/// `{ret, events}`.
pub const WRITERS: [&str; 3] = ["broadcastSpaceDeath", "applyIncomingSpaceDeath", "applyIncomingSpaceDeathAck"];

/// `ANSWER_THROTTLE_MS`.
pub const ANSWER_THROTTLE_MS: f64 = 60.0 * 1000.0;

thread_local! {
    /// The last answer per `peer|house` (in memory only, as the web's `lastAnswer`).
    static LAST_ANSWER: RefCell<HashMap<String, f64>> = RefCell::new(HashMap::new());
}

fn is_object(v: Option<&Jv>) -> bool {
    v.is_some_and(|x| x.truthy() && js::is_object(Some(x)))
}

/// `isSpaceDeathMessage(payload)`.
fn is_death(p: Option<&Jv>) -> bool {
    let Some(p) = p.filter(|p| is_object(Some(p))) else { return false };
    p.get("kind").is_some_and(|k| k.is_str("space-death"))
        && matches!(p.get("space_id"), Some(Jv::Str(s)) if !s.is_empty())
        && is_object(p.get("death"))
}

/// `isSpaceDeathAckMessage(payload)`.
fn is_ack(p: Option<&Jv>) -> bool {
    let Some(p) = p.filter(|p| is_object(Some(p))) else { return false };
    p.get("kind").is_some_and(|k| k.is_str("space-death-ack")) && matches!(p.get("space_id"), Some(Jv::Str(s)) if !s.is_empty())
}

/// `otherMembers(members, myDeviceId)`: without me and without `aregoland`, each once.
fn others(list: Option<&Jv>, me: Option<&Jv>, but: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for m in super::sync::members::or_empty(list)? {
        let id = opt(Some(&m), "deviceId")?;
        let Some(id) = id.filter(|i| i.truthy()) else { continue };
        if same(Some(&id), me) || id.is_str("aregoland") || same(Some(&id), but) {
            continue;
        }
        if seen.insert(id.text()) {
            out.push(id);
        }
    }
    Ok(Jv::Arr(out))
}

/// The events a book writer left: its change, and a death when a house died now.
fn note(events: &mut Vec<Jv>, w: Wrote) {
    if w.saved {
        events.push(js::s("changed"));
    }
    if w.died {
        events.push(js::s("died"));
    }
}

fn answer(ret: Jv, events: Vec<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("ret", ret);
    o.set("events", Jv::Arr(events));
    Jv::Obj(o)
}

/// `broadcastSpaceDeath({death, members, myDeviceId})`: the outbox first, then the forward mark, then the flush.
fn broadcast(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let space = dot(dot(args, "death")?.as_ref(), "space_id")?;
    let mut events = Vec::new();
    let mut w = Wrote::default();
    death::set_pending(r, space.as_ref(), Some(&others(dot(args, "members")?.as_ref(), dot(args, "myDeviceId")?.as_ref(), None)?), &mut w)?;
    note(&mut events, w);
    let mut w = Wrote::default();
    death::mark_forwarded(r, space.as_ref(), None, &mut w);
    note(&mut events, w);
    events.push(js::s("flush"));
    Ok(answer(Jv::Null, events))
}

/// `applyIncomingSpaceDeath(message, expectedSpaceId, myDeviceId, senderDeviceId)`.
fn apply(r: &mut Run, msg: Option<&Jv>, expected: Option<&Jv>, me: Option<&Jv>, sender: Option<&Jv>) -> S<Jv> {
    let mut events = Vec::new();
    if !truthy(expected) || !same(dot(msg, "space_id")?.as_ref(), expected) {
        return Ok(answer(Jv::Bool(false), events));
    }
    // Already dead: acknowledged again, every time.
    if death::dead(&death::load(r), expected) {
        events.push(js::s("ack"));
        return Ok(answer(Jv::Bool(false), events));
    }
    let Some(space) = super::store::load(r.cx).into_iter().find(|h| same(h.get("id"), expected)) else {
        return Ok(answer(Jv::Bool(false), events));
    };
    let mut ex = Jv::obj();
    ex.set("spaceId", expected.unwrap().clone());
    if let Some(f) = space.get("founderId") {
        ex.set("founderId", f.clone());
    }
    let d = dot(msg, "death")?;
    if !death::verify(r, d.as_ref(), Some(&Jv::Obj(ex)))? {
        return Ok(answer(Jv::Bool(false), events));
    }
    let mut w = Wrote::default();
    let recorded = death::record(r, d.as_ref(), &mut w);
    note(&mut events, w);
    if !recorded {
        return Ok(answer(Jv::Bool(false), events));
    }
    events.push(js::s("ack"));
    let book = death::load(r);
    if death::rec_of(&book, expected).is_some_and(|rec| !truthy(rec.get("forwardedAt"))) {
        let mut w = Wrote::default();
        death::mark_forwarded(r, expected, None, &mut w);
        note(&mut events, w);
        let mut w = Wrote::default();
        death::set_pending(r, expected, Some(&others(space.get("members"), me, sender)?), &mut w)?;
        note(&mut events, w);
        events.push(js::s("flush"));
    }
    Ok(answer(Jv::Bool(true), events))
}

/// `applyIncomingSpaceDeathAck(message, expectedSpaceId, senderDeviceId)`: only the envelope's sender leaves.
fn ack(r: &mut Run, msg: Option<&Jv>, expected: Option<&Jv>, sender: Option<&Jv>) -> S<Jv> {
    let mut events = Vec::new();
    if !truthy(expected) || !truthy(sender) || !same(dot(msg, "space_id")?.as_ref(), expected) {
        return Ok(answer(Jv::Null, events));
    }
    let mut w = Wrote::default();
    death::clear_pending(r, expected, Some(&Jv::Arr(vec![sender.unwrap().clone()])), &mut w)?;
    note(&mut events, w);
    Ok(answer(Jv::Null, events))
}

/// `pendingDeathDeliveries()` filtered to one house: the flush's work list.
fn deliveries(r: &Run, only: Option<&Jv>) -> Jv {
    let book = death::load(r);
    let mut out = Vec::new();
    for (space, rec) in book.records.iter() {
        let pending = death::list_of(rec.get("pending"));
        if pending.is_empty() {
            continue;
        }
        let id = Jv::Str(u16s(space));
        if truthy(only) && !same(Some(&id), only) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("spaceId", id);
        o.set("death", rec.get("death").cloned().unwrap_or(Jv::Null));
        o.set("pending", Jv::Arr(pending));
        out.push(Jv::Obj(o));
    }
    Jv::Arr(out)
}

/// `answerWithSpaceDeath(peerDeviceId, spaceId, now)`: the death to send, or
/// `null` (none here, or answered this peer within the minute).
fn answer_with(r: &Run, peer: Option<&Jv>, space: Option<&Jv>, now: Option<Jv>) -> Jv {
    if !truthy(peer) || !truthy(space) {
        return Jv::Null;
    }
    let Some(d) = death::rec_of(&death::load(r), space).and_then(|rec| rec.get("death").cloned()) else { return Jv::Null };
    let key = format!("{}|{}", crate::cards::people::js::key_of(peer), crate::cards::people::js::key_of(space));
    let at = match now {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    };
    let throttled = LAST_ANSWER.with(|l| {
        let mut l = l.borrow_mut();
        if l.get(&key).is_some_and(|prev| at - prev < ANSWER_THROTTLE_MS) {
            return true;
        }
        l.insert(key, at);
        false
    });
    if throttled { Jv::Null } else { d }
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "isSpaceDeathMessage" => Jv::Bool(is_death(a("payload")?.as_ref())),
        "isSpaceDeathAckMessage" => Jv::Bool(is_ack(a("payload")?.as_ref())),
        "broadcastSpaceDeath" => broadcast(r, a("args")?.as_ref())?,
        "applyIncomingSpaceDeath" => {
            let (msg, e, me, s) = (a("message")?, a("expectedSpaceId")?, a("myDeviceId")?, a("senderDeviceId")?);
            apply(r, msg.as_ref(), e.as_ref(), me.as_ref(), s.as_ref())?
        }
        "applyIncomingSpaceDeathAck" => {
            let (msg, e, s) = (a("message")?, a("expectedSpaceId")?, a("senderDeviceId")?);
            ack(r, msg.as_ref(), e.as_ref(), s.as_ref())?
        }
        "deathDeliveries" => deliveries(r, a("onlySpaceId")?.as_ref()),
        "answerWithSpaceDeath" => {
            let (p, s, now) = (a("peerDeviceId")?, a("spaceId")?, a("now")?);
            answer_with(r, p.as_ref(), s.as_ref(), now)
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
