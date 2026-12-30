//! Time blocks (card 5 5.10: the substitute 5.10.3, the pause that follows
//! its appointment 5.10.2, the block types, do-not-disturb 446f), moved from
//! `src/app/lib/block-substitute.ts`, `block-pause.ts`, `block-types.ts` and
//! `block-dnd.ts` (cover 4025, card 5 part 8).
//!
//! * The block on a day: its weekdays (the legacy single `dayOfWeek`), the
//!   pause („Urlaub / Auszeit") on that day, the substitute set into the
//!   original's window (name, colour, type and rules from the substitute,
//!   weekdays, times and rank from the original; never a chain, never
//!   itself, a deleted one is a hole), every block standing on a day, and a
//!   removed block dropped from every pause that named it.
//! * The pause made from an appointment („Ja, pausieren") follows it: an
//!   appointment holds a block's window on a day when one of its pieces
//!   crosses the window (not when made only for others, 5.66); after a change
//!   of the own appointments a pause stays while its appointment still holds
//!   one of its days, goes over to another appointment that does, or goes.
//!   Hand-made pauses are never touched, and an appointment the caller had
//!   not seen before costs nothing.
//! * The block type catalogue: the built-in types (here, in their order),
//!   the stored overrides and tombstones, own types, the legacy
//!   `interruptible`, the neutral default; priority and availability.
//! * The stored blocks in rank order, a window that is valid (no run over
//!   midnight), the block at a minute (the first in rank wins), the
//!   do-not-disturb of the running block and its whitelist (a contact, or a
//!   list `list:<tab>` resolved over the contact categories; a contact without
//!   an entry is in „friends").
//!
//! Where the web handed back the very block it got, the answer says so — the
//! index (`onDate`, `atMinute`), `true` (`resolve`), `null` per unchanged
//! block (`strip`, `reconcile`) — so the adapter gives the caller the same
//! object (the sync stamps and sends only changed blocks).
//!
//! What stays on the web: the icons and the label words of a type, the
//! per-chat mute and the quiet hours (card 4 / card 11), the local clock
//! (the adapter hands in the day, the weekday and the minute), and twins of
//! the two rules the views ask inside their render loops — the block at a
//! minute and the valid window: change both together.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{type_error, u16s, Jv};
use crate::viewmodel::{Context, CoreError};

use super::js::{self, def, ge, get, gt, le, same, same_value_zero, split, string, to_str, truthy, R};
use super::{arg, span, store};

fn unknown(q: &str) -> CoreError {
    CoreError::Format(format!("day blocks question: unknown variant `{q}`"))
}

fn undef_or(v: Option<&Jv>) -> Jv {
    js::or_undef(v.cloned())
}

/// `arr.find`/`.some`/… on a value: only an array has them.
fn arr<'a>(v: &'a Jv, method: &str) -> R<&'a [Jv]> {
    match v {
        Jv::Arr(a) => Ok(a),
        Jv::Null => Err(type_error(&format!("Cannot read properties of null (reading '{method}')"))),
        _ => Err(type_error(&format!("value.{method} is not a function"))),
    }
}

/// `v?.method(…)`: `None` for null/undefined.
fn opt_arr<'a>(v: Option<&'a Jv>, method: &str) -> R<Option<&'a [Jv]>> {
    match def(v) {
        None | Some(Jv::Null) => Ok(None),
        Some(x) => arr(x, method).map(Some),
    }
}

/// `x.includes(v)`: an array by SameValueZero, a string by its text.
fn includes(x: &Jv, v: &Jv) -> R<bool> {
    match x {
        Jv::Arr(a) => Ok(a.iter().any(|y| same_value_zero(y, v))),
        Jv::Str(s) => {
            let n = to_str(Some(v));
            Ok(n.is_empty() || s.windows(n.len()).any(|w| w == n.as_slice()))
        }
        Jv::Null => Err(type_error("Cannot read properties of null (reading 'includes')")),
        _ => Err(type_error("value.includes is not a function")),
    }
}

// ── the block on a day ─────────────────────────────────────────────────────

/// `blockDays`: `daysOfWeek ?? (dayOfWeek !== undefined ? [dayOfWeek] : [])`.
pub fn days(block: Option<&Jv>) -> R<Jv> {
    match get(block, "daysOfWeek")? {
        Some(d) if !matches!(d, Jv::Null) => Ok(d.clone()),
        _ => Ok(match get(block, "dayOfWeek")? {
            Some(d) => Jv::Arr(vec![d.clone()]),
            None => Jv::Arr(Vec::new()),
        }),
    }
}

/// `exceptionOn`: the pause covering `date`.
pub fn exception_on(block: Option<&Jv>, date: Option<&Jv>) -> R<Option<Jv>> {
    let Some(list) = opt_arr(get(block, "exceptions")?, "find")? else { return Ok(None) };
    for ex in list {
        if ge(date, get(Some(ex), "startDate")?) && le(date, get(Some(ex), "endDate")?) {
            return Ok(Some(ex.clone()));
        }
    }
    Ok(None)
}

