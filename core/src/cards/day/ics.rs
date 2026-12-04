//! .ics import and export (card 5 5.19, 5.42; 992c, 2944b #2/#3/#10/#11/
//! #16/#17/#18, 166), moved from `src/app/lib/ics-parse.ts`,
//! `ics-import.ts` and `ics-export.ts` (cover 4022).
//!
//! **The reader** takes a foreign iCalendar file (RFC 5545) apart: only
//! `VEVENT` blocks and of them only what the calendar shows — `UID`,
//! `SUMMARY`, `DESCRIPTION`, `LOCATION`, `DTSTART`, `DTEND`/`DURATION`,
//! `RRULE`, `EXDATE`, `RECURRENCE-ID`, `STATUS`. Folded lines are joined,
//! escapes undone, a broken line skipped, never thrown on. A file is
//! unchecked input: hard limits on lines (200 000), events (5 000, the rest is
//! reported as cut), exceptions per event (2 000) and field lengths; nested
//! blocks (`VALARM`) are skipped, their fields never read as the event's.
//! `TZID` is ignored on purpose (wall-clock values as written); a UTC time
//! (`…Z`) is turned into the device's local time with the platform's zone
//! table (`zone`, as in [`super::reminders`]; `local-zone.ts`). A `DURATION`
//! counts calendar time, not the local clock (a `P2D` over the October night
//! is two days).
//!
//! **The import** maps the events onto appointment records
//! (`CalendarEvent`, card 5 5.19): id `ics:<uid>`, a changed single
//! occurrence of a series (`RECURRENCE-ID`) as `ics:<uid>@<YYYYMMDD>` beside
//! the series, whose original date leaves it (`exdates`); a cancelled series
//! is left out, a cancelled occurrence only leaves the series. An event
//! without UID gets a fresh id — the platform's random (`fresh` names their
//! places). A span over midnight or several days is continuous. A
//! re-import replaces only the fields the file describes (`merge`).
//!
//! **The export** writes the own calendar (5.42): own appointments (a
//! series as RRULE, not expanded; a shielded one, 5.16, only as anonymous busy
//! blocks, and a series of one only per occurrence in the window, so its
//! pattern never leaves; a daily window over several days one VEVENT per day),
//! the houses' events, birthdays (yearly, 29 February as the last day of
//! February) and time blocks (a weekly series in the window, exceptions as
//! EXDATE, a substitute per day). Floating times, CRLF, lines folded at 75
//! octets between whole characters, TEXT escaped, an RRULE only of the
//! characters a rule has (no line injected). Who stands in a block's window
//! on a substitute day is part 8's rule (`blocks::resolve`), asked here
//! since 4460ck.
//!
//! What stays on the web: reading the picked file, the random ids, the
//! download, and the dialogs.

use crate::js::JsObject;
use crate::jsv::jv::{code_points, type_error, u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::viewmodel::CoreError;

use super::js::{civil, clip_day, def, gt, iterate, le, lt, make_day, num_string, or_undef, pad0, parse_int, round, same, str_to_num, string, to_num, to_str, truthy, upper};
use super::blocks;
use super::reminders::Zone;
use super::span;
use super::tasks::js_add;

type R<T> = Result<T, CoreError>;

const MS_PER_DAY: f64 = 86_400_000.0;
const MINUTES_PER_DAY: f64 = 1440.0;

// Limits against a broken or hostile file. A real year's export stays far
// below; the caller caps the file size as well.
const MAX_LINES: usize = 200_000;
pub const MAX_EVENTS: usize = 5_000;
const MAX_EXDATES_PER_EVENT: usize = 2_000;
const MAX_SHORT_TEXT: usize = 1_000;
const MAX_LONG_TEXT: usize = 20_000;
const MAX_UID: usize = 1_000;
const MAX_RRULE: usize = 1_000;


fn c(ch: char) -> u16 {
    ch as u16
}

fn is(s: &[u16], lit: &str) -> bool {
    s.iter().copied().eq(lit.encode_utf16())
}

fn digits(s: &[u16]) -> bool {
    s.iter().all(|&u| (c('0')..=c('9')).contains(&u))
}

fn num(s: &[u16]) -> f64 {
    str_to_num(s)
}

// ── the reader ──────────────────────────────────────────────────────────────

/// A date or date-time as written (wall clock).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Time {
    pub year: f64,
    pub month: f64,
    pub day: f64,
    pub hour: f64,
    pub minute: f64,
    pub second: f64,
    pub is_date: bool,
}

impl Time {
    pub fn to_jv(&self) -> Jv {
        let mut o = JsObject::new();
        o.set("year", Jv::Num(self.year));
        o.set("month", Jv::Num(self.month));
        o.set("day", Jv::Num(self.day));
        o.set("hour", Jv::Num(self.hour));
        o.set("minute", Jv::Num(self.minute));
        o.set("second", Jv::Num(self.second));
        o.set("isDate", Jv::Bool(self.is_date));
        Jv::Obj(o)
    }

    /// The wall-clock fields as a UTC instant (setUTCFullYear + setUTCHours).
    fn wall_ms(&self, second: f64) -> f64 {
        let day = clip_day(make_day(self.year, self.month - 1.0, self.day));
        day * MS_PER_DAY + self.hour * 3_600_000.0 + self.minute * 60_000.0 + second * 1000.0
    }

    fn from_ms(t: f64, is_date: bool) -> Time {
        let day = (t / MS_PER_DAY).floor();
        let (y, m0, d) = if day.is_finite() { civil(day) } else { (f64::NAN, f64::NAN, f64::NAN) };
        let within = t - day * MS_PER_DAY;
        Time {
            year: y,
            month: m0 + 1.0,
            day: d,
            hour: (within / 3_600_000.0).floor(),
            minute: (within / 60_000.0).floor() % 60.0,
            second: (within / 1000.0).floor() % 60.0,
            is_date,
        }
    }

    /// `YYYY-MM-DD`.
    fn date_str(&self) -> U16 {
        u16s(&format!("{}-{}-{}", pad0(&num_string(self.year), 4), pad0(&num_string(self.month), 2), pad0(&num_string(self.day), 2)))
    }

    /// `HH:mm`.
    fn time_str(&self) -> U16 {
        u16s(&format!("{}:{}", pad0(&num_string(self.hour), 2), pad0(&num_string(self.minute), 2)))
    }
}

/// Days in the month (1–12).
fn days_in_month(year: f64, month: f64) -> f64 {
    let d = make_day(year, month, 0.0);
    civil(d).2
}

/// `parseIcsTime(value, forceDate)`: `20260811`, `20260811T101500` or
/// `20260811T101500Z`; a UTC time becomes the device's local time.
pub fn parse_time(value: &[u16], force_date: bool, zone: &Zone) -> Option<Time> {
    let v = trim(value);
    let n = v.len();
    if n != 8 && n != 15 && n != 16 {
        return None;
    }
    if !digits(&v[..8]) {
        return None;
    }
    let has_t = n > 8;
    if has_t && (!(v[8] == c('T') || v[8] == c('t')) || !digits(&v[9..15])) {
        return None;
    }
    let z = n == 16;
    if z && !(v[15] == c('Z') || v[15] == c('z')) {
        return None;
    }
    let year = num(&v[0..4]);
    let month = num(&v[4..6]);
    let day = num(&v[6..8]);
    if !(1.0..=12.0).contains(&month) || day < 1.0 || day > days_in_month(year, month) {
        return None;
    }
    let has_time = has_t && !force_date;
    let (hour, minute, second) = if has_time { (num(&v[9..11]), num(&v[11..13]), num(&v[13..15])) } else { (0.0, 0.0, 0.0) };
    if hour > 23.0 || minute > 59.0 || second > 60.0 {
        return None;
    }
    let t = Time { year, month, day, hour, minute, second, is_date: !has_time };
    if has_time && z {
        let utc = t.wall_ms(second.min(59.0));
        return Some(Time::from_ms(zone.local_ms(utc), false));
    }
    Some(t)
}

