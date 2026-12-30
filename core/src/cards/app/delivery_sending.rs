//! What a surface reads about the state of its sendings, the states per
//! object — card 0's part `delivery` (4454g, start module; card 0 0.134.8):
//! the face of [`crate::transport::delivery::sending_read`] for `sending-read.ts`.
//!
//! Questions: `srState` (`kind` chat | invitation | withdrawal | task | answer
//! | circleObject | circleGroups, with what the platform gathered: ledger
//! records as their JSON text, orders, files, circle entries, `same` — the
//! ordered pairs of devices that are one person, card 4's answer — and
//! `now`), `srFits` (does an ended order of a task's line still fit the
//! members), `srBytesGone` (the bytes answer of a chat sending's ended files).
//! Every answer is JSON text.
//!
//! 5987h, the sending rules that were still the web's (`sending-ledger.ts`,
//! `sending-read.ts`, `sending-resend.ts`, `sending-sweep.ts`; adapter
//! `sending-rules.ts`), as questions without state:
//! * `sendingId`, `chatSendingIds` — a sending's ledger id (`ledger::*_sending`);
//! * `sweepPick` — the start sweep's shown records and the shown chat
//!   sendings not yet folded; `sweepReached` — those every parked person
//!   acknowledged (the fold without orders);
//! * `ordersNaming` — the order payloads that name an event, task or list;
//! * `recordDevices` — the devices records name (parked, reached, ended);
//! * `reparkShape` — a left chat message: mine, plain text, bytes wanted;
//! * `kreisWhatKey`, `kreisNamesKey`, `kreisLineNames` — a circle sending
//!   line's text key and the names it lists.

use serde_json::Value;

use crate::js::{js_num, js_str};
use crate::transport::delivery::json::{js, Json};
use crate::transport::delivery::ledger::Record;
use crate::transport::delivery::sending_read::{self as sr, CircleEntry, File, Order};
use crate::transport::delivery::undelivered as sr_rows;
use crate::transport::delivery::kreis_lines as kl;
use crate::transport::delivery::state::{Fold, SendingState};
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

fn opt_text(o: &O, k: &str) -> Result<Option<String>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        _ => Err(bad(k)),
    }
}

fn texts(o: &O, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k).and_then(Value::as_array).ok_or_else(|| bad(k))?.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k))).collect()
}

fn num(o: &O, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).ok_or_else(|| bad(k))
}

/// A deadline as the web holds it: a number, `Infinity` by name, or none.
fn deadline(o: &O, k: &str) -> Result<Option<f64>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => Ok(n.as_f64()),
        Some(Value::String(s)) if s == "Infinity" => Ok(Some(f64::INFINITY)),
        Some(Value::String(s)) if s == "-Infinity" => Ok(Some(f64::NEG_INFINITY)),
        Some(Value::String(s)) if s == "NaN" => Ok(Some(f64::NAN)),
        _ => Err(bad(k)),
    }
}

fn obj<'a>(v: &'a Value, what: &str) -> Result<&'a O, CoreError> {
    v.as_object().ok_or_else(|| bad(what))
}

fn record(o: &O, k: &str) -> Result<Option<Record>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) => Ok(Some(Record(js::parse(t).ok_or_else(|| bad(k))?))),
        _ => Err(bad(k)),
    }
}

fn records(o: &O, k: &str) -> Result<Vec<Record>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| v.as_str().and_then(js::parse).map(Record).ok_or_else(|| bad(k)))
        .collect()
}

fn orders(o: &O, k: &str) -> Result<Vec<Order>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| {
            let r = obj(v, "an order")?;
            only(r, &["target", "receipt", "triesUntil", "held", "kind", "eventId", "taskId", "listId"], "an order")?;
            Ok(Order {
                target: text(r, "target")?,
                receipt: opt_text(r, "receipt")?.unwrap_or_default(),
                tries_until: deadline(r, "triesUntil")?,
                held: deadline(r, "held")?,
                kind: opt_text(r, "kind")?,
                event: opt_text(r, "eventId")?,
                task: opt_text(r, "taskId")?,
                list: opt_text(r, "listId")?,
            })
        })
        .collect()
}

fn files(o: &O) -> Result<Vec<File>, CoreError> {
    o.get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| bad("files"))?
        .iter()
        .map(|v| {
            let r = obj(v, "a file")?;
            only(r, &["msgId", "target", "held", "ended"], "a file")?;
            Ok(File { msg: text(r, "msgId")?, target: opt_text(r, "target")?, held: deadline(r, "held")?, ended: r.get("ended").and_then(Value::as_bool).ok_or_else(|| bad("ended"))? })
        })
        .collect()
}

fn entries(o: &O) -> Result<Vec<CircleEntry>, CoreError> {
    o.get("circle")
        .and_then(Value::as_array)
        .ok_or_else(|| bad("circle"))?
        .iter()
        .map(|v| {
            let r = obj(v, "a circle entry")?;
            only(r, &["groupId", "key", "target", "triesUntil"], "a circle entry")?;
            Ok(CircleEntry { group: opt_text(r, "groupId")?, key: text(r, "key")?, target: text(r, "target")?, tries_until: deadline(r, "triesUntil")? })
        })
        .collect()
}

