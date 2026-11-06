//! Attacks on the Wünsche writers (4016d, `core/src/cards/house/wishes_writes.rs`).
//! A writer runs on this device with what the screen hands it — and a screen
//! can be driven by anyone holding the device, or by a bug: writing while
//! locked, as a stranger, into a house with the area off, a category the
//! house does not have, a moderator's answer as a member, rules as a
//! moderator, points on someone who did not write the item, a lock of half a
//! day or ten years, a proof hung on a record that changed since it was
//! signed, a flood past the bound, or a megabyte text. None of it may reach
//! the store. The house and stores are the vector file's.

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
const S: &str = "space-4016-writes";

struct Fx {
    doc: Value,
    store: Arc<MemoryStore>,
    m: AppModel,
    now: f64,
}

impl Fx {
    fn new() -> Fx {
        let p = format!("{}/../native/shared/generated/vectors/house-wish-writes.json", env!("CARGO_MANIFEST_DIR"));
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let now = doc["cases"][0]["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, v) in doc["store"].as_object().unwrap() {
            store.put(&LocalKey::known(k).unwrap(), v.as_str().unwrap().as_bytes()).unwrap();
        }
        store.put(&LocalKey::known("aregoland_spaces").unwrap(), doc["spaces"].as_str().unwrap().as_bytes()).unwrap();
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        Fx { doc, store, m, now }
    }

    fn id(&self, who: &str) -> String {
        self.doc["people"][who]["id"].as_str().unwrap().to_string()
    }

    fn all(&self) -> Vec<String> {
        KEYS.iter().map(|k| String::from_utf8(self.store.get(&LocalKey::known(k).unwrap()).unwrap().unwrap_or_default()).unwrap()).collect()
    }

    fn call(&mut self, op: &str, args: Value, act: bool) -> Jv {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(op));
            let out = self.m.query(Card::House, json!({ "roles": q.clone() })).unwrap();
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                let out = if act {
                    q.remove("q");
                    q.insert("op".into(), json!(op));
                    self.m.act(Card::House, json!({ "wishes": q })).unwrap()
                } else {
                    out
                };
                return out.as_str().map(|t| Jv::parse(t).unwrap()).unwrap_or(Jv::Null);
            };
            for n in need.clone() {
                let a = n["args"].as_array().unwrap();
                let v = match n["fn"].as_str().unwrap() {
                    "newId" => json!("id-1"),
                    "dateParse" => parse_iso(a[0].as_str().and_then(|t| serde_json::from_str::<String>(t).ok()).unwrap_or_default().as_str()).map(|ms| json!(ms as f64)).unwrap_or(Value::Null),
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }

    /// One writer as `me`: its answer as JSON text.
    fn write(&mut self, writer: &str, me: &str, input: Value) -> String {
        self.call("wishWrite", json!({ "writer": writer, "spaceId": S, "input": input, "me": me }), true).text()
    }
}

#[test]
fn nobody_writes_outside_their_rights() {
    let mut f = Fx::new();
    let before = f.all();
    let (a, b, l, x, m) = (f.id("A"), f.id("B"), f.id("L"), f.id("X"), f.id("M"));
    let wish = json!({ "text": "Grill", "category": "Idee" });
    assert!(f.write("postWish", &l, wish.clone()).contains("\"locked\""), "a locked person posts");
    assert!(f.write("castWishVote", &l, json!({ "itemId": "w-1", "vote": "ja" })).contains("\"locked\""), "a locked person votes");
    assert!(f.write("postWish", &x, wish.clone()).contains("not-member"), "a stranger posts");
    assert!(f.write("postWish", &a, json!({ "text": "Grill", "category": "Wetter" })).contains("invalid"), "a category the house does not have");
    assert!(f.write("setWishVerdict", &a, json!({ "itemId": "w-1", "itemKind": "wish", "status": "gebaut", "reason": "x" })).contains("not-allowed"));
    assert!(f.write("setWishHidden", &b, json!({ "targetId": "c-1", "targetKind": "comment", "hidden": false, "reason": "meins" })).contains("not-allowed"), "the author unhides himself");
    let rules = json!({ "spamPoints": 0, "insultPoints": 0, "windowDays": 1, "ladder": [], "banSuggestAt": null, "categories": ["Idee"] });
    assert!(f.write("setWishRules", &m, json!({ "values": rules })).contains("not-allowed"), "a moderator sets the founder's rules");
    assert!(f.write("liftWishLock", &l, json!({ "personId": l })).contains("not-allowed"), "a locked person lifts his own lock");
    assert!(f.write("revokeWishPoints", &b, json!({ "targetId": "p-1" })).contains("not-allowed"), "a person takes his own points back");
    assert_eq!(f.all(), before);
}

