//! The native app's store read (card 0 part `local`, cover 4477w): it answers
//! the stored text of a declared key or null, a family member as well; a name
//! the declared list does not know and a secret key are refused, never read.

#![cfg(not(target_arch = "wasm32"))]

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_700_000_000) };
    (AppModel::new(cx), store)
}

fn get(m: &AppModel, key: &str) -> Result<Value, String> {
    m.query(Card::App, json!({ "local": { "q": "get", "key": key } })).map_err(|e| e.to_string())
}

#[test]
fn a_declared_key_answers_its_text_or_null() {
    let (m, store) = rig();
    assert_eq!(get(&m, "aregoland_call_log").unwrap(), Value::Null);
    let log = r#"[{"contactId":"abc","direction":"missed","timestamp":1}]"#;
    store.put(&keys::AREGOLAND_CALL_LOG, log.as_bytes()).unwrap();
    assert_eq!(get(&m, "aregoland_call_log").unwrap(), json!(log));
}

#[test]
fn a_family_member_is_read_too() {
    let (m, store) = rig();
    let key = LocalKey::known("aregoland.callCapTicket.v1.someone").expect("declared family");
    store.put(&key, b"ticket").unwrap();
    assert_eq!(get(&m, "aregoland.callCapTicket.v1.someone").unwrap(), json!("ticket"));
}

#[test]
fn an_undeclared_name_and_a_secret_key_are_refused() {
    let (m, store) = rig();
    let e = get(&m, "aregoland_made_up").unwrap_err();
    assert!(e.contains("not declared"), "{e}");
    // The bare family prefix is no member either.
    assert!(get(&m, "aregoland.callCapTicket.v1.").is_err());
    store.put(&keys::AREGOLAND_ACCOUNT_RECOVERY_KEY, b"material").unwrap();
    let e = get(&m, "aregoland_account_recovery_key").unwrap_err();
    assert!(e.contains("secret"), "{e}");
}

#[test]
fn a_value_that_is_not_utf8_is_read_lossily() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_CALL_LOG, &[0x5b, 0xff, 0x5d]).unwrap();
    assert_eq!(get(&m, "aregoland_call_log").unwrap(), json!("[\u{fffd}]"));
}
