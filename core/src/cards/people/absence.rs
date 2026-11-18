//! The absence a person enters in Mein Profil and shows to chosen contacts
//! (card 4, 1827; 4458g), moved into the core from
//! `src/app/lib/contact-absence.ts` and `contact-absence-store.ts`.
//!
//! * **A day** is `YYYY-MM-DD` that exists — as JavaScript's `Date` reads it,
//!   so a year below 100 is no day (`new Date(99, …)` is 1999).
//! * **My entries** (the profile's `absences`): an id, two days in order, the
//!   text trimmed to 80 units, the audience cleaned (`only`/`except`, else
//!   `all`; lists and contacts texts of 1–200 units, each once); at most 20.
//! * **What a contact sent** is checked the same way before it is stored —
//!   the audience never travels, an empty text falls away, nothing usable =
//!   no field (which is how an absence is withdrawn).
//! * **Who gets it:** `all` everyone, `only` a named contact or a member of
//!   a named list, `except` everyone else; what a contact gets today is every
//!   entry not ended whose audience includes him, without the audience.
//! * **What the contact sees:** the running one, else the next (by first
//!   day); ended ones are gone by themselves.
//! * **The hold** of a sending's 7-day clock: to the end of the last day of
//!   an absence that has begun by then, chained over absences without a gap.
//! * **A person's absences:** over his devices, the newest snapshot that
//!   carries the field wins (the first on a tie).
//! * **„Hinweis ausblenden"** above a chat (`aregoland_absence_line_hidden`):
//!   one day — the past days' marks go with the next one.
//! * **When a contact blocked me** his absences go: each snapshot that had
//!   some is written again without them, one millisecond newer.
//!
//! What stays on the web: the device's zone (a day's local midnights in ms,
//! today's date), `Date.parse` of the stamps, the delivery index's devices,
//! the shared-profile store and its writes, the dates' formatting (`Intl`),
//! a new entry's random id.

use serde_json::{json, Value};

use super::js;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{num_value, u16s, Jv};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

pub const TEXT_MAX: usize = 80;
pub const MAX_ENTRIES: usize = 20;
const ID_MAX: usize = 200;

#[derive(Debug, Clone)]
pub enum Query {
    Consts {},
    IsDay { s: String },
    CleanAudience { raw: String },
    ReadOwn { raw: String },
    Sanitize { raw: String },
    Includes { audience: String, id: String, categories: String },
    ForRecipient { own: String, id: String, categories: String, today: String },
    Pick { list: String, today: String },
    AbsentToday { list: String, today: String },
    /// `absenceHoldUntil` — `days` the entries' `[start of first day, end of last day]` in ms.
    Hold { days: Vec<(f64, f64)>, tries_until: f64 },
    /// `absencesOfPerson` — `snaps` per device of the person, in order:
    /// `null` (no snapshot) or `{at, absences}` (`at` as `Date.parse` read it).
    OfPerson { snaps: String },
    Hidden { id: String, today: String },
    /// `forgetAbsenceOf` — `snaps` `[{id, has, at}]`: which snapshots to write again, and their stamp.
    ForgetPlan { snaps: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    Hide { id: String, today: String },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "consts" => Query::Consts {},
        "isDay" => Query::IsDay { s: m.string("s")? },
        "cleanAudience" => Query::CleanAudience { raw: m.string("raw")? },
        "readOwn" => Query::ReadOwn { raw: m.string("raw")? },
        "sanitize" => Query::Sanitize { raw: m.string("raw")? },
        "includes" => Query::Includes { audience: m.string("audience")?, id: m.string("deviceId")?, categories: m.string("categories")? },
        "forRecipient" => Query::ForRecipient { own: m.string("own")?, id: m.string("deviceId")?, categories: m.string("categories")?, today: m.string("today")? },
        "pick" => Query::Pick { list: m.string("list")?, today: m.string("today")? },
        "absentToday" => Query::AbsentToday { list: m.string("list")?, today: m.string("today")? },
        "hold" => Query::Hold {
            days: m
                .list("days")?
                .into_iter()
                .map(|d| match d.as_array().map(|p| (p.first().and_then(Value::as_f64), p.get(1).and_then(Value::as_f64))) {
                    Some((Some(a), Some(b))) => Ok((a, b)),
                    _ => Err("`days` holds no [start, end]".to_string()),
                })
                .collect::<Result<_, _>>()?,
            tries_until: m.number("triesUntil")?,
        },
        "ofPerson" => Query::OfPerson { snaps: m.string("snaps")? },
        "hidden" => Query::Hidden { id: m.string("deviceId")?, today: m.string("today")? },
        "forgetPlan" => Query::ForgetPlan { snaps: m.string("snaps")? },
        other => return Err(format!("people query: unknown variant `absence.{other}`")),
    })
}

