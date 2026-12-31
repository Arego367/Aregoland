//! What a device takes back from its Nest (4931z), moved into the core from
//! `src/app/lib/p2p-manager.ts` (`ingestFromNest`, `ingestFromNestBody`,
//! `NEST_INGEST_TAGS`, `NEST_FRAME_TAGS`; 4220ba/4220bo/4353e/4354m). Asked
//! as card App part `nestin`:
//!
//! * **a mail** (`mail`): one frame only under a tag a sender hands to a Nest
//!   (each one-frame kind of the delivery door); several frames
//!   (`nest:frames`) only as a non-empty list whose every frame is a file,
//!   moment or attachment frame (`file`, `file:group`, `file:house`, `moment_start`,
//!   `moment_chunk`, `attachment_start`, `attachment_chunk`) with a text
//!   payload — the frames in their order;
//! * **a mail with a body** (`body`, 4353e): a first frame of those tags with
//!   a text payload, chunks of those tags cut `b64` or `text` by a safe whole
//!   unit above 0 from a base object; as many chunks as the unit cuts the
//!   body into;
//! * **filed** (`filed`): only when every frame answered filed and at least
//!   one answered.
//!
//! The room's peer, the line, reading and cutting the body, the frames'
//! text and their run through the line's handlers stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("nestin: {why}"))
}

/// 4220bo: the pseudo tag of a mail of several frames.
pub const FRAMES_TAG: &str = "nest:frames";

/// 4220bo: the frame tags a mail of several frames (or a body) may carry.
pub const FRAME_TAGS: [&str; 7] = ["file", "file:group", "file:house", "moment_start", "moment_chunk", "attachment_start", "attachment_chunk"];

/// 4220ba: the send tags a sender hands to a Nest and a device takes back.
pub const INGEST_TAGS: [&str; 55] = [
    "untagged:message", "untagged:group-message", "group_event",
    "calendar_invite", "calendar_invite_cancel", "calendar_rsvp", "calendar_proposal", "calendar_proposal_response", "event_alternative_proposal",
    "task_invite", "task_invite_revoke", "task_list_invite", "task_list_invite_revoke", "task_status_update", "task_list_item_status",
    "task_invite_decline", "task_approval_report", "task_approval_decision", "family_reward",
    "moment_revoke", "moment_react", "moment_comment",
    "pinboard_post", "bring_list_post", "food_offer_post", "meal_suggestion_post", "poll_post", "timetable_plan", "cost_item", "budget_item", "points_item",
    "group_areas", // 4348d
    "msg_edit", "msg_delete", "chat_clear", // 4349
    "group_msg_edit", "group_msg_delete", // 7140
    "history_restore_request", "history_restore_chunk", // 4349b
    "calendar_resync_offer", // 4349c
    "booking_relay", "absence_relay", // 4350a
    "room_task_upsert", "room_task_remove", "room_task_comment", // 4350b
    "shopping_list_post", // 4350c
    "pocket_money_config", "pocket_money_entry", "pocket_money_request", // 4350d
    "family_round", // 4350e
    "nest_invite", "nest_invite_answer", // 5737
    "house_points", // 6791g
    "house_chat", // 7197
    "mls_welcome", // 4354m
];

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn one_of(v: Option<&Jv>, list: &[&str]) -> bool {
    list.iter().any(|t| v.is_some_and(|x| x.is_str(t)))
}

/// `f && typeof f === 'object' && FRAME_TAGS.has(f.tag) && typeof f.payload === 'string'`.
fn frame_ok(f: &Jv) -> bool {
    matches!(f, Jv::Obj(_)) && one_of(f.get("tag"), &FRAME_TAGS) && matches!(f.get("payload"), Some(Jv::Str(_)))
}

/// Which frames a mail is, or none.
fn mail(a: &Jv) -> Value {
    let no = json!({ "take": false });
    let tag = a.get("tag");
    if tag.is_some_and(|t| t.is_str(FRAMES_TAG)) {
        let Some(Jv::Str(p)) = a.get("payload") else { return no };
        let Some(Jv::Arr(list)) = Jv::parse(&lossy(p)) else { return no };
        if list.is_empty() || !list.iter().all(frame_ok) {
            return no;
        }
        return json!({ "take": true, "frames": Jv::Arr(list).text() });
    }
    if !one_of(tag, &INGEST_TAGS) {
        return no;
    }
    let mut f = Jv::obj();
    f.set("tag", tag.cloned().unwrap_or(Jv::Null));
    f.set("payload", a.get("payload").cloned().unwrap_or(Jv::Null));
    json!({ "take": true, "frames": Jv::Arr(vec![Jv::Obj(f)]).text() })
}

/// Whether a mail with a body is taken, and into how many chunks it is cut.
fn body(a: &Jv) -> Value {
    let no = json!({ "take": false });
    let form = a.get("form").filter(|f| !matches!(f, Jv::Null));
    let first = form.and_then(|f| f.get("first")).filter(|f| f.truthy());
    let Some(first) = first else { return no };
    if !matches!(first.get("payload"), Some(Jv::Str(_))) || !one_of(first.get("tag"), &FRAME_TAGS) {
        return no;
    }
    let Some(chunks) = form.and_then(|f| f.get("chunks")).filter(|c| c.truthy()) else { return no };
    let cut = chunks.get("cut");
    if !one_of(chunks.get("tag"), &FRAME_TAGS) || !(cut.is_some_and(|c| c.is_str("b64") || c.is_str("text"))) {
        return no;
    }
    let unit = match chunks.get("unit") {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 && *n > 0.0 => *n,
        _ => return no,
    };
    // `!chunks.base || typeof chunks.base !== 'object'`: an object or a list.
    if !matches!(chunks.get("base"), Some(Jv::Obj(_) | Jv::Arr(_))) {
        return no;
    }
    let size = match a.get("size") {
        Some(Jv::Num(n)) => *n,
        _ => 0.0,
    };
    json!({ "take": true, "total": (size / unit).ceil(), "unit": unit, "cut": if cut.is_some_and(|c| c.is_str("b64")) { "b64" } else { "text" } })
}

/// `{"nestin": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "nest ingest question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "mail" => mail(&a),
        "body" => body(&a),
        "filed" => {
            let all = match a.get("verdicts") {
                Some(Jv::Arr(l)) => !l.is_empty() && l.iter().all(Jv::truthy),
                _ => false,
            };
            json!(all)
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