/// `substituteFor`: the substitute in the original's window, or `null`.
pub fn substitute(block: Option<&Jv>, ex: Option<&Jv>, all: Option<&Jv>) -> R<Option<Jv>> {
    let sub_id = get(ex, "substituteBlockId")?;
    if !truthy(sub_id) || same(sub_id, get(block, "id")?) {
        return Ok(None);
    }
    let all = def(all).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'find')"))?;
    let mut found = None;
    for b in arr(all, "find")? {
        if same(get(Some(b), "id")?, sub_id) {
            found = Some(b);
            break;
        }
    }
    let Some(sub) = found.filter(|b| b.truthy()) else { return Ok(None) };
    let mut out = sub.spread();
    for k in ["daysOfWeek", "dayOfWeek", "startTime", "endTime", "priority"] {
        out.set(k, undef_or(get(block, k)?));
    }
    out.set("exceptions", js::undef());
    Ok(Some(Jv::Obj(out)))
}

/// `resolveBlockOnDate`: `true` = the block itself, `null` = a hole.
pub fn resolve(block: Option<&Jv>, date: Option<&Jv>, all: Option<&Jv>) -> R<Jv> {
    Ok(match exception_on(block, date)? {
        None => Jv::Bool(true),
        Some(ex) => substitute(block, Some(&ex), all)?.unwrap_or(Jv::Null),
    })
}

/// `blocksOnDate`: per standing block its index in `all`, or its substitute.
pub fn on_date(all: Option<&Jv>, date: Option<&Jv>, weekday: Option<&Jv>) -> R<Vec<Jv>> {
    let list = def(all).ok_or_else(|| type_error("undefined is not iterable"))?;
    let wd = undef_or(weekday);
    let mut out = Vec::new();
    for (i, b) in arr(list, "values")?.iter().enumerate() {
        if !includes(&days(Some(b))?, &wd)? {
            continue;
        }
        match resolve(Some(b), date, all)? {
            Jv::Bool(true) => out.push(Jv::Num(i as f64)),
            Jv::Null => {}
            sub => out.push(sub),
        }
    }
    Ok(out)
}

/// `stripSubstituteRefs`: `null` for an unchanged block.
pub fn strip(blocks: Option<&Jv>, removed: Option<&Jv>) -> R<Vec<Jv>> {
    let list = def(blocks).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'map')"))?;
    let mut out = Vec::new();
    for b in arr(list, "map")? {
        let names = |ex: &Jv| -> R<bool> { Ok(same(get(Some(ex), "substituteBlockId")?, removed)) };
        let exs = opt_arr(get(Some(b), "exceptions")?, "some")?;
        let mut hit = false;
        for ex in exs.unwrap_or(&[]) {
            if names(ex)? {
                hit = true;
                break;
            }
        }
        if !hit {
            out.push(Jv::Null);
            continue;
        }
        let mut next = Vec::new();
        for ex in exs.unwrap() {
            if names(ex)? {
                let mut o = ex.spread();
                o.set("substituteBlockId", js::undef());
                next.push(Jv::Obj(o));
            } else {
                next.push(ex.clone());
            }
        }
        let mut o = b.spread();
        o.set("exceptions", Jv::Arr(next));
        out.push(Jv::Obj(o));
    }
    Ok(out)
}

// ── the pause follows its appointment ──────────────────────────────────────

/// `eventHoldsBlockDay`.
pub fn holds(ev: Option<&Jv>, block: Option<&Jv>, date: Option<&Jv>) -> R<bool> {
    if get(ev, "organizerAttending")?.is_some_and(|x| matches!(x, Jv::Bool(false))) {
        return Ok(false);
    }
    let start = span::to_minutes(get(block, "startTime")?)?;
    let end = span::to_minutes(get(block, "endTime")?)?;
    Ok(span::expand_segments(ev, date, date)?.iter().any(|s| s.start_min < end && s.end_min > start))
}

/// The weekday of a local day number, 0 = Monday (NaN for an invalid day).
fn weekday(day: f64) -> f64 {
    if day.is_nan() {
        return f64::NAN;
    }
    // 1970-01-01 was a Thursday (`getDay()` 4).
    let js = (day + 4.0).rem_euclid(7.0);
    if js == 0.0 {
        6.0
    } else {
        js - 1.0
    }
}

/// `pauseDays`: the block's days inside the pause (at most 366 looked at).
fn pause_days(block: &Jv, ex: &Jv) -> R<Vec<Jv>> {
    let days = days(Some(block))?;
    let end = get(Some(ex), "endDate")?.cloned();
    let mut d = undef_or(get(Some(ex), "startDate")?);
    let mut out = Vec::new();
    let mut i = 0;
    while le(def(Some(&d)), end.as_ref()) && i < 366 {
        if includes(&days, &Jv::Num(weekday(span::parse_date(Some(&d))?)))? {
            out.push(d.clone());
        }
        d = Jv::Str(span::shift_by(Some(&d), 1.0)?);
        i += 1;
    }
    Ok(out)
}

/// `new Map(list.map((e) => [e.id, e]))`: the last appointment per id.
fn by_id(list: Option<&Jv>) -> R<Vec<(Jv, Jv)>> {
    let list = def(list).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'map')"))?;
    let mut out: Vec<(Jv, Jv)> = Vec::new();
    for e in arr(list, "map")? {
        let id = undef_or(get(Some(e), "id")?);
        match out.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
            Some(slot) => slot.1 = e.clone(),
            None => out.push((id, e.clone())),
        }
    }
    Ok(out)
}

