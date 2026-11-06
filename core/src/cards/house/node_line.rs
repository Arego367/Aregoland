//! The house node, slice c (card 6 6.141 part 10c, 4017d): the node's line
//! to a member device, the channel keys over it and joins through the node —
//! the decisions of `node-member-line.ts`, `node-sender-keys.ts` and
//! `node-join.ts` (3510cy/co/cu/ee/do/eo/gg).
//!
//! * **A frame from the node** (`node_olm_from`): its house, node and
//!   addressee as texts and an Olm message of type 0 or 1 with a text body —
//!   anything else is not opened; an opened message counts only with a kind
//!   and naming this very house; a house sync's state only as an object
//!   naming it.
//! * **Who reads the house**: one node per grant of the current founder that
//!   holds now (part 10a); the server's node list is kept ten minutes unless
//!   a fresh one is asked.
//! * **A message to a node**: what the sender signs
//!   (`space-node-olm|<house>|<me>|<node>|<ts>`), the body of
//!   `POST /space-node/olm` (the proof's members after the message's, the own
//!   key last) and its answer (`delivered` exactly `true`); my channel key's
//!   message.
//! * **A node's channel key** (`sender_key_from_node`): a channel of 1..200
//!   units, an author, a 32-byte base64 key; never for this device itself,
//!   only from a node that reads the house now, only for an author who is a
//!   device of the house (its own or a proven sibling).
//! * **Joins through the node**: the grant a join answer carries, checked by
//!   card 2's chain against the founder THIS device asked and holding for
//!   that node; the trimmed name and AL-ID for the node; the nodes a request
//!   is sealed for (at most 3 active main nodes whose grant from the server's
//!   list holds — a refused one does not count);
//!   the node's open request rows (at most 50, a user of 1..200 units, a name
//!   cut to 200, `fullName` only with a name, an AL-ID of at most 64); an
//!   admin's decision.
//!
//! Olm, the signatures, the sealing, the node list read, the handlers and the
//! fetches stay web.

