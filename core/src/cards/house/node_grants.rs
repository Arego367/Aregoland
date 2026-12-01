//! The house node, slice a (card 6 6.141 part 10a, 4017a): the house grant
//! for a node and the node's own keys — the decisions of `node-grant.ts`,
//! `node-grant-duty.ts` and `node-olm-bundle.ts` (3510am, 3510cn, 3510cq).
//!
//! * **The grant** (`NodeGrant`, „Haus-Vollmacht", 6.73): a founder-signed
//!   record per node naming the house, the node and its public P-256 key, and
//!   whether it holds (`active`); a newer one with `active: false` takes it
//!   back. Its string is `space-node-grant|` + the JSON list of house, node,
//!   founder, stamp, `active` and the key's `x`/`y`, so no field can shift
//!   into another. The founder device signs it, or one of its siblings AS it
//!   (3510aw).
//! * **The receiver's checks**: the form (a `node-…` id, a boolean `active`, a
//!   finite stamp, a public key without private part, each coordinate at most
//!   64 units), the RESOLVED founder (never the record's own word), only the
//!   canonical key spelling, a stamp at most five minutes ahead, card 2's
//!   chain. A sync's grants are capped before any crypto (64 read, 32 kept),
//!   only strictly newer than the local one per node count (whoever signed
//!   that one), and a new one signed with a retired account key is refused
//!   (3510ce).
//! * **What holds now**: per node the newest grant, active and by the house's
//!   CURRENT founder (a grant of an earlier founder counts no more after a
//!   hand-over).
//! * **The founder's duty**: which nodes get a grant (a main node for the
//!   whole house), what to sign given the server's list (a grant where none
//!   holds for the node's key, a withdrawal where the node is gone), and what
//!   the server does not hold yet.
//! * **The node's 1:1 and MLS keys**: a node's id is no fingerprint of its
//!   key, so its Olm bundle and its MLS KeyPackages count only when the node
//!   key the house's current grant names signed them
//!   (`<node>:node-olm-bundle:v1:<identity>:<fallback>`,
//!   `<node>:node-mls-keypackages:v1:<kp>…`). That ECDSA check is the core's
//!   own (`verifyAnyIdentitySignature`, the WebAuthn hull included).
//! * **The node's house line address** (5567, card 6.73): a main node names
//!   its own door (`HOUSE_LINE_URL`, a bare `wss://host[:port]`) at its login,
//!   signed by its node key over `<node>:node-house-line:v1:<url>`. The server
//!   keeps one per node and hands the list on; a member takes an address only
//!   when the node key the house's current grant names signed exactly it.
//!
//! Card 2's chain, a retired key, this device's signer, the founder-sibling
//! persona, the certificate and the signature are asked of the web the way
//! the signed roles ask them ([`super::roles`]).

use std::collections::HashMap;

use super::js;
use super::roles::{self, Run, S, FUTURE_TOLERANCE_MS};
use super::sync::ask::arg_text;
use super::sync::members::{dot, length, opt, same, truthy};
use super::wishes::is_node_id;
use super::wishes_proof;
use crate::cards::people::js as pjs;
use crate::formats::account::verify_any_identity_signature;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 16] = [
    "publicNodeKey",
    "nodeGrantCanonical",
    "createNodeGrant",
    "verifyNodeGrant",
    "verifyIncomingNodeGrants",
    "combineNodeGrants",
    "activeNodeGrant",
    "nodeWantsGrant",
    "nodeGrantsToSign",
    "nodeGrantsToPost",
    "canonicalNodeOlmBundleString",
    "verifyNodeOlmBundle",
    "canonicalNodeMlsKeyPackagesString",
    "verifyNodeMlsKeyPackages",
    "canonicalNodeHouseLineString",
    "verifyNodeHouseLines",
];

/// (`isNodeId` is part 9b's op, [`super::wishes`]: the same test.)
///
/// A house has few servers; this caps what a sync can make a member check.
pub const MAX_NODE_GRANTS: usize = 32;

fn is(v: Option<&Jv>, t: &str) -> bool {
    pjs::is_text(v, t)
}

fn num(v: Option<&Jv>) -> Option<f64> {
    pjs::num_of(v)
}

