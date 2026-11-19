//! The push triggers around shared tasks and lists (card 0 notifications,
//! card 5 5.41/5.60; 1155e, 2941f, 4393), moved from
//! `src/app/lib/push-triggers.ts` (4460c). In the start module beside the
//! notification part: the task and list receivers fire them from the start on.
//!
//! * **The table:** seven triggers, all on by default; on a child account
//!   (FSK 4.9) only the three about the child itself fire — its own threshold
//!   task, its own parent task done by itself, the answer to its own report.
//!   A trigger's gate category is `task`, a list entry's `list`.
//! * **The switches** `aregoland_push_triggers`: the defaults with whatever
//!   the stored text parses to spread over them (JavaScript's spread: an
//!   object's members, a string's characters, an array's elements by index);
//!   a text that is no JSON is the defaults.
//! * **Firing** is a dialogue, because the child lock and the foreground gate
//!   are asked of the web in that order and only when needed: a trigger whose
//!   switch is off stops before anything is asked; then `{"ask": "child"}`,
//!   then `{"ask": "gate", category, sender}` (the sender's device or `null`),
//!   then `{"go": …}` — the wake kind of the Android shell (`list` for a list
//!   trigger, else `task`), the tag (the caller's, else `aregoland-<key>`),
//!   silent without the gate's sound, the target (the caller's, else the
//!   Alltag), the icon; or `{"stop": true}`.
//! * **What it shows** by the preview level: at `full` the caller's title and
//!   body, at `sender` the generic title and the body, else both generic.
//! * **The Alltag wake notice** (4393): only the kind's words when the level is
//!   `none`, the sender may not be named or has no name; the sender with
//!   „<kind>: <title>" at `full` with a title (JavaScript's trim), else the
//!   sender with the kind's words.
//!
//! What stays on the web: the store key, its read and write, the child lock
//! (card 2), the gate's sender silencing (cards 4/5), the preview level's
//! own reading, the words (i18n), the app's visibility, the Notification
//! permission, the shell's call and the posting.

use serde_json::{json, Value};

use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::viewmodel::CoreError;

const UNDEF: &str = "\u{0}u";
const NUM: &str = "\u{0}n";

/// The triggers, in their order.
pub const KEYS: [&str; 7] = [
    "task_member_done",
    "task_member_snoozed",
    "list_item_member_done",
    "task_threshold_reached",
    "task_parent_auto_done",
    "task_member_reported",
    "task_approval_decided",
];

/// The triggers a child account still gets (FSK 4.9).
pub const CHILD_ALLOWED: [&str; 3] = ["task_threshold_reached", "task_parent_auto_done", "task_approval_decided"];

/// The gate category of a trigger.
fn category(key: &[u16]) -> Option<&'static str> {
    let k = String::from_utf16_lossy(key);
    match k.as_str() {
        "list_item_member_done" => Some("list"),
        _ if KEYS.contains(&k.as_str()) => Some("task"),
        _ => None,
    }
}

