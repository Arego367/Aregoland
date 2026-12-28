//! The contact line's delivery memory, card 0's part `delivery` (4454ah,
//! start module; card 0 0.134.8): `transport::delivery::contact` handed to
//! the web's `contact-delivery.ts`. Every action is `c…`; the page's memory
//! (throttles, packet marks, open asks) lives in the part, the history, the
//! cursor and the issued receipts in the store. The ask's promise and timer
//! stay the platform's. Every answer is JSON text.
//!
//! 5987g, the ask's rules that were still the web's (`contact-delivery.ts`,
//! `delivery-ask.ts`), as questions without state:
//! * `askNames` — the ask's numbers (its deadline, its most items, the repeat
//!   and the delta batch), for the timers the platform arms;
//! * `askCandidate` — whether a source's entry is one at all (a kind, a text id);
//! * `askEnough` — whether the candidates so far fill one ask (the later
//!   sources are not opened);
//! * `askRoute` — whether a room is asked: a pair room only; an open ask of
//!   the room answers instead; the peer must understand the ask — known now,
//!   or after its introduction is awaited;
//! * `askPeer` — the peer of a pair room, for the probe;
//! * `askPidMatch` — whether an answer or a settle belongs to the open ask;
//! * `askNotSent` — an outcome that gives its ids back to be asked again;
//! * `askClear` — the order an answer clears in: the messages, then the
//!   packets, an empty side not at all; and how many it had.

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

/// JavaScript's truthiness of a value the web holds.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn texts(o: &O, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k).and_then(Value::as_array).ok_or_else(|| bad(k))?.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k))).collect()
}

/// 5987g: a question of the ask's rules, or `None`.
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "askNames" => {
            only(o, &["q"], what)?;
            format!(
                "{{\"timeoutMs\":{},\"maxItems\":{},\"repeatMs\":{},\"batchMax\":{}}}",
                js_num(c::ASK_TIMEOUT_MS as f64),
                c::ASK_MAX_ITEMS,
                js_num(c::ASK_REPEAT_MS as f64),
                c::DELIVERY_BATCH_MAX
            )
        }
        "askCandidate" => {
            only(o, &["q", "kind", "id"], what)?;
            let id = matches!(o.get("id"), Some(Value::String(s)) if !s.is_empty());
            (truthy(o.get("kind")) && id).to_string()
        }
        "askEnough" => {
            only(o, &["q", "candidates"], what)?;
            let list = o.get("candidates").and_then(Value::as_array).ok_or_else(|| bad("candidates"))?;
            let mut cands = Vec::with_capacity(list.len());
            let mut recent = std::collections::HashSet::new();
            for v in list {
                let Some(m) = v.as_object() else { return Err(bad("candidates")) };
                let Some(id) = m.get("id").and_then(Value::as_str) else { continue };
                if matches!(m.get("recent"), Some(Value::Bool(true))) {
                    recent.insert(id.to_string());
                }
                cands.push(crate::transport::delivery::rule::AskCandidate { kind: m.get("kind").and_then(Value::as_str).map(str::to_string), id: id.to_string() });
            }
            let enough = cands.len() >= c::ASK_MAX_ITEMS && crate::transport::delivery::rule::collect_ask_items(&cands, &|id| recent.contains(id)).len() >= c::ASK_MAX_ITEMS;
            enough.to_string()
        }
        "askRoute" => {
            only(o, &["q", "room", "open", "supports", "canAwait", "awaited"], what)?;
            let room = text(o, "room")?;
            let flag = |k: &str| matches!(o.get(k), Some(Value::Bool(true)));
            let route = if !room.contains(':') {
                "none"
            } else if flag("open") {
                "open"
            } else if flag("supports") {
                "ask"
            } else if !flag("canAwait") {
                "none"
            } else {
                match o.get("awaited") {
                    None | Some(Value::Null) => "await",
                    Some(Value::Bool(true)) => "ask",
                    Some(_) => "none",
                }
            };
            js_str(route)
        }
        "askPeer" => {
            only(o, &["q", "room", "me"], what)?;
            let room = text(o, "room")?;
            let me = o.get("me").and_then(Value::as_str);
            room.split(':').find(|p| Some(*p) != me).map_or_else(|| "null".to_string(), js_str)
        }
        "askPidMatch" => {
            only(o, &["q", "open", "pid"], what)?;
            let ok = match (o.get("open"), o.get("pid")) {
                (Some(Value::String(a)), Some(Value::String(b))) => !a.is_empty() && a == b,
                _ => false,
            };
            ok.to_string()
        }
        "askNotSent" => {
            only(o, &["q", "answered", "why"], what)?;
            (!truthy(o.get("answered")) && matches!(o.get("why"), Some(Value::String(w)) if w == "not-sent")).to_string()
        }
        "askClear" => {
            only(o, &["q", "messageIds", "packetIds"], what)?;
            let (m, p) = (texts(o, "messageIds")?, texts(o, "packetIds")?);
            let mut steps = Vec::new();
            if !m.is_empty() {
                steps.push(format!("[\"messages\",{}]", ids_text(&m)));
            }
            if !p.is_empty() {
                steps.push(format!("[\"packets\",{}]", ids_text(&p)));
            }
            format!("{{\"steps\":[{}],\"have\":{}}}", steps.join(","), m.len() + p.len())
        }
        _ => return Ok(None),
    }))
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
            only(o, &["op", "room", "ids", "dropped", "now"], what)?;
            let ids: Vec<String> = o.get("ids").and_then(Value::as_array).ok_or_else(|| bad("ids"))?.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
            let dropped = matches!(o.get("dropped"), Some(Value::Bool(true)));
            m.record_issued(store, &text(o, "room")?, &ids, dropped, now(o)?);
            "null".into()
        }
        // 7097: does this room hold a packet turned away for good — and is one of these ids such a one?
        "cAnyDropped" => {
            only(o, &["op", "room", "now"], what)?;
            (!m.dropped(store, &text(o, "room")?, now(o)?).is_empty()).to_string()
        }
        "cDropped" => {
            only(o, &["op", "room", "ids", "now"], what)?;
            let ids: Vec<String> = o.get("ids").and_then(Value::as_array).ok_or_else(|| bad("ids"))?.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
            m.was_dropped(store, &text(o, "room")?, &ids, now(o)?).to_string()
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
            only(o, &["op", "room", "pid", "have", "now"], what)?;
            let pid = match o.get("pid") {
                Some(Value::String(p)) => p.clone(),
                _ => return Ok(Some("null".into())),
            };
            match m.apply_answer(&text(o, "room")?, &pid, &json_of(o.get("have")), now(o)?) {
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
