//! A circle group's move book and its refused moves (4012g, card 6 6.141
//! part 5g, for card 11.36) — `group-move-log.ts` and `group-move-refused.ts`.
//!
//! THE MOVE BOOK (`aregoland_group_moves`) is `{from: {to, startedAt,
//! doneAt?, announcedAt?}}`. The intent stands in it BEFORE the first write of
//! a move, and an entry already there keeps its target — a second attempt
//! would otherwise split the half-moved state over two ids. Done and
//! announced are two stages: a move done here but not yet announced is owed
//! to the members. An entry whose target is no text, empty or itself counts
//! as none (it would send a group nowhere); a stamp that is no finite number
//! reads as unset — once too often announced is harmless, once too few is the
//! split state.
//!
//! THE REFUSED MOVES (`aregoland_group_move_refused`) are `{held: {announced,
//! at}}` — what THIS device could not confirm; the newest refusal for a held
//! group wins, a note is cleared by the held group or by the announced one,
//! and the circle shows one of five sentences ([`line`]): a name claim only
//! where both names are present and equal, never on an unknown equality.
//!
//! Both books read the store as it really is (`localStorage.getItem`, past
//! the shelf) and treat an id the way the web's plain objects did — an id
//! that names a member of `Object.prototype` reads as present. The refused
//! book's event stays on the web; a writer's answer says whether to fire.

use super::js;
use super::roles::{Run, S};
use super::sync::members::{dot, same, truthy};
use crate::cards::people::js as pjs;
use crate::doors::{keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 14] = [
    "beginGroupMove", "finishGroupMove", "finishGroupMoveAnnounce", "unannouncedGroupMoves", "groupMovedTo",
    "isMovedAwayGroupId", "openGroupMoves", "allGroupMoves",
    "noteRefusedGroupMove", "refusedGroupMoveFor", "clearRefusedGroupMove", "clearRefusedGroupMoveByAnnounced",
    "allRefusedGroupMoves", "refusedGroupMoveLine",
];
/// The writers: their last round is an action.
pub const WRITERS: [&str; 6] = [
    "beginGroupMove", "finishGroupMove", "finishGroupMoveAnnounce",
    "noteRefusedGroupMove", "clearRefusedGroupMove", "clearRefusedGroupMoveByAnnounced",
];

fn s(text: &str) -> Jv {
    Jv::Str(u16s(text))
}

