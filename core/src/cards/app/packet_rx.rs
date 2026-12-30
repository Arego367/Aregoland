//! The live line's packet table (4931aa), moved into the core from
//! `src/app/lib/p2p-manager.ts` (the uniform branches of `handleFrame`;
//! 1645a/1740/1758l/1758m/1844/1975/4348d/4349b/4349c/4350a–e). Asked as
//! card App part `packetrx`, question `packet` — for an envelope type of the
//! table:
//!
//! * the packet is taken only when the inner type is the envelope's (the
//!   gate for strangers reads the inner one) and, for a group event, its
//!   group, for a history or resync packet, its request id is set;
//! * it goes to the handler the table names;
//! * its receipt id is acknowledged once the handler filed it (1844): as it
//!   came whenever it is set; only a text one for history and resync packets;
//!   split off the packet — the handler gets the rest — for the Haus relays,
//!   pocket money, the shopping list, the family round and room tasks
//!   (4350a–e); group call frames carry none.
//!
//! An envelope type outside the table is `other` (the line's other branches
//! take it); the handlers and the receipt stay on the web.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("packetrx: {why}"))
}

/// How a packet's receipt id is read.
#[derive(Clone, Copy, PartialEq)]
pub enum Receipt {
    /// `if (p._ob) ack([p._ob])` — any set value, as it came.
    AsSet,
    /// `typeof p._ob === 'string' && p._ob`.
    Text,
    /// Split off the packet (`{ _ob, ...rest }`), acknowledged when a text.
    SplitText,
    /// No receipt.
    None,
}

/// Envelope type, handler, receipt, a field that must be set.
pub const TABLE: [(&str, &str, Receipt, Option<&str>); 50] = [
    ("calendar_invite", "calendarInviteCb", Receipt::AsSet, None),
    ("calendar_invite_cancel", "calendarInviteCancelCb", Receipt::AsSet, None),
    ("calendar_rsvp", "calendarRsvpCb", Receipt::AsSet, None),
    ("calendar_proposal", "calendarProposalCb", Receipt::AsSet, None),
    ("calendar_proposal_response", "calendarProposalResponseCb", Receipt::AsSet, None),
    ("event_alternative_proposal", "eventAlternativeProposalCb", Receipt::AsSet, None),
    ("booking_relay", "bookingRelayCb", Receipt::SplitText, None),
    ("absence_relay", "absenceRelayCb", Receipt::SplitText, None),
    ("moment_revoke", "momentRevokeCb", Receipt::AsSet, None),
    ("moment_react", "momentReactCb", Receipt::AsSet, None),
    ("moment_comment", "momentCommentCb", Receipt::AsSet, None),
    ("group_call_ring", "groupCallRingCb", Receipt::None, None),
    ("group_call_cancel", "groupCallCancelCb", Receipt::None, None),
    ("group_call_live", "groupCallLiveCb", Receipt::None, None),
    ("group_call_key", "groupCallKeyCb", Receipt::None, None),
    ("pocket_money_config", "pocketMoneyConfigCb", Receipt::SplitText, None),
    ("group_areas", "groupAreaConfigCb", Receipt::AsSet, None),
    ("pinboard_post", "pinboardCb", Receipt::AsSet, None),
    ("bring_list_post", "bringListCb", Receipt::AsSet, None),
    ("meal_suggestion_post", "mealSuggestionCb", Receipt::AsSet, None),
    ("food_offer_post", "foodOfferCb", Receipt::AsSet, None),
    ("shopping_list_post", "shoppingListCb", Receipt::SplitText, None),
    ("poll_post", "pollCb", Receipt::AsSet, None),
    ("timetable_plan", "timetableCb", Receipt::AsSet, None),
    ("cost_item", "costItemCb", Receipt::AsSet, None),
    ("budget_item", "budgetItemCb", Receipt::AsSet, None),
    ("points_item", "pointsItemCb", Receipt::AsSet, None),
    ("pocket_money_entry", "pocketMoneyEntryCb", Receipt::SplitText, None),
    ("pocket_money_request", "pocketMoneyRequestCb", Receipt::SplitText, None),
    ("family_reward", "familyRewardCb", Receipt::AsSet, None),
    ("family_round", "familyRoundCb", Receipt::SplitText, None),
    // 5737: the Nest invitation and its answer.
    ("nest_invite", "nestInviteCb", Receipt::SplitText, Some("invite")),
    ("nest_invite_answer", "nestInviteAnswerCb", Receipt::SplitText, Some("answer")),
    ("task_invite", "taskInviteCb", Receipt::AsSet, None),
    ("task_status_update", "taskStatusUpdateCb", Receipt::AsSet, None),
    ("task_list_invite", "taskListInviteCb", Receipt::AsSet, None),
    ("task_list_item_status", "taskListItemStatusCb", Receipt::AsSet, None),
    ("task_list_invite_revoke", "taskListInviteRevokeCb", Receipt::AsSet, None),
    ("task_invite_revoke", "taskInviteRevokeCb", Receipt::AsSet, None),
    ("task_invite_decline", "taskInviteDeclineCb", Receipt::AsSet, None),
    ("task_approval_report", "taskApprovalReportCb", Receipt::AsSet, None),
    ("task_approval_decision", "taskApprovalDecisionCb", Receipt::AsSet, None),
    ("room_task_upsert", "roomTaskUpsertCb", Receipt::SplitText, None),
    ("room_task_remove", "roomTaskRemoveCb", Receipt::SplitText, None),
    ("room_task_comment", "roomTaskCommentCb", Receipt::SplitText, None),
    ("house_points", "housePointsCb", Receipt::SplitText, None),
    ("group_event", "groupEventCb", Receipt::AsSet, Some("groupId")),
    ("history_restore_request", "historyRestoreRequestCb", Receipt::Text, Some("requestId")),
    ("history_restore_chunk", "historyRestoreChunkCb", Receipt::Text, Some("requestId")),
    ("calendar_resync_offer", "calendarResyncOfferCb", Receipt::Text, Some("requestId")),
];

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn packet(a: &Jv) -> Value {
    let Some(&(t, handler, receipt, need)) = TABLE.iter().find(|(t, ..)| a.get("t").is_some_and(|x| x.is_str(t))) else {
        return json!({ "v": "other" });
    };
    let ignore = json!({ "v": "ignore" });
    let Some(Jv::Str(text)) = a.get("text") else { return ignore };
    // `JSON.parse(text)` and `p._t === t` (null throws, a list or value has no type).
    let Some(p @ Jv::Obj(_)) = Jv::parse(&lossy(text)) else { return ignore };
    if !p.get("_t").is_some_and(|x| x.is_str(t)) || need.is_some_and(|n| !p.get(n).is_some_and(Jv::truthy)) {
        return ignore;
    }
    let ob = p.get("_ob");
    let ob = match receipt {
        Receipt::AsSet => ob.filter(|o| o.truthy()),
        Receipt::Text | Receipt::SplitText => ob.filter(|o| matches!(o, Jv::Str(s) if !s.is_empty())),
        Receipt::None => None,
    };
    json!({ "v": "take", "handler": handler, "ob": ob.map(Jv::text), "split": receipt == Receipt::SplitText })
}

/// `{"packetrx": {"q": "packet", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "packet question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    match q.as_str() {
        "packet" => Ok(packet(&a)),
        other => Err(bad(format!("no question `{other}`"))),
    }
}
