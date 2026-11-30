//! Attacks on the roster shared with contacts (3906p, card 2 rest part 3b).
//! A contact's roster decides where a call, a chat fan-out and a child's
//! report go, and which devices count as that person's; the attested ids
//! carry permissions (1500). What an attacker controls: a received list (too
//! long, stamped far ahead, an older version replayed, devices foreign to the
//! list claimed as proven, private key members slipped into the signed form),
//! the stored record on the disk, names for a contact's devices, and extra
//! members in a question. Signatures are checked on the web before; these are
//! the rules behind them.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;
const C: &str = "b57a6da772ba97ca36a7c4a6";
const D1: &str = "76440e38104750fdf8c41a14";
const FOREIGN: &str = "27ef52af6ed664300ad1f49a";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

fn dev(id: &str) -> String {
    format!(r#"{{"deviceId":"{id}","publicKeyJwk":{{"kty":"EC","crv":"P-256","x":"X{id}","y":"Y"}},"isMain":false,"updatedAt":"{}"}}"#, iso(T0))
}

fn msg(devices: &[String], updated: i64, extra: &str) -> String {
    format!(r#"{{"devices":[{}],"updatedAt":"{}"{extra}}}"#, devices.join(","), iso(updated))
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "rosters": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "rosters": a })).map_err(|e| e.to_string())
    }
    fn stored(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    /// The web's write of a list whose keys it checked: gate, then kept entries, then save.
    fn take(&mut self, m: &str, attested: &[&str]) -> Value {
        if self.ask(json!({ "q": "gate", "contact": C, "msg": m })).unwrap() != json!(true) {
            return Value::Null;
        }
        let mj = Jv::parse(m).unwrap();
        let Some(Jv::Arr(ds)) = mj.get("devices") else { return Value::Null };
        let kept: Vec<String> = ds.iter().filter_map(|d| self.ask(json!({ "q": "kept", "device": d.text(), "withProfiles": false })).unwrap().as_str().map(str::to_string)).collect();
        self.act(json!({ "op": "save", "contact": C, "msg": m, "kept": kept, "attested": attested })).unwrap()
    }
}

#[test]
fn an_over_long_or_far_ahead_list_is_refused() {
    let r = rig();
    let many: Vec<String> = (0..33).map(|i| dev(&format!("{i:024x}"))).collect();
    assert_eq!(r.ask(json!({ "q": "gate", "contact": C, "msg": msg(&many, T0, "") })).unwrap(), json!(false), "33 devices");
    assert_eq!(r.ask(json!({ "q": "gate", "contact": C, "msg": msg(&many[..32], T0, "") })).unwrap(), json!(true), "32 devices");
    // 2943: a stamp far ahead would win every later round.
    assert_eq!(r.ask(json!({ "q": "gate", "contact": C, "msg": msg(&[dev(D1)], T0 + 11 * 60_000, "") })).unwrap(), json!(false));
    assert_eq!(r.ask(json!({ "q": "gate", "contact": "", "msg": msg(&[dev(D1)], T0, "") })).unwrap(), json!(false));
}

#[test]
fn a_replayed_older_version_writes_nothing() {
    let mut r = rig();
    assert!(r.take(&msg(&[dev(C), dev(D1)], T0, ""), &[]).is_array());
    let before = r.stored();
    for back in [0, 1, 60_000] {
        let m = msg(&[dev(C)], T0 - back, "");
        assert_eq!(r.ask(json!({ "q": "stale", "contact": C, "updatedAt": Jv::s(&iso(T0 - back)).text() })).unwrap(), json!(true));
        assert_eq!(r.act(json!({ "op": "save", "contact": C, "msg": m, "kept": [dev(C)], "attested": [] })).unwrap(), Value::Null);
    }
    assert_eq!(r.stored(), before, "the newer list stays");
}

