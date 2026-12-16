//! The rules of taking an MLS Welcome (5986e, card 0 §0.134.8): what
//! `mls/welcome.ts` decided itself, asked through `mls/welcome-hold.ts`
//! (380a/3510ac/3510dd/3301).
//!
//! * **The hold** (`welcomeHoldLimits`, `welcomeHoldAdd`, `welcomeHoldExpired`):
//!   a Welcome whose house this device does not know yet is held 10 minutes,
//!   at most 20 at once; a new one replaces the one of the same house and
//!   sender, the oldest go beyond the cap; one whose time ran out is let go
//!   unjudged.
//! * **The verdict** (`welcomeVerdictAct`): a fresh Welcome is ignored from a
//!   non-founder, held while the house is unknown, else joined; a held one is
//!   joined only from the founder.
//! * **What is looked at** (`welcomeTakeGate`): the Welcome's form and a sender
//!   over a pair room; from the house's node, the house it was sent for.
//! * **Before the join** (`welcomeJoinGate`): only the identity this device is
//!   in that house; never over a group state already held.

use super::js;
use super::roles::S;
use crate::cards::people::js as pjs;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 6] = [
    "welcomeHoldLimits",
    "welcomeHoldAdd",
    "welcomeHoldExpired",
    "welcomeVerdictAct",
    "welcomeTakeGate",
    "welcomeJoinGate",
];

/// How long a Welcome is held waiting for its house.
pub const HOLD_MS: f64 = 10.0 * 60.0 * 1000.0;
/// How many Welcomes are held at once.
pub const HOLD_MAX: f64 = 20.0;

fn truthy(v: &Option<Jv>) -> bool {
    v.as_ref().is_some_and(Jv::truthy)
}

/// `welcomeHoldAdd(held, spaceId, sender, now)`: `{replace, shift, until}`.
pub fn hold_add(held: &Option<Jv>, space: &Option<Jv>, sender: &Option<Jv>, now: &Option<Jv>) -> Jv {
    let list: &[Jv] = match held {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    };
    let replace = list
        .iter()
        .position(|p| match p {
            Jv::Arr(x) => pjs::same(x.first(), space.as_ref()) && pjs::same(x.get(1), sender.as_ref()),
            _ => false,
        })
        .map_or(-1.0, |i| i as f64);
    let after = list.len() as f64 - if replace >= 0.0 { 1.0 } else { 0.0 } + 1.0;
    let mut o = Jv::obj();
    o.set("replace", Jv::Num(replace));
    o.set("shift", Jv::Num((after - HOLD_MAX).max(0.0)));
    o.set("until", Jv::Num(pjs::number(now.as_ref()) + HOLD_MS));
    Jv::Obj(o)
}

/// `welcomeVerdictAct(verdict, held)`.
pub fn verdict_act(verdict: &Option<Jv>, held: bool) -> &'static str {
    let is = |s: &str| pjs::is_text(verdict.as_ref(), s);
    if held {
        if is("unknown-space") {
            return "hold";
        }
        return if is("founder") { "join" } else { "ignore" };
    }
    if is("not-founder") {
        "ignore"
    } else if is("unknown-space") {
        "hold"
    } else {
        "join"
    }
}

/// `welcomeTakeGate(args)`.
pub fn take_gate(a: &Jv) -> bool {
    let shape = a.get("shapeOk").is_some_and(Jv::truthy);
    if pjs::is_text(a.get("from"), "node") {
        return shape && pjs::same(a.get("innerSpaceId"), a.get("spaceId"));
    }
    shape && a.get("senderDeviceId").is_some_and(Jv::truthy)
}

/// `welcomeJoinGate(args)`.
pub fn join_gate(a: &Jv) -> &'static str {
    if pjs::is_text(a.get("at"), "identity") {
        return if pjs::same(a.get("myDeviceId"), a.get("houseDeviceId")) { "go" } else { "other-identity" };
    }
    if a.get("hasGroup").is_some_and(Jv::truthy) { "held" } else { "go" }
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "welcomeHoldLimits" => {
            let mut o = Jv::obj();
            o.set("ms", Jv::Num(HOLD_MS));
            o.set("max", Jv::Num(HOLD_MAX));
            Some(Jv::Obj(o))
        }
        "welcomeHoldAdd" => {
            let (held, space, sender, now) = (a("held")?, a("spaceId")?, a("sender")?, a("now")?);
            Some(hold_add(&held, &space, &sender, &now))
        }
        "welcomeHoldExpired" => {
            let (until, now) = (a("until")?, a("now")?);
            Some(Jv::Bool(pjs::number(until.as_ref()) < pjs::number(now.as_ref())))
        }
        "welcomeVerdictAct" => {
            let (verdict, held) = (a("verdict")?, a("held")?);
            Some(Jv::s(verdict_act(&verdict, truthy(&held))))
        }
        "welcomeTakeGate" => Some(Jv::Bool(take_gate(&a("args")?.unwrap_or(Jv::Null)))),
        "welcomeJoinGate" => Some(Jv::s(join_gate(&a("args")?.unwrap_or(Jv::Null)))),
        _ => return Err(super::unknown("roles", op).into()),
    })
}
