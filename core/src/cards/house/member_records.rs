//! What a member says about itself in a house, and the records beside it
//! (4010e; card 6 6.141 part 3e) — the web's `space-member-al-id.ts`,
//! `space-roster-contact-al-id.ts`, `space-member-name.ts`,
//! `space-member-seen.ts`, `space-member-cleanup.ts`, `space-member-bundles.ts`,
//! `space-bundle-exchange.ts` and `space-al-id-grant.ts`:
//!
//! * the member's own AL-ID, its name (a profile's nickname, 3301) and „I was
//!   here" (`lastSeen`, 903) — each stamped on its own roster entry and told
//!   to the founder only, taken in from the authenticated sender only, the
//!   stamp capped against the future, never adding a member;
//! * the AL-ID of a contact from a roster, first hand only (2943);
//! * the founder's clean-up of members who are gone: who is listed, what a
//!   decision does, the founder (field and role) and this device untouchable;
//! * the pre-key bundles in the roster (1291, 3510bh) and on the meta line —
//!   the shapes, the own offer and frame, and which bundles count;
//! * the house's AL-H-ID the founder signs (6.15): the canonical string, the
//!   record, its check, whether it is current, what is shown, which one holds.
//!
//! The ops run inside the roles part (its questions and its signing steps).
//! What only the web knows is asked: `learn(id, offer)` — the one gate that
//! verifies a bundle against its expected device and stores it
//! (`learnPeerBundleOffer`: the signal store, `{ok, learned}`), in batches,
//! one per device at a time; `contacts` (the contact list as JSON text), `accept(incoming, known)`
//! (`acceptSharedAlId` with `fresher: false`) and `update(deviceId, alId)`
//! (`updateContactAlId`), steps in the web code's order; card 2's checks
//! (`chain`, `retired`) and the signing steps (`signer`, `sibling`, `cert`,
//! `sign`). What the adapter reads of this device comes as arguments (`me`,
//! `alId`, `profile`, `name`). The network stays on the web: a writing op
//! answers `{ret, changed, …}`; a stamping op names the message to send and
//! the roll-back the adapter asks for when the send fails.

use super::js;
use super::roles::{self, nonempty, tpl, Run, Stop, S};
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{dot, elements, has_device, opt, same, truthy};
use super::sync::payload::MAX_DEVICE_BUNDLES;
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::keys;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::jsv::wire::Members;
use serde_json::Value;

pub const OPS: [&str; 33] = [
    "isSpaceMemberAlIdMessage", "publishSpaceAlId", "rollBackAlId", "applyIncomingMemberAlId",
    "adoptRosterAlIdsIntoContacts", "adoptStoredRosterAlIdsIntoContacts",
    "isSpaceMemberNameMessage", "publishSpaceMemberName", "rollBackName", "applyIncomingMemberName",
    "isSpaceMemberSeenMessage", "daysSinceLastSeen", "markSpaceVisited", "rollBackSeen", "applyIncomingMemberSeen",
    "collectCleanupCandidates", "applyMemberCleanup",
    "computeBestMemberBundles", "computeBestDeviceBundles", "applyMemberBundles", "rememberMemberBundle",
    "isPeerBundleOffer", "ownBundleOffer", "isSpaceBundleFrame", "buildSpaceBundleFrame", "acceptSpaceBundleFrame",
    "normalizeSpaceAlId", "spaceAlIdCanonical", "createSpaceAlIdGrant", "verifySpaceAlIdGrant",
    "spaceAlIdGrantIsCurrent", "spaceAlIdForDisplay", "resolveIncomingSpaceAlIdGrant",
];
/// The ops that write the house store: their last round is an action.
pub const WRITERS: [&str; 9] = [
    "publishSpaceAlId", "rollBackAlId", "applyIncomingMemberAlId", "publishSpaceMemberName", "rollBackName",
    "applyIncomingMemberName", "markSpaceVisited", "rollBackSeen", "applyIncomingMemberSeen",
];
/// `rememberMemberBundle` writes too, and answers its own value.
pub const PLAIN_WRITERS: [&str; 1] = ["rememberMemberBundle"];

/// `CLOCK_SKEW_TOLERANCE_MS`: a stamp further ahead is capped to now.
const CLOCK_SKEW_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `MEMBER_SEEN_REFRESH_MS`: „I was here" at most every six hours.
pub const MEMBER_SEEN_REFRESH_MS: f64 = 6.0 * 60.0 * 60.0 * 1000.0;
/// `MAX_NAME_LENGTH` of a name a member sends (UTF-16 units).
const MAX_NAME_LENGTH: usize = 200;
/// `CLEANUP_THRESHOLD_DAYS`: the periods the clean-up sheet offers (a view filter).
pub const CLEANUP_THRESHOLD_DAYS: [f64; 3] = [90.0, 180.0, 365.0];
const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// `FUTURE_TOLERANCE_MS` of a signed AL-H-ID stamp.
pub const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `SPACE_AL_ID_GRANT_MAX_AGE_MS`: an incoming record older than this is refused.
pub const SPACE_AL_ID_GRANT_MAX_AGE_MS: f64 = 180.0 * DAY_MS;
/// `SPACE_AL_ID_GRANT_RENEW_AFTER_MS`: the founder signs anew past this age.
pub const SPACE_AL_ID_GRANT_RENEW_AFTER_MS: f64 = 90.0 * DAY_MS;
/// `SPACE_BUNDLE_FRAME`: the frame type on the meta line.
pub const SPACE_BUNDLE_FRAME: &str = "space-bundle";

// ── the house store as these functions read it ──────────────────────────────

/// The raw houses (`readRawSpaces`) and what this run wrote.
struct Pot {
    spaces: Option<Vec<Jv>>,
    changed: bool,
}

impl Pot {
    fn new() -> Pot {
        Pot { spaces: None, changed: false }
    }

    /// `JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]')`, a list or `[]`.
    fn read(&mut self, r: &Run) -> Vec<Jv> {
        if self.spaces.is_none() {
            let raw = pjs::read(r.cx, &keys::AREGOLAND_SPACES).unwrap_or_else(|| "[]".into());
            self.spaces = Some(match Jv::parse(&raw) {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            });
        }
        self.spaces.clone().unwrap_or_default()
    }

    /// `writeLocal(SPACES_KEY, JSON.stringify(next))`, kept in the last round
    /// only; `true` while the run still asks (the write is not made yet).
    fn write(&mut self, r: &Run, next: Vec<Jv>) -> bool {
        let ok = if r.write && !r.ask.needs() { pjs::write(r.cx, &keys::AREGOLAND_SPACES, &Jv::Arr(next.clone()).text()) } else { true };
        if ok {
            self.spaces = Some(next);
        }
        ok
    }
}

