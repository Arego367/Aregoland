//! A house's rooms (card 6 6.34, 1195b/1195d/187j), moved into the core
//! (4013a): the tree the flat `Space.rooms` list makes through
//! `parentRoomId` (`room-tree.ts`: children, lookup, descendants, ancestors,
//! the check of a new parent) and the sight of a room (`room-membership.ts`:
//! the person mask `memberIds` plus the role mask `visibleRoles`, cut along
//! every parent; creator and moderator always see their own room).
//!
//! Every list a function hands back is a list of PLACES in the list it got:
//! the web returns the caller's own room and member objects, and the adapter
//! maps the places back onto them. A mask answers as the values of its set in
//! their order. Broken data — a cycle, a self loop, a parent the house does
//! not hold, a room of another house — ends a walk; it never hangs one.
//!
//! The recipient filter of a house sync (`audience.rs`) walks the same tree
//! for the org chart's sight; it reads the roster's roles through
//! `memberRoleList` before the walk, these functions read a member's roles
//! only where a room lists `visibleRoles`, as `room-membership.ts` did.

use std::collections::{HashMap, HashSet};

use serde_json::Value;

use super::ask::Run;
use super::members::{dot, elements, includes, same, truthy};
use super::{arg, text};
use crate::cards::house::js;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

/// A primitive as a hash key with `===` between JSON values: two strings by
/// their units, two numbers by value (`0 === -0`), and so on. An object or
/// list has none — it is never `===` to anything JSON made.
#[derive(Clone, PartialEq, Eq, Hash)]
enum Pk {
    Undef,
    Null,
    Bool(bool),
    Num(u64),
    Str(Vec<u16>),
}

fn pk(v: Option<&Jv>) -> Option<Pk> {
    Some(match v {
        None => Pk::Undef,
        Some(Jv::Null) => Pk::Null,
        Some(Jv::Bool(b)) => Pk::Bool(*b),
        Some(Jv::Num(n)) if n.is_nan() => return None,
        Some(Jv::Num(n)) => Pk::Num(if *n == 0.0 { 0 } else { n.to_bits() }),
        Some(Jv::Str(s)) => Pk::Str(s.clone()),
        Some(_) => return None,
    })
}

/// A value as a `Set` key: a primitive by value, an id object by the room
/// it was read off (the only way the same object comes back), or an object
/// handed in through JSON (no room's).
#[derive(Clone, PartialEq, Eq, Hash)]
enum Key {
    Prim(Pk),
    Own(usize),
    Foreign,
}

impl Key {
    /// An argument or a value read off a room.
    fn of_value(v: Option<&Jv>) -> Key {
        pk(v).map_or(Key::Foreign, Key::Prim)
    }
    /// `this === v`.
    fn is(&self, v: Option<&Jv>) -> bool {
        match (self, pk(v)) {
            (Key::Prim(a), Some(b)) => *a == b,
            _ => false,
        }
    }
}

/// `new Set()` of keys.
#[derive(Default)]
struct Seen(HashSet<Key>);

impl Seen {
    fn has(&self, k: &Key) -> bool {
        !matches!(k, Key::Foreign) && self.0.contains(k)
    }
    fn add(&mut self, k: Key) {
        self.0.insert(k);
    }
}

/// `new Set()` of values in their order (SameValueZero; two objects are
/// never the same).
#[derive(Default)]
struct Bag {
    order: Vec<Option<Jv>>,
    keys: HashSet<Pk>,
}

impl Bag {
    fn add(&mut self, v: Option<Jv>) {
        match pk(v.as_ref()) {
            Some(k) => {
                if self.keys.insert(k) {
                    self.order.push(v);
                }
            }
            None => self.order.push(v),
        }
    }
    fn has(&self, v: Option<&Jv>) -> bool {
        pk(v).is_some_and(|k| self.keys.contains(&k))
    }
    fn is_empty(&self) -> bool {
        self.order.is_empty()
    }
    /// The values `keep` holds too, in this set's order.
    fn cut(self, keep: &Bag) -> Bag {
        let mut out = Bag::default();
        for v in self.order {
            if keep.has(v.as_ref()) {
                out.add(v);
            }
        }
        out
    }
}

