//! Who may hold what of a house (`spaces-domain.ts`, 237e/237g/238b/1221/
//! 3404/2945), moved into the core (4007a): the recipient filters a sync
//! runs before anything leaves this device — the roster (members only), the
//! posts (`canSeeContent`), the channels (`canSeeChannel`), the rooms (the
//! org tree's sight, `org-tree.ts`/`room-membership.ts`/`room-tree.ts`),
//! the reports (target role), a child's data (the child, its guardians, my
//! own devices) — and what the AUTHENTICATED sender of a received sync may
//! change here (`spaceSyncSenderAuthority`/`spaceSyncSenderMay`), asked
//! against this device's own roster and custom roles, never the body.
//!
//! The org tree here is the filter's own: the organisation chart on screen
//! (`buildOrgTree` in `org-tree.ts`, `canAccessRoom` in
//! `room-membership.ts`) still runs on the web and must give the same sight.

use super::ask::{Ask, Run};
use super::members::{self as mb, dot, elements, includes, opt, same, truthy};
use crate::jsv::jv::Jv;

/// A room id as a `Set`/`===` key: a primitive by value, an object or list by
/// the room it belongs to (JavaScript's identity — the one place the web code
/// met the same object again).
#[derive(Clone)]
enum RoomKey {
    Prim(Option<Jv>),
    Own(usize),
}

impl RoomKey {
    fn of(rooms: &[Jv], i: usize) -> crate::cards::house::js::R<RoomKey> {
        let id = dot(Some(&rooms[i]), "id")?;
        Ok(match id {
            Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => RoomKey::Own(i),
            other => RoomKey::Prim(other),
        })
    }

    /// `this === v` for a value read off a room (never the same object).
    fn is(&self, v: Option<&Jv>) -> bool {
        match self {
            RoomKey::Prim(p) => same(p.as_ref(), v),
            RoomKey::Own(_) => false,
        }
    }

    /// SameValueZero of two keys.
    fn eq(&self, o: &RoomKey) -> bool {
        match (self, o) {
            (RoomKey::Own(a), RoomKey::Own(b)) => a == b,
            (RoomKey::Prim(a), RoomKey::Prim(b)) => same(a.as_ref(), b.as_ref()),
            _ => false,
        }
    }
}

fn key_in(set: &[RoomKey], k: &RoomKey) -> bool {
    set.iter().any(|x| x.eq(k))
}

/// The members a filter starts from: `members ?? []` for a list method.
fn members_list(members: Option<&Jv>) -> crate::cards::house::js::R<Vec<Jv>> {
    mb::or_empty(members)
}

// ── reports, posts, channels, roster ───────────────────────────────────────

/// `!list || list.length === 0`.
fn empty(list: Option<&Jv>) -> Run<bool> {
    Ok(!truthy(list) || mb::length_is_zero(list)?)
}

/// `filterReportsForRecipient(reports, recipientId, members)` (238b).
pub fn reports(reports: Option<&Jv>, recipient: Option<&Jv>, members: Option<&Jv>) -> Run<Jv> {
    if empty(reports)? || !truthy(recipient) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let Some(me) = mb::find(members, recipient)? else { return Ok(Jv::Arr(Vec::new())) };
    let mut out = Vec::new();
    for r in elements(reports)? {
        let target = dot(Some(r), "targetRoleId")?;
        if target.is_some() && mb::has_role(&me, target.as_ref())? {
            out.push(r.clone());
        }
    }
    Ok(Jv::Arr(out))
}

/// The recipient's roles: its member's, a guest's when it is none.
fn recipient_roles(members: Option<&Jv>, recipient: Option<&Jv>) -> Run<Jv> {
    Ok(match mb::find(members, recipient)? {
        Some(m) => mb::role_list(&m)?,
        None => mb::guest_roles(),
    })
}

