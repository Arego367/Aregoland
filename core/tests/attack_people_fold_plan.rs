//! 4703z — the plan for folding a person's second chat into its one chat
//! (`chats` part, `foldPlan`). The web carries it out; the rules are here.

use aregoland_core::cards::people::chats::fold_plan;
use serde_json::{json, Value};

fn plan(input: Value) -> Value {
    fold_plan(&input.to_string()).expect("a plan")
}

#[test]
fn the_history_is_merged_by_id_and_ordered_by_time() {
    let p = plan(json!({
        "there": [{ "id": "h1", "at": 100.0 }, { "id": "h2", "at": 300.0 }],
        "old": [{ "id": "p1", "at": 200.0 }, { "id": "h2", "at": 300.0 }, { "id": "p2", "timestamp": "1970-01-01T00:00:00.400Z" }],
    }));
    assert_eq!(p["order"], json!(["h1", "p1", "h2", "p2"]));
}

#[test]
fn a_tie_keeps_the_target_first_and_an_empty_id_is_dropped() {
    let p = plan(json!({
        "there": [{ "id": "t", "at": 5.0 }],
        "old": [{ "id": "o", "at": 5.0 }, { "id": "", "at": 1.0 }],
    }));
    assert_eq!(p["order"], json!(["t", "o"]));
}

#[test]
fn the_card_adds_unread_and_takes_the_preview_only_when_younger() {
    let younger = plan(json!({ "fromUnread": 2, "fromSortKey": 9.0, "fromPreview": "neu", "targetSortKey": 5.0 }));
    assert_eq!(younger["unreadAdd"], json!(2.0));
    assert_eq!(younger["preview"], json!("neu"));
    let older = plan(json!({ "fromUnread": 0, "fromSortKey": 1.0, "fromPreview": "alt", "targetSortKey": 5.0 }));
    assert_eq!(older["preview"], Value::Null);
    let no_target = plan(json!({ "fromSortKey": 9.0, "fromPreview": "x", "targetSortKey": null }));
    assert_eq!(no_target["preview"], Value::Null, "no target row: the web lays one from the old row");
}

#[test]
fn a_draft_is_appended_never_dropped_and_a_mute_carries_over() {
    assert_eq!(plan(json!({ "oldDraft": "b", "theirDraft": "a" }))["draft"], json!("a\nb"));
    assert_eq!(plan(json!({ "oldDraft": "b", "theirDraft": " " }))["draft"], json!("b"));
    assert_eq!(plan(json!({ "oldDraft": "  ", "theirDraft": "a" }))["draft"], Value::Null);
    assert_eq!(plan(json!({ "fromMuted": true, "targetMuted": false }))["muteTarget"], json!(true));
    assert_eq!(plan(json!({ "fromMuted": true, "targetMuted": true }))["muteTarget"], json!(false));
    assert_eq!(plan(json!({ "fromMuted": false }))["muteTarget"], json!(false));
}

#[test]
fn malformed_input_is_refused() {
    assert!(fold_plan("kein json").is_err());
}
