//! Bookings (card 6 6.12 „Buchungen", 190b, 379c), moved from
//! `src/app/lib/booking.ts`, `booking-sync.ts` and `booking-pending.ts`
//! (cover 4025, card 5 part 8).
//!
//! A moderator lays a booking template (a day, a window, slots of a length
//! with a break between them); members book a slot or send a request. The
//! template's creator holds the truth: the full slots with every `bookedBy`
//! and all requests. A member gets and keeps only a view filtered for them —
//! another member's booking anonymous, only their own requests.
//!
//! This part holds the stores `aregoland_booking_templates` and
//! `aregoland_booking_requests` (read with a refused write, 6912,
//! anything unparsable is `[]`, written as `JSON.stringify` writes them), the
//! slot windows, the writers, the member's view, the distribution and the
//! answer to a member's `request_sync`, the moderator's half of a member's
//! action, a moderator's sync on the member's side, who a relay message
//! speaks for and its outbox key.
//!
//! What stays on the web: the random ids (the adapter hands them in), the
//! P2P sending and the outbox queue (transport), the change event, which
//! identity answers in a Haus and whether a device is a member of it (card
//! 6).
//!
//! Fixes against the web code (4025): the slot windows stop when the next
//! slot does not start later than the one before (a start like `-1:00` made
//! the web loop until the tab died) and after [`MAX_SLOTS`]; a sync takes
//! only the sender's own templates of that Haus and my own requests for them
//! (a peer could lay templates in another moderator's name, and a sync of one
//! Haus wiped the sender's templates of every other Haus) — the web got the
//! second fix in the same cover.

use crate::doors::{keys, LocalKey};
use crate::js::{iso, JsObject};
use crate::jsv::jv::{type_error, Jv};
use crate::viewmodel::{Context, CoreError};

use super::js::{self, def, get, ge, lt, num_string, same, same_value_zero, split, to_num, to_str, truthy, R};
use super::booking_devices::{stamp, stamp_slot};
use super::{arg, span, store};

/// At most this many slots in one template (a day of one-minute slots).
pub const MAX_SLOTS: usize = 1440;

fn unknown(q: &str) -> CoreError {
    CoreError::Format(format!("day bookings question: unknown variant `{q}`"))
}

fn now(cx: &Context) -> Jv {
    Jv::s(&iso(cx.clock.now()))
}

// ── the stores ─────────────────────────────────────────────────────────────

/// `JSON.parse(readLocal(key) ?? "[]")`, `[]` where it throws.
pub(super) fn load(cx: &Context, key: &LocalKey) -> Jv {
    let raw = store::read(cx, key);
    raw.as_deref().map_or(Some(Jv::Arr(Vec::new())), Jv::parse).unwrap_or_else(|| Jv::Arr(Vec::new()))
}

pub(super) fn save(cx: &Context, key: &LocalKey, v: &Jv) {
    if let Some(text) = store::stringify(v) {
        store::write(cx, key, &text);
    }
}

fn templates(cx: &Context) -> Jv {
    load(cx, &keys::AREGOLAND_BOOKING_TEMPLATES)
}

fn requests(cx: &Context) -> Jv {
    load(cx, &keys::AREGOLAND_BOOKING_REQUESTS)
}

/// The array an array method runs on; anything else throws as JavaScript does.
pub(super) fn list<'a>(v: &'a Jv, method: &str) -> R<&'a Vec<Jv>> {
    match v {
        Jv::Arr(a) => Ok(a),
        Jv::Null => Err(type_error(&format!("Cannot read properties of null (reading '{method}')"))),
        _ => Err(type_error(&format!("value.{method} is not a function"))),
    }
}

fn list_mut<'a>(v: &'a mut Jv, method: &str) -> R<&'a mut Vec<Jv>> {
    match v {
        Jv::Arr(a) => Ok(a),
        Jv::Null => Err(type_error(&format!("Cannot read properties of null (reading '{method}')"))),
        _ => Err(type_error(&format!("value.{method} is not a function"))),
    }
}

/// `x.<k> === v`.
pub(super) fn is(x: &Jv, k: &str, v: Option<&Jv>) -> R<bool> {
    Ok(same(get(Some(x), k)?, v))
}

pub(super) fn filter(a: &[Jv], mut f: impl FnMut(&Jv) -> R<bool>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for x in a {
        if f(x)? {
            out.push(x.clone());
        }
    }
    Ok(out)
}

