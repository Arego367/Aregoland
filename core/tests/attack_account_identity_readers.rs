//! Attacks on the identity record's readers and writers outside identity.ts
//! (3906a, card 2 rest part 1). What an attacker controls here: the server's
//! account answer (claimed guardians, foreign and forged ids, a replayed
//! answer), a profile received over the own-device sync (a name that is no
//! text, an over-long one, one that tries to carry other members), and a
//! garbled, edited or over-long record on the disk. The record holds the
//! device's key pair and the guardian list that unlocks a child's safety
//! reports — none of these ways may touch either.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "0123456789abcdef01234567";
const G1: &str = "111111111111111111111111";
const STRANGER: &str = "999999999999999999999999";
const SECRET_D: &str = "c2VjcmV0LXByaXZhdGUtc2NhbGFyLWQtb2YtdGhpcy1kZXZpY2U";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    notices: Arc<AtomicUsize>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let changes = Changes::new();
    let notices = Arc::new(AtomicUsize::new(0));
    let n = notices.clone();
    changes.subscribe(move |c| {
        if c == Card::Account {
            n.fetch_add(1, Ordering::SeqCst);
        }
    });
    let cx = Context { store: store.clone(), world: World::Test, changes, clock: Clock::fixed(1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store, notices }
}

fn record(extra: &str) -> String {
    format!(r#"{{"deviceId":"{ME}","displayName":"Ada","publicKeyJwk":{{"kty":"EC"}},"privateKeyJwk":{{"kty":"EC","d":"{SECRET_D}"}}{extra}}}"#)
}

impl Rig {
    fn put(&self, text: &str) {
        self.store.put(&keys::AREGOLAND_IDENTITY, text.as_bytes()).unwrap();
    }
    fn stored(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_IDENTITY).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn parsed(&self) -> Value {
        serde_json::from_str(&self.stored().unwrap()).unwrap()
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "identity": a })).map_err(|e| e.to_string())
    }
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "identity": q })).map_err(|e| e.to_string())
    }
}

