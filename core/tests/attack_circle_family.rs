//! Attacks on card 11's family parts (3893b). The ledger's points travel from
//! guardians and their devices, the move turns old records into groups — so:
//! an award not bound to the child it credits is refused, and a point is
//! always one, whatever the wire says; the first awarder and child of an award
//! stand, an older stamp replaces nothing and a stamp from the future is
//! clamped; a guardian mints only for a child of his, once per task and child,
//! and a refused write mints nothing; another child's points never count, a
//! future day never lengthens a streak; the move makes groups only of my own
//! records, holds back what the level does not allow yet (and then sets no
//! marker), takes off only the family mark and runs once; hostile stored
//! shapes are refused as JavaScript threw, never panic. The wire refuses what
//! it does not know.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Value};

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const K1: &str = "c8c8c8c8c8c8c8c8c8c8c8c8";
const K2: &str = "b9b9b9b9b9b9b9b9b9b9b9b9";
const C1: &str = "c3c3c3c3c3c3";
const T: i64 = 1_792_584_000_000;

fn ask(r: &Rig, part: &str, q: Value) -> Result<Value, CoreError> {
    r.m.query(Card::Circle, json!({ part: q }))
}

fn act(r: &mut Rig, part: &str, a: Value) -> Result<Value, CoreError> {
    r.m.act(Card::Circle, json!({ part: a }))
}

fn award(task: &str, child: &str, extra: Value) -> Value {
    let mut a = json!({ "id": format!("{task}:{child}"), "childDeviceId": child, "points": 1, "day": "2026-10-20", "awardedBy": ME, "updatedAt": "2026-10-20T10:00:00.000Z" });
    for (k, v) in extra.as_object().unwrap() {
        a[k] = v.clone();
    }
    a
}

fn upsert(r: &mut Rig, a: Value) -> bool {
    act(r, "rewards", json!({ "op": "upsert", "raw": a.to_string() })).unwrap()["ok"] == json!(true)
}

fn ledger(r: &Rig) -> Vec<Value> {
    serde_json::from_str(ask(r, "rewards", json!({ "q": "load" })).unwrap().as_str().unwrap()).unwrap()
}

fn at(t: i64) -> Rig {
    let r = rig();
    r.now.store(t, Ordering::SeqCst);
    r
}

#[test]
fn an_award_not_bound_to_its_child_is_refused_and_a_point_is_one() {
    let mut r = at(T);
    assert!(!upsert(&mut r, award("t", K1, json!({ "id": format!("t:{K2}") }))));
    assert!(!upsert(&mut r, award("t", K1, json!({ "day": "20.10.2026" }))));
    assert!(!upsert(&mut r, award("t", K1, json!({ "points": -1 }))));
    assert!(!upsert(&mut r, award("t", K1, json!({ "points": "1" }))));
    assert!(upsert(&mut r, award("t", K1, json!({ "points": 1e300, "taskTitle": "x".repeat(500) }))));
    let l = ledger(&r);
    assert_eq!(l.len(), 1);
    assert_eq!(l[0]["points"], json!(1));
    assert_eq!(l[0]["taskTitle"].as_str().unwrap().len(), 200);
}

#[test]
fn the_first_awarder_stands_and_the_future_is_clamped() {
    let mut r = at(T);
    assert!(upsert(&mut r, award("t", K1, json!({}))));
    // A co-guardian does not rewrite another guardian's award, an older stamp replaces nothing.
    assert!(!upsert(&mut r, award("t", K1, json!({ "awardedBy": C1, "updatedAt": "2027-01-01T00:00:00.000Z" }))));
    assert!(!upsert(&mut r, award("t", K1, json!({ "updatedAt": "2026-01-01T00:00:00.000Z", "taskTitle": "alt" }))));
    // A stamp from the future is clamped to now — it cannot win every later update.
    assert!(upsert(&mut r, award("u", K1, json!({ "updatedAt": "2099-01-01T00:00:00.000Z" }))));
    let u = ledger(&r).into_iter().find(|a| a["id"] == json!(format!("u:{K1}"))).unwrap();
    assert_eq!(u["updatedAt"], json!("2026-10-21T12:00:00.000Z"));
}

#[test]
fn a_guardian_mints_only_for_his_child_once_and_never_on_a_refused_write() {
    let mut r = at(T);
    let mint = |r: &mut Rig, child: &str, mine: bool, task: &str| {
        act(r, "rewards", json!({ "op": "mint", "child": child, "task": json!({ "id": task, "title": "Zimmer" }).to_string(), "today": "2026-10-21", "me": ME, "mine": mine })).unwrap()
    };
    assert!(mint(&mut r, C1, false, "t1")["award"].is_null());
    assert!(!mint(&mut r, K1, true, "t1")["award"].is_null());
    let again = mint(&mut r, K1, true, "t1");
    assert_eq!(again["told"], json!(false));
    assert_eq!(ledger(&r).len(), 1);
    r.store.full.store(true, Ordering::SeqCst);
    assert!(mint(&mut r, K1, true, "t2")["award"].is_null());
}