pub(super) fn position(a: &[Jv], mut f: impl FnMut(&Jv) -> R<bool>) -> R<Option<usize>> {
    for (i, x) in a.iter().enumerate() {
        if f(x)? {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `obj.k = v` on a record of the store; a primitive takes no member.
fn set(x: &mut Jv, k: &str, v: Jv) -> R<()> {
    match x {
        Jv::Obj(o) => {
            o.set(k, v);
            Ok(())
        }
        Jv::Null => Err(type_error(&format!("Cannot set properties of null (setting '{k}')"))),
        _ => Err(type_error(&format!("Cannot create property '{k}' on a primitive"))),
    }
}

fn remove(x: &mut Jv, k: &str) {
    if let Jv::Obj(o) = x {
        o.remove(k);
    }
}

/// `{...a, ...b}`.
fn spread(a: Option<&Jv>, b: Option<&Jv>) -> JsObject<Jv> {
    let mut out = def(a).map(Jv::spread).unwrap_or_default();
    if let Some(b) = def(b) {
        for (k, v) in b.spread().iter() {
            out.set(k, v.clone());
        }
    }
    out
}

fn by_member(a: &Jv, k: &str, v: Option<&Jv>, method: &str) -> R<Vec<Jv>> {
    filter(list(a, method)?, |x| is(x, k, v))
}

/// `getTemplate(id)`.
pub fn template(cx: &Context, id: Option<&Jv>) -> R<Option<Jv>> {
    let all = templates(cx);
    let a = list(&all, "find")?;
    Ok(position(a, |t| is(t, "id", id))?.map(|i| a[i].clone()))
}

/// `getTemplatesBySpace(spaceId)`.
pub fn by_space(cx: &Context, space_id: Option<&Jv>) -> R<Vec<Jv>> {
    by_member(&templates(cx), "spaceId", space_id, "filter")
}

// ── slot windows ───────────────────────────────────────────────────────────

/// `String(n).padStart(2, "0")`.
fn pad2(n: f64) -> Jv {
    let s = num_string(n);
    Jv::s(&if s.encode_utf16().count() < 2 { format!("0{s}") } else { s })
}

fn clock(h: f64, m: f64) -> Jv {
    let (Jv::Str(mut a), Jv::Str(b)) = (pad2(h), pad2(m)) else { unreachable!() };
    a.push(u16::from(b':'));
    a.extend(b);
    Jv::Str(a)
}

/// `"hh:mm".split(":").map(Number)` → the first two.
fn hm(v: Option<&Jv>) -> R<(f64, f64)> {
    let s = js::string(v, "split")?;
    let parts = split(s, u16::from(b':'));
    let n = |i: usize| parts.get(i).map_or(f64::NAN, |p| js::str_to_num(p));
    Ok((n(0), n(1)))
}

/// `generateSlots`: the windows `{startTime, endTime}` of the slots, in order.
pub fn slots(start: Option<&Jv>, end: Option<&Jv>, duration: Option<&Jv>, brk: Option<&Jv>) -> R<Vec<Jv>> {
    let (mut h, mut m) = hm(start)?;
    let (end_h, end_m) = hm(end)?;
    let end_total = end_h * 60.0 + end_m;
    let (d, b) = (to_num(duration), to_num(brk));
    let mut out = Vec::new();
    while h * 60.0 + m + d <= end_total && out.len() < MAX_SLOTS {
        let begin = h * 60.0 + m;
        let end_minutes = begin + d;
        let mut w = JsObject::new();
        w.set("startTime", clock(h, m));
        w.set("endTime", clock((end_minutes / 60.0).floor(), end_minutes % 60.0));
        out.push(Jv::Obj(w));
        let next = end_minutes + b;
        h = (next / 60.0).floor();
        m = next % 60.0;
        // A slot that does not start later than the one before never ends
        // the loop (the web hung here).
        if !(h * 60.0 + m > begin) {
            break;
        }
    }
    Ok(out)
}

// ── the writers ────────────────────────────────────────────────────────────

/// `addTemplate`: the record with the handed-in id and slots, stamped now.
fn add_template(cx: &Context, tmpl: Option<&Jv>, id: Option<&Jv>, slots: Option<&Jv>) -> R<Jv> {
    let mut all = templates(cx);
    let id = js::or_undef(id.cloned());
    let mut rec = def(tmpl).map(Jv::spread).unwrap_or_default();
    rec.set("id", id.clone());
    rec.set("createdAt", now(cx));
    let mut out = Vec::new();
    for s in js::array_or_empty(slots, "slots.map")?.iter() {
        let mut o = s.spread();
        o.set("templateId", id.clone());
        out.push(Jv::Obj(o));
    }
    rec.set("slots", Jv::Arr(out));
    // 7170: the stamp marks the maker's whole copy; a member's view has none.
    rec.set("at", stamp(cx));
    let rec = Jv::Obj(rec);
    list_mut(&mut all, "push")?.push(rec.clone());
    save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &all);
    Ok(rec)
}

fn update_template(cx: &Context, id: Option<&Jv>, patch: Option<&Jv>) -> R<()> {
    let at = stamp(cx);
    let mut all = templates(cx);
    let a = list_mut(&mut all, "findIndex")?;
    if let Some(i) = position(a, |t| is(t, "id", id))? {
        a[i] = Jv::Obj(spread(Some(&a[i]), patch));
        set(&mut a[i], "at", at)?;
        save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &all);
    }
    Ok(())
}

fn remove_template(cx: &Context, id: Option<&Jv>) -> R<()> {
    let kept = filter(list(&templates(cx), "filter")?, |t| Ok(!is(t, "id", id)?))?;
    save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &Jv::Arr(kept));
    let reqs = filter(list(&requests(cx), "filter")?, |r| Ok(!is(r, "templateId", id)?))?;
    save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &Jv::Arr(reqs));
    Ok(())
}

