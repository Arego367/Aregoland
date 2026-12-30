//! The own appointments `aregoland_calendar_events` (card 5 5.1–5.4, 2944b
//! #8), moved from `src/app/lib/calendar-events-store.ts` (3897a).
//!
//! * `load` — the one loader of the own appointments: through `readLocal`, so
//!   a state the storage refused and the shelf caught is the state that is
//!   read. An appointment without `reminders` gets them from the old single
//!   `reminder` (`[{preset, customMinutes}]`, or `[]` when there was none or
//!   it was „none"). Anything the code cannot read — no JSON, no list, an
//!   element the lift trips over (`null`, a number, a text: JavaScript throws
//!   setting a member on them) — is no appointment at all: `[]`.
//! * `strict` — like `load`, but tells „nothing stored" (`[]`) from „stored
//!   but unreadable" (`null`): a writer that adds to the list (the .ics
//!   import, 2944b #3) stops on `null`.
//! * `save` — the list written as `JSON.stringify` writes it.
//! * `rsvp` — a received answer applied to the own appointment (1740, S17):
//!   WHO answered is the line, and every invitee entry that belongs to the
//!   answering PERSON takes the answer. Which entries the line proves is card
//!   4's person index, so the first call names the invitees' device ids
//!   (`{need}`) and the adapter asks again with `proven` (one answer per
//!   invitee). The answer: `noEvent` / `noInvitee` (the receipt waits —
//!   neither is certain to stay a no), `same` (filed, nothing written), or
//!   `{ev}` — the appointment as written, stamped `updatedAt` now
//!   (last-write-wins anchor of the own-devices sync, 1079).
//! * `inMyCalendar` — set only for the others („Ich bin selbst dabei" off,
//!   5.66) it stands in no own view. Asked per appointment inside the views'
//!   render loops, so the web keeps a twin of this one-line rule
//!   (`calendar-events-store.ts`): change both together.
//!
//! What stays on the web: the change event, the distribution to the own
//! devices after an answer, the line proof of the answering device
//! (`isSenderAccountProven`, card 4), the receipt verdicts and their words,
//! and the child's proposal answer (`applyReceivedProposalResponse`, an
//! orchestration over the proposal outbox and the invitations — part 6).

use crate::doors::keys;
use crate::js::{iso, JsObject};
use crate::jsv::jv::{type_error, Jv};
use crate::viewmodel::{Context, CoreError};

use super::js::{self, array_or_empty, def, get, iterate, same, truthy};
use super::store;

type R<T> = Result<T, CoreError>;

/// `JSON.parse(raw)` of a stored text; `None` where JavaScript throws.
pub fn parse_stored(raw: &str) -> Option<Jv> {
    Jv::parse(raw)
}

/// The legacy lift on one element; `Err` where JavaScript throws.
fn lift(ev: &mut Jv) -> R<()> {
    match ev {
        Jv::Null => Err(type_error("Cannot read properties of null (reading 'reminders')")),
        // `[].reminders = …` sets a member JSON never writes.
        Jv::Arr(_) => Ok(()),
        Jv::Obj(o) => {
            if truthy(def(o.get("reminders"))) {
                return Ok(());
            }
            let reminder = def(o.get("reminder")).cloned();
            let lifted = if truthy(reminder.as_ref()) && !reminder.as_ref().is_some_and(|r| r.is_str("none")) {
                let mut one = JsObject::new();
                one.set("preset", reminder.unwrap());
                one.set("customMinutes", js::or_undef(def(o.get("customReminderMinutes")).cloned()));
                Jv::Arr(vec![Jv::Obj(one)])
            } else {
                Jv::Arr(Vec::new())
            };
            o.set("reminders", lifted);
            Ok(())
        }
        // A member set on a primitive throws in a module (strict mode).
        _ => Err(type_error("Cannot create property 'reminders' on a primitive")),
    }
}

/// `loadCalendarEvents()`.
pub fn load(cx: &Context) -> Vec<Jv> {
    let raw = store::read(cx, &keys::AREGOLAND_CALENDAR_EVENTS);
    let parsed = match raw.as_deref() {
        Some(t) if !t.is_empty() => match parse_stored(t) {
            Some(v) => v,
            None => return Vec::new(),
        },
        _ => Jv::Arr(Vec::new()),
    };
    let Jv::Arr(mut list) = parsed else { return Vec::new() };
    for ev in list.iter_mut() {
        if lift(ev).is_err() {
            return Vec::new();
        }
    }
    list
}

