//! The rules `space-wishes.ts` and `space-wishes-rules.ts` kept around the
//! core's Wünsche records (card 6 6.135/6.136, 6.141 part 9; 2702, 4016,
//! 4356; moved by 5202e). The records, their checks, the writes, the messages
//! and the views are the other `wishes_*` parts; these are the rules around
//! them:
//!
//! * **What goes to which node** (`wishSealedTargets`): after the house's own
//!   nodes took a record over the line, it goes sealed to every granted node
//!   not reached that way — a new node grant also to its own node; a request
//!   likewise to the granted nodes the line did not reach.
//! * **The own records still unsigned** (`wishUnsignedOwn`): in a house with
//!   the Wünsche area on, every record without proof written in my member's
//!   name, kind by kind in the order a snapshot is built — they are signed and
//!   sent again.
//! * **The roster a moderating node gets** (`wishSealKeyPick`,
//!   `wishRosterNameStands`): an own device is sealed to with its own public
//!   key when its private key is here, else with its seal certificate's key;
//!   another member's device with the seal key of its learned identity key,
//!   else of the key its roster row proved; a member's own name stands unless
//!   it is empty or a device id.
//! * **Which verdicts wake the members** (`wishVerdictsSent`): those written
//!   and signed.
//! * **What follows a write** (`wishAfterWrite`): a decided report hides its
//!   target unless it was no violation, a violation asks whether a lock
//!   follows; a node switched on as moderating gets the roster and the
//!   records.
//! * **The rule defaults and limits** (`wishRuleValues`): our proposal and the
//!   limits the settings show (the same limits the rules' check holds).
//!
//! The web keeps the sends, the sealing, the proofs, the identities and keys,
//! the names it resolves, the wake and the store events.

use super::js;
use super::roles::{Run, S};
use super::sync::members::{self, dot, opt, same, truthy};
use super::wishes_rules as rules;
use crate::cards::account::identity::is_device_id;
use crate::jsv::jv::Jv;
use crate::jsv::text::trim;
use crate::jsv::wire::Members;

pub const OPS: [&str; 7] = ["wishSealedTargets", "wishUnsignedOwn", "wishSealKeyPick", "wishRosterNameStands", "wishVerdictsSent", "wishAfterWrite", "wishRuleValues"];

/// Our proposal (2702h), the prefilled values of every house.
const DEFAULTS: &str = r#"{"spamPoints":1,"insultPoints":2,"windowDays":90,"ladder":[{"from":2,"days":1},{"from":4,"days":7},{"from":6,"days":30}],"banSuggestAt":10,"categories":["Allgemein","Idee","Fehler","Sonstiges"]}"#;

fn rule_values() -> Jv {
    let mut limits = Jv::obj();
    for (k, v) in [
        ("maxPointsPerReport", rules::MAX_POINTS_PER_REPORT),
        ("maxWindowDays", rules::MAX_WINDOW_DAYS),
        ("maxLockDays", rules::MAX_LOCK_DAYS),
        ("maxSteps", rules::MAX_STEPS as f64),
        ("maxThreshold", rules::MAX_THRESHOLD),
        ("maxCategories", rules::MAX_CATEGORIES as f64),
        ("maxCategoryLength", rules::MAX_CATEGORY_LENGTH as f64),
    ] {
        limits.set(k, Jv::Num(v));
    }
    let mut o = Jv::obj();
    o.set("defaults", Jv::parse(DEFAULTS).unwrap_or(Jv::Null));
    o.set("limits", Jv::Obj(limits));
    Jv::Obj(o)
}

/// The granted nodes a record or request goes to sealed: the active grants
/// (and a new grant that is not among them yet), less those `reached` over
/// the line.
fn sealed_targets(r: &mut Run, space: Option<&Jv>, reached: Option<&Jv>, also: Option<&Jv>) -> S<Jv> {
    let mut sealed = super::wishes::active_nodes(r, space)?;
    if let Some(g) = also.filter(|g| truthy(Some(g))) {
        let id = dot(Some(g), "nodeId")?;
        let mut known = false;
        for n in &sealed {
            if same(dot(Some(n), "nodeId")?.as_ref(), id.as_ref()) {
                known = true;
                break;
            }
        }
        if !known {
            sealed.push(g.clone());
        }
    }
    let reached = members::or_empty(reached)?;
    let mut out = Vec::new();
    for n in sealed {
        let id = dot(Some(&n), "nodeId")?;
        if !reached.iter().any(|x| same(Some(x), id.as_ref())) {
            out.push(n);
        }
    }
    Ok(Jv::Arr(out))
}

/// The own records without proof: `null` without a house, with the area off
/// or without my member; else `[{kind, rec}]` in the snapshot order.
fn unsigned_own(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    if !truthy(space) || !opt(opt(space, "features")?.as_ref(), "wishes")?.is_some_and(|v| matches!(v, Jv::Bool(true))) {
        return Ok(Jv::Null);
    }
    let Some(member) = super::wishes::member_id(r, space, me)?.filter(|m| truthy(Some(m))) else { return Ok(Jv::Null) };
    let id = dot(space, "id")?;
    let mut out = Vec::new();
    for kind in super::wishes_messages::ORDER {
        let k = js::s(kind);
        for rec in super::wishes::records(r, Some(&k), id.as_ref())? {
            if truthy(dot(Some(&rec), "writeProof")?.as_ref()) {
                continue;
            }
            if !super::wishes_messages::written_for(Some(&k), Some(&rec))?.strict_eq(&member) {
                continue;
            }
            let mut o = Jv::obj();
            o.set("kind", k.clone());
            o.set("rec", rec);
            out.push(Jv::Obj(o));
        }
    }
    Ok(Jv::Arr(out))
}

