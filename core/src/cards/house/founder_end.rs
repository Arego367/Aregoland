//! The founder and the anchor of a house (card 6 6.141 part 4a, 4011a): what
//! the founder chose for the day the founder account is gone
//! (`space-founder-gone.ts`), the server's word that a house stands without
//! its founder (`space-founder-gone-status.ts`,
//! `aregoland_space_founder_gone`), why the founder anchor at the server
//! failed (`space-anchor-failure.ts`, `aregoland_space_anchor_failed`) and the
//! founder's second device, which is neither a second founder nor a member
//! (`space-founder-sibling.ts`, 3278e).
//!
//! Both stores are strictly this device's: the founder-gone state comes from
//! the server (its broadcast and `GET /spaces/:id/subscription`), the date is
//! the server's and never reckoned here (P16); the anchor failure is the
//! retry's state. Both read the way `readLocal` reads — a write refused on a
//! full device waits on the shelf, and the note it carries does not vanish
//! because something did not go through.
//!
//! What stays on the web: the change events (`aregoland-space-founder-gone`,
//! `aregoland-space-anchor-failed`) and their subscription, the grace days
//! (`FOUNDER_GONE_GRACE_DAYS`, the server's), and the recheck of a sibling's
//! anchor (`space-anchor-recheck.ts`: the network and the device roles). The
//! device-list proof behind a pinned founder is checked by
//! [`super::member_devices`] with its questions (`fullChain`, `deviceCert`,
//! `retiredKey`).

use super::js;
use super::roles::{Run, S};
use super::sync::ask::Ask;
use super::sync::members::{opt, same, truthy};
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::{keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 11] = [
    "normalizeFounderGoneAction", "founderGoneFor", "allFounderGone", "markFounderGone", "clearFounderGone",
    "loadSpaceAnchorFailure", "loadSpaceAnchorFailures", "noteSpaceAnchorFailure", "clearSpaceAnchorFailure",
    "founderBehindPinnedSibling", "dropFounderSiblingEntries",
];
/// The writers: their answer says whether the store changed (the web fires its event then).
pub const WRITERS: [&str; 4] = ["markFounderGone", "clearFounderGone", "noteSpaceAnchorFailure", "clearSpaceAnchorFailure"];

/// `DEFAULT_FOUNDER_GONE_ACTION`: an unknown value falls on it.
const DEFAULT_FOUNDER_GONE_ACTION: &str = "transfer";

/// `read()`: the stored object, or `{}` (nothing, no JSON, an array, a primitive).
fn pot(r: &Run, key: &LocalKey) -> Jv {
    let raw = pjs::read(r.cx, key).unwrap_or_default();
    if raw.is_empty() {
        return Jv::Obj(JsObject::new());
    }
    match pjs::parse_stored(&raw) {
        Some(v @ Jv::Obj(_)) => v,
        _ => Jv::Obj(JsObject::new()),
    }
}

/// `write(alle)`, only in the round that keeps its records.
fn keep(r: &Run, key: &LocalKey, all: &Jv) {
    if r.write && !r.ask.needs() {
        pjs::write(r.cx, key, &all.text());
    }
}

/// `alle[id]` on the stored object: an own member — or, for `__proto__`
/// that is no own member, `Object.prototype` itself (an empty object as JSON
/// shows it). The other names of the prototype are functions, which JSON
/// does not show (`None`).
fn member(all: &Jv, id: &str) -> Option<Jv> {
    match all {
        Jv::Obj(o) => match o.get(id) {
            Some(v) => Some(v.clone()),
            None if id == "__proto__" => Some(Jv::Obj(JsObject::new())),
            None => None,
        },
        _ => None,
    }
}

/// `!(id in alle)` → nothing to clear; else `delete alle[id]` and the write.
fn clear(r: &Run, key: &LocalKey, id: Option<&Jv>) -> S<bool> {
    if !truthy(id) {
        return Ok(false);
    }
    let id = pjs::key_of(id);
    let mut all = pot(r, key);
    if !pjs::has_in(&all, &id)? {
        return Ok(false);
    }
    js::delete(&mut all, &id)?;
    keep(r, key, &all);
    Ok(true)
}

