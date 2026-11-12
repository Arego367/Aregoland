//! The delivery table's face, card 0's part `delivery` (4454e, start module;
//! card 0 0.134.8). The rows and every decision taken from them are
//! `transport::delivery::rule`'s (0.134.2); this hands them to the web's
//! `delivery-pipeline.ts`:
//!
//! * `rules` — every row in the web's shape (`DELIVERY_RULES` without its
//!   `why` sentences: those are the documentation of a decision, and stay
//!   beside the rows on the web), in the table's order;
//! * the decisions: `clearedBy`, `receiptIdToward`, `waitsForReceipt`,
//!   `knownKind`, `travellingKind`, `triesUntilFor`, `heldTriesUntil`,
//!   `tryingEndedFor`, `quietAfterFor`, `tryingEnded`, `longestDeadlineMs`,
//!   `missingTriesUntil`, `wakeFor`, `wakeChannels`.
//!
//! **Rules of another card come with the question** (0.134.3): what a
//! contact's shared absence holds a deadline to is card 4's answer (`hold`);
//! asked without it, `heldTriesUntil` answers `{"needsHold":true}` exactly
//! when the row would consult it.
//! Every answer is JSON text; numbers that are not finite travel as names.

use serde_json::Value;

use crate::doors::DeliveryKind;
use crate::js::js_str;
use crate::transport::delivery::rule::{
    cleared_by_for, held_tries_until, known_kind, longest_deadline_ms, missing_tries_until, quiet_after_for, receipt_id_toward,
    row_json, travelling_kind, tries_until_for, trying_ended, waits_for_receipt, wake_channels, wake_for, WakeInstruction,
};
use crate::transport::Millis;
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

fn kind(o: &O) -> Result<DeliveryKind, CoreError> {
    o.get("kind").and_then(Value::as_str).and_then(DeliveryKind::from_wire).ok_or_else(|| bad("kind not in DELIVERY_RULES"))
}

fn flag(o: &O, k: &str) -> Result<bool, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        _ => Err(bad(k)),
    }
}

/// A JavaScript number that may be absent: `null` or missing is `None`; JSON
/// has no Infinity or NaN, so those travel as their names.
fn opt_num(o: &O, k: &str) -> Result<Option<f64>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => n.as_f64().map(Some).ok_or_else(|| bad(k)),
        Some(Value::String(t)) if t == "Infinity" => Ok(Some(f64::INFINITY)),
        Some(Value::String(t)) if t == "-Infinity" => Ok(Some(f64::NEG_INFINITY)),
        Some(Value::String(t)) if t == "NaN" => Ok(Some(f64::NAN)),
        _ => Err(bad(k)),
    }
}

fn num(o: &O, k: &str) -> Result<f64, CoreError> {
    opt_num(o, k)?.ok_or_else(|| bad(k))
}

/// A number for the answer, its non-finite values by name (as `deliveryNum` sends them).
fn num_text(n: f64) -> String {
    if n.is_nan() {
        "\"NaN\"".into()
    } else if n.is_infinite() {
        if n > 0.0 { "\"Infinity\"".into() } else { "\"-Infinity\"".into() }
    } else {
        crate::js::js_num(n)
    }
}

fn opt_num_text(n: Option<f64>) -> String {
    n.map_or_else(|| "null".to_string(), num_text)
}

fn opt_str_text(s: Option<&str>) -> String {
    s.map_or_else(|| "null".to_string(), js_str)
}

fn wake_text(w: Option<WakeInstruction>) -> String {
    match w {
        None => "null".into(),
        Some(WakeInstruction::Wakeup(k)) => format!("{{\"via\":\"wakeup\",\"kind\":{}}}", js_str(k)),
        Some(WakeInstruction::CallPush) => "{\"via\":\"call-push\"}".into(),
        Some(WakeInstruction::CallPushWakeup(k)) => format!("{{\"via\":\"call-push+wakeup\",\"kind\":{}}}", js_str(k)),
    }
}

