//! The house's few-line rules (card 6, 5202av): two small decisions that had
//! stayed in their web files beside the core.
//!
//! * **Who may speak for a member over a line** (`house-relay-pending.ts`,
//!   4350a/3005q): a house order (a booking, an absence) that speaks for
//!   `actor` arrives over the line of `linePeer` only when the peer IS the
//!   actor, or a proven device of the same account — a sister delivering the
//!   order its author left in the pot. The actor must be a non-empty text and
//!   the line must name somebody; whether the account is proven is asked of
//!   the web (`accountProven`, the person index).
//! * **Nobody bans himself** (`space-bans.ts`, 4012x): a ban whose target is
//!   the caller's own device is refused before anything goes out (the server
//!   refuses it too, `target_is_self`).
//!
//! What stays on the web: the queue of house orders, the signed server call
//! of a ban, the person index behind `accountProven`.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::truthy;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 2] = ["houseRelaySpeaksFor", "banRefusesSelf"];

/// `houseRelaySpeaksFor(actor, linePeer)`.
fn speaks_for(r: &mut Run, actor: Option<&Jv>, peer: Option<&Jv>) -> bool {
    let Some(Jv::Str(a)) = actor else { return false };
    if a.is_empty() || !truthy(peer) {
        return false;
    }
    if peer.is_some_and(|p| p.strict_eq(actor.unwrap())) {
        return true;
    }
    r.check("accountProven", vec![arg_text(actor), arg_text(peer)])
}

/// `input.device_id && input.device_id === auth.callerId`.
fn refuses_self(target: Option<&Jv>, caller: Option<&Jv>) -> bool {
    truthy(target) && matches!((target, caller), (Some(t), Some(c)) if t.strict_eq(c))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "houseRelaySpeaksFor" => {
            let (actor, peer) = (a("actor")?, a("linePeer")?);
            Jv::Bool(speaks_for(r, actor.as_ref(), peer.as_ref()))
        }
        "banRefusesSelf" => {
            let (target, caller) = (a("target")?, a("callerId")?);
            Jv::Bool(refuses_self(target.as_ref(), caller.as_ref()))
        }
        _ => return Ok(None),
    }))
}
