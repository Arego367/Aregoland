//! Attacks on the Wünsche messages (4016c, `core/src/cards/house/wishes_messages.rs`).
//! A Wünsche message arrives over the house sync or a node line from anyone
//! who can reach the device: a stranger, a member of the neighbour house, a
//! member who smuggles a forged record into an honest snapshot, a locked
//! person who delivers his own records anyway, a device that dresses as a
//! house node, a node the founder switched off that keeps answering, and
//! whoever floods a snapshot. Nothing of it may reach the store, a notice, or
//! a snapshot answer of what the asker may not hold. The records are the web's
//! own (the vector file's fixtures), the chain checked by card 2.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const KEYS: [&str; 12] = [
    "aregoland_space_wishes", "aregoland_space_wish_points", "aregoland_space_wish_comments", "aregoland_space_wish_ballots",
    "aregoland_space_wish_verdicts", "aregoland_space_wish_hides", "aregoland_space_wish_rules", "aregoland_space_wish_reports",
    "aregoland_space_wish_decisions", "aregoland_space_wish_locks", "aregoland_space_wish_lock_notes", "aregoland_space_wish_nodes",
];
const S: &str = "space-4016-messages";
const NODE: &str = "node-Wuensche4016a";
const NODE_OFF: &str = "node-Abgeschaltet16";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-messages.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

struct Fx {
    doc: Value,
    store: Arc<MemoryStore>,
    m: AppModel,
    account: AppModel,
    now: f64,
}

