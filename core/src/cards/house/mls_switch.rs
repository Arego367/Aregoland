//! The rules of a switch run (5986b, card 0 §0.134.8): what `mls/auto-switch.ts`
//! decided itself beside the MLS calls, asked through `mls/switch-steps.ts`.
//!
//! * **The gates** (`mlsSwitchGate`, 1216/340c/586be/3510ac): only the device
//!   acting for the founder runs; the bootstrap only when the switch's own
//!   condition holds (`shouldRunSwitch`, asked by the caller), the reconcile
//!   only on a house whose protocol is `mls` and never while another run on
//!   the same house is going (the in-flight set stays web).
//! * **The group** (`mlsSwitchGroup`): the bootstrap stops when this device
//!   holds the house's group, the reconcile when it does not.
//! * **The own key package** (`mlsBootstrapOwnKey`): none, no bootstrap.
//! * **The reconcile's work** (`mlsReconcileWork`): nothing missing and nothing
//!   stale — stop; else the removes first (forward secrecy has the lead), then
//!   the adds.
//! * **The answers** (`mlsBootstrapDone`, `mlsReconcileDone`): the run's
//!   `{triggered, reason, …}` in the web's member order.
//! * **The founder's hand-over** (`mlsHandoverNext`, 3301 U1b / 3347e, 5986c):
//!   which step follows which — `add`: lock, load, key, commit, publish, join,
//!   and on a failed join removeSuccessor; `remove`: lock, load, removeOld,
//!   dropOld — and the rollback after a step that did not go out: the record
//!   as loaded (`restoreBefore`) when the add or the remove was not published
//!   (an add without a Welcome counts so), the members' record
//!   (`restorePublished`) when neither the join nor the successor's removal
//!   went through. The MLS calls, the records and the lock stay web.

use super::js;
use super::roles::S;
use crate::cards::people::js as pjs;
use crate::jsv::jv::{type_error, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 7] = [
    "mlsSwitchGate",
    "mlsSwitchGroup",
    "mlsBootstrapOwnKey",
    "mlsBootstrapDone",
    "mlsReconcileWork",
    "mlsReconcileDone",
    "mlsHandoverNext",
];

/// `{triggered, reason, …}` — absent members are left out, as `JSON.stringify` leaves `undefined`.
fn answer(triggered: bool, reason: &str, rest: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    o.set("triggered", Jv::Bool(triggered));
    o.set("reason", Jv::s(reason));
    for (k, v) in rest {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

fn stop(reason: &str) -> Option<Jv> {
    Some(answer(false, reason, Vec::new()))
}

fn truthy(v: &Option<Jv>) -> bool {
    v.as_ref().is_some_and(Jv::truthy)
}

/// `v === 0`.
fn is_zero(v: &Option<Jv>) -> bool {
    matches!(v, Some(Jv::Num(n)) if *n == 0.0)
}

/// `v > 0` for the counts this code holds.
fn above_zero(v: &Option<Jv>) -> bool {
    matches!(v, Some(Jv::Num(n)) if *n > 0.0)
}

/// `list.length === 0` of a list of device ids.
fn empty(v: &Option<Jv>, what: &str) -> S<bool> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.is_empty()),
        Some(Jv::Str(s)) => Ok(s.is_empty()),
        _ => Err(type_error(&format!("Cannot read properties of {what} (reading 'length')")).into()),
    }
}

/// `mlsSwitchGate(args)`; `None` = go on.
pub fn gate(run: &Option<Jv>, acting: &Option<Jv>, eligible: &Option<Jv>, protocol: &Option<Jv>, in_flight: &Option<Jv>) -> Option<Jv> {
    if !truthy(acting) {
        return stop("not_acting_founder_device");
    }
    if pjs::is_text(run.as_ref(), "bootstrap") {
        return if truthy(eligible) { None } else { stop("not_eligible") };
    }
    if !pjs::is_text(protocol.as_ref(), "mls") {
        return stop("not_mls");
    }
    if truthy(in_flight) {
        return stop("in_flight");
    }
    None
}

/// `mlsSwitchGroup(run, hasGroup)`.
pub fn group(run: &Option<Jv>, has_group: &Option<Jv>) -> Option<Jv> {
    let held = truthy(has_group);
    if pjs::is_text(run.as_ref(), "bootstrap") {
        return if held { stop("already_bootstrapped") } else { None };
    }
    if held { None } else { stop("no_local_group") }
}

/// `mlsBootstrapOwnKey(ownPublic)`.
pub fn own_key(own: &Option<Jv>) -> Option<Jv> {
    if truthy(own) { None } else { stop("no_keypackage") }
}

/// `mlsBootstrapDone({adds, newEpoch, pending})`.
pub fn bootstrap_done(adds: Option<Jv>, epoch: Option<Jv>, pending: Option<Jv>) -> Jv {
    if is_zero(&adds) {
        return answer(true, "bootstrap_only", vec![("addedDevices", Some(Jv::Num(0.0))), ("pendingMembers", pending)]);
    }
    answer(true, "bootstrap_with_members", vec![("addedDevices", adds), ("newEpoch", epoch), ("pendingMembers", pending)])
}

