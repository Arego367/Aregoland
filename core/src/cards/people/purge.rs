//! One purge scope (card 4; 1561, 2943 E LOW 13, 3641, 999b; cover 4458 piece
//! ad), moved into the core from `src/app/lib/person-purge.ts` and
//! `src/app/lib/contact-tombstone-prune.ts`. Until 4458ad the two held two
//! lists of what a purge clears, and they had drifted apart (found in 4458j):
//! the dead-device sweep left a device's names, „zuletzt gesehen", its child
//! settings, call grants and co-guardian consents behind; the person purge
//! left a non-contact device's roster and guardian target and every shared
//! profile behind. Now there is one scope, the union of both:
//!
//! * **Per device:** the chat status, the chat row, the call log entries and
//!   the calls-seen mark, the 1:1 room's history (with my own id), the shared
//!   device list (roster), the shared profile, the guardian target.
//! * **For all of them at once:** the child settings and visible houses, the
//!   self-given device names, „zuletzt gesehen", the call grants per child,
//!   the co-guardian consents.
//!
//! What comes around it: a person (`person`) — the contact, its categories
//! (sent to my devices) and the removal note per device first; a dead device
//! (`sweep`) — the contact first, the categories only here (each device sweeps
//! itself); a sister's note (`sister`) — the scope, then the categories here.
//!
//! The sweep's other rules: which devices are its candidates (contacts,
//! rosters' devices, 1:1 chats, the call log, my guardians — never myself),
//! each one's last incoming call (a missed one counts, an outgoing one not),
//! and a guardian never removed when it is the last one.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// Per device, in this order.
const PER_DEVICE: [&str; 8] = ["status", "chat", "callLog", "callsSeen", "pairRoom", "roster", "sharedProfile", "guardianTarget"];
/// For all purged devices at once, in this order.
const AT_ONCE: [&str; 5] = ["kids", "deviceNames", "lastSeen", "callGrants", "consents"];

#[derive(Debug, Clone)]
pub enum Query {
    /// The steps of a purge: `[op, id]` (`id` null for the at-once steps).
    Plan { mode: String, ids: Vec<String>, me: Option<String> },
    /// The sweep's candidates and each one's last incoming call.
    Candidates { contacts: Vec<Value>, rosters: Vec<Value>, chats: Vec<Value>, calls: Vec<Value>, guardians: Vec<Value>, me: Option<String> },
    /// A dead guardian: `skip` when it is the last, else `remove` it first; `go` for anyone else.
    Guardian { guardian: bool, remaining: f64 },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    let me = |m: &mut Members| m.opt_string("me");
    Ok(match q {
        "plan" => Query::Plan { mode: m.string("mode")?, ids: m.strings("ids")?, me: me(m)? },
        "candidates" => Query::Candidates {
            contacts: m.list("contacts")?,
            rosters: m.list("rosters")?,
            chats: m.list("chats")?,
            calls: m.list("calls")?,
            guardians: m.list("guardians")?,
            me: me(m)?,
        },
        "guardian" => Query::Guardian { guardian: m.bool("guardian")?, remaining: m.number("remaining")? },
        other => return Err(format!("people query: unknown variant `purge.{other}`")),
    })
}

fn step(op: &str, id: Option<&str>) -> Value {
    json!([op, id])
}

/// The scope of a purge over `ids`.
fn scope(ids: &[String], me: Option<&str>, out: &mut Vec<Value>) {
    for id in ids {
        for op in PER_DEVICE {
            if op == "pairRoom" && me.is_none_or(str::is_empty) {
                continue;
            }
            out.push(step(op, Some(id)));
        }
    }
    if !ids.is_empty() {
        for op in AT_ONCE {
            out.push(step(op, None));
        }
    }
}

pub fn plan(mode: &str, ids: &[String], me: Option<&str>) -> Result<Vec<Value>, CoreError> {
    let ids: Vec<String> = ids.iter().filter(|i| !i.is_empty()).cloned().collect();
    let mut out = Vec::new();
    match mode {
        "person" => {
            for id in &ids {
                out.push(step("contact", Some(id)));
                out.push(step("categories", Some(id)));
                out.push(step("note", Some(id)));
            }
            scope(&ids, me, &mut out);
        }
        "sweep" => {
            for id in &ids {
                out.push(step("contact", Some(id)));
            }
            scope(&ids, me, &mut out);
            for id in &ids {
                out.push(step("categoriesLocal", Some(id)));
            }
        }
        "sister" => {
            scope(&ids, me, &mut out);
            for id in &ids {
                out.push(step("categoriesLocal", Some(id)));
            }
        }
        other => return Err(CoreError::Format(format!("purge: unknown mode `{other}`"))),
    }
    Ok(out)
}

fn text(v: Option<&Value>) -> Option<&str> {
    v.and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// `Number(x)` for a call's time.
fn number(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
        }
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        _ => f64::NAN,
    }
}

pub fn candidates(contacts: &[Value], rosters: &[Value], chats: &[Value], calls: &[Value], guardians: &[Value], me: Option<&str>) -> Value {
    let mut out: Vec<String> = Vec::new();
    let add = |id: &str, out: &mut Vec<String>| {
        if !out.iter().any(|x| x == id) {
            out.push(id.to_string());
        }
    };
    for c in contacts {
        if let Some(id) = text(c.get("deviceId")) {
            add(id, &mut out);
        }
    }
    for r in rosters {
        for d in r.get("devices").and_then(Value::as_array).into_iter().flatten() {
            if let Some(id) = text(d.get("deviceId")) {
                add(id, &mut out);
            }
        }
    }
    for ch in chats {
        if ch.get("isGroup").and_then(Value::as_bool) != Some(true) {
            if let Some(id) = text(ch.get("id")) {
                add(id, &mut out);
            }
        }
    }
    // A second sign „something came from there": an incoming call, a missed one too.
    let mut incoming: Vec<(String, f64)> = Vec::new();
    for call in calls {
        let Some(id) = text(call.get("contactId")) else { continue };
        add(id, &mut out);
        if call.get("direction").and_then(Value::as_str) == Some("outgoing") {
            continue;
        }
        let at = number(call.get("timestamp"));
        let best = incoming.iter().find(|(k, _)| k == id).map(|(_, v)| *v).unwrap_or(0.0);
        if at.is_finite() && at > best {
            match incoming.iter_mut().find(|(k, _)| k == id) {
                Some(e) => e.1 = at,
                None => incoming.push((id.to_string(), at)),
            }
        }
    }
    let mut gs: Vec<String> = Vec::new();
    for g in guardians {
        if let Some(id) = g.as_str() {
            add(id, &mut out);
            if !gs.iter().any(|x| x == id) {
                gs.push(id.to_string());
            }
        }
    }
    if let Some(me) = me.filter(|m| !m.is_empty()) {
        out.retain(|x| x != me);
    }
    let last: serde_json::Map<String, Value> = incoming.into_iter().map(|(k, v)| (k, json!(v))).collect();
    json!({ "candidates": out, "lastIncoming": last, "guardians": gs })
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Plan { mode, ids, me } => json!(plan(&mode, &ids, me.as_deref())?),
        Query::Candidates { contacts, rosters, chats, calls, guardians, me } => candidates(&contacts, &rosters, &chats, &calls, &guardians, me.as_deref()),
        Query::Guardian { guardian, remaining } => json!(if !guardian {
            "go"
        } else if remaining <= 0.0 {
            // A child is never left without a guardian.
            "skip"
        } else {
            "remove"
        }),
    })
}
