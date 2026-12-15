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

use super::js;
use super::roles::S;
use crate::cards::people::js as pjs;
use crate::jsv::jv::{type_error, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 6] = [
    "mlsSwitchGate",
    "mlsSwitchGroup",
    "mlsBootstrapOwnKey",
    "mlsBootstrapDone",
    "mlsReconcileWork",
    "mlsReconcileDone",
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
        _ => return Err(super::unknown("roles", op).into()),
    })
}
