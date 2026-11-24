//! The house's Wünsche, slice c (card 6 6.141 part 9c, 4016c): the messages —
//! the decisions of the message half of `space-wishes.ts` (2702, 2702ac,
//! 2702x, 4356).
//!
//! * **What a message is** (`kind: "space-wishes"`), whom an own record goes
//!   to (every member device of the house but this one, the founder included —
//!   only those that may hold it), what a request goes out as.
//! * **The snapshot** a device hands another: the house's SIGNED records in the
//!   order of kinds others point at first, private kinds only as far as the
//!   receiver may hold them, optionally only what one signer signed (a member
//!   hands a house node only its own), in pieces of about 300 kB.
//! * **The receive path**: the house is the envelope's and the message may only
//!   repeat it; the sender must be a member there (or a house node with an
//!   active house grant). Every record is then checked against ITS signer —
//!   the form, the proof (a member's account chain, or the node the CURRENT
//!   founder lets moderate with the key from his `node` record), the right to
//!   write, this device's right to hold it, and a running lock of its person
//!   (what the locked person delivers himself is refused, what another member
//!   hands on is taken) — newest wins, and a NEW status that arrives live and
//!   fresh (under a day) becomes a notice for its author and its voters.
//! * **Requests**: a member is answered with the snapshots for it; a house
//!   node over its line with what this device has for it, a moderating node
//!   without a line the sealed way.
//! * **The node's side**: what a node packet may be taken as, the answer to a
//!   switched-off node (its grant, nothing else), the member list a moderating
//!   node gets (names as the house shows them, every device with the key to
//!   seal to), own records that still wait for their signature.
//!
//! Sending, the node lines, the sealing and the notice's own gates stay web;
//! the key to seal to and the name the house shows are asked of it (`sealKey`,
//! `memberName`), as are card 2's chain and `Date.parse` beyond ISO. The one
//! writer, `applyWishRecord`, is the action of part `wishes`.

use serde_json::Value;

use super::js;
use super::roles::{Run, Stop, S};
use super::store;
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{dot, opt, same, truthy};
use super::wishes::{self, is_node_id, member_id};
use crate::cards::cooking::jsx::Lit;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 13] = [
    "isSpaceWishesMessage", "wishRecipients", "wishAddPlan", "wishRequestPlan", "writtenForOf", "buildWishSnapshots",
    "wishSnapshotsForHouseNode", "wishIncoming", "applyWishRecord", "nodeWishesFrom", "nodeWishesPlan",
    "wishNodeRoster", "wishNodeRosterMessage",
];

/// The writer (the action of part `wishes`).
pub const WRITERS: [&str; 1] = ["applyWishRecord"];

/// `WISH_KINDS`: the order a snapshot is built and applied in.
pub(super) const ORDER: [&str; 12] = ["node", "rules", "lock", "wish", "point", "comment", "ballot", "verdict", "hide", "report", "decision", "lockNote"];
/// `LOCKED_KINDS`: what a running lock stops.
const LOCKED: [&str; 4] = ["wish", "point", "comment", "ballot"];
/// `SNAPSHOT_BUDGET_BYTES`: a piece's size (the server takes 1 MiB per body).
pub const SNAPSHOT_BUDGET: usize = 300_000;
/// `ANSWER_NOTICE_MAX_AGE_MS`.
pub const ANSWER_NOTICE_MAX_AGE_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

fn object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

