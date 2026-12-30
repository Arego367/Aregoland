//! The smaller stores and rules of the Alltag frame (3897a):
//!
//! * `labels` — the saved appointment labels `aregoland_calendar_labels`
//!   (5.4, 3693; `calendar-labels.ts`): load, save, remove one.
//! * `alt` — the counter-proposal inbox `aregoland_calendar_alt_proposals_inbox`
//!   (1080b; `event-alternative-proposals.ts`), read with a
//!   refused write (6912): add (merged into an entry of the same id), resolve; and whether
//!   a received counter-proposal can be applied (`altApplyState`,
//!   `calendar-conflict-actions.ts`, 2944c #19, audit P6-3) — `ok`, `series`
//!   (the sender did not say which occurrence), `gone`. Whether an invitee
//!   is the sender's person is card 4's index: the first call names the
//!   device ids up to the first one that is the sender's own (`{need}`, with
//!   `broken` when an entry stopped the search), the second has `proven`.
//!   Taken over, `applied` is the moved appointment and what it is saved for.
//!   For a clash (5.52): `target`, which of the two an answer goes to and
//!   which answers it has, and `dismiss`, the clash put away on this device.
//! * `series` `dragged`, `moved` — an appointment dragged in „Woche" (5.35):
//!   where its occurrence goes and what is saved for the chosen scope.
//! * `days` — the „Tage" view `aregoland_calendar_days_config` (5.2, 3300e,
//!   2944b #24: a whole number of days 1–7 (5006), real weekdays 0–6 once each, the
//!   hour window clamped with its end after its start) and the home screen
//!   widget's filter `aregoland_day_widget_filter` (1155c).
//! * `grid` — the rolling days of „Tage" (`calendar-grid.ts`, 309b): the next
//!   or previous N selected weekdays; in single-day mode the weekday filter is
//!   off. The adapter lays the anchor's clock time on each day.
//! * `search` — which appointments the search of Alltag finds and on which
//!   day each hit stands (5.22).
//! * `withdrawn` — the cancelled appointment's display entry at its day and
//!   time (2076, 0.1.68; `calendar-withdrawn-bridge.ts`).
//! * `storage` — why what Alltag keeps is not stored right now (4477aeq,
//!   0.48): `full`, `other`, absent when everything goes through. Asked by the
//!   native app; the web's door answers it itself, for the same `storageKeys`.
//! * `room` — asked by the native app on a nearly full device before an
//!   action that writes in more than one place (4477ajr): with no room it is
//!   refused like a write, and `storage` says `full` from then on.
//! * `shown` — the `day` probe's count lines (3634; `day-shown-diag.ts`):
//!   counts only, no titles, no ids.
//! * `weekdays` — the short spoken form of a weekday choice for a collapsed
//!   summary line (2840 variant C; `weekday-summary.ts`): every day is the
//!   word for it, three or more days in a row a range („Mo–Fr"), the rest
//!   single names. The names come from the web (`t()`).