/// `spaces.findIndex(s => s?.id === id)`.
fn space_index(spaces: &[Jv], id: Option<&Jv>) -> S<Option<usize>> {
    for (i, s) in spaces.iter().enumerate() {
        if same(opt(Some(s), "id")?.as_ref(), id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `spaces[idx].members ?? []` and its `findIndex(m => m?.deviceId === id)`.
fn members_of(space: &Jv) -> S<Jv> {
    Ok(js::or(dot(Some(space), "members")?.as_ref(), Jv::Arr(Vec::new())))
}

fn member_index(members: &Jv, id: Option<&Jv>) -> S<Option<usize>> {
    for (i, m) in elements(Some(members))?.iter().enumerate() {
        if same(opt(Some(m), "deviceId")?.as_ref(), id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `next[idx] = { ...next[idx], members: nextMembers }`.
fn with_members(space: &Jv, members: Vec<Jv>) -> Jv {
    let mut o = space.spread();
    o.set("members", Jv::Arr(members));
    Jv::Obj(o)
}

/// `{ ...m, [k]: v, … }`.
fn with(m: &Jv, set: &[(&str, Jv)]) -> Jv {
    let mut o = m.spread();
    for (k, v) in set {
        o.set(k, v.clone());
    }
    Jv::Obj(o)
}

/// `Date.parse(v)` of any value, `None` = NaN.
fn parse(r: &mut Run, v: Option<&Jv>) -> S<Option<f64>> {
    roles::parse_stamp(r, v)
}

/// `stampMs(iso)`: `iso ? (Date.parse(iso) || 0) : 0`.
fn stamp_ms(r: &mut Run, v: Option<&Jv>) -> S<f64> {
    if !truthy(v) {
        return Ok(0.0);
    }
    Ok(parse(r, v)?.filter(|n| *n != 0.0).unwrap_or(0.0))
}

/// `clampFuture(iso, nowMs)`.
fn clamp_future(r: &mut Run, iso: &Jv) -> S<Jv> {
    let t = parse(r, Some(iso))?.filter(|n| *n != 0.0).unwrap_or(0.0);
    Ok(if t > r.at + CLOCK_SKEW_TOLERANCE_MS { iso_of(r.at) } else { iso.clone() })
}

/// `!Date.parse(v)`: NaN or 0.
fn unreadable(r: &mut Run, v: &Jv) -> S<bool> {
    Ok(parse(r, Some(v))?.is_none_or(|n| n == 0.0))
}

fn is_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

/// `payload?.kind === kind` on an object.
fn has_kind(v: Option<&Jv>, kind: &str) -> bool {
    v.is_some_and(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_)) && v.get("kind").is_some_and(|k| k.is_str(kind)))
}

/// `isFounderSender(space, id)` (card 2, `founder-acting.ts`).
fn founder_sender(space: &Jv, id: Option<&Jv>) -> S<bool> {
    Ok(crate::cards::account::founder::is_sender(Some(space), id)?)
}

/// `{stamped, announcedTo, …}` of a stamping op, and the roll-back it needs.
fn published(stamped: bool, to: Option<Jv>, message: Option<Jv>, prev: Option<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("stamped", Jv::Bool(stamped));
    o.set("announcedTo", to.unwrap_or(Jv::Null));
    if let Some(m) = message {
        o.set("message", m);
    }
    if let Some(p) = prev {
        o.set("prev", p);
    }
    Jv::Obj(o)
}

fn nothing() -> Jv {
    published(false, None, None, None)
}

/// `{ret, changed}` of a writing op (and its extras).
fn written(p: &Pot, ret: Option<Jv>, extra: Option<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    if let Some(v) = ret {
        o.set("ret", v);
    }
    o.set("changed", Jv::Bool(p.changed));
    if let Some((k, v)) = extra {
        o.set(k, v);
    }
    Jv::Obj(o)
}

// ── the own AL-ID (6.88) ────────────────────────────────────────────────────

/// `s.normalize('NFC').trim().toLowerCase()`: ASCII here, the rest asked.
fn folded(r: &mut Run, s: &[u16]) -> Option<U16> {
    if s.iter().all(|&u| u < 0x80) {
        return Some(text::trim(s).iter().map(|&u| if (b'A' as u16..=b'Z' as u16).contains(&u) { u + 32 } else { u }).collect());
    }
    match r.ask.rule("fold", vec![Value::String(Jv::Str(s.to_vec()).text())])? {
        Value::String(t) => Some(u16s(&t)),
        _ => None,
    }
}

/// `alIdTakenByOther(members, deviceId, alId)`.
fn al_id_taken(r: &mut Run, members: &Jv, device: &Jv, al_id: &[u16]) -> S<bool> {
    let wanted = folded(r, al_id);
    let list = elements(Some(members))?.clone();
    let mut me = None;
    for m in &list {
        if same(opt(Some(m), "deviceId")?.as_ref(), Some(device)) {
            me = Some(m.clone());
            break;
        }
    }
    for m in &list {
        if !m.truthy() || same(dot(Some(m), "deviceId")?.as_ref(), Some(device)) {
            continue;
        }
        let Some(Jv::Str(theirs)) = dot(Some(m), "alId")? else { continue };
        if folded(r, &theirs) != wanted || wanted.is_none() {
            continue;
        }
        if has_device(m, Some(device))? {
            continue;
        }
        if let Some(me) = me.as_ref().filter(|x| x.truthy()) {
            if has_device(me, dot(Some(m), "deviceId")?.as_ref())? {
                continue;
            }
        }
        return Ok(true);
    }
    Ok(false)
}

/// `applyAlId(spaceId, deviceId, alId, alIdAtIso, {refuseDuplicate})`.
fn apply_al_id(r: &mut Run, p: &mut Pot, space: &Jv, device: &Jv, al_id: &[u16], at: &Jv, refuse_duplicate: bool) -> S<bool> {
    let clamped = clamp_future(r, at)?;
    if unreadable(r, &clamped)? {
        return Ok(false);
    }
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, Some(space))? else { return Ok(false) };
    let members = members_of(&spaces[idx])?;
    let Some(m_idx) = member_index(&members, Some(device))? else { return Ok(false) };
    let current = elements(Some(&members))?[m_idx].clone();
    if refuse_duplicate && al_id_taken(r, &members, device, al_id)? {
        return Ok(false);
    }
    let al = Jv::Str(al_id.to_vec());
    let cur_at = stamp_ms(r, dot(Some(&current), "alIdAt")?.as_ref())?;
    let new_at = stamp_ms(r, Some(&clamped))?;
    if same(dot(Some(&current), "alId")?.as_ref(), Some(&al)) && cur_at >= new_at {
        return Ok(false);
    }
    if cur_at > new_at {
        return Ok(false);
    }
    let mut next_members = elements(Some(&members))?.clone();
    next_members[m_idx] = with(&current, &[("alId", al), ("alIdAt", clamped)]);
    let mut next = spaces.clone();
    next[idx] = with_members(&next[idx], next_members);
    if !p.write(r, next) {
        return Ok(false);
    }
    p.changed = true;
    Ok(true)
}

/// `publishSpaceAlId(spaceId)` with `me` (`hausIdentity(spaceId)?.deviceId`)
/// and `alId` (`ownAlIdAs(me)`) read by the adapter.
fn publish_al_id(r: &mut Run, p: &mut Pot, space: Option<&Jv>, me: Option<&Jv>, my_al: Option<&Jv>) -> S<Jv> {
    let (Some(space), Some(me)) = (space.filter(|s| s.truthy()), me.filter(|m| m.truthy())) else { return Ok(nothing()) };
    let Some(Jv::Str(my_al)) = my_al.filter(|a| a.truthy()) else { return Ok(nothing()) };
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, Some(space))? else { return Ok(nothing()) };
    let house = spaces[idx].clone();
    let members = js::or(dot(Some(&house), "members")?.as_ref(), Jv::Arr(Vec::new()));
    let Some(m_idx) = member_index(&members, Some(me))? else { return Ok(nothing()) };
    let mine = elements(Some(&members))?[m_idx].clone();
    let al = Jv::Str(my_al.clone());
    if same(dot(Some(&mine), "alId")?.as_ref(), Some(&al)) && truthy(dot(Some(&mine), "alIdAt")?.as_ref()) {
        return Ok(nothing());
    }
    let at = iso_of(r.at);
    let mut prev = Jv::obj();
    for k in ["alId", "alIdAt"] {
        if let Some(v) = dot(Some(&mine), k)? {
            prev.set(k, v);
        }
    }
    if !apply_al_id(r, p, space, me, &my_al, &at, false)? {
        return Ok(nothing());
    }
    let founder = dot(Some(&house), "founderId")?;
    if !truthy(founder.as_ref()) || founder_sender(&house, Some(me))? {
        return Ok(published(true, None, None, None));
    }
    let mut msg = Jv::obj();
    msg.set("kind", js::s("space-member-al-id"));
    msg.set("space_id", space.clone());
    msg.set("device_id", me.clone());
    msg.set("al_id", al);
    msg.set("al_id_at", at.clone());
    let mut back = Jv::obj();
    back.set("stamp", at);
    back.set("prev", Jv::Obj(prev));
    Ok(published(true, founder, Some(Jv::Obj(msg)), Some(Jv::Obj(back))))
}

/// `rollBackAlIdStamp(spaceId, deviceId, stamp, prev)`.
fn roll_back_al_id(r: &mut Run, p: &mut Pot, space: Option<&Jv>, device: Option<&Jv>, stamp: Option<&Jv>, prev: Option<&Jv>) -> S<()> {
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, space)? else { return Ok(()) };
    let members = members_of(&spaces[idx])?;
    let Some(m_idx) = member_index(&members, device)? else { return Ok(()) };
    let entry = elements(Some(&members))?[m_idx].clone();
    if !same(dot(Some(&entry), "alIdAt")?.as_ref(), stamp) {
        return Ok(());
    }
    let mut o = js::rest(&entry, &["alId", "alIdAt"]);
    for k in ["alId", "alIdAt"] {
        if let Some(v) = dot(prev, k)?.filter(|v| v.truthy()) {
            o.set(k, v);
        }
    }
    let mut next_members = elements(Some(&members))?.clone();
    next_members[m_idx] = Jv::Obj(o);
    let mut next = spaces.clone();
    next[idx] = with_members(&next[idx], next_members);
    if p.write(r, next) {
        p.changed = true;
    }
    Ok(())
}

/// `applyIncomingMemberAlId(payload, senderDeviceId)` with `me`
/// (`hausIdentity(payload.space_id)?.deviceId`). Answers the roster entry the
/// contacts take (`adopt`), which the adapter hands to
/// `adoptRosterAlIdsIntoContacts` after the change event.
fn incoming_al_id(r: &mut Run, p: &mut Pot, payload: Option<&Jv>, sender: Option<&Jv>, me: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(sender) {
        return Ok(None);
    }
    let sender = sender.unwrap();
    let device = dot(payload, "device_id")?;
    if !is_str(device.as_ref()) || !same(device.as_ref(), Some(sender)) {
        return Ok(None);
    }
    let space = dot(payload, "space_id")?;
    if !nonempty_str(space.as_ref()) {
        return Ok(None);
    }
    let at = dot(payload, "al_id_at")?;
    let Some(at) = at.filter(|a| matches!(a, Jv::Str(_))) else { return Ok(None) };
    if unreadable(r, &at)? {
        return Ok(None);
    }
    let raw = dot(payload, "al_id")?;
    let Some(al_id) = r.ask.al_id(raw.as_ref()) else { return Ok(None) };
    if truthy(me) && same(Some(sender), me) {
        return Ok(None);
    }
    let space = space.unwrap();
    if !apply_al_id(r, p, &space, sender, &al_id, &at, true)? {
        return Ok(None);
    }
    let mut e = Jv::obj();
    e.set("deviceId", sender.clone());
    e.set("alId", Jv::Str(al_id));
    Ok(Some(Jv::Arr(vec![Jv::Obj(e)])))
}

// ── the AL-ID of a contact from a roster (1246, 2943) ───────────────────────

/// `acceptSharedAlId({incoming, known, fresher: false})` — asked of the web:
/// the rule stands in one place (`profile-share-guard.ts`, 1187f), the 1:1
/// path and this one read it alike. A step, in the web code's order.
fn accept_shared(r: &mut Run, incoming: Option<&Jv>, known: &[u16]) -> S<Option<U16>> {
    let v = r.step("accept", vec![arg_text(incoming), arg_text(Some(&Jv::Str(known.to_vec())))])?;
    Ok(match v {
        Jv::Str(s) if !s.is_empty() => Some(s),
        _ => None,
    })
}

/// `adoptRosterAlIdsIntoContacts(members, opts)`: the device ids written.
fn adopt(r: &mut Run, members: Option<&Jv>, opts: Option<&Jv>) -> S<Jv> {
    let none = Jv::Arr(Vec::new());
    if !truthy(opt(members, "length")?.as_ref()) {
        return Ok(none);
    }
    let sender = dot(opts, "authenticatedSender")?;
    if !truthy(sender.as_ref()) {
        return Ok(none);
    }
    let mut list = Vec::new();
    for m in elements(members)? {
        if same(opt(Some(m), "deviceId")?.as_ref(), sender.as_ref()) {
            list.push(m.clone());
        }
    }
    if list.is_empty() {
        return Ok(none);
    }
    let contacts = r.step_text("contacts", vec![])?;
    let mut known: Vec<(Jv, U16)> = Vec::new();
    if let Jv::Arr(cs) = &contacts {
        for c in cs {
            let id = c.get("deviceId").cloned().unwrap_or(Jv::Null);
            let al = match c.get("alId") {
                Some(Jv::Str(s)) => text::trim(s).to_vec(),
                _ => Vec::new(),
            };
            match known.iter_mut().find(|(k, _)| k.strict_eq(&id)) {
                Some(e) => e.1 = al,
                None => known.push((id, al)),
            }
        }
    }
    if known.is_empty() {
        return Ok(none);
    }
    let mut changed = Vec::new();
    for m in &list {
        let Some(device) = opt(Some(m), "deviceId")?.filter(|d| d.truthy()) else { continue };
        let Some(pos) = known.iter().position(|(k, _)| k.strict_eq(&device)) else { continue };
        let current = known[pos].1.clone();
        let Some(take) = accept_shared(r, opt(Some(m), "alId")?.as_ref(), &current)? else { continue };
        let ok = r.step("update", vec![arg_text(Some(&device)), arg_text(Some(&Jv::Str(take.clone())))])?;
        if !ok.truthy() {
            continue;
        }
        known[pos].1 = take;
        changed.push(device);
    }
    Ok(Jv::Arr(changed))
}

// ── the name a member carries (3301) ────────────────────────────────────────

/// `applyName(spaceId, deviceId, name, atIso)`.
fn apply_name(r: &mut Run, p: &mut Pot, space: &Jv, device: &Jv, name: &Jv, at: &Jv) -> S<bool> {
    let at = clamp_future(r, at)?;
    if unreadable(r, &at)? {
        return Ok(false);
    }
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, Some(space))? else { return Ok(false) };
    let members = members_of(&spaces[idx])?;
    let Some(m_idx) = member_index(&members, Some(device))? else { return Ok(false) };
    let current = elements(Some(&members))?[m_idx].clone();
    if !truthy(dot(Some(&current), "displayName")?.as_ref()) {
        return Ok(false);
    }
    if stamp_ms(r, dot(Some(&current), "displayNameAt")?.as_ref())? >= stamp_ms(r, Some(&at))? {
        return Ok(false);
    }
    if same(dot(Some(&current), "displayName")?.as_ref(), Some(name)) && truthy(dot(Some(&current), "displayNameAt")?.as_ref()) {
        return Ok(false);
    }
    let mut next_members = elements(Some(&members))?.clone();
    next_members[m_idx] = with(&current, &[("displayName", name.clone()), ("displayNameAt", at)]);
    let mut next = spaces.clone();
    next[idx] = with_members(&next[idx], next_members);
    if !p.write(r, next) {
        return Ok(false);
    }
    p.changed = true;
    Ok(true)
}

