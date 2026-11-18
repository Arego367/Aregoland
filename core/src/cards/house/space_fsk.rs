//! The house's FSK, slice g (card 6 6.141 part 9g, 4016g): the decisions of
//! `space-fsk-grant.ts`, `space-fsk-rule.ts` and `space-fsk-load.ts` (1140,
//! 2943s/af, 2945t/ai/at, 3301).
//!
//! * **The level set a grant carries** (`canonicalFskLevels`): the known
//!   levels ascending and once, never more members than there are levels;
//!   **its signed string** (`spaceFskCanonical`); **what a house may be
//!   granted** (`grantableFskLevels`): its set, else its old single level,
//!   else 18.
//! * **The founder's grant** (`createSpaceFskGrant`): only the founder's
//!   device or his other device, a set that canonicalises, stamped at least
//!   1 ms after the previous one, signed with the account key;
//!   **the receiver's check** (`verifySpaceFskGrant`): version 1, the
//!   expected house and founder, levels exactly in canonical form, a finite
//!   stamp at most five minutes ahead, card 2's chain over the string;
//!   **whether the stored grant is current** (`spaceFskGrantIsCurrent`) and
//!   **which grant stands after a sync** (`resolveIncomingSpaceFskGrant`):
//!   only a strictly newer, genuine one not signed with a retired key — a
//!   local grant of this house keeps its stamp as the floor even when it no
//!   longer fits.
//! * **The own-FSK rule** (`storedSpaceFailsOwnFsk`): only with a known own
//!   level and device, only a public house, never one a device of my account
//!   (or the identity the house knows me as) is a member of; then the
//!   house's whole set counts. **The purge's choice** (`spacesAboveOwnFsk`):
//!   the stored houses that fail it, as positions.
//!
//! The account's other devices (`accountDevices`), the device a house knows
//! me as (`hausDevice`), the signer, the certificate and the signature are
//! asked of the web; card 2's chain is the core's own. Purging a house's data
//! stays web (`space-purge.ts`).

use serde_json::Value;

use super::js;
use super::roles::{self, tpl, Run, Stop, S, FUTURE_TOLERANCE_MS};
use super::store;
use super::sync::ask::arg_text;
use super::sync::members::{dot, elements, has_device, opt, same, truthy};
use crate::cards::app::fsk::{fsk_levels_from_floor, normalize_fsk_levels, space_level_for, SPACE_FSK_LEVELS};
use crate::cards::people::js::type_err;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 9] = [
    "canonicalFskLevels", "spaceFskCanonical", "grantableFskLevels", "createSpaceFskGrant", "verifySpaceFskGrant",
    "spaceFskGrantIsCurrent", "resolveIncomingSpaceFskGrant", "storedSpaceFailsOwnFsk", "spacesAboveOwnFsk",
];

fn num(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

fn is_v1(g: &Jv) -> bool {
    matches!(g.get("v"), Some(Jv::Num(n)) if *n == 1.0)
}

fn levels_jv(l: Vec<i64>) -> Jv {
    Jv::Arr(l.into_iter().map(|n| Jv::Num(n as f64)).collect())
}

/// `canonicalFskLevels(value)`: never longer than the level list, then `normalizeFskLevels`.
fn canonical_levels(v: Option<&Jv>) -> Option<Vec<i64>> {
    if matches!(v, Some(Jv::Arr(a)) if a.len() > SPACE_FSK_LEVELS.len()) {
        return None;
    }
    normalize_fsk_levels(&v.map(Jv::to_value).unwrap_or(Value::Null))
}

/// `list.join(",")` of a list (`null`/`undefined` members empty); anything else throws.
fn join(v: Option<&Jv>) -> S<U16> {
    let Some(Jv::Arr(items)) = v else { return Err(type_err().into()) };
    let mut out = Vec::new();
    for (i, x) in items.iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b','));
        }
        if !matches!(x, Jv::Null) {
            out.extend(js::string_of(Some(x)));
        }
    }
    Ok(out)
}

fn join_levels(l: &[i64]) -> U16 {
    u16s(&l.iter().map(i64::to_string).collect::<Vec<_>>().join(","))
}

