//! The birthdays of Alltag (5.11, 3240w, 3300f, 2944b #20) and the one-time
//! end of the in-app calendar subscriptions (5.31, 3791), moved from
//! `src/app/lib/calendar-birthdays.ts`, `calendar-birthday-sources.ts` and
//! `calendar-subscriptions.ts` (cover 4027, card 5 part 10).
//!
//! Part `birthdays`: the date rules of a calendar birthday („MM-DD", maybe a
//! year) — the days of a month, whether a day exists, „TT.MM." and
//! „TT.MM.JJJJ" read, the day it stands on in a year (29 February on 28
//! February in a non-leap year), the age today and the next one, the day a
//! reminder rule fires on the device's zone; the hand-entered birthdays
//! `aregoland_calendar_birthdays` (read past the shelf, anything that is no
//! list is `[]`), one entered and one removed; the birthdays from contacts
//! (my own note on the contact wins, else what the contact shares) and what
//! the Alltag shows (none while Settings → Alltag switches them off, an old
//! imported copy stands back where its contact carries a birthday).
//!
//! Part `subs`: the old subscription stores dropped once, the notice marker
//! `aregoland_calendar_subs_ended` („pending" until „Verstanden", then
//! „seen").
//!
//! What stays on the web: the contacts, my notes on them, what they share and
//! the name a contact shows (card 4 — the adapter hands them in per
//! contact), the zone (`local-zone.ts`), a new birthday's id and time
//! (random and the clock), the change events, the sending to the own
//! devices (pot `cal_birthday`) and the source events the views listen to.
//!
//! A fix against the web code (4027): what a contact shares was taken as it
//! lay in the store — a state from before the receive check (2943) could
//! carry `{day: {…}, month: [1, 2], year: {…}}`, which became the birthday
//! „1,2-[object Object]" with an object as its year, and that went on into
//! the ages, the reminders and the .ics export. Only whole numbers in range
//! count now, as card 4's receive check reads them (`sanitizeSharedBirthday`:
//! day 1–31, month 1–12, year 1–9999); the web got the fix in the same cover.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::viewmodel::{Context, CoreError};

use super::bookings::{filter, list, position};
use super::js::{self, def, get, gt, pad0, parse_int, same_value_zero, string, to_num, to_str, truthy, undef, R};
use super::reminders::{birthday_reminder_at, Zone};
use super::{arg, layout, store};

/// The id prefix of a contact's birthday — never stored, never sent.
const CONTACT_PREFIX: &str = "contact-";

fn unknown(part: &str, q: &str) -> CoreError {
    CoreError::Format(format!("day {part} question: unknown variant `{q}`"))
}

// ── the date rules ─────────────────────────────────────────────────────────

/// `isLeapYear(year)` with `%` on the number the value is.
fn leap(year: Option<&Jv>) -> bool {
    let y = to_num(year);
    (y % 4.0 == 0.0 && y % 100.0 != 0.0) || y % 400.0 == 0.0
}

/// `x === n` for a number literal.
fn is_num(v: Option<&Jv>, n: f64) -> bool {
    matches!(def(v), Some(Jv::Num(x)) if *x == n)
}

/// `daysInMonth(month, year?)`.
pub fn days_in_month(month: Option<&Jv>, year: Option<&Jv>) -> f64 {
    if is_num(month, 2.0) {
        return if def(year).is_none() || leap(year) { 29.0 } else { 28.0 };
    }
    // `[4, 6, 9, 11].includes(month)`: SameValueZero, so only a number.
    if [4.0, 6.0, 9.0, 11.0].iter().any(|n| is_num(month, *n)) {
        30.0
    } else {
        31.0
    }
}

/// `Number.isInteger(v)`.
fn integer(v: Option<&Jv>) -> Option<f64> {
    match def(v) {
        Some(Jv::Num(n)) if n.is_finite() && n.trunc() == *n => Some(*n),
        _ => None,
    }
}

