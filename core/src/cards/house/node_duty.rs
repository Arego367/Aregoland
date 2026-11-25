//! The founder's grant duty for a house's nodes (card 6.73, 3510am/3278f;
//! 4930p — moved from `src/app/lib/node-grant-duty.ts`):
//!
//! * **When a run may start** (`grantDutyDue`): never while one runs for the
//!   house, and at most every [`MIN_GAP_MS`] unless forced (a node was just
//!   paired).
//! * **Who runs it** (`grantDutyActs`): only for a house this device holds
//!   that lives (`dead` asked of the web) and has a founder, on the device
//!   acting for that founder (`acts` asked of the web) — each asked only when
//!   the earlier ones held.
//! * **An unread node list** (`grantDutyListed`): no answer is no list —
//!   never „every node is gone" — and no run either: the next may come at once.
//! * **A house changed meanwhile** (`grantDutyStill`): new grants are kept
//!   only in the house that still has the founder the run started with.
//! * **Whom the new grants go to** (`grantDutyTo`): every member but this
//!   device, with the house state (3278f).
//!
//! What stays on the web: the per-page memory of running and last runs, the
//! signing key, the server's node list and the posts, signing the grants
//! (`node_grants.rs` decides which), the house store and the sends.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::truthy;
use crate::cards::people::js as pjs;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["grantDutyDue", "grantDutyActs", "grantDutyListed", "grantDutyStill", "grantDutyTo"];

/// `MIN_GAP_MS`: a house's node list is read at most this often, unless a run is forced.
pub const MIN_GAP_MS: f64 = 2.0 * 60.0 * 1000.0;

/// `!inFlight.has(id) && (force || !(now - (lastRun ?? 0) < MIN_GAP_MS))`.
fn due(busy: Option<&Jv>, force: Option<&Jv>, now: Option<&Jv>, last: Option<&Jv>) -> bool {
    if truthy(busy) {
        return false;
    }
    if truthy(force) {
        return true;
    }
    let last = match last {
        None | Some(Jv::Null) => 0.0,
        Some(v) => pjs::number(Some(v)),
    };
    !(pjs::number(now) - last < MIN_GAP_MS)
}

/// `space && !isSpaceDead(id) && space.founderId && actsForFounder(space, identity)`.
fn acts(r: &mut Run, space: Option<&Jv>, id: Option<&Jv>) -> S<bool> {
    if !truthy(space) {
        return Ok(false);
    }
    if r.step("dead", vec![arg_text(id)])?.truthy() {
        return Ok(false);
    }
    if !space.and_then(|s| s.get("founderId")).is_some_and(Jv::truthy) {
        return Ok(false);
    }
    Ok(r.step("acts", vec![])?.truthy())
}

/// `idx >= 0 && all[idx].founderId === space.founderId`.
fn still(before: Option<&Jv>, now: Option<&Jv>) -> bool {
    let Some(now) = now.filter(|n| truthy(Some(n))) else { return false };
    pjs::same(now.get("founderId"), before.and_then(|b| b.get("founderId")))
}

/// Every member's device id but this device's.
fn to(members: Option<&Jv>, me: Option<&Jv>) -> Jv {
    let list = match members {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    };
    Jv::Arr(list.iter().filter_map(|m| m.get("deviceId").cloned()).filter(|d| !me.is_some_and(|me| d.strict_eq(me))).collect())
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "grantDutyDue" => {
            let (busy, force, now, last) = (a("busy")?, a("force")?, a("now")?, a("last")?);
            Jv::Bool(due(busy.as_ref(), force.as_ref(), now.as_ref(), last.as_ref()))
        }
        "grantDutyActs" => {
            let (space, id) = (a("space")?, a("spaceId")?);
            Jv::Bool(acts(r, space.as_ref(), id.as_ref())?)
        }
        "grantDutyListed" => Jv::s(if matches!(a("nodes")?, None | Some(Jv::Null)) { "unread" } else { "go" }),
        "grantDutyStill" => {
            let (before, now) = (a("before")?, a("now")?);
            Jv::Bool(still(before.as_ref(), now.as_ref()))
        }
        "grantDutyTo" => {
            let (members, me) = (a("members")?, a("me")?);
            to(members.as_ref(), me.as_ref())
        }
        _ => return Ok(None),
    }))
}
