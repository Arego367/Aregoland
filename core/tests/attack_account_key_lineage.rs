//! Attacks on the account key's succession graph (3906ae, card 2 rest part
//! 5b). A removed device keeps the old account key (1843): it can sign
//! anything the old key alone may sign, deliver as many statements as it
//! likes, under any line it holds, and write what it wants into a store it
//! once shared. What it must not reach: a successor of its own choosing that
//! opens a pin, forgetting a retirement this device holds, a conclusion
//! written into the store that opens anything, or a walk or a list that
//! costs this device without bound.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{device_id, public_jwk, Succession, SuccessionKind};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store }
}

fn key() -> P256Secret {
    P256Secret::generate().unwrap()
}

fn pub_of(k: &P256Secret) -> Value {
    public_jwk(&k.public())
}

fn fp(k: &P256Secret) -> String {
    device_id(&k.public())
}

fn succ(kind: SuccessionKind, a: &P256Secret, b: &P256Secret, at: &str) -> Value {
    Succession::create(kind, a, b, at).unwrap().to_value()
}

fn rot(a: &P256Secret, b: &P256Secret) -> Value {
    succ(SuccessionKind::Rotate, a, b, "2026-10-01T00:00:00.000Z")
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "lineage": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "lineage": a })).unwrap()
    }
    fn absorb(&mut self, raw: &Value, origin: &str) -> u64 {
        self.act(json!({ "op": "absorb", "raw": raw.to_string(), "origin": origin })).as_u64().unwrap()
    }
    fn judge(&self, pin: &str, cand: &P256Secret, extra: Option<&Value>) -> String {
        let mut q = json!({ "q": "judge", "pin": pin, "candidate": pub_of(cand).to_string() });
        if let Some(e) = extra {
            q["extra"] = json!(e.to_string());
        }
        self.ask(q).as_str().unwrap().to_string()
    }
    fn retired(&self, k: &P256Secret) -> bool {
        self.ask(json!({ "q": "retired", "jwk": pub_of(k).to_string() })).as_bool().unwrap()
    }
    fn verify(&self, s: &Value) -> bool {
        self.ask(json!({ "q": "verify", "raw": s.to_string() })).as_bool().unwrap()
    }
    fn reset(&mut self) {
        self.act(json!({ "op": "reset" }));
    }
    fn stored(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

#[test]
fn forged_statements_are_refused() {
    let mut r = rig();
    let (k0, k1, k2) = (key(), key(), key());
    let good = rot(&k0, &k1);
    assert!(r.verify(&good));
    // Swapped, borrowed and empty signatures; the WebAuthn hull.
    let mut swapped = good.clone();
    swapped["prevSig"] = good["nextSig"].clone();
    swapped["nextSig"] = good["prevSig"].clone();
    let mut borrowed = good.clone();
    borrowed["nextSig"] = rot(&k1, &k2)["nextSig"].clone();
    let mut wa1 = good.clone();
    wa1["prevSig"] = json!(format!("WA1:{}", good["prevSig"].as_str().unwrap()));
    let mut private_key = good.clone();
    private_key["prev"]["d"] = json!("AAAA");
    for (name, bad) in [("swapped", &swapped), ("borrowed", &borrowed), ("wa1", &wa1), ("private key", &private_key)] {
        let mut fresh = rig();
        assert!(!fresh.verify(bad), "{name}");
        assert_eq!(fresh.absorb(&json!([bad]), "attacker"), 0, "{name}");
        assert!(!fresh.retired(&k0), "{name}: a forged statement retires nothing");
        assert_eq!(fresh.stored(), None, "{name}: nothing is written");
    }
    assert_eq!(r.absorb(&json!([good]), "line"), 1);
    assert!(r.retired(&k0));
}

#[test]
fn a_replay_with_another_time_or_kind_does_not_hold() {
    let r = rig();
    let (k0, k1) = (key(), key());
    let good = rot(&k0, &k1);
    let mut later = good.clone();
    later["at"] = json!("2027-01-01T00:00:00.000Z");
    let mut merge = good.clone();
    merge["kind"] = json!("merge");
    assert!(!r.verify(&later));
    assert!(!r.verify(&merge));
    // A replayed `rotate` posing as `merge` never makes a converged predecessor.
    let q = json!({ "q": "converged", "current": pub_of(&k1).to_string(), "carried": json!([merge]).to_string() });
    assert_eq!(r.ask(q), json!("[]"));
}

#[test]
fn a_foreign_successor_needs_its_own_signature() {
    let mut r = rig();
    let (k0, k1, stranger) = (key(), key(), key());
    // The holder of K0 names a stranger's public key: the stranger never signed.
    let mut foreign = rot(&k0, &k1);
    foreign["next"] = pub_of(&stranger);
    assert!(!r.verify(&foreign));
    assert_eq!(r.absorb(&json!([foreign]), "removed-device"), 0);
    assert_eq!(r.judge(&fp(&k0), &stranger, Some(&json!([foreign]))), "unrelated");
}

#[test]
fn a_counter_rotation_by_the_removed_device_opens_nothing() {
    let mut r = rig();
    let (k0, honest, own) = (key(), key(), key());
    assert_eq!(r.absorb(&json!([rot(&k0, &honest)]), "remover"), 1);
    assert_eq!(r.judge(&fp(&k0), &honest, None), "successor");
    // The removed device still holds K0 and makes K0 → its own key, fully signed.
    let counter = rot(&k0, &own);
    assert!(r.verify(&counter));
    assert_eq!(r.absorb(&json!([counter]), "removed-device"), 1);
    assert_eq!(r.judge(&fp(&k0), &own, None), "ambiguous");
    assert_eq!(r.judge(&fp(&k0), &honest, None), "ambiguous");
    assert_eq!(r.ask(json!({ "q": "ambiguous", "pin": pub_of(&k0).to_string() })), json!(true));
    assert_eq!(r.ask(json!({ "q": "contested", "jwk": pub_of(&own).to_string() })), json!(true));
    // It cannot come back over the fork: K0 stays retired, by any statement.
    assert!(r.retired(&k0));
    assert_eq!(r.ask(json!({ "q": "accepts", "verdict": "ambiguous" })), json!(false));
}

#[test]
fn a_conclusion_written_into_the_store_opens_nothing() {
    let mut r = rig();
    let (k0, k1) = (key(), key());
    // Someone with the disk writes „K0 has the successor K1" without a statement.
    let doc = json!({ "v": 2, "origins": { "x": { "edges": [[fp(&k0), fp(&k1)]], "at": 1 } } });
    r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, doc.to_string().as_bytes()).unwrap();
    r.reset();
    assert!(r.retired(&k0), "it can only close: K0 counts as retired");
    assert_eq!(r.judge(&fp(&k0), &k1, None), "unproven", "following needs the checked statements");
    assert_eq!(r.judge(&fp(&k0), &k1, Some(&json!([rot(&k0, &k1)]))), "successor");
    // A conclusion over a key of its own choosing: the same.
    let mine = key();
    let doc = json!({ "v": 2, "origins": { "x": { "edges": [[fp(&k0), fp(&mine)]], "at": 1 } } });
    r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, doc.to_string().as_bytes()).unwrap();
    r.reset();
    assert_ne!(r.judge(&fp(&k0), &mine, None), "successor");
}