use super::js;
use super::node_grants::{self, active, combine};
use super::roles::{tpl, Run, S};
use super::sync::members::{dot, elements, has_device, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;

pub const OPS: [&str; 15] = [
    "nodeFrameHead",
    "nodeMessageNamesHouse",
    "houseSyncStateFor",
    "houseNodeReaders",
    "nodeListCacheHolds",
    "nodeOlmProofString",
    "nodeOlmPostBody",
    "nodeOlmDelivered",
    "nodeSenderKeyMessage",
    "nodeSenderKeyTaken",
    "nodeGrantsForJoinAnswer",
    "nodeJoinNameMessage",
    "nodeJoinSealTargets",
    "nodeJoinRequestRows",
    "nodeJoinDecisionMessage",
];

/// The server's node list answers this long from the cache.
pub const NODE_LIST_TTL_MS: f64 = 10.0 * 60.0 * 1000.0;
/// A house's request is sealed for at most this many nodes.
pub const MAX_SEAL_NODES: usize = 3;
/// The node's open list is read up to this many requests.
pub const MAX_NODE_REQUESTS: usize = 50;

fn is(v: Option<&Jv>, t: &str) -> bool {
    pjs::is_text(v, t)
}

fn text_of(v: Option<Jv>) -> Option<U16> {
    match v {
        Some(Jv::Str(s)) => Some(s),
        _ => None,
    }
}

fn obj(pairs: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// `nodeFrameHead(frame)`.
fn frame_head(frame: Option<&Jv>) -> S<Jv> {
    let f = frame.filter(|f| !matches!(f, Jv::Null));
    let text = |k: &str| -> S<U16> { Ok(match f { Some(f) => text_of(dot(Some(f), k)?).unwrap_or_default(), None => U16::new() }) };
    let space = text("space_id")?;
    let node = text("node_id")?;
    let m = match f {
        Some(f) => dot(Some(f), "olm_message")?,
        None => None,
    };
    let Some(m) = m.filter(|m| m.truthy()) else { return Ok(Jv::Null) };
    let ty = dot(Some(&m), "type")?;
    let kind = match ty {
        Some(Jv::Num(n)) if n == 0.0 || n == 1.0 => n,
        _ => return Ok(Jv::Null),
    };
    let Some(body) = text_of(dot(Some(&m), "body")?) else { return Ok(Jv::Null) };
    if space.is_empty() || node.is_empty() {
        return Ok(Jv::Null);
    }
    let target = text("target_device_id")?;
    Ok(obj(vec![
        ("spaceId", Some(Jv::Str(space))),
        ("nodeId", Some(Jv::Str(node))),
        ("target", Some(Jv::Str(target))),
        ("type", Some(Jv::Num(kind))),
        ("body", Some(Jv::Str(body))),
    ]))
}

/// `nodeMessageNamesHouse(inner, spaceId)`.
fn names_house(inner: Option<&Jv>, space: Option<&Jv>) -> bool {
    let Some(m) = inner.filter(|m| m.truthy()) else { return false };
    matches!(m.get("kind"), Some(Jv::Str(_))) && same(m.get("spaceId"), space)
}

/// `houseSyncStateFor(msg, spaceId)`.
fn house_sync_state(msg: Option<&Jv>, space: Option<&Jv>) -> S<Jv> {
    let state = dot(msg, "state")?;
    let Some(state) = state.filter(|s| s.truthy() && matches!(s, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(Jv::Null) };
    if !same(state.get("space_id"), space) {
        return Ok(Jv::Null);
    }
    Ok(state)
}

/// `houseNodeReaders(space)`: the node of every grant that holds now.
pub(super) fn readers(space: Option<&Jv>) -> S<Vec<Jv>> {
    let Some(s) = space.filter(|s| !matches!(s, Jv::Null)) else { return Ok(Vec::new()) };
    let id = opt(Some(s), "id")?;
    if !truthy(id.as_ref()) {
        return Ok(Vec::new());
    }
    let grants = match dot(Some(s), "nodeGrants")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(g) => g,
    };
    // `activeNodeGrant(space, id)` for each: the same merge, so it is done once —
    // a node of the merge holds when its newest grant is active and by the
    // current founder.
    let founder = dot(Some(s), "founderId")?;
    if !truthy(founder.as_ref()) {
        return Ok(Vec::new());
    }
    Ok(combine(Some(&grants), &[], id.as_ref())
        .into_iter()
        .filter(|g| matches!(g.get("active"), Some(Jv::Bool(true))) && same(g.get("founder_id"), founder.as_ref()))
        .map(|g| g.get("node_id").cloned().unwrap_or(Jv::Null))
        .collect())
}

/// `nodeListCacheHolds(at, now, fresh)`.
fn cache_holds(at: Option<&Jv>, now: Option<&Jv>, fresh: Option<&Jv>) -> bool {
    if truthy(fresh) {
        return false;
    }
    let Some(at) = at else { return false };
    pjs::number(now) - pjs::number(Some(at)) < NODE_LIST_TTL_MS
}

/// `[a, b, …].join("|")` of template parts.
fn bar(parts: &[U16]) -> U16 {
    let mut out = U16::new();
    for (i, p) in parts.iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b'|'));
        }
        out.extend_from_slice(p);
    }
    out
}

/// `nodeOlmPostBody(args)` as JSON text.
fn post_body(args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let sealed = g("sealed")?;
    let mut o = Jv::obj();
    let mut put = |k: &str, v: Option<Jv>| {
        if let Some(v) = v {
            o.set(k, v);
        }
    };
    put("space_id", g("spaceId")?);
    put("node_id", g("nodeId")?);
    put("sender_device_id", g("myDeviceId")?);
    put("olm_message", Some(obj(vec![("type", dot(sealed.as_ref(), "type")?), ("body", dot(sealed.as_ref(), "body")?)])));
    put("sender_bundle", g("senderBundle")?.filter(|b| !matches!(b, Jv::Null)));
    // `...args.proof`: its members after the message's (a member it repeats keeps its place).
    if let Some(p) = g("proof")? {
        for (k, v) in p.spread().iter() {
            put(k, Some(v.clone()));
        }
    }
    put("sender_public_key_jwk", g("senderPublicKeyJwk")?);
    Ok(Jv::s(&Jv::Obj(o).text()))
}

/// The 32-byte key: `/^[A-Za-z0-9+/]{43}=$/`.
fn sender_key_form(k: &[u16]) -> bool {
    k.len() == 44
        && k[43] == u16::from(b'=')
        && k[..43].iter().all(|&c| c < 128 && (char::from(c as u8).is_ascii_alphanumeric() || c == u16::from(b'+') || c == u16::from(b'/')))
}