/// The rooms list read once: the first room of each id, the rooms under each
/// parent, and the first room the web could not read (`null`: `r.id`
/// throws). The web's `find` throws only when it reaches that room before a
/// match, its `filter` always — so do these.
struct Idx<'a> {
    rooms: &'a [Jv],
    first: HashMap<Pk, usize>,
    kids: HashMap<Pk, Vec<usize>>,
    bad: Option<usize>,
}

impl<'a> Idx<'a> {
    fn new(rooms: &'a [Jv]) -> Run<Idx<'a>> {
        let (mut first, mut kids, mut bad) = (HashMap::new(), HashMap::<Pk, Vec<usize>>::new(), None);
        for (i, r) in rooms.iter().enumerate() {
            let id = match dot(Some(r), "id") {
                Ok(v) => v,
                Err(_) => {
                    bad = Some(i);
                    break;
                }
            };
            if let Some(k) = pk(id.as_ref()) {
                first.entry(k).or_insert(i);
            }
            let p = match dot(Some(r), "parentRoomId")? {
                None | Some(Jv::Null) => Some(Pk::Null),
                other => pk(other.as_ref()),
            };
            if let Some(p) = p {
                kids.entry(p).or_default().push(i);
            }
        }
        Ok(Idx { rooms, first, kids, bad })
    }

    fn room(&self, i: usize) -> &'a Jv {
        &self.rooms[i]
    }

    /// `rooms[i].id` as a key.
    fn key(&self, i: usize) -> Run<Key> {
        Ok(match dot(Some(&self.rooms[i]), "id")? {
            Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => Key::Own(i),
            other => Key::of_value(other.as_ref()),
        })
    }

    fn throws(&self) -> Run<()> {
        match self.bad {
            Some(_) => Err(crate::cards::people::js::type_err().into()),
            None => Ok(()),
        }
    }

    /// `getRoomChildren(rooms, parentId)`: the places of the rooms whose
    /// `parentRoomId ?? null` is `parentId`.
    fn children(&self, parent: &Key) -> Run<Vec<usize>> {
        self.throws()?;
        Ok(match parent {
            Key::Prim(p) => self.kids.get(p).cloned().unwrap_or_default(),
            _ => Vec::new(),
        })
    }

    /// `findRoomById(rooms, roomId)`: the first room whose `id` is `roomId`.
    fn find(&self, id: &Key) -> Run<Option<usize>> {
        let hit = match id {
            Key::Prim(p) => self.first.get(p).copied(),
            _ => None,
        };
        match (hit, self.bad) {
            (Some(i), Some(b)) if i < b => Ok(Some(i)),
            (_, Some(_)) => Err(crate::cards::people::js::type_err().into()),
            (hit, None) => Ok(hit),
        }
    }
}

/// `getRoomDescendants(rooms, roomId)`: pre-order, each room once.
fn descendants(x: &Idx, id: &Key) -> Run<Vec<usize>> {
    let mut out = Vec::new();
    let mut visited = Seen::default();
    visited.add(id.clone());
    let mut stack = vec![id.clone()];
    while let Some(current) = stack.pop() {
        for i in x.children(&current)? {
            let k = x.key(i)?;
            if visited.has(&k) {
                continue;
            }
            visited.add(k.clone());
            out.push(i);
            stack.push(k);
        }
    }
    Ok(out)
}

/// `getRoomAncestors(rooms, roomId)`: the parent first, up to the root, a
/// cycle or a parent the list does not hold.
fn ancestors(x: &Idx, id: &Key) -> Run<Vec<usize>> {
    let mut out = Vec::new();
    let mut visited = Seen::default();
    visited.add(id.clone());
    let mut cursor = x.find(id)?;
    while let Some(c) = cursor {
        if !truthy(Some(x.room(c))) {
            break;
        }
        let parent = dot(Some(x.room(c)), "parentRoomId")?;
        if !truthy(parent.as_ref()) {
            break;
        }
        let pk = Key::of_value(parent.as_ref());
        if visited.has(&pk) {
            break;
        }
        visited.add(pk.clone());
        let Some(p) = x.find(&pk)? else { break };
        out.push(p);
        cursor = Some(p);
    }
    Ok(out)
}

