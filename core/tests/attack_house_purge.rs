//! Card 6's purge plan and farewell under attack (4011g): a purge must take
//! exactly the house it is for — never another house's entries, not those of a
//! house whose id merely starts with it, not records that name it in a field
//! the purge does not read — and stay bounded on flooded and deeply nested
//! stores; the re-creation guard holds a house once and lets it go wholly;
//! the farewell never comes from the founder and never names me as recipient.
//! Through the JSON face.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) })
}

fn run(m: &mut AppModel, op: &str, args: Value, write: bool) -> Value {
    let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    q.insert(if write { "op" } else { "q" }.into(), json!(op));
    q.insert("clock".into(), json!("1792584000000"));
    q.insert("answers".into(), json!({}));
    let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }.expect("the core answers");
    assert!(v.get("need").is_none(), "{op} asked {v}");
    v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
}

/// The plan for `space` over the stores `raws` (values are the stored texts' JSON), with the listed prefix keys.
fn plan(m: &mut AppModel, space_id: &str, space: Value, raws: &Map<String, Value>) -> Value {
    let reads = run(m, "purgeReads", json!({ "spaceId": space_id }), false);
    let mut listed = Map::new();
    for p in reads["prefixes"].as_array().unwrap() {
        let p = p.as_str().unwrap();
        listed.insert(p.into(), json!(raws.keys().filter(|k| k.starts_with(p)).cloned().collect::<Vec<_>>()));
    }
    let texts: Map<String, Value> = raws.iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    run(m, "purgePlan", json!({ "spaceId": space_id, "space": space, "raws": texts, "listed": listed }), false)
}

fn written(plan: &Value, key: &str) -> Option<Value> {
    plan["actions"].as_array().unwrap().iter().rev().find(|a| a["key"] == key).map(|a| if a.get("drop").is_some() { Value::Null } else { serde_json::from_str(a["text"].as_str().unwrap()).unwrap() })
}

fn stores(ids: &[&str]) -> Map<String, Value> {
    let mut raws = Map::new();
    let by: Map<String, Value> = ids.iter().map(|i| ((*i).to_string(), json!({ "v": i }))).collect();
    raws.insert("aregoland_space_appearance".into(), Value::Object(by.clone()));
    raws.insert("aregoland_space_index_files".into(), json!(ids.iter().map(|i| json!({ "space_id": i })).collect::<Vec<_>>()));
    raws.insert("aregoland_succession_notices".into(), Value::Object(ids.iter().map(|i| (format!("{i}:x"), json!(1))).collect()));
    raws.insert("aregoland_spaces_order".into(), json!(ids));
    for i in ids {
        raws.insert(format!("aregoland_space_delegation:{i}"), json!(1));
        raws.insert(format!("aregoland_space_delegation:{i}:f"), json!(1));
        raws.insert(format!("aregoland_space_tiles_{i}"), json!([1]));
    }
    raws
}

#[test]
fn a_purge_takes_exactly_its_house() {
    let mut m = model();
    let raws = stores(&["a", "ab", "a:b", "b"]);
    let p = plan(&mut m, "a", Value::Null, &raws);
    let appearance = written(&p, "aregoland_space_appearance").unwrap();
    let mut kept: Vec<String> = appearance.as_object().unwrap().keys().cloned().collect();
    kept.sort();
    assert_eq!(kept, ["a:b", "ab", "b"]);
    assert_eq!(written(&p, "aregoland_space_index_files").unwrap(), json!([{ "space_id": "ab" }, { "space_id": "a:b" }, { "space_id": "b" }]));
    let mut notices: Vec<String> = written(&p, "aregoland_succession_notices").unwrap().as_object().unwrap().keys().cloned().collect();
    notices.sort();
    // `a:b:x` starts with `a:` — read as house `a`'s entry and taken, as the web does.
    assert_eq!(notices, ["ab:x", "b:x"]);
    let dropped: Vec<String> = p["actions"].as_array().unwrap().iter().filter(|a| a.get("drop").is_some()).map(|a| a["key"].as_str().unwrap().to_string()).collect();
    assert!(dropped.contains(&"aregoland_space_delegation:a".into()) && dropped.contains(&"aregoland_space_delegation:a:f".into()));
    // `a:b` is a house of its own whose key starts with `a:`: a delegation key
    // `<prefix>:a:b` reads as house `a` with folder `b` — the web's rule, kept.
    assert!(!dropped.iter().any(|k| k == "aregoland_space_delegation:ab" || k == "aregoland_space_delegation:b"));
    assert!(dropped.contains(&"aregoland_space_tiles_a".into()) && !dropped.iter().any(|k| k.starts_with("aregoland_space_tiles_a") && k != "aregoland_space_tiles_a"));
}