/// `parseIcsDuration(value)` in seconds (`PT1H30M`, `P2D`, `P1W`).
pub fn parse_duration(value: &[u16]) -> Option<f64> {
    let v = trim(value);
    let mut i = 0;
    let mut neg = false;
    if i < v.len() && (v[i] == c('+') || v[i] == c('-')) {
        neg = v[i] == c('-');
        i += 1;
    }
    if v.get(i) != Some(&c('P')) {
        return None;
    }
    i += 1;
    // `(\d+)X` at i: its value and the place after it, if the letter follows.
    let take = |i: usize, letter: char| -> Option<(f64, usize)> {
        let mut j = i;
        while j < v.len() && (c('0')..=c('9')).contains(&v[j]) {
            j += 1;
        }
        (j > i && v.get(j) == Some(&c(letter))).then(|| (num(&v[i..j]), j + 1))
    };
    let mut parts: [Option<f64>; 5] = [None; 5];
    for (k, l) in [(0, 'W'), (1, 'D')] {
        if let Some((x, j)) = take(i, l) {
            parts[k] = Some(x);
            i = j;
        }
    }
    if v.get(i) == Some(&c('T')) {
        i += 1;
        for (k, l) in [(2, 'H'), (3, 'M'), (4, 'S')] {
            if let Some((x, j)) = take(i, l) {
                parts[k] = Some(x);
                i = j;
            }
        }
    }
    if i != v.len() || parts.iter().all(Option::is_none) {
        return None;
    }
    let w = [604_800.0, 86_400.0, 3_600.0, 60.0, 1.0];
    let total: f64 = parts.iter().zip(w).map(|(p, w)| p.unwrap_or(0.0) * w).sum();
    Some(if neg { -total } else { total })
}

/// One `VEVENT`, its members in the order the file set them.
#[derive(Clone, Debug, Default)]
pub struct Event {
    order: Vec<&'static str>,
    pub uid: Option<U16>,
    pub summary: Option<U16>,
    pub description: Option<U16>,
    pub location: Option<U16>,
    pub start: Option<Time>,
    pub end: Option<Time>,
    pub rrule: Option<U16>,
    pub exdates: Vec<Time>,
    pub recurrence_id: Option<Time>,
    pub status: Option<U16>,
    duration: Option<f64>,
}

impl Event {
    fn new() -> Event {
        Event { order: vec!["exdates"], ..Event::default() }
    }

    fn touch(&mut self, name: &'static str) {
        if !self.order.contains(&name) {
            self.order.push(name);
        }
    }

    pub fn to_jv(&self) -> Jv {
        let mut o = JsObject::new();
        let s = |v: &Option<U16>| v.clone().map(Jv::Str);
        let t = |v: &Option<Time>| v.map(|x| x.to_jv());
        for &k in &self.order {
            let v = match k {
                "exdates" => Some(Jv::Arr(self.exdates.iter().map(Time::to_jv).collect())),
                "uid" => s(&self.uid),
                "summary" => s(&self.summary),
                "description" => s(&self.description),
                "location" => s(&self.location),
                "status" => s(&self.status),
                "rrule" => s(&self.rrule),
                "start" => t(&self.start),
                "end" => t(&self.end),
                "recurrenceId" => t(&self.recurrence_id),
                _ => None,
            };
            if let Some(v) = v {
                o.set(k, v);
            }
        }
        Jv::Obj(o)
    }
}

/// Folded lines joined (RFC 5545 §3.1); CRLF, LF or CR.
fn unfold(text: &[u16]) -> Vec<U16> {
    let mut out: Vec<U16> = Vec::new();
    let mut i = 0;
    let n = text.len();
    loop {
        if out.len() >= MAX_LINES {
            break;
        }
        let mut j = i;
        while j < n && text[j] != c('\r') && text[j] != c('\n') {
            j += 1;
        }
        let line = &text[i..j];
        if !line.is_empty() && (line[0] == c(' ') || line[0] == c('\t')) && !out.is_empty() {
            out.last_mut().expect("not empty").extend_from_slice(&line[1..]);
        } else {
            out.push(line.to_vec());
        }
        if j >= n {
            break;
        }
        i = if text[j] == c('\r') && text.get(j + 1) == Some(&c('\n')) { j + 2 } else { j + 1 };
    }
    out
}

struct Line {
    name: U16,
    params: Vec<(U16, U16)>,
    value: U16,
}

impl Line {
    fn param(&self, key: &str) -> Option<&[u16]> {
        self.params.iter().find(|(k, _)| is(k, key)).map(|(_, v)| v.as_slice())
    }

    fn value_is_date(&self) -> bool {
        self.param("VALUE").is_some_and(|v| is(&upper(v), "DATE"))
    }
}

/// `NAME;PARAM=VALUE;PARAM2="with;semicolon":VALUE`.
fn parse_line(line: &[u16]) -> Option<Line> {
    let mut colon = None;
    let mut quoted = false;
    for (i, &u) in line.iter().enumerate() {
        if u == c('"') {
            quoted = !quoted;
        } else if u == c(':') && !quoted {
            colon = Some(i);
            break;
        }
    }
    let colon = colon?;
    let head = &line[..colon];
    let value = line[colon + 1..].to_vec();
    let mut parts: Vec<U16> = Vec::new();
    let mut current = U16::new();
    quoted = false;
    for &u in head {
        if u == c('"') {
            quoted = !quoted;
            current.push(u);
        } else if u == c(';') && !quoted {
            parts.push(std::mem::take(&mut current));
        } else {
            current.push(u);
        }
    }
    parts.push(current);
    let name = upper(trim(&parts[0]));
    if name.is_empty() {
        return None;
    }
    let mut params: Vec<(U16, U16)> = Vec::new();
    for p in &parts[1..] {
        let Some(eq) = p.iter().position(|&u| u == c('=')) else { continue };
        let key = upper(trim(&p[..eq]));
        let mut val = trim(&p[eq + 1..]);
        if val.len() >= 2 && val[0] == c('"') && val[val.len() - 1] == c('"') {
            val = &val[1..val.len() - 1];
        }
        if !key.is_empty() {
            match params.iter_mut().find(|(k, _)| *k == key) {
                Some(slot) => slot.1 = val.to_vec(),
                None => params.push((key, val.to_vec())),
            }
        }
    }
    Some(Line { name, params, value })
}

/// Escapes in TEXT undone (§3.3.11); an unknown one keeps its character.
fn unescape(value: &[u16]) -> U16 {
    let mut out = U16::with_capacity(value.len());
    let mut i = 0;
    while i < value.len() {
        if value[i] != c('\\') {
            out.push(value[i]);
            i += 1;
            continue;
        }
        let Some(&next) = value.get(i + 1) else {
            out.push(c('\\'));
            break;
        };
        i += 2;
        out.push(if next == c('n') || next == c('N') { c('\n') } else { next });
    }
    out
}

fn text_field(value: &[u16], max: usize) -> U16 {
    let mut t = unescape(value);
    t.truncate(max);
    t
}

