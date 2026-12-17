//! The smaller stores and rules of the Alltag frame (3897a):
//!
//! * `labels` — the saved appointment labels `aregoland_calendar_labels`
//!   (5.4, 3693; `calendar-labels.ts`): load, save, remove one.
//! * `alt` — the counter-proposal inbox `aregoland_calendar_alt_proposals_inbox`
//!   (1080b; `event-alternative-proposals.ts`), read past the shelf as the web
//!   read it: add (merged into an entry of the same id), resolve; and whether
//!   a received counter-proposal can be applied (`altApplyState`,
//!   `calendar-conflict-actions.ts`, 2944c #19, audit P6-3) — `ok`, `series`
//!   (the sender did not say which occurrence), `gone`. Whether an invitee
//!   is the sender's person is card 4's index: the first call names the
//!   device ids up to the first one that is the sender's own (`{need}`, with
//!   `broken` when an entry stopped the search), the second has `proven`.
//! * `days` — the „Tage" view `aregoland_calendar_days_config` (5.2, 3300e,
//!   2944b #24: a whole number of days 1–7 (5006), real weekdays 0–6 once each, the
//!   hour window clamped with its end after its start) and the home screen
//!   widget's filter `aregoland_day_widget_filter` (1155c, read past the shelf).
//! * `grid` — the rolling days of „Tage" (`calendar-grid.ts`, 309b): the next
//!   or previous N selected weekdays; in single-day mode the weekday filter is
//!   off. The adapter lays the anchor's clock time on each day.
//! * `withdrawn` — the cancelled appointment's display entry at its day and
//!   time (2076, 0.1.68; `calendar-withdrawn-bridge.ts`).
//! * `shown` — the `day` probe's count lines (3634; `day-shown-diag.ts`):
//!   counts only, no titles, no ids.
//! * `weekdays` — the short spoken form of a weekday choice for a collapsed
//!   summary line (2840 variant C; `weekday-summary.ts`): every day is the
//!   word for it, three or more days in a row a range („Mo–Fr"), the rest
//!   single names. The names come from the web (`t()`).

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{type_error, u16s, Jv};
use crate::viewmodel::{Context, CoreError};

use super::events;
use super::js::{self, array_or_empty, def, get, iterate, or_undef, same, same_value_zero, to_num, to_str, truthy};
use super::span;
use super::store;

type R<T> = Result<T, CoreError>;

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn write(cx: &Context, key: &crate::doors::LocalKey, v: Option<&Jv>) -> R<bool> {
    let text = store::stringify(v.unwrap_or(&Jv::Null)).ok_or_else(|| CoreError::Format("day: nothing to save".into()))?;
    Ok(store::write(cx, key, &text))
}

