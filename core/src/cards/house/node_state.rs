//! The house node, slice d (card 6 6.141 part 10d, 4017e): what the house's
//! node is handed and what it hands back — the decisions of
//! `node-house-state.ts`, `node-folder-keys.ts` and `node-room-tasks.ts`
//! (3510cu/db/de/ef, 3400fp).
//!
//! * **The house state** (`house_state`): the founder's own sync payload with
//!   EVERY channel and room of the house in the sync's wire form (3510db — the
//!   payload filters by the recipient's read rights, and the node reads the
//!   whole house, Q355); channels carry only their ten wire members, rooms
//!   their thirteen with their channels in the same form.
//! * **An owed send** (3400fp): the first try after 30 s, then doubled up to
//!   ten minutes.
//! * **Folder keys** (3510de): a key this device set goes `open` when neither
//!   the local marker nor the signed policy restricts its folder; the
//!   `folder_keys` message and the catch-up request; the node's answer taken
//!   only in its form — at most 50 keys, a folder and key id of 1..200 units,
//!   a 32-byte base64 key, its setter and a setting time `Date.parse` reads,
//!   capped at five minutes ahead (a key dated ahead would win for good);
//!   `memberSaid` when the node called it a plain member's key.
//! * **Room tasks** (3510ef): the `room_task` message; what the node's
//!   `room_tasks` carries — each list cut to 100, a removal only with a text
//!   id, a comment only with a text author.
//!
//! The timers, the key cache and its authority, the folder policies, the room
//! tasks' own receive rules, Olm and the sending stay web. `Date.parse` beyond
//! ISO is asked of the web.

use super::js;
use super::roles::{parse_stamp, Run, S};
use super::sync::members::{dot, elements, opt};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::wire::Members;
use crate::transport::sync::json::civil_from_days;

pub const OPS: [&str; 8] = [
    "nodeHouseStateMessage",
    "nextOwedWait",
    "folderKeyGoesOpen",
    "nodeFolderKeysMessage",
    "nodeFolderKeyRequest",
    "nodeFolderKeysTaken",
    "nodeRoomTaskMessage",
    "nodeRoomTaskLists",
];

/// Keys per `folder_keys` message, and read of the node's answer.
pub const PER_MESSAGE: usize = 50;
/// Entries read per list of the node's `room_tasks`.
pub const ROOM_TASK_LIST_MAX: usize = 100;
/// A folder key's setting time may lie this far ahead at most.
pub const SET_AT_AHEAD_MS: f64 = 5.0 * 60.0 * 1000.0;

const CHANNEL_WIRE: [&str; 10] = ["id", "spaceId", "name", "isGlobal", "readRoles", "writeRoles", "public", "excludedMemberIds", "lastMessageTime", "createdAt"];
const ROOM_WIRE: [&str; 11] = ["id", "spaceId", "name", "creatorId", "moderatorId", "memberIds", "parentRoomId", "orgVisibility", "visibleRoles", "cloudFolderId", "cloudFolderSetAt"];

fn obj(pairs: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// `(v ?? []).map(f)`: a list's elements; anything else has no `map` and throws.
fn list_or_empty(v: Option<Jv>) -> S<Vec<Jv>> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        v => Ok(elements(v.as_ref())?.clone()),
    }
}

/// `wireChannel(ch)`.
fn wire_channel(ch: &Jv) -> S<Jv> {
    let mut o = Jv::obj();
    for k in CHANNEL_WIRE {
        if let Some(v) = dot(Some(ch), k)? {
            o.set(k, v);
        }
    }
    Ok(Jv::Obj(o))
}

fn wire_room(sr: &Jv) -> S<Jv> {
    let mut o = Jv::obj();
    for k in ROOM_WIRE {
        if let Some(v) = dot(Some(sr), k)? {
            o.set(k, v);
        }
    }
    let chans = list_or_empty(dot(Some(sr), "channels")?)?.iter().map(wire_channel).collect::<S<Vec<_>>>()?;
    o.set("channels", Jv::Arr(chans));
    if let Some(v) = dot(Some(sr), "createdAt")? {
        o.set("createdAt", v);
    }
    Ok(Jv::Obj(o))
}

