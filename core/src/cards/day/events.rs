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
//!   (`calendar-events-store.ts`), held equal by the vectors.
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

use super::js::{self, array_or_empty, def, get, same, truthy};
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
