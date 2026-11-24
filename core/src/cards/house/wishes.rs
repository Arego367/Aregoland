//! The house's Wünsche, slice b (card 6 6.141 part 9b, 4016b): the records —
//! the decisions of the record half of `space-wishes.ts` (2702, 2702ac).
//!
//! * **The store** per kind (`aregoland_space_wishes`, `…_wish_points`, …,
//!   twelve lists spanning every house of the device): the reader of one
//!   house's records, and the one way a record goes in — newest stamp wins, a
//!   write-once kind (wish, point, comment, report) stays as it came, an id of
//!   another house is never overwritten, and a house that reached the bound
//!   of a kind takes no more of it.
//! * **The form** of every kind, checked before anything else on what is sent
//!   and on what arrives: refused, never repaired (an id of at most 128 units,
//!   the texts' bounds, the statuses and votes, a ballot of at most 10,000
//!   entries with „egal" in its own list and never twice, a decision's points
//!   by the house rules' bound, a lock that ends after it began, a node's
//!   public P-256 key without its private part).
//! * **The ids** (`ballot:`, `verdict:`, `hide:`, `rules:`, `decision:`,
//!   `lock:`, `locknote:`, `node:`), a ballot's vote on one item, a person's
//!   running lock, an item's author.
//! * **Who may**: the node the current founder lets moderate, the member a
//!   device writes for, who moderates (the founder and the role right
//!   „Wünsche moderieren" — no admin bypass, a delegate-signed role never), who
//!   may write a record (decided with THIS device's knowledge of the house,
//!   never with what the record says of itself; a node writes only the
//!   moderation kinds) and who may hold a private one.
//!
//! The ops run in part `roles`' run ([`super::roles`]) for `Date.parse`
//! beyond ISO; the one writer, `storeWishRecord`, is the action of part
//! `wishes`.

use super::js;
use super::roles::{self, parse_stamp, tpl, Run, S};
use super::sync::members::{self, dot, opt, same, truthy};
use crate::cards::cooking::jsx;
use crate::cards::people::js::type_err;
use crate::doors::keys;
use crate::doors::LocalKey;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

pub const OPS: [&str; 21] = [
    "readWishRecords", "storeWishRecord", "wishRecordIsWellFormed", "isNodeId",
    "ballotId", "verdictId", "hideId", "rulesId", "decisionId", "lockId", "lockNoteId", "nodeGrantId",
    "ballotVote", "activeWishLock", "wishTargetAuthor", "activeWishNode", "activeWishNodes", "wishMemberIdOf",
    "mayModerateWishes", "mayWriteWishRecord", "mayHoldWishRecord",
];

/// The ops that keep records (the action of part `wishes`).
pub const WRITERS: [&str; 1] = ["storeWishRecord"];

pub const ID_MAX: usize = 128;
pub const WISH_TEXT_MAX: usize = 2000;
pub const WISH_POINT_MAX: usize = 500;
pub const WISH_COMMENT_MAX: usize = 2000;
pub const WISH_REASON_MAX: usize = 1000;
pub const WISH_CATEGORY_MAX: usize = 40;
pub const WISH_NODE_LABEL_MAX: usize = 120;
pub const BALLOT_MAX_ENTRIES: usize = 10_000;

const STATUSES: [&str; 5] = ["neu", "angenommen", "geplant", "gebaut", "abgelehnt"];
const VOTES: [&str; 3] = ["ja", "egal", "nein"];

/// The names a plain object answers through its prototype: `STORE[kind]` is
/// then no store, and `readLocalList(undefined)` reads `[]`.
pub(super) const PROTOTYPE: [&str; 12] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

/// One kind: its store, whether it is written once, private, a node's, its bound.
pub(super) struct Kind {
    pub(super) name: &'static str,
    pub(super) key: &'static LocalKey,
    once: bool,
    private: bool,
    node: bool,
    pub(super) cap: usize,
}

