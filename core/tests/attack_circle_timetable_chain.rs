//! The times as a chain, free days, sick days and links of a Kreis
//! timetable (card 11 11.31, 4234). A grid row carries its kind (lesson,
//! double lesson, break), a break its own minutes, a double lesson the
//! weekdays it is split; the plan carries the head of the chain (first
//! lesson's start, one lesson's length) with its own stamp, whose public
//! holidays the device computes, the holidays turned into school days and
//! the sick days per date, its own free days and links by id. All of it
//! travels with the plan and merges LWW; a plan from before 4234 stays as it
//! was; garbled pieces are dropped, floods are refused whole — and nothing
//! panics.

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

#[test]
fn rows_keep_their_kind_and_the_chain_head_its_stamp() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let rows = json!([
        { "id": "s1", "label": "", "from": "08:10", "to": "08:55", "kind": "lesson", "updatedAt": "" },
        { "id": "s2", "label": "", "from": "08:55", "to": "09:15", "kind": "break", "isBreak": true, "minutes": 20, "updatedAt": "" },
        { "id": "s3", "label": "", "from": "09:15", "to": "10:45", "kind": "double", "splitDays": [3, 0, 3, 9], "updatedAt": "" },
        { "id": "s4", "label": "", "from": "10:45", "to": "11:30", "kind": "lunch", "minutes": 999, "updatedAt": "" },
        { "id": "s5", "label": "", "from": "11:30", "to": "12:20", "kind": "double", "splitDays": [4, 0], "updatedAt": "" },
    ]);
    let done = act(&mut r, json!({ "op": "slots", "planId": "p1", "slots": rows.to_string(), "chain": json!({ "start": "08:10", "lessonMinutes": 45 }).to_string() }));
    assert!(done.is_string());
    let p = r.plan("p1");
    assert_eq!(p["chainStart"], "08:10");
    assert_eq!(p["lessonMinutes"], 45);
    assert_eq!(p["chainUpdatedAt"], iso(NOW));
    let s = p["slots"].as_array().unwrap();
    let by = |id: &str| s.iter().find(|x| x["id"] == id).unwrap().clone();
    assert_eq!(by("s2")["minutes"], 20);
    assert_eq!(by("s2")["kind"], "break");
    assert!(by("s3").get("splitDays").is_none(), "a garbled day list is none");
    assert!(by("s4").get("kind").is_none() && by("s4").get("minutes").is_none());
    assert_eq!(by("s5")["splitDays"], json!([0, 4]));
    // The same head again keeps its stamp; a garbled one changes nothing.
    r.put(&r.stored().unwrap().replace(&iso(NOW), &iso(NOW - MIN)));
    act(&mut r, json!({ "op": "slots", "planId": "p1", "slots": rows.to_string(), "chain": json!({ "start": "08:10", "lessonMinutes": 45 }).to_string() }));
    assert_eq!(r.plan("p1")["chainUpdatedAt"], iso(NOW - MIN));
    for bad in [json!({ "start": "8:10", "lessonMinutes": 45 }), json!({ "start": "24:00", "lessonMinutes": 45 }), json!({ "start": "08:10", "lessonMinutes": 0 }), json!({ "start": "08:10", "lessonMinutes": 45.5 }), json!(null)] {
        act(&mut r, json!({ "op": "slots", "planId": "p1", "slots": rows.to_string(), "chain": bad.to_string() }));
        assert_eq!(r.plan("p1")["chainStart"], "08:10");
        assert_eq!(r.plan("p1")["lessonMinutes"], 45);
    }
    // A changed split day is a changed row (new stamp), the others keep theirs.
    let mut changed = rows.clone();
    changed[4]["splitDays"] = json!([0]);
    act(&mut r, json!({ "op": "slots", "planId": "p1", "slots": changed.to_string() }));
    let s = r.plan("p1")["slots"].clone();
    let by = |id: &str| s.as_array().unwrap().iter().find(|x| x["id"] == id).unwrap().clone();
    assert_eq!(by("s5")["updatedAt"], iso(NOW));
    assert_eq!(by("s1")["updatedAt"], iso(NOW - MIN));
}

