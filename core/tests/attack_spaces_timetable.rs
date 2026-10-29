//! Attacks on the house timetable (Spaces 6.40, part `timetable`, 4003).
//! The house sync replaces a house's lessons wholesale
//! (`replaceTimetableForSpace`): whatever another device of the house sends,
//! the lessons of OTHER houses on this device must survive — an incoming
//! lesson carrying another house's id is dropped, garbage is dropped or
//! refused, a list that is no array or holds a `null` is refused before
//! anything is written — and nothing must panic.
//!
//! The bounds (4003c): an incoming lesson with an over-long member (id 128,
//! status note 500, times 16, any other text 200 UTF-16 units) is dropped,
//! more than 500 lessons of one house refuse the whole sync, the house id
//! must be a non-empty string, and a local patch never moves a lesson into
//! another house nor changes its id. An older list replayed is still taken
//! (the LWW guard sits one level higher, on the house's `versionMeta`).

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const KEY: &str = "aregoland_timetable_entries";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store }
}

fn lesson(id: &str, space: &str, status: &str) -> Value {
    json!({ "id": id, "spaceId": space, "subject": format!("Fach {id}"), "weekday": 1, "status": status, "updatedAt": "2026-10-21T11:00:00.000Z" })
}

/// `jsonOrNull` of a string.
fn q(s: &str) -> Value {
    Value::String(Value::String(s.into()).to_string())
}

impl Rig {
    fn raw(&self, text: &str) {
        self.store.put(&LocalKey::known(KEY).unwrap(), text.as_bytes()).unwrap();
    }
    fn stored(&self) -> Option<String> {
        self.store.get(&LocalKey::known(KEY).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn stored_list(&self) -> Vec<Value> {
        serde_json::from_str::<Value>(&self.stored().unwrap()).unwrap().as_array().unwrap().clone()
    }
    fn replace(&mut self, space: &str, remote: Option<String>) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "timetable": { "op": "replace", "spaceId": q(space), "remote": remote } }))
    }
    fn replace_list(&mut self, space: &str, remote: &[Value]) -> Vec<u64> {
        let d = self.replace(space, Some(Value::Array(remote.to_vec()).to_string())).unwrap();
        d.as_array().unwrap().iter().map(|v| v.as_u64().unwrap()).collect()
    }
    fn of(&self, space: &str) -> Vec<Value> {
        let t = self.m.query(Card::Circle, json!({ "timetable": { "q": "bySpace", "spaceId": q(space) } })).unwrap();
        serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap().as_array().unwrap().clone()
    }
}

fn type_error(r: Result<Value, CoreError>) -> bool {
    matches!(r, Err(CoreError::Refused("people-type-error")))
}

/// The other house's lessons as they stood, byte for byte.
fn other_house(r: &Rig) -> Vec<String> {
    r.of("s2").iter().map(Value::to_string).collect()
}

fn seeded() -> Rig {
    let r = rig();
    r.raw(&json!([lesson("a1", "s1", "normal"), lesson("b1", "s2", "normal"), lesson("b2", "s2", "cancelled"), lesson("a2", "s1", "normal")]).to_string());
    r
}

#[test]
fn incoming_lessons_of_another_house_are_dropped() {
    let mut r = seeded();
    let before = other_house(&r);
    // The sender names my other house's lessons — same ids, other content.
    let hostile = [
        json!({ "id": "b1", "spaceId": "s2", "subject": "gekapert", "status": "cancelled" }),
        json!({ "id": "b2", "spaceId": "s2", "status": "normal" }),
        json!({ "id": "b9", "spaceId": "s2" }),
        json!({ "id": "b1", "spaceId": " s1", "status": "cancelled" }),
        json!({ "id": "b1", "spaceId": "S1" }),
        json!({ "id": "b1", "spaceId": ["s1"] }),
        json!({ "id": "b1", "spaceId": { "s1": true } }),
        json!({ "id": "b1", "spaceId": null }),
        json!({ "id": "b1" }),
        lesson("b1", "s1", "cancelled"),
    ];
    let told = r.replace_list("s1", &hostile);
    assert_eq!(other_house(&r), before, "the other house is untouched");
    // Only the last one belongs to s1 — a lesson of s1 now, b1 of s2 stays beside it.
    let mine = r.of("s1");
    assert_eq!(mine, vec![lesson("b1", "s1", "cancelled")]);
    // It was never a lesson of s1 here: no disruption told.
    assert!(told.is_empty());
    // The other house's lessons stand in front, then the house's own.
    let ids: Vec<String> = r.stored_list().iter().map(|e| e["id"].as_str().unwrap().to_string()).collect();
    assert_eq!(ids, ["b1", "b2", "b1"]);
}