/// `loadCalendarEventsStrict()`: `None` = stored but unreadable.
pub fn strict(cx: &Context) -> Option<Vec<Jv>> {
    match store::read(cx, &keys::AREGOLAND_CALENDAR_EVENTS).as_deref() {
        None | Some("") => Some(Vec::new()),
        Some(t) => match parse_stored(t) {
            Some(Jv::Arr(_)) => Some(load(cx)),
            _ => None,
        },
    }
}

/// `saveCalendarEvents(events)`.
pub fn save(cx: &Context, events: Option<&Jv>) -> R<bool> {
    let text = store::stringify(events.unwrap_or(&Jv::Null)).ok_or_else(|| CoreError::Format("day events: nothing to save".into()))?;
    Ok(store::write(cx, &keys::AREGOLAND_CALENDAR_EVENTS, &text))
}

/// What a calendar file brings (5.19, 2944b #3; 4477ahj), taken into the stored
/// calendar: a new entry stands at the end, one that is there already gets only
/// what the file describes ([`super::ics::merge`]), each with the stamp of now.
/// Answers what was written, `[{ ev, kind }]` with `add` or `update`; `null`
/// and nothing written where the stored calendar does not read.
pub fn take_in(cx: &Context, brought: Option<&Jv>) -> R<Jv> {
    let Some(mut all) = strict(cx) else { return Ok(Jv::Null) };
    let now = iso(cx.clock.now());
    let mut written = Vec::new();
    for ev in iterate(brought)? {
        let place = all.iter().position(|e| same(e.get("id"), ev.get("id")));
        let next = match place {
            Some(i) => super::ics::merge(Some(&all[i]), Some(&ev))?.spread(),
            None => ev.spread(),
        };
        let mut next = next;
        super::past::carry_entered(&mut next, place.map(|i| &all[i]), &now);
        let next = stamped(next, &now);
        let mut o = JsObject::new();
        o.set("ev", next.clone());
        o.set("kind", Jv::s(if place.is_some() { "update" } else { "add" }));
        written.push(Jv::Obj(o));
        match place {
            Some(i) => all[i] = next,
            None => all.push(next),
        }
    }
    if !written.is_empty() {
        save(cx, Some(&Jv::Arr(all)))?;
    }
    Ok(Jv::Arr(written))
}

/// `inMyCalendar(ev)`: `ev.organizerAttending !== false`.
pub fn in_my_calendar(ev: Option<&Jv>) -> R<bool> {
    Ok(!matches!(get(ev, "organizerAttending")?, Some(Jv::Bool(false))))
}

/// `applyReceivedRsvp`'s store half (see the module head).
pub fn rsvp(cx: &Context, event_id: Option<&Jv>, status: Option<&Jv>, proven: Option<&Jv>) -> R<Jv> {
    let mut events = load(cx);
    let Some(idx) = events.iter().position(|e| same(e.get("id"), event_id)) else {
        return Ok(Jv::s("noEvent"));
    };
    let invitees: Vec<Jv> = array_or_empty(get(Some(&events[idx]), "invitees")?, "invitees.filter")?.into_owned();
    let Some(proven) = def(proven) else {
        if invitees.is_empty() {
            return Ok(Jv::s("noInvitee"));
        }
        let mut need = Vec::with_capacity(invitees.len());
        for inv in &invitees {
            need.push(js::or_undef(get(Some(inv), "deviceId")?.cloned()));
        }
        let mut o = JsObject::new();
        o.set("need", Jv::Arr(need));
        return Ok(Jv::Obj(o));
    };
    let proven: Vec<bool> = match proven {
        Jv::Arr(a) => a.iter().map(|p| matches!(p, Jv::Bool(true))).collect(),
        _ => return Err(CoreError::Format("day rsvp: `proven` is no list".into())),
    };
    // The filter reads every entry's device id (a `null` entry throws).
    for inv in &invitees {
        get(Some(inv), "deviceId")?;
    }
    let hit: Vec<usize> = (0..invitees.len()).filter(|i| proven.get(*i).copied().unwrap_or(false)).collect();
    if hit.is_empty() {
        return Ok(Jv::s("noInvitee"));
    }
    if hit.iter().all(|i| same(def(invitees[*i].get("status")), status)) {
        return Ok(Jv::s("same"));
    }
    let next: Vec<Jv> = invitees
        .iter()
        .enumerate()
        .map(|(i, inv)| {
            if !hit.contains(&i) {
                return inv.clone();
            }
            let mut o = inv.spread();
            o.set("status", js::or_undef(status.cloned()));
            Jv::Obj(o)
        })
        .collect();
    let Jv::Obj(ev) = &mut events[idx] else { return Ok(Jv::s("noInvitee")) };
    ev.set("invitees", Jv::Arr(next));
    ev.set("updatedAt", Jv::s(&iso(cx.clock.now())));
    let written = events[idx].clone();
    save(cx, Some(&Jv::Arr(events)))?;
    let mut o = JsObject::new();
    o.set("ev", written);
    Ok(Jv::Obj(o))
}

