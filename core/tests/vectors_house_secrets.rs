//! The house cloud's provider secrets and bridges against the web app's
//! vectors (house-secrets.json, 3835cs card 10; writer
//! `scripts/native-shared/vectors/house-secrets.ts`, written before the web
//! ran them on the core): the slot ids, the non-secret configs, the provider
//! identities and the chain plans; every store step from the store and notes
//! as they stood before it (answer, events, store and notes after); the
//! bridges, founder devices and eligible requesters in seven situations. The
//! arriving secrets (unwrapped on the web) and the revocation's sends are the
//! web's; the web run through the adapter holds them to the same file.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-secrets.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new(now: i64) -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) });
        Rig { m, store }
    }
    fn put(&self, name: &str, v: &Value) {
        let key = LocalKey::known(name).unwrap();
        match v.as_str() {
            Some(t) => self.store.put(&key, t.as_bytes()).unwrap(),
            None => self.store.remove(&key).unwrap(),
        }
    }
    fn get(&self, name: &str) -> Value {
        self.store.get(&LocalKey::known(name).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn ask(&self, mut q: Value, name: &str) -> Value {
        q["q"] = json!(name);
        self.m.query(Card::Cloud, json!({ "houseSecrets": q })).unwrap()
    }
}

/// The web's `JSON.stringify(ret)`: `null` is the text "null"; `remove` and
/// `prune` return nothing (`undefined` → null), whatever the core says.
fn ret(call: &Value, v: Value) -> Value {
    if call["op"] == "remove" || call["op"] == "prune" {
        return Value::Null;
    }
    match v {
        Value::Null => Value::String("null".into()),
        Value::Bool(b) => Value::String(b.to_string()),
        other => other,
    }
}

#[test]
fn rules_ids_configs_identities_and_plans() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    for c in v["ids"].as_array().unwrap() {
        let q = json!({ "spaceId": json!(c["space"]).to_string(), "folderId": json!(c["folder"]).to_string(), "position": json!(c["position"]).to_string() });
        assert_eq!(r.ask(q, "slotId"), c["ret"], "slot id {c}");
    }
    for c in v["nonSecret"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "provider": c["provider"], "config": c["config"] }), "nonSecret"), c["ret"], "non-secret {c}");
    }
    for c in v["identities"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "provider": c["provider"], "config": c["config"] }), "identity"), c["ret"], "identity {c}");
    }
    for c in v["plans"].as_array().unwrap() {
        let q = json!({ "spaceId": json!(v["space"]).to_string(), "folderId": "\"fo-1\"", "existing": c["existing"], "input": c["input"], "result": c["result"], "nowIso": "2026-10-21T12:00:00.000Z" });
        assert_eq!(r.ask(q, "plan"), c["ret"], "plan: {}", c["name"]);
    }
}

#[test]
fn every_store_step_from_the_store_before_it() {
    let v = vectors();
    let steps = v["steps"].as_array().unwrap();
    let mut played = 0;
    for (i, s) in steps.iter().enumerate() {
        if s["call"].is_null() {
            continue;
        }
        let mut r = Rig::new(v["now"].as_i64().unwrap());
        let before = if i == 0 { json!({ "store": null, "notes": null }) } else { steps[i - 1].clone() };
        r.put("aregoland_space_cloud_folder_secrets", &before["store"]);
        r.put("aregoland_sync_tombstones", &before["notes"]);
        let name = s["name"].as_str().unwrap();
        let call = &s["call"];
        let (out, events) = if call.get("q").is_some() {
            (r.m.query(Card::Cloud, json!({ "houseSecrets": call })).unwrap(), json!([]))
        } else {
            let done = r.m.act(Card::Cloud, json!({ "houseSecrets": call })).unwrap();
            (done["out"].clone(), done["events"].clone())
        };
        assert_eq!(ret(call, out), s["ret"], "answer of {name}");
        assert_eq!(events, s["events"], "events of {name}");
        assert_eq!(r.get("aregoland_space_cloud_folder_secrets"), s["store"], "store after {name}");
        assert_eq!(r.get("aregoland_sync_tombstones"), s["notes"], "notes after {name}");
        played += 1;
    }
    assert_eq!(played, 13);
}

#[test]
fn bridges_founder_devices_and_eligible_requesters() {
    let v = vectors();
    let now = v["now"].as_i64().unwrap();
    let space = v["space"].as_str().unwrap();
    let ids = |k: &str| v[k].as_str().unwrap().to_string();
    let (f, f2, d, me, m, x) = (ids("founder"), ids("founder2"), ids("delegate"), ids("me"), ids("member"), ids("stranger"));
    for c in v["bridgeCases"].as_array().unwrap() {
        let r = Rig::new(now);
        let key = aregoland_core::doors::families::AREGOLAND_SPACE_DELEGATION_.key(space);
        if let Some(p) = c["policy"].as_str() {
            r.store.put(&key, p.as_bytes()).unwrap();
        }
        let spaces: Value = serde_json::from_str(c["spaces"].as_str().unwrap()).unwrap();
        let house = spaces.as_array().unwrap().iter().find(|s| s["id"] == space).map(|h| h.to_string());
        let q = |extra: Value| {
            let mut o = json!({ "spaceId": space, "space": house });
            for (k, x) in extra.as_object().unwrap() {
                o[k] = x.clone();
            }
            o
        };
        let name = c["name"].as_str().unwrap();
        assert_eq!(r.ask(q(json!({})), "bridges"), c["list"], "bridges: {name}");
        let founders: Vec<Value> = [&f, &f2, &d, &me, &String::new()].iter().map(|dev| r.ask(json!({ "space": house, "deviceId": dev }), "founderDevice")).collect();
        assert_eq!(json!(founders), c["founderDevices"], "founder devices: {name}");
        let elig: Vec<Value> = [&d, &m, &x, &me, &"aregoland".to_string(), &String::new()].iter()
            .map(|req| r.ask(q(json!({ "requester": req, "me": f, "now": now })), "eligible")).collect();
        assert_eq!(json!(elig), c["eligible"], "eligible: {name}");
        assert_eq!(r.ask(q(json!({ "requester": d, "me": me, "now": now })), "eligible"), c["eligibleAsMe"], "eligible asked of a member: {name}");
    }
}
