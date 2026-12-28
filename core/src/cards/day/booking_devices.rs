//! A booking template on every own device of its maker (7170, card 6 6.12).
//!
//! Until 7170 the full bookings and requests lay only on the device that made
//! the template: on the maker's second device nobody could edit, answer or
//! see who booked, and while the first one was off nobody answered. Now each
//! own device holds the whole copy (pot `house_booking`, one entry per
//! template with its slots and requests) and answers members by itself. Two
//! devices may answer at the same time, so an entry is merged piece by piece:
//!
//! * a **slot** by its count of changes (`rev`); on the same count a booking
//!   wins over a free slot and the earlier booking over the later one;
//! * the template's own data and each **request** by the newer stamp (`at`).
//!
//! Every device comes to the same result in whatever order entries arrive.
//! `mergeOwn` answers what the merge did: `taken` (this device learnt
//! something), `back` (the entry lacked something held here), `clash` (both
//! changed the same slot, so one member was told something else): with `back`
//! after `taken`, or with `clash`, the merged copy goes out again.
//!
//! A stamp is this device's time, but always later than every stamp held
//! here: a clock that runs behind never makes a later change the older one.
//!
//! `acts` on a slot: when each member last acted on it, by their own clock. A
//! member's action goes to every device of the maker; one that was off gets it
//! late and must not book again what was cancelled meanwhile.
//!
//! `onePerson` / `renamed`: a house knows a person by the member's id; what an
//! own device wrote under its own id is read as the member's.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{Jv, U16};
use crate::viewmodel::Context;

use super::bookings::{is, list, load, position, save};
use super::js::{def, get, or_undef, same, truthy, R};

fn num(v: Option<&Jv>, k: &str) -> f64 {
    match v.and_then(|v| v.get(k)) {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    }
}

fn put(v: &mut Jv, k: &str, x: Jv) {
    if let Jv::Obj(o) = v {
        o.set(k, x);
    }
}