/// `filterPostsForRecipient(posts, recipientId, members)` (237e). 4699x: a
/// house appointment with `visibleToAll: false` goes whole only to its author
/// and its `people`; every other recipient gets its stub (`hide`) — the one
/// use of which is that its device drops the copy it may hold (as a hidden
/// RoomTask, 4894i). A stub itself is never passed on.
pub fn posts(posts: Option<&Jv>, recipient: Option<&Jv>, members: Option<&Jv>) -> Run<Jv> {
    posts_for(posts, recipient, members, true)
}

/// 4699x `keepPostsForMe(posts, me, members)`: what this device keeps after a
/// sync's union merge — the same sight as the sender's filter, a stub and a
/// hidden appointment not mine dropped.
pub fn posts_kept(posts: Option<&Jv>, me: Option<&Jv>, members: Option<&Jv>) -> Run<Jv> {
    posts_for(posts, me, members, false)
}

fn posts_for(posts: Option<&Jv>, recipient: Option<&Jv>, members: Option<&Jv>, stubs: bool) -> Run<Jv> {
    if empty(posts)? {
        return Ok(Jv::Arr(Vec::new()));
    }
    if !truthy(recipient) {
        return Ok(posts.unwrap().clone());
    }
    let roles = recipient_roles(members, recipient)?;
    let mut out = Vec::new();
    for p in elements(posts)? {
        // `p?.hide` — a post that is no object reads as before (237e).
        if matches!(opt(Some(p), "hide")?, Some(Jv::Bool(true))) {
            continue;
        }
        if hidden_event(p)? {
            if holds_whole(p, recipient, members)? {
                out.push(p.clone());
            } else if stubs {
                out.push(stub_of(p)?);
            }
            continue;
        }
        if mb::can_see_content(Some(&roles), p)? {
            out.push(p.clone());
        }
    }
    Ok(Jv::Arr(out))
}

/// A Termin shut to its author and its people (`visibleToAll === false`).
fn hidden_event(p: &Jv) -> Run<bool> {
    Ok(opt(Some(p), "badge")?.is_some_and(|b| b.is_str("event"))
        && matches!(opt(Some(p), "visibleToAll")?, Some(Jv::Bool(false))))
}

