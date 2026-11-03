//! How this account comes into a house, and the child's own requests to its
//! guardians (`space-join-guardian.ts`; 1129a/b, 1346, 1515, 2158t, 2945ak,
//! 2956aq; 4012c, card 6 6.141 part 5c).
//!
//! THE GATE: `free` from FSK 12 (and for every adult); below, `guardian` with
//! a guardian who is CONFIRMED (1346: an unconfirmed one cannot say yes, the
//! server refuses his approval), else `blocked`. A house above the account's
//! level goes through the guardian at every age (2945ak). The bolt itself
//! stands at the server (`spaceJoinGuardianDenial`); this is the surface in
//! front of it (catalogue rule 3, S12).
//!
//! THE WALL at the house join (2956aq): an unverified account is walled —
//! unless it is a child whose way in is its guardian. The TILE is hidden only
//! for a `blocked` account that has no house at all (P5: nothing that is
//! there is taken away; an unreadable store counts as a house), the SEARCH
//! for a `blocked` one or when the guardian switched it off.
//!
//! What the rules read of other modules is asked of the web, one question at
//! a time and only where the rule needs it — `fsk()`, `guardians()`,
//! `confirmed()`, `child()`, `unverified()`.
//!
//! THE WISHES (`aregoland_child_space_join_wish`) are the child's open requests
//! to its guardians: the old bare id and the form with a clock both read (S15),
//! one per house; asking again resets the clock and lifts a withdrawal; a
//! withdrawn one stays as the receive anchor for a yes still on its way. Its
//! state at the tile: `waiting` for three days, then `unanswered` — an entry
//! without a clock or with one in the future at once (the error falls towards
//! the way out, never towards the trap). From 12 the wishes go, except those
//! for a house above the own level. A write a full device refused but kept on
//! the shelf counts as held; the event fires on every save.

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::members::{self as mb, dot, same, truthy};
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 15] = [
    "spaceJoinGate", "spaceJoinGateAboveLevel", "houseJoinWalled", "isSpacesTileHidden", "isSpaceSearchHidden", "spaceJoinBlockedKey",
    "pruneSpaceJoinWishesIfSelfDetermined", "loadSpaceJoinWishes", "addSpaceJoinWish", "restoreSpaceJoinWish", "removeSpaceJoinWish",
    "withdrawSpaceJoinWish", "hasSpaceJoinWish", "hasAboveLevelSpaceJoinWish", "spaceJoinWishState",
];
/// The writers: their last round is an action.
pub const WRITERS: [&str; 5] = [
    "pruneSpaceJoinWishesIfSelfDetermined", "addSpaceJoinWish", "restoreSpaceJoinWish", "removeSpaceJoinWish", "withdrawSpaceJoinWish",
];

/// `SELF_DETERMINATION_FSK`.
pub const SELF_DETERMINATION_FSK: f64 = 12.0;
/// `SPACE_JOIN_WISH_UNANSWERED_MS`: three days.
pub const SPACE_JOIN_WISH_UNANSWERED_MS: f64 = 3.0 * 24.0 * 60.0 * 60.0 * 1000.0;

// ── the facts of other modules ─────────────────────────────────────────────

/// One fact, asked of the web when the rule reaches it (the run waits for it).
fn fact(r: &mut Run, f: &str) -> S<Jv> {
    let v = r.ask.rule(f, vec![]).ok_or(Stop::Wait)?;
    Ok(Jv::parse(&v.to_string()).unwrap_or(Jv::Null))
}

fn gate(r: &mut Run) -> S<&'static str> {
    if pjs::number(Some(&fact(r, "fsk")?)) >= SELF_DETERMINATION_FSK {
        return Ok("free");
    }
    above(r)
}

/// `getVerwalter().length > 0`.
fn has_guardians(r: &mut Run) -> S<bool> {
    let g = fact(r, "guardians")?;
    Ok(pjs::number(dot(Some(&g), "length")?.as_ref()) > 0.0)
}

fn above(r: &mut Run) -> S<&'static str> {
    Ok(if has_guardians(r)? && fact(r, "confirmed")?.truthy() { "guardian" } else { "blocked" })
}

fn walled(r: &mut Run) -> S<bool> {
    if !fact(r, "unverified")?.truthy() {
        return Ok(false);
    }
    Ok(!(fact(r, "child")?.truthy() && above(r)? == "guardian"))
}

/// `hasAnySpace()`: past the shelf (`localStorage.getItem`); an unreadable store counts as a house.
fn has_any_space(r: &Run) -> bool {
    let Some(raw) = pjs::committed(r.cx, &keys::AREGOLAND_SPACES).filter(|t| !t.is_empty()) else { return false };
    match pjs::parse_stored(&raw) {
        None => true,
        Some(Jv::Arr(a)) => !a.is_empty(),
        Some(_) => false,
    }
}

