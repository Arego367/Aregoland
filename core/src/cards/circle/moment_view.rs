//! What this phone shows of the moments (11.8, card 0.1.105), moved from
//! `moment-hidden.ts`, `moment-on-this-day.ts` and `moment-media-receive.ts`
//! (4000a): three records of this device that never travel —
//!
//! * `aregoland_moments_hidden` — „Ausgeblendet" (1490bw): the people and the
//!   spans of days whose moments this phone no longer shows;
//! * `aregoland_moments_on_this_day` and `…_on_this_day_hidden` — whether „An
//!   diesem Tag" stands on top of „Alle Momente" (1490bh, default on) and the
//!   pictures, days and albums it never shows again;
//! * the six switches of the moments (1490be/bf/bu/bv, 3613): videos over
//!   mobile data, „Original immer holen", the defaults of „Bleibt klein" and
//!   „Ort mitschicken", „Meine mitgeben", „Von anderen annehmen" — each
//!   `"1"` (on) or anything else (off).
//!
//! What stays on the web: the events, whether a moment is hidden or a memory
//! of today (both read the local calendar day of an instant — the device's
//! zone), the child lock in front of „Ort mitschicken", and the receive bound
//! of moment media (`decideMomentMediaReceive`, `momentHeadBytes`): the line
//! asks it for every head before the cards module may stand, over another
//! card's value („Große Dateien laden") and the platform's network type.

use serde_json::{json, Value};

use crate::cards::cooking::jsx;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum ViewQuery {
    /// `loadMomentsHidden()` (JSON text).
    Hidden,
    /// `loadOnThisDayOn()`.
    OnThisDayOn,
    /// `loadOnThisDayHidden()` (JSON text).
    OnThisDayHidden,
    /// The stored switch `name` (see [`switch_key`]).
    Switch { name: String },
}

/// Every value from the web is JSON text (`None` = `undefined`).
#[derive(Debug, Clone)]
pub enum ViewAction {
    /// `hideMomentPerson(person)`.
    HidePerson { person: Option<String> },
    /// `hideMomentPeriod(a, b)`.
    HidePeriod { a: Option<String>, b: Option<String> },
    /// `showMomentPerson(deviceId)`.
    ShowPerson { device_id: Option<String> },
    /// `showMomentPeriod(period)`.
    ShowPeriod { period: Option<String> },
    /// `saveOnThisDayOn(on)`.
    OnThisDayOn { on: bool },
    /// `hideOnThisDay(entry)`.
    HideOnThisDay { entry: Option<String> },
    /// `showOnThisDayAgain(entry)`.
    ShowOnThisDay { entry: Option<String> },
    /// `save…(on)` of the switch `name`.
    Switch { name: String, on: bool },
}

