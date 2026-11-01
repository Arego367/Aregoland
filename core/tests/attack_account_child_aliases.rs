//! Attacks on the account card's child aliases part (3900ag): the ids a
//! child is known under decide whose devices count as the child's, so a
//! bent row must not widen them — a sister device must not swap a child's
//! AL-ID and so hang another person's devices on the child, a blank group or
//! AL-ID must not join every child that has none, a bent store must not run
//! the join or the memory past their caps; and the cloud log must never show
//! a self-determined child's services to the guardian, nor keep texts longer
//! than its bounds.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_570_400_000) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "childAliases": q })).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "childAliases": a })).unwrap()
}

fn aliases(m: &AppModel, child: &str) -> Vec<String> {
    serde_json::from_value(ask(m, json!({ "q": "aliases", "child": child }))).unwrap()
}

#[test]
fn a_sister_device_cannot_swap_a_childs_al_id() {
    let (mut m, store) = rig();
    // The evil person's device row: group EVIL, AL-ID AL-EVIL.
    store.put(&keys::AREGOLAND_LINKED_CHILDREN, br#"[{"childId":"EVIL-DEV","groupId":"EVIL","alId":"AL-EVIL"}]"#).unwrap();
    act(&mut m, json!({ "op": "remember", "rows": r#"[{"childId":"A","groupId":"A","alId":"AL-1"}]"# }));
    let before = store.get(&keys::AREGOLAND_CHILD_ALIAS_MEMORY).unwrap();
    let out = act(&mut m, json!({ "op": "merge", "item": r#"{"childId":"A","groups":["A","EVIL"],"alId":"AL-EVIL"}"# }));
    assert_eq!(out["merged"], json!(false), "another AL-ID is another person");
    assert_eq!(store.get(&keys::AREGOLAND_CHILD_ALIAS_MEMORY).unwrap(), before, "nothing of it is kept");
    assert!(!aliases(&m, "A").contains(&"EVIL-DEV".to_string()), "the evil device never counts as the child's");
}

#[test]
fn a_blank_group_or_al_id_joins_nobody() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_LINKED_CHILDREN, br#"[{"childId":"X","groupId":" ","alId":" "},{"childId":"Y","groupId":"","alId":""},{"childId":"Z","alId":"\t"}]"#).unwrap();
    for c in ["X", "Y", "Z"] {
        assert_eq!(aliases(&m, c), vec![c.to_string()], "{c} stands alone");
    }
    let hinted: Vec<String> = serde_json::from_value(ask(&m, json!({ "q": "aliases", "child": "Q", "group": " ", "alId": " " }))).unwrap();
    assert_eq!(hinted, vec!["Q".to_string()], "a blank hint joins nobody");
}

#[test]
fn a_bent_store_never_runs_past_the_caps() {
    let (mut m, store) = rig();
    let rows: Vec<Value> = (0..500).map(|i| json!({ "childId": format!("D{i}"), "groupId": "G" })).collect();
    store.put(&keys::AREGOLAND_LINKED_CHILDREN, json!(rows).to_string().as_bytes()).unwrap();
    assert_eq!(aliases(&m, "D0").len(), 32, "at most 32 ids per child");
    act(&mut m, json!({ "op": "remember", "rows": json!(rows).to_string() }));
    let memory: Vec<Value> = serde_json::from_str(ask(&m, json!({ "q": "memory" })).as_str().unwrap()).unwrap();
    assert_eq!(memory.len(), 200, "at most 200 remembered children");
}

#[test]
fn a_self_determined_childs_services_never_show_and_texts_stay_bounded() {
    let (mut m, _store) = rig();
    let sd = json!(["S"]);
    act(&mut m, json!({ "op": "cloudAdd", "notice": r#"{"childId":"S","provider":"drive","label":"secret"}"#, "id": "s1", "selfDetermined": sd }));
    let long = "x".repeat(1000);
    act(&mut m, json!({ "op": "cloudAdd", "notice": json!({ "childId": "A", "provider": long, "label": long }).to_string(), "id": "a1", "selfDetermined": sd }));
    let log: Vec<Value> = serde_json::from_str(ask(&m, json!({ "q": "cloudLog", "selfDetermined": sd })).as_str().unwrap()).unwrap();
    assert!(log.iter().all(|e| e["childId"] != json!("S")), "the self-determined child's notice is not shown");
    let a = log.iter().find(|e| e["id"] == json!("a1")).unwrap();
    assert_eq!(a["provider"].as_str().unwrap().len(), 32);
    assert_eq!(a["label"].as_str().unwrap().len(), 200);
    // Removing another id leaves the entry where it is.
    act(&mut m, json!({ "op": "cloudRemove", "id": "s1x", "selfDetermined": sd }));
    let log: Vec<Value> = serde_json::from_str(ask(&m, json!({ "q": "cloudLog", "selfDetermined": sd })).as_str().unwrap()).unwrap();
    assert!(log.iter().any(|e| e["id"] == json!("a1")));
}