fn arr(v: Option<&Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

fn newest(t: &Jv) -> f64 {
    let own = num(Some(t), "at").max(num(Some(t), "mergedAt"));
    arr(t.get("slots")).iter().fold(own, |m, s| m.max(num(Some(s), "at")))
}

/// Now, or one millisecond after the newest stamp held here.
pub fn stamp(cx: &Context) -> Jv {
    let mut high = 0.0_f64;
    for t in arr(Some(&load(cx, &keys::AREGOLAND_BOOKING_TEMPLATES))) {
        high = high.max(newest(t));
    }
    for r in arr(Some(&load(cx, &keys::AREGOLAND_BOOKING_REQUESTS))) {
        high = high.max(num(Some(r), "at"));
    }
    #[allow(clippy::cast_precision_loss)]
    let now = cx.clock.now() as f64;
    Jv::Num(now.max(high + 1.0))
}

/// A slot was changed here.
pub fn stamp_slot(slot: &mut Jv, at: Jv) -> R<()> {
    let rev = num(Some(slot), "rev") + 1.0;
    put(slot, "rev", Jv::Num(rev));
    put(slot, "at", at);
    Ok(())
}

/// Whether the slot has seen this action of the member, or a later one.
pub fn seen(slot: &Jv, member: Option<&Jv>, sent: Option<&Jv>) -> R<bool> {
    let (Some(Jv::Str(who)), Some(Jv::Num(sent))) = (def(member), def(sent)) else { return Ok(false) };
    let last = slot.get("acts").and_then(|a| a.get(&crate::jsv::jv::lossy(who)));
    Ok(matches!(last, Some(Jv::Num(n)) if n >= sent))
}

pub fn note_seen(slot: &mut Jv, member: Option<&Jv>, sent: Option<&Jv>) -> R<()> {
    let (Some(Jv::Str(who)), Some(sent @ Jv::Num(_))) = (def(member), def(sent)) else { return Ok(()) };
    let mut acts = slot.get("acts").map(Jv::spread).unwrap_or_default();
    acts.set(&crate::jsv::jv::lossy(who), sent.clone());
    put(slot, "acts", Jv::Obj(acts));
    Ok(())
}

/// The same text for the same content, whatever the order of its members.
fn plain(v: &Jv) -> String {
    match v {
        Jv::Obj(o) => {
            let mut parts: Vec<(String, String)> =
                o.iter().filter(|(_, x)| def(Some(*x)).is_some()).map(|(k, x)| (Jv::s(&k.to_string()).text(), plain(x))).collect();
            parts.sort();
            format!("{{{}}}", parts.into_iter().map(|(k, x)| format!("{k}:{x}")).collect::<Vec<_>>().join(","))
        }
        Jv::Arr(a) => format!("[{}]", a.iter().map(plain).collect::<Vec<_>>().join(",")),
        _ => v.text(),
    }
}

fn head(t: &Jv) -> Jv {
    let mut o = t.spread();
    for k in ["slots", "mergedAt", "viewAt"] {
        o.remove(k);
    }
    Jv::Obj(o)
}

#[derive(Default)]
struct Outcome {
    taken: bool,
    back: bool,
    clash: bool,
}

/// The later one by `at`, the same everywhere on a tie.
fn later(have: &Jv, came: &Jv, o: &mut Outcome) -> bool {
    let (a, b) = (plain(have), plain(came));
    if a == b {
        return false;
    }
    let (x, y) = (num(Some(have), "at"), num(Some(came), "at"));
    let take = y > x || (y == x && b > a);
    if take { o.taken = true } else { o.back = true }
    take
}

fn booked(s: &Jv) -> bool {
    s.get("status").is_some_and(|x| x.is_str("booked"))
}

fn text(s: &Jv, k: &str) -> U16 {
    s.get(k).and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default()
}

/// Does the slot that came win over the one held?
fn slot_wins(have: &Jv, came: &Jv) -> bool {
    let (a, b) = (num(Some(have), "rev"), num(Some(came), "rev"));
    if a != b {
        return b > a;
    }
    if booked(have) != booked(came) {
        return booked(came);
    }
    let key = |s: &Jv| (text(s, "bookedAt"), text(s, "bookedBy"), plain(s));
    key(came) < key(have)
}

fn merge_slot(have: &Jv, came: &Jv, o: &mut Outcome) -> Jv {
    let bare = |s: &Jv| {
        let mut x = s.spread();
        x.remove("acts");
        Jv::Obj(x)
    };
    let (a, b) = (bare(have), bare(came));
    let differ = plain(&a) != plain(&b);
    let take = differ && slot_wins(&a, &b);
    if differ {
        if take { o.taken = true } else { o.back = true }
        if num(Some(&a), "rev") == num(Some(&b), "rev") && (booked(&a) != booked(&b) || text(&a, "bookedBy") != text(&b, "bookedBy")) {
            o.clash = true;
        }
    }
    let mut out = if take { b } else { a };
    let mut acts = have.get("acts").map(Jv::spread).unwrap_or_default();
    if let Some(theirs) = came.get("acts") {
        for (k, v) in theirs.spread().iter() {
            let (Jv::Num(n), before) = (v, acts.get(k)) else { continue };
            if !matches!(before, Some(Jv::Num(m)) if m >= n) {
                acts.set(k, v.clone());
            }
        }
    }
    let acts = Jv::Obj(acts);
    let empty = Jv::Obj(JsObject::new());
    o.taken |= plain(have.get("acts").unwrap_or(&empty)) != plain(&acts);
    o.back |= plain(came.get("acts").unwrap_or(&empty)) != plain(&acts);
    if plain(&acts) != "{}" {
        put(&mut out, "acts", acts);
    }
    out
}

/// One entry of another own device (`{id, template, requests}`) into the copy
/// held here.
pub fn merge_own(cx: &Context, item: Option<&Jv>) -> R<Jv> {
    let came = get(item, "template")?.cloned().unwrap_or(Jv::Null);
    let id = or_undef(get(item, "id")?.cloned());
    let mut o = Outcome::default();
    if came.is_obj() && truthy(came.get("at")) && is(&came, "id", Some(&id))? {
        let again = stamp(cx);
        let mut all = load(cx, &keys::AREGOLAND_BOOKING_TEMPLATES);
        let mut reqs = load(cx, &keys::AREGOLAND_BOOKING_REQUESTS);
        let at = position(list(&all, "find")?, |t| is(t, "id", Some(&id)))?;
        let held = at.and_then(|i| arr(Some(&all)).get(i)).filter(|t| truthy(t.get("at"))).cloned();
        list(&reqs, "filter")?;
        // A view of my own template (before 7170) and its requests give way.
        let mut mine: Vec<Jv> = Vec::new();
        let mut rest: Vec<Jv> = Vec::new();
        for r in arr(Some(&reqs)) {
            if is(r, "templateId", Some(&id))? { mine.push(r.clone()) } else { rest.push(r.clone()) }
        }
        let mut merged = match &held {
            None => {
                o.taken = true;
                mine.clear();
                came.clone()
            }
            Some(have) => {
                let (a, b) = (head(have), head(&came));
                let mut out = if later(&a, &b, &mut o) { b } else { a };
                let mut slots = Vec::new();
                for s in arr(have.get("slots")) {
                    match arr(came.get("slots")).iter().find(|x| same(x.get("id"), s.get("id"))) {
                        Some(x) => slots.push(merge_slot(s, x, &mut o)),
                        None => slots.push(s.clone()),
                    }
                }
                put(&mut out, "slots", Jv::Arr(slots));
                let seen = num(Some(have), "mergedAt").max(num(Some(&came), "mergedAt"));
                if seen > 0.0 {
                    o.taken |= seen > num(Some(have), "mergedAt");
                    put(&mut out, "mergedAt", Jv::Num(seen));
                }
                out
            }
        };
        let theirs = arr(get(item, "requests")?);
        for r in theirs.iter().filter(|r| same(r.get("templateId"), Some(&id))) {
            match mine.iter().position(|x| same(x.get("id"), r.get("id"))) {
                Some(i) => {
                    if later(&mine[i], r, &mut o) {
                        mine[i] = r.clone();
                    }
                }
                None => {
                    o.taken = true;
                    mine.push(r.clone());
                }
            }
        }
        o.back |= mine.iter().any(|x| !theirs.iter().any(|r| same(r.get("id"), x.get("id"))));
        if (o.taken && o.back) || o.clash {
            put(&mut merged, "mergedAt", again);
        }
        if o.taken || o.clash {
            if let Jv::Arr(a) = &mut all {
                match at {
                    Some(i) => a[i] = merged,
                    None => a.push(merged),
                }
            }
            rest.extend(mine);
            reqs = Jv::Arr(rest);
            save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &all);
            save(cx, &keys::AREGOLAND_BOOKING_REQUESTS, &reqs);
        }
    }
    let mut out = JsObject::new();
    out.set("taken", Jv::Bool(o.taken));
    out.set("again", Jv::Bool((o.taken && o.back) || o.clash));
    Ok(Jv::Obj(out))
}

