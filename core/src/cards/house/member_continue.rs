//! A house member continues under another of the person's own identities
//! (`space-member-continue.ts`, 3301 U1b; 4010t, card 6 6.141 part 3i): the
//! statement both identities sign with their account keys, its check, the
//! re-key of the house's roster, and the member's pending list.
//!
//! THE STATEMENT. `space-member-continue|<space>|<old>|<new>|<at>`, signed by
//! the account key of BOTH identities, each through its own chain (device id →
//! device key → account key, card 2). Its own prefix: no signature of another
//! statement of the same chain reads as this one. A stamp more than five
//! minutes ahead or more than 30 days old is refused (a pending statement is
//! sent again for that long, then dropped).
//!
//! THE RE-KEY keeps the person: role, roles, points, joinedAt and rewards stay
//! on the entry; what was proven for the old id (role grant, device proof,
//! bundle, AL-ID) goes; the old id gets the tombstone; rooms and channels that
//! name the old id name the new one. A house that asks for the full name keeps
//! the typed name.
//!
//! What only the web has is asked: card 2's `fullChain`
//! (`verifyAccountKeyChain`, in a batch) and, one at a time while the
//! statement is built, `cert(allowTouch, deviceId)` (the identity's account key
//! certificate, made on its first need), `accountKey(deviceId)` (its public
//! account key as JSON text), `sign(canonical, deviceId)`, `nameOf(deviceId)`
//! (its name and AL-ID as they stand in a house) and `bundle(deviceId)` (its
//! Signal bundle offer). The web keeps the identities, the soft-block question
//! to the server, the house sync to the founder and the change event.
//!
//! THE FOUNDER'S APPLY (4010z, part 3j) and THE MEMBER'S ANSWER: every check
//! of `applyContinuationOnce` and `applyContinuedOnce` in its order, the
//! re-key on the house as it stands at the end, the applied marks (the last
//! 200), the refusal kept on the pending statement. Asked one at a time, in
//! the web's order: `blocks(oldId, spaceId)` (the old id's soft blocks in this
//! house, `null` = no answer), `confirm(msg)` (the server's same-person check:
//! `ok`, `refused` or `unconfirmed`), `alId(raw)` (`normalizeAlId`),
//! `learnBundle(newId, bundle)`, `grant(spaceId, newId, roles)` (a role grant
//! signed without a touch, as JSON text), `founderDevice(space)` (a check: this device is a
//! founder device of the house as it stands), `mlsReg(spaceId)` and
//! `rebind(spaceId, toIdentityId, name)`. The one-copy guard, the answer to the
//! member, the reader list, sender keys, MLS and the state request stay on the
//! web.
//!
//! THE FOUNDER'S SEAT (4010aa, part 3k): whether a founder may continue as
//! another of his identities (3301cs), whether the seat may move to this
//! device of the founder's account (3510bh), the house after the seat moved
//! (founder id, hand-over and its chain — card 6's own `appendFounderTransferChain`
//! —, the old founder's grants gone), which houses' seats a leaving device
//! holds (the dead ones asked: `dead(spaceId)`), whether a removal may go on
//! (3510bz), and whom the new founder signs a role grant anew. The hand-over,
//! the server's approval and its roll-back, the signatures and MLS stay on the
//! web.

use super::js;
use super::roles::{tpl, Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 21] = [
    "spaceContinueCanonical", "isSpaceMemberContinueMessage", "isSpaceMemberContinuedMessage", "continueMemberInSpace",
    "buildContinueStatement", "verifyContinueStatement", "listPendingContinuations", "pendingContinuationOf",
    "dismissContinuation", "continueStart", "keepPending", "pendingToSend", "applyContinuation", "applyContinued",
    "founderContinueStart", "seatMoveStart", "founderSeatNext", "seatSpaceIds", "removalAfterSeatMoves", "resignTargets", "withGrants",
];
/// The ops that write the pending list, the house and the applied marks: their last round is an action.
pub const WRITERS: [&str; 5] = ["dismissContinuation", "keepPending", "pendingToSend", "applyContinuation", "applyContinued"];

/// `FUTURE_TOLERANCE_MS` of the statement's stamp.
const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `MAX_STATEMENT_AGE_MS`: a pending statement is sent again for this long.
const MAX_STATEMENT_AGE_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// `MAX_NAME_LENGTH` of the new identity's name in the house.
const MAX_NAME_LENGTH: usize = 200;
/// The founder's applied marks keep the last this many.
const MAX_APPLIED: usize = 200;

/// `spaceContinueCanonical(spaceId, oldId, newId, at)`.
fn canonical(space: Option<&Jv>, old: Option<&Jv>, new: Option<&Jv>, at: Option<&Jv>) -> U16 {
    let mut out = u16s("space-member-continue|");
    for (i, v) in [space, old, new, at].into_iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b'|'));
        }
        out.extend(tpl(v));
    }
    out
}

/// `!!p && typeof p === 'object' && p.kind === kind`.
pub(super) fn is_kind(p: Option<&Jv>, kind: &str) -> bool {
    matches!(p, Some(Jv::Obj(_)) | Some(Jv::Arr(_))) && p.and_then(|v| v.get("kind")).is_some_and(|k| k.is_str(kind))
}

