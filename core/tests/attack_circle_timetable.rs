//! Attacks on the Kreis timetables per group (card 11, `groupTimetable`,
//! 4003a). A plan comes from other members' devices: a member who removes a
//! plan that is not theirs, sends a NEW plan already removed in its
//! creator's name, moves a plan into another group by its id, freezes a
//! piece with a stamp far ahead, replays an older state, sends garbled rows,
//! lessons, days, picture or house link, over-long names, ids and lists, or
//! floods the store must change nothing that is not theirs — and nothing
//! must panic. The bounds (4003c): ids 128, texts 200, status note 500, times
//! 16, MIME 100 and an image type, rows 40, lessons 400, things to bring 30 ×
//! 100; a plan out of them is refused whole, a piece out of them dropped; a
//! new plan never pushes one of mine out of a full store, never takes this
//! device's clock as its creation; my own device cannot move a plan into
//! another group either; ticks and chosen weeks know only own members.
//!
//! The rig answers the core's questions strictly: two device ids are one
//! account only when they are equal (no proof anywhere), `Date.parse` reads
//! the ISO forms, `rid` hands out counted ids.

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
const DAY: &str = "2026-10-21";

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
    fn synced(&mut self, plan: &Value) -> bool {
        self.run(true, json!({ "op": "merge", "incoming": plan.to_string() })).unwrap()["ok"].as_bool().unwrap()
    }
    fn waits(&mut self, plan: &Value, sender: &str) -> bool {
        self.run(false, json!({ "q": "waits", "incoming": plan.to_string(), "sender": sender })).unwrap().as_bool().unwrap()
    }
    fn refused(&mut self, plan: &Value) -> bool {
        self.m.query(Card::Circle, json!({ "groupTimetable": { "q": "refused", "incoming": plan.to_string() } })).unwrap().as_bool().unwrap()
    }
    /// A question that asks nothing.
    fn ask_plain(&mut self, q: Value) -> Value {
        self.m.query(Card::Circle, json!({ "groupTimetable": q })).unwrap()
    }
    /// An action that asks nothing (this device's ticks and weeks).
    fn plain(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "groupTimetable": a }))
    }
}

fn plan(id: &str, by: &str, at: i64) -> Value {
    json!({
        "id": id, "groupId": "g1", "name": "Mia", "nameUpdatedAt": iso(at), "source": "own", "alternating": false,
        "settingsUpdatedAt": iso(at),
        "slots": [{ "id": "s1", "label": "", "from": "08:00", "to": "08:45", "updatedAt": iso(at) }],
        "lessons": [{ "id": "l1", "weekday": 0, "slotId": "s1", "subject": "Mathe", "updatedAt": iso(at) }],
        "createdBy": by, "createdAt": iso(at),
    })
}

#[test]
fn only_the_creator_removes_a_plan() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    // Ben removes Anna's plan — as himself, and naming himself its creator.
    let mut forged = plan("p1", "anna", NOW - 10 * MIN);
    forged["deleted"] = json!(true);
    forged["deletedAt"] = json!(iso(NOW));
    // A member the plan does not let change it (5017): not taken at all.
    assert!(!r.received(&forged, "ben"));
    assert_eq!(r.stored(), before);
    forged["createdBy"] = json!("ben");
    r.received(&forged, "ben");
    assert_eq!(r.stored(), before);
    assert_eq!(r.plan("p1")["createdBy"], "anna", "the creator is never rewritten");
    // Anna: removed.
    forged["createdBy"] = json!("anna");
    assert!(r.received(&forged, "anna"));
    assert_eq!(r.plan("p1")["deleted"], true);
}

#[test]
fn a_new_plan_arriving_removed_needs_its_creator() {
    let mut r = rig();
    let mut gone = plan("p1", "anna", NOW - MIN);
    gone["deleted"] = json!(true);
    gone["deletedAt"] = json!(iso(NOW - MIN));
    assert!(!r.received(&gone, "ben"));
    assert_eq!(r.stored(), None);
    // The receipt: not refused — it waits for the creator's plan.
    assert!(r.waits(&gone, "ben"));
    assert!(!r.refused(&gone));
    // Not removed, a member the plan lets change it may bring it (5017).
    let mut open = plan("p2", "anna", NOW - MIN);
    open["editMode"] = json!("all");
    open["editUpdatedAt"] = json!(iso(NOW - MIN));
    assert!(r.received(&open, "ben"));
    // The creator's removal places.
    assert!(r.received(&gone, "anna"));
    assert_eq!(r.plan("p1")["deleted"], true);
}

#[test]
fn no_plan_changes_its_group_by_its_id() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    let mut moved = plan("p1", "anna", NOW - MIN);
    moved["groupId"] = json!("g2");
    moved["name"] = json!("Fremd");
    assert!(r.refused(&moved));
    assert!(!r.received(&moved, "anna"));
    assert_eq!(r.stored(), before);
    // From my own device neither (4003c): refused, not taken-while-ignored.
    assert!(!r.synced(&moved));
    assert_eq!(r.stored(), before);
}