/// `publicNodeKey(v)`: the public P-256 key in its canonical form; `None` for
/// anything else (a private part is refused).
pub(super) fn public_node_key(v: Option<&Jv>) -> Option<Jv> {
    let k = v.filter(|v| v.truthy())?;
    let Jv::Obj(o) = k else {
        // An array is an object too, but has none of these members.
        return None;
    };
    if !is(o.get("kty"), "EC") || !is(o.get("crv"), "P-256") || o.get("d").is_some() {
        return None;
    }
    let (Some(Jv::Str(x)), Some(Jv::Str(y))) = (o.get("x"), o.get("y")) else { return None };
    if x.is_empty() || y.is_empty() || x.len() > 64 || y.len() > 64 {
        return None;
    }
    let mut out = Jv::obj();
    out.set("kty", Jv::s("EC"));
    out.set("crv", Jv::s("P-256"));
    out.set("x", Jv::Str(x.clone()));
    out.set("y", Jv::Str(y.clone()));
    Some(Jv::Obj(out))
}

/// `nodeGrantCanonical(g)`: `null`/`undefined` (or a missing key) throw as in the web.
pub(super) fn canonical(g: Option<&Jv>) -> S<U16> {
    let key = dot(g, "node_key_jwk")?;
    let mut list = Vec::new();
    for k in ["space_id", "node_id", "founder_id", "issued_at", "active"] {
        list.push(dot(g, k)?.unwrap_or(Jv::Null));
    }
    list.push(dot(key.as_ref(), "x")?.unwrap_or(Jv::Null));
    list.push(dot(key.as_ref(), "y")?.unwrap_or(Jv::Null));
    let mut out = u16s("space-node-grant|");
    out.extend(u16s(&Jv::Arr(list).text()));
    Ok(out)
}

/// `grantShapeOk(g, spaceId)`.
fn shape_ok(g: &Jv, space: Option<&Jv>) -> bool {
    let Jv::Obj(o) = g else { return false };
    same(o.get("v"), Some(&Jv::Num(1.0)))
        && same(o.get("space_id"), space)
        && is_node_id(o.get("node_id"))
        && matches!(o.get("active"), Some(Jv::Bool(_)))
        && num(o.get("issued_at")).is_some_and(f64::is_finite)
        && public_node_key(o.get("node_key_jwk")).is_some()
}

fn stamp(g: &Jv) -> f64 {
    num(g.get("issued_at")).unwrap_or(f64::NAN)
}

fn node_of(g: &Jv) -> U16 {
    g.get("node_id").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default()
}

/// The values of a JavaScript `Map` keyed by node id: a newer value keeps the
/// key's first place. Indexed, so a long list stays linear as the web's `Map`
/// (a stored or incoming list is not bounded before it is merged).
#[derive(Default)]
struct ByNode {
    order: Vec<Jv>,
    at: HashMap<U16, usize>,
}

impl ByNode {
    fn get(&self, node: &[u16]) -> Option<&Jv> {
        self.at.get(node).map(|&i| &self.order[i])
    }

    fn put(&mut self, node: U16, g: Jv) {
        match self.at.get(&node) {
            Some(&i) => self.order[i] = g,
            None => {
                self.at.insert(node, self.order.len());
                self.order.push(g);
            }
        }
    }

    /// `[...values()].sort((a, b) => b.issued_at - a.issued_at).slice(0, MAX)` (a stable sort).
    fn newest(self) -> Vec<Jv> {
        let mut out: Vec<Jv> = self.order;
        out.sort_by(|a, b| stamp(b).partial_cmp(&stamp(a)).unwrap_or(std::cmp::Ordering::Equal));
        out.truncate(MAX_NODE_GRANTS);
        out
    }
}

/// `combineNodeGrants(local, accepted, spaceId)`: newest per node, capped.
pub(super) fn combine(local: Option<&Jv>, accepted: &[Jv], space: Option<&Jv>) -> Vec<Jv> {
    let mut best = ByNode::default();
    let mut take = |g: &Jv| {
        if !shape_ok(g, space) {
            return;
        }
        let node = node_of(g);
        if best.get(&node).is_none_or(|prev| stamp(g) > stamp(prev)) {
            best.put(node, g.clone());
        }
    };
    if let Some(Jv::Arr(list)) = local {
        list.iter().for_each(&mut take);
    }
    accepted.iter().for_each(&mut take);
    best.newest()
}