#[test]
fn the_chain_head_merges_by_its_stamp_and_rows_keep_their_kind() {
    let mut r = rig();
    let mut p = plan("p1", "anna", NOW - 10 * MIN);
    p["chainStart"] = json!("08:00");
    p["lessonMinutes"] = json!(45);
    p["chainUpdatedAt"] = json!(iso(NOW - 10 * MIN));
    p["slots"] = json!([
        { "id": "s1", "label": "", "from": "08:00", "to": "09:30", "kind": "double", "splitDays": [2], "updatedAt": iso(NOW - 10 * MIN) },
        { "id": "s2", "label": "", "from": "09:30", "to": "09:45", "kind": "break", "isBreak": true, "minutes": 15, "updatedAt": iso(NOW - 10 * MIN) },
    ]);
    p["lessons"] = json!([
        { "id": "l1", "weekday": 2, "slotId": "s1", "subject": "Mathe", "updatedAt": iso(NOW - 10 * MIN) },
        { "id": "l2", "weekday": 2, "slotId": "s1", "part": 2, "subject": "Kunst", "updatedAt": iso(NOW - 10 * MIN) },
        { "id": "l3", "weekday": 2, "slotId": "s1", "part": 3, "subject": "Sport", "updatedAt": iso(NOW - 10 * MIN) },
    ]);
    assert!(r.received(&p, "anna"));
    let got = r.plan("p1");
    assert_eq!(got["slots"][0]["splitDays"], json!([2]));
    assert_eq!(got["slots"][1]["minutes"], 15);
    assert_eq!(got["lessons"][1]["part"], 2);
    assert!(got["lessons"][2].get("part").is_none(), "only a second half is a part");
    let mut older = p.clone();
    older["chainStart"] = json!("07:45");
    older["chainUpdatedAt"] = json!(iso(NOW - 20 * MIN));
    r.received(&older, "ben");
    assert_eq!(r.plan("p1")["chainStart"], "08:00");
    let mut newer = p.clone();
    newer["chainStart"] = json!("08:10");
    newer["lessonMinutes"] = json!(50);
    newer["chainUpdatedAt"] = json!(iso(NOW - MIN));
    assert!(r.received(&newer, "ben"));
    assert_eq!(r.plan("p1")["chainStart"], "08:10");
    assert_eq!(r.plan("p1")["lessonMinutes"], 50);
    // A garbled head under a newer stamp is none.
    let mut bad = p.clone();
    bad["chainStart"] = json!("später");
    bad["chainUpdatedAt"] = json!(iso(NOW));
    assert!(r.received(&bad, "ben"));
    assert!(r.plan("p1").get("chainStart").is_none());
    // A lesson in the second half is its own cell: setting it does not hit the first.
    let set = act(&mut r, json!({ "op": "lesson", "planId": "p1", "lesson": json!({ "weekday": 2, "slotId": "s1", "part": 2, "subject": "Musik" }).to_string(), "applyToSubject": false }));
    assert!(set.is_string());
    let ls = r.plan("p1")["lessons"].clone();
    assert_eq!(ls[0]["subject"], "Mathe");
    assert_eq!(ls[1]["subject"], "Musik");
    let first = act(&mut r, json!({ "op": "lesson", "planId": "p1", "lesson": json!({ "weekday": 2, "slotId": "s1", "subject": "Deutsch" }).to_string(), "applyToSubject": false }));
    assert!(first.is_string());
    let ls = r.plan("p1")["lessons"].clone();
    assert_eq!(ls[0]["subject"], "Deutsch");
    assert_eq!(ls[1]["subject"], "Musik");
}