/// `ids ? Array.from(new Set(ids.map(swap))) : ids`.
fn swap_list(ids: Option<Jv>, old: &Jv, new: &Jv) -> S<Option<Jv>> {
    let Some(ids) = ids.filter(|v| v.truthy()) else { return Ok(None) };
    let mut out: Vec<Jv> = Vec::new();
    for id in mapped(&ids)? {
        let id = if id.strict_eq(old) { new.clone() } else { id };
        if !out.iter().any(|x| same(Some(x), Some(&id))) {
            out.push(id);
        }
    }
    Ok(Some(Jv::Arr(out)))
}

/// The elements `ids.map` walks; anything without `map` throws.
fn mapped(v: &Jv) -> S<Vec<Jv>> {
    match v {
        Jv::Arr(a) => Ok(a.clone()),
        _ => Err(crate::jsv::jv::type_error("ids.map is not a function").into()),
    }
}

/// `list.includes(x)`.
fn includes(list: &Jv, x: &Jv) -> S<bool> {
    match list {
        Jv::Arr(a) => Ok(a.iter().any(|v| same(Some(v), Some(x)))),
        Jv::Str(s) => Ok(x.as_str().is_some_and(|n| s.windows(n.len().max(1)).any(|w| w == n) || n.is_empty())),
        _ => Err(crate::jsv::jv::type_error("includes is not a function").into()),
    }
}

/// `chs?.map(ch => ch.excludedMemberIds?.includes(old) ? {...ch, excludedMemberIds: swapList(…)} : ch)`.
fn swap_channels(chs: Option<Jv>, old: &Jv, new: &Jv) -> S<Option<Jv>> {
    let Some(chs) = chs.filter(|v| !matches!(v, Jv::Null)) else { return Ok(None) };
    let mut out = Vec::new();
    for ch in mapped(&chs)? {
        let ex = opt(Some(&ch), "excludedMemberIds")?;
        let hit = match ex.as_ref().filter(|v| !matches!(v, Jv::Null)) {
            Some(list) => includes(list, old)?,
            None => false,
        };
        if hit {
            let mut c = ch.spread();
            match swap_list(ex, old, new)? {
                Some(v) => c.set("excludedMemberIds", v),
                None => {
                    c.remove("excludedMemberIds");
                }
            }
            out.push(Jv::Obj(c));
        } else {
            out.push(ch);
        }
    }
    Ok(Some(Jv::Arr(out)))
}

fn put(o: &mut crate::js::JsObject<Jv>, k: &str, v: Option<Jv>) {
    match v {
        Some(v) => o.set(k, v),
        None => {
            o.remove(k);
        }
    }
}

/// `continueMemberInSpace(space, oldId, newId, patch)`: `None` = `null`.
fn rekey(r: &mut Run, space: &Jv, old: Option<&Jv>, new: Option<&Jv>, patch: Option<&Jv>) -> S<Option<Jv>> {
    let members = js::or(dot(Some(space), "members")?.as_ref(), Jv::Arr(Vec::new()));
    let mut row = None;
    for m in mapped(&members)? {
        if same(dot(Some(&m), "deviceId")?.as_ref(), old) {
            row = Some(m);
            break;
        }
    }
    let Some(row) = row else { return Ok(None) };
    if !truthy(new) || same(old, new) {
        return Ok(None);
    }
    let (old, new) = (old.cloned().unwrap_or(Jv::Null), new.cloned().unwrap_or(Jv::Null));
    let mut kept = row.spread();
    for k in ["roleGrant", "memberDevices", "signalBundle", "alId", "alIdAt", "is_child"] {
        kept.remove(k);
    }
    let at = dot(patch, "at")?;
    let name = dot(patch, "displayName")?;
    let al = dot(patch, "alId")?;
    let keep_name = dot(Some(space), "joinIdentityRequirement")?.is_some_and(|v| v.is_str("fullName"))
        || !truthy(dot(Some(&row), "displayName")?.as_ref())
        || !truthy(name.as_ref());
    kept.set("deviceId", new.clone());
    put(&mut kept, "updatedAt", at.clone());
    if !keep_name {
        // `wireName(value)`: a string as it is, anything else empty.
        let n = match name {
            Some(Jv::Str(s)) => Jv::Str(s),
            _ => Jv::s(""),
        };
        kept.set("displayName", n);
        put(&mut kept, "displayNameAt", at.clone());
    }
    if truthy(al.as_ref()) {
        put(&mut kept, "alId", al);
        put(&mut kept, "alIdAt", at.clone());
    }
    let next_row = Jv::Obj(kept);
    let mut list = Vec::new();
    for m in mapped(&members)? {
        let id = dot(Some(&m), "deviceId")?;
        if same(id.as_ref(), Some(&new)) {
            continue;
        }
        list.push(if same(dot(Some(&m), "deviceId")?.as_ref(), Some(&old)) { next_row.clone() } else { m });
    }
    let mut out = space.spread();
    out.set("members", Jv::Arr(list));
    let removed = dot(Some(space), "removedMembers")?;
    let cleared = super::sync::roster::without_device(removed.as_ref(), Some(&new))?;
    let tombs = super::sync::roster::add_removed(&mut *r.ask, r.at, Some(&Jv::Arr(cleared)), Some(old.clone()), at)?;
    out.set("removedMembers", Jv::Arr(tombs));
    let chans = dot(Some(space), "channels")?;
    let swapped = swap_channels(chans.clone(), &old, &new)?;
    put(&mut out, "channels", swapped.or(chans));
    let rooms = js::or(dot(Some(space), "rooms")?.as_ref(), Jv::Arr(Vec::new()));
    let mut next_rooms = Vec::new();
    for room in mapped(&rooms)? {
        let mut o = room.spread();
        let ids = swap_list(dot(Some(&room), "memberIds")?, &old, &new)?;
        o.set("memberIds", ids.unwrap_or(Jv::Arr(Vec::new())));
        for k in ["creatorId", "moderatorId"] {
            if same(dot(Some(&room), k)?.as_ref(), Some(&old)) {
                o.set(k, new.clone());
            }
        }
        let rc = dot(Some(&room), "channels")?;
        let swapped = swap_channels(rc.clone(), &old, &new)?;
        put(&mut o, "channels", swapped.or(rc));
        next_rooms.push(Jv::Obj(o));
    }
    out.set("rooms", Jv::Arr(next_rooms));
    Ok(Some(Jv::Obj(out)))
}

