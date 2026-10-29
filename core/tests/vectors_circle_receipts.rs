//! The circle receipt queues, against the web app's vectors
//! (circle-receipts.json; writer `scripts/native-shared/vectors/circle-receipts.ts`,
//! written before the web ran them on the core): card 11's part `receipts`
//! answers every step through the JSON face as the adapters
//! (`circle-receipts.ts`, `circle-receipt-queues.ts`, `circle-pending-sweep.ts`)
//! ask it — the same marks, the same answers, the same lists written, the
//! same entries kept and dropped by the start sweep.
//!
//! The rig plays the adapters' part: the queue's list as its loader gave it
//! (`items`), the world the sweep reads (the group records in the store) and
//! the answers the core asks for, as the file recorded them — the receipt ids
//! the web drew, whether two devices are one account, a group's history, a
//! moment's group and `Date.parse`.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-receipts.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::default());
    let now = Arc::new(AtomicI64::new(0));
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store }
}

fn s(v: &Value) -> String {
    v.as_str().unwrap().to_string()
}

/// A JSON text of the file, as a value (`null`: `undefined`).
fn parsed(v: &Value) -> Option<Value> {
    v.as_str().map(|t| serde_json::from_str(t).unwrap())
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Value {
    match r {
        Ok(v) => v,
        Err(CoreError::Refused("people-type-error" | "cooking-type-error")) => json!({ "throws": "TypeError" }),
        Err(e) => panic!("{e}"),
    }
}

/// The web's answers for one step (see the file header).
fn answer(st: &Value, need: &Value) -> Value {
    let args: Vec<Option<String>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(str::to_string)).collect();
    let arg = |i: usize| args[i].clone().unwrap_or_else(|| "null".into());
    let val = |i: usize| args[i].as_deref().map(|t| serde_json::from_str::<Value>(t).unwrap());
    match need["fn"].as_str().unwrap() {
        "ackId" => {
            let n = val(0).unwrap().as_u64().unwrap() as usize;
            st["drawn"][n].clone()
        }
        "dateParse" => st["dates"][val(0).unwrap().as_str().unwrap()].clone(),
        "momentGroup" => st["momentGroups"].get(arg(0)).cloned().unwrap_or(Value::Null),
        "deliverySameAccount" => {
            let (Some(Value::String(a)), Some(Value::String(b))) = (val(0), val(1)) else { return Value::Bool(false) };
            let pairs = st["sameAccount"].as_array().cloned().unwrap_or_default();
            Value::Bool(a == b || pairs.iter().any(|p| p.as_str() == Some(&format!("{a}|{b}"))))
        }
        "pickItem" => {
            let i = val(0).unwrap().as_u64().unwrap() as usize;
            st["picks"][i].clone()
        }
        "groupWords" => {
            let g = val(0).and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
            st["words"].get(&g).cloned().unwrap_or(json!([]))
        }
        other => panic!("no rule {other}"),
    }
}

impl Rig {
    fn raw(&self, key: &str, value: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), value.as_bytes()).unwrap();
    }
    /// A question asked again until every answer is there.
    fn asking(&self, st: &Value, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = self.m.query(Card::Circle, json!({ "receipts": body.clone() }))?;
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let k = s(&n["key"]);
                        assert!(!answers.contains_key(&k), "asked twice: {k}");
                        answers.insert(k, answer(st, n));
                    }
                }
                None => return Ok(d),
            }
        }
    }
    fn ask(&self, body: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "receipts": body }))
    }
}

/// The JSON a step's `ret` text stands for.
fn ret(st: &Value) -> Value {
    serde_json::from_str(st["ret"].as_str().unwrap()).unwrap()
}

/// The list the core answered, as the store would hold it.
fn items_of(d: &Value) -> Value {
    d["items"].clone()
}