/// `publishSpaceMemberName(spaceId)` with `me`, `profile`
/// (`!!furtherIdentityOfDevice(me)`) and `name` (`ownShareableNameAs(me)`).
fn publish_name(r: &mut Run, p: &mut Pot, space: Option<&Jv>, me: Option<&Jv>, profile: bool, name: Option<&Jv>) -> S<Jv> {
    let (Some(space), Some(me)) = (space.filter(|s| s.truthy()), me.filter(|m| m.truthy())) else { return Ok(nothing()) };
    if !profile {
        return Ok(nothing());
    }
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, Some(space))? else { return Ok(nothing()) };
    let house = spaces[idx].clone();
    if opt(Some(&house), "joinIdentityRequirement")?.is_some_and(|v| v.is_str("fullName")) {
        return Ok(nothing());
    }
    let members = js::or(dot(Some(&house), "members")?.as_ref(), Jv::Arr(Vec::new()));
    let Some(m_idx) = member_index(&members, Some(me))? else { return Ok(nothing()) };
    let mine = elements(Some(&members))?[m_idx].clone();
    if !truthy(dot(Some(&mine), "displayName")?.as_ref()) {
        return Ok(nothing());
    }
    let Some(name) = name.filter(|n| n.truthy()) else { return Ok(nothing()) };
    if same(dot(Some(&mine), "displayName")?.as_ref(), Some(name)) {
        return Ok(nothing());
    }
    let mut prev = Jv::obj();
    prev.set("displayName", dot(Some(&mine), "displayName")?.unwrap_or(Jv::Null));
    if let Some(v) = dot(Some(&mine), "displayNameAt")? {
        prev.set("displayNameAt", v);
    }
    let at = iso_of(r.at);
    if !apply_name(r, p, space, me, name, &at)? {
        return Ok(nothing());
    }
    let founder = dot(Some(&house), "founderId")?;
    if !truthy(founder.as_ref()) || founder_sender(&house, Some(me))? {
        return Ok(published(true, None, None, None));
    }
    let mut msg = Jv::obj();
    msg.set("kind", js::s("space-member-name"));
    msg.set("space_id", space.clone());
    msg.set("device_id", me.clone());
    msg.set("display_name", name.clone());
    msg.set("name_at", at.clone());
    let mut back = Jv::obj();
    back.set("stamp", at);
    back.set("prev", Jv::Obj(prev));
    Ok(published(true, founder, Some(Jv::Obj(msg)), Some(Jv::Obj(back))))
}

/// `rollBack(spaceId, deviceId, stamp, prev)` of a name.
fn roll_back_name(r: &mut Run, p: &mut Pot, space: Option<&Jv>, device: Option<&Jv>, stamp: Option<&Jv>, prev: Option<&Jv>) -> S<()> {
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, space)? else { return Ok(()) };
    let members = members_of(&spaces[idx])?;
    let Some(m_idx) = member_index(&members, device)? else { return Ok(()) };
    let entry = elements(Some(&members))?[m_idx].clone();
    if !same(dot(Some(&entry), "displayNameAt")?.as_ref(), stamp) {
        return Ok(());
    }
    let mut o = js::rest(&entry, &["displayNameAt"]);
    o.set("displayName", dot(prev, "displayName")?.unwrap_or(Jv::Null));
    if let Some(v) = dot(prev, "displayNameAt")?.filter(|v| v.truthy()) {
        o.set("displayNameAt", v);
    }
    let mut next_members = elements(Some(&members))?.clone();
    next_members[m_idx] = Jv::Obj(o);
    let mut next = spaces.clone();
    next[idx] = with_members(&next[idx], next_members);
    if p.write(r, next) {
        p.changed = true;
    }
    Ok(())
}

