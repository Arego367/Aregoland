//! The rules the small house syncs kept beside the core (card 6 6.47, 6.87,
//! 6.98, 6.111; moved by 5202f) — `space-helper.ts`,
//! `space-room-rights-sync.ts`, `space-removal-sync.ts`, `space-death-sync.ts`:
//!
//! * **The network helper** (`helperShouldRelay`, `helperTiming`,
//!   `helperRetry`, `helperSubsDiff`, `helperSubCanonical`,
//!   `helperSubMessage`, `helperUnsubMessage`, `helperAuthMessage`): this
//!   device relays a house when the helper is on for it, and on mobile data
//!   only when that is allowed; the login names the device, its name and key,
//!   its FSK level (0 without one) and hides the online status; a
//!   subscription is signed as `helper-sub|<house>|<device>|<ms>`; the houses
//!   to subscribe are the active ones not yet subscribed, the ones to drop the
//!   subscribed ones no longer active; a refused subscription is tried again
//!   after 5 s, doubling up to 5 minutes; a lost line is reopened after 4 s.
//! * **Room rights** (`roomRightsRecipients`, `roomRightsRetry`): a change or
//!   a request goes to every member's device id and the founder, never to
//!   this device or `aregoland`; a change that did not arrive goes again after
//!   30 s, 2 and 10 minutes — not after the server's refusal, and only to a
//!   member still there (asked anew before each try).
//! * **The removal notice** (`removalAnswerDue`): one answer a minute per
//!   device and house.
//! * **The server purges of closed houses** (`deathPurgeStep`,
//!   `deathPurgeClears`): a pending purge runs with this house's identity —
//!   not silently when signing needs a touch — when the death is the own
//!   founder's or the house was closed here; else it goes; it stays pending
//!   only when the server said retry.
//!
//! The web keeps the socket, the signatures, the sends, the timers and the
//! stores these read.

use super::js;
use super::roles::{tpl, Run, S};
use super::sync::members::{self, dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 14] = [
    "helperShouldRelay", "helperTiming", "helperRetry", "helperSubsDiff", "helperSubCanonical", "helperSubMessage", "helperUnsubMessage",
    "helperAuthMessage", "roomRightsRecipients", "roomRightsRetry", "removalAnswerDue", "deathPurgeStep", "deathPurgeClears", "roomRightsRetryDelays",
];

/// A lost helper line is reopened after this.
pub const HELPER_RECONNECT_MS: f64 = 4000.0;
/// A refused subscription is tried again after this, doubling …
pub const HELPER_RETRY_MIN_MS: f64 = 5_000.0;
/// … up to this.
pub const HELPER_RETRY_MAX_MS: f64 = 5.0 * 60_000.0;
/// A room-rights change that did not arrive goes again after these.
pub const ROOM_RIGHTS_RETRY_MS: [f64; 3] = [30_000.0, 120_000.0, 600_000.0];
/// One removal answer a minute per device and house.
pub const REMOVAL_ANSWER_THROTTLE_MS: f64 = 60.0 * 1000.0;

