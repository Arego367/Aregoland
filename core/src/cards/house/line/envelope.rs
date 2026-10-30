//! The envelope of a sealed house sync (366c, `space-sync-crypto.ts`): the
//! server relays and buffers only `{v: 1, sender_device_id, signal_message |
//! olm_message}` and never sees the house. The seal itself is the 1:1
//! session (`olm/one-to-one.ts`, the core's Olm) and stays outside this part;
//! what is decided around it is here.
//!
//! * `maySealSpaceSync` — nothing is sealed without both ids, nor to oneself.
//! * `spaceSyncEnvelope` — the envelope around what the session sealed; no
//!   seal, no envelope (the caller skips the sync, there is no plaintext way).
//! * `spaceSyncEnvelopeSender` — the sender an envelope names, the id the
//!   receiving session is chosen by: a string, and never this device itself.
//!   The web hands over only that member, not the ciphertext beside it.
//! * `spaceSyncOpened` — an opened sync counts only with a string `space_id`
//!   (the routing every payload on this envelope carries, 418f). The web
//!   hands over what its `JSON.parse` of the plaintext gave for `space_id`;
//!   a plaintext that is no JSON never reaches here.

use serde_json::Value;

use super::super::js::{self, answer, R};
use super::super::sync::members::{same, truthy};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub fn query(op: &str, m: &mut Members) -> Option<R<Value>> {
    let mut r = || -> R<Value> {
        Ok(match op {
            "maySealSpaceSync" => {
                let (me, target) = (js::arg(m, "myDeviceId")?, js::arg(m, "targetUserId")?);
                Value::Bool(may_seal(me.as_ref(), target.as_ref()))
            }
            "spaceSyncEnvelope" => {
                let (me, sealed) = (js::arg(m, "myDeviceId")?, js::arg(m, "sealed")?);
                answer(envelope(me, sealed.as_ref()))
            }
            "spaceSyncEnvelopeSender" => {
                let (id, me) = (js::arg(m, "senderDeviceId")?, js::arg(m, "myDeviceId")?);
                answer(sender(id, me.as_ref()))
            }
            "spaceSyncOpened" => Value::Bool(opened(js::arg(m, "spaceId")?.as_ref())),
            _ => return Err(super::super::unknown("line", op)),
        })
    };
    match op {
        "maySealSpaceSync" | "spaceSyncEnvelope" | "spaceSyncEnvelopeSender" | "spaceSyncOpened" => Some(r()),
        _ => None,
    }
}

/// `!myDeviceId || !targetUserId || targetUserId === myDeviceId` → no seal.
pub fn may_seal(me: Option<&Jv>, target: Option<&Jv>) -> bool {
    truthy(me) && truthy(target) && !same(target, me)
}

/// `{v: 1, sender_device_id: myDeviceId, ...sealed}`, or `undefined` when
/// nothing was sealed.
pub fn envelope(me: Option<Jv>, sealed: Option<&Jv>) -> Option<Jv> {
    if !truthy(sealed) {
        return None;
    }
    let mut o = Jv::obj();
    o.set("v", Jv::Num(1.0));
    match me {
        Some(id) => o.set("sender_device_id", id),
        // `undefined` leaves the member out of the JSON text.
        None => {}
    }
    for (k, v) in sealed.map(Jv::spread).unwrap_or_default().iter() {
        o.set(k, v.clone());
    }
    Some(Jv::Obj(o))
}

/// The envelope's `sender_device_id` (as the web read it, `raw?.…`) when it
/// is a string other than `myDeviceId`.
pub fn sender(id: Option<Jv>, me: Option<&Jv>) -> Option<Jv> {
    match id {
        Some(Jv::Str(_)) if !same(id.as_ref(), me) => id,
        _ => None,
    }
}

/// `typeof parsed.space_id === "string"`.
pub fn opened(space_id: Option<&Jv>) -> bool {
    matches!(space_id, Some(Jv::Str(_)))
}