/// The file read: its events and whether there were more than [`MAX_EVENTS`];
/// `None` when the text is no iCalendar file at all (the caller shows its
/// notice).
pub fn parse_file(text: &[u16], zone: &Zone) -> Option<(Vec<Event>, bool)> {
    let mut events: Vec<Event> = Vec::new();
    let mut truncated = false;
    let mut saw_marker = false;
    let mut current: Option<Event> = None;
    let mut nested = 0usize;
    for line in unfold(text) {
        if line.is_empty() {
            continue;
        }
        let Some(l) = parse_line(&line) else { continue };
        if is(&l.name, "BEGIN") {
            let block = upper(trim(&l.value));
            if is(&block, "VCALENDAR") || is(&block, "VEVENT") {
                saw_marker = true;
            }
            if current.is_some() {
                nested += 1;
            } else if is(&block, "VEVENT") {
                if events.len() < MAX_EVENTS {
                    current = Some(Event::new());
                } else {
                    truncated = true;
                }
            }
            continue;
        }
        if is(&l.name, "END") {
            let block = upper(trim(&l.value));
            if current.is_some() && nested > 0 {
                nested -= 1;
            } else if current.is_some() && is(&block, "VEVENT") {
                events.push(current.take().expect("open event"));
            }
            continue;
        }
        let Some(ev) = current.as_mut() else { continue };
        if nested > 0 {
            continue;
        }
        let name = String::from_utf16_lossy(&l.name);
        match name.as_str() {
            "UID" => {
                let uid = unescape(&l.value);
                if uid.len() <= MAX_UID {
                    ev.uid = Some(uid);
                    ev.touch("uid");
                }
            }
            "SUMMARY" => {
                ev.summary = Some(text_field(&l.value, MAX_SHORT_TEXT));
                ev.touch("summary");
            }
            "DESCRIPTION" => {
                ev.description = Some(text_field(&l.value, MAX_LONG_TEXT));
                ev.touch("description");
            }
            "LOCATION" => {
                ev.location = Some(text_field(&l.value, MAX_SHORT_TEXT));
                ev.touch("location");
            }
            "STATUS" => {
                ev.status = Some(upper(trim(&l.value)));
                ev.touch("status");
            }
            "RECURRENCE-ID" | "DTSTART" | "DTEND" => {
                if let Some(t) = parse_time(&l.value, l.value_is_date(), zone) {
                    match name.as_str() {
                        "RECURRENCE-ID" => {
                            ev.recurrence_id = Some(t);
                            ev.touch("recurrenceId");
                        }
                        "DTSTART" => {
                            ev.start = Some(t);
                            ev.touch("start");
                        }
                        _ => {
                            ev.end = Some(t);
                            ev.touch("end");
                        }
                    }
                }
            }
            "DURATION" => {
                // Kept for the end: DTEND wins, and DTSTART may still come.
                if let Some(secs) = parse_duration(&l.value) {
                    if secs >= 0.0 {
                        ev.duration = Some(secs);
                    }
                }
            }
            "RRULE" => {
                let r = trim(&l.value);
                if !r.is_empty() && r.len() <= MAX_RRULE {
                    ev.rrule = Some(r.to_vec());
                    ev.touch("rrule");
                }
            }
            "EXDATE" => {
                let force = l.value_is_date();
                for part in l.value.split(|&u| u == c(',')) {
                    if ev.exdates.len() >= MAX_EXDATES_PER_EVENT {
                        break;
                    }
                    if let Some(t) = parse_time(part, force, zone) {
                        ev.exdates.push(t);
                    }
                }
            }
            _ => {}
        }
    }
    if !saw_marker {
        return None;
    }
    for ev in &mut events {
        if ev.end.is_none() {
            if let (Some(start), Some(secs)) = (ev.start, ev.duration) {
                // Calendar time: the wall-clock fields plus the seconds.
                ev.end = Some(Time::from_ms(start.wall_ms(start.second) + secs * 1000.0, start.is_date));
                ev.touch("end");
            }
        }
        ev.duration = None;
    }
    Some((events, truncated))
}

/// The UTC instants a text names (`YYYYMMDDTHHMMSSZ` anywhere), smallest and
/// largest — so the platform measures its zone where the file needs it.
pub fn utc_instants(text: &[u16]) -> Option<(f64, f64)> {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    let n = text.len();
    let mut i = 0;
    while i + 16 <= n {
        let w = &text[i..i + 16];
        let ok = digits(&w[..8]) && (w[8] == c('T') || w[8] == c('t')) && digits(&w[9..15]) && (w[15] == c('Z') || w[15] == c('z'));
        if ok {
            let t = Time { year: num(&w[0..4]), month: num(&w[4..6]), day: num(&w[6..8]), hour: num(&w[9..11]), minute: num(&w[11..13]), second: 0.0, is_date: false };
            let ms = t.wall_ms(0.0);
            if ms.is_finite() {
                lo = lo.min(ms);
                hi = hi.max(ms);
            }
            i += 16;
        } else {
            i += 1;
        }
    }
    (lo <= hi).then_some((lo, hi))
}

// ── the import ──────────────────────────────────────────────────────────────

const COLORS: [&str; 8] = ["blue", "green", "purple", "orange", "red", "pink", "yellow", "indigo"];

fn pick_color(uid: Option<&[u16]>) -> &'static str {
    let Some(uid) = uid.filter(|u| !u.is_empty()) else { return "blue" };
    let mut hash: u64 = 0;
    for &u in uid {
        hash = (hash * 31 + u as u64) & 0xFFFF_FFFF;
    }
    COLORS[(hash % COLORS.len() as u64) as usize]
}

fn exact_duration(minutes: f64) -> Option<&'static str> {
    match minutes {
        m if m == 15.0 => Some("15min"),
        m if m == 30.0 => Some("30min"),
        m if m == 60.0 => Some("1h"),
        m if m == 120.0 => Some("2h"),
        _ => None,
    }
}

/// `toCalendarEvent(ev, id, untitled)`: `None` for an event without start.
fn to_calendar_event(ev: &Event, id: U16, untitled: &Jv) -> R<Option<JsObject<Jv>>> {
    let Some(start) = ev.start else { return Ok(None) };
    let all_day = start.is_date;
    let date = start.date_str();
    let start_time = if all_day { u16s("00:00") } else { start.time_str() };
    let mut duration = "1h";
    let mut custom: Option<f64> = None;
    let mut end_date: Option<U16> = None;
    let mut continuous = false;
    if let Some(end) = ev.end {
        // Wall-clock difference (TZID ignored): over the October night a
        // Sat 22:00 – Sun 06:00 is 8 hours, not 9 (2944b #11).
        let r = round((end.wall_ms(end.second) - start.wall_ms(start.second)) / 60_000.0);
        let minutes = if r.is_nan() { r } else { r.max(0.0) };
        let end_day = end.date_str();
        if all_day {
            duration = "allday";
            // DTEND of an all-day event is exclusive.
            let last = span::shift_by(Some(&Jv::Str(end_day)), -1.0)?;
            if last > date {
                end_date = Some(last);
            }
        } else if minutes <= 0.0 {
            duration = "1h";
        } else if minutes > MINUTES_PER_DAY || end_day > date {
            let window = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
            let window = if window == 0.0 || window.is_nan() { MINUTES_PER_DAY } else { window };
            if end_day > date {
                end_date = Some(end_day);
                continuous = true;
            }
            match exact_duration(window) {
                Some(d) => duration = d,
                None => {
                    duration = "custom";
                    custom = Some(window);
                }
            }
        } else {
            match exact_duration(minutes) {
                Some(d) => duration = d,
                None => {
                    duration = "custom";
                    custom = Some(minutes);
                }
            }
        }
    } else if all_day {
        duration = "allday";
    }
    let uid = ev.uid.as_deref().map(trim);
    let title = match ev.summary.as_deref().map(trim) {
        Some(t) if !t.is_empty() => Jv::Str(t.to_vec()),
        _ => untitled.clone(),
    };
    let opt_text = |v: &Option<U16>| -> Jv {
        match v.as_deref().map(trim) {
            Some(t) if !t.is_empty() => Jv::Str(t.to_vec()),
            _ => super::js::undef(),
        }
    };
    let mut exdates: Vec<U16> = ev.exdates.iter().map(Time::date_str).collect();
    exdates.sort();
    exdates.dedup();
    let mut o = JsObject::new();
    o.set("id", Jv::Str(id));
    o.set("title", title);
    o.set("date", Jv::Str(date));
    o.set("startTime", Jv::Str(start_time));
    o.set("duration", Jv::s(duration));
    o.set("reminder", Jv::s("none"));
    o.set("reminders", Jv::Arr(Vec::new()));
    o.set("color", Jv::s(pick_color(uid)));
    o.set("address", opt_text(&ev.location));
    o.set("note", opt_text(&ev.description));
    if let Some(m) = custom {
        o.set("customDurationMinutes", Jv::Num(m));
    }
    if let Some(e) = end_date {
        o.set("endDate", Jv::Str(e));
    }
    if continuous {
        o.set("spanMode", Jv::s("continuous"));
    }
    if let Some(r) = &ev.rrule {
        o.set("rrule", Jv::Str(r.clone()));
    }
    if !exdates.is_empty() {
        o.set("exdates", Jv::Arr(exdates.into_iter().map(Jv::Str).collect()));
    }
    Ok(Some(o))
}