#[test]
fn a_stamp_far_ahead_freezes_nothing() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let mut ahead = plan("p1", "anna", NOW - 10 * MIN);
    ahead["name"] = json!("Zukunft");
    ahead["nameUpdatedAt"] = json!(iso(NOW + 5 * MIN + 1));
    ahead["lessons"][0]["subject"] = json!("Zukunft");
    ahead["lessons"][0]["updatedAt"] = json!(iso(NOW + 365 * 24 * 60 * MIN));
    ahead["slots"][0]["updatedAt"] = json!("9999-12-31T23:59:59.999Z");
    r.received(&ahead, "ben");
    let p = r.plan("p1");
    assert_eq!(p["name"], "Mia");
    assert_eq!(p["lessons"][0]["subject"], "Mathe");
    // A frozen stamp already stored (from before 2950) counts as the oldest.
    let mut stored = r.list();
    stored[0]["nameUpdatedAt"] = json!("9999-12-31T23:59:59.999Z");
    stored[0]["lessons"][0]["updatedAt"] = json!("z");
    r.put(&Value::Array(stored).to_string());
    let mut real = plan("p1", "anna", NOW - MIN);
    real["name"] = json!("Neu");
    real["lessons"][0]["subject"] = json!("Deutsch");
    assert!(r.received(&real, "anna"));
    let p = r.plan("p1");
    assert_eq!(p["name"], "Neu");
    assert_eq!(p["lessons"][0]["subject"], "Deutsch");
}

#[test]
fn an_older_replay_changes_nothing() {
    let mut r = rig();
    let mut newer = plan("p1", "anna", NOW - MIN);
    newer["image"] = json!({ "attachmentId": "a1", "mime": "image/png", "name": "Bild" });
    newer["imageUpdatedAt"] = json!(iso(NOW - MIN));
    newer["days"] = json!([{ "weekday": 1, "endTime": "13:15", "updatedAt": iso(NOW - MIN) }]);
    newer["spaceLink"] = json!({ "spaceId": "h1", "spaceName": "Haus", "withDetails": true, "updatedAt": iso(NOW - MIN) });
    assert!(r.received(&newer, "anna"));
    let before = r.stored();
    let mut old = plan("p1", "anna", NOW - 30 * MIN);
    old["name"] = json!("Alt");
    old["lessons"][0]["subject"] = json!("Alt");
    old["imageUpdatedAt"] = json!(iso(NOW - 30 * MIN)); // an old „picture taken away"
    old["days"] = json!([{ "weekday": 1, "endTime": "09:00", "updatedAt": iso(NOW - 30 * MIN) }]);
    old["spaceLink"] = json!({ "spaceId": "h0", "spaceName": "Alt", "withDetails": false, "updatedAt": iso(NOW - 30 * MIN) });
    old["deleted"] = json!(true);
    old["deletedAt"] = json!("z");
    assert!(r.received(&old, "anna"));
    assert_eq!(r.stored(), before);
    // The same state again changes nothing either.
    assert!(r.received(&newer, "anna"));
    assert_eq!(r.stored(), before);
}

#[test]
fn garbled_pieces_are_sanitised() {
    let mut r = rig();
    let mut bad = plan("p1", "anna", NOW - MIN);
    bad["slots"] = json!([null, 5, "x", { "id": 1 }, { "id": "s", "label": "", "from": "", "to": "", "updatedAt": "z" }, { "id": "ok", "label": "", "from": "a", "to": "b", "updatedAt": iso(NOW - MIN), "isBreak": "yes", "src": "evil", "removed": 1, "x": "drop me" }]);
    bad["lessons"] = json!([null, { "id": "w9", "weekday": 9, "slotId": "s", "subject": "M", "updatedAt": iso(NOW - MIN) }, { "id": "ok", "weekday": 1, "slotId": "s", "subject": "M", "updatedAt": iso(NOW - MIN), "week": "C", "room": 5, "bring": [1, "a", null], "status": "evil", "evil": true }]);
    bad["days"] = json!([null, { "weekday": -1, "updatedAt": iso(NOW - MIN) }, { "weekday": 2, "updatedAt": iso(NOW - MIN), "bring": "x", "endTime": 5 }, { "weekday": 2, "updatedAt": iso(NOW - MIN), "endTime": "zweiter" }]);
    bad["image"] = json!({ "attachmentId": "a", "mime": 5, "name": "  " });
    bad["imageUpdatedAt"] = json!(iso(NOW - MIN));
    bad["spaceLink"] = json!({ "spaceId": "h", "spaceName": 7, "withDetails": "yes", "updatedAt": iso(NOW - MIN) });
    bad["source"] = json!("evil");
    bad["alternating"] = json!("yes");
    bad["evil"] = json!({ "nested": true });
    assert!(r.received(&bad, "anna"));
    let p = r.plan("p1");
    assert_eq!(p["slots"], json!([{ "id": "ok", "label": "", "from": "a", "to": "b", "updatedAt": iso(NOW - MIN) }]));
    assert_eq!(p["lessons"], json!([{ "id": "ok", "weekday": 1, "slotId": "s", "subject": "M", "bring": ["a"], "updatedAt": iso(NOW - MIN) }]));
    assert_eq!(p["days"], json!([{ "weekday": 2, "updatedAt": iso(NOW - MIN) }]));
    assert_eq!(p["image"], json!({ "attachmentId": "a", "mime": "image/jpeg", "name": "—" }));
    assert_eq!(p["spaceLink"], json!({ "spaceId": "h", "spaceName": "—", "withDetails": false, "updatedAt": iso(NOW - MIN) }));
    assert_eq!(p["source"], "own");
    assert_eq!(p["alternating"], false);
    assert!(p.get("evil").is_none(), "unknown members do not travel in");
}