/// `isValidDayMonth(day, month, year?)`.
pub fn valid_day_month(day: Option<&Jv>, month: Option<&Jv>, year: Option<&Jv>) -> bool {
    let (Some(d), Some(m)) = (integer(day), integer(month)) else { return false };
    if !(1.0..=12.0).contains(&m) || d < 1.0 {
        return false;
    }
    d <= days_in_month(month, year)
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `parseBirthdayDE(str)`: `{ day, month, year }` (the year `undefined`
/// where none is given) or `null` for a day that does not exist.
pub fn parse_de(text: Option<&Jv>) -> R<Jv> {
    let s = string(text, "split")?;
    let parts = js::split(s, b'.' as u16);
    if parts.len() < 2 {
        return Ok(Jv::Null);
    }
    let day = parse_int(&parts[0]);
    let month = parse_int(&parts[1]);
    let raw_year = match parts.get(2) {
        Some(p) if !p.is_empty() => parse_int(p),
        _ => f64::NAN,
    };
    let year = if raw_year.is_finite() && raw_year > 0.0 { Jv::Num(raw_year) } else { undef() };
    let (d, m) = (Jv::Num(day), Jv::Num(month));
    if !valid_day_month(Some(&d), Some(&m), def(Some(&year))) {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![("day", d), ("month", m), ("year", year)]))
}

/// `String(n).padStart(2, '0')`.
fn pad2(v: Option<&Jv>) -> String {
    pad0(&js::text(&to_str(v)), 2)
}

/// `birthdayDateInYear(mmdd, year)`: "YYYY-MM-DD", or `None`.
pub fn date_in_year(mmdd: Option<&Jv>, year: Option<&Jv>) -> R<Option<U16>> {
    let parts: Vec<Jv> = js::split(string(mmdd, "split")?, b'-' as u16).iter().map(|p| Jv::Num(parse_int(p))).collect();
    let (mm, dd) = (parts.first(), parts.get(1));
    if !valid_day_month(dd, mm, None) {
        return Ok(None);
    }
    let day = if is_num(mm, 2.0) && is_num(dd, 29.0) && !leap(year) { Jv::Num(28.0) } else { dd.cloned().unwrap_or_else(undef) };
    Ok(Some(u16s(&format!("{}-{}-{}", pad0(&js::text(&to_str(year)), 4), pad2(mm), pad2(Some(&day))))))
}

/// `birthdayAges(mmdd, birthYear, now)`: the local year and day of `now`
/// handed in (`year`, `today` as `toDateStr` writes it).
pub fn ages(mmdd: Option<&Jv>, birth_year: Option<&Jv>, year: Option<&Jv>, today: Option<&Jv>) -> R<Jv> {
    if !truthy(birth_year) {
        return Ok(Jv::Null);
    }
    let Some(this_year) = date_in_year(mmdd, year)? else { return Ok(Jv::Null) };
    // Strictly `>`: on the birthday itself the new age holds (§5.47).
    let future = gt(Some(&Jv::Str(this_year)), today);
    let turns = to_num(year) - to_num(birth_year);
    let current = if future { turns - 1.0 } else { turns };
    if current < 0.0 {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![("current", Jv::Num(current)), ("next", Jv::Num(current + 1.0))]))
}

// ── the hand-entered birthdays ─────────────────────────────────────────────