impl Fx {
    fn new() -> Fx {
        let doc = doc();
        let now = doc["cases"][0]["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, v) in doc["store"].as_object().unwrap() {
            store.put(&LocalKey::known(k).unwrap(), v.as_str().unwrap().as_bytes()).unwrap();
        }
        store.put(&LocalKey::known("aregoland_spaces").unwrap(), doc["spaces"].as_str().unwrap().as_bytes()).unwrap();
        let mk = |s: Arc<MemoryStore>, at: f64| AppModel::new(Context { store: s, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        let m = mk(store.clone(), now);
        Fx { doc, store, m, account: mk(Arc::new(MemoryStore::default()), 0.0), now }
    }

    fn id(&self, who: &str) -> Value {
        self.doc["people"][who]["id"].clone()
    }

    /// The message a named receive case got.
    fn message(&self, name: &str) -> Value {
        let c = self.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"));
        parsed(&c["args"]["message"])
    }

    fn raw(&self, k: &str) -> String {
        String::from_utf8(self.store.get(&LocalKey::known(k).unwrap()).unwrap().unwrap_or_default()).unwrap()
    }

    fn all(&self) -> Vec<String> {
        KEYS.iter().map(|k| self.raw(k)).collect()
    }

    fn call(&mut self, fun: &str, args: &Map<String, Value>, act: bool) -> Value {
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = args.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(fun));
            let out = self.m.query(Card::House, json!({ "roles": q.clone() })).unwrap();
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                if !act {
                    return out;
                }
                q.remove("q");
                q.insert("op".into(), json!(fun));
                return self.m.act(Card::House, json!({ "wishes": q })).unwrap();
            };
            for n in need.clone() {
                let a = n["args"].as_array().unwrap();
                let v = match n["fn"].as_str().unwrap() {
                    "chain" => {
                        let mut c: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        c.insert("q".into(), json!("chain"));
                        c.insert("stored".into(), json!(true));
                        self.account.query(Card::Account, json!({ "cert": c })).unwrap()
                    }
                    "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap_or("")).map(|ms| json!(ms as f64)).unwrap_or(Value::Null),
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{fun}: still asking");
    }

    fn text_args(args: &Value) -> Map<String, Value> {
        args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect()
    }

    /// The receive path as the adapter runs it; the notices' wish ids.
    fn receive(&mut self, msg: &Value, sender: &Value, house_node: bool, me: &Value) -> Vec<String> {
        let env = json!({ "spaceId": S, "senderDeviceId": sender, "houseNode": house_node });
        let plan_text = self.call("wishIncoming", &Fx::text_args(&json!({ "message": msg, "envelope": env, "me": me })), false);
        let plan = Jv::parse(plan_text.as_str().unwrap()).unwrap();
        let get = |v: &Jv, k: &str| v.get(k).cloned().unwrap_or(Jv::Null);
        let items: Vec<(Jv, Jv, bool)> = match get(&plan, "do").text().as_str() {
            "\"add\"" => vec![(get(&plan, "kind"), get(&plan, "record"), true)],
            "\"snapshot\"" => match get(&plan, "items") {
                Jv::Arr(l) => l.iter().map(|i| (get(i, "kind"), get(i, "record"), false)).collect(),
                _ => Vec::new(),
            },
            _ => Vec::new(),
        };
        let mut notices = Vec::new();
        for (kind, rec, live) in items {
            let mut a = Map::new();
            for (k, v) in [("spaceId", json!(S).to_string()), ("kind", kind.text()), ("record", rec.text()), ("now", get(&plan, "now").text()), ("sender", sender.to_string()), ("live", live.to_string()), ("me", me.to_string())] {
                a.insert(k.into(), json!(v));
            }
            let out = parsed(&self.call("applyWishRecord", &a, true));
            if let Some(w) = out["notice"]["wishId"].as_str() {
                notices.push(w.to_string());
            }
        }
        notices
    }

    fn plan(&mut self, msg: &Value, sender: &Value, house_node: bool, me: &Value) -> Value {
        let env = json!({ "spaceId": S, "senderDeviceId": sender, "houseNode": house_node });
        parsed(&self.call("wishIncoming", &Fx::text_args(&json!({ "message": msg, "envelope": env, "me": me })), false))
    }
}

fn with_record(msg: &Value, k: &str, v: Value) -> Value {
    let mut m = msg.clone();
    m["record"][k] = v;
    m
}

#[test]
fn a_forged_record_in_an_honest_snapshot_is_dropped_the_rest_is_taken() {
    let mut f = Fx::new();
    let honest = f.message("receive: a new wish from its author")["record"].clone();
    let mut forged = honest.clone();
    forged["id"] = json!("w-forged");
    let snap = json!({ "kind": "space-wishes", "op": "snapshot", "space_id": S, "records": { "wish": [forged, honest] }, "ts": "x" });
    let (me, from) = (f.id("F"), f.id("A"));
    f.receive(&snap, &from, false, &me);
    let wishes = f.raw("aregoland_space_wishes");
    assert!(wishes.contains("\"w-b\"") && !wishes.contains("w-forged"), "{wishes}");
}

#[test]
fn strangers_neighbours_and_disguises_get_nothing_in_and_nothing_out() {
    let mut f = Fx::new();
    let before = f.all();
    let msg = f.message("receive: a new wish from its author");
    let me = f.id("F");
    // A stranger's device, a device dressed as a house node, the founder of the neighbour house.
    for sender in [f.id("X"), json!("node-Unbekannt0001")] {
        f.receive(&msg, &sender, false, &me);
    }
    f.receive(&msg, &f.id("X"), true, &me);
    assert_eq!(f.all(), before);
    // Nor do they get an answer to a request.
    let req = json!({ "kind": "space-wishes", "op": "request", "space_id": S, "ts": "x" });
    assert_eq!(f.plan(&req, &f.id("X"), false, &me)["do"], "none");
    assert_eq!(f.plan(&req, &f.id("X"), true, &me)["do"], "none");
    // A message that names another house than its envelope.
    let mut other = msg.clone();
    other["space_id"] = json!("space-4016-nebenan");
    assert_eq!(f.plan(&other, &f.id("B"), false, &me)["do"], "none");
}

#[test]
fn a_request_is_answered_with_only_what_the_asker_may_hold() {
    let mut f = Fx::new();
    let req = json!({ "kind": "space-wishes", "op": "request", "space_id": S, "ts": "x" });
    let me = f.id("F");
    let member = f.plan(&req, &f.id("B"), false, &me);
    assert_eq!(member["do"], "memberRequest");
    let text = member["snapshots"].to_string();
    assert!(!text.contains("\"report\""), "a member got a report: {text}");
    assert!(!text.contains("w-unsigned"), "an unsigned record left home");
    let moderator = f.plan(&req, &f.id("M"), false, &me);
    assert!(moderator["snapshots"].to_string().contains("\"report\""));
    // My own request is no request to me.
    assert_eq!(f.plan(&req, &me, false, &me)["do"], "none");
    // A switched-off node gets no sealed snapshots, a house node only over its line.
    let off = f.plan(&req, &json!(NODE_OFF), true, &me);
    assert_eq!(off["grant"], Value::Null);
    assert_eq!(off["sealed"], json!([]));
}

#[test]
fn a_locked_person_cannot_deliver_his_own_records_even_back_dated() {
    let mut f = Fx::new();
    let msg = f.message("receive: a locked person's new wish from himself");
    let (me, l) = (f.id("F"), f.id("L"));
    let before = f.raw("aregoland_space_wishes");
    f.receive(&msg, &l, false, &me);
    // A back-dated stamp is the writer's word and changes nothing (it also breaks the proof).
    f.receive(&with_record(&msg, "updatedAt", json!("2020-01-01T00:00:00.000Z")), &l, false, &me);
    assert_eq!(f.raw("aregoland_space_wishes"), before);
}

#[test]
fn a_switched_off_node_is_answered_with_its_grant_and_nothing_is_taken() {
    let mut f = Fx::new();
    let req = json!({ "kind": "space-wishes", "op": "request", "space_id": S, "ts": "x" });
    let mut a = Map::new();
    for (k, v) in [("spaceId", json!(S)), ("nodeId", json!(NODE_OFF)), ("payload", req.clone()), ("houseNode", json!(false)), ("me", f.id("F"))] {
        a.insert(k.into(), json!(v.to_string()));
    }
    let plan = parsed(&f.call("nodeWishesPlan", &a, false));
    assert_eq!(plan["do"], "answerOff");
    assert_eq!(plan["snapshot"]["records"]["node"][0]["nodeId"], NODE_OFF);
    assert_eq!(plan["snapshot"]["records"].as_object().unwrap().len(), 1);
    // Not by a member's device; nothing it sends is taken.
    a.insert("me".into(), json!(f.id("B").to_string()));
    assert_eq!(parsed(&f.call("nodeWishesPlan", &a, false))["do"], "none");
    a.insert("payload".into(), json!(f.message("receive: a switched-off node's answer").to_string()));
    assert_eq!(parsed(&f.call("nodeWishesPlan", &a, false))["do"], "none");
    // The moderating node's packet is taken; a device id is no node.
    a.insert("nodeId".into(), json!(json!(NODE).to_string()));
    assert_eq!(parsed(&f.call("nodeWishesPlan", &a, false))["do"], "take");
    a.insert("nodeId".into(), json!(f.id("B").to_string()));
    assert_eq!(parsed(&f.call("nodeWishesPlan", &a, false))["do"], "none");
}

#[test]
fn notices_only_for_a_new_fresh_live_answer_on_my_own_or_voted_item() {
    let mut f = Fx::new();
    let live = f.message("receive: a live fresh answer on my wish");
    let (a, m) = (f.id("A"), f.id("M"));
    assert_eq!(f.receive(&live, &m, false, &a), vec!["w-a".to_string()]);
    // The same answer again: no new status, no second notice.
    assert!(f.receive(&live, &m, false, &a).is_empty());
    // Old, in a snapshot, or my own.
    let mut f = Fx::new();
    assert!(f.receive(&f.message("receive: an old answer, live"), &m, false, &f.id("B")).is_empty());
    assert!(f.receive(&f.message("receive: an answer in a snapshot"), &m, false, &a).is_empty());
    assert!(f.receive(&live, &f.id("F"), false, &m).is_empty());
}

#[test]
fn a_flood_stays_bounded() {
    let mut f = Fx::new();
    let before = f.all();
    let t = Instant::now();
    let junk: Vec<Value> = (0..5000).map(|i| json!({ "id": format!("j{i}"), "spaceId": S, "updatedAt": "2026-10-21T12:00:00.000Z", "text": "x" })).collect();
    let snap = json!({ "kind": "space-wishes", "op": "snapshot", "space_id": S, "records": { "wish": junk, "comment": [json!("x".repeat(1 << 20))] }, "ts": "x" });
    f.receive(&snap, &f.id("B"), false, &f.id("F"));
    assert_eq!(f.all(), before);
    assert!(t.elapsed() < Duration::from_secs(120), "{:?}", t.elapsed());
}
