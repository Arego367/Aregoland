//! Removing a member from a house (card 6, 1197; 6.141 part 4c, 4011c) —
//! `space-removal.ts` and the book and receive path of
//! `space-removal-sync.ts`. A signed notice „you are no longer a member":
//! self-carrying, the receiver checks it on its own against the founder it
//! knows locally.
//!
//! * The sentence `space-removal|<house>|<removed>|<founder>|<remover>|<at>`,
//!   its own prefix so no signature of another procedure reads as a removal.
//! * Who may remove: `founder` and `admin` always, else a custom role of the
//!   LOCAL table with `removeMembers`.
//! * Issuing: as the founder (or the founder's other device, as the founder
//!   device, 3510aw) or with one's own founder-signed role grant; the founder is
//!   never removed. The house identity, the sibling persona, the certificate and
//!   the signature are asked (`signer`, `sibling`, `cert`, `sign`).
//! * The receiver's check: the expected house, the locally known founder, the
//!   expected member, never the founder, a stamp not more than 5 minutes ahead;
//!   a remover other than the founder needs a founder-signed grant on exactly
//!   him whose roles carry the right by the local table; the chain against the
//!   signer (card 2, `chain`).
//! * The right here (2945): only who still stands in this device's roster with
//!   the right, or the local founder — the grant in a notice only proves the
//!   right once held.
//! * A re-join overrules a removal: a membership younger than it.
//! * The proof book `aregoland_space_removal_proofs` (house → device → proof):
//!   only checked proofs, the newest per device, at most 50 per house (newest
//!   first), none of a house this device cleared (6943); the current proof
//!   forgets itself when the member is back.
//! * The receive path: the house id from the envelope; the sender the remover
//!   or a device of the local roster; the right here; the check; about someone
//!   else → into the book, `remembered`; about me (or my member) and not
//!   overruled by a re-join → `purged`, which the web carries out.
//!
//! Sending, the answer brake and the purge itself stay on the web.

use super::js;
use super::roles::{self, Run, S};
use super::sync::members::{self, dot, opt, same, truthy};
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 12] = [
    "spaceRemovalCanonical", "rolesMayRemoveMembers", "createSpaceRemoval", "verifySpaceRemoval", "removerHoldsRightLocally",
    "removalIsCurrent", "isSpaceRemovalMessage", "rememberSpaceRemoval", "getSpaceRemoval", "currentSpaceRemoval",
    "forgetSpaceRemovals", "applyIncomingSpaceRemoval",
];
/// The ops that keep the book: their last round is an action.
pub const WRITERS: [&str; 4] = ["rememberSpaceRemoval", "currentSpaceRemoval", "forgetSpaceRemovals", "applyIncomingSpaceRemoval"];
/// `removalTargets` too, by its own name (the broadcast's recipients).
pub const OPS_TARGETS: [&str; 1] = ["removalTargets"];

const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `MAX_REMOVAL_PROOFS_PER_SPACE`.
pub const MAX_REMOVAL_PROOFS_PER_SPACE: usize = 50;

/// `String(v)` as a template literal writes it.
fn piece(v: Option<&Jv>) -> U16 {
    js::string_of(v)
}

/// `spaceRemovalCanonical(r)`.
fn canonical(r: Option<&Jv>) -> S<U16> {
    let mut out = u16s("space-removal");
    for k in ["space_id", "removed_device_id", "founder_id", "remover_id", "removed_at"] {
        out.push(b'|' as u16);
        out.extend(piece(dot(r, k)?.as_ref()));
    }
    Ok(out)
}