#[test]
fn free_days_school_days_and_sick_days_travel_and_merge() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    // A plan from before 4234 changes nothing of its shape.
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "ben"));
    assert_eq!(r.stored(), before);
    // Own writers.
    assert!(act(&mut r, json!({ "op": "holidays", "planId": "p1", "state": "NI" })).is_string());
    assert_eq!(act(&mut r, json!({ "op": "holidays", "planId": "p1", "state": "XX" })), Value::Null);
    assert_eq!(r.plan("p1")["holidayState"], "NI");
    let ferien = json!({ "id": "fd1", "kind": "holidays", "name": " Osterferien ", "from": "2027-03-22", "to": "2027-04-02" });
    assert!(act(&mut r, json!({ "op": "freeDay", "planId": "p1", "day": ferien.to_string() })).is_string());
    for bad in [
        json!({ "id": "fd2", "kind": "holidays", "name": "x", "from": "2027-04-02", "to": "2027-03-22" }),
        json!({ "id": "fd2", "kind": "frei", "name": "x", "from": "2027-03-22", "to": "2027-03-22" }),
        json!({ "id": "fd2", "kind": "holiday", "name": " ", "from": "2027-03-22", "to": "2027-03-22" }),
        json!({ "id": "fd2", "kind": "holiday", "name": "x", "from": "22.03.2027", "to": "2027-03-22" }),
        json!({ "kind": "holiday", "name": "x", "from": "2027-03-22", "to": "2027-03-22" }),
    ] {
        assert_eq!(act(&mut r, json!({ "op": "freeDay", "planId": "p1", "day": bad.to_string() })), Value::Null);
    }
    assert_eq!(r.plan("p1")["freeDays"], json!([{ "id": "fd1", "kind": "holidays", "name": "Osterferien", "from": "2027-03-22", "to": "2027-04-02", "updatedAt": iso(NOW) }]));
    assert!(act(&mut r, json!({ "op": "schoolDay", "planId": "p1", "date": "2027-05-07", "school": true })).is_string());
    assert!(act(&mut r, json!({ "op": "sick", "planId": "p1", "date": "2026-10-21", "sick": true })).is_string());
    assert!(act(&mut r, json!({ "op": "sick", "planId": "p1", "date": "2026-10-21", "sick": false })).is_string());
    assert_eq!(act(&mut r, json!({ "op": "sick", "planId": "p1", "date": "heute", "sick": true })), Value::Null);
    assert_eq!(r.plan("p1")["sickDays"], json!([{ "date": "2026-10-21", "sick": false, "updatedAt": iso(NOW) }]));
    // Removed: marked, not gone.
    assert!(act(&mut r, json!({ "op": "freeDay", "planId": "p1", "day": json!({ "id": "fd1", "removed": true }).to_string() })).is_string());
    assert_eq!(r.plan("p1")["freeDays"][0]["removed"], true);
    // Received: newer wins per id / date; the state by its stamp.
    let mut theirs = r.plan("p1");
    theirs["freeDays"] = json!([
        { "id": "fd1", "kind": "holidays", "name": "Osterferien", "from": "2027-03-22", "to": "2027-04-02", "updatedAt": iso(NOW - MIN) },
        { "id": "fd3", "kind": "holiday", "name": "Brückentag", "from": "2027-05-07", "to": "2027-05-07", "updatedAt": iso(NOW - MIN) },
        { "id": "fd4", "kind": "holiday", "name": "Zukunft", "from": "2027-05-07", "to": "2027-05-07", "updatedAt": iso(NOW + 365 * 24 * 60 * MIN) },
        null,
    ]);
    theirs["sickDays"] = json!([{ "date": "2026-10-22", "sick": true, "updatedAt": iso(NOW - MIN) }, { "date": "2026-10-23", "sick": "ja", "updatedAt": iso(NOW - MIN) }]);
    theirs["holidayState"] = json!("BY");
    theirs["holidayStateUpdatedAt"] = json!(iso(NOW - MIN));
    assert!(r.received(&theirs, "ben"));
    let p = r.plan("p1");
    assert_eq!(p["freeDays"][0]["removed"], true, "the older copy does not bring it back");
    assert_eq!(p["freeDays"].as_array().unwrap().len(), 2);
    assert_eq!(p["sickDays"].as_array().unwrap().len(), 2);
    assert_eq!(p["holidayState"], "NI");
    theirs["holidayStateUpdatedAt"] = json!(iso(NOW + MIN));
    assert!(r.received(&theirs, "ben"));
    assert_eq!(r.plan("p1")["holidayState"], "BY");
    // Floods are refused whole.
    let mut flood = plan("p1", "anna", NOW - MIN);
    flood["freeDays"] = Value::Array((0..101).map(|i| json!({ "id": format!("x{i}"), "kind": "holiday", "name": "x", "from": "2027-01-01", "to": "2027-01-01", "updatedAt": iso(NOW - MIN) })).collect());
    assert!(r.refused(&flood));
    let mut sick = plan("p1", "anna", NOW - MIN);
    sick["sickDays"] = Value::Array((0..61).map(|i| json!({ "date": format!("2026-{:02}-{:02}", 1 + i / 28, 1 + i % 28), "sick": true, "updatedAt": iso(NOW - MIN) })).collect());
    assert!(r.refused(&sick));
}

#[test]
fn sick_days_keep_the_newest_dates() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    for i in 0..61 {
        let d = format!("2026-{:02}-{:02}", 1 + i / 28, 1 + i % 28);
        act(&mut r, json!({ "op": "sick", "planId": "p1", "date": d, "sick": true }));
    }
    let s = r.plan("p1")["sickDays"].clone();
    assert_eq!(s.as_array().unwrap().len(), 60);
    assert_eq!(s[0]["date"], "2026-01-02", "the oldest date went");
}

