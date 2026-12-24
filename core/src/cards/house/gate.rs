//! The one door „is this device still a member of this house?"
//! (`space-member-gate.ts`, 4010d; card 6 6.141 part 3d). Every way in from
//! another device asks it — a channel message, a room task, the room rights —
//! and it is answered from the stored house state, read fresh each time
//! (`localStorage.getItem("aregoland_spaces")`): the founder, every member and
//! each member's proven sibling devices (1221); the removal tombstones as the
//! proof of a removal; the house of each house and room channel.
//!
//! The index is kept against the RAW TEXT, not against an event: the house
//! state is written in many places, and a cache an event must clear is the
//! bolt one forgets at the next writer. A changed text builds it anew.
//! Unreadable state is „no house known" (S10), never „everything allowed".

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use serde_json::Value;

use super::js::{self, R};
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

#[derive(Default)]
struct Index {
    members: HashMap<U16, HashSet<U16>>,
    removed: HashMap<U16, HashSet<U16>>,
    channels: HashMap<U16, U16>,
}

/// The last raw text and the index built from it.
static CACHE: Mutex<Option<(Option<String>, std::sync::Arc<Index>)>> = Mutex::new(None);

/// A non-empty string member.
fn text(v: Option<&Jv>) -> Option<U16> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}

fn list(v: Option<&Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

fn build(raw: Option<&str>) -> Index {
    let mut index = Index::default();
    let spaces = match Jv::parse(raw.unwrap_or("[]")) {
        Some(Jv::Arr(a)) => a,
        _ => return index,
    };
    for s in &spaces {
        let Some(id) = text(s.get("id")) else { continue };
        let mut ids = HashSet::new();
        if let Some(f) = text(s.get("founderId")) {
            ids.insert(f);
        }
        for m in list(s.get("members")) {
            if let Some(d) = text(m.get("deviceId")) {
                ids.insert(d);
            }
            for d in list(m.get("memberDevices").and_then(|md| md.get("devices"))) {
                if let Some(d) = text(d.get("deviceId")) {
                    ids.insert(d);
                }
            }
        }
        index.members.insert(id.clone(), ids);
        let removed = list(s.get("removedMembers")).iter().filter_map(|t| text(t.get("deviceId"))).collect();
        index.removed.insert(id.clone(), removed);
        for c in list(s.get("channels")) {
            if let Some(c) = text(c.get("id")) {
                index.channels.insert(c, id.clone());
            }
        }
        for room in list(s.get("rooms")) {
            for c in list(room.get("channels")) {
                if let Some(c) = text(c.get("id")) {
                    index.channels.insert(c, id.clone());
                }
            }
        }
    }
    index
}

fn current(cx: &Context) -> std::sync::Arc<Index> {
    // 6904: with the shelf, like the house list itself — also a removal the store refused counts.
    let raw = pjs::read(cx, &keys::AREGOLAND_SPACES);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((held, index)) = cache.as_ref() {
        if *held == raw {
            return index.clone();
        }
    }
    let index = std::sync::Arc::new(build(raw.as_deref()));
    *cache = Some((raw, index.clone()));
    index
}

/// `isSpaceMemberDevice(spaceId, deviceId)`: an unknown house is a no.
pub fn is_member(cx: &Context, space: Option<&Jv>, device: Option<&Jv>) -> bool {
    let (Some(s), Some(d)) = (text(space), text(device)) else { return false };
    current(cx).members.get(&s).is_some_and(|m| m.contains(&d))
}

/// `isRemovedFromSpace(spaceId, deviceId)`: a removal tombstone proves it.
pub fn is_removed(cx: &Context, space: Option<&Jv>, device: Option<&Jv>) -> bool {
    let (Some(s), Some(d)) = (text(space), text(device)) else { return false };
    current(cx).removed.get(&s).is_some_and(|m| m.contains(&d))
}

/// `spaceIdOfChannel(channelId)`.
pub fn space_of_channel(cx: &Context, channel: Option<&Jv>) -> Option<U16> {
    let c = text(channel)?;
    current(cx).channels.get(&c).cloned()
}

/// `judgeChannelSender(channelId, senderDeviceId)`.
pub fn judge(cx: &Context, channel: Option<&Jv>, sender: Option<&Jv>) -> &'static str {
    let Some(space) = space_of_channel(cx, channel).map(Jv::Str) else { return "no-space" };
    if is_member(cx, Some(&space), sender) {
        return "member";
    }
    if is_removed(cx, Some(&space), sender) { "removed" } else { "unknown" }
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    let mut a = |k: &str| js::arg(m, k);
    let out = match op {
        "isSpaceMemberDevice" => Jv::Bool(is_member(cx, a("spaceId")?.as_ref(), a("deviceId")?.as_ref())),
        "isRemovedFromSpace" => Jv::Bool(is_removed(cx, a("spaceId")?.as_ref(), a("deviceId")?.as_ref())),
        "spaceIdOfChannel" => space_of_channel(cx, a("channelId")?.as_ref()).map_or(Jv::Null, Jv::Str),
        "judgeChannelSender" => {
            let (c, s) = (a("channelId")?, a("senderDeviceId")?);
            js::s(judge(cx, c.as_ref(), s.as_ref()))
        }
        "channelSenderIsOutsider" => {
            let v = a("verdict")?;
            Jv::Bool(v.as_ref().is_some_and(|v| v.is_str("removed") || v.is_str("unknown")))
        }
        _ => return Err(super::unknown("gate", op)),
    };
    Ok(js::answer(Some(out)))
}
