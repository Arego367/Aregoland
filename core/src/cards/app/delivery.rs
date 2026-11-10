//! The delivery store's face, card 0's part `delivery` (4454d, start module;
//! card 0 0.134.8). The rules live in `crate::transport::delivery` (0.134.2);
//! this part hands them to the web:
//!
//! * **the sending-state fold** (TS `sending-state.ts`, `state::fold`): the
//!   ONE sign a sent thing carries — in delivery · delivered · not delivered ·
//!   none — and when it changes next;
//! * **the resend spacing** (TS `resend-spacing.ts`, `resend::ResendSpacing`):
//!   15 s doubling per unacknowledged run up to 5 min, and the door's records
//!   of when it last sent an entry — in memory, one set per page, as the web's
//!   module maps were: a restart may knock once more, never once less.
//!
//! **Rules of another card come with the question** (0.134.3): whether two
//! devices belong to one person is card 4's (`samePerson`); the fold takes
//! the pairs for which it holds as `same`.
//!
//! Every question answers JSON TEXT as `JSON.stringify` writes it. The
//! spacing records are actions that change no screen: they do not announce a
//! change of card 0 (a send would otherwise wake every listener of the card).

use serde_json::Value;

use crate::doors::DeliveryKind;
use crate::js::{js_num, js_str};
use crate::transport::delivery::resend::{resend_spacing_ms, ResendSpacing, RESEND_SPACING_MAX_MS, RESEND_THROTTLE_MS};
use crate::transport::delivery::state::{fold, FoldInput, SendingOrder};
use crate::transport::Millis;
use crate::viewmodel::{Context, CoreError};

/// The part's state: the door's send records of this page.
#[derive(Debug, Default)]
pub struct Delivery {
    pub spacing: ResendSpacing,
}

type Obj = serde_json::Map<String, Value>;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn only(o: &Obj, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn obj(v: &Value) -> Result<&Obj, CoreError> {
    v.as_object().ok_or_else(|| bad("not an object"))
}

fn num(o: &Obj, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).ok_or_else(|| bad(k))
}

/// A JavaScript number: JSON has no Infinity or NaN, so those travel as their names.
fn js_number(o: &Obj, k: &str) -> Result<f64, CoreError> {
    match o.get(k) {
        Some(Value::Number(n)) => n.as_f64().ok_or_else(|| bad(k)),
        Some(Value::String(t)) if t == "Infinity" => Ok(f64::INFINITY),
        Some(Value::String(t)) if t == "-Infinity" => Ok(f64::NEG_INFINITY),
        Some(Value::String(t)) if t == "NaN" => Ok(f64::NAN),
        _ => Err(bad(k)),
    }
}

fn text(o: &Obj, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn opt_text(o: &Obj, k: &str) -> Result<Option<String>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) => Ok(Some(t.clone())),
        _ => Err(bad(k)),
    }
}

fn kind(o: &Obj) -> Result<DeliveryKind, CoreError> {
    let k = text(o, "kind")?;
    DeliveryKind::from_wire(&k).ok_or_else(|| bad("kind not in DELIVERY_RULES"))
}

fn texts(o: &Obj, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k)))
        .collect()
}

/// `[[key, value], …]` — an object's members in the order JavaScript lists them.
fn pairs(o: &Obj, k: &str) -> Result<Vec<(String, String)>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(vec![]),
        Some(Value::Array(a)) => a
            .iter()
            .map(|p| match p.as_array().map(Vec::as_slice) {
                Some([Value::String(a), Value::String(b)]) => Ok((a.clone(), b.clone())),
                _ => Err(bad(k)),
            })
            .collect(),
        _ => Err(bad(k)),
    }
}