pub fn action_of(op: &str, m: &mut Members) -> Result<Action, String> {
    Ok(match op {
        "hide" => Action::Hide { id: m.string("deviceId")?, today: m.string("today")? },
        other => return Err(format!("people action: unknown variant `absence.{other}`")),
    })
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o: JsObject<Jv> = Jv::obj();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn leap(y: i64) -> bool {
    y % 4 == 0 && (y % 100 != 0 || y % 400 == 0)
}

/// `isIsoDay(s)`.
pub fn is_day(s: Option<&Jv>) -> bool {
    let Some(Jv::Str(u)) = s else { return false };
    let digit = |c: u16| (b'0' as u16..=b'9' as u16).contains(&c);
    if u.len() != 10 || u[4] != b'-' as u16 || u[7] != b'-' as u16 || ![0, 1, 2, 3, 5, 6, 8, 9].iter().all(|&i| digit(u[i])) {
        return false;
    }
    let n = |a: usize, b: usize| u[a..b].iter().fold(0i64, |acc, &c| acc * 10 + (c - b'0' as u16) as i64);
    let (y, m, d) = (n(0, 4), n(5, 7), n(8, 10));
    // `new Date(y, …)` reads a year below 100 as 19xx: never the same day.
    if y < 100 || !(1..=12).contains(&m) || d < 1 {
        return false;
    }
    let dim = match m {
        2 if leap(y) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    d <= dim
}

fn clean_text(raw: Option<&Jv>) -> Jv {
    match raw {
        Some(Jv::Str(s)) => {
            let t = text::trim(s);
            Jv::Str(t[..t.len().min(TEXT_MAX)].to_vec())
        }
        _ => Jv::s(""),
    }
}

fn clean_ids(raw: Option<&Jv>) -> Jv {
    let Some(Jv::Arr(a)) = raw else { return Jv::Arr(Vec::new()) };
    let mut out: Vec<Jv> = Vec::new();
    for v in a {
        if let Jv::Str(s) = v {
            if !s.is_empty() && s.len() <= ID_MAX && !out.iter().any(|x| x == v) {
                out.push(v.clone());
            }
        }
    }
    Jv::Arr(out)
}

fn audience_all() -> Jv {
    obj(vec![("mode", Jv::s("all")), ("lists", Jv::Arr(Vec::new())), ("contacts", Jv::Arr(Vec::new()))])
}

pub fn clean_audience(raw: Option<&Jv>) -> Jv {
    let Some(r) = raw.filter(|r| r.truthy() && matches!(r, Jv::Obj(_) | Jv::Arr(_))) else { return audience_all() };
    let mode = match r.get("mode") {
        Some(m) if m.is_str("only") || m.is_str("except") => m.clone(),
        _ => Jv::s("all"),
    };
    obj(vec![("mode", mode), ("lists", clean_ids(r.get("lists"))), ("contacts", clean_ids(r.get("contacts")))])
}

/// The checks both readers share: an id, two days in order.
fn entry_ok(x: &Jv, id_max: Option<usize>) -> bool {
    let Some(Jv::Str(id)) = x.get("id") else { return false };
    if id.is_empty() || id_max.is_some_and(|m| id.len() > m) {
        return false;
    }
    let (from, until) = (x.get("from"), x.get("until"));
    if !is_day(from) || !is_day(until) {
        return false;
    }
    // `x.until < x.from` — two day texts.
    !(js::as_str(until) < js::as_str(from))
}

fn is_record(e: &Jv) -> bool {
    e.truthy() && matches!(e, Jv::Obj(_) | Jv::Arr(_))
}

pub fn read_own(raw: &Jv) -> Vec<Jv> {
    let Jv::Arr(a) = raw else { return Vec::new() };
    let mut out = Vec::new();
    for x in a {
        if !is_record(x) || !entry_ok(x, None) {
            continue;
        }
        out.push(obj(vec![
            ("id", x.get("id").cloned().unwrap_or(Jv::Null)),
            ("from", x.get("from").cloned().unwrap_or(Jv::Null)),
            ("until", x.get("until").cloned().unwrap_or(Jv::Null)),
            ("text", clean_text(x.get("text"))),
            ("audience", clean_audience(x.get("audience"))),
        ]));
        if out.len() >= MAX_ENTRIES {
            break;
        }
    }
    out
}

/// A shared entry: dates, and the text only when there is one.
fn shared(x: &Jv, text_of: Jv) -> Jv {
    let mut members = vec![
        ("id", x.get("id").cloned().unwrap_or(Jv::Null)),
        ("from", x.get("from").cloned().unwrap_or(Jv::Null)),
        ("until", x.get("until").cloned().unwrap_or(Jv::Null)),
    ];
    if text_of.truthy() {
        members.push(("text", text_of));
    }
    obj(members)
}

pub fn sanitize(raw: &Jv) -> Option<Vec<Jv>> {
    let Jv::Arr(a) = raw else { return None };
    let mut out = Vec::new();
    for x in a {
        if !is_record(x) || !entry_ok(x, Some(ID_MAX)) {
            continue;
        }
        out.push(shared(x, clean_text(x.get("text"))));
        if out.len() >= MAX_ENTRIES {
            break;
        }
    }
    (!out.is_empty()).then_some(out)
}

pub fn includes(audience: &Jv, id: &str, categories: &[Jv]) -> Result<bool, CoreError> {
    let mode = js::prop(Some(audience), "mode")?;
    if mode.is_some_and(|m| m.is_str("all")) {
        return Ok(true);
    }
    let me = Jv::s(id);
    let contacts = js::prop(Some(audience), "contacts")?.ok_or_else(js::type_err)?;
    let lists = js::prop(Some(audience), "lists")?.ok_or_else(js::type_err)?;
    let mut named = js::includes(contacts, Some(&me))?;
    if !named {
        for c in categories {
            if js::includes(lists, Some(c))? {
                named = true;
                break;
            }
        }
    }
    Ok(if mode.is_some_and(|m| m.is_str("only")) { named } else { !named })
}

fn str_of(v: Option<&Jv>) -> Vec<u16> {
    js::as_str(v).map(<[u16]>::to_vec).unwrap_or_default()
}

pub fn pick(list: &Jv, today: &str) -> Jv {
    let Jv::Arr(a) = list else { return Jv::Null };
    if a.is_empty() {
        return Jv::Null;
    }
    let t = u16s(today);
    let mut open: Vec<&Jv> = a.iter().filter(|x| str_of(x.get("until")) >= t).collect();
    open.sort_by(|x, y| str_of(x.get("from")).cmp(&str_of(y.get("from"))));
    if let Some(r) = open.iter().find(|x| str_of(x.get("from")) <= t) {
        return obj(vec![("absence", (*r).clone()), ("running", Jv::Bool(true))]);
    }
    match open.first() {
        Some(n) => obj(vec![("absence", (*n).clone()), ("running", Jv::Bool(false))]),
        None => Jv::Null,
    }
}

pub fn hold(days: &[(f64, f64)], tries_until: f64) -> Option<f64> {
    if days.is_empty() {
        return None;
    }
    let mut until = tries_until;
    let mut held = false;
    for _ in 0..=days.len() {
        let mut next = until;
        for &(start, end) in days {
            if start <= until && end > next {
                next = end;
            }
        }
        if next == until {
            break;
        }
        until = next;
        held = true;
    }
    held.then_some(until)
}

fn read_hidden(cx: &Context) -> JsObject<Jv> {
    match js::read(cx, &keys::AREGOLAND_ABSENCE_LINE_HIDDEN).as_deref().map(js::parse_stored) {
        Some(Some(Jv::Obj(o))) => o,
        // `JSON.parse(readLocal(key) ?? "{}")`: nothing stored is `{}` too.
        _ => Jv::obj(),
    }
}

fn texts(t: &str) -> Result<Vec<Jv>, CoreError> {
    match js::parse(t)? {
        Jv::Arr(a) => Ok(a),
        _ => Err(CoreError::Format("absence: a list was expected".into())),
    }
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Consts {} => json!(obj(vec![("text", Jv::Num(TEXT_MAX as f64)), ("entries", Jv::Num(MAX_ENTRIES as f64)), ("all", audience_all())]).text()),
        Query::IsDay { s } => json!(is_day(Some(&js::parse(&s)?))),
        Query::CleanAudience { raw } => json!(clean_audience(Some(&js::parse(&raw)?)).text()),
        Query::ReadOwn { raw } => json!(Jv::Arr(read_own(&js::parse(&raw)?)).text()),
        Query::Sanitize { raw } => json!(sanitize(&js::parse(&raw)?).map_or(Jv::Null, Jv::Arr).text()),
        Query::Includes { audience, id, categories } => json!(includes(&js::parse(&audience)?, &id, &texts(&categories)?)?),
        Query::ForRecipient { own, id, categories, today } => {
            let cats = texts(&categories)?;
            let t = u16s(&today);
            let mut out = Vec::new();
            for a in texts(&own)? {
                if str_of(a.get("until")) >= t && includes(a.get("audience").unwrap_or(&Jv::Null), &id, &cats)? {
                    out.push(shared(&a, a.get("text").cloned().unwrap_or(Jv::Null)));
                }
            }
            json!(Jv::Arr(out).text())
        }
        Query::Pick { list, today } => json!(pick(&js::parse(&list)?, &today).text()),
        Query::AbsentToday { list, today } => {
            let shown = pick(&js::parse(&list)?, &today);
            json!(if matches!(shown.get("running"), Some(Jv::Bool(true))) { shown } else { Jv::Null }.text())
        }
        Query::Hold { days, tries_until } => hold(&days, tries_until).map_or(Value::Null, num_value),
        Query::OfPerson { snaps } => {
            let mut best: Option<(f64, Vec<Jv>)> = None;
            for s in texts(&snaps)? {
                if matches!(s, Jv::Null) {
                    continue;
                }
                let at = js::number(s.get("at"));
                if best.as_ref().is_some_and(|(b, _)| *b >= at) {
                    continue;
                }
                best = Some((at, sanitize(s.get("absences").unwrap_or(&Jv::Null)).unwrap_or_default()));
            }
            json!(Jv::Arr(best.map(|(_, l)| l).unwrap_or_default()).text())
        }
        Query::Hidden { id, today } => json!(read_hidden(cx).get(&id).is_some_and(|v| v.is_str(&today))),
        Query::ForgetPlan { snaps } => {
            let mut out = Vec::new();
            for s in texts(&snaps)? {
                if !matches!(s.get("has"), Some(Jv::Bool(true))) {
                    continue;
                }
                let at = js::number(s.get("at")) + 1.0;
                out.push(json!([s.get("id").map_or(Value::Null, Jv::to_value), crate::js::iso(at as i64)]));
            }
            json!(out)
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<Value, CoreError> {
    match a {
        Action::Hide { id, today } => {
            let mut kept: JsObject<Jv> = Jv::obj();
            for (k, v) in read_hidden(cx).iter() {
                if v.is_str(&today) {
                    kept.set(k, v.clone());
                }
            }
            kept.set(&id, Jv::s(&today));
            js::write(cx, &keys::AREGOLAND_ABSENCE_LINE_HIDDEN, &Jv::Obj(kept).text());
            Ok(Value::Null)
        }
    }
}
