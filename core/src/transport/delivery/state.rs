//! The state of a sending — orders and receipts folded to ONE sign (card
//! 0.89, threshold 1834ad). TS counterpart: `src/app/lib/sending-state.ts`.
//!
//! Devices → person (over `samePerson`): reached as soon as ONE device
//! acknowledged the parked receipt · ended when every order ended (or its
//! ended mark stands in the ledger, 3644) · waiting while one still tries ·
//! unknown. Persons → sending: any ended → not delivered · any waiting → in
//! delivery · any unknown → no state · all reached → delivered (only for a
//! recorded sending). Pure: no store, no clock of its own.

use super::rule::trying_ended;
use crate::transport::Millis;

/// The three states; there is no fourth (no „refused", no reason — **P9**).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendingState {
    InDelivery,
    Delivered,
    NotDelivered,
}

impl SendingState {
    pub fn as_str(self) -> &'static str {
        match self {
            SendingState::InDelivery => "in-delivery",
            SendingState::Delivered => "delivered",
            SendingState::NotDelivered => "not-delivered",
        }
    }
}

/// An order as the fold needs it.
#[derive(Debug, Clone, PartialEq)]
pub struct SendingOrder {
    pub target: String,
    pub tries_until: Option<f64>,
}

/// `SendingFoldInput`.
pub struct FoldInput<'a> {
    pub recipients: &'a [String],
    pub parked: &'a [(String, String)],
    pub reached: &'a [(String, String)],
    pub ended: &'a [(String, String)],
    pub done: bool,
    pub orders: &'a [SendingOrder],
    pub same_person: &'a dyn Fn(&str, &str) -> bool,
    pub now: Millis,
}

/// `SendingFold`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fold {
    pub state: Option<SendingState>,
    /// The next moment the clock alone can change the state.
    pub next_change_at: Option<f64>,
}

#[derive(PartialEq)]
enum Person {
    Reached,
    Ended,
    Waiting,
    Unknown,
}

fn lookup<'a>(m: &'a [(String, String)], k: &str) -> Option<&'a str> {
    m.iter().find(|(d, _)| d == k).map(|(_, r)| r.as_str())
}

/// `foldSendingState`.
pub fn fold(input: &FoldInput) -> Fold {
    if input.done {
        return Fold { state: Some(SendingState::Delivered), next_change_at: None };
    }
    let recorded = !input.recipients.is_empty();
    let mut persons: Vec<Vec<String>> = Vec::new();
    let place = |device: &str, persons: &mut Vec<Vec<String>>| {
        for group in persons.iter_mut() {
            if group.iter().any(|d| d == device || (input.same_person)(d, device)) {
                if !group.iter().any(|d| d == device) {
                    group.push(device.to_string());
                }
                return;
            }
        }
        persons.push(vec![device.to_string()]);
    };
    for r in input.recipients {
        if !r.is_empty() {
            place(r, &mut persons);
        }
    }
    if !recorded {
        for o in input.orders {
            if !o.target.is_empty() {
                place(&o.target, &mut persons);
            }
        }
    }
    let belongs = |group: &[String], device: &str| group.iter().any(|d| d == device || (input.same_person)(d, device));

    let mut next: Option<f64> = None;
    let states: Vec<Person> = persons
        .iter()
        .map(|group| {
            let reached = recorded
                && input.reached.iter().any(|(device, receipt)| lookup(input.parked, device) == Some(receipt) && belongs(group, device));
            if reached {
                return Person::Reached;
            }
            let mine: Vec<&SendingOrder> = input.orders.iter().filter(|o| belongs(group, &o.target)).collect();
            if mine.is_empty() {
                let left = recorded
                    && input.ended.iter().any(|(device, receipt)| lookup(input.parked, device) == Some(receipt) && belongs(group, device));
                return if left { Person::Ended } else { Person::Unknown };
            }
            let open: Vec<&&SendingOrder> = mine.iter().filter(|o| !trying_ended(o.tries_until, input.now)).collect();
            if open.is_empty() {
                return Person::Ended;
            }
            for o in open {
                if let Some(t) = o.tries_until.filter(|t| t.is_finite()) {
                    next = Some(next.map_or(t, |n| n.min(t)));
                }
            }
            Person::Waiting
        })
        .collect();

    if states.is_empty() {
        return Fold { state: None, next_change_at: None };
    }
    if states.contains(&Person::Ended) {
        return Fold { state: Some(SendingState::NotDelivered), next_change_at: next };
    }
    if states.contains(&Person::Waiting) {
        return Fold { state: Some(SendingState::InDelivery), next_change_at: next };
    }
    if states.contains(&Person::Unknown) {
        return Fold { state: None, next_change_at: None };
    }
    Fold { state: recorded.then_some(SendingState::Delivered), next_change_at: None }
}