#[test]
fn garbage_is_dropped_and_nulls_or_non_arrays_are_refused_before_writing() {
    let mut r = seeded();
    let before_store = r.stored();
    // A null among the lessons: `e.spaceId` of null throws — nothing written.
    for remote in [json!([lesson("a1", "s1", "cancelled"), null]).to_string(), "[null]".to_string()] {
        assert!(type_error(r.replace("s1", Some(remote))));
        assert_eq!(r.stored(), before_store);
    }
    // Not an array: no `.filter` — nothing written.
    for remote in [Some("{\"0\":{\"id\":\"a1\",\"spaceId\":\"s1\"},\"length\":1}".to_string()), Some("\"[]\"".into()), Some("5".into()), Some("true".into()), Some("null".into()), None] {
        assert!(type_error(r.replace("s1", remote.clone())), "{remote:?}");
        assert_eq!(r.stored(), before_store);
    }
    // Text that is not JSON is the adapter's fault: refused as a format error, nothing written.
    assert!(matches!(r.replace("s1", Some("[{".into())), Err(CoreError::Format(_))));
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    assert!(r.replace("s1", Some(deep)).is_err());
    assert_eq!(r.stored(), before_store);
    // Primitives and arrays have no spaceId: dropped; the house is emptied.
    let before = other_house(&r);
    let told = r.replace_list("s1", &[json!(5), json!("s1"), json!(true), json!([]), json!({}), json!([lesson("x", "s1", "cancelled")])]);
    assert!(told.is_empty());
    assert!(r.of("s1").is_empty());
    assert_eq!(other_house(&r), before);
}

#[test]
fn a_garbled_store_refuses_the_sync_and_keeps_its_text() {
    for text in ["null", "5", "\"x\"", "{}", "[null]", "[{\"id\":\"a\",\"spaceId\":\"s2\"},null]"] {
        let mut r = rig();
        r.raw(text);
        assert!(type_error(r.replace("s1", Some(json!([lesson("a", "s1", "normal")]).to_string()))), "{text}");
        assert_eq!(r.stored().as_deref(), Some(text));
    }
    // Text JSON.parse throws on reads as `[]`: the sync takes it whole.
    let mut r = rig();
    r.raw("kaputt");
    assert!(r.replace_list("s1", &[lesson("a", "s1", "cancelled")]).is_empty());
    assert_eq!(r.stored_list(), vec![lesson("a", "s1", "cancelled")]);
}

#[test]
fn over_long_members_are_dropped_and_a_flood_is_refused() {
    let mut r = seeded();
    let before = other_house(&r);
    let with = |id: &str, k: &str, v: Value| {
        let mut l = lesson(id, "s1", "cancelled");
        l[k] = v;
        l
    };
    // Each member at its bound stands; one unit more drops the lesson.
    let at_bound = [
        lesson(&"i".repeat(128), "s1", "normal"),
        with("su", "subject", json!("S".repeat(200))),
        with("te", "teacherName", json!("\u{1F600}".repeat(100))),
        with("no", "statusNote", json!("N".repeat(500))),
        with("ti", "startTime", json!("0".repeat(16))),
        with("ex", "extra", json!("E".repeat(200))),
    ];
    let over = [
        lesson(&"i".repeat(129), "s1", "normal"),
        with("su", "subject", json!("S".repeat(201))),
        with("te", "teacherName", json!(format!("{}x", "\u{1F600}".repeat(100)))),
        with("ro", "room", json!("R".repeat(201))),
        with("no", "statusNote", json!("N".repeat(501))),
        with("ti", "endTime", json!("0".repeat(17))),
        with("ex", "extra", json!("E".repeat(201))),
        with("a1", "substituteTeacherName", json!("V".repeat(1_000_000))),
    ];
    let mut all = at_bound.to_vec();
    all.extend(over.iter().cloned());
    assert!(r.replace_list("s1", &all).is_empty(), "a1 came over-long: dropped, not told");
    assert_eq!(r.of("s1"), at_bound.to_vec());
    assert_eq!(other_house(&r), before);
    // 500 lessons of the house are taken; lessons of other houses do not count.
    let mut five_hundred: Vec<Value> = (0..500).map(|i| lesson(&format!("f{i}"), "s1", "normal")).collect();
    five_hundred.extend((0..700).map(|i| lesson(&format!("o{i}"), "s9", "normal")));
    assert!(r.replace_list("s1", &five_hundred).is_empty());
    assert_eq!(r.of("s1").len(), 500);
    assert_eq!(other_house(&r), before);
    // 501: the whole sync is refused — the local lessons stay, nothing told.
    let text = r.stored();
    let flood: Vec<Value> = (0..501).map(|i| lesson(&format!("f{i}"), "s1", "cancelled")).collect();
    assert!(r.replace_list("s1", &flood).is_empty());
    assert_eq!(r.stored(), text);
    // A flood far past the cap: refused the same way.
    let flood: Vec<Value> = (0..20_000).map(|i| lesson(&format!("g{i}"), "s1", "cancelled")).collect();
    assert!(r.replace_list("s1", &flood).is_empty());
    assert_eq!(r.stored(), text);
}

