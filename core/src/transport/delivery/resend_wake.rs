//! The resend wake (3536c, 4454ax; card 0's part `delivery`, card 0 0.134.8).
//! TS counterpart: `src/app/lib/resend-wake.ts`.
//!
//! While something waits for a peer whose device is absent, this device
//! knocks it now and then — but sparingly, since every knock is a push:
//!
//! * a target gets ONE look at a time; a waiting room's first look comes after
//!   the platform's `firstLookMs`; a target already knocked
//!   [`RESEND_KNOCKS_PER_ABSENCE`] times while absent gets none;
//! * a look: a connected room forgets the target's count; only an absent peer
//!   with a live item is knocked, not before its own next wake-up is due and
//!   at most [`RESEND_WAKE_PER_MINUTE`] knock a minute across all targets;
//! * 5579: a target's knocks within one absence spread out — the first is
//!   immediate, each further one waits [`resend_backoff_ms`] after the last
//!   (1, 2, 4, 8, 16 minutes, then [`RESEND_BACKOFF_MAX_MS`]). A phone whose
//!   app process ended answers no knock (4.132 „honest limit“); knocking it
//!   once a minute only stacks high-priority pushes without a visible result;
////! * a knock that was not sent („Netzfehler") gives its count back; the next
//!   look comes after the platform's gap or the target's next due wake-up;
//! * the counts are kept across a restart for [`RESEND_COUNT_KEEP_MS`] and
//!   dropped when the line came back (the sweep every [`RESEND_SWEEP_MS`]).
//!
//! Each `createResendWaker` is one [`ResendWaker`]; the platform keeps its
//! timers, its stop, the readings (presence, connection, live items, the next
//! wake-up) and the knock itself. Every stored count is the text
//! `JSON.stringify` writes of `{target: {roomId, count, since, last}}` in Map
//! order (`last`, the last knock's time, since 5579; a kept count without it
//! counts from `since`).

use super::json::Json;
use crate::js::{js_num, js_str};

pub const RESEND_WAKE_PER_MINUTE: usize = 1;
pub const RESEND_KNOCKS_PER_ABSENCE: f64 = 12.0;
pub const RESEND_COUNT_KEEP_MS: f64 = 7.0 * 24.0 * 60.0 * 60_000.0;
const MINUTE_MS: f64 = 60_000.0;
pub const RESEND_SWEEP_MS: f64 = MINUTE_MS / RESEND_WAKE_PER_MINUTE as f64;
/// 5579: the gap after a target's first knock of an absence; it doubles per knock.
pub const RESEND_BACKOFF_FIRST_MS: f64 = MINUTE_MS;
/// 5579: the gap never grows past half an hour — a device that comes back waits at most that for its knock.
pub const RESEND_BACKOFF_MAX_MS: f64 = 30.0 * MINUTE_MS;

/// 5579: how long after the `count`-th knock of an absence the next may go.
pub fn resend_backoff_ms(count: f64) -> f64 {
    if !(count >= 1.0) {
        return 0.0;
    }
    (RESEND_BACKOFF_FIRST_MS * 2f64.powf((count - 1.0).min(16.0))).min(RESEND_BACKOFF_MAX_MS)
}
/// The answer of a knock that never went out.
const NOT_SENT: &str = "Netzfehler";

#[derive(Debug, Clone, PartialEq)]
struct Spent {
    room: String,
    count: f64,
    since: f64,
    /// 5579: when the last knock went out.
    last: f64,
}

#[derive(Debug, Default)]
pub struct ResendWaker {
    knocks: Vec<f64>,
    spent: Vec<(String, Spent)>,
    /// The count before each knock in flight, by target and place — given back when it was not sent.
    before: Vec<(String, f64, Option<Spent>)>,
    sweep_changed: bool,
}

/// What a look does next.
#[derive(Debug, Clone, PartialEq)]
pub enum Look {
    Stop,
    /// Ask the platform whether a live item waits for the target.
    AskLive,
    /// Look again after `ms`.
    Again(f64),
    /// Knock the target for the `nth` time.
    Knock(f64),
}

impl ResendWaker {
    /// The counts a page finds (`kept`: the store's object; `None`: unreadable).
    pub fn new(kept: Option<&Json>, now: f64) -> ResendWaker {
        let mut w = ResendWaker::default();
        if let Some(Json::Obj(m)) = kept {
            for (target, s) in m {
                let (Some(room), Some(count), Some(since)) = (s.field("roomId").and_then(Json::str), s.field("count").and_then(Json::num), s.field("since").and_then(Json::num)) else { continue };
                if !(count > 0.0) || !(now - since < RESEND_COUNT_KEEP_MS) {
                    continue;
                }
                let last = s.field("last").and_then(Json::num).filter(|l| l.is_finite()).unwrap_or(since);
                w.put(target, Spent { room: room.to_string(), count, since, last });
            }
        }
        w
    }

    fn get(&self, target: &str) -> Option<&Spent> {
        self.spent.iter().find(|(t, _)| t == target).map(|(_, s)| s)
    }

    /// `spent.set`: in its place when there, else at the end.
    fn put(&mut self, target: &str, s: Spent) {
        match self.spent.iter_mut().find(|(t, _)| t == target) {
            Some(slot) => slot.1 = s,
            None => self.spent.push((target.to_string(), s)),
        }
    }