/// `validateRoomParent(rooms, spaceId, roomId, parentRoomId)`: `None` = the
/// parent is fine.
fn parent_error(rooms: Option<&Jv>, space: Option<&Jv>, room: Option<&Jv>, parent: Option<&Jv>) -> Run<Option<&'static str>> {
    if !truthy(parent) {
        return Ok(None);
    }
    if truthy(room) && same(parent, room) {
        return Ok(Some("self_parent"));
    }
    let list = elements(rooms)?;
    let x = Idx::new(list)?;
    let pk = Key::of_value(parent);
    let Some(p) = x.find(&pk)? else { return Ok(Some("unknown_parent")) };
    if !truthy(Some(x.room(p))) {
        return Ok(Some("unknown_parent"));
    }
    if !same(dot(Some(x.room(p)), "spaceId")?.as_ref(), space) {
        return Ok(Some("cross_space"));
    }
    if truthy(room) {
        for d in descendants(&x, &Key::of_value(room))? {
            if pk.is(dot(Some(x.room(d)), "id")?.as_ref()) {
                return Ok(Some("cycle"));
            }
        }
    }
    Ok(None)
}

/// `rolesOf(member)`: `roles` when it has a length, else `[role]` or none.
fn roles_of(m: &Jv) -> Run<Jv> {
    let roles = dot(Some(m), "roles")?;
    if truthy(roles.as_ref()) && crate::cards::people::js::number(dot(roles.as_ref(), "length")?.as_ref()) > 0.0 {
        return Ok(roles.unwrap());
    }
    let role = dot(Some(m), "role")?;
    Ok(if truthy(role.as_ref()) { Jv::Arr(vec![role.unwrap()]) } else { Jv::Arr(Vec::new()) })
}

/// `for (const m of members)` over what the caller handed in.
fn each(members: Option<&Jv>) -> Run<Vec<Jv>> {
    match members {
        Some(v) => Ok(js::iterate(v)?),
        None => Err(crate::cards::people::js::type_err().into()),
    }
}

/// `levelAllowedSet(room, members)`: the room's person mask plus every member
/// holding one of its `visibleRoles` (only when `members` is given).
fn level_allowed(room: &Jv, members: Option<&Jv>) -> Run<Bag> {
    let mut set = Bag::default();
    match dot(Some(room), "memberIds")? {
        None | Some(Jv::Null) => {}
        Some(ids) => {
            for x in js::iterate(&ids)? {
                set.add(Some(x));
            }
        }
    }
    let visible = dot(Some(room), "visibleRoles")?;
    if truthy(members)
        && truthy(visible.as_ref())
        && crate::cards::people::js::number(dot(visible.as_ref(), "length")?.as_ref()) > 0.0
    {
        let visible = visible.unwrap();
        for m in each(members)? {
            let roles = roles_of(&m)?;
            let mut hit = false;
            for r in elements(Some(&roles))? {
                if includes(&visible, Some(r))? {
                    hit = true;
                    break;
                }
            }
            if hit {
                set.add(dot(Some(&m), "deviceId")?);
            }
        }
    }
    Ok(set)
}

/// `getRoomPrivacyMaskIntersection(rooms, roomId, members)`.
fn mask(x: &Idx, id: &Key, members: Option<&Jv>) -> Run<Bag> {
    let Some(first) = x.find(id)? else { return Ok(Bag::default()) };
    if !truthy(Some(x.room(first))) {
        return Ok(Bag::default());
    }
    let mut cut = level_allowed(x.room(first), members)?;
    for a in ancestors(x, id)? {
        let next = level_allowed(x.room(a), members)?;
        cut = cut.cut(&next);
        if cut.is_empty() {
            break;
        }
    }
    Ok(cut)
}