/// `loadOwnBirthdays()`: `readLocalList` — anything that is no list is `[]`.
pub fn own(cx: &Context) -> Vec<Jv> {
    match store::read(cx, &keys::AREGOLAND_CALENDAR_BIRTHDAYS).as_deref() {
        Some(t) if !t.is_empty() => match Jv::parse(t) {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

fn write_own(cx: &Context, all: Vec<Jv>) -> bool {
    store::stringify(&Jv::Arr(all)).is_some_and(|t| store::write(cx, &keys::AREGOLAND_CALENDAR_BIRTHDAYS, &t))
}

/// `addOwnBirthday(input)`: only name and date (and the year when known);
/// the id and the time come from the adapter. `null` for an empty name or
/// where the store refused it.
fn add(cx: &Context, input: Option<&Jv>, id: Option<&Jv>, updated_at: Option<&Jv>) -> R<Jv> {
    let name = crate::jsv::text::trim(string(get(input, "name")?, "trim")?).to_vec();
    if name.is_empty() {
        return Ok(Jv::Null);
    }
    let mut members = vec![("id", def(id).cloned().unwrap_or_else(undef)), ("name", Jv::Str(name)), ("date", get(input, "date")?.cloned().unwrap_or_else(undef))];
    let year = get(input, "year")?;
    if truthy(year) {
        members.push(("year", year.cloned().unwrap()));
    }
    members.push(("reminders", Jv::Arr(Vec::new())));
    members.push(("updatedAt", def(updated_at).cloned().unwrap_or_else(undef)));
    let bd = obj(members);
    let mut all = own(cx);
    all.push(bd.clone());
    Ok(if write_own(cx, all) { bd } else { Jv::Null })
}

/// „3112" and „31121980" as „31.12." and „31.12.1980": the digit keyboard of
/// a phone may have no point (4477ahf). Anything else stays as typed.
fn with_points(s: &[u16]) -> Vec<u16> {
    let digits = s.iter().all(|c| (0x30..=0x39).contains(c));
    if !digits || (s.len() != 4 && s.len() != 8) {
        return s.to_vec();
    }
    let point = [b'.' as u16];
    [&s[..2], &point[..], &s[2..4], &point[..], &s[4..]].concat()
}

/// A birthday typed by hand (4477ahf): `{ birthday }`, or `{ problem }` =
/// `name` (none given), `date` (no day there is, `TT.MM.` or `TT.MM.JJJJ`)
/// or `store`.
fn enter(cx: &Context, name: Option<&Jv>, typed: Option<&Jv>, id: Option<&Jv>, updated_at: Option<&Jv>) -> R<Jv> {
    let problem = |p: &str| Ok(obj(vec![("problem", Jv::s(p))]));
    if crate::jsv::text::trim(string(name, "trim")?).is_empty() {
        return problem("name");
    }
    let parsed = parse_de(Some(&Jv::Str(with_points(crate::jsv::text::trim(string(typed, "trim")?)))))?;
    if !parsed.truthy() {
        return problem("date");
    }
    let date = Jv::Str(u16s(&format!("{}-{}", pad2(parsed.get("month")), pad2(parsed.get("day")))));
    let mut input = vec![("name", name.cloned().unwrap_or_else(undef)), ("date", date)];
    if let Some(y) = parsed.get("year").filter(|y| y.truthy()) {
        input.push(("year", y.clone()));
    }
    let bd = add(cx, Some(&obj(input)), id, updated_at)?;
    if bd.truthy() { Ok(obj(vec![("birthday", bd)])) } else { problem("store") }
}

/// `removeOwnBirthday(id)`: whether it was there (then it is written out).
fn remove(cx: &Context, id: Option<&Jv>) -> R<bool> {
    let all = own(cx);
    let next = filter(&all, |b| Ok(!js::same(get(Some(b), "id")?, id)))?;
    if next.len() == all.len() {
        return Ok(false);
    }
    write_own(cx, next);
    Ok(true)
}

// ── from contacts, and what the Alltag shows ───────────────────────────────

/// `int(x, min, max)` of card 4's receive check.
fn int_in(v: Option<&Jv>, min: f64, max: f64) -> Option<f64> {
    integer(v).filter(|n| *n >= min && *n <= max)
}

/// `contactBirthdays()` over what the adapter gathered per contact:
/// `{deviceId, name, note, shared}`.
pub fn from_contacts(contacts: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for c in list(def(contacts).unwrap_or(&Jv::Null), "map")? {
        let note = get(Some(c), "note")?;
        let parsed = if truthy(note) { parse_de(note)? } else { Jv::Null };
        let (day, month, year): (Jv, Jv, Option<Jv>);
        if parsed.truthy() {
            day = get(Some(&parsed), "day")?.cloned().unwrap_or_else(undef);
            month = get(Some(&parsed), "month")?.cloned().unwrap_or_else(undef);
            year = get(Some(&parsed), "year")?.cloned();
        } else {
            // `sanitizeSharedBirthday` (card 4): only whole numbers in range.
            let shared = get(Some(c), "shared")?;
            let field = |k: &str, min: f64, max: f64| -> R<Option<f64>> {
                Ok(match def(shared) {
                    Some(v @ (Jv::Obj(_) | Jv::Arr(_))) => int_in(get(Some(v), k)?, min, max),
                    _ => None,
                })
            };
            let (d, m, y) = (field("day", 1.0, 31.0)?, field("month", 1.0, 12.0)?, field("year", 1.0, 9999.0)?);
            match (d, m) {
                (Some(d), Some(m)) => {
                    day = Jv::Num(d);
                    month = Jv::Num(m);
                    year = y.map(Jv::Num);
                }
                _ => continue,
            }
        }
        if !day.truthy() || !month.truthy() {
            continue;
        }
        let device = get(Some(c), "deviceId")?;
        let mut id = u16s(CONTACT_PREFIX);
        id.extend(to_str(device));
        let mut members = vec![
            ("id", Jv::Str(id)),
            ("name", get(Some(c), "name")?.cloned().unwrap_or_else(undef)),
            ("date", Jv::Str(u16s(&format!("{}-{}", pad2(Some(&month)), pad2(Some(&day)))))),
        ];
        if let Some(y) = year.filter(|y| y.truthy()) {
            members.push(("year", y));
        }
        members.push(("contactId", device.cloned().unwrap_or_else(undef)));
        members.push(("reminders", Jv::Arr(Vec::new())));
        out.push(obj(members));
    }
    Ok(out)
}

/// `shownBirthdays()`: nothing while switched off; else the contacts' and
/// the own ones, an own copy whose contact carries a birthday left out.
pub fn shown(cx: &Context, contacts: Option<&Jv>) -> R<Vec<Jv>> {
    let lay = layout::load(cx);
    if !truthy(get(get(Some(&lay), "birthdays")?, "show")?) {
        return Ok(Vec::new());
    }
    let mut out = from_contacts(contacts)?;
    let kept = uncovered(cx, &out)?;
    out.extend(kept);
    Ok(out)
}

/// The own ones without an old copy whose contact carries a birthday.
fn uncovered(cx: &Context, contacts: &[Jv]) -> R<Vec<Jv>> {
    let covered: Vec<Jv> = contacts.iter().map(|b| get(Some(b), "contactId").map(|v| v.cloned().unwrap_or_else(undef))).collect::<R<_>>()?;
    filter(&own(cx), |b| {
        let cid = get(Some(b), "contactId")?;
        Ok(!truthy(cid) || position(&covered, |x| Ok(same_value_zero(x, cid.unwrap())))?.is_none())
    })
}

/// What the settings list as entered by hand (4477ahf), also while birthdays are switched off.
pub fn mine(cx: &Context, contacts: Option<&Jv>) -> R<Vec<Jv>> {
    uncovered(cx, &from_contacts(contacts)?)
}

/// `birthdaysMap` (`CalendarScreen.tsx`, 4477hk): the birthdays on each day
/// of the range — every year the range touches, none before the birth year,
/// 29 February on the 28th in other years (`dateInYear`). Answers
/// `[[date, [index…]]…]` in the order the days were first met; the caller
/// hands out its own records.
pub fn by_day(birthdays: Option<&Jv>, range_start: Option<&Jv>, range_end: Option<&Jv>) -> R<Jv> {
    let list = js::array_or_empty(birthdays, "birthdays.length")?;
    let mut days: Vec<(U16, Vec<Jv>)> = Vec::new();
    if list.is_empty() {
        return Ok(Jv::Arr(Vec::new()));
    }
    let (start, end) = (string(range_start, "slice")?, string(range_end, "slice")?);
    let year_of = |s: &[u16]| parse_int(&s[..s.len().min(4)]);
    let (first, last) = (year_of(start), year_of(end));
    for (i, bd) in list.iter().enumerate() {
        let birth = js::get(Some(bd), "year")?;
        let mut y = first;
        while y <= last {
            let yj = Jv::Num(y);
            y += 1.0;
            if truthy(birth) && js::lt(Some(&yj), birth) {
                continue;
            }
            let Some(ds) = date_in_year(js::get(Some(bd), "date")?, Some(&yj))? else { continue };
            if ds.as_slice() >= start && ds.as_slice() <= end {
                match days.iter_mut().find(|(d, _)| *d == ds) {
                    Some(slot) => slot.1.push(Jv::Num(i as f64)),
                    None => days.push((ds, vec![Jv::Num(i as f64)])),
                }
            }
        }
    }
    Ok(Jv::Arr(days.into_iter().map(|(d, l)| Jv::Arr(vec![Jv::Str(d), Jv::Arr(l)])).collect()))
}

pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(Some(match q {
        "daysInMonth" => Jv::Num(days_in_month(g("month"), g("year"))),
        "validDayMonth" => Jv::Bool(valid_day_month(g("day"), g("month"), g("year"))),
        "parseDE" => parse_de(g("str"))?,
        "dateInYear" => date_in_year(g("mmdd"), g("year"))?.map_or(Jv::Null, Jv::Str),
        "ages" => ages(g("mmdd"), g("birthYear"), g("year"), g("today"))?,
        "reminderDate" => Jv::Num(birthday_reminder_at(&Zone::read(g("zone")), to_num(g("at")), g("rule"))?),
        "mine" => Jv::Arr(mine(cx, g("contacts"))?),
        "shown" => Jv::Arr(shown(cx, g("contacts"))?),
        "byDay" => by_day(g("birthdays"), g("rangeStart"), g("rangeEnd"))?,
        other => return Err(unknown("birthdays", other)),
    }))
}

pub fn act(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(Some(match q {
        "enter" => enter(cx, g("name"), g("typed"), g("id"), g("updatedAt"))?,
        "remove" => Jv::Bool(remove(cx, g("id"))?),
        other => return Err(unknown("birthdays", other)),
    }))
}

// ── the end of the in-app subscriptions (part `subs`) ──────────────────────

pub mod subs {
    use crate::doors::keys;
    use crate::jsv::jv::Jv;
    use crate::viewmodel::{Context, CoreError};

    use super::super::js::R;
    use super::super::store;

    /// `endInAppCalendarSubscriptions()`: the four old stores go; whether the
    /// notice was set now (then the adapter fires its event).
    pub fn end(cx: &Context) -> bool {
        let had = match store::read(cx, &keys::AREGOLAND_CALENDAR_SUBSCRIPTIONS).as_deref() {
            Some(t) if !t.is_empty() => matches!(Jv::parse(t), Some(Jv::Arr(a)) if !a.is_empty()),
            _ => false,
        };
        for key in [
            &keys::AREGOLAND_CALENDAR_SUBSCRIPTIONS,
            &keys::AREGOLAND_CALENDAR_SUBSCRIBED_EVENTS,
            &keys::AREGOLAND_PARENT_CALENDAR_INBOX,
            &keys::AREGOLAND_GUARDIAN_CHILD_CALENDAR_SUBS,
        ] {
            if store::read(cx, key).is_some() {
                let _ = cx.store.remove(key);
            }
        }
        if had && store::read(cx, &keys::AREGOLAND_CALENDAR_SUBS_ENDED).is_none() {
            store::write(cx, &keys::AREGOLAND_CALENDAR_SUBS_ENDED, "pending");
            return true;
        }
        false
    }

    /// `calendarSubsEndedNoticePending()`.
    pub fn pending(cx: &Context) -> bool {
        store::read(cx, &keys::AREGOLAND_CALENDAR_SUBS_ENDED).as_deref() == Some("pending")
    }

    pub fn query(cx: &Context, q: &str) -> R<Option<Jv>> {
        match q {
            "pending" => Ok(Some(Jv::Bool(pending(cx)))),
            other => Err(CoreError::Format(format!("day subs question: unknown variant `{other}`"))),
        }
    }

    pub fn act(cx: &Context, q: &str) -> R<Option<Jv>> {
        match q {
            "end" => Ok(Some(Jv::Bool(end(cx)))),
            // „Verstanden".
            "ack" => {
                store::write(cx, &keys::AREGOLAND_CALENDAR_SUBS_ENDED, "seen");
                Ok(None)
            }
            other => Err(CoreError::Format(format!("day subs question: unknown variant `{other}`"))),
        }
    }
}