fn without_recurrence(mut o: JsObject<Jv>) -> JsObject<Jv> {
    o.remove("rrule");
    o.remove("exdates");
    o
}

fn ics_id(parts: &[&[u16]]) -> U16 {
    let mut s = u16s("ics:");
    for p in parts {
        s.extend_from_slice(p);
    }
    s
}

/// `parseIcsDetailed(text, {untitled})`: the records, whether the file was
/// cut, and the places of the records that need a fresh random id
/// (`ics:<uuid>`, set by the platform). `None` = no iCalendar file.
pub fn import(text: &[u16], zone: &Zone, untitled: &Jv) -> R<Option<Jv>> {
    let Some((events, truncated)) = parse_file(text, zone) else { return Ok(None) };
    let mut masters: Vec<(U16, JsObject<Jv>)> = Vec::new();
    let mut cancelled: Vec<U16> = Vec::new();
    let mut loose: Vec<JsObject<Jv>> = Vec::new();
    let cancelled_status = |ev: &Event| ev.status.as_deref().is_some_and(|s| is(s, "CANCELLED"));
    for ev in events.iter().filter(|e| e.recurrence_id.is_none()) {
        let uid = ev.uid.as_deref().map(trim).filter(|u| !u.is_empty());
        if cancelled_status(ev) {
            if let Some(u) = uid {
                cancelled.push(u.to_vec());
            }
            continue;
        }
        let id = uid.map_or_else(|| u16s("ics:"), |u| ics_id(&[u]));
        let Some(mapped) = to_calendar_event(ev, id, untitled)? else { continue };
        match uid {
            Some(u) => match masters.iter_mut().find(|(k, _)| k.as_slice() == u) {
                Some(slot) => slot.1 = mapped,
                None => masters.push((u.to_vec(), mapped)),
            },
            None => loose.push(mapped),
        }
    }
    let mut overrides: Vec<(U16, JsObject<Jv>)> = Vec::new();
    for ev in events.iter() {
        let Some(rid) = ev.recurrence_id else { continue };
        let uid = ev.uid.as_deref().map(trim).filter(|u| !u.is_empty());
        let original = rid.date_str();
        let Some(uid) = uid else {
            if cancelled_status(ev) {
                continue;
            }
            if let Some(mapped) = to_calendar_event(ev, u16s("ics:"), untitled)? {
                loose.push(without_recurrence(mapped));
            }
            continue;
        };
        if cancelled.iter().any(|u| u.as_slice() == uid) {
            continue;
        }
        if let Some((_, master)) = masters.iter_mut().find(|(k, _)| k.as_slice() == uid) {
            if master.get("rrule").is_some_and(Jv::truthy) {
                let mut ex: Vec<U16> = match master.get("exdates") {
                    Some(Jv::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect(),
                    _ => Vec::new(),
                };
                if !ex.contains(&original) {
                    ex.push(original.clone());
                }
                ex.sort();
                master.set("exdates", Jv::Arr(ex.into_iter().map(Jv::Str).collect()));
            }
        }
        if cancelled_status(ev) {
            continue;
        }
        let compact: U16 = original.iter().copied().filter(|&u| u != c('-')).collect();
        let id = ics_id(&[uid, &u16s("@"), &compact]);
        if let Some(mapped) = to_calendar_event(ev, id.clone(), untitled)? {
            let mapped = without_recurrence(mapped);
            match overrides.iter_mut().find(|(k, _)| *k == id) {
                Some(slot) => slot.1 = mapped,
                None => overrides.push((id, mapped)),
            }
        }
    }
    let first_loose = masters.len() + overrides.len();
    let fresh: Vec<Jv> = (0..loose.len()).map(|i| Jv::Num((first_loose + i) as f64)).collect();
    let all: Vec<Jv> = masters.into_iter().map(|(_, o)| o).chain(overrides.into_iter().map(|(_, o)| o)).chain(loose).map(Jv::Obj).collect();
    let mut o = JsObject::new();
    o.set("events", Jv::Arr(all));
    o.set("truncated", Jv::Bool(truncated));
    o.set("fresh", Jv::Arr(fresh));
    Ok(Some(Jv::Obj(o)))
}

/// The fields an .ics file describes — what a re-import may replace.
const IMPORTED_FIELDS: [&str; 11] = ["title", "date", "startTime", "duration", "customDurationMinutes", "endDate", "spanMode", "rrule", "exdates", "address", "note"];

/// `mergeReimportedEvent(existing, imported)`: the file's content fields
/// replace the record's; a field the file no longer has is cleared.
pub fn merge(existing: Option<&Jv>, imported: Option<&Jv>) -> R<Jv> {
    let mut merged = match def(existing) {
        Some(v) => v.spread(),
        None => JsObject::new(),
    };
    for k in IMPORTED_FIELDS {
        match super::js::get(imported, k)? {
            None => {
                merged.remove(k);
            }
            Some(v) => merged.set(k, v.clone()),
        }
    }
    Ok(Jv::Obj(merged))
}

// ── the export ──────────────────────────────────────────────────────────────

const PRODID: &str = "-//Aregoland//Kalender 1.0//DE";
const PERSONAL: &str = "personal";

fn s_of(parts: &[&[u16]]) -> U16 {
    parts.concat()
}

/// `escapeText(value)` (§3.3.11): backslash, line breaks, `;` and `,`
/// escaped, other control characters dropped.
fn escape_text(v: Option<&Jv>) -> R<U16> {
    let s = string(v, "replace")?;
    let mut out = U16::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let u = s[i];
        match u {
            0x5C => out.extend_from_slice(&u16s("\\\\")),
            0x0D | 0x0A => {
                if u == 0x0D && s.get(i + 1) == Some(&0x0A) {
                    i += 1;
                }
                out.extend_from_slice(&u16s("\\n"));
            }
            0x3B => out.extend_from_slice(&u16s("\\;")),
            0x2C => out.extend_from_slice(&u16s("\\,")),
            0x00..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F | 0x7F => {}
            _ => out.push(u),
        }
        i += 1;
    }
    Ok(out)
}

/// `safeRRule(rrule)`: only the characters a rule has.
fn safe_rrule(v: Option<&Jv>) -> R<Option<U16>> {
    if !truthy(v) {
        return Ok(None);
    }
    let r = trim(string(v, "trim")?);
    let r = if r.len() >= 6 && is(&upper(&r[..6]), "RRULE:") { &r[6..] } else { r };
    let ok = !r.is_empty() && r.iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || b"=;,+-:".contains(&(u as u8))));
    Ok(ok.then(|| r.to_vec()))
}

/// `dateBasic(iso)`: the dashes dropped.
fn date_basic(v: Option<&Jv>) -> R<U16> {
    Ok(string(v, "replace")?.iter().copied().filter(|&u| u != c('-')).collect())
}

/// `dateTimeBasic(date, time)`: `YYYYMMDDTHHMM00` (the first colon dropped).
fn date_time_basic(date: Option<&Jv>, time: Option<&Jv>) -> R<U16> {
    let d = date_basic(date)?;
    let t = string(time, "replace")?;
    let mut tt = t.to_vec();
    if let Some(p) = tt.iter().position(|&u| u == c(':')) {
        tt.remove(p);
    }
    Ok(s_of(&[&d, &u16s("T"), &tt, &u16s("00")]))
}

fn str_jv(s: U16) -> Jv {
    Jv::Str(s)
}

/// `iso.split("-").map(Number)`: the first three, NaN for a missing one.
fn ymd(iso: Option<&Jv>) -> R<(f64, f64, f64)> {
    let s = string(iso, "split")?;
    let p: Vec<&[u16]> = s.split(|&u| u == c('-')).collect();
    let n = |i: usize| p.get(i).map_or(f64::NAN, |x| str_to_num(x));
    Ok((n(0), n(1), n(2)))
}