/// `typeof v === "number" && Number.isFinite(v)`.
fn finite(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

/// The raw book: `null` when absent, empty or `"{}"` (the cheap exit).
fn raw(r: &Run, key: &LocalKey) -> Option<Jv> {
    let text = pjs::committed(r.cx, key)?;
    if text.is_empty() || text == "{}" {
        return None;
    }
    Some(Jv::parse(&text).unwrap_or(Jv::Null))
}

/// `JSON.stringify(map)` written (`writeLocal`) — only on the action round.
fn write(r: &Run, key: &LocalKey, map: &JsObject<Jv>) {
    if r.write && !r.ask.needs() {
        pjs::write(r.cx, key, &Jv::Obj(map.clone()).text());
    }
}

/// A plain object's `map[id]`: its own entry, a member of the prototype
/// (truthy, without fields), or nothing.
enum Hit {
    Own(Jv),
    Proto,
    None,
}

fn lookup(map: &JsObject<Jv>, id: &str) -> S<Hit> {
    if let Some(v) = map.get(id) {
        return Ok(Hit::Own(v.clone()));
    }
    Ok(if pjs::has_in(&Jv::Obj(JsObject::new()), id)? { Hit::Proto } else { Hit::None })
}

/// The key a text argument names, as the web's object index read it.
fn key_of(v: Option<&Jv>) -> String {
    pjs::key_of(v)
}

/// `out[k] = v` on a plain object: `__proto__` sets the prototype, not an entry.
fn assign(map: &mut JsObject<Jv>, k: &str, v: Jv) {
    if k != "__proto__" {
        map.set(k, v);
    }
}

// ── the move book ───────────────────────────────────────────────────────────

/// `readAll()` of the move book.
fn moves(r: &Run) -> S<JsObject<Jv>> {
    let mut out = JsObject::new();
    let Some(Jv::Obj(all)) = raw(r, &keys::AREGOLAND_GROUP_MOVES) else { return Ok(out) };
    for (from, rec) in all.iter() {
        if from.is_empty() || !truthy(Some(rec)) {
            continue;
        }
        let to = dot(Some(rec), "to")?;
        let Some(Jv::Str(t)) = &to else { continue };
        if t.is_empty() || *t == u16s(from) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("to", Jv::Str(t.clone()));
        o.set("startedAt", Jv::Num(finite(dot(Some(rec), "startedAt")?.as_ref()).unwrap_or(0.0)));
        if let Some(n) = finite(dot(Some(rec), "doneAt")?.as_ref()) {
            o.set("doneAt", Jv::Num(n));
        }
        if let Some(n) = finite(dot(Some(rec), "announcedAt")?.as_ref()) {
            o.set("announcedAt", Jv::Num(n));
        }
        assign(&mut out, from, Jv::Obj(o));
    }
    Ok(out)
}

/// `beginGroupMove(from, to)`: the target in force (the first attempt's).
fn begin(r: &Run, from: Option<&Jv>, to: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(from) || !truthy(to) || same(from, to) {
        return Ok(Some(s("")));
    }
    let mut all = moves(r)?;
    let k = key_of(from);
    match lookup(&all, &k)? {
        Hit::Own(rec) => return Ok(dot(Some(&rec), "to")?),
        Hit::Proto => return Ok(None),
        Hit::None => {}
    }
    let mut o = Jv::obj();
    if let Some(t) = to {
        o.set("to", t.clone());
    }
    o.set("startedAt", Jv::Num(r.at));
    assign(&mut all, &k, Jv::Obj(o));
    write(r, &keys::AREGOLAND_GROUP_MOVES, &all);
    Ok(to.cloned())
}

/// `finishGroupMove(from)` / `finishGroupMoveAnnounce(from)`: the stage stamped once.
fn stamp(r: &Run, from: Option<&Jv>, field: &str) -> S<Option<Jv>> {
    let mut all = moves(r)?;
    let k = key_of(from);
    let rec = match lookup(&all, &k)? {
        Hit::None => return Ok(None),
        Hit::Own(rec) => rec,
        Hit::Proto => Jv::Obj(JsObject::new()),
    };
    if truthy(dot(Some(&rec), field)?.as_ref()) {
        return Ok(None);
    }
    let mut next = rec.spread();
    next.set(field, Jv::Num(r.at));
    assign(&mut all, &k, Jv::Obj(next));
    write(r, &keys::AREGOLAND_GROUP_MOVES, &all);
    Ok(None)
}

fn pair(from: &str, rec: &Jv) -> S<Jv> {
    let mut o = Jv::obj();
    o.set("from", s(from));
    o.set("to", dot(Some(rec), "to")?.unwrap_or(Jv::Null));
    Ok(Jv::Obj(o))
}

/// `unannouncedGroupMoves()` / `openGroupMoves()` / `allGroupMoves()`.
fn listed(r: &Run, which: &str) -> S<Option<Jv>> {
    if which == "unannounced" && raw(r, &keys::AREGOLAND_GROUP_MOVES).is_none() {
        return Ok(Some(Jv::Arr(Vec::new())));
    }
    let mut out = Vec::new();
    for (from, rec) in moves(r)?.iter() {
        let done = truthy(dot(Some(rec), "doneAt")?.as_ref());
        let announced = truthy(dot(Some(rec), "announcedAt")?.as_ref());
        match which {
            "unannounced" if done && !announced => out.push(pair(from, rec)?),
            "open" if !done => out.push(pair(from, rec)?),
            "all" => {
                let mut o = Jv::obj();
                o.set("from", s(from));
                o.set("to", dot(Some(rec), "to")?.unwrap_or(Jv::Null));
                o.set("done", Jv::Bool(done));
                o.set("announced", Jv::Bool(announced));
                out.push(Jv::Obj(o));
            }
            _ => {}
        }
    }
    Ok(Some(Jv::Arr(out)))
}

/// `groupMovedTo(from)`: where it went, `""` when never.
fn moved_to(r: &Run, from: Option<&Jv>) -> S<Option<Jv>> {
    if raw(r, &keys::AREGOLAND_GROUP_MOVES).is_none() {
        return Ok(Some(s("")));
    }
    Ok(Some(match lookup(&moves(r)?, &key_of(from))? {
        Hit::Own(rec) => match dot(Some(&rec), "to")? {
            None | Some(Jv::Null) => s(""),
            Some(v) => v,
        },
        _ => s(""),
    }))
}

/// `isMovedAwayGroupId(id)`: moved or moving.
fn moved_away(r: &Run, id: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(id) || raw(r, &keys::AREGOLAND_GROUP_MOVES).is_none() {
        return Ok(Some(Jv::Bool(false)));
    }
    Ok(Some(Jv::Bool(!matches!(lookup(&moves(r)?, &key_of(id))?, Hit::None))))
}

// ── the refused moves ───────────────────────────────────────────────────────

/// `readAll()` of the refused moves.
fn refused(r: &Run) -> S<JsObject<Jv>> {
    let mut out = JsObject::new();
    let Some(Jv::Obj(all)) = raw(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED) else { return Ok(out) };
    for (held, rec) in all.iter() {
        if held.is_empty() || !truthy(Some(rec)) {
            continue;
        }
        let Some(Jv::Str(a)) = dot(Some(rec), "announced")? else { continue };
        if a.is_empty() || a == u16s(held) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("announced", Jv::Str(a));
        o.set("at", Jv::Num(finite(dot(Some(rec), "at")?.as_ref()).unwrap_or(0.0)));
        assign(&mut out, held, Jv::Obj(o));
    }
    Ok(out)
}

/// A refused-book writer's answer: `{ret: undefined, changed}` — the web fires on `changed`.
fn told(changed: bool) -> Option<Jv> {
    let mut o = Jv::obj();
    o.set("changed", Jv::Bool(changed));
    Some(Jv::Obj(o))
}

/// `noteRefusedGroupMove(held, announced)`: the newest refusal wins.
fn note(r: &Run, held: Option<&Jv>, announced: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(held) || !truthy(announced) || same(held, announced) {
        return Ok(told(false));
    }
    let mut all = refused(r)?;
    let k = key_of(held);
    if let Hit::Own(known) = lookup(&all, &k)? {
        if same(dot(Some(&known), "announced")?.as_ref(), announced) {
            return Ok(told(false));
        }
    }
    let mut o = Jv::obj();
    if let Some(a) = announced {
        o.set("announced", a.clone());
    }
    o.set("at", Jv::Num(r.at));
    assign(&mut all, &k, Jv::Obj(o));
    write(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED, &all);
    Ok(told(true))
}

/// `refusedGroupMoveFor(held)`.
fn refused_for(r: &Run, held: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(held) || raw(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED).is_none() {
        return Ok(Some(s("")));
    }
    Ok(Some(match lookup(&refused(r)?, &key_of(held))? {
        Hit::Own(rec) => match dot(Some(&rec), "announced")? {
            None | Some(Jv::Null) => s(""),
            Some(v) => v,
        },
        _ => s(""),
    }))
}

/// `clearRefusedGroupMove(held)`.
fn clear(r: &Run, held: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(held) || raw(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED).is_none() {
        return Ok(told(false));
    }
    let mut all = refused(r)?;
    let k = key_of(held);
    match lookup(&all, &k)? {
        Hit::None => return Ok(told(false)),
        Hit::Own(_) => {
            all.remove(&k);
        }
        // `delete all[k]` of a prototype name removes nothing — the book is written all the same.
        Hit::Proto => {}
    }
    write(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED, &all);
    Ok(told(true))
}

/// `clearRefusedGroupMoveByAnnounced(announced)`.
fn clear_by_announced(r: &Run, announced: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(announced) || raw(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED).is_none() {
        return Ok(told(false));
    }
    let mut all = refused(r)?;
    let hits: Vec<String> = all.iter().filter(|(_, rec)| same(js::opt(Some(rec), "announced").as_ref(), announced)).map(|(k, _)| k.to_string()).collect();
    if hits.is_empty() {
        return Ok(told(false));
    }
    for k in hits {
        all.remove(&k);
    }
    write(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED, &all);
    Ok(told(true))
}

/// `allRefusedGroupMoves()`.
fn refused_all(r: &Run) -> S<Option<Jv>> {
    if raw(r, &keys::AREGOLAND_GROUP_MOVE_REFUSED).is_none() {
        return Ok(Some(Jv::Arr(Vec::new())));
    }
    let mut out = Vec::new();
    for (held, rec) in refused(r)?.iter() {
        let mut o = Jv::obj();
        o.set("held", s(held));
        o.set("announced", dot(Some(rec), "announced")?.unwrap_or(Jv::Null));
        out.push(Jv::Obj(o));
    }
    Ok(Some(Jv::Arr(out)))
}

/// `refusedGroupMoveLine(args)`: which of the five sentences — the name claim
/// only where both names are present and equal.
pub(super) fn line(a: Option<&Jv>) -> S<Jv> {
    let own = dot(a, "ownName")?;
    let waiting = dot(a, "waitingInvitation")?;
    let announced = dot(a, "announcedGroup")?;
    let same_name = |other: Option<Jv>| -> bool { truthy(own.as_ref()) && truthy(other.as_ref()) && same(own.as_ref(), other.as_ref()) };
    Ok(s(if truthy(waiting.as_ref()) {
        if same_name(dot(waiting.as_ref(), "name")?) { "kreis.groupMoveUnverifiedHeldSameName" } else { "kreis.groupMoveUnverifiedHeld" }
    } else if truthy(announced.as_ref()) {
        if same_name(dot(announced.as_ref(), "name")?) { "kreis.groupMoveUnverifiedTwiceSameName" } else { "kreis.groupMoveUnverifiedTwice" }
    } else {
        "kreis.groupMoveUnverified"
    }))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    match op {
        "beginGroupMove" => {
            let (f, t) = (a("from")?, a("to")?);
            begin(r, f.as_ref(), t.as_ref())
        }
        "finishGroupMove" => stamp(r, a("from")?.as_ref(), "doneAt"),
        "finishGroupMoveAnnounce" => stamp(r, a("from")?.as_ref(), "announcedAt"),
        "unannouncedGroupMoves" => listed(r, "unannounced"),
        "openGroupMoves" => listed(r, "open"),
        "allGroupMoves" => listed(r, "all"),
        "groupMovedTo" => moved_to(r, a("from")?.as_ref()),
        "isMovedAwayGroupId" => moved_away(r, a("id")?.as_ref()),
        "noteRefusedGroupMove" => {
            let (h, an) = (a("held")?, a("announced")?);
            note(r, h.as_ref(), an.as_ref())
        }
        "refusedGroupMoveFor" => refused_for(r, a("held")?.as_ref()),
        "clearRefusedGroupMove" => clear(r, a("held")?.as_ref()),
        "clearRefusedGroupMoveByAnnounced" => clear_by_announced(r, a("announced")?.as_ref()),
        "allRefusedGroupMoves" => refused_all(r),
        "refusedGroupMoveLine" => Ok(Some(line(a("args")?.as_ref())?)),
        _ => Err(super::unknown("roles", op).into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unknown_equality_is_no_name_claim() {
        let args = |o: &str| Jv::parse(o).unwrap();
        assert_eq!(line(Some(&args(r#"{"waitingInvitation":{"name":""}}"#))).ok(), Some(s("kreis.groupMoveUnverifiedHeld")));
        assert_eq!(line(Some(&args(r#"{"ownName":"K","announcedGroup":{"name":"K"}}"#))).ok(), Some(s("kreis.groupMoveUnverifiedTwiceSameName")));
    }
}
