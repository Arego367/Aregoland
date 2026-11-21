//! „Ferien und Termine" of a Kreis timetable (card 11 11.31, 5184): a Termin
//! with school is its own kind `event` beside the holidays (`holidays`) and
//! the school-free Termin (`holiday`, the kind from before). The core takes
//! the new kind from the own writer and from a member's copy; an edit keeps
//! the id and writes a new stamp, so the newer kind wins on every device;
//! an unknown kind is still dropped.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const PLANS: &str = "aregoland_group_timetable";
const MIN: i64 = 60_000;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    ids: usize,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store, ids: 0 }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

impl Rig {
    fn answer(&mut self, n: &Value) -> Value {
        let args: Vec<Option<Value>> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
        match n["fn"].as_str().unwrap() {
            "accountProven" => Value::Bool(args[0].is_some() && args[0] == args[1] && args[0].as_ref().and_then(Value::as_str).is_some_and(|s| !s.is_empty())),
            "dateParse" => args[0].as_ref().and_then(Value::as_str).and_then(parse_iso).map(|ms| json!(ms)).unwrap_or(Value::Null),
            "rid" => {
                self.ids += 1;
                json!(format!("{}-{:016x}", args[0].as_ref().unwrap().as_str().unwrap(), self.ids))
            }
            other => panic!("no rule {other}"),
        }
    }
    fn run(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "groupTimetable": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "groupTimetable": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap().clone() {
                        let a = self.answer(&n);
                        answers.insert(n["key"].as_str().unwrap().to_string(), a);
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn stored(&self) -> Option<String> {
        self.store.get_committed(&LocalKey::known(PLANS).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, text: &str) {
        self.store.put(&LocalKey::known(PLANS).unwrap(), text.as_bytes()).unwrap();
    }
    fn list(&self) -> Vec<Value> {
        self.stored().map(|t| serde_json::from_str::<Vec<Value>>(&t).unwrap()).unwrap_or_default()
    }
    fn plan(&self, id: &str) -> Value {
        self.list().into_iter().find(|p| p["id"] == id).unwrap()
    }
    fn received(&mut self, plan: &Value, sender: &str) -> bool {
        self.run(true, json!({ "op": "merge", "incoming": plan.to_string(), "sender": sender })).unwrap()["ok"].as_bool().unwrap()
    }
}

fn plan(id: &str, by: &str, at: i64) -> Value {
    json!({
        "id": id, "groupId": "g1", "name": "Mia", "nameUpdatedAt": iso(at), "source": "own", "alternating": false,
        "settingsUpdatedAt": iso(at),
        "slots": [{ "id": "s1", "label": "", "from": "08:00", "to": "08:45", "updatedAt": iso(at) }],
        "lessons": [{ "id": "l1", "weekday": 0, "slotId": "s1", "subject": "Mathe", "updatedAt": iso(at) }],
        "createdBy": by, "createdAt": iso(at),
        // 5017: every member may change it — these attacks are on the pieces.
        "editMode": "all", "editUpdatedAt": iso(at),
    })
}


fn act(r: &mut Rig, body: Value) -> Value {
    r.run(true, body).unwrap()
}

#[test]
fn a_termin_with_school_is_its_own_kind_and_travels() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let basar = json!({ "id": "fd1", "kind": "event", "name": " Weihnachtsbasar ", "from": "2026-12-11", "to": "2026-12-11" });
    assert!(act(&mut r, json!({ "op": "freeDay", "planId": "p1", "day": basar.to_string() })).is_string());
    assert_eq!(
        r.plan("p1")["freeDays"],
        json!([{ "id": "fd1", "kind": "event", "name": "Weihnachtsbasar", "from": "2026-12-11", "to": "2026-12-11", "updatedAt": iso(NOW) }])
    );
    // Still no other kind.
    let bad = json!({ "id": "fd2", "kind": "termin", "name": "x", "from": "2026-12-11", "to": "2026-12-11" });
    assert_eq!(act(&mut r, json!({ "op": "freeDay", "planId": "p1", "day": bad.to_string() })), Value::Null);
    // A member's copy brings its Termin along.
    let mut lena = rig();
    assert!(lena.received(&r.plan("p1"), "anna"));
    assert_eq!(lena.plan("p1")["freeDays"][0]["kind"], "event");
}

#[test]
fn an_edit_keeps_the_id_and_the_newer_kind_wins() {
    let mut r = rig();
    let mut p = plan("p1", "anna", NOW - 10 * MIN);
    p["freeDays"] = json!([{ "id": "fd1", "kind": "holiday", "name": "Pädagogischer Tag", "from": "2026-12-04", "to": "2026-12-04", "updatedAt": iso(NOW - 10 * MIN) }]);
    r.put(&json!([p.clone()]).to_string());
    // The switch „Ganzer Tag schulfrei" turned off: the same id, a new stamp.
    let edit = json!({ "id": "fd1", "kind": "event", "name": "Pädagogischer Tag", "from": "2026-12-05", "to": "2026-12-05" });
    let sent = act(&mut r, json!({ "op": "freeDay", "planId": "p1", "day": edit.to_string() }));
    let sent: Value = serde_json::from_str(sent.as_str().unwrap()).unwrap();
    let days = r.plan("p1")["freeDays"].clone();
    assert_eq!(days.as_array().unwrap().len(), 1, "edited in place, not added");
    assert_eq!(days[0]["kind"], "event");
    assert_eq!(days[0]["from"], "2026-12-05");
    assert_eq!(days[0]["updatedAt"], iso(NOW));
    // A member still holding the school-free Termin takes the newer kind ...
    let mut ben = rig();
    ben.put(&json!([p]).to_string());
    assert!(ben.received(&sent, "anna"));
    assert_eq!(ben.plan("p1")["freeDays"][0]["kind"], "event");
    // ... and the older copy does not bring the old kind back.
    let mut old = r.plan("p1");
    old["freeDays"][0]["kind"] = json!("holiday");
    old["freeDays"][0]["updatedAt"] = json!(iso(NOW - 5 * MIN));
    assert!(r.received(&old, "ben"));
    assert_eq!(r.plan("p1")["freeDays"][0]["kind"], "event");
}
