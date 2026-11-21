//! The Nest byte transport's queue (5200c; card 10 „Nest — byte transport",
//! 577h/2916c/2916g/939/940/2949f), moved into the core from
//! `nest-byte-transport.ts`:
//!
//! * the holder candidates (`candidates`: the account's known devices and
//!   every Nest whose id is bound to its address) and the targets an offer and
//!   the queue name (`nestTargets`: the Nests under their address, only those
//!   whose id is a holder; `queueTargets`: those, then every other own holder
//!   device as `mesh:<id>`);
//! * when a file waits for Wi-Fi (`waitsForWifi`: only what goes out by
//!   itself, only while mobile data is not allowed for it, 939);
//! * an offer's end (`offerEnd`): pushed away only after a holder confirmed,
//!   reduced to its preview then — unless it lay here before and this device
//!   never allowed that (940), then it stays whole; with no holder it stays;
//! * the queue's round for one entry (`queueSteps`: an address that is no
//!   holder any more leaves the entry, one skipped this round waits, an own
//!   device goes over the mesh, a Nest by upload; `afterUpload`: only a
//!   finished upload is asked for its proof, a full or broken one is not
//!   asked again this round; `queueDrop`: a file that reached a holder only
//!   now gives way here only with this device's consent);
//! * the incoming transfers cleared (`evict`: stale after five minutes
//!   without a piece, then the oldest while sixteen are open);
//! * the caps and beats these use (`limits`).
//!
//! What stays on the web: the sends, uploads, held proofs, the stores, the
//! mesh's reach, the timers and the diagnostics lines.

use serde_json::Value;

use super::Obj;
use crate::jsv::jv::{num_value, Jv};
use crate::viewmodel::CoreError;

/// The queue's name for an own device reached over the mesh.
pub const MESH_TARGET: &str = "mesh:";
/// The queue is worked through this often in the background.
pub const QUEUE_EVERY_MS: f64 = 10.0 * 60_000.0;
/// The first round after the transport starts.
pub const QUEUE_START_MS: f64 = 15_000.0;
/// At most this many incoming transfers open at once (memory guard).
pub const MAX_INCOMING: usize = 16;
/// An incoming transfer without a piece for this long is dropped.
pub const INCOMING_STALE_MS: f64 = 5.0 * 60_000.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

/// A JSON text the adapter hands in (the web's own values).
fn arg(m: &mut Obj, k: &str) -> Result<Jv, CoreError> {
    let t = m.string(k).map_err(bad)?;
    Jv::parse(&t).ok_or_else(|| bad(format!("cloud nestTransport: `{k}` is no JSON")))
}

fn list(v: &Jv) -> &[Jv] {
    match v {
        Jv::Arr(a) => a.as_slice(),
        _ => &[],
    }
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

/// `new Set(…).add` in insertion order (SameValueZero; parsed objects never meet).
fn add(set: &mut Vec<Jv>, v: &Jv) {
    if !set.iter().any(|x| x.strict_eq(v)) {
        set.push(v.clone());
    }
}

fn has(set: &[Jv], v: &Jv) -> bool {
    set.iter().any(|x| x.strict_eq(v))
}

/// The bound device id of an address (`ep.deviceId`), if truthy.
fn bound(ep: &Jv) -> Option<&Jv> {
    ep.get("deviceId").filter(|d| d.truthy())
}

/// The account's known devices, then every bound Nest id.
fn candidates(known: &Jv, eps: &Jv) -> Vec<Jv> {
    let mut ids = Vec::new();
    for id in list(known) {
        add(&mut ids, id);
    }
    for ep in list(eps) {
        if let Some(d) = bound(ep) {
            add(&mut ids, d);
        }
    }
    ids
}

/// The addresses of the Nests whose bound id is a holder, in the list's order.
fn nest_targets(targets: &Jv, eps: &Jv) -> Vec<Jv> {
    let mut set = Vec::new();
    for t in list(targets) {
        add(&mut set, t);
    }
    list(eps).iter().filter(|ep| bound(ep).is_some_and(|d| has(&set, d))).filter_map(|ep| ep.get("url").cloned()).collect()
}

fn queue_targets(targets: &Jv, eps: &Jv, own: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut nest_ids = Vec::new();
    for ep in list(eps) {
        if let Some(d) = bound(ep) {
            add(&mut nest_ids, d);
        }
    }
    let mut out = nest_targets(targets, eps);
    for id in list(targets) {
        if !id.truthy() || id.strict_eq(own) || has(&nest_ids, id) {
            continue;
        }
        // `${MESH_TARGET}${id}` — the holders are device ids (texts).
        let Some(s) = id.as_str() else { return Err(bad("cloud nestTransport: a holder that is no text".into())) };
        let mut t: Vec<u16> = MESH_TARGET.encode_utf16().collect();
        t.extend_from_slice(s);
        out.push(Jv::Str(t.into()));
    }
    Ok(out)
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestTransport: `{k}` is no number"))),
    }
}