/// `nodeSenderKeyTaken(msg, ctx, space)`.
fn sender_key_taken(msg: Option<&Jv>, ctx: Option<&Jv>, space: Option<&Jv>) -> S<Jv> {
    let channel = text_of(dot(msg, "channelId")?).unwrap_or_default();
    let author = text_of(dot(msg, "authorId")?).unwrap_or_default();
    let key = text_of(dot(msg, "keyBase64")?).unwrap_or_default();
    if channel.is_empty() || channel.len() > 200 || author.is_empty() || !sender_key_form(&key) {
        return Ok(Jv::Null);
    }
    let author_v = Jv::Str(author.clone());
    if same(Some(&author_v), dot(ctx, "myDeviceId")?.as_ref()) {
        return Ok(Jv::Null);
    }
    let Some(s) = space.filter(|s| s.truthy()) else { return Ok(Jv::Null) };
    let node = dot(ctx, "nodeId")?;
    if !readers(Some(s))?.iter().any(|r| same(Some(r), node.as_ref())) {
        return Ok(Jv::Null);
    }
    let members = match dot(Some(s), "members")? {
        None | Some(Jv::Null) => Vec::new(),
        m => elements(m.as_ref())?.clone(),
    };
    let mut found = false;
    for m in &members {
        if has_device(m, Some(&author_v))? {
            found = true;
            break;
        }
    }
    if !found {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![("channelId", Some(Jv::Str(channel))), ("authorId", Some(author_v)), ("keyBase64", Some(Jv::Str(key)))]))
}

/// The receive gate of part 10a on one grant, against a founder this device names.
fn grants_from(r: &mut Run, space: Option<Jv>, founder: Option<Jv>, grant: Jv, now: Option<Jv>) -> S<Vec<Jv>> {
    let args = obj(vec![
        ("spaceId", space),
        ("founderId", founder),
        ("local", Some(Jv::Arr(Vec::new()))),
        ("incoming", Some(Jv::Arr(vec![grant]))),
        ("now", now),
    ]);
    node_grants::verify_incoming(r, Some(&args))
}

fn grant_house(space: Option<Jv>, founder: Option<Jv>, grants: &[Jv]) -> Jv {
    obj(vec![("id", space), ("founderId", founder), ("nodeGrants", Some(Jv::Arr(grants.to_vec())))])
}

/// `nodeGrantsForJoinAnswer(answer, ownMark, now)`.
fn join_answer(r: &mut Run, answer: Option<&Jv>, mark: Option<&Jv>, now: Option<Jv>) -> S<Vec<Jv>> {
    let node = match dot(answer, "node_id")? {
        Some(n @ Jv::Str(_)) => n,
        _ => Jv::s(""),
    };
    let founder = opt(mark, "gruender_id")?;
    let grant = dot(answer, "node_grant")?;
    if !is(dot(answer, "action")?.as_ref(), "approve") || !super::wishes::is_node_id(Some(&node)) || !truthy(founder.as_ref()) || !truthy(grant.as_ref()) {
        return Ok(Vec::new());
    }
    let space = dot(answer, "space_id")?;
    let grants = grants_from(r, space.clone(), founder.clone(), grant.unwrap(), now)?;
    let house = grant_house(space, founder, &grants);
    Ok(if active(Some(&house), Some(&node))?.is_some() { grants } else { Vec::new() })
}

/// `(v ?? "").trim()`: a value that is no text throws.
fn trimmed(v: Option<Jv>) -> S<U16> {
    match v {
        None | Some(Jv::Null) => Ok(U16::new()),
        Some(Jv::Str(s)) => Ok(trim(&s).to_vec()),
        Some(_) => Err(pjs::type_err().into()),
    }
}

/// `nodeJoinNameMessage(args)`.
fn join_name(args: Option<&Jv>) -> S<Jv> {
    let name = trimmed(dot(args, "joinName")?)?;
    let al = trimmed(dot(args, "alId")?)?;
    if name.is_empty() && al.is_empty() {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![
        ("kind", Some(Jv::s("join_name"))),
        ("spaceId", dot(args, "spaceId")?),
        ("displayName", (!name.is_empty()).then_some(Jv::Str(name))),
        ("alId", (!al.is_empty()).then_some(Jv::Str(al))),
    ]))
}