// ── the statement ───────────────────────────────────────────────────────────

/// `signSide(identity, canonical, allowTouch)`.
fn sign_side(r: &mut Run, identity: Option<&Jv>, canonical: &[u16], touch: &Jv) -> S<Option<Jv>> {
    let jwk = dot(identity, "publicKeyJwk")?;
    if !truthy(jwk.as_ref()) {
        return Ok(None);
    }
    let id = dot(identity, "deviceId")?;
    let cert = r.step("cert", vec![arg_text(Some(touch)), arg_text(id.as_ref())])?;
    let account = r.step_text("accountKey", vec![arg_text(id.as_ref())])?;
    if !cert.truthy() || !account.truthy() {
        return Ok(None);
    }
    let sig = r.step("sign", vec![arg_text(Some(&Jv::Str(canonical.to_vec()))), arg_text(id.as_ref())])?;
    if !sig.truthy() {
        return Ok(None);
    }
    let mut o = Jv::obj();
    o.set("device_id", id.unwrap_or(Jv::Null));
    o.set("identity_public_key_jwk", jwk.unwrap_or(Jv::Null));
    o.set("account_key_jwk", account);
    o.set("account_key_cert", cert);
    o.set("account_signature", sig);
    Ok(Some(Jv::Obj(o)))
}

/// `buildContinueStatement({spaceId, from, to, allowTouch, now})`.
fn build(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let at = match dot(args, "now")? {
        Some(Jv::Num(n)) => Jv::Num(n),
        _ => Jv::Num(r.at),
    };
    let (space, from, to) = (dot(args, "spaceId")?, dot(args, "from")?, dot(args, "to")?);
    let canon = canonical(space.as_ref(), dot(from.as_ref(), "deviceId")?.as_ref(), dot(to.as_ref(), "deviceId")?.as_ref(), Some(&at));
    let touch = js::or(dot(args, "allowTouch")?.as_ref(), Jv::Bool(true));
    let Some(old) = sign_side(r, from.as_ref(), &canon, &touch)? else { return Ok(Jv::Null) };
    let Some(next) = sign_side(r, to.as_ref(), &canon, &touch)? else { return Ok(Jv::Null) };
    let to_id = dot(to.as_ref(), "deviceId")?;
    let named = r.step_text("nameOf", vec![arg_text(to_id.as_ref())])?;
    let bundle = r.step_text("bundle", vec![arg_text(to_id.as_ref())])?;
    let mut o = Jv::obj();
    o.set("kind", Jv::s("space-member-continue"));
    o.set("v", Jv::Num(1.0));
    o.set("space_id", space.unwrap_or(Jv::Null));
    o.set("at", at);
    o.set("old", old);
    o.set("next", next);
    o.set("next_name", named.get("name").cloned().unwrap_or(Jv::s("")));
    if let Some(al) = named.get("alId").filter(|v| v.truthy()) {
        o.set("next_al_id", al.clone());
    }
    if bundle.truthy() {
        o.set("next_bundle", bundle);
    }
    Ok(Jv::Obj(o))
}

/// `verifyContinueStatement(msg, now)`: both halves hold.
fn verify(r: &mut Run, msg: Option<&Jv>, now: f64) -> S<bool> {
    if !truthy(msg) || !dot(msg, "v")?.is_some_and(|v| v.strict_eq(&Jv::Num(1.0))) {
        return Ok(false);
    }
    let space = dot(msg, "space_id")?;
    if !matches!(&space, Some(Jv::Str(s)) if !s.is_empty()) {
        return Ok(false);
    }
    let at = match dot(msg, "at")? {
        Some(Jv::Num(n)) if n.is_finite() => n,
        _ => return Ok(false),
    };
    if at > now + FUTURE_TOLERANCE_MS || at < now - MAX_STATEMENT_AGE_MS {
        return Ok(false);
    }
    let (old, next) = (dot(msg, "old")?, dot(msg, "next")?);
    let (old_id, new_id) = (opt(old.as_ref(), "device_id")?, opt(next.as_ref(), "device_id")?);
    match (&old_id, &new_id) {
        (Some(Jv::Str(a)), Some(Jv::Str(b))) if !a.is_empty() && !b.is_empty() && a != b => {}
        _ => return Ok(false),
    }
    let canon = canonical(space.as_ref(), old_id.as_ref(), new_id.as_ref(), Some(&Jv::Num(at)));
    for side in [old.as_ref(), next.as_ref()] {
        let args = vec![
            arg_text(dot(side, "device_id")?.as_ref()),
            arg_text(dot(side, "identity_public_key_jwk")?.as_ref()),
            arg_text(dot(side, "account_key_jwk")?.as_ref()),
            arg_text(dot(side, "account_key_cert")?.as_ref()),
            arg_text(Some(&Jv::Str(canon.clone()))),
            arg_text(dot(side, "account_signature")?.as_ref()),
        ];
        if !r.check("fullChain", args) {
            return Ok(false);
        }
    }
    Ok(true)
}