fn obj(pairs: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

fn json_text(v: Jv) -> Jv {
    Jv::Str(u16s(&v.text()))
}

fn should_relay(config: Option<&Jv>, cellular: bool) -> S<bool> {
    if !truthy(opt(config, "enabled")?.as_ref()) {
        return Ok(false);
    }
    Ok(!(cellular && !truthy(opt(config, "mobileData")?.as_ref())))
}

fn retry(delay: Option<&Jv>) -> Jv {
    let d = pjs::number(delay);
    obj(vec![("wait", Some(Jv::Num(d))), ("next", Some(Jv::Num((d * 2.0).min(HELPER_RETRY_MAX_MS))))])
}

fn subs_diff(active: Option<&Jv>, subscribed: Option<&Jv>) -> S<Jv> {
    let active = members::or_empty(active)?;
    let subscribed = members::or_empty(subscribed)?;
    let has = |list: &[Jv], x: &Jv| list.iter().any(|y| y.strict_eq(x));
    let add: Vec<Jv> = active.iter().filter(|x| !has(&subscribed, x)).cloned().collect();
    let remove: Vec<Jv> = subscribed.iter().filter(|x| !has(&active, x)).cloned().collect();
    Ok(obj(vec![("add", Some(Jv::Arr(add))), ("remove", Some(Jv::Arr(remove)))]))
}

fn sub_canonical(space: Option<&Jv>, device: Option<&Jv>, ts: Option<&Jv>) -> Jv {
    let mut c = u16s("helper-sub");
    for p in [space, device, ts] {
        c.push(u16::from(b'|'));
        c.extend(tpl(p));
    }
    Jv::Str(c)
}

fn auth_message(identity: Option<&Jv>, fsk_level: Option<&Jv>) -> S<Jv> {
    let level = match fsk_level {
        None | Some(Jv::Null) => Jv::Num(0.0),
        Some(l) => l.clone(),
    };
    Ok(json_text(obj(vec![
        ("type", Some(js::s("auth"))),
        ("deviceId", opt(identity, "deviceId")?),
        ("displayName", opt(identity, "displayName")?),
        ("publicKeyJwk", opt(identity, "publicKeyJwk")?),
        ("fsk_stufe", Some(level)),
        ("hideOnlineStatus", Some(Jv::Bool(true))),
    ])))
}

/// Every member's device id and the founder, in that order, once each; never
/// this device or `aregoland`. Last, one of this person's own further devices
/// (6575): the send fans out to the rest of them.
fn room_recipients(space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    if !truthy(space) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let mut ids: Vec<Jv> = Vec::new();
    let mut add = |v: Jv| {
        if !ids.iter().any(|x| x.strict_eq(&v)) {
            ids.push(v);
        }
    };
    for m in members::iterate(&dot(space, "members")?.unwrap_or(Jv::Null))? {
        let id = dot(Some(&m), "deviceId")?;
        if truthy(id.as_ref()) {
            add(id.unwrap());
        }
    }
    let founder = dot(space, "founderId")?;
    if truthy(founder.as_ref()) {
        add(founder.unwrap());
    }
    let me = me.cloned().unwrap_or(Jv::Null);
    ids.retain(|x| !x.strict_eq(&me) && !x.is_str("aregoland"));
    if let Some(row) = members::find(dot(space, "members")?.as_ref(), Some(&me))? {
        let own = members::device_ids(&row)?.into_iter().flatten().find(|d| truthy(Some(d)) && !d.strict_eq(&me));
        if let Some(own) = own.filter(|d| !ids.iter().any(|x| x.strict_eq(d))) {
            ids.push(own);
        }
    }
    Ok(Jv::Arr(ids))
}

/// After a change's send: `null` (no further try), else the wait before the next.
fn room_retry(result: Option<&Jv>, round: f64) -> S<Jv> {
    if truthy(opt(result, "ok")?.as_ref()) || opt(result, "reason")?.is_some_and(|r| r.is_str("rejected")) {
        return Ok(Jv::Null);
    }
    if !(round >= 0.0) || round >= ROOM_RIGHTS_RETRY_MS.len() as f64 || round.fract() != 0.0 {
        return Ok(Jv::Null);
    }
    Ok(Jv::Num(ROOM_RIGHTS_RETRY_MS[round as usize]))
}

fn answer_due(prev: Option<&Jv>, now: f64) -> bool {
    match prev {
        None | Some(Jv::Null) => true,
        Some(p) => !(now - pjs::number(Some(p)) < REMOVAL_ANSWER_THROTTLE_MS),
    }
}

/// One pending purge: `skip` (not now), `clear` (it goes) or `run`.
fn purge_step(m: &Jv) -> S<Jv> {
    let g = |k: &str| m.get(k).cloned();
    let only = g("onlySpaceId");
    let step = if truthy(only.as_ref()) && !same(g("spaceId").as_ref(), only.as_ref()) {
        "skip"
    } else if !truthy(g("hasIdentity").as_ref()) || (!truthy(g("interactive").as_ref()) && truthy(g("touch").as_ref())) {
        "skip"
    } else {
        let death = g("death");
        let own = same(opt(death.as_ref(), "founder_id")?.as_ref(), g("me").as_ref());
        if !truthy(death.as_ref()) || (!own && !truthy(g("closedHere").as_ref())) {
            "clear"
        } else {
            "run"
        }
    };
    Ok(js::s(step))
}

pub(super) fn run(_r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "helperShouldRelay" => {
            let (c, cell) = (a("config")?, a("cellular")?);
            Jv::Bool(should_relay(c.as_ref(), truthy(cell.as_ref()))?)
        }
        "helperTiming" => obj(vec![("reconnectMs", Some(Jv::Num(HELPER_RECONNECT_MS))), ("retryMinMs", Some(Jv::Num(HELPER_RETRY_MIN_MS)))]),
        "helperRetry" => retry(a("delay")?.as_ref()),
        "helperSubsDiff" => {
            let (act, sub) = (a("active")?, a("subscribed")?);
            subs_diff(act.as_ref(), sub.as_ref())?
        }
        "helperSubCanonical" => {
            let (s, d, t) = (a("spaceId")?, a("deviceId")?, a("timestamp")?);
            sub_canonical(s.as_ref(), d.as_ref(), t.as_ref())
        }
        "helperSubMessage" => {
            let (s, t, sig) = (a("spaceId")?, a("timestamp")?, a("signature")?);
            json_text(obj(vec![("type", Some(js::s("helper_sub"))), ("space_id", s), ("timestamp", t), ("signature", sig)]))
        }
        "helperUnsubMessage" => json_text(obj(vec![("type", Some(js::s("helper_unsub"))), ("space_id", a("spaceId")?)])),
        "helperAuthMessage" => {
            let (i, f) = (a("identity")?, a("fskLevel")?);
            auth_message(i.as_ref(), f.as_ref())?
        }
        "roomRightsRecipients" => {
            let (s, me) = (a("space")?, a("me")?);
            room_recipients(s.as_ref(), me.as_ref())?
        }
        "roomRightsRetry" => {
            let (res, round) = (a("result")?, a("round")?);
            room_retry(res.as_ref(), pjs::number(round.as_ref()))?
        }
        "roomRightsRetryDelays" => Jv::Arr(ROOM_RIGHTS_RETRY_MS.iter().map(|n| Jv::Num(*n)).collect()),
        "removalAnswerDue" => {
            let (p, now) = (a("prev")?, a("now")?);
            Jv::Bool(answer_due(p.as_ref(), pjs::number(now.as_ref())))
        }
        "deathPurgeStep" => purge_step(&a("step")?.unwrap_or(Jv::Null))?,
        "deathPurgeClears" => Jv::Bool(!a("outcome")?.is_some_and(|o| o.is_str("retry"))),
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