#[test]
fn a_flood_locks_only_its_own_part() {
    let mut r = rig();
    let (k0, k1) = (key(), key());
    assert_eq!(r.absorb(&json!([rot(&k0, &k1)]), "honest"), 1);
    let keys_: Vec<P256Secret> = (0..80).map(|_| key()).collect();
    for round in 0..5 {
        let batch: Vec<Value> = (0..16).map(|i| rot(&keys_[(round * 16 + i) % 79], &keys_[(round * 16 + i) % 79 + 1])).collect();
        r.absorb(&json!(batch), "flood");
    }
    let doc: Value = serde_json::from_str(&r.stored().unwrap()).unwrap();
    assert_eq!(doc["origins"]["flood"]["edges"].as_array().unwrap().len(), 32, "the flood's part holds 32");
    assert_eq!(doc["origins"]["honest"]["edges"].as_array().unwrap().len(), 1, "the honest part stays");
    r.reset();
    assert!(r.retired(&k0), "the honest retirement is still held from the disk");
}

#[test]
fn over_long_messages_and_stores_are_cut() {
    let mut r = rig();
    let ks: Vec<P256Secret> = (0..31).map(|_| key()).collect();
    let chain: Vec<Value> = (0..30).map(|i| rot(&ks[i], &ks[i + 1])).collect();
    // A message: only its last 16 statements are looked at.
    assert_eq!(r.absorb(&json!(chain), "long"), 16);
    assert!(!r.retired(&ks[13]));
    assert!(r.retired(&ks[14]));
    // Origins above 1024 are held for this session only, the stored ones stay.
    let mut origins = serde_json::Map::new();
    for i in 0..1100 {
        origins.insert(format!("o{i:04}"), json!({ "edges": [[format!("{:024x}", i + 1), format!("{:024x}", i + 2)]], "at": 1 }));
    }
    r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, json!({ "v": 2, "origins": origins }).to_string().as_bytes()).unwrap();
    r.reset();
    assert_eq!(r.ask(json!({ "q": "ambiguous", "pin": pub_of(&ks[0]).to_string() })), json!(false));
    let before = r.stored();
    let (a, b) = (key(), key());
    assert_eq!(r.absorb(&json!([rot(&a, &b)]), "late"), 1);
    assert_eq!(r.stored(), before, "a new origin above the cap is not written");
    assert!(r.retired(&a), "but held for this session");
    r.reset();
    assert!(!r.retired(&a));
    // Stored edges per origin: the last 32; fingerprints of a wrong shape are dropped.
    let ks: Vec<P256Secret> = (0..40).map(|_| key()).collect();
    let edges: Vec<Value> = (0..39)
        .map(|i| json!([fp(&ks[i]), fp(&ks[i + 1])]))
        .chain([json!(["x", "y"]), json!(["A".repeat(65), "B".repeat(10)]), json!([fp(&ks[0]), fp(&ks[0])])])
        .collect();
    r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, json!({ "v": 2, "origins": { "o": { "edges": edges, "at": 1 } } }).to_string().as_bytes()).unwrap();
    r.reset();
    assert!(!r.retired(&ks[6]), "before the last 32");
    assert!(r.retired(&ks[7]));
    // The full part takes a new edge only where an old one is held elsewhere.
    let (c, d) = (key(), key());
    r.absorb(&json!([rot(&c, &d)]), "o");
    let doc: Value = serde_json::from_str(&r.stored().unwrap()).unwrap();
    assert_eq!(doc["origins"]["o"]["edges"].as_array().unwrap().len(), 42, "nothing was written: the store is as it was");
    r.reset();
    assert!(!r.retired(&c), "the new edge was not kept");
    r.absorb(&json!([rot(&ks[7], &key())]), "p");
    r.absorb(&json!([rot(&c, &d)]), "o");
    let doc: Value = serde_json::from_str(&r.stored().unwrap()).unwrap();
    let kept = doc["origins"]["o"]["edges"].as_array().unwrap();
    assert_eq!(kept.len(), 32);
    assert_eq!(kept[0], json!([fp(&ks[8]), fp(&ks[9])]), "the edge held elsewhere gave way");
    assert_eq!(kept[31], json!([fp(&c), fp(&d)]));
}