#[test]
fn proven_ids_are_only_of_listed_devices() {
    let mut r = rig();
    let att = r#","rosterAttestation":"sig","accountKeyJwk":{"kty":"EC","x":"AK"}"#;
    let ids = r.take(&msg(&[dev(C), dev(D1)], T0, att), &[C, D1, FOREIGN]);
    assert_eq!(ids, json!([C, D1]), "a device the list does not carry is never proven");
    // The same version again, with an attestation claiming only a foreign device: nothing.
    let m = msg(&[dev(C)], T0, r#","rosterAttestation":"sig2","accountKeyJwk":{"kty":"EC","x":"OTHER"}"#);
    assert_eq!(r.act(json!({ "op": "upgrade", "contact": C, "msg": m, "attested": [FOREIGN], "before": [C, D1] })).unwrap(), Value::Null);
    // A replay of the same attestation over the same version: nothing new, no write.
    let before = r.stored();
    let m = msg(&[dev(C)], T0, att);
    assert_eq!(r.act(json!({ "op": "upgrade", "contact": C, "msg": m, "attested": [C, D1], "before": [C, D1] })).unwrap(), Value::Null);
    assert_eq!(r.stored(), before);
    // The attested devices are what the session proved, never what the disk says.
    r.store.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, format!(r#"{{"{C}":{{"devices":[{}],"updatedAt":"{}","attested":["{FOREIGN}"]}}}}"#, dev(FOREIGN), iso(T0)).as_bytes()).unwrap();
    assert_eq!(r.ask(json!({ "q": "attested", "contact": C, "ids": [] })).unwrap(), json!("[]"));
    let proven = json!({ C: [D1] }).to_string();
    assert_eq!(r.ask(json!({ "q": "find", "deviceId": FOREIGN, "proven": proven })).unwrap(), Value::Null);
}

#[test]
fn the_signed_forms_carry_no_private_member_and_ignore_order() {
    let r = rig();
    let secret = r#"[{"deviceId":"b","accountKeyCert":"c","publicKeyJwk":{"kty":"EC","crv":"P-256","x":"X","y":"Y","d":"SECRET"}}]"#;
    let att = r.ask(json!({ "q": "canonAttestation", "sender": "\"b\"", "devices": secret, "updatedAt": "\"t\"" })).unwrap();
    assert!(!att.as_str().unwrap().contains("SECRET"), "the attestation signs the point only");
    let a = r.ask(json!({ "q": "canonRoster", "devices": format!("[{},{}]", dev(C), dev(D1)), "updatedAt": "\"t\"" })).unwrap();
    let b = r.ask(json!({ "q": "canonRoster", "devices": format!("[{},{}]", dev(D1), dev(C)), "updatedAt": "\"t\"" })).unwrap();
    assert_eq!(a, b, "sender and receiver sign the same string in any order");
}

#[test]
fn peer_names_are_cleaned_and_older_ones_lose() {
    let mut r = rig();
    let long = format!("{}\u{7}\n{}", "a".repeat(40), "b".repeat(1 << 20));
    let e = r.act(json!({ "op": "setPeerName", "deviceId": D1, "name": long })).unwrap();
    let e: Value = serde_json::from_str(e.as_str().unwrap()).unwrap();
    assert_eq!(e["name"].as_str().unwrap().encode_utf16().count(), 60);
    assert!(!e["name"].as_str().unwrap().chars().any(|c| c.is_control()));
    // The device's own name, older than mine, does not drop mine.
    assert_eq!(r.act(json!({ "op": "dropPeerName", "deviceId": D1, "other": iso(T0 - 1) })).unwrap(), json!(false));
    assert_eq!(r.act(json!({ "op": "dropPeerName", "deviceId": D1, "other": "kaputt" })).unwrap(), json!(false));
    r.now.store(T0 + 5, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "dropPeerName", "deviceId": D1, "other": iso(T0 + 1) })).unwrap(), json!(true));
}