/// An offer's end: what happens to the file here.
fn offer_end(drop: bool, hold: bool, confirmed: f64, consent: bool, had: Option<bool>) -> Jv {
    let what = if !drop {
        "none"
    } else if confirmed > 0.0 && !consent {
        // 940: only a file that lay here before would be taken away.
        match had {
            None => "askHad",
            Some(true) => "keep",
            Some(false) => "preview",
        }
    } else if confirmed > 0.0 {
        "preview"
    } else {
        // No holder confirmed: it stays here, the queue offers it again.
        "store"
    };
    let dropped = what == "preview";
    let mut o = Jv::obj();
    o.set("do", Jv::s(what));
    o.set("droppedLocal", Jv::Bool(dropped));
    o.set("heldLocal", Jv::Bool((hold || what == "keep") && !dropped));
    Jv::Obj(o)
}

/// One entry's round: per address in the entry, what to do now.
fn queue_steps(targets: &Jv, due: &Jv, skip: &Jv) -> Vec<Jv> {
    let (due, skip) = (list(due), list(skip));
    list(targets)
        .iter()
        .map(|url| {
            let mut o = Jv::obj();
            o.set("url", url.clone());
            let what = if !has(due, url) {
                "drop"
            } else if has(skip, url) {
                "skip"
            } else if let Some(peer) = url.as_str().and_then(|s| {
                let p: Vec<u16> = MESH_TARGET.encode_utf16().collect();
                s.starts_with(&p).then(|| s[p.len()..].to_vec())
            }) {
                o.set("peer", Jv::Str(peer.into()));
                "mesh"
            } else {
                "nest"
            };
            o.set("do", Jv::s(what));
            Jv::Obj(o)
        })
        .collect()
}

/// The incoming transfers to clear (their places in the open list).
fn evict(now: f64, touched: &[f64]) -> Vec<usize> {
    let mut out: Vec<usize> = (0..touched.len()).filter(|&i| now - touched[i] > INCOMING_STALE_MS).collect();
    let mut left: Vec<usize> = (0..touched.len()).filter(|i| !out.contains(i)).collect();
    while left.len() >= MAX_INCOMING {
        out.push(left.remove(0));
    }
    out
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(match q {
        "limits" => {
            let mut o = Jv::obj();
            o.set("meshTarget", Jv::s(MESH_TARGET));
            o.set("queueEveryMs", Jv::Num(QUEUE_EVERY_MS));
            o.set("queueStartMs", Jv::Num(QUEUE_START_MS));
            o.set("maxIncoming", Jv::Num(MAX_INCOMING as f64));
            o.set("incomingStaleMs", Jv::Num(INCOMING_STALE_MS));
            answer(Jv::Obj(o))
        }
        "candidates" => {
            let (known, eps) = (arg(m, "known")?, arg(m, "eps")?);
            answer(Jv::Arr(candidates(&known, &eps)))
        }
        "nestTargets" => {
            let (targets, eps) = (arg(m, "targets")?, arg(m, "eps")?);
            answer(Jv::Arr(nest_targets(&targets, &eps)))
        }
        "queueTargets" => {
            let (targets, eps, own) = (arg(m, "targets")?, arg(m, "eps")?, arg(m, "own")?);
            answer(Jv::Arr(queue_targets(&targets, &eps, &own)?))
        }
        "waitsForWifi" => {
            let (auto, defer) = (flag(m, "auto")?, flag(m, "defer")?);
            Value::Bool(auto && defer)
        }
        "offerEnd" => {
            let (drop, hold, consent) = (flag(m, "drop")?, flag(m, "hold")?, flag(m, "consent")?);
            let confirmed = num(m, "confirmed")?;
            let had = match m.value("had") {
                None => None,
                Some(Jv::Bool(b)) => Some(b),
                Some(_) => return Err(bad("cloud nestTransport: `had` is no boolean".into())),
            };
            answer(offer_end(drop, hold, confirmed, consent, had))
        }
        "queueSteps" => {
            let (targets, due, skip) = (arg(m, "targets")?, arg(m, "due")?, arg(m, "skip")?);
            answer(Jv::Arr(queue_steps(&targets, &due, &skip)))
        }
        "afterUpload" => {
            let kind = m.string("kind").map_err(bad)?;
            let mut o = Jv::obj();
            o.set("prove", Jv::Bool(kind == "ok"));
            o.set("skip", Jv::Bool(kind == "full" || kind == "interrupted"));
            answer(Jv::Obj(o))
        }
        "queueDrop" => {
            let confirmed = num(m, "confirmed")?;
            let (drop, given, consent) = (flag(m, "drop")?, flag(m, "given")?, flag(m, "consent")?);
            Value::Bool(confirmed > 0.0 && drop && !given && consent)
        }
        "evict" => {
            let now = num(m, "now")?;
            let rows = arg(m, "touched")?;
            let touched: Vec<f64> = list(&rows).iter().map(|v| if let Jv::Num(n) = v { *n } else { f64::NAN }).collect();
            Value::Array(evict(now, &touched).into_iter().map(|i| num_value(i as f64)).collect())
        }
        other => return Err(bad(format!("cloud nestTransport question: unknown variant `{other}`"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evict_keeps_fifteen_newest_open() {
        let t: Vec<f64> = (0..16).map(|i| i as f64).collect();
        assert_eq!(evict(100.0, &t), vec![0]);
        assert_eq!(evict(INCOMING_STALE_MS + 1.0, &[0.0, 1.0]), vec![0]);
    }
}