// ── the wishes ─────────────────────────────────────────────────────────────

/// `parseWish(raw)`.
fn parse_wish(raw: &Jv) -> Option<Jv> {
    let mut o = Jv::obj();
    match raw {
        Jv::Str(s) if s.is_empty() => return None,
        Jv::Str(_) => {
            o.set("spaceId", raw.clone());
            o.set("askedAt", Jv::Null);
            return Some(Jv::Obj(o));
        }
        Jv::Obj(_) | Jv::Arr(_) => {}
        _ => return None,
    }
    let id = raw.get("spaceId").filter(|v| matches!(v, Jv::Str(s) if !s.is_empty()))?;
    o.set("spaceId", id.clone());
    o.set("askedAt", match raw.get("askedAt") {
        Some(Jv::Num(n)) if n.is_finite() => Jv::Num(*n),
        _ => Jv::Null,
    });
    if matches!(raw.get("withdrawn"), Some(Jv::Bool(true))) {
        o.set("withdrawn", Jv::Bool(true));
    }
    if matches!(raw.get("aboveLevel"), Some(Jv::Bool(true))) {
        o.set("aboveLevel", Jv::Bool(true));
    }
    Some(Jv::Obj(o))
}

/// `loadSpaceJoinWishes()`: through the door, one wish per house (the first).
fn load(r: &Run) -> Vec<Jv> {
    let Some(raw) = pjs::read(r.cx, &keys::AREGOLAND_CHILD_SPACE_JOIN_WISH).filter(|t| !t.is_empty()) else { return Vec::new() };
    let Some(Jv::Arr(items)) = pjs::parse_stored(&raw) else { return Vec::new() };
    let mut out: Vec<Jv> = Vec::new();
    for item in &items {
        if let Some(w) = parse_wish(item) {
            if !out.iter().any(|x| same(x.get("spaceId"), w.get("spaceId"))) {
                out.push(w);
            }
        }
    }
    out
}

/// `saveSpaceJoinWishes(list)`: `true` = the device holds it (stored, or kept
/// on the shelf where every read sees it); an empty list drops the key. The
/// event fires on every save — the answer says `fired`.
fn save(r: &Run, list: Vec<Jv>) -> bool {
    if !r.write || r.ask.needs() {
        return true;
    }
    let key = &keys::AREGOLAND_CHILD_SPACE_JOIN_WISH;
    if list.is_empty() {
        pjs::drop(r.cx, key);
        return true;
    }
    let text = Jv::Arr(list).text();
    pjs::write(r.cx, key, &text) || pjs::read(r.cx, key).as_deref() == Some(text.as_str())
}

/// `{ret, fired}`.
fn told(ret: Jv, fired: bool) -> Jv {
    let mut o = Jv::obj();
    o.set("ret", ret);
    o.set("fired", Jv::Bool(fired));
    Jv::Obj(o)
}

fn without(list: Vec<Jv>, space: Option<&Jv>) -> Vec<Jv> {
    list.into_iter().filter(|w| !same(w.get("spaceId"), space)).collect()
}

/// `addSpaceJoinWish(spaceId, opts)`: a second ask resets the clock and lifts a withdrawal.
fn add(r: &Run, space: Option<&Jv>, opts: Option<&Jv>) -> S<Jv> {
    if !truthy(space) {
        return Ok(told(Jv::Bool(false), false));
    }
    let mut list = without(load(r), space);
    let mut w = Jv::obj();
    w.set("spaceId", space.unwrap().clone());
    w.set("askedAt", Jv::Num(r.at));
    if truthy(mb::opt(opts, "aboveLevel")?.as_ref()) {
        w.set("aboveLevel", Jv::Bool(true));
    }
    list.push(Jv::Obj(w));
    Ok(told(Jv::Bool(save(r, list)), true))
}

/// `restoreSpaceJoinWish(spaceId, previous)`.
fn restore(r: &Run, space: Option<&Jv>, previous: Option<Jv>) -> Jv {
    let mut list = without(load(r), space);
    if let Some(p) = previous.filter(Jv::truthy) {
        list.push(p);
    }
    told(Jv::Bool(save(r, list)), true)
}

/// `removeSpaceJoinWish(spaceId)`: saves only when something went.
fn remove(r: &Run, space: Option<&Jv>) -> Jv {
    let list = load(r);
    let n = list.len();
    let next = without(list, space);
    if next.len() == n {
        return told(Jv::Null, false);
    }
    save(r, next);
    told(Jv::Null, true)
}

