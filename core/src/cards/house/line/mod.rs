//! The house sync's line (card 6 part 2c, 4008a; `Doku/6 Spaces Module.md`
//! 6.141): what decides around a house sync on its way in and out — moved
//! into the core from `space-sync-admission.ts`, `space-sync-gated-hold.ts`,
//! `space-sync-crypto.ts`, `space-wake.ts` (with the wake preferences of
//! `spaces-domain.ts`) and `space-socket-auth.ts`.
//!
//! * `admission` — whether a received sync's sender may change this house at
//!   all (1536): member, founder anchor, the house's node, a founder's
//!   hand-over, the own join intent, the own account's device. The signature
//!   checks stay where they live (member-device proofs, node grants, the
//!   hand-over); the core asks for their answers.
//! * `gated` — a strictly newer sync that carries a founder-only field its
//!   sender may not change keeps the local version (3004).
//! * `stamps` — the plain fields' own change stamps (5937): a sync takes a
//!   field only with the newer edit of it, not by the whole-state version.
//! * `envelope` — the opaque `{v, sender_device_id, …}` around a sealed sync
//!   (366c): whether one is sealed at all, its form, the sender it names, and
//!   when an opened one counts. The 1:1 session itself is the core's Olm
//!   (`olm/one-to-one.ts`), not this part.
//! * `wake` — the wake preference (`normalizeSpaceWakePref`, `mayWake`,
//!   `memberWakePref`), whom an event wakes (`selectSpaceWakeTargets`) with
//!   its roaming pointer `aregoland_space_wake_cursor`, and a member's own
//!   preference in the roster (published, reasserted, received).
//! * `socket` — the house line's login (1273): the `auth` frame and what each
//!   answer of the server means.
//!
//! Every op is called by the web function's name; arguments cross as JSON
//! text (absent = `undefined`), answers too (`null` = `undefined`). Questions
//! write nothing; the two writes of `wake` (the pointer, a preference in the
//! roster) are actions. What only the web can answer is asked in the batched
//! way of [`crate::cards::house::sync::ask`].

pub mod admission;
pub mod envelope;
pub mod gated;
pub mod socket;
pub mod stamps;
pub mod wake;

use serde_json::Value;

use super::js::R;
use super::sync::ask::Ask;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    let answers = m.opt_value("answers").map_err(super::bad)?;
    let mut ask = Ask::new(answers).map_err(super::bad)?;
    let run = match op {
        "admitSpaceSync" => admission::run(cx, &mut ask, m),
        "syncLeavesGatedFieldsOpen" => gated::run(&mut ask, m),
        "plainFieldsPick" => stamps::run_pick(&mut ask, m),
        "plainFieldStamps" => stamps::run_stamp(m),
        _ => match envelope::query(op, m).or_else(|| socket::query(op, m)).or_else(|| wake::query(cx, op, m)) {
            Some(r) => r.map_err(Into::into),
            None => return Err(super::unknown("line", op)),
        },
    };
    ask.finish(run)
}

pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    wake::act(cx, op, m)
}
