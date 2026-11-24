//! The house's rigged rules (card 6, 5202az): five small decisions that had
//! stayed in their web files because the functions around them need keys,
//! the server and the bundle store.
//!
//! * **Whose cluster counts** (`space-member-devices.ts`, 1253): the server's
//!   cluster answer is used only when it lists this device; the siblings are
//!   its other, non-empty ids (`ownClusterIds`, `null` = the answer counts
//!   for nothing).
//! * **Does the node keep the founder's lists** (`space-acl.ts`, 3510db): only
//!   with a granted reader, and only when the server's list says one of the
//!   granted nodes is online (`is_online` exactly `true`); without a reader
//!   the list is not asked for (`houseListsKeptBy`, `null` = ask the list).
//! * **Which nodes get the house page** (`space-site-node.ts`, 3400cw): the
//!   house-wide ones — active, without rooms of their own — whose key reads
//!   (`siteHouseWideNodes`).
//! * **Is a verified bundle news** (`space-bundle-exchange.ts`, 3534g): when
//!   none was known, the known one is not v2, its signed form differs or its
//!   account signature does; the signed forms are asked of the web
//!   (`canon`, `canonicalBundleString`) only when it comes to them
//!   (`bundleIsNew`).
//! * **The role a farewell bumps the version as** (`space-farewell.ts`): the
//!   own row's role, `guest` when the row has none (`farewellRoleOf`).
//!
//! What stays on the web: the server calls, the signatures, the sealing to a
//! node, the bundle store, the version store.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{self, dot, elements, length, opt, same, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::type_err;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["ownClusterIds", "houseListsKeptBy", "siteHouseWideNodes", "bundleIsNew", "farewellRoleOf"];

/// `snapshot.self !== "listed"` → none; else the cluster's ids that are set and not mine.
fn cluster_ids(snapshot: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    if !same(dot(snapshot, "self")?.as_ref(), Some(&js::s("listed"))) {
        return Ok(Jv::Null);
    }
    let mut out = Vec::new();
    for d in elements(dot(snapshot, "devices")?.as_ref())? {
        let id = dot(Some(d), "deviceId")?;
        if truthy(id.as_ref()) && !same(id.as_ref(), me) {
            out.push(id.unwrap_or(Jv::Null));
        }
    }
    Ok(Jv::Arr(out))
}

/// `!readers.length` → `false`; without a list yet → `null` (ask it); then
/// `!!nodes?.some((n) => readers.includes(n.id) && n.is_online === true)`.
fn lists_kept_by(readers: Option<&Jv>, nodes: Option<&Jv>, asked: bool) -> S<Jv> {
    if length(readers)? == 0.0 || length(readers)?.is_nan() {
        return Ok(Jv::Bool(false));
    }
    if !asked {
        return Ok(Jv::Null);
    }
    let Some(list) = nodes.filter(|n| !matches!(n, Jv::Null)) else { return Ok(Jv::Bool(false)) };
    let r = readers.cloned().unwrap_or(Jv::Null);
    for n in elements(Some(list))? {
        if members::includes(&r, dot(Some(n), "id")?.as_ref())? && matches!(dot(Some(n), "is_online")?, Some(Jv::Bool(true))) {
            return Ok(Jv::Bool(true));
        }
    }
    Ok(Jv::Bool(false))
}

/// The house-wide, active nodes with the key they are sealed to; a key that
/// does not read is skipped.
fn house_wide(nodes: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    for n in members::iterate(nodes.unwrap_or(&Jv::Null))? {
        let active = same(dot(Some(&n), "status")?.as_ref(), Some(&js::s("active")));
        if !active {
            continue;
        }
        let rooms = dot(Some(&n), "scoped_rooms")?;
        if matches!(rooms, None | Some(Jv::Null)) {
            return Err(type_err().into());
        }
        if length(rooms.as_ref())? > 0.0 {
            continue;
        }
        let key = match dot(Some(&n), "public_key")? {
            Some(Jv::Str(t)) => match Jv::parse(&String::from_utf16_lossy(&t)) {
                Some(k) => k,
                None => continue,
            },
            Some(Jv::Null) => Jv::Null,
            Some(v @ (Jv::Num(_) | Jv::Bool(_))) => v,
            _ => continue,
        };
        let mut o = Lit::new();
        o.set("nodeId", dot(Some(&n), "id")?).set("nodeKeyJwk", Some(key));
        out.push(o.done());
    }
    Ok(Jv::Arr(out))
}

/// `!known || known.v !== 2 || canon(known) !== canon(verified) || known.accountSig !== verified.accountSig`.
fn bundle_is_new(r: &mut Run, known: Option<&Jv>, verified: Option<&Jv>) -> S<Jv> {
    if !truthy(known) || !same(dot(known, "v")?.as_ref(), Some(&Jv::Num(2.0))) {
        return Ok(Jv::Bool(true));
    }
    let a = r.step("canon", vec![arg_text(known)])?;
    let b = r.step("canon", vec![arg_text(verified)])?;
    if !a.strict_eq(&b) {
        return Ok(Jv::Bool(true));
    }
    Ok(Jv::Bool(!same(dot(known, "accountSig")?.as_ref(), dot(verified, "accountSig")?.as_ref())))
}

/// `(members ?? []).find((m) => memberHasDevice(m, me))?.role ?? 'guest'`.
fn farewell_role(list: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    for m in members::or_empty(list)? {
        if members::has_device(&m, me)? {
            return Ok(js::or(opt(Some(&m), "role")?.as_ref(), js::s("guest")));
        }
    }
    Ok(js::s("guest"))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "ownClusterIds" => {
            let (snap, me) = (a("snapshot")?, a("memberId")?);
            cluster_ids(snap.as_ref(), me.as_ref())?
        }
        "houseListsKeptBy" => {
            let (readers, nodes, asked) = (a("readers")?, a("nodes")?, a("asked")?);
            lists_kept_by(readers.as_ref(), nodes.as_ref(), matches!(asked, Some(Jv::Bool(true))))?
        }
        "siteHouseWideNodes" => house_wide(a("nodes")?.as_ref())?,
        "bundleIsNew" => {
            let (known, verified) = (a("known")?, a("verified")?);
            bundle_is_new(r, known.as_ref(), verified.as_ref())?
        }
        "farewellRoleOf" => {
            let (list, me) = (a("members")?, a("myDeviceId")?);
            farewell_role(list.as_ref(), me.as_ref())?
        }
        _ => return Ok(None),
    }))
}