fn lookup<'a>(map: &'a [(Jv, Jv)], id: &Jv) -> Option<&'a Jv> {
    map.iter().find(|(k, _)| same_value_zero(k, id)).map(|(_, v)| v)
}

/// `reconcileEventPauses`: `null` when no pause has to follow, else per
/// block `null` (unchanged) or the block with its pauses followed. `same`
/// names the appointments the caller handed over unchanged (the same object
/// in `prev` and `next` — the web compared them with `===`).
pub fn reconcile(blocks: Option<&Jv>, prev: Option<&Jv>, next: Option<&Jv>, same_ids: Option<&Jv>) -> R<Option<Vec<Jv>>> {
    let prev_by = by_id(prev)?;
    let next_by = by_id(next)?;
    let next_list = arr(def(next).expect("by_id read it"), "find")?;
    let same_ids = js::iterate_or_empty(same_ids)?;
    let list = def(blocks).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'map')"))?;
    let mut changed = false;
    let mut out = Vec::new();
    for block in arr(list, "map")? {
        let exs = opt_arr(get(Some(block), "exceptions")?, "some")?;
        let mut any = false;
        for ex in exs.unwrap_or(&[]) {
            if truthy(get(Some(ex), "eventId")?) {
                any = true;
                break;
            }
        }
        if !any {
            out.push(Jv::Null);
            continue;
        }
        let mut block_changed = false;
        let mut kept = Vec::new();
        for ex in exs.unwrap() {
            let eid = get(Some(ex), "eventId")?;
            let id = undef_or(eid);
            let before = if truthy(eid) { lookup(&prev_by, &id) } else { None };
            let now = if truthy(eid) { lookup(&next_by, &id) } else { None };
            if !truthy(eid) || before.is_none_or(|b| !b.truthy()) || same_ids.iter().any(|s| same_value_zero(s, &id)) {
                kept.push(ex.clone());
                continue;
            }
            let pd = pause_days(block, ex)?;
            if let Some(now) = now.filter(|n| n.truthy()) {
                let mut hold = false;
                for d in &pd {
                    if holds(Some(now), Some(block), Some(d))? {
                        hold = true;
                        break;
                    }
                }
                if hold {
                    kept.push(ex.clone());
                    continue;
                }
            }
            block_changed = true;
            let mut heir = None;
            'next: for e in next_list {
                if same(get(Some(e), "id")?, eid) {
                    continue;
                }
                for d in &pd {
                    if holds(Some(e), Some(block), Some(d))? {
                        heir = Some(e);
                        break 'next;
                    }
                }
            }
            if let Some(h) = heir {
                let mut o = ex.spread();
                o.set("eventId", undef_or(get(Some(h), "id")?));
                kept.push(Jv::Obj(o));
            }
        }
        if !block_changed {
            out.push(Jv::Null);
            continue;
        }
        changed = true;
        let mut o = block.spread();
        o.set("exceptions", if kept.is_empty() { js::undef() } else { Jv::Arr(kept) });
        out.push(Jv::Obj(o));
    }
    Ok(changed.then_some(out))
}

// ── block types ────────────────────────────────────────────────────────────

/// The built-in types: id, label key, icon, colour, availability, priority.
const BUILTIN: [(&str, &str, &str, &str, &str, bool); 17] = [
    ("work", "calendar.blockTypeWork", "briefcase", "blue", "context", false),
    ("fixed_meeting", "calendar.blockTypeFixedMeeting", "lock", "pink", "busy", true),
    ("sport_hobby", "calendar.blockTypeSportHobby", "dumbbell", "orange", "busy", false),
    ("buffer", "calendar.blockTypeBuffer", "timer", "teal", "context", false),
    ("available", "calendar.blockTypeAvailable", "check", "green", "available", false),
    ("school", "calendar.blockTypeSchool", "graduation", "purple", "busy", false),
    ("study", "calendar.blockTypeStudy", "book", "blue", "context", false),
    ("family", "calendar.blockTypeFamily", "users", "pink", "busy", false),
    ("meal", "calendar.blockTypeMeal", "utensils", "orange", "context", false),
    ("sleep", "calendar.blockTypeSleep", "moon", "purple", "busy", false),
    ("commute", "calendar.blockTypeCommute", "car", "teal", "busy", false),
    ("leisure", "calendar.blockTypeLeisure", "coffee", "green", "available", false),
    ("appointment", "calendar.blockTypeAppointment", "stethoscope", "pink", "busy", false),
    ("focus", "calendar.blockTypeFocus", "target", "orange", "busy", false),
    ("care", "calendar.blockTypeCare", "heart", "pink", "busy", false),
    ("errands", "calendar.blockTypeErrands", "cart", "green", "context", false),
    ("creative", "calendar.blockTypeCreative", "palette", "purple", "context", false),
];

fn def_of(id: &str, key: &str, icon: &str, color: Option<&str>, availability: &str, locks: bool) -> Jv {
    let mut o = JsObject::new();
    o.set("id", Jv::s(id));
    o.set("builtin", Jv::Bool(true));
    o.set("i18nKey", Jv::s(key));
    o.set("icon", Jv::s(icon));
    if let Some(c) = color {
        o.set("color", Jv::s(c));
    }
    o.set("availability", Jv::s(availability));
    if locks {
        o.set("locksPriority", Jv::Bool(true));
    }
    Jv::Obj(o)
}