#[test]
fn a_plan_out_of_the_bounds_is_refused_whole() {
    let mut r = rig();
    let at = NOW - MIN;
    // At the bound: taken.
    let mut ok = plan(&"i".repeat(128), &"c".repeat(128), at);
    ok["groupId"] = json!("g".repeat(128));
    ok["slots"] = json!((0..40).map(|i| json!({ "id": format!("s{i}"), "label": "", "from": "08:00", "to": "08:45", "updatedAt": iso(at) })).collect::<Vec<_>>());
    ok["lessons"] = json!((0..400).map(|i| json!({ "id": format!("l{i}"), "weekday": 0, "slotId": "s1", "subject": "M", "updatedAt": iso(at) })).collect::<Vec<_>>());
    assert!(!r.refused(&ok));
    // From its creator: only the creator may change a plan without `editMode` (5017).
    assert!(r.received(&ok, &"c".repeat(128)));
    let before = r.stored();
    // One unit or one piece more: refused whole, the same every time, from any way in.
    let mut over = Vec::new();
    for (k, v) in [("id", json!("i".repeat(129))), ("groupId", json!("g".repeat(129))), ("createdBy", json!("c".repeat(129)))] {
        let mut p = plan("p1", "anna", at);
        p[k] = v;
        over.push(p);
    }
    let mut p = plan("p2", "anna", at);
    p["slots"] = json!((0..41).map(|i| json!({ "id": format!("s{i}"), "label": "", "from": "a", "to": "b", "updatedAt": iso(at) })).collect::<Vec<_>>());
    over.push(p);
    let mut p = plan("p3", "anna", at);
    p["lessons"] = json!((0..401).map(|i| json!({ "id": format!("l{i}") })).collect::<Vec<_>>());
    over.push(p);
    // Removal marks do not count against the live caps: a plan used for
    // years travels; past four times the cap (marks included) it is refused.
    let row = |i: usize, removed: bool| json!({ "id": format!("m{i}"), "label": "", "from": "08:00", "to": "08:45", "updatedAt": iso(at), "removed": removed });
    let mut worn = plan("worn", "anna", at);
    worn["slots"] = json!((0..160).map(|i| row(i, i >= 40)).collect::<Vec<_>>());
    assert!(!r.refused(&worn));
    assert!(r.received(&worn, "anna"));
    let before = r.stored();
    let mut flood = plan("flood", "anna", at);
    flood["slots"] = json!((0..161).map(|i| row(i, i >= 1)).collect::<Vec<_>>());
    over.push(flood);
    // A known plan grown past a cap is refused too: the stored one stays.
    let mut grown = ok.clone();
    grown["lessons"].as_array_mut().unwrap().push(json!({ "id": "l400", "weekday": 1, "slotId": "s1", "subject": "M", "updatedAt": iso(NOW) }));
    over.push(grown);
    for p in &over {
        assert!(r.refused(p));
        assert!(!r.received(p, "anna"));
        assert!(!r.synced(p));
        assert_eq!(r.stored(), before);
    }
}

#[test]
fn over_long_pieces_are_dropped_and_names_cut() {
    let mut r = rig();
    let at = iso(NOW - MIN);
    let mut p = plan("p1", "anna", NOW - MIN);
    p["name"] = json!("N".repeat(500));
    p["slots"] = json!([
        { "id": "S".repeat(128), "label": "L".repeat(200), "from": "0".repeat(16), "to": "1", "updatedAt": at },
        { "id": "S".repeat(129), "label": "", "from": "a", "to": "b", "updatedAt": at },
        { "id": "lab", "label": "L".repeat(201), "from": "a", "to": "b", "updatedAt": at },
        { "id": "fr", "label": "", "from": "0".repeat(17), "to": "b", "updatedAt": at },
        { "id": "to", "label": "", "from": "a", "to": "\u{1F600}".repeat(9), "updatedAt": at },
    ]);
    let l = |id: &str, k: &str, v: Value| {
        let mut x = json!({ "id": id, "weekday": 0, "slotId": "s1", "subject": "M", "updatedAt": at });
        x[k] = v;
        x
    };
    p["lessons"] = json!([
        l("ok", "statusNote", json!("N".repeat(500))),
        l(&"I".repeat(129), "x", json!(1)),
        l("sl", "slotId", json!("S".repeat(129))),
        l("su", "subject", json!("U".repeat(201))),
        l("ro", "room", json!("R".repeat(201))),
        l("te", "teacher", json!("T".repeat(201))),
        l("st", "substituteTeacher", json!("T".repeat(201))),
        l("sr", "substituteRoom", json!("R".repeat(201))),
        l("no", "statusNote", json!("N".repeat(501))),
        l("br", "bring", json!((0..40).map(|i| if i == 0 { "x".repeat(101) } else { format!("b{i}") }).collect::<Vec<_>>())),
    ]);
    p["days"] = json!([
        { "weekday": 0, "endTime": "0".repeat(17), "updatedAt": at },
        { "weekday": 0, "endTime": "13:00", "bring": (0..31).map(|i| format!("d{i}")).collect::<Vec<_>>(), "updatedAt": at },
        { "weekday": 1, "endTime": "0".repeat(16), "bring": ["y".repeat(101), "y".repeat(100)], "updatedAt": at },
    ]);
    p["image"] = json!({ "attachmentId": "a", "mime": "text/html", "name": format!("  {}  ", "B".repeat(250)) });
    p["imageUpdatedAt"] = json!(at);
    p["spaceLink"] = json!({ "spaceId": "h1", "spaceName": "H".repeat(250), "withDetails": true, "updatedAt": at });
    assert!(r.received(&p, "anna"));
    let got = r.plan("p1");
    assert_eq!(got["name"].as_str().unwrap().len(), 200);
    let ids = |k: &str| got[k].as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(ids("slots"), vec!["S".repeat(128)]);
    assert_eq!(ids("lessons"), vec!["ok".to_string(), "br".into()]);
    let bring = got["lessons"][1]["bring"].as_array().unwrap();
    assert_eq!(bring.len(), 30);
    assert_eq!(bring[0], "b1");
    assert_eq!(got["days"], json!([
        { "weekday": 0, "endTime": "13:00", "bring": (0..30).map(|i| format!("d{i}")).collect::<Vec<_>>(), "updatedAt": at },
        { "weekday": 1, "endTime": "0".repeat(16), "bring": ["y".repeat(100)], "updatedAt": at },
    ]));
    assert_eq!(got["image"], json!({ "attachmentId": "a", "mime": "image/jpeg", "name": "B".repeat(200) }));
    assert_eq!(got["spaceLink"]["spaceName"].as_str().unwrap().len(), 200);
    // An over-long attachment or house id: no picture, no link; a MIME type
    // at its bound stands, one past it falls back.
    let mut q = plan("p2", "anna", NOW - MIN);
    q["image"] = json!({ "attachmentId": "A".repeat(129), "mime": "image/png", "name": "x" });
    q["imageUpdatedAt"] = json!(at);
    q["spaceLink"] = json!({ "spaceId": "H".repeat(129), "spaceName": "x", "updatedAt": at });
    assert!(r.received(&q, "anna"));
    assert!(r.plan("p2").get("image").is_none());
    assert!(r.plan("p2").get("spaceLink").is_none());
    for (mime, kept) in [(format!("image/{}", "p".repeat(94)), true), (format!("image/{}", "p".repeat(95)), false), ("IMAGE/PNG".into(), false), ("image/".into(), true)] {
        let mut q = plan("p3", "anna", NOW - MIN);
        q["image"] = json!({ "attachmentId": "a", "mime": mime, "name": " Bild " });
        q["imageUpdatedAt"] = json!(iso(NOW));
        r.put("[]");
        assert!(r.received(&q, "anna"));
        let img = &r.plan("p3")["image"];
        assert_eq!(img["mime"] == json!(mime), kept, "{mime}");
        assert_eq!(img["name"], "Bild");
    }
}