impl Delivery {
    /// A question: `{"q": "fold" | "spacingMs" | "dueIn", …}`.
    pub fn query(&self, _cx: &Context, q: &Value) -> Result<Value, CoreError> {
        let o = obj(q)?;
        let what = text(o, "q")?;
        Ok(Value::String(match what.as_str() {
            "fold" => {
                only(o, &["q", "recipients", "parked", "reached", "ended", "done", "orders", "same", "now"], "fold")?;
                let recipients = texts(o, "recipients")?;
                let (parked, reached, ended) = (pairs(o, "parked")?, pairs(o, "reached")?, pairs(o, "ended")?);
                let same = pairs(o, "same")?;
                let orders = o
                    .get("orders")
                    .and_then(Value::as_array)
                    .ok_or_else(|| bad("orders"))?
                    .iter()
                    .map(|v| {
                        let r = obj(v)?;
                        only(r, &["target", "triesUntil"], "an order")?;
                        let tries_until = match r.get("triesUntil") {
                            None | Some(Value::Null) => None,
                            Some(_) => Some(js_number(r, "triesUntil")?),
                        };
                        Ok(SendingOrder { target: text(r, "target")?, tries_until })
                    })
                    .collect::<Result<Vec<_>, CoreError>>()?;
                let done = match o.get("done") {
                    None | Some(Value::Null) => false,
                    Some(Value::Bool(b)) => *b,
                    _ => return Err(bad("done")),
                };
                let is_same = |a: &str, b: &str| same.iter().any(|(x, y)| x == a && y == b);
                let f = fold(&FoldInput {
                    recipients: &recipients,
                    parked: &parked,
                    reached: &reached,
                    ended: &ended,
                    done,
                    orders: &orders,
                    same_person: &is_same,
                    now: num(o, "now")? as Millis,
                });
                format!(
                    "{{\"state\":{},\"nextChangeAt\":{}}}",
                    f.state.map_or_else(|| "null".to_string(), |s| js_str(s.as_str())),
                    f.next_change_at.map_or_else(|| "null".to_string(), js_num)
                )
            }
            "spacingMs" => {
                only(o, &["q", "unacked"], "spacingMs")?;
                js_num(resend_spacing_ms(js_number(o, "unacked")?) as f64)
            }
            "dueIn" => {
                only(o, &["q", "kind", "room", "receipt", "unacked", "now"], "dueIn")?;
                let ms = self.spacing.due_in_ms(kind(o)?, &text(o, "room")?, opt_text(o, "receipt")?.as_deref(), js_number(o, "unacked")?, num(o, "now")? as Millis);
                js_num(ms as f64)
            }
            "names" => {
                only(o, &["q"], "names")?;
                format!("{{\"throttleMs\":{RESEND_THROTTLE_MS},\"spacingMaxMs\":{RESEND_SPACING_MAX_MS}}}")
            }
            _ => return Err(bad("unknown question")),
        }))
    }

    /// An action on the send records: `{"op": "noteSend" | "notDue" | "forgetFresh", …}`.
    pub fn act(&mut self, _cx: &Context, a: &Value) -> Result<Value, CoreError> {
        let o = obj(a)?;
        let op = text(o, "op")?;
        Ok(Value::String(match op.as_str() {
            "noteSend" => {
                only(o, &["op", "kind", "room", "receipt", "startedAt", "unacked", "now"], "noteSend")?;
                let (started, unacked, now) = (num(o, "startedAt")? as Millis, js_number(o, "unacked")?, num(o, "now")? as Millis);
                let receipt = opt_text(o, "receipt")?;
                if receipt.as_deref().is_none_or(str::is_empty) {
                    // No receipt, no record — and no listener hears of it.
                    "null".to_string()
                } else {
                    self.spacing.note_send_js(kind(o)?, &text(o, "room")?, receipt.as_deref(), started, unacked);
                    // When the entry may go again — the listeners' `dueInMs`.
                    js_num((started + resend_spacing_ms(unacked) - now).max(0) as f64)
                }
            }
            "notDue" => {
                only(o, &["op", "kind", "room", "receipt", "unacked", "now"], "notDue")?;
                let nd = self.spacing.not_due_js(kind(o)?, &text(o, "room")?, opt_text(o, "receipt")?.as_deref(), js_number(o, "unacked")?, num(o, "now")? as Millis);
                nd.to_string()
            }
            "forgetFresh" => {
                only(o, &["op", "room", "now"], "forgetFresh")?;
                self.spacing.forget_fresh(&text(o, "room")?, num(o, "now")? as Millis);
                "null".to_string()
            }
            _ => return Err(bad("unknown action")),
        }))
    }
}
