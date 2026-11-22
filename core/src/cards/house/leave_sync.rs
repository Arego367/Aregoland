//! The rules `space-leave-sync.ts` kept beside the leave part (card 6
//! 6.99/6.141; 3386, 4007u, 4350f, 4895; moved by 5202c). [`super::leave`]
//! holds the request, the parked list, the send run's plan and the applier's
//! decision; these are the rules around them:
//!
//! * **The send clock** (`leaveTiming`): one post counts as not sent after 20
//!   s; after a start or the line's login the request goes again at 15 s, 45 s
//!   and 2 min (the server keeps nothing, S2); while the app runs, every 5
//!   minutes; the applier answers one member at most once a minute per house.
//! * **What travels** (`leaveTravels`): a request signed as a further identity
//!   (a Haus profile) stays on its device — its keys and line live there only.
//! * **Who posts** (`leavePoster`): the signing id when it is this device's
//!   own (or holds a line token), else the first own id among the leaver's
//!   devices the roster named; none — nobody here may post it.
//! * **A death ends it** (`leaveDeathFor`): only the parked request of the
//!   envelope's house, and only for a death of that house; the founder the
//!   request names is the one the death must be signed by (checked on the web).
//! * **The carried copies for my Nest** (`leaveCarryReceipt`,
//!   `leaveRosterKeys`, `leaveCarryPlan`, `leaveCarriesGone`): one order per
//!   target with the receipt `leave:<house>:<left_at>`, laid only for a
//!   request that travels and only on a device the applier will take it from
//!   (the signer or a device the roster named for the leaver), never to an
//!   empty target or this device; the target's key from its roster row in a
//!   fixed order (its own bundle, its own identity key, the device's bundle,
//!   the device in its device list); dropped are the house's carried orders a
//!   target no longer waits on — all once the request is gone, else those of
//!   another stamp or of a target the request no longer names.
//! * **The answer and the follow-ups** (`leaveDoneAnswer`, `leaveAfterApplied`):
//!   no second answer to the same device for the same house inside the
//!   minute; the version bump's role (founder for any founder device, else my
//!   row's role, else guest); the new roster to every remaining member with a
//!   device id that is not one of mine and not `aregoland`.
//!
//! The web keeps the line tokens, the identities, the Nest card, the delivery
//! queue and its tombstones, the key checks (WebCrypto), the timers and the
//! posts.

use super::js;
use super::roles::{Run, S};
use super::sync::members::{self, dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 10] = [
    "leaveTiming", "leaveTravels", "leavePoster", "leaveDeathFor", "leaveCarryReceipt", "leaveRosterKeys",
    "leaveCarryPlan", "leaveCarriesGone", "leaveDoneAnswer", "leaveAfterApplied",
];

/// One post's bound before it counts as not sent (4007u).
pub const POST_TIMEOUT_MS: f64 = 20_000.0;
/// The early tries after a start or the line's login (4007u, 5063).
pub const EARLY_RETRIES_MS: [f64; 3] = [15_000.0, 45_000.0, 120_000.0];
/// The resend while the app runs.
pub const RESEND_INTERVAL_MS: f64 = 5.0 * 60.0 * 1000.0;
/// One answer a minute to a member that keeps sending.
pub const DONE_THROTTLE_MS: f64 = 60.0 * 1000.0;

fn timing() -> Jv {
    let mut o = Jv::obj();
    o.set("postTimeoutMs", Jv::Num(POST_TIMEOUT_MS));
    o.set("earlyRetriesMs", Jv::Arr(EARLY_RETRIES_MS.iter().map(|n| Jv::Num(*n)).collect()));
    o.set("resendIntervalMs", Jv::Num(RESEND_INTERVAL_MS));
    o.set("doneThrottleMs", Jv::Num(DONE_THROTTLE_MS));
    Jv::Obj(o)
}

/// `leavePoster(p)`: `fromToken` — the signing id holds a line token here;
/// `own` — the ids of `[from, ...memberDevices]` that are this device's own.
fn poster(from: Option<&Jv>, devices: Option<&Jv>, from_token: bool, own: Option<&Jv>) -> S<Jv> {
    let own = own.cloned().unwrap_or(Jv::Arr(Vec::new()));
    let mine = |x: Option<&Jv>| -> S<bool> { Ok(truthy(x) && members::includes(&own, x)?) };
    if from_token || mine(from)? {
        return Ok(from.cloned().unwrap_or(Jv::Null));
    }
    if let Some(list) = devices.filter(|d| !matches!(d, Jv::Null)) {
        for d in members::iterate(list)? {
            if mine(Some(&d))? {
                return Ok(d);
            }
        }
    }
    Ok(Jv::Null)
}

/// `leaveCarryReceipt(spaceId, leftAt)`: `leave:<house>:<Number(leftAt) || 0>`.
pub fn receipt(space: Option<&Jv>, left_at: Option<&Jv>) -> U16 {
    let n = pjs::number(left_at);
    let n = if n.is_nan() || n == 0.0 { 0.0 } else { n };
    let mut out = prefix(space);
    out.extend(js::string_of(Some(&Jv::Num(n))));
    out
}