#[test]
fn a_flood_never_pushes_out_my_plans() {
    let mut r = rig();
    // My own plan first.
    let made = r.run(true, json!({ "op": "create", "groupId": "g1", "name": "Mein", "deviceId": "\"me\"", "alternating": false, "slots": "[]", "id": "tt-mine" })).unwrap();
    assert!(made.is_string());
    // A member floods 100 new plans: 59 are taken, then the store is full.
    let mut taken = 0;
    for i in 0..100 {
        let p = plan(&format!("f{i}"), "ben", NOW - MIN);
        let full = r.ask_plain(json!({ "q": "full", "incoming": p.to_string() }));
        let got = r.received(&p, "ben");
        assert_eq!(full, json!(!got), "the receipt names the full store exactly when the plan is not taken");
        taken += usize::from(got);
    }
    assert_eq!(taken, 59);
    let list = r.list();
    assert_eq!(list.len(), 60);
    assert!(list.iter().any(|p| p["id"] == "tt-mine"), "my plan stays");
    // From my own device neither.
    assert!(!r.synced(&plan("own-new", "me", NOW - MIN)));
    // A known plan still merges.
    let mut known = plan("f0", "ben", NOW);
    known["name"] = json!("Neu");
    assert!(r.ask_plain(json!({ "q": "full", "incoming": known.to_string() })) == json!(false));
    assert!(r.received(&known, "ben"));
    assert_eq!(r.plan("f0")["name"], "Neu");
    // Removal marks do not count: once the creator removes one, a new plan places.
    let mut gone = plan("f1", "ben", NOW - MIN);
    gone["deleted"] = json!(true);
    gone["deletedAt"] = json!(iso(NOW));
    assert!(r.received(&gone, "ben"));
    assert!(r.received(&plan("f99", "ben", NOW - MIN), "ben"));
    assert!(r.list().iter().any(|p| p["id"] == "tt-mine"));
    // An own plan above the cap is refused, nothing is pushed out by it.
    let before = r.stored();
    let refused = r.run(true, json!({ "op": "create", "groupId": "g1", "name": "Zu viel", "deviceId": "\"me\"", "alternating": false, "slots": "[]", "id": "tt-over" })).unwrap();
    assert_eq!(refused, Value::Null);
    assert_eq!(r.stored(), before);
}

#[test]
fn a_new_plan_never_takes_this_devices_clock() {
    let mut r = rig();
    let mut p = plan("p1", "anna", NOW - 10 * MIN);
    p["createdAt"] = json!("kaputt");
    p["nameUpdatedAt"] = json!(iso(NOW - 3 * MIN));
    p["settingsUpdatedAt"] = json!(iso(NOW - 7 * MIN));
    assert!(r.received(&p, "anna"));
    assert_eq!(r.plan("p1")["createdAt"], json!(iso(NOW - 7 * MIN)), "the earliest acceptable stamp");
    let mut p = plan("p2", "anna", NOW - 10 * MIN);
    p.as_object_mut().unwrap().remove("createdAt");
    p["nameUpdatedAt"] = json!(iso(NOW + 60 * MIN));
    p["settingsUpdatedAt"] = json!(iso(NOW - 2 * MIN));
    assert!(r.received(&p, "anna"));
    assert_eq!(r.plan("p2")["createdAt"], json!(iso(NOW - 2 * MIN)));
    // No acceptable stamp at all: not taken (not refused — a stamp ahead may become acceptable).
    let before = r.stored();
    for (c, n, s) in [(json!(5), json!("z"), json!("")), (json!(iso(NOW + 60 * MIN)), json!(iso(NOW + 60 * MIN)), Value::Null)] {
        let mut p = plan("p3", "anna", NOW);
        p["createdAt"] = c;
        p["nameUpdatedAt"] = n;
        p["settingsUpdatedAt"] = s;
        assert!(!r.received(&p, "anna"));
        assert!(!r.synced(&p));
        assert!(!r.refused(&p));
        assert_eq!(r.stored(), before);
    }
    // A known plan keeps its own createdAt whatever arrives.
    let mut p = plan("p1", "anna", NOW - MIN);
    p["createdAt"] = json!(iso(NOW - 99 * MIN));
    p["name"] = json!("Neu");
    assert!(r.received(&p, "anna"));
    assert_eq!(r.plan("p1")["createdAt"], json!(iso(NOW - 7 * MIN)));
    assert_eq!(r.plan("p1")["name"], "Neu");
}