/// The template and slot a status change or an action looks at.
fn slot_of(t: &Jv, slot_id: Option<&Jv>, method: &str) -> R<Option<usize>> {
    match def(get(Some(t), "slots")?) {
        Some(s) => position(list(s, method)?, |x| is(x, "id", slot_id)),
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{method}')"))),
    }
}

fn slot_mut<'a>(t: &'a mut Jv, i: usize) -> &'a mut Jv {
    match t {
        Jv::Obj(o) => match o.get_mut("slots") {
            Some(Jv::Arr(a)) => &mut a[i],
            _ => unreachable!("slot_of found the slot in an array"),
        },
        _ => unreachable!("slot_of read the slots of an object"),
    }
}

fn update_slot(cx: &Context, template_id: Option<&Jv>, slot_id: Option<&Jv>, status: Option<&Jv>, booked_by: Option<&Jv>) -> R<()> {
    let at = stamp(cx);
    let mut all = templates(cx);
    let a = list_mut(&mut all, "findIndex")?;
    let Some(ti) = position(a, |t| is(t, "id", template_id))? else { return Ok(()) };
    let Some(si) = slot_of(&a[ti], slot_id, "findIndex")? else { return Ok(()) };
    let slot = slot_mut(&mut a[ti], si);
    set(slot, "status", js::or_undef(status.cloned()))?;
    if status.is_some_and(|s| s.is_str("booked")) && truthy(booked_by) {
        set(slot, "bookedBy", booked_by.unwrap().clone())?;
        set(slot, "bookedAt", now(cx))?;
    } else if status.is_some_and(|s| s.is_str("free")) {
        remove(slot, "bookedBy");
        remove(slot, "bookedAt");
    }
    stamp_slot(slot, at)?;
    save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &all);
    Ok(())
}

fn add_request(cx: &Context, req: Option<&Jv>, id: Option<&Jv>) -> R<Jv> {
    let at = stamp(cx);
    let mut all = requests(cx);
    let mut rec = def(req).map(Jv::spread).unwrap_or_default();
    rec.set("id", js::or_undef(id.cloned()));
    rec.set("status", Jv::s("pending"));
    rec.set("createdAt", now(cx));
    rec.set("at", at);
    let rec = Jv::Obj(rec);
    list_mut(&mut all, "push")?.push(rec.clone());
    save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &all);
    Ok(rec)
}

fn update_request(cx: &Context, id: Option<&Jv>, status: Option<&Jv>, counter: Option<&Jv>) -> R<()> {
    let at = stamp(cx);
    let mut all = requests(cx);
    let a = list_mut(&mut all, "findIndex")?;
    if let Some(i) = position(a, |r| is(r, "id", id))? {
        set(&mut a[i], "status", js::or_undef(status.cloned()))?;
        if truthy(counter) {
            set(&mut a[i], "counterSlotId", counter.unwrap().clone())?;
        }
        set(&mut a[i], "at", at)?;
        save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &all);
    }
    Ok(())
}