fn prefix(space: Option<&Jv>) -> U16 {
    let mut out = u16s("leave:");
    out.extend(js::string_of(space));
    out.push(b':' as u16);
    out
}

/// The keys a target device's roster rows hold for it, in the order they are
/// tried (the web takes the first that is self-certifying for the device).
fn roster_keys(space: Option<&Jv>, device: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    let list = match opt(space, "members")? {
        None | Some(Jv::Null) => return Ok(Jv::Arr(out)),
        Some(l) => members::iterate(&l)?,
    };
    let key = js::string_of(device);
    for m in &list {
        if !members::has_device(m, device)? {
            continue;
        }
        let own = same(dot(Some(m), "deviceId")?.as_ref(), device);
        let md = dot(Some(m), "memberDevices")?;
        let listed = match opt(md.as_ref(), "devices")? {
            None | Some(Jv::Null) => None,
            d => {
                let mut hit = None;
                for x in members::elements(d.as_ref())? {
                    if same(opt(Some(x), "deviceId")?.as_ref(), device) {
                        hit = Some(x.clone());
                        break;
                    }
                }
                hit
            }
        };
        let bundles = dot(Some(m), "deviceBundles")?;
        let bundle = match bundles.as_ref() {
            None | Some(Jv::Null) => None,
            b => pjs::index(b, &String::from_utf16_lossy(&key))?,
        };
        let candidates = [
            if own { opt(dot(Some(m), "signalBundle")?.as_ref(), "publicKeyJwk")? } else { None },
            if own { opt(md.as_ref(), "identityPublicKeyJwk")? } else { None },
            opt(bundle.as_ref(), "publicKeyJwk")?,
            opt(listed.as_ref(), "publicKeyJwk")?,
        ];
        out.extend(candidates.into_iter().flatten().filter(|j| truthy(Some(j))));
    }
    Ok(Jv::Arr(out))
}

/// `carryLeaveForOwnNest`'s plan: `null` — nothing is carried (a further
/// identity's request, no identity here, or a device the applier would not
/// take it from); else the receipt, the message and the targets to try.
fn carry_plan(entry: Option<&Jv>, me: Option<&Jv>, further: Option<&Jv>) -> S<Jv> {
    if truthy(further) || !truthy(me) {
        return Ok(Jv::Null);
    }
    let leave = dot(entry, "leave")?;
    if !same(dot(leave.as_ref(), "device_id")?.as_ref(), me) {
        let named = match dot(entry, "memberDevices")? {
            None | Some(Jv::Null) => false,
            d => members::includes(d.as_ref().unwrap(), me)?,
        };
        if !named {
            return Ok(Jv::Null);
        }
    }
    let space = dot(entry, "spaceId")?;
    let mut targets = Vec::new();
    if let Some(list) = dot(entry, "targets")? {
        for t in members::iterate(&list)? {
            if truthy(Some(&t)) && !same(Some(&t), me) {
                targets.push(t);
            }
        }
    }
    let mut message = Jv::obj();
    message.set("kind", js::s("space-leave"));
    if let Some(s) = space.clone() {
        message.set("space_id", s);
    }
    if let Some(l) = leave.clone() {
        message.set("leave", l);
    }
    let mut o = Jv::obj();
    o.set("receipt", Jv::Str(receipt(space.as_ref(), dot(leave.as_ref(), "left_at")?.as_ref())));
    o.set("message", Jv::Obj(message));
    o.set("targets", Jv::Arr(targets));
    Ok(Jv::Obj(o))
}

/// `dropLeaveCarries`: per target (`[[target, [receipt, …]], …]`) the
/// receipts of the house's carried orders no target waits on any more.
fn carries_gone(space: Option<&Jv>, pending: Option<&Jv>, orders: Option<&Jv>) -> S<Jv> {
    let pre = prefix(space);
    let p = pending.filter(|p| truthy(Some(p)));
    let (keep, wanted) = match p {
        Some(p) => {
            let leave = dot(Some(p), "leave")?;
            let keep = receipt(dot(Some(p), "spaceId")?.as_ref(), dot(leave.as_ref(), "left_at")?.as_ref());
            (Some(keep), dot(Some(p), "targets")?)
        }
        None => (None, None),
    };
    let wants = |t: &Jv| -> S<bool> {
        Ok(match wanted.as_ref() {
            None => false,
            Some(w) => members::iterate(w)?.iter().any(|x| x.strict_eq(t)),
        })
    };
    let mut out = Vec::new();
    for row in members::or_empty(orders)? {
        let target = dot(Some(&row), "0")?.unwrap_or(Jv::Null);
        let mut gone = Vec::new();
        for r in members::or_empty(dot(Some(&row), "1")?.as_ref())? {
            let Some(text) = r.as_str() else { continue };
            if !text.starts_with(&pre) {
                continue;
            }
            if keep.as_deref() == Some(text) && wants(&target)? {
                continue;
            }
            gone.push(r.clone());
        }
        if !gone.is_empty() {
            out.push(Jv::Arr(vec![target, Jv::Arr(gone)]));
        }
    }
    Ok(Jv::Arr(out))
}