    fn delete(&mut self, target: &str) -> bool {
        let n = self.spent.len();
        self.spent.retain(|(t, _)| t != target);
        self.spent.len() != n
    }

    /// The stored text of the counts.
    pub fn stored(&self) -> String {
        let members: Vec<String> = self
            .spent
            .iter()
            .map(|(t, s)| format!("{}:{{\"roomId\":{},\"count\":{},\"since\":{},\"last\":{}}}", js_str(t), js_str(&s.room), js_num(s.count), js_num(s.since), js_num(s.last)))
            .collect();
        format!("{{{}}}", members.join(","))
    }

    fn expire(&mut self, now: f64) -> bool {
        let n = self.spent.len();
        self.spent.retain(|(_, s)| !(now - s.since >= RESEND_COUNT_KEEP_MS));
        self.spent.len() != n
    }

    /// 5579: when the target's next knock of this absence may go (the first: at once).
    fn backoff_due(&self, target: &str) -> f64 {
        self.get(target).map_or(0.0, |s| s.last + resend_backoff_ms(s.count))
    }

    fn capped(&self, target: &str) -> bool {
        self.get(target).map_or(0.0, |s| s.count) >= RESEND_KNOCKS_PER_ABSENCE
    }

    /// `consider`: of the waiting rooms `(room, target, busy, absent)`, the
    /// targets that get a first look — each once, none busy, none capped while absent.
    pub fn consider(&self, rooms: &[(String, Option<String>, bool, bool)]) -> Vec<(String, String)> {
        let mut out: Vec<(String, String)> = vec![];
        for (room, target, busy, absent) in rooms {
            let Some(target) = target.as_deref().filter(|t| !t.is_empty()) else { continue };
            if *busy || out.iter().any(|(t, _)| t == target) {
                continue;
            }
            if self.capped(target) && *absent {
                continue;
            }
            out.push((target.to_string(), room.clone()));
        }
        out
    }

    /// A look, first half: `saves` gets every stored text written on the way.
    pub fn tick(&mut self, target: &str, now: f64, connected: bool, absent: bool, saves: &mut Vec<String>) -> Look {
        if connected && self.delete(target) {
            saves.push(self.stored());
        }
        if !absent {
            return Look::Stop;
        }
        if self.expire(now) {
            saves.push(self.stored());
        }
        if self.capped(target) {
            return Look::Stop;
        }
        Look::AskLive
    }

    /// `budgetFreeAt`: the minute's knocks older than a minute leave first.
    fn budget_free_at(&mut self, now: f64) -> f64 {
        while self.knocks.first().is_some_and(|k| now - k >= MINUTE_MS) {
            self.knocks.remove(0);
        }
        if self.knocks.len() < RESEND_WAKE_PER_MINUTE { now } else { self.knocks[0] + MINUTE_MS }
    }

    /// A look, second half: `live` — a live item waits; `next_due` — the target's own next wake-up.
    pub fn live(&mut self, target: &str, room: &str, now: f64, live: bool, next_due: f64, saves: &mut Vec<String>) -> Look {
        if !live {
            return Look::Stop;
        }
        let due = next_due.max(self.backoff_due(target)).max(self.budget_free_at(now));
        if due > now {
            return Look::Again(due - now);
        }
        self.knocks.push(now);
        let before = self.get(target).cloned();
        let nth = before.as_ref().map_or(0.0, |s| s.count) + 1.0;
        let since = before.as_ref().map_or(now, |s| s.since);
        self.put(target, Spent { room: room.to_string(), count: nth, since, last: now });
        saves.push(self.stored());
        self.before.push((target.to_string(), nth, before));
        Look::Knock(nth)
    }

    /// The knock's answer; then when to look again (`gap` — the platform's
    /// least gap; `next_due` — the target's next wake-up, read at `after`).
    pub fn knocked(&mut self, target: &str, nth: f64, answer: &str, after: f64, gap: f64, next_due: f64, saves: &mut Vec<String>) -> f64 {
        let i = self.before.iter().position(|(t, n, _)| t == target && *n == nth);
        let before = i.map(|i| self.before.remove(i).2).unwrap_or(None);
        if answer == NOT_SENT && self.get(target).is_some_and(|s| s.count == nth) {
            match before {
                Some(b) => self.put(target, b),
                None => {
                    self.delete(target);
                }
            }
            saves.push(self.stored());
        }
        gap.max(next_due - after).max(self.backoff_due(target) - after).max(0.0)
    }

    /// The sweep, first half (`forgetReturned`): expired counts leave; the
    /// rooms of the counts left, in order — the platform says which are connected.
    pub fn sweep_rooms(&mut self, now: f64) -> Vec<String> {
        self.sweep_changed = self.expire(now);
        self.spent.iter().map(|(_, s)| s.room.clone()).collect()
    }

    /// The sweep, second half: the counts whose room is connected again leave;
    /// the stored text when anything left.
    pub fn sweep_done(&mut self, connected: &[bool]) -> Option<String> {
        let mut changed = std::mem::take(&mut self.sweep_changed);
        let mut keep = vec![];
        for (i, entry) in std::mem::take(&mut self.spent).into_iter().enumerate() {
            if connected.get(i).copied().unwrap_or(false) {
                changed = true;
            } else {
                keep.push(entry);
            }
        }
        self.spent = keep;
        changed.then(|| self.stored())
    }
}