const KINDS: [Kind; 12] = [
    Kind { name: "wish", key: &keys::AREGOLAND_SPACE_WISHES, once: true, private: false, node: false, cap: 1000 },
    Kind { name: "point", key: &keys::AREGOLAND_SPACE_WISH_POINTS, once: true, private: false, node: false, cap: 3000 },
    Kind { name: "comment", key: &keys::AREGOLAND_SPACE_WISH_COMMENTS, once: true, private: false, node: false, cap: 5000 },
    Kind { name: "ballot", key: &keys::AREGOLAND_SPACE_WISH_BALLOTS, once: false, private: false, node: false, cap: 5000 },
    Kind { name: "verdict", key: &keys::AREGOLAND_SPACE_WISH_VERDICTS, once: false, private: false, node: true, cap: 4000 },
    Kind { name: "hide", key: &keys::AREGOLAND_SPACE_WISH_HIDES, once: false, private: false, node: true, cap: 5000 },
    Kind { name: "rules", key: &keys::AREGOLAND_SPACE_WISH_RULES, once: false, private: false, node: false, cap: 1 },
    Kind { name: "report", key: &keys::AREGOLAND_SPACE_WISH_REPORTS, once: true, private: true, node: false, cap: 5000 },
    Kind { name: "decision", key: &keys::AREGOLAND_SPACE_WISH_DECISIONS, once: false, private: true, node: true, cap: 5000 },
    Kind { name: "lock", key: &keys::AREGOLAND_SPACE_WISH_LOCKS, once: false, private: false, node: true, cap: 5000 },
    Kind { name: "lockNote", key: &keys::AREGOLAND_SPACE_WISH_LOCK_NOTES, once: false, private: true, node: true, cap: 5000 },
    Kind { name: "node", key: &keys::AREGOLAND_SPACE_WISH_NODES, once: false, private: false, node: false, cap: 50 },
];

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

/// A known kind by its name (`typeof kind === "string" && KNOWN_KINDS.has(kind)`).
pub(super) fn kind_of(v: Option<&Jv>) -> Option<&'static Kind> {
    KINDS.iter().find(|k| is(v, k.name))
}

/// `STORE[kind]`: the kind, `None` for a prototype name (no store), a
/// `TypeError` for anything else (`STORE[kind].key` of `undefined`).
pub(super) fn store_of(v: Option<&Jv>) -> S<Option<&'static Kind>> {
    if let Some(k) = kind_of(v) {
        return Ok(Some(k));
    }
    if matches!(v, Some(Jv::Str(t)) if PROTOTYPE.iter().any(|p| u16s(p) == *t)) {
        return Ok(None);
    }
    Err(type_err().into())
}

// ── the store ───────────────────────────────────────────────────────────────

pub(super) fn read_all(cx: &Context, kind: Option<&Kind>) -> Vec<Jv> {
    match kind {
        Some(k) => jsx::read_list(cx, k.key),
        None => Vec::new(),
    }
}

/// `readWishRecords(kind, spaceId)`: `r?.spaceId === spaceId`.
pub(super) fn records(r: &Run, kind: Option<&Jv>, space: Option<&Jv>) -> S<Vec<Jv>> {
    let k = store_of(kind)?;
    let mut out = Vec::new();
    for rec in read_all(r.cx, k) {
        if same(opt(Some(&rec), "spaceId")?.as_ref(), space) {
            out.push(rec);
        }
    }
    Ok(out)
}

/// `ts(updatedAt)`: `updatedAt ? Date.parse(updatedAt) || 0 : 0`.
pub(super) fn ts(r: &mut Run, v: Option<&Jv>) -> S<f64> {
    if !truthy(v) {
        return Ok(0.0);
    }
    Ok(match parse_stamp(r, v)? {
        Some(n) if n != 0.0 => n,
        _ => 0.0,
    })
}