/// `endLeaveByDeath`'s first check: the parked request of the envelope's
/// house, for a death of that house — `{founderId}` to check the death
/// against, or `null`.
fn death_for(r: &Run, msg: Option<&Jv>, envelope: Option<&Jv>) -> S<Jv> {
    let Some(p) = super::leave::pending_of(r, envelope) else { return Ok(Jv::Null) };
    if !same(opt(msg, "space_id")?.as_ref(), envelope) {
        return Ok(Jv::Null);
    }
    let leave = dot(Some(&p), "leave")?;
    let mut o = Jv::obj();
    o.set("founderId", dot(leave.as_ref(), "founder_id")?.unwrap_or(Jv::Null));
    Ok(Jv::Obj(o))
}

/// `answerDone`'s brake: `null` inside the minute after the last answer to
/// that device for that house (`prev`), else the answer.
fn done_answer(leave: Option<&Jv>, prev: Option<&Jv>, now: f64) -> S<Jv> {
    if let Some(prev) = prev.filter(|p| !matches!(p, Jv::Null)) {
        if now - pjs::number(Some(prev)) < DONE_THROTTLE_MS {
            return Ok(Jv::Null);
        }
    }
    let mut o = Jv::obj();
    o.set("kind", js::s("space-leave-done"));
    for (to, from) in [("space_id", "space_id"), ("member_id", "member_id"), ("left_at", "left_at")] {
        if let Some(v) = dot(leave, from)? {
            o.set(to, v);
        }
    }
    Ok(Jv::Obj(o))
}

/// `afterLeaveApplied`: the role this device bumps the version as, and the
/// remaining members the new roster goes to.
fn after_applied(updated: Option<&Jv>, me: Option<&Jv>, founder: bool, my_row: Option<&Jv>) -> S<Jv> {
    let role = if founder {
        js::s("founder")
    } else {
        js::or(opt(my_row, "role")?.as_ref(), js::s("guest"))
    };
    let mut to = Vec::new();
    for m in members::iterate(&dot(updated, "members")?.unwrap_or(Jv::Null))? {
        let id = dot(Some(&m), "deviceId")?;
        if truthy(id.as_ref()) && !members::has_device(&m, me)? && !same(id.as_ref(), Some(&js::s("aregoland"))) {
            to.push(id.unwrap());
        }
    }
    let mut o = Jv::obj();
    o.set("myRole", role);
    o.set("rosterTo", Jv::Arr(to));
    Ok(Jv::Obj(o))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "leaveTiming" => timing(),
        "leaveTravels" => Jv::Bool(!truthy(a("further")?.as_ref())),
        "leavePoster" => {
            let (from, devices, token, own) = (a("from")?, a("memberDevices")?, a("fromToken")?, a("own")?);
            poster(from.as_ref(), devices.as_ref(), truthy(token.as_ref()), own.as_ref())?
        }
        "leaveDeathFor" => {
            let (msg, e) = (a("msg")?, a("envelopeSpaceId")?);
            death_for(r, msg.as_ref(), e.as_ref())?
        }
        "leaveCarryReceipt" => {
            let (s, at) = (a("spaceId")?, a("leftAt")?);
            Jv::Str(receipt(s.as_ref(), at.as_ref()))
        }
        "leaveRosterKeys" => {
            let (s, d) = (a("space")?, a("deviceId")?);
            roster_keys(s.as_ref(), d.as_ref())?
        }
        "leaveCarryPlan" => {
            let (p, me, further) = (a("entry")?, a("me")?, a("further")?);
            carry_plan(p.as_ref(), me.as_ref(), further.as_ref())?
        }
        "leaveCarriesGone" => {
            let (s, p, o) = (a("spaceId")?, a("pending")?, a("orders")?);
            carries_gone(s.as_ref(), p.as_ref(), o.as_ref())?
        }
        "leaveDoneAnswer" => {
            let (l, prev, now) = (a("leave")?, a("prev")?, a("now")?);
            done_answer(l.as_ref(), prev.as_ref(), pjs::number(now.as_ref()))?
        }
        "leaveAfterApplied" => {
            let (u, me, f, row) = (a("updated")?, a("me")?, a("founderDevice")?, a("myRow")?);
            after_applied(u.as_ref(), me.as_ref(), truthy(f.as_ref()), row.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_receipt_reads_as_the_template_literal() {
        let t = |s: &str, at: Option<Jv>| crate::jsv::jv::lossy(&receipt(Some(&js::s(s)), at.as_ref()));
        assert_eq!(t("h", Some(Jv::Num(1.5))), "leave:h:1.5");
        assert_eq!(t("h", Some(js::s("gestern"))), "leave:h:0");
        assert_eq!(t("h", None), "leave:h:0");
        assert_eq!(t("h", Some(Jv::Num(-0.0))), "leave:h:0");
        assert_eq!(t("h", Some(Jv::Num(1e21))), "leave:h:1e+21");
    }
}
