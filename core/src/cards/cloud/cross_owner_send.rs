//! The sender's rules of a copy sealed for one member (5987b; TS
//! `src/app/lib/cross-owner-send-rules.ts` behind `cross-owner-delivery.ts`,
//! 548l/2949/4350g/4896; card 10 10.51). The outbox and the receiver's rules
//! are `cross_owner_outbox.rs`; this part holds what the sending device
//! decided by itself until 5987b:
//!
//! * **the attempt**: none to an empty target or to this device (under its
//!   page or its house id), none while one runs for the same copy;
//! * **the bytes**: the own bytes, else a copy that came from an own device
//!   without bytes is rebuilt (its length must be the parked one), else the
//!   copy's bytes are missing;
//! * **the answers**: which answers end the wait for the offer (accept,
//!   reject, ack) and for the chunks (ack, fail, cancel), and what each one
//!   comes to — sent (the copy leaves the outbox), no own cloud (marked so),
//!   or another try later; the last chunk;
//! * **the own devices and the own Nest** (4350g, 4896): a copy travels unless
//!   its house was joined as a further identity; the Nest carries a pending
//!   copy for another device, under the receipt `xo:<id>` and without a
//!   deadline (6575: until the member's device has it); its bytes go up once
//!   more a minute later (65 s); a carried order gone with its tombstone is a copy
//!   delivered;
//! * **the flush**: a device coming online takes only its own copies; the
//!   whole flush also lays missing carries.
//!
//! Strings compare as JavaScript's do (equal texts); truthiness as `!!v`.

use crate::jsv::jv::Jv;

/// The second put of a carried copy's bytes after a failed first.
const COPY_PUT_RETRY_MS: f64 = 65_000.0;

/// May a try start? Never to an empty target, this device under either id, or twice at once.
pub fn may_attempt(target: &str, me: &str, me_in: &str, running: bool) -> bool {
    !(target.is_empty() || target == me || target == me_in || running)
}

/// Does this entry name bytes on this device (IndexedDB or inline)?
pub fn holds_bytes(item: &Jv) -> bool {
    item.get("blobInIdb").is_some_and(Jv::truthy) || item.get("blobB64").is_some_and(Jv::truthy)
}

/// Where the bytes of a try come from.
pub fn bytes_way(own: bool, holds: bool) -> &'static str {
    if own {
        "own"
    } else if !holds {
        "rebuild"
    } else {
        "missing"
    }
}

/// A rebuilt copy is used only at the parked length.
pub fn rebuilt_fits(len: f64, total: f64) -> bool {
    len == total
}

/// Does this answer end the wait of `stage`?
pub fn reply_settles(stage: &str, op: &str) -> bool {
    if stage == "offer" {
        matches!(op, "accept" | "reject" | "ack")
    } else {
        matches!(op, "ack" | "fail" | "cancel")
    }
}

/// What an answer (or none: `reply` absent) comes to: (next, result, outbox).
pub fn reply_verdict(stage: &str, reply: Option<&Jv>) -> (&'static str, Option<&'static str>, &'static str) {
    const QUEUED: (&str, Option<&str>, &str) = ("done", Some("queued_offline"), "keep");
    const SENT: (&str, Option<&str>, &str) = ("done", Some("sent"), "remove");
    const NO_CLOUD: (&str, Option<&str>, &str) = ("done", Some("no_cloud"), "noCloud");
    let op = |r: &Jv, s: &str| r.get("op").is_some_and(|o| o.is_str(s));
    let Some(r) = reply else { return QUEUED };
    if stage == "offer" {
        if op(r, "ack") {
            SENT
        } else if op(r, "reject") {
            if r.get("reason").is_some_and(|w| w.is_str("no_cloud")) { NO_CLOUD } else { QUEUED }
        } else {
            ("stream", None, "keep")
        }
    } else if op(r, "ack") {
        SENT
    } else if op(r, "fail") && r.get("error").is_some_and(|e| e.is_str("no_cloud")) {
        NO_CLOUD
    } else {
        QUEUED
    }
}

pub fn chunk_last(seq: f64, chunks: f64) -> bool {
    seq == chunks - 1.0
}

/// May a parked copy travel to the own devices? Not one of a house joined as a further identity.
pub fn travels(space: &str, me: &str, me_in: &str) -> bool {
    !space.is_empty() && me_in == me
}

/// May the own Nest carry this copy?
pub fn carry_may(travels: bool, status: &str, target: &str, me: &str) -> bool {
    travels && status == "pending" && !me.is_empty() && !target.is_empty() && target != me
}

pub fn carry_receipt(id: &str) -> String {
    format!("xo:{id}")
}

pub fn carry_retry_ms() -> f64 {
    COPY_PUT_RETRY_MS
}

/// The Nest delivered the copy: its order gone, its tombstone there.
pub fn carry_done(recipient: &str, has_order: bool, tombstoned_at: f64) -> bool {
    !recipient.is_empty() && !has_order && !(tombstoned_at <= 0.0)
}

/// Does a flush for `online` (none: every copy) take this recipient's copy?
pub fn flush_takes(recipient: &str, online: Option<&str>) -> bool {
    match online {
        None | Some("") => true,
        Some(o) => recipient == o,
    }
}

/// How long until a waiting copy is offered again, after `tries` runs since
/// the line's login (6575): soon at first, every five minutes for an hour,
/// then every fifteen — a copy has no period, so this never ends.
pub fn resend_gap_ms(tries: f64) -> f64 {
    const EARLY: [f64; 3] = [15_000.0, 45_000.0, 120_000.0];
    const MINUTE: f64 = 60_000.0;
    if !(tries >= 0.0) {
        return EARLY[0];
    }
    match EARLY.get(tries as usize) {
        Some(ms) => *ms,
        None if tries < 15.0 => 5.0 * MINUTE,
        None => 15.0 * MINUTE,
    }
}

/// Does a flush lay missing carries? Only the whole one.
pub fn flush_carries(online: Option<&str>) -> bool {
    matches!(online, None | Some(""))
}