/// `purgeExpiredTemplates`: templates whose day lies more than
/// `retentionDays` before today go, with their requests. `today` is the
/// device's local day (the adapter's `toDateStr(new Date())`).
fn purge(cx: &Context, days: Option<&Jv>, today: Option<&Jv>) -> R<f64> {
    let all = templates(cx);
    let a = list(&all, "filter")?;
    let cutoff = Jv::Str(span::shift_by(today, -to_num(days))?);
    let kept = filter(a, |t| Ok(ge(get(Some(t), "date")?, Some(&cutoff))))?;
    let removed = a.len() - kept.len();
    if removed > 0 {
        let mut gone = Vec::new();
        for t in a {
            if lt(get(Some(t), "date")?, Some(&cutoff)) {
                gone.push(js::or_undef(get(Some(t), "id")?.cloned()));
            }
        }
        save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &Jv::Arr(kept));
        let reqs = filter(list(&requests(cx), "filter")?, |r| {
            let tid = js::or_undef(get(Some(r), "templateId")?.cloned());
            Ok(!gone.iter().any(|g| same_value_zero(g, &tid)))
        })?;
        save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &Jv::Arr(reqs));
    }
    Ok(removed as f64)
}

// ── the member's view ──────────────────────────────────────────────────────

/// `filterSlotsForMember`: only the five members a member's screen shows.
pub fn member_slots(slots: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for s in js::array_or_empty(slots, "slots.map")?.iter() {
        let mut o = JsObject::new();
        for k in ["id", "templateId", "startTime", "endTime", "status"] {
            o.set(k, js::or_undef(get(Some(s), k)?.cloned()));
        }
        out.push(Jv::Obj(o));
    }
    Ok(out)
}

/// `filterTemplateForMember`: another member's booking anonymous. What only
/// the maker's own devices need to agree (7170: the stamps, the count of
/// changes, whose actions a slot has seen) never goes to a member.
pub fn member_view(tmpl: Option<&Jv>, member: Option<&Jv>) -> R<Jv> {
    let mut out = def(tmpl).map(Jv::spread).unwrap_or_default();
    let slots = get(tmpl, "slots")?;
    let slots = match def(slots) {
        Some(s) => list(s, "map")?.clone(),
        None => return Err(type_error("Cannot read properties of undefined (reading 'map')")),
    };
    for k in ["at", "mergedAt"] {
        out.remove(k);
    }
    let mut view = Vec::new();
    for mut s in slots {
        for k in ["at", "rev", "acts"] {
            remove(&mut s, k);
        }
        let booked = get(Some(&s), "status")?.is_some_and(|x| x.is_str("booked"));
        if booked && !same(get(Some(&s), "bookedBy")?, member) {
            let mut rest = s.spread();
            rest.remove("bookedBy");
            rest.remove("bookedAt");
            rest.set("status", Jv::s("booked"));
            view.push(Jv::Obj(rest));
        } else {
            view.push(s);
        }
    }
    out.set("slots", Jv::Arr(view));
    Ok(Jv::Obj(out))
}

fn sync_message(space_id: Option<&Jv>, sender: Option<&Jv>, templates: Vec<Jv>, requests: Vec<Jv>, at: &Jv) -> Jv {
    let mut m = JsObject::new();
    m.set("kind", Jv::s("sync"));
    m.set("spaceId", js::or_undef(space_id.cloned()));
    m.set("senderId", js::or_undef(sender.cloned()));
    m.set("templates", Jv::Arr(templates));
    m.set("requests", Jv::Arr(requests));
    m.set("at", at.clone());
    Jv::Obj(m)
}

/// My templates of a Haus (`createdBy` = me) and their ids — only whole
/// copies (`at`): a view of my own template that another of my devices sent
/// before 7170 is none, its anonymous bookings must not go out as the truth.
fn mine(cx: &Context, space_id: Option<&Jv>, me: Option<&Jv>) -> R<(Vec<Jv>, Vec<Jv>)> {
    let mine = filter(&by_space(cx, space_id)?, |t| Ok(is(t, "createdBy", me)? && whole(t)?))?;
    let mut ids = Vec::new();
    for t in &mine {
        ids.push(js::or_undef(get(Some(t), "id")?.cloned()));
    }
    Ok((mine, ids))
}

