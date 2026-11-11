//! The resend side: how often a waiting entry knocks, and the per-entry gate
//! every queue resend passes. TS counterparts: `src/app/lib/resend-spacing.ts`
//! (the spacing and the door's send records) and `src/app/lib/delivery-resend.ts`
//! (`resendFromQueue`: spacing enforced at the door, attempt number), with the
//! order of checks the text flush runs (`use-p2p-handlers.ts`, flush of the
//! pending text queue): trying ended → recognition → brake → spacing → send →
//! count → cap.

use std::collections::{BTreeMap, BTreeSet};

use super::json::{get_num, get_str, Obj};
use super::order::{attempts_of, OrderQueue, OwnIdentities};
use super::rule::{cleared_by_for, known_kind, quiet_after_for, receipt_id_toward, trying_ended_for, waits_for_receipt, ClearRule};
use crate::doors::DeliveryKind;
use crate::store::Store;
use crate::transport::Millis;

/// `RESEND_THROTTLE_MS`: the receipt of the last send may still be on its way.
pub const RESEND_THROTTLE_MS: Millis = 15_000;
/// `RESEND_SPACING_MAX_MS`: the ceiling of the spacing (2042).
pub const RESEND_SPACING_MAX_MS: Millis = 5 * 60_000;
/// Above this many records the ones older than the ceiling are dropped.
pub const PRUNE_ABOVE: usize = 500;

/// `resendSpacingMs`: 15 s at 0 unacknowledged runs, doubling per run, at most 5 min.
pub fn resend_spacing_ms(unacked_before: f64) -> Millis {
    let n = if unacked_before.is_finite() && unacked_before > 0.0 { unacked_before.floor() } else { 0.0 };
    let exp = n.min(16.0) as u32;
    (RESEND_THROTTLE_MS * 2i64.pow(exp)).min(RESEND_SPACING_MAX_MS)
}

/// The door's records of when it last sent an entry (`lastSendAt`,
/// `letUpRecords`) — in memory: a restart may knock once more, never once less.
#[derive(Debug, Default)]
pub struct ResendSpacing {
    last: BTreeMap<String, Millis>,
    let_up: BTreeSet<String>,
}

fn spacing_key(kind: DeliveryKind, room: &str, receipt: &str) -> String {
    format!("{}|{room}|{receipt}", kind.as_str())
}

impl ResendSpacing {
    pub fn new() -> ResendSpacing {
        ResendSpacing::default()
    }

    pub fn len(&self) -> usize {
        self.last.len()
    }

    pub fn is_empty(&self) -> bool {
        self.last.is_empty()
    }

    /// `noteDoorSend`: the send BEGAN at `started_at`.
    pub fn note_send(&mut self, kind: DeliveryKind, room: &str, receipt: Option<&str>, started_at: Millis, unacked_before: u64) {
        self.note_send_js(kind, room, receipt, started_at, unacked_before as f64);
    }

    /// [`Self::note_send`] with the count as JavaScript hands it (4454d): a
    /// count above 0 marks the record as one whose spacing let up.
    pub fn note_send_js(&mut self, kind: DeliveryKind, room: &str, receipt: Option<&str>, started_at: Millis, unacked_before: f64) {
        let Some(receipt) = receipt.filter(|r| !r.is_empty()) else { return };
        let key = spacing_key(kind, room, receipt);
        self.last.insert(key.clone(), started_at);
        if unacked_before > 0.0 {
            self.let_up.insert(key);
        } else {
            self.let_up.remove(&key);
        }
        if self.last.len() > PRUNE_ABOVE {
            let old: Vec<String> = self.last.iter().filter(|(_, t)| started_at - **t >= RESEND_SPACING_MAX_MS).map(|(k, _)| k.clone()).collect();
            for k in old {
                self.last.remove(&k);
                self.let_up.remove(&k);
            }
        }
    }