// ── the pending list ────────────────────────────────────────────────────────

fn read_pending(r: &Run) -> Vec<Jv> {
    match pjs::read(r.cx, &crate::doors::keys::AREGOLAND_SPACE_CONTINUE_PENDING).as_deref().map(Jv::parse).unwrap_or(Some(Jv::Arr(Vec::new()))) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `writePending(list)`: the event is the web's.
fn write_pending(r: &mut Run, list: Vec<Jv>) -> bool {
    if !r.write || r.ask.needs() {
        return true;
    }
    pjs::write(r.cx, &crate::doors::keys::AREGOLAND_SPACE_CONTINUE_PENDING, &Jv::Arr(list).text())
}

/// `pendingContinuationOf(spaceId)`.
fn pending_of(r: &Run, space: Option<&Jv>) -> S<Option<Jv>> {
    for p in read_pending(r) {
        if same(dot(Some(&p), "spaceId")?.as_ref(), space) {
            return Ok(Some(p));
        }
    }
    Ok(None)
}

/// `readPending().filter(p => p.spaceId !== spaceId)`.
fn others(r: &Run, space: Option<&Jv>) -> S<Vec<Jv>> {
    let mut out = Vec::new();
    for p in read_pending(r) {
        if !same(dot(Some(&p), "spaceId")?.as_ref(), space) {
            out.push(p);
        }
    }
    Ok(out)
}

/// `readRawSpaces().find(s => s?.id === spaceId)`.
fn house_of(r: &Run, space: Option<&Jv>) -> S<Option<Jv>> {
    let all = match pjs::read(r.cx, &crate::doors::keys::AREGOLAND_SPACES).as_deref().map(Jv::parse).unwrap_or(Some(Jv::Arr(Vec::new()))) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    for h in all {
        if same(opt(Some(&h), "id")?.as_ref(), space) {
            return Ok(Some(h));
        }
    }
    Ok(None)
}

/// `startSpaceContinuation`'s questions before anything is asked or signed:
/// `not-possible`, `waiting` (one is pending already) or `go`.
fn start(r: &Run, space: Option<&Jv>, from: Option<&Jv>, to: Option<&Jv>) -> S<&'static str> {
    let house = house_of(r, space)?;
    let Some(house) = house.filter(|h| h.truthy()) else { return Ok("not-possible") };
    if !truthy(from) || !truthy(to) || same(from, to) {
        return Ok("not-possible");
    }
    if !truthy(dot(Some(&house), "founderId")?.as_ref()) || crate::cards::account::founder::is_sender(Some(&house), from)? {
        return Ok("not-possible");
    }
    let members = js::or(dot(Some(&house), "members")?.as_ref(), Jv::Arr(Vec::new()));
    let mut member = false;
    for m in mapped(&members)? {
        if same(dot(Some(&m), "deviceId")?.as_ref(), from) {
            member = true;
            break;
        }
    }
    if !member {
        return Ok("not-possible");
    }
    let pending = pending_of(r, space)?;
    if pending.is_some_and(|p| p.truthy() && !truthy(p.get("refused"))) {
        return Ok("waiting");
    }
    Ok("go")
}

/// `sendPendingContinuation`'s questions: `{to, message}` to send to the
/// founder, else `{dropped}` (`true` when an old one went).
fn to_send(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let not = |dropped: bool| {
        let mut o = Jv::obj();
        o.set("dropped", Jv::Bool(dropped));
        Jv::Obj(o)
    };
    let pending = pending_of(r, space)?;
    let Some(pending) = pending.filter(|p| p.truthy() && !truthy(p.get("refused"))) else { return Ok(not(false)) };
    let house = house_of(r, space)?;
    let founder = opt(house.as_ref(), "founderId")?;
    if !truthy(founder.as_ref()) {
        return Ok(not(false));
    }
    let message = dot(Some(&pending), "message")?;
    let at = pjs::number(dot(message.as_ref(), "at")?.as_ref());
    if at < r.at - MAX_STATEMENT_AGE_MS {
        let rest = others(r, space)?;
        write_pending(r, rest);
        return Ok(not(true));
    }
    if !same(me, dot(dot(message.as_ref(), "old")?.as_ref(), "device_id")?.as_ref()) {
        return Ok(not(false));
    }
    let mut o = Jv::obj();
    o.set("to", founder.unwrap_or(Jv::Null));
    o.set("message", message.unwrap_or(Jv::Null));
    Ok(Jv::Obj(o))
}

// ── the founder's apply and the member's answer (4010z) ─────────────────────

pub(super) fn mark_of(msg: Option<&Jv>) -> S<U16> {
    let mut k = tpl(dot(msg, "space_id")?.as_ref());
    for part in [dot(dot(msg, "old")?.as_ref(), "device_id")?, dot(dot(msg, "next")?.as_ref(), "device_id")?, dot(msg, "at")?] {
        k.push(u16::from(b'|'));
        k.extend(tpl(part.as_ref()));
    }
    Ok(k)
}