// ── the founder's choice and the founder-gone state ────────────────────────

/// `normalizeFounderGoneAction(value)`.
fn gone_action(value: Option<&Jv>) -> Jv {
    js::s(if pjs::is_text(value, "dissolve") { "dissolve" } else { DEFAULT_FOUNDER_GONE_ACTION })
}

/// `founderGoneFor(id)`: `read()[id] ?? null` — `None` (`undefined` as JSON
/// shows it) for a name of the prototype that is a function.
fn gone_for(r: &Run, id: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(id) {
        return Ok(Some(Jv::Null));
    }
    let (all, key) = (pot(r, &keys::AREGOLAND_SPACE_FOUNDER_GONE), pjs::key_of(id));
    Ok(match member(&all, &key) {
        Some(v) => Some(js::or(Some(&v), Jv::Null)),
        None if pjs::has_in(&all, &key)? => None,
        None => Some(Jv::Null),
    })
}

/// `markFounderGone(id, at, ends)`: the same state again writes nothing.
fn mark_gone(r: &Run, id: Option<&Jv>, at: Option<&Jv>, ends: Option<&Jv>) -> S<bool> {
    if !truthy(id) || !truthy(at) {
        return Ok(false);
    }
    let (key, at) = (pjs::key_of(id), at.unwrap());
    let ends = js::or(ends, Jv::Null);
    let mut all = pot(r, &keys::AREGOLAND_SPACE_FOUNDER_GONE);
    let before = member(&all, &key);
    if before.as_ref().is_some_and(Jv::truthy)
        && same(opt(before.as_ref(), "founderGoneAt")?.as_ref(), Some(at))
        && same(Some(&js::or(opt(before.as_ref(), "graceEndsAt")?.as_ref(), Jv::Null)), Some(&ends))
    {
        return Ok(false);
    }
    let mut o = Jv::obj();
    o.set("founderGoneAt", at.clone());
    o.set("graceEndsAt", ends);
    js::assign(&mut all, &key, Jv::Obj(o))?;
    keep(r, &keys::AREGOLAND_SPACE_FOUNDER_GONE, &all);
    Ok(true)
}

// ── the anchor failures ────────────────────────────────────────────────────

/// `typeof v.reason === "string"` on a stored entry (any value: a primitive has no member).
fn has_reason(e: Option<&Jv>) -> S<bool> {
    Ok(matches!(opt(e, "reason")?, Some(Jv::Str(_))))
}

/// `loadSpaceAnchorFailure(id)`.
fn failure(r: &Run, id: Option<&Jv>) -> S<Jv> {
    if !truthy(id) {
        return Ok(Jv::Null);
    }
    let e = member(&pot(r, &keys::AREGOLAND_SPACE_ANCHOR_FAILED), &pjs::key_of(id));
    Ok(if e.as_ref().is_some_and(Jv::truthy) && has_reason(e.as_ref())? { e.unwrap() } else { Jv::Null })
}

/// `loadSpaceAnchorFailures()`: the open ones, oldest first —
/// `String(a.firstAt).localeCompare(String(b.firstAt))`, a stable sort.
fn failures(r: &mut Run) -> S<Jv> {
    let all = pot(r, &keys::AREGOLAND_SPACE_ANCHOR_FAILED);
    let Jv::Obj(o) = &all else { return Ok(Jv::Arr(Vec::new())) };
    let mut open: Vec<(U16, Jv)> = Vec::new();
    for (_, e) in o.iter() {
        if e.truthy() && has_reason(Some(e))? && matches!(opt(Some(e), "spaceId")?, Some(Jv::Str(_))) {
            open.push((js::string_of(opt(Some(e), "firstAt")?.as_ref()), e.clone()));
        }
    }
    let texts: Vec<U16> = open.iter().map(|(t, _)| t.clone()).collect();
    let ranks = r.ask.collation(&texts);
    open.sort_by(|a, b| Ask::compare(ranks.as_ref(), &a.0, &b.0).cmp(&0));
    Ok(Jv::Arr(open.into_iter().map(|(_, e)| e).collect()))
}

