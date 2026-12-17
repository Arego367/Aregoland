//! The house node, slice b (card 6 6.141 part 10b, 4017c): the house's node
//! list and pairing a node — the decisions of `space-nodes.ts` and
//! `node-pairing.ts` (1217c, 1220b, 1273, 2702x, 3510al/am/j, 3400cx).
//!
//! * **What the server is told**: the strings this device signs for a claim
//!   (`claim|<token>|<house>|<setter>|<ts>`), a list read
//!   (`list-nodes|<house>|<caller>|<ts>`), a new name
//!   (`relabel|<node>|<name>|<by>|<ts>`, the name trimmed and cut to 120
//!   units — the server keeps it so, so it is signed so), a removal
//!   (`revoke|<node>|<by>|<ts>`) and a grant post
//!   (`space-node-grant|<house>|<node>|<by>|<issued>|<1|0>|<ts>`), and the
//!   bodies that carry them — a claim always a PROPOSAL (`propose: true`,
//!   3510al), a sealed packet to a node (`kind: "site"` only for the page).
//! * **What its answers mean**: a claim holds only when the server says it
//!   waits for the node's confirmation; any other answer is its error text or
//!   `invalid`. A list is a list or nothing (`null` — never „no node", P16).
//!   A name is the one the server answered; a grant post also holds for
//!   `stale_grant` (the server keeps this or a newer one).
//! * **Online**: only an active node the server says has its line up.
//! * **Pairing (3510al)**: Code S as typed — upper-cased the way JavaScript
//!   does, all but `A–Z2–9` dropped, exactly 12 characters, its two halves;
//!   the redeemed info only when the second half is the one the node's key
//!   gives and the info is a house node's with its token; the anchor sealed to
//!   the node; whether a node row carries a key; the paired node in a list.
//!
//! The fetches, the signatures, the Nest rendezvous, the key half's hash and
//! the sealing stay web.