/// `space.nodeGrants ?? []`.
fn grants_of(space: Option<&Jv>) -> S<Jv> {
    Ok(match dot(space, "nodeGrants")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(v) => v,
    })
}

/// `activeNodeGrant(space, nodeId)`.
pub(super) fn active(space: Option<&Jv>, node: Option<&Jv>) -> S<Option<Jv>> {
    let founder = dot(space, "founderId")?;
    if !truthy(founder.as_ref()) || !is_node_id(node) {
        return Ok(None);
    }
    let grants = grants_of(space)?;
    let id = dot(space, "id")?;
    let g = combine(Some(&grants), &[], id.as_ref()).into_iter().find(|g| same(g.get("node_id"), node));
    Ok(g.filter(|g| matches!(g.get("active"), Some(Jv::Bool(true))) && same(g.get("founder_id"), founder.as_ref())))
}

/// `nodeWantsGrant(node)`: a main node for the whole house.
pub(super) fn wants_grant(node: Option<&Jv>) -> S<bool> {
    if !is(dot(node, "status")?.as_ref(), "active") {
        return Ok(false);
    }
    let kind = match dot(node, "kind")? {
        None | Some(Jv::Null) => Jv::s("main"),
        Some(k) => k,
    };
    if !kind.is_str("main") {
        return Ok(false);
    }
    let rooms = match dot(node, "scoped_rooms")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(r) => r,
    };
    Ok(length(Some(&rooms))? == 0.0)
}

/// `createNodeGrant(args)`: `null` when this device may not, the key is
/// unusable or there is no certificate.
fn create(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let founder = g("founderId")?;
    let node = g("nodeId")?;
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) || !is_node_id(node.as_ref()) {
        return Ok(Jv::Null);
    }
    let Some(key) = public_node_key(g("nodeKeyJwk")?.as_ref()) else { return Ok(Jv::Null) };
    let founder = founder.unwrap();
    let as_founder = me.strict_eq(&founder);
    let sibling = if as_founder { None } else { roles::sibling_of(r, space.as_ref(), &founder)? };
    if !as_founder && sibling.is_none() {
        return Ok(Jv::Null);
    }
    let touch = match g("allowTouch")? {
        None | Some(Jv::Null) => false,
        Some(v) => v.truthy(),
    };
    let Some(cert) = roles::cert_of(r, sibling.as_ref(), touch, &me)? else { return Ok(Jv::Null) };
    let now = num(g("issuedAt")?.as_ref()).unwrap_or(r.at);
    let prev = num(g("previousIssuedAt")?.as_ref()).filter(|p| p.is_finite()).unwrap_or(0.0);
    // `Math.max`: a NaN would win (none crosses as JSON).
    let issued = if now.is_nan() { now } else { now.max(prev + 1.0) };
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap_or(Jv::Null));
    base.set("node_id", node.unwrap_or(Jv::Null));
    base.set("founder_id", founder);
    base.set("issued_at", Jv::Num(issued));
    if let Some(a) = g("active")? {
        base.set("active", a);
    }
    base.set("node_key_jwk", key);
    let base = Jv::Obj(base);
    let canon = canonical(Some(&base))?;
    let Some(sig) = roles::sign(r, &canon, &me)? else { return Ok(Jv::Null) };
    let mut o = Jv::obj();
    o.set("v", Jv::Num(1.0));
    if let Jv::Obj(b) = base {
        for (k, v) in b.iter() {
            o.set(k, v.clone());
        }
    }
    let identity = match &sibling {
        Some(p) => p.get("identityPublicKeyJwk").cloned(),
        None => Some(my_key),
    };
    if let Some(id) = identity {
        o.set("founder_identity_public_key_jwk", id);
    }
    o.set("founder_account_key_jwk", acct);
    o.set("founder_account_key_cert", cert);
    o.set("account_signature", sig);
    Ok(Jv::Obj(o))
}