#[test]
fn my_own_device_cannot_move_a_plan_either() {
    let mut r = rig();
    assert!(r.synced(&plan("p1", "me", NOW - 10 * MIN)));
    let before = r.stored();
    let mut moved = plan("p1", "me", NOW - MIN);
    moved["groupId"] = json!("g2");
    moved["name"] = json!("Fremd");
    assert!(!r.synced(&moved), "false, not true-while-ignored");
    assert_eq!(r.stored(), before);
}

#[test]
fn stored_lists_that_are_no_arrays_read_as_empty() {
    let mut r = rig();
    for (slots, lessons, days) in [("\"abc\"", "5", "\"de\""), ("{}", "null", "true"), ("\"\u{1F600}\u{1F600}\"", "\"xy\"", "{\"0\":1}")] {
        r.put(&format!("[{{\"id\":\"s\",\"groupId\":\"g1\",\"slots\":{slots},\"lessons\":{lessons},\"days\":{days},\"createdBy\":\"anna\",\"createdAt\":\"{}\"}}]", iso(NOW - 99 * MIN)));
        let mut p = plan("s", "anna", NOW - MIN);
        p["days"] = json!([{ "weekday": 2, "updatedAt": iso(NOW - MIN) }]);
        assert!(r.received(&p, "anna"));
        let got = r.plan("s");
        // Only what arrived — no character of the stored strings became a row.
        assert_eq!(got["slots"], p["slots"]);
        assert_eq!(got["lessons"], p["lessons"]);
        assert_eq!(got["days"], p["days"]);
    }
}

#[test]
fn the_own_writers_cut_texts_and_refuse_past_the_caps() {
    let mut r = rig();
    let made = r.run(true, json!({ "op": "create", "groupId": "g1", "name": format!("  {}  ", "N".repeat(300)), "deviceId": "\"me\"", "alternating": false, "slots": "[]", "id": "p" })).unwrap();
    let made: Value = serde_json::from_str(made.as_str().unwrap()).unwrap();
    assert_eq!(made["name"].as_str().unwrap(), "N".repeat(200));
    let act = |r: &mut Rig, a: Value| r.run(true, a).unwrap();
    act(&mut r, json!({ "op": "rename", "planId": "p", "name": "M".repeat(300) }));
    assert_eq!(r.plan("p")["name"].as_str().unwrap().len(), 200);
    // A lesson: subject, room, teacher cut; things to bring 30 × 100.
    let lesson = json!({ "weekday": 0, "slotId": "s1", "subject": format!(" {} ", "U".repeat(300)), "room": "R".repeat(300), "teacher": "T".repeat(300), "bring": (0..40).map(|i| if i == 0 { "x".repeat(300) } else { format!("b{i}") }).collect::<Vec<_>>() });
    act(&mut r, json!({ "op": "lesson", "planId": "p", "lesson": lesson.to_string(), "applyToSubject": false }));
    let l = &r.plan("p")["lessons"][0];
    assert_eq!(l["subject"].as_str().unwrap(), "U".repeat(200));
    assert_eq!(l["room"].as_str().unwrap().len(), 200);
    assert_eq!(l["teacher"].as_str().unwrap().len(), 200);
    assert_eq!(l["bring"].as_array().unwrap().len(), 30);
    assert_eq!(l["bring"][0].as_str().unwrap(), "x".repeat(100));
    // A weekday: end time 16, bring bounded.
    act(&mut r, json!({ "op": "day", "planId": "p", "weekday": "1", "patch": json!({ "endTime": "1".repeat(30), "bring": ["y".repeat(150)] }).to_string() }));
    let d = &r.plan("p")["days"][0];
    assert_eq!(d["endTime"].as_str().unwrap().len(), 16);
    assert_eq!(d["bring"][0].as_str().unwrap().len(), 100);
    // The picture: an image type, the name trimmed and cut.
    act(&mut r, json!({ "op": "image", "planId": "p", "image": json!({ "attachmentId": "a", "mime": "application/pdf", "name": format!("  {}  ", "B".repeat(300)) }).to_string() }));
    assert_eq!(r.plan("p")["image"], json!({ "attachmentId": "a", "mime": "image/jpeg", "name": "B".repeat(200) }));
    // The grid: label and times cut; past 40 live rows refused, marks do not count.
    let row = |id: String| json!({ "id": id, "label": "L".repeat(300), "from": "0".repeat(30), "to": "1".repeat(30) });
    act(&mut r, json!({ "op": "slots", "planId": "p", "slots": json!([row("c1".into())]).to_string() }));
    let s = &r.plan("p")["slots"][0];
    assert_eq!((s["label"].as_str().unwrap().len(), s["from"].as_str().unwrap().len(), s["to"].as_str().unwrap().len()), (200, 16, 16));
    let before = r.stored();
    let rows: Vec<Value> = (0..41).map(|i| row(format!("r{i}"))).collect();
    assert_eq!(act(&mut r, json!({ "op": "slots", "planId": "p", "slots": Value::Array(rows).to_string() })), Value::Null, "41 live rows");
    assert_eq!(r.stored(), before);
    let rows: Vec<Value> = (0..40).map(|i| row(format!("r{i}"))).collect();
    assert!(act(&mut r, json!({ "op": "slots", "planId": "p", "slots": Value::Array(rows).to_string() })).is_string(), "c1 is marked, 40 live");
    // Lessons: at 400 a change is set, a new one is refused before its id is drawn.
    let mut all = r.list();
    all[0]["lessons"] = json!((0..400).map(|i| json!({ "id": format!("v{i}"), "weekday": i % 5, "slotId": format!("x{i}"), "subject": "M", "updatedAt": iso(NOW - MIN) })).collect::<Vec<_>>());
    r.put(&Value::Array(all).to_string());
    let ids = r.ids;
    let changed = act(&mut r, json!({ "op": "lesson", "planId": "p", "lesson": json!({ "weekday": 0, "slotId": "x0", "subject": "Neu" }).to_string(), "applyToSubject": false }));
    assert!(changed.is_string());
    let before = r.stored();
    let new = act(&mut r, json!({ "op": "lesson", "planId": "p", "lesson": json!({ "weekday": 0, "slotId": "neu", "subject": "zu viel" }).to_string(), "applyToSubject": false }));
    assert_eq!(new, Value::Null);
    assert_eq!(r.ids, ids, "no id drawn");
    assert_eq!(r.stored(), before);
}

