//! The receiver's rules of a copy sealed for one member (5987c; TS
//! `src/app/lib/cross-owner-receive-rules.ts` behind `cross-owner-delivery.ts`,
//! 548l/2949 H4/3764h/4896; card 10 10.51). The offer's answer, the quota
//! and the chunk sizes are `cross_owner_outbox.rs` (3835cb); this part holds
//! what the receiving device still decided by itself until 5987c:
//!
//! * **the message**: a cross-owner message names its kind and a delivery id
//!   (text); none from no sender, from this device under its page or house
//!   id, without a delivery id, or for another house than its envelope names;
//! * **an answer to my own sending**: only the device it went to may answer;
//!   an answer of anyone else is dropped, everything else is received;
//! * **who may send me a copy** (`senderSharesSpace`): both devices members
//!   of the house, the sender not removed from it;
//! * **the chunks**: only the sender of a running transfer adds to it or
//!   cancels it; the copy is whole once the last chunk came and every one
//!   before it;
//! * **filing**: no identity in the house, a sender no longer a member (no
//!   answer), a length other than announced, no sealed copy — in this order;
//!   sealed again for the page's identity when the house knows this device
//!   by another; not stored is no own cloud; what the sender is answered;
//! * **a copy my Nest did not bring but the sender's** (4896): its gates and
//!   what the offer's answer and the filing come to.

use crate::jsv::jv::Jv;

/// `isCrossOwnerDeliveryMessage`.
pub fn is_delivery(payload: Option<&Jv>) -> bool {
    match payload {
        Some(p @ Jv::Obj(_)) => p.get("kind").is_some_and(|k| k.is_str("cross-owner-delivery")) && matches!(p.get("deliveryId"), Some(Jv::Str(_))),
        _ => false,
    }
}

/// May a message that came in be looked at?
pub fn incoming_gate(sender: &str, me: &str, me_in: &str, msg: Option<&Jv>, envelope_space: Option<&str>) -> bool {
    if sender.is_empty() || sender == me {
        return false;
    }
    let Some(m) = msg.filter(|m| m.truthy()) else { return false };
    if !matches!(m.get("deliveryId"), Some(Jv::Str(_))) || sender == me_in {
        return false;
    }
    match envelope_space {
        Some(e) if !e.is_empty() => m.get("space_id").is_some_and(|s| s.is_str(e)),
        _ => true,
    }
}

/// An answer while my own sending of this copy runs (to `running`).
pub fn reply_route(op: &str, running: Option<&str>, sender: &str) -> &'static str {
    match running {
        Some(t) if matches!(op, "accept" | "reject" | "ack" | "fail" | "cancel") => {
            if t == sender {
                "deliver"
            } else {
                "drop"
            }
        }
        _ => "receive",
    }
}

/// `senderSharesSpace`: the house's roster facts come from card 6.
pub fn shares(space: &str, sender: &str, me: &str, me_member: bool, sender_member: bool, sender_removed: bool) -> bool {
    !space.is_empty() && !sender.is_empty() && !me.is_empty() && me_member && sender_member && !sender_removed
}

/// Is the running transfer this sender's?
pub fn transfer_from(running: Option<&str>, sender: &str) -> bool {
    running == Some(sender)
}

/// Every chunk up to the last one is there.
pub fn chunks_whole(last_seq: Option<f64>, count: f64) -> bool {
    last_seq.is_some_and(|l| count == l + 1.0)
}

/// The checks before a copy is filed, in their order.
pub fn file_check(identity: bool, shares: bool, len: f64, total: f64, pwcv1: bool) -> &'static str {
    if !identity {
        "no_identity"
    } else if !shares {
        "silent"
    } else if len != total {
        "size_mismatch"
    } else if !pwcv1 {
        "bad_blob"
    } else {
        "go"
    }
}

/// Sealed again for the page's identity when the house knows this device by another.
pub fn reseal(house: &str, me: &str) -> bool {
    house != me
}

pub fn filed(stored: bool) -> &'static str {
    if stored {
        "ack"
    } else {
        "no_cloud"
    }
}

/// What the sender is answered after the chunks: `ack`, a `fail` with the error, or nothing (`out` none or empty).
pub fn final_answer(out: Option<&str>) -> &'static str {
    match out {
        Some("ack") => "ack",
        Some(o) if !o.is_empty() => "fail",
        _ => "none",
    }
}

/// A carried copy's gates before the offer is judged.
pub fn carried_gate(me: &str, sender: &str, me_in: &str, offer: Option<&Jv>, size: f64) -> bool {
    if me.is_empty() || sender.is_empty() || sender == me {
        return false;
    }
    let Some(o) = offer.filter(|o| is_delivery(Some(o))) else { return false };
    if !o.get("op").is_some_and(|op| op.is_str("offer")) || !matches!(o.get("space_id"), Some(Jv::Str(_))) || sender == me_in {
        return false;
    }
    matches!(o.get("totalBytes"), Some(Jv::Num(n)) if *n == size)
}

/// What a carried copy comes to: after the offer's answer (`file` = file it now) and after the filing.
pub fn carried_answer(stage: &str, answer: Option<&str>) -> &'static str {
    if stage == "offer" {
        match answer {
            None => "refused",
            Some("ack") => "filed",
            Some("no_cloud") => "no_cloud",
            Some("accept") => "file",
            Some(_) => "not-filed",
        }
    } else {
        match answer {
            Some("ack") => "filed",
            Some("no_cloud") => "no_cloud",
            None => "refused",
            Some(_) => "not-filed",
        }
    }
}
