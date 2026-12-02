//! An order whose trying ENDED leaves the queue after its keep time (ceo
//! decision 3644t, card 0.79/0.80). TS counterpart: `src/app/lib/ended-orders.ts`.
//!
//! The held end (an absence that holds the clock holds this too) plus
//! [`ENDED_ORDER_KEEP_MS`] (24 h in the test world): first the ledger notes
//! „ended" for exactly that target and receipt, then the order is removed
//! like a delivered one — its deletion note travels. The order matters: an
//! order gone without the mark would turn „nicht zugestellt" into no state.
//! The sweep runs a minute after start, then hourly; the driver calls
//! [`sweep`] on that schedule ([`FIRST_SWEEP_AFTER_MS`], [`SWEEP_EVERY_MS`]).

use super::json::{get_num, get_str};
use super::ledger::Ledger;
use super::order::{attempts_of, OrderQueue};
use super::rule::{held_tries_until, known_kind, trying_ended};
use crate::store::Store;
use crate::transport::Millis;

pub const ENDED_ORDER_KEEP_MS: Millis = 7 * 24 * 60 * 60 * 1000;
pub const ENDED_ORDER_KEEP_TEST_MS: Millis = 24 * 60 * 60 * 1000;
pub const SWEEP_EVERY_MS: Millis = 60 * 60 * 1000;
pub const FIRST_SWEEP_AFTER_MS: Millis = 60_000;

/// The queues the sweep reads (`FAMILIES`): 4349 the chat signals leave like
/// a text, 4350a the Haus booking and absence the same way (4454s brought
/// the core level with the web), 5743 the file queue too (an ended file
/// order stayed for good — 433 of 783 orders on kind2, the oldest 32 days
/// past its end; the bytes stay in the media store with the message, and
/// „Erneut senden" parks the file anew from there). Not the circle queues.
pub const FAMILIES: &[&str] = &["text", "task", "calendar", "chat", "house", "file"];

/// `endedOrderKeepMs`.
pub fn ended_order_keep_ms(test_world: bool) -> Millis {
    if test_world { ENDED_ORDER_KEEP_TEST_MS } else { ENDED_ORDER_KEEP_MS }
}

/// Which orders leave now, per target in the order first met, each with its
/// receipts: an order whose HELD end lies at least `keep_ms` back. The held
/// end is the row's (`held_tries_until`); what an absence holds is the
/// contact card's answer: `absence_hold(i, target, until)` for the `i`-th order.
pub fn due<'a>(
    orders: impl IntoIterator<Item = &'a super::json::Obj>,
    now: Millis,
    keep_ms: Millis,
    absence_hold: &dyn Fn(usize, &str, f64) -> Option<f64>,
) -> Vec<(String, Vec<String>)> {
    let mut leaving: Vec<(String, Vec<String>)> = Vec::new();
    for (i, o) in orders.into_iter().enumerate() {
        let target = get_str(o, "target").unwrap_or("");
        let hold = |t: &str, until: f64| absence_hold(i, t, until);
        let until = held_tries_until(known_kind(get_str(o, "kind")), target, get_num(o, "triesUntil"), attempts_of(o), &hold);
        let Some(until) = until else { continue };
        if !trying_ended(Some(until), now) || (now as f64) < until + keep_ms as f64 {
            continue;
        }
        let receipt = get_str(o, "receipt").unwrap_or("").to_string();
        match leaving.iter_mut().find(|(t, _)| t == target) {
            Some((_, list)) => list.push(receipt),
            None => leaving.push((target.to_string(), vec![receipt])),
        }
    }
    leaving
}

/// `sweepEndedOrders`: removes every order that ended at least `keep_ms` ago; returns how many left.
pub fn sweep(
    queue: &mut OrderQueue,
    ledger: &mut Ledger,
    store: &dyn Store,
    now: Millis,
    keep_ms: Millis,
    absence_hold: &dyn Fn(&str, f64) -> Option<f64>,
) -> usize {
    let orders: Vec<_> = FAMILIES.iter().flat_map(|f| queue.load_orders_of_family(store, f)).collect();
    let leaving = due(orders.iter(), now, keep_ms, &|_, t, u| absence_hold(t, u));
    let mut left = 0;
    for (target, receipts) in leaving {
        for r in &receipts {
            ledger.note_ended(store, &target, r, now);
        }
        left += queue.remove(store, &target, &receipts).len();
    }
    left
}
