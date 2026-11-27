//! The live line's packet table against the web app's vectors (packet-rx.json,
//! 4931aa; writer `scripts/native-shared/vectors/packet-rx.ts`, written from
//! `p2p-manager.ts` before its uniform branches ran on the core, each frame
//! through the real manager's `handleFrame` with every handler standing in).
//! Every frame is asked of card App's part `packetrx` as the adapter asks it:
//! ignored frames reached no handler, taken ones reached exactly the handler
//! the core names with the packet (the receipt id split off where the table
//! says so), acknowledged exactly when and with what the core says.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/packet-rx.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn every_packet_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let room = doc["room"].clone();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 400);
    assert_eq!(doc["table"].as_array().unwrap().len(), aregoland_core::cards::app::packet_rx::TABLE.len());
    let (mut taken, mut ignored) = (0, 0);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let text = s["text"].as_str().unwrap();
        let log: Value = serde_json::from_str(s["log"].as_str().unwrap()).unwrap();
        let log = log.as_array().unwrap();
        let p = m.query(Card::App, json!({ "packetrx": { "q": "packet", "a": json!({ "t": s["t"], "text": text }).to_string() } })).unwrap();
        match p["v"].as_str().unwrap() {
            "ignore" => {
                ignored += 1;
                assert!(log.is_empty(), "{name}: ignored, yet {log:?}");
            }
            "take" => {
                taken += 1;
                let mut packet: Value = serde_json::from_str(text).unwrap();
                if p["split"] == json!(true) {
                    packet.as_object_mut().unwrap().remove("_ob");
                }
                assert_eq!(log[0], json!(["handler", p["handler"], room, packet]), "{name}: the handler and its packet");
                match p["ob"].as_str() {
                    None => assert_eq!(log.len(), 1, "{name}: no receipt"),
                    Some(ob) => {
                        let ob: Value = serde_json::from_str(ob).unwrap();
                        assert_eq!(log[1], json!(["ack", room, [ob], "door-ack", true]), "{name}: the receipt");
                    }
                }
            }
            other => panic!("{name}: {other}"),
        }
    }
    assert!(taken > 200 && ignored > 200, "{taken} {ignored}");
}