fn s(text: &str) -> Jv {
    Jv::s(text)
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// The border's marks read back: `{"\u0000u":1}` is `undefined` (a member that
/// holds it is left out), `{"\u0000n":"NaN"}` a number JSON has no word for.
fn unmark(v: Jv) -> Option<Jv> {
    match v {
        Jv::Obj(o) => {
            if o.len() == 1 && o.contains(UNDEF) {
                return None;
            }
            if o.len() == 1 {
                if let Some(Jv::Str(n)) = o.get(NUM) {
                    let t = String::from_utf16_lossy(n);
                    return Some(Jv::Num(match t.as_str() {
                        "Infinity" => f64::INFINITY,
                        "-Infinity" => f64::NEG_INFINITY,
                        _ => f64::NAN,
                    }));
                }
            }
            let mut out = JsObject::new();
            for (k, x) in o.iter() {
                if let Some(y) = unmark(x.clone()) {
                    out.set(k, y);
                }
            }
            Some(Jv::Obj(out))
        }
        Jv::Arr(a) => Some(Jv::Arr(a.into_iter().map(|x| unmark(x).unwrap_or(Jv::Null)).collect())),
        x => Some(x),
    }
}

/// `undefined` as the border's mark, for an answer.
fn mark_undef() -> Jv {
    obj(vec![(UNDEF, Jv::Num(1.0))])
}

fn args(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).and_then(unmark).filter(Jv::is_obj).ok_or_else(|| CoreError::Format("push triggers: the arguments are no object".into()))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn defaults() -> JsObject<Jv> {
    let mut o = JsObject::new();
    for k in KEYS {
        o.set(k, Jv::Bool(true));
    }
    o
}

/// The table: keys, the child's triggers, the defaults.
pub fn table() -> Value {
    json!({ "keys": KEYS, "childAllowed": CHILD_ALLOWED, "defaults": Jv::Obj(defaults()).text() })
}

/// `loadPushTriggerSettings` over the stored text (`None`: no key): its text.
pub fn settings(raw: Option<&str>) -> String {
    let parsed = Jv::parse(raw.unwrap_or("{}"));
    // A string or a list spreads only index members, which JavaScript puts
    // before every other member: the text is written in one pass (the object
    // type finds a member's place by a walk, which a long text made quadratic).
    let indexed: Option<Vec<Jv>> = match &parsed {
        Some(Jv::Str(t)) => Some(t.iter().map(|c| Jv::Str(vec![*c])).collect()),
        Some(Jv::Arr(a)) => Some(a.clone()),
        _ => None,
    };
    if let Some(items) = indexed {
        let mut out = String::from("{");
        for (i, v) in items.iter().enumerate() {
            out.push_str(&format!("\"{i}\":{},", v.text()));
        }
        let rest = Jv::Obj(defaults()).text();
        out.push_str(&rest[1..]);
        return out;
    }
    let mut out = defaults();
    if let Some(parsed) = parsed {
        for (k, v) in parsed.spread().iter() {
            out.set(k, v.clone());
        }
    }
    Jv::Obj(out).text()
}

/// One round of `firePushTrigger`'s dialogue.
pub fn fire(text: &str) -> Result<Value, CoreError> {
    let a = args(text)?;
    let key = match a.get("key") {
        Some(Jv::Str(k)) => k.clone(),
        _ => return Err(CoreError::Format("push triggers: a trigger key is a text".into())),
    };
    let k = String::from_utf16_lossy(&key);
    let settings = a.get("settings");
    if !truthy(settings.and_then(|s| s.get(&k))) {
        return Ok(Value::String(obj(vec![("stop", Jv::Bool(true))]).text()));
    }
    let facts = a.get("facts");
    let fact = |n: &str| facts.and_then(|f| match f {
        Jv::Obj(o) if o.contains(n) => Some(o.get(n).cloned().unwrap_or(Jv::Null)),
        _ => None,
    });
    let opts = a.get("opts");
    let opt = |n: &str| opts.and_then(|o| o.get(n)).cloned();
    let Some(child) = fact("child") else {
        return Ok(Value::String(obj(vec![("ask", s("child"))]).text()));
    };
    if child.truthy() && !CHILD_ALLOWED.contains(&k.as_str()) {
        return Ok(Value::String(obj(vec![("stop", Jv::Bool(true))]).text()));
    }
    let cat = category(&key);
    let Some(decision) = fact("decision") else {
        // `opts.senderDeviceId ?? null`.
        let sender = match opt("senderDeviceId") {
            None | Some(Jv::Null) => Jv::Null,
            Some(x) => x,
        };
        return Ok(Value::String(obj(vec![("ask", s("gate")), ("category", cat.map_or_else(mark_undef, s)), ("sender", sender)]).text()));
    };
    if !truthy(decision.get("show")) {
        return Ok(Value::String(obj(vec![("stop", Jv::Bool(true))]).text()));
    }
    let tag = match opt("tag") {
        None | Some(Jv::Null) => Jv::Str([u16s("aregoland-"), key.clone()].concat()),
        Some(t) => t,
    };
    let target = match opt("target") {
        None | Some(Jv::Null) => obj(vec![("screen", s("calendar"))]),
        Some(t) => t,
    };
    let wake = if cat == Some("list") { "list" } else { "task" };
    let go = obj(vec![
        ("wake", s(wake)),
        ("tag", tag),
        ("silent", Jv::Bool(!truthy(decision.get("sound")))),
        ("target", target),
        ("icon", s("/favicon.ico")),
    ]);
    Ok(Value::String(obj(vec![("go", go)]).text()))
}

/// `pushTriggerShownText`'s choice at the preview level: `null` for the
/// caller's own title and body (`full`), else the generic title's key and
/// the body's (`null`: the caller's body).
pub fn shown(key: &str, level: &Value) -> Value {
    if level.as_str() == Some("full") {
        return Value::Null;
    }
    let list = category(&u16s(key)) == Some("list");
    let title = if list { "settings.notifContentGenericListTitle" } else { "settings.notifContentGenericTaskTitle" };
    if level.as_str() == Some("sender") {
        return json!({ "title": title, "body": null });
    }
    json!({ "title": title, "body": if list { "settings.notifContentGenericListBody" } else { "settings.notifContentGenericTaskBody" } })
}

/// The key of a wake kind's words.
fn what_key(what: Option<&Jv>) -> Option<&'static str> {
    match what.and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() {
        Some("calendar") => Some("settings.notifToastNewCalendar"),
        Some("task") => Some("settings.notifToastNewTask"),
        Some("listItem") => Some("settings.notifToastNewListItem"),
        Some("list") => Some("settings.notifToastNewList"),
        _ => None,
    }
}

