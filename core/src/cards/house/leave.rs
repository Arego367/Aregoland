//! A member leaves a house (card 6, 3386/3505/4195; 6.141 part 4d, 4011d) —
//! `space-leave.ts` and the parked requests, the send run's plan and the
//! applier's decision of `space-leave-sync.ts`. The leave is a REQUEST to the
//! circle that may remove members: signed by the leaving member, applied by the
//! founder's or an admin's device against its own roster.
//!
//! * The sentence `space-leave|<house>|<member>|<device>|<founder>|<at>`, its
//!   own prefix so no signature of another procedure reads as a leave.
//! * Signing: as this device's identity in that house (`signer`, `cert`,
//!   `sign`); the founder never leaves this way.
//! * The applier's check against its own state: the expected house, the locally
//!   known founder, the envelope's sender as the signing device, never the
//!   founder, a stamp not more than 5 minutes ahead; with a local row, the row is
//!   the member, holds the device and is no founder; the chain (card 2, `chain`).
//! * A re-join beats an old leave: a membership begun more than the clock slack
//!   after the request makes it stale (3773).
//! * Who gets it: the founder and every member whose roles carry
//!   `removeMembers` by the local table, each with all its devices, never the
//!   leaver's own nor `aregoland`; the founder even when its row is missing.
//! * The parked requests `aregoland_space_leave_pending` (member side): parked
//!   at the start, ended by an answer from a target, by the trying's deadline or
//!   the cap of days (`space-leave` in `DELIVERY_RULES`), by a closed house.
//!   The send run is planned here, posted on the web, and finished here: the
//!   list re-read and written at most once (4195).
//! * The applier's decision: ignored, confirmed again (already gone with a
//!   tombstone, or stale), or applied — the new house list with the member
//!   tombstoned, which the web saves before it does the removal's further work.
//!
//! Posting, its time bound, the one-run guard, the answer and its brake, and
//! everything after an applied leave stay on the web.

use std::collections::HashSet;

use super::js;
use super::removal;
use super::roles::{self, Run, S};
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{self, dot, opt, same, truthy};
use super::sync::roster;
use crate::cards::people::js as pjs;
use crate::doors::{keys, DeliveryKind};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::transport::delivery::rule::{quiet_after_for, tries_until_for, trying_ended};

pub const OPS: [&str; 13] = [
    "spaceLeaveCanonical", "createSpaceLeave", "verifySpaceLeave", "leaveIsCurrent", "leaveTargets", "isSpaceLeaveMessage",
    "isSpaceLeaveDoneMessage", "listPendingLeaves", "pendingLeaveOf", "startSpaceLeave", "planPendingLeaves", "finishPendingLeaves",
    "applyIncomingSpaceLeaveDone",
];
/// The ops of the applier (its guard key, its decision) and the death's end, by their own names.
pub const OPS_APPLY: [&str; 4] = ["leaveInFlightKey", "decideIncomingSpaceLeave", "dropPendingLeave", "adoptPendingLeave"];
/// The ops that keep the parked requests: their last round is an action.
pub const WRITERS: [&str; 5] = ["startSpaceLeave", "finishPendingLeaves", "applyIncomingSpaceLeaveDone", "dropPendingLeave", "adoptPendingLeave"];

const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;

/// `spaceLeaveCanonical(l)`.
fn canonical(l: Option<&Jv>) -> S<U16> {
    let mut out = u16s("space-leave");
    for k in ["space_id", "member_id", "device_id", "founder_id", "left_at"] {
        out.push(b'|' as u16);
        out.extend(js::string_of(dot(l, k)?.as_ref()));
    }
    Ok(out)
}

/// `args.allowTouch ?? true`.
fn touch(v: Option<Jv>) -> bool {
    match v {
        None | Some(Jv::Null) => true,
        Some(v) => v.truthy(),
    }
}

/// `typeof v === 'number' ? v : Date.now()`.
fn number_or(v: Option<Jv>, at: f64) -> f64 {
    match v {
        Some(Jv::Num(n)) => n,
        _ => at,
    }
}

