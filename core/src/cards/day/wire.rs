//! The receive check of everything a peer sends about appointments (card 5
//! 5.73; 2944c #2/#9/#21, 2944e #2, 3005, 3196), moved from
//! `src/app/lib/day-wire-guard.ts` (cover 4023).
//!
//! An appointment invitation, a child's wish and the guardian's answer, a
//! counter-proposal and the own appointments a resync brings back came in as
//! `JSON.parse(…) as …` and were stored so: a packet without `startTime`
//! crashed the calendar here and on every own device the device sync took it
//! to. Every kind is checked BEFORE it is stored — types, the form of a date
//! and a time, the duration, a span's length, lengths — and the answer is a
//! fresh record with exactly the known members (in the web's member order),
//! or `null`:
//!
//! * STRUCTURE (ids, date, time, duration, kind) is refused — an appointment
//!   without a valid date is no appointment;
//! * FREE TEXT (title, note, place, name) is cut to its limit — a note too
//!   long is no reason to lose the whole invitation;
//! * a span over its limit (3660 days, 62 with a series — a series with a
//!   span costs the square of its length in the calendar, 3005) is refused,
//!   not cut: a span years shorter would be another appointment.
//!
//! A received name is the sender's snapshot (`wireName`, card 0.1.60):
//! anything that is no text becomes `""`.
//!
//! The value crosses from the adapter as the day border's JSON (`day-core.ts`
//! marks); foreign keys that start with U+0000 come escaped by one more
//! U+0000, so a sender's `{"\u0000u":1}` stays an object here and is never
//! read as the border's `undefined`, and containers below the depth these
//! rules look at come empty (`foreign` in the adapter). A resync record's
//! `myStatus` is handed back as it came; the adapter puts the sender's own
//! value in that place.
//!
//! What stays on the web: the attachment head (card 11, its own reader in
//! the start module), the consent gate of an invitation (`calendar-invite-
//! gate.ts`, a composition of the share consent and the series lookup, both
//! web stores), and the receive handlers themselves.

use crate::js::JsObject;
use crate::jsv::jv::{Jv, U16};

use super::js::{clip_day, def, get, gt, lt, make_day, round, split, str_to_num, string, undef, R};

/// Limits (`day-wire-guard.ts`; the web keeps the same constants exported).
pub const WIRE_ID_MAX: usize = 200;
pub const TITLE_MAX: usize = 300;
pub const NOTE_MAX: usize = 2000;
pub const ADDRESS_MAX: usize = 300;
pub const NAME_MAX: usize = 200;
pub const RRULE_MAX: usize = 500;
pub const EXDATES_MAX: usize = 400;
/// A week — longer is no day window any more (several days go by `endDate`).
pub const CUSTOM_MINUTES_MAX: f64 = 7.0 * 24.0 * 60.0;
/// A received span's longest length, calendar days inclusive (the span
/// logic's safety net, `MAX_SPAN_DAYS`).
pub const SPAN_DAYS_MAX: f64 = super::span::MAX_SPAN_DAYS;
/// A RECURRING received appointment's longest span (3005): two months.
pub const RECURRING_SPAN_DAYS_MAX: f64 = 62.0;

const DURATIONS: [&str; 6] = ["15min", "30min", "1h", "2h", "allday", "custom"];

fn c(ch: char) -> u16 {
    ch as u16
}

fn digit(u: u16) -> bool {
    (c('0')..=c('9')).contains(&u)
}

fn dig(u: u16) -> u32 {
    u32::from(u - c('0'))
}

fn is_text(v: Option<&Jv>, lit: &str) -> bool {
    matches!(def(v), Some(Jv::Str(s)) if s.iter().copied().eq(lit.encode_utf16()))
}

/// Present: neither `undefined` nor `null`.
fn given(v: Option<&Jv>) -> Option<&Jv> {
    def(v).filter(|x| !matches!(x, Jv::Null))
}

/// Present and not `""` (`v !== undefined && v !== null && v !== ""`).
fn given_text(v: Option<&Jv>) -> Option<&Jv> {
    given(v).filter(|x| !matches!(x, Jv::Str(s) if s.is_empty()))
}

/// `obj(raw)`: an object that is no array.
fn obj(raw: Option<&Jv>) -> Option<&JsObject<Jv>> {
    match def(raw) {
        Some(Jv::Obj(o)) => Some(o),
        _ => None,
    }
}