fn same_pairs(o: &O) -> Result<Vec<(String, String)>, CoreError> {
    o.get("same")
        .and_then(Value::as_array)
        .ok_or_else(|| bad("same"))?
        .iter()
        .map(|p| match p.as_array().map(Vec::as_slice) {
            Some([Value::String(a), Value::String(b)]) => Ok((a.clone(), b.clone())),
            _ => Err(bad("same")),
        })
        .collect()
}

/// 6290: `[[message, target], …]` — absent means none.
fn msg_pairs(o: &O, k: &str) -> Result<Vec<(String, String)>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(vec![]),
        Some(Value::Array(a)) => a
            .iter()
            .map(|p| match p.as_array().map(Vec::as_slice) {
                Some([Value::String(m), Value::String(t)]) => Ok((m.clone(), t.clone())),
                _ => Err(bad(k)),
            })
            .collect(),
        _ => Err(bad(k)),
    }
}

/// 6290: `[[message, time], …]` — absent means none.
fn msg_times(o: &O, k: &str) -> Result<Vec<(String, f64)>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(vec![]),
        Some(Value::Array(a)) => a
            .iter()
            .map(|p| match p.as_array().map(Vec::as_slice) {
                Some([Value::String(m), Value::Number(t)]) => t.as_f64().filter(|t| t.is_finite()).map(|t| (m.clone(), t)).ok_or_else(|| bad(k)),
                _ => Err(bad(k)),
            })
            .collect(),
        _ => Err(bad(k)),
    }
}

fn state_text(s: Option<SendingState>) -> String {
    s.map_or("null".to_string(), |s| format!("\"{}\"", s.as_str()))
}

fn next_text(n: Option<f64>) -> String {
    n.map_or("null".to_string(), js_num)
}

fn list(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| js_str(s)).collect::<Vec<_>>().join(","))
}

fn fold_text(f: &Fold) -> String {
    format!("{{\"state\":{},\"nextChangeAt\":{}}}", state_text(f.state), next_text(f.next_change_at))
}

/// The questions (`sr…`).
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "srFits" => {
            only(o, &["q", "object", "kind", "target", "members", "same"], "srFits")?;
            let same = same_pairs(o)?;
            let is_same = |a: &str, b: &str| same.iter().any(|(x, y)| x == a && y == b);
            let kind = o.get("kind").and_then(Value::as_str);
            sr::fits_members(&text(o, "object")?, kind, &text(o, "target")?, &texts(o, "members")?, &is_same).ok_or_else(|| bad("object"))?.to_string()
        }
        "srBytesGone" => {
            only(o, &["q", "have"], "srBytesGone")?;
            let have: Vec<bool> = o.get("have").and_then(Value::as_array).ok_or_else(|| bad("have"))?.iter().map(|b| b.as_bool().ok_or_else(|| bad("have"))).collect::<Result<_, _>>()?;
            sr::bytes_gone(&have).to_string()
        }
        "srState" => state(o)?,
        "srRows" => rows(o)?,
        "sa" => send_again(o)?,
        "sendingId" | "chatSendingIds" | "sweepPick" | "sweepReached" | "ordersNaming" | "recordDevices" | "reparkShape" | "kreisWhatKey" | "kreisNamesKey" | "kreisLineNames" => rules(what, o)?,
        _ => return Ok(None),
    }))
}