/// One changed appointment of [`upsert_plan`]: the record as it is to be
/// written and the stored one it replaces (`None` = new).
fn changed(event: &Jv, before: Option<&Jv>) -> Jv {
    let mut o = JsObject::new();
    o.set("event", event.clone());
    o.set("before", js::or_undef(before.cloned()));
    Jv::Obj(o)
}

/// `{...ev, updatedAt: now}` (`stampUpdatedAt`, the last-write-wins anchor of
/// the own-devices sync, 1079).
fn stamped(mut o: JsObject<Jv>, now: &str) -> Jv {
    o.set("updatedAt", Jv::s(now));
    Jv::Obj(o)
}

/// `events upsertPlan` (4477js): the store half of the form's save
/// (`addOrUpdateEvent`, card 5 5.4/5.5) — which records the list holds after
/// `ev` is saved with `scope` (`all` default, `one`, `future`), and which of
/// them changed. Nothing is written: the caller writes `next` (the web through
/// its commit, which also lets the time-block pauses follow) and does the side
/// effects per changed record — reminders, the own devices, the invitees.
///
/// * `one` / `future` at a series instance work on the ORIGINAL master
///   (`originalMasterId`), at the occurrence's start (`occurrenceStart`, not
///   the tapped day of a multi-day piece). A master gone meanwhile (another
///   device deleted the series) turns the typed values into a single
///   appointment with `newId` — `seriesGone` says so, the caller shows the
///   notice.
/// * `one`: the occurrence becomes an exdate of the master and a single
///   appointment of its own (`newId`, its skipped days moved, `splitFrom`);
///   when that was the last visible occurrence the series itself becomes the
///   appointment (same id).
/// * `future`: `series split` — a head stays, the tail is new (`newId`,
///   `splitFrom`); without head the series itself changes.
/// * `all`: the organizer is `me` when the record names none, the record is
///   stamped, an existing one keeps its skipped days moved with the start
///   (`withMovedSkipDays`).
///
/// `events` is the list to work on (the web passes its screen's list); without
/// it the stored one is read.
pub fn upsert_plan(cx: &Context, a: &Jv) -> R<Jv> {
    let Jv::Obj(mut out) = upserted(cx, a)? else { return Err(CoreError::Format("day events: the plan is no object".into())) };
    // 7048: when each one was entered, and from which day a series stands.
    let now = iso(cx.clock.now());
    let (Some(Jv::Arr(mut next)), Some(Jv::Arr(mut changes))) = (out.get("next").cloned(), out.get("changed").cloned()) else { return Ok(Jv::Obj(out)) };
    for c in changes.iter_mut() {
        let Jv::Obj(mut pair) = c.clone() else { continue };
        let Some(Jv::Obj(mut event)) = pair.get("event").cloned() else { continue };
        super::past::carry_entered(&mut event, def(pair.get("before")), &now);
        let event = Jv::Obj(event);
        if let Some(e) = next.iter_mut().find(|e| same(e.get("id"), event.get("id"))) {
            *e = event.clone();
        }
        pair.set("event", event);
        *c = Jv::Obj(pair);
    }
    out.set("next", Jv::Arr(next));
    out.set("changed", Jv::Arr(changes));
    Ok(Jv::Obj(out))
}