/// `nodeJoinSealTargets(args, nodes, now)`. The web awaited the nodes one by
/// one; the core asks their checks in one batch — the same answer (only a
/// grant that holds counts toward the three), in a fixed number of rounds
/// however long the server's list is.
fn seal_targets(r: &mut Run, args: Option<&Jv>, nodes: Option<&Jv>, now: Option<Jv>) -> S<Vec<Jv>> {
    let space = dot(args, "spaceId")?;
    let founder = dot(args, "founderId")?;
    let mut out = Vec::new();
    for n in js::iterate(nodes.unwrap_or(&Jv::Null))? {
        if out.len() >= MAX_SEAL_NODES || !is(dot(Some(&n), "status")?.as_ref(), "active") {
            continue;
        }
        let kind = match dot(Some(&n), "kind")? {
            None | Some(Jv::Null) => Jv::s("main"),
            k => k.unwrap(),
        };
        let grant = dot(Some(&n), "grant")?;
        if !kind.is_str("main") || !truthy(grant.as_ref()) {
            continue;
        }
        let grants = grants_from(r, space.clone(), founder.clone(), grant.unwrap(), now.clone())?;
        let house = grant_house(space.clone(), founder.clone(), &grants);
        let id = dot(Some(&n), "id")?;
        let Some(g) = active(Some(&house), id.as_ref())? else { continue };
        out.push(obj(vec![("node_id", id), ("node_key_jwk", g.get("node_key_jwk").cloned())]));
    }
    Ok(out)
}