/// `spaceFskCanonical(g)`: `space-fsk|<house>|<founder>|<stamp>|<levels>`.
fn canonical(g: Option<&Jv>) -> S<U16> {
    let mut out = u16s("space-fsk|");
    for k in ["space_id", "founder_id", "issued_at"] {
        out.extend(tpl(dot(g, k)?.as_ref()));
        out.push(u16::from(b'|'));
    }
    out.extend(join(dot(g, "levels")?.as_ref())?);
    Ok(out)
}

/// `grantableFskLevels(space)`.
fn grantable(space: Option<&Jv>) -> S<Vec<i64>> {
    Ok(canonical_levels(opt(space, "fskLevels")?.as_ref())
        .or_else(|| canonical_levels(opt(space, "fsk").ok().flatten().as_ref()))
        .unwrap_or_else(|| fsk_levels_from_floor(18)))
}

/// `createSpaceFskGrant(args)` (the founder path, and the founder's other device).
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
    let Some(levels) = canonical_levels(g("levels")?.as_ref()) else { return Ok(Jv::Null) };
    let allow_touch = matches!(g("allowTouch")?, Some(Jv::Bool(true)));
    let Some(cert) = roles::cert_of(r, sibling.as_ref(), allow_touch, &me)? else { return Ok(Jv::Null) };
    let now = num(g("issuedAt")?.as_ref()).unwrap_or(r.at);
    let prev = num(g("previousIssuedAt")?.as_ref()).filter(|n| n.is_finite()).unwrap_or(0.0);
    let mut base = Jv::obj();
    base.set("space_id", space.clone().unwrap_or(Jv::Null));
    base.set("levels", levels_jv(levels));
    base.set("issued_at", Jv::Num(now.max(prev + 1.0)));
    base.set("founder_id", founder);
    let base = Jv::Obj(base);
    let Some(sig) = roles::sign(r, &canonical(Some(&base))?, &me)? else { return Ok(Jv::Null) };
    let identity = match &sibling {
        Some(p) => p.get("identityPublicKeyJwk").cloned().unwrap_or(Jv::Null),
        None => my_key,
    };
    Ok(roles::record(base, "founder", identity, acct, cert, sig, None))
}

/// `verifySpaceFskGrant(grant, expected)`.
fn verify_grant(r: &mut Run, grant: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let Some(g) = grant.filter(|g| g.truthy()) else { return Ok(false) };
    if !is_v1(g) {
        return Ok(false);
    }
    let (space, founder) = (dot(ex, "spaceId")?, dot(ex, "founderId")?);
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(false);
    }
    if !same(g.get("space_id"), space.as_ref()) || !same(g.get("founder_id"), founder.as_ref()) {
        return Ok(false);
    }
    // The set exactly in canonical form: what is signed is what is read.
    let Some(levels) = canonical_levels(g.get("levels")) else { return Ok(false) };
    if !matches!(g.get("levels"), Some(Jv::Arr(_))) || join_levels(&levels) != join(g.get("levels"))? {
        return Ok(false);
    }
    let Some(issued) = num(g.get("issued_at")).filter(|n| n.is_finite()) else { return Ok(false) };
    let now = num(dot(ex, "now")?.as_ref()).unwrap_or(r.at);
    if issued > now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    let canon = canonical(Some(g))?;
    let f = |k: &str| g.get(k).cloned();
    Ok(r.chain(g.get("founder_id"), f("founder_identity_public_key_jwk"), f("founder_account_key_jwk"), f("founder_account_key_cert"), &canon, f("account_signature")))
}

/// `spaceFskGrantIsCurrent(space)`.
fn is_current(space: Option<&Jv>) -> S<bool> {
    let Some(g) = opt(space, "fskGrant")?.filter(|g| g.truthy()) else { return Ok(false) };
    if !is_v1(&g) {
        return Ok(false);
    }
    let id = dot(space, "id")?;
    if !truthy(id.as_ref()) || !same(g.get("space_id"), id.as_ref()) {
        return Ok(false);
    }
    let founder = dot(space, "founderId")?;
    if !truthy(founder.as_ref()) || !same(g.get("founder_id"), founder.as_ref()) {
        return Ok(false);
    }
    let Some(signed) = canonical_levels(g.get("levels")) else { return Ok(false) };
    Ok(signed == grantable(space)?)
}