/// `createSpaceLeave(args)`.
fn create(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let (member, founder) = (g("memberId")?, g("founderId")?);
    if !truthy(space.as_ref()) || !truthy(member.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    if same(member.as_ref(), founder.as_ref()) || same(Some(&me), founder.as_ref()) {
        return Ok(Jv::Null);
    }
    let Some(cert) = roles::cert_of(r, None, touch(g("allowTouch")?), &me)? else { return Ok(Jv::Null) };
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap());
    base.set("member_id", member.unwrap());
    base.set("device_id", me.clone());
    base.set("founder_id", founder.unwrap());
    base.set("left_at", Jv::Num(number_or(g("now")?, r.at)));
    let base = Jv::Obj(base);
    let Some(sig) = roles::sign(r, &canonical(Some(&base))?, &me)? else { return Ok(Jv::Null) };
    let mut out = Jv::obj();
    out.set("v", Jv::Num(1.0));
    for (k, v) in base.spread().iter() {
        out.set(k, v.clone());
    }
    out.set("identity_public_key_jwk", my_key);
    out.set("account_key_jwk", acct);
    out.set("account_key_cert", cert);
    out.set("account_signature", sig);
    Ok(Jv::Obj(out))
}

/// `verifySpaceLeave(leave, expected)`.
fn verify(r: &mut Run, leave: Option<&Jv>, expected: Option<&Jv>) -> S<bool> {
    let Some(l) = leave.filter(|x| x.truthy()) else { return Ok(false) };
    let f = |k: &str| opt(Some(l), k);
    if !same(f("v")?.as_ref(), Some(&Jv::Num(1.0))) {
        return Ok(false);
    }
    let e = |k: &str| dot(expected, k);
    let (space, founder, sender) = (e("spaceId")?, e("founderId")?, e("senderDeviceId")?);
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) || !truthy(sender.as_ref()) {
        return Ok(false);
    }
    if !same(f("space_id")?.as_ref(), space.as_ref()) || !same(f("founder_id")?.as_ref(), founder.as_ref()) {
        return Ok(false);
    }
    let member = f("member_id")?;
    if !matches!(&member, Some(Jv::Str(s)) if !s.is_empty()) {
        return Ok(false);
    }
    let device = f("device_id")?;
    // 4350f: the signing device itself, or — with a local row — another device
    // of the SAME member (a sister device delivering the parked request). The
    // signature still binds the leave to the signing device's account (`chain`).
    if !same(device.as_ref(), sender.as_ref()) {
        let row = e("row")?.filter(|x| x.truthy());
        let sister = match &row {
            Some(row) => members::has_device(row, sender.as_ref())?,
            None => false,
        };
        if !sister {
            return Ok(false);
        }
    }
    let lf = f("founder_id")?;
    if same(member.as_ref(), lf.as_ref()) || same(device.as_ref(), lf.as_ref()) {
        return Ok(false);
    }
    let at = match f("left_at")? {
        Some(Jv::Num(n)) if n.is_finite() => n,
        _ => return Ok(false),
    };
    if at > number_or(e("now")?, r.at) + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    if let Some(row) = e("row")?.filter(|x| x.truthy()) {
        if !same(dot(Some(&row), "deviceId")?.as_ref(), member.as_ref()) {
            return Ok(false);
        }
        if !members::has_device(&row, device.as_ref())? {
            return Ok(false);
        }
        if pjs::includes(&members::role_list(&row)?, Some(&js::s("founder")))? {
            return Ok(false);
        }
    }
    let payload = canonical(Some(l))?;
    Ok(r.chain(device.as_ref(), f("identity_public_key_jwk")?, f("account_key_jwk")?, f("account_key_cert")?, &payload, f("account_signature")?))
}

/// `leaveIsCurrent(leave, row)`: signed during this membership.
fn is_current(r: &mut Run, leave: Option<&Jv>, row: Option<&Jv>) -> S<bool> {
    Ok(leave_is_current(r.ask, leave, row)?)
}