use super::js;
use super::roles::{tpl, S};
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{code_points, lossy, u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;

pub const OPS: [&str; 18] = [
    "nodeClaimString",
    "nodeClaimBody",
    "nodeClaimAnswer",
    "nodeListString",
    "nodeListAnswer",
    "nodeLabelClean",
    "nodeRelabelString",
    "nodeRelabelBody",
    "nodeRelabelAnswer",
    "nodeSealedBody",
    "nodeRevokeString",
    "nodeRevokeBody",
    "nodeGrantPostString",
    "nodeGrantPostBody",
    "nodeGrantPostAnswer",
    "isNodeOnline",
    "nodePairCode",
    "nodePairRedeemed",
];

/// The rest of pairing: the anchor and the key checks.
pub const OPS_PAIR: [&str; 3] = ["nodePairAnchor", "nodeHasKey", "pairedNodeIn"];

/// The server keeps a node's name trimmed and cut to this many units.
pub const NODE_LABEL_MAX: usize = 120;
/// Code S: two halves of six characters.
pub const CODE_S_HALF: usize = 6;
const NODE_ANCHOR_VERSION: f64 = 1.0;

/// `a|b|c…` of template parts.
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

fn lit(s: &str) -> U16 {
    u16s(s)
}

fn obj(pairs: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        // `JSON.stringify` leaves out what is `undefined`.
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// `label.trim().slice(0, 120)`.
pub(super) fn label_clean(label: &[u16]) -> U16 {
    let t = trim(label);
    t[..t.len().min(NODE_LABEL_MAX)].to_vec()
}

/// `label.trim()` needs a string; anything else throws.
fn text_arg(v: Option<&Jv>) -> S<U16> {
    match v {
        Some(Jv::Str(s)) => Ok(s.clone()),
        _ => Err(pjs::type_err().into()),
    }
}

/// `res.json()`'s value as the answer reads it: `data?.k`.
fn field(data: Option<&Jv>, k: &str) -> S<Option<Jv>> {
    Ok(opt(data, k)?)
}

/// The claim's answer: `{ ok: true }`, or `{ ok: false, error }`.
fn claim_answer(ok: bool, data: Option<&Jv>) -> S<Jv> {
    if ok && truthy(field(data, "ok")?.as_ref()) && truthy(dot(data, "awaiting_confirm")?.as_ref()) {
        return Ok(obj(vec![("ok", Some(Jv::Bool(true)))]));
    }
    let err = match field(data, "error")? {
        Some(e @ Jv::Str(_)) => e,
        _ => Jv::s("invalid"),
    };
    Ok(obj(vec![("ok", Some(Jv::Bool(false))), ("error", Some(err))]))
}

/// The relabel's answer.
fn relabel_answer(ok: bool, data: Option<&Jv>) -> S<Jv> {
    if ok {
        if let Some(l @ Jv::Str(_)) = field(data, "label")? {
            return Ok(obj(vec![("ok", Some(Jv::Bool(true))), ("label", Some(l))]));
        }
    }
    let err = if pjs::is_text(field(data, "error")?.as_ref(), "not_space_admin") { "not_space_admin" } else { "invalid" };
    Ok(obj(vec![("ok", Some(Jv::Bool(false))), ("error", Some(Jv::s(err)))]))
}

/// `isNodeOnline(node)`: `node.is_online ?? false` for an active node.
fn online(node: Option<&Jv>) -> S<Jv> {
    if !pjs::is_text(dot(node, "status")?.as_ref(), "active") {
        return Ok(Jv::Bool(false));
    }
    Ok(match dot(node, "is_online")? {
        None | Some(Jv::Null) => Jv::Bool(false),
        Some(v) => v,
    })
}

/// `s.toUpperCase()` (full case mapping; a lone surrogate stays).
fn upper(s: &[u16]) -> U16 {
    let mut out = U16::new();
    for cp in code_points(s) {
        match char::decode_utf16(cp.iter().copied()).next() {
            Some(Ok(c)) => {
                for u in c.to_uppercase() {
                    let mut buf = [0u16; 2];
                    out.extend_from_slice(u.encode_utf16(&mut buf));
                }
            }
            _ => out.extend_from_slice(&cp),
        }
    }
    out
}

/// Code S as typed: `raw.toUpperCase().replace(/[^A-Z2-9]/g, "")`, 12
/// characters, or `null`; with its two halves.
fn pair_code(raw: Option<&Jv>) -> S<Jv> {
    let raw = text_arg(raw)?;
    let code: U16 = upper(&raw).into_iter().filter(|&u| (u16::from(b'A')..=u16::from(b'Z')).contains(&u) || (u16::from(b'2')..=u16::from(b'9')).contains(&u)).collect();
    if code.len() != 2 * CODE_S_HALF {
        return Ok(Jv::Null);
    }
    Ok(obj(vec![
        ("code", Some(Jv::Str(code.clone()))),
        ("first", Some(Jv::Str(code[..CODE_S_HALF].to_vec()))),
        ("second", Some(Jv::Str(code[CODE_S_HALF..].to_vec()))),
    ]))
}

/// `typeof v === "string" && v ? v : undefined`.
fn str_or_none(v: Option<Jv>) -> Option<Jv> {
    v.filter(|v| matches!(v, Jv::Str(s) if !s.is_empty()))
}

/// The redeemed Code S: `mismatch` unless the node's key gave the second
/// half, `invalid` unless the info is a house node's with its token.
fn pair_redeemed(second: Option<&Jv>, half: Option<&Jv>, opened: Option<&Jv>) -> S<Jv> {
    if !same(half, second) {
        return Ok(obj(vec![("kind", Some(Jv::s("mismatch")))]));
    }
    let info = dot(opened, "info")?;
    let i = |k: &str| dot(info.as_ref(), k);
    let token = str_or_none(i("token")?);
    if !pjs::is_text(i("kind")?.as_ref(), "house-node") || token.is_none() {
        return Ok(obj(vec![("kind", Some(Jv::s("invalid")))]));
    }
    let node_kind = if pjs::is_text(i("node_kind")?.as_ref(), "traffic") { "traffic" } else { "main" };
    let out = obj(vec![
        ("deviceId", dot(opened, "deviceId")?),
        ("publicKeyJwk", dot(opened, "publicKeyJwk")?),
        ("token", token),
        ("nodeKind", Some(Jv::s(node_kind))),
        ("name", str_or_none(i("name")?)),
        ("host", str_or_none(i("host")?)),
        ("os", str_or_none(i("os")?)),
        ("ts", str_or_none(i("ts")?)),
        // 5527d: the house line's address and its outside check (daemon/pairing-reach.js).
        ("houseLine", str_or_none(i("house_line")?)),
        ("reach", pair_reach(i("reach")?.as_ref())?),
    ]);
    Ok(obj(vec![("kind", Some(Jv::s("ok"))), ("info", Some(out))]))
}

/// 5527d: the node's outside check as the app reads it — `reachable` a
/// boolean, the rest a known word or a text, anything else left out; no
/// check at all (or a broken one) is `None` (the app says „unknown").
fn pair_reach(raw: Option<&Jv>) -> S<Option<Jv>> {
    let Some(r @ Jv::Obj(_)) = raw else { return Ok(None) };
    let reachable = match dot(Some(r), "reachable")? {
        Some(Jv::Bool(b)) => b,
        _ => return Ok(None),
    };
    let word = |k: &str, allowed: &[&str]| -> S<Option<Jv>> {
        Ok(dot(Some(r), k)?.filter(|v| allowed.iter().any(|w| pjs::is_text(Some(v), w))))
    };
    let tls = word("tls", &["valid", "expired", "wrong_name", "untrusted", "none"])?;
    let reason = word("reason", &["name_unknown", "name_elsewhere", "closed", "no_tls", "not_house_line"])?;
    let short = |v: Option<Jv>| str_or_none(v).filter(|v| matches!(v, Jv::Str(s) if s.len() <= 40));
    Ok(Some(obj(vec![
        ("reachable", Some(Jv::Bool(reachable))),
        ("tls", tls),
        ("reason", reason),
        ("notAfter", short(dot(Some(r), "notAfter")?)),
        ("at", short(dot(Some(r), "at")?)),
    ])))
}

/// The anchor sealed to the node (as JSON text): Code A, the house, the name.
fn pair_anchor(code_a: Option<Jv>, space: Option<Jv>, name: Option<&Jv>) -> Jv {
    // `self.displayName || null`.
    let name = name.filter(|n| n.truthy()).cloned().unwrap_or(Jv::Null);
    obj(vec![("v", Some(Jv::Num(NODE_ANCHOR_VERSION))), ("code_a", code_a), ("space_id", space), ("name", Some(name))])
}

/// `nodeHasKey(node, jwk)`: anything that throws on the way reads `false`.
pub(super) fn has_key(node: Option<&Jv>, jwk: Option<&Jv>) -> bool {
    let Ok(pk) = dot(node, "public_key") else { return false };
    // `JSON.parse(node.public_key)` parses `String(v)`.
    let Some(k) = Jv::parse(&lossy(&js::string_of(pk.as_ref()))) else { return false };
    let Ok(x) = dot(Some(&k), "x") else { return false };
    if !truthy(x.as_ref()) {
        return false;
    }
    let (Ok(jx), Ok(jy), Ok(y)) = (dot(jwk, "x"), dot(jwk, "y"), dot(Some(&k), "y")) else { return false };
    same(x.as_ref(), jx.as_ref()) && same(y.as_ref(), jy.as_ref())
}

/// `list?.find((n) => n.status === "active" && nodeHasKey(n, jwk))`.
fn paired_in(list: Option<&Jv>, jwk: Option<&Jv>) -> S<Jv> {
    let Some(list) = list.filter(|l| !matches!(l, Jv::Null)) else { return Ok(Jv::Null) };
    for n in super::sync::members::elements(Some(list))? {
        if pjs::is_text(dot(Some(n), "status")?.as_ref(), "active") && has_key(Some(n), jwk) {
            return Ok(n.clone());
        }
    }
    Ok(Jv::Null)
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let t = |v: &Option<Jv>| tpl(v.as_ref());
    Ok(Some(match op {
        "nodeClaimString" => {
            let (tok, space, by, ts) = (a("token")?, a("spaceId")?, a("claimedBy")?, a("timestamp")?);
            Jv::Str(bar(&[lit("claim"), t(&tok), t(&space), t(&by), t(&ts)]))
        }
        "nodeClaimBody" => {
            let (input, sig, ts) = (a("input")?, a("signature")?, a("timestamp")?);
            let g = |k: &str| dot(input.as_ref(), k);
            Jv::s(&obj(vec![
                ("token", g("token")?),
                ("space_id", g("space_id")?),
                ("claimed_by", g("claimed_by")?),
                ("scoped_rooms", g("scoped_rooms")?),
                ("label", g("label")?),
                ("signature", sig),
                ("timestamp", ts),
                ("propose", Some(Jv::Bool(true))),
            ])
            .text())
        }
        "nodeClaimAnswer" => {
            let (ok, data) = (a("ok")?, a("data")?);
            claim_answer(truthy(ok.as_ref()), data.as_ref())?
        }
        "nodeListString" => {
            let (space, by, ts) = (a("spaceId")?, a("callerId")?, a("timestamp")?);
            Jv::Str(bar(&[lit("list-nodes"), t(&space), t(&by), t(&ts)]))
        }
        "nodeListAnswer" => match opt(a("data")?.as_ref(), "nodes")? {
            Some(list @ Jv::Arr(_)) => list,
            _ => Jv::Null,
        },
        "nodeLabelClean" => Jv::Str(label_clean(&text_arg(a("label")?.as_ref())?)),
        "nodeRelabelString" => {
            let (node, clean, by, ts) = (a("nodeId")?, a("label")?, a("renamedBy")?, a("timestamp")?);
            Jv::Str(bar(&[lit("relabel"), t(&node), t(&clean), t(&by), t(&ts)]))
        }
        "nodeRelabelBody" => {
            let (node, clean, by, sig, ts) = (a("nodeId")?, a("label")?, a("renamedBy")?, a("signature")?, a("timestamp")?);
            Jv::s(&obj(vec![("node_id", node), ("label", clean), ("renamed_by", by), ("signature", sig), ("timestamp", ts)]).text())
        }
        "nodeRelabelAnswer" => {
            let (ok, data) = (a("ok")?, a("data")?);
            relabel_answer(truthy(ok.as_ref()), data.as_ref())?
        }
        "nodeSealedBody" => {
            let (space, node, enc, kind) = (a("spaceId")?, a("nodeId")?, a("enc")?, a("kind")?);
            let site = pjs::is_text(kind.as_ref(), "site");
            Jv::s(&obj(vec![("node_id", node), ("space_id", space), ("enc", enc), ("kind", site.then(|| Jv::s("site")))]).text())
        }
        "nodeRevokeString" => {
            let (node, by, ts) = (a("nodeId")?, a("revokedBy")?, a("timestamp")?);
            Jv::Str(bar(&[lit("revoke"), t(&node), t(&by), t(&ts)]))
        }
        "nodeRevokeBody" => {
            let (by, sig, ts) = (a("revokedBy")?, a("signature")?, a("timestamp")?);
            Jv::s(&obj(vec![("revoked_by", by), ("signature", sig), ("timestamp", ts)]).text())
        }
        "nodeGrantPostString" => {
            let (grant, by, ts) = (a("grant")?, a("grantedBy")?, a("timestamp")?);
            let g = |k: &str| dot(grant.as_ref(), k);
            let on = if truthy(g("active")?.as_ref()) { "1" } else { "0" };
            Jv::Str(bar(&[lit("space-node-grant"), t(&g("space_id")?), t(&g("node_id")?), t(&by), t(&g("issued_at")?), lit(on), t(&ts)]))
        }
        "nodeGrantPostBody" => {
            let (grant, by, sig, ts) = (a("grant")?, a("grantedBy")?, a("signature")?, a("timestamp")?);
            let g = |k: &str| dot(grant.as_ref(), k);
            Jv::s(&obj(vec![("space_id", g("space_id")?), ("node_id", g("node_id")?), ("grant", grant.clone()), ("granted_by", by), ("signature", sig), ("timestamp", ts)]).text())
        }
        "nodeGrantPostAnswer" => {
            let (ok, data) = (a("ok")?, a("data")?);
            Jv::Bool(truthy(ok.as_ref()) || pjs::is_text(field(data.as_ref(), "error")?.as_ref(), "stale_grant"))
        }
        "isNodeOnline" => online(a("node")?.as_ref())?,
        "nodePairCode" => pair_code(a("raw")?.as_ref())?,
        "nodePairRedeemed" => {
            let (second, half, opened) = (a("second")?, a("half")?, a("opened")?);
            pair_redeemed(second.as_ref(), half.as_ref(), opened.as_ref())?
        }
        "nodePairAnchor" => {
            let (code, space, name) = (a("codeA")?, a("spaceId")?, a("name")?);
            Jv::s(&pair_anchor(code, space, name.as_ref()).text())
        }
        "nodeHasKey" => {
            let (node, jwk) = (a("node")?, a("publicKeyJwk")?);
            Jv::Bool(has_key(node.as_ref(), jwk.as_ref()))
        }
        "pairedNodeIn" => {
            let (list, jwk) = (a("list")?, a("publicKeyJwk")?);
            paired_in(list.as_ref(), jwk.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