/// `canAccessRoom(rooms, room, deviceId, members)`; `at` = the room's place
/// in `rooms` when it is one of them. The right is the person's (7167): the
/// asking device, and the device that made the room, each count as the member
/// whose checked device list carries them.
pub(in crate::cards::house) fn can_access(rooms: Option<&Jv>, room: &Jv, at: Option<usize>, device: Option<&Jv>, members: Option<&Jv>) -> Run<bool> {
    if !truthy(device) {
        return Ok(false);
    }
    let list = members.filter(|m| truthy(Some(m)));
    for k in ["creatorId", "moderatorId"] {
        if super::members::same_person(list, device, dot(Some(room), k)?.as_ref())? {
            return Ok(true);
        }
    }
    let person = match list {
        Some(_) => org_viewer(device.cloned(), list)?,
        None => device.cloned(),
    };
    let x = Idx::new(elements(rooms)?)?;
    let id = match at {
        Some(i) => x.key(i)?,
        None => Key::of_value(dot(Some(room), "id")?.as_ref()),
    };
    Ok(mask(&x, &id, members)?.has(person.as_ref()))
}

/// `getRoomEffectiveMembers(rooms, roomId, spaceMembers)`: the places of the
/// members the mask lets in.
fn effective(x: &Idx, id: &Key, members: Option<&Jv>) -> Run<Vec<usize>> {
    let cut = mask(x, id, members)?;
    if cut.is_empty() {
        return Ok(Vec::new());
    }
    let list = elements(members)?;
    let mut out = Vec::new();
    for (i, m) in list.iter().enumerate() {
        if cut.has(dot(Some(m), "deviceId")?.as_ref()) {
            out.push(i);
        }
    }
    Ok(out)
}

/// `effectiveOrgVisibility(value)` (1210): the legacy `all` is
/// `house_members`, an absent or `null` value the default `house_members`;
/// any other value stays as it is.
fn org_visibility(v: Option<Jv>) -> Jv {
    match v {
        Some(v) if v.is_str("all") => Jv::s("house_members"),
        None | Some(Jv::Null) => Jv::s("house_members"),
        Some(v) => v,
    }
}

/// `resolveViewerMemberId(viewerDeviceId, spaceMembers)` (1221): a member
/// sees as itself, a sibling device as the member whose checked device list
/// carries it, anyone else keeps its own id (a guest's sight).
fn org_viewer(viewer: Option<Jv>, members: Option<&Jv>) -> Run<Option<Jv>> {
    if !truthy(viewer.as_ref()) {
        return Ok(viewer);
    }
    let list = elements(members)?;
    for m in list {
        if same(dot(Some(m), "deviceId")?.as_ref(), viewer.as_ref()) {
            return Ok(viewer);
        }
    }
    for m in list {
        let devices = super::members::opt(dot(Some(m), "memberDevices")?.as_ref(), "devices")?;
        let carried = match devices {
            None | Some(Jv::Null) => false,
            d => {
                let mut hit = false;
                for x in elements(d.as_ref())? {
                    if same(super::members::opt(Some(x), "deviceId")?.as_ref(), viewer.as_ref()) {
                        hit = true;
                        break;
                    }
                }
                hit
            }
        };
        if carried {
            return Ok(match dot(Some(m), "deviceId")? {
                None | Some(Jv::Null) => viewer,
                d => d,
            });
        }
    }
    Ok(viewer)
}

