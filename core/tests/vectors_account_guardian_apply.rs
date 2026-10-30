//! The account card's guardian apply part, against the web app's vectors
//! (account-guardian-apply.json, 3900f; writer
//! `scripts/native-shared/vectors/account-guardian-apply.ts`, written before
//! the web ran them on the core): every guardian setting through card 2's
//! JSON face with the facts the web read for it — the same result, the same
//! bytes in every key the core writes, the same notices in the same order.
//! What other cards write for it (card 0's notifications, quiet hours and age
//! level, card 5's weekly reward, the lock memo) is the web's; its result for
//! the weekly reward is the web's too. Before each step the store holds what
//! the web's held after the step before.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The keys the core reads for an apply.
const READ: &[(&str, LocalKey)] = &[("aregoland_notifications", keys::AREGOLAND_NOTIFICATIONS)];

/// The keys the core writes for an apply.
const OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_language", keys::AREGOLAND_LANGUAGE),
    ("aregoland_start_screen", keys::AREGOLAND_START_SCREEN),
    ("aregoland_child_settings", keys::AREGOLAND_CHILD_SETTINGS),
    ("aregoland_child_room_likes", keys::AREGOLAND_CHILD_ROOM_LIKES),
    ("aregoland_child_call_votes", keys::AREGOLAND_CHILD_CALL_VOTES),
    ("aregoland_child_allow_links", keys::AREGOLAND_CHILD_ALLOW_LINKS),
    ("aregoland_child_world_mode", keys::AREGOLAND_CHILD_WORLD_MODE),
    ("aregoland_child_space_search", keys::AREGOLAND_CHILD_SPACE_SEARCH),
    ("aregoland_child_strangers", keys::AREGOLAND_CHILD_STRANGERS),
    ("aregoland_guardian_fsk_last", keys::AREGOLAND_GUARDIAN_FSK_LAST),
];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianApply": a })).map_err(|e| e.to_string())
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianApply": q })).unwrap()
    }
    fn raw(&self, k: &LocalKey) -> Value {
        match self.store.get(k).unwrap() {
            Some(b) => json!(String::from_utf8(b).unwrap()),
            None => Value::Null,
        }
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
}

/// The web's `applyGuardianSetting` around the core's plan.
fn apply(r: &mut Rig, kategorie: &str, payload: &str, facts: &Value, web_ret: &Value) -> (Value, Vec<Value>) {
    let mut f = json!({
        "self": facts["self"], "languages": facts["languages"], "blockedScreens": facts["blockedScreens"], "quiet": facts["quiet"],
    });
    if !facts["fsk"].is_null() {
        f["fsk"] = facts["fsk"].clone();
    }
    let plan = r.act(json!({ "op": "apply", "kategorie": kategorie, "payload": payload, "facts": f })).unwrap();
    let mut result = plan["result"].clone();
    if plan["effect"].get("rewards").is_some() {
        // Card 5 reads and applies it on the web; its answer is the web's.
        assert!(web_ret["unknown"] == json!(true) || web_ret["applied"] == json!(true), "rewards: {web_ret}");
        result = web_ret.clone();
    }
    let mut events: Vec<Value> = plan["events"].as_array().unwrap().clone();
    if result["applied"] == json!(true) && result.get("ignored").is_none() {
        events.push(json!("aregoland-guardian-locks-changed"));
    }
    (result, events)
}

#[test]
fn every_guardian_setting_step_by_step() {
    let v = vectors("account-guardian-apply.json");
    let me = v["me"].as_str().unwrap().to_string();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 400);
    let mut r = rig();
    let mut before = json!({});
    let mut checked = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("apply step {i} {} {}", step["op"], step["kategorie"]);
        for (name, key) in READ.iter().chain(OWNED) {
            r.set(key, &before[*name]);
        }
        let k = step["kategorie"].as_str().unwrap_or("");
        let facts = &step["facts"];
        let got = match step["op"].as_str().unwrap() {
            "raw" | "account" | "safeDefaults" => None,
            "apply" => Some(apply(&mut r, k, step["payload"].as_str().unwrap(), facts, &step["ret"])),
            "safe" => match r.ask(json!({ "q": "safeState", "kategorie": k })) {
                Value::Null => Some((Value::Null, Vec::new())),
                Value::String(p) => Some(apply(&mut r, k, &p, facts, &step["ret"])),
                other => panic!("{at}: {other}"),
            },
            "sealed" | "plain" => {
                let payload = step.get("sealed").unwrap_or(&step["payload"]).as_str().unwrap().to_string();
                let jwk = v["keys"]["mine"].to_string();
                match r.act(json!({ "op": "open", "deviceId": me, "jwk": jwk, "payload": payload })) {
                    Ok(Value::String(text)) => Some(apply(&mut r, k, &text, facts, &step["ret"])),
                    Ok(other) => panic!("{at}: {other}"),
                    Err(_) => Some((json!({ "applied": false, "changed": false, "unopened": true }), Vec::new())),
                }
            }
            other => panic!("{at}: no op {other}"),
        };
        if let Some((ret, events)) = got {
            assert_eq!(ret, step["ret"], "{at}: result");
            assert_eq!(json!(events), step["events"], "{at}: notices");
            for (name, key) in OWNED {
                // The web's language load (`setLanguage`) runs on after its
                // step and writes the key where a later step awaits.
                if *name == "aregoland_language" && k != "language" {
                    continue;
                }
                assert_eq!(r.raw(key), step["store"][*name], "{at}: stored {name}");
            }
            checked += 1;
        }
        if step["op"] == json!("safeDefaults") {
            let level = before["aregoland_fsk"].as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()["level"].as_f64().unwrap()).unwrap();
            let rule = r.ask(json!({ "q": "safeDefaults", "level": level }));
            assert_eq!(rule["blockRequests"], json!(level >= 12.0), "{at}");
        }
        before = step["store"].clone();
    }
    assert!(checked > 400, "{checked}");
}

#[test]
fn the_core_opens_what_the_web_sealed() {
    // Sealed by the web (card 10's sealing), opened by the core with the right
    // key only.
    let v = vectors("account-guardian-apply.json");
    let me = v["me"].as_str().unwrap();
    let mut r = rig();
    let mine = v["keys"]["mine"].to_string();
    let other = v["keys"]["other"].to_string();
    let web = v["steps"].as_array().unwrap().iter().find(|s| s["op"] == json!("sealed") && s["to"] == json!("me") && s.get("mangle").is_none()).unwrap();
    assert_eq!(r.act(json!({ "op": "open", "deviceId": me, "jwk": mine, "payload": web["sealed"] })).unwrap(), web["text"]);
    assert!(r.act(json!({ "op": "open", "deviceId": me, "jwk": other, "payload": web["sealed"] })).is_err());
}
