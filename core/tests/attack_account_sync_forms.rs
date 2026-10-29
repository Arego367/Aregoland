//! Attacks on the own-device sync's sent forms through card 2's face (part
//! `sync`, 3996e): a forged or bit-flipped envelope, an envelope replayed under
//! another `ob` or moved to another sender, one that names a foreign sender on
//! this line, a receipt for another pair or sealed with another key, an
//! over-long or broken frame, the previous key after the grace or after it was
//! dropped, a seal without a key. None of it may open, be acked or panic.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_793_300_000_000;
const EUDI: &str = "a1b2c3";
const SECRET: &str = "secret-now";
const PREV: &str = "secret-before";
const ME: &str = "AL-ME";
const PEER: &str = "AL-PEER";
const IV: &str = "000102030405060708090a0b";

fn rig() -> (AppModel, Arc<MemoryStore>, Arc<AtomicI64>) {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    (m, store, now)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "sync": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "sync": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
}

fn keys_for(m: &mut AppModel, secret: &str) {
    act(m, json!({ "op": "keys", "eudi": EUDI, "secret": secret }));
}

/// An envelope PEER sealed for the outbox entry `ob`.
fn sealed(m: &AppModel, id: &str, ob: Option<&str>) -> String {
    let mut q = json!({ "q": "envelope", "sender": PEER, "event": r#"{"type":"sync_change","pot":"contacts","op":"upsert","id":"c1"}"#, "id": id, "iv": IV });
    if let Some(ob) = ob {
        q["ob"] = json!(ob);
    }
    ask(m, q).as_str().unwrap().to_string()
}

fn open(m: &mut AppModel, raw: &str, from: &str) -> Value {
    act(m, json!({ "op": "open", "own": ME, "from": from, "raw": raw }))
}

fn edit(raw: &str, f: impl FnOnce(&mut serde_json::Map<String, Value>)) -> String {
    let mut v: Value = serde_json::from_str(raw).unwrap();
    f(v.as_object_mut().unwrap());
    v.to_string()
}

#[test]
fn a_forged_or_flipped_envelope_does_not_open() {
    let (mut m, _, _) = rig();
    keys_for(&mut m, SECRET);
    let raw = sealed(&m, "e1", Some("e1"));
    assert_eq!(open(&mut m, &raw, PEER)["result"], json!("ok"), "counter-probe: the honest one opens");
    let w: Value = serde_json::from_str(&raw).unwrap();
    let ct = w["ciphertext"].as_str().unwrap();
    for i in [0, ct.len() / 2, ct.len() - 3] {
        let mut b = ct.as_bytes().to_vec();
        b[i] = if b[i] == b'A' { b'B' } else { b'A' };
        let bent = edit(&raw, |o| { o.insert("ciphertext".into(), json!(String::from_utf8(b).unwrap())); });
        let o = open(&mut m, &bent, PEER);
        assert_eq!(o["result"], json!("failed"), "byte {i}");
        assert!(o.get("plain").is_none());
    }
    // Sealed with a key this account does not hold.
    let (mut other, _, _) = rig();
    keys_for(&mut other, "another-account");
    let foreign = sealed(&other, "e2", Some("e2"));
    assert_eq!(open(&mut m, &foreign, PEER)["result"], json!("failed"));
}

#[test]
fn a_replay_under_another_ob_or_id_is_a_binding_mismatch() {
    let (mut m, _, _) = rig();
    keys_for(&mut m, SECRET);
    let raw = sealed(&m, "e1", Some("e1"));
    for bent in [
        edit(&raw, |o| { o.insert("ob".into(), json!("someone-elses-entry")); }),
        edit(&raw, |o| { o.remove("ob"); }),
        edit(&raw, |o| { o.insert("id".into(), json!("e9")); }),
    ] {
        let o = open(&mut m, &bent, PEER);
        assert_eq!(o["result"], json!("binding"), "{bent}");
        assert!(o.get("plain").is_none(), "no event leaves a moved ciphertext");
    }
    let volatile = sealed(&m, "v1", None);
    let given_ob = edit(&volatile, |o| { o.insert("ob".into(), json!("v1")); });
    assert_eq!(open(&mut m, &given_ob, PEER)["result"], json!("binding"), "a live-only change cannot be given an outbox entry");
}

#[test]
fn a_foreign_sender_on_this_line_is_refused() {
    let (mut m, _, _) = rig();
    keys_for(&mut m, SECRET);
    let raw = sealed(&m, "e1", Some("e1"));
    assert_eq!(open(&mut m, &raw, "AL-OTHER-LINE")["result"], json!("refused"), "the sender is the line, not the packet");
    let moved = edit(&raw, |o| { o.insert("sender".into(), json!("AL-OTHER")); });
    assert_eq!(open(&mut m, &moved, "AL-OTHER")["result"], json!("binding"), "moved to another sender's name");
    let echo = act(&mut m, json!({ "op": "open", "own": PEER, "from": PEER, "raw": raw }));
    assert_eq!(echo["result"], json!("refused"), "an own echo");
    let typed = edit(&raw, |o| { o.insert("ob".into(), json!(5)); });
    assert_eq!(open(&mut m, &typed, PEER)["result"], json!("refused"), "an `ob` that is no string");
}

#[test]
fn over_long_and_broken_frames_never_panic() {
    let (mut m, _, _) = rig();
    keys_for(&mut m, SECRET);
    let raw = sealed(&m, "e1", Some("e1"));
    let huge = edit(&raw, |o| { o.insert("ciphertext".into(), json!("A".repeat(8 << 20))); });
    assert_eq!(open(&mut m, &huge, PEER)["result"], json!("failed"));
    let long_id = edit(&raw, |o| { o.insert("id".into(), json!("x".repeat(1 << 20))); });
    assert_eq!(open(&mut m, &long_id, PEER)["result"], json!("binding"));
    for bent in ["", "{", "[]", "null", "5", "{\"id\":\"e\"}", &"[".repeat(100_000), &format!("{{\"id\":\"e\",\"sender\":\"{PEER}\",\"iv\":\"%%\",\"ciphertext\":\"%%\"}}")] {
        let r = open(&mut m, bent, PEER)["result"].clone();
        assert!(r == json!("refused") || r == json!("failed"), "{}: {r}", &bent[..bent.len().min(30)]);
        assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": bent })), Value::Null);
    }
    for bad_iv in ["", "00", "zz0102030405060708090a0b", &"00".repeat(13)] {
        assert!(m.query(Card::Account, json!({ "sync": { "q": "envelope", "sender": ME, "event": "{}", "id": "i", "iv": bad_iv } })).is_err(), "IV {bad_iv:?}");
    }
}

#[test]
fn a_receipt_counts_only_for_its_pair_and_key() {
    let (mut m, _, _) = rig();
    keys_for(&mut m, SECRET);
    let ack = |m: &AppModel, own: &str, to: &str| ask(m, json!({ "q": "ack", "own": own, "to": to, "ob": "ob-1", "iv": IV })).as_str().unwrap().to_string();
    let honest = ack(&m, PEER, ME);
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": honest })), json!("ob-1"), "counter-probe");
    let to_other = ack(&m, PEER, "AL-SIBLING");
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": to_other })), Value::Null, "replayed towards another sibling");
    let from_other = ack(&m, "AL-THIRD", ME);
    let relabelled = edit(&from_other, |o| { o.insert("sender".into(), json!(PEER)); });
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": relabelled })), Value::Null, "another device's receipt on this line");
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": "AL-THIRD", "raw": honest })), Value::Null, "on another line");
    let (mut other, _, _) = rig();
    keys_for(&mut other, "another-account");
    let forged = ack(&other, PEER, ME);
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": forged })), Value::Null, "sealed without the sync key");
}

#[test]
fn the_previous_key_never_seals_and_ends_with_the_grace() {
    let (mut m, store, now) = rig();
    // A sibling still on the previous secret.
    let (mut old, _, _) = rig();
    keys_for(&mut old, PREV);
    let old_env = sealed(&old, "p1", Some("p1"));
    let old_ack = ask(&old, json!({ "q": "ack", "own": PEER, "to": ME, "ob": "ob-p", "iv": IV })).as_str().unwrap().to_string();
    store.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV, PREV.as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, T0.to_string().as_bytes()).unwrap();
    act(&mut m, json!({ "op": "keys", "eudi": EUDI, "secret": SECRET, "prev": PREV }));
    assert_ne!(sealed(&m, "p1", Some("p1")), old_env, "this device seals with the current key only");
    assert_eq!(open(&mut m, &old_env, PEER)["result"], json!("ok"));
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": old_ack })), json!("ob-p"));
    // Dropped by the rotation's end (1531): gone at once, the store untouched.
    act(&mut m, json!({ "op": "dropPrev" }));
    assert_eq!(open(&mut m, &old_env, PEER)["result"], json!("failed"));
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": old_ack })), Value::Null);
    // Set again, then the grace runs out: the receipt is refused too.
    act(&mut m, json!({ "op": "keys", "eudi": EUDI, "secret": SECRET, "prev": PREV }));
    now.store(T0 + 14 * 24 * 60 * 60_000 + 1, Ordering::SeqCst);
    assert_eq!(act(&mut m, json!({ "op": "openAck", "own": ME, "from": PEER, "raw": old_ack })), Value::Null);
    // The same secret as now is no previous key.
    act(&mut m, json!({ "op": "keys", "eudi": EUDI, "secret": SECRET, "prev": SECRET }));
    assert_eq!(open(&mut m, &old_env, PEER)["result"], json!("failed"));
}

#[test]
fn without_keys_nothing_is_sealed_or_opened() {
    let (mut m, _, _) = rig();
    keys_for(&mut m, SECRET);
    let raw = sealed(&m, "e1", Some("e1"));
    act(&mut m, json!({ "op": "forget" }));
    assert_eq!(ask(&m, json!({ "q": "envelope", "sender": ME, "event": "{}", "id": "i", "iv": IV })), Value::Null);
    assert_eq!(ask(&m, json!({ "q": "ack", "own": ME, "to": PEER, "ob": "o", "iv": IV })), Value::Null);
    assert_eq!(open(&mut m, &raw, PEER)["result"], json!("noKey"), "a new manager holds no key until it starts");
}