fn state(o: &O) -> Result<String, CoreError> {
    let kind = text(o, "kind")?;
    let members: &[&str] = match kind.as_str() {
        "chat" => &["q", "kind", "msgs", "records", "text", "files", "held", "sent", "same", "now"],
        "invitation" => &["q", "kind", "id", "invitees", "me", "record", "first", "removal", "calendar", "same", "now"],
        "withdrawal" => &["q", "kind", "object", "id", "record", "orders", "same", "now"],
        "task" => &["q", "kind", "object", "id", "members", "me", "task", "invite", "first", "status", "prefix", "removal", "same", "now"],
        "answer" => &["q", "kind", "id", "record", "calendar", "same", "now"],
        "circleObject" => &["q", "kind", "sending", "record", "circle", "same", "now"],
        "circleGroups" => &["q", "kind", "circle", "same", "now"],
        _ => return Err(bad("kind")),
    };
    only(o, members, "srState")?;
    let same = same_pairs(o)?;
    let is_same = |a: &str, b: &str| same.iter().any(|(x, y)| x == a && y == b);
    let now = num(o, "now")? as crate::transport::Millis;
    Ok(match kind.as_str() {
        "chat" => {
            let msgs = texts(o, "msgs")?;
            let recs = obj(o.get("records").ok_or_else(|| bad("records"))?, "records")?;
            let mut by: Vec<(String, Record)> = vec![];
            for (k, v) in recs {
                match v {
                    Value::Null => {}
                    Value::String(t) => by.push((k.clone(), Record(js::parse(t).ok_or_else(|| bad("records"))?))),
                    _ => return Err(bad("records")),
                }
            }
            let lookup = |m: &str| by.iter().find(|(k, _)| k == m).map(|(_, r)| Record(r.0.clone()));
            let c = sr::chat(&msgs, &lookup, &orders(o, "text")?, &files(o)?, &msg_pairs(o, "held")?, &msg_times(o, "sent")?, &is_same, now);
            let states: Vec<String> = c.states.iter().map(|(m, s)| format!("[{},\"{}\"]", js_str(m), s.as_str())).collect();
            let signs: Vec<String> = c
                .signs
                .iter()
                .map(|(m, s)| match s {
                    sr::ChatSign::Delivered { n, total } => format!("[{},{{\"kind\":\"{}\",\"n\":{},\"total\":{}}}]", js_str(m), s.kind(), n, total),
                    _ => format!("[{},{{\"kind\":\"{}\"}}]", js_str(m), s.kind()),
                })
                .collect();
            let check: Vec<String> = c.check.iter().map(|(m, f)| format!("[{},[{}]]", js_str(m), f.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(","))).collect();
            format!("{{\"states\":[{}],\"signs\":[{}],\"check\":[{}],\"nextChangeAt\":{}}}", states.join(","), signs.join(","), check.join(","), next_text(c.next_change_at))
        }
        "invitation" => {
            let (r, f, w) = (record(o, "record")?, record(o, "first")?, record(o, "removal")?);
            let i = sr::invitation(&text(o, "id")?, &texts(o, "invitees")?, &text(o, "me")?, r.as_ref(), f.as_ref(), w.as_ref(), &orders(o, "calendar")?, &is_same, now);
            format!(
                "{{\"state\":{},\"word\":\"{}\",\"endedInvitees\":{},\"endedRemoved\":{},\"nextChangeAt\":{}}}",
                state_text(i.state),
                i.word,
                list(&i.ended_invitees),
                list(&i.ended_removed),
                next_text(i.next_change_at)
            )
        }
        "withdrawal" => {
            let r = record(o, "record")?;
            let w = sr::withdrawal(&text(o, "object")?, &text(o, "id")?, r.as_ref(), &orders(o, "orders")?, &is_same, now).ok_or_else(|| bad("object"))?;
            format!("{{\"state\":{},\"endedTargets\":{},\"recipients\":{},\"nextChangeAt\":{}}}", state_text(w.state), list(&w.ended_targets), w.recipients, next_text(w.next_change_at))
        }
        "task" => {
            let (inv, first, rem) = (record(o, "invite")?, record(o, "first")?, record(o, "removal")?);
            let t = sr::task(
                &text(o, "object")?,
                &text(o, "id")?,
                &texts(o, "members")?,
                &text(o, "me")?,
                &orders(o, "task")?,
                inv.as_ref(),
                first.as_ref(),
                &records(o, "status")?,
                &text(o, "prefix")?,
                rem.as_ref(),
                &is_same,
                now,
            )
            .ok_or_else(|| bad("object"))?;
            format!("{{\"state\":{},\"word\":\"{}\",\"hasEnded\":{},\"nextChangeAt\":{}}}", state_text(t.state), t.word, t.has_ended, next_text(t.next_change_at))
        }
        "answer" => {
            let r = record(o, "record")?;
            fold_text(&sr::answer(&text(o, "id")?, r.as_ref(), &orders(o, "calendar")?, &is_same, now))
        }
        "circleObject" => {
            let r = record(o, "record")?;
            let (f, ended) = sr::circle_object(&text(o, "sending")?, r.as_ref(), &entries(o)?, &is_same, now);
            format!("{{\"state\":{},\"hasEnded\":{ended},\"nextChangeAt\":{}}}", state_text(f.state), next_text(f.next_change_at))
        }
        _ => {
            let (states, next) = sr::circle_groups(&entries(o)?, &is_same, now);
            let s: Vec<String> = states.iter().map(|(g, st)| format!("[{},\"{}\"]", js_str(g), st.as_str())).collect();
            format!("{{\"states\":[{}],\"nextChangeAt\":{}}}", s.join(","), next_text(next))
        }
    })
}

// ── 4454bi: the rows (`srRows`) ─────────────────────────────────────────────

fn waiting(o: &O, k: &str) -> Result<Vec<sr_rows::Waiting>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| {
            let r = obj(v, "a waiting entry")?;
            only(r, &["msg", "group", "triesUntil", "target"], "a waiting entry")?;
            Ok(sr_rows::Waiting { msg: text(r, "msg")?, group: r.get("group").and_then(Value::as_bool).ok_or_else(|| bad("group"))?, tries_until: deadline(r, "triesUntil")?, target: opt_text(r, "target")? })
        })
        .collect()
}

fn same_with_self(o: &O) -> Result<impl Fn(&str, &str) -> bool, CoreError> {
    let pairs = same_pairs(o)?;
    Ok(move |a: &str, b: &str| (!a.is_empty() && a == b) || pairs.iter().any(|(x, y)| x == a && y == b))
}