#[test]
fn another_childs_points_never_count_and_the_future_never_lengthens_a_streak() {
    let mut r = at(T);
    for (t, c, d) in [("a", K1, "2026-10-21"), ("b", K1, "2026-10-20"), ("c", K2, "2026-10-19"), ("d", K1, "2026-10-22")] {
        upsert(&mut r, award(t, c, json!({ "day": d })));
    }
    let b: Value = serde_json::from_str(ask(&r, "rewards", json!({ "q": "balance", "today": "2026-10-21", "aliases": [K1] })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(b["count"], json!(3));
    assert_eq!(b["streak"], json!(2));
    assert_eq!(ask(&r, "rewards", json!({ "q": "streak", "days": ["2026-10-22", "2026-10-23"], "today": "2026-10-21" })).unwrap(), json!(0));
}

fn plan(r: &Rig, legacy: Value, may_join: Value) -> Value {
    let mut q = json!({ "q": "plan", "legacy": legacy.to_string(), "me": ME, "ownName": "Ich", "chats": [], "mayJoin": may_join, "names": [] });
    let mut p = ask(r, "familyMove", q.clone()).unwrap();
    if let Some(f) = p["need"].get("family") {
        q["family"] = json!(f.as_array().unwrap().iter().map(|n| json!([n, "Familie"])).collect::<Vec<_>>());
        p = ask(r, "familyMove", q).unwrap();
    }
    p
}

#[test]
fn the_move_takes_only_my_records_and_the_level_holds_back() {
    let r = at(T);
    let legacy = json!({
        "fg-mine": { "id": "fg-mine", "creatorId": C1, "members": [{ "deviceId": C1 }, { "deviceId": ME }], "updatedAt": "x" },
        "fg-other": { "id": "fg-other", "creatorId": C1, "members": [{ "deviceId": C1 }, { "deviceId": K1 }] },
    });
    let p = plan(&r, legacy.clone(), json!([]));
    assert_eq!(p["steps"], json!([]));
    let held: Value = serde_json::from_str(p["deferred"].as_str().unwrap()).unwrap();
    assert!(held.get("fg-mine").is_some() && held.get("fg-other").is_none());
    let p = plan(&r, legacy, json!(["fg-mine", "fg-other"]));
    let steps = p["steps"].as_array().unwrap();
    assert_eq!(steps.len(), 1);
    let members: Vec<Value> = serde_json::from_str(steps[0]["members"].as_str().unwrap()).unwrap();
    assert_eq!(members[0]["role"], json!("owner"));
    assert_eq!(members[1]["role"], json!("member"));
    assert!(p["deferred"].is_null());
}

#[test]
fn only_the_family_mark_goes_and_the_move_runs_once() {
    let mut r = at(T);
    r.raw("aregoland_group_meta", &json!(json!({
        "fg-a": { "id": "fg-a", "name": "A", "system": { "kind": "family" }, "founderProof": { "v": 1 } },
        "g-s": { "id": "g-s", "name": "S", "system": { "kind": "safe-space", "childId": K1 } },
    }).to_string()));
    let marks = ask(&r, "familyMove", json!({ "q": "marks" })).unwrap();
    let marks = marks.as_array().unwrap();
    assert_eq!(marks.len(), 1);
    assert_eq!(marks[0]["text"], json!(json!({ "id": "fg-a", "name": "A", "founderProof": { "v": 1 } }).to_string()));
    act(&mut r, "familyMove", json!({ "op": "done" })).unwrap();
    assert_eq!(plan(&r, json!({}), json!([])), json!({ "skip": true }));
}

#[test]
fn hostile_stored_shapes_are_refused_never_a_panic() {
    let mut r = at(T);
    for v in ["kaputt", "null", "5", "{}", "[null]", "[\"x\", 5]"] {
        r.raw("aregoland_family_rewards", &json!(v));
        for q in [json!({ "q": "load" }), json!({ "q": "balance", "today": "2026-10-21", "aliases": [K1] })] {
            ask(&r, "rewards", q).unwrap();
        }
        match act(&mut r, "rewards", json!({ "op": "upsert", "raw": award("z", K1, json!({})).to_string() })) {
            Ok(_) | Err(CoreError::Refused("people-type-error")) => {}
            Err(e) => panic!("{v}: {e}"),
        }
    }
    for legacy in ["kaputt", "[1]", "null", "{\"x\":{\"id\":\"fg\",\"members\":[null]}}"] {
        let q = json!({ "q": "plan", "legacy": legacy, "me": ME, "ownName": "Ich", "chats": [], "mayJoin": [], "names": [] });
        match ask(&r, "familyMove", q) {
            Ok(_) | Err(CoreError::Refused("people-type-error")) => {}
            Err(e) => panic!("{legacy}: {e}"),
        }
    }
}

#[test]
fn the_wire_refuses_what_it_does_not_know() {
    let mut r = at(T);
    assert!(act(&mut r, "rewards", json!({ "op": "nope" })).is_err());
    assert!(ask(&r, "rewards", json!({ "q": "streak", "days": [1], "today": "x" })).is_err());
    assert!(act(&mut r, "rewards", json!({ "op": "upsert", "raw": "kein json" })).is_err());
    assert!(ask(&r, "familyMove", json!({ "q": "plan", "me": ME })).is_err());
    assert!(act(&mut r, "familyMove", json!({ "op": "done", "x": 1 })).is_err());
}
