//! The live line's sender gate (4931d), moved into the core from
//! `src/app/lib/p2p-manager.ts` (`handleFrame`, 1146b/301/2943dl/2950e/
//! 3404g/3509ao/4113j/4136/4713e/4936o). Asked as card App part `rxgate`:
//!
//! * **who sends** (`sender`): the peer of a pair room (`me:peer`, the part
//!   that is not me); a blocked peer is dropped before anything is opened;
//!   when strangers are blocked (`shouldDropFromUnknown`) a co-member of a
//!   group whose roster is vouched here (2950e), the other guardian of a child
//!   of mine (6838, told in the same fact) or a fellow member of a Haus
//!   (4713e) is a `coMember`, somebody this device meets in the house call
//!   running here (6760, `callLine`: a guest on a member's device, anyone in
//!   the call on the guest's) a `callPeer`, anybody else a `stranger`; else it
//!   `pass`es;
//! * **what of a frame goes on** (`frame`): a stranger's call frame goes on
//!   to the call gate (4936o); any other frame of a stranger is acknowledged
//!   and dropped (3404g — its group ring said in the call diagnostics,
//!   3509ao); of a co-member only the frames a co-member may send pass
//!   (`coMemberPasses`): group traffic, its receipts and the ask before a
//!   resend (2943dl), the Termin frames between members (4113j), the group
//!   areas' packets (4136, `areaTypes`), the Haus packets between members
//!   (4713e) and the family's packets between guardians (6838); of a `callPeer` only the call key (`group_call_key`), everything
//!   else as a stranger's. The introduction (`id`) of both passes (7375), as
//!   it does over the relay: it teaches keys and capabilities (receipts among
//!   them), and the contact store takes nobody from it who is no contact.
//!
//! The lookups (blocked, the unknown rule, the vouched roster, the Haus, the
//! running house call) stay
//! where they are: `sender` names the facts it needs about the peer
//! (`{"need": [...], "peer": …}`) and is asked again with them; a lookup
//! that throws lets the frame pass (the web's defensive rule: never block by
//! mistake).

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("rxgate: {why}"))
}

const RECEIPT_FRAMES: &[&str] = &["msg_ack", "pkt_ack", "delivery_have_request", "delivery_have"];
const MEMBER_CALENDAR_FRAMES: &[&str] = &["calendar_invite", "calendar_invite_cancel", "calendar_rsvp"];
pub const AREA_FRAMES: &[&str] = &[
    "group_areas", "pinboard_post", "bring_list_post", "attachment_start", "attachment_chunk",
    "poll_post", "cost_item", "budget_item", "points_item", "timetable_plan", "food_offer_post",
];
/// 6838: what the guardians of one child send each other (card 11.14).
/// `family_reward` (gone, 6791bb) passes so that an older app gets its receipt.
/// Who may write what is the receiver's own check (`pocketMoneySenderRole`).
pub const FAMILY_FRAMES: &[&str] = &["pocket_money_config", "pocket_money_entry", "pocket_money_request", "family_reward"];
const HOUSE_MEMBER_FRAMES: &[&str] = &["absence_relay", "booking_relay", "room_task_upsert", "room_task_remove", "room_task_comment", "house_points", "house_chat"];

/// 7197: a medium of a house chat between members (`_t` inside the `file` envelope), and the receiver's answer where to go on.
const HOUSE_FILE_FRAMES: &[&str] = &["house_file_start", "house_file_chunk", "file_resume"];

fn house_file(t: Option<&Jv>, text: &str) -> bool {
    is_one_of(t, &["file"]) && Jv::parse(text).is_some_and(|p| is_one_of(p.get("_t"), HOUSE_FILE_FRAMES))
}

fn is_one_of(t: Option<&Jv>, set: &[&str]) -> bool {
    set.iter().any(|k| t.is_some_and(|t| t.is_str(k)))
}