fn read_applied(r: &Run) -> Vec<Jv> {
    match pjs::read(r.cx, &crate::doors::keys::AREGOLAND_SPACE_CONTINUE_APPLIED).as_deref().map(Jv::parse).unwrap_or(Some(Jv::Arr(Vec::new()))) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `writeSpace(next)`: the house replaced in the raw list; `false` when it is gone or not stored.
fn write_space(r: &mut Run, next: &Jv) -> S<bool> {
    let mut all = match pjs::read(r.cx, &crate::doors::keys::AREGOLAND_SPACES).as_deref().map(Jv::parse).unwrap_or(Some(Jv::Arr(Vec::new()))) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    let id = dot(Some(next), "id")?;
    let mut at = None;
    for (i, h) in all.iter().enumerate() {
        if same(opt(Some(h), "id")?.as_ref(), id.as_ref()) {
            at = Some(i);
            break;
        }
    }
    let Some(i) = at else { return Ok(false) };
    all[i] = next.clone();
    if !r.write || r.ask.needs() {
        return Ok(true);
    }
    Ok(pjs::write(r.cx, &crate::doors::keys::AREGOLAND_SPACES, &Jv::Arr(all).text()))
}

fn result(ret: &str, reply: Option<(&str, Option<&str>)>) -> Jv {
    let mut o = Jv::obj();
    o.set("ret", Jv::s(ret));
    if let Some((status, reason)) = reply {
        o.set("reply", Jv::s(status));
        if let Some(why) = reason {
            o.set("reason", Jv::s(why));
        }
    }
    Jv::Obj(o)
}

/// The patch of a re-key: `{ displayName, alId, at }` with the undefined ones left out.
fn patch_of(name: Option<Jv>, al: Jv, at: &str) -> Jv {
    let mut p = Jv::obj();
    if let Some(n) = name {
        p.set("displayName", n);
    }
    if al.truthy() {
        p.set("alId", al);
    }
    p.set("at", Jv::s(at));
    Jv::Obj(p)
}

/// `applyContinuationOnce(msg)` on the founder's device; `acts` = `actsForFounder` on the house as read.
fn apply_continuation(r: &mut Run, msg: Option<&Jv>, me: Option<&Jv>, acts: bool) -> S<Jv> {
    let space = dot(msg, "space_id")?;
    let house = house_of(r, space.as_ref())?;
    let Some(house) = house.filter(|h| h.truthy()) else { return Ok(result("ignored", None)) };
    if !truthy(me) || !acts {
        return Ok(result("ignored", None));
    }
    let old_id = dot(dot(msg, "old")?.as_ref(), "device_id")?;
    let new_id = dot(dot(msg, "next")?.as_ref(), "device_id")?;
    let mark = Jv::Str(mark_of(msg)?);
    if read_applied(r).iter().any(|k| k.strict_eq(&mark)) {
        return Ok(result("confirmed-again", Some(("done", None))));
    }
    if !verify(r, msg, r.at)? {
        return Ok(result("refused", Some(("refused", Some("invalid")))));
    }
    if same(old_id.as_ref(), dot(Some(&house), "founderId")?.as_ref()) {
        return Ok(result("refused", Some(("refused", Some("founder")))));
    }
    let members = js::or(dot(Some(&house), "members")?.as_ref(), Jv::Arr(Vec::new()));
    let ids: Vec<Option<Jv>> = mapped(&members)?.iter().map(|m| dot(Some(m), "deviceId")).collect::<Result<_, _>>()?;
    if !ids.iter().any(|d| same(d.as_ref(), old_id.as_ref())) {
        return Ok(result("refused", Some(("refused", Some("not-member")))));
    }
    let removed = js::or(dot(Some(&house), "removedMembers")?.as_ref(), Jv::Arr(Vec::new()));
    let mut tomb = false;
    for t in mapped(&removed)? {
        if same(dot(Some(&t), "deviceId")?.as_ref(), new_id.as_ref()) {
            tomb = true;
            break;
        }
    }
    if ids.iter().any(|d| same(d.as_ref(), new_id.as_ref())) || tomb {
        return Ok(result("refused", Some(("refused", Some("taken")))));
    }
    let blocks = r.step("blocks", vec![arg_text(old_id.as_ref()), arg_text(dot(Some(&house), "id")?.as_ref())])?;
    match &blocks {
        Jv::Arr(b) if b.is_empty() => {}
        Jv::Arr(_) => return Ok(result("refused", Some(("refused", Some("blocked"))))),
        _ => return Ok(result("retry-later", None)),
    }
    match r.step("confirm", vec![arg_text(msg)])? {
        v if v.is_str("ok") => {}
        v if v.is_str("refused") => return Ok(result("refused", Some(("refused", Some("invalid"))))),
        _ => return Ok(result("retry-later", None)),
    }
    let name = match dot(msg, "next_name")? {
        Some(Jv::Str(t)) => {
            let t = crate::jsv::text::trim(&t);
            Jv::Str(t[..t.len().min(MAX_NAME_LENGTH)].to_vec())
        }
        _ => Jv::s(""),
    };
    let al = r.step("alId", vec![arg_text(Some(&js::or(dot(msg, "next_al_id")?.as_ref(), Jv::Null)))])?;
    let at = crate::js::iso(r.at as i64);
    let name = name.truthy().then_some(name);
    let patch = patch_of(name, al, &at);
    let Some(next) = rekey(r, &house, old_id.as_ref(), new_id.as_ref(), Some(&patch))? else { return Ok(result("ignored", None)) };
    if let Some(b) = dot(msg, "next_bundle")?.filter(|b| b.truthy()) {
        r.step("learnBundle", vec![arg_text(new_id.as_ref()), arg_text(Some(&b))])?;
    }
    let mut row = None;
    for m in mapped(&js::or(dot(Some(&next), "members")?.as_ref(), Jv::Arr(Vec::new())))? {
        if same(dot(Some(&m), "deviceId")?.as_ref(), new_id.as_ref()) {
            row = Some(m);
            break;
        }
    }
    let roles = match &row {
        Some(m) => super::sync::members::role_list(m)?,
        None => Jv::Arr(Vec::new()),
    };
    let mut grant = Jv::Null;
    if row.is_some() && mapped(&roles)?.iter().any(|x| !x.is_str("guest") && !x.is_str("founder")) {
        grant = r.step_text("grant", vec![arg_text(dot(Some(&next), "id")?.as_ref()), arg_text(new_id.as_ref()), arg_text(Some(&roles))])?;
    }
    // The house as it stands now (3347n), and this device still a founder device of it.
    let latest = house_of(r, space.as_ref())?;
    let Some(latest) = latest.filter(|h| h.truthy()) else { return Ok(result("ignored", None)) };
    if !r.check("founderDevice", vec![arg_text(Some(&latest))]) {
        return Ok(result("ignored", None));
    }
    let Some(mut next) = rekey(r, &latest, old_id.as_ref(), new_id.as_ref(), Some(&patch))? else { return Ok(result("ignored", None)) };
    if grant.truthy() {
        let mut list = Vec::new();
        let mut same_roles = false;
        for m in mapped(&js::or(dot(Some(&next), "members")?.as_ref(), Jv::Arr(Vec::new())))? {
            if same(dot(Some(&m), "deviceId")?.as_ref(), new_id.as_ref()) {
                same_roles = super::sync::members::role_list(&m)?.text() == roles.text();
            }
            list.push(m);
        }
        if same_roles {
            let list = list
                .into_iter()
                .map(|m| -> S<Jv> {
                    if same(dot(Some(&m), "deviceId")?.as_ref(), new_id.as_ref()) {
                        let mut o = m.spread();
                        o.set("roleGrant", grant.clone());
                        Ok(Jv::Obj(o))
                    } else {
                        Ok(m)
                    }
                })
                .collect::<S<Vec<Jv>>>()?;
            let mut o = next.spread();
            o.set("members", Jv::Arr(list));
            next = Jv::Obj(o);
        }
    }
    if !write_space(r, &next)? {
        return Ok(result("retry-later", None));
    }
    let mut marks: Vec<Jv> = read_applied(r).into_iter().filter(|k| !k.strict_eq(&mark)).collect();
    marks.push(mark);
    let cut = marks.len().saturating_sub(MAX_APPLIED);
    let marks = marks.split_off(cut);
    if r.write && !r.ask.needs() {
        pjs::write(r.cx, &crate::doors::keys::AREGOLAND_SPACE_CONTINUE_APPLIED, &Jv::Arr(marks).text());
    }
    let mut out = result("applied", Some(("done", None)));
    if let Jv::Obj(o) = &mut out {
        o.set("space", next);
    }
    Ok(out)
}

/// `applyContinuedOnce(msg, senderDeviceId)` on the member's device:
/// `{ret, oldRegistration?, founderId?}`.
fn apply_continued(r: &mut Run, msg: Option<&Jv>, sender: Option<&Jv>) -> S<Jv> {
    let no = |ret: bool| {
        let mut o = Jv::obj();
        o.set("ret", Jv::Bool(ret));
        Jv::Obj(o)
    };
    let space = dot(msg, "space_id")?;
    let house = house_of(r, space.as_ref())?;
    let founder = opt(house.as_ref(), "founderId")?;
    if !truthy(founder.as_ref()) || !same(sender, founder.as_ref()) {
        return Ok(no(false));
    }
    let house = house.unwrap_or(Jv::Null);
    let pending = pending_of(r, space.as_ref())?;
    let Some(pending) = pending.filter(|p| p.truthy() && !truthy(p.get("refused"))) else { return Ok(no(false)) };
    let m = dot(Some(&pending), "message")?;
    if !same(dot(dot(m.as_ref(), "old")?.as_ref(), "device_id")?.as_ref(), dot(msg, "old_id")?.as_ref())
        || !same(dot(dot(m.as_ref(), "next")?.as_ref(), "device_id")?.as_ref(), dot(msg, "new_id")?.as_ref())
        || !same(dot(m.as_ref(), "at")?.as_ref(), dot(msg, "at")?.as_ref())
    {
        return Ok(no(false));
    }
    let status = dot(msg, "status")?;
    if status.as_ref().is_some_and(|s| s.is_str("refused")) {
        let why = js::or(dot(msg, "reason")?.as_ref(), Jv::s("invalid"));
        let mut list = Vec::new();
        for p in read_pending(r) {
            if same(dot(Some(&p), "spaceId")?.as_ref(), space.as_ref()) {
                let mut o = p.spread();
                o.set("refused", why.clone());
                list.push(Jv::Obj(o));
            } else {
                list.push(p);
            }
        }
        write_pending(r, list);
        return Ok(no(true));
    }
    if !status.as_ref().is_some_and(|s| s.is_str("done")) {
        return Ok(no(false));
    }
    let reg = r.step("mlsReg", vec![arg_text(space.as_ref())])?;
    r.step("rebind", vec![arg_text(space.as_ref()), arg_text(dot(Some(&pending), "toIdentityId")?.as_ref()), arg_text(dot(Some(&house), "name")?.as_ref())])?;
    let latest = house_of(r, space.as_ref())?.unwrap_or(house);
    let name = dot(m.as_ref(), "next_name")?.filter(|n| n.truthy());
    let al = r.step("alId", vec![arg_text(Some(&js::or(dot(m.as_ref(), "next_al_id")?.as_ref(), Jv::Null)))])?;
    let at = crate::js::iso(r.at as i64);
    let patch = patch_of(name, al, &at);
    if let Some(next) = rekey(r, &latest, dot(msg, "old_id")?.as_ref(), dot(msg, "new_id")?.as_ref(), Some(&patch))? {
        write_space(r, &next)?;
    }
    let rest = others(r, space.as_ref())?;
    write_pending(r, rest);
    let mut o = Jv::obj();
    o.set("ret", Jv::Bool(true));
    o.set("oldRegistration", reg);
    o.set("founderId", founder.unwrap_or(Jv::Null));
    Ok(Jv::Obj(o))
}

// ── the founder's seat (4010aa) ─────────────────────────────────────────────

/// `founderContinueStart(space, fromId, toId)`.
fn founder_continue_start(space: Option<&Jv>, from: Option<&Jv>, to: Option<&Jv>) -> S<&'static str> {
    if !truthy(space) || !truthy(from) || !truthy(to) || same(from, to) {
        return Ok("not-possible");
    }
    if !same(dot(space, "founderId")?.as_ref(), from) {
        return Ok("not-possible");
    }
    for m in mapped(&js::or(dot(space, "members")?.as_ref(), Jv::Arr(Vec::new())))? {
        if same(dot(Some(&m), "deviceId")?.as_ref(), to) {
            return Ok("not-possible");
        }
    }
    Ok("go")
}