/// Templates made on this device before 7170 become whole copies: their ids.
/// The stamp is the day they were made, so any later change is newer.
pub fn stamp_own(cx: &Context, device: Option<&Jv>) -> R<Jv> {
    let mut all = load(cx, &keys::AREGOLAND_BOOKING_TEMPLATES);
    let mut ids = Vec::new();
    if let Jv::Arr(a) = &mut all {
        for t in a.iter_mut() {
            if t.is_obj() && !truthy(t.get("at")) && truthy(device) && same(t.get("createdBy"), device) {
                let made = t.get("createdAt").and_then(Jv::as_str).and_then(crate::js::iso_form_ms).filter(|n| *n > 0.0).unwrap_or(1.0);
                put(t, "at", Jv::Num(made));
                ids.push(or_undef(t.get("id").cloned()));
            }
        }
    }
    if !ids.is_empty() {
        save(cx, &keys::AREGOLAND_BOOKING_TEMPLATES, &all);
    }
    Ok(Jv::Arr(ids))
}

const NAMES: &[&str] = &["createdBy", "bookedBy", "requestedBy", "senderId", "memberId", "requesterId"];

/// `value` with each device id (`ids`: `{device: member}`) read as its member.
pub fn renamed(value: Option<&Jv>, ids: Option<&Jv>) -> Jv {
    let member = |v: &Jv| -> Option<Jv> {
        let Jv::Str(s) = v else { return None };
        ids.and_then(|m| m.get(&crate::jsv::jv::lossy(s))).filter(|x| matches!(x, Jv::Str(_))).cloned()
    };
    fn walk(v: &Jv, member: &dyn Fn(&Jv) -> Option<Jv>) -> Jv {
        match v {
            Jv::Arr(a) => Jv::Arr(a.iter().map(|x| walk(x, member)).collect()),
            Jv::Obj(o) => {
                let mut out = JsObject::new();
                for (k, x) in o.iter() {
                    let key = k.to_string();
                    let y = if NAMES.contains(&key.as_str()) { member(x).unwrap_or_else(|| x.clone()) } else { walk(x, member) };
                    out.set(k, y);
                }
                Jv::Obj(out)
            }
            _ => v.clone(),
        }
    }
    or_undef(value.map(|v| walk(v, &member)))
}

/// The stored bookings of one Haus under the members' ids; `true` when
/// something was written.
pub fn one_person(cx: &Context, space: Option<&Jv>, ids: Option<&Jv>) -> R<bool> {
    let mut wrote = false;
    let mut here = Vec::new();
    for key in [&keys::AREGOLAND_BOOKING_TEMPLATES, &keys::AREGOLAND_BOOKING_REQUESTS] {
        let requests = std::ptr::eq(key, &keys::AREGOLAND_BOOKING_REQUESTS);
        let all = load(cx, key);
        let mut out = Vec::new();
        let mut changed = false;
        for x in list(&all, "map")? {
            let inside = if requests { here.iter().any(|t| same(Some(t), x.get("templateId"))) } else { is(x, "spaceId", space)? };
            if !inside {
                out.push(x.clone());
                continue;
            }
            if !requests {
                here.push(or_undef(x.get("id").cloned()));
            }
            let y = renamed(Some(x), ids);
            changed |= plain(&y) != plain(x);
            out.push(y);
        }
        if changed {
            save(cx, key, &Jv::Arr(out));
            wrote = true;
        }
    }
    Ok(wrote)
}
