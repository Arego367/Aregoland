//! The transfer engine against the web app's vectors (cloud-transfer.json,
//! 3835ao card 10; writer `scripts/native-shared/vectors/cloud-transfer.ts`,
//! written before the web ran it on the core). The vectors see the engine
//! from outside — every call to the adapter; here each run's calls are held
//! against the core's decisions: the plan, whole or parts, resume / stale /
//! fresh, the parts sent, the progress stored after a failed run, by range or
//! whole, and the integrity check.

use std::sync::Arc;

use aregoland_core::doors::families;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000;

#[test]
fn every_transfer_decision_as_the_web_took_it() {
    let p = format!("{}/../native/shared/generated/vectors/cloud-transfer.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let store = Arc::new(MemoryStore::default());
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
    let q = |m: &AppModel, x: Value| m.query(Card::Cloud, json!({ "transfer": x })).unwrap();

    for p in v["plans"].as_array().unwrap() {
        let got = q(&m, json!({ "q": "plan", "size": p["size"], "chunkSize": p["chunkSize"] }));
        assert_eq!(got, serde_json::from_str::<Value>(p["ret"].as_str().unwrap()).unwrap(), "plan {p}");
    }

    let hashes = v["hashes"].clone();
    for r in v["runs"].as_array().unwrap() {
        let name = r["name"].as_str().unwrap();
        let calls: Vec<&str> = r["calls"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
        let id = if name == "multipart, own transfer id" { "T-1" } else { "k" };
        let key = families::AREGOLAND_CLOUD_TRANSFER_.key(id);
        match r["before"].as_str() {
            Some(t) => store.put(&key, t.as_bytes()).unwrap(),
            None => store.remove(&key).unwrap(),
        }
        let first_upload = calls.iter().find(|c| c.starts_with("create") || c.starts_with("part") || c.starts_with("complete") || c.starts_with("abort") || c.starts_with("putWhole"));
        let whole = calls.iter().any(|c| c.starts_with("putWhole"));
        if whole || calls.is_empty() || calls == ["exists k"] {
            continue; // whole puts and the paths that never reach a session decide nothing here
        }
        let size = if name == "whole, empty" { 0 } else { 10 };
        assert_eq!(q(&m, json!({ "q": "whole", "resumable": true, "multipart": true, "size": size, "chunkSize": 4 })), false, "{name}");
        let d = m.act(Card::Cloud, json!({ "transfer": { "op": "resume", "id": id, "size": 10, "chunkSize": 4, "hashes": hashes } })).unwrap();
        let first = first_upload.unwrap();
        let expected = if first.starts_with("abort") { "stale" } else if first.starts_with("create") { "fresh" } else { "resume" };
        assert_eq!(d["act"], expected, "{name}: first call {first}");
        if expected == "resume" {
            let skip = q(&m, json!({ "q": "skip", "progress": d["progress"], "hashes": hashes }));
            // Parts sent in the old session (before any fresh start) are exactly those not skipped.
            let sent: Vec<bool> = (1..=3).map(|n| calls.iter().take_while(|c| !c.starts_with("create")).any(|c| c.starts_with(&format!("part k old {n} ")))).collect();
            let skipped: Vec<bool> = skip.as_array().unwrap().iter().map(|b| b.as_bool().unwrap()).collect();
            let failed_at = calls.iter().take_while(|c| !c.starts_with("create")).filter(|c| c.starts_with("part")).count();
            for (i, s) in skipped.iter().enumerate() {
                if sent[i] || failed_at == 0 {
                    assert_eq!(*s, !sent[i], "{name}: part {}", i + 1);
                }
            }
        }
        // A failed fresh run leaves its progress: begin, then each confirmed part.
        if let Some(after) = r["after"].as_str() {
            if expected == "fresh" {
                let mut prog = m.act(Card::Cloud, json!({ "transfer": { "op": "begin", "id": id, "key": "k", "size": 10, "chunkSize": 4, "uploadId": "up1" } })).unwrap();
                let confirmed = calls.iter().filter(|c| c.starts_with("part k up1")).count().saturating_sub(1);
                for n in 1..=confirmed {
                    prog = m.act(Card::Cloud, json!({ "transfer": { "op": "partDone", "id": id, "progress": prog, "partNumber": n, "etag": format!("e{n}-up1"), "sha256": hashes[n - 1] } })).unwrap();
                }
                assert_eq!(prog, after, "{name}: progress after");
                assert_eq!(String::from_utf8(store.get(&key).unwrap().unwrap()).unwrap(), after, "{name}: stored");
            }
        }
    }

    for d in v["downs"].as_array().unwrap() {
        let name = d["name"].as_str().unwrap();
        let calls: Vec<&str> = d["calls"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
        if calls.is_empty() {
            continue;
        }
        let capable = name.starts_with("range");
        let size = match name { "range, no size" | "integrity ok" | "integrity broken" => Value::Null, "range, size not above a chunk" => json!(4), _ => json!(10) };
        let by_range = q(&m, json!({ "q": "byRange", "capable": capable, "size": size, "chunkSize": 4 }));
        assert_eq!(by_range, calls[0].starts_with("range"), "{name}");
        if let Some(t) = d["ret"]["throws"].as_str().and_then(|t| t.strip_prefix("Error: ")) {
            let actual = t.split(": ").nth(1).unwrap().split(" != ").next().unwrap();
            assert_eq!(q(&m, json!({ "q": "integrity", "actual": actual, "expected": "abc" })), t, "{name}");
        }
    }
    let _ = &mut m;
}