/// `verifyNodeGrant(grant, expected)` against the RESOLVED founder.
pub(super) fn verify(r: &mut Run, grant: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let space = dot(ex, "spaceId")?;
    let founder = dot(ex, "founderId")?;
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(false);
    }
    let Some(g) = grant.filter(|g| shape_ok(g, space.as_ref())) else { return Ok(false) };
    if !same(g.get("founder_id"), founder.as_ref()) {
        return Ok(false);
    }
    // Only the canonical key form verifies (no second spelling of the same statement).
    let key = public_node_key(g.get("node_key_jwk")).unwrap_or(Jv::Null);
    if g.get("node_key_jwk").map(Jv::text) != Some(key.text()) {
        return Ok(false);
    }
    let now = num(dot(ex, "now")?.as_ref()).unwrap_or(r.at);
    if stamp(g) > now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    let canon = canonical(Some(g))?;
    let f = |k: &str| g.get(k).cloned();
    Ok(r.chain(g.get("founder_id"), f("founder_identity_public_key_jwk"), f("founder_account_key_jwk"), f("founder_account_key_cert"), &canon, f("account_signature")))
}

/// `verifyIncomingNodeGrants(args)`: per node the newest incoming grant, only
/// when strictly newer than the local one, capped before any crypto.
pub(super) fn verify_incoming(r: &mut Run, args: Option<&Jv>) -> S<Vec<Jv>> {
    let founder = dot(args, "founderId")?;
    let incoming = dot(args, "incoming")?;
    let Some(Jv::Arr(incoming)) = incoming.filter(|_| truthy(founder.as_ref())) else { return Ok(Vec::new()) };
    let space = dot(args, "spaceId")?;
    let mut floor: HashMap<U16, f64> = HashMap::new();
    if let Some(Jv::Arr(local)) = dot(args, "local")? {
        for g in local.iter().filter(|g| shape_ok(g, space.as_ref())) {
            let node = node_of(g);
            // `Math.max(floor.get(node) ?? -Infinity, stamp)`.
            let f = floor.entry(node).or_insert(f64::NEG_INFINITY);
            *f = f.max(stamp(g));
        }
    }
    let mut cand = ByNode::default();
    for g in incoming.iter().take(MAX_NODE_GRANTS * 2) {
        if !shape_ok(g, space.as_ref()) {
            continue;
        }
        let node = node_of(g);
        if floor.get(&node).is_some_and(|f| stamp(g) <= *f) {
            continue;
        }
        if cand.get(&node).is_none_or(|prev| stamp(g) > stamp(prev)) {
            cand.put(node, g.clone());
        }
    }
    let now = dot(args, "now")?;
    let mut ex = Jv::obj();
    ex.set("spaceId", space.unwrap_or(Jv::Null));
    ex.set("founderId", founder.unwrap_or(Jv::Null));
    if let Some(n) = now {
        ex.set("now", n);
    }
    let ex = Jv::Obj(ex);
    let mut out = Vec::new();
    for g in cand.newest() {
        // 3510ce: never one signed with a retired account key — and, as in
        // the web, its chain is checked only once that is answered no.
        match r.ask.rule("retired", vec![arg_text(Some(&g))]) {
            Some(serde_json::Value::Bool(false)) | Some(serde_json::Value::Null) => {}
            _ => continue,
        }
        if verify(r, Some(&g), Some(&ex))? {
            out.push(g);
        }
    }
    Ok(out)
}