/// `noteSpaceAnchorFailure(id, name, reason, status, code)`: the first time
/// stays, the reason is the newest, the attempts count on.
fn note_failure(r: &Run, id: Option<&Jv>, name: Option<&Jv>, reason: Option<Jv>, status: Option<&Jv>, code: Option<&Jv>) -> S<bool> {
    if !truthy(id) {
        return Ok(false);
    }
    let key = pjs::key_of(id);
    let mut all = pot(r, &keys::AREGOLAND_SPACE_ANCHOR_FAILED);
    let now = Jv::Str(u16s(&crate::transport::sync::json::iso(r.at as i64)));
    let before = member(&all, &key);
    let b = before.as_ref();
    let mut o = Jv::obj();
    o.set("spaceId", id.unwrap().clone());
    if truthy(name) {
        o.set("spaceName", name.unwrap().clone());
    } else if let Some(n) = opt(b, "spaceName")?.filter(Jv::truthy) {
        o.set("spaceName", n);
    }
    // `reason` is a member even when `undefined` — `JSON.stringify` leaves it out.
    if let Some(v) = reason {
        o.set("reason", v);
    }
    if let Some(v @ Jv::Num(_)) = status {
        o.set("status", v.clone());
    }
    if truthy(code) {
        o.set("code", code.unwrap().clone());
    }
    o.set("firstAt", js::or(opt(b, "firstAt")?.as_ref(), now.clone()));
    o.set("lastAt", now);
    o.set("attempts", pjs::plus(&js::or(opt(b, "attempts")?.as_ref(), Jv::Num(0.0)), Some(&Jv::Num(1.0))));
    js::assign(&mut all, &key, Jv::Obj(o))?;
    keep(r, &keys::AREGOLAND_SPACE_ANCHOR_FAILED, &all);
    Ok(true)
}

// ── the founder's sibling device (3278e) ───────────────────────────────────

/// `founderBehindPinnedSibling(input)`: the founder device behind the device
/// this copy pinned — when its verified device list names the pinned device.
fn behind(r: &mut Run, space: Option<&Jv>, pinned: Option<&Jv>, founder: Option<&Jv>, incoming: Option<&Jv>, now: Option<&Jv>) -> S<Jv> {
    let Some(pinned) = pinned.filter(|p| p.truthy()) else { return Ok(Jv::Null) };
    let Some(founder) = founder.filter(|f| matches!(f, Jv::Str(s) if !s.is_empty()) && !f.strict_eq(pinned)) else { return Ok(Jv::Null) };
    let Some(Jv::Arr(list)) = incoming else { return Ok(Jv::Null) };
    let entry = list.iter().find(|m| opt(Some(m), "deviceId").ok().flatten().is_some_and(|d| d.strict_eq(founder)));
    let proof = match entry {
        Some(e) => opt(Some(e), "memberDevices")?,
        None => None,
    };
    let Some(proof) = proof.filter(Jv::truthy) else { return Ok(Jv::Null) };
    let Some(Jv::Arr(devices)) = opt(Some(&proof), "devices")? else { return Ok(Jv::Null) };
    if !devices.iter().any(|d| opt(Some(d), "deviceId").ok().flatten().is_some_and(|x| x.strict_eq(pinned))) {
        return Ok(Jv::Null);
    }
    let now = match now {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    };
    Ok(if super::member_devices::verify(r, space, Some(founder), Some(&proof), now, None)? { founder.clone() } else { Jv::Null })
}