fn left_list(o: &O) -> Result<Vec<(String, Vec<String>)>, CoreError> {
    o.get("left")
        .and_then(Value::as_array)
        .ok_or_else(|| bad("left"))?
        .iter()
        .map(|p| match p.as_array().map(Vec::as_slice) {
            Some([Value::String(m), Value::Array(ts)]) => Ok((m.clone(), ts.iter().map(|t| t.as_str().map(str::to_string).ok_or_else(|| bad("left"))).collect::<Result<_, _>>()?)),
            _ => Err(bad("left")),
        })
        .collect()
}

fn loose(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) if s == "Infinity" => f64::INFINITY,
        Some(Value::String(s)) if s == "-Infinity" => f64::NEG_INFINITY,
        _ => f64::NAN,
    }
}

fn last_of(v: &Value) -> Result<Option<sr_rows::Last>, CoreError> {
    match v {
        Value::Null => Ok(None),
        Value::Object(r) => {
            only(r, &["theirs", "at"], "a newest message")?;
            Ok(Some(sr_rows::Last { theirs: r.get("theirs").and_then(Value::as_bool).ok_or_else(|| bad("theirs"))?, at: r.get("at").and_then(Value::as_f64) }))
        }
        _ => Err(bad("last")),
    }
}

fn check_text(c: &sr_rows::Check) -> String {
    match c {
        sr_rows::Check::Left { chat, marked_at } => format!("{{\"chat\":{},\"left\":true,\"markedAt\":{}}}", js_str(chat), num_text(*marked_at)),
        sr_rows::Check::Order { chat, queued_at, sort_key } => format!("{{\"chat\":{},\"left\":false,\"queuedAt\":{},\"sortKey\":{}}}", js_str(chat), num_text(*queued_at), num_text(*sort_key)),
    }
}

/// A number for the border: JSON has no Infinity or NaN, so those travel as their names.
fn num_text(n: f64) -> String {
    if n.is_finite() { js_num(n) } else { js_str(&js_num(n)) }
}

fn check_of(v: &Value) -> Result<sr_rows::Check, CoreError> {
    let r = obj(v, "a check")?;
    only(r, &["chat", "left", "markedAt", "queuedAt", "sortKey"], "a check")?;
    let chat = text(r, "chat")?;
    Ok(if r.get("left").and_then(Value::as_bool).ok_or_else(|| bad("left"))? {
        sr_rows::Check::Left { chat, marked_at: loose(r.get("markedAt")) }
    } else {
        sr_rows::Check::Order { chat, queued_at: loose(r.get("queuedAt")), sort_key: loose(r.get("sortKey")) }
    })
}