#[test]
fn the_first_versions_list_is_taken_only_checked_and_only_its_last_256() {
    let mut r = rig();
    let ks: Vec<P256Secret> = (0..262).map(|_| key()).collect();
    let mut list: Vec<Value> = (0..260).map(|i| rot(&ks[i], &ks[i + 1])).collect();
    let mut forged = rot(&ks[260], &ks[261]);
    forged["nextSig"] = list[0]["nextSig"].clone();
    list.push(forged);
    r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, Value::Array(list).to_string().as_bytes()).unwrap();
    r.reset();
    assert!(!r.retired(&ks[4]), "before the last 256");
    assert!(r.retired(&ks[5]));
    assert!(!r.retired(&ks[260]), "the forged one is not taken");
    // The legacy list opens nothing on its own: it was never proven this session.
    assert_eq!(r.judge(&fp(&ks[259]), &ks[260], None), "unproven");
}

#[test]
fn a_walk_past_64_keys_is_ambiguous_never_free() {
    let mut r = rig();
    let ks: Vec<P256Secret> = (0..70).map(|_| key()).collect();
    for (n, w) in (0..69).collect::<Vec<_>>().chunks(16).enumerate() {
        let batch: Vec<Value> = w.iter().map(|&i| rot(&ks[i], &ks[i + 1])).collect();
        r.absorb(&json!(batch), &format!("o{n}"));
    }
    assert_eq!(r.judge(&fp(&ks[0]), &ks[69], None), "ambiguous");
    assert_eq!(r.ask(json!({ "q": "contested", "jwk": pub_of(&ks[69]).to_string() })), json!(true));
    assert_eq!(r.judge(&fp(&ks[10]), &ks[69], None), "successor");
}

#[test]
fn garbled_and_deep_input_is_refused_without_harm() {
    let mut r = rig();
    let deep = format!("{}1{}", "[".repeat(5000), "]".repeat(5000));
    for garbage in ["kaputt", "{\"v\":2,\"origins\":5}", "{\"v\":2}", deep.as_str()] {
        r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, garbage.as_bytes()).unwrap();
        r.reset();
        assert!(!r.retired(&key()));
    }
    let (k0, k1) = (key(), key());
    let mut long_sig = rot(&k0, &k1);
    long_sig["prevSig"] = json!("A".repeat(1 << 20));
    assert!(!r.verify(&long_sig));
    assert_eq!(r.absorb(&json!([rot(&k0, &k1)]), ""), 0, "no origin, nothing kept");
    assert!(r.m.act(Card::Account, json!({ "lineage": { "op": "absorb", "raw": "[]", "origin": "x", "more": 1 } })).is_err(), "no extra members");
}

#[test]
fn a_merged_key_with_a_second_end_speaks_for_nobody() {
    let mut r = rig();
    let (old, current, elsewhere) = (key(), key(), key());
    let merge = succ(SuccessionKind::Merge, &old, &current, "2026-10-01T00:00:00.000Z");
    let q = json!({ "q": "converged", "current": pub_of(&current).to_string(), "carried": json!([merge]).to_string() });
    let converged: Vec<Value> = serde_json::from_str(r.ask(q.clone()).as_str().unwrap()).unwrap();
    assert_eq!(converged, vec![pub_of(&old)], "an honest merge carries the old certificate");
    // The removed device still holds the old key and rotates it to its own.
    assert_eq!(r.absorb(&json!([rot(&old, &elsewhere)]), "removed-device"), 1);
    assert_eq!(r.ask(q), json!("[]"), "two ends: the old key speaks for neither");
}