/// `seatMoveStart(space, meId, founderDevice)`.
fn seat_move_start(space: Option<&Jv>, me: Option<&Jv>, founder_device: bool) -> S<Jv> {
    let founder = opt(space, "founderId")?;
    let mut o = Jv::obj();
    if !truthy(founder.as_ref()) || !truthy(me) || same(founder.as_ref(), me) {
        o.set("go", Jv::Bool(false));
        o.set("why", Jv::s("no house, no identity or already founder"));
    } else if !founder_device {
        o.set("go", Jv::Bool(false));
        o.set("why", Jv::s("not a founder device"));
    } else {
        o.set("go", Jv::Bool(true));
        o.set("oldId", founder.unwrap_or(Jv::Null));
    }
    Ok(Jv::Obj(o))
}

/// `founderSeatNext(space, rekeyed, newFounderId, handOver, at)`.
fn founder_seat_next(space: Option<&Jv>, rekeyed: &Jv, to: Option<Jv>, hand: Option<Jv>, at: Option<Jv>) -> S<Jv> {
    let chain = dot(space, "founderTransferChain")?;
    let links = vec![dot(space, "founderTransfer")?, hand.clone()];
    let joined = super::roles::append_chain(chain.as_ref(), &links, dot(space, "id")?.as_ref())?;
    let mut o = rekeyed.spread();
    put(&mut o, "founderId", to);
    put(&mut o, "founderTransfer", hand);
    o.set("founderTransferChain", Jv::Arr(joined));
    put(&mut o, "founderLastSeen", at);
    let mut members = Vec::new();
    for m in mapped(&dot(Some(rekeyed), "members")?.unwrap_or(Jv::Null))? {
        let mut e = m.spread();
        e.remove("roleGrant");
        members.push(Jv::Obj(e));
    }
    o.set("members", Jv::Arr(members));
    Ok(Jv::Obj(o))
}

