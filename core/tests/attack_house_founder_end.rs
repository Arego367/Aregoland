//! Card 6's founder and anchor under attack (4011a): forged, replayed,
//! foreign and over-long input against the founder-sibling rules and the two
//! stores, through the JSON face. The device-list proof is the real signed
//! one of the vector file (house-founder-end.json); the chain and certificate
//! checks are the core's own account card.

mod people_rig;

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use people_rig::*;
use serde_json::{json, Map, Value};

const SP: &str = "space-4011-sibling";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-founder-end.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The founder's signed device list and the ids around it.
struct Fx {
    proof: Value,
    founder: String,
    sibling: String,
    other: String,
    other_sibling: String,
    now: f64,
}

fn fx() -> Fx {
    let d = doc();
    let c = d["cases"].as_array().unwrap().iter().find(|c| c["name"] == "behind: the pinned device is a sibling of the founder").unwrap();
    let members: Value = serde_json::from_str(c["args"]["incomingMembers"].as_str().unwrap()).unwrap();
    let id = |k: &str| d["people"][k]["id"].as_str().unwrap().to_string();
    Fx { proof: members[0]["memberDevices"].clone(), founder: id("F"), sibling: id("F2"), other: id("O"), other_sibling: id("O2"), now: c["now"].as_f64().unwrap() }
}

fn model(at: f64) -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) })
}

/// One `roles` op, card 2's checks answered by the account card.
fn op(m: &mut AppModel, name: &str, args: Value, clock: f64, write: bool) -> Result<Value, CoreError> {
    let account = model(0.0);
    let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = base.clone();
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert(if write { "op" } else { "q" }.into(), json!(name));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
            return Ok(done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
        };
        for n in need.as_array().unwrap() {
            let a: Vec<Value> = n["args"].as_array().unwrap().clone();
            let named = |names: &[&str]| -> Map<String, Value> { names.iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect() };
            let ans = match n["fn"].as_str().unwrap() {
                "fullChain" => {
                    let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"]);
                    q.insert("q".into(), json!("chain"));
                    q.insert("stored".into(), json!(false));
                    account.query(Card::Account, json!({ "cert": q })).unwrap()
                }
                "deviceCert" => {
                    let mut q = named(&["deviceId", "identity", "account", "cert"]);
                    q.insert("q".into(), json!("certificate"));
                    q.insert("actor".into(), json!(false));
                    account.query(Card::Account, json!({ "cert": q })).unwrap()
                }
                "retiredKey" => json!(false),
                f => panic!("unexpected need {f}"),
            };
            answers.insert(n["key"].as_str().unwrap().to_string(), ans);
        }
    }
    panic!("{name}: still asking");
}

fn behind(f: &Fx, space: &str, pinned: &str, founder: &str, members: Value, now: f64) -> Value {
    let mut m = model(now);
    op(&mut m, "founderBehindPinnedSibling", json!({ "spaceId": space, "pinnedFounderId": pinned, "incomingFounderId": founder, "incomingMembers": members, "now": now }), now, false).unwrap_or_else(|e| panic!("{e:?} {}", f.founder))
}

fn row(id: &str, proof: Option<&Value>) -> Value {
    match proof {
        Some(p) => json!({ "deviceId": id, "role": "member", "memberDevices": p }),
        None => json!({ "deviceId": id, "role": "member" }),
    }
}

#[test]
fn the_true_case_stands() {
    let f = fx();
    assert_eq!(behind(&f, SP, &f.sibling, &f.founder, json!([row(&f.founder, Some(&f.proof))]), f.now), json!(f.founder));
}

#[test]
fn a_forged_device_list_moves_no_founder() {
    let f = fx();
    // The attacker adds its own device to the founder's signed list.
    let mut forged = f.proof.clone();
    forged["devices"].as_array_mut().unwrap().push(json!({ "deviceId": f.other, "publicKeyJwk": f.proof["devices"][0]["publicKeyJwk"], "accountKeyCert": f.proof["devices"][0]["accountKeyCert"] }));
    assert_eq!(behind(&f, SP, &f.other, &f.founder, json!([row(&f.founder, Some(&forged))]), f.now), Value::Null);
    // A device id swapped for the attacker's, the rest left signed.
    let mut swapped = f.proof.clone();
    swapped["devices"][0]["deviceId"] = json!(f.other);
    assert_eq!(behind(&f, SP, &f.other, &f.founder, json!([row(&f.founder, Some(&swapped))]), f.now), Value::Null);
    // The stamp moved back to look older: the signature covers it.
    let mut older = f.proof.clone();
    older["issuedAt"] = json!("2026-01-01T00:00:00.000Z");
    assert_eq!(behind(&f, SP, &f.sibling, &f.founder, json!([row(&f.founder, Some(&older))]), f.now), Value::Null);
}