    /// `resendDueInMs`: how long until this entry may be sent again (0 = now).
    pub fn due_in_ms(&self, kind: DeliveryKind, room: &str, receipt: Option<&str>, unacked_before: f64, now: Millis) -> Millis {
        let Some(receipt) = receipt.filter(|r| !r.is_empty()) else { return 0 };
        match self.last.get(&spacing_key(kind, room, receipt)) {
            None => 0,
            Some(t) => (t + resend_spacing_ms(unacked_before) - now).max(0),
        }
    }

    /// `resendNotDue`: too early to send this entry again? Forgets the record once it is due.
    pub fn not_due(&mut self, kind: DeliveryKind, room: &str, receipt: Option<&str>, unacked_before: u64, now: Millis) -> bool {
        self.not_due_js(kind, room, receipt, unacked_before as f64, now)
    }

    /// [`Self::not_due`] with the count as JavaScript hands it (4454d).
    pub fn not_due_js(&mut self, kind: DeliveryKind, room: &str, receipt: Option<&str>, unacked_before: f64, now: Millis) -> bool {
        let Some(receipt) = receipt.filter(|r| !r.is_empty()) else { return false };
        let k = spacing_key(kind, room, receipt);
        let Some(t) = self.last.get(&k).copied() else { return false };
        if now - t >= resend_spacing_ms(unacked_before) {
            self.last.remove(&k);
            self.let_up.remove(&k);
            return false;
        }
        true
    }

    /// `forgetFreshDoorSends`: the line of this room closed — the records still
    /// inside the plain throttle go, except a resend whose spacing had let up.
    pub fn forget_fresh(&mut self, room: &str, now: Millis) {
        let gone: Vec<String> = self
            .last
            .iter()
            .filter(|(k, t)| now - **t < RESEND_THROTTLE_MS && !self.let_up.contains(*k) && k.split('|').nth(1) == Some(room))
            .map(|(k, _)| k.clone())
            .collect();
        for k in gone {
            self.last.remove(&k);
        }
    }
}

/// `resendFromQueue`'s plan for one resend (4454w): what the door reports to
/// the probe and which send record it leaves once the line took the bytes.
#[derive(Debug, Clone, PartialEq)]
pub struct ResendOpen {
    /// The row waits for a receipt: only then is the resend spaced and recorded.
    pub spaced: bool,
    /// `yes` · `none` (no receipt id on this way) · `sort-no` (the row never acknowledges).
    pub expectation: &'static str,
    /// The door was attempt 1, the first resend attempt 2; `None` on the delta way.
    pub attempt: Option<f64>,
    /// The count the send record carries (0 on the delta way).
    pub note_unacked: f64,
}

/// `resendFromQueue` before it sends: `None` while a queue resend of an entry
/// that waits for a receipt is not due yet (the spacing, 2148b) — the caller
/// skips it; else the plan. Only a queue resend with a count can be held.
pub fn resend_open(spacing: &mut ResendSpacing, kind: DeliveryKind, room: &str, receipt: Option<&str>, unacked: Option<f64>, via_queue: bool, now: Millis) -> Option<ResendOpen> {
    let spaced = waits_for_receipt(kind);
    if spaced && via_queue {
        if let Some(n) = unacked {
            if spacing.not_due_js(kind, room, receipt, n, now) {
                return None;
            }
        }
    }
    let expectation = if !spaced {
        "sort-no"
    } else if receipt.is_some_and(|r| !r.is_empty()) {
        "yes"
    } else {
        "none"
    };
    Some(ResendOpen {
        spaced,
        expectation,
        attempt: if via_queue { unacked.map(|n| n + 2.0) } else { None },
        note_unacked: if via_queue { unacked.unwrap_or(0.0) } else { 0.0 },
    })
}