use crate::doors::{keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::{type_error, u16s, Jv};
use crate::jsv::text::{to_lower, trim};
use crate::store::Refusal;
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

/// Everything Alltag keeps, one list for all its views: whoever's device is
/// full loses the same in each. A new store of Alltag goes in here.
fn stored() -> Vec<LocalKey> {
    vec![
        keys::AREGOLAND_CALENDAR_EVENTS.clone(),
        keys::AREGOLAND_CALENDAR_EVENT_DEFAULTS.clone(),
        keys::AREGOLAND_CALENDAR_LABELS.clone(),
        keys::AREGOLAND_CALENDAR_DURATION_PRESETS.clone(),
        keys::AREGOLAND_CALENDAR_TIME_BLOCKS.clone(),
        keys::AREGOLAND_CALENDAR_BLOCK_TYPES.clone(),
        keys::AREGOLAND_CALENDAR_BIRTHDAYS.clone(),
        keys::AREGOLAND_CALENDAR_INVITATIONS.clone(),
        keys::AREGOLAND_CALENDAR_ALT_PROPOSALS_INBOX.clone(),
        keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX.clone(),
        keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX.clone(),
        keys::AREGOLAND_CALENDAR_DAYS_CONFIG.clone(),
        keys::AREGOLAND_DAY_LAYOUT.clone(),
        keys::AREGOLAND_TASKS.clone(),
        keys::AREGOLAND_TASK_LISTS.clone(),
        keys::AREGOLAND_RECIPES.clone(),
        keys::AREGOLAND_MEAL_PLAN.clone(),
        keys::AREGOLAND_SHOPPING_ITEMS.clone(),
        keys::AREGOLAND_SHOPPING_PANTRY.clone(),
        keys::AREGOLAND_SHOPPING_MEMBERS.clone(),
        keys::AREGOLAND_WEEK_PLAN_HANDLED.clone(),
        keys::AREGOLAND_TASK_PLACES.clone(),
        keys::AREGOLAND_REWARD_CONFIG.clone(),
        keys::AREGOLAND_PAST.clone(),
        keys::AREGOLAND_CALENDAR_CONFLICT_DISMISSALS.clone(),
        keys::AREGOLAND_DAY_WIDGET_FILTER.clone(),
    ]
}

/// The names of [`stored`], for the web's card (`StorageFailureNotice`).
pub fn storage_keys() -> Vec<Jv> {
    stored().iter().map(|k| Jv::s(k.name())).collect()
}

pub fn storage(cx: &Context) -> Option<Jv> {
    let keys = stored();
    let refusal = cx.store.refused(&keys.iter().collect::<Vec<_>>())?;
    Some(Jv::s(match refusal {
        Refusal::Full => "full",
        Refusal::Other => "other",
    }))
}

/// `raw ? JSON.parse(raw) : []`, kept only when it is a list.
pub(super) fn list_of(raw: Option<String>) -> Vec<Jv> {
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

/// `JSON.parse(readLocal(key) ?? "[]")`, a list or `[]`.
pub fn alt_load(cx: &Context) -> Vec<Jv> {
    match events::parse_stored(&store::read(cx, &keys::AREGOLAND_CALENDAR_ALT_PROPOSALS_INBOX).unwrap_or_else(|| "[]".into())) {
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

/// The appointment a taken-over counter-proposal leaves (`onApplyIncomingAlt`,
/// audit P6-3): moved to the proposed day and time, the span keeping its
/// length, with the proposed duration when one is named. At a series only the
/// named occurrence moves (`scope` `one`): the piece is no series any more.
/// `null` when the entry proposes nothing.
pub fn alt_applied(ev: Option<&Jv>, prop: Option<&Jv>) -> R<Jv> {
    let date = get(prop, "counterDate")?.cloned();
    let start = get(prop, "counterStartTime")?.cloned();
    if !get(prop, "kind")?.is_some_and(|k| k.is_str("counter")) || !truthy(date.as_ref()) || !truthy(start.as_ref()) {
        return Ok(Jv::Null);
    }
    let mut moved = def(ev).map(Jv::spread).unwrap_or_default();
    let end = moved_end(ev, date.as_ref())?;
    moved.set("date", or_undef(date));
    moved.set("endDate", end);
    moved.set("startTime", or_undef(start));
    let minutes = get(prop, "counterDurationMinutes")?;
    if truthy(minutes) {
        moved.set("duration", Jv::s("custom"));
        moved.set("customDurationMinutes", or_undef(minutes.cloned()));
    }
    let occurrence = get(prop, "occurrenceDate")?;
    if truthy(get(ev, "rrule")?) && truthy(occurrence) {
        moved.set("rrule", js::undef());
        moved.set("exdates", js::undef());
        return Ok(obj(vec![
            ("event", Jv::Obj(moved)),
            ("scope", Jv::s("one")),
            ("instanceDate", or_undef(occurrence.cloned())),
            ("originalMasterId", or_undef(get(ev, "id")?.cloned())),
        ]));
    }
    Ok(obj(vec![("event", Jv::Obj(moved))]))
}

/// The end date of an appointment whose start moves to `start`: the span keeps its length.
fn moved_end(ev: Option<&Jv>, start: Option<&Jv>) -> R<Jv> {
    let (from, end) = (get(ev, "date")?, get(ev, "endDate")?);
    Ok(if truthy(end) && to_str(end) > to_str(from) {
        Jv::Str(span::shift_by(start, span::days_between(from, end)?)?)
    } else {
        js::undef()
    })
}

/// Where a dragged day piece takes its appointment (5.35, 2944b #22). What is
/// dragged is a piece of one day; what moves is the OCCURRENCE it belongs to,
/// by exactly the way from the piece to the target — a span dragged at its
/// second day keeps its length. `null` when it stands where it stood: the same
/// again would be sent to everybody invited. `asks`: every series asks for the
/// scope, at its first occurrence too (2944b #4).
pub fn dragged(ev: Option<&Jv>, piece_date: Option<&Jv>, piece_start: Option<&Jv>, to_date: Option<&Jv>, start_min: Option<&Jv>) -> R<Jv> {
    let occurrence = super::series::occurrence_start(ev, piece_date)?;
    let stored = get(ev, "startTime")?;
    let days = span::days_between(piece_date, to_date)?;
    let (date, time) = if get(ev, "duration")?.is_some_and(|d| d.is_str("allday")) {
        (span::shift_by(occurrence.as_ref(), days)?, or_undef(stored.cloned()))
    } else {
        let piece = span::to_minutes(if truthy(piece_start) { piece_start } else { stored })?;
        let at = span::to_minutes(stored)? + days * span::MINUTES_PER_DAY + to_num(start_min) - piece;
        let over = (at / span::MINUTES_PER_DAY).floor();
        let minute = at - over * span::MINUTES_PER_DAY;
        (span::shift_by(occurrence.as_ref(), over)?, Jv::Str(span::from_minutes(Some(&Jv::Num(minute)))))
    };
    let date = Jv::Str(date);
    if same(Some(&date), occurrence.as_ref()) && same(Some(&time), stored) {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![
        ("instanceDate", or_undef(occurrence)),
        ("date", date),
        ("startTime", time),
        ("asks", Jv::Bool(truthy(get(ev, "rrule")?))),
    ]))
}

/// What is saved for a dragged appointment (5.35), in the shape of
/// [`alt_applied`]. A single one, and a series as a whole: start, end date,
/// left-out days and the rule's anchors move by the same way (2944b #1; the
/// skipped days follow in `events` `upsertPlan`). „one" and „future" carry the
/// moved occurrence's values and name the series they come from.
pub fn moved(ev: Option<&Jv>, instance: Option<&Jv>, date: Option<&Jv>, start: Option<&Jv>, scope: Option<&Jv>) -> R<Jv> {
    let mut out = def(ev).map(Jv::spread).unwrap_or_default();
    let rule = get(ev, "rrule")?;
    let part = def(scope).filter(|s| truthy(rule) && (s.is_str("one") || s.is_str("future")));
    if let Some(part) = part {
        out.set("date", or_undef(date.cloned()));
        out.set("endDate", moved_end(ev, date)?);
        out.set("startTime", or_undef(start.cloned()));
        out.set("rrule", if part.is_str("one") { js::undef() } else { or_undef(rule.cloned()) });
        out.set("exdates", js::undef());
        return Ok(obj(vec![
            ("event", Jv::Obj(out)),
            ("scope", part.clone()),
            ("instanceDate", or_undef(instance.cloned())),
            ("originalMasterId", or_undef(get(ev, "id")?.cloned())),
        ]));
    }
    let days = if truthy(rule) { span::days_between(instance, date)? } else { 0.0 };
    let first = if truthy(rule) { Jv::Str(span::shift_by(get(ev, "date")?, days)?) } else { or_undef(date.cloned()) };
    out.set("endDate", moved_end(ev, Some(&first))?);
    out.set("date", first);
    out.set("startTime", or_undef(start.cloned()));
    if truthy(rule) && days != 0.0 {
        out.set("rrule", or_undef(super::series::shift_anchors(rule, instance, date)?));
        if let Some(left) = def(get(ev, "exdates")?) {
            let mut to = Vec::new();
            for d in array_or_empty(Some(left), "exdates.map")?.iter() {
                to.push(Jv::Str(span::shift_by(Some(d), days)?));
            }
            out.set("exdates", Jv::Arr(to));
        }
    }
    Ok(obj(vec![("event", Jv::Obj(out))]))
}

/// Which of two clashing appointments „Ablehnen" and „Alternative" go to, and
/// whether each is offered (5.52): the one an answer reaches somebody with —
/// another person's, or my own with somebody else invited — before the one
/// it does not; else the flexible one, else `b`. „Alternative" only on an
/// invitation (audit P6-5): I move my own appointment myself.
pub fn conflict_target(a: Option<&Jv>, b: Option<&Jv>, kind: Option<&Jv>, me: Option<&Jv>) -> R<Jv> {
    let foreign = |ev: Option<&Jv>| -> R<bool> {
        let org = get(ev, "organizerDeviceId")?;
        Ok(truthy(org) && !same(org, me))
    };
    let reaches = |ev: Option<&Jv>| -> R<bool> {
        if foreign(ev)? {
            return Ok(true);
        }
        for i in array_or_empty(get(ev, "invitees")?, "invitees.some")?.iter() {
            if !same(get(Some(i), "deviceId")?, me) {
                return Ok(true);
            }
        }
        Ok(false)
    };
    let (ra, rb) = (reaches(a)?, reaches(b)?);
    let first = if ra != rb {
        ra
    } else {
        def(kind).is_some_and(|k| k.is_str("fixed_vs_flexible")) && !get(a, "priority")?.is_some_and(|p| p.is_str("fixed"))
    };
    let target = if first { a } else { b };
    Ok(obj(vec![
        ("target", Jv::s(if first { "a" } else { "b" })),
        ("decline", Jv::Bool(if first { ra } else { rb })),
        ("propose", Jv::Bool(foreign(target)?)),
    ]))
}

/// The clashes put away on this device (their keys); an unreadable store is none.
pub fn dismissals(cx: &Context) -> Vec<Jv> {
    list_of(store::read(cx, &keys::AREGOLAND_CALENDAR_CONFLICT_DISMISSALS))
}

/// Puts one clash away: the keys as they stand now.
pub fn dismiss(cx: &Context, key: Option<&Jv>) -> R<Jv> {
    let mut all = dismissals(cx);
    if def(key).is_some_and(|k| k.as_str().is_some()) && !all.iter().any(|k| same(Some(k), key)) {
        all.push(or_undef(key.cloned()));
        write(cx, &keys::AREGOLAND_CALENDAR_CONFLICT_DISMISSALS, Some(&Jv::Arr(all.clone())))?;
    }
    Ok(Jv::Arr(all))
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

/// One change of the „Tage" view over what is stored (4477ahd): what `set`
/// does not name stays. `toggleDay` takes one weekday in or out, the last one
/// stays; an hour that would pass the other one takes it along, so the window
/// is never empty. Answers the settings as they read afterwards.
pub fn days_set(cx: &Context, set: &Jv) -> R<Jv> {
    let now = days_config(cx);
    let part = |k: &str| num(set.get(k)).filter(|n| n.is_finite());
    let stored = |k: &str| num(now.get(k)).unwrap_or(0.0);
    let count = part("count").map_or(stored("count"), |n| clamp_round(n, 1.0, 7.0));
    let mut days: Vec<Jv> = match def(set.get("selectedDays")) {
        Some(Jv::Arr(a)) if !a.is_empty() => a.clone(),
        _ => array_or_empty(now.get("selectedDays"), "selectedDays")?.into_owned(),
    };
    if let Some(day) = part("toggleDay") {
        let day = Jv::Num(day);
        let rest: Vec<Jv> = days.iter().filter(|d| !same(Some(d), Some(&day))).cloned().collect();
        if rest.len() == days.len() {
            days.push(day);
        } else if !rest.is_empty() {
            days = rest;
        }
    }
    let (mut start, mut end) = (stored("startHour"), stored("endHour"));
    if let Some(n) = part("startHour") {
        start = clamp_round(n, 0.0, 23.0);
        end = js::max(start + 1.0, end);
    }
    if let Some(n) = part("endHour") {
        end = clamp_round(n, 1.0, 24.0);
        start = js::min(end - 1.0, start);
    }
    let next = obj(vec![("count", Jv::Num(count)), ("selectedDays", Jv::Arr(days)), ("startHour", Jv::Num(start)), ("endHour", Jv::Num(end))]);
    write(cx, &keys::AREGOLAND_CALENDAR_DAYS_CONFIG, Some(&next))?;
    Ok(days_config(cx))
}

/// `loadDayWidgetFilter()`.
pub fn widget_filter(cx: &Context) -> Jv {
    let all = |on: [bool; 3]| obj(vec![("events", Jv::Bool(on[0])), ("tasks", Jv::Bool(on[1])), ("lists", Jv::Bool(on[2]))]);
    let raw = store::read(cx, &keys::AREGOLAND_DAY_WIDGET_FILTER);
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
/// record with no piece in the range still stands at its day, unless that day
/// is a skipped one (4477agp: asked for this day alone, an appointment came
/// back on the day it was taken off). A source that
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
                let skipped = span::skipped(Some(ev))?.iter().any(|d| same_value_zero(d, &date));
                if !skipped && !truthy(get(Some(ev), "rrule")?) {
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

// ── the conflicts of the Alltag views ───────────────────────────────────────

/// The screen's own `toMinutes` (not the span part's): `t.split(":")` read as
/// numbers, a missing or zero minute part counts 0, no clamp.
fn view_minutes(t: Option<&Jv>) -> R<f64> {
    let parts = js::split(js::string(t, "split")?, b':' as u16);
    let h = js::str_to_num(parts.first().map(|p| p.as_slice()).unwrap_or(&[]));
    let m = parts.get(1).map(|p| js::str_to_num(p)).unwrap_or(f64::NAN);
    Ok(h * 60.0 + if m.is_nan() || m == 0.0 { 0.0 } else { m })
}

/// The screen's own `durationMinutes`: the presets, all day 0, custom its
/// minutes or 60; anything else is no number (NaN, as `undefined` in a sum).
fn view_duration(d: Option<&Jv>, custom: Option<&Jv>) -> f64 {
    let Some(Jv::Str(s)) = def(d) else { return f64::NAN };
    match String::from_utf16_lossy(s).as_str() {
        "15min" => 15.0,
        "30min" => 30.0,
        "1h" => 60.0,
        "2h" => 120.0,
        "allday" => 0.0,
        "custom" => match def(custom) {
            None | Some(Jv::Null) => 60.0,
            Some(c) => to_num(Some(c)),
        },
        _ => f64::NAN,
    }
}

/// A member of the display copy: the piece's change before the record.
fn shown<'a>(ev: &'a Jv, change: &'a Jv, k: &str) -> R<Option<&'a Jv>> {
    if let Jv::Obj(c) = change {
        if c.get("allDay").is_none() {
            if k == "startTime" {
                return Ok(def(c.get("startTime")));
            }
            if let Some(Jv::Obj(d)) = c.get("dur") {
                if k == "duration" || k == "customDurationMinutes" {
                    return Ok(def(d.get(k)));
                }
            }
        }
    }
    get(Some(ev), k)
}

/// What the conflict pill finds (`conflictDays` + `conflicts` of
/// `CalendarScreen.tsx`, audit P6-4, 4477hl): over the window from `from`
/// for `days` days, the sources' pieces (the own appointments and the
/// not-declined invitations) per day; on a day with two or more, the ones
/// that hold the person's time — not all day, not cancelled or withdrawn,
/// no house layer (`space-`) or old subscription (`sub-`), not made only for
/// others (5.66) — in start order, and every pair whose windows overlap,
/// unless its key (`a|b|date`, the smaller id first) was dismissed. Each pair
/// answers `{date, a, b, kind, key}` with `a`/`b` as places
/// `[source, index, piece, change]` like the day map, `kind`
/// `fixed_vs_fixed`, `flexible_vs_flexible` or `fixed_vs_flexible` (only
/// `priority` „fixed" is fixed, 3382cg).
pub fn conflicts(sources: Option<&Jv>, from: Option<&Jv>, days: Option<&Jv>, dismissed: Option<&Jv>) -> R<Vec<Jv>> {
    let to = Jv::Str(span::shift_date(from, Some(&Jv::Num(to_num(days) - 1.0)))?);
    let dismissed: Vec<Jv> = array_or_empty(dismissed, "dismissed")?.to_vec();
    let mut per_day: Vec<(Jv, Vec<(Jv, Jv, Jv)>)> = Vec::new(); // date → (place, record, change)
    for (s, src) in array_or_empty(sources, "sources")?.iter().enumerate() {
        for (i, ev) in array_or_empty(get(Some(src), "list")?, "list")?.iter().enumerate() {
            for piece in span::display(Some(ev), from, Some(&to))? {
                let Jv::Arr(pair) = piece else { continue };
                let mut pair = pair.into_iter();
                let (seg, change) = (pair.next().unwrap_or(Jv::Null), pair.next().unwrap_or(Jv::Null));
                let date = seg_date(&seg);
                let place = Jv::Arr(vec![Jv::Num(s as f64), Jv::Num(i as f64), seg, change.clone()]);
                match per_day.iter_mut().find(|(d, _)| same(Some(d), Some(&date))) {
                    Some(slot) => slot.1.push((place, ev.clone(), change)),
                    None => per_day.push((date, vec![(place, ev.clone(), change)])),
                }
            }
        }
    }
    let mut out = Vec::new();
    for (date, list) in per_day {
        if list.len() < 2 {
            continue;
        }
        let mut personal = Vec::new();
        for (place, ev, change) in list {
            let id = to_str(get(Some(&ev), "id")?);
            let starts = |p: &str| id.starts_with(&u16s(p));
            if shown(&ev, &change, "duration")?.is_some_and(|d| d.is_str("allday"))
                || truthy(get(Some(&ev), "withdrawal")?)
                || truthy(get(Some(&ev), "revoked")?)
                || starts("space-")
                || starts("sub-")
                || get(Some(&ev), "organizerAttending")?.is_some_and(|a| matches!(a, Jv::Bool(false)))
            {
                continue;
            }
            let start = shown(&ev, &change, "startTime")?.cloned().unwrap_or_else(js::undef);
            let mins = view_minutes(Some(&start))?;
            let len = view_duration(shown(&ev, &change, "duration")?, shown(&ev, &change, "customDurationMinutes")?);
            let fixed = get(Some(&ev), "priority")?.is_some_and(|p| p.is_str("fixed"));
            personal.push((to_str(Some(&start)), mins, len, id, fixed, place));
        }
        // `a.startTime.localeCompare(b.startTime)`, stable — times as HH:mm.
        personal.sort_by(|a, b| a.0.cmp(&b.0));
        for x in 0..personal.len() {
            let (a_start, a_end) = (personal[x].1, personal[x].1 + personal[x].2);
            for y in x + 1..personal.len() {
                let b_start = personal[y].1;
                if b_start >= a_end {
                    break;
                }
                let b_end = b_start + personal[y].2;
                if b_end <= a_start {
                    continue;
                }
                let (ai, bi) = (&personal[x].3, &personal[y].3);
                let (lo, hi) = if ai < bi { (ai, bi) } else { (bi, ai) };
                let mut key = lo.clone();
                key.push(b'|' as u16);
                key.extend(hi.iter());
                key.push(b'|' as u16);
                key.extend(to_str(Some(&date)));
                if dismissed.iter().any(|d| d.as_str() == Some(key.as_slice())) {
                    continue;
                }
                let kind = match (personal[x].4, personal[y].4) {
                    (true, true) => "fixed_vs_fixed",
                    (false, false) => "flexible_vs_flexible",
                    _ => "fixed_vs_flexible",
                };
                out.push(obj(vec![
                    ("date", date.clone()),
                    ("a", personal[x].5.clone()),
                    ("b", personal[y].5.clone()),
                    ("kind", Jv::s(kind)),
                    ("key", Jv::Str(key)),
                ]));
            }
        }
    }
    Ok(out)
}

// ── the search ──────────────────────────────────────────────────────────────

/// Without an end the range looks this many days ahead (five years).
const SEARCH_AHEAD_DAYS: f64 = 5.0 * 366.0;

/// A text member in the comparison form; one that is no text is empty.
fn said(ev: &Jv, k: &str) -> R<Vec<u16>> {
    Ok(match def(get(Some(ev), k)?) {
        Some(Jv::Str(s)) => to_lower(s),
        _ => Vec::new(),
    })
}

/// The day a hit stands on: the appointment's own without a range, else the
/// first day it takes place in the range — a series or span begun before it
/// counts when it takes place there (2944b #23).
fn hit_date(ev: &Jv, from: Option<&Jv>, to: Option<&Jv>) -> R<Option<Jv>> {
    let date = get(Some(ev), "date")?;
    if !truthy(from) && !truthy(to) {
        return Ok(def(date).cloned());
    }
    let lo = if truthy(from) { from } else { date };
    let hi = if truthy(to) { def(to).cloned().unwrap_or(Jv::Null) } else { Jv::Str(span::shift_by(lo, SEARCH_AHEAD_DAYS)?) };
    if js::lt(Some(&hi), lo) {
        return Ok(None);
    }
    if !truthy(get(Some(ev), "rrule")?) && !span::has_span(Some(ev))? {
        let within = js::ge(date, lo) && js::le(date, Some(&hi));
        return Ok(def(date).filter(|_| within).cloned());
    }
    Ok(span::expand_segments(Some(ev), lo, Some(&hi))?.into_iter().next().and_then(|s| s.date))
}

/// What the search of Alltag finds (5.22, 4477hg), as `[[index, date]…]` by
/// day: the appointments that hold the `query` in title, note or address,
/// carry one of the `labels` (names, any case), have a chosen person invited
/// (`people` true: only a record marked `asked` — who is the same person is
/// card 4's to say, so the caller marks them) and take place in the range
/// `from`–`to`. What is not asked for does not narrow; nothing asked for
/// finds nothing.
pub fn search(events: Option<&Jv>, query: Option<&Jv>, from: Option<&Jv>, to: Option<&Jv>, labels: Option<&Jv>, people: Option<&Jv>) -> R<Vec<Jv>> {
    let wanted = match def(query) {
        Some(Jv::Str(s)) => to_lower(trim(s)),
        _ => Vec::new(),
    };
    let names: Vec<Vec<u16>> = array_or_empty(labels, "labels")?
        .iter()
        .filter_map(|l| match l {
            Jv::Str(s) => Some(to_lower(s)),
            _ => None,
        })
        .collect();
    let people = truthy(people);
    if wanted.is_empty() && names.is_empty() && !people && !truthy(from) && !truthy(to) {
        return Ok(Vec::new());
    }
    let mut hits: Vec<(Vec<u16>, usize, Jv)> = Vec::new();
    for (i, ev) in array_or_empty(events, "events")?.iter().enumerate() {
        if !wanted.is_empty() {
            let mut found = false;
            for k in ["title", "note", "address"] {
                found = found || said(ev, k)?.windows(wanted.len()).any(|w| w == wanted.as_slice());
            }
            if !found {
                continue;
            }
        }
        if !names.is_empty() && !names.contains(&said(ev, "label")?) {
            continue;
        }
        if people && !truthy(get(Some(ev), "asked")?) {
            continue;
        }
        if let Some(date) = hit_date(ev, from, to)? {
            hits.push((to_str(Some(&date)), i, date));
        }
    }
    hits.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(hits.into_iter().map(|(_, i, date)| Jv::Arr(vec![Jv::Num(i as f64), date])).collect())
}

// ── the house layers of the Alltag views ────────────────────────────────────

/// `loadSpaceEvents` (`CalendarScreen.tsx`, 4477hj): the event posts of the
/// stored houses (`aregoland_spaces`, handed in parsed) — a post with the
/// badge „event" and a date. Whatever the web's loop tripped over (no list, a
/// house or post list that is none, a null house) gives no posts at all, as
/// its `catch` did.
pub fn house_posts(spaces: Option<&Jv>) -> Jv {
    Jv::Arr(house_posts_or_err(spaces).unwrap_or_default())
}

fn house_posts_or_err(spaces: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for space in iterate(spaces)? {
        let posts = get(Some(&space), "posts")?;
        if !truthy(posts) {
            continue;
        }
        for post in iterate(posts)? {
            if !get(Some(&post), "badge")?.is_some_and(|b| b.is_str("event")) || !truthy(get(Some(&post), "eventDate")?) {
                continue;
            }
            let m = |o: &Jv, k: &str| -> R<Jv> { Ok(or_undef(get(Some(o), k)?.cloned())) };
            let color = get(Some(&space), "color")?;
            let time = get(Some(&post), "eventTime")?;
            let mut o = JsObject::new();
            o.set("spaceId", m(&space, "id")?);
            o.set("spaceName", m(&space, "name")?);
            o.set("spaceColor", if truthy(color) { color.cloned().unwrap_or(Jv::Null) } else { Jv::s("blue") });
            o.set("postId", m(&post, "id")?);
            o.set("title", m(&post, "title")?);
            o.set("date", m(&post, "eventDate")?);
            o.set("time", if truthy(time) { time.cloned().unwrap_or(Jv::Null) } else { js::undef() });
            o.set("location", m(&post, "eventLocation")?);
            for k in ["duration", "customDurationMinutes", "endDate", "rrule", "exdates"] {
                if let Some(v) = get(Some(&post), k)?.filter(|v| truthy(Some(v))) {
                    o.set(k, v.clone());
                }
            }
            out.push(Jv::Obj(o));
        }
    }
    Ok(out)
}

/// `HH:mm` with hours 00–23 (`houseEventTiming`'s pattern).
fn is_hhmm(s: &[u16]) -> bool {
    let d = |u: u16| (0x30..=0x39).contains(&u);
    s.len() == 5 && s[2] == 0x3a && d(s[0]) && d(s[1]) && d(s[3]) && d(s[4]) && s[3] <= 0x35 && (s[0] <= 0x31 || (s[0] == 0x32 && s[1] <= 0x33))
}

/// `mapSpaceColor`: a hex colour and a palette tone stay; the old colour names
/// keep their mapping; anything else stays as it is, an empty one is blue.
/// The web looked the old names up in an object literal, so a name of
/// `Object.prototype` („constructor") answered a function; the core reads only
/// the table's own names (as 4024 did for the room colours).
fn house_color(c: Option<&Jv>) -> R<Jv> {
    let s = js::string(c, "startsWith")?;
    if s.first() == Some(&0x23) || crate::cards::app::color_row::TONES.iter().any(|t| js::eq_str(s, t)) {
        return Ok(Jv::Str(s.to_vec()));
    }
    const OLD: [(&str, &str); 8] = [("blue", "blue"), ("red", "pink"), ("green", "green"), ("purple", "purple"), ("orange", "orange"), ("teal", "teal"), ("yellow", "orange"), ("pink", "pink")];
    if let Some((_, to)) = OLD.iter().find(|(from, _)| js::eq_str(s, from)) {
        return Ok(Jv::s(to));
    }
    Ok(if s.is_empty() { Jv::s("blue") } else { Jv::Str(s.to_vec()) })
}

/// `buildSpaceEvents` (`CalendarScreen.tsx`, 4477hj): the house posts of the
/// visible layers as calendar records `space-<house>-<post>` — the house's
/// name before the title, a post of the one window (4699y) with its own
/// window, an older one read the feed's way (no time all day, else one hour),
/// the layer's own colour before the house's. Feeds the day map (4477hi) and
/// the slot picker's conflicts alike.
pub fn house_records(posts: Option<&Jv>, layers: Option<&Jv>) -> R<Vec<Jv>> {
    let layers = iterate(layers)?;
    // `new Map(layers.map((l) => [l.spaceId, l]))`: read before any post, the last of one id wins.
    let keys = layers.iter().map(|l| Ok(or_undef(get(Some(l), "spaceId")?.cloned()))).collect::<R<Vec<Jv>>>()?;
    let mut out = Vec::new();
    for se in iterate(posts)? {
        let sid = get(Some(&se), "spaceId")?;
        let want = or_undef(sid.cloned());
        let layer = keys.iter().rposition(|k| same_value_zero(k, &want)).map(|i| &layers[i]);
        let Some(layer) = layer else { continue };
        if !truthy(get(Some(layer), "visible")?) {
            continue;
        }
        let mut id = u16s("space-");
        id.extend(to_str(sid));
        id.extend(u16s("-"));
        id.extend(to_str(get(Some(&se), "postId")?));
        let mut title = u16s("[");
        title.extend(to_str(get(Some(&se), "spaceName")?));
        title.extend(u16s("] "));
        title.extend(to_str(get(Some(&se), "title")?));
        let mut o = JsObject::new();
        o.set("id", Jv::Str(id));
        o.set("title", Jv::Str(title));
        o.set("date", or_undef(get(Some(&se), "date")?.cloned()));
        let duration = get(Some(&se), "duration")?;
        let time = get(Some(&se), "time")?;
        if truthy(duration) {
            let all_day = duration.is_some_and(|d| d.is_str("allday"));
            let start = if all_day {
                Jv::s("00:00")
            } else {
                match def(time) {
                    None | Some(Jv::Null) => Jv::s("09:00"),
                    Some(t) => t.clone(),
                }
            };
            o.set("startTime", start);
            o.set("duration", duration.cloned().unwrap_or(Jv::Null));
            if let Some(c) = get(Some(&se), "customDurationMinutes")?.filter(|c| truthy(Some(c))) {
                o.set("customDurationMinutes", c.clone());
            }
        } else {
            // houseEventTiming(time, null): no end → one hour.
            let timed = truthy(time) && is_hhmm(&to_str(time));
            if timed {
                o.set("startTime", time.cloned().unwrap_or(Jv::Null));
                o.set("duration", Jv::s("1h"));
            } else {
                o.set("startTime", Jv::s("00:00"));
                o.set("duration", Jv::s("allday"));
            }
        }
        for k in ["endDate", "rrule", "exdates"] {
            if let Some(v) = get(Some(&se), k)?.filter(|v| truthy(Some(v))) {
                o.set(k, v.clone());
            }
        }
        o.set("reminder", Jv::s("none"));
        let over = get(Some(layer), "colorOverride")?;
        let pick = match def(over) {
            None | Some(Jv::Null) => get(Some(layer), "color")?,
            Some(_) => over,
        };
        o.set("color", house_color(pick)?);
        o.set("address", or_undef(get(Some(&se), "location")?.cloned()));
        out.push(Jv::Obj(o));
    }
    Ok(out)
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
