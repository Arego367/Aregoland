//! The account card's stored account key, against the web app's vectors
//! (account-key.json, 3906e; writer `scripts/native-shared/vectors/account-key.ts`,
//! written before the web ran them on the core): every rule step goes through
//! card 2's JSON face exactly as the adapters in `account-key.ts` call it
//! (part `accountKey`), and the answer and the stored strings must be the
//! web's. The flows that sign (`merge`, `adopt`, `rotate`, `ensure`) and the
//! fingerprint search (`find`) are the web's — WebCrypto and the lineage
//! graph stay there; their stored outcome is taken as the next step's state,
//! and the vectors check proves the web gives it on the core. Inputs come
//! from each step's wire text (the file sorts members; records keep
//! JavaScript's order).

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

/// The writer's clock at the start of every scenario (2026-10-21T12:00:00Z).
const T0: i64 = 1_792_584_000_000;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-key.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The keys the part owns (the lineage graph's key is the web's, its own step).
const OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_account_key", keys::AREGOLAND_ACCOUNT_KEY),
    ("aregoland_account_key_retired", keys::AREGOLAND_ACCOUNT_KEY_RETIRED),
    ("aregoland_device_sync_needs_initial", keys::AREGOLAND_DEVICE_SYNC_NEEDS_INITIAL),
];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "accountKey": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "accountKey": a })).map_err(|e| e.to_string())
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn set(&self, key: &LocalKey, v: &Value) {
        match v {
            Value::Null => self.store.remove(key).unwrap(),
            Value::String(t) => self.store.put(key, t.as_bytes()).unwrap(),
            other => panic!("{other}"),
        }
    }
}

/// `{ q|op: name, member: <wire text>… }` with the members the step carried.
fn payload(tag: &str, name: &str, step: &Value, members: &[(&str, &str)]) -> Value {
    let mut m = Map::new();
    m.insert(tag.into(), json!(name));
    for (wire, member) in members {
        if let Some(t) = step.get(format!("{wire}Text")) {
            m.insert((*member).into(), t.clone());
        }
    }
    Value::Object(m)
}

#[test]
fn account_key_vectors() {
    let doc = vectors();
    let mut checked = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        for step in sc["steps"].as_array().unwrap() {
            let op = step["op"].as_str().unwrap();
            let what = format!("{} {op} {}", sc["name"], step.to_string().chars().take(200).collect::<String>());
            if let Some(n) = step.get("now").and_then(Value::as_i64) {
                r.now.store(n, Ordering::SeqCst);
            }
            let res: Option<Result<Value, String>> = match op {
                "raw" => {
                    if let Some((_, key)) = OWNED.iter().find(|(n, _)| *n == step["key"].as_str().unwrap()) {
                        r.set(key, &step["value"]);
                    }
                    Some(Ok(Value::Null))
                }
                "record" => Some(r.ask(json!({ "q": "record" })).map(|v| if v.is_null() { json!("null") } else { v })),
                "publicJwk" => Some(r.ask(json!({ "q": "publicJwk" })).map(|v| if v.is_null() { json!("null") } else { v })),
                "lineage" => Some(r.ask(json!({ "q": "lineage" }))),
                "awaiting" => Some(r.ask(json!({ "q": "awaiting" }))),
                "keepRetired" => Some(r.act(payload("op", "keepRetired", step, &[("rec", "rec")]))),
                "matches" => Some(r.ask(payload("q", "matches", step, &[("a", "a"), ("b", "b")]))),
                "shape" => Some(r.ask(payload("q", "shape", step, &[("incoming", "incoming")]))),
                "converge" => {
                    let mut p = payload("q", "converge", step, &[("incoming", "incoming"), ("local", "local")]);
                    p["localRetired"] = step["localRetired"].clone();
                    Some(r.ask(p))
                }
                "stillIs" => Some(r.ask(payload("q", "stillIs", step, &[("local", "local")]))),
                "chained" => Some(r.ask(payload("q", "chained", step, &[("head", "head"), ("own", "own"), ("offered", "offered")]))),
                "union" => Some(r.ask(payload("q", "union", step, &[("a", "a"), ("b", "b")]))),
                "derive" => Some(r.ask(json!({ "q": "derive", "info": step["info"], "len": step["len"] }))),
                "save" => Some(r.act(payload("op", "save", step, &[("rec", "rec"), ("lineage", "lineage")]))),
                // The web's flows (WebCrypto, the lineage graph): their outcome is the next state.
                "merge" | "adopt" | "rotate" | "ensure" | "find" | "deriveFrom" => None,
                other => panic!("no op {other}"),
            };
            match res {
                None => {
                    for (name, key) in OWNED {
                        r.set(key, &step["after"][*name]);
                    }
                    continue;
                }
                Some(res) => {
                    let threw = step["error"].as_str() == Some("threw");
                    match res {
                        Ok(v) => {
                            assert!(!threw, "{what}: the web threw, the core answered {v}");
                            if op != "raw" {
                                assert_eq!(v, step["ret"], "{what}: answer");
                            }
                        }
                        Err(e) => assert!(threw, "{what}: the core refused: {e}"),
                    }
                }
            }
            for (name, key) in OWNED {
                assert_eq!(r.text(key), step["after"][*name], "{what}: stored {name}");
            }
            checked += 1;
        }
    }
    assert!(checked > 120, "{checked} steps");
}
