//! The ids of a house and of the things in it (card 6 6.1; 1267/1273/1275/
//! 1535), moved into the core from `space-id.ts` (3901b).
//!
//! A new house id binds its founder: `space-<32 hex of randomness>-<24 hex>`,
//! the marker the first 24 hex of `sha256("aregoland-space-id-v1|<rand>|
//! <founder hex>")` with the founder id normalised (`AC-` and every `-` out,
//! lower case) — the server (`spaceIdBindsTo` in `signaling-server/server.js`)
//! hashes the same text, character for character. An id of the old form binds
//! nobody: [`binds_to`] answers `false` for it.
//!
//! The randomness stays with the platform's CSPRNG (`crypto.getRandomValues`
//! on the web): the adapter hands 16 bytes in as 32 hex; the core refuses any
//! other width, so no id can look bound without real randomness behind it.
//! The things inside a house (channel, room, post, comment, role) get
//! `<kind>-<32 hex>`.

use serde_json::{json, Value};

use super::js::{self, R};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// Width of the marker in hex (96 bits, as a person's id).
const MARKER_HEX: usize = 24;
/// Width of the random part in hex (16 bytes).
const RAND_HEX: usize = 32;

fn lower_hex(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `BOUND_FORM.exec(id)`: the random part and the marker.
fn bound_parts(id: &str) -> Option<(&str, &str)> {
    let body = id.strip_prefix("space-")?;
    let (rand, marker) = body.split_once('-')?;
    (lower_hex(rand, RAND_HEX) && lower_hex(marker, MARKER_HEX)).then_some((rand, marker))
}

/// `isBoundSpaceId(id)`.
pub fn is_bound(id: Option<&Jv>) -> bool {
    js::text(id).and_then(|u| String::from_utf16(u).ok()).is_some_and(|id| bound_parts(&id).is_some())
}

/// `deviceIdHex(id)`: the founder id normalised, `None` for anything that is
/// not a non-empty run of hex after it.
pub fn device_hex(id: Option<&Jv>) -> Option<String> {
    let u = js::text(id)?;
    // A lone surrogate is never hex; the lossy text must not turn it into one.
    let s = String::from_utf16(u).ok()?;
    let hex = crate::formats::account::normalized_id(&s);
    (!hex.is_empty() && hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then_some(hex)
}

/// The marker of a random part for a founder.
fn marker(rand: &str, founder_hex: &str) -> String {
    let text = format!("aregoland-space-id-v1|{rand}|{}", founder_hex.to_lowercase());
    let digest = crate::crypto::sha256(&[text.as_bytes()]);
    digest.iter().map(|b| format!("{b:02x}")).collect::<String>()[..MARKER_HEX].to_string()
}

/// `createSpaceId(founderId)` with the randomness handed in.
pub fn new_space_id(founder: Option<&Jv>, rand: &str) -> Result<String, CoreError> {
    let Some(hex) = device_hex(founder) else { return Err(CoreError::Refused("house-founder-id")) };
    if !lower_hex(rand, RAND_HEX) {
        return Err(CoreError::Format("house ids: the randomness is no 32 lower-case hex".into()));
    }
    Ok(format!("space-{rand}-{}", marker(rand, &hex)))
}

/// `spaceIdBindsTo(id, founderId)`.
pub fn binds_to(id: Option<&Jv>, founder: Option<&Jv>) -> bool {
    let Some(u) = js::text(id) else { return false };
    let Ok(id) = String::from_utf16(u) else { return false };
    let Some((rand, mark)) = bound_parts(&id) else { return false };
    let Some(hex) = device_hex(founder) else { return false };
    marker(rand, &hex) == mark
}

pub fn query(op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        "bound" => json!(is_bound(js::arg(m, "id")?.as_ref())),
        "bindsTo" => {
            let (id, founder) = (js::arg(m, "id")?, js::arg(m, "founder")?);
            json!(binds_to(id.as_ref(), founder.as_ref()))
        }
        "spaceId" => {
            let founder = js::arg(m, "founder")?;
            let rand = js::string(m, "rand")?;
            json!(new_space_id(founder.as_ref(), &rand)?)
        }
        "itemId" => {
            let kind = js::string(m, "kind")?;
            let rand = js::string(m, "rand")?;
            if !lower_hex(&rand, RAND_HEX) {
                return Err(CoreError::Format("house ids: the randomness is no 32 lower-case hex".into()));
            }
            json!(format!("{kind}-{rand}"))
        }
        "isGroupRoomId" | "isBoundGroupId" | "boundGroupBody" | "isLegacyFamilyGroupId" => {
            let id = js::arg(m, "id")?;
            group_room(op, id.as_ref())?
        }
        _ => return Err(super::unknown("ids", op)),
    })
}

// ── group rooms (`room-id.ts`, 1039b/1380; 4013a) ─────────────────────────

/// A plain chat group (`generateGroupId`).
pub const GROUP_ROOM_PREFIX: &str = "group-";
/// The former family groups: no longer made, still a group room (1039b).
pub const LEGACY_FAMILY_GROUP_ROOM_PREFIX: &str = "fg-";
/// A group bound to its founder, INSIDE the old prefix so an app from before
/// 1380 still takes it for a group (`g` is no hex digit).
pub const BOUND_GROUP_ROOM_PREFIX: &str = "group-g";
/// The first, short-lived bound prefix beside `group-`: still valid.
pub const LEGACY_BOUND_GROUP_ROOM_PREFIX: &str = "gb-";

fn starts(id: &[u16], prefix: &str) -> bool {
    let p = crate::jsv::jv::u16s(prefix);
    id.starts_with(&p)
}

/// `id.startsWith(prefix)` on any value: only a string has it.
fn starts_or_throw(id: Option<&Jv>, prefix: &str) -> R<bool> {
    match js::text(id) {
        Some(u) => Ok(starts(u, prefix)),
        None => Err(crate::cards::people::js::type_err()),
    }
}

/// `isBoundGroupId(id)`: a string with the founder's anchor.
pub fn is_bound_group(id: Option<&Jv>) -> bool {
    js::text(id).is_some_and(|u| starts(u, BOUND_GROUP_ROOM_PREFIX) || starts(u, LEGACY_BOUND_GROUP_ROOM_PREFIX))
}

/// `boundGroupBody(id)`: what stands behind the bound prefix.
pub fn bound_group_body(id: Option<&Jv>) -> Option<Vec<u16>> {
    let u = js::text(id)?;
    for p in [BOUND_GROUP_ROOM_PREFIX, LEGACY_BOUND_GROUP_ROOM_PREFIX] {
        if starts(u, p) {
            return Some(u[crate::jsv::jv::u16s(p).len()..].to_vec());
        }
    }
    None
}

/// `isGroupRoomId(id)`: a group room's prefix; a value that is no string throws.
pub fn is_group_room(id: Option<&Jv>) -> R<bool> {
    Ok(starts_or_throw(id, GROUP_ROOM_PREFIX)? || starts_or_throw(id, LEGACY_FAMILY_GROUP_ROOM_PREFIX)? || is_bound_group(id))
}

fn group_room(op: &str, id: Option<&Jv>) -> R<Value> {
    Ok(match op {
        "isGroupRoomId" => json!(is_group_room(id)?),
        "isBoundGroupId" => json!(is_bound_group(id)),
        "boundGroupBody" => match bound_group_body(id) {
            Some(b) => js::answer(Some(Jv::Str(b))),
            None => js::answer(Some(Jv::Null)),
        },
        _ => json!(starts_or_throw(id, LEGACY_FAMILY_GROUP_ROOM_PREFIX)?),
    })
}
