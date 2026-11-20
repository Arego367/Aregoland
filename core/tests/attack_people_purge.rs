//! Attacks on the one purge scope (4458ad): every way out — a person, a dead
//! device, a sister's note — clears the same scope; no observation of a gone
//! person stays (device names, „zuletzt gesehen", child settings, grants,
//! consents, roster, shared profile); the last guardian is never removed and
//! I am never my own candidate.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn plan(mode: &str, ids: &[&str]) -> Vec<String> {
    let p = rig().ask("purge", json!({ "q": "plan", "mode": mode, "ids": ids, "me": "ME" })).unwrap();
    p.as_array().unwrap().iter().map(|s| s[0].as_str().unwrap().to_string()).collect()
}

#[test]
fn every_way_out_clears_the_same_scope() {
    let scope = ["status", "chat", "callLog", "callsSeen", "pairRoom", "roster", "sharedProfile", "guardianTarget", "kids", "deviceNames", "lastSeen", "callGrants", "consents"];
    for mode in ["person", "sweep", "sister"] {
        let p = plan(mode, &["A"]);
        for s in scope {
            assert!(p.iter().any(|x| x == s), "{mode} misses {s}");
        }
    }
    assert!(plan("person", &["A"]).contains(&"note".to_string()));
    assert!(!plan("sweep", &["A"]).contains(&"note".to_string()), "a sweep sends no removal note");
    assert!(!plan("sister", &["A"]).contains(&"contact".to_string()), "a sister's note removes no contact here");
    assert!(plan("person", &[""]).is_empty(), "the empty id purges nothing");
}

#[test]
fn the_last_guardian_stays_and_i_am_no_candidate() {
    let r = rig();
    let g = |guardian: bool, remaining: f64| r.ask("purge", json!({ "q": "guardian", "guardian": guardian, "remaining": remaining })).unwrap();
    assert_eq!(g(true, 0.0), json!("skip"));
    assert_eq!(g(true, 1.0), json!("remove"));
    assert_eq!(g(false, 0.0), json!("go"));
    let c = r
        .ask("purge", json!({ "q": "candidates", "contacts": [{ "deviceId": "ME" }, { "deviceId": "A" }], "rosters": [{ "devices": [{ "deviceId": "B" }, {}] }], "chats": [{ "id": "G", "isGroup": true }, { "id": "C", "isGroup": false }], "calls": [{ "contactId": "D", "direction": "outgoing", "timestamp": 9 }, { "contactId": "A", "direction": "incoming", "timestamp": 5 }, { "contactId": "A", "direction": "missed", "timestamp": 7 }], "guardians": ["ME", "E"], "me": "ME" }))
        .unwrap();
    assert_eq!(c["candidates"], json!(["A", "B", "C", "D", "E"]));
    assert_eq!(c["lastIncoming"], json!({ "A": 7.0 }));
    assert!(c["lastIncoming"].get("D").is_none(), "an outgoing call is no sign of life");
    let _: Value = c;
}
