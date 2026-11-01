//! A child's admission to a circle group against the web app's vectors
//! (circle-group-admission.json, 4010x; writer
//! `scripts/native-shared/vectors/circle-group-admission.ts`, written before
//! the web ran it on the core). Each case runs its op the adapter's way (the
//! writers as an action; a dismissal drops the held invitation after it); the
//! answer and the four stores after are the web's.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-group-admission.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn stores() -> [(&'static str, LocalKey); 4] {
    [
        ("aregoland_group_guardian_admitted", keys::AREGOLAND_GROUP_GUARDIAN_ADMITTED),
        ("aregoland_group_invitations_held", keys::AREGOLAND_GROUP_INVITATIONS_HELD),
        ("aregoland_group_invitations_dismissed", keys::AREGOLAND_GROUP_INVITATIONS_DISMISSED),
        ("aregoland_group_creations_held", keys::AREGOLAND_GROUP_CREATIONS_HELD),
    ]
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, write: bool) -> Value {
    let mut q = args.clone();
    q.insert(if write { "op" } else { "q" }.into(), json!(op));
    q.insert("clock".into(), json!(NOW.to_string()));
    q.insert("answers".into(), json!({}));
    let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) };
    v.unwrap_or_else(|e| panic!("{op}: {e:?}"))
}

const WRITERS: [&str; 10] = [
    "markGroupAdmittedByGuardian", "storeAdmitted", "admissionUpsert", "dropAdmitted", "holdGroupInvitation", "dropHeld",
    "dismissGroupInvitation", "undismissGroupInvitation", "holdGroupCreation", "dropHeldGroupCreation",
];

#[test]
fn circle_group_admission_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 80, "circle-group-admission.json: {} cases", cases.len());
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, key) in stores() {
            if let Some(t) = c["seed"][k].as_str() {
                store.put(&key, t.as_bytes()).unwrap();
            }
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW) });
        let f = c["fn"].as_str().unwrap();
        let args = c["args"].as_object().unwrap().clone();
        let out = call(&mut m, f, &args, WRITERS.contains(&f));
        let got = match f {
            "markGroupAdmittedByGuardian" => json!(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["ok"].to_string()),
            "dropHeldGroupCreation" => json!(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["ret"].to_string()),
            "dropHeld" => json!("null"),
            "dismissGroupInvitation" => {
                if out == json!("true") {
                    call(&mut m, "dropHeld", &args, true);
                }
                out
            }
            _ => out,
        };
        // A function without an answer wrote `null` (no JSON text).
        let want = if c["ret"].is_null() { json!("null") } else { c["ret"].clone() };
        assert_eq!(got, want, "{name}: answer");
        for (k, key) in stores() {
            let held = store.get(&key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][k].as_str(), "{name}: {k}");
        }
    }
}
