//! The house call manager's decisions beside the call machine, slice f
//! (card 6 6.141 part 7f, 4014f) — what `space-call-manager.ts` still
//! decided itself next to `crate::calls::house` (3851k).
//!
//! * **Sealed SDP/ICE waiting for their key** (448bs/3005j): at most 200, the
//!   oldest out first; a flush hands on, in arrival order, what is not a
//!   minute old — an SDP to its peer's chain, an ICE to its handler — and
//!   drops everything else.
//! * **Candidates that arrive before their peer:** at most 64 peers, 64 each;
//!   a 65th peer is refused, a 65th candidate dropped.
//! * **An offer:** on a live connection (not closed, a remote description)
//!   it is answered there; a stale connection is replaced; without one a new
//!   one opens. **Glare** on a live connection (we wait for an answer to our
//!   own offer): the side with the smaller device id is polite and rolls
//!   back, the other ignores the offer. **An answer** is taken only by a peer
//!   that waits for one.
//! * **Whose tiles the call shows** from the server's roster — in SFU mode or
//!   stranded without it, everyone but me; else the mesh peers — and the
//!   call's synthetic key channel `call:<house>`.
//!
//! The peer connections, the tracks, the workers and the SFU stay on the web;
//! the states they report are handed in.

use super::js;
use super::roles::{Run, S};
use super::sync::members::{dot, elements, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::number;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 8] = [
    "sealedSignalBuffer", "sealedSignalFlush", "earlyIceAdd", "sdpOfferPlan", "renegotiationPlan", "sdpAnswerPlan", "callParticipantIds", "callChannelOf",
];

/// Sealed signals kept while their key is missing.
pub const SEALED_SIGNAL_MAX: usize = 200;
/// How long a sealed signal waits (`SEALED_SIGNAL_MAX_AGE_MS`).
pub const SEALED_SIGNAL_MAX_AGE_MS: f64 = 60_000.0;
/// Early candidates: peers, and candidates per peer.
pub const EARLY_ICE_PEERS: usize = 64;
pub const EARLY_ICE_EACH: usize = 64;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

/// `sealedSignalBuffer(pending, msg, now)`.
fn buffer(pending: Option<&Jv>, msg: Option<Jv>, now: Option<Jv>) -> S<Jv> {
    let mut next = elements(pending)?.clone();
    if next.len() >= SEALED_SIGNAL_MAX {
        next.remove(0);
    }
    let mut o = Lit::new();
    o.set("msg", msg).set("at", now);
    next.push(o.done());
    Ok(Jv::Arr(next))
}

/// `sealedSignalFlush(pending, now)`.
fn flush(pending: Option<&Jv>, now: Option<&Jv>) -> S<Jv> {
    let cutoff = number(now) - SEALED_SIGNAL_MAX_AGE_MS;
    let mut out = Vec::new();
    for e in elements(pending)? {
        let (msg, at) = (dot(Some(e), "msg")?, dot(Some(e), "at")?);
        // `at < cutoff` as JavaScript compares (a text that is no number is never less).
        if number(at.as_ref()) < cutoff {
            continue;
        }
        let ty = match &msg {
            None | Some(Jv::Null) => None,
            m => dot(m.as_ref(), "type")?,
        };
        let route = if is(ty.as_ref(), "space_call_sdp") {
            "sdp"
        } else if is(ty.as_ref(), "space_call_ice") {
            "ice"
        } else {
            continue;
        };
        let mut o = Lit::new();
        o.set("route", Some(s(route))).set("msg", msg);
        out.push(o.done());
    }
    Ok(Jv::Arr(out))
}