/// `resolveIncomingSpaceFskGrant(args)`.
fn resolve_incoming(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let a = |k: &str| dot(args, k);
    let now = num(a("now")?.as_ref()).unwrap_or(r.at);
    let (space, founder, local) = (a("spaceId")?, a("founderId")?, a("localGrant")?);
    let local = local.filter(|l| l.truthy());
    let local_at = local.as_ref().and_then(|l| num(l.get("issued_at"))).filter(|n| n.is_finite());
    let local_fits = match &local {
        None => false,
        Some(l) => {
            is_v1(l)
                && same(l.get("space_id"), space.as_ref())
                && truthy(founder.as_ref())
                && same(l.get("founder_id"), founder.as_ref())
                && local_at.is_some()
                && canonical_levels(l.get("levels")).is_some()
        }
    };
    let keep = || {
        let mut o = Jv::obj();
        if local_fits {
            o.set("fskGrant", local.clone().unwrap());
        }
        o.set("via", js::s("local"));
        Jv::Obj(o)
    };
    let incoming = a("incomingGrant")?;
    let Some(inc) = incoming.filter(|i| i.truthy()) else { return Ok(keep()) };
    let Some(inc_at) = num(inc.get("issued_at")) else { return Ok(keep()) };
    if local_fits && inc_at <= local_at.unwrap_or(f64::NAN) {
        return Ok(keep());
    }
    // A local grant of this house keeps its stamp as the floor, fitting or not.
    let floor = local.as_ref().filter(|l| same(l.get("space_id"), space.as_ref())).and(local_at);
    if floor.is_some_and(|f| inc_at <= f) {
        return Ok(keep());
    }
    let mut ex = Jv::obj();
    if let Some(v) = space {
        ex.set("spaceId", v);
    }
    if let Some(v) = founder {
        ex.set("founderId", v);
    }
    ex.set("now", Jv::Num(now));
    if !verify_grant(r, Some(&inc), Some(&Jv::Obj(ex)))? || r.retired(&inc) {
        return Ok(keep());
    }
    let mut out = Jv::obj();
    out.set("fskGrant", inc);
    out.set("via", js::s("incoming"));
    Ok(Jv::Obj(out))
}

/// An answer of the web that must be there.
fn asked(r: &mut Run, f: &str, args: Vec<Value>) -> S<Value> {
    r.ask.rule(f, args).ok_or(Stop::Wait)
}

/// `spaceFskLevels({fsk: space.fsk ?? 18, fskLevels: space.fskLevels})`.
fn house_levels(space: Option<&Jv>) -> S<Vec<i64>> {
    if let Some(l) = normalize_fsk_levels(&dot(space, "fskLevels")?.map(|v| v.to_value()).unwrap_or(Value::Null)) {
        return Ok(l);
    }
    match dot(space, "fsk")? {
        None | Some(Jv::Null) => Ok(fsk_levels_from_floor(18)),
        Some(Jv::Num(n)) if n.fract() == 0.0 && n.is_finite() => Ok(fsk_levels_from_floor(n as i64)),
        // The fsk card takes only a whole number as a floor.
        _ => Err(type_err().into()),
    }
}

