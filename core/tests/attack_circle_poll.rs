//! Attacks on the Kreis polls (card 11, `poll`, 3956c). A poll comes from
//! other members' devices: a member who creates a poll in another's name,
//! rewrites the question or removes a poll that is not theirs, votes for
//! someone else, counts a vote twice through a doubled option, votes after
//! the deadline, moves a poll into another group by its id, freezes the
//! state with a stamp far ahead, replays an older state, floods the store or
//! sends garbage must change nothing that is not theirs — and nothing must
//! panic.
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
const POLLS: &str = "aregoland_polls";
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
            let d = if act { self.m.act(Card::Circle, json!({ "poll": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "poll": body.clone() }))? };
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
        self.store.get_committed(&LocalKey::known(POLLS).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, text: &str) {
        self.store.put(&LocalKey::known(POLLS).unwrap(), text.as_bytes()).unwrap();
    }
    fn list(&self) -> Vec<Value> {
        self.stored().map(|t| serde_json::from_str::<Vec<Value>>(&t).unwrap()).unwrap_or_default()
    }
    fn poll(&self, id: &str) -> Value {
        self.list().into_iter().find(|p| p["id"] == id).unwrap()
    }
    fn received(&mut self, poll: &Value, sender: &str) -> bool {
        self.run(true, json!({ "op": "merge", "incoming": poll.to_string(), "sender": sender })).unwrap()["ok"].as_bool().unwrap()
    }
    fn synced(&mut self, poll: &Value) -> bool {
        self.run(true, json!({ "op": "merge", "incoming": poll.to_string() })).unwrap()["ok"].as_bool().unwrap()
    }
}

fn poll(id: &str, by: &str, at: i64) -> Value {
    json!({
        "id": id, "groupId": "g1", "question": "Wann?", "options": [{ "id": "o1", "label": "Sa" }, { "id": "o2", "label": "So" }],
        "multi": false, "votes": [], "createdBy": by, "createdAt": iso(at), "updatedAt": iso(at),
    })
}

fn vote(voter: &str, ids: &[&str], at: i64) -> Value {
    json!({ "voterDeviceId": voter, "voterName": voter, "optionIds": ids, "updatedAt": iso(at) })
}

