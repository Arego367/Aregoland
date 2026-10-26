//! The time a received 1:1 message shows and where it goes (card 4, chat
//! delivery, 3522bz), moved into the core from `src/app/lib/message-time.ts`
//! (3882c). Pure rules, no store.
//!
//! The sender writes its ORIGINAL send moment into the packet (`at`); the
//! receiver shows it instead of its arrival — but never later than its own
//! now, never earlier than the message before it in that chat, and not at all
//! when it is older than any outbox still delivers (eight days: a wrong
//! clock). A burst of files from one sender stands in the order it was SENT:
//! a message sent before the newest ones of the same sender (within ten
//! minutes) goes in before them — never before someone else's.

use serde_json::{json, Value};

use super::js;
use crate::jsv::jv::{num_value, Jv};
use crate::viewmodel::CoreError;

pub const MAX_SENT_AGE_MS: f64 = 8.0 * 24.0 * 60.0 * 60.0 * 1000.0;
pub const BURST_WINDOW_MS: f64 = 10.0 * 60_000.0;

#[derive(Debug, Clone)]
pub enum TimeQuery {
    /// `readSentAt(raw)` — `raw` as JSON text (absent = `undefined`).
    Read { raw: Option<String> },
    /// `clampSentAt(sentAt, now, floor)`.
    Clamp { sent_at: Option<f64>, now: f64, floor: Option<f64> },
    /// `lastShownAt(history)` — `[{sender, at?, senderDeviceId?}]` as JSON text.
    Last { history: String },
    /// `receivedIndex(history, at, from)`.
    Index { history: String, at: f64, from: String },
    /// `placeReceived(history, sentAt, now, from)`.
    Place { history: String, sent_at: Option<f64>, now: f64, from: String },
    /// The tables.
    Tables {},
}

pub fn read_sent_at(raw: Option<&Jv>) -> Option<f64> {
    match raw {
        Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => Some(n.floor()),
        _ => None,
    }
}

pub fn clamp(sent_at: Option<f64>, now: f64, floor: Option<f64>) -> f64 {
    let Some(s) = sent_at else { return now };
    if s < now - MAX_SENT_AGE_MS {
        return now;
    }
    let mut at = s;
    if let Some(f) = floor.filter(|f| f.is_finite()) {
        if at < f {
            at = f;
        }
    }
    if at > now { now } else { at }
}

fn last_at(h: &[Jv]) -> Option<f64> {
    match h.last().and_then(|m| m.get("at")) {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

fn same_sender(a: &Jv, b: &Jv) -> bool {
    let dev = |x: &Jv| x.get("senderDeviceId").filter(|v| !matches!(v, Jv::Null)).cloned();
    js::same(a.get("sender"), b.get("sender")) && match (dev(a), dev(b)) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(&y),
        _ => false,
    }
}

pub fn received_index(h: &[Jv], at: f64, from: &Jv) -> usize {
    let mut i = h.len();
    while i > 0 {
        let prev = &h[i - 1];
        let Some(Jv::Num(p)) = prev.get("at") else { break };
        if !same_sender(prev, from) || *p <= at || *p - at > BURST_WINDOW_MS {
            break;
        }
        i -= 1;
    }
    i
}

fn list(text: &str) -> Result<Vec<Jv>, CoreError> {
    match js::parse(text)? {
        Jv::Arr(a) => Ok(a),
        _ => Err(CoreError::Format("time: history is no list".into())),
    }
}

pub fn query(q: TimeQuery) -> Result<Value, CoreError> {
    Ok(match q {
        TimeQuery::Read { raw } => {
            let v = raw.map(|t| js::parse(&t)).transpose()?;
            read_sent_at(v.as_ref()).map(num_value).unwrap_or(Value::Null)
        }
        TimeQuery::Clamp { sent_at, now, floor } => num_value(clamp(sent_at, now, floor)),
        TimeQuery::Last { history } => last_at(&list(&history)?).map(num_value).unwrap_or(Value::Null),
        TimeQuery::Index { history, at, from } => json!(received_index(&list(&history)?, at, &js::parse(&from)?)),
        TimeQuery::Place { history, sent_at, now, from } => {
            let h = list(&history)?;
            let from = js::parse(&from)?;
            let raw = clamp(sent_at, now, None);
            let index = received_index(&h, raw, &from);
            let before = if index > 0 { match h[index - 1].get("at") { Some(Jv::Num(n)) => Some(*n), _ => None } } else { None };
            json!({ "at": num_value(clamp(sent_at, now, before)), "index": index })
        }
        TimeQuery::Tables {} => json!({ "maxSentAgeMs": num_value(MAX_SENT_AGE_MS), "burstWindowMs": num_value(BURST_WINDOW_MS) }),
    })
}