#[test]
fn links_at_the_plan_and_at_a_subject() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let link = json!({ "id": "k1", "name": "Wochenplan", "url": "https://schule.example/wochenplan" });
    assert!(act(&mut r, json!({ "op": "link", "planId": "p1", "link": link.to_string() })).is_string());
    for bad in [
        json!({ "id": "k2", "name": "x", "url": "javascript:alert(1)" }),
        json!({ "id": "k2", "name": " ", "url": "https://a.example" }),
        json!({ "id": "k2", "name": "x", "url": format!("https://a.example/{}", "a".repeat(2000)) }),
    ] {
        assert_eq!(act(&mut r, json!({ "op": "link", "planId": "p1", "link": bad.to_string() })), Value::Null);
    }
    for i in 2..21 {
        assert!(act(&mut r, json!({ "op": "link", "planId": "p1", "link": json!({ "id": format!("k{i}"), "name": "x", "url": "https://a.example" }).to_string() })).is_string());
    }
    assert_eq!(act(&mut r, json!({ "op": "link", "planId": "p1", "link": json!({ "id": "k21", "name": "x", "url": "https://a.example" }).to_string() })), Value::Null);
    assert!(act(&mut r, json!({ "op": "link", "planId": "p1", "link": json!({ "id": "k1", "removed": true }).to_string() })).is_string());
    assert_eq!(r.plan("p1")["links"][0]["removed"], true);
    // A received link with a script address is dropped.
    let mut theirs = r.plan("p1");
    theirs["links"] = json!([{ "id": "k9", "name": "x", "url": "javascript:x", "updatedAt": iso(NOW - MIN) }, { "id": "k30", "name": "Neu", "url": "http://b.example", "updatedAt": iso(NOW - MIN) }]);
    assert!(r.received(&theirs, "ben"));
    let ids: Vec<String> = r.plan("p1")["links"].as_array().unwrap().iter().map(|l| l["id"].as_str().unwrap().to_string()).collect();
    assert!(ids.contains(&"k30".to_string()));
    assert_eq!(r.plan("p1")["links"].as_array().unwrap().iter().find(|l| l["id"] == "k9").map(|l| l["url"].clone()), Some(json!("https://a.example")));
    // A subject's links: the first ten that hold.
    let mut many: Vec<Value> = (0..12).map(|i| json!({ "id": format!("sl{i}"), "name": "Lernplattform", "url": "https://lern.example" })).collect();
    many.insert(0, json!({ "id": "bad", "name": "x", "url": "ftp://a" }));
    act(&mut r, json!({ "op": "subject", "planId": "p1", "subject": json!({ "id": "f1", "name": "Mathe", "links": many }).to_string() }));
    let sl = r.plan("p1")["subjects"][0]["links"].clone();
    assert_eq!(sl.as_array().unwrap().len(), 10);
    assert_eq!(sl[0]["id"], "sl0");
}

#[test]
fn garbled_4234_calls_never_panic() {
    let mut r = rig();
    let shapes = ["null", "5", "\"x\"", "[]", "{}", "{\"id\":5}", "{\"id\":\"a\",\"removed\":true}", "{\"start\":\"08:00\",\"lessonMinutes\":\"45\"}", "{\"id\":\"a\",\"name\":\"a\",\"url\":7}"];
    let stores = ["[]", "[{\"id\":\"a\",\"groupId\":\"g\"}]", "[{\"id\":\"a\",\"groupId\":\"g\",\"freeDays\":\"ab\",\"links\":{},\"sickDays\":5,\"slots\":[]}]", "kaputt"];
    for stored in stores {
        for shape in shapes {
            r.put(stored);
            let _ = r.run(true, json!({ "op": "freeDay", "planId": "a", "day": shape }));
            let _ = r.run(true, json!({ "op": "link", "planId": "a", "link": shape }));
            let _ = r.run(true, json!({ "op": "slots", "planId": "a", "slots": "[]", "chain": shape }));
            let _ = r.run(true, json!({ "op": "slots", "planId": "a", "slots": format!("[{{\"id\":\"s\",\"kind\":{shape},\"minutes\":{shape},\"splitDays\":{shape}}}]") }));
            let _ = r.run(true, json!({ "op": "sick", "planId": "a", "date": "2026-10-21", "sick": true }));
            let _ = r.run(true, json!({ "op": "schoolDay", "planId": "a", "date": "2026-10-21", "school": false }));
            let _ = r.run(true, json!({ "op": "holidays", "planId": "a", "state": "" }));
            let _ = r.run(true, json!({ "op": "merge", "incoming": format!("{{\"id\":\"a\",\"groupId\":\"g\",\"freeDays\":[{shape}],\"links\":[{shape}],\"sickDays\":[{shape}],\"schoolDays\":{shape},\"chainStart\":{shape},\"holidayState\":{shape}}}"), "sender": "anna" }));
        }
    }
}