/// The built-in type of an id (only a text names one).
fn builtin(id: Option<&Jv>) -> Option<Jv> {
    let id = def(id)?.as_str()?;
    BUILTIN.iter().find(|b| id.iter().copied().eq(b.0.encode_utf16())).map(|b| def_of(b.0, b.1, b.2, Some(b.3), b.4, b.5))
}

/// The old `interruptible` type: no longer offered, still resolved.
fn legacy() -> Jv {
    def_of("interruptible", "calendar.blockTypeInterruptible", "clock", Some("teal"), "context", false)
}

/// `loadBlockTypeCatalog`: the stored own types and overrides (a list, or `[]`).
pub fn catalog(cx: &Context) -> Jv {
    let raw = store::read(cx, &keys::AREGOLAND_CALENDAR_BLOCK_TYPES);
    match raw.as_deref().map_or(Some(Jv::Arr(Vec::new())), Jv::parse) {
        Some(v @ Jv::Arr(_)) => v,
        _ => Jv::Arr(Vec::new()),
    }
}

/// The catalogue argument; `undefined` = the stored one.
fn stored(cx: &Context, v: Option<&Jv>) -> Jv {
    def(v).cloned().unwrap_or_else(|| catalog(cx))
}

/// `{...a, ...b, builtin}`.
fn merged(a: Option<&Jv>, b: &Jv, is_builtin: bool) -> Jv {
    let mut o = a.map(Jv::spread).unwrap_or_default();
    for (k, v) in b.spread().iter() {
        o.set(k, v.clone());
    }
    o.set("builtin", Jv::Bool(is_builtin));
    Jv::Obj(o)
}

/// `resolveBlockTypes`: the types offered, built-ins first.
pub fn types(stored: &Jv) -> R<Vec<Jv>> {
    let by = by_id(Some(stored))?;
    let mut out = Vec::new();
    for b in BUILTIN.iter() {
        let base = def_of(b.0, b.1, b.2, Some(b.3), b.4, b.5);
        let ov = lookup(&by, &Jv::s(b.0));
        if ov.is_some_and(|o| !matches!(o, Jv::Null) && truthy(o.get("deleted"))) {
            continue;
        }
        out.push(match ov {
            Some(o) => merged(Some(&base), o, true),
            None => base,
        });
    }
    for d in arr(stored, "values")? {
        let id = get(Some(d), "id")?;
        if builtin(id).is_some() || id.is_some_and(|i| i.is_str("interruptible")) {
            continue;
        }
        if truthy(get(Some(d), "deleted")?) {
            continue;
        }
        out.push(merged(None, d, false));
    }
    Ok(out)
}

/// `getBlockTypeDef`: one type, the neutral default for an unknown id.
pub fn type_def(id: Option<&Jv>, stored: &Jv) -> R<Jv> {
    if truthy(id) {
        let mut ov = None;
        for d in arr(stored, "find")? {
            if same(get(Some(d), "id")?, id) {
                ov = Some(d);
                break;
            }
        }
        if let Some(o) = ov.filter(|o| o.truthy() && !truthy(o.get("deleted"))) {
            return Ok(match builtin(id) {
                Some(base) => merged(Some(&base), o, true),
                None => merged(None, o, false),
            });
        }
        if let Some(b) = builtin(id) {
            return Ok(b);
        }
        if id.is_some_and(|i| i.is_str("interruptible")) {
            return Ok(legacy());
        }
    }
    let mut o = JsObject::new();
    o.set("id", def(id).filter(|x| !matches!(x, Jv::Null)).cloned().unwrap_or_else(|| Jv::s("buffer")));
    o.set("builtin", Jv::Bool(true));
    o.set("i18nKey", Jv::s("calendar.blockTypeBuffer"));
    o.set("icon", Jv::s("timer"));
    o.set("availability", Jv::s("context"));
    Ok(Jv::Obj(o))
}