/// `leaveIsCurrent` for the other house parts (the own-house mirror, 4459i):
/// a row without a join time, or one whose `Date.parse` is no time, counts
/// as current.
pub(in crate::cards::house) fn leave_is_current(ask: &mut super::sync::ask::Ask, leave: Option<&Jv>, row: Option<&Jv>) -> super::js::R<bool> {
    let joined = opt(row, "joinedAt")?;
    if !truthy(joined.as_ref()) {
        return Ok(true);
    }
    let Some(ms) = ask.parse_of(joined.as_ref()).filter(|n| n.is_finite()) else { return Ok(true) };
    Ok(ms <= pjs::number(dot(leave, "left_at")?.as_ref()) + FUTURE_TOLERANCE_MS)
}

/// `leaveTargets(space, leavingMemberId)`.
fn targets(space: Option<&Jv>, leaving: Option<&Jv>) -> S<Jv> {
    let list = members::or_empty(dot(space, "members")?.as_ref())?;
    let mut leaving_row = None;
    for m in &list {
        if same(opt(Some(m), "deviceId")?.as_ref(), leaving) {
            leaving_row = Some(m.clone());
            break;
        }
    }
    let own: Vec<Option<Jv>> = match &leaving_row {
        Some(row) => members::device_ids(row)?,
        None => vec![leaving.cloned()],
    };
    let owns = |id: Option<&Jv>| own.iter().any(|o| same(o.as_ref(), id));
    let founder = dot(space, "founderId")?;
    let custom = dot(space, "customRoles")?;
    // `new Set()`: insertion order, one entry per value (a set, not a scan — 4011v).
    let mut out: Vec<Jv> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut add = |v: Jv| {
        let fresh = match &v {
            Jv::Obj(_) | Jv::Arr(_) => !out.iter().any(|x| x.strict_eq(&v)),
            other => seen.insert(other.text()),
        };
        if fresh {
            out.push(v);
        }
    };
    for m in &list {
        let id = opt(Some(m), "deviceId")?;
        if !truthy(id.as_ref()) || same(id.as_ref(), leaving) {
            continue;
        }
        let may = same(id.as_ref(), founder.as_ref()) || removal::may_remove(Some(&members::role_list(m)?), custom.as_ref())?;
        if !may {
            continue;
        }
        for d in members::device_ids(m)? {
            if truthy(d.as_ref()) && !d.as_ref().is_some_and(|x| x.is_str("aregoland")) && !owns(d.as_ref()) {
                add(d.unwrap());
            }
        }
    }
    if truthy(founder.as_ref()) && !owns(founder.as_ref()) {
        add(founder.unwrap());
    }
    Ok(Jv::Arr(out))
}

/// `isSpaceLeaveMessage(p)`.
fn is_message(p: Option<&Jv>) -> bool {
    let Some(p) = p.filter(|p| p.truthy() && js::is_object(Some(p))) else { return false };
    p.get("kind").is_some_and(|k| k.is_str("space-leave"))
        && matches!(p.get("space_id"), Some(Jv::Str(s)) if !s.is_empty())
        && p.get("leave").is_some_and(|x| x.truthy() && js::is_object(Some(x)))
}

/// `isSpaceLeaveDoneMessage(p)`.
fn is_done(p: Option<&Jv>) -> bool {
    let Some(p) = p.filter(|p| p.truthy() && js::is_object(Some(p))) else { return false };
    p.get("kind").is_some_and(|k| k.is_str("space-leave-done"))
        && matches!(p.get("space_id"), Some(Jv::Str(s)) if !s.is_empty())
        && matches!(p.get("member_id"), Some(Jv::Str(_)))
        && matches!(p.get("left_at"), Some(Jv::Num(_)))
}

// ── the parked requests (member side) ───────────────────────────────────────

