//! The sends of the live line, tag by tag (2148i; 4454al). TS counterpart:
//! `OUTBOUND_P2P` of `src/app/lib/outbound-p2p.ts`.
//!
//! Every app type a send puts on the wire (`OutboundKey`) has its row: the
//! row of the delivery table it goes through (`{"row": kind}`), or that it
//! never waits (`{"waits": "never"}`), or the queue of its own it waits in and
//! when that ends (`{"waits": "own-queue", "queue", "ends"}`). The `why`
//! sentences stay beside the table on the web; the rows are written here in
//! the web's shape, in its order.

/// `(tag, row as JSON text)` — the web's `OUTBOUND_P2P`, without `why`.
pub const OUTBOUND: &[(&str, &str)] = &[
    ("untagged:message", "{\"row\":\"message\"}"),
    ("untagged:group-message", "{\"row\":\"group-message\"}"),
    ("file", "{\"row\":\"file\"}"),
    ("file:group", "{\"row\":\"group-file\"}"),
    ("file:house", "{\"row\":\"house-chat\"}"),
    ("calendar_invite", "{\"row\":\"calendar\"}"),
    ("calendar_invite_cancel", "{\"row\":\"calendar-revoke\"}"),
    ("task_invite", "{\"row\":\"task\"}"),
    ("task_invite_revoke", "{\"row\":\"task-revoke\"}"),
    ("task_list_invite", "{\"row\":\"task-list\"}"),
    ("task_list_invite_revoke", "{\"row\":\"task-list-revoke\"}"),
    ("group_event", "{\"row\":\"group-timeline\"}"),
    ("moment_start", "{\"row\":\"group-moment\"}"),
    ("moment_chunk", "{\"row\":\"group-moment\"}"),
    ("moment_revoke", "{\"row\":\"group-moment\"}"),
    ("moment_react", "{\"row\":\"group-moment\"}"),
    ("moment_comment", "{\"row\":\"group-moment\"}"),
    ("moment_media_hold", "{\"waits\":\"never\"}"),
    ("moment_media_request", "{\"ends\":{\"by\":\"the medium lies on this device, or the moment is gone\",\"ends\":\"event\"},\"queue\":\"moments.ts (mediaWaiting.asked)\",\"waits\":\"own-queue\"}"),
    ("pinboard_post", "{\"row\":\"group-area\"}"),
    ("attachment_start", "{\"row\":\"group-area\"}"),
    ("attachment_chunk", "{\"row\":\"group-area\"}"),
    ("bring_list_post", "{\"row\":\"group-area\"}"),
    ("food_offer_post", "{\"row\":\"group-area\"}"),
    ("meal_suggestion_post", "{\"row\":\"meal-suggestion\"}"),
    ("poll_post", "{\"row\":\"group-area\"}"),
    ("timetable_plan", "{\"row\":\"group-area\"}"),
    ("cost_item", "{\"row\":\"group-area\"}"),
    ("budget_item", "{\"row\":\"group-area\"}"),
    ("points_item", "{\"row\":\"group-area\"}"),
    ("group_call_ring", "{\"row\":\"group-call\"}"),
    ("group_call_cancel", "{\"row\":\"group-call\"}"),
    ("group_call_live", "{\"row\":\"group-call\"}"),
    ("task_status_update", "{\"row\":\"task-status\"}"),
    ("task_list_item_status", "{\"row\":\"task-list-item-status\"}"),
    ("task_invite_decline", "{\"row\":\"task-decline\"}"),
    ("task_approval_report", "{\"row\":\"task-approval-report\"}"),
    ("task_approval_decision", "{\"row\":\"task-approval-decision\"}"),
    ("calendar_rsvp", "{\"row\":\"calendar-rsvp\"}"),
    ("calendar_proposal", "{\"row\":\"calendar-proposal\"}"),
    ("calendar_proposal_response", "{\"row\":\"calendar-proposal-response\"}"),
    ("event_alternative_proposal", "{\"row\":\"calendar-counter\"}"),
    ("msg_edit", "{\"row\":\"message-edit\"}"),
    ("msg_delete", "{\"row\":\"message-delete\"}"),
    ("group_msg_edit", "{\"row\":\"message-edit\"}"), // 7140
    ("group_msg_delete", "{\"row\":\"message-delete\"}"),
    ("chat_clear", "{\"row\":\"chat-clear\"}"),
    ("history_restore_request", "{\"row\":\"history-restore-ask\"}"),
    ("history_restore_chunk", "{\"row\":\"history-restore-grant\"}"),
    ("calendar_resync_offer", "{\"row\":\"calendar-resync\"}"),
    ("booking_relay", "{\"row\":\"booking\"}"),
    ("absence_relay", "{\"row\":\"absence\"}"),
    ("room_task_upsert", "{\"row\":\"room-task\"}"),
    ("room_task_comment", "{\"row\":\"room-task\"}"),
    ("room_task_remove", "{\"row\":\"room-task-revoke\"}"),
    ("shopping_list_post", "{\"row\":\"shopping-list\"}"),
    ("pocket_money_config", "{\"row\":\"pocket-money\"}"),
    ("pocket_money_entry", "{\"row\":\"pocket-money\"}"),
    ("pocket_money_request", "{\"row\":\"pocket-money\"}"),
    ("family_round", "{\"row\":\"family-round\"}"),
    ("nest_invite", "{\"row\":\"nest-invite\"}"),
    ("nest_invite_answer", "{\"row\":\"nest-invite-answer\"}"),
    ("house_points", "{\"row\":\"house-points\"}"),
    ("house_chat", "{\"row\":\"house-chat\"}"),
    ("msg_ack", "{\"waits\":\"never\"}"),
    ("pkt_ack", "{\"waits\":\"never\"}"),
    ("delivery_state_request", "{\"waits\":\"never\"}"),
    ("delivery_state", "{\"waits\":\"never\"}"),
    ("delivery_have_request", "{\"waits\":\"never\"}"),
    ("delivery_have", "{\"waits\":\"never\"}"),
    ("file:resume", "{\"waits\":\"never\"}"),
    ("call", "{\"waits\":\"never\"}"),
    ("group_call_key", "{\"waits\":\"never\"}"),
    ("id", "{\"waits\":\"never\"}"),
    ("profile_share", "{\"waits\":\"never\"}"),
    ("device_roster", "{\"waits\":\"never\"}"),
    ("group_areas", "{\"ends\":{\"ends\":\"not-found\",\"openAt\":\"2150\"},\"queue\":\"group-areas.ts\",\"waits\":\"own-queue\"}"),
    ("mls_welcome", "{\"ends\":{\"ends\":\"not-found\",\"openAt\":\"2150\"},\"queue\":\"mls/welcome-pending.ts\",\"waits\":\"own-queue\"}"),
];

/// The row of one tag, or `None` for a tag the line does not send.
pub fn outbound_row(tag: &str) -> Option<&'static str> {
    OUTBOUND.iter().find(|(k, _)| *k == tag).map(|(_, r)| *r)
}
