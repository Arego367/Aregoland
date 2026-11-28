//! The list records on a house (card 6 6.11), moved into the core from
//! `space-list-deleted.ts` (2957cx) and `space-list-known-by.ts` (3004/3004b)
//! (3901b). Both live on the house object and are bounded; `listKnownBy`
//! never travels, `listDeletedIds` travels to members since 4012ax (the
//! member payload names what this device deleted, [`deleted_ids`], and a
//! receiver drops what a list-right sender names, [`deleted_by_sender`]):
//!
//! * `listDeletedIds` — the channel and room ids this device removed, newest
//!   last, at most [`MAX_DELETED`]: no sync, stale or not, brings them back;
//!   a not-newer sync adds only entries this device neither holds nor deleted.
//! * `listKnownBy` — per sending device, the channel and room ids its syncs
//!   have shown here: an absence counts as a deletion only where that sender
//!   showed the id before; cut to the ids the house still holds.
//!
//! The values come from the line (another member's sync) or the stored house,
//! so the rules read any JSON the way the web code did: what is no list
//! counts as none where the code tested for a list, and throws (TypeError)
//! where the code called a list's method on it. Sets cross as lists.

use serde_json::{json, Value};

use super::js::{self, arr, nullish, R};
use crate::cards::people::js::{self as pjs, type_err};
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

/// The names a plain object answers through its prototype (functions).
const PROTO_NAMES: [&str; 11] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "toLocaleString",
];

/// `MAX_LIST_DELETED`.
pub const MAX_DELETED: usize = 256;

/// The string members of a value that is a list, else none.
fn strings(v: Option<&Jv>, non_empty: bool) -> Vec<U16> {
    arr(v).map(|a| a.iter().filter_map(|x| x.as_str().filter(|s| !non_empty || !s.is_empty()).map(<[u16]>::to_vec)).collect()).unwrap_or_default()
}

/// A set of strings handed in as a list.
pub(crate) fn set_of(v: Option<&Jv>) -> Vec<U16> {
    let mut out: Vec<U16> = Vec::new();
    for x in strings(v, false) {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

fn has(set: &[U16], id: Option<&[u16]>) -> bool {
    id.is_some_and(|id| set.iter().any(|x| x == id))
}

/// `x?.id` when it is a string.
fn id_of(x: Option<&Jv>) -> Option<U16> {
    js::opt(x, "id").and_then(|v| v.as_str().map(<[u16]>::to_vec))
}

/// `(list ?? []).filter(…)` — a list, else (not nullish) a TypeError.
fn list_or_empty(v: Option<&Jv>) -> R<Vec<Jv>> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(_) => Err(type_err()),
    }
}

/// `[...(v ?? [])]`.
fn spread_or_empty(v: Option<&Jv>) -> R<Vec<Jv>> {
    if nullish(v) { Ok(Vec::new()) } else { js::iterate(v.unwrap()) }
}

/// `noteListDeleted(prev, ids)`.
pub fn note_deleted(prev: Option<&Jv>, ids: &[Jv]) -> Option<Jv> {
    let mut out = strings(prev, true);
    for id in ids {
        let Some(id) = id.as_str().filter(|s| !s.is_empty()) else { continue };
        if let Some(at) = out.iter().position(|x| x == id) {
            out.remove(at);
        }
        out.push(id.to_vec());
    }
    let kept: Vec<Jv> = out.split_off(out.len().saturating_sub(MAX_DELETED)).into_iter().map(Jv::Str).collect();
    (!kept.is_empty()).then_some(Jv::Arr(kept))
}

/// `withoutDeleted(list, deleted)`.
pub fn without(list: Option<&Jv>, deleted: &[U16]) -> R<Vec<Jv>> {
    Ok(list_or_empty(list)?.into_iter().filter(|x| !has(deleted, id_of(Some(x)).as_deref())).collect())
}