/// The requests of one member for my templates.
fn their_requests(all: &Jv, ids: &[Jv], member: Option<&Jv>) -> R<Vec<Jv>> {
    filter(list(all, "filter")?, |r| {
        let tid = js::or_undef(get(Some(r), "templateId")?.cloned());
        Ok(ids.iter().any(|x| same_value_zero(x, &tid)) && is(r, "requestedBy", member)?)
    })
}

/// The maker's whole copy of a template (7170)?
fn whole(t: &Jv) -> R<bool> {
    Ok(truthy(get(Some(t), "at")?))
}

/// `distributeBookingState`'s messages: `[{to, message}]` per member. A
/// member is an id, or `{to, who}`: the device it goes to and the member
/// whose view it is (7170: every device of a member gets the member's view).
fn distribute(cx: &Context, space_id: Option<&Jv>, moderator: Option<&Jv>, members: Option<&Jv>) -> R<Vec<Jv>> {
    let (mine, ids) = mine(cx, space_id, moderator)?;
    let all = requests(cx);
    let at = stamp(cx);
    let mut out = Vec::new();
    for entry in js::iterate(members)? {
        let (to, member) = match &entry {
            Jv::Obj(o) => (o.get("to").cloned(), o.get("who").cloned()),
            _ => (Some(entry.clone()), Some(entry.clone())),
        };
        let member = member.as_ref().filter(|x| !js::is_undef(x));
        let mut templates = Vec::new();
        for t in &mine {
            templates.push(member_view(Some(t), member)?);
        }
        let reqs = their_requests(&all, &ids, member)?;
        let mut o = JsObject::new();
        o.set("to", js::or_undef(to));
        o.set("message", sync_message(space_id, moderator, templates, reqs, &at));
        out.push(Jv::Obj(o));
    }
    Ok(out)
}

/// The answer to a member's `request_sync` (after the web's membership check).
fn answer_sync(cx: &Context, space_id: Option<&Jv>, requester: Option<&Jv>, me: Option<&Jv>) -> R<Option<Jv>> {
    let (mine, ids) = mine(cx, space_id, me)?;
    if mine.is_empty() {
        return Ok(None);
    }
    let mut templates = Vec::new();
    for t in &mine {
        templates.push(member_view(Some(t), requester)?);
    }
    let reqs = their_requests(&requests(cx), &ids, requester)?;
    Ok(Some(sync_message(space_id, me, templates, reqs, &stamp(cx))))
}

// ── the moderator's half ───────────────────────────────────────────────────

fn result(reason: Option<&str>) -> Jv {
    let mut o = JsObject::new();
    o.set("ok", Jv::Bool(reason.is_none()));
    if let Some(r) = reason {
        o.set("reason", Jv::s(r));
    }
    Jv::Obj(o)
}

/// `applyBookSlot` / `applyCancelSlot`. `sent` is when the member acted, by
/// their clock: an action the slot has already seen (on another own device of
/// the maker, 7170) is not done a second time — `known`.
fn apply(cx: &Context, book: bool, template_id: Option<&Jv>, slot_id: Option<&Jv>, member: Option<&Jv>, sent: Option<&Jv>) -> R<Jv> {
    let at = stamp(cx);
    let mut all = templates(cx);
    let a = list_mut(&mut all, "find")?;
    let Some(ti) = position(a, |t| is(t, "id", template_id))? else { return Ok(result(Some("no_template"))) };
    if !a[ti].truthy() {
        return Ok(result(Some("no_template")));
    }
    let Some(si) = slot_of(&a[ti], slot_id, "find")? else { return Ok(result(Some("no_slot"))) };
    let slot = slot_mut(&mut a[ti], si).clone();
    if !slot.truthy() {
        return Ok(result(Some("no_slot")));
    }
    if super::booking_devices::seen(&slot, member, sent)? {
        return Ok(result(Some("known")));
    }
    if book {
        if !get(Some(&slot), "status")?.is_some_and(|s| s.is_str("free")) {
            return Ok(result(Some("taken")));
        }
        let slots = list(def(get(Some(&a[ti]), "slots")?).expect("slot_of read them"), "filter")?;
        let taken = filter(slots, |s| is(s, "bookedBy", member))?.len() as f64;
        let max = match def(get(Some(&a[ti]), "maxBookingsPerMember")?) {
            None | Some(Jv::Null) => Jv::Num(1.0),
            Some(x) => x.clone(),
        };
        if ge(Some(&Jv::Num(taken)), Some(&max)) {
            return Ok(result(Some("quota")));
        }
        let s = slot_mut(&mut a[ti], si);
        set(s, "status", Jv::s("booked"))?;
        set(s, "bookedBy", js::or_undef(member.cloned()))?;
        set(s, "bookedAt", now(cx))?;
        stamp_slot(s, at)?;
        super::booking_devices::note_seen(s, member, sent)?;
    } else {
        // Only the own booking may be cancelled.
        if !same(get(Some(&slot), "bookedBy")?, member) {
            return Ok(result(Some("taken")));
        }
        let s = slot_mut(&mut a[ti], si);
        set(s, "status", Jv::s("free"))?;
        remove(s, "bookedBy");
        remove(s, "bookedAt");
        stamp_slot(s, at)?;
        super::booking_devices::note_seen(s, member, sent)?;
    }
    save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &all);
    Ok(result(None))
}