fn upserted(cx: &Context, a: &Jv) -> R<Jv> {
    use super::{series, span};
    let g = |n: &str| def(match a {
        Jv::Obj(o) => o.get(n),
        _ => None,
    });
    let ev = g("ev").ok_or_else(|| type_error("Cannot read properties of undefined (reading 'organizerDeviceId')"))?;
    let me = g("me");
    let new_id = g("newId");
    let scope = match g("scope") {
        Some(s) if s.is_str("one") => "one",
        Some(s) if s.is_str("future") => "future",
        _ => "all",
    };
    let now = iso(cx.clock.now());
    let mut next: Vec<Jv> = match g("events") {
        Some(Jv::Arr(list)) => list.clone(),
        _ => load(cx),
    };
    let mut out = JsObject::new();
    let mut changes: Vec<Jv> = Vec::new();
    let instance = g("instanceDate").filter(|v| truthy(Some(v)));
    let master_id = g("originalMasterId").filter(|v| truthy(Some(v)));

    if let (true, Some(instance), Some(master_id)) = (scope != "all", instance, master_id) {
        let organizer = |m: Option<&Jv>| -> R<Jv> {
            let from_ev = get(Some(ev), "organizerDeviceId")?.filter(|v| !matches!(v, Jv::Null));
            let from_master = match m {
                Some(m) => get(Some(m), "organizerDeviceId")?.filter(|v| !matches!(v, Jv::Null)),
                None => None,
            };
            Ok(js::or_undef(from_ev.or(from_master).or(me).cloned()))
        };
        let Some(idx) = next.iter().position(|e| same(e.get("id"), Some(master_id))) else {
            let mut o = ev.spread();
            o.set("id", js::or_undef(new_id.cloned()));
            o.set("rrule", js::undef());
            o.set("exdates", js::undef());
            o.set("skipDays", js::undef());
            o.set("organizerDeviceId", organizer(None)?);
            let standalone = stamped(o, &now);
            next.push(standalone.clone());
            changes.push(changed(&standalone, None));
            out.set("seriesGone", Jv::Bool(true));
            out.set("next", Jv::Arr(next));
            out.set("changed", Jv::Arr(changes));
            return Ok(Jv::Obj(out));
        };
        let master = next[idx].clone();
        let inst = series::occurrence_start(Some(&master), Some(instance))?.unwrap_or_else(|| instance.clone());
        let organizer_id = organizer(Some(&master))?;
        let ev_date = get(Some(ev), "date")?;
        if scope == "one" {
            let mut ex: Vec<Jv> = array_or_empty(get(Some(&master), "exdates")?, "exdates")?.into_owned();
            ex.push(inst.clone());
            let ex = js::default_sort(js::unique(ex));
            let mut reduced = master.spread();
            reduced.set("exdates", Jv::Arr(ex));
            let reduced = Jv::Obj(reduced);
            let skip = js::or_undef(span::occurrence_skip(Some(&master), Some(&inst), ev_date)?);
            if series::has_occurrences(Some(&reduced))? {
                let Jv::Obj(r) = reduced else { unreachable!() };
                next[idx] = stamped(r, &now);
                let mut o = ev.spread();
                o.set("id", js::or_undef(new_id.cloned()));
                o.set("rrule", js::undef());
                o.set("exdates", js::undef());
                o.set("skipDays", skip);
                o.set("organizerDeviceId", organizer_id);
                o.set("splitFrom", js::or_undef(get(Some(&master), "id")?.cloned()));
                let standalone = stamped(o, &now);
                next.push(standalone.clone());
                changes.push(changed(&next[idx], Some(&master)));
                changes.push(changed(&standalone, None));
            } else {
                let mut o = ev.spread();
                o.set("id", js::or_undef(get(Some(&master), "id")?.cloned()));
                o.set("rrule", js::undef());
                o.set("exdates", js::undef());
                o.set("skipDays", skip);
                o.set("organizerDeviceId", organizer_id);
                next[idx] = stamped(o, &now);
                changes.push(changed(&next[idx], Some(&master)));
            }
        } else {
            let mut edited = ev.spread();
            edited.set("organizerDeviceId", organizer_id);
            let split = series::split_at(Some(&master), Some(&inst), Some(&Jv::Obj(edited)), new_id)?;
            let head = get(Some(&split), "head")?.cloned().unwrap_or(Jv::Null);
            let tail = get(Some(&split), "tail")?.cloned().unwrap_or(Jv::Null);
            match head {
                Jv::Obj(h) => {
                    next[idx] = stamped(h, &now);
                    let mut t = tail.spread();
                    t.set("splitFrom", js::or_undef(get(Some(&master), "id")?.cloned()));
                    let tail = stamped(t, &now);
                    next.push(tail.clone());
                    changes.push(changed(&next[idx], Some(&master)));
                    changes.push(changed(&tail, None));
                }
                _ => {
                    next[idx] = stamped(tail.spread(), &now);
                    changes.push(changed(&next[idx], Some(&master)));
                }
            }
        }
        out.set("seriesGone", Jv::Bool(false));
        out.set("next", Jv::Arr(next));
        out.set("changed", Jv::Arr(changes));
        return Ok(Jv::Obj(out));
    }

    // scope all (and every appointment that is no series instance).
    let has_organizer = truthy(get(Some(ev), "organizerDeviceId")?);
    let mut o = ev.spread();
    if !has_organizer {
        o.set("organizerDeviceId", js::or_undef(me.cloned()));
    }
    let mut record = stamped(o, &now);
    let id = get(Some(ev), "id")?;
    let exists = next.iter().position(|e| same(e.get("id"), id));
    let before = exists.map(|i| next[i].clone());
    if let Some(b) = &before {
        record = span::with_moved(Some(b), Some(&record))?;
    }
    match exists {
        Some(i) => next[i] = record.clone(),
        None => next.push(record.clone()),
    }
    changes.push(changed(&record, before.as_ref()));
    out.set("seriesGone", Jv::Bool(false));
    out.set("next", Jv::Arr(next));
    out.set("changed", Jv::Arr(changes));
    Ok(Jv::Obj(out))
}