fn step(r: &Rig, st: &Value, at: &str) {
    let op = st["op"].as_str().unwrap();
    let kind = || st["kind"].clone();
    let items = || st["items"].clone();
    match op {
        "stamp" => {
            let mut q = json!({ "q": "stamp", "item": st["item"], "kind": kind(), "ack": st["ack"], "now": st["now"] });
            if st.get("sending").is_some() {
                q["sending"] = st["sending"].clone();
            }
            let d = r.ask(q).unwrap();
            assert_eq!(d.as_str().unwrap(), st["ret"].as_str().unwrap(), "{at}");
        }
        "marks" => {
            let d = r.ask(json!({ "q": "marks", "item": st["item"] })).unwrap();
            assert_eq!(d.as_str().unwrap(), st["ret"].as_str().unwrap(), "{at}");
        }
        "wire" => {
            let d = r.ask(json!({ "q": "wire", "item": st["item"] })).unwrap();
            assert_eq!(d.as_str().unwrap(), st["ret"].as_str().unwrap(), "{at}");
        }
        "remove" => {
            let d = r.ask(json!({ "q": "remove", "items": items(), "ackIds": st["ackIds"] })).unwrap();
            assert_eq!(d["n"], ret(st), "{at}");
            assert_eq!(items_of(&d), st["wrote"], "{at}");
        }
        "bump" => {
            let d = r.ask(json!({ "q": "bump", "items": items(), "ackId": st["ackId"], "kind": kind() })).unwrap();
            assert_eq!(json!({ "attempts": d["attempts"], "ends": d["ends"] }), ret(st), "{at}");
            assert_eq!(items_of(&d), st["wrote"], "{at}");
        }
        "end" => {
            let d = r.ask(json!({ "q": "end", "items": items(), "ackId": st["ackId"], "until": st["until"] })).unwrap();
            assert_eq!(items_of(&d), st["wrote"], "{at}");
        }
        "deadlines" => {
            let d = r.ask(json!({ "q": "deadlines", "items": items(), "kind": kind(), "now": st["now"] })).unwrap();
            assert_eq!(items_of(&d), st["wrote"], "{at}");
        }
        "mint" => {
            let d = r.asking(st, json!({ "q": "mint", "items": items() })).unwrap();
            assert_eq!(items_of(&d), st["wrote"], "{at}");
            // The web's answer: whether the store took the list.
            let took = !d["items"].is_null() && st.get("refuse").is_none();
            assert_eq!(Value::Bool(took), ret(st), "{at}");
            assert_eq!(d["minted"].as_array().unwrap().len(), st["drawn"].as_array().unwrap().len(), "{at}");
        }
        "askIds" => {
            let d = r.ask(json!({ "q": "askIds", "items": items() })).unwrap();
            assert_eq!(d, ret(st), "{at}");
        }
        "reopen" => {
            let d = r.asking(st, json!({ "q": "reopen", "items": items(), "kind": kind(), "now": st["now"] })).unwrap();
            assert_eq!(items_of(&d), st["wrote"], "{at}");
            let n = if st.get("refuse").is_some() { json!(0) } else { d["n"].clone() };
            assert_eq!(n, ret(st), "{at}");
        }
        "answered" => {
            let d = r.ask(json!({ "q": "answered", "items": items(), "ackIds": st["ackIds"] })).unwrap();
            let want: Vec<Value> = ret(st)
                .as_array()
                .unwrap()
                .iter()
                .map(|w| json!({ "sending": w["sending"], "receipt": w["receipt"] }))
                .collect();
            assert_eq!(d, json!(want), "{at}");
        }
        "scan" => {
            let d = thrown(r.asking(st, json!({ "q": "scan", "queue": st["queue"], "items": st["items"] })));
            assert_eq!(d, ret(st), "{at}");
        }
        "raw" => {}
        "world" => {
            r.raw("aregoland_group_members", st["members"].as_str().unwrap());
            r.raw("aregoland_group_meta", st["meta"].as_str().unwrap());
        }
        "sweep" => {
            let d = thrown(r.asking(st, json!({ "q": "sweep", "queue": st["queue"], "items": st["items"], "target": st["target"], "now": 1_792_584_000_000i64 })));
            assert_eq!(json!({ "removed": d["removed"], "stamped": d["stamped"] }), ret(st), "{at}");
            match st["wrote"].as_str() {
                None => assert!(d["items"].is_null(), "{at}"),
                Some(w) => assert_eq!(parsed(&d["items"]), Some(serde_json::from_str(w).unwrap()), "{at}"),
            }
        }
        "newestStamp" => {
            let d = r.asking(st, json!({ "q": "newestStamp", "item": st["item"] })).unwrap();
            assert_eq!(d, ret(st), "{at}");
        }
        "dropInvites" => {
            let d = r.ask(json!({ "q": "dropInvites", "items": items(), "groupId": st["groupId"] })).unwrap();
            assert_eq!(d["n"], ret(st), "{at}");
            match st["wrote"].as_str() {
                None => assert!(d["items"].is_null(), "{at}"),
                Some(w) => assert_eq!(parsed(&d["items"]), Some(serde_json::from_str(w).unwrap()), "{at}"),
            }
        }
        other => panic!("{at}: no op {other}"),
    }
}

#[test]
fn every_step_as_the_web_answered() {
    let doc = vectors();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            step(&r, st, &format!("{name} #{i} {}", st["op"]));
            steps += 1;
        }
    }
    assert!(steps > 100, "the file holds {steps} steps");
}