#[test]
fn records_naming_the_house_elsewhere_stay() {
    let mut m = model();
    let mut raws = Map::new();
    raws.insert("aregoland_space_index_files".into(), json!([{ "houseId": "s" }, { "space": "s" }, { "space_id": ["s"] }, { "space_id": "s" }, "s", null]));
    raws.insert("aregoland_booking_templates".into(), json!([{ "id": "t-s", "spaceId": "s" }, { "id": "t-o", "spaceId": "o" }]));
    raws.insert("aregoland_booking_requests".into(), json!([{ "templateId": "t-o" }, { "templateId": "t-s" }, { "template": "t-s" }]));
    raws.insert("aregoland_space_report_seen".into(), json!({ "r-s": 1, "r-o": 1 }));
    let space = json!({ "id": "s", "reports": [{ "id": "r-s" }] });
    let p = plan(&mut m, "s", space, &raws);
    assert_eq!(written(&p, "aregoland_space_index_files").unwrap(), json!([{ "houseId": "s" }, { "space": "s" }, { "space_id": ["s"] }, "s", null]));
    assert_eq!(written(&p, "aregoland_booking_requests").unwrap(), json!([{ "templateId": "t-o" }, { "template": "t-s" }]));
    assert_eq!(written(&p, "aregoland_space_report_seen").unwrap(), json!({ "r-o": 1 }));
}

#[test]
fn the_channels_come_from_the_state_not_the_keys() {
    let mut m = model();
    let mut raws = Map::new();
    raws.insert("aregoland_space_chats".into(), json!({ "ch-global-s": [{ "mediaId": "m1" }], "ch-x": [{ "id": "a", "fileHash": "h", "mediaId": "m2" }], "ch-s-lookalike": [{ "mediaId": "m3" }] }));
    let space = json!({ "id": "s", "channels": [{ "id": "ch-global-s" }], "rooms": [{ "id": "r", "channels": [{ "id": "ch-x" }] }] });
    let p = plan(&mut m, "s", space, &raws);
    assert_eq!(written(&p, "aregoland_space_chats").unwrap(), json!({ "ch-s-lookalike": [{ "mediaId": "m3" }] }));
    assert_eq!(p["mediaIds"], json!(["m1", "m2"]));
    assert_eq!(p["transfers"], json!([["ch-x", "a"]]));
}