/// `withdrawSpaceJoinWish(spaceId)`: marked, never deleted — it is the receive anchor.
fn withdraw(r: &Run, space: Option<&Jv>) -> Jv {
    let list = load(r);
    let Some(wish) = list.iter().find(|w| same(w.get("spaceId"), space)) else { return told(Jv::Bool(true), false) };
    if wish.get("withdrawn").is_some_and(Jv::truthy) {
        return told(Jv::Bool(true), false);
    }
    let next = list
        .iter()
        .map(|w| {
            if same(w.get("spaceId"), space) {
                let mut o = w.spread();
                o.set("withdrawn", Jv::Bool(true));
                Jv::Obj(o)
            } else {
                w.clone()
            }
        })
        .collect();
    told(Jv::Bool(save(r, next)), true)
}

/// `pruneSpaceJoinWishesIfSelfDetermined()`: from 12 only the above-level wishes stay.
fn prune(r: &mut Run) -> S<Jv> {
    if gate(r)? != "free" {
        return Ok(told(Jv::Null, false));
    }
    let list = load(r);
    let n = list.len();
    let keep: Vec<Jv> = list.into_iter().filter(|w| w.get("aboveLevel").is_some_and(Jv::truthy)).collect();
    if keep.len() == n {
        return Ok(told(Jv::Null, false));
    }
    save(r, keep);
    Ok(told(Jv::Null, true))
}

/// `spaceJoinWishState(wishes, spaceId)` at the run's moment.
fn state(r: &Run, wishes: Option<&Jv>, space: Option<&Jv>) -> S<Jv> {
    let Some(Jv::Arr(list)) = wishes else { return Err(pjs::type_err().into()) };
    let mut wish = None;
    for w in list {
        // `w.spaceId`: a `null` entry throws.
        if same(dot(Some(w), "spaceId")?.as_ref(), space) {
            wish = Some(w);
            break;
        }
    }
    let Some(wish) = wish else { return Ok(js::s("none")) };
    if mb::opt(Some(wish), "withdrawn")?.is_some_and(|v| v.truthy()) {
        return Ok(js::s("none"));
    }
    let asked = mb::opt(Some(wish), "askedAt")?;
    if matches!(asked, Some(Jv::Null)) {
        return Ok(js::s("unanswered"));
    }
    let at = pjs::number(asked.as_ref());
    let now = r.at;
    if at > now {
        return Ok(js::s("unanswered"));
    }
    Ok(js::s(if now - at >= SPACE_JOIN_WISH_UNANSWERED_MS { "unanswered" } else { "waiting" }))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "spaceJoinGate" => js::s(gate(r)?),
        "spaceJoinGateAboveLevel" => js::s(above(r)?),
        "houseJoinWalled" => Jv::Bool(walled(r)?),
        "isSpacesTileHidden" => Jv::Bool(gate(r)? == "blocked" && !has_any_space(r)),
        "isSpaceSearchHidden" => {
            // `spaceSearchOff || …`: a truthy switch answers itself.
            let off = a("spaceSearchOff")?;
            match off.filter(Jv::truthy) {
                Some(v) => v,
                None => Jv::Bool(gate(r)? == "blocked"),
            }
        }
        "spaceJoinBlockedKey" => js::s(if has_guardians(r)? { "spaces.joinGuardianCannot" } else { "spaces.joinNoGuardian" }),
        "pruneSpaceJoinWishesIfSelfDetermined" => prune(r)?,
        "loadSpaceJoinWishes" => Jv::Arr(load(r)),
        "addSpaceJoinWish" => {
            let (s, o) = (a("spaceId")?, a("opts")?);
            add(r, s.as_ref(), o.as_ref())?
        }
        "restoreSpaceJoinWish" => {
            let (s, p) = (a("spaceId")?, a("previous")?);
            restore(r, s.as_ref(), p)
        }
        "removeSpaceJoinWish" => remove(r, a("spaceId")?.as_ref()),
        "withdrawSpaceJoinWish" => withdraw(r, a("spaceId")?.as_ref()),
        "hasSpaceJoinWish" => {
            let s = a("spaceId")?;
            Jv::Bool(load(r).iter().any(|w| same(w.get("spaceId"), s.as_ref())))
        }
        "hasAboveLevelSpaceJoinWish" => {
            let s = a("spaceId")?;
            Jv::Bool(load(r).iter().any(|w| same(w.get("spaceId"), s.as_ref()) && matches!(w.get("aboveLevel"), Some(Jv::Bool(true)))))
        }
        "spaceJoinWishState" => {
            let (w, s) = (a("wishes")?, a("spaceId")?);
            state(r, w.as_ref(), s.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_old_bare_id_reads_as_a_wish_without_a_clock() {
        assert_eq!(parse_wish(&js::s("h1")).unwrap().text(), r#"{"spaceId":"h1","askedAt":null}"#);
        assert!(parse_wish(&js::s("")).is_none());
        assert!(parse_wish(&Jv::Num(5.0)).is_none());
    }
}