/// `readPending()`: `readLocal`, `[]` for anything unreadable; only entries
/// with a house id and a leave.
fn pending(r: &Run) -> Vec<Jv> {
    let raw = pjs::read(r.cx, &keys::AREGOLAND_SPACE_LEAVE_PENDING).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(list)) = pjs::parse_stored(&raw) else { return Vec::new() };
    list.into_iter().filter(|p| matches!(p, Jv::Obj(_)) && matches!(p.get("spaceId"), Some(Jv::Str(_))) && truthy(p.get("leave"))).collect()
}

/// `writePending(list)`: written in the action's last round; `true` before.
fn write_pending(r: &Run, list: Vec<Jv>) -> bool {
    if r.write && !r.ask.needs() {
        return pjs::write(r.cx, &keys::AREGOLAND_SPACE_LEAVE_PENDING, &Jv::Arr(list).text());
    }
    true
}

/// `pendingLeaveOf(spaceId)` (5202c: the death's end in `leave_sync`).
pub(super) fn pending_of(r: &Run, space: Option<&Jv>) -> Option<Jv> {
    of_space(&pending(r), space)
}

fn of_space(list: &[Jv], space: Option<&Jv>) -> Option<Jv> {
    list.iter().find(|p| same(p.get("spaceId"), space)).cloned()
}

fn day_of(ms: f64) -> Jv {
    let iso = iso_of(ms);
    match iso {
        Jv::Str(s) => Jv::Str(s.into_iter().take(10).collect()),
        other => other,
    }
}

fn includes(list: Option<&Jv>, x: &Jv) -> S<bool> {
    Ok(pjs::includes(list.unwrap_or(&Jv::Null), Some(x))?)
}

/// `startSpaceLeave(spaceId, opts)`: signs, parks; `{result, leave}` — the
/// web tells the own devices and starts the first send.
fn start(r: &mut Run, space_id: Option<&Jv>, opts: Option<&Jv>) -> S<Jv> {
    let result = |s: &str| {
        let mut o = Jv::obj();
        o.set("result", js::s(s));
        Jv::Obj(o)
    };
    let Some(space) = super::store::load(r.cx).into_iter().find(|h| same(h.get("id"), space_id)) else { return Ok(result("not-member")) };
    let me = r.step_text("signer", vec![arg_text(space_id)])?.get("deviceId").cloned().filter(|d| d.truthy());
    let Some(me) = me else { return Ok(result("not-member")) };
    let Some(row) = members::find(space.get("members"), Some(&me))? else { return Ok(result("not-member")) };
    let founder = space.get("founderId").cloned();
    if same(row.get("deviceId"), founder.as_ref()) || same(Some(&me), founder.as_ref()) {
        return Ok(result("founder"));
    }
    let now = number_or(opt(opts, "now")?, r.at);
    let mut args = Jv::obj();
    args.set("spaceId", space_id.cloned().unwrap_or(Jv::Null));
    args.set("memberId", row.get("deviceId").cloned().unwrap_or(Jv::Null));
    if let Some(f) = founder {
        args.set("founderId", f);
    }
    args.set("allowTouch", Jv::Bool(touch(opt(opts, "allowTouch")?)));
    args.set("now", Jv::Num(now));
    let leave = create(r, Some(&Jv::Obj(args)))?;
    if !leave.truthy() {
        return Ok(result("not-signed"));
    }
    let mut entry = Jv::obj();
    entry.set("spaceId", space_id.cloned().unwrap_or(Jv::Null));
    if let Some(name) = space.get("name") {
        entry.set("spaceName", name.clone());
    }
    entry.set("leave", leave.clone());
    entry.set("targets", targets(Some(&space), row.get("deviceId"))?);
    // 4350f: the leaver's devices as the roster names them — any of them may
    // deliver the parked request (the parked list travels to the own devices).
    entry.set("memberDevices", Jv::Arr(members::device_ids(&row)?.into_iter().flatten().collect()));
    entry.set("parkedAt", Jv::Num(now));
    entry.set("triesUntil", tries_until_for(DeliveryKind::SpaceLeave, now as i64).map_or(Jv::Null, |t| Jv::Num(t as f64)));
    entry.set("runDays", Jv::Arr(Vec::new()));
    let mut list: Vec<Jv> = pending(r).into_iter().filter(|p| !same(p.get("spaceId"), space_id)).collect();
    list.push(Jv::Obj(entry));
    if !write_pending(r, list) {
        return Ok(result("not-signed"));
    }
    let mut out = Jv::obj();
    out.set("result", js::s("parked"));
    out.set("leave", leave);
    Ok(Jv::Obj(out))
}