/// One type of the catalogue changed over the stored one (`BlockTypeManager`,
/// 4477abh), written in the same step. `putType` lays `fields` — name, icon,
/// colour, `locksPriority` — onto the type `id` or adds it: an own type needs
/// a name; a built-in one keeps `said`, its name in the person's language, as
/// long as the name is that one or empty, so it goes on being translated.
/// `removeType` hides an own type for good (`deleted`, which travels to the own
/// devices); a built-in one stays. Blocks of a removed type keep their id and
/// read as the neutral type. `{ok: false}` and nothing written otherwise.
pub fn change_type(cx: &Context, q: &str, a: &Jv) -> R<Jv> {
    let answer = |changed: Option<&Jv>| {
        let mut o = JsObject::new();
        o.set("ok", Jv::Bool(changed.is_some()));
        if let Some(id) = changed {
            o.set("changed", Jv::Arr(vec![id.clone()]));
        }
        Jv::Obj(o)
    };
    let Some(id @ Jv::Str(_)) = def(arg(a, "id")) else { return Ok(answer(None)) };
    let base = builtin(Some(id));
    let mut all = match catalog(cx) {
        Jv::Arr(list) => list,
        _ => Vec::new(),
    };
    let at = all.iter().position(|d| same(d.get("id"), Some(id)));
    let held = at.map(|i| &all[i]).filter(|d| !truthy(d.get("deleted")));
    let mut o = JsObject::new();
    if q == "removeType" {
        let Some(held) = held.filter(|_| base.is_none()) else { return Ok(answer(None)) };
        o.set("id", id.clone());
        o.set("builtin", Jv::Bool(false));
        o.set("icon", undef_or(held.get("icon")));
        o.set("deleted", Jv::Bool(true));
    } else {
        let fields = arg(a, "fields");
        let of = |k: &str| def(fields.and_then(|f| f.get(k)));
        let trimmed = |v: Option<&Jv>| match v {
            Some(Jv::Str(s)) => crate::jsv::text::trim(s).to_vec(),
            _ => Vec::new(),
        };
        let name = trimmed(of("name"));
        if base.is_none() && name.is_empty() {
            return Ok(answer(None));
        }
        if let Some(h) = held {
            o = h.spread();
        }
        o.set("id", id.clone());
        o.set("builtin", Jv::Bool(base.is_some()));
        for k in ["icon", "color"] {
            if let Some(v @ Jv::Str(_)) = of(k) {
                o.set(k, v.clone());
            }
        }
        o.set("locksPriority", Jv::Bool(truthy(of("locksPriority"))));
        if !matches!(def(held.and_then(|h| h.get("availability"))), Some(Jv::Str(_))) {
            let own = base.as_ref().and_then(|b| b.get("availability")).cloned();
            o.set("availability", own.unwrap_or_else(|| Jv::s("context")));
        }
        if let Some(b) = &base {
            o.set("i18nKey", undef_or(b.get("i18nKey")));
        }
        if base.is_some() && (name.is_empty() || name == trimmed(def(arg(a, "said")))) {
            o.remove("name");
        } else {
            o.set("name", Jv::Str(name));
        }
    }
    o.set("updatedAt", undef_or(arg(a, "stamp")));
    match at {
        Some(i) => all[i] = Jv::Obj(o),
        None => all.push(Jv::Obj(o)),
    }
    let stored = store::stringify(&Jv::Arr(all)).is_some_and(|text| store::write(cx, &keys::AREGOLAND_CALENDAR_BLOCK_TYPES, &text));
    Ok(answer(stored.then_some(id)))
}

/// `blockTypeAvailability`: `work` depends on the context, every other type
/// carries its own.
pub fn availability(id: Option<&Jv>, context: Option<&Jv>, stored: impl FnOnce() -> Jv) -> R<Jv> {
    if id.is_some_and(|i| i.is_str("work")) {
        return Ok(Jv::s(match context {
            Some(c) if c.is_str("work") => "available",
            Some(c) if c.is_str("private") => "busy",
            _ => "context",
        }));
    }
    let d = type_def(id, &stored())?;
    Ok(match def(d.get("availability")) {
        None | Some(Jv::Null) => Jv::s("context"),
        Some(a) => a.clone(),
    })
}

// ── stored blocks and do-not-disturb ───────────────────────────────────────

/// `loadTimeBlocksRaw`: the stored blocks in rank order (`priority`, low
/// first; stable), `[]` for anything unreadable.
pub fn raw(cx: &Context) -> Jv {
    let text = store::read(cx, &keys::AREGOLAND_CALENDAR_TIME_BLOCKS);
    let Some(Jv::Arr(mut a)) = text.as_deref().map_or(Some(Jv::Arr(Vec::new())), Jv::parse) else { return Jv::Arr(Vec::new()) };
    let mut keys = Vec::with_capacity(a.len());
    for b in &a {
        // `a.priority` on null throws inside the sort; the web's catch made it `[]`.
        let Ok(p) = get(Some(b), "priority") else { return Jv::Arr(Vec::new()) };
        keys.push(match p {
            None | Some(Jv::Null) => 0.0,
            p => js::to_num(p),
        });
    }
    let mut order: Vec<usize> = (0..a.len()).collect();
    order.sort_by(|&x, &y| keys[x].partial_cmp(&keys[y]).unwrap_or(std::cmp::Ordering::Equal));
    let mut taken: Vec<Option<Jv>> = a.drain(..).map(Some).collect();
    Jv::Arr(order.into_iter().map(|i| taken[i].take().unwrap()).collect())
}

/// `timeToMinutes` of block-dnd: `parseInt` of hours and minutes, a part
/// that is no number counts 0, nothing clamped.
pub fn time_minutes(t: Option<&Jv>) -> R<f64> {
    if !truthy(t) {
        return Ok(0.0);
    }
    let parts = split(string(t, "split")?, u16::from(b':'));
    let n = |i: usize| parts.get(i).map_or(f64::NAN, |p| js::parse_int(p));
    let (h, m) = (n(0), n(1));
    Ok((if h.is_finite() { h } else { 0.0 }) * 60.0 + if m.is_finite() { m } else { 0.0 })
}

/// `isBlockWindowValid`: the end after the start.
pub fn window_valid(start: Option<&Jv>, end: Option<&Jv>) -> R<bool> {
    Ok(time_minutes(end)? > time_minutes(start)?)
}