/// `applyIncomingMemberName(payload, senderDeviceId)` with `me`.
fn incoming_name(r: &mut Run, p: &mut Pot, payload: Option<&Jv>, sender: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    if !truthy(sender) || !same(dot(payload, "device_id")?.as_ref(), sender) {
        return Ok(false);
    }
    let sender = sender.unwrap();
    let space = dot(payload, "space_id")?;
    if !nonempty_str(space.as_ref()) {
        return Ok(false);
    }
    let Some(at) = dot(payload, "name_at")?.filter(|a| matches!(a, Jv::Str(_))) else { return Ok(false) };
    if unreadable(r, &at)? {
        return Ok(false);
    }
    let Some(Jv::Str(raw)) = dot(payload, "display_name")? else { return Ok(false) };
    let name = text::trim(&raw).to_vec();
    if name.is_empty() || name.len() > MAX_NAME_LENGTH {
        return Ok(false);
    }
    if truthy(me) && same(Some(sender), me) {
        return Ok(false);
    }
    let space = space.unwrap();
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, Some(&space))? else { return Ok(false) };
    if opt(Some(&spaces[idx]), "joinIdentityRequirement")?.is_some_and(|v| v.is_str("fullName")) {
        return Ok(false);
    }
    apply_name(r, p, &space, sender, &Jv::Str(name), &at)
}

// ── „I was here" (903) ──────────────────────────────────────────────────────

/// `daysSinceLastSeen(member, nowMs)`: `null` = none known.
fn days_since(r: &mut Run, member: Option<&Jv>, now: f64) -> S<Jv> {
    let ts = stamp_ms(r, dot(member, "lastSeen")?.as_ref())?;
    if ts == 0.0 {
        return Ok(Jv::Null);
    }
    Ok(Jv::Num(((now - ts) / DAY_MS).floor().max(0.0)))
}

/// `applyLastSeen(spaceId, deviceId, lastSeenIso)` — monotone; the change
/// event fires whenever it writes (`writeRawSpaces`).
fn apply_last_seen(r: &mut Run, p: &mut Pot, space: &Jv, device: &Jv, at: &Jv) -> S<bool> {
    let clamped = clamp_future(r, at)?;
    if unreadable(r, &clamped)? {
        return Ok(false);
    }
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, Some(space))? else { return Ok(false) };
    let members = members_of(&spaces[idx])?;
    let Some(m_idx) = member_index(&members, Some(device))? else { return Ok(false) };
    let entry = elements(Some(&members))?[m_idx].clone();
    if stamp_ms(r, dot(Some(&entry), "lastSeen")?.as_ref())? >= stamp_ms(r, Some(&clamped))? {
        return Ok(false);
    }
    let mut next_members = elements(Some(&members))?.clone();
    next_members[m_idx] = with(&entry, &[("lastSeen", clamped)]);
    let mut next = spaces.clone();
    next[idx] = with_members(&next[idx], next_members);
    p.write(r, next);
    p.changed = true;
    Ok(true)
}

/// `markSpaceVisited(spaceId)` with `me`.
fn mark_visited(r: &mut Run, p: &mut Pot, space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let (Some(space), Some(me)) = (space.filter(|s| s.truthy()), me.filter(|m| m.truthy())) else { return Ok(nothing()) };
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, Some(space))? else { return Ok(nothing()) };
    let house = spaces[idx].clone();
    let members = js::or(dot(Some(&house), "members")?.as_ref(), Jv::Arr(Vec::new()));
    let mut mine = None;
    for m in elements(Some(&members))? {
        if m.truthy() && has_device(m, Some(me))? {
            mine = Some(m.clone());
            break;
        }
    }
    let Some(mine) = mine else { return Ok(nothing()) };
    let member_id = dot(Some(&mine), "deviceId")?.unwrap_or(Jv::Null);
    if r.at - stamp_ms(r, dot(Some(&mine), "lastSeen")?.as_ref())? < MEMBER_SEEN_REFRESH_MS {
        return Ok(nothing());
    }
    let at = iso_of(r.at);
    let prev = dot(Some(&mine), "lastSeen")?;
    if !apply_last_seen(r, p, space, &member_id, &at)? {
        return Ok(nothing());
    }
    let founder = dot(Some(&house), "founderId")?;
    if !truthy(founder.as_ref()) || founder_sender(&house, Some(&member_id))? {
        return Ok(published(true, None, None, None));
    }
    let mut msg = Jv::obj();
    msg.set("kind", js::s("space-member-seen"));
    msg.set("space_id", space.clone());
    msg.set("device_id", member_id.clone());
    msg.set("last_seen", at.clone());
    let mut back = Jv::obj();
    back.set("deviceId", member_id);
    back.set("stamp", at);
    if let Some(v) = prev {
        back.set("prev", v);
    }
    Ok(published(true, founder, Some(Jv::Obj(msg)), Some(Jv::Obj(back))))
}

/// `rollBackLastSeen(spaceId, memberId, stamp, prev)`.
fn roll_back_seen(r: &mut Run, p: &mut Pot, space: Option<&Jv>, member: Option<&Jv>, stamp: Option<&Jv>, prev: Option<&Jv>) -> S<()> {
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, space)? else { return Ok(()) };
    let members = members_of(&spaces[idx])?;
    let Some(m_idx) = member_index(&members, member)? else { return Ok(()) };
    let entry = elements(Some(&members))?[m_idx].clone();
    if !same(dot(Some(&entry), "lastSeen")?.as_ref(), stamp) {
        return Ok(());
    }
    let mut o = js::rest(&entry, &["lastSeen"]);
    if let Some(v) = prev.filter(|v| v.truthy()) {
        o.set("lastSeen", v.clone());
    }
    let mut next_members = elements(Some(&members))?.clone();
    next_members[m_idx] = Jv::Obj(o);
    let mut next = spaces.clone();
    next[idx] = with_members(&next[idx], next_members);
    p.write(r, next);
    p.changed = true;
    Ok(())
}

/// `applyIncomingMemberSeen(payload, senderDeviceId)`.
fn incoming_seen(r: &mut Run, p: &mut Pot, payload: Option<&Jv>, sender: Option<&Jv>) -> S<()> {
    if !truthy(sender) {
        return Ok(());
    }
    let device = dot(payload, "device_id")?;
    if !nonempty_str(device.as_ref()) {
        return Ok(());
    }
    let space = dot(payload, "space_id")?;
    if !nonempty_str(space.as_ref()) {
        return Ok(());
    }
    let Some(at) = dot(payload, "last_seen")?.filter(|a| matches!(a, Jv::Str(_))) else { return Ok(()) };
    if unreadable(r, &at)? {
        return Ok(());
    }
    let (device, space) = (device.unwrap(), space.unwrap());
    if !same(Some(&device), sender) {
        let spaces = p.read(r);
        let house = match space_index(&spaces, Some(&space))? {
            Some(i) => Some(spaces[i].clone()),
            None => None,
        };
        let members = match opt(house.as_ref(), "members")? {
            None | Some(Jv::Null) => Jv::Arr(Vec::new()),
            Some(v) => v,
        };
        let mut claimed = None;
        for m in elements(Some(&members))? {
            if same(opt(Some(m), "deviceId")?.as_ref(), Some(&device)) {
                claimed = Some(m.clone());
                break;
            }
        }
        match claimed {
            Some(c) if c.truthy() && has_device(&c, sender)? => {}
            _ => return Ok(()),
        }
    }
    apply_last_seen(r, p, &space, &device, &at)?;
    Ok(())
}

// ── the founder's clean-up (903) ────────────────────────────────────────────

/// `guardedIds(members, args)`.
fn guarded(members: &[Jv], args: Option<&Jv>) -> S<Vec<Jv>> {
    let mut out: Vec<Jv> = Vec::new();
    let add = |v: Jv, out: &mut Vec<Jv>| {
        if !out.iter().any(|x| x.strict_eq(&v)) {
            out.push(v);
        }
    };
    for k in ["founderId", "selfDeviceId"] {
        if let Some(v) = dot(args, k)?.filter(|v| v.truthy()) {
            add(v, &mut out);
        }
    }
    for m in members {
        let founder_role = opt(Some(m), "role")?.is_some_and(|v| v.is_str("founder"));
        let roles = opt(Some(m), "roles")?;
        let in_roles = match &roles {
            Some(Jv::Arr(a)) => a.iter().any(|x| x.is_str("founder")),
            _ => false,
        };
        if founder_role || in_roles {
            // A member without an id is never listed, so it needs no guard.
            if let Some(id) = dot(Some(m), "deviceId")? {
                add(id, &mut out);
            }
        }
    }
    Ok(out)
}