/// `dayWakeNoticeText`'s form: `kind` (the kind's words alone), `withTitle`
/// (the sender, „<kind>: <title>" with the trimmed title), `sender` (the
/// sender, the kind's words). `what` is the words' key (absent: none).
pub fn wake(text: &str) -> Result<Value, CoreError> {
    let a = args(text)?;
    let o = a.get("opts");
    let g = |n: &str| o.and_then(|x| x.get(n));
    let what = what_key(a.get("what")).map_or_else(mark_undef, s);
    let form = |f: &str, title: Option<Jv>| {
        let mut m = vec![("what", what.clone()), ("form", s(f))];
        if let Some(t) = title {
            m.push(("title", t));
            m.push(("withTitle", s("settings.notifWakeWithTitle")));
        }
        Value::String(obj(m).text())
    };
    if g("level").is_some_and(|l| l.is_str("none")) || !truthy(g("named")) || !truthy(g("senderName")) {
        return Ok(form("kind", None));
    }
    // `opts.objectTitle?.trim()`: a title that is no text has no trim.
    let title: Option<U16> = match g("objectTitle") {
        None | Some(Jv::Null) => None,
        Some(Jv::Str(t)) => Some(trim(t).to_vec()),
        Some(_) => return Err(CoreError::Format("TypeError: opts.objectTitle?.trim is not a function".into())),
    };
    match title {
        Some(t) if !t.is_empty() && g("level").is_some_and(|l| l.is_str("full")) => Ok(form("withTitle", Some(Jv::Str(t)))),
        _ => Ok(form("sender", None)),
    }
}

/// Card 5's part `triggers` (cards module): the day border's questions. The
/// arguments arrive decoded (`undefined` still its mark); the answers go as
/// values.
pub fn day_query(q: &str, a: &Jv) -> Result<Option<Jv>, CoreError> {
    let text_answer = |t: Value| -> Result<Option<Jv>, CoreError> {
        let t = t.as_str().ok_or_else(|| CoreError::Format("push triggers: no text".into()))?.to_string();
        Ok(Jv::parse(&t))
    };
    match q {
        "settings" => {
            let raw = a.get("raw").and_then(Jv::as_str).map(String::from_utf16_lossy);
            Ok(Some(Jv::s(&settings(raw.as_deref()))))
        }
        "fire" => text_answer(fire(&a.text())?),
        "shown" => {
            let key = a.get("key").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
            let level = a.get("level").filter(|l| !matches!(l, Jv::Obj(o) if o.contains(UNDEF))).map_or(Value::Null, Jv::to_value);
            Ok(Some(Jv::from_value(&shown(&key, &level))))
        }
        "wake" => text_answer(wake(&a.text())?),
        other => Err(CoreError::Format(format!("day triggers question: unknown variant `{other}`"))),
    }
}
