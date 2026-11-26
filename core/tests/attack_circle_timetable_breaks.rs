//! School holidays of the state on a Kreis timetable (card 11 11.31, 5185):
//! the dates come with the app (`german-school-holidays.ts`), the core only
//! keeps „Doch Schule" per span — `schoolBreaks`, one mark by the span's
//! first day (`from`), the same LWW mark as a public holiday's `schoolDays`.
//! The core takes it from the own writer and from a member's copy; the newer
//! mark wins; an older copy does not bring the old one back; a mark without
//! a valid first day is dropped.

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
fn doch_schule_for_a_span_is_kept_by_its_first_day_and_travels() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    assert!(act(&mut r, json!({ "op": "schoolBreak", "planId": "p1", "from": "2026-12-23", "school": true })).is_string());
    assert_eq!(r.plan("p1")["schoolBreaks"], json!([{ "from": "2026-12-23", "school": true, "updatedAt": iso(NOW) }]));
    // The public holidays' marks stay apart.
    assert!(r.plan("p1").get("schoolDays").is_none_or(|d| d.as_array().is_some_and(Vec::is_empty)));
    // Free again: the same span, one mark.
    assert!(act(&mut r, json!({ "op": "schoolBreak", "planId": "p1", "from": "2026-12-23", "school": false })).is_string());
    assert_eq!(r.plan("p1")["schoolBreaks"], json!([{ "from": "2026-12-23", "school": false, "updatedAt": iso(NOW) }]));
    // No first day, no mark.
    assert_eq!(act(&mut r, json!({ "op": "schoolBreak", "planId": "p1", "from": "23.12.2026", "school": true })), Value::Null);
    // A member's copy brings it along.
    let mut lena = rig();
    assert!(lena.received(&r.plan("p1"), "anna"));
    assert_eq!(lena.plan("p1")["schoolBreaks"][0]["from"], "2026-12-23");
}

#[test]
fn the_newer_mark_wins_and_a_bad_one_is_dropped() {
    let mut r = rig();
    let mut p = plan("p1", "anna", NOW - 10 * MIN);
    p["schoolBreaks"] = json!([{ "from": "2027-03-22", "school": false, "updatedAt": iso(NOW - 10 * MIN) }]);
    r.put(&json!([p.clone()]).to_string());
    // A member set the Easter holidays to „Doch Schule" later ...
    let mut theirs = p.clone();
    theirs["schoolBreaks"] = json!([
        { "from": "2027-03-22", "school": true, "updatedAt": iso(NOW - 5 * MIN) },
        { "date": "2027-07-08", "school": true, "updatedAt": iso(NOW - 5 * MIN) },
        { "from": "2027-07-08", "school": "ja", "updatedAt": iso(NOW - 5 * MIN) },
    ]);
    assert!(r.received(&theirs, "ben"));
    assert_eq!(r.plan("p1")["schoolBreaks"], json!([{ "from": "2027-03-22", "school": true, "updatedAt": iso(NOW - 5 * MIN) }]));
    // ... and the older copy does not bring the free span back.
    assert!(r.received(&p, "ben"));
    assert_eq!(r.plan("p1")["schoolBreaks"][0]["school"], true);
}