/// `earlyIceAdd(early, peerId, candidate)`: the entries in their order.
fn early_ice(early: Option<&Jv>, peer: Option<&Jv>, candidate: Option<Jv>) -> S<Jv> {
    let entries = elements(early)?.clone();
    let key = |e: &Jv| match e {
        Jv::Arr(p) => p.first().cloned(),
        _ => None,
    };
    let at = entries.iter().position(|e| matches!((key(e), peer), (Some(a), Some(b)) if a.strict_eq(b)));
    if at.is_none() && entries.len() >= EARLY_ICE_PEERS {
        return Ok(Jv::Arr(entries));
    }
    let mut entries = entries;
    let mut list = match at.and_then(|i| match &entries[i] {
        Jv::Arr(p) => p.get(1).cloned(),
        _ => None,
    }) {
        Some(Jv::Arr(l)) => l,
        _ => Vec::new(),
    };
    if list.len() < EARLY_ICE_EACH {
        list.push(candidate.unwrap_or(Jv::Null));
    }
    let entry = Jv::Arr(vec![peer.cloned().unwrap_or(Jv::Null), Jv::Arr(list)]);
    match at {
        Some(i) => entries[i] = entry,
        None => entries.push(entry),
    }
    Ok(Jv::Arr(entries))
}

/// `sdpOfferPlan(existing)`.
fn offer_plan(existing: Option<&Jv>) -> S<&'static str> {
    if !truthy(existing) {
        return Ok("new");
    }
    let live = !is(dot(existing, "signalingState")?.as_ref(), "closed") && truthy(dot(existing, "hasRemote")?.as_ref());
    Ok(if live { "renegotiate" } else { "replace" })
}

/// `renegotiationPlan(myDeviceId, peerId, signalingState)` — `(me ?? '') < peer` as UTF-16 units compare.
fn renegotiation(me: Option<&Jv>, peer: Option<&Jv>, state: Option<&Jv>) -> &'static str {
    if !is(state, "have-local-offer") {
        return "answer";
    }
    let me = match me {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::string_of(Some(v)),
    };
    let peer = js::string_of(peer);
    if me < peer { "rollback" } else { "ignore" }
}

/// `sdpAnswerPlan(peer)`.
fn answer_plan(peer: Option<&Jv>) -> S<&'static str> {
    Ok(if truthy(peer) && is(dot(peer, "signalingState")?.as_ref(), "have-local-offer") { "apply" } else { "drop" })
}

/// `callParticipantIds(view)`.
fn participants(view: Option<&Jv>) -> S<Jv> {
    let roster = is(dot(view, "mode")?.as_ref(), "sfu") || truthy(dot(view, "sfuStranded")?.as_ref());
    if !roster {
        return Ok(Jv::Null);
    }
    let me = dot(view, "myDeviceId")?;
    let ids = dot(view, "participantIds")?;
    let kept: Vec<Jv> = elements(ids.as_ref())?.iter().filter(|id| !matches!(&me, Some(m) if m.strict_eq(id))).cloned().collect();
    Ok(Jv::Arr(kept))
}

pub(super) fn run(_r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "sealedSignalBuffer" => {
            let (p, msg, now) = (a("pending")?, a("msg")?, a("now")?);
            buffer(p.as_ref(), msg, now)?
        }
        "sealedSignalFlush" => {
            let (p, now) = (a("pending")?, a("now")?);
            flush(p.as_ref(), now.as_ref())?
        }
        "earlyIceAdd" => {
            let (e, peer, c) = (a("early")?, a("peerId")?, a("candidate")?);
            early_ice(e.as_ref(), peer.as_ref(), c)?
        }
        "sdpOfferPlan" => s(offer_plan(a("existing")?.as_ref())?),
        "renegotiationPlan" => {
            let (me, peer, st) = (a("myDeviceId")?, a("peerId")?, a("signalingState")?);
            s(renegotiation(me.as_ref(), peer.as_ref(), st.as_ref()))
        }
        "sdpAnswerPlan" => s(answer_plan(a("peer")?.as_ref())?),
        "callParticipantIds" => participants(a("view")?.as_ref())?,
        "callChannelOf" => {
            let sp = a("spaceId")?;
            if truthy(sp.as_ref()) {
                let mut t = u16s("call:");
                t.extend(js::string_of(sp.as_ref()));
                Jv::Str(t)
            } else {
                Jv::Null
            }
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