#[test]
fn a_server_answer_makes_no_stranger_a_guardian() {
    let mut r = rig();
    r.put(&record(&format!(r#","is_child":true,"guardians":["{G1}"]"#)));
    // Forged and foreign ids, a non-text one, an empty one: none anchored here.
    let wrote = r.act(json!({ "op": "restoreChild", "guardians": [STRANGER, 5, null, "", {"id": G1}], "anchors": [G1] })).unwrap();
    assert_eq!(wrote, json!(false), "nothing new: the flag stands, no anchored guardian is missing");
    assert_eq!(r.parsed()["guardians"], json!([G1]));
    // A stranger the server names alone does not replace the anchored list.
    let wrote = r.act(json!({ "op": "restoreChild", "guardians": [STRANGER], "anchors": [G1] })).unwrap();
    assert_eq!(wrote, json!(false));
    assert_eq!(r.parsed()["guardians"], json!([G1]));
    // An anchor list claimed with the stranger in it is the web's word, not the server's:
    // the stranger is taken only where the device itself anchored him.
    r.put(&record(r#","is_child":false"#));
    r.act(json!({ "op": "restoreChild", "guardians": [STRANGER, G1], "anchors": [G1] })).unwrap();
    assert_eq!(r.parsed()["guardians"], json!([G1]));
    assert_eq!(r.parsed()["is_child"], json!(true), "the server may lock");
    assert_eq!(r.parsed()["privateKeyJwk"]["d"], json!(SECRET_D), "the key pair stays");
}

#[test]
fn a_replayed_server_answer_writes_once() {
    let mut r = rig();
    r.put(&record(""));
    let answer = json!({ "op": "restoreChild", "guardians": [G1], "anchors": [G1] });
    assert_eq!(r.act(answer.clone()).unwrap(), json!(true));
    let after = r.stored();
    let notices = r.notices.load(Ordering::SeqCst);
    for _ in 0..5 {
        assert_eq!(r.act(answer.clone()).unwrap(), json!(false), "the same answer again changes nothing");
    }
    assert_eq!(r.stored(), after);
    assert_eq!(r.notices.load(Ordering::SeqCst), notices, "no change notice for a replay");
}

#[test]
fn no_server_answer_frees_a_child() {
    let mut r = rig();
    r.put(&record(&format!(r#","is_child":true,"guardians":["{G1}"]"#)));
    // `restoreChild` only ever sets the flag; there is no way to clear it here.
    r.act(json!({ "op": "restoreChild", "guardians": [], "anchors": [] })).unwrap();
    assert_eq!(r.parsed()["is_child"], json!(true));
    assert_eq!(r.parsed()["guardians"], json!([G1]), "an empty answer does not empty the list");
    // An edited record that says „no child" in another member still locks.
    r.put(&record(r#","is_child":false,"accountType":"child""#));
    assert_eq!(r.ask(json!({ "q": "childFlag" })).unwrap(), json!(true));
    assert_eq!(r.ask(json!({ "q": "childFlag", "loose": true })).unwrap(), json!(true));
    // Extra members in the action are refused, not ignored.
    assert!(r.act(json!({ "op": "restoreChild", "guardians": [G1], "anchors": [G1], "isChild": false })).is_err());
    assert!(r.ask(json!({ "q": "childFlag", "strict": false })).is_err());
}

#[test]
fn a_received_name_carries_nothing_else() {
    let mut r = rig();
    r.put(&record(r#","is_child":true"#));
    // A name that tries to be members: stored as the name's value, nothing merged.
    let forged = json!({ "is_child": false, "deviceId": STRANGER, "privateKeyJwk": null });
    assert_eq!(r.act(json!({ "op": "syncName", "name": forged })).unwrap(), json!(true));
    let v = r.parsed();
    assert_eq!(v["deviceId"], json!(ME));
    assert_eq!(v["is_child"], json!(true));
    assert_eq!(v["privateKeyJwk"]["d"], json!(SECRET_D));
    assert_eq!(v["displayName"], forged);
    // An over-long name (1 MiB) is the profile's own: it goes in, nothing else moves.
    let long = "x".repeat(1 << 20);
    assert_eq!(r.act(json!({ "op": "syncName", "name": long })).unwrap(), json!(true));
    let v = r.parsed();
    assert_eq!(v["displayName"].as_str().unwrap().len(), 1 << 20);
    assert_eq!(v["privateKeyJwk"]["d"], json!(SECRET_D));
    // The same name again writes nothing (a replayed profile).
    assert_eq!(r.act(json!({ "op": "syncName", "name": long })).unwrap(), json!(false));
    // A clear takes the name and only the name.
    assert_eq!(r.act(json!({ "op": "clearSyncedName" })).unwrap(), json!(true));
    let v = r.parsed();
    assert_eq!(v["displayName"], json!(""));
    assert_eq!(v["deviceId"], json!(ME));
    assert_eq!(v["is_child"], json!(true));
    assert_eq!(v["privateKeyJwk"]["d"], json!(SECRET_D));
}

#[test]
fn no_device_id_shows_as_a_name() {
    let r = rig();
    for name in [ME, STRANGER, " 0123456789AB ", "AC-12-34-ab"] {
        r.put(&record("").replace("\"Ada\"", &format!("\"{name}\"")));
        assert_eq!(r.ask(json!({ "q": "avatarName", "named": false })).unwrap(), Value::Null, "{name}");
        assert_eq!(r.ask(json!({ "q": "shareName" })).unwrap(), json!(""), "a device id never leaves as a shared name: {name}");
    }
    let mut r = rig();
    r.put(&record("").replace("\"Ada\"", &format!("\"{STRANGER}\"")));
    assert_eq!(r.act(json!({ "op": "clearSyncedName" })).unwrap(), json!(false), "a device id is no name to clear");
}

#[test]
fn garbled_and_over_long_records_are_read_as_nothing() {
    let mut r = rig();
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let long = format!(r#"{{"deviceId":"{ME}","pad":"{}","is_child":true}}"#, "y".repeat(4 << 20));
    for bad in ["kaputt", "{", "null", "5", "\"text\"", "\u{0}", ""] {
        r.put(bad);
        let before = r.stored();
        assert_eq!(r.ask(json!({ "q": "childFlag" })).unwrap(), json!(false), "{}", &bad[..bad.len().min(20)]);
        assert_eq!(r.ask(json!({ "q": "nameText" })).unwrap(), json!(""));
        let _ = r.ask(json!({ "q": "deviceIdRaw" })).unwrap();
        assert_eq!(r.act(json!({ "op": "clearSyncedName" })).unwrap(), json!(false));
        assert_eq!(r.act(json!({ "op": "restoreChild", "guardians": [G1], "anchors": [G1] })).unwrap(), json!(false));
        assert_eq!(r.stored(), before, "a garbled record is left alone");
    }
    // 100,000 levels deep: read without a crash; an array is no child, and
    // writing the flag onto it (as the web did) leaves its bytes as they were.
    r.put(&deep);
    assert_eq!(r.ask(json!({ "q": "childFlag" })).unwrap(), json!(false));
    assert_eq!(r.ask(json!({ "q": "deviceIdRaw" })).unwrap(), Value::Null);
    r.act(json!({ "op": "restoreChild", "guardians": [G1], "anchors": [G1] })).unwrap();
    assert_eq!(r.stored().as_deref(), Some(deep.as_str()));
    // A lone surrogate in the id is kept byte for byte.
    r.put(r#"{"deviceId":"\ud800","displayName":"Ada"}"#);
    r.act(json!({ "op": "clearSyncedName" })).unwrap();
    assert_eq!(r.stored().as_deref(), Some(r#"{"deviceId":"\ud800","displayName":""}"#));
    r.put(&long);
    assert_eq!(r.ask(json!({ "q": "childFlag" })).unwrap(), json!(true));
    assert_eq!(r.ask(json!({ "q": "deviceIdRaw" })).unwrap(), json!(ME));
}
