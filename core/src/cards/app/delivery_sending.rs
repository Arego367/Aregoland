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

use serde_json::Value;

use crate::js::{js_num, js_str};
use crate::transport::delivery::json::js;
use crate::transport::delivery::ledger::Record;
use crate::transport::delivery::sending_read::{self as sr, CircleEntry, File, Order};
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
        _ => return Ok(None),
    }))
}

fn state(o: &O) -> Result<String, CoreError> {
    let kind = text(o, "kind")?;
    let members: &[&str] = match kind.as_str() {
        "chat" => &["q", "kind", "msgs", "records", "text", "files", "same", "now"],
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
            let c = sr::chat(&msgs, &lookup, &orders(o, "text")?, &files(o)?, &is_same, now);
            let states: Vec<String> = c.states.iter().map(|(m, s)| format!("[{},\"{}\"]", js_str(m), s.as_str())).collect();
            let check: Vec<String> = c.check.iter().map(|(m, f)| format!("[{},[{}]]", js_str(m), f.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(","))).collect();
            format!("{{\"states\":[{}],\"check\":[{}],\"nextChangeAt\":{}}}", states.join(","), check.join(","), next_text(c.next_change_at))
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
