//! The call log's rules (4932c), moved into the core from
//! `src/app/lib/calls.ts` (33.1/440ae/1201/1299/2943, Forgejo #29). Asked as
//! card App part `calllog`:
//!
//! * **which stored entries count** (`valid`, 2943): of the stored text
//!   only a list is read; of it an object with a text
//!   `id` and `contactId`, a number `timestamp`, `callType` audio or video
//!   and `direction` incoming, outgoing or missed — a corrupt or foreign
//!   value never reaches the list;
//! * **what is stored** (`add`, `trim`, `remove`, Forgejo #29/1299): the new
//!   entry first, at most 500, every entry without its picture
//!   (`contactAvatar`, which burst the store's quota); when the store refuses
//!   the log, the newest 100 once more; a contact's entries go with the
//!   contact — no write when none stood there;
//! * **the chat line of a call** (`chatLine`, 440ae): id
//!   `call-<time>-<random>`, the caller's line is mine, the others' theirs,
//!   a sent line of type `call` with medium, direction and duration;
//! * **the missed calls seen** (`seenAt`, `seenMark`, `seenClear`, 1201/1299):
//!   per contact the time from which its missed calls count as seen — only
//!   finite numbers of a plain object are read, anything else reads as none;
//!   only the object's own members count (the web's lookup also reached
//!   `Object.prototype` for ids like `constructor`; contact ids are device
//!   ids, the core answers none there).
//!
//! The store reads and writes, the clock, the random part of a chat line's
//! id and its displayed time stay on the web: the web hands in what it read
//! and writes the texts the core answers.

use serde_json::{json, Value};

use crate::js::js_num;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// Forgejo #29: the entries the log keeps.
pub const LOG_MAX: usize = 500;
/// Forgejo #29: the entries kept when the store refused the whole log.
pub const LOG_TRIMMED: usize = 100;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("calllog: {why}"))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

/// `isCallLogEntry(e)`.
pub fn is_entry(e: &Jv) -> bool {
    let Jv::Obj(_) = e else { return false };
    matches!(e.get("id"), Some(Jv::Str(_)))
        && matches!(e.get("contactId"), Some(Jv::Str(_)))
        && matches!(e.get("timestamp"), Some(Jv::Num(_)))
        && (is(e.get("callType"), "audio") || is(e.get("callType"), "video"))
        && (is(e.get("direction"), "incoming") || is(e.get("direction"), "outgoing") || is(e.get("direction"), "missed"))
}

/// `stripAvatar(e)`: the entry without its picture, the members in order.
fn strip(e: &Jv) -> Jv {
    match e {
        Jv::Obj(o) => {
            let mut o = o.clone();
            o.remove("contactAvatar");
            Jv::Obj(o)
        }
        other => other.clone(),
    }
}

fn entries(list: &[Jv]) -> Vec<&Jv> {
    list.iter().filter(|e| is_entry(e)).collect()
}

/// `saveCallLogEntry(entry)` on the stored list: what is written.
pub fn add(list: &[Jv], entry: &Jv) -> Jv {
    let mut log: Vec<Jv> = Vec::with_capacity(LOG_MAX);
    log.push(strip(entry));
    log.extend(entries(list).into_iter().map(strip));
    log.truncate(LOG_MAX);
    Jv::Arr(log)
}

/// `log.slice(0, 100)`.
pub fn trim(log: &[Jv]) -> Jv {
    Jv::Arr(log[..log.len().min(LOG_TRIMMED)].to_vec())
}

/// `removeCallLogEntriesFor(contactId)` on the stored list: what is written,
/// `None` when no entry of the contact stood there.
pub fn remove(list: &[Jv], contact: Option<&Jv>) -> Option<Jv> {
    let log = entries(list);
    let kept: Vec<Jv> = log
        .iter()
        .filter(|e| match (e.get("contactId"), contact) {
            (Some(a), Some(b)) => !a.strict_eq(b),
            _ => true,
        })
        .map(|e| strip(e))
        .collect();
    (kept.len() != log.len()).then_some(Jv::Arr(kept))
}

/// `${v}` in a template.
fn template(v: &Jv) -> U16 {
    match v {
        Jv::Str(u) => u.clone(),
        Jv::Num(n) if n.is_nan() => u16s("NaN"),
        Jv::Num(n) if n.is_infinite() => u16s(if *n > 0.0 { "Infinity" } else { "-Infinity" }),
        Jv::Num(n) => u16s(&js_num(*n)),
        Jv::Bool(b) => u16s(if *b { "true" } else { "false" }),
        Jv::Null => u16s("null"),
        Jv::Arr(l) => {
            let mut out = U16::new();
            for (i, x) in l.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(template(x));
                }
            }
            out
        }
        Jv::Obj(_) => u16s("[object Object]"),
    }
}