impl ViewQuery {
    pub fn parse(v: Value) -> Result<ViewQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "moment view question")?;
        let q = match q.as_str() {
            "hidden" => ViewQuery::Hidden,
            "onThisDayOn" => ViewQuery::OnThisDayOn,
            "onThisDayHidden" => ViewQuery::OnThisDayHidden,
            "switch" => ViewQuery::Switch { name: m.string("name")? },
            other => return Err(format!("moment view question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl ViewAction {
    pub fn parse(v: Value) -> Result<ViewAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "moment view action")?;
        // The adapter's `circleAct` hands answers on; this part asks none.
        let _ = m.value("answers");
        let a = match op.as_str() {
            "hidePerson" => ViewAction::HidePerson { person: m.opt_string("person")? },
            "hidePeriod" => ViewAction::HidePeriod { a: m.opt_string("a")?, b: m.opt_string("b")? },
            "showPerson" => ViewAction::ShowPerson { device_id: m.opt_string("deviceId")? },
            "showPeriod" => ViewAction::ShowPeriod { period: m.opt_string("period")? },
            "onThisDayOn" => ViewAction::OnThisDayOn { on: m.bool("on")? },
            "hideOnThisDay" => ViewAction::HideOnThisDay { entry: m.opt_string("entry")? },
            "showOnThisDay" => ViewAction::ShowOnThisDay { entry: m.opt_string("entry")? },
            "switch" => ViewAction::Switch { name: m.string("name")?, on: m.bool("on")? },
            other => return Err(format!("moment view action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

/// The key of a switch, by the name the adapter gives it.
fn switch_key(name: &str) -> Result<LocalKey, CoreError> {
    Ok(match name {
        "videoCellular" => keys::AREGOLAND_MOMENTS_VIDEO_CELLULAR,
        "originalAlways" => keys::AREGOLAND_MOMENTS_ORIGINAL_ALWAYS,
        "keepSmallDefault" => keys::AREGOLAND_MOMENTS_KEEP_SMALL_DEFAULT,
        "sendPlaceDefault" => keys::AREGOLAND_MOMENTS_SEND_PLACE_DEFAULT,
        "giveTags" => keys::AREGOLAND_MOMENTS_TAGS_GIVE,
        "takeTags" => keys::AREGOLAND_MOMENTS_TAGS_TAKE,
        other => return Err(CoreError::Format(format!("moment view: no switch `{other}`"))),
    })
}

/// A writer's answer: what it returns, and whether it fired the event.
fn done(ok: bool, told: bool) -> Value {
    json!({ "ok": ok, "told": told })
}

/// `/^\d{4}-\d{2}-\d{2}$/.test(v)` — the value as `String(v)`.
pub fn is_day(v: Option<&Jv>) -> bool {
    let s = jsx::to_js_string(v);
    let d = |u: u16| (0x30..=0x39).contains(&u);
    s.len() == 10 && s.iter().enumerate().all(|(i, &u)| if i == 4 || i == 7 { u == b'-' as u16 } else { d(u) })
}

/// `JSON.parse(readLocal(key) ?? fallback)`; `None` where it throws.
fn parsed(cx: &Context, key: &LocalKey, fallback: &str) -> Option<Jv> {
    Jv::parse(&jsx::read(cx, key).unwrap_or_else(|| fallback.to_string()))
}

fn texts_of(v: Option<&Jv>) -> Option<&[u16]> {
    jsx::as_str(v)
}

// ── „Ausgeblendet" ───────────────────────────────────────────────────────────

/// `loadMomentsHidden()`: the people and spans as stored, the unusable ones
/// left out (a span only with both ends a day and in order).
fn hidden(cx: &Context) -> (Vec<Jv>, Vec<Jv>) {
    let Some(raw) = parsed(cx, &keys::AREGOLAND_MOMENTS_HIDDEN, "null") else {
        return (Vec::new(), Vec::new());
    };
    let people = match jsx::get(Some(&raw), "people") {
        Some(Jv::Arr(list)) => list
            .iter()
            .filter(|p| {
                p.truthy() && texts_of(jsx::get(Some(p), "deviceId")).is_some_and(|d| !d.is_empty()) && texts_of(jsx::get(Some(p), "name")).is_some()
            })
            .cloned()
            .collect(),
        _ => Vec::new(),
    };
    let periods = match jsx::get(Some(&raw), "periods") {
        Some(Jv::Arr(list)) => list
            .iter()
            .filter(|p| {
                let (from, to) = (jsx::get(Some(p), "from"), jsx::get(Some(p), "to"));
                p.truthy() && texts_of(from).is_some() && texts_of(to).is_some() && is_day(from) && is_day(to) && !jsx::lt(to, from)
            })
            .cloned()
            .collect(),
        _ => Vec::new(),
    };
    (people, periods)
}

fn hidden_value(people: Vec<Jv>, periods: Vec<Jv>) -> Jv {
    let mut o = JsObject::new();
    o.set("people", Jv::Arr(people));
    o.set("periods", Jv::Arr(periods));
    Jv::Obj(o)
}

/// `store(state)`: placed (the shelf counts, 0.48) — then the event.
fn store_hidden(cx: &Context, people: Vec<Jv>, periods: Vec<Jv>) -> Value {
    let ok = jsx::place(cx, &keys::AREGOLAND_MOMENTS_HIDDEN, &hidden_value(people, periods).text());
    done(ok, ok)
}

fn hide_person(cx: &Context, person: Option<Jv>) -> Result<Value, CoreError> {
    let (mut people, periods) = hidden(cx);
    let device = jsx::prop(person.as_ref(), "deviceId")?.cloned();
    if people.iter().any(|p| jsx::same(jsx::get(Some(p), "deviceId"), device.as_ref())) {
        return Ok(done(true, false));
    }
    // `person.name.trim() || person.deviceId`
    let name = match jsx::get(person.as_ref(), "name") {
        Some(Jv::Str(s)) => jsx::trim(s).to_vec(),
        _ => return Err(jsx::type_err()),
    };
    let mut o = JsObject::new();
    if let Some(d) = &device {
        o.set("deviceId", d.clone());
    }
    match (name.is_empty(), &device) {
        (false, _) => o.set("name", Jv::Str(name)),
        (true, Some(d)) => o.set("name", d.clone()),
        (true, None) => {}
    }
    people.push(Jv::Obj(o));
    Ok(store_hidden(cx, people, periods))
}

fn hide_period(cx: &Context, a: Option<Jv>, b: Option<Jv>) -> Value {
    if !is_day(a.as_ref()) || !is_day(b.as_ref()) {
        return done(false, false);
    }
    // `a <= b` — the ends in either order.
    let (from, to) = if !jsx::lt(b.as_ref(), a.as_ref()) { (a, b) } else { (b, a) };
    let (people, mut periods) = hidden(cx);
    if periods.iter().any(|p| jsx::same(jsx::get(Some(p), "from"), from.as_ref()) && jsx::same(jsx::get(Some(p), "to"), to.as_ref())) {
        return done(true, false);
    }
    let mut o = JsObject::new();
    if let Some(f) = from {
        o.set("from", f);
    }
    if let Some(t) = to {
        o.set("to", t);
    }
    periods.push(Jv::Obj(o));
    store_hidden(cx, people, periods)
}

fn show_person(cx: &Context, device_id: Option<Jv>) -> Value {
    let (people, periods) = hidden(cx);
    let people = people.into_iter().filter(|p| !jsx::same(jsx::get(Some(p), "deviceId"), device_id.as_ref())).collect();
    store_hidden(cx, people, periods)
}

fn show_period(cx: &Context, period: Option<Jv>) -> Result<Value, CoreError> {
    let (people, periods) = hidden(cx);
    let mut kept = Vec::with_capacity(periods.len());
    for p in periods {
        // `!(p.from === period.from && p.to === period.to)` — `period.from`
        // of `null` throws, but only once a span is looked at.
        let from = jsx::prop(period.as_ref(), "from")?;
        let same = jsx::same(jsx::get(Some(&p), "from"), from) && jsx::same(jsx::get(Some(&p), "to"), jsx::prop(period.as_ref(), "to")?);
        if !same {
            kept.push(p);
        }
    }
    Ok(store_hidden(cx, people, kept))
}

// ── „An diesem Tag" ──────────────────────────────────────────────────────────

/// `loadOnThisDayHidden()`.
fn on_this_day_hidden(cx: &Context) -> Vec<Jv> {
    let Some(Jv::Arr(raw)) = parsed(cx, &keys::AREGOLAND_MOMENTS_ON_THIS_DAY_HIDDEN, "[]") else {
        return Vec::new();
    };
    raw.into_iter()
        .filter(|h| {
            let f = |k: &str| jsx::get(Some(h), k);
            let kind = f("kind");
            (kind.is_some_and(|k| k.is_str("moment")) && texts_of(f("id")).is_some() && matches!(f("year"), Some(Jv::Num(_))))
                || (kind.is_some_and(|k| k.is_str("day")) && texts_of(f("date")).is_some() && is_day(f("date")))
                || (kind.is_some_and(|k| k.is_str("album")) && texts_of(f("name")).is_some_and(|n| !jsx::trim(n).is_empty()))
        })
        .collect()
}

/// `sameEntry(a, b)`: `a` from the list (well formed), `b` the caller's.
fn same_entry(a: &Jv, b: Option<&Jv>) -> Result<bool, CoreError> {
    let f = |k: &str| jsx::get(Some(a), k);
    let b_kind = jsx::prop(b, "kind")?;
    if f("kind").is_some_and(|k| k.is_str("moment")) {
        return Ok(b_kind.is_some_and(|k| k.is_str("moment")) && jsx::same(f("id"), jsx::prop(b, "id")?));
    }
    if f("kind").is_some_and(|k| k.is_str("day")) {
        return Ok(b_kind.is_some_and(|k| k.is_str("day")) && jsx::same(f("date"), jsx::prop(b, "date")?));
    }
    if !b_kind.is_some_and(|k| k.is_str("album")) {
        return Ok(false);
    }
    let a_name = jsx::to_lower(texts_of(f("name")).unwrap_or_default());
    match jsx::prop(b, "name")? {
        Some(Jv::Str(n)) => Ok(a_name == jsx::to_lower(n)),
        _ => Err(jsx::type_err()),
    }
}

fn store_on_this_day_hidden(cx: &Context, list: Vec<Jv>) -> Value {
    let ok = jsx::place(cx, &keys::AREGOLAND_MOMENTS_ON_THIS_DAY_HIDDEN, &Jv::Arr(list).text());
    done(ok, ok)
}

fn hide_on_this_day(cx: &Context, entry: Option<Jv>) -> Result<Value, CoreError> {
    let mut list = on_this_day_hidden(cx);
    for h in &list {
        if same_entry(h, entry.as_ref())? {
            return Ok(done(true, false));
        }
    }
    // `JSON.stringify([...list, entry])`: `undefined` in an array is `null`.
    list.push(entry.unwrap_or(Jv::Null));
    Ok(store_on_this_day_hidden(cx, list))
}

fn show_on_this_day(cx: &Context, entry: Option<Jv>) -> Result<Value, CoreError> {
    let mut kept = Vec::new();
    for h in on_this_day_hidden(cx) {
        if !same_entry(&h, entry.as_ref())? {
            kept.push(h);
        }
    }
    Ok(store_on_this_day_hidden(cx, kept))
}

// ── The faces ────────────────────────────────────────────────────────────────

fn value(t: Option<String>) -> Result<Option<Jv>, CoreError> {
    jsx::parse_opt(t.as_deref())
}

pub fn query(cx: &Context, q: ViewQuery) -> Result<Value, CoreError> {
    Ok(match q {
        ViewQuery::Hidden => {
            let (people, periods) = hidden(cx);
            Value::String(hidden_value(people, periods).text())
        }
        ViewQuery::OnThisDayOn => Value::Bool(jsx::read(cx, &keys::AREGOLAND_MOMENTS_ON_THIS_DAY).as_deref() != Some("0")),
        ViewQuery::OnThisDayHidden => Value::String(Jv::Arr(on_this_day_hidden(cx)).text()),
        ViewQuery::Switch { name } => Value::Bool(jsx::read(cx, &switch_key(&name)?).as_deref() == Some("1")),
    })
}

pub fn act(cx: &Context, a: ViewAction) -> Result<Value, CoreError> {
    match a {
        ViewAction::HidePerson { person } => hide_person(cx, value(person)?),
        ViewAction::HidePeriod { a, b } => Ok(hide_period(cx, value(a)?, value(b)?)),
        ViewAction::ShowPerson { device_id } => Ok(show_person(cx, value(device_id)?)),
        ViewAction::ShowPeriod { period } => show_period(cx, value(period)?),
        ViewAction::OnThisDayOn { on } => {
            let ok = jsx::place(cx, &keys::AREGOLAND_MOMENTS_ON_THIS_DAY, if on { "1" } else { "0" });
            Ok(done(ok, ok))
        }
        ViewAction::HideOnThisDay { entry } => hide_on_this_day(cx, value(entry)?),
        ViewAction::ShowOnThisDay { entry } => show_on_this_day(cx, value(entry)?),
        ViewAction::Switch { name, on } => {
            // `writeLocal`: what the store does with it is the store door's.
            jsx::write(cx, &switch_key(&name)?, if on { "1" } else { "0" });
            Ok(Value::Null)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_form() {
        assert!(is_day(Some(&Jv::s("2026-10-28"))));
        for odd in ["2026-1-28", "2026-10-280", "2026/10/28", "２０２６-10-28", ""] {
            assert!(!is_day(Some(&Jv::s(odd))), "{odd}");
        }
        assert!(is_day(Some(&Jv::Arr(vec![Jv::s("2026-10-28")]))));
    }
}
