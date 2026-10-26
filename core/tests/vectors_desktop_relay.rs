//! The desktop relay's rules against the web app's vectors
//! (desktop-relay.json, 3835am card 10; writer
//! `scripts/native-shared/vectors/desktop-relay.ts`, written before the web ran
//! them on the core): message shapes, pieces, write allowance, offer hashes,
//! and — on the same small cloud index, laid through the index part — which
//! „eigener PC" slots each device holds.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn text(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

/// The writer's index, record for record in its order.
pub fn seed(m: &mut AppModel) {
    let at = "2026-10-21T12:00:00.000Z";
    let mut save = |kind: &str, record: Value| {
        m.act(Card::Cloud, json!({ "index": { "op": "save", "kind": kind, "record": record.to_string() } })).unwrap();
    };
    for (id, parent) in [("root", Value::Null), ("mid", json!("root")), ("leaf", json!("mid")), ("lone", Value::Null), ("c1", json!("c2")), ("c2", json!("c1"))] {
        save("folder", json!({ "id": id, "parentFolderId": parent, "name": id, "updatedAt": at }));
    }
    for (id, provider, config) in [
        ("root:0", "aregoland-desktop", json!({ "desktop_device_id": "DEV-PC", "path": "A" })),
        ("root:1", "aregoland-desktop", json!({ "desktop_device_id": "DEV-OTHER", "path": "B" })),
        ("root:2", "custom-s3", json!({ "bucket": "x" })),
        ("root:3", "aregoland-desktop", json!({ "path": "unbound" })),
        ("leaf:0", "aregoland-desktop", json!({ "desktop_device_id": "DEV-PC", "path": "L" })),
        ("rootx:0", "aregoland-desktop", json!({ "desktop_device_id": "DEV-PC", "path": "prefix-trap" })),
        ("lone:0", "aregoland-desktop", Value::Null),
        ("lone:1", "aregoland-desktop", json!("text")),
        ("c1:0", "aregoland-desktop", json!({ "desktop_device_id": "DEV-PC", "path": "cycle" })),
        ("mid:0", "aregoland-desktop", json!({ "desktop_device_id": "", "path": "empty binding" })),
    ] {
        save("providerAccountRef", json!({ "id": id, "provider": provider, "config": config, "updatedAt": at }));
    }
}

#[test]
fn every_relay_rule_as_the_web_did_it() {
    let p = format!("{}/../native/shared/generated/vectors/desktop-relay.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    let q = |m: &AppModel, x: Value| m.query(Card::Cloud, json!({ "desktopRelay": x })).unwrap();

    for msg in v["messages"].as_array().unwrap() {
        assert_eq!(q(&m, json!({ "q": "isMessage", "payload": msg["msg"] })), msg["ret"], "{}", msg["msg"]);
    }
    for p in v["pieces"].as_array().unwrap() {
        assert_eq!(q(&m, json!({ "q": "pieces", "total": p["total"] })), text(&p["ret"]), "pieces {}", p["total"]);
    }
    for a in v["allowance"].as_array().unwrap() {
        assert_eq!(q(&m, json!({ "q": "writeAllowance", "total": a["total"] })), a["ret"], "allowance {}", a["total"]);
    }
    for h in v["hashes"].as_array().unwrap() {
        assert_eq!(q(&m, json!({ "q": "offerHash", "sha256": h["sha256"] })), h["ret"], "hash {}", h["sha256"]);
    }
    seed(&mut m);
    for s in v["slots"].as_array().unwrap() {
        let got = q(&m, json!({ "q": "slots", "folderId": s["folderId"], "me": s["me"] }));
        assert_eq!(got, s["ret"], "slots {} for {}", s["folderId"], s["me"]);
    }
}
