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

use super::js;
use super::roles::{tpl, Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 12] = [
    "spaceContinueCanonical", "isSpaceMemberContinueMessage", "isSpaceMemberContinuedMessage", "continueMemberInSpace",
    "buildContinueStatement", "verifyContinueStatement", "listPendingContinuations", "pendingContinuationOf",
    "dismissContinuation", "continueStart", "keepPending", "pendingToSend",
];
/// The ops that write the pending list: their last round is an action.
pub const WRITERS: [&str; 3] = ["dismissContinuation", "keepPending", "pendingToSend"];

/// `FUTURE_TOLERANCE_MS` of the statement's stamp.
const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `MAX_STATEMENT_AGE_MS`: a pending statement is sent again for this long.
const MAX_STATEMENT_AGE_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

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
fn is_kind(p: Option<&Jv>, kind: &str) -> bool {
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
        _ => return Err(super::unknown("roles", op).into()),
    };
    Ok(Some(out))
}