/// `coMemberFramePasses(envelopeType, text)`.
pub fn co_member_passes(t: Option<&Jv>, text: &str) -> bool {
    crate::cards::circle::groups::traffic(text)
        || is_one_of(t, RECEIPT_FRAMES)
        || is_one_of(t, MEMBER_CALENDAR_FRAMES)
        || is_one_of(t, AREA_FRAMES)
        || is_one_of(t, HOUSE_MEMBER_FRAMES)
        || is_one_of(t, FAMILY_FRAMES)
        || house_file(t, text)
}

/// The peer of a pair room: the first part that is not me, `None` without one.
fn peer(room: &[u16], me: &[u16]) -> Option<Vec<u16>> {
    if me.is_empty() || !room.contains(&(b':' as u16)) {
        return None;
    }
    room.split(|&u| u == b':' as u16).find(|p| *p != me).filter(|p| !p.is_empty()).map(<[u16]>::to_vec)
}

fn text_units(v: Option<&Jv>) -> Vec<u16> {
    match v {
        Some(Jv::Str(u)) => u.clone(),
        _ => Vec::new(),
    }
}

fn need(names: &[&str], peer: &[u16]) -> Value {
    json!({ "need": names, "peer": lossy(peer) })
}

fn sender(a: &Jv) -> Value {
    let me = text_units(a.get("me"));
    let Some(peer) = peer(&text_units(a.get("room")), &me) else { return json!({ "v": "pass" }) };
    let f = a.get("f");
    let fact = |k: &str| f.and_then(|f| f.get(k));
    // A lookup that threw: nothing is blocked by mistake.
    if f.and_then(|f| f.get("threw")).is_some_and(Jv::truthy) {
        return json!({ "v": "pass" });
    }
    let Some(blocked) = fact("blocked") else { return need(&["blocked", "unknownDrop"], &peer) };
    if blocked.truthy() {
        return json!({ "v": "blocked" });
    }
    let Some(unknown) = fact("unknownDrop") else { return need(&["unknownDrop"], &peer) };
    if !unknown.truthy() {
        return json!({ "v": "pass" });
    }
    let Some(vouched) = fact("vouched") else { return need(&["vouched"], &peer) };
    if vouched.truthy() {
        return json!({ "v": "coMember" });
    }
    let (Some(house), Some(call_line)) = (fact("house"), fact("callLine")) else { return need(&["house", "callLine"], &peer) };
    json!({ "v": if house.truthy() { "coMember" } else if call_line.truthy() { "callPeer" } else { "stranger" } })
}

/// 6760: the one frame a guest and a member who are no contacts need of each
/// other in a house call — the call key over their 1:1 line.
fn is_call_key(text: &str) -> bool {
    Jv::parse(text).is_some_and(|p| p.get("_t").is_some_and(|t| t.is_str("group_call_key")))
}

/// What of an opened frame goes on: `pass`, `drop` (silently), `ack` (acknowledged and dropped), `ackRing` (the same, said in the call diagnostics).
fn frame(verdict: &str, t: Option<&Jv>, text: &str) -> &'static str {
    let call_peer = verdict == "callPeer";
    if call_peer && is_call_key(text) {
        return "pass";
    }
    let stranger = verdict == "stranger" || call_peer;
    let co = verdict == "coMember";
    if (co || call_peer) && t.is_some_and(|t| t.is_str("id")) {
        return "pass";
    }
    let call = (stranger || co) && t.is_some_and(|t| t.is_str("call"));
    if stranger && !call {
        return if t.is_some_and(|t| t.is_str("group_call_ring")) { "ackRing" } else { "ack" };
    }
    if co && !call && !co_member_passes(t, text) {
        return "drop";
    }
    "pass"
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `{"rxgate": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "receive gate question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let text = || match a.get("text") {
        Some(Jv::Str(u)) => lossy(u),
        _ => String::new(),
    };
    Ok(match q.as_str() {
        "sender" => sender(&a),
        "frame" => {
            let verdict = match a.get("verdict") {
                Some(Jv::Str(u)) => lossy(u),
                _ => return Err(bad("no verdict".into())),
            };
            json!(frame(&verdict, a.get("t"), &text()))
        }
        "coMemberPasses" => json!(co_member_passes(a.get("t"), &text())),
        "areaTypes" => json!(AREA_FRAMES),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