#[test]
fn a_decision_never_books_points_on_someone_who_did_not_write_the_item() {
    let mut f = Fx::new();
    let m = f.id("M");
    // The decision names no person: the author is read from this device's copy of the item.
    let out = f.write("decideWishReport", &m, json!({ "targetId": "c-1", "targetKind": "comment", "offence": "insult", "outcome": "violation", "personId": f.id("A") }));
    assert!(out.contains(&format!("\"personId\":\"{}\"", f.id("B"))), "{out}");
    // An item this device does not hold: no decision at all.
    assert!(f.write("decideWishReport", &m, json!({ "targetId": "c-404", "targetKind": "comment", "offence": "insult", "outcome": "violation" })).contains("invalid"));
    // The kind says where to look: the comment's id read as a wish has no author.
    assert!(f.write("decideWishReport", &m, json!({ "targetId": "c-1", "targetKind": "wish", "offence": "insult", "outcome": "violation" })).contains("invalid"));
}

#[test]
fn a_lock_has_whole_days_within_the_bound() {
    let mut f = Fx::new();
    for days in [json!(0), json!(-1), json!(1.5), json!(3651), json!("3"), json!(null), json!(1e300)] {
        assert_eq!(f.call("wishLockTimes", json!({ "days": days }), false), Jv::Null, "{days}");
    }
    assert!(f.call("wishLockTimes", json!({ "days": 3650 }), false).text().contains("until"));
}

#[test]
fn a_proof_sticks_only_to_the_record_it_signed() {
    let mut f = Fx::new();
    let a = f.id("A");
    let out = Jv::parse(&f.write("postWish", &a, json!({ "text": "Grill", "category": "Idee" }))).unwrap();
    let rec: Value = serde_json::from_str(&out.get("record").unwrap().text()).unwrap();
    let proof = json!({ "v": 1, "signer_id": a });
    // A changed stamp, another house, another id: nothing is attached.
    for (k, v) in [("updatedAt", json!("2030-01-01T00:00:00.000Z")), ("spaceId", json!("space-other")), ("id", json!("w-1"))] {
        let mut changed = rec.clone();
        changed[k] = v;
        f.call("attachWishProof", json!({ "kind": "wish", "record": changed, "proof": proof }), true);
    }
    assert!(!f.all()[0].contains("writeProof"), "{}", f.all()[0]);
    // The record itself: attached once, never replaced.
    f.call("attachWishProof", json!({ "kind": "wish", "record": rec, "proof": proof }), true);
    f.call("attachWishProof", json!({ "kind": "wish", "record": rec, "proof": { "v": 1, "signer_id": "someone-else" } }), true);
    assert!(f.all()[0].contains(&format!("\"signer_id\":\"{a}\"")) && !f.all()[0].contains("someone-else"));
}

#[test]
fn floods_and_over_long_input_stop_at_the_bound_in_time() {
    let mut f = Fx::new();
    let a = f.id("A");
    let t = Instant::now();
    assert!(f.write("postWish", &a, json!({ "text": "x".repeat(1 << 20), "category": "Idee" })).contains("invalid"));
    assert!(f.write("addWishComment", &a, json!({ "wishId": "w".repeat(129), "text": "x" })).contains("invalid"));
    let full: Vec<Value> = (0..5000).map(|i| json!({ "id": format!("c{i}"), "spaceId": S, "updatedAt": "2026-10-20T12:00:00.000Z" })).collect();
    f.store.put(&LocalKey::known("aregoland_space_wish_comments").unwrap(), Value::Array(full).to_string().as_bytes()).unwrap();
    assert!(f.write("addWishComment", &a, json!({ "wishId": "w-1", "text": "noch einer" })).contains("\"full\""));
    assert!(t.elapsed() < Duration::from_secs(60), "{:?}", t.elapsed());
}