#[test]
fn the_guard_holds_a_house_once_and_lets_it_go_wholly() {
    use aregoland_core::doors::LocalKey;
    use aregoland_core::store::Store;
    let store = Arc::new(MemoryStore::default());
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) });
    let guard = |s: &MemoryStore| s.get(&LocalKey::known("aregoland_deleted_spaces").unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
    for _ in 0..3 {
        run(&mut m, "markSpaceDeleted", json!({ "spaceId": "s" }), true);
    }
    run(&mut m, "markSpaceDeleted", json!({ "spaceId": "t" }), true);
    assert_eq!(guard(&store).as_deref(), Some(r#"["s","t"]"#));
    // A question never writes.
    run(&mut m, "markSpaceDeleted", json!({ "spaceId": "u" }), false);
    assert_eq!(guard(&store).as_deref(), Some(r#"["s","t"]"#));
    // The plan never touches the guard.
    let p = plan(&mut m, "s", Value::Null, &Map::new());
    assert!(p["actions"].as_array().unwrap().iter().all(|a| a["key"] != "aregoland_deleted_spaces"));
    // A guard written twice by an older version: released wholly.
    store.put(&LocalKey::known("aregoland_deleted_spaces").unwrap(), br#"["s","t","s"]"#).unwrap();
    run(&mut m, "allowSpaceAgain", json!({ "spaceId": "s" }), true);
    assert_eq!(guard(&store).as_deref(), Some(r#"["t"]"#));
    // A broken guard is never released into a different list.
    store.put(&LocalKey::known("aregoland_deleted_spaces").unwrap(), b"{broken").unwrap();
    run(&mut m, "allowSpaceAgain", json!({ "spaceId": "t" }), true);
    assert_eq!(guard(&store).as_deref(), Some("{broken"));
}

#[test]
fn the_farewell_never_comes_from_the_founder_nor_goes_to_me() {
    let mut m = model();
    let spaces = json!([
        { "id": "h1", "founderId": "me", "members": [{ "deviceId": "me", "role": "member" }, { "deviceId": "o" }] },
        { "id": "h2", "founderId": "f", "members": [{ "deviceId": "me", "role": "founder" }, { "deviceId": "o" }] },
        { "id": "h3", "founderId": "f", "members": [{ "deviceId": "f", "role": "founder" }, { "deviceId": "me" }, { "deviceId": "me" }, { "deviceId": "aregoland" }] },
        { "id": "h4", "founderId": "f", "members": [{ "deviceId": "f", "role": "founder" }, { "deviceId": "me" }, { "deviceId": "o" }] },
    ]);
    let plans = run(&mut m, "planSpaceFarewell", json!({ "spaces": spaces, "myDeviceId": "me", "nowMs": 1_792_584_000_000_i64 }), false);
    let ids: Vec<&str> = plans.as_array().unwrap().iter().map(|p| p["spaceId"].as_str().unwrap()).collect();
    assert_eq!(ids, ["h3", "h4"]);
    for p in plans.as_array().unwrap() {
        assert!(!p["recipients"].as_array().unwrap().iter().any(|r| r == "me" || r == "aregoland"));
        assert!(!p["space"]["members"].as_array().unwrap().iter().any(|r| r["deviceId"] == "me"));
        assert!(p["space"]["removedMembers"].as_array().unwrap().iter().any(|t| t["deviceId"] == "me"));
    }
}

#[test]
fn floods_and_deep_nesting_stay_bounded() {
    let mut m = model();
    let mut raws = Map::new();
    raws.insert("aregoland_space_index_files".into(), json!((0..50_000).map(|i| json!({ "space_id": if i % 2 == 0 { "s" } else { "o" } })).collect::<Vec<_>>()));
    raws.insert("aregoland_sender_keys".into(), Value::Object((0..20_000).map(|i| (format!("ch-{i}"), json!(1))).collect()));
    let channels: Vec<Value> = (0..20_000).map(|i| json!({ "id": format!("ch-{i}") })).collect();
    let mut rooms = json!({ "id": "r-deep" });
    for i in 0..200 {
        rooms = json!({ "id": format!("r-{i}"), "rooms": [rooms] });
    }
    let space = json!({ "id": "s", "channels": channels, "rooms": [rooms] });
    let t = std::time::Instant::now();
    let p = plan(&mut m, "s", space, &raws);
    assert_eq!(written(&p, "aregoland_space_index_files").unwrap().as_array().unwrap().len(), 25_000);
    assert_eq!(written(&p, "aregoland_sender_keys").unwrap(), json!({}));
    assert!(p["actions"].as_array().unwrap().iter().any(|a| a["key"] == "aregoland_mls_welcome_pending_r-deep"));
    assert!(t.elapsed().as_secs() < 60, "took {:?}", t.elapsed());
}