/// `upsertRequest`: `true` when the request was new and is stored.
fn upsert_request(cx: &Context, request: Option<&Jv>) -> R<bool> {
    let at = stamp(cx);
    let mut all = requests(cx);
    let a = list_mut(&mut all, "some")?;
    for r in a.iter() {
        if same(get(Some(r), "id")?, get(request, "id")?) {
            return Ok(false);
        }
    }
    let mut request = js::or_undef(request.cloned());
    if let Jv::Obj(o) = &mut request {
        o.set("at", at);
    }
    a.push(request);
    save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &all);
    Ok(true)
}

/// `applyIncomingSync`: a moderator's view of one Haus on the member's side.
/// 7170: `at` is the moderator's stamp — a view older than the one held (from
/// another of their devices) is dropped. `partial`: a device of theirs that
/// still speaks for itself alone sends only its own templates; the others
/// stay. A whole copy (I am the maker, on another device) is never replaced.
#[allow(clippy::too_many_arguments)]
fn incoming(cx: &Context, space_id: Option<&Jv>, sender: Option<&Jv>, tmpls: Option<&Jv>, reqs: Option<&Jv>, me: Option<&Jv>, at: Option<&Jv>, partial: bool) -> R<()> {
    let held = templates(cx);
    let held = list(&held, "filter")?;
    let from = |t: &Jv| -> R<bool> { Ok(is(t, "createdBy", sender)? && is(t, "spaceId", space_id)?) };
    if truthy(at) && position(held, |t| Ok(from(t)? && lt(at, get(Some(t), "viewAt")?)))?.is_some() {
        return Ok(());
    }
    let tmpls = def(tmpls).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'filter')"))?;
    let mut theirs = filter(list(tmpls, "filter")?, |t| from(t))?;
    let mut ids = Vec::new();
    for t in &mut theirs {
        ids.push(js::or_undef(get(Some(t), "id")?.cloned()));
        // Only the maker's own devices hand out a whole copy, by another road.
        remove(t, "at");
        if truthy(at) {
            set(t, "viewAt", at.unwrap().clone())?;
        }
    }
    let reqs = def(reqs).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'filter')"))?;
    let echo = their_requests(reqs, &ids, me)?;
    let mut own = Vec::new();
    let mut kept = Vec::new();
    for t in held {
        let id = js::or_undef(get(Some(t), "id")?.cloned());
        let named = ids.iter().any(|x| same_value_zero(x, &id));
        if whole(t)? {
            own.push(id);
        } else if from(t)? && (named || !partial) {
            continue;
        }
        kept.push(t.clone());
    }
    let mine = |v: &Jv, k: &str| -> R<bool> {
        let id = js::or_undef(get(Some(v), k)?.cloned());
        Ok(own.iter().any(|x| same_value_zero(x, &id)))
    };
    kept.extend(filter(&theirs, |t| Ok(!mine(t, "id")?))?);
    save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &Jv::Arr(kept));
    let mut kept = filter(list(&requests(cx), "filter")?, |r| {
        let tid = js::or_undef(get(Some(r), "templateId")?.cloned());
        Ok(!ids.iter().any(|x| same_value_zero(x, &tid)) || !is(r, "requestedBy", me)? || mine(r, "templateId")?)
    })?;
    kept.extend(filter(&echo, |r| Ok(!mine(r, "templateId")?))?);
    save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &Jv::Arr(kept));
    Ok(())
}