/// A question of the table, or `None` when it is not one of its.
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "rules" => {
            only(o, &["q"], "rules")?;
            let rows: Vec<String> = DeliveryKind::ALL.iter().map(|k| format!("{}:{}", js_str(k.as_str()), row_json(*k))).collect();
            format!("{{{}}}", rows.join(","))
        }
        "clearedBy" => {
            only(o, &["q", "kind", "acknowledges"], "clearedBy")?;
            opt_str_text(cleared_by_for(kind(o)?, flag(o, "acknowledges")?).map(|c| c.as_str()))
        }
        "receiptIdToward" => {
            only(o, &["q", "kind", "ackId", "acknowledges"], "receiptIdToward")?;
            let ack = match o.get("ackId") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s.as_str()),
                _ => return Err(bad("ackId")),
            };
            opt_str_text(receipt_id_toward(kind(o)?, ack, flag(o, "acknowledges")?).as_deref())
        }
        "waitsForReceipt" => {
            only(o, &["q", "kind"], "waitsForReceipt")?;
            waits_for_receipt(kind(o)?).to_string()
        }
        "knownKind" => {
            only(o, &["q", "name"], "knownKind")?;
            opt_str_text(known_kind(o.get("name").and_then(Value::as_str)).map(|k| k.as_str()))
        }
        "travellingKind" => {
            only(o, &["q", "name", "acknowledges"], "travellingKind")?;
            opt_str_text(travelling_kind(o.get("name").and_then(Value::as_str), flag(o, "acknowledges")?).map(|k| k.as_str()))
        }
        "triesUntilFor" => {
            only(o, &["q", "kind", "from"], "triesUntilFor")?;
            opt_num_text(tries_until_for(kind(o)?, num(o, "from")? as Millis).map(|t| t as f64))
        }
        // The held end: the row's (absence holds it, the cap ends the hold); what
        // the contact's absence holds it to comes along (`hold`, card 4's answer).
        "heldTriesUntil" | "tryingEndedFor" => {
            let ended = what == "tryingEndedFor";
            let members: &[&str] = if ended { &["q", "kind", "target", "triesUntil", "attempts", "hold", "now"] } else { &["q", "kind", "target", "triesUntil", "attempts", "hold"] };
            only(o, members, what)?;
            let k = match o.get("kind") {
                None | Some(Value::Null) => None,
                Some(_) => Some(kind(o)?),
            };
            let target = o.get("target").and_then(Value::as_str).unwrap_or("");
            let attempts = opt_num(o, "attempts")?.unwrap_or(0.0);
            let attempts = if attempts > 0.0 { attempts as u64 } else { 0 };
            // Without `hold` the face says when the row would ask for it — the
            // platform reads the absences only then (they cost a roster index).
            let given = o.contains_key("hold");
            let hold = opt_num(o, "hold")?;
            let asked = std::cell::Cell::new(false);
            let held = held_tries_until(k, target, opt_num(o, "triesUntil")?, attempts, &|_, _| {
                asked.set(true);
                hold
            });
            if asked.get() && !given {
                "{\"needsHold\":true}".to_string()
            } else if ended {
                trying_ended(held, num(o, "now")? as Millis).to_string()
            } else {
                opt_num_text(held)
            }
        }
        "quietAfterFor" => {
            only(o, &["q", "kind"], "quietAfterFor")?;
            opt_num_text(quiet_after_for(kind(o)?).map(f64::from))
        }
        "tryingEnded" => {
            only(o, &["q", "triesUntil", "now"], "tryingEnded")?;
            trying_ended(opt_num(o, "triesUntil")?, num(o, "now")? as Millis).to_string()
        }
        "longestDeadlineMs" => {
            only(o, &["q"], "longestDeadlineMs")?;
            num_text(longest_deadline_ms() as f64)
        }
        "missingTriesUntil" => {
            only(o, &["q", "kind", "triesUntil", "now"], "missingTriesUntil")?;
            opt_num_text(missing_tries_until(kind(o)?, opt_num(o, "triesUntil")?, num(o, "now")? as Millis).map(|t| t as f64))
        }
        "wakeFor" => {
            only(o, &["q", "kind", "revoke"], "wakeFor")?;
            wake_text(wake_for(kind(o)?, flag(o, "revoke")?))
        }
        "wakeChannels" => {
            only(o, &["q", "kind", "revoke"], "wakeChannels")?;
            let c = wake_channels(kind(o)?, flag(o, "revoke")?);
            format!("{{\"callPush\":{},\"wakeup\":{}}}", c.call_push, opt_str_text(c.wakeup))
        }
        _ => return Ok(None),
    }))
}
