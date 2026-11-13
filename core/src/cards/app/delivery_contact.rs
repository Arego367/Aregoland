//! The contact line's delivery memory, card 0's part `delivery` (4454ah,
//! start module; card 0 0.134.8): `transport::delivery::contact` handed to
//! the web's `contact-delivery.ts`. Every action is `c…`; the page's memory
//! (throttles, packet marks, open asks) lives in the part, the history, the
//! cursor and the issued receipts in the store. The ask's promise and timer
//! stay the platform's. Every answer is JSON text.

use serde_json::Value;

use crate::js::{js_num, js_str};
use crate::store::Store;
use crate::transport::delivery::contact::{self as c, ContactMemory, HaveItem};
use crate::transport::delivery::json::{js, Json};
use crate::transport::delivery::resend::ResendSpacing;
use crate::transport::delivery::rule::longest_deadline_ms;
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

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn now(o: &O) -> Result<Millis, CoreError> {
    o.get("now").and_then(Value::as_f64).map(|n| n as Millis).ok_or_else(|| bad("now"))
}

fn number(o: &O, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).ok_or_else(|| bad(k))
}

/// The value as the core's ordered JSON (a list's or an object's members as handed in).
fn json_of(v: Option<&Value>) -> Json {
    v.and_then(|v| js::parse(&v.to_string())).unwrap_or(Json::Null)
}

fn items_text(items: &[HaveItem]) -> String {
    format!("[{}]", items.iter().map(|(k, id)| format!("{{\"k\":{},\"id\":{}}}", js_str(k), js_str(id))).collect::<Vec<_>>().join(","))
}

fn ids_text(ids: &[String]) -> String {
    format!("[{}]", ids.iter().map(|i| js_str(i)).collect::<Vec<_>>().join(","))
}

fn opt_num(n: Option<f64>) -> String {
    n.map_or_else(|| "null".to_string(), js_num)
}