/// `storeRecord(kind, record)`: true when the store changed (the adapter
/// fires the change event then).
pub(super) fn store(r: &mut Run, kind: Option<&Jv>, record: Option<&Jv>) -> S<bool> {
    let k = store_of(kind)?;
    let mut all = read_all(r.cx, k);
    let id = dot(record, "id")?;
    let mut idx = None;
    for (i, x) in all.iter().enumerate() {
        if same(dot(Some(x), "id")?.as_ref(), id.as_ref()) {
            idx = Some(i);
            break;
        }
    }
    let space = dot(record, "spaceId")?;
    let Some(k) = k else { return Err(type_err().into()) };
    match idx {
        Some(i) => {
            if !same(dot(Some(&all[i]), "spaceId")?.as_ref(), space.as_ref()) || k.once {
                return Ok(false);
            }
            let old = dot(Some(&all[i]), "updatedAt")?;
            let new = dot(record, "updatedAt")?;
            if ts(r, old.as_ref())? >= ts(r, new.as_ref())? {
                return Ok(false);
            }
            all[i] = record.cloned().unwrap_or(Jv::Null);
        }
        None => {
            let mut n = 0;
            for x in &all {
                if same(dot(Some(x), "spaceId")?.as_ref(), space.as_ref()) {
                    n += 1;
                }
            }
            if n >= k.cap {
                return Ok(false);
            }
            all.push(record.cloned().unwrap_or(Jv::Null));
        }
    }
    if r.write {
        // `writeLocal`'s answer is not read: a refused write still counts as changed.
        jsx::write(r.cx, k.key, &Jv::Arr(all).text());
    }
    Ok(true)
}

// ── the form ────────────────────────────────────────────────────────────────

/// `str(v, max, { empty })`: a text of at most `max` units, not blank.
fn text(v: Option<&Jv>, max: usize, empty: bool) -> bool {
    matches!(v, Some(Jv::Str(t)) if t.len() <= max && (empty || !trim(t).is_empty()))
}

fn txt(v: Option<&Jv>, max: usize) -> bool {
    text(v, max, false)
}

/// `isoOk(v)`: a text `Date.parse` reads.
fn iso_ok(r: &mut Run, v: Option<&Jv>) -> S<bool> {
    if !matches!(v, Some(Jv::Str(_))) {
        return Ok(false);
    }
    Ok(parse_stamp(r, v)?.is_some())
}

fn ms(r: &mut Run, v: Option<&Jv>) -> S<f64> {
    Ok(parse_stamp(r, v)?.unwrap_or(f64::NAN))
}

fn id_with(prefix: &str, v: Option<&Jv>) -> Jv {
    let mut out = u16s(prefix);
    out.extend(tpl(v));
    Jv::Str(out)
}

fn target_kind(v: Option<&Jv>) -> bool {
    is(v, "wish") || is(v, "point") || is(v, "comment")
}

fn offence(v: Option<&Jv>) -> bool {
    is(v, "spam") || is(v, "insult")
}

/// `/^node-[A-Za-z0-9_-]{8,64}$/`.
pub(super) fn is_node_id(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(t)) = v else { return false };
    let p = u16s("node-");
    if !t.starts_with(&p) {
        return false;
    }
    let rest = &t[p.len()..];
    (8..=64).contains(&rest.len()) && rest.iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || u == u16::from(b'_') || u == u16::from(b'-')))
}