fn has(set: &[Jv], v: &Jv) -> bool {
    set.iter().any(|x| x.strict_eq(v))
}

/// `args.nowMs ?? Date.now()`.
fn now_of(r: &Run, args: Option<&Jv>) -> S<f64> {
    Ok(match dot(args, "nowMs")? {
        None | Some(Jv::Null) => r.at,
        Some(v) => pjs::number(Some(&v)),
    })
}

/// `collectCleanupCandidates(args)`.
fn candidates(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let now = now_of(r, args)?;
    let members = elements(dot(args, "members")?.as_ref())?.clone();
    let guard = guarded(&members, args)?;
    let threshold = pjs::number(dot(args, "thresholdDays")?.as_ref());
    let (mut inactive, mut unknown, mut protected) = (Vec::new(), Vec::new(), 0.0);
    for m in &members {
        let Some(id) = opt(Some(m), "deviceId")?.filter(|d| d.truthy()) else { continue };
        let days = days_since(r, Some(m), now)?;
        let would = match days {
            Jv::Num(d) => d >= threshold,
            _ => true,
        };
        if !would {
            continue;
        }
        if has(&guard, &id) {
            protected += 1.0;
            continue;
        }
        match days {
            Jv::Num(d) => inactive.push((d, m.clone())),
            _ => unknown.push(m.clone()),
        }
    }
    inactive.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut o = Jv::obj();
    o.set("inactive", Jv::Arr(inactive.into_iter().map(|(_, m)| m).collect()));
    o.set("unknown", Jv::Arr(unknown));
    o.set("protectedCount", Jv::Num(protected));
    Ok(Jv::Obj(o))
}

/// `applyMemberCleanup(args)` — a reckoning, nothing stored or sent.
fn apply_cleanup(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let now = now_of(r, args)?;
    if !now.is_finite() {
        return Err(Stop::Err(crate::viewmodel::CoreError::Format("RangeError: Invalid time value".into())));
    }
    let stamp = iso_of(now);
    let members = elements(dot(args, "members")?.as_ref())?.clone();
    let guard = guarded(&members, args)?;
    let decisions = dot(args, "decisions")?;
    let (mut kept, mut guests, mut removed) = (Vec::new(), Vec::new(), Vec::new());
    for m in &members {
        let id = opt(Some(m), "deviceId")?;
        let action = match id.as_ref().filter(|d| d.truthy()) {
            Some(d) if !has(&guard, d) => pjs::index(decisions.as_ref(), &lossy(&tpl(Some(d))))?,
            _ => None,
        };
        let id = dot(Some(m), "deviceId")?.unwrap_or(Jv::Null);
        if action.as_ref().is_some_and(|a| a.is_str("remove")) {
            removed.push(id);
            continue;
        }
        if action.as_ref().is_some_and(|a| a.is_str("guest")) {
            guests.push(id);
            kept.push(with(m, &[("role", js::s("guest")), ("roles", Jv::Arr(vec![js::s("guest")])), ("updatedAt", stamp.clone())]));
            continue;
        }
        kept.push(m.clone());
    }
    let mut list = match dot(args, "removedMembers")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => super::sync::members::iterate(&v)?,
    };
    for id in &removed {
        list = super::sync::roster::add_removed(r.ask, r.at, Some(&Jv::Arr(list)), Some(id.clone()), Some(stamp.clone()))?;
    }
    let mut o = Jv::obj();
    o.set("members", Jv::Arr(kept));
    o.set("removedMembers", Jv::Arr(list));
    o.set("guestIds", Jv::Arr(guests));
    o.set("removedIds", Jv::Arr(removed));
    Ok(Jv::Obj(o))
}

// ── the bundles (1291, 3510bh) ──────────────────────────────────────────────

/// `isPeerBundleOffer(value)`.
fn is_offer(v: Option<&Jv>) -> bool {
    let Some(o) = v.filter(|o| o.truthy() && matches!(o, Jv::Obj(_) | Jv::Arr(_))) else { return false };
    let key = o.get("publicKeyJwk");
    let bundle = o.get("bundle");
    key.is_some_and(|k| k.truthy() && matches!(k, Jv::Obj(_) | Jv::Arr(_))) && bundle.is_some_and(|b| b.truthy() && matches!(b, Jv::Obj(_) | Jv::Arr(_)))
}

/// `x.bundle?.accountSig`.
fn account_sig(x: &Jv) -> S<Option<Jv>> {
    Ok(opt(dot(Some(x), "bundle")?.as_ref(), "accountSig")?)
}

/// A map as the web keeps it: entries in insertion order, keys by `===`.
#[derive(Default)]
struct Map(Vec<(Jv, Jv)>);

impl Map {
    fn get(&self, k: &Jv) -> Option<&Jv> {
        self.0.iter().find(|(x, _)| x.strict_eq(k)).map(|(_, v)| v)
    }
    fn set(&mut self, k: Jv, v: Jv) {
        match self.0.iter_mut().find(|(x, _)| x.strict_eq(&k)) {
            Some(e) => e.1 = v,
            None => self.0.push((k, v)),
        }
    }
    fn from(v: Option<&Jv>) -> S<Map> {
        let mut m = Map::default();
        if let Some(Jv::Arr(list)) = v {
            for e in list {
                if let Jv::Arr(kv) = e {
                    m.set(kv.first().cloned().unwrap_or(Jv::Null), kv.get(1).cloned().unwrap_or(Jv::Null));
                }
            }
        }
        Ok(m)
    }
    fn entries(self) -> Jv {
        Jv::Arr(self.0.into_iter().map(|(k, v)| Jv::Arr(vec![k, v])).collect())
    }
}

/// The web's `learnPeerBundleOffer(id, offer)`: `Some(ok)`, `None` while asked.
fn learn(r: &mut Run, id: &Jv, offer: &Jv) -> Option<Value> {
    r.ask.rule("learn", vec![arg_text(Some(id)), arg_text(Some(offer))])
}

fn ok_of(v: &Value) -> bool {
    v.get("ok").is_some_and(|o| !matches!(o, Value::Null | Value::Bool(false)) && o != &Value::from(0) && o != &Value::from(""))
}

/// `(m.signalBundle | m.deviceBundles)` of `x ?? []` as a list walk.
fn list_of(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(v) => super::sync::members::iterate(v).map_err(Stop::from),
    }
}

/// `computeBestMemberBundles(localMembers, incomingMembers)`: entries. A
/// second offer for a device waits on the answer for the first.
fn best_member_bundles(r: &mut Run, local: Option<&Jv>, incoming: Option<&Jv>) -> S<Jv> {
    let mut best = Map::default();
    for m in list_of(local)? {
        let id = opt(Some(&m), "deviceId")?;
        if truthy(id.as_ref()) {
            if let Some(b) = dot(Some(&m), "signalBundle")?.filter(|b| b.truthy()) {
                best.set(id.unwrap(), b);
            }
        }
    }
    let mut pending: Vec<Jv> = Vec::new();
    for m in list_of(incoming)? {
        let id = opt(Some(&m), "deviceId")?;
        let offer = opt(Some(&m), "signalBundle")?;
        let (Some(id), Some(offer)) = (id.filter(|x| x.truthy()), offer.filter(|x| x.truthy())) else { continue };
        if has(&pending, &id) {
            return Err(Stop::Wait);
        }
        if let Some(known) = best.get(&id).filter(|k| k.truthy()) {
            if same(account_sig(known)?.as_ref(), account_sig(&offer)?.as_ref()) {
                continue;
            }
        }
        match learn(r, &id, &offer) {
            None => pending.push(id),
            Some(res) if ok_of(&res) => best.set(id, offer),
            Some(_) => {}
        }
    }
    Ok(best.entries())
}

/// `listedOtherDevices(memberId, proof)`.
fn listed(member: Option<&Jv>, proof: Option<&Jv>) -> S<Vec<Jv>> {
    let devices = match opt(proof, "devices")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => elements(Some(&v))?.clone(),
    };
    let mut out = Vec::new();
    for d in &devices {
        let id = opt(Some(d), "deviceId")?;
        if let Some(Jv::Str(s)) = &id {
            if !s.is_empty() && !same(id.as_ref(), member) {
                out.push(id.unwrap());
            }
        }
    }
    out.truncate(MAX_DEVICE_BUNDLES);
    Ok(out)
}

