//! Notices and echo (cover 4458, piece 4458h) against the web app's vectors
//! (people-notices.json; writer `scripts/native-shared/vectors/people-notices.ts`,
//! written before the web ran them on the core): the withdrawal echo through
//! card 0's part `echo` (each snapshot's state from the step's `facts`), the
//! forced AL-ID notices through card 2's part `alIdForced`, the
//! contact-added notice through card 4's part `added` (own identity, roster
//! and contact answers from `facts`) — the same answers, events and stores.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::*;
use serde_json::{json, Value};

fn text(v: Value) -> Value {
    serde_json::from_str(v.as_str().unwrap_or_else(|| panic!("no text: {v}"))).unwrap()
}

fn has(step: &Value, event: &str) -> bool {
    step["events"].as_array().unwrap().iter().any(|e| e == event)
}

#[test]
fn notices_and_echo_step_by_step() {
    let v = vectors("notices");
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "too few steps");
    let mut r = rig();
    for (i, step) in steps.iter().enumerate() {
        let at = format!("notices step {i} {} {}", step["op"], step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let f = &step["facts"];
        let t = |k: &str| step.get(k).unwrap_or(&Value::Null).to_string();
        let s = |k: &str| step[k].as_str().unwrap_or("").to_string();
        let app_q = |r: &Rig, q: Value| r.m.query(Card::App, json!({ "echo": q })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let acc_q = |r: &Rig, q: Value| r.m.query(Card::Account, json!({ "alIdForced": q })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                r.raw(step["key"].as_str().unwrap(), &step["value"]);
                Value::Null
            }
            "clock" | "enqueue" => step["ret"].clone(),
            "echoLoad" => text(app_q(&r, json!({ "q": "load" }))),
            "echoNote" => {
                let out = r.m.act(Card::App, json!({ "echo": { "op": "note", "echo": t("echo") } })).unwrap();
                assert_eq!(out["saved"] == json!(true), has(step, "aregoland-withdrawal-echo-changed"), "{at}: the event");
                Value::Null
            }
            "echoShown" => {
                let out = r.m.act(Card::App, json!({ "echo": { "op": "shown", "states": f["states"].to_string(), "now": step["now"] } })).unwrap();
                assert_eq!(out["saved"] == json!(true), has(step, "aregoland-withdrawal-echo-changed"), "{at}: the event");
                text(out["shown"].clone())
            }
            "stands" => app_q(&r, json!({ "q": "stands", "echo": t("echo"), "day": s("day"), "today": s("today"), "live": step["live"] })),
            "forcedPending" => text(acc_q(&r, json!({ "q": "pending" }))),
            "spacePending" => text(acc_q(&r, json!({ "q": "spacePending" }))),
            "forcedNote" | "spaceNote" | "forcedDismiss" | "spaceDismiss" | "spaceForget" => {
                let op = step["op"].as_str().unwrap();
                let a = match op {
                    "forcedNote" => json!({ "op": "note", "raw": t("raw"), "alId": t("alId") }),
                    "spaceNote" => json!({ "op": "spaceNote", "spaceId": s("spaceId"), "spaceName": t("name"), "raw": t("raw"), "alId": t("alId") }),
                    "forcedDismiss" => json!({ "op": "dismiss" }),
                    "spaceDismiss" => json!({ "op": "spaceDismiss", "spaceId": s("spaceId") }),
                    _ => json!({ "op": "spaceForget", "spaceId": s("spaceId") }),
                };
                let out = r.m.act(Card::Account, json!({ "alIdForced": a })).unwrap_or_else(|e| panic!("{at}: {e}"));
                if op.ends_with("Note") {
                    let ev = if op == "forcedNote" { "aregoland-al-id-forced" } else { "aregoland-space-al-id-forced" };
                    assert_eq!(out["event"] == json!(true), has(step, ev), "{at}: the event");
                }
                Value::Null
            }
            "ownPeer" => r.ask("added", json!({ "q": "ownPeer", "deviceId": s("deviceId"), "identity": f["identity"], "identityDevice": f["identityDevice"], "roster": f["roster"] })).unwrap(),
            "claim" => {
                let own = r.ask("added", json!({ "q": "ownPeer", "deviceId": s("deviceId"), "identity": f["identity"], "identityDevice": f["identityDevice"], "roster": f["roster"] })).unwrap() == json!(true);
                r.act("added", json!({ "op": "claim", "deviceId": s("deviceId"), "furtherId": step["furtherId"], "own": own, "known": !own && f["known"] == json!(true) })).unwrap()
            }
            "show" => {
                let first = r.act("added", json!({ "op": "announce", "deviceId": s("deviceId"), "furtherId": step["furtherId"] })).unwrap() == json!(true);
                assert_eq!(first, !step["ret"].as_array().unwrap().is_empty(), "{at}: who announces");
                step["ret"].clone()
            }
            "reset" => {
                r.act("added", json!({ "op": "reset" })).unwrap();
                Value::Null
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}: answer");
        for (name, key) in [("echo", "aregoland_withdrawal_echo"), ("forced", "aregoland_al_id_forced"), ("spaces", "aregoland_space_al_id_forced")] {
            let parse = |t: Option<&str>| t.map(|t| serde_json::from_str::<Value>(t).unwrap_or(json!(t)));
            assert_eq!(parse(r.seen(key).as_deref()), parse(step["stores"][name].as_str()), "{at}: store {name}");
        }
    }
}