fn days_in_month(y: u32, m: u32) -> u32 {
    match m {
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// `isYmd`: `YYYY-MM-DD` with a real month and day (31 February falls
/// through). `Date.UTC` reads the years 0–99 as 1900–1999, so the round trip
/// of the web refuses them.
pub fn is_ymd(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = def(v) else { return false };
    if s.len() != 10 || s[4] != c('-') || s[7] != c('-') {
        return false;
    }
    if ![0, 1, 2, 3, 5, 6, 8, 9].iter().all(|&i| digit(s[i])) {
        return false;
    }
    let y = dig(s[0]) * 1000 + dig(s[1]) * 100 + dig(s[2]) * 10 + dig(s[3]);
    let m = dig(s[5]) * 10 + dig(s[6]);
    let d = dig(s[8]) * 10 + dig(s[9]);
    (1..=12).contains(&m) && d >= 1 && d <= 31 && y >= 100 && d <= days_in_month(y, m)
}

/// `isHm`: `HH:mm`, 00:00–23:59.
pub fn is_hm(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = def(v) else { return false };
    if s.len() != 5 || s[2] != c(':') || !s.iter().enumerate().all(|(i, &u)| i == 2 || digit(u)) {
        return false;
    }
    let h = dig(s[0]) * 10 + dig(s[1]);
    h <= 23 && dig(s[3]) <= 5
}

/// `isWireId`: a text of 1–200 units without control characters (they end
/// up in keys and selectors).
pub fn is_wire_id(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = def(v) else { return false };
    !s.is_empty() && s.len() <= WIRE_ID_MAX && s.iter().all(|&u| u > 0x1f && u != 0x7f)
}

/// `isWireDuration`: one of the six durations.
pub fn is_wire_duration(v: Option<&Jv>) -> bool {
    DURATIONS.iter().any(|d| is_text(v, d))
}

/// `RRULE_RE`: letters (either case), digits and `=;,:+-` only.
fn rrule_form(s: &[u16]) -> bool {
    !s.is_empty()
        && s.iter().all(|&u| {
            digit(u) || (c('A')..=c('Z')).contains(&u) || (c('a')..=c('z')).contains(&u) || "=;,:+-".encode_utf16().any(|x| x == u)
        })
}

/// `text(v, max)`: free text cut to its limit; no text (or `""`) = None.
fn text(v: Option<&Jv>, max: usize) -> Option<Jv> {
    match def(v) {
        Some(Jv::Str(s)) if !s.is_empty() => Some(Jv::Str(s[..s.len().min(max)].to_vec())),
        _ => None,
    }
}

/// `wireNameCapped`: a received name — a text cut to 200 units, else `""`.
pub fn name_capped(v: Option<&Jv>) -> U16 {
    match def(v) {
        Some(Jv::Str(s)) => s[..s.len().min(NAME_MAX)].to_vec(),
        _ => U16::new(),
    }
}

enum Minutes {
    Absent,
    Bad,
    Some(f64),
}

/// `customMinutes`: absent, a whole number 1…10080, or broken.
fn custom_minutes(v: Option<&Jv>) -> Minutes {
    match given(v) {
        None => Minutes::Absent,
        Some(Jv::Num(n)) if n.is_finite() && n.trunc() == *n && *n > 0.0 && *n <= CUSTOM_MINUTES_MAX => Minutes::Some(*n),
        Some(_) => Minutes::Bad,
    }
}

/// `Date.UTC(y, m - 1, d)` of `v.split("-").map(Number)` as a day number.
fn utc_day(v: Option<&Jv>) -> R<f64> {
    let s = string(v, "split")?;
    let parts = split(s, c('-'));
    let n = |i: usize| parts.get(i).map_or(f64::NAN, |p| str_to_num(p));
    let (y, m, d) = (n(0), n(1) - 1.0, n(2));
    if y.is_nan() || m.is_nan() || d.is_nan() {
        return Ok(f64::NAN);
    }
    let yi = y.trunc();
    let y = if (0.0..=99.0).contains(&yi) { 1900.0 + yi } else { y };
    Ok(clip_day(make_day(y, m, d)))
}

/// `spanDayCount`: calendar days from `date` to `endDate`, both inclusive.
pub fn span_day_count(date: Option<&Jv>, end: Option<&Jv>) -> R<f64> {
    let a = utc_day(date)?;
    let b = utc_day(end)?;
    Ok(round(b - a) + 1.0)
}

/// `isSpanWithinLimit`: no span (no end, or not after the date) is always
/// within; else 3660 days, 62 when `rrule` is a rule.
pub fn is_span_within_limit(date: Option<&Jv>, end: Option<&Jv>, rrule: Option<&Jv>) -> bool {
    if !is_ymd(date) || !is_ymd(end) || !lt(date, end) {
        return true;
    }
    let max = if matches!(def(rrule), Some(Jv::Str(s)) if !s.is_empty()) { RECURRING_SPAN_DAYS_MAX } else { SPAN_DAYS_MAX };
    span_day_count(date, end).is_ok_and(|n| n <= max)
}

/// A list of dates (`exdates`, `skipDays`): None = refused, Some(None) =
/// none kept.
fn dates(v: Option<&Jv>) -> Option<Option<Jv>> {
    match given(v) {
        None => Some(None),
        Some(Jv::Arr(a)) if a.len() <= EXDATES_MAX && a.iter().all(|x| is_ymd(Some(x))) => Some((!a.is_empty()).then(|| Jv::Arr(a.clone()))),
        Some(_) => None,
    }
}

/// `parseRecurrenceFields(o, date)`: the recurrence and span members of an
/// appointment, `None` when one is there but broken (the whole packet is
/// refused then, never silently made a single appointment). `o` that is
/// `null` or `undefined` throws as the web did.
pub fn recurrence(o: Option<&Jv>, date: Option<&Jv>) -> R<Option<JsObject<Jv>>> {
    let rrule = get(o, "rrule")?;
    let mut out = JsObject::new();
    if let Some(r) = given_text(rrule) {
        match r {
            Jv::Str(s) if s.len() <= RRULE_MAX && rrule_form(s) => out.set("rrule", r.clone()),
            _ => return Ok(None),
        }
    }
    for key in ["exdates", "skipDays"] {
        match dates(get(o, key)?) {
            None => return Ok(None),
            Some(Some(list)) => out.set(key, list),
            Some(None) => {}
        }
    }
    if let Some(end) = given_text(get(o, "endDate")?) {
        let end = Some(end);
        if !is_ymd(end) || lt(end, date) {
            return Ok(None);
        }
        if !is_span_within_limit(date, end, out.get("rrule")) {
            return Ok(None);
        }
        if gt(end, date) {
            out.set("endDate", end.cloned().unwrap_or(Jv::Null));
        }
    }
    if let Some(mode) = given(get(o, "spanMode")?) {
        if !is_text(Some(mode), "daily") && !is_text(Some(mode), "continuous") {
            return Ok(None);
        }
        out.set("spanMode", mode.clone());
    }
    match custom_minutes(get(o, "customDurationMinutes")?) {
        Minutes::Bad => return Ok(None),
        Minutes::Some(n) => out.set("customDurationMinutes", Jv::Num(n)),
        Minutes::Absent => {}
    }
    Ok(Some(out))
}

fn spread(out: &mut JsObject<Jv>, rec: JsObject<Jv>) {
    for (k, v) in rec.iter() {
        out.set(k, v.clone());
    }
}

fn put(out: &mut JsObject<Jv>, k: &str, v: Option<Jv>) {
    if let Some(v) = v {
        out.set(k, v);
    }
}

fn copy(o: &JsObject<Jv>, k: &str) -> Jv {
    o.get(k).cloned().unwrap_or(Jv::Null)
}

/// `parseCalendarInvite`: an appointment invitation (a shielded one,
/// `blocked`, keeps no title, note or place; a `viewer` one is shown without
/// an answer — 4115r).
pub fn invite(raw: Option<&Jv>) -> Option<Jv> {
    let o = obj(raw)?;
    let g = |k: &str| def(o.get(k));
    if !is_wire_id(g("eventId")) || !is_wire_id(g("organizerDeviceId")) {
        return None;
    }
    if !is_ymd(g("date")) || !is_hm(g("startTime")) || !is_wire_duration(g("duration")) {
        return None;
    }
    if g("blocked").is_some_and(|b| !matches!(b, Jv::Bool(_))) {
        return None;
    }
    // 4115r: a group member who may only look at the entry (not invited).
    if g("viewer").is_some_and(|b| !matches!(b, Jv::Bool(_))) {
        return None;
    }
    if given(g("title")).is_some_and(|t| !matches!(t, Jv::Str(_))) {
        return None;
    }
    if given(g("splitFrom")).is_some() && !is_wire_id(g("splitFrom")) {
        return None;
    }
    let rec = recurrence(raw, g("date")).ok()??;
    let blocked = matches!(g("blocked"), Some(Jv::Bool(true)));
    let mut out = JsObject::new();
    out.set("_t", Jv::s("calendar_invite"));
    out.set("eventId", copy(o, "eventId"));
    out.set("title", if blocked { Jv::s("") } else { text(g("title"), TITLE_MAX).unwrap_or_else(|| Jv::s("")) });
    out.set("date", copy(o, "date"));
    out.set("startTime", copy(o, "startTime"));
    out.set("duration", copy(o, "duration"));
    out.set("organizerDeviceId", copy(o, "organizerDeviceId"));
    out.set("organizerName", Jv::Str(name_capped(g("organizerName"))));
    if !blocked {
        put(&mut out, "note", text(g("note"), NOTE_MAX));
        put(&mut out, "address", text(g("address"), ADDRESS_MAX));
    } else {
        out.set("blocked", Jv::Bool(true));
    }
    // A viewer sees the whole entry (Aras 4115m) — never together with the
    // old busy-only variant, which shows nothing to look at.
    if !blocked && matches!(g("viewer"), Some(Jv::Bool(true))) {
        out.set("viewer", Jv::Bool(true));
    }
    spread(&mut out, rec);
    if is_wire_id(g("splitFrom")) {
        out.set("splitFrom", copy(o, "splitFrom"));
    }
    // 4699n: the group it was made in — only with the whole entry; a field
    // that is no id is dropped, not the invitation (older and odd senders).
    if !blocked && is_wire_id(g("groupId")) {
        out.set("groupId", copy(o, "groupId"));
    }
    Some(Jv::Obj(out))
}

/// `parseCalendarProposal`: a child's wish for an appointment (1083).
pub fn proposal(raw: Option<&Jv>) -> Option<Jv> {
    let o = obj(raw)?;
    let g = |k: &str| def(o.get(k));
    if !is_wire_id(g("proposalId")) || !is_wire_id(g("childDeviceId")) {
        return None;
    }
    if !is_ymd(g("date")) || !is_hm(g("startTime")) || !is_wire_duration(g("duration")) {
        return None;
    }
    let Some(Jv::Str(title)) = g("title") else { return None };
    let cm = match custom_minutes(g("customDurationMinutes")) {
        Minutes::Bad => return None,
        Minutes::Some(n) => Some(Jv::Num(n)),
        Minutes::Absent => None,
    };
    let mut out = JsObject::new();
    out.set("_t", Jv::s("calendar_proposal"));
    out.set("proposalId", copy(o, "proposalId"));
    out.set("childDeviceId", copy(o, "childDeviceId"));
    out.set("childName", Jv::Str(name_capped(g("childName"))));
    out.set("title", Jv::Str(title[..title.len().min(TITLE_MAX)].to_vec()));
    out.set("date", copy(o, "date"));
    out.set("startTime", copy(o, "startTime"));
    out.set("duration", copy(o, "duration"));
    put(&mut out, "customDurationMinutes", cm);
    put(&mut out, "note", text(g("note"), NOTE_MAX));
    Some(Jv::Obj(out))
}

/// `parseCalendarProposalResponse`: the guardian's answer to a wish.
pub fn proposal_response(raw: Option<&Jv>) -> Option<Jv> {
    let o = obj(raw)?;
    let g = |k: &str| def(o.get(k));
    if !is_wire_id(g("proposalId")) || !is_wire_id(g("parentDeviceId")) {
        return None;
    }
    let Some(Jv::Bool(approved)) = g("approved") else { return None };
    if given(g("eventId")).is_some() && !is_wire_id(g("eventId")) {
        return None;
    }
    let mut out = JsObject::new();
    out.set("_t", Jv::s("calendar_proposal_response"));
    out.set("proposalId", copy(o, "proposalId"));
    out.set("parentDeviceId", copy(o, "parentDeviceId"));
    out.set("parentName", Jv::Str(name_capped(g("parentName"))));
    out.set("approved", Jv::Bool(*approved));
    put(&mut out, "declineNote", text(g("declineNote"), NOTE_MAX));
    if is_wire_id(g("eventId")) {
        out.set("eventId", copy(o, "eventId"));
    }
    Some(Jv::Obj(out))
}

/// `parseEventAlternativeProposal`: a counter-proposal or a decline (1080b).
pub fn alternative(raw: Option<&Jv>) -> Option<Jv> {
    let o = obj(raw)?;
    let g = |k: &str| def(o.get(k));
    if !is_wire_id(g("eventId")) || !is_wire_id(g("proposalId")) || !is_wire_id(g("fromDeviceId")) {
        return None;
    }
    let counter = is_text(g("kind"), "counter");
    if !counter && !is_text(g("kind"), "decline") {
        return None;
    }
    if counter && (!is_ymd(g("counterDate")) || !is_hm(g("counterStartTime"))) {
        return None;
    }
    if given(g("counterDate")).is_some() && !is_ymd(g("counterDate")) {
        return None;
    }
    if given(g("counterStartTime")).is_some() && !is_hm(g("counterStartTime")) {
        return None;
    }
    if given(g("occurrenceDate")).is_some() && !is_ymd(g("occurrenceDate")) {
        return None;
    }
    let minutes = match custom_minutes(g("counterDurationMinutes")) {
        Minutes::Bad => return None,
        Minutes::Some(n) => Some(Jv::Num(n)),
        Minutes::Absent => None,
    };
    let mut out = JsObject::new();
    out.set("_t", Jv::s("event_alternative_proposal"));
    out.set("eventId", copy(o, "eventId"));
    out.set("proposalId", copy(o, "proposalId"));
    out.set("fromDeviceId", copy(o, "fromDeviceId"));
    out.set("fromName", Jv::Str(name_capped(g("fromName"))));
    out.set("kind", copy(o, "kind"));
    if is_ymd(g("counterDate")) {
        out.set("counterDate", copy(o, "counterDate"));
    }
    if is_hm(g("counterStartTime")) {
        out.set("counterStartTime", copy(o, "counterStartTime"));
    }
    put(&mut out, "counterDurationMinutes", minutes);
    if is_ymd(g("occurrenceDate")) {
        out.set("occurrenceDate", copy(o, "occurrenceDate"));
    }
    put(&mut out, "note", text(g("note"), NOTE_MAX));
    Some(Jv::Obj(out))
}

/// `parseResyncOwnEvent` (2944c #21): an own appointment a resync brings
/// back from a contact's copy of its invitation. `myStatus` is handed back
/// as it came (the adapter puts the sender's own value there).
pub fn resync_own(raw: Option<&Jv>) -> Option<Jv> {
    let o = obj(raw)?;
    let g = |k: &str| def(o.get(k));
    if !is_wire_id(g("eventId")) || !is_ymd(g("date")) || !is_hm(g("startTime")) || !is_wire_duration(g("duration")) {
        return None;
    }
    if given(g("title")).is_some_and(|t| !matches!(t, Jv::Str(_))) {
        return None;
    }
    let rec = recurrence(raw, g("date")).ok()??;
    let mut out = JsObject::new();
    out.set("eventId", copy(o, "eventId"));
    out.set("title", text(g("title"), TITLE_MAX).unwrap_or_else(|| Jv::s("")));
    out.set("date", copy(o, "date"));
    out.set("startTime", copy(o, "startTime"));
    out.set("duration", copy(o, "duration"));
    put(&mut out, "note", text(g("note"), NOTE_MAX));
    put(&mut out, "address", text(g("address"), ADDRESS_MAX));
    out.set("myStatus", g("myStatus").cloned().unwrap_or_else(undef));
    spread(&mut out, rec);
    Some(Jv::Obj(out))
}

/// The questions of part `wire`.
pub fn query(q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| def(a.get(n));
    let or_null = |v: Option<Jv>| Some(v.unwrap_or(Jv::Null));
    Ok(match q {
        "isYmd" => Some(Jv::Bool(is_ymd(g("v")))),
        "isHm" => Some(Jv::Bool(is_hm(g("v")))),
        "isWireId" => Some(Jv::Bool(is_wire_id(g("v")))),
        "isWireDuration" => Some(Jv::Bool(is_wire_duration(g("v")))),
        "nameCapped" => Some(Jv::Str(name_capped(g("v")))),
        "spanDayCount" => Some(Jv::Num(span_day_count(g("date"), g("endDate"))?)),
        "spanWithin" => Some(Jv::Bool(is_span_within_limit(g("date"), g("endDate"), g("rrule")))),
        "recurrence" => or_null(recurrence(g("o"), g("date"))?.map(Jv::Obj)),
        "invite" => or_null(invite(g("raw"))),
        "proposal" => or_null(proposal(g("raw"))),
        "proposalResponse" => or_null(proposal_response(g("raw"))),
        "alternative" => or_null(alternative(g("raw"))),
        "resyncOwn" => or_null(resync_own(g("raw"))),
        other => return Err(crate::viewmodel::CoreError::Format(format!("day wire question: unknown variant `{other}`"))),
    })
}