/// `events deletePlan` (4477mk): the store half of the card's delete
/// (`deleteEvent`, card 5 5.4/5.5) — which records the list holds after the
/// appointment `id` is deleted with `scope` (`all` default, `one`, `future`)
/// at the tapped day `instanceDate`. Nothing is written: the caller writes
/// `next` and does the side effects (reminders, the own devices, the
/// invitees' cancellation).
///
/// * `one` / `future` at a series work on the occurrence's start
///   (`occurrenceStart`, not the tapped day of a multi-day piece): `one`
///   adds it to the exdates, `future` cuts the series before it. Where
///   nothing visible is left the whole series goes, instead of travelling on
///   as an invisible shell (2944b #5).
/// * The answer: `null` when the list holds no such appointment; else
///   `{next, updated}` (the master that stays, stamped) or `{next, removed}`
///   (the record that went, for the cancellation to its invitees).
///
/// `events` is the list to work on; without it the stored one is read.
pub fn delete_plan(cx: &Context, a: &Jv) -> R<Jv> {
    use super::series;
    let g = |n: &str| def(match a {
        Jv::Obj(o) => o.get(n),
        _ => None,
    });
    let id = g("id");
    let scope = match g("scope") {
        Some(s) if s.is_str("one") => "one",
        Some(s) if s.is_str("future") => "future",
        _ => "all",
    };
    let mut next: Vec<Jv> = match g("events") {
        Some(Jv::Arr(list)) => list.clone(),
        _ => load(cx),
    };
    let Some(idx) = next.iter().position(|e| same(e.get("id"), id)) else {
        return Ok(Jv::Null);
    };
    let target = next[idx].clone();
    let mut out = JsObject::new();
    let instance = g("instanceDate").filter(|v| truthy(Some(v)));
    if let (true, Some(instance), true) = (scope != "all", instance, truthy(get(Some(&target), "rrule")?)) {
        let inst = series::occurrence_start(Some(&target), Some(instance))?.unwrap_or_else(|| instance.clone());
        let remaining = if scope == "one" {
            let mut ex: Vec<Jv> = array_or_empty(get(Some(&target), "exdates")?, "exdates")?.into_owned();
            ex.push(inst);
            let mut reduced = target.spread();
            reduced.set("exdates", Jv::Arr(js::default_sort(js::unique(ex))));
            let reduced = Jv::Obj(reduced);
            if series::has_occurrences(Some(&reduced))? { reduced } else { Jv::Null }
        } else {
            series::truncate(Some(&target), Some(&inst))?
        };
        if let Jv::Obj(mut r) = remaining {
            let now = iso(cx.clock.now());
            super::past::carry_entered(&mut r, Some(&target), &now);
            let updated = stamped(r, &now);
            next[idx] = updated.clone();
            out.set("next", Jv::Arr(next));
            out.set("updated", updated);
            return Ok(Jv::Obj(out));
        }
    }
    next.remove(idx);
    out.set("next", Jv::Arr(next));
    out.set("removed", target);
    Ok(Jv::Obj(out))
}