/// `raw ? JSON.parse(raw) : []`, kept only when it is a list.
fn list_of(raw: Option<String>) -> Vec<Jv> {
    match raw.as_deref() {
        Some(t) if !t.is_empty() => match events::parse_stored(t) {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

// ── labels ──────────────────────────────────────────────────────────────────

pub fn labels_load(cx: &Context) -> Vec<Jv> {
    list_of(store::read(cx, &keys::AREGOLAND_CALENDAR_LABELS))
}

pub fn labels_save(cx: &Context, labels: Option<&Jv>) -> R<bool> {
    write(cx, &keys::AREGOLAND_CALENDAR_LABELS, labels)
}

/// `removeLabel(id)`: the rest, written.
pub fn labels_remove(cx: &Context, id: Option<&Jv>) -> R<Jv> {
    let mut rest = Vec::new();
    for l in labels_load(cx) {
        if !same(get(Some(&l), "id")?, id) {
            rest.push(l);
        }
    }
    let rest = Jv::Arr(rest);
    labels_save(cx, Some(&rest))?;
    Ok(rest)
}

// ── the counter-proposal inbox ──────────────────────────────────────────────

/// `JSON.parse(localStorage.getItem(key) ?? "[]")`, a list or `[]`.
pub fn alt_load(cx: &Context) -> Vec<Jv> {
    match events::parse_stored(&store::committed(cx, &keys::AREGOLAND_CALENDAR_ALT_PROPOSALS_INBOX).unwrap_or_else(|| "[]".into())) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

pub fn alt_save(cx: &Context, items: Option<&Jv>) -> R<bool> {
    write(cx, &keys::AREGOLAND_CALENDAR_ALT_PROPOSALS_INBOX, items)
}

/// `items.findIndex((i) => i.proposalId === id())` — `id` is read per item,
/// after the item's own member (an empty inbox never reads it).
fn alt_index(items: &[Jv], id: impl Fn() -> R<Option<Jv>>) -> R<Option<usize>> {
    for (i, x) in items.iter().enumerate() {
        let mine = get(Some(x), "proposalId")?.cloned();
        if same(mine.as_ref(), id()?.as_ref()) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `addEventAlternativeProposal(entry)`: the record (`resolved: false`).
pub fn alt_add(cx: &Context, entry: Option<&Jv>) -> R<Jv> {
    let mut items = alt_load(cx);
    let idx = alt_index(&items, || Ok(get(entry, "proposalId")?.cloned()))?;
    let mut record = def(entry).map(Jv::spread).unwrap_or_default();
    record.set("resolved", Jv::Bool(false));
    let record = Jv::Obj(record);
    match idx {
        Some(i) => {
            let mut merged = items[i].spread();
            for (k, v) in record.spread().iter() {
                merged.set(k, v.clone());
            }
            items[i] = Jv::Obj(merged);
        }
        None => items.push(record.clone()),
    }
    alt_save(cx, Some(&Jv::Arr(items)))?;
    Ok(record)
}

/// `resolveAlternativeProposal(id)`: `true` when an entry was marked (and the
/// inbox written).
pub fn alt_resolve(cx: &Context, id: Option<&Jv>) -> R<bool> {
    let mut items = alt_load(cx);
    let Some(i) = alt_index(&items, || Ok(def(id).cloned()))? else { return Ok(false) };
    match &mut items[i] {
        Jv::Obj(o) => o.set("resolved", Jv::Bool(true)),
        Jv::Arr(_) => {}
        _ => return Err(type_error("Cannot create property 'resolved' on a primitive")),
    }
    alt_save(cx, Some(&Jv::Arr(items)))?;
    Ok(true)
}

/// `altApplyState(events, prop)` (see the module head).
pub fn alt_apply_state(events: Option<&Jv>, prop: Option<&Jv>, proven: Option<&Jv>) -> R<Jv> {
    let mut ev: Option<Jv> = None;
    for e in arr(events, "events.find")?.iter() {
        let id = get(Some(e), "id")?;
        if same(id, get(prop, "eventId")?) {
            ev = Some(e.clone());
            break;
        }
    }
    let Some(ev) = ev else { return Ok(Jv::s("gone")) };
    let from = get(prop, "fromDeviceId")?.cloned();
    let invitees = array_or_empty(get(Some(&ev), "invitees")?, "invitees.some")?.into_owned();
    let from_invitee = if invitees.is_empty() {
        false
    } else if let Some(Jv::Arr(proven)) = def(proven) {
        let mut found = false;
        for (i, inv) in invitees.iter().enumerate() {
            let id = get(Some(inv), "deviceId")?;
            if same(id, from.as_ref()) || matches!(proven.get(i), Some(Jv::Bool(true))) {
                found = true;
                break;
            }
        }
        found
    } else {
        let mut need = Vec::new();
        let mut broken = false;
        for inv in &invitees {
            if def(Some(inv)).is_none() || matches!(inv, Jv::Null) {
                broken = true;
                break;
            }
            let id = get(Some(inv), "deviceId")?.cloned();
            let mine = same(id.as_ref(), from.as_ref());
            need.push(or_undef(id));
            if mine {
                break;
            }
        }
        let mut o = JsObject::new();
        o.set("need", Jv::Arr(need));
        if broken {
            o.set("broken", Jv::Bool(true));
        }
        return Ok(Jv::Obj(o));
    };
    if !from_invitee {
        return Ok(Jv::s("gone"));
    }
    if !truthy(get(Some(&ev), "rrule")?) {
        return Ok(Jv::s("ok"));
    }
    let occ = get(prop, "occurrenceDate")?.cloned();
    if !truthy(occ.as_ref()) {
        return Ok(Jv::s("series"));
    }
    let occ = occ.unwrap();
    let starts = span::instance_starts(Some(&ev), Some(&occ), Some(&occ))?;
    Ok(Jv::s(if starts.iter().any(|s| same_value_zero(s, &occ)) { "ok" } else { "gone" }))
}

// ── the „Tage" view and the widget filter ───────────────────────────────────

fn days_default() -> Jv {
    obj(vec![
        ("count", Jv::Num(3.0)),
        ("selectedDays", Jv::Arr((0..7).map(|d| Jv::Num(d as f64)).collect())),
        ("startHour", Jv::Num(0.0)),
        ("endHour", Jv::Num(24.0)),
    ])
}

fn num(v: Option<&Jv>) -> Option<f64> {
    match def(v) {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `Math.max(lo, Math.min(hi, Math.round(x)))`.
fn clamp_round(x: f64, lo: f64, hi: f64) -> f64 {
    js::max(lo, js::min(hi, js::round(x)))
}

/// `loadDaysConfig()`.
pub fn days_config(cx: &Context) -> Jv {
    let text = store::read(cx, &keys::AREGOLAND_CALENDAR_DAYS_CONFIG).unwrap_or_else(|| "null".into());
    let Some(raw) = events::parse_stored(&text) else { return days_default() };
    let (Some(count), Some(Jv::Arr(days))) = (num(raw.get("count")), def(raw.get("selectedDays"))) else { return days_default() };
    if !raw.truthy() {
        return days_default();
    }
    let mut start = num(raw.get("startHour")).map_or(0.0, |x| clamp_round(x, 0.0, 23.0));
    let mut end = num(raw.get("endHour")).map_or(24.0, |x| clamp_round(x, 1.0, 24.0));
    if end <= start {
        start = 0.0;
        end = 24.0;
    }
    let count = if count.is_finite() { clamp_round(count, 1.0, 7.0) } else { 3.0 };
    let mut picked: Vec<f64> = Vec::new();
    for d in days {
        if let Jv::Num(n) = d {
            if n.fract() == 0.0 && n.is_finite() && *n >= 0.0 && *n <= 6.0 && !picked.iter().any(|p| p == n) {
                picked.push(*n);
            }
        }
    }
    picked.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let days = if picked.is_empty() { vec![Jv::Num(0.0)] } else { picked.into_iter().map(Jv::Num).collect() };
    obj(vec![("count", Jv::Num(count)), ("selectedDays", Jv::Arr(days)), ("startHour", Jv::Num(start)), ("endHour", Jv::Num(end))])
}

pub fn days_save(cx: &Context, cfg: Option<&Jv>) -> R<bool> {
    write(cx, &keys::AREGOLAND_CALENDAR_DAYS_CONFIG, cfg)
}

/// `loadDayWidgetFilter()` (past the shelf).
pub fn widget_filter(cx: &Context) -> Jv {
    let all = |on: [bool; 3]| obj(vec![("events", Jv::Bool(on[0])), ("tasks", Jv::Bool(on[1])), ("lists", Jv::Bool(on[2]))]);
    let raw = store::committed(cx, &keys::AREGOLAND_DAY_WIDGET_FILTER);
    let Some(raw) = raw.filter(|t| !t.is_empty()) else { return all([true; 3]) };
    match events::parse_stored(&raw) {
        None | Some(Jv::Null) => all([true; 3]),
        Some(p) => {
            let on = |k: &str| !matches!(p.get(k), Some(Jv::Bool(false)));
            all([on("events"), on("tasks"), on("lists")])
        }
    }
}

pub fn widget_save(cx: &Context, value: Option<&Jv>) -> R<bool> {
    write(cx, &keys::AREGOLAND_DAY_WIDGET_FILTER, value)
}

// ── the rolling days ────────────────────────────────────────────────────────

/// Most days a rolling view shows at once.
pub const ROLLING_MAX_COUNT: f64 = 31.0;

/// `rollingCount(count)`.
pub fn rolling_count(count: Option<&Jv>) -> f64 {
    let n = to_num(count);
    if !n.is_finite() {
        return 1.0;
    }
    ROLLING_MAX_COUNT.min(1f64.max(n.floor()))
}

/// `rollingDays(days)`.
pub fn rolling_days(days: Option<&Jv>) -> Vec<f64> {
    let Some(Jv::Arr(a)) = def(days) else { return Vec::new() };
    let mut out: Vec<f64> = Vec::new();
    for d in a {
        if let Jv::Num(n) = d {
            if n.is_finite() && n.fract() == 0.0 && *n >= 0.0 && *n <= 6.0 && !out.iter().any(|x| x == n) {
                out.push(*n);
            }
        }
    }
    out.sort_by(|a, b| a.partial_cmp(b).unwrap());
    out
}

/// A `YYYY-MM-DD` as `parseDate` reads it: its day number, NaN when unreadable.
fn day_of(ymd: Option<&Jv>) -> f64 {
    let Ok(s) = js::string(ymd, "split") else { return f64::NAN };
    let parts: Vec<f64> = js::split(s, b'-' as u16).iter().map(|p| js::str_to_num(p)).collect();
    let (y, m, d) = (parts.first().copied().unwrap_or(f64::NAN), parts.get(1).copied().unwrap_or(f64::NAN), parts.get(2).copied().unwrap_or(f64::NAN));
    if !y.is_finite() || !m.is_finite() || !d.is_finite() {
        return f64::NAN;
    }
    js::clip_day(js::make_day(y, m - 1.0, d))
}

/// `toDateStr` of a day number.
fn ymd_of(day: f64) -> Jv {
    let (y, m, d) = js::civil(day);
    Jv::s(&format!("{}-{}-{}", js::pad0(&js::num_string(y), 4), js::pad0(&js::num_string(m + 1.0), 2), js::pad0(&js::num_string(d), 2)))
}

/// `(getDay() + 6) % 7` of a day number (1970-01-01 was a Thursday).
fn weekday_mon(day: f64) -> f64 {
    (day + 3.0).rem_euclid(7.0)
}

/// `computeRollingDates` (`back`: `computeRollingDatesBefore`) as days.
pub fn rolling(anchor: Option<&Jv>, count: Option<&Jv>, days: Option<&Jv>, back: bool) -> Vec<Jv> {
    let count = rolling_count(count);
    let days = rolling_days(days);
    if days.is_empty() {
        return Vec::new();
    }
    let set: Vec<f64> = if count <= 1.0 { (0..7).map(|d| d as f64).collect() } else { days };
    let step = if back { -1.0 } else { 1.0 };
    let mut d = day_of(anchor);
    if back {
        d = js::clip_day(d - 1.0);
    }
    let mut out = Vec::new();
    let mut safety = 0;
    while (out.len() as f64) < count && safety < 400 {
        if !d.is_nan() && set.contains(&weekday_mon(d)) {
            out.push(ymd_of(d));
        }
        d = js::clip_day(d + step);
        safety += 1;
    }
    if back {
        out.reverse();
    }
    out
}

// ── the day map of the Alltag views ─────────────────────────────────────────

fn seg_date(seg: &Jv) -> Jv {
    match seg {
        Jv::Obj(o) => o.get("date").cloned().unwrap_or(Jv::Null),
        _ => Jv::Null,
    }
}

/// What stands on each day of the Alltag views (`eventsMap` of
/// `CalendarScreen.tsx`, 4477gz): the sources in their order, each
/// `{list, expand}`. An expanded source gives each record's pieces in the
/// range (recurrence, span and skipped days in one pass, 5.4.4); a one-time
/// record with no piece in the range still stands at its day. A source that
/// is not expanded (room tasks, done tasks, cancelled entries) stands at each
/// record's `date`. Answers `[[date, [[source, index, piece, change]…]]…]` in
/// the order the days were first met — the places, not copies, so the caller
/// hands out its own record where nothing changes (`piece` null) and else
/// its display copy (`displayCopy` with the piece and the change).
pub fn day_map(sources: Option<&Jv>, range_start: Option<&Jv>, range_end: Option<&Jv>) -> R<Jv> {
    let mut days: Vec<(Jv, Vec<Jv>)> = Vec::new();
    let mut put = |date: Jv, entry: Jv| {
        if let Some(slot) = days.iter_mut().find(|(d, _)| same(Some(d), Some(&date))) {
            slot.1.push(entry);
        } else {
            days.push((date, vec![entry]));
        }
    };
    let place = |s: usize, i: usize, seg: Jv, change: Jv| Jv::Arr(vec![Jv::Num(s as f64), Jv::Num(i as f64), seg, change]);
    for (s, src) in array_or_empty(sources, "sources.forEach")?.iter().enumerate() {
        let expand = truthy(get(Some(src), "expand")?);
        for (i, ev) in array_or_empty(get(Some(src), "list")?, "list.forEach")?.iter().enumerate() {
            let date = get(Some(ev), "date")?.cloned().unwrap_or(Jv::Null);
            if !expand {
                put(date, place(s, i, Jv::Null, Jv::Null));
                continue;
            }
            let pieces = span::display(Some(ev), range_start, range_end)?;
            if pieces.is_empty() {
                if !truthy(get(Some(ev), "rrule")?) {
                    put(date, place(s, i, Jv::Null, Jv::Null));
                }
                continue;
            }
            for piece in pieces {
                if let Jv::Arr(pair) = piece {
                    let mut pair = pair.into_iter();
                    let (seg, change) = (pair.next().unwrap_or(Jv::Null), pair.next().unwrap_or(Jv::Null));
                    put(seg_date(&seg), place(s, i, seg, change));
                }
            }
        }
    }
    Ok(Jv::Arr(days.into_iter().map(|(d, l)| Jv::Arr(vec![d, Jv::Arr(l)])).collect()))
}

// ── the cancelled appointment's entry ───────────────────────────────────────

const WITHDRAWN_PREFIX: &str = "withdrawn-event:";

/// `withdrawnCalendarEntries(echoes)`.
pub fn withdrawn(echoes: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for e in arr(echoes, "echoes.filter")?.iter() {
        if !get(Some(e), "object")?.is_some_and(|o| o.is_str("event")) {
            continue;
        }
        let mut id = u16s(WITHDRAWN_PREFIX);
        id.extend(to_str(get(Some(e), "id")?));
        let m = |k: &str| -> R<Jv> { Ok(or_undef(get(Some(e), k)?.cloned())) };
        out.push(obj(vec![
            ("id", Jv::Str(id)),
            ("title", m("title")?),
            ("date", m("date")?),
            ("startTime", m("startTime")?),
            ("duration", m("duration")?),
            ("customDurationMinutes", m("customDurationMinutes")?),
            ("reminder", Jv::s("none")),
            ("color", Jv::s("")),
            ("withdrawal", m("state")?),
        ]));
    }
    Ok(out)
}

/// `parseWithdrawnEventId(id)`.
pub fn withdrawn_id(id: Option<&Jv>) -> R<Option<Jv>> {
    let s = js::string(id, "startsWith")?;
    let prefix = u16s(WITHDRAWN_PREFIX);
    if !s.starts_with(&prefix) {
        return Ok(Some(Jv::Null));
    }
    let rest = &s[prefix.len()..];
    Ok(Some(if rest.is_empty() { Jv::Null } else { Jv::Str(rest.to_vec()) }))
}

// ── the probe's count lines ─────────────────────────────────────────────────

fn count_text(n: usize) -> String {
    n.to_string()
}

/// `v.filter(…)` / `v.map(…)`: only an array has them (`undefined` and
/// `null` throw too — no `?? []` here).
fn arr(v: Option<&Jv>, what: &str) -> R<Vec<Jv>> {
    match def(v) {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{what}')"))),
        Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{what}')"))),
        Some(_) => Err(type_error(&format!("{what} is not a function"))),
    }
}

fn list(i: Option<&Jv>, k: &str) -> R<Vec<Jv>> {
    arr(get(i, k)?, k)
}

/// `for (const x of v)` with `v.length`: an array, or a string's code
/// points counted in UTF-16 units.
fn iter_len(v: Option<&Jv>) -> R<(Vec<Jv>, usize)> {
    match def(v) {
        Some(Jv::Arr(a)) => Ok((a.clone(), a.len())),
        Some(Jv::Str(s)) => Ok((iterate(v)?, s.len())),
        _ => Err(type_error("value is not iterable")),
    }
}

/// `calendarShownText(i)` with `inMyCalendar` as its rule.
pub fn shown_calendar(i: Option<&Jv>) -> R<String> {
    let evs = list(i, "events")?;
    let mut for_others = 0;
    for ev in &evs {
        if !events::in_my_calendar(Some(ev))? {
            for_others += 1;
        }
    }
    let layers = list(i, "layers")?;
    let mut layer_of: Vec<(Jv, Jv)> = Vec::new();
    for l in &layers {
        let id = or_undef(get(Some(l), "spaceId")?.cloned());
        match layer_of.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
            Some(slot) => slot.1 = l.clone(),
            None => layer_of.push((id, l.clone())),
        }
    }
    let (space, space_len) = iter_len(get(i, "spaceEvents")?)?;
    let (mut house_off, mut house_no_layer) = (0, 0);
    for se in &space {
        let id = or_undef(get(Some(se), "spaceId")?.cloned());
        match layer_of.iter().find(|(k, _)| same_value_zero(k, &id)) {
            None => house_no_layer += 1,
            Some((_, l)) => {
                if !truthy(get(Some(l), "visible")?) {
                    house_off += 1;
                }
            }
        }
    }
    let mut layers_off = 0;
    for l in &layers {
        if !truthy(get(Some(l), "visible")?) {
            layers_off += 1;
        }
    }
    let invitations = list(i, "invitations")?;
    let mut declined = 0;
    for inv in &invitations {
        if get(Some(inv), "myStatus")?.is_some_and(|s| s.is_str("declined")) {
            declined += 1;
        }
    }
    Ok([
        format!("own={}", count_text(evs.len())),
        format!("forOthers={for_others}"),
        format!("house={}", count_text(space_len)),
        format!("houseLayerOff={house_off}"),
        format!("houseNoLayer={house_no_layer}"),
        format!("layersOff={layers_off}/{}", layers.len()),
        format!("invitations={}", invitations.len()),
        format!("declined={declined}"),
    ]
    .join(" "))
}

/// `dayTasksShownText(i)`.
pub fn shown_tasks(i: Option<&Jv>) -> R<String> {
    let (tasks, tasks_len) = iter_len(get(i, "tasks")?)?;
    let today = get(i, "today")?.cloned();
    let (mut open, mut done, mut snoozed, mut other, mut in_list, mut sub, mut recurring, mut due_later) = (0, 0, 0, 0, 0, 0, 0, 0);
    for t in &tasks {
        let status = get(Some(t), "status")?;
        let is = |s: &str| status.is_some_and(|x| x.is_str(s));
        if is("open") {
            open += 1;
        } else if is("done") {
            done += 1;
        } else if is("snoozed") {
            snoozed += 1;
        } else {
            other += 1;
        }
        let list_id = truthy(get(Some(t), "listId")?);
        let parent = truthy(get(Some(t), "parentTaskId")?);
        let rec = truthy(get(Some(t), "recurrence")?);
        if list_id {
            in_list += 1;
        }
        if parent {
            sub += 1;
        }
        if rec {
            recurring += 1;
        }
        let due = get(Some(t), "dueDate")?;
        if is("open") && !list_id && !parent && !rec && truthy(due) && js::gt(due, today.as_ref()) {
            due_later += 1;
        }
    }
    let lists = String::from_utf16_lossy(&to_str(get(i, "lists")?));
    Ok([
        format!("tasks={tasks_len}"),
        format!("open={open}"),
        format!("done={done}"),
        format!("snoozed={snoozed}"),
        format!("otherStatus={other}"),
        format!("inList={in_list}"),
        format!("sub={sub}"),
        format!("recurring={recurring}"),
        format!("dueLater={due_later}"),
        format!("lists={lists}"),
    ]
    .join(" "))
}

// ── the weekday summary ─────────────────────────────────────────────────────

/// `compactWeekdays(selected, shortNames, everyDay)`.
pub fn weekdays(selected: Option<&Jv>, names: Option<&Jv>, every_day: Option<&Jv>) -> R<Jv> {
    let names = arr(names, "shortNames")?;
    let len = Jv::Num(names.len() as f64);
    let mut days: Vec<Jv> = Vec::new();
    for d in js::unique(iterate(selected)?) {
        if js::ge(Some(&d), Some(&Jv::Num(0.0))) && js::lt(Some(&d), Some(&len)) {
            days.push(d);
        }
    }
    // `(a, b) => a - b`: NaN compares as equal (the sort is stable).
    days.sort_by(|a, b| to_num(Some(a)).partial_cmp(&to_num(Some(b))).unwrap_or(std::cmp::Ordering::Equal));
    if days.len() == names.len() {
        return Ok(or_undef(def(every_day).cloned()));
    }
    // `shortNames[d]`: the member named `String(d)` — an index when that
    // text is one („2" and 2 alike, 2.5 none).
    let name = |d: &Jv| -> Option<Jv> {
        let key = String::from_utf16_lossy(&to_str(Some(d)));
        let index = key.parse::<usize>().ok().filter(|i| i.to_string() == key)?;
        names.get(index).cloned()
    };
    let next = |a: &Jv, b: &Jv| matches!((a, b), (Jv::Num(x), Jv::Num(y)) if *y == *x + 1.0);
    // A range is a template (`String()` of each name); a single name is
    // pushed as it is, and `join` writes `undefined`/`null` as nothing.
    let mut parts: Vec<Jv> = Vec::new();
    let mut i = 0;
    while i < days.len() {
        let mut j = i;
        while j + 1 < days.len() && next(&days[j], &days[j + 1]) {
            j += 1;
        }
        if j - i >= 2 {
            let mut range = to_str(name(&days[i]).as_ref());
            range.extend(u16s("–"));
            range.extend(to_str(name(&days[j]).as_ref()));
            parts.push(Jv::Str(range));
        } else {
            for d in &days[i..=j] {
                parts.push(or_undef(name(d)));
            }
        }
        i = j + 1;
    }
    let out = js::join(&parts, &u16s(", "));
    Ok(Jv::Str(out))
}
