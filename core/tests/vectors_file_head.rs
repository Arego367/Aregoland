//! The live line's file head announcement and buffered chunk slots against
//! the web app's vectors (file-head.json, 4931ah; writer
//! `scripts/native-shared/vectors/file-head.ts`, written from `p2p-manager.ts`
//! before these rules ran on the core). Every head is asked of card App's part
//! `filerx` (`head`): announced or not, and with exactly the fields the web's
//! start callback got; every buffered chunk index (`slot`): the slot the web
//! filled, or none.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/file-head.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "filerx": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn every_head_and_slot_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 35);
    let (mut heads, mut slots) = (0, 0);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        if name.contains("lone surrogate") || name.contains("throwing handler") || name.contains("filled slot") {
            continue; // serde cannot read a lone surrogate; the other two are about the web's own try and the run of 4931v
        }
        let log: Value = serde_json::from_str(s["log"].as_str().unwrap()).unwrap();
        if name.starts_with("head: ") {
            heads += 1;
            let head: Value = serde_json::from_str(s["head"].as_str().unwrap()).unwrap();
            let h = ask(&m, "head", json!({ "head": head }));
            match h["v"].as_str().unwrap() {
                "none" => assert_eq!(log, json!([]), "{name}"),
                _ => {
                    let mut info: Value = serde_json::from_str(h["info"].as_str().unwrap()).unwrap();
                    info["totalChunks"] = json!(4);
                    assert_eq!(log[0][3], info, "{name}: the announced fields");
                    assert_eq!(log[0][2], json!(["chunkId", "groupId", "senderDeviceId", "fileName", "fileMime", "size", "totalChunks"]), "{name}: the shape");
                }
            }
        } else {
            slots += 1;
            let chunk: Value = serde_json::from_str(s["chunk"].as_str().unwrap()).unwrap();
            let mut a = json!({ "length": 3 });
            if let Some(i) = chunk.get("idx") {
                a["idx"] = i.clone();
            }
            let slot = ask(&m, "slot", a)["slot"].clone();
            let filled: Value = serde_json::from_str(s["filled"].as_str().unwrap()).unwrap();
            let want = if slot.is_null() { json!([]) } else { json!([slot]) };
            assert_eq!(filled, want, "{name}: the slot");
        }
    }
    assert!(heads > 10 && slots > 15, "{heads} {slots}");
}