/// `blockAtMinute`: the index of the first block covering `minute`.
pub fn at_minute(blocks: &[Jv], minute: Option<&Jv>) -> R<Option<usize>> {
    for (i, b) in blocks.iter().enumerate() {
        let s = Jv::Num(time_minutes(get(Some(b), "startTime")?)?);
        let e = Jv::Num(time_minutes(get(Some(b), "endTime")?)?);
        if le(Some(&s), minute) && gt(Some(&e), minute) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `getActiveBlockDND`: the do-not-disturb of the block running at `minutes`
/// on the local day `date` (weekday 0 = Monday), or `null`.
pub fn active(cx: &Context, date: Option<&Jv>, weekday: Option<&Jv>, minutes: Option<&Jv>) -> R<Jv> {
    let all = raw(cx);
    let Jv::Arr(list) = &all else { unreachable!() };
    if list.is_empty() {
        return Ok(Jv::Null);
    }
    let standing: Vec<Jv> = on_date(Some(&all), date, weekday)?
        .into_iter()
        .map(|x| match x {
            Jv::Num(i) => list[i as usize].clone(),
            sub => sub,
        })
        .collect();
    let Some(i) = at_minute(&standing, minutes)? else { return Ok(Jv::Null) };
    let effective = &standing[i];
    let dnd = get(Some(effective), "doNotDisturb")?;
    let enabled = match def(dnd) {
        None | Some(Jv::Null) => false,
        Some(d) => truthy(d.get("enabled")),
    };
    if !enabled {
        return Ok(Jv::Null);
    }
    let mut o = JsObject::new();
    o.set("blockId", undef_or(get(Some(effective), "id")?));
    o.set("blockName", undef_or(get(Some(effective), "name")?));
    o.set("mode", undef_or(get(dnd, "notificationMode")?));
    o.set(
        "whitelist",
        match get(dnd, "allowedContacts")? {
            None | Some(Jv::Null) => Jv::Arr(Vec::new()),
            Some(w) => w.clone(),
        },
    );
    Ok(Jv::Obj(o))
}

/// A contact's list without an entry of its own (card 4 `categories.rs`
/// `DEFAULT_CATEGORY`; the start module's, so named here again).
const DEFAULT_LIST: &str = "friends";

/// Whether `device` is one of my contacts.
fn is_contact(cx: &Context, device: &Jv) -> bool {
    let list = store::read(cx, &keys::AREGOLAND_CONTACTS).as_deref().and_then(Jv::parse);
    matches!(list, Some(Jv::Arr(a)) if a.iter().any(|c| c.get("deviceId").is_some_and(|id| same_value_zero(id, device))))
}

/// Whether the list (tab) holds this contact, over
/// `aregoland_contact_categories`. A contact without an entry counts as
/// „friends", as everywhere (7074); an empty entry is in no list, and a
/// stranger or a group is never a friend by default.
fn in_list(cx: &Context, tab: &Jv, device: &Jv) -> bool {
    let raw = store::read(cx, &keys::AREGOLAND_CONTACT_CATEGORIES);
    let own = match raw.as_deref().and_then(Jv::parse) {
        Some(Jv::Obj(o)) => o.iter().find(|(k, _)| same_value_zero(&Jv::s(k), device)).map(|(_, c)| c.clone()),
        _ => None,
    };
    match own {
        Some(Jv::Arr(c)) => c.iter().any(|x| same_value_zero(x, tab)),
        Some(_) => false,
        None => same_value_zero(tab, &Jv::s(DEFAULT_LIST)) && is_contact(cx, device),
    }
}

/// `isInBlockWhitelist`: the contact directly, or through a list.
pub fn whitelisted(cx: &Context, device: Option<&Jv>, whitelist: Option<&Jv>) -> R<bool> {
    if !truthy(device) {
        return Ok(false);
    }
    let dev = device.unwrap();
    let prefix = u16s("list:");
    for entry in js::iterate(whitelist)? {
        if same(Some(&entry), Some(dev)) {
            return Ok(true);
        }
        let s = string(Some(&entry), "startsWith")?;
        if s.starts_with(&prefix) && in_list(cx, &Jv::Str(s[prefix.len()..].to_vec()), dev) {
            return Ok(true);
        }
    }
    Ok(false)
}

// ── the form's hint and its pause ──────────────────────────────────────────

/// The stored blocks as the web's `loadTimeBlocks` reads them (migrated).
fn stored_blocks(cx: &Context) -> Jv {
    let text = store::read(cx, &keys::AREGOLAND_CALENDAR_TIME_BLOCKS);
    super::block_list::stored_list(text.map(|t| Jv::Str(u16s(&t))).as_ref())
}

/// `effectiveBlockType`: the set type, else from the legacy `isInterruptible`.
fn block_type(b: &Jv) -> R<Jv> {
    let t = get(Some(b), "blockType")?;
    if truthy(t) {
        return Ok(t.cloned().unwrap_or(Jv::Null));
    }
    Ok(Jv::Str(u16s(if truthy(get(Some(b), "isInterruptible")?) { "work" } else { "fixed_meeting" })))
}

/// The appointment form's time-block hint (5.10.2, the web's
/// `overlappingBlocks`): per block the draft `ev` crosses on one of its day
/// pieces (5.4.4) `{source, block, locks}` — `source` the index of the block
/// the window belongs to in `all` (a pause hangs on it), `block` the block
/// standing there that day (a substitute, 5.10.3; over several days the one
/// that blocks wins over an interruptible one), `locks` whether its type
/// makes the appointment „fest" (`blockTypeLocksPriority`). Nothing for a
/// draft without date or time, or made only for others (`othersOnly`, 5.66).
/// `all` absent = the stored blocks.
pub fn form_hits(cx: &Context, ev: Option<&Jv>, all: Option<&Jv>, others_only: Option<&Jv>) -> R<Jv> {
    let all = def(all).cloned().unwrap_or_else(|| stored_blocks(cx));
    if truthy(others_only) || !truthy(get(ev, "date")?) || !truthy(get(ev, "startTime")?) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let segs = span::segments(ev, None)?;
    if segs.is_empty() {
        return Ok(Jv::Arr(Vec::new()));
    }
    let types = catalog(cx);
    let mut out = Vec::new();
    for (i, tb) in arr(&all, "values")?.iter().enumerate() {
        let start = span::to_minutes(get(Some(tb), "startTime")?)?;
        let end = span::to_minutes(get(Some(tb), "endTime")?)?;
        let wd = days(Some(tb))?;
        let mut hit: Option<Jv> = None;
        for seg in &segs {
            let day = Jv::Num(weekday(span::parse_date(seg.date.as_ref())?));
            if !includes(&wd, &day)? {
                continue;
            }
            if seg.start_min >= end || seg.end_min <= start {
                continue;
            }
            let effective = match resolve(Some(tb), seg.date.as_ref(), Some(&all))? {
                Jv::Bool(true) => tb.clone(),
                Jv::Null => continue,
                sub => sub,
            };
            let soft = |b: &Jv| -> R<bool> { Ok(truthy(get(Some(b), "isInterruptible")?)) };
            let take = match &hit {
                None => true,
                Some(h) => soft(h)? && !soft(&effective)?,
            };
            if take {
                hit = Some(effective);
            }
            if !soft(hit.as_ref().expect("set above"))? {
                break;
            }
        }
        if let Some(block) = hit {
            let id = block_type(&block)?;
            let locks = truthy(type_def(Some(&id), &types)?.get("locksPriority"));
            let mut o = JsObject::new();
            o.set("source", Jv::Num(i as f64));
            o.set("interruptible", Jv::Bool(truthy(get(Some(&block), "isInterruptible")?)));
            o.set("block", block);
            o.set("locks", Jv::Bool(locks));
            out.push(Jv::Obj(o));
        }
    }
    Ok(Jv::Arr(out))
}

/// „Ja, pausieren" on the stored blocks (the web's `writePauses`): each block
/// named in `ids` gets a pause from `date` to `endDate` (a later day; else
/// `date`) bound to the appointment `eventId`, put FIRST (the first fitting
/// pause wins, 5.10.3), and the stamp `stamp`; the list is stored. Telling
/// the own devices and planning the reminders stay with the caller.
pub fn pause_for(cx: &Context, a: &Jv) -> R<Jv> {
    let g = |n: &str| arg(a, n);
    let ids = def(g("ids")).cloned().unwrap_or(Jv::Arr(Vec::new()));
    let date = undef_or(g("date"));
    let last = match (def(g("endDate")), &date) {
        (Some(Jv::Str(e)), Jv::Str(d)) if e.len() == 10 && e > d => Jv::Str(e.clone()),
        _ => date.clone(),
    };
    let now = def(g("now")).map_or_else(|| "0".to_string(), |v| String::from_utf16_lossy(&to_str(Some(v))));
    let Jv::Arr(list) = stored_blocks(cx) else { return Ok(Jv::Arr(Vec::new())) };
    let mut next = Vec::with_capacity(list.len());
    let mut changed = false;
    for tb in list {
        let id = undef_or(get(Some(&tb), "id")?);
        if !includes(&ids, &id)? {
            next.push(tb);
            continue;
        }
        let mut ex = JsObject::new();
        ex.set("id", Jv::Str(u16s(&format!("exc-{now}-{}", String::from_utf16_lossy(&to_str(Some(&id)))))));
        ex.set("startDate", date.clone());
        ex.set("endDate", last.clone());
        ex.set("eventId", undef_or(g("eventId")));
        let mut exs = vec![Jv::Obj(ex)];
        if let Some(old) = opt_arr(get(Some(&tb), "exceptions")?, "values")? {
            exs.extend(old.iter().cloned());
        }
        let mut o = tb.spread();
        o.set("exceptions", Jv::Arr(exs));
        if let Some(stamp) = def(g("stamp")) {
            o.set("updatedAt", stamp.clone());
        }
        next.push(Jv::Obj(o));
        changed = true;
    }
    let next = Jv::Arr(next);
    if changed {
        if let Some(text) = store::stringify(&next) {
            store::write(cx, &keys::AREGOLAND_CALENDAR_TIME_BLOCKS, &text);
        }
    }
    Ok(next)
}

/// The pauses follow the own appointments' change from `prev` to `next`
/// ([`reconcile`], 3485) over the stored blocks, stored in the same step; for
/// an app that holds no list of its own (4477ane). A followed block gets the
/// stamp `stamp`. The answer: `changed`, the ids to tell the own devices.
pub fn follow_events(cx: &Context, a: &Jv) -> R<Jv> {
    let g = |n: &str| arg(a, n);
    let mut ids = Vec::new();
    if let Jv::Arr(list) = stored_blocks(cx) {
        let list = Jv::Arr(list);
        let mut same_ids = Vec::new();
        let next = by_id(g("next"))?;
        for (id, before) in by_id(g("prev"))? {
            if lookup(&next, &id).is_some_and(|now| store::stringify(now) == store::stringify(&before)) {
                same_ids.push(id);
            }
        }
        if let (Some(followed), Jv::Arr(old)) = (reconcile(Some(&list), g("prev"), g("next"), Some(&Jv::Arr(same_ids)))?, &list) {
            let mut out = Vec::with_capacity(old.len());
            for (block, new) in old.iter().zip(followed) {
                if !matches!(new, Jv::Obj(_)) {
                    out.push(block.clone());
                    continue;
                }
                ids.push(undef_or(get(Some(&new), "id")?));
                let mut o = new.spread();
                if let Some(stamp) = def(g("stamp")) {
                    o.set("updatedAt", stamp.clone());
                }
                out.push(Jv::Obj(o));
            }
            if let Some(text) = store::stringify(&Jv::Arr(out)) {
                store::write(cx, &keys::AREGOLAND_CALENDAR_TIME_BLOCKS, &text);
            }
        }
    }
    let mut o = JsObject::new();
    o.set("changed", Jv::Arr(ids));
    Ok(Jv::Obj(o))
}

// ── the questions and actions ──────────────────────────────────────────────

pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "days" => Some(days(g("block"))?),
        "exceptionOn" => exception_on(g("block"), g("date"))?,
        "substitute" => Some(substitute(g("block"), g("ex"), g("all"))?.unwrap_or(Jv::Null)),
        "resolve" => Some(resolve(g("block"), g("date"), g("all"))?),
        "onDate" => Some(Jv::Arr(on_date(g("all"), g("date"), g("weekday"))?)),
        "strip" => Some(Jv::Arr(strip(g("blocks"), g("removed"))?)),
        "holds" => Some(Jv::Bool(holds(g("ev"), g("block"), g("date"))?)),
        "reconcile" => Some(reconcile(g("blocks"), g("prev"), g("next"), g("same"))?.map_or(Jv::Null, Jv::Arr)),
        "catalog" => Some(catalog(cx)),
        "types" => Some(Jv::Arr(types(&stored(cx, g("stored")))?)),
        "type" => Some(type_def(g("id"), &stored(cx, g("stored")))?),
        "locks" => Some(Jv::Bool(truthy(type_def(g("id"), &stored(cx, g("stored")))?.get("locksPriority")))),
        "availability" => Some(availability(g("id"), g("context"), || stored(cx, g("stored")))?),
        "raw" => Some(raw(cx)),
        "windowValid" => Some(Jv::Bool(window_valid(g("startTime"), g("endTime"))?)),
        "atMinute" => {
            let blocks = def(g("blocks")).cloned().unwrap_or(Jv::Arr(Vec::new()));
            at_minute(arr(&blocks, "values")?, g("minute"))?.map(|i| Jv::Num(i as f64))
        }
        "active" => Some(active(cx, g("date"), g("weekday"), g("minutes"))?),
        "whitelisted" => Some(Jv::Bool(whitelisted(cx, g("deviceId"), g("whitelist"))?)),
        // 4460aw: the do-not-disturb the web still decided, and a type's label.
        "activeAt" => Some(super::block_dnd::active_at(cx, g("clock"))?),
        "senderBlock" => Some(super::block_dnd::sender_block(cx, g("clock"), g("deviceId"))?),
        "effective" => Some(super::block_dnd::effective(cx, a)?),
        "typeLabel" => Some(super::block_dnd::type_label(g("def"))?),
        // 4460e: the stored list and how a whole list is stored ([`super::block_list`]).
        "storedList" => Some(super::block_list::stored_list(g("raw"))),
        "persistPlan" => Some(super::block_list::persist_plan(g("prev"), g("next"))?),
        "formHits" => Some(form_hits(cx, g("ev"), g("blocks"), g("othersOnly"))?),
        other => return Err(unknown(other)),
    })
}

pub fn act(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    match q {
        "pauseFor" => Ok(Some(pause_for(cx, a)?)),
        "followEvents" => Ok(Some(follow_events(cx, a)?)),
        // 4477abb: one block changed over the stored list ([`super::block_list`]).
        "put" | "remove" | "move" => Ok(Some(super::block_list::change(cx, q, a)?)),
        // 4477abh: one type of the catalogue changed or removed.
        "putType" | "removeType" => Ok(Some(change_type(cx, q, a)?)),
        "saveCatalog" => {
            if let Some(text) = store::stringify(&undef_or(arg(a, "entries"))) {
                store::write(cx, &keys::AREGOLAND_CALENDAR_BLOCK_TYPES, &text);
            }
            Ok(None)
        }
        other => Err(unknown(other)),
    }
}
