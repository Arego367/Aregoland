//! The house's node in its MLS group, the app's side (card 6.73, 3510cq/3510dd;
//! 4930e — moved from `src/app/lib/node-mls.ts`):
//!
//! * **Whose KeyPackage** (`nodeKpWanted`): only a node that reads the house
//!   (the house's grant names it, `houseNodeReaders`) of a house this device
//!   holds.
//! * **Which one** (`nodeKpPick`): of the packages the grant's key signed, in
//!   the list's order, the first this device has not put into a commit before
//!   and whose basic credential names the node (asked of the web, `kpNames`,
//!   one at a time — the MLS module reads the package). The web asks its
//!   cached node list first and a fresh one after.
//! * **When to offer an own KeyPackage** (`nodeKpOfferDue`, 3510dd): only in a
//!   house on MLS that has nodes, at most every [`OFFER_EVERY_MS`] per house
//!   (a first offer always; a clock gone back waits), and the web offers only
//!   while this device holds no group state of the house.
//!
//! What stays on the web: the node list read, the grant's signature check of
//! the bundle, the credential read, the memory of the packages used and of
//! the last offer (per page), the key package made and the Olm sends.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::truthy;
use crate::cards::people::js as pjs;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 3] = ["nodeKpWanted", "nodeKpPick", "nodeKpOfferDue"];

/// `OFFER_EVERY_MS`: an own KeyPackage to a house's nodes at most this often.
pub const OFFER_EVERY_MS: f64 = 30.0 * 60.0 * 1000.0;

fn list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

fn holds(l: &[Jv], v: Option<&Jv>) -> bool {
    v.is_some_and(|v| l.iter().any(|x| x.strict_eq(v)))
}

/// `space && houseNodeReaders(space).includes(nodeId)`.
fn wanted(space: Option<&Jv>, readers: Option<&Jv>, node: Option<&Jv>) -> bool {
    truthy(space) && holds(&list(readers), node)
}

/// The first package not used before whose credential names the node.
fn pick(r: &mut Run, kps: Option<&Jv>, used: Option<&Jv>) -> S<Jv> {
    let used = list(used);
    for kp in list(kps) {
        if holds(&used, Some(&kp)) {
            continue;
        }
        if r.step("kpNames", vec![arg_text(Some(&kp))])?.truthy() {
            return Ok(kp);
        }
    }
    Ok(Jv::Null)
}

/// `space.encryptionProtocol === 'mls' && nodes.length && now - (last ?? -Infinity) >= OFFER_EVERY_MS`.
fn offer_due(space: Option<&Jv>, readers: Option<&Jv>, now: Option<&Jv>, last: Option<&Jv>) -> bool {
    if !truthy(space) || !pjs::is_text(space.and_then(|s| s.get("encryptionProtocol")), "mls") {
        return false;
    }
    if list(readers).is_empty() {
        return false;
    }
    let last = match last {
        None | Some(Jv::Null) => f64::NEG_INFINITY,
        Some(v) => pjs::number(Some(v)),
    };
    !(pjs::number(now) - last < OFFER_EVERY_MS)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "nodeKpWanted" => {
            let (space, readers, node) = (a("space")?, a("readers")?, a("nodeId")?);
            Jv::Bool(wanted(space.as_ref(), readers.as_ref(), node.as_ref()))
        }
        "nodeKpPick" => {
            let (kps, used) = (a("kps")?, a("used")?);
            pick(r, kps.as_ref(), used.as_ref())?
        }
        "nodeKpOfferDue" => {
            let (space, readers, now, last) = (a("space")?, a("readers")?, a("now")?, a("last")?);
            Jv::Bool(offer_due(space.as_ref(), readers.as_ref(), now.as_ref(), last.as_ref()))
        }
        _ => return Ok(None),
    }))
}
