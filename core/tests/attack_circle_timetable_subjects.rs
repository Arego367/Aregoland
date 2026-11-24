//! The subjects and the week anchor of a Kreis timetable (card 11 11.31,
//! 4123). A subject is its own thing on the plan — name, symbol, colour and
//! what to bring every time it is on — merged by id like the grid rows; the
//! week anchor names which week the creation week was, and travels with the
//! plan's settings. Setting a subject carries its name and things to bring
//! onto the OWN lessons of that subject (a device from before 4123 reads them
//! there), never onto a lesson copied from a house; a plan from before 4123
//! stays as it was; garbled subjects and anchors are dropped, a plan with
//! more subjects than the caps is refused whole — and nothing panics.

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
    fn refused(&mut self, plan: &Value) -> bool {
        self.m.query(Card::Circle, json!({ "groupTimetable": { "q": "refused", "incoming": plan.to_string() } })).unwrap().as_bool().unwrap()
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

fn subject(r: &mut Rig, plan: &str, s: Value, rename_from: Option<&str>) -> Value {
    let mut a = json!({ "op": "subject", "planId": plan, "subject": s.to_string() });
    if let Some(n) = rename_from {
        a["renameFrom"] = json!(n);
    }
    act(r, a)
}

#[test]
fn a_subject_carries_its_things_onto_its_own_lessons() {
    let mut r = rig();
    let mut p = plan("p1", "anna", NOW - 10 * MIN);
    p["lessons"] = json!([
        { "id": "l1", "weekday": 0, "slotId": "s1", "subject": "Sport", "bring": ["alt"], "updatedAt": iso(NOW - 10 * MIN) },
        { "id": "l2", "weekday": 1, "slotId": "s1", "subject": "Sport", "updatedAt": iso(NOW - 10 * MIN) },
        { "id": "l3", "weekday": 2, "slotId": "s1", "subject": "Sport", "src": "space", "updatedAt": iso(NOW - 10 * MIN) },
        { "id": "l4", "weekday": 3, "slotId": "s1", "subject": "Mathe", "updatedAt": iso(NOW - 10 * MIN) },
    ]);
    assert!(r.received(&p, "anna"));
    let done = subject(&mut r, "p1", json!({ "id": "f1", "name": " Sport ", "symbol": "⚽", "color": "green", "bring": ["Turnbeutel", " "] }), None);
    assert!(done.is_string());
    let p = r.plan("p1");
    assert_eq!(p["subjects"], json!([{ "id": "f1", "name": "Sport", "symbol": "⚽", "color": "green", "bring": ["Turnbeutel"], "updatedAt": iso(NOW) }]));
    assert_eq!(p["lessons"][0]["bring"], json!(["Turnbeutel"]));
    assert_eq!(p["lessons"][1]["bring"], json!(["Turnbeutel"]));
    assert_eq!(p["lessons"][0]["updatedAt"], iso(NOW));
    assert!(p["lessons"][2].get("bring").is_none(), "a lesson from a house is not the plan's own");
    assert_eq!(p["lessons"][3]["updatedAt"], iso(NOW - 10 * MIN), "another subject's lesson keeps its stamp");
    // Renamed: the own lessons follow under the new name.
    subject(&mut r, "p1", json!({ "id": "f1", "name": "Turnen", "color": "lila", "bring": [] }), Some("Sport"));
    let p = r.plan("p1");
    assert_eq!(p["subjects"].as_array().unwrap().len(), 1);
    assert_eq!(p["subjects"][0]["name"], "Turnen");
    assert!(p["subjects"][0].get("color").is_none(), "a colour that is no palette tone is none");
    // 4316: a free colour from the colour row stays; a lower-case or short one does not.
    subject(&mut r, "p1", json!({ "id": "f1", "name": "Turnen", "color": "#3186E9", "bring": [] }), None);
    assert_eq!(r.plan("p1")["subjects"][0]["color"], "#3186E9");
    for bad in ["#3186e9", "#318", "3186E9A", "#3186EG"] {
        subject(&mut r, "p1", json!({ "id": "f1", "name": "Turnen", "color": bad, "bring": [] }), None);
        assert!(r.plan("p1")["subjects"][0].get("color").is_none(), "{bad} is no free colour");
    }
    assert_eq!(r.plan("p1")["lessons"][0]["subject"], "Turnen");
    let p = r.plan("p1");
    assert_eq!(p["lessons"][0]["subject"], "Turnen");
    assert!(p["lessons"][0].get("bring").is_none());
    assert_eq!(p["lessons"][2]["subject"], "Sport");
    // No name, no id: nothing set.
    assert_eq!(subject(&mut r, "p1", json!({ "id": "f2", "name": "  " }), None), Value::Null);
    assert_eq!(subject(&mut r, "p1", json!({ "name": "Kunst" }), None), Value::Null);
    assert_eq!(r.plan("p1")["subjects"].as_array().unwrap().len(), 1);
}

#[test]
fn subjects_stop_at_their_cap() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    for i in 0..60 {
        assert!(subject(&mut r, "p1", json!({ "id": format!("f{i}"), "name": format!("Fach {i}") }), None).is_string());
    }
    assert_eq!(subject(&mut r, "p1", json!({ "id": "f60", "name": "Eins zu viel" }), None), Value::Null);
    // A known one still changes.
    assert!(subject(&mut r, "p1", json!({ "id": "f3", "name": "Drei" }), None).is_string());
}