/// `isPublicP256(v)`: `kty` EC, `crv` P-256, `x`/`y` texts of at most 64, no `d`.
fn public_p256(v: Option<&Jv>) -> S<bool> {
    let Some(k) = v.filter(|k| k.truthy() && matches!(k, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(false) };
    Ok(is(k.get("kty"), "EC") && is(k.get("crv"), "P-256") && txt(k.get("x"), 64) && txt(k.get("y"), 64) && !crate::cards::people::js::has_in(k, "d")?)
}

/// `Object.prototype.hasOwnProperty.call(v, k)` (`v` null or undefined throws).
fn own(v: Option<&Jv>, k: &[u16]) -> S<bool> {
    let key = crate::jsv::jv::lossy(k);
    Ok(match v {
        None | Some(Jv::Null) => return Err(type_err().into()),
        Some(Jv::Obj(o)) => o.contains(&key),
        Some(Jv::Arr(a)) => key == "length" || key.parse::<usize>().is_ok_and(|i| i < a.len() && i.to_string() == key),
        Some(Jv::Str(t)) => key == "length" || key.parse::<usize>().is_ok_and(|i| i < t.len() && i.to_string() == key),
        _ => false,
    })
}

/// `wishRecordIsWellFormed(kind, rec)`; `None` = `undefined` (an unknown kind
/// falls through the switch).
pub(super) fn well_formed(r: &mut Run, kind: Option<&Jv>, rec: Option<&Jv>) -> S<Option<bool>> {
    let Some(x) = rec.filter(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(Some(false)) };
    let g = |k: &str| x.get(k);
    if !txt(g("id"), ID_MAX) || !txt(g("spaceId"), ID_MAX) || !iso_ok(r, g("updatedAt"))? {
        return Ok(Some(false));
    }
    let Some(Jv::Str(kname)) = kind else { return Ok(None) };
    let kname = crate::jsv::jv::lossy(kname);
    Ok(Some(match kname.as_str() {
        "wish" => txt(g("text"), WISH_TEXT_MAX) && txt(g("category"), WISH_CATEGORY_MAX) && txt(g("authorId"), ID_MAX) && iso_ok(r, g("createdAt"))?,
        "point" => txt(g("wishId"), ID_MAX) && txt(g("text"), WISH_POINT_MAX) && txt(g("authorId"), ID_MAX) && iso_ok(r, g("createdAt"))?,
        "comment" => txt(g("wishId"), ID_MAX) && txt(g("text"), WISH_COMMENT_MAX) && txt(g("authorId"), ID_MAX) && iso_ok(r, g("createdAt"))?,
        "ballot" => ballot_ok(x)?,
        "verdict" => {
            txt(g("itemId"), ID_MAX)
                && same(g("id"), Some(&id_with("verdict:", g("itemId"))))
                && (is(g("itemKind"), "wish") || is(g("itemKind"), "point"))
                && STATUSES.iter().any(|st| is(g("status"), st))
                && txt(g("reason"), WISH_REASON_MAX)
                && txt(g("byId"), ID_MAX)
        }
        "hide" => {
            txt(g("targetId"), ID_MAX)
                && same(g("id"), Some(&id_with("hide:", g("targetId"))))
                && target_kind(g("targetKind"))
                && matches!(g("hidden"), Some(Jv::Bool(_)))
                && txt(g("reason"), WISH_REASON_MAX)
                && txt(g("byId"), ID_MAX)
        }
        "rules" => same(g("id"), Some(&id_with("rules:", g("spaceId")))) && txt(g("byId"), ID_MAX) && super::wishes_rules::valid(Some(x)),
        "report" => txt(g("targetId"), ID_MAX) && target_kind(g("targetKind")) && offence(g("offence")) && txt(g("reporterId"), ID_MAX) && iso_ok(r, g("createdAt"))?,
        "decision" => decision_ok(r, x)?,
        "lock" => {
            if !txt(g("personId"), ID_MAX) || !same(g("id"), Some(&id_with("lock:", g("personId")))) || !iso_ok(r, g("setAt"))? || !iso_ok(r, g("until"))? {
                return Ok(Some(false));
            }
            ms(r, g("until"))? > ms(r, g("setAt"))? && matches!(g("lifted"), Some(Jv::Bool(_))) && txt(g("byId"), ID_MAX)
        }
        "lockNote" => {
            txt(g("personId"), ID_MAX)
                && same(g("id"), Some(&id_with("locknote:", g("personId"))))
                && iso_ok(r, g("lockSetAt"))?
                && txt(g("reason"), WISH_REASON_MAX)
                && txt(g("byId"), ID_MAX)
        }
        "node" => {
            is_node_id(g("nodeId"))
                && same(g("id"), Some(&id_with("node:", g("nodeId"))))
                && public_p256(g("nodeKeyJwk"))?
                && txt(g("label"), WISH_NODE_LABEL_MAX)
                && matches!(g("moderates"), Some(Jv::Bool(_)))
                && txt(g("byId"), ID_MAX)
        }
        _ => return Ok(None),
    }))
}

fn ballot_ok(x: &Jv) -> S<bool> {
    let g = |k: &str| x.get(k);
    if !txt(g("voterId"), ID_MAX) || !same(g("id"), Some(&id_with("ballot:", g("voterId")))) {
        return Ok(false);
    }
    let Some(Jv::Obj(votes)) = g("votes") else { return Ok(false) };
    for (k, v) in votes.iter() {
        let n = k.encode_utf16().count();
        if n == 0 || n > ID_MAX || !VOTES.iter().any(|t| is(Some(v), t)) {
            return Ok(false);
        }
    }
    let entries = votes.iter().count();
    let Some(e) = g("egal") else { return Ok(entries <= BALLOT_MAX_ENTRIES) };
    let Jv::Arr(e) = e else { return Ok(false) };
    if entries + e.len() > BALLOT_MAX_ENTRIES {
        return Ok(false);
    }
    let mut seen: Vec<&U16> = Vec::with_capacity(e.len());
    for k in e {
        let Jv::Str(t) = k else { return Ok(false) };
        if !txt(Some(k), ID_MAX) || votes.contains(&crate::jsv::jv::lossy(t)) {
            return Ok(false);
        }
        seen.push(t);
    }
    seen.sort();
    seen.dedup();
    Ok(seen.len() == e.len())
}

fn decision_ok(r: &mut Run, x: &Jv) -> S<bool> {
    let g = |k: &str| x.get(k);
    if !txt(g("targetId"), ID_MAX) || !same(g("id"), Some(&id_with("decision:", g("targetId")))) || !target_kind(g("targetKind")) {
        return Ok(false);
    }
    if !txt(g("personId"), ID_MAX) || !offence(g("offence")) || !txt(g("byId"), ID_MAX) || !iso_ok(r, g("decidedAt"))? {
        return Ok(false);
    }
    let points = match g("points") {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 => *n,
        _ => return Ok(false),
    };
    if !matches!(g("revoked"), Some(Jv::Bool(_))) {
        return Ok(false);
    }
    if is(g("outcome"), "violation") {
        return Ok(points >= 0.0 && points <= super::wishes_rules::MAX_POINTS_PER_REPORT && iso_ok(r, g("expiresAt"))? && ms(r, g("expiresAt"))? > ms(r, g("decidedAt"))?);
    }
    Ok((is(g("outcome"), "hide-only") || is(g("outcome"), "no-violation")) && points == 0.0 && matches!(g("expiresAt"), Some(Jv::Null)))
}

// ── votes, locks, authors ───────────────────────────────────────────────────

/// `ballotVote(b, itemId)`.
pub(super) fn ballot_vote(b: Option<&Jv>, item: Option<&Jv>) -> S<Jv> {
    if !truthy(b) {
        return Ok(Jv::Null);
    }
    let key = tpl(item);
    let votes = dot(b, "votes")?;
    let v = if own(votes.as_ref(), &key)? { dot(votes.as_ref(), &crate::jsv::jv::lossy(&key))? } else { None };
    if truthy(v.as_ref()) {
        return Ok(v.unwrap());
    }
    let egal = dot(b, "egal")?;
    let len = opt(egal.as_ref(), "length")?;
    if !truthy(len.as_ref()) {
        return Ok(Jv::Null);
    }
    // `new Set(b.egal)` — an iterable; `set.has(itemId)` by SameValueZero.
    let list = match egal {
        Some(e) => js::iterate(&e)?,
        None => Vec::new(),
    };
    let hit = list.iter().any(|x| match (x, item) {
        (Jv::Num(a), Some(Jv::Num(b))) => a == b || (a.is_nan() && b.is_nan()),
        (x, Some(i)) => x.strict_eq(i),
        _ => false,
    });
    Ok(if hit { s("egal") } else { Jv::Null })
}

fn now_arg(r: &Run, v: Option<&Jv>) -> f64 {
    match v {
        None => r.at,
        other => crate::cards::people::js::number(other),
    }
}

/// `activeWishLock(spaceId, personId, now)`.
pub(super) fn active_lock(r: &mut Run, space: Option<&Jv>, person: Option<&Jv>, now: f64) -> S<Jv> {
    let mut found = None;
    for l in records(r, Some(&s("lock")), space)? {
        if same(dot(Some(&l), "personId")?.as_ref(), person) {
            found = Some(l);
            break;
        }
    }
    let Some(l) = found else { return Ok(Jv::Null) };
    if truthy(l.get("lifted")) {
        return Ok(Jv::Null);
    }
    let until = ms(r, l.get("until"))?;
    Ok(if until > now { l } else { Jv::Null })
}

/// `wishTargetAuthor(spaceId, targetId, targetKind)`: `rec?.authorId ?? null`.
pub(super) fn target_author(r: &mut Run, space: Option<&Jv>, target: Option<&Jv>, kind: Option<&Jv>) -> S<Jv> {
    for rec in records(r, kind, space)? {
        if same(dot(Some(&rec), "id")?.as_ref(), target) {
            return Ok(match opt(Some(&rec), "authorId")? {
                None | Some(Jv::Null) => Jv::Null,
                Some(a) => a,
            });
        }
    }
    Ok(Jv::Null)
}

// ── who may ─────────────────────────────────────────────────────────────────

/// `activeWishNode(space, nodeId)`.
pub(super) fn active_node(r: &mut Run, space: Option<&Jv>, node: Option<&Jv>) -> S<Option<Jv>> {
    if !is_node_id(node) {
        return Ok(None);
    }
    let founder = dot(space, "founderId")?;
    if !truthy(founder.as_ref()) {
        return Ok(None);
    }
    let id = dot(space, "id")?;
    let mut found = None;
    for g in records(r, Some(&s("node")), id.as_ref())? {
        if same(dot(Some(&g), "nodeId")?.as_ref(), node) {
            found = Some(g);
            break;
        }
    }
    let Some(g) = found else { return Ok(None) };
    let ok = truthy(g.get("moderates")) && same(g.get("byId"), founder.as_ref()) && truthy(g.get("writeProof"));
    Ok(ok.then_some(g))
}

/// `activeWishNodes(space)`: one per node, in the store's order.
pub(super) fn active_nodes(r: &mut Run, space: Option<&Jv>) -> S<Vec<Jv>> {
    let id = dot(space, "id")?;
    let mut out: Vec<(Jv, Jv)> = Vec::new();
    for g in records(r, Some(&s("node")), id.as_ref())? {
        let nid = dot(Some(&g), "nodeId")?.unwrap_or(Jv::Null);
        if out.iter().any(|(k, _)| k.strict_eq(&nid)) {
            continue;
        }
        if let Some(a) = active_node(r, space, Some(&nid))? {
            out.push((nid, a));
        }
    }
    Ok(out.into_iter().map(|(_, a)| a).collect())
}

/// `wishMemberIdOf(space, deviceId)`.
pub(super) fn member_id(r: &mut Run, space: Option<&Jv>, device: Option<&Jv>) -> S<Option<Jv>> {
    if !truthy(device) {
        return Ok(None);
    }
    if is_node_id(device) {
        return Ok(active_node(r, space, device)?.and(device.cloned()));
    }
    if let Some(m) = members::find(dot(space, "members")?.as_ref(), device)? {
        return Ok(Some(dot(Some(&m), "deviceId")?.unwrap_or(Jv::Null)));
    }
    let founder = dot(space, "founderId")?;
    Ok((truthy(founder.as_ref()) && same(founder.as_ref(), device)).then(|| founder.unwrap()))
}

/// `mayModerateWishes(space, deviceId)`.
pub(super) fn may_moderate(r: &mut Run, space: Option<&Jv>, device: Option<&Jv>) -> S<bool> {
    if !truthy(device) {
        return Ok(false);
    }
    if is_node_id(device) {
        return Ok(active_node(r, space, device)?.is_some());
    }
    let founder = dot(space, "founderId")?;
    if same(founder.as_ref(), device) {
        return Ok(true);
    }
    let Some(m) = members::find(dot(space, "members")?.as_ref(), device)? else { return Ok(false) };
    if truthy(founder.as_ref()) && same(dot(Some(&m), "deviceId")?.as_ref(), founder.as_ref()) {
        return Ok(true);
    }
    let roles = members::role_list(&m)?;
    if members::includes(&roles, Some(&s("founder")))? {
        return Ok(true);
    }
    // 3005d: a role from a DELEGATE-signed grant does not carry this right.
    if truthy(opt(dot(Some(&m), "roleGrant")?.as_ref(), "issuer_id")?.as_ref()) {
        return Ok(false);
    }
    let custom = match dot(space, "customRoles")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(c) => c,
    };
    for role in js::iterate(&roles)? {
        if is(Some(&role), "admin") || is(Some(&role), "founder") || is(Some(&role), "guest") {
            continue;
        }
        // `(space.customRoles ?? []).find((cr) => cr.name === r)?.permissions.moderateWishes === true`
        let mut hit = None;
        for cr in members::elements(Some(&custom))? {
            if same(dot(Some(cr), "name")?.as_ref(), Some(&role)) {
                hit = Some(cr.clone());
                break;
            }
        }
        if let Some(cr) = hit {
            let perms = dot(Some(&cr), "permissions")?;
            if matches!(dot(perms.as_ref(), "moderateWishes")?, Some(Jv::Bool(true))) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// `mayWriteWishRecord(space, kind, record, signerDeviceId)`; `None` = `undefined`.
pub(super) fn may_write(r: &mut Run, space: Option<&Jv>, kind: Option<&Jv>, record: Option<&Jv>, signer: Option<&Jv>) -> S<Option<bool>> {
    let Some(member) = member_id(r, space, signer)?.filter(|m| m.truthy()) else { return Ok(Some(false)) };
    let k = kind_of(kind);
    if is_node_id(signer) && !k.is_some_and(|k| k.node) {
        return Ok(Some(false));
    }
    let Some(k) = k else { return Ok(None) };
    let by = |f: &str| -> S<bool> { Ok(same(dot(record, f)?.as_ref(), Some(&member))) };
    let founder = dot(space, "founderId")?;
    Ok(Some(match k.name {
        "wish" | "point" | "comment" => by("authorId")?,
        "ballot" => by("voterId")?,
        "verdict" | "hide" | "lock" | "lockNote" => by("byId")? && may_moderate(r, space, signer)?,
        "rules" | "node" => truthy(founder.as_ref()) && same(Some(&member), founder.as_ref()) && by("byId")?,
        "report" => by("reporterId")?,
        "decision" => {
            // The person is read from THIS device's copy of the item, never
            // taken from the decision.
            if !by("byId")? || !may_moderate(r, space, signer)? {
                return Ok(Some(false));
            }
            let (target, tk) = (dot(record, "targetId")?, dot(record, "targetKind")?);
            let id = dot(space, "id")?;
            let author = target_author(r, id.as_ref(), target.as_ref(), tk.as_ref())?;
            same(Some(&author), dot(record, "personId")?.as_ref())
        }
        _ => unreachable!(),
    }))
}

/// `mayHoldWishRecord(space, kind, record, deviceId)`.
pub(super) fn may_hold(r: &mut Run, space: Option<&Jv>, kind: Option<&Jv>, record: Option<&Jv>, device: Option<&Jv>) -> S<bool> {
    let Some(k) = kind_of(kind).filter(|k| k.private) else { return Ok(true) };
    if may_moderate(r, space, device)? {
        return Ok(true);
    }
    if k.name != "decision" && k.name != "lockNote" {
        return Ok(false);
    }
    let person = dot(record, "personId")?;
    // `wishMemberIdOf` answers `null` for nobody: a `personId` of `null` matches it.
    let me = or_null(member_id(r, space, device)?);
    Ok(same(person.as_ref(), Some(&me)))
}

fn or_null(v: Option<Jv>) -> Jv {
    v.unwrap_or(Jv::Null)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "readWishRecords" => {
            let (kind, space) = (a("kind")?, a("spaceId")?);
            Some(Jv::Arr(records(r, kind.as_ref(), space.as_ref())?))
        }
        "storeWishRecord" => {
            let (kind, rec) = (a("kind")?, a("record")?);
            Some(Jv::Bool(store(r, kind.as_ref(), rec.as_ref())?))
        }
        "wishRecordIsWellFormed" => {
            let (kind, rec) = (a("kind")?, a("rec")?);
            well_formed(r, kind.as_ref(), rec.as_ref())?.map(Jv::Bool)
        }
        "isNodeId" => Some(Jv::Bool(is_node_id(a("v")?.as_ref()))),
        "ballotId" => Some(id_with("ballot:", a("voterId")?.as_ref())),
        "verdictId" => Some(id_with("verdict:", a("itemId")?.as_ref())),
        "hideId" => Some(id_with("hide:", a("targetId")?.as_ref())),
        "rulesId" => Some(id_with("rules:", a("spaceId")?.as_ref())),
        "decisionId" => Some(id_with("decision:", a("targetId")?.as_ref())),
        "lockId" => Some(id_with("lock:", a("personId")?.as_ref())),
        "lockNoteId" => Some(id_with("locknote:", a("personId")?.as_ref())),
        "nodeGrantId" => Some(id_with("node:", a("nodeId")?.as_ref())),
        "ballotVote" => {
            let (b, item) = (a("b")?, a("itemId")?);
            Some(ballot_vote(b.as_ref(), item.as_ref())?)
        }
        "activeWishLock" => {
            let (space, person, now) = (a("spaceId")?, a("personId")?, a("now")?);
            let now = now_arg(r, now.as_ref());
            Some(active_lock(r, space.as_ref(), person.as_ref(), now)?)
        }
        "wishTargetAuthor" => {
            let (space, target, kind) = (a("spaceId")?, a("targetId")?, a("targetKind")?);
            Some(target_author(r, space.as_ref(), target.as_ref(), kind.as_ref())?)
        }
        "activeWishNode" => {
            let (space, node) = (a("space")?, a("nodeId")?);
            Some(or_null(active_node(r, space.as_ref(), node.as_ref())?))
        }
        "activeWishNodes" => Some(Jv::Arr(active_nodes(r, a("space")?.as_ref())?)),
        "wishMemberIdOf" => {
            let (space, device) = (a("space")?, a("deviceId")?);
            Some(or_null(member_id(r, space.as_ref(), device.as_ref())?))
        }
        "mayModerateWishes" => {
            let (space, device) = (a("space")?, a("deviceId")?);
            Some(Jv::Bool(may_moderate(r, space.as_ref(), device.as_ref())?))
        }
        "mayWriteWishRecord" => {
            let (space, kind, rec, signer) = (a("space")?, a("kind")?, a("record")?, a("signerDeviceId")?);
            may_write(r, space.as_ref(), kind.as_ref(), rec.as_ref(), signer.as_ref())?.map(Jv::Bool)
        }
        "mayHoldWishRecord" => {
            let (space, kind, rec, device) = (a("space")?, a("kind")?, a("record")?, a("deviceId")?);
            Some(Jv::Bool(may_hold(r, space.as_ref(), kind.as_ref(), rec.as_ref(), device.as_ref())?))
        }
        _ => return Err(super::unknown("roles", op).into()),
    })
}

/// The action of part `wishes`: its writers run their last round as an action.
pub fn act(cx: &Context, op: &str, m: &mut Members) -> js::R<serde_json::Value> {
    if !WRITERS.contains(&op) && !super::wishes_messages::WRITERS.contains(&op) && !super::wishes_writes::WRITERS.contains(&op) && !super::site::WRITERS.contains(&op) {
        return Err(super::unknown("wishes", op));
    }
    roles::entry(cx, op, m, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_node_id_has_the_server_s_form() {
        assert!(is_node_id(Some(&s("node-abcdEFGH_-12"))));
        assert!(!is_node_id(Some(&s("node-short"))));
        assert!(!is_node_id(Some(&s("node-abc.defgh"))));
        assert!(!is_node_id(Some(&s(&format!("node-{}", "a".repeat(65))))));
        assert!(!is_node_id(Some(&s("3fa9c0d1e2b3a4c5d6e7f8a9"))));
    }

    #[test]
    fn every_kind_has_its_store_and_bound() {
        assert_eq!(KINDS.iter().map(|k| k.cap).sum::<usize>(), 1000 + 3000 + 5000 + 5000 + 4000 + 5000 + 1 + 5000 + 5000 + 5000 + 5000 + 50);
        assert!(kind_of(Some(&s("lockNote"))).is_some_and(|k| k.private && k.node));
        assert!(store_of(Some(&s("toString"))).ok().unwrap().is_none());
        assert!(store_of(Some(&s("nope"))).is_err());
    }
}