fn kind(msg: Option<&Jv>) -> Option<&[u16]> {
    def(msg).and_then(|m| m.get("kind")).and_then(Jv::as_str)
}

fn is_kind(msg: Option<&Jv>, k: &str) -> bool {
    kind(msg).is_some_and(|x| x.iter().copied().eq(k.encode_utf16()))
}

/// `applyRelayAction`: a member's action applied when I moderate its
/// template; `false` = not mine, nothing applied, nothing to distribute;
/// `"changed"` = everyone's view is due; `"same"` = refused or already known
/// (7170), only the sender needs the view back.
fn relay(cx: &Context, msg: Option<&Jv>, me: Option<&Jv>) -> R<Jv> {
    let k = get(msg, "kind")?;
    if k.is_some_and(|k| k.is_str("sync") || k.is_str("request_sync")) {
        return Ok(Jv::Bool(false));
    }
    let template_id = if is_kind(msg, "submit_request") { get(get(msg, "request")?, "templateId")? } else { get(msg, "templateId")? };
    let space = get(msg, "spaceId")?;
    let owned = by_space(cx, space)?;
    let mut found = false;
    for t in &owned {
        if is(t, "id", template_id)? && is(t, "createdBy", me)? && whole(t)? {
            found = true;
            break;
        }
    }
    if !found {
        return Ok(Jv::Bool(false));
    }
    let changed = if is_kind(msg, "book_slot") || is_kind(msg, "cancel_slot") {
        let r = apply(cx, is_kind(msg, "book_slot"), get(msg, "templateId")?, get(msg, "slotId")?, get(msg, "memberId")?, get(msg, "at")?)?;
        truthy(get(Some(&r), "ok")?)
    } else if is_kind(msg, "submit_request") {
        upsert_request(cx, get(msg, "request")?)?
    } else {
        false
    };
    Ok(Jv::s(if changed { "changed" } else { "same" }))
}

// ── who speaks, the outbox key ─────────────────────────────────────────────

fn str_or_empty(v: Option<&Jv>) -> Jv {
    match def(v) {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    }
}

/// `bookingRelayActor` (2943 C10): the device id a message speaks for.
pub fn actor(msg: Option<&Jv>) -> Jv {
    // `msg?.kind`: a primitive has no `kind`.
    let m = def(msg).filter(|m| !matches!(m, Jv::Null));
    let g = |k: &str| m.and_then(|m| def(m.get(k)));
    match kind(m).map(js::text).as_deref() {
        Some("sync") => str_or_empty(g("senderId")),
        Some("request_sync") => str_or_empty(g("requesterId")),
        Some("book_slot" | "cancel_slot") => str_or_empty(g("memberId")),
        Some("submit_request") => str_or_empty(g("request").filter(|r| !matches!(r, Jv::Null)).and_then(|r| def(r.get("requestedBy")))),
        _ => Jv::s(""),
    }
}

/// `bookingRelayFromPeer` (3005q): the message speaks for the line's peer.
pub fn from_peer(msg: Option<&Jv>, peer: Option<&Jv>) -> bool {
    let a = actor(msg);
    a.truthy() && truthy(peer) && same(Some(&a), peer)
}

/// `bookingPendingKey`: one outbox place per action (a newer one replaces it).
pub fn pending_key(msg: Option<&Jv>) -> R<Option<Jv>> {
    let g = |k: &str| get(msg, k);
    let parts: Vec<Option<&Jv>> = match kind(msg).map(js::text).as_deref() {
        Some("sync") => vec![g("spaceId")?, g("senderId")?],
        Some("book_slot") | Some("cancel_slot") => vec![g("templateId")?, g("slotId")?],
        Some("submit_request") => vec![get(g("request")?, "id")?],
        Some("request_sync") => vec![g("spaceId")?],
        // The switch has no default: `undefined`.
        _ => {
            get(msg, "kind")?;
            return Ok(None);
        }
    };
    let mut out = kind(msg).unwrap().to_vec();
    for p in parts {
        out.push(u16::from(b':'));
        out.extend(to_str(p));
    }
    Ok(Some(Jv::Str(out)))
}

// ── the questions and actions ──────────────────────────────────────────────

pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "templates" => Some(templates(cx)),
        "requests" => Some(requests(cx)),
        "template" => template(cx, g("id"))?,
        "bySpace" => Some(Jv::Arr(by_space(cx, g("spaceId"))?)),
        "byTemplate" => Some(Jv::Arr(by_member(&requests(cx), "templateId", g("templateId"), "filter")?)),
        "slots" => Some(Jv::Arr(slots(g("windowStart"), g("windowEnd"), g("durationMin"), g("breakMin"))?)),
        "memberSlots" => Some(Jv::Arr(member_slots(g("slots"))?)),
        "memberView" => Some(member_view(g("tmpl"), g("memberId"))?),
        "distribute" => Some(Jv::Arr(distribute(cx, g("spaceId"), g("moderatorId"), g("memberIds"))?)),
        "answerSync" => Some(answer_sync(cx, g("spaceId"), g("requesterId"), g("myId"))?.unwrap_or(Jv::Null)),
        "actor" => Some(actor(g("msg"))),
        "fromPeer" => Some(Jv::Bool(from_peer(g("msg"), g("peerId")))),
        "pendingKey" => pending_key(g("msg"))?,
        "pendingRest" => Some(super::relay_queue::rest(a)?),
        "pendingDrop" => Some(super::relay_queue::drop(a)?),
        "counterSlot" => Some(super::booking_flow::counter_slot(g("request"))?),
        "deviceMembers" => Some(super::booking_flow::device_members(g("members"))?),
        "memberSigs" => Some(super::booking_flow::member_sigs(g("members"))),
        "changed" => Some(super::booking_flow::changed(g("before"), g("now"), g("myId"))),
        "emptyView" => Some(super::booking_flow::empty_view(g("spaceId"), g("moderatorId"))),
        "forViewers" => Some(super::booking_flow::for_viewers(a)?),
        "relayTo" => Some(Jv::Bool(super::booking_flow::relay_to(g("target")))),
        "renamed" => Some(super::booking_devices::renamed(g("value"), g("ids"))),
        "relayPlan" => Some(super::booking_flow::relay_plan(a)?),
        other => return Err(unknown(other)),
    })
}

pub fn act(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "saveTemplates" => {
            save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &js::or_undef(g("templates").cloned()));
            None
        }
        "saveRequests" => {
            save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &js::or_undef(g("requests").cloned()));
            None
        }
        "addTemplate" => Some(add_template(cx, g("tmpl"), g("id"), g("slots"))?),
        "updateTemplate" => {
            update_template(cx, g("id"), g("patch"))?;
            None
        }
        "removeTemplate" => {
            remove_template(cx, g("id"))?;
            None
        }
        "updateSlot" => {
            update_slot(cx, g("templateId"), g("slotId"), g("status"), g("bookedBy"))?;
            None
        }
        "addRequest" => Some(add_request(cx, g("req"), g("id"))?),
        "updateRequest" => {
            update_request(cx, g("id"), g("status"), g("counterSlotId"))?;
            None
        }
        "purge" => Some(Jv::Num(purge(cx, g("retentionDays"), g("today"))?)),
        "book" => Some(apply(cx, true, g("templateId"), g("slotId"), g("memberId"), None)?),
        "cancel" => Some(apply(cx, false, g("templateId"), g("slotId"), g("memberId"), None)?),
        "upsertRequest" => Some(Jv::Bool(upsert_request(cx, g("request"))?)),
        "incoming" => {
            incoming(cx, g("spaceId"), g("senderId"), g("templates"), g("requests"), g("myId"), g("at"), truthy(g("partial")))?;
            None
        }
        "relay" => Some(relay(cx, g("msg"), g("myId"))?),
        "stampOwn" => Some(super::booking_devices::stamp_own(cx, g("device"))?),
        "onePerson" => Some(Jv::Bool(super::booking_devices::one_person(cx, g("spaceId"), g("ids"))?)),
        "mergeOwn" => Some(super::booking_devices::merge_own(cx, g("item"))?),
        "settleCounter" => Some(Jv::Bool(super::booking_flow::settle_counter(cx, g("templateId"), g("slotId"), g("memberId"))?)),
        "cancelRequestOfSlot" => Some(Jv::Bool(super::booking_flow::cancel_request_of_slot(cx, g("templateId"), g("slotId"), g("memberId"))?)),
        other => return Err(unknown(other)),
    })
}
