//! Card 10's reseal round (5200o, `core/src/cards/cloud/nest_transport.rs`)
//! against the web app's vectors (nest-reseal-round.json; writer
//! `scripts/native-shared/vectors/nest-reseal-round.ts`, written before
//! `nest-byte-transport.ts` asked the core). When a round starts again, the
//! round's 40 contents, and the sealed upload's area, name and type replay
//! here; the rounds against the real byte server (fresh keys) are held byte
//! for byte through the web adapter, their rules asserted in
//! `attack_nest_reseal_round.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn nest_reseal_round_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-reseal-round.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestTransport": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let limits = ask(json!({ "q": "resealLimits" }));
    let now = 10_000_000.0;
    let kick = |at: Option<f64>| ask(json!({ "q": "resealGate", "resealing": false, "at": at.map(|a| json!(a)).unwrap_or(Value::Null).to_string(), "now": now }));
    let again = |moved: u32, left: u32, stopped: bool| ask(json!({ "q": "resealAgain", "moved": moved, "left": left, "stopped": stopped }));
    let mut n = 0;
    for k in doc["kicks"].as_array().unwrap() {
        let name = k["name"].as_str().unwrap();
        let started = !k["started"].as_array().unwrap().is_empty();
        let laid = !k["waits"].as_array().unwrap().is_empty();
        let (gate, next) = match name {
            n if n.starts_with("first kick") => (kick(None), again(2, 3, false)),
            n if n.starts_with("within two minutes") => (kick(Some(now - 1.0)), json!(false)),
            n if n.starts_with("after two minutes") => (kick(Some(now - 120_001.0)), again(0, 3, false)),
            n if n.starts_with("moved but nothing left") => (kick(Some(now - 200_000.0)), again(3, 0, false)),
            n if n.starts_with("stopped") => (kick(Some(now - 200_000.0)), again(3, 2, true)),
            _ => (kick(Some(now - 119_000.0)), json!(false)),
        };
        assert_eq!((gate, next), (json!(started), json!(laid)), "{name}");
        if laid {
            assert_eq!(k["waits"][0], limits["againMs"], "{name}");
        }
        // A second kick while a round runs starts none.
        assert_eq!(ask(json!({ "q": "resealGate", "resealing": true, "at": "null", "now": now })), json!(false));
        n += 1;
    }
    for r in doc["rounds"].as_array().unwrap() {
        let name = r["name"].as_str().unwrap();
        match name {
            "a round holds at most 40 contents" => {
                let mut moved = 0;
                let mut left = 0;
                for count in 0..43 {
                    let next = ask(json!({ "q": "resealNext", "stopped": false, "count": count.min(40), "budget": 1e9, "defer": false }));
                    if next["do"] == "go" { moved += 1 } else { left += 1 }
                }
                assert_eq!((json!(moved), json!(left)), (r["rounds"][0]["ret"]["moved"].clone(), r["rounds"][0]["ret"]["left"].clone()), "{name}");
            }
            "an area of another kind and no name" | "a folder file names itself by its path" | "kept on its own and as a folder file" => {
                let (obj, first) = match name {
                    "an area of another kind and no name" => (json!({ "area": "music", "name": "", "mime": "" }), Value::Null),
                    "a folder file names itself by its path" => (json!({ "area": "folders", "name": "", "mime": "" }), json!("a/b/Bild 1.png")),
                    _ => (json!({ "area": "documents", "name": "Vertrag.pdf", "mime": "application/pdf" }), json!("Miete/Vertrag.pdf")),
                };
                let u = ask(json!({ "q": "resealUpload", "obj": obj.to_string(), "firstPath": first.to_string(), "blobType": "" }));
                let listed = &r["listed"][0];
                assert_eq!((u["name"].clone(), u["mime"].clone()), (listed["name"].clone(), listed["mime"].clone()), "{name}");
                assert_eq!(u["area"], listed["area"], "{name}");
            }
            _ => {}
        }
        n += 1;
    }
    assert_eq!(n, 6 + 7);
}