fn list(v: Option<Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `loadSpaces().find((s) => s.id === spaceId)`.
fn space_of(r: &Run, id: Option<&Jv>) -> S<Option<Jv>> {
    for sp in store::load(r.cx) {
        if same(dot(Some(&sp), "id")?.as_ref(), id) {
            return Ok(Some(sp));
        }
    }
    Ok(None)
}

fn message(op: &str, space: Option<Jv>) -> Lit {
    let mut m = Lit::new();
    m.set("kind", Some(s("space-wishes"))).set("op", Some(s(op))).set("space_id", space);
    m
}

/// `isSpaceWishesMessage(payload)`.
fn is_message(p: Option<&Jv>) -> bool {
    truthy(p) && object(p) && is(p.and_then(|p| p.get("kind")), "space-wishes")
}

/// `recipients(space)`: every member device but this one, the founder included.
fn recipients(space: Option<&Jv>, me: Option<&Jv>) -> S<Vec<Jv>> {
    let mut ids: Vec<Jv> = Vec::new();
    let put = |v: Jv, ids: &mut Vec<Jv>| {
        if !ids.iter().any(|x| x.strict_eq(&v)) {
            ids.push(v);
        }
    };
    for m in list(dot(space, "members")?.filter(|v| !matches!(v, Jv::Null))) {
        let id = dot(Some(&m), "deviceId")?;
        if truthy(id.as_ref()) {
            put(id.unwrap(), &mut ids);
        }
        let devs = opt(dot(Some(&m), "memberDevices")?.as_ref(), "devices")?;
        for d in list(devs) {
            let did = opt(Some(&d), "deviceId")?;
            if truthy(did.as_ref()) {
                put(did.unwrap(), &mut ids);
            }
        }
    }
    let founder = dot(space, "founderId")?;
    if truthy(founder.as_ref()) {
        put(founder.unwrap(), &mut ids);
    }
    let me = me.cloned().unwrap_or_else(|| s(""));
    ids.retain(|x| !x.strict_eq(&me) && !x.strict_eq(&s("aregoland")));
    Ok(ids)
}

/// `writtenForOf(kind, rec)`: the member a record is written in the name of.
pub(super) fn written_for(kind: Option<&Jv>, rec: Option<&Jv>) -> S<Jv> {
    let k = |t: &str| is(kind, t);
    let v = if k("wish") || k("point") || k("comment") {
        dot(rec, "authorId")?
    } else if k("ballot") {
        dot(rec, "voterId")?
    } else if k("report") {
        dot(rec, "reporterId")?
    } else {
        match dot(rec, "byId")? {
            None | Some(Jv::Null) => Some(s("")),
            x => x,
        }
    };
    Ok(v.unwrap_or(Jv::Null))
}

/// `iAmFounder`: this device writes for the house's founder.
fn i_am_founder(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    let founder = dot(space, "founderId")?;
    if !truthy(founder.as_ref()) {
        return Ok(false);
    }
    let mine = member_id(r, space, Some(me.cloned().unwrap_or_else(|| s(""))).as_ref())?;
    Ok(same(mine.as_ref().or(Some(&Jv::Null)), founder.as_ref()))
}

// ── snapshots ───────────────────────────────────────────────────────────────

/// `chunkBySize(items, budget)`: `JSON.stringify(item).length` in UTF-16 units.
fn chunks(items: Vec<Jv>, budget: usize) -> Vec<Vec<Jv>> {
    let mut out = Vec::new();
    let mut cur: Vec<Jv> = Vec::new();
    let mut size = 0usize;
    for item in items {
        let n = item.text().encode_utf16().count();
        if !cur.is_empty() && size + n > budget {
            out.push(std::mem::take(&mut cur));
            size = 0;
        }
        cur.push(item);
        size += n;
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// `buildWishSnapshots(spaceId, forDeviceId, onlySignedBy)`.
pub(super) fn snapshots(r: &mut Run, space_id: Option<&Jv>, for_device: Option<&Jv>, only: Option<&Jv>) -> S<Vec<Jv>> {
    let Some(space) = space_of(r, space_id)? else { return Ok(Vec::new()) };
    let only = only.filter(|v| !matches!(v, Jv::Null));
    let mut out = Vec::new();
    for kind in ORDER {
        let k = s(kind);
        let mut items = Vec::new();
        for rec in wishes::records(r, Some(&k), space_id)? {
            if !truthy(rec.get("writeProof")) {
                continue;
            }
            if !wishes::may_hold(r, Some(&space), Some(&k), Some(&rec), for_device)? {
                continue;
            }
            if let Some(o) = only {
                if !same(dot(rec.get("writeProof"), "signer_id")?.as_ref(), Some(o)) {
                    continue;
                }
            }
            items.push(rec);
        }
        for chunk in chunks(items, SNAPSHOT_BUDGET) {
            let mut recs = Lit::new();
            recs.set(kind, Some(Jv::Arr(chunk)));
            let mut m = message("snapshot", space_id.cloned());
            m.set("records", Some(recs.done())).set("ts", Some(iso_of(r.at)));
            out.push(m.done());
        }
    }
    Ok(out)
}

/// `snapshotsForHouseNode(space, nodeId)`: the founder hands everything the
/// node may hold, a member only what it signed itself.
fn for_house_node(r: &mut Run, space: Option<&Jv>, node: Option<&Jv>, me: Option<&Jv>) -> S<Vec<Jv>> {
    let only = if i_am_founder(r, space, me)? { None } else { Some(me.cloned().unwrap_or_else(|| s(""))) };
    let id = dot(space, "id")?;
    snapshots(r, id.as_ref(), node, only.as_ref())
}

// ── the receive path ────────────────────────────────────────────────────────

/// `applyIncomingSpaceWishes(message, envelope)` up to its sends: the plan.
fn incoming(r: &mut Run, msg: Option<&Jv>, env: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let none = || {
        let mut p = Lit::new();
        p.set("do", Some(s("none")));
        p.done()
    };
    let space_id = match opt(env, "spaceId")? {
        None | Some(Jv::Null) => s(""),
        Some(v) => v,
    };
    let sender = match opt(env, "senderDeviceId")? {
        None | Some(Jv::Null) => s(""),
        Some(v) => v,
    };
    if !truthy(msg) || !space_id.truthy() || !same(dot(msg, "space_id")?.as_ref(), Some(&space_id)) {
        return Ok(none());
    }
    let Some(space) = space_of(r, Some(&space_id))? else { return Ok(none()) };
    let house_node = matches!(dot(env, "houseNode")?, Some(Jv::Bool(true)));
    let member = member_id(r, Some(&space), Some(&sender))?;
    if !truthy(member.as_ref()) && !(house_node && is_node_id(Some(&sender))) {
        return Ok(none());
    }
    let mut p = Lit::new();
    p.set("now", Some(Jv::Num(r.at)));
    match dot(msg, "op")? {
        Some(op) if is(Some(&op), "add") => {
            let kind = dot(msg, "record_kind")?;
            if wishes::kind_of(kind.as_ref()).is_none() {
                return Ok(none());
            }
            p.set("do", Some(s("add"))).set("kind", kind).set("record", dot(msg, "record")?);
        }
        Some(op) if is(Some(&op), "request") => {
            if is_node_id(Some(&sender)) {
                let line = if house_node { for_house_node(r, Some(&space), Some(&sender), me)? } else { Vec::new() };
                let grant = wishes::active_node(r, Some(&space), Some(&sender))?;
                let sealed = if grant.is_some() { snapshots(r, Some(&space_id), Some(&sender), None)? } else { Vec::new() };
                p.set("do", Some(s("nodeRequest")))
                    .set("line", Some(Jv::Arr(line)))
                    .set("grant", Some(grant.unwrap_or(Jv::Null)))
                    .set("sealed", Some(Jv::Arr(sealed)));
            } else if !same(Some(&sender), Some(&me.cloned().unwrap_or_else(|| s("")))) {
                p.set("do", Some(s("memberRequest"))).set("snapshots", Some(Jv::Arr(snapshots(r, Some(&space_id), Some(&sender), None)?)));
            } else {
                return Ok(none());
            }
        }
        Some(op) if is(Some(&op), "snapshot") => {
            let records = dot(msg, "records")?.filter(|v| v.truthy() && object(Some(v)));
            let mut items = Vec::new();
            for kind in ORDER {
                let Some(Jv::Arr(list)) = records.as_ref().and_then(|rs| rs.get(kind)).cloned() else { continue };
                for rec in list {
                    let mut it = Lit::new();
                    it.set("kind", Some(s(kind))).set("record", Some(rec));
                    items.push(it.done());
                }
            }
            p.set("do", Some(s("snapshot"))).set("items", Some(Jv::Arr(items)));
        }
        _ => return Ok(none()),
    }
    Ok(p.done())
}

/// `verifyAnyWishProof(space, kind, rec, now)`: the signer, or `None`.
fn proof_signer(r: &mut Run, space: &Jv, kind: &Jv, rec: &Jv, now: f64) -> S<Option<Jv>> {
    let p = rec.get("writeProof");
    let sid = dot(Some(space), "id")?;
    let mut ex = Lit::new();
    ex.set("spaceId", sid).set("kind", Some(kind.clone())).set("now", Some(Jv::Num(now)));
    let ok = if super::wishes_proof::is_node_proof(p) {
        let signer = dot(p, "signer_id")?;
        let Some(grant) = wishes::active_node(r, Some(space), signer.as_ref())? else { return Ok(None) };
        ex.set("nodeId", grant.get("nodeId").cloned()).set("nodeKeyJwk", grant.get("nodeKeyJwk").cloned());
        super::wishes_proof::verify_node(r, Some(rec), Some(&ex.done()))?
    } else {
        super::wishes_proof::verify_member(r, Some(rec), Some(&ex.done()))?
    };
    Ok(if ok { Some(dot(p, "signer_id")?.unwrap_or(Jv::Null)) } else { None })
}

/// `refusedByLock(space, kind, rec, signer, sender, now)`.
fn refused_by_lock(r: &mut Run, space: &Jv, kind: &Jv, rec: &Jv, signer: &Jv, sender: &Jv, now: f64) -> S<bool> {
    if !LOCKED.iter().any(|k| is(Some(kind), k)) {
        return Ok(false);
    }
    let Some(member) = member_id(r, Some(space), Some(signer))?.filter(|m| m.truthy()) else { return Ok(false) };
    let from = member_id(r, Some(space), Some(sender))?.unwrap_or(Jv::Null);
    if !same(Some(&from), Some(&member)) {
        return Ok(false);
    }
    let sid = dot(Some(space), "id")?;
    if matches!(wishes::active_lock(r, sid.as_ref(), Some(&member), now)?, Jv::Null) {
        return Ok(false);
    }
    for here in wishes::records(r, Some(kind), sid.as_ref())? {
        if same(dot(Some(&here), "id")?.as_ref(), rec.get("id")) {
            return Ok(!same(here.get("updatedAt"), rec.get("updatedAt")));
        }
    }
    Ok(true)
}

/// `noticeAnswer(space, v)`: whom a new status notices — the item's author and its voters.
fn notice(r: &mut Run, space: &Jv, v: &Jv, me: Option<&Jv>) -> S<Jv> {
    let Some(mine) = member_id(r, Some(space), Some(&me.cloned().unwrap_or_else(|| s(""))))?.filter(|m| m.truthy()) else { return Ok(Jv::Null) };
    if same(v.get("byId"), Some(&mine)) {
        return Ok(Jv::Null);
    }
    let sid = dot(Some(space), "id")?;
    let item_kind = v.get("itemKind").cloned();
    let mut item = None;
    for rec in wishes::records(r, item_kind.as_ref(), sid.as_ref())? {
        if same(dot(Some(&rec), "id")?.as_ref(), v.get("itemId")) {
            item = Some(rec);
            break;
        }
    }
    let Some(item) = item else { return Ok(Jv::Null) };
    let mut voted = false;
    for b in wishes::records(r, Some(&s("ballot")), sid.as_ref())? {
        if same(dot(Some(&b), "voterId")?.as_ref(), Some(&mine)) && wishes::ballot_vote(Some(&b), v.get("itemId"))?.truthy() {
            voted = true;
            break;
        }
    }
    if !same(item.get("authorId"), Some(&mine)) && !voted {
        return Ok(Jv::Null);
    }
    let wish_id = if is(item_kind.as_ref(), "point") { item.get("wishId").cloned() } else { item.get("id").cloned() };
    let mut n = Lit::new();
    n.set("wishId", wish_id).set("itemText", item.get("text").cloned()).set("status", v.get("status").cloned());
    Ok(n.done())
}

/// `applyIncomingRecord(space, kind, rec, now, sender, live)`: whether it was
/// taken, and the notice a new live answer gives.
fn apply_record(r: &mut Run, space_id: Option<&Jv>, kind: Option<&Jv>, rec: Option<&Jv>, now: f64, sender: Option<&Jv>, live: bool, me: Option<&Jv>) -> S<Jv> {
    let out = |stored: bool, notice: Jv| {
        let mut o = Lit::new();
        o.set("stored", Some(Jv::Bool(stored))).set("notice", Some(notice));
        o.done()
    };
    let Some(space) = space_of(r, space_id)? else { return Ok(out(false, Jv::Null)) };
    let (Some(kind), Some(rec)) = (kind, rec) else { return Ok(out(false, Jv::Null)) };
    if wishes::well_formed(r, Some(kind), Some(rec))? != Some(true) || !same(rec.get("spaceId"), dot(Some(&space), "id")?.as_ref()) {
        return Ok(out(false, Jv::Null));
    }
    let Some(signer) = proof_signer(r, &space, kind, rec, now)? else { return Ok(out(false, Jv::Null)) };
    if wishes::may_write(r, Some(&space), Some(kind), Some(rec), Some(&signer))? != Some(true) {
        return Ok(out(false, Jv::Null));
    }
    // A private record that reached a device which may not hold it is dropped.
    let me_or_empty = me.cloned().unwrap_or_else(|| s(""));
    if !wishes::may_hold(r, Some(&space), Some(kind), Some(rec), Some(&me_or_empty))? {
        return Ok(out(false, Jv::Null));
    }
    let sender = sender.cloned().unwrap_or_else(|| s(""));
    if refused_by_lock(r, &space, kind, rec, &signer, &sender, now)? {
        return Ok(out(false, Jv::Null));
    }
    let verdict = is(Some(kind), "verdict");
    let mut before = None;
    if verdict {
        for v in wishes::records(r, Some(kind), dot(Some(&space), "id")?.as_ref())? {
            if same(dot(Some(&v), "id")?.as_ref(), rec.get("id")) {
                before = v.get("status").cloned();
                break;
            }
        }
    }
    if !wishes::store(r, Some(kind), Some(rec))? {
        return Ok(out(false, Jv::Null));
    }
    let mut n = Jv::Null;
    if verdict && live && !same(rec.get("status"), before.as_ref()) {
        let at = super::roles::parse_stamp(r, rec.get("updatedAt"))?.unwrap_or(f64::NAN);
        if now - at < ANSWER_NOTICE_MAX_AGE_MS {
            n = notice(r, &space, rec, me)?;
        }
    }
    Ok(out(true, n))
}

// ── the node's side ─────────────────────────────────────────────────────────

/// The frame's own check before anything is opened: a house of this device and a node id.
fn node_from(r: &Run, space_id: Option<&Jv>, node: Option<&Jv>) -> S<bool> {
    if !matches!(space_id, Some(Jv::Str(t)) if !t.is_empty()) || !is_node_id(node) {
        return Ok(false);
    }
    Ok(space_of(r, space_id)?.is_some())
}

/// `takeNodeWishesPayload(space, nodeId, payload)` with `answerSwitchedOffNode`: the plan.
fn node_plan(r: &mut Run, space_id: Option<&Jv>, node: Option<&Jv>, payload: Option<&Jv>, house_node: bool, me: Option<&Jv>) -> S<Jv> {
    let mut p = Lit::new();
    p.set("do", Some(s("none")));
    if !node_from(r, space_id, node)? {
        return Ok(p.done());
    }
    let space = space_of(r, space_id)?.unwrap();
    if wishes::active_node(r, Some(&space), node)?.is_none() && !house_node {
        // A node the founder switched off that still asks: its grant, nothing else.
        let mut g = None;
        for rec in wishes::records(r, Some(&s("node")), space_id)? {
            if same(dot(Some(&rec), "nodeId")?.as_ref(), node) {
                g = Some(rec);
                break;
            }
        }
        let Some(g) = g else { return Ok(p.done()) };
        let founder = dot(Some(&space), "founderId")?;
        if truthy(g.get("moderates")) || !truthy(g.get("writeProof")) || !truthy(founder.as_ref()) || !same(g.get("byId"), founder.as_ref()) {
            return Ok(p.done());
        }
        if !i_am_founder(r, Some(&space), me)? {
            return Ok(p.done());
        }
        if !is_message(payload) || !is(dot(payload, "op")?.as_ref(), "request") || !same(dot(payload, "space_id")?.as_ref(), space_id) {
            return Ok(p.done());
        }
        let mut recs = Lit::new();
        recs.set("node", Some(Jv::Arr(vec![g.clone()])));
        let mut snap = message("snapshot", space_id.cloned());
        snap.set("records", Some(recs.done())).set("ts", Some(iso_of(r.at)));
        p.set("do", Some(s("answerOff"))).set("grant", Some(g)).set("snapshot", Some(snap.done()));
        return Ok(p.done());
    }
    if !is_message(payload) || !same(dot(payload, "space_id")?.as_ref(), space_id) {
        return Ok(p.done());
    }
    p.set("do", Some(s("take")));
    Ok(p.done())
}

/// One rule the web answers with a value (`memberName`): batched, `null`
/// while missing.
fn asked(r: &mut Run, f: &str, args: Vec<Value>) -> Jv {
    match r.ask.rule(f, args) {
        Some(v) => Jv::parse(&v.to_string()).unwrap_or(Jv::Null),
        None => Jv::Null,
    }
}

/// One rule the web answers as JSON text (`sealKey`: a key keeps the member
/// order the web holds it in); `null` while missing or for none.
fn asked_text(r: &mut Run, f: &str, args: Vec<Value>) -> Jv {
    match r.ask.rule(f, args) {
        Some(Value::String(t)) => Jv::parse(&t).unwrap_or(Jv::Null),
        _ => Jv::Null,
    }
}

/// `wishNodeRoster(space)`.
pub(super) fn roster(r: &mut Run, space: Option<&Jv>) -> S<Vec<Jv>> {
    let mut out = Vec::new();
    let founder = dot(space, "founderId")?;
    for m in list(dot(space, "members")?.filter(|v| !matches!(v, Jv::Null))) {
        let id = dot(Some(&m), "deviceId")?;
        if !truthy(id.as_ref()) {
            continue;
        }
        let id = id.unwrap();
        let md = dot(Some(&m), "memberDevices")?;
        let mut devices = Vec::new();
        let device = |d: &Jv, k: Jv| {
            let mut o = Lit::new();
            o.set("device_id", Some(d.clone())).set("key_jwk", Some(k));
            o.done()
        };
        let main = asked_text(r, "sealKey", vec![arg_text(Some(&id)), arg_text(opt(md.as_ref(), "identityPublicKeyJwk")?.as_ref())]);
        if main.truthy() {
            devices.push(device(&id, main));
        }
        for d in list(opt(md.as_ref(), "devices")?) {
            let did = opt(Some(&d), "deviceId")?;
            if !truthy(did.as_ref()) || same(did.as_ref(), Some(&id)) {
                continue;
            }
            let did = did.unwrap();
            let k = asked_text(r, "sealKey", vec![arg_text(Some(&did)), arg_text(dot(Some(&d), "publicKeyJwk")?.as_ref())]);
            if k.truthy() {
                devices.push(device(&did, k));
            }
        }
        let name = asked(r, "memberName", vec![arg_text(Some(&m))]);
        let moderator = wishes::may_moderate(r, space, Some(&id))?;
        let mut o = Lit::new();
        o.set("member_id", Some(id.clone()))
            .set("name", Some(name))
            .set("founder", Some(Jv::Bool(same(Some(&id), founder.as_ref()))))
            .set("moderator", Some(Jv::Bool(moderator)))
            .set("devices", Some(Jv::Arr(devices)));
        out.push(o.done());
    }
    Ok(out)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "isSpaceWishesMessage" => Jv::Bool(is_message(a("payload")?.as_ref())),
        "wishRecipients" => {
            let (space, me) = (a("space")?, a("me")?);
            Jv::Arr(recipients(space.as_ref(), me.as_ref())?)
        }
        "wishAddPlan" => {
            // `sendRecord(space, kind, record)`: the add and the devices that may hold it.
            let (space, kind, rec, me) = (a("space")?, a("kind")?, a("record")?, a("me")?);
            let mut msg = message("add", dot(space.as_ref(), "id")?);
            msg.set("record_kind", kind.clone()).set("record", rec.clone()).set("ts", Some(iso_of(r.at)));
            let mut to = Vec::new();
            for d in recipients(space.as_ref(), me.as_ref())? {
                if wishes::may_hold(r, space.as_ref(), kind.as_ref(), rec.as_ref(), Some(&d))? {
                    to.push(d);
                }
            }
            let mut p = Lit::new();
            p.set("message", Some(msg.done())).set("to", Some(Jv::Arr(to)));
            p.done()
        }
        "wishRequestPlan" => {
            // `requestSpaceWishes(spaceId)`: the request, its devices, whether I am the founder.
            let (sid, me) = (a("spaceId")?, a("me")?);
            let Some(space) = space_of(r, sid.as_ref())? else { return Ok(Some(Jv::Null)) };
            let mut msg = message("request", sid.clone());
            msg.set("ts", Some(iso_of(r.at)));
            let founder = i_am_founder(r, Some(&space), me.as_ref())?;
            let mut p = Lit::new();
            p.set("message", Some(msg.done()))
                .set("to", Some(Jv::Arr(recipients(Some(&space), me.as_ref())?)))
                .set("iAmFounder", Some(Jv::Bool(founder)));
            p.done()
        }
        "writtenForOf" => {
            let (kind, rec) = (a("kind")?, a("rec")?);
            written_for(kind.as_ref(), rec.as_ref())?
        }
        "buildWishSnapshots" => {
            let (sid, to, only) = (a("spaceId")?, a("forDeviceId")?, a("onlySignedBy")?);
            Jv::Arr(snapshots(r, sid.as_ref(), to.as_ref(), only.as_ref())?)
        }
        "wishSnapshotsForHouseNode" => {
            let (space, node, me) = (a("space")?, a("nodeId")?, a("me")?);
            Jv::Arr(for_house_node(r, space.as_ref(), node.as_ref(), me.as_ref())?)
        }
        "wishIncoming" => {
            let (msg, env, me) = (a("message")?, a("envelope")?, a("me")?);
            incoming(r, msg.as_ref(), env.as_ref(), me.as_ref())?
        }
        "applyWishRecord" => {
            let (sid, kind, rec, now, sender, live, me) = (a("spaceId")?, a("kind")?, a("record")?, a("now")?, a("sender")?, a("live")?, a("me")?);
            let now = match now {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            apply_record(r, sid.as_ref(), kind.as_ref(), rec.as_ref(), now, sender.as_ref(), truthy(live.as_ref()), me.as_ref())?
        }
        "nodeWishesFrom" => {
            let (sid, node) = (a("spaceId")?, a("nodeId")?);
            Jv::Bool(node_from(r, sid.as_ref(), node.as_ref())?)
        }
        "nodeWishesPlan" => {
            let (sid, node, payload, house, me) = (a("spaceId")?, a("nodeId")?, a("payload")?, a("houseNode")?, a("me")?);
            node_plan(r, sid.as_ref(), node.as_ref(), payload.as_ref(), matches!(house, Some(Jv::Bool(true))), me.as_ref())?
        }
        "wishNodeRoster" => Jv::Arr(roster(r, a("space")?.as_ref())?),
        "wishNodeRosterMessage" => {
            // `pushWishesToNode`'s first half: only the founder's device, the member list.
            let (space, me) = (a("space")?, a("me")?);
            if !i_am_founder(r, space.as_ref(), me.as_ref())? {
                return Ok(Some(Jv::Null));
            }
            let members = roster(r, space.as_ref())?;
            let mut msg = message("roster", dot(space.as_ref(), "id")?);
            msg.set("founder_id", dot(space.as_ref(), "founderId")?).set("members", Some(Jv::Arr(members))).set("ts", Some(iso_of(r.at)));
            msg.done()
        }
        _ => return Err(Stop::Err(super::unknown("roles", op))),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_hold_the_budget_and_never_split_an_item() {
        let item = |n: usize| Jv::parse(&format!("{{\"t\":\"{}\"}}", "x".repeat(n))).unwrap();
        let parts = chunks(vec![item(10), item(10), item(400_000), item(10)], 100);
        assert_eq!(parts.iter().map(Vec::len).collect::<Vec<_>>(), vec![2, 1, 1]);
        assert!(chunks(Vec::new(), 100).is_empty());
    }

    #[test]
    fn only_a_wishes_kind_is_a_wishes_message() {
        assert!(is_message(Some(&Jv::parse(r#"{"kind":"space-wishes"}"#).unwrap())));
        assert!(!is_message(Some(&Jv::parse(r#"{"kind":"space-sync"}"#).unwrap())));
        assert!(!is_message(Some(&Jv::parse(r#""space-wishes""#).unwrap())));
    }
}