fn day_iso(day: f64) -> U16 {
    let (y, m0, d) = if day.is_nan() { (f64::NAN, f64::NAN, f64::NAN) } else { civil(day) };
    u16s(&format!("{}-{}-{}", pad0(&num_string(y), 4), pad0(&num_string(m0 + 1.0), 2), pad0(&num_string(d), 2)))
}

/// `addDays(iso, days)` (setUTCFullYear: years 0..99 stay).
fn add_days(iso: Option<&Jv>, days: f64) -> R<U16> {
    let (y, m, d) = ymd(iso)?;
    Ok(day_iso(clip_day(make_day(y, m - 1.0, d + days))))
}

/// `Date.UTC(y, m, d)` as a day number: a year 0..99 is 1900 + year.
fn utc_day(y: f64, m: f64, d: f64) -> f64 {
    let yi = if y.is_finite() { y.trunc() } else { y };
    let y = if (0.0..=99.0).contains(&yi) { 1900.0 + yi } else { y };
    clip_day(make_day(y, m, d))
}

/// `getUTCDay()` of a day number (NaN stays NaN).
fn week_day(day: f64) -> f64 {
    if day.is_nan() {
        f64::NAN
    } else {
        (day + 4.0).rem_euclid(7.0)
    }
}

/// `nowStampUtc()`.
fn stamp(now: f64) -> U16 {
    let day = (now / MS_PER_DAY).floor();
    let (y, m0, d) = civil(day);
    let within = now - day * MS_PER_DAY;
    let p2 = |x: f64| pad0(&num_string(x), 2);
    u16s(&format!(
        "{}{}{}T{}{}{}Z",
        num_string(y),
        p2(m0 + 1.0),
        p2(d),
        p2((within / 3_600_000.0).floor()),
        p2((within / 60_000.0).floor() % 60.0),
        p2((within / 1000.0).floor() % 60.0)
    ))
}

/// `addMinutes(time, minutes)`: HH:mm and the days carried.
fn add_minutes(time: Option<&Jv>, minutes: Option<&Jv>) -> R<(U16, f64)> {
    let total = to_num(Some(&js_add(Some(&Jv::Num(span::to_minutes(time)?)), minutes)));
    let day_offset = (total / MINUTES_PER_DAY).floor();
    let rem = ((total % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    let p2 = |x: f64| pad0(&num_string(x), 2);
    Ok((u16s(&format!("{}:{}", p2((rem / 60.0).floor()), p2(rem % 60.0))), day_offset))
}

/// RFC 5545 folding: lines over 75 octets go on with CRLF + space (74
/// octets), cut only between whole characters.
fn fold(line: &[u16]) -> U16 {
    if line.len() <= 25 {
        return line.to_vec();
    }
    let mut out = U16::with_capacity(line.len() + 8);
    let mut bytes = 0;
    let mut limit = 75;
    for ch in code_points(line) {
        let len = match ch.as_slice() {
            [u] if *u < 0x80 => 1,
            [u] if *u < 0x800 => 2,
            [_] => 3,
            _ => 4,
        };
        if bytes + len > limit {
            out.extend_from_slice(&u16s("\r\n "));
            bytes = 0;
            limit = 74;
        }
        out.extend_from_slice(&ch);
        bytes += len;
    }
    out
}

#[derive(Default)]
struct VEvent {
    uid: U16,
    dtstart: U16,
    dtend: Option<U16>,
    is_date: bool,
    summary: Option<Jv>,
    description: Option<Jv>,
    location: Option<Jv>,
    rrule: Option<Jv>,
    exdates: Option<Jv>,
    exdate_is_date: bool,
    exdate_time: Option<Jv>,
}

fn opt(v: Option<&Jv>) -> Option<Jv> {
    def(v).cloned()
}

fn build_vevent(ev: &VEvent, dtstamp: &[u16], out: &mut Vec<U16>) -> R<()> {
    out.push(u16s("BEGIN:VEVENT"));
    out.push(s_of(&[&u16s("UID:"), &escape_text(Some(&Jv::Str(ev.uid.clone())))?]));
    out.push(s_of(&[&u16s("DTSTAMP:"), dtstamp]));
    let (ds, de) = if ev.is_date { ("DTSTART;VALUE=DATE:", "DTEND;VALUE=DATE:") } else { ("DTSTART:", "DTEND:") };
    out.push(s_of(&[&u16s(ds), &ev.dtstart]));
    if let Some(e) = &ev.dtend {
        out.push(s_of(&[&u16s(de), e]));
    }
    for (name, v) in [("SUMMARY:", &ev.summary), ("DESCRIPTION:", &ev.description), ("LOCATION:", &ev.location)] {
        if truthy(v.as_ref()) {
            out.push(s_of(&[&u16s(name), &escape_text(v.as_ref())?]));
        }
    }
    let rrule = safe_rrule(ev.rrule.as_ref())?;
    if let Some(r) = &rrule {
        out.push(s_of(&[&u16s("RRULE:"), r]));
    }
    // EXDATE only next to a rule.
    let ex = ev.exdates.as_ref();
    if rrule.is_some() && truthy(ex) && gt(length(ex)?.as_ref(), Some(&Jv::Num(0.0))) {
        let items = match ex {
            Some(Jv::Arr(a)) => a.clone(),
            _ => return Err(type_error("ev.exdates.map is not a function")),
        };
        let time = match def(ev.exdate_time.as_ref()) {
            None | Some(Jv::Null) => Jv::s("00:00"),
            Some(t) => t.clone(),
        };
        let mut vals = Vec::new();
        for d in &items {
            vals.push(Jv::Str(if ev.exdate_is_date { date_basic(Some(d))? } else { date_time_basic(Some(d), Some(&time))? }));
        }
        let joined = super::js::join(&vals, &u16s(","));
        let head = if ev.exdate_is_date { "EXDATE;VALUE=DATE:" } else { "EXDATE:" };
        out.push(s_of(&[&u16s(head), &joined]));
    }
    out.push(u16s("END:VEVENT"));
    Ok(())
}

/// `v.length` (a text's, an array's, an object's member).
fn length(v: Option<&Jv>) -> R<Option<Jv>> {
    Ok(match def(v) {
        Some(Jv::Arr(a)) => Some(Jv::Num(a.len() as f64)),
        Some(Jv::Str(s)) => Some(Jv::Num(s.len() as f64)),
        Some(Jv::Obj(o)) => def(o.get("length")).cloned(),
        None => return Err(type_error("Cannot read properties of undefined (reading 'length')")),
        Some(Jv::Null) => return Err(type_error("Cannot read properties of null (reading 'length')")),
        _ => None,
    })
}

fn g<'a>(o: Option<&'a Jv>, k: &str) -> R<Option<&'a Jv>> {
    super::js::get(o, k)
}

/// `set.has(x)` over a list (SameValueZero).
fn has(list: &[Jv], x: &Jv) -> bool {
    list.iter().any(|v| super::js::same_value_zero(v, x))
}

struct Export<'a> {
    range_start: Option<&'a Jv>,
    range_end: Option<&'a Jv>,
    dtstamp: U16,
    lines: Vec<U16>,
}

impl<'a> Export<'a> {
    /// `resolveSpan(ev, date)`.
    fn span(&self, ev: Option<&Jv>, date: Option<&Jv>) -> R<span::Span> {
        span::resolve(ev, date)
    }

    /// `eventTimes(ev, date)`.
    fn event_times(&self, ev: Option<&Jv>, date: Option<&Jv>) -> R<(U16, U16, bool)> {
        let all_day = g(ev, "duration")?.is_some_and(|d| d.is_str("allday"));
        let sp = self.span(ev, date)?;
        if all_day {
            let last = if sp.continuous { or_undef(sp.end_date.clone()) } else { or_undef(date.cloned()) };
            let after = add_days(Some(&last), 1.0)?;
            return Ok((date_basic(date)?, date_basic(Some(&Jv::Str(after)))?, true));
        }
        let minutes = span::duration_minutes(g(ev, "duration")?, g(ev, "customDurationMinutes")?);
        let start_time = g(ev, "startTime")?;
        let dtstart = date_time_basic(date, start_time)?;
        if sp.continuous && sp.day_count > 1.0 {
            let end = or_undef(sp.end_date.clone());
            let end_min = Jv::Str(span::from_minutes(Some(&Jv::Num(sp.end_min))));
            return Ok((dtstart, date_time_basic(Some(&end), Some(&end_min))?, false));
        }
        let (end_time, offset) = add_minutes(start_time, minutes.as_ref())?;
        let end_day = if offset > 0.0 { Jv::Str(add_days(date, offset)?) } else { or_undef(date.cloned()) };
        Ok((dtstart, date_time_basic(Some(&end_day), Some(&Jv::Str(end_time)))?, false))
    }

