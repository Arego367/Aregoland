//! Card 0's part `delivery`, the resend door and the ask before a resend
//! (4454w), against the web app's own runs (`vectors/delivery-resend.json`,
//! writer `scripts/native-shared/vectors/delivery-resend.ts`): every
//! `resendFromQueue` step replayed through the JSON face the adapter
//! `delivery-resend.ts` calls (`resendOpen`, then `noteSend` when the line
//! took the bytes, then `dueIn`) must be held or let through as the web did,
//! report the same attempt and receipt expectation and leave the same send
//! record; every `collectAskItems` case through `askItems` must ask about the
//! same entries. One page for the whole run, as the writer's.

use std::collections::HashSet;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// `FIXED_NOW` of the writers' environment (2026-10-21T12:00:00Z).
const T0: i64 = 1_792_584_000_000;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/delivery-resend.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn text(v: Value) -> Value {
    match v {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

/// The attempt as the probe line shows it: the number, `?` on a queue way without a count, nothing on the delta way.
fn attempt_shown(plan: &Value, via: &str) -> Value {
    if via == "delta" {
        return Value::Null;
    }
    match &plan["attempt"] {
        Value::Null => json!("?"),
        Value::Number(n) => json!(n.to_string()),
        Value::String(s) => json!(s),
        other => panic!("attempt {other}"),
    }
}

#[test]
fn every_resend_as_the_web_door_did_it() {
    let (v, mut m) = (vectors(), model());
    let me = v["me"].as_str().unwrap();
    let mut held = 0;
    for (i, s) in v["resend"].as_array().unwrap().iter().enumerate() {
        let a: Value = serde_json::from_str(s["args"].as_str().unwrap()).unwrap();
        let now = T0 + a["at"].as_i64().unwrap();
        let room = format!("{me}:{}", a["peer"].as_str().unwrap());
        let via = a["via"].as_str().unwrap();
        let way = a["way"].as_str().unwrap();
        let at = format!("resend {i} {a}");
        let plan = text(
            m.act(Card::App, json!({ "delivery": { "op": "resendOpen", "kind": a["kind"], "room": room, "receipt": a["receipt"],
                "unacked": a["unacked"], "via": via, "now": now } }))
            .unwrap(),
        );
        if plan["notDue"] == json!(true) {
            held += 1;
            assert_eq!(s["result"], json!("not-due"), "{at}: held");
            assert_eq!(s["calls"], json!(0), "{at}: the callback ran");
            assert_eq!(s["noted"], json!(false), "{at}: noted");
        } else {
            // The callback runs once; what it answers is the way's (the writer's stand-in line).
            let ok = way == "take";
            let result = match way {
                "take" => json!(true),
                "throw" => json!("threw"),
                _ => json!(false),
            };
            assert_eq!(s["result"], result, "{at}: result");
            assert_eq!(s["calls"], json!(1), "{at}: callback");
            assert_eq!(s["noted"], json!(true), "{at}: noted");
            assert_eq!(s["attempt"], attempt_shown(&plan, via), "{at}: attempt");
            assert_eq!(s["expectation"], plan["expectation"], "{at}: expectation");
            // The probe names an Ausweis no way presented — only when a way refused
            // the send without it (4540c; the platform's check, beside the core).
            assert_eq!(s["ticketUnused"], json!(way == "stranger"), "{at}: Ausweis");
            if ok && plan["spaced"] == json!(true) {
                m.act(Card::App, json!({ "delivery": { "op": "noteSend", "kind": a["kind"], "room": room, "receipt": a["receipt"],
                    "startedAt": now, "unacked": plan["noteUnacked"], "now": now } }))
                .unwrap();
            }
        }
        let due = |n: Value| text(m.query(Card::App, json!({ "delivery": { "q": "dueIn", "kind": a["kind"], "room": room, "receipt": a["receipt"], "unacked": n, "now": now } })).unwrap());
        let want = if a["unacked"].is_null() { Value::Null } else { due(a["unacked"].clone()) };
        assert_eq!(s["dueIn"], want, "{at}: due at the count");
        assert_eq!(s["dueInNext"], due(json!(a["unacked"].as_f64().unwrap_or(0.0) + 1.0)), "{at}: due at the next count");
    }
    assert!(held > 0, "no step was held");
}

#[test]
fn every_ask_as_the_web_collected_it() {
    let (v, m) = (vectors(), model());
    for c in v["asks"].as_array().unwrap() {
        let sources: Value = serde_json::from_str(c["sources"].as_str().unwrap()).unwrap();
        let recent: HashSet<&str> = c["recent"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
        // What the adapter hands over: every candidate with a kind and a text id, in source order.
        let candidates: Vec<Value> = sources
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|l| l.as_array().unwrap().iter())
            .filter(|x| x["kind"].is_string() && x["id"].as_str().is_some_and(|s| !s.is_empty()))
            .map(|x| json!({ "kind": x["kind"], "id": x["id"], "recent": recent.contains(x["id"].as_str().unwrap()) }))
            .collect();
        let got = text(m.query(Card::App, json!({ "delivery": { "q": "askItems", "candidates": candidates } })).unwrap());
        assert_eq!(got, c["items"], "ask {}", c["name"]);
    }
}