/// `rolesMayRemoveMembers(roles, customRoles)`.
pub(super) fn may_remove(roles: Option<&Jv>, custom: Option<&Jv>) -> S<bool> {
    let empty = Jv::Arr(Vec::new());
    let list = js::or(roles, empty.clone());
    if pjs::includes(&list, Some(&js::s("founder")))? || pjs::includes(&list, Some(&js::s("admin")))? {
        return Ok(true);
    }
    let crs = js::or(custom, empty);
    let Jv::Arr(names) = &list else { return Err(type_err().into()) };
    for name in names {
        let Jv::Arr(table) = &crs else { return Err(type_err().into()) };
        let mut found = None;
        for cr in table {
            if same(dot(Some(cr), "name")?.as_ref(), Some(name)) {
                found = Some(cr.clone());
                break;
            }
        }
        let right = opt(opt(found.as_ref(), "permissions")?.as_ref(), "removeMembers")?;
        if truthy(right.as_ref()) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `createSpaceRemoval(args)`.
fn create(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let (removed, founder) = (g("removedDeviceId")?, g("founderId")?);
    if !truthy(space.as_ref()) || !truthy(removed.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    let founder = founder.unwrap();
    if same(removed.as_ref(), Some(&founder)) {
        return Ok(Jv::Null);
    }
    let sibling = if !me.strict_eq(&founder) { roles::sibling_of(r, space.as_ref(), &founder)? } else { None };
    let is_founder = me.strict_eq(&founder) || sibling.is_some();
    let grant = g("myGrant")?;
    if !is_founder && !truthy(grant.as_ref()) {
        return Ok(Jv::Null);
    }
    let allow_touch = match g("allowTouch")? {
        None | Some(Jv::Null) => true,
        Some(v) => v.truthy(),
    };
    let Some(cert) = roles::cert_of(r, sibling.as_ref(), allow_touch, &me)? else { return Ok(Jv::Null) };
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap());
    base.set("removed_device_id", removed.unwrap());
    base.set("founder_id", founder.clone());
    base.set("remover_id", if sibling.is_some() { founder.clone() } else { me.clone() });
    base.set("removed_at", match g("now")? {
        Some(n @ Jv::Num(_)) => n,
        _ => Jv::Num(r.at),
    });
    let base = Jv::Obj(base);
    let Some(sig) = roles::sign(r, &canonical(Some(&base))?, &me)? else { return Ok(Jv::Null) };
    let mut out = Jv::obj();
    out.set("v", Jv::Num(1.0));
    for (k, v) in base.spread().iter() {
        out.set(k, v.clone());
    }
    let identity = sibling.as_ref().and_then(|p| p.get("identityPublicKeyJwk").cloned()).unwrap_or(my_key);
    out.set("remover_identity_public_key_jwk", identity);
    out.set("remover_account_key_jwk", acct);
    out.set("remover_account_key_cert", cert);
    out.set("account_signature", sig);
    if !is_founder {
        out.set("remover_grant", grant.unwrap());
    }
    Ok(Jv::Obj(out))
}

/// `verifySpaceRemoval(removal, expected)`.
fn verify(r: &mut Run, removal: Option<&Jv>, expected: Option<&Jv>) -> S<bool> {
    let Some(rm) = removal.filter(|x| x.truthy()) else { return Ok(false) };
    let f = |k: &str| opt(Some(rm), k);
    let e = |k: &str| dot(expected, k);
    if !same(f("v")?.as_ref(), Some(&Jv::Num(1.0))) {
        return Ok(false);
    }
    let (space, founder, target) = (e("spaceId")?, e("founderId")?, e("removedDeviceId")?);
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) || !truthy(target.as_ref()) {
        return Ok(false);
    }
    if !same(f("space_id")?.as_ref(), space.as_ref()) || !same(f("founder_id")?.as_ref(), founder.as_ref()) || !same(f("removed_device_id")?.as_ref(), target.as_ref()) {
        return Ok(false);
    }
    if same(f("removed_device_id")?.as_ref(), f("founder_id")?.as_ref()) {
        return Ok(false);
    }
    let remover = f("remover_id")?;
    if !matches!(&remover, Some(Jv::Str(s)) if !s.is_empty()) {
        return Ok(false);
    }
    let at = match f("removed_at")? {
        Some(Jv::Num(n)) if n.is_finite() => n,
        _ => return Ok(false),
    };
    let now = match e("now")? {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    };
    if at > now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    if !same(remover.as_ref(), f("founder_id")?.as_ref()) {
        let grant = f("remover_grant")?;
        if !truthy(grant.as_ref()) {
            return Ok(false);
        }
        if !roles::verify_grant_for(r, grant.as_ref(), space.clone(), founder.clone(), remover.clone(), now)? {
            return Ok(false);
        }
        if !may_remove(opt(grant.as_ref(), "roles")?.as_ref(), e("customRoles")?.as_ref())? {
            return Ok(false);
        }
    }
    let payload = canonical(Some(rm))?;
    Ok(r.chain(remover.as_ref(), f("remover_identity_public_key_jwk")?, f("remover_account_key_jwk")?, f("remover_account_key_cert")?, &payload, f("account_signature")?))
}

/// `removerHoldsRightLocally(removal, local)`.
pub(super) fn holds_right(removal: Option<&Jv>, local: Option<&Jv>) -> S<bool> {
    let remover = opt(removal, "remover_id")?;
    let founder = dot(local, "founderId")?;
    if !truthy(remover.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(false);
    }
    if same(remover.as_ref(), founder.as_ref()) {
        return Ok(true);
    }
    let Some(member) = members::find(dot(local, "members")?.as_ref(), remover.as_ref())? else { return Ok(false) };
    may_remove(Some(&members::role_list(&member)?), dot(local, "customRoles")?.as_ref())
}

/// `removalIsCurrent(removal, member)`: a younger membership overrules it.
fn is_current(r: &mut Run, removal: Option<&Jv>, member: Option<&Jv>) -> S<bool> {
    let Some(member) = member.filter(|m| m.truthy()) else { return Ok(true) };
    let mut stamps = Vec::new();
    for k in ["updatedAt", "joinedAt"] {
        let s = dot(Some(member), k)?;
        if truthy(s.as_ref()) {
            if let Some(ms) = r.ask.parse_of(s.as_ref()).filter(|n| n.is_finite()) {
                stamps.push(ms);
            }
        }
    }
    if stamps.is_empty() {
        return Ok(true);
    }
    let latest = stamps.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    Ok(latest <= pjs::number(dot(removal, "removed_at")?.as_ref()))
}

/// `isSpaceRemovalMessage(payload)`.
fn is_message(p: Option<&Jv>) -> bool {
    let Some(p) = p.filter(|p| p.truthy() && matches!(p, Jv::Obj(_) | Jv::Arr(_))) else { return false };
    p.get("kind").is_some_and(|k| k.is_str("space-removal"))
        && matches!(p.get("space_id"), Some(Jv::Str(s)) if !s.is_empty())
        && p.get("removal").is_some_and(|x| x.truthy() && matches!(x, Jv::Obj(_) | Jv::Arr(_)))
}

// ── the proof book ──────────────────────────────────────────────────────────

/// `loadProofs()`: with a refused write (6912 — a removal counts at once), `{}` for anything but an object.
fn book(r: &Run) -> Jv {
    let raw = pjs::read(r.cx, &keys::AREGOLAND_SPACE_REMOVAL_PROOFS).unwrap_or_else(|| "{}".into());
    match pjs::parse_stored(&raw) {
        Some(v @ Jv::Obj(_)) => v,
        _ => Jv::Obj(JsObject::new()),
    }
}

fn save(r: &Run, all: &Jv) {
    if r.write && !r.ask.needs() {
        pjs::write(r.cx, &keys::AREGOLAND_SPACE_REMOVAL_PROOFS, &all.text());
    }
}

fn of_space(all: &Jv, space: &str) -> JsObject<Jv> {
    match all.get(space) {
        Some(Jv::Obj(o)) => o.clone(),
        _ => JsObject::new(),
    }
}

/// 6943: did this device clear the house (the re-creation guard names it, the
/// list does not)? Nobody of it can send here any more, so its proofs answer
/// nobody.
fn cleared(r: &Run) -> impl Fn(&str) -> bool {
    let guard = match pjs::read(r.cx, &keys::AREGOLAND_DELETED_SPACES).as_deref().and_then(pjs::parse_stored) {
        Some(Jv::Arr(l)) => l,
        _ => Vec::new(),
    };
    let listed = super::store::load(r.cx);
    move |id: &str| guard.iter().any(|x| x.is_str(id)) && !listed.iter().any(|h| h.get("id").is_some_and(|x| x.is_str(id)))
}

/// `rememberSpaceRemoval(removal)`: the newest per device, at most 50 per
/// house. 6943: none of a cleared house — a leave decided while its founder
/// closed the house signed its proof after the clearing, and that one stayed
/// for good; what older versions left of such houses goes with the next proof.
fn remember(r: &Run, removal: Option<&Jv>) -> S<()> {
    let (space, device) = (opt(removal, "space_id")?, opt(removal, "removed_device_id")?);
    if !truthy(space.as_ref()) || !truthy(device.as_ref()) {
        return Ok(());
    }
    let (space, device) = (pjs::key_of(space.as_ref()), pjs::key_of(device.as_ref()));
    let removal = removal.unwrap();
    let mut all = book(r);
    let gone = cleared(r);
    let left: Vec<String> = match &all {
        Jv::Obj(o) => o.keys().filter(|k| gone(k)).map(str::to_string).collect(),
        _ => Vec::new(),
    };
    if let Jv::Obj(o) = &mut all {
        for k in &left {
            o.remove(k);
        }
    }
    if gone(&space) {
        if !left.is_empty() {
            save(r, &all);
        }
        return Ok(());
    }
    let mut per = of_space(&all, &space);
    let at = |x: &Jv| pjs::number(x.get("removed_at"));
    if let Some(prev) = per.get(&device).filter(|p| p.truthy()) {
        if at(prev) >= at(removal) {
            if !left.is_empty() {
                save(r, &all);
            }
            return Ok(());
        }
    }
    per.set(&device, removal.clone());
    let mut entries: Vec<(String, Jv)> = per.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    // `(a, b) => b.removed_at - a.removed_at`, a stable sort.
    entries.sort_by(|a, b| at(&b.1).partial_cmp(&at(&a.1)).unwrap_or(std::cmp::Ordering::Equal));
    entries.truncate(MAX_REMOVAL_PROOFS_PER_SPACE);
    let mut next = JsObject::new();
    for (k, v) in entries {
        next.set(&k, v);
    }
    js::assign(&mut all, &space, Jv::Obj(next))?;
    save(r, &all);
    Ok(())
}

/// `getSpaceRemoval(spaceId, deviceId)`.
fn get(r: &Run, space: Option<&Jv>, device: Option<&Jv>) -> Jv {
    if !truthy(space) || !truthy(device) {
        return Jv::Null;
    }
    of_space(&book(r), &pjs::key_of(space)).get(&pjs::key_of(device)).cloned().unwrap_or(Jv::Null)
}

/// The house `loadSpaces().find((s) => s.id === spaceId)`.
fn house(r: &Run, space: Option<&Jv>) -> Option<Jv> {
    super::store::load(r.cx).into_iter().find(|h| same(h.get("id"), space))
}

/// `currentSpaceRemoval(spaceId, deviceId)`: the proof while it still holds; a re-join forgets it.
fn current(r: &mut Run, space: Option<&Jv>, device: Option<&Jv>) -> S<Jv> {
    let removal = get(r, space, device);
    if !removal.truthy() {
        return Ok(Jv::Null);
    }
    let h = house(r, space);
    let member = match opt(h.as_ref(), "members")? {
        Some(Jv::Arr(list)) => list.into_iter().find(|m| opt(Some(m), "deviceId").ok().flatten().as_ref().is_some_and(|d| device.is_some_and(|x| d.strict_eq(x)))),
        _ => None,
    };
    if is_current(r, Some(&removal), member.as_ref())? {
        return Ok(removal);
    }
    let mut all = book(r);
    let (sk, dk) = (pjs::key_of(space), pjs::key_of(device));
    let mut per = of_space(&all, &sk);
    if per.contains(&dk) {
        per.remove(&dk);
        js::assign(&mut all, &sk, Jv::Obj(per))?;
        save(r, &all);
    }
    Ok(Jv::Null)
}

/// `forgetSpaceRemovals(spaceId)`.
fn forget(r: &Run, space: Option<&Jv>) -> S<()> {
    if !truthy(space) {
        return Ok(());
    }
    let mut all = book(r);
    let key = pjs::key_of(space);
    if !truthy(all.get(&key)) {
        return Ok(());
    }
    js::delete(&mut all, &key)?;
    save(r, &all);
    Ok(())
}

/// `applyIncomingSpaceRemoval(message, expectedSpaceId, myDeviceId, senderDeviceId)`.
fn apply(r: &mut Run, msg: Option<&Jv>, expected: Option<&Jv>, me: Option<&Jv>, sender: Option<&Jv>) -> S<&'static str> {
    if !truthy(expected) || !same(opt(msg, "space_id")?.as_ref(), expected) {
        return Ok("ignored");
    }
    let removal = opt(msg, "removal")?;
    if !truthy(removal.as_ref()) || !same(opt(removal.as_ref(), "space_id")?.as_ref(), expected) {
        return Ok("ignored");
    }
    let Some(space) = house(r, expected) else { return Ok("ignored") };
    let list = members::or_empty(opt(Some(&space), "members")?.as_ref())?;
    let mut my_member = None;
    for m in &list {
        if m.truthy() && members::has_device(m, me)? {
            my_member = Some(m.clone());
            break;
        }
    }
    let removed = opt(removal.as_ref(), "removed_device_id")?;
    let about_me = same(removed.as_ref(), me) || my_member.as_ref().is_some_and(|m| same(removed.as_ref(), m.get("deviceId")));
    if let Some(sender) = sender {
        let from_remover = sender.truthy() && same(Some(sender), opt(removal.as_ref(), "remover_id")?.as_ref());
        if !from_remover && !members::is_member_device(opt(Some(&space), "members")?.as_ref(), Some(sender))? {
            return Ok("ignored");
        }
    }
    let mut local = Jv::obj();
    for (to, from) in [("founderId", "founderId"), ("members", "members"), ("customRoles", "customRoles")] {
        if let Some(v) = space.get(from) {
            local.set(to, v.clone());
        }
    }
    if !holds_right(removal.as_ref(), Some(&Jv::Obj(local)))? {
        return Ok("ignored");
    }
    let mut ex = Jv::obj();
    ex.set("spaceId", expected.unwrap().clone());
    for (to, v) in [("founderId", space.get("founderId").cloned()), ("removedDeviceId", removed.clone()), ("customRoles", space.get("customRoles").cloned())] {
        if let Some(v) = v {
            ex.set(to, v);
        }
    }
    if !verify(r, removal.as_ref(), Some(&Jv::Obj(ex)))? {
        return Ok("ignored");
    }
    if !about_me {
        remember(r, removal.as_ref())?;
        return Ok("remembered");
    }
    let mine = match my_member {
        Some(m) => Some(m),
        None => list.into_iter().find(|m| opt(Some(m), "deviceId").ok().flatten().as_ref().is_some_and(|d| me.is_some_and(|x| d.strict_eq(x)))),
    };
    if !is_current(r, removal.as_ref(), mine.as_ref())? {
        return Ok("ignored");
    }
    Ok("purged")
}