/// `nodeGrantsToSign(space, nodes, retiredGrantNodeIds)` (the set crosses as a list).
fn to_sign(space: Option<&Jv>, nodes: Option<&Jv>, retired: Option<&Jv>) -> S<Vec<Jv>> {
    let founder = dot(space, "founderId")?;
    let grants = grants_of(space)?;
    let current = combine(Some(&grants), &[], dot(space, "id")?.as_ref());
    let retired = match retired {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::iterate(v)?,
    };
    let mut wanted: Vec<Jv> = Vec::new();
    let mut out = Vec::new();
    for n in js::iterate(nodes.unwrap_or(&Jv::Null))? {
        if !wants_grant(Some(&n))? {
            continue;
        }
        // `JSON.parse(n.public_key)`: only a text can parse into a key.
        let key = match dot(Some(&n), "public_key")? {
            Some(Jv::Str(t)) => Jv::parse(&lossy(&t)).and_then(|k| public_node_key(Some(&k))),
            _ => None,
        };
        let Some(key) = key else { continue };
        let id = dot(Some(&n), "id")?;
        wanted.push(id.clone().unwrap_or(Jv::Null));
        let g = id.as_ref().and_then(|id| current.iter().find(|g| same(g.get("node_id"), Some(id))));
        let holds = g.is_some_and(|g| {
            let gk = g.get("node_key_jwk");
            matches!(g.get("active"), Some(Jv::Bool(true)))
                && same(g.get("founder_id"), founder.as_ref())
                && same(gk.and_then(|k| k.get("x")), key.get("x"))
                && same(gk.and_then(|k| k.get("y")), key.get("y"))
                && !retired.iter().any(|r| same(Some(r), id.as_ref()))
        });
        if !holds {
            let mut t = Jv::obj();
            t.set("nodeId", id.unwrap_or(Jv::Null));
            t.set("nodeKeyJwk", key);
            t.set("active", Jv::Bool(true));
            if let Some(at) = g.and_then(|g| g.get("issued_at")) {
                t.set("previousIssuedAt", at.clone());
            }
            out.push(Jv::Obj(t));
        }
    }
    for g in &current {
        if matches!(g.get("active"), Some(Jv::Bool(true))) && !wanted.iter().any(|w| same(Some(w), g.get("node_id"))) {
            let mut t = Jv::obj();
            t.set("nodeId", g.get("node_id").cloned().unwrap_or(Jv::Null));
            t.set("nodeKeyJwk", g.get("node_key_jwk").cloned().unwrap_or(Jv::Null));
            t.set("active", Jv::Bool(false));
            t.set("previousIssuedAt", g.get("issued_at").cloned().unwrap_or(Jv::Null));
            out.push(Jv::Obj(t));
        }
    }
    Ok(out)
}

/// The duty's post step (`maintainNodeGrants`): every newest grant whose
/// stamp differs from the one its node row names, or whose row kept it
/// without its signature (3510gs); a gone node's withdrawal is left out.
fn to_post(grants: Option<&Jv>, nodes: Option<&Jv>) -> S<Vec<Jv>> {
    // `new Map(nodes.map((n) => [n.id, n]))`: the last row of an id wins.
    let rows = super::sync::members::elements(nodes)?.clone();
    let row_of = |id: Option<&Jv>| -> S<Option<Jv>> {
        let mut found = None;
        for n in &rows {
            if same(dot(Some(n), "id")?.as_ref(), id) {
                found = Some(n.clone());
            }
        }
        Ok(found)
    };
    let mut out = Vec::new();
    for g in js::iterate(grants.unwrap_or(&Jv::Null))? {
        let id = dot(Some(&g), "node_id")?;
        let row = row_of(id.as_ref())?;
        let on = truthy(dot(Some(&g), "active")?.as_ref());
        let Some(row) = row else {
            if on {
                out.push(g);
            }
            continue;
        };
        let held = same(dot(Some(&row), "grant_issued_at")?.as_ref(), dot(Some(&g), "issued_at")?.as_ref());
        let signed = truthy(opt(dot(Some(&row), "grant")?.as_ref(), "account_signature")?.as_ref());
        if held && (!on || signed) {
            continue;
        }
        out.push(g);
    }
    Ok(out)
}

/// `[a, b, …].join(":")`: `null`/`undefined` as empty.
fn join(parts: &[Option<Jv>]) -> U16 {
    let mut out = U16::new();
    for (i, p) in parts.iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b':'));
        }
        if let Some(v) = p.as_ref().filter(|v| !matches!(v, Jv::Null)) {
            out.extend(js::string_of(Some(v)));
        }
    }
    out
}

/// `canonicalNodeOlmBundleString(nodeId, identityKey, fallbackKey)`.
fn olm_canonical(node: Option<Jv>, identity: Option<Jv>, fallback: Option<Jv>) -> U16 {
    join(&[node, Some(Jv::s("node-olm-bundle:v1")), identity, fallback])
}

/// `canonicalNodeMlsKeyPackagesString(nodeId, keyPackages)`.
fn mls_canonical(node: Option<Jv>, packages: &[Jv]) -> U16 {
    let mut parts = vec![node, Some(Jv::s("node-mls-keypackages:v1"))];
    parts.extend(packages.iter().cloned().map(Some));
    join(&parts)
}