#[test]
fn a_copy_from_a_house_keeps_its_times_and_its_bounds() {
    let mut r = rig();
    assert!(r.synced(&{
        let mut p = plan("p", "me", NOW - MIN);
        p["slots"] = json!([]);
        p["lessons"] = json!([]);
        p
    }));
    let space = |r: &mut Rig, space: &str, lessons: Value| r.run(true, json!({ "op": "space", "planId": "p", "link": json!({ "spaceId": space, "spaceName": format!(" {} ", "S".repeat(300)), "withDetails": true }).to_string(), "lessons": lessons.to_string() })).unwrap();
    let got = space(&mut r, "h1", json!([
        { "id": "k1", "subject": "Kunst", "weekday": 3, "startTime": "10-00", "endTime": "10:45" },
        { "id": "k2", "subject": "Mathe", "weekday": 1, "startTime": "08:00", "endTime": "08:45", "statusNote": "N".repeat(600), "room": "R".repeat(300) },
        { "id": "k3", "subject": "Lang", "weekday": 2, "startTime": "0".repeat(17), "endTime": "08:45" },
        { "id": "K".repeat(122), "subject": "Id", "weekday": 2, "startTime": "08:00", "endTime": "08:45" },
    ]));
    assert!(got.is_string());
    let p = r.plan("p");
    // A time with a "-" keeps its row whole; a normal row keeps its id.
    let slots: Vec<(String, String, String)> = p["slots"].as_array().unwrap().iter().map(|s| (s["id"].as_str().unwrap().into(), s["from"].as_str().unwrap().into(), s["to"].as_str().unwrap().into())).collect();
    assert_eq!(slots, vec![("tts-h1-08:00-08:45".into(), "08:00".into(), "08:45".into()), ("tts-h1-10-00-10:45".into(), "10-00".into(), "10:45".into())]);
    let lessons = p["lessons"].as_array().unwrap();
    assert_eq!(lessons.len(), 2, "over-long times and derived ids are left out");
    assert_eq!(lessons[1]["statusNote"].as_str().unwrap().len(), 500);
    assert_eq!(lessons[1]["room"].as_str().unwrap().len(), 200);
    assert_eq!(p["spaceLink"]["spaceName"].as_str().unwrap().len(), 200);
    // Every id it made passes a reader.
    assert!(!r.refused(&p));
    // Past the caps, or from an over-long house id: not stored.
    let before = r.stored();
    let many = |n: usize, spans: bool| Value::Array((0..n).map(|i| json!({ "id": format!("y{i}"), "subject": "Y", "weekday": 1, "startTime": if spans { format!("{i:02}:{i:02}") } else { "08:00".into() }, "endTime": "23:59" })).collect());
    // The live rows count, not the old house rows the copy marks removed.
    assert_eq!(space(&mut r, "h1", many(41, true)), Value::Null, "41 live rows");
    assert_eq!(space(&mut r, "h1", many(401, false)), Value::Null, "401 live lessons");
    assert_eq!(space(&mut r, "h".repeat(129).as_str(), many(1, false)), Value::Null);
    assert_eq!(r.stored(), before);
    assert!(space(&mut r, "h1", many(400, false)).is_string(), "400 live + 2 marks");
}