/// `events duplicate` (4477ml): the copy „Duplizieren" on the card opens the
/// form with (`duplicateAt` + the web's card handler). `ev` the own record,
/// `occurrenceStart` the tapped occurrence's start (a series copy starts
/// there, 5809, not at the series' first date: the series' tail from that
/// occurrence, its span length kept), `newId` a fresh id, `me` the own
/// device, `suffix` the copy word („(Kopie)"). The copy: `id` the new one,
/// no `splitFrom`, the title with the suffix after a space, the organizer
/// `me` (else the record's), every invitee pending again (it is a new
/// invitation). Nothing is written — the form saves it as new.
pub fn duplicate(a: &Jv) -> R<Jv> {
    use super::{series, span};
    let g = |n: &str| def(match a {
        Jv::Obj(o) => o.get(n),
        _ => None,
    });
    let ev = g("ev").ok_or_else(|| type_error("Cannot read properties of undefined (reading 'id')"))?;
    let new_id = js::or_undef(g("newId").cloned());
    let occ = g("occurrenceStart").filter(|v| truthy(Some(v)));
    let date = get(Some(ev), "date")?;
    let mut copy = ev.spread();
    copy.set("id", new_id.clone());
    if let (true, Some(occ)) = (truthy(get(Some(ev), "rrule")?), occ) {
        if !same(Some(occ), date) {
            let end = get(Some(ev), "endDate")?;
            let end_date = if truthy(end) && js::gt(end, date) {
                Jv::Str(span::shift_by(Some(occ), span::days_between(date, end)?)?)
            } else {
                js::or_undef(end.cloned())
            };
            let mut edited = ev.spread();
            edited.set("date", occ.clone());
            edited.set("endDate", end_date);
            let split = series::split_at(Some(ev), Some(occ), Some(&Jv::Obj(edited)), Some(&new_id))?;
            copy = get(Some(&split), "tail")?.cloned().unwrap_or(Jv::Null).spread();
            copy.set("id", new_id);
        }
    }
    copy.remove("splitFrom");
    copy.remove("enteredAt");
    copy.remove("pastCut");
    let mut title = js::to_str(get(Some(ev), "title")?);
    title.push(' ' as u16);
    title.extend(js::to_str(g("suffix")));
    copy.set("title", Jv::Str(title));
    let me = g("me").filter(|v| truthy(Some(v)));
    copy.set("organizerDeviceId", js::or_undef(me.or(get(Some(ev), "organizerDeviceId")?).cloned()));
    if let Some(Jv::Arr(list)) = get(Some(ev), "invitees")? {
        let pending: Vec<Jv> = list
            .iter()
            .map(|inv| {
                let mut o = inv.spread();
                o.set("status", Jv::s("pending"));
                Jv::Obj(o)
            })
            .collect();
        copy.set("invitees", Jv::Arr(pending));
    }
    Ok(Jv::Obj(copy))
}