/// The node key's check over `data`, against the key the current grant names.
fn node_signed(grant: &Jv, sig: &[u16], data: &[u16]) -> bool {
    match wishes_proof::node_key(grant.get("node_key_jwk")) {
        Some(key) => verify_any_identity_signature(&key, &lossy(sig), &lossy(data)),
        None => false,
    }
}

/// `b.v === 1 && typeof b.node_id === "string"` of a bundle object.
fn bundle_head(b: Option<&Jv>) -> Option<(&Jv, Jv)> {
    let b = b.filter(|b| b.truthy() && matches!(b, Jv::Obj(_) | Jv::Arr(_)))?;
    if !same(b.get("v"), Some(&Jv::Num(1.0))) {
        return None;
    }
    let node = b.get("node_id").filter(|n| matches!(n, Jv::Str(_)))?.clone();
    Some((b, node))
}

/// `verifyNodeOlmBundle(space, bundle)`.
fn verify_olm(space: Option<&Jv>, bundle: Option<&Jv>) -> S<Jv> {
    let Some((b, node)) = bundle_head(bundle) else { return Ok(Jv::Null) };
    let Some(olm) = b.get("olm").filter(|o| o.truthy()) else { return Ok(Jv::Null) };
    let text = |k: &str| match olm.get(k) {
        Some(Jv::Str(s)) => Some(s.clone()),
        _ => None,
    };
    let (Some(ik), Some(fk), Some(sig)) = (text("identityKey"), text("fallbackKey"), text("sig")) else { return Ok(Jv::Null) };
    let Some(grant) = active(space, Some(&node))? else { return Ok(Jv::Null) };
    let data = olm_canonical(Some(node.clone()), Some(Jv::Str(ik.clone())), Some(Jv::Str(fk.clone())));
    if !node_signed(&grant, &sig, &data) {
        return Ok(Jv::Null);
    }
    let mut o = Jv::obj();
    o.set("nodeId", node);
    o.set("identityKey", Jv::Str(ik));
    o.set("fallbackKey", Jv::Str(fk));
    Ok(Jv::Obj(o))
}

/// `verifyNodeMlsKeyPackages(space, bundle)`.
fn verify_mls(space: Option<&Jv>, bundle: Option<&Jv>) -> S<Jv> {
    let Some((b, node)) = bundle_head(bundle) else { return Ok(Jv::Null) };
    let Some(m) = b.get("mls").filter(|m| m.truthy()) else { return Ok(Jv::Null) };
    let Some(Jv::Arr(kps)) = m.get("keyPackages") else { return Ok(Jv::Null) };
    let Some(Jv::Str(sig)) = m.get("sig") else { return Ok(Jv::Null) };
    if kps.is_empty() || !kps.iter().all(|k| matches!(k, Jv::Str(s) if !s.is_empty())) {
        return Ok(Jv::Null);
    }
    let Some(grant) = active(space, Some(&node))? else { return Ok(Jv::Null) };
    if !node_signed(&grant, sig, &mls_canonical(Some(node), kps)) {
        return Ok(Jv::Null);
    }
    Ok(Jv::Arr(kps.clone()))
}

/// `canonicalNodeHouseLineString(nodeId, url)`.
fn line_canonical(node: Option<Jv>, url: Option<Jv>) -> U16 {
    join(&[node, Some(Jv::s("node-house-line:v1")), url])
}

/// The longest house line address taken.
pub const MAX_HOUSE_LINE_URL: usize = 256;

/// A bare `wss://` address: a host (letters, digits, `.`, `-`, an IPv6 in
/// brackets) and maybe a port — no path, query, credentials or spaces.
pub(super) fn is_house_line_url(u: &[u16]) -> bool {
    let head: Vec<u16> = "wss://".encode_utf16().collect();
    if u.len() > MAX_HOUSE_LINE_URL || u.len() <= head.len() || u[..head.len()] != head[..] {
        return false;
    }
    let rest = &u[head.len()..];
    if rest[0] == u16::from(b':') {
        return false;
    }
    rest.iter().all(|&c| c < 128 && {
        let b = c as u8;
        b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':' | b'[' | b']')
    })
}