#[test]
fn a_new_plan_carries_the_head_of_its_chain() {
    let mut r = rig();
    let made = act(&mut r, json!({
        "op": "create", "groupId": "g1", "name": "Emma", "deviceId": "\"anna\"", "alternating": false,
        "slots": "[]", "chain": json!({ "start": "08:00", "lessonMinutes": 45 }).to_string(), "id": "p1",
    }));
    let made: Value = serde_json::from_str(made.as_str().unwrap()).unwrap();
    assert_eq!(made["chainStart"], "08:00");
    assert_eq!(made["lessonMinutes"], 45);
    assert_eq!(made["chainUpdatedAt"], made["createdAt"]);
    // Without a chain (a device from before) the plan has none.
    let old = act(&mut r, json!({ "op": "create", "groupId": "g1", "name": "Mia", "deviceId": "\"anna\"", "alternating": false, "slots": "[]", "id": "p2" }));
    let old: Value = serde_json::from_str(old.as_str().unwrap()).unwrap();
    assert!(old.get("chainStart").is_none() && old.get("chainUpdatedAt").is_none());
}

/// 4379: the chain form lays its rows unstamped (`updatedAt: ""`). A plan
/// created with them must carry stamped rows, or every member drops them —
/// no times, and the lessons hang on rows that are not there.
#[test]
fn a_grid_laid_by_the_chain_form_reaches_the_members() {
    let mut r = rig();
    let rows = json!([
        { "id": "s1", "label": "", "from": "08:00", "to": "08:45", "kind": "lesson", "updatedAt": "" },
        { "id": "s2", "label": "", "from": "08:45", "to": "09:00", "kind": "break", "isBreak": true, "minutes": 15, "updatedAt": "" },
        { "id": "s3", "label": "", "from": "09:00", "to": "10:30", "kind": "double", "updatedAt": "" },
    ]);
    let made = act(&mut r, json!({
        "op": "create", "groupId": "g1", "name": "Tim", "deviceId": "\"jonas\"", "alternating": false,
        "slots": rows.to_string(), "chain": json!({ "start": "08:00", "lessonMinutes": 45 }).to_string(), "id": "p1",
    }));
    let made: Value = serde_json::from_str(made.as_str().unwrap()).unwrap();
    for s in made["slots"].as_array().unwrap() {
        assert_eq!(s["updatedAt"], made["createdAt"], "every row carries the plan's stamp");
    }
    assert_eq!(made["slots"][1]["minutes"], 15);
    let set = act(&mut r, json!({ "op": "lesson", "planId": "p1", "lesson": json!({ "weekday": 0, "slotId": "s1", "subject": "Mathe" }).to_string(), "applyToSubject": false }));
    let sent: Value = serde_json::from_str(set.as_str().unwrap()).unwrap();
    // Lena's device takes the whole grid and the lesson.
    let mut lena = rig();
    assert!(lena.received(&sent, "jonas"));
    let got = lena.plan("p1");
    assert_eq!(got["slots"].as_array().unwrap().len(), 3);
    assert_eq!(got["lessons"][0]["slotId"], "s1");
}

/// 4379: a plan stored before the fix with unstamped rows heals on the next
/// own change — the rows take the plan's createdAt — and then reaches the members.
#[test]
fn unstamped_rows_heal_on_the_next_own_change() {
    let mut r = rig();
    let mut p = plan("p1", "jonas", NOW - 10 * MIN);
    p["slots"] = json!([
        { "id": "s1", "label": "", "from": "08:00", "to": "08:45", "kind": "lesson", "updatedAt": "" },
        { "id": "s2", "label": "", "from": "08:45", "to": "09:30", "kind": "lesson", "updatedAt": iso(NOW - 5 * MIN) },
    ]);
    r.put(&json!([p]).to_string());
    let set = act(&mut r, json!({ "op": "lesson", "planId": "p1", "lesson": json!({ "weekday": 1, "slotId": "s2", "subject": "Kunst" }).to_string(), "applyToSubject": false }));
    let sent: Value = serde_json::from_str(set.as_str().unwrap()).unwrap();
    assert_eq!(sent["slots"][0]["updatedAt"], iso(NOW - 10 * MIN));
    assert_eq!(sent["slots"][1]["updatedAt"], iso(NOW - 5 * MIN), "a stamped row keeps its stamp");
    assert_eq!(r.plan("p1")["slots"][0]["updatedAt"], iso(NOW - 10 * MIN), "stored healed");
    let mut lena = rig();
    assert!(lena.received(&sent, "jonas"));
    assert_eq!(lena.plan("p1")["slots"].as_array().unwrap().len(), 2);
}