/// `mlsReconcileWork({missing, stale, pending})`: `{stop, work}`.
pub fn reconcile_work(missing: Option<Jv>, stale: Option<Jv>, pending: Option<Jv>) -> S<Jv> {
    let no_missing = empty(&missing, "missing")?;
    let no_stale = empty(&stale, "stale")?;
    let mut out = Jv::obj();
    let mut work = Vec::new();
    if no_missing && no_stale {
        out.set("stop", answer(false, "already_consistent", vec![("pendingMembers", pending)]));
    } else {
        out.set("stop", Jv::Null);
        let piece = |what: &str, ids: Option<Jv>| {
            let mut p = Jv::obj();
            p.set("do", Jv::s(what));
            if let Some(ids) = ids {
                p.set("deviceIds", ids);
            }
            Jv::Obj(p)
        };
        if !no_stale {
            work.push(piece("remove", stale));
        }
        if !no_missing {
            work.push(piece("add", missing));
        }
    }
    out.set("work", Jv::Arr(work));
    Ok(Jv::Obj(out))
}

/// `mlsReconcileDone({added, removed, newEpoch, pending})`.
pub fn reconcile_done(added: Option<Jv>, removed: Option<Jv>, epoch: Option<Jv>, pending: Option<Jv>) -> Jv {
    if is_zero(&added) && is_zero(&removed) {
        return answer(false, "no_keypackages", vec![("pendingMembers", pending)]);
    }
    let reason = if above_zero(&removed) && above_zero(&added) {
        "devices_added_and_removed"
    } else if above_zero(&removed) {
        "devices_removed"
    } else {
        "devices_added"
    };
    answer(true, reason, vec![("addedDevices", added), ("removedDevices", removed), ("newEpoch", epoch), ("pendingMembers", pending)])
}

/// `mlsHandoverNext({way, at, outcome})`: `{then, answer}`.
pub fn handover_next(way: &Option<Jv>, at: &Option<Jv>, outcome: &Option<Jv>) -> Jv {
    let ok = matches!(outcome, Some(Jv::Bool(true)));
    let none = pjs::is_text(outcome.as_ref(), "none");
    let at_is = |s: &str| pjs::is_text(at.as_ref(), s);
    let (then, answer): (Option<&str>, bool) = if at_is("lock") || at_is("key") {
        if ok { (Some(if at_is("lock") { "load" } else { "commit" }), false) } else { (None, false) }
    } else if at_is("load") {
        if ok { (Some(if pjs::is_text(way.as_ref(), "add") { "key" } else { "removeOld" }), false) } else { (None, false) }
    } else if at_is("commit") {
        (Some(if ok { "publish" } else { "restoreBefore" }), false)
    } else if at_is("publish") {
        (Some(if ok { "join" } else { "restoreBefore" }), false)
    } else if at_is("join") {
        if ok { (None, true) } else { (Some("removeSuccessor"), false) }
    } else if at_is("removeSuccessor") {
        if ok { (None, false) } else { (Some("restorePublished"), false) }
    } else if at_is("removeOld") {
        if none { (None, false) } else { (Some(if ok { "dropOld" } else { "restoreBefore" }), false) }
    } else if at_is("dropOld") {
        (None, true)
    } else {
        (None, false)
    };
    let mut o = Jv::obj();
    o.set("then", then.map_or(Jv::Null, Jv::s));
    o.set("answer", Jv::Bool(answer));
    Jv::Obj(o)
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "mlsSwitchGate" => {
            let (run, acting, eligible, protocol, in_flight) = (a("run")?, a("acting")?, a("eligible")?, a("encryptionProtocol")?, a("inFlight")?);
            gate(&run, &acting, &eligible, &protocol, &in_flight)
        }
        "mlsSwitchGroup" => {
            let (run, has) = (a("run")?, a("hasGroup")?);
            group(&run, &has)
        }
        "mlsBootstrapOwnKey" => own_key(&a("ownPublic")?),
        "mlsBootstrapDone" => {
            let (adds, epoch, pending) = (a("adds")?, a("newEpoch")?, a("pending")?);
            Some(bootstrap_done(adds, epoch, pending))
        }
        "mlsReconcileWork" => {
            let (missing, stale, pending) = (a("missing")?, a("stale")?, a("pending")?);
            Some(reconcile_work(missing, stale, pending)?)
        }
        "mlsReconcileDone" => {
            let (added, removed, epoch, pending) = (a("added")?, a("removed")?, a("newEpoch")?, a("pending")?);
            Some(reconcile_done(added, removed, epoch, pending))
        }
        "mlsHandoverNext" => {
            let (way, at, outcome) = (a("way")?, a("at")?, a("outcome")?);
            Some(handover_next(&way, &at, &outcome))
        }
        _ => return Err(super::unknown("roles", op).into()),
    })
}