/// The send run's plan: per parked request, dropped (`"ended"` — deadline or
/// the cap of days —, `"dead"` — the house is closed here) or what to post.
fn plan(r: &mut Run, now: f64) -> S<Jv> {
    let cap = quiet_after_for(DeliveryKind::SpaceLeave);
    let day = day_of(now);
    let mut out = Vec::new();
    for p in pending(r) {
        let space = p.get("spaceId").cloned().unwrap_or(Jv::Null);
        let days = dot(Some(&p), "runDays")?;
        let tries = match p.get("triesUntil") {
            Some(Jv::Num(n)) => Some(*n),
            _ => None,
        };
        let ended = trying_ended(tries, now as i64)
            || match cap {
                Some(c) => members::length(days.as_ref())? >= c as f64 && !includes(days.as_ref(), &day)?,
                None => false,
            };
        let mut o = Jv::obj();
        o.set("spaceId", space.clone());
        if ended {
            o.set("drop", js::s("ended"));
        } else if super::death::is_dead_in(r.cx, Some(&space)) {
            o.set("drop", js::s("dead"));
        } else {
            let leave = p.get("leave").cloned().unwrap_or(Jv::Null);
            o.set("from", dot(Some(&leave), "device_id")?.unwrap_or(Jv::Null));
            // 4350f: which own device posts is the web's to say (its own ids);
            // these are the leaver's devices it may choose from.
            o.set("memberDevices", dot(Some(&p), "memberDevices")?.unwrap_or(Jv::Arr(Vec::new())));
            o.set("targets", dot(Some(&p), "targets")?.unwrap_or(Jv::Null));
            let mut msg = Jv::obj();
            msg.set("kind", js::s("space-leave"));
            msg.set("space_id", space);
            msg.set("leave", leave);
            o.set("message", Jv::Obj(msg));
            o.set("newDay", Jv::Bool(!includes(days.as_ref(), &day)?));
        }
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out))
}

/// The send run's end: re-read (an answer or a new leave may have come during
/// the posts), drop the ended ones, note today on the posted ones; written
/// only when that changed the list.
fn finish(r: &mut Run, now: f64, drop: Option<&Jv>, today: Option<&Jv>) -> S<()> {
    let (drop, today) = (members::or_empty(drop)?, members::or_empty(today)?);
    if drop.is_empty() && today.is_empty() {
        return Ok(());
    }
    let day = day_of(now);
    let list = pending(r);
    let mut changed = false;
    let mut next = Vec::new();
    for x in &list {
        let id = x.get("spaceId");
        if drop.iter().any(|d| same(Some(d), id)) {
            changed = true;
            continue;
        }
        let days = dot(Some(x), "runDays")?;
        if today.iter().any(|d| same(Some(d), id)) && !includes(days.as_ref(), &day)? {
            let mut d = members::iterate(days.as_ref().unwrap_or(&Jv::Null))?;
            d.push(day.clone());
            let mut o = x.spread();
            o.set("runDays", Jv::Arr(d));
            next.push(Jv::Obj(o));
            changed = true;
        } else {
            next.push(x.clone());
        }
    }
    if changed {
        write_pending(r, next);
    }
    Ok(())
}