/// `obj[k]` of a device-bundle record (a missing one is `None`).
fn member_of(rec: &Jv, k: &Jv) -> S<Option<Jv>> {
    Ok(pjs::index(Some(rec), &lossy(&tpl(Some(k))))?)
}

/// `computeBestDeviceBundles(localMembers, incomingMembers, verifiedDevices)`.
fn best_device_bundles(r: &mut Run, local: Option<&Jv>, incoming: Option<&Jv>, verified: Option<&Jv>) -> S<Jv> {
    let proofs = Map::from(verified)?;
    let mut best = Map::default();
    for m in list_of(local)? {
        let id = opt(Some(&m), "deviceId")?;
        let rec = opt(Some(&m), "deviceBundles")?;
        let (Some(id), Some(rec)) = (id.filter(|x| x.truthy()), rec.filter(|x| x.truthy())) else { continue };
        let mut kept = Jv::obj();
        for dev in listed(Some(&id), proofs.get(&id))? {
            if let Some(b) = member_of(&rec, &dev)?.filter(|b| b.truthy()) {
                kept.set(&lossy(&tpl(Some(&dev))), b);
            }
        }
        best.set(id, Jv::Obj(kept));
    }
    let mut pending: Vec<(Jv, Jv)> = Vec::new();
    for m in list_of(incoming)? {
        let offers = opt(Some(&m), "deviceBundles")?;
        let id = opt(Some(&m), "deviceId")?;
        let (Some(id), Some(offers)) = (id.filter(|x| x.truthy()), offers.filter(|x| x.truthy())) else { continue };
        if !matches!(offers, Jv::Obj(_) | Jv::Arr(_)) {
            continue;
        }
        let mut cur = match best.get(&id) {
            Some(v) => v.spread(),
            None => Jv::obj(),
        };
        for dev in listed(Some(&id), proofs.get(&id))? {
            let offer = member_of(&offers, &dev)?;
            if !is_offer(offer.as_ref()) {
                continue;
            }
            let offer = offer.unwrap();
            let key = lossy(&tpl(Some(&dev)));
            if pending.iter().any(|(m, d)| m.strict_eq(&id) && d.strict_eq(&dev)) {
                return Err(Stop::Wait);
            }
            if let Some(c) = cur.get(&key).filter(|c| c.truthy()) {
                if same(account_sig(c)?.as_ref(), account_sig(&offer)?.as_ref()) {
                    continue;
                }
            }
            match learn(r, &dev, &offer) {
                None => pending.push((id.clone(), dev)),
                Some(res) if ok_of(&res) => cur.set(&key, offer),
                Some(_) => {}
            }
        }
        best.set(id, Jv::Obj(cur));
    }
    Ok(best.entries())
}

/// `applyMemberBundles(mergedMembers, best, deviceBundles)`.
fn apply_bundles(merged: Option<&Jv>, best: Option<&Jv>, device_bundles: Option<&Jv>) -> S<Jv> {
    let best = Map::from(best)?;
    let dev = match device_bundles {
        None | Some(Jv::Null) => None,
        v => Some(Map::from(v)?),
    };
    let mut out = Vec::new();
    for m in elements(merged)? {
        let id = dot(Some(m), "deviceId")?.unwrap_or(Jv::Null);
        let offer = best.get(&id).cloned();
        let mut next = match offer {
            Some(o) => {
                if dot(Some(m), "signalBundle")?.is_some_and(|b| b.strict_eq(&o)) {
                    m.clone()
                } else {
                    with(m, &[("signalBundle", o)])
                }
            }
            None => {
                if truthy(dot(Some(m), "signalBundle")?.as_ref()) {
                    Jv::Obj(js::rest(m, &["signalBundle"]))
                } else {
                    m.clone()
                }
            }
        };
        if let Some(dev) = &dev {
            let rec = dev.get(&id).cloned().unwrap_or_else(|| Jv::Obj(Jv::obj()));
            let mut kept = Jv::obj();
            for d in listed(Some(&id), dot(Some(&next), "memberDevices")?.as_ref())? {
                if let Some(b) = member_of(&rec, &d)?.filter(|b| b.truthy()) {
                    kept.set(&lossy(&tpl(Some(&d))), b);
                }
            }
            next = if kept.iter().next().is_some() {
                with(&next, &[("deviceBundles", Jv::Obj(kept))])
            } else if truthy(dot(Some(&next), "deviceBundles")?.as_ref()) {
                Jv::Obj(js::rest(&next, &["deviceBundles"]))
            } else {
                next
            };
        }
        out.push(next);
    }
    Ok(Jv::Arr(out))
}

/// `rememberMemberBundle(spaceId, memberId, offer)`.
fn remember(r: &mut Run, p: &mut Pot, space: Option<&Jv>, member: Option<&Jv>, offer: Option<&Jv>) -> S<bool> {
    if !truthy(space) || !truthy(member) || !truthy(offer) {
        return Ok(false);
    }
    let spaces = p.read(r);
    let Some(idx) = space_index(&spaces, space)? else { return Ok(false) };
    let members = members_of(&spaces[idx])?;
    let Some(m_idx) = member_index(&members, member)? else { return Ok(false) };
    let entry = elements(Some(&members))?[m_idx].clone();
    let theirs = match opt(dot(Some(&entry), "signalBundle")?.as_ref(), "bundle")? {
        None | Some(Jv::Null) => None,
        b => opt(b.as_ref(), "accountSig")?,
    };
    if same(theirs.as_ref(), opt(dot(offer, "bundle")?.as_ref(), "accountSig")?.as_ref()) {
        return Ok(false);
    }
    let mut next_members = elements(Some(&members))?.clone();
    next_members[m_idx] = with(&entry, &[("signalBundle", offer.unwrap().clone())]);
    let mut next = spaces.clone();
    next[idx] = with_members(&next[idx], next_members);
    Ok(p.write(r, next))
}

/// `ownBundleOffer(identity, bundle)`.
fn own_offer(identity: Option<&Jv>, bundle: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(opt(identity, "deviceId")?.as_ref()) || !truthy(dot(identity, "publicKeyJwk")?.as_ref()) {
        return Ok(None);
    }
    let Some(bundle) = bundle.filter(|b| b.truthy()) else { return Ok(None) };
    // 3534g: the bundle is v2 (Olm keys under one account signature); a
    // mirrored v1 one of the Signal port is no offer any more.
    if !dot(Some(bundle), "v")?.is_some_and(|v| matches!(v, Jv::Num(n) if n == 2.0)) {
        return Ok(None);
    }
    if !same(dot(Some(bundle), "deviceId")?.as_ref(), dot(identity, "deviceId")?.as_ref()) {
        return Ok(None);
    }
    let mut o = Jv::obj();
    o.set("publicKeyJwk", dot(identity, "publicKeyJwk")?.unwrap_or(Jv::Null));
    o.set("bundle", bundle.clone());
    Ok(Some(Jv::Obj(o)))
}

/// `isSpaceBundleFrame(data)`.
fn is_frame(v: Option<&Jv>) -> bool {
    let Some(f) = v.filter(|f| f.truthy() && matches!(f, Jv::Obj(_) | Jv::Arr(_))) else { return false };
    let obj = |k: &str| f.get(k).is_some_and(|x| x.truthy() && matches!(x, Jv::Obj(_) | Jv::Arr(_)));
    f.get("type").is_some_and(|t| t.is_str(SPACE_BUNDLE_FRAME)) && nonempty_str(f.get("spaceId")) && nonempty_str(f.get("responderId")) && obj("publicKeyJwk") && obj("bundle")
}

/// `buildSpaceBundleFrame(spaceId, identity, bundle, reply)`.
fn build_frame(space: Option<&Jv>, identity: Option<&Jv>, bundle: Option<&Jv>, reply: Option<&Jv>) -> S<Jv> {
    if !truthy(space) {
        return Ok(Jv::Null);
    }
    let Some(offer) = own_offer(identity, bundle)? else { return Ok(Jv::Null) };
    if !truthy(identity) {
        return Ok(Jv::Null);
    }
    let mut o = Jv::obj();
    o.set("type", js::s(SPACE_BUNDLE_FRAME));
    o.set("spaceId", space.unwrap().clone());
    o.set("responderId", dot(identity, "deviceId")?.unwrap_or(Jv::Null));
    for (k, v) in offer.spread().iter() {
        o.set(k, v.clone());
    }
    if truthy(reply) {
        o.set("reply", Jv::Bool(true));
    }
    Ok(Jv::Obj(o))
}

fn accepted(peer: Option<Jv>, learned: Jv, wants: bool) -> Jv {
    let mut o = Jv::obj();
    o.set("peerId", peer.unwrap_or(Jv::Null));
    o.set("learned", learned);
    o.set("wantsReply", Jv::Bool(wants));
    Jv::Obj(o)
}