/// `storedSpaceFailsOwnFsk(space, myDeviceId, ownLevel)`.
fn fails(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>, own: Option<&Jv>) -> S<bool> {
    if matches!(own, Some(Jv::Null)) || !truthy(me) {
        return Ok(false);
    }
    if !matches!(dot(space, "visibility")?, Some(Jv::Str(v)) if v == u16s("public")) {
        return Ok(false);
    }
    // This device and every device of the own account it knows.
    let mut mine: Vec<Jv> = vec![me.cloned().unwrap()];
    if let Some(Value::Array(ids)) = Some(asked(r, "accountDevices", vec![])?) {
        for id in ids {
            let id = Jv::from_value(&id);
            if id.truthy() && !mine.iter().any(|m| m.strict_eq(&id)) {
                mine.push(id);
            }
        }
    }
    // 3301 (H1): a house I am in under a profile is mine too.
    let id = dot(space, "id")?;
    if truthy(id.as_ref()) {
        let haus = Jv::from_value(&asked(r, "hausDevice", vec![arg_text(id.as_ref())])?);
        if haus.truthy() && !mine.iter().any(|m| m.strict_eq(&haus)) {
            mine.push(haus);
        }
    }
    let members = match dot(space, "members")? {
        None | Some(Jv::Null) => Vec::new(),
        m => elements(m.as_ref())?.clone(),
    };
    for m in &members {
        for d in &mine {
            if has_device(m, Some(d))? {
                return Ok(false);
            }
        }
    }
    let levels = house_levels(space)?;
    // 5022: the own level reads as its house level (14 → 12, 21 → 18).
    let allowed = match own {
        Some(Jv::Num(n)) => space_level_for(*n).is_some_and(|own| levels.contains(&own)),
        _ => false,
    };
    Ok(!allowed)
}

/// `purgeSpacesAboveOwnFsk`'s choice: the stored houses that fail the rule, as
/// positions in `loadSpaces()` (the web purges exactly those objects).
fn above(r: &mut Run, me: Option<&Jv>, own: Option<&Jv>) -> S<Jv> {
    if matches!(own, None | Some(Jv::Null)) || !truthy(me) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let mut out = Vec::new();
    let mut waiting = false;
    for (i, h) in store::load(r.cx).iter().enumerate() {
        match fails(r, Some(h), me, own) {
            Ok(true) => out.push(Jv::Num(i as f64)),
            Ok(false) => {}
            Err(Stop::Wait) => waiting = true,
            Err(e) => return Err(e),
        }
    }
    if waiting {
        return Err(Stop::Wait);
    }
    Ok(Jv::Arr(out))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "canonicalFskLevels" => canonical_levels(a("value")?.as_ref()).map_or(Jv::Null, levels_jv),
        "spaceFskCanonical" => Jv::Str(canonical(a("g")?.as_ref())?),
        "grantableFskLevels" => levels_jv(grantable(a("space")?.as_ref())?),
        "createSpaceFskGrant" => create_grant(r, a("args")?.as_ref())?,
        "verifySpaceFskGrant" => {
            let (g, ex) = (a("grant")?, a("expected")?);
            Jv::Bool(verify_grant(r, g.as_ref(), ex.as_ref())?)
        }
        "spaceFskGrantIsCurrent" => Jv::Bool(is_current(a("space")?.as_ref())?),
        "resolveIncomingSpaceFskGrant" => resolve_incoming(r, a("args")?.as_ref())?,
        "storedSpaceFailsOwnFsk" => {
            let (s, me, own) = (a("space")?, a("myDeviceId")?, a("ownLevel")?);
            Jv::Bool(fails(r, s.as_ref(), me.as_ref(), own.as_ref())?)
        }
        "spacesAboveOwnFsk" => {
            let (me, own) = (a("myDeviceId")?, a("ownLevel")?);
            above(r, me.as_ref(), own.as_ref())?
        }
        _ => return Err(Stop::Err(super::unknown("roles", op))),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_set_longer_than_the_levels_is_none() {
        let six = Jv::parse("[6,6,6,6,6,6]").unwrap();
        assert!(canonical_levels(Some(&six)).is_none());
        assert_eq!(canonical_levels(Some(&Jv::parse("[18,12,16]").unwrap())), Some(vec![12, 16, 18]));
        assert_eq!(canonical_levels(Some(&Jv::Num(12.0))), Some(vec![12, 16, 18]));
        assert!(canonical_levels(Some(&Jv::Num(7.0))).is_none());
    }

    #[test]
    fn the_string_joins_levels_as_javascript_does() {
        let g = Jv::parse(r#"{"space_id":"s","founder_id":"f","issued_at":5,"levels":[12,null,18]}"#).unwrap();
        assert_eq!(crate::jsv::jv::lossy(&canonical(Some(&g)).ok().unwrap()), "space-fsk|s|f|5|12,,18");
    }
}
