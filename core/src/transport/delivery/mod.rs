//! The delivery pipeline (N2, 3642l): one sans-IO machine under the door
//! types — every decision read from the kind's row (`kind.rule()`,
//! `DELIVERY_RULES`, card 0.57), every stored format byte-equal to the web's.
//!
//! | module | TS counterpart | what |
//! |---|---|---|
//! | [`rule`] | `delivery-pipeline.ts` (exported decisions), `delivery-ask.ts` (`haveKeyFor`, `collectAskItems`) | the row as enums; clearing, receipt id, deadline, cap, absence hold, wake, targets, ask |
//! | [`door`] | `delivery-pipeline.ts` `deliver` / `deliverToTargets` | ONE delivery as a step machine: mirror → (ensure, park, note) for EVERY target → send per target → unpark own-send-ok → hold (spread) → wake |
//! | [`order`] | `delivery-queue.ts` | the travelling queue `aregoland_delivery_queue` (pot `delivery_order`): park, attempts (write-behind), deadlines, send again, remove, merge, brake, intros, recognition |
//! | [`resend`] | `delivery-resend.ts`, `resend-spacing.ts` | the resend gate per entry: spacing (15 s doubling to 5 min), cap → trying ends, the door's send records |
//! | [`ledger`] | `sending-ledger.ts` | `aregoland_sending_ledger` (pot `sending_ledger`): parked / reached / ended per target |
//! | [`state`] | `sending-state.ts` | the fold to ONE sign: in delivery · delivered · not delivered · none |
//! | [`ended`] | `ended-orders.ts` (3644t) | an ended order leaves after 7 days (24 h in the test world), its „nicht zugestellt" kept in the ledger |
//! | [`stall`] | `outbox-stall-check.ts` (4454aj) | the stalled-outbox check: which peers wait, their clocks in `aregoland_outbox_stall`, whom to ask whether the account still exists, what the answer notes |
//! | [`wake_back`] | `delivery-wake.ts` (4454aw) | the wake-back: one entry per peer, the block, the answer grace, retries and their spacing, giving up, the drain timer, the wake-up nonces |
//! | [`resend_wake`] | `resend-wake.ts` (4454ax) | the resend wake: one look per target, twelve knocks per absence, one a minute, the counts kept across a restart |
//! | [`tap`] | `notification-tap.ts`, `notification-start.ts` (4454ay) | where a tapped notification leads: a target from outside cleaned, the exact targets, the tap reservation and its windows, a shell's tap by its number, the first screen and chat |
//! | [`sending_read`] | `sending-read.ts` (4454g) | what a surface reads about its sendings, per object: a chat sending, an invitation with its word, a withdrawal, a task's line, my answer, a circle object, the group row |
//! | [`undelivered`] | `sending-read.ts` (4454bi) | the rows: the 1:1 chats marked „Nicht zugestellt" (messages, task invitations), the declined answers still on their way |
//! | [`kreis_lines`] | `sending-read.ts` (4454bl) | the lines of the row above the group list: which Sendungen, whom (persons, first names, never an AL-ID), what (the title field, the 40-unit cut) |
//! | [`receipt_verdict`] | `receipt-verdict.ts` (4454bg) | whether a receipt is due; the chat history's stored yes: issued per stored message, once, bound to its id and room |
//! | [`inbox_proof`] | `inbox-sender-proof.ts` (4454bh) | the inbox bolt: which proof of its sender each received message type needs, and whether it has it |
//! | [`send_again`] | `sending-resend.ts` (4454aa) | „Erneut senden" / „Nicht mehr senden": which orders, files, circle entries and members a tap reaches |
//!
//! **The life of one entry**, as the machine runs it:
//!
//! ```text
//!   door: park (before ANY send)  ──▶ order {triesUntil = now + afterMs, attemptsBy {}}
//!         ledger.parked[target] = receipt
//!   door: send ok ──┬─ cleared by own-send-ok (row, or ack-if-acknowledged towards a
//!                   │   target without receipts) ─▶ unpark (gone, no proof)
//!                   └─ cleared by ack ─▶ waits; spacing record = send start
//!   resend gate (each wave): trying ended? ─▶ skip │ may I deliver? │ brake │ spacing
//!         due ─▶ send ─▶ ok ─▶ attempts+1 (account-wide) ─▶ ≥ quietAfter ─▶ triesUntil = now
//!   receipt (pkt_ack/msg_ack) ─▶ remove order (deletion note travels) + ledger.reached
//!   triesUntil passed (held by absence where the row says) ─▶ „not delivered"
//!   ended + keep time ─▶ ledger.ended[target] = receipt, then remove
//! ```
//!
//! What this module does NOT hold: the per-feature outboxes that still live
//! beside the pot (chat pending lists, calendar/task items, circle receipts),
//! the delivery probe (`delivery-diag.ts`), the send-room Ausweis
//! (`send-room.ts`) and the device sync engine itself — the queue hands its
//! pot changes out as [`SyncOut`] and takes the arriving ones in.

pub mod contact;
pub mod door;
pub mod ended;
pub mod json;
pub mod ledger;
pub mod order;
pub mod resend;
pub mod rule;
pub mod outbound;
pub mod send_room;
pub mod stall;
pub mod wake_back;
pub mod wake_series;
pub mod resend_wake;
pub mod tap;
pub mod sending_read;
pub mod undelivered;
pub mod kreis_lines;
pub mod receipt_verdict;
pub mod inbox_proof;
pub mod send_again;
pub mod start_sweep;
pub mod transit;
pub mod state;

use crate::doors::LocalKey;
use crate::store::Store;

/// A pot change the device sync must carry (`syncUpsert` / `syncRemove`).
#[derive(Debug, Clone, PartialEq)]
pub enum SyncOut {
    Upsert { pot: &'static str, value: json::Json },
    Remove { pot: &'static str, id: String },
}

/// `readLocal`: the stored text, `None` when the key is not there (or unreadable).
pub(crate) fn read_text(store: &dyn Store, key: &LocalKey) -> Option<String> {
    store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `writeLocal`: `true` only when the store took it.
pub(crate) fn write_text(store: &dyn Store, key: &LocalKey, text: &str) -> bool {
    store.put(key, text.as_bytes()).is_ok()
}