#[test]
fn subjects_merge_by_id_and_old_plans_stay_as_they_were() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    // A plan from before 4123 (no subjects, no anchor) changes nothing of its shape.
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "ben"));
    assert_eq!(r.stored(), before);
    assert!(r.plan("p1").get("subjects").is_none());
    let mut theirs = plan("p1", "anna", NOW - 10 * MIN);
    theirs["subjects"] = json!([
        { "id": "f1", "name": "Sport", "symbol": "⚽", "color": "green", "bring": ["Turnbeutel"], "updatedAt": iso(NOW - 5 * MIN) },
        { "id": "f2", "name": "", "updatedAt": iso(NOW - 5 * MIN) },
        { "id": "f3", "name": "Kunst", "symbol": "x".repeat(17), "updatedAt": iso(NOW - 5 * MIN) },
        { "id": "f4", "name": "Musik", "color": 7, "bring": ["Flöte", 3], "updatedAt": iso(NOW - 5 * MIN) },
        { "id": "f5", "name": "Zukunft", "updatedAt": iso(NOW + 365 * 24 * 60 * MIN) },
        null,
    ]);
    assert!(r.received(&theirs, "ben"));
    let s = r.plan("p1")["subjects"].clone();
    let ids: Vec<&str> = s.as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["f1", "f4"]);
    assert!(s[1].get("color").is_none());
    assert_eq!(s[1]["bring"], json!(["Flöte"]));
    // Older changes nothing; newer wins.
    let mut older = theirs.clone();
    older["subjects"] = json!([{ "id": "f1", "name": "Alt", "updatedAt": iso(NOW - 6 * MIN) }]);
    r.received(&older, "ben");
    assert_eq!(r.plan("p1")["subjects"][0]["name"], "Sport");
    let mut newer = theirs.clone();
    newer["subjects"] = json!([{ "id": "f1", "name": "Turnen", "updatedAt": iso(NOW - MIN) }]);
    assert!(r.received(&newer, "ben"));
    assert_eq!(r.plan("p1")["subjects"][0]["name"], "Turnen");
    assert_eq!(r.plan("p1")["subjects"][1]["name"], "Musik", "a subject the packet does not carry stays");
    // More subjects than the caps: refused whole.
    let mut flood = plan("p1", "anna", NOW - MIN);
    flood["subjects"] = Value::Array((0..61).map(|i| json!({ "id": format!("x{i}"), "name": "x", "updatedAt": iso(NOW - MIN) })).collect());
    assert!(r.refused(&flood));
    let mut marks = plan("p1", "anna", NOW - MIN);
    marks["subjects"] = Value::Array((0..241).map(|i| json!({ "id": format!("x{i}"), "name": "x", "removed": true, "updatedAt": iso(NOW - MIN) })).collect());
    assert!(r.refused(&marks));
}

#[test]
fn the_week_anchor_travels_with_the_settings() {
    let mut r = rig();
    let made = act(&mut r, json!({
        "op": "create", "groupId": "g1", "name": "Emma", "deviceId": "\"anna\"", "alternating": true,
        "slots": "[]", "weekAnchor": json!({ "monday": "2026-10-19", "week": "B" }).to_string(), "id": "p1",
    }));
    let made: Value = serde_json::from_str(made.as_str().unwrap()).unwrap();
    assert_eq!(made["weekAnchor"], json!({ "monday": "2026-10-19", "week": "B" }));
    // Settings without an anchor keep it; with one replace it.
    act(&mut r, json!({ "op": "settings", "planId": "p1", "patch": json!({ "source": "image" }).to_string() }));
    assert_eq!(r.plan("p1")["weekAnchor"]["week"], "B");
    act(&mut r, json!({ "op": "settings", "planId": "p1", "patch": json!({ "weekAnchor": { "monday": "2026-10-19", "week": "A" } }).to_string() }));
    assert_eq!(r.plan("p1")["weekAnchor"]["week"], "A");
    // A garbled anchor is none.
    for bad in [json!({ "monday": "19.10.2026", "week": "A" }), json!({ "monday": "2026-10-19", "week": "C" }), json!("A"), json!(null)] {
        act(&mut r, json!({ "op": "settings", "planId": "p1", "patch": json!({ "weekAnchor": bad }).to_string() }));
        assert_eq!(r.plan("p1")["weekAnchor"]["week"], "A");
    }
    // Merged with the settings' stamp: older loses, newer wins, garbled is none.
    // From the creator's other device: a plan made here has no `editMode`, so
    // only its creator changes it (5017).
    let mut theirs = r.plan("p1");
    theirs["weekAnchor"] = json!({ "monday": "2026-10-26", "week": "B" });
    theirs["settingsUpdatedAt"] = json!(iso(NOW - 60 * MIN));
    r.received(&theirs, "anna");
    assert_eq!(r.plan("p1")["weekAnchor"]["week"], "A");
    theirs["settingsUpdatedAt"] = json!(iso(NOW + MIN));
    assert!(r.received(&theirs, "anna"));
    assert_eq!(r.plan("p1")["weekAnchor"], json!({ "monday": "2026-10-26", "week": "B" }));
    theirs["weekAnchor"] = json!({ "monday": 5, "week": "B" });
    theirs["settingsUpdatedAt"] = json!(iso(NOW + 2 * MIN));
    assert!(r.received(&theirs, "anna"));
    assert!(r.plan("p1").get("weekAnchor").is_none());
}