/// `seatSpaceIds(spaces, leavingId, dead)`.
fn seat_space_ids(r: &mut Run, spaces: Option<&Jv>, leaving: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    let list = match spaces {
        Some(Jv::Arr(a)) => a.clone(),
        _ => return Err(crate::jsv::jv::type_error("spaces is not iterable").into()),
    };
    for sp in list {
        let id = opt(Some(&sp), "id")?;
        if !truthy(id.as_ref()) || !same(dot(Some(&sp), "founderId")?.as_ref(), leaving) {
            continue;
        }
        if r.check("dead", vec![arg_text(id.as_ref())]) {
            continue;
        }
        out.push(id.unwrap_or(Jv::Null));
    }
    Ok(Jv::Arr(out))
}

/// `removalAfterSeatMoves(outcome, removeAnyway)`.
fn removal(outcome: Option<&Jv>, anyway: bool) -> S<&'static str> {
    if truthy(dot(outcome, "ok")?.as_ref()) {
        return Ok("go");
    }
    if super::sync::members::length(dot(outcome, "unreachable")?.as_ref())? > 0.0 {
        return Ok("retry");
    }
    Ok(if anyway { "go" } else { "ask" })
}

/// `resignTargets(space, meId)`.
pub(super) fn resign_targets(space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    for m in mapped(&dot(space, "members")?.unwrap_or(Jv::Null))? {
        let id = dot(Some(&m), "deviceId")?;
        if same(id.as_ref(), me) {
            continue;
        }
        let roles = super::sync::members::role_list(&m)?;
        if !mapped(&roles)?.iter().any(|x| !x.is_str("guest") && !x.is_str("founder")) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("deviceId", id.unwrap_or(Jv::Null));
        o.set("roles", roles);
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out))
}