#[test]
fn ticks_and_weeks_know_only_their_own_members() {
    let mut r = rig();
    for id in ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"] {
        assert_eq!(r.plain(json!({ "op": "packed", "planId": id, "day": DAY })).unwrap(), json!("[]"), "{id}");
        assert_eq!(r.ask_plain(json!({ "q": "week", "planId": id })), json!("A"));
        assert_eq!(r.plain(json!({ "op": "setPacked", "planId": id, "item": "a", "packed": true, "day": DAY })).unwrap(), json!("[\"a\"]"));
        assert_eq!(r.plain(json!({ "op": "packed", "planId": id, "day": DAY })).unwrap(), json!("[\"a\"]"));
        assert_eq!(r.plain(json!({ "op": "setWeek", "planId": id, "week": "B" })).unwrap(), json!(true));
        assert_eq!(r.ask_plain(json!({ "q": "week", "planId": id })), json!("B"));
    }
    // Each stands as an own member, and goes with its plan.
    r.put(&json!([plan("__proto__", "me", NOW - MIN), plan("constructor", "me", NOW - MIN)]).to_string());
    r.run(true, json!({ "op": "removeGroup", "groupId": "g1", "day": DAY })).unwrap();
    for id in ["constructor", "__proto__"] {
        assert_eq!(r.plain(json!({ "op": "packed", "planId": id, "day": DAY })).unwrap(), json!("[]"));
        assert_eq!(r.ask_plain(json!({ "q": "week", "planId": id })), json!("A"));
    }
    assert_eq!(r.plain(json!({ "op": "packed", "planId": "toString", "day": DAY })).unwrap(), json!("[\"a\"]"));
    // Taking a tick away never throws.
    assert_eq!(r.plain(json!({ "op": "setPacked", "planId": "isPrototypeOf", "item": "a", "packed": false, "day": DAY })).unwrap(), json!("[]"));
}

#[test]
fn a_new_lesson_asks_one_id_and_only_then() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "me", NOW - MIN), "me"));
    let set = |r: &mut Rig, lesson: Value| r.run(true, json!({ "op": "lesson", "planId": "p1", "lesson": lesson.to_string(), "applyToSubject": false })).unwrap();
    // A changed cell: no id drawn.
    set(&mut r, json!({ "weekday": 0, "slotId": "s1", "subject": "Deutsch" }));
    assert_eq!(r.ids, 0);
    // A new cell: one.
    set(&mut r, json!({ "weekday": 1, "slotId": "s1", "subject": "Sport" }));
    assert_eq!(r.ids, 1);
    // An unknown id, an empty subject, an unknown plan: none.
    set(&mut r, json!({ "id": "nope", "weekday": 2, "slotId": "s1", "subject": "X" }));
    set(&mut r, json!({ "weekday": 2, "slotId": "s1", "subject": "  " }));
    let none = r.run(true, json!({ "op": "lesson", "planId": "nope", "lesson": json!({ "weekday": 2, "slotId": "s1", "subject": "X" }).to_string(), "applyToSubject": false })).unwrap();
    assert_eq!(none, Value::Null);
    assert_eq!(r.ids, 1);
    let lessons = r.plan("p1")["lessons"].as_array().unwrap().clone();
    assert_eq!(lessons.len(), 2);
    assert_eq!(lessons[1]["id"], "tl-0000000000000001");
}

#[test]
fn a_member_can_never_touch_a_copied_lesson_or_my_ticks() {
    let mut r = rig();
    let mut p = plan("p1", "me", NOW - MIN);
    p["lessons"] = json!([{ "id": "ttx-h-e1", "weekday": 0, "slotId": "s1", "subject": "Haus", "src": "space", "updatedAt": iso(NOW - MIN) }]);
    assert!(r.received(&p, "me"));
    let before = r.stored();
    r.run(true, json!({ "op": "removeLesson", "planId": "p1", "lessonId": "ttx-h-e1" })).unwrap();
    assert_eq!(r.plan("p1")["lessons"], serde_json::from_str::<Vec<Value>>(&before.clone().unwrap()).unwrap()[0]["lessons"]);
    // The ticks never travel: a received plan leaves them as they are.
    let ticked = r.plain(json!({ "op": "setPacked", "planId": "p1", "item": "Schwimmzeug", "packed": true, "day": DAY })).unwrap();
    assert_eq!(ticked, json!("[\"Schwimmzeug\"]"));
    let mut again = plan("p1", "me", NOW);
    again["packed"] = json!({ "p1": [] });
    r.received(&again, "ben");
    let still = r.plain(json!({ "op": "packed", "planId": "p1", "day": DAY })).unwrap();
    assert_eq!(still, json!("[\"Schwimmzeug\"]"));
    // Another day: gone.
    let tomorrow = r.plain(json!({ "op": "packed", "planId": "p1", "day": "2026-10-22" })).unwrap();
    assert_eq!(tomorrow, json!("[]"));
}

