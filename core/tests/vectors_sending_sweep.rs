//! Card 0's part `delivery`, the ledger's sweep at start (4454ac), against
//! the web app's own run (`vectors/sending-sweep.json`, writer
//! `scripts/native-shared/vectors/sending-sweep.ts`): the same ledger laid
//! through the JSON face, then the sweep as `sending-sweep.ts` runs it now —
//! `shownSendings` with what stood (the other cards' answers the writer
//! recorded), the ledger's ids filtered by it, the fold to done for the
//! chat records every target acknowledged, and `sweep` — must give the
//! web's result and leave exactly the web's records, done where it folded.

use std::collections::BTreeSet;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const P2: &str = "AL-PEER-0002";
const P3: &str = "AL-PEER-0003";
const T0: i64 = 1_792_584_000_000;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sending-sweep.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn act(m: &mut AppModel, x: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": x })).unwrap() {
        Value::String(s) => serde_json::from_str::<Value>(&s).unwrap()["ret"].clone(),
        other => panic!("{other}"),
    }
}

fn ask(m: &AppModel, x: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": x })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

/// Every parked person reached under the receipt it was parked with — the
/// fold's „delivered" without orders (no two of these targets are one person).
fn all_reached(r: &Value) -> bool {
    let (parked, reached) = (r["parked"].as_object(), r["reached"].as_object());
    match (parked, reached) {
        (Some(p), Some(re)) => !p.is_empty() && p.iter().all(|(t, rc)| re.get(t) == Some(rc)),
        _ => false,
    }
}

#[test]
fn the_sweep_at_start_as_the_web_swept() {
    let v = vectors();
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ids: Vec<String> = v["ids"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    let note = |m: &mut AppModel, op: &str, id: &str, t: &str| {
        act(m, json!({ "op": op, "id": id, "target": t, "receipt": format!("r-{id}"), "now": T0 }));
    };
    for id in &ids {
        note(&mut m, "parked", id, P2);
    }
    for id in ["chat:m1", "chat:gone", "invite:e1"] {
        note(&mut m, "reached", id, P2);
    }
    note(&mut m, "parked", "chat:m2", P3);
    note(&mut m, "reached", "chat:m2", P2);
    act(&mut m, json!({ "op": "flush" }));
    let records = act(&mut m, json!({ "op": "ledgerAll" }));
    let mut before: Vec<&str> = records.as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap()).collect();
    before.sort();
    assert_eq!(json!(before), v["before"], "the ledger laid as the web laid it");

    let answer = ask(&m, json!({ "q": "shownSendings", "stands": v["stands"] }));
    let named: BTreeSet<&str> = answer["ids"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    let prefixes: Vec<&str> = answer["prefixes"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    let is_shown = |id: &str| named.contains(id) || prefixes.iter().any(|p| id.starts_with(p));
    let list = records.as_array().unwrap();
    let shown: Vec<&str> = list.iter().map(|r| r["id"].as_str().unwrap()).filter(|id| is_shown(id)).collect();
    let reached: Vec<&str> = list
        .iter()
        .filter(|r| r["done"] != json!(true) && r["id"].as_str().unwrap().starts_with("chat:") && is_shown(r["id"].as_str().unwrap()) && all_reached(r))
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    let result = act(&mut m, json!({ "op": "sweep", "shown": shown, "allReached": reached }));
    assert_eq!(result, v["result"], "the sweep's result");
    act(&mut m, json!({ "op": "flush" }));
    let mut after: Vec<Value> = act(&mut m, json!({ "op": "ledgerAll" }))
        .as_array()
        .unwrap()
        .iter()
        .map(|r| json!({ "id": r["id"], "done": r["done"] == json!(true) }))
        .collect();
    after.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    assert_eq!(json!(after), v["after"], "the records that stay");
}
