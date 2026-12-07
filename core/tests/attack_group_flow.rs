//! Attacks on the group fan-outs of the live line's send table (5984r,
//! `core/src/cards/app/send_table.rs`). No group text, file or event reaches
//! a member over the unproven line or a member I blocked — the block is asked
//! before anything goes to the member's Nest; a member who refused a file for
//! good gets none of it, not even at their Nest; a file goes to the Nest only
//! as frames; the receipt timer runs only towards a member that receipts
//! group content, a file's with the longer time; odd questions are refused.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, v: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "sendtable": v })).map_err(|e| format!("{e:?}"))
}

fn steps(m: &AppModel, way: &str) -> Vec<String> {
    ask(m, json!({ "q": "row", "way": way })).unwrap()["steps"].as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

fn pos(s: &[String], step: &str) -> usize {
    s.iter().position(|x| x == step).unwrap_or_else(|| panic!("{step} missing in {s:?}"))
}

const GROUP_WAYS: [&str; 3] = ["sendGroupText", "sendGroupFile", "sendGroupEvent"];

#[test]
fn no_group_content_over_the_unproven_line_or_to_a_blocked_member() {
    let m = core();
    for way in GROUP_WAYS {
        let s = steps(&m, way);
        assert!(s.contains(&"closed".to_string()), "{way} holds fail-closed");
        let nest = s.iter().position(|x| x == "nest" || x == "nestFrames").unwrap_or_else(|| panic!("{way}: no Nest"));
        assert!(pos(&s, "block") < nest, "{way}: the block before the member's Nest");
        assert!(!s.contains(&"line".to_string()), "{way}: content waits at the Nest, it is not dropped");
    }
}

#[test]
fn a_refused_file_goes_nowhere() {
    let m = core();
    let s = steps(&m, "sendGroupFile");
    assert_eq!(s.first().map(String::as_str), Some("refused"), "the refusal before anything else");
    assert!(s.contains(&"nestFrames".to_string()) && !s.contains(&"nest".to_string()), "a file reaches a Nest only as frames: {s:?}");
    for way in ["sendGroupText", "sendGroupEvent"] {
        assert!(!steps(&m, way).contains(&"refused".to_string()), "{way}");
    }
}

#[test]
fn the_group_receipt_timer_only_towards_a_member_that_receipts() {
    let m = core();
    let arm = |way: &str, id: bool, ack: bool| ask(&m, json!({ "q": "arm", "way": way, "id": id, "room": "a:b", "groupAck": ack })).unwrap();
    assert_eq!(arm("sendGroupText", true, true), json!(6000));
    assert_eq!(arm("sendGroupText", true, false), Value::Null, "an older member is not woken for nothing");
    assert_eq!(arm("sendGroupText", false, true), Value::Null);
    assert_eq!(arm("sendGroupFile", true, true), json!(30000), "a file's receipt has more time");
    assert_eq!(arm("sendGroupFile", true, false), Value::Null);
    assert_eq!(arm("sendGroupEvent", true, true), Value::Null, "an event arms none");
    assert_eq!(ask(&m, json!({ "q": "fileAckMs" })).unwrap(), json!(30000));
    // A 1:1 text still arms only on a pair room, whatever the member says.
    assert_eq!(ask(&m, json!({ "q": "arm", "way": "send", "id": true, "room": "group-x", "groupAck": true })).unwrap(), Value::Null);
}

#[test]
fn odd_group_questions() {
    let m = core();
    assert!(ask(&m, json!({ "q": "arm", "way": "sendGroupText", "id": true, "room": "a:b" })).is_err(), "a group way asks the member's receipts");
    assert!(ask(&m, json!({ "q": "arm", "way": "sendGroupFile", "id": true, "room": "a:b", "groupAck": "yes" })).is_err());
    assert!(ask(&m, json!({ "q": "fileAckMs", "way": "sendGroupFile" })).is_err());
}