/// An action of the contact memory, or `None` when it is not one of its.
pub fn act(m: &mut ContactMemory, spacing: &mut ResendSpacing, store: &dyn Store, what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "cRecord" => {
            only(o, &["op", "room", "kind", "key", "now"], what)?;
            js_num(c::record_send(store, &text(o, "room")?, &text(o, "kind")?, &text(o, "key")?, now(o)?))
        }
        "cForget" => {
            only(o, &["op", "room", "kind", "key"], what)?;
            c::forget_send(store, &text(o, "room")?, &text(o, "kind")?, &text(o, "key")?);
            "null".into()
        }
        "cClear" => {
            only(o, &["op", "room"], what)?;
            c::clear_history(store, &text(o, "room")?);
            "null".into()
        }
        "cPeerSeq" => {
            only(o, &["op", "room"], what)?;
            opt_num(c::peer_seq(store, &text(o, "room")?))
        }
        "cSavePeer" => {
            only(o, &["op", "room", "seq"], what)?;
            c::save_peer_seq(store, &text(o, "room")?, number(o, "seq")?);
            "null".into()
        }
        "cDelta" => {
            only(o, &["op", "room", "since", "now"], what)?;
            let since = match o.get("since") {
                None | Some(Value::Null) => None,
                Some(_) => Some(number(o, "since")?),
            };
            let (entries, max_seq, capped) = c::delta(store, &text(o, "room")?, since, now(o)?, longest_deadline_ms());
            format!("{{\"entries\":{},\"maxSeq\":{},\"capped\":{capped}}}", js::stringify(&Json::Arr(entries)), js_num(max_seq))
        }
        "cAskState" => {
            only(o, &["op", "room", "now"], what)?;
            m.should_request_state(&text(o, "room")?, now(o)?).to_string()
        }
        "cAnswerState" => {
            only(o, &["op", "room", "now"], what)?;
            m.should_answer_state(&text(o, "room")?, now(o)?).to_string()
        }
        "cAnswerHaveOk" => {
            only(o, &["op", "room", "now"], what)?;
            m.should_answer_have(&text(o, "room")?, now(o)?).to_string()
        }
        "cMark" => {
            only(o, &["op", "key", "unacked", "now"], what)?;
            m.mark_packet(&text(o, "key")?, number(o, "unacked")?, now(o)?);
            "null".into()
        }
        "cUnmark" => {
            only(o, &["op", "key"], what)?;
            m.unmark_packet(&text(o, "key")?);
            "null".into()
        }
        // The line of this room closed: the fresh packet marks go, and the door's fresh records.
        "cClosed" => {
            only(o, &["op", "room", "now"], what)?;
            let (room, at) = (text(o, "room")?, now(o)?);
            m.forget_fresh_packets(&room, at);
            spacing.forget_fresh(&room, at);
            "null".into()
        }
        "cRecent" => {
            only(o, &["op", "key", "unacked", "now"], what)?;
            m.was_recently_sent(&text(o, "key")?, number(o, "unacked")?, now(o)?).to_string()
        }
        "cDueIn" => {
            only(o, &["op", "key", "unacked", "now"], what)?;
            js_num(m.packet_due_in(&text(o, "key")?, number(o, "unacked")?, now(o)?) as f64)
        }
        "cIssued" => {
            only(o, &["op", "room", "ids", "now"], what)?;
            let ids: Vec<String> = o.get("ids").and_then(Value::as_array).ok_or_else(|| bad("ids"))?.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
            m.record_issued(store, &text(o, "room")?, &ids, now(o)?);
            "null".into()
        }
        "cHasIssued" => {
            only(o, &["op", "room", "id", "now"], what)?;
            m.has_issued(store, &text(o, "room")?, &text(o, "id")?, now(o)?).to_string()
        }
        "cParse" => {
            only(o, &["op", "raw"], what)?;
            items_text(&c::parse_have(&json_of(o.get("raw"))))
        }
        "cAnswerHave" => {
            only(o, &["op", "room", "items", "now"], what)?;
            let items = c::parse_have(&json_of(o.get("items")));
            ids_text(&m.answer_have(store, &text(o, "room")?, &items, now(o)?))
        }
        "cOpen" => {
            only(o, &["op", "room"], what)?;
            m.open_ask(&text(o, "room")?).map_or_else(|| "null".to_string(), js_str)
        }
        "cAsked" => {
            only(o, &["op", "room", "id", "now"], what)?;
            m.was_asked_recently(&text(o, "room")?, &text(o, "id")?, now(o)?).to_string()
        }
        // The pid is the platform's draw; an open ask of the room answers instead.
        "cBegin" => {
            only(o, &["op", "room", "items", "pid", "now"], what)?;
            let items = c::parse_have(&json_of(o.get("items")));
            let (pid, fresh, asked) = m.begin_ask(&text(o, "room")?, &items, &text(o, "pid")?, now(o)?);
            format!("{{\"pid\":{},\"fresh\":{fresh},\"asked\":{asked}}}", js_str(&pid))
        }
        "cSettle" => {
            only(o, &["op", "room", "pid", "notSent"], what)?;
            let not_sent = matches!(o.get("notSent"), Some(Value::Bool(true)));
            m.settle_ask(&text(o, "room")?, &text(o, "pid")?, not_sent).to_string()
        }
        "cApply" => {
            only(o, &["op", "room", "pid", "have"], what)?;
            let pid = match o.get("pid") {
                Some(Value::String(p)) => p.clone(),
                _ => return Ok(Some("null".into())),
            };
            match m.apply_answer(&text(o, "room")?, &pid, &json_of(o.get("have"))) {
                None => "null".into(),
                Some(a) => format!(
                    "{{\"messageIds\":{},\"packetIds\":{},\"asked\":{},\"t0\":{}}}",
                    ids_text(&a.message_ids),
                    ids_text(&a.packet_ids),
                    a.asked,
                    js_num(a.t0 as f64)
                ),
            }
        }
        _ => return Ok(None),
    }))
}
