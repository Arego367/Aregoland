//! The absence flow card 5 decided on the web until 4460bg (cover 4460; card
//! 6 6.11, 189f, 379d, 3510ab, 4650, 4720c), questions of part `absence`:
//!
//! * `relayTo` — never a relay to the house's placeholder member;
//! * `pullTargets` — whom a member's pull goes to: every founder device the
//!   Haus knows but the asking one (the founder alone without a Haus record),
//!   nobody when there is no founder or I am it;
//! * `sickConsented` — „Krank" never leaves without its consent for this
//!   report;
//! * `route` — what a member's report or withdrawal does: the acting founder
//!   device distributes, any other device sends it to the founder's devices
//!   but itself (a withdrawal only with the stored record, as its reporter);
//! * `relayPlan` — what an incoming relay message does: a sync replaces the
//!   Haus's list only from the founder (from anyone when the Haus is not
//!   known here); everything else only on a founder device: a pull is
//!   answered, a report accepted, a withdrawal applied; any other kind is
//!   dropped. Card 6's facts (the Haus known, the founder's sender or
//!   device) are asked with `{need}`;
//! * `shownType` / `labelKey` — „Krank" shows only with its consent, else
//!   „unstated"; the shown type's i18n key.

use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv};

use super::arg;
use super::js::{self, def, get, iterate, or_undef, same, truthy, R};

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn lit(v: Option<&Jv>, s: &str) -> bool {
    same(v, Some(&Jv::s(s)))
}

fn plan(d: &str) -> Jv {
    obj(vec![("do", Jv::s(d))])
}

/// Whether a relay may go to `target`: never the house's placeholder member.
pub fn relay_to(target: Option<&Jv>) -> bool {
    !lit(target, "aregoland")
}

/// `requestAbsenceSyncFrom`'s targets (`founderId`, `requesterId`, and the
/// Haus's founder devices — `null` when the Haus is not known here).
pub fn pull_targets(a: &Jv) -> R<Jv> {
    let founder = arg(a, "founderId");
    let me = arg(a, "requesterId");
    if !truthy(founder) || same(founder, me) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let devices = match arg(a, "founderDevices") {
        None | Some(Jv::Null) => vec![or_undef(founder.cloned())],
        some => iterate(some)?,
    };
    Ok(Jv::Arr(devices.into_iter().filter(|t| !same(Some(t), me)).collect()))
}

/// 4650: `!(record.type === "sick" && !record.sickConsentAt)`.
pub fn sick_consented(record: Option<&Jv>) -> R<bool> {
    Ok(!(lit(get(record, "type")?, "sick") && !truthy(get(record, "sickConsentAt")?)))
}

/// What a member's `report` or `withdraw` does on this device (`kind`,
/// `spaceId`, `acts` — this device acts for the founder —, `founderDevices`,
/// `me`, and the report's `absence` or the withdrawal's `absenceId` with the
/// stored record `existing`).
pub fn route(a: &Jv) -> R<Jv> {
    let g = |n: &str| arg(a, n);
    if truthy(g("acts")) {
        return Ok(plan("distribute"));
    }
    let message = if lit(g("kind"), "report") {
        obj(vec![("kind", Jv::s("report")), ("spaceId", or_undef(g("spaceId").cloned())), ("absence", or_undef(g("absence").cloned()))])
    } else if lit(g("kind"), "withdraw") {
        let existing = g("existing");
        if !truthy(existing) {
            return Ok(plan("none"));
        }
        obj(vec![
            ("kind", Jv::s("withdraw")),
            ("spaceId", or_undef(g("spaceId").cloned())),
            ("absenceId", or_undef(g("absenceId").cloned())),
            ("reportedBy", or_undef(get(existing, "reportedBy")?.cloned())),
        ])
    } else {
        return Ok(plan("none"));
    };
    let me = g("me");
    let to: Vec<Jv> = iterate(g("founderDevices"))?.into_iter().filter(|t| !same(Some(t), me)).collect();
    Ok(obj(vec![("do", Jv::s("relay")), ("to", Jv::Arr(to)), ("message", message)]))
}

/// What an incoming relay message does (`msg`, card 6's `space`,
/// `founderSender`, `founderDevice`).
pub fn relay_plan(a: &Jv) -> R<Jv> {
    let msg = arg(a, "msg");
    let kind = get(msg, "kind")?;
    let need = |facts: &[&str]| obj(vec![("need", Jv::Bool(true)), ("facts", Jv::Arr(facts.iter().map(|f| Jv::s(f)).collect()))]);
    if lit(kind, "sync") {
        let Some(space) = arg(a, "space") else { return Ok(need(&["space", "founderSender"])) };
        if truthy(Some(space)) && !truthy(arg(a, "founderSender")) {
            return Ok(plan("none"));
        }
        return Ok(plan("replace"));
    }
    let Some(space) = arg(a, "space") else { return Ok(need(&["space", "founderDevice"])) };
    if !truthy(Some(space)) || !truthy(arg(a, "founderDevice")) {
        return Ok(plan("none"));
    }
    Ok(plan(if lit(kind, "request_sync") {
        "answer"
    } else if lit(kind, "report") {
        "accept"
    } else if lit(kind, "withdraw") {
        "withdraw"
    } else {
        "none"
    }))
}

/// `shownAbsenceType`: „Krank" only with its consent, else `unstated`.
pub fn shown_type(absence: Option<&Jv>) -> R<Jv> {
    let t = get(absence, "type")?;
    if lit(t, "sick") && !truthy(get(absence, "sickConsentAt")?) {
        return Ok(Jv::s("unstated"));
    }
    Ok(or_undef(t.cloned()))
}

/// `absenceTypeLabelKey`: `spaces.absenceType` and the type, its first
/// UTF-16 unit upper-cased as JavaScript does.
pub fn label_key(t: Option<&Jv>) -> R<Jv> {
    let Some(Jv::Str(s)) = def(t) else { return Err(type_error("type.charAt is not a function")) };
    let mut out: Vec<u16> = "spaces.absenceType".encode_utf16().collect();
    if let Some((first, rest)) = s.split_first() {
        out.extend(js::upper(&[*first]));
        out.extend_from_slice(rest);
    }
    Ok(Jv::Str(out))
}