/// What the gate says about one waiting order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Gate {
    /// Its trying ended (deadline, cap, refusal) — skipped; the entry stays as „not delivered".
    Ended,
    /// A stored kind this build has no row for — kept, never acted on.
    NoRow,
    /// Recognition before delivery said no: the creator delivers it.
    NotMine,
    /// Another own device just tried; this one sits the round out.
    Brake,
    /// The spacing says not yet (`"not-due"`).
    NotDue,
    /// Send it: under this receipt id (`None`: cleared on the own send success),
    /// as attempt number `attempt` (the door's send was attempt 1).
    Send { receipt: Option<String>, attempt: u64, unacked_before: u64 },
}

/// What came of a resend the gate let through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AfterSend {
    /// The line did not take it: the room's flush stops here (`break`).
    Stop,
    /// Taken; it was an own-send-ok entry and is removed.
    Removed,
    /// Taken; it waits for its receipt with this account-wide attempt count.
    Waiting { attempts: u64 },
    /// Taken, and that was the cap of its row: its trying ends now.
    Capped { attempts: u64 },
}

/// The per-entry resend gate over the queue.
pub struct Resender<'a> {
    pub queue: &'a mut OrderQueue,
    pub spacing: &'a mut ResendSpacing,
    pub store: &'a dyn Store,
    pub ids: &'a dyn OwnIdentities,
    /// Absences of the person behind a target (`absenceHoldUntil(absencesOfPerson(target), until)`).
    pub absence_hold: &'a dyn Fn(&str, f64) -> Option<f64>,
}

impl Resender<'_> {
    /// The checks before one resend, in the flush's order. `acknowledges`: does
    /// this target send receipts for this kind (read once per resend, 1758h).
    pub fn gate(&mut self, order: &Obj, room: &str, acknowledges: bool, now: Millis) -> Gate {
        let target = get_str(order, "target").unwrap_or("");
        let attempts = attempts_of(order);
        let Some(kind) = known_kind(get_str(order, "kind")) else { return Gate::NoRow };
        if trying_ended_for(Some(kind), target, get_num(order, "triesUntil"), attempts, now, self.absence_hold) {
            return Gate::Ended;
        }
        if !self.queue.may_i_deliver(self.store, order, acknowledges, self.ids) {
            return Gate::NotMine;
        }
        if !self.queue.take_brake_turn(self.store, order, now) {
            return Gate::Brake;
        }
        let receipt = receipt_id_toward(kind, get_str(order, "receipt"), acknowledges);
        if waits_for_receipt(kind) && self.spacing.not_due(kind, room, receipt.as_deref(), attempts, now) {
            return Gate::NotDue;
        }
        Gate::Send { receipt, attempt: attempts + 2, unacked_before: attempts }
    }

    /// After the send of a [`Gate::Send`] — `started_at` is when the send began.
    pub fn after_send(&mut self, order: &Obj, room: &str, acknowledges: bool, ok: bool, started_at: Millis, now: Millis) -> AfterSend {
        if !ok {
            return AfterSend::Stop;
        }
        let Some(kind) = known_kind(get_str(order, "kind")) else { return AfterSend::Stop };
        let target = get_str(order, "target").unwrap_or("").to_string();
        let receipt = get_str(order, "receipt").unwrap_or("").to_string();
        let unacked = attempts_of(order);
        let sent_with = receipt_id_toward(kind, Some(&receipt), acknowledges);
        if waits_for_receipt(kind) {
            self.spacing.note_send(kind, room, sent_with.as_deref(), started_at, unacked);
        }
        if cleared_by_for(kind, acknowledges) == Some(ClearRule::OwnSendOk) {
            self.queue.remove(self.store, &target, &[receipt]);
            return AfterSend::Removed;
        }
        let attempts = self.queue.note_attempt(self.store, &target, &receipt, now);
        match quiet_after_for(kind) {
            Some(cap) if attempts >= cap as u64 => {
                self.queue.set_deadlines(self.store, &target, Some(now as f64), Some(&receipt), now);
                AfterSend::Capped { attempts }
            }
            _ => AfterSend::Waiting { attempts },
        }
    }
}