/// The recipient is the author or one of its people — the same person (a
/// sibling device of the roster counts).
fn holds_whole(p: &Jv, recipient: Option<&Jv>, members: Option<&Jv>) -> Run<bool> {
    let is = |id: Option<&Jv>| -> Run<bool> {
        if !truthy(id) {
            return Ok(false);
        }
        if same(id, recipient) {
            return Ok(true);
        }
        Ok(match mb::find(members, id)? {
            Some(m) => mb::has_device(&m, recipient)?,
            None => false,
        })
    };
    if is(dot(Some(p), "authorId")?.as_ref())? {
        return Ok(true);
    }
    if let Some(Jv::Arr(people)) = dot(Some(p), "people")? {
        for id in &people {
            if is(Some(id))? {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// `{id, badge: "event", hide: true}` — no title, no time, no people.
fn stub_of(p: &Jv) -> Run<Jv> {
    let mut o = crate::js::JsObject::new();
    o.set("id", dot(Some(p), "id")?.unwrap_or(Jv::Null));
    o.set("badge", Jv::s("event"));
    o.set("hide", Jv::Bool(true));
    Ok(Jv::Obj(o))
}

/// `filterChannelsForRecipient(channels, recipientId, members)` (237g).
pub fn channels(channels: Option<&Jv>, recipient: Option<&Jv>, members: Option<&Jv>) -> Run<Jv> {
    if empty(channels)? {
        return Ok(Jv::Arr(Vec::new()));
    }
    if !truthy(recipient) {
        return Ok(channels.unwrap().clone());
    }
    let roles = recipient_roles(members, recipient)?;
    let mut out = Vec::new();
    for c in elements(channels)? {
        if mb::can_see_channel(Some(&roles), c)? {
            out.push(c.clone());
        }
    }
    Ok(Jv::Arr(out))
}

/// `filterMembersForRecipient(members, recipientId)`: the whole roster to a
/// member (or one of its proven devices), none to anyone else.
pub fn members(members: Option<&Jv>, recipient: Option<&Jv>) -> Run<Jv> {
    let list = match members {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(m) => m.clone(),
    };
    if !truthy(recipient) {
        return Ok(Jv::Arr(Vec::new()));
    }
    Ok(if mb::is_member_device(Some(&list), recipient)? { list } else { Jv::Arr(Vec::new()) })
}

// ── rooms: the org tree's sight ────────────────────────────────────────────

/// One roster row as `filterRoomsForRecipient` hands it to the org tree.
struct TreeMember {
    device: Option<Jv>,
    role: Option<Jv>,
    roles: Jv,
    member_devices: Option<Jv>,
}

/// `getRoomChildren(rooms, parentId)`: the indices of the rooms whose
/// `parentRoomId ?? null` is `parentId`.
fn children(rooms: &[Jv], parent: &RoomKey) -> Run<Vec<usize>> {
    let mut out = Vec::new();
    for (i, r) in rooms.iter().enumerate() {
        let p = match dot(Some(r), "parentRoomId")? {
            None => Some(Jv::Null),
            other => other,
        };
        if parent.is(p.as_ref()) {
            out.push(i);
        }
    }
    Ok(out)
}

/// `findRoomById(rooms, id)`: the first room whose `id` is `id`.
fn find_room(rooms: &[Jv], id: &RoomKey) -> Run<Option<usize>> {
    for i in 0..rooms.len() {
        if RoomKey::of(rooms, i)?.eq(id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// A set of the values `new Set(…)`/`set.add` held (SameValueZero).
#[derive(Default)]
struct Bag(Vec<Option<Jv>>);

impl Bag {
    fn add(&mut self, v: Option<Jv>) {
        if !self.has(v.as_ref()) {
            self.0.push(v);
        }
    }
    fn has(&self, v: Option<&Jv>) -> bool {
        self.0.iter().any(|x| same(x.as_ref(), v))
    }
}

/// `rolesOf(member)` of `room-membership.ts` on a tree row.
fn roles_of(m: &TreeMember) -> Run<Jv> {
    let roles = &m.roles;
    if truthy(Some(roles)) && mb::length(Some(roles))? > 0.0 {
        return Ok(roles.clone());
    }
    Ok(if truthy(m.role.as_ref()) { Jv::Arr(vec![m.role.clone().unwrap()]) } else { Jv::Arr(Vec::new()) })
}

/// `levelAllowedSet(room, members)`: the room's person mask plus every
/// member carrying one of its `visibleRoles`.
fn level_allowed(room: &Jv, members: &[TreeMember]) -> Run<Bag> {
    let mut set = Bag::default();
    match dot(Some(room), "memberIds")? {
        None | Some(Jv::Null) => {}
        Some(ids) => {
            for x in mb::iterate(&ids)? {
                set.add(Some(x));
            }
        }
    }
    let visible = dot(Some(room), "visibleRoles")?;
    if truthy(visible.as_ref()) && mb::length(visible.as_ref())? > 0.0 {
        let visible = visible.unwrap();
        for m in members {
            let roles = roles_of(m)?;
            let mut hit = false;
            for r in elements(Some(&roles))? {
                if includes(&visible, Some(r))? {
                    hit = true;
                    break;
                }
            }
            if hit {
                set.add(m.device.clone());
            }
        }
    }
    Ok(set)
}

/// `getRoomAncestors(rooms, roomId)`: parent, grandparent, … up to the root,
/// a cycle or an unknown parent.
fn ancestors(rooms: &[Jv], id: &RoomKey) -> Run<Vec<usize>> {
    let mut out = Vec::new();
    let mut visited: Vec<Option<Jv>> = Vec::new();
    let mut cursor = find_room(rooms, id)?;
    while let Some(c) = cursor {
        if !truthy(Some(&rooms[c])) {
            break;
        }
        let parent = dot(Some(&rooms[c]), "parentRoomId")?;
        if !truthy(parent.as_ref()) {
            break;
        }
        if id.is(parent.as_ref()) || visited.iter().any(|v| same(v.as_ref(), parent.as_ref())) {
            break;
        }
        visited.push(parent.clone());
        let Some(p) = find_room(rooms, &RoomKey::Prim(parent))? else { break };
        out.push(p);
        cursor = Some(p);
    }
    Ok(out)
}

/// Is `id` the member `viewer` itself, or one of the devices its checked list
/// carries (7167)? A room made on a second device is its maker's on every one.
fn persons_device(members: &[TreeMember], viewer: Option<&Jv>, id: Option<&Jv>) -> Run<bool> {
    if !truthy(id) {
        return Ok(false);
    }
    if same(viewer, id) {
        return Ok(true);
    }
    let Some(m) = members.iter().find(|m| same(m.device.as_ref(), viewer)) else { return Ok(false) };
    match opt(m.member_devices.as_ref(), "devices")? {
        None | Some(Jv::Null) => Ok(false),
        d => {
            for x in elements(d.as_ref())? {
                if same(opt(Some(x), "deviceId")?.as_ref(), id) {
                    return Ok(true);
                }
            }
            Ok(false)
        }
    }
}

/// `canAccessRoom(rooms, room, deviceId, members)`: creator and moderator
/// always; anyone else through the person/role masks of the room and every
/// ancestor.
fn can_access(rooms: &[Jv], i: usize, device: Option<&Jv>, members: &[TreeMember]) -> Run<bool> {
    if !truthy(device) {
        return Ok(false);
    }
    let room = &rooms[i];
    for k in ["creatorId", "moderatorId"] {
        if persons_device(members, device, dot(Some(room), k)?.as_ref())? {
            return Ok(true);
        }
    }
    let id = RoomKey::of(rooms, i)?;
    let Some(first) = find_room(rooms, &id)? else { return Ok(false) };
    let mut mask = level_allowed(&rooms[first], members)?;
    for a in ancestors(rooms, &id)? {
        let next_mask = level_allowed(&rooms[a], members)?;
        mask = Bag(mask.0.into_iter().filter(|x| next_mask.has(x.as_ref())).collect());
        if mask.0.is_empty() {
            break;
        }
    }
    Ok(mask.has(device))
}

/// `buildOrgTree(rooms, …)` as the filter reads it: the keys of every room
/// the viewer sees, the sight cascading down the tree.
fn visible_rooms(rooms: &[Jv], viewer: Option<Jv>, members: &[TreeMember], founder: &Jv) -> Run<Vec<RoomKey>> {
    // `resolveViewerMemberId`: a sibling device sees as its member.
    let viewer = if !truthy(viewer.as_ref()) || members.iter().any(|m| same(m.device.as_ref(), viewer.as_ref())) {
        viewer
    } else {
        let mut found = None;
        for m in members {
            let devices = opt(m.member_devices.as_ref(), "devices")?;
            let hit = match devices {
                None | Some(Jv::Null) => false,
                d => {
                    let mut h = false;
                    for x in elements(d.as_ref())? {
                        if same(opt(Some(x), "deviceId")?.as_ref(), viewer.as_ref()) {
                            h = true;
                            break;
                        }
                    }
                    h
                }
            };
            if hit {
                found = Some(m.device.clone());
                break;
            }
        }
        match found {
            Some(Some(d)) if !matches!(d, Jv::Null) => Some(d),
            _ => viewer,
        }
    };
    let role = if truthy(viewer.as_ref()) {
        members.iter().find(|m| same(m.device.as_ref(), viewer.as_ref())).and_then(|m| m.role.clone())
    } else {
        None
    };
    let founder_or_admin = same(viewer.as_ref(), Some(founder)) || role.as_ref().is_some_and(|r| r.is_str("admin"));
    let house_member = truthy(viewer.as_ref()) && members.iter().any(|m| same(m.device.as_ref(), viewer.as_ref()));

    let mut visited: Vec<RoomKey> = Vec::new();
    let mut seen: Vec<RoomKey> = Vec::new();
    // Depth-first from the roots, as `recurse` walks.
    fn walk(
        rooms: &[Jv],
        parent: &RoomKey,
        visited: &mut Vec<RoomKey>,
        seen: &mut Vec<RoomKey>,
        sight: &mut dyn FnMut(usize) -> Run<bool>,
        members_view: &mut dyn FnMut(usize) -> Run<bool>,
    ) -> Run<()> {
        for i in children(rooms, parent)? {
            let key = RoomKey::of(rooms, i)?;
            if key_in(visited, &key) {
                continue;
            }
            visited.push(key.clone());
            if !sight(i)? {
                continue;
            }
            members_view(i)?;
            seen.push(key.clone());
            walk(rooms, &key, visited, seen, sight, members_view)?;
        }
        Ok(())
    }
    let mut sight = |i: usize| -> Run<bool> {
        let vis = dot(Some(&rooms[i]), "orgVisibility")?;
        let vis = match vis {
            Some(v) if v.is_str("all") => Jv::s("house_members"),
            None | Some(Jv::Null) => Jv::s("house_members"),
            Some(v) => v,
        };
        if founder_or_admin {
            return Ok(true);
        }
        if vis.is_str("none") {
            return Ok(false);
        }
        if vis.is_str("house_members") {
            return Ok(house_member);
        }
        can_access(rooms, i, viewer.as_ref(), members)
    };
    // `showMembers` is worked out for every node shown — its errors count.
    let mut members_view = |i: usize| -> Run<bool> { Ok(founder_or_admin || can_access(rooms, i, viewer.as_ref(), members)?) };
    walk(rooms, &RoomKey::Prim(Some(Jv::Null)), &mut visited, &mut seen, &mut sight, &mut members_view)?;
    Ok(seen)
}

/// `filterRoomsForRecipient(rooms, recipientId, members, founderId)`
/// (237g/1221): the rooms the recipient sees in the org tree, each with only
/// the channels its roles see.
pub fn rooms(rooms: Option<&Jv>, recipient: Option<&Jv>, members: Option<&Jv>, founder: Option<&Jv>) -> Run<Jv> {
    if empty(rooms)? {
        return Ok(Jv::Arr(Vec::new()));
    }
    if !truthy(recipient) {
        return Ok(rooms.unwrap().clone());
    }
    let viewer = match mb::find(members, recipient)? {
        Some(m) => match dot(Some(&m), "deviceId")? {
            None | Some(Jv::Null) => recipient.cloned(),
            d => d,
        },
        None => recipient.cloned(),
    };
    let mut rows = Vec::new();
    for m in members_list(members)? {
        rows.push(TreeMember {
            device: dot(Some(&m), "deviceId")?,
            role: dot(Some(&m), "role")?,
            roles: mb::role_list(&m)?,
            member_devices: dot(Some(&m), "memberDevices")?,
        });
    }
    let founder = match founder {
        None | Some(Jv::Null) => Jv::s(""),
        Some(f) => f.clone(),
    };
    let list = elements(rooms)?.clone();
    let seen = visible_rooms(&list, viewer.clone(), &rows, &founder)?;
    let roles = recipient_roles(members, viewer.as_ref())?;
    let mut out = Vec::new();
    for i in 0..list.len() {
        let r = &list[i];
        if !key_in(&seen, &RoomKey::of(&list, i)?) {
            continue;
        }
        let mut copy = r.spread();
        let mut kept = Vec::new();
        for ch in mb::or_empty(dot(Some(r), "channels")?.as_ref())? {
            if mb::can_see_channel(Some(&roles), &ch)? {
                kept.push(ch);
            }
        }
        copy.set("channels", Jv::Arr(kept));
        out.push(Jv::Obj(copy));
    }
    Ok(Jv::Arr(out))
}

// ── a child's data ─────────────────────────────────────────────────────────

/// `mayReceiveChildData(childId, recipientId, ctx)` (3404): the child itself
/// (any of its devices), its guardians as this device knows them
/// (`guardiansOf`, asked), my own other devices (`me`, only when given).
pub fn may_receive_child_data(ask: &mut Ask, child: Option<&Jv>, recipient: Option<&Jv>, members: Option<&Jv>, me: Option<&Jv>) -> Run<bool> {
    if !truthy(child) || !truthy(recipient) {
        return Ok(false);
    }
    let Some(rec) = mb::find(members, recipient)? else { return Ok(false) };
    if truthy(me) {
        if let Some(mine) = mb::find(members, me)? {
            if mb::has_device(&mine, recipient)? {
                return Ok(true);
            }
        }
    }
    if mb::has_device(&rec, child)? {
        return Ok(true);
    }
    // `guardiansOf(childId)` — a set of device ids.
    let child_text = match child {
        Some(Jv::Str(s)) => s.clone(),
        other => crate::cards::cooking::jsx::to_js_string(other),
    };
    let guardians: Vec<Jv> = ask.guardians(&child_text).into_iter().map(Jv::Str).collect();
    if guardians.is_empty() {
        return Ok(false);
    }
    let held = |v: Option<&Jv>| guardians.iter().any(|g| same(Some(g), v));
    if held(recipient) || held(dot(Some(&rec), "deviceId")?.as_ref()) {
        return Ok(true);
    }
    let devices = opt(dot(Some(&rec), "memberDevices")?.as_ref(), "devices")?;
    match devices {
        None | Some(Jv::Null) => Ok(false),
        d => {
            for x in elements(d.as_ref())? {
                let id = opt(Some(x), "deviceId")?;
                if truthy(id.as_ref()) && held(id.as_ref()) {
                    return Ok(true);
                }
            }
            Ok(false)
        }
    }
}

/// `filterChildConfigsForRecipient(configs, recipientId, ctx)` (3404).
pub fn child_configs(ask: &mut Ask, configs: Option<&Jv>, recipient: Option<&Jv>, members: Option<&Jv>, me: Option<&Jv>) -> Run<Jv> {
    if empty(configs)? {
        return Ok(Jv::Arr(Vec::new()));
    }
    let mut out = Vec::new();
    for c in elements(configs)? {
        if !truthy(Some(c)) {
            continue;
        }
        let child = dot(Some(c), "childId")?;
        if matches!(child, Some(Jv::Str(_))) && may_receive_child_data(ask, child.as_ref(), recipient, members, me)? {
            out.push(c.clone());
        }
    }
    Ok(Jv::Arr(out))
}

// ── the sender of a received sync ──────────────────────────────────────────

/// `spaceSyncSenderAuthority(input)` (2945/3510dm): founder (the stored
/// founder, one of its devices, the founder role, a house node), admin, my
/// own device, the primary role, and the rights and settings sections of the
/// sender's custom roles. Sets cross as lists in their order.
pub fn sender_authority(input: &Jv) -> Run<Jv> {
    let get = |k: &str| dot(Some(input), k);
    let sender = match get("senderDeviceId")? {
        None | Some(Jv::Null) => Jv::s(""),
        Some(s) => s,
    };
    let members = match get("members")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(m) => m,
    };
    let sender_member = if truthy(Some(&sender)) { mb::find(Some(&members), Some(&sender))? } else { None };
    let roles = match &sender_member {
        Some(m) => mb::role_list(m)?,
        None => Jv::Arr(Vec::new()),
    };
    let founder_id = get("founderId")?;
    let founder_member = if truthy(founder_id.as_ref()) { mb::find(Some(&members), founder_id.as_ref())? } else { None };
    let founder = truthy(Some(&sender))
        && (same(Some(&sender), founder_id.as_ref())
            || match &founder_member {
                Some(f) => mb::has_device(f, Some(&sender))?,
                None => false,
            }
            || includes(&roles, Some(&Jv::s("founder")))?
            || match get("houseNodeIds")? {
                None | Some(Jv::Null) => false,
                Some(n) => includes(&n, Some(&sender))?,
            });
    let admin = includes(&roles, Some(&Jv::s("admin")))?;
    let my = get("myDeviceId")?;
    let my_member = if truthy(my.as_ref()) { mb::find(Some(&members), my.as_ref())? } else { None };
    let own = truthy(Some(&sender))
        && truthy(my.as_ref())
        && (same(Some(&sender), my.as_ref())
            || match &my_member {
                Some(m) => mb::has_device(m, Some(&sender))?,
                None => false,
            });
    let mut perms: Vec<Jv> = Vec::new();
    let mut sections: Vec<Jv> = Vec::new();
    let custom = match get("customRoles")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(c) => mb::iterate(&c)?,
    };
    for cr in &custom {
        if !truthy(Some(cr)) || !includes(&roles, dot(Some(cr), "name")?.as_ref())? {
            continue;
        }
        let p = dot(Some(cr), "permissions")?;
        if !truthy(p.as_ref()) {
            continue;
        }
        let p = p.unwrap();
        for (k, v) in entries(&p) {
            let k = Jv::s(&k);
            if matches!(v, Jv::Bool(true)) && !perms.contains(&k) {
                perms.push(k);
            }
        }
        if truthy(dot(Some(&p), "viewSettings")?.as_ref()) {
            if let Some(Jv::Arr(secs)) = dot(Some(&p), "visibleSettingsSections")? {
                for sec in secs {
                    if matches!(sec, Jv::Str(_)) && !sections.iter().any(|x| x == &sec) {
                        sections.push(sec);
                    }
                }
            }
        }
    }
    let role = if founder {
        Jv::s("founder")
    } else if truthy(mb::dot(Some(&roles), "length")?.as_ref()) {
        mb::string_of(Some(&mb::primary_role(&roles)?))
    } else {
        Jv::s("guest")
    };
    let mut out = Jv::obj();
    out.set("founder", Jv::Bool(founder));
    out.set("admin", Jv::Bool(admin));
    out.set("self", Jv::Bool(own));
    out.set("role", role);
    out.set("perms", Jv::Arr(perms));
    out.set("sections", Jv::Arr(sections));
    Ok(Jv::Obj(out))
}

/// `Object.entries(v)` of a truthy value: an object's own members, a list's
/// or a string's indices; a number or `true` has none.
fn entries(v: &Jv) -> Vec<(String, Jv)> {
    match v {
        Jv::Obj(o) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
        Jv::Arr(a) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        Jv::Str(s) => s.iter().enumerate().map(|(i, u)| (i.to_string(), Jv::Str(vec![*u]))).collect(),
        _ => Vec::new(),
    }
}

/// `spaceSyncSenderMay(auth, field)`: founder, admin and my own devices
/// change everything — but no one but founder and own devices the
/// founder's choice for his account's end; anyone else what a custom role
/// grants. (The founder's last-seen stamp is gone, 6189.)
pub fn sender_may(auth: &Jv, field: &str) -> bool {
    let flag = |k: &str| truthy(auth.get(k));
    let in_list = |k: &str, x: &str| matches!(auth.get(k), Some(Jv::Arr(a)) if a.iter().any(|v| v.is_str(x)));
    if flag("self") || flag("founder") {
        return true;
    }
    if field == "founderGoneAction" {
        return false;
    }
    if flag("admin") {
        return true;
    }
    match field {
        "identity" => in_list("sections", "appearance"),
        "tags" => in_list("sections", "tags"),
        "visibility" => in_list("sections", "visibility"),
        "joinIdentity" => in_list("sections", "joinIdentity"),
        "restrictReactions" => in_list("perms", "manageRoles"),
        "channels" => in_list("perms", "manageChats"),
        "schedule" => in_list("perms", "manageSchedule"),
        // 5947: whose tombstones on other members the roster merge takes.
        "removals" => in_list("perms", "removeMembers"),
        // 5948: whose new members the roster merge takes.
        "adds" => in_list("perms", "inviteMembers"),
        _ => false,
    }
}
