//! House cloud, slice a (card 6 6.141 part 8a, 4015a): the room-cloud gate of
//! a house — the decisions of `space-room-cloud.ts` and `house-cloud-rights.ts`.
//!
//! * **Which room a folder belongs to** (524bx, 1051b): the first folder on the
//!   parent chain that a room names as its `cloudFolderId`. The chain may not
//!   resolve — a folder this device does not have, or a cycle — and then the
//!   answer says so (`known: false`) instead of „no room": an entry in an
//!   unknown folder must not pass as room-less.
//! * **The bridge's gate** (524bx, 2949r): before the key-holding bridge sees,
//!   uploads or deletes a file for a member — no requester or myself (`self`),
//!   not a current member (`not-member`), a bridge (`bridge`), a chain that
//!   does not resolve (`unknown-folder`, except the house's attachment
//!   storage), room-less (`no-room`, a guest only reads there), else the
//!   member's tick for that room (`granted` / `denied`). The same for a room
//!   instead of a folder (a download entry hangs on a room).
//! * **The room of an index record**: a version, tag or delete request through
//!   its file, a file through its folder, a download names its room itself,
//!   the house-wide settings belong to no room.
//! * **May this signer delete / write an incoming index record** (944b, 1051b,
//!   1534, 2949r, 3005c): the founder; a delegate whose delegation with the
//!   room-rights power held at the record's moment AND holds now (S17: a stamp
//!   the sender writes himself cannot carry an old window into today); a
//!   bridge; else only a member, never the settings, a delete request only his
//!   own while it is still open in the STORED state, the room's tick, the
//!   room-less role grid (a guest writes nothing, a writer touches only his own
//!   entries and their trash). A download record must be well-built before any
//!   person counts (open ↔ no key, bound ↔ a key, a public one is open and
//!   carries the house's seal on exactly this entry), and only the founder
//!   writes the public switch. A room's tick „löschen" alone lets a member set
//!   and take back a file's deletion mark, nothing else in its record (7106).
//! * **A guest only reads** (7106e): a room's ticks „hochladen" and „löschen"
//!   and the founder's delegation count only for a member with a role; what is
//!   stored for a guest takes effect once the guest gets one.
//! * **Setting a room's folder** (2949r, 3248b): the house record after the
//!   change, stamped, with the role this device writes the version under and
//!   to whom the house goes.
//! * **The house cloud's rights from a role** (3260, 3248g).
//!
//! A right belongs to the person, not to one device (7102e): every device the
//! roster names for a member, with that member's account signature, counts as
//! the founder, the delegate, the bridge or the holder of a room's tick that
//! the member is. The same reading decides the offer and the acceptance.
//!
//! The house, its members, the room rights and the delegations are this card's
//! own and read here. The cloud index and the bridges are card 10's (the cards
//! module), so they are asked of the web the way the house sync asks
//! ([`super::sync::ask`]): `record(kind, id)` (`readSpaceRecord`, JSON text or
//! `null`), `folders(spaceId)` (`readSpaceRecords('folder', spaceId)`, JSON
//! text) and `bridges(spaceId)` (`listBridgeDeviceIds`). This device's id in
//! the house (`hausIdentity`) is handed in as `me`.