#[test]
fn a_replayed_or_foreign_list_moves_no_founder() {
    let f = fx();
    // The founder's list replayed into another house.
    assert_eq!(behind(&f, "space-attacker", &f.sibling, &f.founder, json!([row(&f.founder, Some(&f.proof))]), f.now), Value::Null);
    // The founder's list under another member id (the attacker claims to be the founder).
    assert_eq!(behind(&f, SP, &f.sibling, &f.other, json!([row(&f.other, Some(&f.proof))]), f.now), Value::Null);
    // A list from the future (a clock behind) is not yet true.
    assert_eq!(behind(&f, SP, &f.sibling, &f.founder, json!([row(&f.founder, Some(&f.proof))]), f.now - 6.0 * 60_000.0), Value::Null);
    // Another account's devices never stand behind this founder.
    assert_eq!(behind(&f, SP, &f.other_sibling, &f.founder, json!([row(&f.founder, Some(&f.proof))]), f.now), Value::Null);
}

#[test]
fn over_long_input_is_refused_or_bounded() {
    let f = fx();
    // A list of more devices than the cap: refused even though it names the pinned device.
    let mut many = f.proof.clone();
    let first = f.proof["devices"][0].clone();
    let devs = many["devices"].as_array_mut().unwrap();
    for i in 0..40 {
        let mut d = first.clone();
        d["deviceId"] = json!(format!("flood-{i}"));
        devs.push(d);
    }
    assert_eq!(behind(&f, SP, &f.sibling, &f.founder, json!([row(&f.founder, Some(&many))]), f.now), Value::Null);
    // A founder id of a megabyte and a roster of 20 000 entries end in no time.
    let huge = "f".repeat(1 << 20);
    let roster: Vec<Value> = (0..20_000).map(|i| row(&format!("m-{i}"), None)).collect();
    let t = std::time::Instant::now();
    assert_eq!(behind(&f, SP, &f.sibling, &huge, Value::Array(roster.clone()), f.now), Value::Null);
    let mut m = model(f.now);
    let mut list = roster;
    list.insert(0, json!({ "deviceId": "f", "memberDevices": { "devices": (0..5_000).map(|i| json!({ "deviceId": format!("m-{i}") })).collect::<Vec<_>>() } }));
    let kept = op(&mut m, "dropFounderSiblingEntries", json!({ "members": list, "founderId": "f" }), f.now, false).unwrap();
    assert_eq!(kept.as_array().unwrap().len(), 20_001 - 5_000);
    assert!(t.elapsed().as_secs() < 20, "took {:?}", t.elapsed());
}

#[test]
fn a_hostile_store_reads_as_nothing_and_never_pollutes() {
    let mut r = rig();
    // Nested past the parser's depth, a prototype member, a flood of entries.
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    r.raw("aregoland_space_anchor_failed", &json!(deep));
    r.raw("aregoland_space_founder_gone", &json!(deep));
    assert_eq!(op(&mut r.m, "loadSpaceAnchorFailures", json!({}), 0.0, false).unwrap(), json!([]));
    assert_eq!(op(&mut r.m, "allFounderGone", json!({}), 0.0, false).unwrap(), json!({}));
    // A stored `__proto__` member is an own member as `JSON.parse` makes it — and stays one entry.
    r.raw("aregoland_space_anchor_failed", &json!(r#"{"__proto__":{"spaceId":"x","reason":"fremd"},"s1":{"spaceId":"s1","reason":"fremd","firstAt":"2026-01-01T00:00:00.000Z"}}"#));
    let list = op(&mut r.m, "loadSpaceAnchorFailures", json!({}), 0.0, false).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 2);
    assert_eq!(op(&mut r.m, "loadSpaceAnchorFailure", json!({ "spaceId": "toString" }), 0.0, false).unwrap(), Value::Null);
    // Writing under a prototype name never lands in the stored text.
    assert_eq!(op(&mut r.m, "markFounderGone", json!({ "spaceId": "__proto__", "founderGoneAt": "x" }), 0.0, true).unwrap(), json!(true));
    assert_eq!(r.committed("aregoland_space_founder_gone").as_deref(), Some("{}"));
    // A flood of failures lists sorted, oldest first, in bounded time.
    let mut o = serde_json::Map::new();
    for i in 0..5_000 {
        o.insert(format!("s{i}"), json!({ "spaceId": format!("s{i}"), "reason": "fremd", "firstAt": format!("2026-01-01T00:00:{:02}.{:03}Z", (5_000 - i) / 1000, (5_000 - i) % 1000) }));
    }
    r.raw("aregoland_space_anchor_failed", &json!(Value::Object(o).to_string()));
    let list = op(&mut r.m, "loadSpaceAnchorFailures", json!({}), 0.0, false).unwrap();
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 5_000);
    assert_eq!(list[0]["spaceId"], json!("s4999"));
}

#[test]
fn an_answer_only_question_writes_nothing() {
    let mut r = rig();
    // The writers asked as a question (`houseRoles`, not the action) leave the store as it was.
    for (name, args) in [
        ("noteSpaceAnchorFailure", json!({ "spaceId": "s1", "reason": "fremd" })),
        ("markFounderGone", json!({ "spaceId": "s1", "founderGoneAt": "2026-01-01T00:00:00.000Z" })),
    ] {
        assert_eq!(op(&mut r.m, name, args, 0.0, false).unwrap(), json!(true));
    }
    assert_eq!(r.committed("aregoland_space_anchor_failed"), None);
    assert_eq!(r.committed("aregoland_space_founder_gone"), None);
    // An unknown op is no writer.
    assert!(op(&mut r.m, "founderBehindPinnedSibling", json!({}), 0.0, true).is_err());
}