/// `dropFounderSiblingEntries(members, founderId)`: the indices of the
/// members kept, `None` (`null`) = the same list (the adapter keeps its objects).
fn drop_siblings(members: Option<&Jv>, founder: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(founder) {
        return Ok(None);
    }
    let founder = founder.unwrap();
    // `members.find(…)` / `.filter(…)`: no array has neither.
    let list = match members {
        Some(Jv::Arr(a)) => a,
        _ => return Err(type_err().into()),
    };
    let mut entry = None;
    for m in list {
        // `m.deviceId`: a `null` member throws.
        if pjs::prop(Some(m), "deviceId")?.is_some_and(|d| d.strict_eq(founder)) {
            entry = Some(m);
            break;
        }
    }
    let devices = match entry {
        Some(e) => opt(opt(Some(e), "memberDevices")?.as_ref(), "devices")?,
        None => None,
    };
    let devices: Vec<Jv> = match devices {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a,
        // `.map` of anything but an array.
        Some(_) => return Err(type_err().into()),
    };
    let siblings: Vec<Jv> = devices.iter().filter_map(|d| opt(Some(d), "deviceId").ok().flatten()).filter(|id| id.truthy() && !id.strict_eq(founder)).collect();
    if siblings.is_empty() {
        return Ok(None);
    }
    let mut kept = Vec::new();
    for (i, m) in list.iter().enumerate() {
        let id = pjs::prop(Some(m), "deviceId")?;
        if !id.is_some_and(|d| siblings.iter().any(|s| s.strict_eq(d))) {
            kept.push(Jv::Num(i as f64));
        }
    }
    Ok(Some(Jv::Arr(kept)))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "normalizeFounderGoneAction" => gone_action(a("value")?.as_ref()),
        "founderGoneFor" => return gone_for(r, a("spaceId")?.as_ref()),
        "allFounderGone" => pot(r, &keys::AREGOLAND_SPACE_FOUNDER_GONE),
        "markFounderGone" => {
            let (id, at, ends) = (a("spaceId")?, a("founderGoneAt")?, a("graceEndsAt")?);
            Jv::Bool(mark_gone(r, id.as_ref(), at.as_ref(), ends.as_ref())?)
        }
        "clearFounderGone" => Jv::Bool(clear(r, &keys::AREGOLAND_SPACE_FOUNDER_GONE, a("spaceId")?.as_ref())?),
        "loadSpaceAnchorFailure" => failure(r, a("spaceId")?.as_ref())?,
        "loadSpaceAnchorFailures" => failures(r)?,
        "noteSpaceAnchorFailure" => {
            let (id, name, reason, status, code) = (a("spaceId")?, a("spaceName")?, a("reason")?, a("status")?, a("code")?);
            Jv::Bool(note_failure(r, id.as_ref(), name.as_ref(), reason, status.as_ref(), code.as_ref())?)
        }
        "clearSpaceAnchorFailure" => Jv::Bool(clear(r, &keys::AREGOLAND_SPACE_ANCHOR_FAILED, a("spaceId")?.as_ref())?),
        "founderBehindPinnedSibling" => {
            let (s, p, f, inc, now) = (a("spaceId")?, a("pinnedFounderId")?, a("incomingFounderId")?, a("incomingMembers")?, a("now")?);
            behind(r, s.as_ref(), p.as_ref(), f.as_ref(), inc.as_ref(), now.as_ref())?
        }
        "dropFounderSiblingEntries" => {
            let (list, f) = (a("members")?, a("founderId")?);
            drop_siblings(list.as_ref(), f.as_ref())?.unwrap_or(Jv::Null)
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_choice_falls_on_transfer() {
        assert!(gone_action(Some(&js::s("dissolve"))).is_str("dissolve"));
        assert!(gone_action(Some(&js::s("Dissolve"))).is_str("transfer"));
        assert!(gone_action(None).is_str("transfer"));
    }

    #[test]
    fn a_prototype_name_reads_as_js_does() {
        let all = Jv::Obj(JsObject::new());
        assert_eq!(member(&all, "__proto__").map(|v| v.text()), Some("{}".into()));
        assert!(member(&all, "toString").is_none());
    }
}
