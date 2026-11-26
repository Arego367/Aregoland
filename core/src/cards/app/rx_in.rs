//! The live line's inbound receipts (4931f), moved into the core from
//! `src/app/lib/p2p-manager.ts` (the `msg_ack`, `pkt_ack`,
//! `delivery_have_request` and `delivery_have` branches, `takeReceipts`,
//! `armDeliveryAck`, `awaitDeliverySpread`; 448ag/802/1758/1816/1818).
//! Asked as card App part `rxin`:
//!
//! * **a `msg_ack`** (`msgAck`, 1818): two shapes — the bare list of ids an
//!   older receiver sends, and `{ids, spreads}`; only a `spreads` of exactly
//!   `true` says „and from here it goes to my own devices", anything else
//!   (and the bare list) says no; no list, no receipt;
//! * **a `pkt_ack`** (`pktAck`, 802): a non-empty list of ids;
//! * **the ask before a resend** (`haveRequest`, 1816): taken only when its
//!   inner `_t` is the envelope's, its `pid` a text of at most 64 units and
//!   the line a pair room; its items go to the delivery part's reader;
//! * **the answer to my ask** (`have`): only with the inner `_t` of an
//!   answer; its `pid` and `have` go on as they came;
//! * **which receipt settles what** (`key`, 1758): one target, one send, one
//!   alarm — the key is the line's room and the id (`room|id`), the same for
//!   the alarm, the spread waiter and the receipt;
//! * **the spread waiter** (`spreadFirst`, 1818): the first waiter on a key
//!   wins, a second gets its „no" at once.
//!
//! The timers, the waiters' promises, the delivery probe and the callbacks
//! stay on the web. Answers that carry the frame's values cross as JSON
//! texts with JavaScript's bytes.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("rxin: {why}"))
}

fn parse(text: Option<&Jv>) -> Option<Jv> {
    match text {
        Some(Jv::Str(u)) => Jv::parse(&lossy(u)),
        _ => None,
    }
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"rxin": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "inbound receipt question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let text = || parse(a.get("text"));
    Ok(match q.as_str() {
        "msgAck" => {
            let Some(roh) = text() else { return Ok(Value::Null) };
            let (ids, spreads) = match &roh {
                Jv::Arr(_) => (Some(roh.clone()), false),
                other => (other.get("ids").cloned(), other.get("spreads").is_some_and(|s| matches!(s, Jv::Bool(true)))),
            };
            match ids {
                Some(ids @ Jv::Arr(_)) => json!({ "ids": ids.text(), "spreads": spreads }),
                _ => Value::Null,
            }
        }
        "pktAck" => match text() {
            Some(Jv::Arr(l)) if !l.is_empty() => Value::String(Jv::Arr(l).text()),
            _ => Value::Null,
        },
        "haveRequest" => {
            let Some(p) = text() else { return Ok(Value::Null) };
            let pid = match p.get("pid") {
                Some(Jv::Str(u)) if u.len() <= 64 => Some(u.clone()),
                _ => None,
            };
            let room = match a.get("room") {
                Some(Jv::Str(u)) => u.contains(&(b':' as u16)),
                _ => false,
            };
            match pid {
                Some(pid) if !pid.is_empty() && room && p.get("_t").is_some_and(|t| t.is_str("delivery_have_request")) => {
                    json!({ "pid": Jv::Str(pid).text(), "items": p.get("items").map(Jv::text) })
                }
                _ => Value::Null,
            }
        }
        "have" => {
            let Some(p) = text() else { return Ok(Value::Null) };
            if !p.get("_t").is_some_and(|t| t.is_str("delivery_have")) {
                return Ok(Value::Null);
            }
            json!({ "pid": p.get("pid").map(Jv::text), "have": p.get("have").map(Jv::text) })
        }
        "key" => {
            let room = crate::cards::app::gossip::to_str(a.get("room"));
            let id = crate::cards::app::gossip::to_str(a.get("id"));
            let mut k = room;
            k.push(b'|' as u16);
            k.extend(id);
            Value::String(Jv::Str(k).text())
        }
        "spreadFirst" => json!(!a.get("waiting").is_some_and(Jv::truthy)),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