/// `applyIncomingSpaceLeaveDone(msg, envelopeSpaceId, senderDeviceId)`.
///
/// 4012cm: only the founder's answer ends the parked request. An admin's
/// answer takes that device off the targets and the request goes on to the
/// founder: before, the first admin to apply it ended the sending, and a
/// founder who was offline then heard of the leave only from that admin's
/// few list resends (measured 6.8–9 min on dev, P61).
fn apply_done(r: &mut Run, msg: Option<&Jv>, envelope: Option<&Jv>, sender: Option<&Jv>) -> S<bool> {
    if !is_done(msg) || !same(opt(msg, "space_id")?.as_ref(), envelope) || !truthy(sender) {
        return Ok(false);
    }
    let list = pending(r);
    let Some(p) = of_space(&list, envelope) else { return Ok(false) };
    if !includes(dot(Some(&p), "targets")?.as_ref(), sender.unwrap())? {
        return Ok(false);
    }
    let leave = dot(Some(&p), "leave")?;
    if !same(dot(leave.as_ref(), "member_id")?.as_ref(), opt(msg, "member_id")?.as_ref()) || !same(dot(leave.as_ref(), "left_at")?.as_ref(), opt(msg, "left_at")?.as_ref()) {
        return Ok(false);
    }
    if !same(dot(leave.as_ref(), "founder_id")?.as_ref(), sender) {
        let mut next = Vec::with_capacity(list.len());
        for x in list {
            if !same(x.get("spaceId"), envelope) {
                next.push(x);
                continue;
            }
            let kept: Vec<Jv> = members::or_empty(dot(Some(&x), "targets")?.as_ref())?.into_iter().filter(|t| !same(Some(t), sender)).collect();
            let mut o = x.spread();
            o.set("targets", Jv::Arr(kept));
            next.push(Jv::Obj(o));
        }
        return Ok(write_pending(r, next));
    }
    Ok(write_pending(r, list.into_iter().filter(|x| !same(x.get("spaceId"), envelope)).collect()))
}

/// `endLeaveByDeath`'s end, after the death was checked: the parked request goes.
/// 4350f: a parked request from an own device (the pot `space_leave_pending`):
/// taken when this house has none parked or an older one (by `parkedAt`);
/// `true` when the list changed.
fn adopt_pending(r: &mut Run, entry: Option<&Jv>) -> bool {
    let Some(e) = entry.filter(|e| matches!(e, Jv::Obj(_)) && matches!(e.get("spaceId"), Some(Jv::Str(_))) && truthy(e.get("leave"))) else { return false };
    let at = |x: &Jv| match x.get("parkedAt") { Some(Jv::Num(n)) => *n, _ => 0.0 };
    let list = pending(r);
    if let Some(had) = of_space(&list, e.get("spaceId")) {
        if at(&had) >= at(e) {
            return false;
        }
    }
    let mut next: Vec<Jv> = list.into_iter().filter(|x| !same(x.get("spaceId"), e.get("spaceId"))).collect();
    next.push(e.clone());
    write_pending(r, next)
}

fn drop_pending(r: &mut Run, space: Option<&Jv>) -> bool {
    let list = pending(r);
    let n = list.len();
    let next: Vec<Jv> = list.into_iter().filter(|x| !same(x.get("spaceId"), space)).collect();
    next.len() == n || write_pending(r, next)
}

// ── the applier ─────────────────────────────────────────────────────────────

fn outcome(s: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("result", js::s(s));
    Jv::Obj(o)
}

/// `applyIncomingSpaceLeave`'s decision on the founder's or an admin's device:
/// `{result: "ignored" | "confirmed-again"}`, or `{result: "apply", spaces,
/// updated, leftRow, myRow}` — the house list to save with the member
/// tombstoned.
/// The request as it came: for this house's envelope and from its signing
/// device, or `None` — ignored before anything is read.
fn addressed(msg: Option<&Jv>, envelope: Option<&Jv>, sender: Option<&Jv>) -> S<Option<Jv>> {
    if !is_message(msg) || !truthy(envelope) || !same(opt(msg, "space_id")?.as_ref(), envelope) {
        return Ok(None);
    }
    let leave = opt(msg, "leave")?;
    // 4350f: the sender need not be the signing device any more — a sister
    // device of the same member may deliver it; `verify` binds the sender to
    // the member's row.
    if !truthy(sender) || !same(opt(leave.as_ref(), "space_id")?.as_ref(), envelope) {
        return Ok(None);
    }
    Ok(leave)
}

