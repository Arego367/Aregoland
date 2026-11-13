//! Card 0's part `delivery`, the send room's Ausweis and the table of the
//! wire's sends (4454al), against the web app's own run
//! (`vectors/send-room.json`, writer `scripts/native-shared/vectors/send-room.ts`):
//! every step the web took with its issuers and Ausweise, replayed through
//! the JSON face `send-room.ts` calls — the platform's part (which object is
//! which token, which module holds which origin, the log line's words)
//! played here as the adapter plays it — must give the same room or
//! refusal, count the same refusals, and know the same uses and kinds; and
//! every row of `OUTBOUND_P2P` is the core's row.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/send-room.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

#[test]
fn every_step_as_the_web_send_room_took_it() {
    let v = vectors();
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    // The platform's half, as the adapter keeps it.
    let mut claimed: BTreeSet<String> = BTreeSet::new();
    let mut held: BTreeMap<String, bool> = BTreeMap::new();
    let mut passes: BTreeMap<String, u64> = BTreeMap::new();
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = a["op"].as_str().unwrap();
        let at = format!("step {i} ({op})");
        let s = |k: &str| a[k].as_str().unwrap().to_string();
        let result = match op {
            "claim" => {
                let o = s("origin");
                if !["door", "resend", "before-door"].contains(&o.as_str()) {
                    json!({ "threw": format!("[send-room] unbekannte Herkunft „{o}\"") })
                } else if !claimed.insert(o.clone()) {
                    json!({ "threw": format!("[send-room] die Herkunft „{o}\" ist schon vergeben — ein Ausweis dieser Herkunft kommt nur aus ihrem Modul") })
                } else {
                    held.insert(o, true);
                    json!("claimed")
                }
            }
            "release" => {
                let o = s("origin");
                if held.get(&o) == Some(&true) {
                    held.insert(o.clone(), false);
                    claimed.remove(&o);
                }
                Value::Null
            }
            "issue" => {
                let o = s("origin");
                if held.get(&o) != Some(&true) {
                    json!({ "threw": format!("[send-room] Aussteller „{o}\" ist zurückgegeben") })
                } else {
                    let t = act(&mut m, json!({ "op": "roomIssue", "origin": o, "room": a["room"], "kind": a["kind"] }));
                    passes.insert(s("as"), t.as_u64().unwrap());
                    a["room"].clone()
                }
            }
            "revoke" => {
                if let Some(t) = passes.get(&s("pass")) {
                    act(&mut m, json!({ "op": "roomRevoke", "origin": a["by"], "token": t }));
                }
                Value::Null
            }
            "admit" => {
                let p = s("pass");
                // A string, a copy or a look-alike object carries no token.
                let token = passes.get(&p).copied();
                let r = act(&mut m, json!({ "op": "roomAdmit", "token": token, "kinds": a["kinds"] }));
                let logged: Vec<Value> = step["logged"].as_array().unwrap().clone();
                if r["room"].is_null() {
                    assert_eq!(logged.len(), 1, "{at}: one log line");
                    let line = logged[0].as_str().unwrap();
                    match r["why"].as_str().unwrap() {
                        "kind" => assert!(line.contains(&format!("Ausweis für „{}\"", r["kind"].as_str().unwrap())), "{at}: {line}"),
                        "revoked" => assert!(line.ends_with("(eingezogen)"), "{at}: {line}"),
                        _ => assert!(!line.ends_with("(eingezogen)") && line.contains("kein gültiger Sende-Ausweis"), "{at}: {line}"),
                    }
                } else {
                    assert!(logged.is_empty(), "{at}: no log line");
                }
                r["room"].clone()
            }
            "refused" => {
                let t = passes[&s("pass")];
                act(&mut m, json!({ "op": "roomRefused", "token": t, "before": a["before"] }))
            }
            other => panic!("unknown op {other}"),
        };
        assert_eq!(result, step["result"], "{at}: result");
        assert_eq!(act(&mut m, json!({ "op": "roomRejections" })), step["rejections"], "{at}: refusals counted");
        for (name, t) in &passes {
            assert_eq!(act(&mut m, json!({ "op": "roomUsed", "token": t })), step["used"][name], "{at}: {name} used");
            assert_eq!(act(&mut m, json!({ "op": "roomKind", "token": t })), step["kinds"][name], "{at}: {name} kind");
        }
    }
}

#[test]
fn every_wire_send_row_is_the_cores() {
    let (v, m) = (vectors(), AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }));
    let rows = match m.query(Card::App, json!({ "delivery": { "q": "outboundRows" } })).unwrap() {
        Value::String(s) => serde_json::from_str::<Value>(&s).unwrap(),
        other => panic!("{other}"),
    };
    let want = v["outbound"].as_array().unwrap();
    assert_eq!(rows.as_object().unwrap().len(), want.len(), "every tag, no more");
    for e in want {
        assert_eq!(rows[e["key"].as_str().unwrap()], e["rule"], "{}", e["key"]);
    }
}
