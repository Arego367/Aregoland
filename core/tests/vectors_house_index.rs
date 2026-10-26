//! The house cloud's index against the web app's vectors (house-index.json,
//! 3835cq card 10; writer `scripts/native-shared/vectors/house-index.ts`,
//! written before the web ran it on the core): every step of the rules is
//! played on the core from the stores as they stood before it — the answer,
//! the events and all nine stores after it are the same; then the chain
//! folders, reads, stamps, fits, kinds, the own records still to sign, the
//! deletion archive and the snapshot messages at the state they were read.
//! The receive path and the own writes are the web's orchestration around
//! these calls (card 6's rights in between); the web run through the adapter
//! holds them to the same file.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-index.json", env!("CARGO_MANIFEST_DIR"));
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
    /// The stores as a step left them.
    fn lay(&self, stores: &Value) {
        for (k, v) in stores.as_object().unwrap() {
            let key = LocalKey::known(k).unwrap_or_else(|| panic!("no key {k}"));
            match v.as_str() {
                Some(t) => self.store.put(&key, t.as_bytes()).unwrap(),
                None => self.store.remove(&key).unwrap(),
            }
        }
    }
    fn stores(&self, like: &Value) -> Value {
        let mut out = serde_json::Map::new();
        for k in like.as_object().unwrap().keys() {
            let v = self.store.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
            out.insert(k.clone(), v.map(Value::String).unwrap_or(Value::Null));
        }
        Value::Object(out)
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseIndex": q })).unwrap()
    }
}

/// The web's `JSON.stringify(ret)` for the core's answer.
fn as_ret(out: &Value) -> Value {
    match out {
        Value::Null => Value::Null,
        Value::Bool(b) => Value::String(b.to_string()),
        Value::String(t) => Value::String(t.clone()),
        other => panic!("unexpected answer {other}"),
    }
}

#[test]
fn every_step_of_the_rules_from_the_stores_before_it() {
    let v = vectors();
    let steps = v["steps"].as_array().unwrap();
    let empty: Value = steps[0]["stores"].as_object().unwrap().keys().map(|k| (k.clone(), Value::Null)).collect::<serde_json::Map<_, _>>().into();
    let mut played = 0;
    for (i, s) in steps.iter().enumerate() {
        if s["call"].is_null() {
            continue;
        }
        let mut r = Rig::new(v["now"].as_i64().unwrap());
        r.lay(if i == 0 { &empty } else { &steps[i - 1]["stores"] });
        let name = s["name"].as_str().unwrap();
        let done = r.m.act(Card::Cloud, json!({ "houseIndex": s["call"] })).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(as_ret(&done["out"]), s["ret"], "answer of {name}");
        assert_eq!(done["events"], s["events"], "events of {name}");
        assert_eq!(r.stores(&s["stores"]), s["stores"], "stores after {name}");
        played += 1;
        let _ = &mut r;
    }
    assert_eq!(played, 37);
}

#[test]
fn reads_at_the_state_they_were_made() {
    let v = vectors();
    let now = v["now"].as_i64().unwrap();
    let state = |after: &str| -> Rig {
        let r = Rig::new(now);
        let s = v["steps"].as_array().unwrap().iter().find(|s| s["name"] == after).unwrap();
        r.lay(&s["stores"]);
        r
    };
    let (space, other) = (v["space"].as_str().unwrap(), v["otherSpace"].as_str().unwrap());
    let r = state(v["chainsAfter"].as_str().unwrap());
    for c in v["chains"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "chainFolder", "spaceId": space, "folderId": c["folder"] })), c["ret"], "chain of {}", c["folder"]);
    }
    assert_eq!(r.ask(json!({ "q": "chainFolder", "spaceId": other, "folderId": "fo-5" })), v["chainOther"]);
    let reads = &v["reads"];
    assert_eq!(r.ask(json!({ "q": "read", "kind": "folder", "spaceId": space })), reads["folders"]);
    assert_eq!(r.ask(json!({ "q": "read", "kind": "folder", "spaceId": other })), reads["otherFolders"]);
    assert_eq!(r.ask(json!({ "q": "read", "kind": "file", "spaceId": space })), reads["files"]);
    assert_eq!(r.ask(json!({ "q": "readOne", "kind": "folder", "id": "\"fo-4\"" })), reads["one"]);
    assert_eq!(r.ask(json!({ "q": "readOne", "kind": "folder", "id": "\"fo-none\"" })).as_str().unwrap_or("null"), reads["none"].as_str().unwrap());
    for c in v["stamps"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "stamp", "record": c["record"] })), c["ret"], "stamp: {}", c["name"]);
    }
    for c in v["fits"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "fits", "kind": c["kind"], "record": c["record"], "spaceId": space })), c["ret"], "fits: {}", c["name"]);
    }
    for c in v["kinds"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "knownKind", "kind": c["kind"] })), c["ret"], "kind {}", c["kind"]);
    }
    let r = state(v["todoAfter"].as_str().unwrap());
    for c in v["todo"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "backfillTodo", "kind": c["kind"], "spaceId": space, "me": v["me"] })), c["ret"], "todo of {}", c["kind"]);
    }
    let r = state(v["archivedAfter"].as_str().unwrap());
    assert_eq!(r.ask(json!({ "q": "deletions", "spaceId": space })), v["archived"]);
    let r = state(v["snapshotsAfter"].as_str().unwrap());
    let snaps = &v["snapshots"];
    assert_eq!(r.ask(json!({ "q": "snapshots", "spaceId": space })), snaps["house"]);
    assert_eq!(r.ask(json!({ "q": "snapshots", "spaceId": other })), snaps["other"]);
    assert_eq!(r.ask(json!({ "q": "snapshots", "spaceId": "sp-leer" })), snaps["empty"]);
}