#[test]
fn garbled_and_over_long_records_are_read_without_harm() {
    let mut r = rig();
    let big = format!(r#"{{"{C}":{{"devices":[{{"deviceId":"{D1}","pad":"{}"}}],"updatedAt":"{}"}}}}"#, "y".repeat(4 << 20), iso(T0));
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    for bad in ["kaputt", "5", "\"s\"", big.as_str(), deep.as_str()] {
        for key in [keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, keys::AREGOLAND_PEER_DEVICE_NAMES, keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_SIG] {
            r.store.put(&key, bad.as_bytes()).unwrap();
        }
        let _ = r.ask(json!({ "q": "devices", "contact": C }));
        let _ = r.ask(json!({ "q": "legacy" }));
        let _ = r.ask(json!({ "q": "peerNames" }));
        assert_eq!(r.ask(json!({ "q": "cachedSig", "updatedAt": "t" })).unwrap(), Value::Null);
        let _ = r.act(json!({ "op": "remove", "contact": C }));
    }
}

#[test]
fn a_long_lineage_is_cut_when_stored() {
    let mut r = rig();
    // 1606m: an attestation keeps at most the last 16 links of its key's lineage.
    let lineage: Vec<String> = (0..40).map(|i| format!(r#"{{"n":{i}}}"#)).collect();
    let att = format!(r#","rosterAttestation":"sig","accountKeyJwk":{{"kty":"EC"}},"accountKeyLineage":[{}]"#, lineage.join(","));
    assert!(r.take(&msg(&[dev(C)], T0, &att), &[C]).is_array());
    let stored: Value = serde_json::from_str(&r.stored().unwrap()).unwrap();
    let kept = stored[C]["attestation"]["lineage"].as_array().unwrap();
    assert_eq!(kept.len(), 16);
    assert_eq!(kept[0]["n"], json!(24), "the newest links stay");
}

#[test]
fn extra_members_are_refused() {
    let r = rig();
    assert!(r.ask(json!({ "q": "devices", "contact": C, "all": true })).is_err());
    assert!(r.ask(json!({ "q": "gate", "contact": C, "msg": { "devices": [] } })).is_err(), "a raw object where JSON text belongs");
}

#[test]
fn dropped_profiles_leave_keys_and_other_contacts() {
    // 3977: a contact outside the family keeps no names of my devices.
    let mut r = rig();
    let named = format!(r#"{{"deviceId":"{D1}","publicKeyJwk":{{"kty":"EC","x":"X"}},"isMain":true,"updatedAt":"{t}","accountKeyCert":"cert","name":"Annas Handy","kind":"android","shell":"app","appVersion":"0.0.70","profileAt":"{t}"}}"#, t = iso(T0));
    let other = "0123456789abcdef01234567";
    r.store.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, format!(r#"{{"{C}":{{"devices":[{named}],"updatedAt":"{t}","attestation":{{"sig":"s"}}}},"{other}":{{"devices":[{named}],"updatedAt":"{t}"}}}}"#, t = iso(T0)).as_bytes()).unwrap();
    assert_eq!(r.act(json!({ "op": "dropProfiles", "contacts": [C, "unknown"] })).unwrap(), json!(true));
    let stored: Value = serde_json::from_str(&r.stored().unwrap()).unwrap();
    let d = &stored[C]["devices"][0];
    for k in ["name", "kind", "shell", "appVersion", "profileAt"] {
        assert!(d.get(k).is_none(), "{k} is gone");
    }
    assert_eq!(d["deviceId"], json!(D1));
    assert_eq!(d["isMain"], json!(true));
    assert_eq!(d["accountKeyCert"], json!("cert"));
    assert_eq!(stored[C]["attestation"]["sig"], json!("s"), "the attestation stays");
    assert_eq!(stored[other]["devices"][0]["name"], json!("Annas Handy"), "a contact not named keeps its list");
    // Nothing left to drop: no write.
    let before = r.stored();
    assert_eq!(r.act(json!({ "op": "dropProfiles", "contacts": [C] })).unwrap(), json!(false));
    assert_eq!(r.stored(), before);
}

/// 5461: a stored attestation checked again proves only devices its own list
/// knew, and nothing once the stored signature is no longer the checked one —
/// a list swapped in while the check ran (or an attestation carried as an
/// object, never `===` to itself) proves nothing.
#[test]
fn a_recheck_proves_only_the_known_list_of_the_same_signature() {
    let mut r = rig();
    let att = r#","rosterAttestation":"sig","accountKeyJwk":{"kty":"EC","x":"AK"}"#;
    r.take(&msg(&[dev(C), dev(D1)], T0, att), &[C, D1]);
    let known = format!(r#"["{C}","{D1}"]"#);
    let ask = |r: &Rig, ids: &[&str], known: &str, sig: &str| r.ask(json!({ "q": "recheck", "contact": C, "ids": ids, "known": known, "sig": sig })).unwrap();
    assert_eq!(ask(&r, &[C, D1, FOREIGN], &known, "\"sig\""), json!([C, D1]), "a proven id the list does not carry stays out");
    assert_eq!(ask(&r, &[C, D1], &known, "\"other\""), Value::Null, "another signature: the check was of another list");
    assert_eq!(ask(&r, &[C, D1], &known, "null"), Value::Null);
    assert_eq!(ask(&r, &[C, D1], "5", "\"sig\""), json!([]), "a known list that is no list knows nobody");
    assert_eq!(ask(&r, &[C], r#"[5,null,{"x":1}]"#, "\"sig\""), json!([]));
    // An object signature is never the same object again.
    r.store.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, format!(r#"{{"{C}":{{"devices":[{}],"updatedAt":"{}","attestation":{{"sig":{{"s":1}}}}}}}}"#, dev(C), iso(T0)).as_bytes()).unwrap();
    assert_eq!(ask(&r, &[C], &known, r#"{"s":1}"#), Value::Null);
    // An unknown contact has no signature: only a checked `null` meets it.
    assert_eq!(r.ask(json!({ "q": "recheck", "contact": "nobody", "ids": [C], "known": known, "sig": "\"sig\"" })).unwrap(), Value::Null);
    assert!(r.ask(json!({ "q": "recheck", "contact": C, "ids": [5], "known": known, "sig": "\"sig\"" })).is_err(), "ids are texts");
    assert!(r.ask(json!({ "q": "recheck", "contact": C, "ids": [], "known": "kaputt", "sig": "\"sig\"" })).is_err());
}

/// 5461 (2952): the announcement names only devices proven NOW and not
/// before — never the contact's own known id, which would make this device
/// join a room it already holds.
#[test]
fn the_announcement_names_only_new_devices_and_never_the_contact() {
    let r = rig();
    let added = |before: &[&str], ids: &[&str]| r.ask(json!({ "q": "added", "contact": C, "before": before, "ids": ids })).unwrap();
    assert_eq!(added(&[], &[C, D1]), json!([D1]));
    assert_eq!(added(&[D1], &[C, D1]), json!([]));
    assert_eq!(added(&[D1], &[D1, FOREIGN, FOREIGN]), json!([FOREIGN, FOREIGN]), "the order and repeats of the proof stay");
    assert_eq!(added(&[C, D1], &[]), json!([]), "a shrinking proof announces nothing");
    assert!(r.ask(json!({ "q": "added", "contact": C, "before": [1], "ids": [] })).is_err());
    assert!(r.ask(json!({ "q": "added", "contact": C, "before": [], "ids": [], "extra": 1 })).is_err());
}