/// `nodeHouseStateMessage(space, base)`.
fn house_state(space: Option<&Jv>, base: Option<&Jv>) -> S<Jv> {
    let channels = list_or_empty(dot(space, "channels")?)?.iter().map(wire_channel).collect::<S<Vec<_>>>()?;
    let rooms = list_or_empty(dot(space, "rooms")?)?.iter().map(wire_room).collect::<S<Vec<_>>>()?;
    // `{...base, channels, rooms}`: base's members first, a repeated one keeps its place.
    let mut state = base.map(Jv::spread).unwrap_or_else(Jv::obj);
    state.set("channels", Jv::Arr(channels));
    state.set("rooms", Jv::Arr(rooms));
    Ok(obj(vec![("kind", Some(Jv::s("house_state"))), ("spaceId", dot(space, "id")?), ("state", Some(Jv::Obj(state)))]))
}

/// `Math.min(a, b)` (a NaN wins).
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

/// `nextOwedWait(prevWaitMs, timing)`.
fn owed_wait(prev: Option<&Jv>, timing: Option<&Jv>) -> S<f64> {
    Ok(match prev {
        Some(p) => js_min(pjs::number(Some(p)) * 2.0, pjs::number(dot(timing, "retryMaxMs")?.as_ref())),
        None => pjs::number(dot(timing, "retryMs")?.as_ref()),
    })
}