/// The key of the web's one-decision-at-a-time guard (`<house>|<member>`), or
/// `null` when the request is ignored as it came.
fn in_flight_key(msg: Option<&Jv>, envelope: Option<&Jv>, sender: Option<&Jv>) -> S<Jv> {
    let Some(leave) = addressed(msg, envelope, sender)? else { return Ok(Jv::Null) };
    let mut k = js::string_of(envelope);
    k.push(b'|' as u16);
    k.extend(js::string_of(dot(Some(&leave), "member_id")?.as_ref()));
    Ok(Jv::Str(k))
}

fn decide(r: &mut Run, msg: Option<&Jv>, envelope: Option<&Jv>, sender: Option<&Jv>, now: f64) -> S<Jv> {
    let Some(leave) = addressed(msg, envelope, sender)? else { return Ok(outcome("ignored")) };
    let leave = Some(leave);
    let houses = super::store::load(r.cx);
    let Some(space) = houses.iter().find(|h| same(h.get("id"), envelope)).cloned() else { return Ok(outcome("ignored")) };
    if super::death::is_dead_in(r.cx, envelope) {
        return Ok(outcome("ignored"));
    }
    let me = r.step_text("signer", vec![arg_text(envelope)])?.get("deviceId").cloned().filter(|d| d.truthy());
    let Some(me) = me else { return Ok(outcome("ignored")) };
    let founder = space.get("founderId").cloned();
    let my_row = members::find(space.get("members"), Some(&me))?;
    let my_member = if same(Some(&me), founder.as_ref()) { Some(me.clone()) } else { my_row.as_ref().and_then(|m| m.get("deviceId").cloned()) };
    let Some(my_member) = my_member.filter(|m| m.truthy()) else { return Ok(outcome("ignored")) };
    let mut local = Jv::obj();
    for k in ["founderId", "members", "customRoles"] {
        if let Some(v) = space.get(k) {
            local.set(k, v.clone());
        }
    }
    let mut remover = Jv::obj();
    remover.set("remover_id", my_member.clone());
    if !removal::holds_right(Some(&Jv::Obj(remover)), Some(&Jv::Obj(local)))? {
        return Ok(outcome("ignored"));
    }
    let member = dot(leave.as_ref(), "member_id")?;
    if same(member.as_ref(), Some(&my_member)) {
        return Ok(outcome("ignored"));
    }
    let list = members::or_empty(space.get("members"))?;
    let mut row = None;
    for m in &list {
        if same(dot(Some(m), "deviceId")?.as_ref(), member.as_ref()) {
            row = Some(m.clone());
            break;
        }
    }
    let mut ex = Jv::obj();
    ex.set("spaceId", envelope.unwrap().clone());
    if let Some(f) = &founder {
        ex.set("founderId", f.clone());
    }
    ex.set("senderDeviceId", sender.unwrap().clone());
    ex.set("row", row.clone().unwrap_or(Jv::Null));
    ex.set("now", Jv::Num(now));
    if !verify(r, leave.as_ref(), Some(&Jv::Obj(ex)))? {
        return Ok(outcome("ignored"));
    }
    let Some(row) = row else {
        // Already applied (here or by another admin): only a tombstoned member is confirmed.
        let mut tomb = false;
        for t in members::or_empty(space.get("removedMembers"))? {
            if same(dot(Some(&t), "deviceId")?.as_ref(), member.as_ref()) {
                tomb = true;
                break;
            }
        }
        return Ok(outcome(if tomb { "confirmed-again" } else { "ignored" }));
    };
    if !is_current(r, leave.as_ref(), Some(&row))? {
        return Ok(outcome("confirmed-again"));
    }
    let stamp = iso_of(now);
    let removed = roster::add_removed(&mut *r.ask, r.at, space.get("removedMembers"), member.clone(), Some(stamp))?;
    let mut updated = space.spread();
    let mut kept = Vec::new();
    for m in &list {
        if !same(dot(Some(m), "deviceId")?.as_ref(), member.as_ref()) {
            kept.push(m.clone());
        }
    }
    updated.set("members", Jv::Arr(kept));
    updated.set("removedMembers", Jv::Arr(removed));
    let updated = Jv::Obj(updated);
    let spaces: Vec<Jv> = houses.into_iter().map(|h| if same(h.get("id"), envelope) { updated.clone() } else { h }).collect();
    let mut o = Jv::obj();
    o.set("result", js::s("apply"));
    o.set("spaces", Jv::Str(u16s(&Jv::Arr(spaces).text())));
    o.set("updated", updated);
    o.set("leftRow", row);
    o.set("myRow", my_row.unwrap_or(Jv::Null));
    Ok(Jv::Obj(o))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "spaceLeaveCanonical" => Jv::Str(canonical(a("l")?.as_ref())?),
        "createSpaceLeave" => create(r, a("args")?.as_ref())?,
        "verifySpaceLeave" => {
            let (l, e) = (a("leave")?, a("expected")?);
            Jv::Bool(verify(r, l.as_ref(), e.as_ref())?)
        }
        "leaveIsCurrent" => {
            let (l, row) = (a("leave")?, a("row")?);
            Jv::Bool(is_current(r, l.as_ref(), row.as_ref())?)
        }
        "leaveTargets" => {
            let (s, who) = (a("space")?, a("leavingMemberId")?);
            targets(s.as_ref(), who.as_ref())?
        }
        "isSpaceLeaveMessage" => Jv::Bool(is_message(a("p")?.as_ref())),
        "isSpaceLeaveDoneMessage" => Jv::Bool(is_done(a("p")?.as_ref())),
        "listPendingLeaves" => Jv::Arr(pending(r)),
        "pendingLeaveOf" => of_space(&pending(r), a("spaceId")?.as_ref()).unwrap_or(Jv::Null),
        "startSpaceLeave" => {
            let (s, o) = (a("spaceId")?, a("opts")?);
            start(r, s.as_ref(), o.as_ref())?
        }
        "planPendingLeaves" => {
            let now = a("now")?;
            plan(r, number_or(now, r.at))?
        }
        "finishPendingLeaves" => {
            let (now, d, t) = (a("now")?, a("drop")?, a("postedToday")?);
            finish(r, number_or(now, r.at), d.as_ref(), t.as_ref())?;
            return Ok(None);
        }
        "applyIncomingSpaceLeaveDone" => {
            let (msg, e, s) = (a("msg")?, a("envelopeSpaceId")?, a("senderDeviceId")?);
            Jv::Bool(apply_done(r, msg.as_ref(), e.as_ref(), s.as_ref())?)
        }
        "decideIncomingSpaceLeave" => {
            let (msg, e, s, now) = (a("msg")?, a("envelopeSpaceId")?, a("senderDeviceId")?, a("now")?);
            decide(r, msg.as_ref(), e.as_ref(), s.as_ref(), number_or(now, r.at))?
        }
        "leaveInFlightKey" => {
            let (msg, e, s) = (a("msg")?, a("envelopeSpaceId")?, a("senderDeviceId")?);
            in_flight_key(msg.as_ref(), e.as_ref(), s.as_ref())?
        }
        "dropPendingLeave" => Jv::Bool(drop_pending(r, a("spaceId")?.as_ref())),
        "adoptPendingLeave" => Jv::Bool(adopt_pending(r, a("entry")?.as_ref())),
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sentence_reads_as_a_template_literal() {
        let l = Jv::parse(r#"{"space_id":5,"member_id":null,"device_id":["a"],"founder_id":{"x":1},"left_at":1.5}"#).unwrap();
        assert_eq!(crate::jsv::jv::lossy(&canonical(Some(&l)).ok().unwrap()), "space-leave|5|null|a|[object Object]|1.5");
    }
}
