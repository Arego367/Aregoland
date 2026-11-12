//! Which sendings still count as shown when the app starts (card 0.89 R6;
//! 4454ac). TS counterpart: `src/app/lib/sending-sweep.ts`.
//!
//! A record of the sending ledger belongs to something that is shown: a
//! message of mine in a history, one of my appointments (its invitation,
//! first invitation and withdrawal), an invitation I answered, a withdrawal
//! whose Nachklang, order, task or list still stands (2076), a task's or a
//! list's Sendungen (2755 — a list's entry states by their common start),
//! a moment or a Kreis area object that stands, a budget config or entry,
//! an entry waiting in a Kreis queue (2754). Once that is gone here, the
//! record goes too — the ledger's sweep (`Ledger::sweep_with`) takes what
//! this names.
//!
//! **What stands comes with the question** (0.134.3): the sources are other
//! cards' stores (the histories, the calendar, the tasks, the Kreis areas,
//! the queues); the platform reads them and hands over their ids. The id
//! forms and which source stands for which are the rule here.

use std::collections::BTreeSet;

use super::json::{get, get_str, Obj};
use super::ledger::{
    answer_sending, chat_sending, circle_sending, first_invitation_sending, first_task_invitation_sending, invitation_sending,
    list_item_status_prefix, task_invitation_sending, task_status_sending, withdrawal_sending,
};

/// What stands on this device, read from the other cards' stores.
#[derive(Debug, Default, Clone)]
pub struct Stands {
    /// My messages in every history (their ids).
    pub mine: Vec<String>,
    /// My appointments.
    pub events: Vec<String>,
    /// The withdrawals whose Nachklang still stands: `(object, id)`.
    pub echoes: Vec<(String, String)>,
    /// The waiting orders of the `calendar` and `task` queues: `(family, order payload)`.
    pub orders: Vec<(String, Obj)>,
    pub tasks: Vec<String>,
    pub lists: Vec<String>,
    /// The invitations I received (answered or not — the line reads the answer).
    pub answers: Vec<String>,
    pub moments: Vec<String>,
    /// The Kreis area objects of every group I am in: `(object, id)` with
    /// object `pinboard`, `bring`, `food`, `poll`, `timetable` or `cost`.
    pub areas: Vec<(String, String)>,
    /// The budget's own sending keys (card 11 forms them).
    pub budget: Vec<String>,
    /// The ledger ids of the entries waiting in a Kreis queue.
    pub pending: Vec<String>,
}

/// Which withdrawal orders keep their withdrawal's record: the object, the
/// queue, the payload's kind and the member naming the object (2076).
const WITHDRAWAL_ORDERS: &[(&str, &str, &str, &str)] = &[
    ("event", "calendar", "invite_cancel", "eventId"),
    ("task", "task", "task_invite_revoke", "taskId"),
    ("task-list", "task", "task_list_invite_revoke", "listId"),
];

/// `sweepSendingLedgerAtStart`'s first half: the ids that count as shown,
/// and the starts that keep every record beginning with them.
pub fn shown_at_start(s: &Stands) -> (BTreeSet<String>, Vec<String>) {
    let mut shown = BTreeSet::new();
    for m in &s.mine {
        shown.insert(chat_sending(m));
    }
    for e in &s.events {
        shown.insert(invitation_sending(e));
        shown.insert(first_invitation_sending(e));
        shown.insert(withdrawal_sending("event", e));
    }
    for (object, id) in &s.echoes {
        shown.insert(withdrawal_sending(object, id));
    }
    for (object, family, kind, key) in WITHDRAWAL_ORDERS {
        for (f, o) in &s.orders {
            if f == family && get_str(o, "kind") == Some(kind) {
                if let Some(id) = get(o, key).and_then(|v| v.str()) {
                    shown.insert(withdrawal_sending(object, id));
                }
            }
        }
    }
    let mut prefixes = Vec::new();
    for t in &s.tasks {
        shown.insert(withdrawal_sending("task", t));
        shown.insert(task_invitation_sending("task", t));
        shown.insert(first_task_invitation_sending("task", t));
        shown.insert(task_status_sending(t));
    }
    for l in &s.lists {
        shown.insert(withdrawal_sending("task-list", l));
        shown.insert(task_invitation_sending("task-list", l));
        shown.insert(first_task_invitation_sending("task-list", l));
        prefixes.push(list_item_status_prefix(l));
    }
    for e in &s.answers {
        shown.insert(answer_sending(e));
    }
    for m in &s.moments {
        shown.insert(circle_sending("moment", m));
    }
    for (object, id) in &s.areas {
        shown.insert(circle_sending(object, id));
    }
    for k in &s.budget {
        shown.insert(circle_sending("budget", k));
    }
    for k in &s.pending {
        shown.insert(k.clone());
    }
    (shown, prefixes)
}

/// Is this ledger id shown — named, or under a kept start?
pub fn is_shown(shown: &BTreeSet<String>, prefixes: &[String], id: &str) -> bool {
    shown.contains(id) || prefixes.iter().any(|p| id.starts_with(p.as_str()))
}