/// `verifyNodeHouseLines(space, nodes)`: from the server's node list, the
/// house line address of each node (first row per id, at most
/// [`MAX_NODE_GRANTS`] rows read) that the node key of the house's current
/// grant signed — `[{nodeId, url}]`, in the list's order.
fn verify_lines(space: Option<&Jv>, nodes: Option<&Jv>) -> S<Jv> {
    let Some(Jv::Arr(rows)) = nodes else { return Ok(Jv::Arr(Vec::new())) };
    let mut out: Vec<Jv> = Vec::new();
    let mut seen: Vec<Jv> = Vec::new();
    for row in rows.iter().take(MAX_NODE_GRANTS) {
        let Some(node) = row.get("id").filter(|n| matches!(n, Jv::Str(_))).cloned() else { continue };
        if seen.iter().any(|s| same(Some(s), Some(&node))) {
            continue;
        }
        seen.push(node.clone());
        let Some(line) = row.get("house_line").filter(|l| matches!(l, Jv::Obj(_))) else { continue };
        let (Some(Jv::Str(url)), Some(Jv::Str(sig))) = (line.get("url"), line.get("sig")) else { continue };
        if !is_house_line_url(url) {
            continue;
        }
        let Some(grant) = active(space, Some(&node))? else { continue };
        if !node_signed(&grant, sig, &line_canonical(Some(node.clone()), Some(Jv::Str(url.clone())))) {
            continue;
        }
        let mut o = Jv::obj();
        o.set("nodeId", node);
        o.set("url", Jv::Str(url.clone()));
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let or_null = |v: Option<Jv>| v.unwrap_or(Jv::Null);
    Ok(Some(match op {
        "publicNodeKey" => or_null(public_node_key(a("v")?.as_ref())),
        "nodeGrantCanonical" => Jv::Str(canonical(a("g")?.as_ref())?),
        "createNodeGrant" => create(r, a("args")?.as_ref())?,
        "verifyNodeGrant" => {
            let (g, ex) = (a("grant")?, a("expected")?);
            Jv::Bool(verify(r, g.as_ref(), ex.as_ref())?)
        }
        "verifyIncomingNodeGrants" => Jv::Arr(verify_incoming(r, a("args")?.as_ref())?),
        "combineNodeGrants" => {
            let (local, accepted, space) = (a("local")?, a("accepted")?, a("spaceId")?);
            let accepted = js::iterate(accepted.as_ref().unwrap_or(&Jv::Null))?;
            Jv::Arr(combine(local.as_ref(), &accepted, space.as_ref()))
        }
        "activeNodeGrant" => {
            let (space, node) = (a("space")?, a("nodeId")?);
            or_null(active(space.as_ref(), node.as_ref())?)
        }
        "nodeWantsGrant" => Jv::Bool(wants_grant(a("node")?.as_ref())?),
        "nodeGrantsToSign" => {
            let (space, nodes, retired) = (a("space")?, a("nodes")?, a("retired")?);
            Jv::Arr(to_sign(space.as_ref(), nodes.as_ref(), retired.as_ref())?)
        }
        "nodeGrantsToPost" => {
            let (grants, nodes) = (a("grants")?, a("nodes")?);
            Jv::Arr(to_post(grants.as_ref(), nodes.as_ref())?)
        }
        "canonicalNodeOlmBundleString" => {
            let (n, i, f) = (a("nodeId")?, a("identityKey")?, a("fallbackKey")?);
            Jv::Str(olm_canonical(n, i, f))
        }
        "verifyNodeOlmBundle" => {
            let (space, b) = (a("space")?, a("bundle")?);
            verify_olm(space.as_ref(), b.as_ref())?
        }
        "canonicalNodeMlsKeyPackagesString" => {
            let (n, kps) = (a("nodeId")?, a("keyPackages")?);
            let kps = js::iterate(kps.as_ref().unwrap_or(&Jv::Null))?;
            Jv::Str(mls_canonical(n, &kps))
        }
        "verifyNodeMlsKeyPackages" => {
            let (space, b) = (a("space")?, a("bundle")?);
            verify_mls(space.as_ref(), b.as_ref())?
        }
        "canonicalNodeHouseLineString" => {
            let (n, u) = (a("nodeId")?, a("url")?);
            Jv::Str(line_canonical(n, u))
        }
        "verifyNodeHouseLines" => {
            let (space, nodes) = (a("space")?, a("nodes")?);
            verify_lines(space.as_ref(), nodes.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(t: &str) -> Jv {
        Jv::parse(t).unwrap()
    }

    #[test]
    fn a_node_id_is_node_and_8_to_64_safe_units() {
        assert!(is_node_id(Some(&Jv::s("node-abcdEF12"))));
        assert!(is_node_id(Some(&Jv::s(&format!("node-{}", "a".repeat(64))))));
        assert!(!is_node_id(Some(&Jv::s(&format!("node-{}", "a".repeat(65))))));
        assert!(!is_node_id(Some(&Jv::s("node-abc"))));
        assert!(!is_node_id(Some(&Jv::s("node-abcdefgh\n"))));
        assert!(!is_node_id(Some(&Jv::s("Node-abcdefgh"))));
        assert!(!is_node_id(Some(&Jv::s("node-abcdefgä"))));
        assert!(!is_node_id(Some(&Jv::Num(1.0))));
    }

    #[test]
    fn the_key_loses_everything_but_its_four_members_and_refuses_a_private_part() {
        let k = public_node_key(Some(&p(r#"{"y":"Y","x":"X","crv":"P-256","kty":"EC","ext":true}"#))).unwrap();
        assert_eq!(k.text(), r#"{"kty":"EC","crv":"P-256","x":"X","y":"Y"}"#);
        assert!(public_node_key(Some(&p(r#"{"kty":"EC","crv":"P-256","x":"X","y":"Y","d":"D"}"#))).is_none());
        assert!(public_node_key(Some(&p(r#"{"kty":"EC","crv":"P-384","x":"X","y":"Y"}"#))).is_none());
        assert!(public_node_key(Some(&p(r#"["EC"]"#))).is_none());
    }

    #[test]
    fn the_string_is_a_json_list() {
        let g = p(r#"{"space_id":"s","node_id":"node-aaaaaaaa","founder_id":"f","issued_at":5,"active":true,"node_key_jwk":{"x":"X","y":"Y"}}"#);
        assert_eq!(lossy(&canonical(Some(&g)).ok().unwrap()), r#"space-node-grant|["s","node-aaaaaaaa","f",5,true,"X","Y"]"#);
        assert!(canonical(Some(&p(r#"{"space_id":"s"}"#))).is_err());
    }

    #[test]
    fn the_newest_per_node_keeps_its_first_place() {
        let g = |n: &str, at: u32| p(&format!(r#"{{"v":1,"space_id":"s","node_id":"{n}","active":true,"issued_at":{at},"node_key_jwk":{{"kty":"EC","crv":"P-256","x":"X","y":"Y"}}}}"#));
        let out = combine(Some(&Jv::Arr(vec![g("node-aaaaaaaa", 1), g("node-bbbbbbbb", 3)])), &[g("node-aaaaaaaa", 5), g("node-aaaaaaaa", 2)], Some(&Jv::s("s")));
        assert_eq!(out.len(), 2);
        assert_eq!(stamp(&out[0]), 5.0);
        assert_eq!(stamp(&out[1]), 3.0);
    }

    #[test]
    fn a_house_line_url_is_bare_wss() {
        let ok = |t: &str| is_house_line_url(&u16s(t));
        assert!(ok("wss://haus.example.org:8443"));
        assert!(ok("wss://haus.example.org"));
        assert!(ok("wss://[2001:db8::1]:8443"));
        assert!(!ok("ws://haus.example.org:8443"));
        assert!(!ok("https://haus.example.org"));
        assert!(!ok("wss://haus.example.org/"));
        assert!(!ok("wss://haus.example.org:8443/x"));
        assert!(!ok("wss://a@haus.example.org"));
        assert!(!ok("wss://haus.example.org?x"));
        assert!(!ok("wss://"));
        assert!(!ok("wss://:8443"));
        assert!(!ok("wss://h\u{e4}us.example.org"));
        assert!(!ok(&format!("wss://{}", "a".repeat(251))));
    }

    #[test]
    fn the_house_line_string_names_node_and_address() {
        let s = line_canonical(Some(Jv::s("node-aaaaaaaa")), Some(Jv::s("wss://h.example:8443")));
        assert_eq!(lossy(&s), "node-aaaaaaaa:node-house-line:v1:wss://h.example:8443");
        assert!(matches!(verify_lines(None, Some(&Jv::Null)).ok().unwrap(), Jv::Arr(v) if v.is_empty()));
    }
}