use super::js;
use super::roles::{self, Run, Stop, S, CAP_ASSIGN_ROOM_RIGHTS};
use super::sync::ask::arg_text;
use super::sync::members::{dot, elements, has_device, iterate, opt, role_list, same, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::{self as pjs, type_err};
use crate::jsv::canon::MARKED_ON;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use serde_json::Value;

pub const OPS: [&str; 12] = [
    "resolveRoomForFolderStrict", "resolveRoomForFolder", "evaluateRoomCloudAccess", "evaluateRoomAccess", "resolveRoomForIndexRecord",
    "mayDeviceDeleteIndexRecord", "mayDeviceWriteIndexRecord", "houseCloudRights", "roomCloudFolderPlan",
    "mayDecideDeleteRequests", "deleteRequestReaders", "markFileDeleted",
];

/// The kinds of the cloud index (card 10.7).
pub const KINDS: [&str; 7] = ["folder", "file", "fileVersion", "fileTag", "fileDeleteRequest", "download", "settings"];

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

/// `{known, roomId}`.
#[derive(Clone)]
struct Area {
    known: bool,
    room: Jv,
}

impl Area {
    fn unknown() -> Area {
        Area { known: false, room: Jv::Null }
    }

    fn none() -> Area {
        Area { known: true, room: Jv::Null }
    }

    fn jv(&self) -> Jv {
        let mut o = Lit::new();
        o.set("known", Some(Jv::Bool(self.known))).set("roomId", Some(self.room.clone()));
        o.done()
    }
}

// ── what the web answers ────────────────────────────────────────────────────

/// `readSpaceRecord(kind, id)`: `None` = none (or not answered yet).
fn record(r: &mut Run, kind: &str, id: Option<&Jv>) -> Option<Jv> {
    match r.ask.rule("record", vec![Value::String(s(kind).text()), arg_text(id)]) {
        Some(Value::String(t)) => Jv::parse(&t).filter(|v| !matches!(v, Jv::Null)),
        _ => None,
    }
}

/// `readSpaceRecords('folder', spaceId)`.
fn folders(r: &mut Run, space: Option<&Jv>) -> Vec<Jv> {
    match r.ask.rule("folders", vec![arg_text(space)]) {
        Some(Value::String(t)) => match Jv::parse(&t) {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

/// `listBridgeDeviceIds(spaceId)` names this device or another one of the same person (7102e).
pub(super) fn is_bridge(r: &mut Run, space: Option<&Jv>, device: &Jv) -> S<bool> {
    let Some(Value::Array(ids)) = r.ask.rule("bridges", vec![arg_text(space)]) else { return Ok(false) };
    let devices = match house(r, space) {
        Some(h) => person(&h, device)?,
        None => vec![device.clone()],
    };
    Ok(ids.iter().any(|d| matches!(d, Value::String(a) if devices.contains(&s(a)))))
}

// ── the house ───────────────────────────────────────────────────────────────

/// `loadSpaces().find((s) => s.id === spaceId)`.
fn house(r: &Run, space: Option<&Jv>) -> Option<Jv> {
    super::store::load(r.cx).into_iter().find(|h| same(h.get("id"), space))
}

/// `(space.rooms ?? [])` for a list method.
fn rooms(space: &Jv) -> S<Vec<Jv>> {
    match dot(Some(space), "rooms")? {
        None | Some(Jv::Null) => Ok(Vec::new()),
        other => Ok(elements(other.as_ref())?.clone()),
    }
}

/// `(space.members ?? [])` for a list method.
fn members(space: &Jv) -> S<Vec<Jv>> {
    match dot(Some(space), "members")? {
        None | Some(Jv::Null) => Ok(Vec::new()),
        other => Ok(elements(other.as_ref())?.clone()),
    }
}

/// `(space.members ?? []).find((m) => memberHasDevice(m, device))`.
fn member_of(space: &Jv, device: Option<&Jv>) -> S<Option<Jv>> {
    for m in members(space)? {
        if has_device(&m, device)? {
            return Ok(Some(m));
        }
    }
    Ok(None)
}

/// Every device of the person this one belongs to, itself first (7102e): a
/// right in a house belongs to the person. The others come from the roster's
/// `memberDevices`, which a device keeps only with the member's account
/// signature over it; a device in no roster entry stands alone.
fn person(space: &Jv, device: &Jv) -> S<Vec<Jv>> {
    let mut out = vec![device.clone()];
    let Some(m) = member_of(space, Some(device))? else { return Ok(out) };
    let mut add = |d: Option<Jv>| {
        if let Some(d) = d.filter(|d| d.truthy() && !out.contains(d)) {
            out.push(d);
        }
    };
    add(dot(Some(&m), "deviceId")?);
    if let Some(list @ Jv::Arr(_)) = opt(dot(Some(&m), "memberDevices")?.as_ref(), "devices")? {
        for d in elements(Some(&list))? {
            add(opt(Some(d), "deviceId")?);
        }
    }
    Ok(out)
}

/// Is this one of the founder's devices? Card 2's rule.
fn founders(space: &Jv, device: &Jv) -> S<bool> {
    Ok(crate::cards::account::founder::is_sender(Some(space), Some(device))?)
}

/// The room ticks of a device: its own record, else its person's — they are
/// given to the member, whose record names one device (7102e). Of a guest's
/// only „sehen" counts (7106e): every offer and every gate reads them here.
pub(super) fn ticks(r: &mut Run, space_id: Option<&Jv>, room: Option<&Jv>, device: &Jv) -> S<Jv> {
    let space = house(r, space_id);
    let devices = match &space {
        Some(h) => person(h, device)?,
        None => vec![device.clone()],
    };
    for d in &devices {
        let rights = super::room_rights::member_rights_of(r, space_id, room, Some(d));
        if rights.truthy() {
            if space.as_ref().map_or(Ok(false), |h| is_guest(h, device))? {
                let mut read_only = rights.spread();
                read_only.set("canUpload", Jv::Bool(false));
                read_only.set("canDelete", Jv::Bool(false));
                return Ok(Jv::Obj(read_only));
            }
            return Ok(rights);
        }
    }
    Ok(Jv::Null)
}

/// `space.attachmentCloudFolder?.folderId`.
fn attachment_folder(space: &Jv) -> S<Option<Jv>> {
    Ok(opt(dot(Some(space), "attachmentCloudFolder")?.as_ref(), "folderId")?)
}

/// `(v ?? '').trim()`.
fn trimmed(v: Option<&Jv>) -> S<Jv> {
    match v {
        None | Some(Jv::Null) => Ok(s("")),
        Some(Jv::Str(t)) => Ok(Jv::Str(pjs::trim(t))),
        Some(_) => Err(type_err().into()),
    }
}

// ── 1) the room of a folder ─────────────────────────────────────────────────

/// A JavaScript `Map` (SameValueZero keys, the last `set` winning): string
/// keys hashed, any other key compared one by one (an object key is never
/// met again — two parsed objects are never the same).
#[derive(Default)]
struct Map {
    text: std::collections::HashMap<crate::jsv::jv::U16, Option<Jv>>,
    other: Vec<(Option<Jv>, Option<Jv>)>,
}

impl Map {
    fn set(&mut self, k: Option<Jv>, v: Option<Jv>) {
        if let Some(Jv::Str(t)) = k {
            self.text.insert(t, v);
            return;
        }
        let hit = |x: &Option<Jv>| match (x, &k) {
            (None, None) => true,
            (Some(Jv::Num(a)), Some(Jv::Num(b))) => a == b || (a.is_nan() && b.is_nan()),
            (Some(a), Some(b)) => a.strict_eq(b),
            _ => false,
        };
        match self.other.iter_mut().find(|(x, _)| hit(x)) {
            Some(slot) => slot.1 = v,
            None => self.other.push((k, v)),
        }
    }

    fn get(&self, k: &Jv) -> Option<&Option<Jv>> {
        if let Jv::Str(t) = k {
            return self.text.get(t);
        }
        self.other.iter().find(|(x, _)| matches!(x, Some(x) if x.strict_eq(k))).map(|(_, v)| v)
    }
}

/// `resolveRoomForFolderStrict(spaceId, folderId)`.
fn strict(r: &mut Run, space_id: Option<&Jv>, folder: Option<&Jv>) -> S<Area> {
    if !truthy(folder) {
        return Ok(Area::none());
    }
    let Some(space) = house(r, space_id) else { return Ok(Area::unknown()) };
    let mut by_folder = Map::default();
    // `for (const r of space.rooms ?? [])`.
    let list = match dot(Some(&space), "rooms")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => iterate(&v)?,
    };
    for room in &list {
        let f = dot(Some(room), "cloudFolderId")?;
        if truthy(f.as_ref()) {
            by_folder.set(f, dot(Some(room), "id")?);
        }
    }
    let mut parent = Map::default();
    for f in folders(r, space_id) {
        parent.set(dot(Some(&f), "id")?, dot(Some(&f), "parentFolderId")?);
    }
    let mut cur = folder.cloned();
    let mut seen = Map::default();
    while let Some(c) = cur.filter(|c| c.truthy()) {
        if seen.get(&c).is_some() {
            return Ok(Area::unknown());
        }
        seen.set(Some(c.clone()), None);
        if let Some(Some(room)) = by_folder.get(&c) {
            if room.truthy() {
                return Ok(Area { known: true, room: room.clone() });
            }
        }
        match parent.get(&c) {
            None => return Ok(Area::unknown()),
            Some(p) => cur = p.clone(),
        }
    }
    Ok(Area::none())
}

fn resolve(r: &mut Run, space: Option<&Jv>, folder: Option<&Jv>) -> S<Jv> {
    Ok(strict(r, space, folder)?.room)
}

// ── the room-less role grid (2949r) ─────────────────────────────────────────

#[derive(PartialEq, Clone, Copy)]
enum Role {
    Admin,
    Writer,
    Guest,
}

/// `roomlessRole(space, deviceId)`.
fn roomless_role(space: &Jv, device: Option<&Jv>) -> S<Option<Role>> {
    let Some(m) = member_of(space, device)? else { return Ok(None) };
    let roles = role_list(&m)?;
    if pjs::includes(&roles, Some(&s("founder")))? || pjs::includes(&roles, Some(&s("admin")))? {
        return Ok(Some(Role::Admin));
    }
    if pjs::number(dot(Some(&roles), "length")?.as_ref()) > 0.0 {
        // `roles.every(...)`: only a list has it.
        let Jv::Arr(list) = &roles else { return Err(type_err().into()) };
        if list.iter().all(|x| is(Some(x), "guest")) {
            return Ok(Some(Role::Guest));
        }
    }
    Ok(Some(Role::Writer))
}

/// A member of this house with no role but „Gast".
fn is_guest(space: &Jv, device: &Jv) -> S<bool> {
    Ok(roomless_role(space, Some(device))? == Some(Role::Guest))
}

/// `isOwnEntry(space, deviceId, createdBy)`.
fn own_entry(space: &Jv, device: &Jv, created_by: Option<&Jv>) -> S<bool> {
    let Some(by @ Jv::Str(t)) = created_by else { return Ok(false) };
    if t.is_empty() {
        return Ok(false);
    }
    if by.strict_eq(device) {
        return Ok(true);
    }
    match member_of(space, Some(device))? {
        Some(m) => Ok(has_device(&m, Some(by))?),
        None => Ok(false),
    }
}

/// `createdByOf(record)`.
fn created_by(record: Option<&Jv>) -> Option<Jv> {
    match record {
        Some(o @ Jv::Obj(_)) => o.get("createdByDeviceId").cloned(),
        _ => None,
    }
}

// ── 2) the bridge's gate ────────────────────────────────────────────────────

/// `opGranted(rights, op)`: `None` for an op that is none of the three.
fn granted(rights: &Jv, op: Option<&Jv>) -> S<Option<Jv>> {
    let key = match op {
        Some(o) if is(Some(o), "see") => "canSee",
        Some(o) if is(Some(o), "upload") => "canUpload",
        Some(o) if is(Some(o), "delete") => "canDelete",
        _ => return Ok(None),
    };
    Ok(dot(Some(rights), key)?)
}

/// `!!rights && opGranted(rights, op)`.
fn allowed_by(rights: &Jv, op: Option<&Jv>) -> S<Option<Jv>> {
    if !rights.truthy() {
        return Ok(Some(Jv::Bool(false)));
    }
    granted(rights, op)
}

fn verdict(allowed: Option<Jv>, reason: &str, room: Jv) -> Jv {
    let mut o = Lit::new();
    o.set("allowed", allowed).set("reason", Some(s(reason))).set("roomId", Some(room));
    o.done()
}

/// `evaluateRoomCloudAccess(spaceId, folderId, op, requesterDeviceId)`.
fn evaluate(r: &mut Run, space_id: Option<&Jv>, folder: Option<&Jv>, op: Option<&Jv>, requester: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let me = me.cloned().unwrap_or_else(|| s(""));
    let who = trimmed(requester)?;
    if !who.truthy() || who.strict_eq(&me) {
        let room = resolve(r, space_id, folder)?;
        return Ok(verdict(Some(Jv::Bool(true)), "self", room));
    }
    if !super::gate::is_member(r.cx, space_id, Some(&who)) {
        return Ok(verdict(Some(Jv::Bool(false)), "not-member", Jv::Null));
    }
    if is_bridge(r, space_id, &who)? {
        let room = resolve(r, space_id, folder)?;
        return Ok(verdict(Some(Jv::Bool(true)), "bridge", room));
    }
    let area = strict(r, space_id, folder)?;
    if !area.known {
        let attachment = match house(r, space_id) {
            Some(h) => attachment_folder(&h)?,
            None => None,
        };
        if !truthy(folder) || !same(folder, attachment.as_ref()) {
            return Ok(verdict(Some(Jv::Bool(false)), "unknown-folder", Jv::Null));
        }
        return Ok(verdict(Some(Jv::Bool(true)), "no-room", Jv::Null));
    }
    if !area.room.truthy() {
        if let Some(h) = house(r, space_id) {
            if !is(op, "see") && !same(folder, attachment_folder(&h)?.as_ref()) && roomless_role(&h, Some(&who))? == Some(Role::Guest) {
                return Ok(verdict(Some(Jv::Bool(false)), "denied", Jv::Null));
            }
        }
        return Ok(verdict(Some(Jv::Bool(true)), "no-room", Jv::Null));
    }
    let rights = ticks(r, space_id, Some(&area.room), &who)?;
    let allowed = allowed_by(&rights, op)?;
    let reason = if truthy(allowed.as_ref()) { "granted" } else { "denied" };
    Ok(verdict(allowed, reason, area.room))
}

/// `evaluateRoomAccess(spaceId, roomId, op, requesterDeviceId)`.
fn evaluate_room(r: &mut Run, space_id: Option<&Jv>, room: Option<&Jv>, op: Option<&Jv>, requester: Option<&Jv>, me: Option<&Jv>) -> S<Option<Jv>> {
    let me = me.cloned().unwrap_or_else(|| s(""));
    let who = trimmed(requester)?;
    if !who.truthy() || who.strict_eq(&me) {
        return Ok(Some(Jv::Bool(true)));
    }
    if !super::gate::is_member(r.cx, space_id, Some(&who)) {
        return Ok(Some(Jv::Bool(false)));
    }
    if is_bridge(r, space_id, &who)? {
        return Ok(Some(Jv::Bool(true)));
    }
    let rights = ticks(r, space_id, room, &who)?;
    allowed_by(&rights, op)
}

// ── 3) the room of an index record ──────────────────────────────────────────

/// `areaOfFile(fileId)`.
fn area_of_file(r: &mut Run, space: Option<&Jv>, file_id: Option<&Jv>, strict_chain: bool) -> S<Area> {
    if !truthy(file_id) {
        return Ok(Area::unknown());
    }
    let Some(file) = record(r, "file", file_id) else { return Ok(Area::unknown()) };
    if !same(dot(Some(&file), "spaceId")?.as_ref(), space) {
        return Ok(Area::unknown());
    }
    let folder = dot(Some(&file), "folderId")?;
    if strict_chain {
        return strict(r, space, folder.as_ref());
    }
    Ok(Area { known: true, room: resolve(r, space, folder.as_ref())? })
}

/// `(loadSpaces().find(...)?.rooms ?? []).some((r) => r.<k> === v)`.
fn rooms_name(r: &Run, space: Option<&Jv>, k: &str, v: Option<&Jv>) -> S<bool> {
    let Some(h) = house(r, space) else { return Ok(false) };
    for room in rooms(&h)? {
        if same(dot(Some(&room), k)?.as_ref(), v) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `resolveRoomForIndexRecord(spaceId, kind, recordId)`: `None` for a kind the
/// web's `switch` does not name (`undefined`).
fn index_area(r: &mut Run, space: Option<&Jv>, kind: Option<&Jv>, id: Option<&Jv>) -> S<Option<Area>> {
    let kind = match kind {
        Some(Jv::Str(k)) => crate::jsv::jv::lossy(k),
        _ => return Ok(None),
    };
    Ok(Some(match kind.as_str() {
        "folder" => {
            let folder = record(r, "folder", id);
            let room_folder = rooms_name(r, space, "cloudFolderId", id)?;
            if folder.is_none() && !room_folder {
                return Ok(Some(Area::unknown()));
            }
            if let Some(f) = &folder {
                if !same(dot(Some(f), "spaceId")?.as_ref(), space) {
                    return Ok(Some(Area::unknown()));
                }
            }
            Area { known: true, room: resolve(r, space, id)? }
        }
        "file" => {
            let Some(file) = record(r, "file", id) else { return Ok(Some(Area::unknown())) };
            if !same(dot(Some(&file), "spaceId")?.as_ref(), space) {
                return Ok(Some(Area::unknown()));
            }
            let folder = dot(Some(&file), "folderId")?;
            Area { known: true, room: resolve(r, space, folder.as_ref())? }
        }
        "fileVersion" => {
            let f = opt(record(r, "fileVersion", id).as_ref(), "fileId")?;
            area_of_file(r, space, f.as_ref(), false)?
        }
        "fileTag" => {
            let mut f = opt(record(r, "fileTag", id).as_ref(), "fileId")?;
            if matches!(f, None | Some(Jv::Null)) {
                // `recordId.includes(':') ? recordId.slice(0, recordId.indexOf(':')) : undefined`.
                let Some(Jv::Str(t)) = id else { return Err(type_err().into()) };
                f = t.iter().position(|&u| u == u16::from(b':')).map(|i| Jv::Str(t[..i].to_vec()));
            }
            area_of_file(r, space, f.as_ref(), false)?
        }
        "fileDeleteRequest" => {
            let f = opt(record(r, "fileDeleteRequest", id).as_ref(), "spaceFileId")?;
            area_of_file(r, space, f.as_ref(), false)?
        }
        "download" => {
            let Some(entry) = record(r, "download", id) else { return Ok(Some(Area::unknown())) };
            if !same(dot(Some(&entry), "spaceId")?.as_ref(), space) {
                return Ok(Some(Area::unknown()));
            }
            let room = dot(Some(&entry), "roomId")?.filter(|v| v.truthy()).unwrap_or(Jv::Null);
            Area { known: true, room }
        }
        "settings" => Area::none(),
        _ => return Ok(None),
    }))
}

// ── 4) may this signer delete it (944b) ─────────────────────────────────────

/// `delegationCarriesAt(space, signer, at, now)`: the room-rights power at the
/// record's moment AND now.
fn delegation_carries(space: &Jv, signer: &Jv, at: Option<&Jv>, now: f64) -> S<bool> {
    let list = dot(Some(space), "roleDelegations")?;
    if !matches!(list, Some(Jv::Arr(_))) {
        return Ok(false);
    }
    // `at` went to the delegation check as JSON text: `undefined` stays absent.
    let caps = roles::caps_at(list.as_ref(), Some(signer), at)?;
    if !caps.iter().any(|c| c.is_str(CAP_ASSIGN_ROOM_RIGHTS)) {
        return Ok(false);
    }
    let caps = roles::caps_at(list.as_ref(), Some(signer), Some(&Jv::Num(now)))?;
    Ok(caps.iter().any(|c| c.is_str(CAP_ASSIGN_ROOM_RIGHTS)))
}

/// `typeof args.now === 'number' ? args.now : Date.now()`.
fn now_of(r: &Run, args: Option<&Jv>) -> S<f64> {
    Ok(match dot(args, "now")? {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    })
}

/// The founder or a carrying delegation, on any device of that person: EVERY
/// member's device accepts their record, because the house record names both
/// and each person's devices (7102). A guest's delegation does not count (7106e).
fn accepted_by_all(space: &Jv, signer: &Jv, at: Option<&Jv>, now: f64) -> S<bool> {
    if founders(space, signer)? {
        return Ok(true);
    }
    if is_guest(space, signer)? {
        return Ok(false);
    }
    for d in person(space, signer)? {
        if delegation_carries(space, &d, at, now)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Those, and a bridge: they pass any record. Who is a bridge stands in the
/// founder's own note, so only the founder's device lets a mere bridge pass.
fn manager(r: &mut Run, space_id: Option<&Jv>, space: &Jv, signer: &Jv, at: Option<&Jv>, now: f64) -> S<bool> {
    Ok(accepted_by_all(space, signer, at, now)? || is_bridge(r, space_id, signer)?)
}

/// `mayDecideDeleteRequests(spaceId, deviceId)` (7102): is this device's
/// decision on a delete request accepted on every device of the house? Asked
/// before the decision is offered: any other admin's answer stayed on the own
/// device, and the member kept waiting for it.
fn may_decide(r: &Run, space_id: Option<&Jv>, device: Option<&Jv>) -> S<bool> {
    let who = trimmed(device)?;
    let Some(space) = house(r, space_id).filter(|_| who.truthy()) else { return Ok(false) };
    accepted_by_all(&space, &who, Some(&Jv::Num(r.at)), r.at)
}

/// `deleteRequestReaders(spaceId, requestedByDeviceId)` (7102b): every device
/// a delete request, its reason and its answer are meant for — those of each
/// person whose decision counts now, and those of the person who asked. In
/// roster order, each once; no house: none.
fn request_readers(r: &Run, space_id: Option<&Jv>, asked_by: Option<&Jv>) -> S<Vec<Jv>> {
    let asked_by = trimmed(asked_by)?;
    let Some(space) = house(r, space_id) else { return Ok(Vec::new()) };
    let mut heads = Vec::new();
    for m in members(&space)? {
        heads.extend(dot(Some(&m), "deviceId")?.filter(Jv::truthy));
    }
    heads.extend(dot(Some(&space), "founderId")?.filter(Jv::truthy));
    let mut out: Vec<Jv> = Vec::new();
    for head in &heads {
        let devices = person(&space, head)?;
        let reads = (asked_by.truthy() && devices.contains(&asked_by)) || accepted_by_all(&space, head, Some(&Jv::Num(r.at)), r.at)?;
        if reads {
            for d in devices {
                if !out.contains(&d) {
                    out.push(d);
                }
            }
        }
    }
    Ok(out)
}

/// `mayDeviceDeleteIndexRecord(args)`.
fn may_delete(r: &mut Run, args: Option<&Jv>) -> S<bool> {
    let signer = trimmed(dot(args, "signerDeviceId")?.as_ref())?;
    if !signer.truthy() {
        return Ok(false);
    }
    let space_id = dot(args, "spaceId")?;
    let Some(space) = house(r, space_id.as_ref()) else { return Ok(false) };
    let now = now_of(r, args)?;
    let at = dot(args, "at")?;
    if manager(r, space_id.as_ref(), &space, &signer, at.as_ref(), now)? {
        return Ok(true);
    }
    if member_of(&space, Some(&signer))?.is_none() {
        return Ok(false);
    }
    let kind = dot(args, "kind")?;
    if is(kind.as_ref(), "settings") || is(kind.as_ref(), "fileDeleteRequest") {
        return Ok(false);
    }
    let id = dot(args, "recordId")?;
    // An unknown kind answered `undefined`: `area.known` throws.
    let area = index_area(r, space_id.as_ref(), kind.as_ref(), id.as_ref())?.ok_or_else(|| Stop::Err(type_err()))?;
    let room = if area.known {
        area.room.clone()
    } else {
        dot(args, "claimedRoomId")?.filter(|v| v.truthy()).unwrap_or(Jv::Null)
    };
    if !room.truthy() {
        if is(kind.as_ref(), "download") {
            return Ok(false);
        }
        let role = roomless_role(&space, Some(&signer))?;
        if role == Some(Role::Admin) {
            return Ok(true);
        }
        if role != Some(Role::Writer) || !area.known {
            return Ok(false);
        }
        if is(kind.as_ref(), "fileTag") {
            return Ok(true);
        }
        let k = kind.as_ref().and_then(Jv::as_str).map(crate::jsv::jv::lossy).unwrap_or_default();
        let local = record(r, &k, id.as_ref());
        return own_entry(&space, &signer, created_by(local.as_ref()).as_ref());
    }
    let rights = ticks(r, space_id.as_ref(), Some(&room), &signer)?;
    Ok(matches!(opt(Some(&rights), "canDelete")?, Some(Jv::Bool(true))))
}

// ── 5) may this signer write it (1051b) ─────────────────────────────────────

/// `areaForIncomingRecord(spaceId, kind, record)`.
fn incoming_area(r: &mut Run, space: Option<&Jv>, kind: &str, rec: Option<&Jv>) -> S<Area> {
    Ok(match kind {
        "folder" => {
            let p = dot(rec, "parentFolderId")?.filter(|v| !matches!(v, Jv::Null));
            strict(r, space, p.as_ref())?
        }
        "file" => {
            let f = dot(rec, "folderId")?.filter(|v| !matches!(v, Jv::Null));
            strict(r, space, f.as_ref())?
        }
        "fileVersion" | "fileTag" => {
            let f = dot(rec, "fileId")?;
            area_of_file(r, space, f.as_ref(), true)?
        }
        "fileDeleteRequest" => {
            let f = dot(rec, "spaceFileId")?;
            area_of_file(r, space, f.as_ref(), true)?
        }
        "download" => {
            let room = dot(rec, "roomId")?.filter(|v| v.truthy()).unwrap_or_else(|| s(""));
            if !room.truthy() {
                return Ok(Area::none());
            }
            if rooms_name(r, space, "id", Some(&room))? {
                Area { known: true, room }
            } else {
                Area::unknown()
            }
        }
        "settings" => Area::none(),
        // The web's `switch` names no other kind: `undefined`, whose `known` throws.
        _ => return Err(type_err().into()),
    })
}

fn is_hex64(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if t.len() == 64 && t.iter().all(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u) || (u16::from(b'a')..=u16::from(b'f')).contains(&u)))
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if !t.is_empty())
}

/// `downloadRecordIsWellFormed(rec)` (card 6.94).
fn download_well_formed(rec: Option<&Jv>) -> bool {
    let Some(rec @ (Jv::Obj(_) | Jv::Arr(_))) = rec else { return false };
    let g = |k: &str| rec.get(k);
    if !nonempty_str(g("roomId")) {
        return false;
    }
    if !is(g("access"), "open") && !is(g("access"), "bound") {
        return false;
    }
    if !is_hex64(g("contentHash")) {
        return false;
    }
    if !matches!(g("sizeBytes"), Some(Jv::Num(n)) if n.is_finite() && *n >= 0.0) {
        return false;
    }
    if !matches!(g("publicListed"), Some(Jv::Bool(_))) {
        return false;
    }
    if let Some(c) = g("chunkBytes") {
        if !matches!(c, Jv::Num(n) if n.fract() == 0.0 && n.is_finite() && *n > 0.0) {
            return false;
        }
    }
    if is(g("access"), "bound") && !nonempty_str(g("entryKeyId")) {
        return false;
    }
    if is(g("access"), "open") && !matches!(g("entryKeyId"), Some(Jv::Null)) {
        return false;
    }
    if matches!(g("publicListed"), Some(Jv::Bool(true))) {
        if !is(g("access"), "open") {
            return false;
        }
        let Some(seal @ (Jv::Obj(_) | Jv::Arr(_))) = g("seal") else { return false };
        let pair = |a: &str, b: &str| same(seal.get(a), g(b));
        if !pair("space_id", "spaceId") || !pair("entry_id", "id") || !pair("content_hash", "contentHash") || !pair("access", "access") {
            return false;
        }
    }
    true
}

/// `mayDeviceWriteIndexRecord(args)`: the write rule, else the narrow one of
/// the tick „löschen" ([`only_marks`]).
fn may_write(r: &mut Run, args: Option<&Jv>) -> S<&'static str> {
    let verdict = write_right(r, args)?;
    if verdict == "deny" && only_marks(r, args)? {
        return Ok("allow");
    }
    Ok(verdict)
}

/// What a deletion mark changes in a file record; everything else is its content.
const MARK_FIELDS: [&str; 4] = ["updatedAt", "deletedAt", "writeProof", MARKED_ON];

fn content_text(rec: &Jv) -> String {
    let mut o = rec.spread();
    for k in MARK_FIELDS {
        o.remove(k);
    }
    crate::jsv::canon::canonical_value(Some(&Jv::Obj(o)))
}

/// `Date.parse` of a stamp (NaN = none).
fn stamp_ms(v: Option<&Jv>) -> f64 {
    v.and_then(Jv::as_str).and_then(|t| crate::transport::sync::json::parse_iso(&crate::jsv::jv::lossy(t))).map_or(f64::NAN, |m| m as f64)
}

fn may_mark_in(r: &mut Run, space: Option<&Jv>, area: &Area, signer: &Jv) -> S<bool> {
    if !area.known || !area.room.truthy() {
        return Ok(false);
    }
    let rights = ticks(r, space, Some(&area.room), signer)?;
    Ok(matches!(opt(Some(&rights), "canDelete")?, Some(Jv::Bool(true))))
}

/// 7106: with the tick „löschen" of its room a member sets and takes back the
/// deletion mark of a file, and nothing else in the record. Held here with the
/// same content: that is all it takes. Else (a newcomer without the file, a
/// device that missed the last edit) the content must be proven: `content`
/// names who signed the state the mark was put on (checked by the caller,
/// [`MARKED_ON`]), it is no older than the one held here, and its writer may
/// write there.
fn only_marks(r: &mut Run, args: Option<&Jv>) -> S<bool> {
    if !is(dot(args, "kind")?.as_ref(), "file") {
        return Ok(false);
    }
    let signer = trimmed(dot(args, "signerDeviceId")?.as_ref())?;
    let space_id = dot(args, "spaceId")?;
    let Some(space) = house(r, space_id.as_ref()).filter(|_| signer.truthy()) else { return Ok(false) };
    if member_of(&space, Some(&signer))?.is_none() {
        return Ok(false);
    }
    let Some(rec @ Jv::Obj(_)) = dot(args, "record")? else { return Ok(false) };
    if !matches!(rec.get("deletedAt"), None | Some(Jv::Null | Jv::Str(_))) {
        return Ok(false);
    }
    let area = incoming_area(r, space_id.as_ref(), "file", Some(&rec))?;
    if !may_mark_in(r, space_id.as_ref(), &area, &signer)? {
        return Ok(false);
    }
    let held = record(r, "file", rec.get("id"));
    if let Some(h) = &held {
        if !same(h.get("spaceId"), space_id.as_ref()) {
            return Ok(false);
        }
        if content_text(h) == content_text(&rec) {
            return Ok(true);
        }
    }
    let Some(content @ Jv::Obj(_)) = dot(args, "content")? else { return Ok(false) };
    if let Some(h) = &held {
        let current = index_area(r, space_id.as_ref(), Some(&s("file")), rec.get("id"))?.unwrap_or_else(Area::unknown);
        let since = stamp_ms(h.get(MARKED_ON).and_then(|m| m.get("updatedAt")).or_else(|| h.get("updatedAt")));
        // Not `<`: an unreadable stamp proves nothing.
        if !may_mark_in(r, space_id.as_ref(), &current, &signer)? || !(stamp_ms(content.get("updatedAt")) >= since) {
            return Ok(false);
        }
    }
    let mut by_writer = Lit::new();
    by_writer.spread(args);
    by_writer.set("signerDeviceId", content.get("signerDeviceId").cloned()).set("at", Some(Jv::Num(stamp_ms(content.get("updatedAt")))));
    Ok(write_right(r, Some(&by_writer.done()))? == "allow")
}

/// `markFileDeleted(spaceId, record, deletedAt, deviceId)` (7106): the file
/// record with its deletion mark set or taken back, not yet stamped. A device
/// that may write there signs the whole record. One with only the tick
/// „löschen" cannot vouch for the content: the state it marks goes along with
/// its writer's proof, so a device that does not hold the file yet can check
/// it. A mark on a mark keeps the first state.
fn marked(r: &mut Run, space_id: Option<&Jv>, rec: Option<&Jv>, deleted_at: Option<&Jv>, device: Option<&Jv>) -> S<Jv> {
    let Some(rec @ Jv::Obj(_)) = rec else { return Err(type_err().into()) };
    let mut next = rec.spread();
    next.remove(MARKED_ON);
    next.set("deletedAt", deleted_at.cloned().unwrap_or(Jv::Null));
    let next = Jv::Obj(next);
    if content_right(r, space_id, &next, device)? {
        return Ok(next);
    }
    let writer = rec.get("writeProof").and_then(|p| p.get("signer_id")).cloned();
    let base = match rec.get(MARKED_ON) {
        Some(m) if !content_right(r, space_id, rec, writer.as_ref())? => m.clone(),
        _ => {
            let Some(proof) = rec.get("writeProof").filter(|p| p.truthy()) else { return Ok(next) };
            let mut b = Lit::new();
            b.set("updatedAt", rec.get("updatedAt").cloned()).set("deletedAt", rec.get("deletedAt").cloned()).set("writeProof", Some(proof.clone()));
            b.done()
        }
    };
    let mut next = next.spread();
    next.set(MARKED_ON, base);
    Ok(Jv::Obj(next))
}

/// May this device write the file record as a whole, now?
fn content_right(r: &mut Run, space_id: Option<&Jv>, rec: &Jv, device: Option<&Jv>) -> S<bool> {
    let mut a = Lit::new();
    a.set("spaceId", space_id.cloned())
        .set("kind", Some(s("file")))
        .set("record", Some(rec.clone()))
        .set("signerDeviceId", device.cloned())
        .set("at", Some(Jv::Num(r.at)));
    Ok(write_right(r, Some(&a.done()))? == "allow")
}

/// The write rule itself: who may write this record as a whole.
fn write_right(r: &mut Run, args: Option<&Jv>) -> S<&'static str> {
    let signer = trimmed(dot(args, "signerDeviceId")?.as_ref())?;
    if !signer.truthy() {
        return Ok("deny");
    }
    let space_id = dot(args, "spaceId")?;
    let Some(space) = house(r, space_id.as_ref()) else { return Ok("deny") };
    let now = now_of(r, args)?;
    let kind = dot(args, "kind")?;
    let rec = dot(args, "record")?;
    if is(kind.as_ref(), "download") {
        if !download_well_formed(rec.as_ref()) {
            return Ok("deny");
        }
        if matches!(dot(rec.as_ref(), "publicListed")?, Some(ref p) if p.truthy()) && !founders(&space, &signer)? {
            return Ok("deny");
        }
    }
    let at = dot(args, "at")?;
    if manager(r, space_id.as_ref(), &space, &signer, at.as_ref(), now)? {
        return Ok("allow");
    }
    if member_of(&space, Some(&signer))?.is_none() {
        return Ok("deny");
    }
    if is(kind.as_ref(), "settings") {
        return Ok("deny");
    }
    if is(kind.as_ref(), "fileDeleteRequest") {
        if !same(dot(rec.as_ref(), "requestedByDeviceId")?.as_ref(), Some(&signer)) {
            return Ok("deny");
        }
        if !is(dot(rec.as_ref(), "status")?.as_ref(), "pending") {
            return Ok("deny");
        }
        let id = dot(rec.as_ref(), "id")?;
        let Some(local) = record(r, "fileDeleteRequest", id.as_ref()) else { return Ok("allow") };
        let mine = same(dot(Some(&local), "requestedByDeviceId")?.as_ref(), Some(&signer)) && is(dot(Some(&local), "status")?.as_ref(), "pending");
        return Ok(if mine { "allow" } else { "deny" });
    }
    let role = roomless_role(&space, Some(&signer))?;
    let k = kind.as_ref().and_then(Jv::as_str).map(crate::jsv::jv::lossy).unwrap_or_default();
    let target_area = incoming_area(r, space_id.as_ref(), &k, rec.as_ref())?;
    let target = may_in(r, space_id.as_ref(), &target_area, role, &signer)?;
    if target != "allow" {
        return Ok(target);
    }
    let incoming_owner = created_by(rec.as_ref());
    let id = dot(rec.as_ref(), "id")?;
    let room_folder = k == "folder" && {
        let mut found = false;
        for room in rooms(&space)? {
            if same(dot(Some(&room), "cloudFolderId")?.as_ref(), id.as_ref()) {
                found = true;
                break;
            }
        }
        found
    };
    let local = record(r, &k, id.as_ref());
    if !room_folder {
        let here = match &local {
            Some(l) => same(dot(Some(l), "spaceId")?.as_ref(), space_id.as_ref()),
            None => false,
        };
        if !here {
            return Ok("allow");
        }
    }
    let current_area = index_area(r, space_id.as_ref(), kind.as_ref(), id.as_ref())?.ok_or_else(|| Stop::Err(type_err()))?;
    let current = may_in(r, space_id.as_ref(), &current_area, role, &signer)?;
    if current != "allow" || role != Some(Role::Writer) || current_area.room.truthy() || target_area.room.truthy() {
        return Ok(current);
    }
    if let Some(l) = &local {
        if !same(created_by(Some(l)).as_ref(), incoming_owner.as_ref()) {
            return Ok("deny");
        }
        if k == "file" {
            let trash = |v: Option<Jv>| v.unwrap_or(Jv::Null);
            let before = trash(dot(Some(l), "deletedAt")?);
            let after = trash(dot(rec.as_ref(), "deletedAt")?);
            if !before.strict_eq(&after) && !(matches!(before, Jv::Null) && matches!(after, Jv::Null)) && !own_entry(&space, &signer, created_by(Some(l)).as_ref())? {
                return Ok("deny");
            }
        }
    }
    Ok("allow")
}

/// `mayIn(area)`.
fn may_in(r: &mut Run, space: Option<&Jv>, area: &Area, role: Option<Role>, signer: &Jv) -> S<&'static str> {
    if !area.known {
        return Ok("unresolved");
    }
    if !area.room.truthy() {
        return Ok(if role == Some(Role::Guest) { "deny" } else { "allow" });
    }
    let rights = ticks(r, space, Some(&area.room), signer)?;
    Ok(if matches!(opt(Some(&rights), "canUpload")?, Some(Jv::Bool(true))) { "allow" } else { "deny" })
}

// ── 6) setting a room's folder (2949r, 3248b) ───────────────────────────────

/// What `setRoomCloudFolder` changes: the house's place in the list, the house
/// after, the role this device raises the version under and to whom the house
/// goes; `null` when nothing changes.
fn folder_plan(r: &mut Run, space_id: Option<&Jv>, room_id: Option<&Jv>, folder: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let spaces = super::store::load(r.cx);
    let Some(si) = spaces.iter().position(|h| same(h.get("id"), space_id)) else { return Ok(Jv::Null) };
    let space = &spaces[si];
    let list = rooms(space)?;
    let mut ri = None;
    for (i, room) in list.iter().enumerate() {
        if same(dot(Some(room), "id")?.as_ref(), room_id) {
            ri = Some(i);
            break;
        }
    }
    let Some(ri) = ri else { return Ok(Jv::Null) };
    let current = dot(Some(&list[ri]), "cloudFolderId")?.unwrap_or(Jv::Null);
    let wanted = folder.cloned().unwrap_or(Jv::Null);
    if current.strict_eq(&wanted) || (matches!(current, Jv::Null) && matches!(wanted, Jv::Null)) {
        return Ok(Jv::Null);
    }
    let mut room = Lit::new();
    room.spread(Some(&list[ri]));
    room.set("cloudFolderId", folder.filter(|f| !matches!(f, Jv::Null)).cloned())
        .set("cloudFolderSetAt", Some(super::sync::ask::iso_of(r.at)));
    let mut next = list.clone();
    next[ri] = room.done();
    let mut house = Lit::new();
    house.spread(Some(space));
    house.set("rooms", Some(Jv::Arr(next)));
    let house = house.done();
    let mut out = Lit::new();
    out.set("index", Some(Jv::Num(si as f64))).set("space", Some(house.clone()));
    if truthy(me) {
        let role = match member_of(&house, me)? {
            Some(m) => dot(Some(&m), "role")?.filter(|v| !matches!(v, Jv::Null)).unwrap_or_else(|| s("guest")),
            None => s("guest"),
        };
        let mut to = Vec::new();
        for m in members(&house)? {
            let d = dot(Some(&m), "deviceId")?;
            if truthy(d.as_ref()) && !same(d.as_ref(), me) {
                to.push(d.unwrap());
            }
        }
        out.set("role", Some(role)).set("to", Some(Jv::Arr(to)));
    }
    Ok(out.done())
}

// ── 7) the house cloud's rights from a role (3260) ──────────────────────────

fn cloud_rights(role: Option<&Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("canWrite", Some(Jv::Bool(!is(role, "guest"))))
        .set("canDelete", Some(Jv::Bool(is(role, "founder") || is(role, "admin"))))
        .set("isFounder", Some(Jv::Bool(is(role, "founder"))));
    o.done()
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "resolveRoomForFolderStrict" => {
            let (sp, f) = (a("spaceId")?, a("folderId")?);
            Some(strict(r, sp.as_ref(), f.as_ref())?.jv())
        }
        "resolveRoomForFolder" => {
            let (sp, f) = (a("spaceId")?, a("folderId")?);
            Some(resolve(r, sp.as_ref(), f.as_ref())?)
        }
        "evaluateRoomCloudAccess" => {
            let (sp, f, o, who, me) = (a("spaceId")?, a("folderId")?, a("op")?, a("requesterDeviceId")?, a("me")?);
            Some(evaluate(r, sp.as_ref(), f.as_ref(), o.as_ref(), who.as_ref(), me.as_ref())?)
        }
        "evaluateRoomAccess" => {
            let (sp, room, o, who, me) = (a("spaceId")?, a("roomId")?, a("op")?, a("requesterDeviceId")?, a("me")?);
            evaluate_room(r, sp.as_ref(), room.as_ref(), o.as_ref(), who.as_ref(), me.as_ref())?
        }
        "resolveRoomForIndexRecord" => {
            let (sp, k, id) = (a("spaceId")?, a("kind")?, a("recordId")?);
            index_area(r, sp.as_ref(), k.as_ref(), id.as_ref())?.map(|x| x.jv())
        }
        "mayDeviceDeleteIndexRecord" => Some(Jv::Bool(may_delete(r, a("args")?.as_ref())?)),
        "mayDeviceWriteIndexRecord" => Some(s(may_write(r, a("args")?.as_ref())?)),
        "mayDecideDeleteRequests" => {
            let (sp, who) = (a("spaceId")?, a("deviceId")?);
            Some(Jv::Bool(may_decide(r, sp.as_ref(), who.as_ref())?))
        }
        "deleteRequestReaders" => {
            let (sp, by) = (a("spaceId")?, a("requestedByDeviceId")?);
            Some(Jv::Arr(request_readers(r, sp.as_ref(), by.as_ref())?))
        }
        "markFileDeleted" => {
            let (sp, rec, at, who) = (a("spaceId")?, a("record")?, a("deletedAt")?, a("deviceId")?);
            Some(marked(r, sp.as_ref(), rec.as_ref(), at.as_ref(), who.as_ref())?)
        }
        "houseCloudRights" => Some(cloud_rights(a("role")?.as_ref())),
        "roomCloudFolderPlan" => {
            let (sp, room, f, me) = (a("spaceId")?, a("roomId")?, a("folderId")?, a("me")?);
            Some(folder_plan(r, sp.as_ref(), room.as_ref(), f.as_ref(), me.as_ref())?)
        }
        _ => return Err(super::unknown("roles", op).into()),
    })
}