/// 5017: a member the plan does not let change it changes nothing — not
/// with a plan of its own creator's, not by naming itself an editor; only
/// the creator's account sets who may change it.
#[test]
fn only_who_may_change_a_plan_changes_it() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    let mut emma = plan("p1", "anna", NOW - 10 * MIN);
    emma["name"] = json!("Emma");
    emma["nameUpdatedAt"] = json!(iso(NOW - MIN));
    emma["lessons"][0]["subject"] = json!("Kunst");
    emma["lessons"][0]["updatedAt"] = json!(iso(NOW - MIN));
    assert!(!r.received(&emma, "ben"), "a plan from before 5017 is only its creator's");
    assert_eq!(r.stored(), before);
    let refused = |r: &mut Rig, p: &Value, sender: &str| r.run(false, json!({ "q": "refused", "incoming": p.to_string(), "sender": sender })).unwrap().as_bool().unwrap();
    assert!(refused(&mut r, &emma, "ben"));
    assert!(!refused(&mut r, &emma, "anna"));
    // Ben grants himself: not taken — but not refused either (a grant may be on its way).
    let mut grant = emma.clone();
    grant["editMode"] = json!("chosen");
    grant["editors"] = json!(["ben"]);
    grant["editUpdatedAt"] = json!(iso(NOW - MIN));
    assert!(!r.received(&grant, "ben"));
    assert_eq!(r.stored(), before);
    assert!(!refused(&mut r, &grant, "ben"));
    // Anna chooses Ben: now his change is taken, Carl's still not.
    let mut chosen = plan("p1", "anna", NOW - 10 * MIN);
    chosen["editMode"] = json!("chosen");
    chosen["editors"] = json!(["ben", 5, "", "ben"]);
    chosen["editUpdatedAt"] = json!(iso(NOW - 2 * MIN));
    assert!(r.received(&chosen, "anna"));
    assert_eq!(r.plan("p1")["editors"], json!(["ben"]));
    assert!(r.received(&emma, "ben"));
    assert_eq!(r.plan("p1")["name"], "Emma");
    let mut carl = emma.clone();
    carl["name"] = json!("Carl");
    carl["nameUpdatedAt"] = json!(iso(NOW));
    assert!(!r.received(&carl, "carl"));
    assert!(refused(&mut r, &carl, "carl"));
    // Ben never changes who may change it.
    let mut all = emma.clone();
    all["editMode"] = json!("all");
    all["editUpdatedAt"] = json!(iso(NOW));
    assert!(r.received(&all, "ben"));
    assert_eq!(r.plan("p1")["editMode"], "chosen");
    // Anna opens it to all: Carl's change is taken.
    assert!(r.received(&all, "anna"));
    assert_eq!(r.plan("p1")["editMode"], "all");
    assert!(r.plan("p1").get("editors").is_none());
    assert!(r.received(&carl, "carl"));
    assert_eq!(r.plan("p1")["name"], "Carl");
    // A new plan from a member it does not let change it is refused.
    assert!(!r.received(&plan("p9", "anna", NOW - MIN), "ben"));
    assert!(refused(&mut r, &plan("p9", "anna", NOW - MIN), "ben"));
}

#[test]
fn the_own_writer_sets_who_may_change() {
    let mut r = rig();
    assert!(r.received(&plan("p1", "me", NOW - MIN), "me"));
    let set = |r: &mut Rig, mode: &str, editors: Value| r.run(true, json!({ "op": "editors", "planId": "p1", "mode": mode, "editors": editors.to_string() })).unwrap();
    assert_ne!(set(&mut r, "chosen", json!(["ben", "ben", "", 7])), Value::Null);
    let p = r.plan("p1");
    assert_eq!(p["editMode"], "chosen");
    assert_eq!(p["editors"], json!(["ben"]));
    assert_eq!(p["editUpdatedAt"], json!(iso(NOW)));
    assert_eq!(set(&mut r, "evil", json!([])), Value::Null);
    assert_eq!(r.plan("p1")["editMode"], "chosen");
    assert_ne!(set(&mut r, "creator", json!(["ben"])), Value::Null);
    assert!(r.plan("p1").get("editors").is_none());
}

#[test]
fn garbage_never_panics() {
    let mut r = rig();
    let shapes = [
        "null", "5", "\"x\"", "[]", "{}", "[null]", "{\"id\":[],\"groupId\":{}}", "{\"id\":\"a\",\"groupId\":\"g\",\"slots\":{},\"lessons\":5,\"days\":\"x\",\"image\":[],\"spaceLink\":true}",
        "{\"id\":\"a\",\"groupId\":\"g\",\"lessons\":[{\"id\":\"l\",\"weekday\":1e308,\"slotId\":\"s\",\"subject\":\"\",\"updatedAt\":\"2026-10-21T11:00:00.000Z\"}]}",
    ];
    let stores = ["[]", "[null]", "[5,\"x\",{}]", "[{\"id\":\"a\",\"groupId\":\"g\"}]", "[{\"id\":\"a\",\"groupId\":\"g\",\"slots\":\"ab\",\"lessons\":{},\"days\":7}]", "kaputt"];
    for stored in stores {
        for shape in shapes {
            r.put(stored);
            let _ = r.run(true, json!({ "op": "merge", "incoming": shape, "sender": "anna" }));
            r.put(stored);
            let _ = r.run(true, json!({ "op": "merge", "incoming": shape }));
            let _ = r.m.query(Card::Circle, json!({ "groupTimetable": { "q": "refused", "incoming": shape } }));
            let _ = r.run(false, json!({ "q": "refused", "incoming": shape, "sender": "anna" }));
            let _ = r.run(true, json!({ "op": "editors", "planId": "a", "mode": "chosen", "editors": shape }));
            let _ = r.run(false, json!({ "q": "waits", "incoming": shape, "sender": "anna" }));
            r.put(stored);
            for (op, field) in [("settings", "patch"), ("slots", "slots"), ("lesson", "lesson"), ("image", "image")] {
                let mut a = json!({ "op": op, "planId": "a" });
                a[field] = json!(shape);
                if op == "lesson" {
                    a["applyToSubject"] = json!(true);
                }
                let _ = r.run(true, a);
            }
            let _ = r.run(true, json!({ "op": "day", "planId": "a", "weekday": "1", "patch": shape }));
            let _ = r.run(true, json!({ "op": "space", "planId": "a", "link": shape, "lessons": format!("[{shape}]") }));
            let _ = r.run(true, json!({ "op": "drop", "id": shape, "day": DAY }));
        }
        let _ = r.run(false, json!({ "q": "load", "groupId": "g" }));
        let _ = r.run(true, json!({ "op": "removeGroup", "groupId": "g", "day": DAY }));
        r.put(stored);
        let _ = r.run(true, json!({ "op": "move", "from": "g", "to": "h" }));
    }
}
