//! What a new appointment starts with (card 5 5.4.3, 4477acn): the person's
//! stored defaults `aregoland_calendar_event_defaults`, read and written for
//! the web's form and the native one.
//!
//! * The stored record keeps its old shape: `duration` (with
//!   `customDurationMinutes`), ONE reminder (`reminder` with
//!   `customReminderMinutes`), `recurrence` („Alle 1 Woche" is `WEEKLY`,
//!   anything else `custom` with interval and unit), `color`, `label`.
//! * Read, every field stands: without a stored value, or with one the form
//!   does not know, the built-in one — one hour, no reminder (Support #101:
//!   nobody gets a reminder unasked), no repetition, blue, no label.
//! * They hold for a NEW appointment only. A stored one shows what it holds:
//!   one without a label must not take on the default label by being edited.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text::trim;
use crate::viewmodel::Context;

use super::js::{def, to_num, undef, R};
use super::{events, store};

const DURATIONS: [&str; 6] = ["15min", "30min", "1h", "2h", "allday", "custom"];
const REMINDERS: [&str; 5] = ["10min", "30min", "1h", "1day", "custom"];
/// The form's repeat units and their rule frequency (`recurrenceUnitToFreq`).
const UNITS: [(&str, &str); 4] = [("days", "DAILY"), ("weeks", "WEEKLY"), ("months", "MONTHLY"), ("years", "YEARLY")];
/// What „Eigene" starts at when no minutes are stored.
const CUSTOM_DURATION: f64 = 60.0;
const CUSTOM_REMINDER: f64 = 15.0;

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// The value when it is one of `known`.
fn known(v: Option<&Jv>, known: &[&'static str]) -> Option<&'static str> {
    let v = def(v)?;
    known.iter().find(|k| v.is_str(k)).copied()
}

/// A whole number from one up, else `or`.
fn count(v: Option<&Jv>, or: f64) -> f64 {
    match def(v) {
        Some(Jv::Num(n)) if n.is_finite() && *n >= 1.0 => n.floor(),
        _ => or,
    }
}

fn unit(v: Option<&Jv>) -> &'static str {
    known(v, &UNITS.map(|u| u.0)).unwrap_or("weeks")
}

/// A text that says something, trimmed.
fn text(v: Option<&Jv>) -> Option<Jv> {
    let t = trim(def(v)?.as_str()?);
    (!t.is_empty()).then(|| Jv::Str(t.to_vec()))
}

/// `{duration, customDurationMinutes, reminders, repeat: {on, n, unit}, color, label}`.
pub fn load(cx: &Context) -> Jv {
    let stored = store::read(cx, &keys::AREGOLAND_CALENDAR_EVENT_DEFAULTS).and_then(|t| events::parse_stored(&t)).unwrap_or(Jv::Null);
    let g = |k: &str| stored.get(k);
    let reminders = match known(g("reminder"), &REMINDERS) {
        None => Vec::new(),
        Some("custom") => vec![obj(vec![("preset", Jv::s("custom")), ("customMinutes", Jv::Num(count(g("customReminderMinutes"), CUSTOM_REMINDER)))])],
        Some(p) => vec![obj(vec![("preset", Jv::s(p))])],
    };
    let (on, n, every) = match def(g("recurrence")) {
        Some(r) if r.is_str("custom") => (true, count(g("customRecurrenceInterval"), 1.0), unit(g("customRecurrenceUnit"))),
        Some(r) => UNITS.iter().find(|u| r.is_str(u.1)).map_or((false, 1.0, "weeks"), |u| (true, 1.0, u.0)),
        None => (false, 1.0, "weeks"),
    };
    obj(vec![
        ("duration", Jv::s(known(g("duration"), &DURATIONS).unwrap_or("1h"))),
        ("customDurationMinutes", Jv::Num(count(g("customDurationMinutes"), CUSTOM_DURATION).min(1440.0))),
        ("reminders", Jv::Arr(reminders)),
        ("repeat", obj(vec![("on", Jv::Bool(on)), ("n", Jv::Num(n)), ("unit", Jv::s(every))])),
        ("color", text(g("color")).unwrap_or_else(|| Jv::s("blue"))),
        ("label", text(g("label")).unwrap_or_else(|| Jv::Str(u16s("")))),
    ])
}

/// „Als Standard speichern": the form's values in the shape [`load`] answers.
/// Of several reminders the first is kept. `true` when the store took it.
pub fn save(cx: &Context, form: &Jv) -> R<Jv> {
    let g = |k: &str| def(form.get(k));
    let duration = known(g("duration"), &DURATIONS).unwrap_or("1h");
    let first = match g("reminders") {
        Some(Jv::Arr(a)) => a.first(),
        _ => None,
    };
    let reminder = known(first.and_then(|r| r.get("preset")), &REMINDERS).unwrap_or("none");
    let repeat = g("repeat");
    let r = |k: &str| repeat.and_then(|x| def(x.get(k)));
    let on = matches!(r("on"), Some(Jv::Bool(true)));
    let n = count(r("n").map(|x| Jv::Num(to_num(Some(x)))).as_ref(), 1.0);
    let every = unit(r("unit"));
    let recurrence = match (on, n == 1.0) {
        (false, _) => "none",
        (true, true) => UNITS.iter().find(|u| u.0 == every).map_or("WEEKLY", |u| u.1),
        (true, false) => "custom",
    };
    let only = |yes: bool, v: Jv| if yes { v } else { undef() };
    let record = obj(vec![
        ("duration", Jv::s(duration)),
        ("customDurationMinutes", only(duration == "custom", Jv::Num(count(g("customDurationMinutes"), CUSTOM_DURATION)))),
        ("reminder", Jv::s(reminder)),
        ("customReminderMinutes", only(reminder == "custom", Jv::Num(count(first.and_then(|x| x.get("customMinutes")), CUSTOM_REMINDER)))),
        ("recurrence", Jv::s(recurrence)),
        ("customRecurrenceInterval", only(recurrence == "custom", Jv::Num(n))),
        ("customRecurrenceUnit", only(recurrence == "custom", Jv::s(every))),
        ("color", text(g("color")).unwrap_or_else(|| Jv::s("blue"))),
        ("label", text(g("label")).unwrap_or_else(undef)),
    ]);
    let line = store::stringify(&record).unwrap_or_default();
    Ok(Jv::Bool(store::write(cx, &keys::AREGOLAND_CALENDAR_EVENT_DEFAULTS, &line)))
}