/// `buildOrgTree(rooms, {viewerDeviceId, spaceMembers, founderId})`
/// (1196b/1210/1221; card 6 6.70): the org chart the viewer sees, depth first
/// from the root rooms. The founder and an admin see every room; otherwise a
/// room on `none` is hidden, on `house_members` it shows to members, on
/// anything else to who may enter it (`canAccessRoom`). A hidden room hides
/// its whole subtree; each room id is walked once. `showMembers` = founder,
/// admin, or who may enter the room. A node names its room by its place.
fn org_tree(rooms_arg: Option<&Jv>, viewer: Option<Jv>, members: Option<&Jv>, founder: Option<&Jv>) -> Run<Jv> {
    let viewer = org_viewer(viewer, members)?;
    let mut role = None;
    let mut house_member = false;
    if truthy(viewer.as_ref()) {
        for m in elements(members)? {
            if same(dot(Some(m), "deviceId")?.as_ref(), viewer.as_ref()) {
                role = dot(Some(m), "role")?;
                house_member = true;
                break;
            }
        }
    }
    let all = same(viewer.as_ref(), founder) || role.as_ref().is_some_and(|r| r.is_str("admin"));
    let rooms = elements(rooms_arg)?;
    let x = Idx::new(rooms)?;
    // `rooms.indexOf(room)`: an object is its own place, a primitive the
    // first place holding the same value.
    let place = |i: usize| -> usize {
        match &rooms[i] {
            Jv::Obj(_) | Jv::Arr(_) => i,
            r => rooms.iter().position(|o| !matches!(o, Jv::Obj(_) | Jv::Arr(_)) && same(Some(o), Some(r))).unwrap_or(i),
        }
    };
    let enter = |i: usize| -> Run<bool> {
        let at = place(i);
        can_access(rooms_arg, &rooms[at], Some(at), viewer.as_ref(), members)
    };
    let mut visited = Seen::default();
    fn walk(
        x: &Idx,
        parent: &Key,
        depth: f64,
        visited: &mut Seen,
        all: bool,
        house_member: bool,
        enter: &dyn Fn(usize) -> Run<bool>,
    ) -> Run<Jv> {
        let mut out = Vec::new();
        for i in x.children(parent)? {
            let key = x.key(i)?;
            if visited.has(&key) {
                continue;
            }
            visited.add(key);
            let room = x.room(i);
            let visibility = org_visibility(dot(Some(room), "orgVisibility")?);
            let shown = if all {
                true
            } else if visibility.is_str("none") {
                false
            } else if visibility.is_str("house_members") {
                house_member
            } else {
                enter(i)?
            };
            if !shown {
                continue;
            }
            let show_members = all || enter(i)?;
            let below = Key::of_value(dot(Some(room), "id")?.as_ref());
            let children = walk(x, &below, depth + 1.0, visited, all, house_member, enter)?;
            let mut node = Jv::obj();
            node.set("at", Jv::Num(i as f64));
            node.set("depth", Jv::Num(depth));
            node.set("visibility", visibility);
            node.set("showMembers", Jv::Bool(show_members));
            node.set("children", children);
            out.push(Jv::Obj(node));
        }
        Ok(Jv::Arr(out))
    }
    walk(&x, &Key::Prim(Pk::Null), 0.0, &mut visited, all, house_member, &enter)
}

fn places(v: Vec<usize>) -> Jv {
    Jv::Arr(v.into_iter().map(|i| Jv::Num(i as f64)).collect())
}

/// The rooms list of a call (`rooms.filter`/`rooms.find` throw on anything
/// that is no array).
fn rooms_of(m: &mut Members) -> Run<Vec<Jv>> {
    let v = arg(m, "rooms")?;
    Ok(elements(v.as_ref())?.clone())
}

/// The pair rooms with every other member of a group's list
/// (`memberRoomIdsOf`, 1188/2943dp): `[me, other].sort().join(":")`, once
/// each, in list order.
fn member_rooms(members: Option<&Jv>, me: Option<&Jv>) -> Run<Jv> {
    let mut out: Vec<Vec<u16>> = Vec::new();
    for m in each(members)? {
        let dev = match &m {
            Jv::Null => None,
            other => dot(Some(other), "deviceId")?,
        };
        if !truthy(dev.as_ref()) || same(dev.as_ref(), me) {
            continue;
        }
        let mut pair = [me.cloned(), dev];
        // `Array.prototype.sort` without a compare: `undefined` last, the
        // rest by `String(x)` in UTF-16 units.
        let key = |v: &Option<Jv>| (v.is_none(), js::string_of(v.as_ref()));
        pair.sort_by(|a, b| key(a).cmp(&key(b)));
        let part = |v: &Option<Jv>| match v {
            None | Some(Jv::Null) => Vec::new(),
            Some(x) => js::string_of(Some(x)),
        };
        let mut room = part(&pair[0]);
        room.extend(u16s(":"));
        room.extend(part(&pair[1]));
        if !out.contains(&room) {
            out.push(room);
        }
    }
    Ok(Jv::Arr(out.into_iter().map(Jv::Str).collect()))
}

/// The ops of this file.
pub const OPS: [&str; 11] = [
    "getRoomChildren", "findRoomById", "getRoomDescendants", "getRoomAncestors", "validateRoomParent",
    "getRoomPrivacyMaskIntersection", "canAccessRoom", "getRoomEffectiveMembers", "memberRoomIdsOf",
    "buildOrgTree", "effectiveOrgVisibility",
];