    /// `windowStartDays(ev, instanceDate)`.
    fn window_days(&self, ev: Option<&Jv>, instance: &Jv) -> R<Vec<Jv>> {
        let sp = self.span(ev, Some(instance))?;
        if sp.continuous || sp.day_count == 1.0 {
            return Ok(vec![instance.clone()]);
        }
        let count = if sp.overnight { sp.day_count - 1.0 } else { sp.day_count };
        let count = if count.is_finite() && count > 0.0 { count.floor() as usize } else { 0 };
        (0..count).map(|i| Ok(Jv::Str(span::shift_by(Some(instance), i as f64)?))).collect()
    }

    /// `eventInRange(ev, rangeStart, rangeEnd)`.
    fn event_in_range(&self, ev: Option<&Jv>) -> R<bool> {
        if gt(g(ev, "date")?, self.range_end) {
            return Ok(false);
        }
        if truthy(g(ev, "rrule")?) {
            return Ok(true);
        }
        let sp = self.span(ev, None)?;
        Ok(super::js::ge(sp.end_date.as_ref(), self.range_start))
    }

    /// `buildEventVevent(ev, …)`.
    fn own_event(&mut self, ev: &Jv) -> R<()> {
        let e = Some(ev);
        let shielded = g(e, "shielded")?.is_some_and(|s| matches!(s, Jv::Bool(true)));
        let id = string(g(e, "id")?, "startsWith")?;
        let base_uid = if id.starts_with(&u16s("ics:")) { id[4..].to_vec() } else { s_of(&[id, &u16s("@aregoland")]) };
        let sp = self.span(e, None)?;
        let multi = !sp.continuous && sp.day_count > 1.0;
        let skipped = span::skipped(e)?;
        let plain: U16 = match base_uid.strip_suffix(u16s("@aregoland").as_slice()) {
            Some(p) => p.to_vec(),
            None => base_uid.clone(),
        };
        let day_uid = |day: &Jv| -> R<U16> { Ok(s_of(&[&plain, &u16s("-"), &date_basic(Some(day))?, &u16s("@aregoland")])) };
        let content = |k: &str| -> R<Option<Jv>> { Ok(if shielded { None } else { opt(g(e, k)?) }) };
        let rrule = g(e, "rrule")?;
        if truthy(rrule) && (shielded || multi) {
            for occ in span::instance_starts(e, self.range_start, self.range_end)? {
                for day in self.window_days(e, &occ)? {
                    if lt(Some(&day), self.range_start) || gt(Some(&day), self.range_end) || has(&skipped, &day) {
                        continue;
                    }
                    let (dtstart, dtend, is_date) = self.event_times(e, Some(&day))?;
                    let v = VEvent { uid: day_uid(&day)?, dtstart, dtend: Some(dtend), is_date, summary: content("title")?, description: content("note")?, location: content("address")?, ..VEvent::default() };
                    build_vevent(&v, &self.dtstamp, &mut self.lines)?;
                }
            }
            return Ok(());
        }
        let date = or_undef(opt(g(e, "date")?));
        let days: Vec<Jv> = if multi { self.window_days(e, &date)?.into_iter().filter(|d| !has(&skipped, d)).collect() } else { vec![date] };
        for day in days {
            let (dtstart, dtend, is_date) = self.event_times(e, Some(&day))?;
            let v = VEvent {
                uid: if multi { day_uid(&day)? } else { base_uid.clone() },
                dtstart,
                dtend: Some(dtend),
                is_date,
                summary: content("title")?,
                description: content("note")?,
                location: content("address")?,
                rrule: if multi { None } else { opt(rrule) },
                exdates: if multi { None } else { opt(g(e, "exdates")?) },
                exdate_is_date: is_date,
                exdate_time: opt(g(e, "startTime")?),
            };
            build_vevent(&v, &self.dtstamp, &mut self.lines)?;
        }
        Ok(())
    }

    /// `buildSpaceEventVevent(se)`.
    fn space_event(&mut self, se: &Jv) -> R<()> {
        let s = Some(se);
        let time = g(s, "time")?;
        let date = g(s, "date")?;
        let all_day = !truthy(time) || time.is_some_and(|t| t.is_str("00:00"));
        let (dtstart, dtend) = if all_day {
            (date_basic(date)?, date_basic(Some(&Jv::Str(add_days(date, 1.0)?)))?)
        } else {
            let start = date_time_basic(date, time)?;
            let (end_time, offset) = add_minutes(time, Some(&Jv::Num(60.0)))?;
            let end_day = if offset > 0.0 { Jv::Str(add_days(date, offset)?) } else { or_undef(date.cloned()) };
            (start, date_time_basic(Some(&end_day), Some(&Jv::Str(end_time)))?)
        };
        let v = VEvent {
            uid: s_of(&[&u16s("space-"), &to_str(g(s, "spaceId")?), &u16s("-"), &to_str(g(s, "postId")?), &u16s("@aregoland")]),
            dtstart,
            dtend: Some(dtend),
            is_date: all_day,
            summary: opt(g(s, "title")?),
            description: Some(Jv::Str(s_of(&[&u16s("Haus: "), &to_str(g(s, "spaceName")?)]))),
            location: opt(g(s, "location")?),
            ..VEvent::default()
        };
        build_vevent(&v, &self.dtstamp, &mut self.lines)
    }

    /// `birthdayInRange(bd, rangeStart, rangeEnd)`.
    fn birthday_in_range(&self, bd: Option<&Jv>) -> R<bool> {
        let first = |v: Option<&Jv>| -> R<f64> {
            let s = string(v, "slice")?;
            Ok(parse_int(&s[..s.len().min(4)]))
        };
        let (start_year, end_year) = (first(self.range_start)?, first(self.range_end)?);
        let md = to_str(g(bd, "date")?);
        let mut y = start_year;
        // Both years are at most four digits: the loop is bounded.
        while y <= end_year {
            let date = Jv::Str(s_of(&[&u16s(&num_string(y)), &u16s("-"), &md]));
            if super::js::ge(Some(&date), self.range_start) && le(Some(&date), self.range_end) {
                return Ok(true);
            }
            y += 1.0;
        }
        Ok(false)
    }

    /// `buildBirthdayVevent(bd, …)`.
    fn birthday(&mut self, bd: &Jv) -> R<()> {
        let b = Some(bd);
        let md_v = g(b, "date")?;
        let md = to_str(md_v);
        let shape = md.len() == 5 && digits(&md[..2]) && md[2] == c('-') && digits(&md[3..]);
        if !shape {
            return Ok(());
        }
        let mut year = match def(g(b, "year")?) {
            None | Some(Jv::Null) => {
                let s = string(self.range_start, "slice")?;
                Jv::Num(parse_int(&s[..s.len().min(4)]))
            }
            Some(y) => y.clone(),
        };
        // 29 February: anchored in the last leap year before, the rule names
        // the last day of February (a common year shows it on the 28th).
        let leap_day = md_v.is_some_and(|v| v.is_str("02-29"));
        if leap_day {
            let leap = |y: f64| (y % 4.0 == 0.0 && y % 100.0 != 0.0) || y % 400.0 == 0.0;
            let mut found = false;
            // Any real year meets a leap year within 8; NaN never (the web
            // looped there for ever).
            for _ in 0..9 {
                let y = to_num(Some(&year));
                if leap(y) {
                    found = true;
                    break;
                }
                year = Jv::Num(y - 1.0);
            }
            if !found {
                return Ok(());
            }
        }
        let anchor = Jv::Str(s_of(&[&pad_units(&to_str(Some(&year)), 4), &u16s("-"), &md]));
        let v = VEvent {
            uid: s_of(&[&u16s("birthday-"), &to_str(g(b, "id")?), &u16s("@aregoland")]),
            dtstart: date_basic(Some(&anchor))?,
            dtend: Some(date_basic(Some(&Jv::Str(add_days(Some(&anchor), 1.0)?)))?),
            is_date: true,
            summary: Some(Jv::Str(s_of(&[&u16s("🎂 "), &to_str(g(b, "name")?)]))),
            description: opt(g(b, "note")?),
            rrule: Some(Jv::s(if leap_day { "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" } else { "FREQ=YEARLY" })),
            ..VEvent::default()
        };
        build_vevent(&v, &self.dtstamp, &mut self.lines)
    }

