//! The room rights of a house on this device (`space-room-rights-sync.ts`,
//! 4010d; card 6 6.141 part 3d): per room and member three flags — see,
//! upload, delete — kept in `aregoland_space_room_rights`, each record with the
//! signed grant of the founder or a delegate (898, the canonical form and the
//! check live in [`super::roles`]); the signed withdrawals in
//! `aregoland_space_room_rights_revoked` (no time limit, at most 500 per house —
//! the archived withdrawal is what keeps a revoked member's old, genuinely
//! signed grant out); the last writer wins by the signed stamp.
//!
//! The ops of this part run inside the roles part (its questions and its
//! signing steps). What only card 2 knows is asked of the web: the deletion
//! notes of the pot `space_room_rights` — `resurrection(pot, id, at)` (a
//! check, in batches), `markTombstone(pot, id, at)` and `clearTombstone(pot,
//! id)` (steps, one at a time, in the web code's order), `exportTombstones
//! (pots)`. The network stays on the web: a writing op answers
//! `{ret, changed, send}` — `send` lists the messages to send (`to: "space"`
//! for every member, else the device id), `changed` says whether the change
//! event fires.
//!
//! **Kept as the web did (for a decision, not changed here):** the backfill of
//! a record that already carries a grant (of a former founder, or signed with
//! a retired key) signs anew but never stores it — the web compared the
//! record's grant by object identity against a fresh read, which never holds.
//! Only records without any grant are backfilled.

use super::gate;
use super::js;
use super::roles::{self, nonempty, tpl, Run, Stop, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, same, truthy};
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 10] = [
    "roomRightId", "isRoomRightsMessage", "readRoomRights", "getMemberRoomRights", "mayAssignRoomRights",
    "setMemberRoomRights", "removeMemberRoomRights", "backfillRoomRightsGrants", "buildSnapshots", "applyIncomingRoomRights",
];
/// The ops that keep records: their last round is an action.
pub const WRITERS: [&str; 4] = ["setMemberRoomRights", "removeMemberRoomRights", "backfillRoomRightsGrants", "applyIncomingRoomRights"];

/// The deletion-note pot (370).
const POT: &str = "space_room_rights";
const KIND: &str = "space-room-rights";
/// `MAX_REVOCATIONS_PER_SPACE`.
pub const MAX_REVOCATIONS_PER_SPACE: usize = 500;
/// `MAX_SNAPSHOT_ITEMS`: what one snapshot message may bring.
pub const MAX_SNAPSHOT_ITEMS: usize = 400;
/// `SNAPSHOT_BUDGET_BYTES`: one snapshot message stays below the sync's body bound.
pub const SNAPSHOT_BUDGET_BYTES: usize = 300_000;

/// The two pots as this run sees them (reads see its own writes).
struct Pots {
    records: Option<Vec<Jv>>,
    revocations: Option<Vec<Jv>>,
    records_dirty: bool,
    revocations_dirty: bool,
    changed: bool,
    send: Vec<Jv>,
}