/// The ops of this file (`None` = not one of them).
pub fn run(op: &str, m: &mut Members) -> Option<Run<Value>> {
    if !OPS.contains(&op) {
        return None;
    }
    Some(op_of(op, m))
}

fn op_of(op: &str, m: &mut Members) -> Run<Value> {
        Ok(match op {
            "getRoomChildren" => {
                let rooms = rooms_of(m)?;
                let parent = Key::of_value(arg(m, "parentId")?.as_ref());
                text(places(Idx::new(&rooms)?.children(&parent)?))
            }
            "findRoomById" => {
                let rooms = rooms_of(m)?;
                let id = Key::of_value(arg(m, "roomId")?.as_ref());
                text(Jv::Num(Idx::new(&rooms)?.find(&id)?.map_or(-1.0, |i| i as f64)))
            }
            "getRoomDescendants" => {
                let rooms = rooms_of(m)?;
                let id = Key::of_value(arg(m, "roomId")?.as_ref());
                text(places(descendants(&Idx::new(&rooms)?, &id)?))
            }
            "getRoomAncestors" => {
                let rooms = rooms_of(m)?;
                let id = Key::of_value(arg(m, "roomId")?.as_ref());
                text(places(ancestors(&Idx::new(&rooms)?, &id)?))
            }
            "validateRoomParent" => {
                let rooms = arg(m, "rooms")?;
                let (space, room, parent) = (arg(m, "spaceId")?, arg(m, "roomId")?, arg(m, "parentRoomId")?);
                text(match parent_error(rooms.as_ref(), space.as_ref(), room.as_ref(), parent.as_ref())? {
                    Some(e) => js::s(e),
                    None => Jv::Null,
                })
            }
            "getRoomPrivacyMaskIntersection" => {
                let rooms = rooms_of(m)?;
                let id = Key::of_value(arg(m, "roomId")?.as_ref());
                let members = arg(m, "members")?;
                let cut = mask(&Idx::new(&rooms)?, &id, members.as_ref())?;
                text(Jv::Arr(cut.order.into_iter().map(|v| v.unwrap_or(Jv::Null)).collect()))
            }
            "canAccessRoom" => {
                let rooms = arg(m, "rooms")?;
                let (at, room) = (arg(m, "at")?, arg(m, "room")?);
                let (device, members) = (arg(m, "deviceId")?, arg(m, "members")?);
                let list = match &rooms {
                    Some(Jv::Arr(a)) => a.as_slice(),
                    _ => &[],
                };
                let at = match at {
                    Some(Jv::Num(n)) if n >= 0.0 && n.fract() == 0.0 && (n as usize) < list.len() => Some(n as usize),
                    _ => None,
                };
                // An absent room reads like `null`: `room.creatorId` throws.
                let room = match at {
                    Some(i) => list[i].clone(),
                    None => room.unwrap_or(Jv::Null),
                };
                Value::Bool(can_access(rooms.as_ref(), &room, at, device.as_ref(), members.as_ref())?)
            }
            "getRoomEffectiveMembers" => {
                let rooms = rooms_of(m)?;
                let id = Key::of_value(arg(m, "roomId")?.as_ref());
                let members = arg(m, "spaceMembers")?;
                text(places(effective(&Idx::new(&rooms)?, &id, members.as_ref())?))
            }
            "buildOrgTree" => {
                let rooms = arg(m, "rooms")?;
                let (viewer, members, founder) = (arg(m, "viewerDeviceId")?, arg(m, "spaceMembers")?, arg(m, "founderId")?);
                text(org_tree(rooms.as_ref(), viewer, members.as_ref(), founder.as_ref())?)
            }
            "effectiveOrgVisibility" => text(org_visibility(arg(m, "value")?)),
            "memberRoomIdsOf" => {
                let (members, me) = (arg(m, "members")?, arg(m, "myDeviceId")?);
                text(member_rooms(members.as_ref(), me.as_ref())?)
            }
            _ => unreachable!("rooms: {op} is in OPS"),
        })
}