/// Which key a roster device is sealed to: `{use: jwk}` (the key itself),
/// `{sealOf: jwk}` (the seal key of this identity key) or `null`.
fn seal_key_pick(own: bool, own_private: bool, own_public: Option<&Jv>, seal_cert: Option<&Jv>, learned: Option<&Jv>, proven: Option<&Jv>) -> Jv {
    let wrap = |k: &str, v: &Jv| {
        let mut o = Jv::obj();
        o.set(k, v.clone());
        Jv::Obj(o)
    };
    if own {
        if own_private && truthy(own_public) {
            return wrap("use", own_public.unwrap());
        }
        return match seal_cert.filter(|c| truthy(Some(c))) {
            Some(c) => wrap("use", c),
            None => Jv::Null,
        };
    }
    match [learned, proven].into_iter().flatten().find(|k| !matches!(k, Jv::Null)) {
        Some(k) if truthy(Some(k)) => wrap("sealOf", k),
        _ => Jv::Null,
    }
}

/// A member's own name stands: not empty after trimming, and no device id.
fn name_stands(given: Option<&Jv>) -> bool {
    match given {
        Some(Jv::Str(s)) => {
            let t = trim(s);
            !t.is_empty() && !is_device_id(t)
        }
        _ => false,
    }
}

/// The verdicts that went out (written and signed): their item ids.
fn verdicts_sent(results: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    for r in members::or_empty(results)? {
        if !opt(Some(&r), "ok")?.is_some_and(|v| v.truthy()) {
            continue;
        }
        let rec = dot(Some(&r), "record")?;
        if truthy(opt(rec.as_ref(), "writeProof")?.as_ref()) {
            out.push(dot(rec.as_ref(), "itemId")?.unwrap_or(Jv::Null));
        }
    }
    Ok(Jv::Arr(out))
}

/// What follows a write: `hide` (the decided report's target), `lockFor`
/// (whose lock to look at after a violation) and `push` (a moderating node).
fn after_write(writer: Option<&Jv>, input: Option<&Jv>, result: Option<&Jv>) -> S<Jv> {
    let ok = opt(result, "ok")?.is_some_and(|v| v.truthy());
    let is = |w: &str| writer.is_some_and(|x| x.is_str(w));
    let outcome = opt(input, "outcome")?;
    let out_is = |o: &str| outcome.as_ref().is_some_and(|x| x.is_str(o));
    let mut o = Jv::obj();
    o.set("hide", Jv::Bool(ok && is("decideWishReport") && !out_is("no-violation")));
    let lock = if ok && is("decideWishReport") && out_is("violation") {
        dot(dot(result, "record")?.as_ref(), "personId")?.unwrap_or(Jv::Null)
    } else {
        Jv::Null
    };
    o.set("lockFor", lock);
    o.set("push", Jv::Bool(ok && is("setWishNode") && truthy(opt(input, "moderates")?.as_ref())));
    Ok(Jv::Obj(o))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "wishSealedTargets" => {
            let (s, reached, also) = (a("space")?, a("reached")?, a("alsoGrant")?);
            sealed_targets(r, s.as_ref(), reached.as_ref(), also.as_ref())?
        }
        "wishUnsignedOwn" => {
            let (s, me) = (a("space")?, a("me")?);
            unsigned_own(r, s.as_ref(), me.as_ref())?
        }
        "wishSealKeyPick" => {
            let (own, private, public, cert, learned, proven) = (a("own")?, a("ownPrivate")?, a("ownPublic")?, a("sealCert")?, a("learned")?, a("proven")?);
            seal_key_pick(truthy(own.as_ref()), truthy(private.as_ref()), public.as_ref(), cert.as_ref(), learned.as_ref(), proven.as_ref())
        }
        "wishRosterNameStands" => Jv::Bool(name_stands(a("given")?.as_ref())),
        "wishVerdictsSent" => verdicts_sent(a("results")?.as_ref())?,
        "wishAfterWrite" => {
            let (w, i, res) = (a("writer")?, a("input")?, a("result")?);
            after_write(w.as_ref(), i.as_ref(), res.as_ref())?
        }
        "wishRuleValues" => rule_values(),
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jsv::jv::u16s;

    #[test]
    fn a_name_stands_unless_empty_or_a_device_id() {
        let s = |t: &str| Jv::Str(u16s(t));
        assert!(name_stands(Some(&s("  Bert  "))));
        assert!(!name_stands(Some(&s("   "))));
        assert!(!name_stands(Some(&s(" AC-12-34 "))));
        assert!(!name_stands(Some(&s("a1a1a1a1a1a1"))));
        assert!(!name_stands(None));
    }
}