/// The rows' questions (`srRows`, `part` …).
pub fn rows(o: &O) -> Result<String, CoreError> {
    let part = text(o, "part")?;
    let now = || num(o, "now").map(|n| n as crate::transport::Millis);
    Ok(match part.as_str() {
        "msgCandidates" => {
            only(o, &["q", "part", "text", "files", "records", "now"], "srRows msgCandidates")?;
            let c = sr_rows::message_candidates(&waiting(o, "text")?, &waiting(o, "files")?, &records(o, "records")?, now()?);
            let left: Vec<String> = c.left.iter().map(|(m, ts)| format!("[{},{}]", js_str(m), list(ts))).collect();
            format!("{{\"msgs\":{},\"left\":[{}],\"nextChangeAt\":{}}}", list(&c.msgs), left.join(","), next_text(c.next_change_at))
        }
        "msgChats" => {
            only(o, &["q", "part", "undelivered", "text", "files", "left", "chats", "same"], "srRows msgChats")?;
            let same = same_with_self(o)?;
            let pairs = sr_rows::message_chats(&texts(o, "undelivered")?, &waiting(o, "text")?, &waiting(o, "files")?, &left_list(o)?, &texts(o, "chats")?, &same);
            let p: Vec<String> = pairs.iter().map(|(m, c)| format!("[{},{}]", js_str(m), js_str(c))).collect();
            format!("[{}]", p.join(","))
        }
        "msgPick" => {
            only(o, &["q", "part", "pairs"], "srRows msgPick")?;
            let pairs = o
                .get("pairs")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("pairs"))?
                .iter()
                .map(|p| {
                    let r = obj(p, "a pair")?;
                    only(r, &["msg", "chat", "at", "len"], "a pair")?;
                    let at = r.get("at").and_then(Value::as_i64).ok_or_else(|| bad("at"))?;
                    let len = r.get("len").and_then(Value::as_u64).ok_or_else(|| bad("len"))? as usize;
                    Ok((text(r, "msg")?, text(r, "chat")?, sr_rows::Place { at: usize::try_from(at).ok(), len }))
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            list(&sr_rows::message_pick(&pairs))
        }
        "taskChecks" => {
            only(o, &["q", "part", "orders", "records", "chats", "same", "now"], "srRows taskChecks")?;
            let same = same_with_self(o)?;
            let orders = o
                .get("orders")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("orders"))?
                .iter()
                .map(|v| {
                    let r = obj(v, "a task order")?;
                    only(r, &["target", "triesUntil", "queuedAt", "kind", "taskId", "listId"], "a task order")?;
                    let queued_at = opt_text(r, "queuedAt")?.as_deref().and_then(crate::transport::delivery::json::parse_iso).unwrap_or(f64::NAN);
                    Ok(sr_rows::TaskOrder { target: text(r, "target")?, tries_until: deadline(r, "triesUntil")?, queued_at, kind: opt_text(r, "kind")?, task: opt_text(r, "taskId")?, list: opt_text(r, "listId")? })
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            let chats = o
                .get("chats")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("chats"))?
                .iter()
                .map(|v| {
                    let r = obj(v, "a chat")?;
                    only(r, &["id", "sortKey"], "a chat")?;
                    Ok(sr_rows::Chat { id: text(r, "id")?, sort_key: loose(r.get("sortKey")) })
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            let (checks, next) = sr_rows::task_checks(&orders, &records(o, "records")?, &chats, &same, now()?);
            let c: Vec<String> = checks.iter().map(check_text).collect();
            format!("{{\"checks\":[{}],\"nextChangeAt\":{}}}", c.join(","), next_text(next))
        }
        "taskPick" => {
            only(o, &["q", "part", "checks"], "srRows taskPick")?;
            let checks = o
                .get("checks")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("checks"))?
                .iter()
                .map(|v| {
                    let r = obj(v, "a looked-at check")?;
                    only(r, &["check", "last"], "a looked-at check")?;
                    Ok((check_of(r.get("check").ok_or_else(|| bad("check"))?)?, last_of(r.get("last").unwrap_or(&Value::Null))?))
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            list(&sr_rows::task_pick(&checks))
        }
        "declined" => {
            only(o, &["q", "part", "answers"], "srRows declined")?;
            let answers = o
                .get("answers")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("answers"))?
                .iter()
                .map(|v| {
                    let r = obj(v, "an answer")?;
                    only(r, &["id", "state", "nextChangeAt"], "an answer")?;
                    let state = match opt_text(r, "state")?.as_deref() {
                        None => None,
                        Some("in-delivery") => Some(SendingState::InDelivery),
                        Some("delivered") => Some(SendingState::Delivered),
                        Some("not-delivered") => Some(SendingState::NotDelivered),
                        Some(_) => return Err(bad("state")),
                    };
                    Ok((text(r, "id")?, state, deadline(r, "nextChangeAt")?))
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            let (ids, next) = sr_rows::declined_on_their_way(&answers);
            format!("{{\"eventIds\":{},\"nextChangeAt\":{}}}", list(&ids), next_text(next))
        }
        "kreisWhat" => {
            only(o, &["q", "part", "queue", "item"], "srRows kreisWhat")?;
            let item = js::parse(&text(o, "item")?).ok_or_else(|| bad("item"))?;
            let w = kl::what(&text(o, "queue")?, &item);
            let opt = |v: &Option<String>| v.as_deref().map_or("null".to_string(), js_str);
            format!("{{\"title\":{},\"stamp\":{},\"momentId\":{},\"attachmentId\":{}}}", opt(&w.title), opt(&w.stamp), opt(&w.moment), opt(&w.attachment))
        }
        "kreisTitle" => {
            only(o, &["q", "part", "entry"], "srRows kreisTitle")?;
            let e = js::parse(&text(o, "entry")?).ok_or_else(|| bad("entry"))?;
            kl::pinboard_title(e.field("text"), e.field("link")).map_or("null".to_string(), |t| js_str(&t))
        }
        "kreisLines" => {
            only(o, &["q", "part", "entries", "known", "members", "same", "now"], "srRows kreisLines")?;
            let same = same_with_self(o)?;
            let entries = o
                .get("entries")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("entries"))?
                .iter()
                .map(|v| {
                    let r = obj(v, "an entry")?;
                    only(r, &["key", "target", "triesUntil"], "an entry")?;
                    Ok(kl::Entry { key: text(r, "key")?, target: text(r, "target")?, tries_until: deadline(r, "triesUntil")? })
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            let known_map = obj(o.get("known").ok_or_else(|| bad("known"))?, "known")?;
            let known = |d: &str| known_map.get(d).and_then(Value::as_str).map(str::to_string);
            let members = o
                .get("members")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("members"))?
                .iter()
                .map(|v| {
                    let r = obj(v, "a member")?;
                    only(r, &["deviceId", "displayName"], "a member")?;
                    Ok((text(r, "deviceId")?, r.get("displayName").and_then(Value::as_str).map(str::to_string)))
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            let lines = kl::lines(&entries, &same, &known, &members, now()?);
            let l: Vec<String> = lines
                .iter()
                .map(|x| {
                    let names: Vec<String> = x.names.iter().map(|n| n.as_deref().map_or("null".to_string(), js_str)).collect();
                    format!("{{\"key\":{},\"first\":{},\"names\":[{}]}}", js_str(&x.key), x.first, names.join(","))
                })
                .collect();
            format!("[{}]", l.join(","))
        }
        _ => return Err(bad("part")),
    })
}

// ── 4454aa: „Erneut senden" / „Nicht mehr senden" (`sa`) ─────────────────────

use crate::transport::delivery::send_again as sa;

fn ended_groups(o: &O) -> Result<Vec<String>, CoreError> {
    texts(o, "ended")
}

fn chat_items(o: &O, k: &str) -> Result<Vec<sa::ChatItem>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| {
            let r = obj(v, "a chat item")?;
            only(r, &["msg", "group"], "a chat item")?;
            Ok(sa::ChatItem { msg: text(r, "msg")?, group: opt_text(r, "group")? })
        })
        .collect()
}

fn pick_of(o: &O) -> Result<sa::CirclePick, CoreError> {
    let p = obj(o.get("pick").ok_or_else(|| bad("pick"))?, "pick")?;
    only(p, &["how", "group", "object", "id"], "a pick")?;
    let g = || opt_text(p, "group").map(Option::unwrap_or_default);
    Ok(match text(p, "how")?.as_str() {
        "group" => sa::CirclePick::Group(g()?),
        "giveUpGroup" => sa::CirclePick::GiveUpGroup(g()?),
        "giveUpInvite" => sa::CirclePick::GiveUpInvite(g()?),
        "object" => sa::CirclePick::Object { object: text(p, "object")?, id: opt_text(p, "id")?.unwrap_or_default() },
        _ => return Err(bad("how")),
    })
}

fn idx_list(v: &[usize]) -> String {
    format!("[{}]", v.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(","))
}

/// The questions of „Erneut senden" / „Nicht mehr senden" (`sa`, `part` …).
pub fn send_again(o: &O) -> Result<String, CoreError> {
    let part = text(o, "part")?;
    Ok(match part.as_str() {
        "chat" => {
            only(o, &["q", "part", "msg", "orders", "files", "ended"], "sa chat")?;
            let ended = ended_groups(o)?;
            let is_ended = |g: &str| ended.iter().any(|x| x == g);
            let (orders, files) = sa::chat(&text(o, "msg")?, &chat_items(o, "orders")?, &chat_items(o, "files")?, &is_ended);
            format!("{{\"orders\":{},\"files\":{}}}", idx_list(&orders), idx_list(&files))
        }
        "leftText" => {
            only(o, &["q", "part", "record", "found", "ended"], "sa leftText")?;
            let ended = ended_groups(o)?;
            let is_ended = |g: &str| ended.iter().any(|x| x == g);
            let found = match o.get("found") {
                None | Some(Value::Null) => None,
                Some(v) => {
                    let r = obj(v, "found")?;
                    only(r, &["mine", "plainText", "file", "group"], "found")?;
                    Some(sa::Found {
                        mine: r.get("mine").and_then(Value::as_bool).ok_or_else(|| bad("mine"))?,
                        plain_text: r.get("plainText").and_then(Value::as_bool).ok_or_else(|| bad("plainText"))?,
                        // 5743: optional — a face without it parks no file anew
                        file: match r.get("file") { None => false, Some(v) => v.as_bool().ok_or_else(|| bad("file"))? },
                        group: opt_text(r, "group")?,
                    })
                }
            };
            let rec = record(o, "record")?;
            list(&sa::left_text(rec.as_ref(), found.as_ref(), &is_ended))
        }
        "circleOpen" | "circlePick" => {
            let ended = ended_groups(o)?;
            let is_ended = |g: &str| ended.iter().any(|x| x == g);
            let pick = pick_of(o)?;
            if part == "circleOpen" {
                only(o, &["q", "part", "pick", "ended"], "sa circleOpen")?;
                sa::circle_open(&pick, &is_ended).to_string()
            } else {
                only(o, &["q", "part", "pick", "entry", "ended"], "sa circlePick")?;
                let e = obj(o.get("entry").ok_or_else(|| bad("entry"))?, "entry")?;
                only(e, &["group", "key", "evtAction", "evtGroup"], "an entry")?;
                let item = sa::CircleItem { group: opt_text(e, "group")?, key: text(e, "key")?, evt_action: opt_text(e, "evtAction")?, evt_group: opt_text(e, "evtGroup")? };
                sa::circle_picks(&pick, &item, &is_ended).to_string()
            }
        }
        "task" => {
            only(o, &["q", "part", "object", "id", "orders", "members", "same"], "sa task")?;
            let pairs = same_pairs(o)?;
            let same = |a: &str, b: &str| pairs.iter().any(|(x, y)| x == a && y == b);
            let orders = o
                .get("orders")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("orders"))?
                .iter()
                .map(|v| {
                    let r = obj(v, "a task order")?;
                    only(r, &["target", "kind", "taskId", "listId"], "a task order")?;
                    Ok(sa::TaskOrder { target: text(r, "target")?, kind: opt_text(r, "kind")?, task: opt_text(r, "taskId")?, list: opt_text(r, "listId")? })
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            let picked = sa::task(&text(o, "object")?, &text(o, "id")?, &orders, &texts(o, "members")?, &same).ok_or_else(|| bad("object"))?;
            idx_list(&picked)
        }
        "taskLeft" => {
            only(o, &["q", "part", "records", "members", "same"], "sa taskLeft")?;
            let pairs = same_pairs(o)?;
            let same = |a: &str, b: &str| pairs.iter().any(|(x, y)| x == a && y == b);
            let recs = o
                .get("records")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("records"))?
                .iter()
                .map(|v| match v {
                    Value::Null => Ok(None),
                    Value::String(t) => js::parse(t).map(|j| Some(Record(j))).ok_or_else(|| bad("records")),
                    _ => Err(bad("records")),
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            list(&sa::task_left(&recs, &texts(o, "members")?, &same))
        }
        _ => return Err(bad("part")),
    })
}

// ── 5987h: the sending rules without state ──

/// A JSON string list.
fn texts_or_null(o: &O, k: &str) -> Result<Vec<Option<String>>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| match v {
            Value::Null => Ok(None),
            Value::String(t) => Ok(Some(t.clone())),
            _ => Err(bad(k)),
        })
        .collect()
}

fn flag(o: &O, k: &str) -> Result<bool, CoreError> {
    o.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k))
}

/// A record's map as text pairs (a value that is no text is no record of the ledger).
fn text_map(r: &Record, part: &str) -> Result<Vec<(String, String)>, CoreError> {
    let m = match r.0.field(part) {
        None => return Ok(vec![]),
        Some(Json::Obj(m)) => m,
        Some(_) => return Err(bad(part)),
    };
    m.iter()
        .map(|(k, v)| match v {
            Json::Str(t) => Ok((k.clone(), t.clone())),
            _ => Err(bad(part)),
        })
        .collect()
}

/// The keys of a record's map (none when it has no such map).
fn map_keys(r: &Record, part: &str) -> Vec<String> {
    match r.0.field(part) {
        Some(Json::Obj(m)) => m.iter().map(|(k, _)| k.clone()).collect(),
        _ => vec![],
    }
}

fn rules(what: &str, o: &O) -> Result<String, CoreError> {
    use crate::transport::delivery::ledger as l;
    Ok(match what {
        "sendingId" => {
            only(o, &["q", "kind", "a", "b"], "sendingId")?;
            let a = text(o, "a")?;
            let b = || -> Result<String, CoreError> { text(o, "b") };
            js_str(&match text(o, "kind")?.as_str() {
                "chat" => l::chat_sending(&a),
                "invite" => l::invitation_sending(&a),
                "answer" => l::answer_sending(&a),
                "inviteFirst" => l::first_invitation_sending(&a),
                "withdraw" => l::withdrawal_sending(&a, &b()?),
                "taskInvite" => l::task_invitation_sending(&a, &b()?),
                "taskInviteFirst" => l::first_task_invitation_sending(&a, &b()?),
                "taskStatus" => l::task_status_sending(&a),
                "listItemStatus" => l::list_item_status_sending(&a, &b()?),
                "listItemPrefix" => l::list_item_status_prefix(&a),
                "circle" => l::circle_sending(&a, &b()?),
                _ => return Err(bad("kind")),
            })
        }
        "chatSendingIds" => {
            only(o, &["q", "ids"], "chatSendingIds")?;
            list(&texts(o, "ids")?.iter().map(|m| l::chat_sending(m)).collect::<Vec<_>>())
        }
        "sweepPick" => {
            only(o, &["q", "records", "shown", "prefixes"], "sweepPick")?;
            let recs: Vec<(String, bool)> = o
                .get("records")
                .and_then(Value::as_array)
                .ok_or_else(|| bad("records"))?
                .iter()
                .map(|p| match p.as_array().map(Vec::as_slice) {
                    Some([Value::String(id), Value::Bool(done)]) => Ok((id.clone(), *done)),
                    _ => Err(bad("records")),
                })
                .collect::<Result<_, _>>()?;
            let shown: std::collections::HashSet<String> = texts(o, "shown")?.into_iter().collect();
            let prefixes = texts(o, "prefixes")?;
            let is_shown = |id: &str| shown.contains(id) || prefixes.iter().any(|p| id.starts_with(p.as_str()));
            let shown_ids: Vec<String> = recs.iter().filter(|(id, _)| is_shown(id)).map(|(id, _)| id.clone()).collect();
            let candidates: Vec<String> = recs
                .iter()
                .filter(|(id, done)| !*done && id.starts_with("chat:") && is_shown(id))
                .map(|(id, _)| id.clone())
                .collect();
            format!("{{\"shown\":{},\"candidates\":{}}}", list(&shown_ids), list(&candidates))
        }
        "sweepReached" => {
            only(o, &["q", "records", "same", "now"], "sweepReached")?;
            let same = same_pairs(o)?;
            let is_same = |a: &str, b: &str| same.iter().any(|(x, y)| x == a && y == b);
            let now = num(o, "now")? as crate::transport::Millis;
            let mut out = vec![];
            for r in records(o, "records")? {
                let parked = text_map(&r, "parked")?;
                let reached = text_map(&r, "reached")?;
                let recipients: Vec<String> = parked.iter().map(|(k, _)| k.clone()).collect();
                let f = crate::transport::delivery::state::fold(&crate::transport::delivery::state::FoldInput {
                    recipients: &recipients,
                    parked: &parked,
                    reached: &reached,
                    ended: &[],
                    done: false,
                    orders: &[],
                    same_person: &is_same,
                    now,
                });
                if f.state == Some(SendingState::Delivered) {
                    out.push(r.id().to_string());
                }
            }
            list(&out)
        }
        "ordersNaming" => {
            only(o, &["q", "orders", "id"], "ordersNaming")?;
            let id = text(o, "id")?;
            let mut out = vec![];
            for (i, row) in o.get("orders").and_then(Value::as_array).ok_or_else(|| bad("orders"))?.iter().enumerate() {
                let names = row.as_array().ok_or_else(|| bad("orders"))?;
                if names.iter().any(|v| v.as_str() == Some(id.as_str())) {
                    out.push(i.to_string());
                }
            }
            format!("[{}]", out.join(","))
        }
        "recordDevices" => {
            only(o, &["q", "records", "reached"], "recordDevices")?;
            let with_reached = flag(o, "reached")?;
            let mut out = vec![];
            for t in texts_or_null(o, "records")?.into_iter().flatten() {
                let r = Record(js::parse(&t).ok_or_else(|| bad("records"))?);
                out.extend(map_keys(&r, "parked"));
                if with_reached {
                    out.extend(map_keys(&r, "reached"));
                }
                out.extend(map_keys(&r, "ended"));
            }
            list(&out)
        }
        "reparkShape" => {
            only(o, &["q", "text", "media", "file", "mine"], "reparkShape")?;
            let (is_text, media, file, mine) = (flag(o, "text")?, flag(o, "media")?, flag(o, "file")?, flag(o, "mine")?);
            let plain = is_text && !media && !file;
            format!("{{\"mine\":{mine},\"plainText\":{plain},\"wantsBytes\":{}}}", mine && !plain && (media || file))
        }
        "kreisWhatKey" => {
            only(o, &["q", "queue", "title", "day"], "kreisWhatKey")?;
            let title = opt_text(o, "title")?.filter(|t| !t.is_empty());
            let day = opt_text(o, "day")?.filter(|t| !t.is_empty());
            let titled = |key: &str| match &title {
                Some(t) => format!("{{\"key\":\"kreis.sendingLine{key}\",\"vars\":{{\"title\":{}}}}}", js_str(t)),
                None => format!("{{\"key\":\"kreis.sendingLine{key}Bare\"}}"),
            };
            let bare = |key: &str| format!("{{\"key\":\"kreis.sendingLine{key}\"}}");
            match text(o, "queue")?.as_str() {
                "moment" => match &day {
                    Some(d) => format!("{{\"key\":\"kreis.sendingLineMoment\",\"vars\":{{\"date\":{}}}}}", js_str(d)),
                    None => bare("MomentBare"),
                },
                "pinboard" | "attachment" => titled("Pinboard"),
                "bring" => titled("Bring"),
                "food" => titled("Food"),
                "meal" => titled("Meal"),
                "poll" => titled("Poll"),
                "timetable" => bare("Timetable"),
                "cost" => titled("Cost"),
                "budget" => bare("Budget"),
                "points" => bare("Points"),
                "areas" => bare("Areas"),
                "timeline" => bare("Timeline"),
                _ => "null".to_string(),
            }
        }
        "kreisNamesKey" => {
            only(o, &["q", "names"], "kreisNamesKey")?;
            let n = texts(o, "names")?;
            match n.len() {
                0 => "{\"text\":\"\"}".to_string(),
                1 => format!("{{\"text\":{}}}", js_str(&n[0])),
                2 => format!("{{\"key\":\"kreis.sendingNamesTwo\",\"vars\":{{\"a\":{},\"b\":{}}}}}", js_str(&n[0]), js_str(&n[1])),
                3 => format!("{{\"key\":\"kreis.sendingNamesThree\",\"vars\":{{\"a\":{},\"b\":{},\"c\":{}}}}}", js_str(&n[0]), js_str(&n[1]), js_str(&n[2])),
                k => format!("{{\"key\":\"kreis.sendingNamesMore\",\"vars\":{{\"a\":{},\"b\":{},\"count\":{}}}}}", js_str(&n[0]), js_str(&n[1]), k - 2),
            }
        }
        "kreisLineNames" => {
            only(o, &["q", "names", "fallback"], "kreisLineNames")?;
            let fallback = text(o, "fallback")?;
            let mut out: Vec<String> = vec![];
            for n in texts_or_null(o, "names")? {
                let n = n.unwrap_or_else(|| fallback.clone());
                if !out.contains(&n) {
                    out.push(n);
                }
            }
            list(&out)
        }
        _ => return Err(bad("unknown question")),
    })
}