/// `withGrants(space, grants)`.
fn with_grants(space: Option<&Jv>, grants: Option<&Jv>) -> S<Jv> {
    let mut members = Vec::new();
    for m in mapped(&dot(space, "members")?.unwrap_or(Jv::Null))? {
        let id = tpl(dot(Some(&m), "deviceId")?.as_ref());
        let key = String::from_utf16_lossy(&id);
        match grants.and_then(|g| match g {
            Jv::Obj(o) => o.get(&key).cloned(),
            _ => None,
        }) {
            Some(g) => {
                let mut e = m.spread();
                e.set("roleGrant", g);
                members.push(Jv::Obj(e));
            }
            None => members.push(m),
        }
    }
    let mut o = space.map(Jv::spread).unwrap_or_default();
    o.set("members", Jv::Arr(members));
    Ok(Jv::Obj(o))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let out = match op {
        "spaceContinueCanonical" => {
            let (s, o, n, at) = (js::arg(m, "spaceId")?, js::arg(m, "oldId")?, js::arg(m, "newId")?, js::arg(m, "at")?);
            Jv::Str(canonical(s.as_ref(), o.as_ref(), n.as_ref(), at.as_ref()))
        }
        "isSpaceMemberContinueMessage" => Jv::Bool(is_kind(js::arg(m, "p")?.as_ref(), "space-member-continue")),
        "isSpaceMemberContinuedMessage" => Jv::Bool(is_kind(js::arg(m, "p")?.as_ref(), "space-member-continued")),
        "continueMemberInSpace" => {
            let (s, o, n, p) = (js::arg(m, "space")?, js::arg(m, "oldId")?, js::arg(m, "newId")?, js::arg(m, "patch")?);
            let space = s.unwrap_or(Jv::Null);
            rekey(r, &space, o.as_ref(), n.as_ref(), p.as_ref())?.unwrap_or(Jv::Null)
        }
        "buildContinueStatement" => {
            let a = js::arg(m, "args")?;
            build(r, a.as_ref())?
        }
        "verifyContinueStatement" => {
            let (msg, now) = (js::arg(m, "msg")?, js::arg(m, "now")?);
            let now = match now {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            Jv::Bool(verify(r, msg.as_ref(), now)?)
        }
        "listPendingContinuations" => Jv::Arr(read_pending(r)),
        "pendingContinuationOf" => {
            let s = js::arg(m, "spaceId")?;
            pending_of(r, s.as_ref())?.unwrap_or(Jv::Null)
        }
        "dismissContinuation" => {
            let s = js::arg(m, "spaceId")?;
            let rest = others(r, s.as_ref())?;
            Jv::Bool(write_pending(r, rest))
        }
        "continueStart" => {
            let (s, f, t) = (js::arg(m, "spaceId")?, js::arg(m, "from")?, js::arg(m, "to")?);
            Jv::s(start(r, s.as_ref(), f.as_ref(), t.as_ref())?)
        }
        "keepPending" => {
            let (s, t, msg) = (js::arg(m, "spaceId")?, js::arg(m, "toIdentityId")?, js::arg(m, "message")?);
            let mut list = others(r, s.as_ref())?;
            let mut p = Jv::obj();
            p.set("spaceId", s.unwrap_or(Jv::Null));
            p.set("toIdentityId", t.unwrap_or(Jv::Null));
            p.set("message", msg.unwrap_or(Jv::Null));
            list.push(Jv::Obj(p));
            Jv::Bool(write_pending(r, list))
        }
        "pendingToSend" => {
            let (s, me) = (js::arg(m, "spaceId")?, js::arg(m, "me")?);
            to_send(r, s.as_ref(), me.as_ref())?
        }
        "applyContinuation" => {
            let (msg, me, acts) = (js::arg(m, "msg")?, js::arg(m, "me")?, js::arg(m, "acts")?);
            apply_continuation(r, msg.as_ref(), me.as_ref(), truthy(acts.as_ref()))?
        }
        "applyContinued" => {
            let (msg, sender) = (js::arg(m, "msg")?, js::arg(m, "senderDeviceId")?);
            apply_continued(r, msg.as_ref(), sender.as_ref())?
        }
        "founderContinueStart" => {
            let (s, f, t) = (js::arg(m, "space")?, js::arg(m, "fromId")?, js::arg(m, "toId")?);
            Jv::s(founder_continue_start(s.as_ref(), f.as_ref(), t.as_ref())?)
        }
        "seatMoveStart" => {
            let (s, me, fd) = (js::arg(m, "space")?, js::arg(m, "meId")?, js::arg(m, "founderDevice")?);
            seat_move_start(s.as_ref(), me.as_ref(), truthy(fd.as_ref()))?
        }
        "founderSeatNext" => {
            let (s, re, to, hand, at) = (js::arg(m, "space")?, js::arg(m, "rekeyed")?, js::arg(m, "newFounderId")?, js::arg(m, "handOver")?, js::arg(m, "at")?);
            founder_seat_next(s.as_ref(), &re.unwrap_or(Jv::Null), to, hand, at)?
        }
        "seatSpaceIds" => {
            let (s, l) = (js::arg(m, "spaces")?, js::arg(m, "leavingId")?);
            seat_space_ids(r, s.as_ref(), l.as_ref())?
        }
        "removalAfterSeatMoves" => {
            let (o, a) = (js::arg(m, "outcome")?, js::arg(m, "removeAnyway")?);
            Jv::s(removal(o.as_ref(), truthy(a.as_ref()))?)
        }
        "resignTargets" => {
            let (s, me) = (js::arg(m, "space")?, js::arg(m, "meId")?);
            resign_targets(s.as_ref(), me.as_ref())?
        }
        "withGrants" => {
            let (s, g) = (js::arg(m, "space")?, js::arg(m, "grants")?);
            with_grants(s.as_ref(), g.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    Ok(Some(out))
}
