//! Attacks on card 5's answers (4460j, `core/src/cards/day/answers.rs`):
//! a guardian's answer files only from the asked guardian's proven line and
//! never makes the packet's device the organiser; a decline never goes to
//! myself; a long outbox or invitee list is read once.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

fn ask(r: &people_rig::Rig, q: &str, args: Value) -> Value {
    let call = json!({ "alt": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, call).expect("an answer");
    let v: Value = serde_json::from_str(t.as_str().unwrap()).unwrap();
    v["v"].clone()
}

fn entry(id: &str, parent: &str, group: &str, status: &str) -> Value {
    json!({ "proposalId": id, "parentDeviceId": parent, "proposalGroupId": group, "status": status, "title": "T", "date": "2026-10-24", "startTime": "18:00", "duration": "1h" })
}

#[test]
fn the_packet_never_names_the_organiser() {
    let r = rig();
    let outbox = json!([entry("p1", "guardian", "", "pending")]);
    let res = json!({ "proposalId": "p1", "parentDeviceId": "attacker", "approved": true, "eventId": "ev" });
    let need = ask(&r, "proposalAnswer", json!({ "outbox": outbox, "res": res, "peer": "attacker" }));
    assert_eq!(need, json!({ "need": ["guardian"] }), "the proof asked is the asked guardian's");
    let plan = ask(&r, "proposalAnswer", json!({ "outbox": outbox, "res": res, "peer": "attacker", "proven": true }));
    assert_eq!(plan["invitation"]["organizerDeviceId"], json!("guardian"));
    let plan = ask(&r, "proposalAnswer", json!({ "outbox": outbox, "res": { "proposalId": "p1", "approved": true }, "peer": "x", "proven": true }));
    assert_eq!(plan["copy"]["organizerDeviceId"], json!("guardian"));
    assert_eq!(plan["copy"]["invitees"][0]["deviceId"], json!("guardian"));
}

#[test]
fn no_proof_files_nothing() {
    let r = rig();
    let outbox = json!([entry("p1", "guardian", "", "pending")]);
    for (peer, proven) in [(json!(null), json!(true)), (json!(""), json!(true)), (json!("x"), json!(false)), (json!("x"), json!(0)), (json!("x"), json!(""))] {
        let plan = ask(&r, "proposalAnswer", json!({ "outbox": outbox, "res": { "proposalId": "p1", "approved": true, "eventId": "e" }, "peer": peer, "proven": proven }));
        assert_eq!(plan, json!({ "verdict": "notYet" }), "{peer} {proven}");
    }
    let plan = ask(&r, "proposalAnswer", json!({ "outbox": outbox, "res": { "proposalId": "p9", "approved": true }, "peer": "x", "proven": true }));
    assert_eq!(plan, json!({ "verdict": "never" }));
}

#[test]
fn one_approval_per_group() {
    let r = rig();
    let outbox = json!([entry("p2", "g2", "g", "approved"), entry("p1", "g1", "g", "pending")]);
    let plan = ask(&r, "proposalAnswer", json!({ "outbox": outbox, "res": { "proposalId": "p1", "approved": true, "eventId": "e" }, "peer": "x", "proven": true }));
    assert_eq!(plan, json!({ "verdict": "filed", "status": "approved" }), "a sibling filed it already");
    let again = json!([entry("p1", "g1", "g", "approved")]);
    let plan = ask(&r, "proposalAnswer", json!({ "outbox": again, "res": { "proposalId": "p1", "approved": true }, "peer": "x", "proven": true }));
    assert_eq!(plan, json!({ "verdict": "filed" }), "a repeat files nothing");
}

#[test]
fn the_decline_never_goes_to_me_and_long_lists_are_read_once() {
    let r = rig();
    let mut invitees: Vec<Value> = (0..20_000).map(|i| json!({ "deviceId": format!("d{i}") })).collect();
    invitees.push(json!({ "deviceId": "me" }));
    let started = std::time::Instant::now();
    let plan = ask(&r, "declineWay", json!({ "ev": { "id": "a", "invitees": invitees }, "me": "me" }));
    let targets = plan["targets"].as_array().unwrap();
    assert_eq!(targets.len(), 20_000);
    assert!(!targets.contains(&json!("me")));
    let outbox: Vec<Value> = (0..20_000).map(|i| entry(&format!("p{i}"), "g", "grp", "pending")).collect();
    let plan = ask(&r, "proposalAnswer", json!({ "outbox": outbox, "res": { "proposalId": "p19999", "approved": true }, "peer": "x", "proven": true }));
    assert_eq!(plan["status"], json!("approved"));
    assert!(started.elapsed().as_secs() < 20, "{:?}", started.elapsed());
    let plan = ask(&r, "declineWay", json!({ "ev": { "id": "invite-x", "organizerDeviceId": "o" }, "me": null }));
    assert_eq!(plan, json!({ "way": "answer", "id": "x" }));
}
