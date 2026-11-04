//! Card 11's circle end under attack (4011h): a stranger's or forged entry is
//! never mine, nobody but me in the list drops my „taken out" mark, a member
//! already taken out never announces a `left` (the others accept nothing from a
//! non-member), the plans name exactly this group's drafts and nothing for an
//! unknown way, and huge lists and ids stay bounded. Through the JSON face;
//! the actor-proof rule answered as the case needs.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) })
}

/// One question; `proven(entry, me)` answers the actor-proof rule.
fn ask(m: &mut AppModel, op: &str, args: Value, proven: &dyn Fn(&str, &str) -> bool) -> Value {
    let mut answers = Map::new();
    for _ in 0..5 {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("1792584000000"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = m.query(Card::House, json!({ "roles": q })).unwrap();
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else {
            return v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
        };
        for n in need.as_array().unwrap() {
            let a: Vec<String> = n["args"].as_array().unwrap().iter().map(|x| serde_json::from_str::<String>(x.as_str().unwrap()).unwrap()).collect();
            answers.insert(n["key"].as_str().unwrap().to_string(), json!(proven(&a[0], &a[1])));
        }
    }
    panic!("still asking");
}

const NO: &dyn Fn(&str, &str) -> bool = &|_, _| false;
const MARK: &str = "2026-11-01T00:00:00.000Z";

#[test]
fn a_strangers_or_forged_entry_is_never_mine() {
    let mut m = model();
    for (entry, me) in [("stranger", "me"), ("me ", "me"), ("ME", "me"), ("", ""), ("me", "")] {
        assert_eq!(ask(&mut m, "isMyGroupEntry", json!({ "entryDeviceId": entry, "myDeviceId": me }), NO), json!(false), "{entry:?}");
    }
    // My own sibling device counts only where the rule proves it.
    let sib: &dyn Fn(&str, &str) -> bool = &|e, me| e == "my-sibling" && me == "me";
    assert_eq!(ask(&mut m, "isMyGroupEntry", json!({ "entryDeviceId": "my-sibling", "myDeviceId": "me" }), sib), json!(true));
    assert_eq!(ask(&mut m, "isMyGroupEntry", json!({ "entryDeviceId": "my-sibling", "myDeviceId": "other" }), sib), json!(false));
}

#[test]
fn nobody_but_me_drops_my_mark() {
    let mut m = model();
    let meta = json!({ "id": "g", "membershipEndedAt": MARK });
    let strangers = json!([{ "deviceId": "x" }, { "deviceId": "y" }, { "role": "member" }, null]);
    let facts = |list: &Value| json!({ "groupId": "g", "myDeviceId": "me", "meta": meta, "members": list });
    assert_eq!(ask(&mut m, "settleGroupMembershipEnded", facts(&strangers), NO), json!(false));
    assert_eq!(ask(&mut m, "groupMembershipEnded", facts(&strangers), NO), json!(true));
    let back = json!([{ "deviceId": "x" }, { "deviceId": "me" }]);
    assert_eq!(ask(&mut m, "settleGroupMembershipEnded", facts(&back), NO), json!(true));
    assert_eq!(ask(&mut m, "groupMembershipEnded", facts(&back), NO), json!(false));
    // Without the mark nothing has ended and nothing settles.
    let plain = json!({ "groupId": "g", "myDeviceId": "me", "meta": { "id": "g" }, "members": strangers });
    assert_eq!(ask(&mut m, "groupMembershipEnded", plain.clone(), NO), json!(false));
    assert_eq!(ask(&mut m, "settleGroupMembershipEnded", plain, NO), json!(false));
}

#[test]
fn one_taken_out_never_announces_and_plans_stay_exact() {
    let mut m = model();
    let steps = |m: &mut AppModel, id: &str, way: &str, ended: bool| -> Vec<String> {
        ask(m, "groupTeardownPlan", json!({ "groupId": id, "way": way, "ended": ended }), NO).as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
    };
    assert!(!steps(&mut m, "g", "remove", true).contains(&"announce".to_string()));
    assert_eq!(steps(&mut m, "g", "remove", false).first().map(String::as_str), Some("announce"));
    // The announcement before the master data go — it reads its recipients from them.
    let s = steps(&mut m, "g", "remove", false);
    assert!(s.iter().position(|x| x == "announce") < s.iter().position(|x| x == "leaveGroup"));
    let drafts: Vec<String> = steps(&mut m, "g", "content", false).into_iter().filter(|x| x.starts_with("draft:")).collect();
    assert_eq!(drafts, ["draft:chat:g", "draft:chat-editing:g", "draft:kreis-pinboard:g", "draft:kreis-pinboard-link:g", "draft:kreis-moment:g"]);
    // A sibling's note never announces and never leaves twice (the note took the master data).
    let sister = steps(&mut m, "g", "sister", false);
    assert!(!sister.iter().any(|x| x == "announce" || x == "leaveGroup"));
    for way in ["", "delete-everything", "REMOVE"] {
        assert!(steps(&mut m, "g", way, false).is_empty(), "{way:?}");
    }
    assert!(steps(&mut m, "", "remove", false).is_empty());
}

#[test]
fn huge_lists_and_ids_stay_bounded() {
    let mut m = model();
    let list: Vec<Value> = (0..100_000).map(|i| json!({ "deviceId": format!("m-{i}") })).collect();
    let t = std::time::Instant::now();
    let facts = json!({ "groupId": "g", "myDeviceId": "me", "meta": { "membershipEndedAt": MARK }, "members": list });
    assert_eq!(ask(&mut m, "groupMembershipEnded", facts, NO), json!(true));
    assert!(t.elapsed().as_secs() < 60, "took {:?}", t.elapsed());
    let big = "g".repeat(1 << 20);
    let plan = ask(&mut m, "groupTeardownPlan", json!({ "groupId": big, "way": "content" }), NO);
    assert_eq!(plan.as_array().unwrap().len(), 24);
}
