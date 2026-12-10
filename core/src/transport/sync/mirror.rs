//! The chat mirror's rules (5985h; TS `chat-mirror-rules.ts`, asked by
//! `chat-mirror-sync.ts`, card 0 0.134.8): what is decided about a
//! conversation mirrored between the own devices. The platform reads what it
//! knows (this device's id, the roster, contacts, children, identities) and
//! hands the facts in. An empty text counts as none, as on the platform.
//!
//! * [`mirror_room`] — whose room a mirrored pair room is here: without `:`
//!   or without this device's id it stays as it came; one naming this device
//!   is only made canonical; else the one side that is no own device is the
//!   contact, and when that is not one side alone the first side (in the
//!   room's order) a contact, a contact's device or a linked child names.
//! * [`identity_owner`] — the further own identity a pair room belongs to
//!   (3301 H4c/H5g): none for a group room or a room of the page id; else the
//!   first side whose device is a further identity's, or that the list names.
//! * [`identity_room`] — the peer of a profile's mirrored conversation: the
//!   first side that is neither the identity's id here nor its device.
//! * [`mirrors_message`] — an incoming call row is not mirrored.
//! * [`mirror_fill`] — a known message only fills its bytes in a kept room.
//! * [`live_only`] — a media message travels only live: by its `mediaId`, or
//!   by bytes when it has none.

/// What this device knows about one side of a room.
#[derive(Debug, Clone)]
pub struct RoomPart {
    /// The contact a contact's device names (`findContactByDevice`).
    pub known: Option<String>,
    /// The side is a contact's own id.
    pub contact: bool,
    /// The side is a linked child.
    pub child: bool,
}

/// Where a mirrored message lands.
#[derive(Debug, PartialEq)]
pub enum MirrorRoom {
    AsIs,
    Canon,
    Contact(String),
}

fn some(s: &str) -> Option<&str> {
    (!s.is_empty()).then_some(s)
}

/// The room of a mirrored pair room here.
pub fn mirror_room(room: &str, me: Option<&str>, own: &[String], parts: &[RoomPart]) -> MirrorRoom {
    let Some(me) = me.and_then(some) else { return MirrorRoom::AsIs };
    if !room.contains(':') {
        return MirrorRoom::AsIs;
    }
    let sides: Vec<&str> = room.split(':').collect();
    if sides.contains(&me) {
        return MirrorRoom::Canon;
    }
    let foreign: Vec<&str> = sides.iter().copied().filter(|p| *p != me && !own.iter().any(|o| o == p)).collect();
    let mut contact: Option<&str> = if foreign.len() == 1 { some(foreign[0]) } else { None };
    if contact.is_none() {
        for (i, side) in sides.iter().enumerate() {
            let Some(f) = parts.get(i) else { continue };
            if let Some(k) = f.known.as_deref().and_then(some) {
                contact = Some(k);
                break;
            }
            if f.contact || f.child {
                contact = some(side);
                break;
            }
        }
    }
    match contact {
        Some(c) => MirrorRoom::Contact(c.to_string()),
        None => MirrorRoom::AsIs,
    }
}

/// What one side of a room is among the own identities.
#[derive(Debug, Clone)]
pub struct IdentitySide {
    /// The further identity whose device the side is.
    pub further: Option<String>,
    /// The identity the list names for the side.
    pub listed: Option<String>,
}

/// The further identity a pair room belongs to.
pub fn identity_owner(room: &str, page: Option<&str>, sides: &[IdentitySide]) -> Option<String> {
    if !room.contains(':') {
        return None;
    }
    let parts: Vec<&str> = room.split(':').collect();
    if let Some(p) = page.and_then(some) {
        if parts.contains(&p) {
            return None;
        }
    }
    for i in 0..parts.len() {
        let Some(f) = sides.get(i) else { continue };
        // `further ?? listed`: an empty further does not fall to the list.
        let id = f.further.as_deref().or(f.listed.as_deref());
        if let Some(id) = id.and_then(some) {
            return Some(id.to_string());
        }
    }
    None
}

/// The peer of a hidden identity's mirrored room (`None`: as it came).
pub fn identity_room(room: &str, mine: Option<&str>, devices: &[String]) -> Option<String> {
    let mine = mine.and_then(some)?;
    if !room.contains(':') {
        return None;
    }
    let peer = room.split(':').find(|s| *s != mine && !devices.iter().any(|d| d == s))?;
    some(peer).map(str::to_string)
}

/// Is a message mirrored (`kind` / `sender`: `None` = not a text)?
pub fn mirrors_message(kind: Option<&str>, sender: Option<&str>) -> bool {
    !(kind == Some("call") && sender != Some("me"))
}

/// Does a known message fill its bytes?
pub fn mirror_fill(persistable: bool, has_bytes: bool) -> bool {
    persistable && has_bytes
}

/// Does an item travel only live (`media`: `None` = no `mediaId`, else whether it reads true)?
pub fn live_only(media: Option<bool>, has_bytes: bool) -> bool {
    media.unwrap_or(has_bytes)
}