fn put(o: &mut crate::js::JsObject<Jv>, k: &str, v: Option<&Jv>) {
    // JSON.stringify drops an `undefined` member; it never crossed.
    if let Some(v) = v {
        o.set(k, v.clone());
    }
}

/// `buildCallChatMessage(p)` with the random part and the displayed time
/// handed in.
pub fn chat_line(p: &Jv, rand: &Jv, stamp: Option<&Jv>) -> Jv {
    let mut id = u16s("call-");
    id.extend(template(p.get("timestamp").unwrap_or(&Jv::s("undefined"))));
    id.push(b'-' as u16);
    id.extend(template(rand));
    let mut m = Jv::obj();
    m.set("id", Jv::Str(id));
    m.set("text", Jv::s(""));
    m.set("sender", Jv::s(if is(p.get("direction"), "outgoing") { "me" } else { "them" }));
    put(&mut m, "timestamp", stamp);
    m.set("status", Jv::s("sent"));
    m.set("type", Jv::s("call"));
    put(&mut m, "callMediaType", p.get("callType"));
    put(&mut m, "callDirection", p.get("direction"));
    put(&mut m, "callDurationSeconds", p.get("durationSeconds"));
    Jv::Obj(m)
}

/// `loadCallsSeen()` on the stored text: only a plain object's finite numbers.
pub fn seen(raw: Option<&Jv>) -> crate::js::JsObject<Jv> {
    let mut out = Jv::obj();
    let text = match raw {
        Some(Jv::Str(u)) => String::from_utf16_lossy(u),
        _ => "{}".into(),
    };
    if let Some(Jv::Obj(o)) = Jv::parse(&text) {
        for (k, v) in o.iter() {
            if let Jv::Num(n) = v {
                if n.is_finite() && k != PROTO {
                    out.set(k, v.clone());
                }
            }
        }
    }
    out
}

/// `obj[contactId]`'s key: `String(contactId)`, `"undefined"` for none.
fn key(contact: Option<&Jv>) -> String {
    contact.map_or_else(|| "undefined".into(), |c| String::from_utf16_lossy(&template(c)))
}

/// `out[k] = v` on a plain object: `__proto__` sets the prototype, never a member.
const PROTO: &str = "__proto__";

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `readLocalList(key)` on the stored text (`raw`): a list, else none.
pub fn stored(raw: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Str(u)) = raw else { return Vec::new() };
    match Jv::parse(&String::from_utf16_lossy(u)) {
        Some(Jv::Arr(l)) => l,
        _ => Vec::new(),
    }
}

fn list(a: &Jv) -> Vec<Jv> {
    stored(a.get("raw"))
}

/// `{"calllog": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "calllog question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "valid" => {
            let l = list(&a);
            json!(l.iter().enumerate().filter(|(_, e)| is_entry(e)).map(|(i, _)| i).collect::<Vec<_>>())
        }
        "add" => {
            let entry = match a.get("entry") {
                Some(e @ Jv::Obj(_)) => e.clone(),
                _ => return Err(bad("`entry` is no object".into())),
            };
            Value::String(add(&list(&a), &entry).text())
        }
        "trim" => match a.get("log").and_then(Jv::as_str).and_then(|u| Jv::parse(&String::from_utf16_lossy(u))) {
            Some(Jv::Arr(l)) => Value::String(trim(&l).text()),
            _ => return Err(bad("`log` is no list text".into())),
        },
        "remove" => remove(&list(&a), a.get("contactId")).map_or(Value::Null, |l| Value::String(l.text())),
        "chatLine" => {
            let p = match a.get("p") {
                Some(p @ Jv::Obj(_)) => p.clone(),
                _ => return Err(bad("`p` is no object".into())),
            };
            let rand = a.get("rand").cloned().unwrap_or(Jv::s("undefined"));
            Value::String(chat_line(&p, &rand, a.get("stamp")).text())
        }
        "seenAt" => {
            let s = seen(a.get("raw"));
            let at = s.get(&key(a.get("contactId"))).cloned();
            at.map_or(json!(0), |n| n.to_value())
        }
        "seenMark" => {
            let mut s = seen(a.get("raw"));
            let Some(Jv::Num(now)) = a.get("now") else { return Err(bad("`now` is no number".into())) };
            let k = key(a.get("contactId"));
            if k != PROTO {
                s.set(&k, Jv::Num(*now));
            }
            Value::String(Jv::Obj(s).text())
        }
        "seenClear" => {
            let mut s = seen(a.get("raw"));
            let k = key(a.get("contactId"));
            if s.remove(&k).is_none() {
                Value::Null
            } else {
                Value::String(Jv::Obj(s).text())
            }
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