/// `readLocalList(key)`: the list, `[]` for anything else.
fn read_list(r: &Run, key: &crate::doors::LocalKey) -> Vec<Jv> {
    match pjs::read(r.cx, key).filter(|t| !t.is_empty()).and_then(|t| Jv::parse(&t)) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

fn is_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

/// `isStoredRecord(r)`.
fn stored_record(r: &Jv) -> bool {
    r.truthy() && matches!(r, Jv::Obj(_) | Jv::Arr(_)) && ["spaceId", "id", "roomId", "memberDeviceId", "updatedAt"].iter().all(|k| is_str(r.get(k)))
}

/// `isStoredRevocation(g)`.
fn stored_revocation(g: &Jv) -> bool {
    g.truthy() && matches!(g, Jv::Obj(_) | Jv::Arr(_)) && ["space_id", "room_id", "target_device_id", "updated_at"].iter().all(|k| is_str(g.get(k)))
}

impl Pots {
    fn new() -> Pots {
        Pots { records: None, revocations: None, records_dirty: false, revocations_dirty: false, changed: false, send: Vec::new() }
    }

    fn records(&mut self, r: &Run) -> &mut Vec<Jv> {
        if self.records.is_none() {
            self.records = Some(read_list(r, &keys::AREGOLAND_SPACE_ROOM_RIGHTS).into_iter().filter(stored_record).collect());
        }
        self.records.as_mut().unwrap()
    }

    fn revocations(&mut self, r: &Run) -> &mut Vec<Jv> {
        if self.revocations.is_none() {
            self.revocations = Some(read_list(r, &keys::AREGOLAND_SPACE_ROOM_RIGHTS_REVOKED).into_iter().filter(stored_revocation).collect());
        }
        self.revocations.as_mut().unwrap()
    }

    /// The writes of the run, kept only in its last round.
    fn keep(&self, r: &Run) {
        if !r.write || r.ask.needs() {
            return;
        }
        if self.records_dirty {
            pjs::write(r.cx, &keys::AREGOLAND_SPACE_ROOM_RIGHTS, &Jv::Arr(self.records.clone().unwrap_or_default()).text());
        }
        if self.revocations_dirty {
            pjs::write(r.cx, &keys::AREGOLAND_SPACE_ROOM_RIGHTS_REVOKED, &Jv::Arr(self.revocations.clone().unwrap_or_default()).text());
        }
    }
}

/// `ts(updatedAt)`: `Date.parse(v) || 0`, `0` for nothing.
fn ts(r: &mut Run, v: Option<&Jv>) -> S<f64> {
    if !truthy(v) {
        return Ok(0.0);
    }
    Ok(roles::parse_stamp(r, v)?.filter(|n| *n != 0.0).unwrap_or(0.0))
}

/// `roomRightId(roomId, memberDeviceId)`.
fn right_id(room: Option<&Jv>, member: Option<&Jv>) -> U16 {
    let mut out = tpl(room);
    out.push(u16::from(b':'));
    out.extend(tpl(member));
    out
}

fn iso_now(r: &Run) -> Jv {
    super::sync::ask::iso_of(r.at)
}

// ── the withdrawal archive ──────────────────────────────────────────────────

/// `writeRevocations(list)`: newest first, at most 500 per house.
fn write_revocations(r: &mut Run, p: &mut Pots, list: Vec<Jv>) -> S<()> {
    let mut keyed = Vec::with_capacity(list.len());
    for g in list {
        let at = ts(r, g.get("updated_at"))?;
        keyed.push((at, g));
    }
    keyed.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut per: Vec<(U16, usize)> = Vec::new();
    let mut kept = Vec::new();
    for (_, g) in keyed {
        let space = tpl(g.get("space_id"));
        let n = match per.iter_mut().find(|(s, _)| *s == space) {
            Some(e) => {
                e.1 += 1;
                e.1
            }
            None => {
                per.push((space, 1));
                1
            }
        };
        if n <= MAX_REVOCATIONS_PER_SPACE {
            kept.push(g);
        }
    }
    *p.revocations(r) = kept;
    p.revocations_dirty = true;
    Ok(())
}

fn revocation_id(g: &Jv) -> U16 {
    right_id(g.get("room_id"), g.get("target_device_id"))
}

/// `revokedAtMs(id)`: the newest archived withdrawal of this record, or 0.
fn revoked_at(r: &mut Run, p: &mut Pots, id: &[u16]) -> S<f64> {
    let list = p.revocations(r).clone();
    let mut at: f64 = 0.0;
    for g in &list {
        if revocation_id(g) != id {
            continue;
        }
        at = at.max(ts(r, g.get("updated_at"))?);
    }
    Ok(at)
}

/// `storeRevocation(grant)`: per record only the newest.
fn store_revocation(r: &mut Run, p: &mut Pots, grant: &Jv) -> S<()> {
    let id = revocation_id(grant);
    let at = ts(r, grant.get("updated_at"))?;
    let list = p.revocations(r).clone();
    let mut rest = Vec::new();
    for g in list {
        if revocation_id(&g) != id || ts(r, g.get("updated_at"))? > at {
            rest.push(g);
        }
    }
    if rest.iter().any(|g| revocation_id(g) == id) {
        return write_revocations(r, p, rest);
    }
    rest.push(grant.clone());
    write_revocations(r, p, rest)
}

/// `dropStaleRevocations(id, upToMs)`.
fn drop_stale(r: &mut Run, p: &mut Pots, id: &[u16], up_to: f64) -> S<()> {
    let all = p.revocations(r).clone();
    let mut kept = Vec::new();
    for g in &all {
        if revocation_id(g) != id || ts(r, g.get("updated_at"))? > up_to {
            kept.push(g.clone());
        }
    }
    if kept.len() != all.len() {
        write_revocations(r, p, kept)?;
    }
    Ok(())
}

// ── the records ─────────────────────────────────────────────────────────────

fn resurrection(r: &mut Run, id: &[u16], at: f64) -> bool {
    r.check("resurrection", vec![arg_text(Some(&js::s(POT))), arg_text(Some(&Jv::Str(id.to_vec()))), arg_text(Some(&Jv::Num(at)))])
}

/// `internalSaveRecord(record)`: last writer wins, never past a note or a withdrawal.
fn save_record(r: &mut Run, p: &mut Pots, rec: Jv) -> S<bool> {
    let id = rec.get("id").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default();
    let at = ts(r, rec.get("updatedAt"))?;
    // A note check is pure: asked in a batch (a missing answer reads „none"); the
    // run stops only at the next step that changes something, so a snapshot of
    // many records costs a few rounds, not one per record.
    if resurrection(r, &id, at) {
        return Ok(false);
    }
    if revoked_at(r, p, &id)? >= at {
        return Ok(false);
    }
    let all = p.records(r).clone();
    let mut all = all;
    match all.iter().position(|x| x.get("id").and_then(Jv::as_str) == Some(id.as_slice())) {
        Some(i) => {
            if ts(r, all[i].get("updatedAt"))? >= at {
                return Ok(false);
            }
            all[i] = rec;
        }
        None => all.push(rec),
    }
    r.step("clearTombstone", vec![arg_text(Some(&js::s(POT))), arg_text(Some(&Jv::Str(id.clone())))])?;
    drop_stale(r, p, &id, at)?;
    *p.records(r) = all;
    p.records_dirty = true;
    p.changed = true;
    Ok(true)
}

/// `internalRemoveRecord(id, deletedAtMs)`.
fn remove_record(r: &mut Run, p: &mut Pots, id: &[u16], at: f64) -> S<bool> {
    r.step("markTombstone", vec![arg_text(Some(&js::s(POT))), arg_text(Some(&Jv::Str(id.to_vec()))), arg_text(Some(&Jv::Num(at)))])?;
    let all = p.records(r).clone();
    let kept: Vec<Jv> = all.iter().filter(|x| x.get("id").and_then(Jv::as_str) != Some(id)).cloned().collect();
    if kept.len() == all.len() {
        return Ok(false);
    }
    *p.records(r) = kept;
    p.records_dirty = true;
    p.changed = true;
    Ok(true)
}

/// `readRoomRights(spaceId)`.
fn read_rights(r: &Run, p: &mut Pots, space: Option<&Jv>) -> Vec<Jv> {
    p.records(r).iter().filter(|x| same(x.get("spaceId"), space)).cloned().collect()
}

/// `getMemberRoomRights(spaceId, roomId, memberDeviceId)`: current members only.
/// `getMemberRoomRights(spaceId, roomId, memberDeviceId)` read fresh, for the
/// house cloud's gates (`room_cloud.rs`, 4015a).
pub(super) fn member_rights_of(r: &Run, space: Option<&Jv>, room: Option<&Jv>, member: Option<&Jv>) -> Jv {
    member_rights(r, &mut Pots::new(), space, room, member)
}

fn member_rights(r: &Run, p: &mut Pots, space: Option<&Jv>, room: Option<&Jv>, member: Option<&Jv>) -> Jv {
    if !gate::is_member(r.cx, space, member) {
        return Jv::Null;
    }
    let id = right_id(room, member);
    p.records(r).iter().find(|x| x.get("id").and_then(Jv::as_str) == Some(id.as_slice()) && same(x.get("spaceId"), space)).cloned().unwrap_or(Jv::Null)
}

// ── authority ───────────────────────────────────────────────────────────────

struct Authority {
    founder: Jv,
    delegations: Vec<Jv>,
    raw: Option<Jv>,
}

/// `spaceAuthority(spaceId)`: the trusted founder and the house's delegations.
fn authority(r: &Run, space: Option<&Jv>) -> Option<Authority> {
    let house = super::store::load(r.cx).into_iter().find(|s| same(s.get("id"), space))?;
    let founder = house.get("founderId").filter(|f| f.truthy()).cloned()?;
    let raw = house.get("roleDelegations").cloned();
    let delegations = match &raw {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    Some(Authority { founder, delegations, raw })
}

/// `hausIdentity(spaceId)?.deviceId ?? ""`.
fn me(r: &mut Run, space: Option<&Jv>) -> S<Jv> {
    let s = r.step_text("signer", vec![arg_text(space)])?;
    Ok(s.get("deviceId").cloned().unwrap_or_else(|| js::s("")))
}

/// The signer for room rights: `{allowed, delegation}`.
fn signer(r: &mut Run, space: Option<&Jv>, auth: &Authority, me: &Jv) -> S<(bool, Option<Jv>)> {
    roles::signer_with(r, space, Some(&auth.founder), auth.raw.as_ref(), Some(me), r.at, roles::CAP_ASSIGN_ROOM_RIGHTS)
}

fn flags(v: Option<&Jv>) -> S<Jv> {
    let mut o = Jv::obj();
    for (k, src) in [("canSee", "canSee"), ("canUpload", "canUpload"), ("canDelete", "canDelete")] {
        o.set(k, Jv::Bool(truthy(dot(v, src)?.as_ref())));
    }
    Ok(Jv::Obj(o))
}

/// `createRoomRightsGrant({...})` through the roles part.
fn grant_for(r: &mut Run, space: &Jv, room: &Jv, target: &Jv, rights: Jv, revoked: bool, stamp: Jv, founder: &Jv, del: Option<Jv>, touch: bool) -> S<Jv> {
    let mut a = Jv::obj();
    a.set("spaceId", space.clone());
    a.set("roomId", room.clone());
    a.set("targetDeviceId", target.clone());
    a.set("rights", rights);
    if revoked {
        a.set("revoked", Jv::Bool(true));
    }
    a.set("updatedAt", stamp);
    a.set("founderId", founder.clone());
    a.set("delegation", del.unwrap_or(Jv::Null));
    a.set("allowTouch", Jv::Bool(touch));
    roles::create_room_grant(r, Some(&Jv::Obj(a)))
}

fn message(space: &Jv, op: &str, at: Jv, extra: Vec<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    o.set("kind", js::s(KIND));
    o.set("op", js::s(op));
    o.set("space_id", space.clone());
    for (k, v) in extra {
        o.set(k, v);
    }
    o.set("ts", at);
    Jv::Obj(o)
}

fn send(p: &mut Pots, to: Jv, change: bool, msg: Jv) {
    let mut o = Jv::obj();
    o.set("to", to);
    o.set("change", Jv::Bool(change));
    o.set("message", msg);
    p.send.push(Jv::Obj(o));
}

/// `setMemberRoomRights(spaceId, roomId, memberDeviceId, rights)`.
fn set_rights(r: &mut Run, p: &mut Pots, space: Option<&Jv>, room: Option<&Jv>, member: Option<&Jv>, rights: Option<&Jv>) -> S<Jv> {
    let auth = authority(r, space);
    let me = me(r, space)?;
    let Some(auth) = auth.filter(|_| me.truthy()) else { return Ok(Jv::Null) };
    let (allowed, del) = signer(r, space, &auth, &me)?;
    if !allowed {
        return Ok(Jv::Null);
    }
    let stamp = iso_now(r);
    let (space, room, member) = (space.cloned().unwrap_or(Jv::Null), room.cloned().unwrap_or(Jv::Null), member.cloned().unwrap_or(Jv::Null));
    let grant = grant_for(r, &space, &room, &member, rights.cloned().unwrap_or(Jv::Null), false, stamp.clone(), &auth.founder, del, true)?;
    if !grant.truthy() {
        return Ok(Jv::Null);
    }
    let f = flags(rights)?;
    let mut rec = Jv::obj();
    rec.set("spaceId", space.clone());
    rec.set("id", Jv::Str(right_id(Some(&room), Some(&member))));
    rec.set("updatedAt", stamp);
    rec.set("roomId", room.clone());
    rec.set("memberDeviceId", member.clone());
    for k in ["canSee", "canUpload", "canDelete"] {
        rec.set(k, f.get(k).cloned().unwrap_or(Jv::Bool(false)));
    }
    rec.set("grant", grant);
    let rec = Jv::Obj(rec);
    let is_new = matches!(member_rights(r, p, Some(&space), Some(&room), Some(&member)), Jv::Null);
    save_record(r, p, rec.clone())?;
    let msg = message(&space, if is_new { "add" } else { "update" }, iso_now(r), vec![("record", rec.clone())]);
    send(p, js::s("space"), true, msg);
    Ok(rec)
}

/// `removeMemberRoomRights(spaceId, roomId, memberDeviceId)`.
fn remove_rights(r: &mut Run, p: &mut Pots, space: Option<&Jv>, room: Option<&Jv>, member: Option<&Jv>) -> S<Jv> {
    let auth = authority(r, space);
    let me = me(r, space)?;
    let Some(auth) = auth.filter(|_| me.truthy()) else { return Ok(Jv::Bool(false)) };
    let (allowed, del) = signer(r, space, &auth, &me)?;
    if !allowed {
        return Ok(Jv::Bool(false));
    }
    let stamp = iso_now(r);
    let (space, room, member) = (space.cloned().unwrap_or(Jv::Null), room.cloned().unwrap_or(Jv::Null), member.cloned().unwrap_or(Jv::Null));
    let none = Jv::parse(r#"{"canSee":false,"canUpload":false,"canDelete":false}"#).unwrap();
    let grant = grant_for(r, &space, &room, &member, none, true, stamp.clone(), &auth.founder, del, true)?;
    if !grant.truthy() {
        return Ok(Jv::Bool(false));
    }
    let id = right_id(Some(&room), Some(&member));
    let at = match ts(r, Some(&stamp))? {
        0.0 => r.at,
        n => n,
    };
    store_revocation(r, p, &grant)?;
    remove_record(r, p, &id, at)?;
    p.changed = true;
    let msg = message(&space, "remove", iso_now(r), vec![("record_id", Jv::Str(id)), ("revocation", grant)]);
    send(p, js::s("space"), true, msg);
    Ok(Jv::Bool(true))
}

/// `backfillRoomRightsGrants(spaceId)`: the founder signs records without a grant anew.
fn backfill(r: &mut Run, p: &mut Pots, space: Option<&Jv>) -> S<Jv> {
    let auth = authority(r, space);
    let me = me(r, space)?;
    let Some(auth) = auth.filter(|a| me.truthy() && me.strict_eq(&a.founder)) else { return Ok(Jv::Num(0.0)) };
    let all0 = read_rights(r, p, space);
    let mut pending = Vec::new();
    for rec in all0 {
        let g = rec.get("grant").filter(|g| g.truthy()).cloned();
        let take = match &g {
            None => true,
            Some(g) => !same(g.get("founder_id"), Some(&auth.founder)) || r.retired(g),
        };
        if take {
            pending.push(rec);
        }
    }
    if pending.is_empty() {
        return Ok(Jv::Num(0.0));
    }
    let mut done = 0.0;
    for rec in pending {
        let g = |k: &str| rec.get(k).cloned().unwrap_or(Jv::Null);
        let rights = flags(Some(&rec))?;
        let grant = grant_for(r, &space.cloned().unwrap_or(Jv::Null), &g("roomId"), &g("memberDeviceId"), rights, false, g("updatedAt"), &auth.founder, None, false)?;
        if !grant.truthy() {
            break;
        }
        // The web compared the stored grant by identity against a fresh read: only a record without one passes.
        if rec.get("grant").is_some() {
            continue;
        }
        let list = p.records(r).clone();
        let Some(i) = list.iter().position(|x| same(x.get("id"), rec.get("id")) && same(x.get("spaceId"), space)) else { continue };
        if list[i].get("grant").is_some() || !same(list[i].get("updatedAt"), rec.get("updatedAt")) {
            continue;
        }
        let mut list = list;
        let mut o = list[i].spread();
        o.set("grant", grant);
        list[i] = Jv::Obj(o);
        *p.records(r) = list;
        p.records_dirty = true;
        done += 1.0;
    }
    if done > 0.0 {
        p.changed = true;
    }
    Ok(Jv::Num(done))
}

/// `chunkBySize(items, budget)`: by the length of each item's JSON text.
fn chunks(items: Vec<Jv>, budget: usize) -> Vec<Vec<Jv>> {
    let mut out = Vec::new();
    let mut cur: Vec<Jv> = Vec::new();
    let mut size = 0;
    for item in items {
        let s = item.text().encode_utf16().count();
        if !cur.is_empty() && size + s > budget {
            out.push(std::mem::take(&mut cur));
            size = 0;
        }
        cur.push(item);
        size += s;
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// `buildSnapshots(spaceId)`: the withdrawals first, then the records; the
/// unsigned notes ride on the first message (only older devices read them).
fn snapshots(r: &mut Run, p: &mut Pots, space: Option<&Jv>) -> S<Vec<Jv>> {
    let space_v = space.cloned().unwrap_or(Jv::Null);
    let revs: Vec<Jv> = p.revocations(r).iter().filter(|g| same(g.get("space_id"), space)).cloned().collect();
    let empty = || Jv::Obj(Jv::obj());
    let mut out = Vec::new();
    for chunk in chunks(revs, SNAPSHOT_BUDGET_BYTES) {
        out.push(message(&space_v, "snapshot", iso_now(r), vec![("records", Jv::Arr(vec![])), ("tombstones", empty()), ("revocations", Jv::Arr(chunk))]));
    }
    for chunk in chunks(read_rights(r, p, space), SNAPSHOT_BUDGET_BYTES) {
        out.push(message(&space_v, "snapshot", iso_now(r), vec![("records", Jv::Arr(chunk)), ("tombstones", empty()), ("revocations", Jv::Arr(vec![]))]));
    }
    if out.is_empty() {
        out.push(message(&space_v, "snapshot", iso_now(r), vec![("records", Jv::Arr(vec![])), ("tombstones", empty()), ("revocations", Jv::Arr(vec![]))]));
    }
    let notes = r.step("exportTombstones", vec![arg_text(Some(&Jv::Arr(vec![js::s(POT)])))])?;
    if let Jv::Obj(o) = &mut out[0] {
        o.set("tombstones", notes);
    }
    Ok(out)
}

// ── what comes in ───────────────────────────────────────────────────────────

/// `verifyIncomingRecord(rec, spaceId, auth, now)`: only a record whose grant
/// binds exactly it; the sanitized copy.
fn verify_record(r: &mut Run, rec: Option<&Jv>, space: &Jv, auth: &Authority) -> S<Option<Jv>> {
    let Some(rec) = rec.filter(|x| x.truthy() && matches!(x, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(None) };
    let g = |k: &str| rec.get(k).cloned();
    if !same(g("spaceId").as_ref(), Some(space)) {
        return Ok(None);
    }
    let (Some(room), Some(member)) = (nonempty(g("roomId").as_ref()), nonempty(g("memberDeviceId").as_ref())) else { return Ok(None) };
    let id = right_id(Some(&Jv::Str(room.clone())), Some(&Jv::Str(member.clone())));
    if g("id").as_ref().and_then(Jv::as_str) != Some(id.as_slice()) {
        return Ok(None);
    }
    if !is_str(g("updatedAt").as_ref()) || ts(r, g("updatedAt").as_ref())? == 0.0 {
        return Ok(None);
    }
    let Some(grant) = g("grant").filter(|x| x.truthy()) else { return Ok(None) };
    for (a, b) in [("can_see", "canSee"), ("can_upload", "canUpload"), ("can_delete", "canDelete")] {
        if truthy(dot(Some(&grant), a)?.as_ref()) != truthy(g(b).as_ref()) {
            return Ok(None);
        }
    }
    if r.retired(&grant) {
        return Ok(None);
    }
    let mut ex = Jv::obj();
    ex.set("spaceId", space.clone());
    ex.set("founderId", auth.founder.clone());
    ex.set("roomId", Jv::Str(room));
    ex.set("targetDeviceId", Jv::Str(member));
    ex.set("updatedAt", g("updatedAt").unwrap());
    ex.set("revoked", Jv::Bool(false));
    ex.set("knownDelegations", Jv::Arr(auth.delegations.clone()));
    ex.set("now", Jv::Num(r.at));
    if !roles::verify_room_grant(r, Some(&grant), Some(&Jv::Obj(ex)))? {
        return Ok(None);
    }
    let mut o = Jv::obj();
    for k in ["spaceId", "id", "updatedAt", "roomId", "memberDeviceId"] {
        if let Some(v) = g(k) {
            o.set(k, v);
        }
    }
    for k in ["canSee", "canUpload", "canDelete"] {
        o.set(k, Jv::Bool(truthy(g(k).as_ref())));
    }
    o.set("grant", grant);
    Ok(Some(Jv::Obj(o)))
}

/// `applyVerifiedRevocation(grant, spaceId, auth, now)`.
fn apply_revocation(r: &mut Run, p: &mut Pots, grant: Option<&Jv>, space: &Jv, auth: &Authority) -> S<bool> {
    let Some(grant) = grant.filter(|x| x.truthy() && matches!(x, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(false) };
    let mut ex = Jv::obj();
    ex.set("spaceId", space.clone());
    ex.set("founderId", auth.founder.clone());
    ex.set("revoked", Jv::Bool(true));
    ex.set("knownDelegations", Jv::Arr(auth.delegations.clone()));
    ex.set("now", Jv::Num(r.at));
    if !roles::verify_room_grant(r, Some(grant), Some(&Jv::Obj(ex)))? {
        return Ok(false);
    }
    let id = revocation_id(grant);
    let at = match ts(r, grant.get("updated_at"))? {
        0.0 => r.at,
        n => n,
    };
    let local = p.records(r).iter().find(|x| x.get("id").and_then(Jv::as_str) == Some(id.as_slice())).cloned();
    if let Some(l) = local {
        if ts(r, l.get("updatedAt"))? > at {
            return Ok(true);
        }
    }
    store_revocation(r, p, grant)?;
    remove_record(r, p, &id, at)?;
    Ok(true)
}

/// `applyIncomingRoomRights(message, envelope)`.
fn apply_incoming(r: &mut Run, p: &mut Pots, msg: Option<&Jv>, env: Option<&Jv>) -> S<()> {
    let Some(msg) = msg.filter(|m| m.truthy()) else { return Ok(()) };
    if !truthy(dot(Some(msg), "space_id")?.as_ref()) {
        return Ok(());
    }
    let space = js::or(js::opt(env, "spaceId").as_ref(), js::s(""));
    let sender = match js::opt(env, "senderDeviceId") {
        None | Some(Jv::Null) => js::s(""),
        Some(Jv::Str(s)) => Jv::Str(crate::jsv::text::trim(&s).to_vec()),
        Some(_) => return Err(Stop::Err(pjs::type_err())),
    };
    if !space.truthy() || !same(dot(Some(msg), "space_id")?.as_ref(), Some(&space)) {
        return Ok(());
    }
    if !gate::is_member(r.cx, Some(&space), Some(&sender)) {
        return Ok(());
    }
    let auth = authority(r, Some(&space));
    let op = dot(Some(msg), "op")?;
    let op = op.as_ref().and_then(Jv::as_str).map(crate::jsv::jv::lossy).unwrap_or_default();
    match op.as_str() {
        "add" | "update" => {
            let Some(auth) = auth else { return Ok(()) };
            if let Some(rec) = verify_record(r, dot(Some(msg), "record")?.as_ref(), &space, &auth)? {
                save_record(r, p, rec)?;
            }
        }
        "remove" => {
            let Some(auth) = auth else { return Ok(()) };
            apply_revocation(r, p, dot(Some(msg), "revocation")?.as_ref(), &space, &auth)?;
        }
        "request" => {
            let me = me(r, Some(&space))?;
            if !sender.strict_eq(&me) {
                match backfill(r, p, Some(&space)) {
                    Err(Stop::Wait) => return Err(Stop::Wait),
                    _ => {}
                }
                for snap in snapshots(r, p, Some(&space))? {
                    send(p, sender.clone(), false, snap);
                }
            }
        }
        "snapshot" => {
            let Some(auth) = auth else { return Ok(()) };
            let take = |v: Option<Jv>| match v {
                Some(Jv::Arr(a)) => a.into_iter().take(MAX_SNAPSHOT_ITEMS).collect::<Vec<_>>(),
                _ => Vec::new(),
            };
            let revs = take(dot(Some(msg), "revocations")?);
            let recs = take(dot(Some(msg), "records")?);
            for g in revs {
                apply_revocation(r, p, Some(&g), &space, &auth)?;
            }
            for raw in recs {
                if let Some(rec) = verify_record(r, Some(&raw), &space, &auth)? {
                    save_record(r, p, rec)?;
                }
            }
            // `pruneTombstoned()`: what a note covers leaves.
            let all = p.records(r).clone();
            let mut keep = Vec::new();
            for x in &all {
                let id = x.get("id").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default();
                let at = ts(r, x.get("updatedAt"))?;
                if !resurrection(r, &id, at) {
                    keep.push(x.clone());
                }
            }
            if r.ask.needs() {
                return Err(Stop::Wait);
            }
            if keep.len() != all.len() {
                *p.records(r) = keep;
                p.records_dirty = true;
                p.changed = true;
            }
        }
        _ => {}
    }
    Ok(())
}

/// `{ret, changed, send}` of a writing op.
fn written(p: &Pots, ret: Option<Jv>) -> Jv {
    let mut o = Jv::obj();
    if let Some(v) = ret {
        o.set("ret", v);
    }
    o.set("changed", Jv::Bool(p.changed));
    o.set("send", Jv::Arr(p.send.clone()));
    Jv::Obj(o)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let mut p = Pots::new();
    let out = match op {
        "roomRightId" => {
            let (room, member) = (a("roomId")?, a("memberDeviceId")?);
            Jv::Str(right_id(room.as_ref(), member.as_ref()))
        }
        "isRoomRightsMessage" => {
            let v = a("payload")?;
            Jv::Bool(v.as_ref().is_some_and(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_)) && v.get("kind").is_some_and(|k| k.is_str(KIND))))
        }
        "readRoomRights" => {
            let space = a("spaceId")?;
            Jv::Arr(read_rights(r, &mut p, space.as_ref()))
        }
        "getMemberRoomRights" => {
            let (s, room, mem) = (a("spaceId")?, a("roomId")?, a("memberDeviceId")?);
            member_rights(r, &mut p, s.as_ref(), room.as_ref(), mem.as_ref())
        }
        "mayAssignRoomRights" => {
            let space = a("spaceId")?;
            let auth = authority(r, space.as_ref());
            let me = me(r, space.as_ref())?;
            match auth.filter(|_| me.truthy()) {
                None => Jv::Bool(false),
                Some(auth) => Jv::Bool(signer(r, space.as_ref(), &auth, &me)?.0),
            }
        }
        "buildSnapshots" => {
            let space = a("spaceId")?;
            Jv::Arr(snapshots(r, &mut p, space.as_ref())?)
        }
        "setMemberRoomRights" => {
            let (s, room, mem, rights) = (a("spaceId")?, a("roomId")?, a("memberDeviceId")?, a("rights")?);
            let ret = set_rights(r, &mut p, s.as_ref(), room.as_ref(), mem.as_ref(), rights.as_ref())?;
            p.keep(r);
            written(&p, Some(ret))
        }
        "removeMemberRoomRights" => {
            let (s, room, mem) = (a("spaceId")?, a("roomId")?, a("memberDeviceId")?);
            let ret = remove_rights(r, &mut p, s.as_ref(), room.as_ref(), mem.as_ref())?;
            p.keep(r);
            written(&p, Some(ret))
        }
        "backfillRoomRightsGrants" => {
            let s = a("spaceId")?;
            let ret = backfill(r, &mut p, s.as_ref())?;
            p.keep(r);
            written(&p, Some(ret))
        }
        "applyIncomingRoomRights" => {
            let (msg, env) = (a("message")?, a("envelope")?);
            apply_incoming(r, &mut p, msg.as_ref(), env.as_ref())?;
            p.keep(r);
            written(&p, None)
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    Ok(Some(out))
}