/// `roomsWithoutDeleted(rooms, deleted)`.
pub fn rooms_without(rooms: Option<&Jv>, deleted: &[U16]) -> R<Vec<Jv>> {
    if deleted.is_empty() {
        return spread_or_empty(rooms);
    }
    let mut out = Vec::new();
    for r in without(rooms, deleted)? {
        let chans = pjs::prop(Some(&r), "channels")?.cloned();
        let touched = arr(chans.as_ref()).is_some_and(|a| a.iter().any(|ch| has(deleted, id_of(Some(ch)).as_deref())));
        out.push(if touched { pjs::with_member(&r, "channels", Jv::Arr(without(chans.as_ref(), deleted)?)) } else { r });
    }
    Ok(out)
}

/// `listIdsOf(channels, rooms)`, in the set's order.
pub fn ids_of(channels: Option<&Jv>, rooms: Option<&Jv>) -> Vec<U16> {
    let mut out: Vec<U16> = Vec::new();
    let mut add = |list: Option<&Jv>| {
        for x in arr(list).into_iter().flatten() {
            if let Some(id) = id_of(Some(x)).filter(|s| !s.is_empty()) {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
        }
    };
    add(channels);
    if let Some(rs) = arr(rooms) {
        add(rooms);
        for r in rs {
            add(js::opt(Some(r), "channels").as_ref());
        }
    }
    out
}

/// `listEntriesNewToDevice(args)`.
pub fn new_to_device(lc: Option<&Jv>, lr: Option<&Jv>, ic: Option<&Jv>, ir: Option<&Jv>, deleted: &[U16]) -> R<Jv> {
    let mut held = ids_of(lc, lr);
    let fresh = |held: &[U16], x: Option<&Jv>| id_of(x).is_some_and(|id| !id.is_empty() && !held.contains(&id) && !deleted.contains(&id));
    let mut added = false;
    let mut channels = spread_or_empty(lc)?;
    for ch in spread_or_empty(ic)? {
        if !fresh(&held, Some(&ch)) {
            continue;
        }
        held.push(id_of(Some(&ch)).unwrap());
        channels.push(ch);
        added = true;
    }
    let incoming = spread_or_empty(ir)?;
    // `new Map(...)` by id: the last room with an id wins.
    let by_id = |id: &[u16]| incoming.iter().rev().find(|r| id_of(Some(r)).as_deref() == Some(id));
    let local = match lr {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(type_err()),
    };
    let mut rooms = Vec::with_capacity(local.len());
    for room in local {
        let inc = id_of(Some(&room)).and_then(|id| by_id(&id).cloned());
        let inc_ch = js::opt(inc.as_ref(), "channels");
        let extra: Vec<Jv> = list_or_empty(inc_ch.as_ref())?.into_iter().filter(|ch| fresh(&held, Some(ch))).collect();
        if extra.is_empty() {
            rooms.push(room);
            continue;
        }
        for ch in &extra {
            held.push(id_of(Some(ch)).unwrap());
        }
        added = true;
        let mut chans = spread_or_empty(pjs::prop(Some(&room), "channels")?)?;
        chans.extend(extra);
        rooms.push(pjs::with_member(&room, "channels", Jv::Arr(chans)));
    }
    for r in incoming.iter() {
        if !fresh(&held, Some(r)) {
            continue;
        }
        let chans = without(js::opt(Some(r), "channels").as_ref(), deleted)?;
        rooms.push(pjs::with_member(r, "channels", Jv::Arr(chans)));
        held.push(id_of(Some(r)).unwrap());
        added = true;
    }
    let mut o = JsObject::new();
    o.set("channels", Jv::Arr(channels));
    o.set("rooms", Jv::Arr(rooms));
    o.set("added", Jv::Bool(added));
    Ok(Jv::Obj(o))
}

/// `knownBy[sender]` as a set (none for a missing sender or record).
fn known_set(known_by: Option<&Jv>, sender: &[u16]) -> Vec<U16> {
    if sender.is_empty() || !pjs::truthy(known_by) || !js::is_object(known_by) {
        return Vec::new();
    }
    set_of(pjs::index(known_by, &String::from_utf16_lossy(sender)).ok().flatten().as_ref())
}

/// `removalsKnownToSender(removed, knownBy, sender, localRooms)`.
pub fn known_to_sender(channel_ids: &[U16], room_ids: &[U16], known_by: Option<&Jv>, sender: &[u16], local_rooms: Option<&Jv>) -> (Vec<U16>, Vec<U16>) {
    let known = known_set(known_by, sender);
    let rooms: Vec<U16> = room_ids.iter().filter(|id| known.contains(id)).cloned().collect();
    let mut gone: Vec<U16> = Vec::new();
    for r in arr(local_rooms).into_iter().flatten() {
        let Some(id) = id_of(Some(r)) else { continue };
        if !rooms.contains(&id) {
            continue;
        }
        gone.extend(ids_of(js::opt(Some(r), "channels").as_ref(), None));
    }
    let channels = channel_ids.iter().filter(|id| known.contains(id) || gone.contains(id)).cloned().collect();
    (channels, rooms)
}

/// `recordListKnownBy(prev, sender, may, incoming, held)`.
pub fn record_known_by(prev: Option<&Jv>, sender: &[u16], may: bool, incoming: &[U16], held: &[U16]) -> R<Option<Jv>> {
    let mut out: JsObject<Jv> = JsObject::new();
    // What `out.__proto__ = list` made the prototype (no own member).
    let mut proto: Option<Vec<U16>> = None;
    if pjs::truthy(prev) && js::is_object(prev) {
        for (dev, list) in prev.unwrap().spread().iter() {
            let Jv::Arr(_) = list else { continue };
            let kept: Vec<U16> = strings(Some(list), false).into_iter().filter(|x| held.contains(x)).collect();
            if kept.is_empty() {
                continue;
            }
            if dev == "__proto__" {
                proto = Some(kept);
            } else {
                out.set(dev, Jv::Arr(kept.into_iter().map(Jv::Str).collect()));
            }
        }
    }
    if !sender.is_empty() && may {
        let key = String::from_utf16_lossy(sender);
        let mut mine: Vec<U16> = if key == "__proto__" {
            // `new Set(out.__proto__)`: the plain prototype is not iterable.
            proto.clone().ok_or_else(type_err)?
        } else if !out.contains(&key) && PROTO_NAMES.contains(&key.as_str()) {
            // `new Set(out.toString)`: a function is not iterable.
            return Err(type_err());
        } else {
            set_of(out.get(&key))
        };
        for id in incoming {
            if held.contains(id) && !mine.contains(id) {
                mine.push(id.clone());
            }
        }
        if key != "__proto__" {
            if mine.is_empty() {
                out.remove(&key);
            } else {
                out.set(&key, Jv::Arr(mine.into_iter().map(Jv::Str).collect()));
            }
        }
    }
    Ok((!out.is_empty()).then_some(Jv::Obj(out)))
}

/// `listKnownByChanged`'s normal form of a record.
fn norm(v: Option<&Jv>) -> String {
    if !pjs::truthy(v) || !js::is_object(v) {
        return "{}".into();
    }
    let mut rows: Vec<(String, Vec<U16>)> = Vec::new();
    for (dev, list) in v.unwrap().spread().iter() {
        let Jv::Arr(_) = list else { continue };
        let mut ids = set_of(Some(list));
        if ids.is_empty() || dev == "__proto__" {
            continue;
        }
        ids.sort();
        rows.push((dev.to_string(), ids));
    }
    rows.sort_by(|a, b| u16s(&a.0).cmp(&u16s(&b.0)));
    let out = Jv::Arr(rows.into_iter().map(|(k, ids)| Jv::Arr(vec![js::s(&k), Jv::Arr(ids.into_iter().map(Jv::Str).collect())])).collect());
    out.text()
}

/// `sender` as a property name; a falsy one is none (`!sender`).
fn sender_of(v: Option<Jv>) -> U16 {
    if pjs::truthy(v.as_ref()) { js::string_of(v.as_ref()) } else { U16::new() }
}

/// The longest id a deleted list carries over the line (ids are short; a
/// flood of long junk is cut, never stored).
pub const MAX_DELETED_ID_LEN: usize = 200;

/// 4012ax: `listDeletedIds` as it travels to members — the text ids, doubles
/// out, the newest [`MAX_DELETED`], none longer than [`MAX_DELETED_ID_LEN`].
pub fn deleted_ids(v: Option<&Jv>) -> Vec<U16> {
    let all: Vec<U16> = set_of(v).into_iter().filter(|id| !id.is_empty() && id.len() <= MAX_DELETED_ID_LEN).collect();
    let skip = all.len().saturating_sub(MAX_DELETED);
    all.into_iter().skip(skip).collect()
}

/// 4012ax: what a sync deletes here — the absences it already deletes
/// (`removed`, the guards of 2957/3004) and every held entry its sender names
/// as deleted (`listDeletedIds`), when the sender may change that list. An
/// explicit deletion does not hang on the sender having shown the entry here
/// before, nor on the version: a deletion is final and its id is never reused.
fn deleted_by_sender(removed: Option<&Jv>, incoming: Option<&Jv>, may_channels: bool, may_rooms: bool, local_channels: Option<&Jv>, local_rooms: Option<&Jv>) -> Jv {
    let mut channels = set_of(js::opt(removed, "channelIds").as_ref());
    let mut rooms = set_of(js::opt(removed, "roomIds").as_ref());
    let room_ids: Vec<U16> = arr(local_rooms).into_iter().flatten().filter_map(|r| id_of(Some(r))).collect();
    let channel_ids = ids_of(local_channels, local_rooms);
    for id in deleted_ids(incoming) {
        if room_ids.contains(&id) {
            if may_rooms && !rooms.contains(&id) {
                rooms.push(id);
            }
        } else if channel_ids.contains(&id) && may_channels && !channels.contains(&id) {
            channels.push(id);
        }
    }
    let mut o = JsObject::new();
    o.set("channelIds", strs(channels));
    o.set("roomIds", strs(rooms));
    Jv::Obj(o)
}

/// 4713e: may the sender of a sync delete this held post? The rule of the
/// screen (`canManageSpaceEvent`, a post's trash button): the founder, an
/// admin, a device of my own account (`auth.founder/admin/self`), the post's
/// author (the same person in the roster, a sibling device counts), and for
/// a Termin (`badge: "event"`) a role with `createEvents`.
fn may_delete_post(post: &Jv, auth: Option<&Jv>, sender: Option<&Jv>, members: Option<&Jv>) -> R<bool> {
    let flag = |k: &str| matches!(js::opt(auth, k), Some(Jv::Bool(true)));
    if flag("founder") || flag("admin") || flag("self") {
        return Ok(true);
    }
    let author = js::opt(Some(post), "authorId");
    if let (Some(a @ Jv::Str(_)), Some(b @ Jv::Str(_))) = (author.as_ref(), sender) {
        if a.as_str() == b.as_str() && a.truthy() {
            return Ok(true);
        }
        if let Some(member) = super::sync::members::find(members, Some(a))? {
            if super::sync::members::has_device(&member, Some(b))? {
                return Ok(true);
            }
        }
    }
    let event = js::opt(Some(post), "badge").is_some_and(|b| b.is_str("event"));
    let perms = js::opt(auth, "perms");
    let may_events = arr(perms.as_ref()).is_some_and(|p| p.iter().any(|x| x.is_str("createEvents")));
    Ok(event && may_events)
}

/// 4713e: the ids of held posts a sync deletes — named in the sender's
/// `listDeletedIds` (as it travels, [`deleted_ids`]) and deletable by that
/// sender ([`may_delete_post`]). Posts merge as a union, so without this a
/// deletion never left the deleting device.
fn posts_deleted_by_sender(local: Option<&Jv>, incoming: Option<&Jv>, auth: Option<&Jv>, sender: Option<&Jv>, members: Option<&Jv>) -> R<Jv> {
    let named = deleted_ids(incoming);
    let mut out = Vec::new();
    if named.is_empty() {
        return Ok(Jv::Arr(out));
    }
    for p in arr(local).into_iter().flatten() {
        let Some(id) = id_of(Some(p)) else { continue };
        if named.contains(&id) && !out.iter().any(|x: &Jv| x.as_str() == Some(&id[..])) && may_delete_post(p, auth, sender, members)? {
            out.push(Jv::Str(id));
        }
    }
    Ok(Jv::Arr(out))
}

fn strs(v: Vec<U16>) -> Jv {
    Jv::Arr(v.into_iter().map(Jv::Str).collect())
}

pub fn query(op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        "noteDeleted" => {
            let prev = js::arg(m, "prev")?;
            let ids = js::need(m, "ids")?;
            js::answer(note_deleted(prev.as_ref(), &js::iterate(&ids)?))
        }
        "deletedSet" => json!(strs(set_of(js::arg(m, "record")?.as_ref())).text()),
        "deletedBySender" => {
            let (removed, incoming) = (js::arg(m, "removed")?, js::arg(m, "incoming")?);
            let (may_ch, may_rooms) = (js::boolean(m, "mayChannels")?, js::boolean(m, "mayRooms")?);
            let (lc, lr) = (js::arg(m, "localChannels")?, js::arg(m, "localRooms")?);
            json!(deleted_by_sender(removed.as_ref(), incoming.as_ref(), may_ch, may_rooms, lc.as_ref(), lr.as_ref()).text())
        }
        "postsDeletedBySender" => {
            let (local, incoming, auth) = (js::arg(m, "localPosts")?, js::arg(m, "incoming")?, js::arg(m, "auth")?);
            let (sender, members) = (js::arg(m, "sender")?, js::arg(m, "members")?);
            json!(posts_deleted_by_sender(local.as_ref(), incoming.as_ref(), auth.as_ref(), sender.as_ref(), members.as_ref())?.text())
        }
        "without" => {
            let list = js::arg(m, "list")?;
            let deleted = set_of(js::arg(m, "deleted")?.as_ref());
            json!(Jv::Arr(without(list.as_ref(), &deleted)?).text())
        }
        "roomsWithout" => {
            let rooms = js::arg(m, "rooms")?;
            let deleted = set_of(js::arg(m, "deleted")?.as_ref());
            json!(Jv::Arr(rooms_without(rooms.as_ref(), &deleted)?).text())
        }
        "newToDevice" => {
            let (lc, lr, ic, ir) = (js::arg(m, "localChannels")?, js::arg(m, "localRooms")?, js::arg(m, "incomingChannels")?, js::arg(m, "incomingRooms")?);
            let deleted = set_of(js::arg(m, "deleted")?.as_ref());
            json!(new_to_device(lc.as_ref(), lr.as_ref(), ic.as_ref(), ir.as_ref(), &deleted)?.text())
        }
        "idsOf" => {
            let (c, r) = (js::arg(m, "channels")?, js::arg(m, "rooms")?);
            json!(strs(ids_of(c.as_ref(), r.as_ref())).text())
        }
        "knownToSender" => {
            let removed = js::need(m, "removed")?;
            let known_by = js::arg(m, "knownBy")?;
            let sender = sender_of(js::arg(m, "sender")?);
            let rooms = js::arg(m, "localRooms")?;
            let ids = |k: &str| -> R<Vec<U16>> { Ok(js::iterate(&js::opt(Some(&removed), k).ok_or_else(type_err)?)?.into_iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect()) };
            let (c, r) = known_to_sender(&ids("channelIds")?, &ids("roomIds")?, known_by.as_ref(), &sender, rooms.as_ref());
            let mut o = JsObject::new();
            o.set("channelIds", strs(c));
            o.set("roomIds", strs(r));
            json!(Jv::Obj(o).text())
        }
        "recordKnownBy" => {
            let prev = js::arg(m, "prev")?;
            let sender = sender_of(js::arg(m, "sender")?);
            let may = js::boolean(m, "may")?;
            let incoming = set_of(js::arg(m, "incoming")?.as_ref());
            let held = set_of(js::arg(m, "held")?.as_ref());
            js::answer(record_known_by(prev.as_ref(), &sender, may, &incoming, &held)?)
        }
        "gained" => {
            let before = set_of(js::arg(m, "before")?.as_ref());
            let after = set_of(js::arg(m, "after")?.as_ref());
            json!(after.iter().any(|id| !before.contains(id)))
        }
        "knownByChanged" => {
            let (prev, next) = (js::arg(m, "prev")?, js::arg(m, "next")?);
            json!(norm(prev.as_ref()) != norm(next.as_ref()))
        }
        _ => return Err(super::unknown("lists", op)),
    })
}