/// `acceptSpaceBundleFrame(data, expectedSpaceId, myDeviceId)`.
fn accept_frame(r: &mut Run, data: Option<&Jv>, expected: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let none = || accepted(None, Jv::Bool(false), false);
    if !is_frame(data) {
        return Ok(none());
    }
    let data = data.unwrap();
    if !truthy(expected) || !same(data.get("spaceId"), expected) {
        return Ok(none());
    }
    if !truthy(me) || same(data.get("responderId"), me) {
        return Ok(none());
    }
    let member = (|| -> S<bool> {
        let houses = super::store::load(r.cx);
        for h in &houses {
            if same(dot(Some(h), "id")?.as_ref(), expected) {
                return Ok(super::sync::members::is_member_device(dot(Some(h), "members")?.as_ref(), data.get("responderId"))?);
            }
        }
        Ok(false)
    })();
    match member {
        Ok(true) => {}
        Ok(false) | Err(Stop::Err(_)) => return Ok(none()),
        Err(Stop::Wait) => return Err(Stop::Wait),
    }
    let mut offer = Jv::obj();
    offer.set("publicKeyJwk", data.get("publicKeyJwk").cloned().unwrap_or(Jv::Null));
    offer.set("bundle", data.get("bundle").cloned().unwrap_or(Jv::Null));
    let peer = data.get("responderId").cloned().unwrap_or(Jv::Null);
    let Some(res) = learn(r, &peer, &Jv::Obj(offer)) else { return Ok(none()) };
    if !ok_of(&res) {
        return Ok(none());
    }
    let learned = res.get("learned").and_then(|v| Jv::parse(&v.to_string())).unwrap_or(Jv::Bool(false));
    let wants = !data.get("reply").is_some_and(|v| matches!(v, Jv::Bool(true)));
    Ok(accepted(Some(peer), learned, wants))
}

// ── the house's AL-H-ID (6.15) ──────────────────────────────────────────────

/// `normalizeSpaceAlId(raw)`.
fn normalize(r: &mut Run, raw: Option<&Jv>) -> Jv {
    r.ask.al_id(raw).map(Jv::Str).unwrap_or(Jv::Null)
}

/// `spaceAlIdCanonical(g)`.
fn canonical(g: Option<&Jv>) -> S<U16> {
    let mut out = u16s("space-al-id|");
    out.extend(roles::join(vec![tpl(dot(g, "space_id")?.as_ref()), tpl(dot(g, "founder_id")?.as_ref()), tpl(dot(g, "issued_at")?.as_ref()), tpl(dot(g, "al_id")?.as_ref())]));
    Ok(out)
}