fn votes_of(p: &Value) -> Vec<(String, Vec<String>)> {
    p["votes"].as_array().unwrap().iter().map(|v| (v["voterDeviceId"].as_str().unwrap().to_string(), v["optionIds"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect())).collect()
}

#[test]
fn a_member_never_creates_a_poll_in_anothers_name() {
    let mut r = rig();
    // Ben sends a poll that names Anna as its creator.
    assert!(!r.received(&poll("p1", "anna", NOW - MIN), "ben"));
    assert_eq!(r.stored(), None);
    // The receipt: not refused — it waits for Anna's own poll.
    let waits = r.run(false, json!({ "q": "waits", "incoming": poll("p1", "anna", NOW).to_string(), "sender": "ben" })).unwrap();
    assert_eq!(waits, json!(true));
    assert!(r.received(&poll("p1", "anna", NOW - MIN), "anna"));
}

#[test]
fn only_the_creator_rewrites_or_removes_a_poll() {
    let mut r = rig();
    assert!(r.received(&poll("p1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    // Ben rewrites the question and options, removes it — both under Anna's
    // name and under his own.
    let mut forged = poll("p1", "anna", NOW);
    forged["question"] = json!("Gekapert");
    forged["options"] = json!([{ "id": "x", "label": "X" }]);
    forged["deleted"] = json!(true);
    forged["deletedAt"] = json!(iso(NOW));
    assert!(r.received(&forged, "ben")); // taken as a packet: it changes nothing
    assert_eq!(r.stored(), before);
    forged["createdBy"] = json!("ben");
    r.received(&forged, "ben");
    assert_eq!(r.stored(), before);
    // Anna: taken.
    let mut real = poll("p1", "anna", NOW - MIN);
    real["question"] = json!("Neu");
    assert!(r.received(&real, "anna"));
    assert_eq!(r.poll("p1")["question"], "Neu");
}

#[test]
fn a_member_brings_only_their_own_vote() {
    let mut r = rig();
    let mut p = poll("p1", "anna", NOW - 10 * MIN);
    // A new poll from its creator carries a vote of Ben's: it stays behind.
    p["votes"] = json!([vote("anna", &["o1"], NOW - 9 * MIN), vote("ben", &["o2"], NOW - 9 * MIN)]);
    assert!(r.received(&p, "anna"));
    assert_eq!(votes_of(&r.poll("p1")), vec![("anna".into(), vec!["o1".into()])]);
    // Ben votes, and slips in a changed vote for Anna: his own counts.
    p["votes"] = json!([vote("ben", &["o2"], NOW - 8 * MIN), vote("anna", &["o2"], NOW)]);
    assert!(r.received(&p, "ben"));
    assert_eq!(votes_of(&r.poll("p1")), vec![("anna".into(), vec!["o1".into()]), ("ben".into(), vec!["o2".into()])]);
    // A replayed older vote of Ben's loses.
    p["votes"] = json!([vote("ben", &["o1"], NOW - 9 * MIN)]);
    r.received(&p, "ben");
    assert_eq!(votes_of(&r.poll("p1"))[1].1, vec!["o2".to_string()]);
}

#[test]
fn a_vote_counts_once_and_only_for_options_that_exist() {
    let mut r = rig();
    let mut p = poll("p1", "anna", NOW - 10 * MIN);
    // A doubled option id would count a vote twice.
    p["options"] = json!([{ "id": "o1", "label": "Sa" }, { "id": "o1", "label": "noch mal" }, { "id": "o2", "label": "So" }]);
    assert!(r.received(&p, "anna"));
    assert_eq!(r.poll("p1")["options"].as_array().unwrap().len(), 2);
    // Single choice: one option, known ones only, each once.
    p["votes"] = json!([vote("ben", &["o2", "o1", "o2", "x"], NOW - 9 * MIN)]);
    r.received(&p, "ben");
    assert_eq!(votes_of(&r.poll("p1"))[0].1, vec!["o2".to_string()]);
    // Multiple choice from the creator: still each once.
    let mut multi = poll("p1", "anna", NOW - 5 * MIN);
    multi["multi"] = json!(true);
    multi["votes"] = json!([vote("anna", &["o1", "o1", "o2"], NOW - 4 * MIN)]);
    r.received(&multi, "anna");
    assert_eq!(votes_of(&r.poll("p1")), vec![("ben".into(), vec!["o2".into()]), ("anna".into(), vec!["o1".into(), "o2".into()])]);
}

#[test]
fn no_vote_after_the_deadline() {
    let mut r = rig();
    let mut p = poll("p1", "anna", NOW - 10 * MIN);
    p["deadline"] = json!(iso(NOW - 5 * MIN));
    assert!(r.received(&p, "anna"));
    p["votes"] = json!([vote("ben", &["o1"], NOW - 4 * MIN)]);
    r.received(&p, "ben");
    assert!(votes_of(&r.poll("p1")).is_empty());
    // My own vote on a closed poll changes nothing either.
    let d = r.run(true, json!({ "op": "vote", "pollId": "p1", "optionIds": ["o1"], "deviceId": "\"me\"", "name": "\"Ich\"" })).unwrap();
    assert!(votes_of(&serde_json::from_str(d.as_str().unwrap()).unwrap()).is_empty());
    assert_eq!(r.run(false, json!({ "q": "closed", "poll": r.poll("p1").to_string() })).unwrap(), json!(true));
}

#[test]
fn no_poll_changes_its_group_by_its_id() {
    let mut r = rig();
    assert!(r.received(&poll("p1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored();
    let mut moved = poll("p1", "anna", NOW);
    moved["groupId"] = json!("g2");
    assert!(!r.received(&moved, "anna"));
    assert_eq!(r.stored(), before);
    assert_eq!(r.m.query(Card::Circle, json!({ "poll": { "q": "refused", "incoming": moved.to_string() } })).unwrap(), json!(true));
    // From my own device the packet is taken, yet the merge never rewrites
    // a poll's group either — a move (1414) rewrites it on each device.
    assert!(r.synced(&moved));
    assert_eq!(r.poll("p1")["groupId"], "g1");
}

#[test]
fn a_stamp_far_ahead_freezes_nothing() {
    let mut r = rig();
    assert!(r.received(&poll("p1", "anna", NOW - 10 * MIN), "anna"));
    for far in ["9999-12-31T23:59:59.999Z", "z", "+275760-09-13T00:00:00.000Z"] {
        let mut p = poll("p1", "anna", NOW);
        p["updatedAt"] = json!(far);
        p["question"] = json!("eingefroren");
        assert!(!r.received(&p, "anna"), "{far}");
        let mut v = poll("p1", "anna", NOW - 10 * MIN);
        v["votes"] = json!([{ "voterDeviceId": "ben", "voterName": "", "optionIds": ["o1"], "updatedAt": far }]);
        r.received(&v, "ben");
    }
    assert_eq!(r.poll("p1")["question"], "Wann?");
    assert!(votes_of(&r.poll("p1")).is_empty());
    // Five minutes ahead is still taken, a millisecond more is not.
    let mut p = poll("p1", "anna", NOW + 5 * MIN);
    p["question"] = json!("knapp");
    assert!(r.received(&p, "anna"));
    let mut p = poll("p1", "anna", NOW + 5 * MIN + 1);
    p["question"] = json!("zu weit");
    assert!(!r.received(&p, "anna"));
    assert_eq!(r.poll("p1")["question"], "knapp");
}

#[test]
fn over_long_input_is_cut_and_the_store_stays_bounded() {
    let mut r = rig();
    let mut p = poll(&"x".repeat(129), "anna", NOW - MIN);
    assert!(!r.received(&p, "anna"));
    p = poll("p1", "anna", NOW - MIN);
    p["question"] = json!("F".repeat(10_000));
    p["options"] = Value::Array((0..500).map(|i| json!({ "id": format!("o{i}"), "label": "L".repeat(1000) })).collect());
    p["votes"] = json!([{ "voterDeviceId": "anna", "voterName": "N".repeat(5000), "optionIds": ["o1"], "updatedAt": iso(NOW - MIN) }]);
    assert!(r.received(&p, "anna"));
    let got = r.poll("p1");
    assert_eq!(got["question"].as_str().unwrap().len(), 500);
    assert_eq!(got["options"].as_array().unwrap().len(), 50);
    assert!(got["options"].as_array().unwrap().iter().all(|o| o["label"].as_str().unwrap().len() == 200));
    assert_eq!(got["votes"][0]["voterName"].as_str().unwrap().len(), 200);
    // A flood of new polls: the cap holds, nothing panics.
    for i in 0..260 {
        r.received(&poll(&format!("f{i}"), "anna", NOW - MIN), "anna");
    }
    assert_eq!(r.list().len(), 200);
}

#[test]
fn garbage_never_panics() {
    let mut r = rig();
    for g in ["null", "5", "\"x\"", "[]", "{}", "[1,2]", "{\"id\":\"p\",\"groupId\":\"g1\",\"updatedAt\":{}}"] {
        let d = r.run(true, json!({ "op": "merge", "incoming": g, "sender": "anna" })).unwrap();
        assert_eq!(d["ok"], json!(false), "{g}");
    }
    let mut p = poll("p1", "anna", NOW - MIN);
    p["options"] = json!([null, 5, "x", [], { "id": {}, "label": "a" }, { "id": "o", "label": [] }]);
    p["votes"] = json!([null, 5, "x", { "voterDeviceId": "anna", "optionIds": [5, null, {}], "updatedAt": iso(NOW - MIN) }]);
    p["deadline"] = json!({ "x": 1 });
    p["multi"] = json!("yes");
    assert!(r.received(&p, "anna"));
    let got = r.poll("p1");
    assert_eq!(got["options"], json!([]));
    assert_eq!(got["multi"], json!(false));
    assert!(got.get("deadline").is_none());
    assert_eq!(votes_of(&got), vec![("anna".into(), vec![])]);
    // A broken stored list makes the readers refuse (the web's TypeError), never panic.
    r.put("[null,{\"id\":\"p1\"}]");
    assert!(r.m.query(Card::Circle, json!({ "poll": { "q": "load", "groupId": "g1" } })).is_err());
    assert!(r.run(true, json!({ "op": "vote", "pollId": "p1", "optionIds": [] })).is_err());
    r.put("[{\"id\":\"p1\",\"groupId\":\"g1\",\"options\":5,\"votes\":\"ab\",\"createdBy\":\"anna\",\"updatedAt\":\"2026-10-21T11:00:00.000Z\"}]");
    assert!(r.run(true, json!({ "op": "vote", "pollId": "p1", "optionIds": [] })).is_err());
    assert!(r.run(true, json!({ "op": "merge", "incoming": poll("p1", "anna", NOW).to_string(), "sender": "anna" })).is_err());
}

/// 4115t: the audience of a poll is the one stored first — neither the
/// creator's later state nor a voter's packet widens or lifts it; an audience
/// that is no list of member ids refuses the packet.
#[test]
fn the_audience_stays_the_one_stored_first() {
    let mut r = rig();
    let mut first = poll("p1", "anna", NOW - 10 * MIN);
    first["audience"] = json!(["ben", "me"]);
    assert!(r.received(&first, "anna"));
    let mut wider = poll("p1", "anna", NOW - 5 * MIN);
    wider["question"] = json!("Neu");
    wider["audience"] = json!(["anna", "ben", "me", "eve"]);
    assert!(r.received(&wider, "anna"));
    let mut ballot = poll("p1", "anna", NOW - 10 * MIN);
    ballot["votes"] = json!([vote("ben", &["o1"], NOW - 4 * MIN)]);
    ballot["audience"] = json!(["ben", "eve"]);
    assert!(r.received(&ballot, "ben"));
    assert!(r.synced(&poll("p1", "anna", NOW - 3 * MIN)));
    let p = r.poll("p1");
    assert_eq!(p["question"], "Wann?");
    assert_eq!(votes_of(&p), vec![("ben".to_string(), vec!["o1".to_string()])]);
    assert_eq!(p["audience"], json!(["ben", "me"]));
    let many: Vec<String> = (0..501).map(|k| format!("m{k}")).collect();
    for bad in [json!(null), json!([]), json!({ "ben": true }), json!(["ben", "ben"]), json!([""]), json!(many)] {
        let mut x = poll("p1", "anna", NOW - MIN);
        x["question"] = json!("Falsch");
        x["audience"] = bad.clone();
        assert!(!r.received(&x, "anna"), "{bad}");
        x["id"] = json!("p2");
        assert!(!r.received(&x, "anna"));
    }
    assert_eq!(r.list().len(), 1);
    assert_eq!(r.poll("p1")["question"], "Wann?");
}