/// `nodeJoinRequestRows(msg, ctx, nowIso)`.
fn request_rows(msg: Option<&Jv>, ctx: Option<&Jv>, now_iso: Option<Jv>) -> S<Vec<Jv>> {
    let list = match dot(msg, "requests")? {
        Some(Jv::Arr(a)) => a.into_iter().take(MAX_NODE_REQUESTS).collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    let node = dot(ctx, "nodeId")?;
    let space = dot(ctx, "spaceId")?;
    let mut rows = Vec::new();
    for r in &list {
        let user = text_of(dot(Some(r), "user_id")?).unwrap_or_default();
        if user.is_empty() || user.len() > 200 {
            continue;
        }
        let name = text_of(dot(Some(r), "user_name")?).map(|n| n[..n.len().min(200)].to_vec()).unwrap_or_default();
        let mut id = u16s("node:");
        id.extend(tpl(node.as_ref()));
        id.push(u16::from(b':'));
        id.extend(user.iter().copied());
        let at = match dot(Some(r), "at")? {
            Some(a @ Jv::Str(_)) => Some(a),
            _ => now_iso.clone(),
        };
        let full = !name.is_empty() && is(dot(Some(r), "name_kind")?.as_ref(), "fullName");
        let al = match dot(Some(r), "al_id")? {
            Some(Jv::Str(a)) if a.len() <= 64 => Some(Jv::Str(a)),
            _ => None,
        };
        rows.push(obj(vec![
            ("id", Some(Jv::Str(id))),
            ("user_id", Some(Jv::Str(user))),
            ("user_name", Some(Jv::Str(name))),
            ("space_id", space.clone()),
            ("gruender_id", Some(Jv::s(""))),
            ("status", Some(Jv::s("pending"))),
            ("erstellt_am", at),
            ("name_kind", full.then(|| Jv::s("fullName"))),
            ("al_id", al),
            ("via_node", node.clone()),
        ]));
    }
    Ok(rows)
}

/// `nodeJoinDecisionMessage(req, action)`.
fn decision(req: Option<&Jv>, action: Option<Jv>) -> S<Jv> {
    if !truthy(dot(req, "via_node")?.as_ref()) {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![("kind", Some(Jv::s("join_decision"))), ("spaceId", dot(req, "space_id")?), ("user_id", dot(req, "user_id")?), ("action", action)]))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let t = |v: &Option<Jv>| tpl(v.as_ref());
    Ok(Some(match op {
        "nodeFrameHead" => frame_head(a("frame")?.as_ref())?,
        "nodeMessageNamesHouse" => {
            let (inner, space) = (a("inner")?, a("spaceId")?);
            Jv::Bool(names_house(inner.as_ref(), space.as_ref()))
        }
        "houseSyncStateFor" => {
            let (msg, space) = (a("msg")?, a("spaceId")?);
            house_sync_state(msg.as_ref(), space.as_ref())?
        }
        "houseNodeReaders" => Jv::Arr(readers(a("space")?.as_ref())?),
        "nodeListCacheHolds" => {
            let (at, now, fresh) = (a("at")?, a("now")?, a("fresh")?);
            Jv::Bool(cache_holds(at.as_ref(), now.as_ref(), fresh.as_ref()))
        }
        "nodeOlmProofString" => {
            let (s, me, n, ts) = (a("spaceId")?, a("myDeviceId")?, a("nodeId")?, a("timestamp")?);
            Jv::Str(bar(&[u16s("space-node-olm"), t(&s), t(&me), t(&n), t(&ts)]))
        }
        "nodeOlmPostBody" => post_body(a("args")?.as_ref())?,
        "nodeOlmDelivered" => Jv::Bool(matches!(opt(a("data")?.as_ref(), "delivered")?, Some(Jv::Bool(true)))),
        "nodeSenderKeyMessage" => {
            let args = a("args")?;
            let g = |k: &str| dot(args.as_ref(), k);
            obj(vec![("kind", Some(Jv::s("sender_key"))), ("spaceId", g("spaceId")?), ("channelId", g("channelId")?), ("keyBase64", g("keyBase64")?), ("generatedAt", g("generatedAt")?)])
        }
        "nodeSenderKeyTaken" => {
            let (msg, ctx, space) = (a("msg")?, a("ctx")?, a("space")?);
            sender_key_taken(msg.as_ref(), ctx.as_ref(), space.as_ref())?
        }
        "nodeGrantsForJoinAnswer" => {
            let (answer, mark, now) = (a("answer")?, a("ownMark")?, a("now")?);
            Jv::Arr(join_answer(r, answer.as_ref(), mark.as_ref(), now)?)
        }
        "nodeJoinNameMessage" => join_name(a("args")?.as_ref())?,
        "nodeJoinSealTargets" => {
            let (args, nodes, now) = (a("args")?, a("nodes")?, a("now")?);
            Jv::Arr(seal_targets(r, args.as_ref(), nodes.as_ref(), now)?)
        }
        "nodeJoinRequestRows" => {
            let (msg, ctx, now) = (a("msg")?, a("ctx")?, a("nowIso")?);
            Jv::Arr(request_rows(msg.as_ref(), ctx.as_ref(), now)?)
        }
        "nodeJoinDecisionMessage" => {
            let (req, action) = (a("req")?, a("action")?);
            decision(req.as_ref(), action)?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sender_key_is_43_base64_characters_and_a_pad() {
        assert!(sender_key_form(&u16s(&format!("{}=", "A".repeat(43)))));
        assert!(sender_key_form(&u16s(&format!("{}+/=", "A".repeat(41)))));
        assert!(!sender_key_form(&u16s(&format!("{}_=", "A".repeat(42)))));
        assert!(!sender_key_form(&u16s(&format!("{}=\n", "A".repeat(43)))));
        assert!(!sender_key_form(&u16s(&"A".repeat(44))));
    }

    #[test]
    fn the_cache_answers_under_ten_minutes_unless_a_fresh_list_is_asked() {
        let n = |x: f64| Some(Jv::Num(x));
        assert!(cache_holds(n(0.0).as_ref(), n(599_999.0).as_ref(), None));
        assert!(!cache_holds(n(0.0).as_ref(), n(600_000.0).as_ref(), None));
        assert!(!cache_holds(n(0.0).as_ref(), n(1.0).as_ref(), Some(&Jv::Bool(true))));
        assert!(!cache_holds(None, n(1.0).as_ref(), None));
    }

    #[test]
    fn a_frame_needs_its_house_node_and_an_olm_message() {
        let f = Jv::parse(r#"{"space_id":"s","node_id":"n","olm_message":{"type":1,"body":""}}"#).unwrap();
        assert_eq!(frame_head(Some(&f)).ok().unwrap().text(), r#"{"spaceId":"s","nodeId":"n","target":"","type":1,"body":""}"#);
        let f = Jv::parse(r#"{"space_id":"s","node_id":"n","olm_message":{"type":2,"body":"b"}}"#).unwrap();
        assert_eq!(frame_head(Some(&f)).ok().unwrap(), Jv::Null);
        assert_eq!(frame_head(Some(&Jv::Null)).ok().unwrap(), Jv::Null);
    }
}