#[test]
fn garbled_subject_calls_never_panic() {
    let mut r = rig();
    let shapes = ["null", "5", "\"x\"", "[]", "{}", "{\"id\":5,\"name\":\"a\"}", "{\"id\":\"a\",\"name\":7}", "{\"id\":\"a\",\"name\":\"a\",\"bring\":\"ab\"}", "{\"id\":\"a\",\"name\":\"a\",\"bring\":[1]}"];
    let stores = ["[]", "[{\"id\":\"a\",\"groupId\":\"g\"}]", "[{\"id\":\"a\",\"groupId\":\"g\",\"subjects\":\"ab\",\"lessons\":{}}]", "kaputt"];
    for stored in stores {
        for shape in shapes {
            r.put(stored);
            let _ = r.run(true, json!({ "op": "subject", "planId": "a", "subject": shape }));
            let _ = r.run(true, json!({ "op": "subject", "planId": "a", "subject": shape, "renameFrom": "x" }));
            let _ = r.run(true, json!({ "op": "settings", "planId": "a", "patch": format!("{{\"weekAnchor\":{shape}}}") }));
            let _ = r.run(true, json!({ "op": "merge", "incoming": format!("{{\"id\":\"a\",\"groupId\":\"g\",\"subjects\":[{shape}],\"weekAnchor\":{shape}}}"), "sender": "anna" }));
        }
    }
}

#[test]
fn a_subject_carries_its_photos_bounded() {
    // 5265: photos at a subject — references `{ attachmentId, mime }`, the
    // blob travels apart (11.20). Set by the own writer and taken from a
    // received plan alike: at most six, each id once, a bad id dropped, a
    // MIME type that is no image type the picture's default.
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let photos: Vec<Value> = (0..8).map(|i| json!({ "attachmentId": format!("att-{i}"), "mime": "image/png" })).collect();
    let mut given = vec![json!({ "attachmentId": "att-0", "mime": "image/png" }), json!({ "attachmentId": "", "mime": "image/png" }), json!({ "attachmentId": "x".repeat(300) }), json!({ "attachmentId": 7 }), json!(null)];
    given.extend(photos);
    let done = subject(&mut r, "p1", json!({ "id": "f1", "name": "Deutsch", "photos": given }), None);
    assert!(done.is_string());
    let got = r.plan("p1")["subjects"][0]["photos"].clone();
    let ids: Vec<&str> = got.as_array().unwrap().iter().map(|p| p["attachmentId"].as_str().unwrap()).collect();
    assert_eq!(ids, ["att-0", "att-1", "att-2", "att-3", "att-4", "att-5"]);
    assert_eq!(got[0], json!({ "attachmentId": "att-0", "mime": "image/png" }));
    // A photo removed: the subject set without it keeps only the other.
    subject(&mut r, "p1", json!({ "id": "f1", "name": "Deutsch", "photos": [{ "attachmentId": "att-1", "mime": "text/html" }] }), None);
    assert_eq!(r.plan("p1")["subjects"][0]["photos"], json!([{ "attachmentId": "att-1", "mime": "image/jpeg" }]));
    // None left: no field at all.
    subject(&mut r, "p1", json!({ "id": "f1", "name": "Deutsch", "photos": [] }), None);
    assert!(r.plan("p1")["subjects"][0].get("photos").is_none());
    // Received from a member: bounded the same way, merged with the subject.
    let mut theirs = plan("p1", "anna", NOW - 10 * MIN);
    theirs["subjects"] = json!([{ "id": "f1", "name": "Deutsch", "photos": [{ "attachmentId": "b-1", "mime": "image/webp" }, { "attachmentId": "b-1" }, { "attachmentId": "" }], "updatedAt": iso(NOW + MIN) }]);
    assert!(r.received(&theirs, "ben"));
    assert_eq!(r.plan("p1")["subjects"][0]["photos"], json!([{ "attachmentId": "b-1", "mime": "image/webp" }]));
}