    /// `block.daysOfWeek.map(d => (d + 1) % 7)`.
    fn targets(block: Option<&Jv>) -> R<Vec<f64>> {
        let dows = g(block, "daysOfWeek")?;
        let Some(Jv::Arr(a)) = def(dows) else { return Err(type_error("block.daysOfWeek.map is not a function")) };
        Ok(a.iter().map(|d| to_num(Some(&js_add(Some(d), Some(&Jv::Num(1.0))))) % 7.0).collect())
    }

    fn no_days(block: Option<&Jv>) -> R<bool> {
        let dows = g(block, "daysOfWeek")?;
        Ok(!truthy(dows) || same(length(dows)?.as_ref(), Some(&Jv::Num(0.0))))
    }

    /// `blockMinutes(block)`.
    fn block_minutes(block: Option<&Jv>) -> R<f64> {
        let diff = span::to_minutes(g(block, "endTime")?)? - span::to_minutes(g(block, "startTime")?)?;
        Ok(if diff < 0.0 { diff + MINUTES_PER_DAY } else { diff })
    }

    /// `buildBlockVevent(block, …)`.
    fn block(&mut self, block: &Jv) -> R<()> {
        let b = Some(block);
        if Self::no_days(b)? {
            return Ok(());
        }
        let minutes = Self::block_minutes(b)?;
        if minutes <= 0.0 {
            return Ok(());
        }
        let targets = Self::targets(b)?;
        let hit = |wd: f64| targets.iter().any(|&t| t == wd || (t.is_nan() && wd.is_nan()));
        let (ys, ms, ds) = ymd(self.range_start)?;
        let mut anchor = utc_day(ys, ms - 1.0, ds);
        let mut safety = 0;
        while !hit(week_day(anchor)) && safety < 7 {
            anchor = clip_day(anchor + 1.0);
            safety += 1;
        }
        let anchor_iso = Jv::Str(day_iso(anchor));
        if !hit(week_day(anchor)) || gt(Some(&anchor_iso), self.range_end) {
            return Ok(());
        }
        let names = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
        let dows = match def(g(b, "daysOfWeek")?) {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let byday: Vec<Jv> = dows
            .iter()
            .map(|d| {
                let key = String::from_utf16_lossy(&to_str(Some(d)));
                match key.as_str() {
                    "0" | "1" | "2" | "3" | "4" | "5" | "6" => Jv::s(names[key.parse::<usize>().expect("digit")]),
                    "length" => Jv::Num(7.0),
                    _ => Jv::s("MO"),
                }
            })
            .collect();
        let until = s_of(&[&date_basic(self.range_end)?, &u16s("T235959")]);
        let rrule = s_of(&[&u16s("FREQ=WEEKLY;BYDAY="), &super::js::join(&byday, &u16s(",")), &u16s(";UNTIL="), &until]);
        let start_time = g(b, "startTime")?;
        let dtstart = date_time_basic(Some(&anchor_iso), start_time)?;
        let (end_time, offset) = add_minutes(start_time, Some(&Jv::Num(minutes)))?;
        let end_day = if offset > 0.0 { Jv::Str(add_days(Some(&anchor_iso), offset)?) } else { anchor_iso.clone() };
        let dtend = date_time_basic(Some(&end_day), Some(&Jv::Str(end_time)))?;
        let mut exdates: Vec<Jv> = Vec::new();
        let exceptions = g(b, "exceptions")?;
        if truthy(exceptions) && gt(length(exceptions)?.as_ref(), Some(&Jv::Num(0.0))) {
            for ex in iterate(exceptions)? {
                let x = Some(&ex);
                let (sd, ed) = (g(x, "startDate")?, g(x, "endDate")?);
                if !iso_day(sd) || !iso_day(ed) {
                    continue;
                }
                let mut cur = if lt(sd, Some(&anchor_iso)) { anchor_iso.clone() } else { or_undef(sd.cloned()) };
                let last = if gt(ed, self.range_end) { or_undef(self.range_end.cloned()) } else { or_undef(ed.cloned()) };
                // Past 9999 a day is no plain date and still sorts before the
                // end („10000-01-01" < „9999-12-31"): the web looped there for
                // ever, the core ends.
                while le(Some(&cur), Some(&last)) && iso_day(Some(&cur)) {
                    let (y, m, d) = ymd(Some(&cur))?;
                    if hit(week_day(utc_day(y, m - 1.0, d))) {
                        exdates.push(cur.clone());
                    }
                    cur = Jv::Str(add_days(Some(&cur), 1.0)?);
                }
            }
        }
        let v = VEvent {
            uid: s_of(&[&u16s("block-"), &to_str(g(b, "id")?), &u16s("@aregoland")]),
            dtstart,
            dtend: Some(dtend),
            is_date: false,
            summary: Some(Jv::Str(s_of(&[&u16s("⏱ "), &to_str(g(b, "name")?)]))),
            rrule: Some(Jv::Str(rrule)),
            exdates: (!exdates.is_empty()).then_some(Jv::Arr(exdates)),
            exdate_is_date: false,
            exdate_time: opt(start_time),
            ..VEvent::default()
        };
        build_vevent(&v, &self.dtstamp, &mut self.lines)
    }

    /// `buildSubstituteVevents(block, …)`: per day of a substitute exception
    /// in the window, who stands in the block's window (part 8's
    /// `resolveBlockOnDate` over `all`) and which exception holds that day
    /// (`exceptionOn`). Until 4460ck the web handed both in (`subs`); a
    /// window whose ends are no plain days asks nothing, as the web did.
    fn substitutes(&mut self, block: &Jv, all: Option<&Jv>) -> R<()> {
        let b = Some(block);
        if Self::no_days(b)? {
            return Ok(());
        }
        let exceptions = g(b, "exceptions")?;
        let any = match def(exceptions) {
            None | Some(Jv::Null) => false,
            Some(Jv::Arr(a)) => {
                let mut f = false;
                for x in a {
                    if truthy(g(Some(x), "substituteBlockId")?) {
                        f = true;
                        break;
                    }
                }
                f
            }
            Some(_) => return Err(type_error("block.exceptions.some is not a function")),
        };
        if !any {
            return Ok(());
        }
        let targets = Self::targets(b)?;
        let hit = |wd: f64| targets.iter().any(|&t| t == wd || (t.is_nan() && wd.is_nan()));
        let minutes = Self::block_minutes(b)?;
        if minutes <= 0.0 {
            return Ok(());
        }
        let start_time = g(b, "startTime")?;
        let (end_time, offset) = add_minutes(start_time, Some(&Jv::Num(minutes)))?;
        let window = iso_day(self.range_start) && iso_day(self.range_end);
        for ex in iterate(exceptions)? {
            let x = Some(&ex);
            if !truthy(g(x, "substituteBlockId")?) {
                continue;
            }
            let (sd, ed) = (g(x, "startDate")?, g(x, "endDate")?);
            if !iso_day(sd) || !iso_day(ed) {
                continue;
            }
            let mut cur = if lt(sd, self.range_start) { or_undef(self.range_start.cloned()) } else { or_undef(sd.cloned()) };
            let last = if gt(ed, self.range_end) { or_undef(self.range_end.cloned()) } else { or_undef(ed.cloned()) };
            while le(Some(&cur), Some(&last)) && iso_day(Some(&cur)) {
                let (y, m, d) = ymd(Some(&cur))?;
                if hit(week_day(utc_day(y, m - 1.0, d))) {
                    if window {
                        let stand = match blocks::resolve(b, Some(&cur), all)? {
                            Jv::Bool(true) => Some(block.clone()),
                            Jv::Null => None,
                            other => Some(other),
                        };
                        let on = blocks::exception_on(b, Some(&cur))?;
                        let held = match &on {
                            Some(ex) => g(Some(ex), "id")?,
                            None => None,
                        };
                        let own = g(x, "id")?;
                        if let Some(effective) = stand.as_ref().filter(|_| same(held, own)) {
                            let effective = Some(effective);
                            let end_day = if offset > 0.0 { Jv::Str(add_days(Some(&cur), offset)?) } else { cur.clone() };
                            let v = VEvent {
                                uid: s_of(&[&u16s("blocksub-"), &to_str(g(b, "id")?), &u16s("-"), &to_str(g(x, "id")?), &u16s("-"), &to_str(Some(&cur)), &u16s("@aregoland")]),
                                dtstart: date_time_basic(Some(&cur), start_time)?,
                                dtend: Some(date_time_basic(Some(&end_day), Some(&Jv::Str(end_time.clone())))?),
                                is_date: false,
                                summary: Some(Jv::Str(s_of(&[&u16s("⏱ "), &to_str(g(effective, "name")?)]))),
                                ..VEvent::default()
                            };
                            build_vevent(&v, &self.dtstamp, &mut self.lines)?;
                        }
                    }
                }
                cur = Jv::Str(add_days(Some(&cur), 1.0)?);
            }
        }
        Ok(())
    }
}

/// `String(x).padStart(n, "0")` on a text.
fn pad_units(s: &[u16], n: usize) -> U16 {
    if s.len() >= n {
        return s.to_vec();
    }
    let mut out = vec![c('0'); n - s.len()];
    out.extend_from_slice(s);
    out
}

/// `isIsoDay(s)`: a plain `YYYY-MM-DD` text.
fn iso_day(v: Option<&Jv>) -> bool {
    match def(v) {
        Some(Jv::Str(s)) => s.len() == 10 && digits(&s[..4]) && s[4] == c('-') && digits(&s[5..7]) && s[7] == c('-') && digits(&s[8..]),
        _ => false,
    }
}

/// `generateIcs(input)`: the file's text. The sets cross as lists; `now`
/// is the stamp's instant. A `subs` the web still hands in is not read.
pub fn export(a: &Jv) -> R<Jv> {
    let mut x = Export { range_start: def(a.get("rangeStart")), range_end: def(a.get("rangeEnd")), dtstamp: stamp(to_num(def(a.get("now")))), lines: Vec::new() };
    for l in ["BEGIN:VCALENDAR", "VERSION:2.0", &format!("PRODID:{PRODID}"), "CALSCALE:GREGORIAN", "METHOD:PUBLISH"] {
        x.lines.push(u16s(l));
    }
    let list = |k: &str| -> R<Vec<Jv>> {
        match def(a.get(k)) {
            None => Ok(Vec::new()),
            v => iterate(v),
        }
    };
    let types = list("contentTypes")?;
    let layers = list("selectedLayerIds")?;
    let wants = |t: &str| has(&types, &Jv::s(t));
    let personal = has(&layers, &Jv::s(PERSONAL));
    if wants("events") && personal {
        for ev in list("ownEvents")? {
            if x.event_in_range(Some(&ev))? {
                x.own_event(&ev)?;
            }
        }
    }
    if wants("events") {
        for se in list("spaceEvents")? {
            let layer = Jv::Str(s_of(&[&u16s("space:"), &to_str(g(Some(&se), "spaceId")?)]));
            if !has(&layers, &layer) {
                continue;
            }
            let date = g(Some(&se), "date")?;
            if lt(date, x.range_start) || gt(date, x.range_end) {
                continue;
            }
            x.space_event(&se)?;
        }
    }
    if wants("birthdays") && personal {
        for bd in list("birthdays")? {
            if x.birthday_in_range(Some(&bd))? {
                x.birthday(&bd)?;
            }
        }
    }
    if wants("blocks") && personal {
        let all = def(a.get("blocks"));
        for block in list("blocks")? {
            x.block(&block)?;
            x.substitutes(&block, all)?;
        }
    }
    x.lines.push(u16s("END:VCALENDAR"));
    let mut out = U16::new();
    for (i, l) in x.lines.iter().enumerate() {
        if i > 0 {
            out.extend_from_slice(&u16s("\r\n"));
        }
        out.extend(fold(l));
    }
    out.extend_from_slice(&u16s("\r\n"));
    Ok(str_jv(out))
}

/// `presetRange(preset, today)` of today's local fields (`y`, `m` 0–11,
/// `d`): the export's window.
pub fn preset(a: &Jv) -> Jv {
    let n = |k: &str| to_num(def(a.get(k)));
    let (y, m, d) = (n("y"), n("m"), n("d"));
    let fmt = |day: f64| -> Jv {
        let (yy, m0, dd) = if day.is_nan() { (f64::NAN, f64::NAN, f64::NAN) } else { civil(day) };
        Jv::Str(u16s(&format!("{}-{}-{}", num_string(yy), pad0(&num_string(m0 + 1.0), 2), pad0(&num_string(dd), 2))))
    };
    let today = clip_day(make_day(y, m, d));
    let p = def(a.get("preset"));
    let is_p = |s: &str| p.is_some_and(|v| v.is_str(s));
    let (start, end) = if is_p("thisYear") {
        let ys = num_string(y);
        (Jv::Str(u16s(&format!("{ys}-01-01"))), Jv::Str(u16s(&format!("{ys}-12-31"))))
    } else if is_p("last12") {
        (fmt(clip_day(make_day(y - 1.0, m, d))), fmt(today))
    } else if is_p("next12") {
        (fmt(today), fmt(clip_day(make_day(y + 1.0, m, d))))
    } else {
        (fmt(today), fmt(today))
    };
    let mut o = JsObject::new();
    o.set("start", start);
    o.set("end", end);
    Jv::Obj(o)
}

// ── the questions ───────────────────────────────────────────────────────────

/// Part `ics`: `time`, `duration`, `instants`, `file`, `import`, `merge`,
/// `export`, `preset`.
pub fn query(q: &str, a: &Jv) -> R<Option<Jv>> {
    let arg = |n: &str| def(a.get(n));
    let text = |n: &str| -> R<U16> { Ok(string(arg(n), "split")?.to_vec()) };
    let zone = || Zone::read(arg("zone"));
    Ok(match q {
        "time" => {
            let v = string(arg("value"), "trim")?;
            Some(parse_time(v, truthy(arg("forceDate")), &zone()).map_or(Jv::Null, |t| t.to_jv()))
        }
        "duration" => Some(parse_duration(string(arg("value"), "trim")?).map_or(Jv::Null, Jv::Num)),
        "instants" => Some(utc_instants(&text("text")?).map_or(Jv::Null, |(lo, hi)| Jv::Arr(vec![Jv::Num(lo), Jv::Num(hi)]))),
        "file" => Some(match parse_file(&text("text")?, &zone()) {
            None => Jv::Null,
            Some((events, truncated)) => {
                let mut o = JsObject::new();
                o.set("events", Jv::Arr(events.iter().map(Event::to_jv).collect()));
                o.set("truncated", Jv::Bool(truncated));
                Jv::Obj(o)
            }
        }),
        "import" => {
            let untitled = match arg("untitled") {
                None | Some(Jv::Null) => Jv::s("(Ohne Titel)"),
                Some(u) => u.clone(),
            };
            Some(import(&text("text")?, &zone(), &untitled)?.unwrap_or(Jv::Null))
        }
        "merge" => Some(merge(arg("existing"), arg("imported"))?),
        "export" => Some(export(a)?),
        "preset" => Some(preset(a)),
        other => return Err(CoreError::Format(format!("day ics question: unknown variant `{other}`"))),
    })
}