#[test]
fn a_house_id_that_is_no_non_empty_string_changes_nothing() {
    let mut r = rig();
    r.raw(&json!([{ "id": "o", "status": "normal" }, { "id": "e", "spaceId": "", "status": "normal" }, { "id": "n", "spaceId": null, "status": "normal" }, lesson("k", "s1", "normal")]).to_string());
    let text = r.stored();
    let remote = json!([{ "id": "o", "status": "cancelled" }, { "id": "e", "spaceId": "", "status": "cancelled" }, { "id": "n", "spaceId": null, "status": "cancelled" }]).to_string();
    for space in [Value::Null, json!("\"\""), json!("null"), json!("7"), json!("{}"), json!("[]"), json!("false")] {
        let d = r.m.act(Card::Circle, json!({ "timetable": { "op": "replace", "spaceId": space, "remote": remote } })).unwrap();
        assert_eq!(d, json!([]), "{space}");
        assert_eq!(r.stored(), text, "{space}");
        // Refused before anything is read: a remote that is no list does not throw either.
        let d = r.m.act(Card::Circle, json!({ "timetable": { "op": "replace", "spaceId": space, "remote": "5" } })).unwrap();
        assert_eq!(d, json!([]));
    }
}

#[test]
fn a_replayed_older_list_replaces_too() {
    // The LWW guard is the house's versionMeta, one level up: here an older
    // list wins as any list does (deletions propagate that way).
    let mut r = seeded();
    let old = [lesson("a1", "s1", "cancelled"), lesson("a0", "s1", "normal")];
    assert_eq!(r.replace_list("s1", &old), vec![0]);
    let newer = [lesson("a1", "s1", "normal")];
    assert!(r.replace_list("s1", &newer).is_empty());
    assert_eq!(r.replace_list("s1", &old), vec![0], "told again on the replay");
    assert_eq!(r.of("s1"), old.to_vec());
}

#[test]
fn disruptions_are_told_only_for_known_lessons_of_this_house() {
    let mut r = seeded();
    // b2 is cancelled in s2 and normal... an incoming b1 of s1 is not "known" (it is s2's).
    let told = r.replace_list("s1", &[lesson("b1", "s1", "cancelled"), lesson("a1", "s1", "cancelled"), lesson("a2", "s1", "verlegt"), lesson("new", "s1", "substitution")]);
    assert_eq!(told, vec![1]);
}

#[test]
fn local_writers_touch_only_the_named_lesson() {
    let mut r = seeded();
    let before = other_house(&r);
    // An unknown id: nothing written.
    let text = r.stored();
    assert_eq!(r.m.act(Card::Circle, json!({ "timetable": { "op": "update", "id": q("gibtsnicht"), "patch": "{\"spaceId\":\"s2\"}" } })).unwrap(), json!(false));
    assert_eq!(r.stored(), text);
    // Removing an id that is not there writes the list unchanged.
    r.m.act(Card::Circle, json!({ "timetable": { "op": "delete", "id": q("gibtsnicht") } })).unwrap();
    assert_eq!(other_house(&r), before);
    // A patch never moves a lesson into another house nor changes its id (4003c).
    let patch = r#"{"spaceId":"s2","id":"b1","subject":"neu"}"#;
    assert_eq!(r.m.act(Card::Circle, json!({ "timetable": { "op": "update", "id": q("a1"), "patch": patch } })).unwrap(), json!(true));
    assert_eq!(other_house(&r), before);
    let a1 = r.of("s1").into_iter().find(|e| e["id"] == "a1").unwrap();
    assert_eq!(a1["subject"], "neu");
    assert_eq!(a1["spaceId"], "s1");
    // Cleared with `undefined` (in the keys, not in the text): stripped too.
    let keys = json!(["id", "spaceId", "room"]);
    assert_eq!(r.m.act(Card::Circle, json!({ "timetable": { "op": "update", "id": q("a1"), "patch": "{}", "keys": keys } })).unwrap(), json!(true));
    let a1 = r.of("s1").into_iter().find(|e| e["id"] == "a1").unwrap();
    assert_eq!(a1["spaceId"], "s1");
    assert!(a1.get("room").is_none());
    // Prototype names are plain members.
    let made = r.m.act(Card::Circle, json!({ "timetable": { "op": "add", "entry": "{\"__proto__\":{\"spaceId\":\"s2\"},\"constructor\":1}", "id": "p" } })).unwrap();
    assert_eq!(made, json!("{\"__proto__\":{\"spaceId\":\"s2\"},\"constructor\":1,\"id\":\"p\",\"updatedAt\":\"2026-10-21T12:00:00.000Z\"}"));
    assert_eq!(r.of("s2").len(), 2);
}
