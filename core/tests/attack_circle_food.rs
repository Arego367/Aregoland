//! Attacks on the Kreis food offers (card 11, `food`, 3956d). An offer comes
//! from other members' devices: a member who offers in another's name,
//! rewrites or removes an offer that is not theirs, takes the cook for
//! someone else or releases another's cooking, sets someone else's „Ich ess
//! mit", moves an offer into another group by its id, freezes a field with a
//! stamp far ahead, floods the store or sends garbage must change nothing
//! that is not theirs — and nothing must panic.
//!
//! The rig answers the core's questions strictly: two device ids are one
//! account only when they are equal (no proof anywhere), `Date.parse` reads
//! the ISO forms.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const FOOD: &str = "aregoland_food_offers";
const MIN: i64 = 60_000;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

impl Rig {
    fn answer(n: &Value) -> Value {
        let args: Vec<Option<Value>> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
        match n["fn"].as_str().unwrap() {
            "accountProven" => Value::Bool(args[0].is_some() && args[0] == args[1] && args[0].as_ref().and_then(Value::as_str).is_some_and(|s| !s.is_empty())),
            "dateParse" => args[0].as_ref().and_then(Value::as_str).and_then(parse_iso).map(|ms| json!(ms)).unwrap_or(Value::Null),
            other => panic!("no rule {other}"),
        }
    }
    fn run(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "food": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "food": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().to_string(), Rig::answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn stored(&self) -> Option<String> {
        self.store.get_committed(&LocalKey::known(FOOD).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, text: &str) {
        self.store.put(&LocalKey::known(FOOD).unwrap(), text.as_bytes()).unwrap();
    }
    fn list(&self) -> Vec<Value> {
        self.stored().map(|t| serde_json::from_str::<Vec<Value>>(&t).unwrap()).unwrap_or_default()
    }
    fn offer(&self, id: &str) -> Value {
        self.list().into_iter().find(|o| o["id"] == id).unwrap()
    }
    fn received(&mut self, offer: &Value, sender: &str) -> bool {
        self.run(true, json!({ "op": "merge", "incoming": offer.to_string(), "sender": sender })).unwrap()["ok"].as_bool().unwrap()
    }
}

fn offer(id: &str, by: &str, at: i64) -> Value {
    json!({
        "id": id, "groupId": "g1", "title": "Lasagne", "day": "2026-10-25", "contentUpdatedAt": iso(at), "cookUpdatedAt": iso(at),
        "eaters": [], "createdBy": by, "createdByName": by, "createdAt": iso(at),
    })
}

fn eater(id: &str, on: bool, at: i64) -> Value {
    json!({ "deviceId": id, "name": id, "on": on, "updatedAt": iso(at) })
}

fn eaters_of(o: &Value) -> Vec<(String, bool)> {
    o["eaters"].as_array().unwrap().iter().map(|e| (e["deviceId"].as_str().unwrap().to_string(), e["on"].as_bool().unwrap())).collect()
}

#[test]
fn a_member_never_offers_in_anothers_name() {
    let mut r = rig();
    assert!(!r.received(&offer("f1", "anna", NOW - MIN), "ben"));
    assert_eq!(r.stored(), None);
    let waits = r.run(false, json!({ "q": "waits", "incoming": offer("f1", "anna", NOW).to_string(), "sender": "ben" })).unwrap();
    assert_eq!(waits, json!(true));
    // The author's new offer brings only the author's own cook and eat mark.
    let mut o = offer("f1", "anna", NOW - MIN);
    o["cookDeviceId"] = json!("ben");
    o["eaters"] = json!([eater("anna", true, NOW - MIN), eater("ben", true, NOW - MIN)]);
    assert!(r.received(&o, "anna"));
    let got = r.offer("f1");
    assert!(got.get("cookDeviceId").is_none());
    assert_eq!(eaters_of(&got), vec![("anna".into(), true)]);
}

#[test]
fn only_the_author_rewrites_or_removes_an_offer() {
    let mut r = rig();
    assert!(r.received(&offer("f1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    let mut forged = offer("f1", "anna", NOW);
    forged["title"] = json!("Gekapert");
    forged["recipe"] = json!({ "ingredients": [{ "name": "Gift" }], "steps": [] });
    forged["deleted"] = json!(true);
    forged["deletedAt"] = json!(iso(NOW));
    // (the cook stamp stays: the same open cook with a newer stamp is everyone's to send)
    forged["cookUpdatedAt"] = json!(iso(NOW - 10 * MIN));
    r.received(&forged, "ben");
    assert_eq!(r.stored(), before);
    forged["createdBy"] = json!("ben");
    r.received(&forged, "ben");
    assert_eq!(r.stored(), before);
    let mut real = offer("f1", "anna", NOW - MIN);
    real["title"] = json!("Neu");
    assert!(r.received(&real, "anna"));
    assert_eq!(r.offer("f1")["title"], "Neu");
}

#[test]
fn the_cook_is_taken_only_for_oneself_and_released_only_by_cook_or_author() {
    let mut r = rig();
    assert!(r.received(&offer("f1", "anna", NOW - 10 * MIN), "anna"));
    // Ben names Carl as the cook: not taken.
    let mut o = offer("f1", "anna", NOW - 10 * MIN);
    o["cookDeviceId"] = json!("carl");
    o["cookUpdatedAt"] = json!(iso(NOW - 9 * MIN));
    r.received(&o, "ben");
    assert!(r.offer("f1").get("cookDeviceId").is_none());
    // Ben takes it for himself: taken.
    o["cookDeviceId"] = json!("ben");
    assert!(r.received(&o, "ben"));
    assert_eq!(r.offer("f1")["cookDeviceId"], "ben");
    // Carl releases Ben's cooking: not.
    let mut free = offer("f1", "anna", NOW - 10 * MIN);
    free["cookUpdatedAt"] = json!(iso(NOW - 8 * MIN));
    r.received(&free, "carl");
    assert_eq!(r.offer("f1")["cookDeviceId"], "ben");
    // Anna, the author, releases it: taken.
    free["cookUpdatedAt"] = json!(iso(NOW - 7 * MIN));
    assert!(r.received(&free, "anna"));
    assert!(r.offer("f1").get("cookDeviceId").is_none());
}

#[test]
fn a_member_sets_only_their_own_eat_mark() {
    let mut r = rig();
    let mut o = offer("f1", "anna", NOW - 10 * MIN);
    o["eaters"] = json!([eater("anna", true, NOW - 10 * MIN)]);
    assert!(r.received(&o, "anna"));
    o["eaters"] = json!([eater("ben", true, NOW - 9 * MIN), eater("anna", false, NOW), eater("carl", true, NOW)]);
    assert!(r.received(&o, "ben"));
    assert_eq!(eaters_of(&r.offer("f1")), vec![("anna".into(), true), ("ben".into(), true)]);
    // A replayed older mark of Ben's loses.
    o["eaters"] = json!([eater("ben", false, NOW - 10 * MIN)]);
    r.received(&o, "ben");
    assert_eq!(eaters_of(&r.offer("f1"))[1], ("ben".into(), true));
}

#[test]
fn no_offer_changes_its_group_by_its_id() {
    let mut r = rig();
    assert!(r.received(&offer("f1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    let mut moved = offer("f1", "anna", NOW);
    moved["groupId"] = json!("g2");
    assert!(!r.received(&moved, "anna"));
    assert_eq!(r.stored(), before);
    assert_eq!(r.m.query(Card::Circle, json!({ "food": { "q": "refused", "incoming": moved.to_string() } })).unwrap(), json!(true));
}

#[test]
fn a_stamp_far_ahead_freezes_nothing() {
    let mut r = rig();
    assert!(r.received(&offer("f1", "anna", NOW - 10 * MIN), "anna"));
    for far in ["9999-12-31T23:59:59.999Z", "z", "+275760-09-13T00:00:00.000Z"] {
        let mut o = offer("f1", "anna", NOW - 10 * MIN);
        o["contentUpdatedAt"] = json!(far);
        o["title"] = json!("eingefroren");
        o["cookUpdatedAt"] = json!(far);
        o["cookDeviceId"] = json!("anna");
        o["eaters"] = json!([{ "deviceId": "anna", "on": true, "updatedAt": far }]);
        r.received(&o, "anna");
    }
    let got = r.offer("f1");
    assert_eq!(got["title"], "Lasagne");
    assert!(got.get("cookDeviceId").is_none());
    assert!(eaters_of(&got).is_empty());
    // Five minutes ahead is still taken, a millisecond more is not.
    let mut o = offer("f1", "anna", NOW + 5 * MIN);
    o["title"] = json!("knapp");
    assert!(r.received(&o, "anna"));
    let mut o = offer("f1", "anna", NOW + 5 * MIN + 1);
    o["title"] = json!("zu weit");
    r.received(&o, "anna");
    assert_eq!(r.offer("f1")["title"], "knapp");
}

#[test]
fn over_long_input_is_cut_and_the_store_stays_bounded() {
    let mut r = rig();
    assert!(!r.received(&offer(&"x".repeat(129), "anna", NOW - MIN), "anna"));
    let mut o = offer("f1", "anna", NOW - MIN);
    o["title"] = json!("T".repeat(10_000));
    o["createdByName"] = json!("N".repeat(5000));
    o["day"] = json!("2026-10-25 und noch mehr");
    o["recipe"] = json!({
        "ingredients": (0..500).map(|i| json!({ "name": "I".repeat(1000), "amount": format!("{i}") })).collect::<Vec<_>>(),
        "steps": (0..500).map(|_| "S".repeat(1000)).collect::<Vec<_>>(),
        "servings": 1e9,
    });
    o["eaters"] = Value::Array((0..1000).map(|i| eater(&format!("e{i}"), true, NOW - MIN)).collect());
    // From a member who is not the author: a new offer is refused outright.
    assert!(!r.received(&o, "me"));
    let mut o2 = o.clone();
    o2["id"] = json!("f2");
    o2["createdBy"] = json!("me");
    assert!(r.run(true, json!({ "op": "merge", "incoming": o2.to_string() })).unwrap()["ok"].as_bool().unwrap());
    let got = r.offer("f2");
    assert_eq!(got["title"].as_str().unwrap().len(), 200);
    assert_eq!(got["createdByName"].as_str().unwrap().len(), 200);
    assert!(got.get("day").is_none());
    assert_eq!(got["recipe"]["ingredients"].as_array().unwrap().len(), 100);
    assert!(got["recipe"]["ingredients"].as_array().unwrap().iter().all(|i| i["name"].as_str().unwrap().len() == 500));
    assert_eq!(got["recipe"]["steps"].as_array().unwrap().len(), 100);
    assert!(got["recipe"].get("servings").is_none());
    assert_eq!(got["eaters"].as_array().unwrap().len(), 200);
    for i in 0..260 {
        r.received(&offer(&format!("x{i}"), "anna", NOW - MIN), "anna");
    }
    assert_eq!(r.list().len(), 200);
}

#[test]
fn garbage_never_panics() {
    let mut r = rig();
    for g in ["null", "5", "\"x\"", "[]", "{}", "[1,2]", "{\"id\":\"f\",\"groupId\":{}}"] {
        let d = r.run(true, json!({ "op": "merge", "incoming": g, "sender": "anna" })).unwrap();
        assert_eq!(d["ok"], json!(false), "{g}");
    }
    let mut o = offer("f1", "anna", NOW - MIN);
    o["recipe"] = json!({ "ingredients": [null, 5, "x", [], { "name": {} }], "steps": [null, {}], "servings": "4" });
    o["eaters"] = json!([null, 5, "x", { "deviceId": {}, "updatedAt": iso(NOW) }]);
    o["kind"] = json!({ "x": 1 });
    o["cookDeviceId"] = json!(["anna"]);
    assert!(r.received(&o, "anna"));
    let got = r.offer("f1");
    assert!(got.get("recipe").is_none());
    assert!(got.get("kind").is_none());
    assert!(got.get("cookDeviceId").is_none());
    assert_eq!(got["eaters"], json!([]));
    // A broken stored list makes the readers refuse (the web's TypeError), never panic.
    r.put("[null,{\"id\":\"f1\"}]");
    assert!(r.m.query(Card::Circle, json!({ "food": { "q": "load", "groupId": "g1" } })).is_err());
    assert!(r.run(true, json!({ "op": "eat", "id": "f1", "on": true })).is_err());
    r.put("[{\"id\":\"f1\",\"groupId\":\"g1\",\"eaters\":5,\"createdBy\":\"anna\",\"contentUpdatedAt\":\"2026-10-21T11:00:00.000Z\"}]");
    assert!(r.run(true, json!({ "op": "eat", "id": "f1", "on": true })).is_err());
    assert!(r.run(true, json!({ "op": "merge", "incoming": offer("f1", "anna", NOW).to_string(), "sender": "anna" })).is_err());
}

/// 4115t: the audience of an offer is the one stored first — neither the
/// author's later state nor a member's eat mark widens or lifts it; an
/// audience that is no list of member ids refuses the packet.
#[test]
fn the_audience_stays_the_one_stored_first() {
    let mut r = rig();
    let mut first = offer("f1", "anna", NOW - 10 * MIN);
    first["audience"] = json!(["ben", "me"]);
    assert!(r.received(&first, "anna"));
    let mut wider = offer("f1", "anna", NOW - 5 * MIN);
    wider["title"] = json!("Pizza");
    wider["audience"] = json!(["anna", "ben", "me", "eve"]);
    assert!(r.received(&wider, "anna"));
    let mut eat = offer("f1", "anna", NOW - 10 * MIN);
    eat["eaters"] = json!([eater("ben", true, NOW - 4 * MIN)]);
    eat["audience"] = json!(["ben", "eve"]);
    assert!(r.received(&eat, "ben"));
    let mut none = offer("f1", "anna", NOW - 3 * MIN);
    none["title"] = json!("Suppe");
    assert!(r.received(&none, "anna"));
    let o = r.offer("f1");
    assert_eq!(o["title"], "Suppe");
    assert_eq!(eaters_of(&o), vec![("ben".to_string(), true)]);
    assert_eq!(o["audience"], json!(["ben", "me"]));
    let many: Vec<String> = (0..501).map(|k| format!("m{k}")).collect();
    for bad in [json!(null), json!([]), json!("ben"), json!(["ben", "ben"]), json!(["x".repeat(201)]), json!(many)] {
        let mut x = offer("f1", "anna", NOW - MIN);
        x["title"] = json!("Falsch");
        x["audience"] = bad.clone();
        assert!(!r.received(&x, "anna"), "{bad}");
        x["id"] = json!("f2");
        assert!(!r.received(&x, "anna"));
    }
    assert_eq!(r.list().len(), 1);
    assert_eq!(r.offer("f1")["title"], "Suppe");
}
