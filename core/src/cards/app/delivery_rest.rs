//! The delivery files' small rest, card 0's part `delivery` (5987i, start
//! module; card 0 0.134.8), as questions without state:
//! * `deliveryNumbers` — the delivery's named times and counts, read by the
//!   web where it arms its timers or names a count (the resend wake, the
//!   ended-order sweep, the pair knock, the queue's brake and save delay, the
//!   ledger's save delay, the stalled outbox); the web kept a copy of each;
//! * `stallGrace` — the stalled outbox's session grace (6359): which peers
//!   wait since when in this session, and which of the peers the plan gives
//!   up have waited long enough;
//! * `giveUpMarks` — the marks a given-up order ends in the ledger: its
//!   receipt, its ack id, its circle entry's mark (asked for when needed);
//! * `bookNeed` — which facts a fan-out's book needs by its way.
//! Every answer is JSON text.

use serde_json::Value;

use crate::js::{js_num, js_str};
use crate::transport::delivery::{ended, ledger, order, resend_wake as rw, stall, wake_series as ws};
use crate::viewmodel::CoreError;

type O = serde_json::Map<String, Value>;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn only(o: &O, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn texts(o: &O, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k)))
        .collect()
}

fn num(o: &O, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).ok_or_else(|| bad(k))
}

fn flag(o: &O, k: &str) -> Result<bool, CoreError> {
    o.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k))
}

fn list(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| js_str(s)).collect::<Vec<_>>().join(","))
}

/// The delivery's named numbers, in one answer.
fn numbers() -> String {
    let rows: [(&str, f64); 21] = [
        ("resendWakePerMinute", rw::RESEND_WAKE_PER_MINUTE as f64),
        ("resendKnocksPerAbsence", rw::RESEND_KNOCKS_PER_ABSENCE),
        ("resendCountKeepMs", rw::RESEND_COUNT_KEEP_MS),
        ("resendBackoffFirstMs", rw::RESEND_BACKOFF_FIRST_MS),
        ("resendBackoffMaxMs", rw::RESEND_BACKOFF_MAX_MS),
        ("resendSweepMs", rw::RESEND_SWEEP_MS),
        ("endedKeepMs", ended::ENDED_ORDER_KEEP_MS as f64),
        ("endedKeepTestMs", ended::ENDED_ORDER_KEEP_TEST_MS as f64),
        ("endedSweepEveryMs", ended::SWEEP_EVERY_MS as f64),
        ("endedFirstSweepAfterMs", ended::FIRST_SWEEP_AFTER_MS as f64),
        ("pairKnockHoldMs", super::delivery_wake::PAIR_KNOCK_HOLD_MS as f64),
        ("pairKnockMaxOpen", super::delivery_wake::PAIR_KNOCK_MAX_OPEN as f64),
        ("brakeMs", order::BRAKE_MS as f64),
        ("attemptSaveDelayMs", order::ATTEMPT_SAVE_DELAY_MS as f64),
        ("ledgerSaveDelayMs", ledger::LEDGER_SAVE_DELAY_MS as f64),
        ("stallAfterMs", stall::STALL_AFTER_MS),
        ("recheckAfterMs", stall::RECHECK_AFTER_MS),
        ("giveUpSessionGraceMs", stall::GIVE_UP_SESSION_GRACE_MS),
        ("wakeThrottleMs", ws::THROTTLE_MS),
        ("wakeFirstWindowMs", ws::FIRST_WINDOW_MS),
        ("spaceWakeBudget", ws::SPACE_BUDGET as f64),
    ];
    format!("{{{}}}", rows.iter().map(|(k, v)| format!("\"{k}\":{}", js_num(*v))).collect::<Vec<_>>().join(","))
}

pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "deliveryNumbers" => {
            only(o, &["q"], "deliveryNumbers")?;
            numbers()
        }
        "stallGrace" => {
            only(o, &["q", "waiting", "held", "giveUp", "now"], "stallGrace")?;
            let waiting = texts(o, "waiting")?;
            let now = num(o, "now")?;
            let mut held: Vec<(String, f64)> = o
                .get("held")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("held"))?
                .iter()
                .map(|p| match p.as_array().map(Vec::as_slice) {
                    Some([Value::String(peer), since]) => since.as_f64().map(|s| (peer.clone(), s)).ok_or_else(|| bad("held")),
                    _ => Err(bad("held")),
                })
                .collect::<Result<_, _>>()?;
            // A peer that waits no more starts its grace afresh next time.
            held.retain(|(p, _)| waiting.contains(p));
            for p in &waiting {
                if !held.iter().any(|(h, _)| h == p) {
                    held.push((p.clone(), now));
                }
            }
            let mut give_up = vec![];
            for p in texts(o, "giveUp")? {
                let since = held.iter().find(|(h, _)| *h == p).map_or(now, |(_, s)| *s);
                if now - since < stall::GIVE_UP_SESSION_GRACE_MS {
                    continue;
                }
                // What is parked for it after this give-up gets the grace again.
                held.retain(|(h, _)| *h != p);
                give_up.push(p);
            }
            let h: Vec<String> = held.iter().map(|(p, s)| format!("[{},{}]", js_str(p), js_num(*s))).collect();
            format!("{{\"held\":[{}],\"giveUp\":{}}}", h.join(","), list(&give_up))
        }
        "giveUpMarks" => {
            only(o, &["q", "receipt", "ackId", "queue", "item", "circle"], "giveUpMarks")?;
            let mut marks = vec![text(o, "receipt")?];
            let mut add = |m: String| {
                if !marks.contains(&m) {
                    marks.push(m);
                }
            };
            if let Some(Value::String(a)) = o.get("ackId") {
                if !a.is_empty() {
                    add(a.clone());
                }
            }
            if flag(o, "queue")? && flag(o, "item")? {
                match o.get("circle") {
                    // The circle entry's mark is asked for only now.
                    None => return Ok(Some("{\"need\":\"circle\"}".to_string())),
                    Some(Value::String(c)) => add(c.clone()),
                    // Its marks could not be read: the slot id stands.
                    Some(Value::Null) => {}
                    Some(_) => return Err(bad("circle")),
                }
            }
            format!("{{\"marks\":{}}}", list(&marks))
        }
        "bookNeed" => {
            only(o, &["q", "how"], "bookNeed")?;
            js_str(match text(o, "how")?.as_str() {
                "anchor-fanout" => "calls",
                "person-devices" => "devices",
                _ => "none",
            })
        }
        _ => return Ok(None),
    }))
}
