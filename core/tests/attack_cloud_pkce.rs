//! Attacks on the Google login's secrets (3835i, card 10): the pending
//! login's verifier is given only for its own state, once, and never after 15
//! minutes; the wallet's list of Google accounts never carries a token.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::json;

const T0: i64 = 1_792_929_600_000;

fn model() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| T0) };
    (AppModel::new(cx), store)
}

#[test]
fn the_verifier_goes_only_to_its_own_state_once_and_not_late() {
    let (mut m, store) = model();
    let pending = format!(r#"{{"state":"own","codeVerifier":"SECRET-VERIFIER","createdAt":{T0}}}"#);
    let consume = |m: &mut AppModel, state: &str, now: i64| m.act(Card::Cloud, json!({ "pkce": { "op": "consume", "state": state, "now": now } })).unwrap();
    m.act(Card::Cloud, json!({ "pkce": { "op": "remember", "pending": pending } })).unwrap();
    // Another return (another tab, a crafted link) gets nothing and leaves it.
    assert!(consume(&mut m, "foreign", T0).is_null());
    assert!(store.get(&keys::AREGOLAND_CLOUDOAUTHPKCE_PENDING_V1).unwrap().is_some());
    // Late: the verifier is dropped, not given.
    assert!(consume(&mut m, "own", T0 + 15 * 60_000 + 1).is_null(), "a verifier older than 15 minutes was given");
    assert!(store.get(&keys::AREGOLAND_CLOUDOAUTHPKCE_PENDING_V1).unwrap().is_none(), "the expired verifier stayed stored");
    // In time: once.
    m.act(Card::Cloud, json!({ "pkce": { "op": "remember", "pending": pending } })).unwrap();
    assert!(consume(&mut m, "own", T0 + 60_000).as_str().unwrap().contains("SECRET-VERIFIER"));
    assert!(consume(&mut m, "own", T0 + 60_000).is_null(), "a pending login was given twice");
}

#[test]
fn the_wallet_list_carries_no_token() {
    let (mut m, _) = model();
    m.act(Card::Cloud, json!({ "pkce": { "op": "add", "uuid": "g-1", "label": "Drive", "tokens": r#"{"refresh_token":"SECRET-RT","access_token":"SECRET-AT","expires_at":1}"#, "clientId": "c", "scope": "s" } })).unwrap();
    let list = m.query(Card::Cloud, json!({ "pkce": { "q": "list" } })).unwrap();
    let list = list.as_str().unwrap();
    assert!(list.contains("account:g-1"));
    assert!(!list.contains("SECRET"), "the wallet list carries a token: {list}");
}