fn num(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `createSpaceAlIdGrant(args)` (the founder path, and the founder's other device).
fn create_grant(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let founder = g("founderId")?;
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    let founder = founder.unwrap();
    let sibling = if !me.strict_eq(&founder) { roles::sibling_of(r, space.as_ref(), &founder)? } else { None };
    if !me.strict_eq(&founder) && sibling.is_none() {
        return Ok(Jv::Null);
    }
    let al_id = normalize(r, g("alId")?.as_ref());
    if !al_id.truthy() {
        return Ok(Jv::Null);
    }
    let allow_touch = matches!(g("allowTouch")?, Some(Jv::Bool(true)));
    let Some(cert) = roles::cert_of(r, sibling.as_ref(), allow_touch, &me)? else { return Ok(Jv::Null) };
    let now = num(g("issuedAt")?.as_ref()).unwrap_or(r.at);
    let prev = num(g("previousIssuedAt")?.as_ref()).filter(|n| n.is_finite()).unwrap_or(0.0);
    let issued = now.max(prev + 1.0);
    let mut base = Jv::obj();
    base.set("space_id", space.clone().unwrap_or(Jv::Null));
    base.set("al_id", al_id);
    base.set("issued_at", Jv::Num(issued));
    base.set("founder_id", founder);
    let base = Jv::Obj(base);
    let Some(sig) = roles::sign(r, &canonical(Some(&base))?, &me)? else { return Ok(Jv::Null) };
    let identity = match &sibling {
        Some(p) => p.get("identityPublicKeyJwk").cloned().unwrap_or(Jv::Null),
        None => my_key,
    };
    Ok(roles::record(base, "founder", identity, acct, cert, sig, None))
}

/// `verifySpaceAlIdGrant(grant, expected)`.
fn verify_grant(r: &mut Run, grant: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let Some(g) = grant.filter(|g| g.truthy()) else { return Ok(false) };
    let f = |k: &str| dot(Some(g), k);
    if !f("v")?.is_some_and(|v| matches!(v, Jv::Num(n) if n == 1.0)) {
        return Ok(false);
    }
    let (space, founder) = (dot(ex, "spaceId")?, dot(ex, "founderId")?);
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(false);
    }
    if !same(f("space_id")?.as_ref(), space.as_ref()) || !same(f("founder_id")?.as_ref(), founder.as_ref()) {
        return Ok(false);
    }
    let al = f("al_id")?;
    let norm = normalize(r, al.as_ref());
    if !same(Some(&norm), al.as_ref()) {
        return Ok(false);
    }
    let Some(issued) = num(f("issued_at")?.as_ref()).filter(|n| n.is_finite()) else { return Ok(false) };
    let now = num(dot(ex, "now")?.as_ref()).unwrap_or(r.at);
    if issued > now + FUTURE_TOLERANCE_MS || now - issued > SPACE_AL_ID_GRANT_MAX_AGE_MS {
        return Ok(false);
    }
    let canon = canonical(Some(g))?;
    Ok(r.chain(f("founder_id")?.as_ref(), f("founder_identity_public_key_jwk")?, f("founder_account_key_jwk")?, f("founder_account_key_cert")?, &canon, f("account_signature")?))
}

/// The grant's shape against a house and founder, without crypto.
fn grant_fits(g: Option<&Jv>, space: Option<&Jv>, founder: Option<&Jv>) -> S<bool> {
    let Some(g) = g.filter(|g| g.truthy()) else { return Ok(false) };
    if !dot(Some(g), "v")?.is_some_and(|v| matches!(v, Jv::Num(n) if n == 1.0)) {
        return Ok(false);
    }
    if !truthy(space) || !same(dot(Some(g), "space_id")?.as_ref(), space) {
        return Ok(false);
    }
    Ok(truthy(founder) && same(dot(Some(g), "founder_id")?.as_ref(), founder))
}

/// `spaceAlIdGrantIsCurrent(space, now)`.
fn is_current(r: &mut Run, space: Option<&Jv>, now: Option<&Jv>) -> S<bool> {
    let now = match now {
        None => r.at,
        Some(v) => pjs::number(Some(v)),
    };
    let g = opt(space, "alIdGrant")?;
    if !grant_fits(g.as_ref(), dot(space, "id")?.as_ref(), dot(space, "founderId")?.as_ref())? {
        return Ok(false);
    }
    let g = g.unwrap();
    let Some(issued) = num(g.get("issued_at")) else { return Ok(false) };
    if now - issued > SPACE_AL_ID_GRANT_RENEW_AFTER_MS {
        return Ok(false);
    }
    let al = normalize(r, dot(space, "alId")?.as_ref());
    Ok(al.truthy() && same(g.get("al_id"), Some(&al)))
}

/// `spaceAlIdForDisplay(space, myDeviceId)`.
pub(super) fn for_display(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let Some(space) = space.filter(|s| s.truthy()) else { return Ok(Jv::Null) };
    if truthy(me) && same(dot(Some(space), "founderId")?.as_ref(), me) {
        let own = normalize(r, dot(Some(space), "alId")?.as_ref());
        if own.truthy() {
            return Ok(own);
        }
    }
    let g = dot(Some(space), "alIdGrant")?;
    if !grant_fits(g.as_ref(), dot(Some(space), "id")?.as_ref(), dot(Some(space), "founderId")?.as_ref())? {
        return Ok(Jv::Null);
    }
    Ok(normalize(r, g.unwrap().get("al_id")))
}

/// `resolveIncomingSpaceAlIdGrant(args)`.
fn resolve_incoming(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let a = |k: &str| dot(args, k);
    let now = num(a("now")?.as_ref()).unwrap_or(r.at);
    let (space, founder, local) = (a("spaceId")?, a("founderId")?, a("localGrant")?);
    let local_fits = match local.as_ref().filter(|l| l.truthy()) {
        None => false,
        Some(l) => {
            dot(Some(l), "v")?.is_some_and(|v| matches!(v, Jv::Num(n) if n == 1.0))
                && same(dot(Some(l), "space_id")?.as_ref(), space.as_ref())
                && truthy(founder.as_ref())
                && same(dot(Some(l), "founder_id")?.as_ref(), founder.as_ref())
                && num(dot(Some(l), "issued_at")?.as_ref()).is_some_and(f64::is_finite)
                && {
                    let al = dot(Some(l), "al_id")?;
                    let n = normalize(r, al.as_ref());
                    same(Some(&n), al.as_ref())
                }
        }
    };
    let keep = |o: &mut crate::js::JsObject<Jv>| {
        if local_fits {
            o.set("alIdGrant", local.clone().unwrap());
        }
        o.set("via", js::s("local"));
    };
    let mut out = Jv::obj();
    let incoming = a("incomingGrant")?;
    let Some(inc) = incoming.as_ref().filter(|i| num(opt(Some(i), "issued_at").ok().flatten().as_ref()).is_some()) else {
        keep(&mut out);
        return Ok(Jv::Obj(out));
    };
    let inc_at = num(inc.get("issued_at")).unwrap();
    if local_fits && inc_at <= num(local.as_ref().and_then(|l| l.get("issued_at"))).unwrap_or(f64::NAN) {
        keep(&mut out);
        return Ok(Jv::Obj(out));
    }
    let mut ex = Jv::obj();
    if let Some(v) = space {
        ex.set("spaceId", v);
    }
    if let Some(v) = founder {
        ex.set("founderId", v);
    }
    ex.set("now", Jv::Num(now));
    if !verify_grant(r, Some(inc), Some(&Jv::Obj(ex)))? || r.retired(inc) {
        keep(&mut out);
        return Ok(Jv::Obj(out));
    }
    out.set("alIdGrant", inc.clone());
    out.set("via", js::s("incoming"));
    Ok(Jv::Obj(out))
}

// ── the ops ─────────────────────────────────────────────────────────────────

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let mut p = Pot::new();
    let out = match op {
        "isSpaceMemberAlIdMessage" => Jv::Bool(has_kind(a("payload")?.as_ref(), "space-member-al-id")),
        "isSpaceMemberNameMessage" => Jv::Bool(has_kind(a("payload")?.as_ref(), "space-member-name")),
        "isSpaceMemberSeenMessage" => Jv::Bool(has_kind(a("payload")?.as_ref(), "space-member-seen")),
        "publishSpaceAlId" => {
            let (s, me, al) = (a("spaceId")?, a("me")?, a("alId")?);
            let ret = publish_al_id(r, &mut p, s.as_ref(), me.as_ref(), al.as_ref())?;
            written(&p, Some(ret), None)
        }
        "rollBackAlId" => {
            let (s, d, st, pr) = (a("spaceId")?, a("deviceId")?, a("stamp")?, a("prev")?);
            roll_back_al_id(r, &mut p, s.as_ref(), d.as_ref(), st.as_ref(), pr.as_ref())?;
            written(&p, None, None)
        }
        "applyIncomingMemberAlId" => {
            let (pl, s, me) = (a("payload")?, a("senderDeviceId")?, a("me")?);
            let adopt = incoming_al_id(r, &mut p, pl.as_ref(), s.as_ref(), me.as_ref())?;
            written(&p, None, adopt.map(|v| ("adopt", v)))
        }
        "adoptRosterAlIdsIntoContacts" => {
            let (ms, o) = (a("members")?, a("opts")?);
            let opts = o.unwrap_or_else(|| Jv::Obj(Jv::obj()));
            adopt(r, ms.as_ref(), Some(&opts))?
        }
        "adoptStoredRosterAlIdsIntoContacts" => Jv::Arr(Vec::new()),
        "publishSpaceMemberName" => {
            let (s, me, pr, n) = (a("spaceId")?, a("me")?, a("profile")?, a("name")?);
            let ret = publish_name(r, &mut p, s.as_ref(), me.as_ref(), truthy(pr.as_ref()), n.as_ref())?;
            written(&p, Some(ret), None)
        }
        "rollBackName" => {
            let (s, d, st, pr) = (a("spaceId")?, a("deviceId")?, a("stamp")?, a("prev")?);
            roll_back_name(r, &mut p, s.as_ref(), d.as_ref(), st.as_ref(), pr.as_ref())?;
            written(&p, None, None)
        }
        "applyIncomingMemberName" => {
            let (pl, s, me) = (a("payload")?, a("senderDeviceId")?, a("me")?);
            let ret = incoming_name(r, &mut p, pl.as_ref(), s.as_ref(), me.as_ref())?;
            written(&p, Some(Jv::Bool(ret)), None)
        }
        "daysSinceLastSeen" => {
            let (mem, now) = (a("member")?, a("nowMs")?);
            let now = match now {
                None => r.at,
                Some(v) => pjs::number(Some(&v)),
            };
            days_since(r, mem.as_ref(), now)?
        }
        "markSpaceVisited" => {
            let (s, me) = (a("spaceId")?, a("me")?);
            let ret = mark_visited(r, &mut p, s.as_ref(), me.as_ref())?;
            written(&p, Some(ret), None)
        }
        "rollBackSeen" => {
            let (s, d, st, pr) = (a("spaceId")?, a("deviceId")?, a("stamp")?, a("prev")?);
            roll_back_seen(r, &mut p, s.as_ref(), d.as_ref(), st.as_ref(), pr.as_ref())?;
            written(&p, None, None)
        }
        "applyIncomingMemberSeen" => {
            let (pl, s) = (a("payload")?, a("senderDeviceId")?);
            incoming_seen(r, &mut p, pl.as_ref(), s.as_ref())?;
            written(&p, None, None)
        }
        "collectCleanupCandidates" => {
            let args = a("args")?;
            candidates(r, args.as_ref())?
        }
        "applyMemberCleanup" => {
            let args = a("args")?;
            apply_cleanup(r, args.as_ref())?
        }
        "computeBestMemberBundles" => {
            let (l, i) = (a("localMembers")?, a("incomingMembers")?);
            best_member_bundles(r, l.as_ref(), i.as_ref())?
        }
        "computeBestDeviceBundles" => {
            let (l, i, v) = (a("localMembers")?, a("incomingMembers")?, a("verifiedDevices")?);
            best_device_bundles(r, l.as_ref(), i.as_ref(), v.as_ref())?
        }
        "applyMemberBundles" => {
            let (mm, b, d) = (a("mergedMembers")?, a("best")?, a("deviceBundles")?);
            apply_bundles(mm.as_ref(), b.as_ref(), d.as_ref())?
        }
        "rememberMemberBundle" => {
            let (s, mem, o) = (a("spaceId")?, a("memberId")?, a("offer")?);
            Jv::Bool(remember(r, &mut p, s.as_ref(), mem.as_ref(), o.as_ref())?)
        }
        "isPeerBundleOffer" => Jv::Bool(is_offer(a("value")?.as_ref())),
        "ownBundleOffer" => {
            let (i, b) = (a("identity")?, a("bundle")?);
            own_offer(i.as_ref(), b.as_ref())?.unwrap_or(Jv::Null)
        }
        "isSpaceBundleFrame" => Jv::Bool(is_frame(a("data")?.as_ref())),
        "buildSpaceBundleFrame" => {
            let (s, i, b, re) = (a("spaceId")?, a("identity")?, a("bundle")?, a("reply")?);
            build_frame(s.as_ref(), i.as_ref(), b.as_ref(), re.as_ref())?
        }
        "acceptSpaceBundleFrame" => {
            let (d, e, me) = (a("data")?, a("expectedSpaceId")?, a("myDeviceId")?);
            accept_frame(r, d.as_ref(), e.as_ref(), me.as_ref())?
        }
        "normalizeSpaceAlId" => {
            let raw = a("raw")?;
            normalize(r, raw.as_ref())
        }
        "spaceAlIdCanonical" => {
            let g = a("g")?;
            Jv::Str(canonical(g.as_ref())?)
        }
        "createSpaceAlIdGrant" => {
            let args = a("args")?;
            create_grant(r, args.as_ref())?
        }
        "verifySpaceAlIdGrant" => {
            let (g, e) = (a("grant")?, a("expected")?);
            Jv::Bool(verify_grant(r, g.as_ref(), e.as_ref())?)
        }
        "spaceAlIdGrantIsCurrent" => {
            let (s, now) = (a("space")?, a("now")?);
            Jv::Bool(is_current(r, s.as_ref(), now.as_ref())?)
        }
        "spaceAlIdForDisplay" => {
            let (s, me) = (a("space")?, a("myDeviceId")?);
            for_display(r, s.as_ref(), me.as_ref())?
        }
        "resolveIncomingSpaceAlIdGrant" => {
            let args = a("args")?;
            resolve_incoming(r, args.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    let _ = (nonempty, type_err);
    Ok(Some(out))
}