/// The broadcast's recipients (`broadcastSpaceRemoval`): the removed device,
/// its further devices, every member — never me or `aregoland`.
fn targets(removal: Option<&Jv>, list: Option<&Jv>, me: Option<&Jv>, removed_devices: Option<&Jv>) -> S<Jv> {
    let mut out: Vec<Jv> = Vec::new();
    let mut push = |v: Jv| {
        if !out.iter().any(|x| x.strict_eq(&v)) {
            out.push(v);
        }
    };
    push(opt(removal, "removed_device_id")?.unwrap_or(Jv::Null));
    let skip = |id: &Jv| !id.truthy() || me.is_some_and(|m| id.strict_eq(m)) || id.is_str("aregoland");
    for id in members::or_empty(removed_devices)? {
        if !skip(&id) {
            push(id);
        }
    }
    for m in members::or_empty(list)? {
        let id = opt(Some(&m), "deviceId")?.unwrap_or(Jv::Null);
        if !skip(&id) {
            push(id);
        }
    }
    Ok(Jv::Arr(out))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "spaceRemovalCanonical" => Jv::Str(canonical(a("r")?.as_ref())?),
        "rolesMayRemoveMembers" => {
            let (x, y) = (a("roles")?, a("customRoles")?);
            Jv::Bool(may_remove(x.as_ref(), y.as_ref())?)
        }
        "createSpaceRemoval" => create(r, a("args")?.as_ref())?,
        "verifySpaceRemoval" => {
            let (x, e) = (a("removal")?, a("expected")?);
            Jv::Bool(verify(r, x.as_ref(), e.as_ref())?)
        }
        "removerHoldsRightLocally" => {
            let (x, l) = (a("removal")?, a("local")?);
            Jv::Bool(holds_right(x.as_ref(), l.as_ref())?)
        }
        "removalIsCurrent" => {
            let (x, mm) = (a("removal")?, a("member")?);
            Jv::Bool(is_current(r, x.as_ref(), mm.as_ref())?)
        }
        "isSpaceRemovalMessage" => Jv::Bool(is_message(a("payload")?.as_ref())),
        "rememberSpaceRemoval" => {
            remember(r, a("removal")?.as_ref())?;
            return Ok(None);
        }
        "getSpaceRemoval" => {
            let (s, d) = (a("spaceId")?, a("deviceId")?);
            get(r, s.as_ref(), d.as_ref())
        }
        "currentSpaceRemoval" => {
            let (s, d) = (a("spaceId")?, a("deviceId")?);
            current(r, s.as_ref(), d.as_ref())?
        }
        "forgetSpaceRemovals" => {
            forget(r, a("spaceId")?.as_ref())?;
            return Ok(None);
        }
        "applyIncomingSpaceRemoval" => {
            let (msg, e, me, sender) = (a("message")?, a("expectedSpaceId")?, a("myDeviceId")?, a("senderDeviceId")?);
            js::s(apply(r, msg.as_ref(), e.as_ref(), me.as_ref(), sender.as_ref())?)
        }
        "removalTargets" => {
            let (x, l, me, rd) = (a("removal")?, a("members")?, a("myDeviceId")?, a("removedDevices")?);
            targets(x.as_ref(), l.as_ref(), me.as_ref(), rd.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