/// `new Date(ms).toISOString()` for every year a stamp can have: 0..=9999 as
/// `YYYY`, outside as `±YYYYYY`.
pub(super) fn js_iso(ms: f64) -> String {
    let ms = ms as i64;
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    let year = if (0..=9999).contains(&y) {
        format!("{y:04}")
    } else if y < 0 {
        format!("-{:06}", -y)
    } else {
        format!("+{y:06}")
    };
    format!("{year}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000)
}

/// The 32-byte key: `/^[A-Za-z0-9+/]{43}=$/`.
fn key_form(k: &[u16]) -> bool {
    k.len() == 44
        && k[43] == u16::from(b'=')
        && k[..43].iter().all(|&c| c < 128 && (char::from(c as u8).is_ascii_alphanumeric() || c == u16::from(b'+') || c == u16::from(b'/')))
}

fn text(v: Option<Jv>) -> U16 {
    match v {
        Some(Jv::Str(s)) => s,
        _ => U16::new(),
    }
}

/// `nodeFolderKeysTaken(msg, now)`.
fn folder_keys_taken(r: &mut Run, msg: Option<&Jv>, now: Option<&Jv>) -> S<Vec<Jv>> {
    let keys: Vec<Jv> = match dot(msg, "keys")? {
        Some(Jv::Arr(a)) => a.into_iter().take(PER_MESSAGE).collect(),
        _ => Vec::new(),
    };
    let now = pjs::number(now);
    let mut out = Vec::new();
    for k in &keys {
        let folder = text(dot(Some(k), "folderId")?);
        let key_id = text(dot(Some(k), "keyId")?);
        let key = text(dot(Some(k), "keyBase64")?);
        let set_by = text(dot(Some(k), "setBy")?);
        // `Date.parse` runs for every key whose stamp is a text, before the checks.
        let set_at = match dot(Some(k), "setAt")? {
            Some(s @ Jv::Str(_)) => parse_stamp(r, Some(&s))?,
            _ => None,
        };
        let Some(at) = set_at else { continue };
        if folder.is_empty() || folder.len() > 200 || key_id.is_empty() || key_id.len() > 200 || !key_form(&key) || set_by.is_empty() {
            continue;
        }
        let member = pjs::is_text(dot(Some(k), "trust")?.as_ref(), "member");
        out.push(obj(vec![
            ("folderId", Some(Jv::Str(folder))),
            ("keyId", Some(Jv::Str(key_id))),
            ("keyBase64", Some(Jv::Str(key))),
            ("setBy", Some(Jv::Str(set_by))),
            ("setAt", Some(Jv::s(&js_iso(js_min(at, now + SET_AT_AHEAD_MS))))),
            ("memberSaid", Some(Jv::Bool(member))),
        ]));
    }
    Ok(out)
}

/// `nodeRoomTaskLists(msg)`.
fn room_task_lists(msg: Option<&Jv>) -> S<Jv> {
    let list = |k: &str| -> S<Vec<Jv>> {
        Ok(match dot(msg, k)? {
            Some(Jv::Arr(a)) => a.into_iter().take(ROOM_TASK_LIST_MAX).collect(),
            _ => Vec::new(),
        })
    };
    let mut removed = Vec::new();
    for r in list("removed")? {
        if let Some(id @ Jv::Str(_)) = opt(Some(&r), "id")? {
            removed.push(obj(vec![("id", Some(id)), ("removedAt", opt(Some(&r), "removedAt")?)]));
        }
    }
    let mut comments = Vec::new();
    for c in list("comments")? {
        if let Some(author @ Jv::Str(_)) = opt(Some(&c), "authorId")? {
            comments.push(obj(vec![("comment", Some(c.clone())), ("authorId", Some(author))]));
        }
    }
    Ok(obj(vec![("removed", Some(Jv::Arr(removed))), ("tasks", Some(Jv::Arr(list("tasks")?))), ("comments", Some(Jv::Arr(comments)))]))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "nodeHouseStateMessage" => {
            let (space, base) = (a("space")?, a("base")?);
            house_state(space.as_ref(), base.as_ref())?
        }
        "nextOwedWait" => {
            let (prev, timing) = (a("prevWaitMs")?, a("timing")?);
            Jv::Num(owed_wait(prev.as_ref(), timing.as_ref())?)
        }
        "folderKeyGoesOpen" => {
            let (by, me, local, signed) = (a("setBy")?, a("myDeviceId")?, a("localMode")?, a("signedMode")?);
            Jv::Bool(pjs::same(by.as_ref(), me.as_ref()) && !pjs::is_text(local.as_ref(), "restricted") && !pjs::is_text(signed.as_ref(), "restricted"))
        }
        "nodeFolderKeysMessage" => {
            let (space, keys) = (a("spaceId")?, a("keys")?);
            let keys = js::iterate(keys.as_ref().unwrap_or(&Jv::Null))?;
            obj(vec![("kind", Some(Jv::s("folder_keys"))), ("spaceId", space), ("keys", Some(Jv::Arr(keys)))])
        }
        "nodeFolderKeyRequest" => obj(vec![("kind", Some(Jv::s("folder_key_request"))), ("spaceId", a("spaceId")?)]),
        "nodeFolderKeysTaken" => {
            let (msg, now) = (a("msg")?, a("now")?);
            Jv::Arr(folder_keys_taken(r, msg.as_ref(), now.as_ref())?)
        }
        "nodeRoomTaskMessage" => {
            let (space, change) = (a("spaceId")?, a("change")?);
            // `{ kind, spaceId, ...change }`: the change's members after, a repeated one keeps its place.
            let mut o = Jv::obj();
            o.set("kind", Jv::s("room_task"));
            if let Some(s) = space {
                o.set("spaceId", s);
            }
            if let Some(c) = change {
                for (k, v) in c.spread().iter() {
                    o.set(k, v.clone());
                }
            }
            Jv::Obj(o)
        }
        "nodeRoomTaskLists" => room_task_lists(a("msg")?.as_ref())?,
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_writes_every_year_as_javascript_does() {
        assert_eq!(js_iso(1_792_580_400_000.0), "2026-10-21T11:00:00.000Z");
        assert_eq!(js_iso(-2_195_899_200_000.0), "1900-06-01T12:00:00.000Z");
        assert_eq!(js_iso(253_402_300_800_000.0), "+010000-01-01T00:00:00.000Z");
        assert_eq!(js_iso(-62_198_755_200_000.0), "-000001-01-01T00:00:00.000Z");
    }

    #[test]
    fn a_missing_wait_is_the_first_and_a_nan_stays_nan() {
        let t = Jv::parse(r#"{"retryMs":30000,"retryMaxMs":600000}"#).unwrap();
        assert_eq!(owed_wait(None, Some(&t)).ok().unwrap(), 30_000.0);
        assert_eq!(owed_wait(Some(&Jv::Num(400_000.0)), Some(&t)).ok().unwrap(), 600_000.0);
        assert!(owed_wait(Some(&Jv::s("x")), Some(&t)).ok().unwrap().is_nan());
    }
}