/// `events skipState` (4477mm): what the card offers at a span's tapped day
/// (5.4.4, `EventDetailModal`). `ev` the own record, `date` the tapped day.
/// The span is the one of the occurrence the day belongs to (a series'
/// instance starts where its piece of that day says, not at the tapped day).
///
/// * `skippedDays` — the skipped days of THIS span only (`skipDays` and, from
///   before 3196, `exdates`), in order; empty for a one-day appointment.
/// * `canSkip` — „Diesen Tag ausfallen lassen": the span has several days,
///   the tapped day is one of them and not skipped already, and it is not
///   the last day still standing (3196: else the span stood nowhere and its
///   restore could not be reached). Whether the record is the person's own
///   is the caller's (only own appointments change).
pub fn skip_state(a: &Jv) -> R<Jv> {
    use super::span;
    let g = |n: &str| def(match a {
        Jv::Obj(o) => o.get(n),
        _ => None,
    });
    let ev = g("ev");
    let date = g("date");
    let start = span::expand_segments(ev, date, date)?
        .into_iter()
        .next()
        .and_then(|s| s.instance_date)
        .filter(|v| !matches!(v, Jv::Null))
        .or_else(|| get(ev, "date").ok().flatten().cloned());
    let s = span::resolve(ev, start.as_ref())?;
    let skipped = span::skipped(ev)?;
    let mut out = JsObject::new();
    let several = s.day_count > 1.0;
    let in_span = |d: Option<&Jv>| js::ge(d, s.start_date.as_ref()) && js::le(d, s.end_date.as_ref());
    let days: Vec<Jv> = if several {
        js::default_sort(skipped.iter().filter(|d| in_span(Some(d))).cloned().collect())
    } else {
        Vec::new()
    };
    let is_skipped = |d: Option<&Jv>| skipped.iter().any(|x| same(Some(x), d));
    let can = several && in_span(date) && !is_skipped(date) && {
        let standing: Vec<Jv> = span::segments(ev, start.as_ref())?
            .into_iter()
            .filter_map(|seg| seg.date)
            .filter(|d| !is_skipped(Some(d)))
            .collect();
        js::unique(standing).len() > 1
    };
    out.set("canSkip", Jv::Bool(can));
    out.set("skippedDays", Jv::Arr(days));
    Ok(Jv::Obj(out))
}

/// `events skipDayPlan` (4477mm): one day of a span skipped (`excluded`
/// true) or taken back (`setDayExcluded`, 5.4.4). The span stays one
/// appointment: the day goes into `skipDays`, NOT into `exdates` (audit
/// P7-2 — `exdates` takes out a whole occurrence); taking it back clears both
/// pots (before 3196 skipped days lay in `exdates`). An empty pot is left
/// out. The record is stamped `updatedAt`. The answer: `null` when the list
/// holds no such appointment, else `{next, updated}`; nothing is written —
/// the caller writes `next` and re-plans the reminders, tells the own
/// devices and the invitees.
pub fn skip_day_plan(cx: &Context, a: &Jv) -> R<Jv> {
    let g = |n: &str| def(match a {
        Jv::Obj(o) => o.get(n),
        _ => None,
    });
    let id = g("id");
    let date = g("date").cloned().unwrap_or_else(js::undef);
    let excluded = truthy(g("excluded"));
    let mut next: Vec<Jv> = match g("events") {
        Some(Jv::Arr(list)) => list.clone(),
        _ => load(cx),
    };
    let Some(idx) = next.iter().position(|e| same(e.get("id"), id)) else {
        return Ok(Jv::Null);
    };
    let master = next[idx].clone();
    let skip_before: Vec<Jv> = array_or_empty(get(Some(&master), "skipDays")?, "skipDays")?.into_owned();
    let ex_before: Vec<Jv> = array_or_empty(get(Some(&master), "exdates")?, "exdates")?.into_owned();
    let skip: Vec<Jv> = if excluded {
        let mut all = skip_before;
        all.push(date.clone());
        js::default_sort(js::unique(all))
    } else {
        skip_before.into_iter().filter(|d| !same(Some(d), Some(&date))).collect()
    };
    let ex: Vec<Jv> = if excluded { ex_before } else { ex_before.into_iter().filter(|d| !same(Some(d), Some(&date))).collect() };
    let mut o = master.spread();
    o.set("exdates", if ex.is_empty() { js::undef() } else { Jv::Arr(ex) });
    o.set("skipDays", if skip.is_empty() { js::undef() } else { Jv::Arr(skip) });
    let now = iso(cx.clock.now());
    super::past::carry_entered(&mut o, Some(&master), &now);
    let updated = stamped(o, &now);
    next[idx] = updated.clone();
    let mut out = JsObject::new();
    out.set("next", Jv::Arr(next));
    out.set("updated", updated);
    Ok(Jv::Obj(out))
}
