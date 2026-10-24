//! Attacks on the app lock (3642bj; card 2 2.8, 2941j brake, 1445 refused
//! writes, 1011c latch): the lock is a hurdle of this device, and its PIN, its
//! brake and its latch must hold against someone at the screen —
//!
//!   * a wrong PIN never opens, and after the free attempts the brake stands;
//!     while it stands not even the right PIN is checked, and the waiting
//!     neither counts nor can be shortened by setting the wall clock ahead;
//!   * a tampered record (flipped hash, broken salt, an unusable round count,
//!     a failures record with a far deadline) opens nothing and locks nobody
//!     out for longer than the cap;
//!   * a store that refuses a write never makes a lock look set that lies
//!     nowhere, never drops a lock that still lies there, and a refused counter
//!     still holds the wait for the session — the refused value on the door's
//!     shelf is never read (`get_committed`).

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::crypto;
use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;
const PIN: &str = "482915";
const ROUNDS: u32 = 1000;

/// A store that refuses every write while `full` is set and, like the web's
/// door, keeps the refused value on a shelf that `get` reads but
/// `get_committed` does not.
#[derive(Default)]
struct FullStore {
    inner: MemoryStore,
    shelf: MemoryStore,
    full: AtomicBool,
}

impl Store for FullStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        match self.shelf.get(key)? {
            Some(v) => Ok(Some(v)),
            None => self.inner.get(key),
        }
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.put(key, value)?;
            return Err(StoreError::Backend("full".into()));
        }
        self.shelf.remove(key)?;
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.remove(key)?;
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<FullStore>,
    now: Arc<AtomicI64>,
}

/// One app run over `store` (a fresh model = a restart: runtime state gone).
fn run(store: Arc<FullStore>, at: i64) -> Rig {
    let now = Arc::new(AtomicI64::new(at));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

fn rig() -> Rig {
    run(Arc::new(FullStore::default()), T0)
}

/// A PIN record at a low round count, as it would lie in the store.
fn record(pin: &str, rounds: Value) -> Value {
    let salt = [7u8; 16];
    let hash = crypto::pbkdf2_sha256(pin.as_bytes(), &salt, ROUNDS, 32).unwrap();
    json!({ "saltB64": crypto::b64(&salt), "hashB64": crypto::b64(&hash), "iters": rounds })
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::App, json!({ "appLock": a })).map(|d| d["ret"].clone())
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::App, json!({ "appLock": q })).unwrap()
    }
    fn verify(&mut self, pin: &str, mono: f64) -> Result<Value, CoreError> {
        self.act(json!({ "op": "verifyPin", "pin": pin, "mono": mono }))
    }
    fn wait(&self, mono: f64) -> f64 {
        self.ask(json!({ "q": "waitMs", "mono": mono })).as_f64().unwrap()
    }
    fn put(&self, key: &LocalKey, v: &Value) {
        self.store.inner.put(key, v.to_string().as_bytes()).unwrap();
    }
    fn committed(&self, key: &LocalKey) -> Option<String> {
        self.store.get_committed(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn failures(&self) -> Value {
        self.committed(&keys::AREGOLAND_APP_LOCK_FAILURES).map(|t| serde_json::from_str(&t).unwrap()).unwrap_or(Value::Null)
    }
}

#[test]
fn a_wrong_pin_never_opens_and_the_brake_holds() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": record(PIN, json!(ROUNDS)) }));
    for (i, wrong) in ["000000", "482914", "4829150", "", "48291"].iter().enumerate() {
        assert_eq!(r.verify(wrong, 0.0).unwrap(), json!(false), "{wrong:?} opens");
        assert_eq!(r.wait(0.0), 0.0, "attempt {} is free", i + 1);
    }
    assert_eq!(r.verify("111111", 0.0).unwrap(), json!(false));
    assert_eq!(r.wait(0.0), 30_000.0, "the sixth failure waits 30 s");
    // While the brake stands, not even the right PIN is checked — and nothing counts.
    assert_eq!(r.verify(PIN, 1_000.0).unwrap(), json!(false), "the right PIN under the brake");
    assert_eq!(r.failures()["count"], json!(6), "waiting counts nothing");
    // Setting the wall clock ahead does not shorten the session's wait.
    r.now.store(T0 + 3_600_000, Ordering::SeqCst);
    assert_eq!(r.wait(1_000.0), 29_000.0, "the monotonic clock still counts");
    assert_eq!(r.verify(PIN, 1_000.0).unwrap(), json!(false));
    // Each further failure doubles the wait, up to 15 minutes.
    let mut mono = 30_000.0;
    let mut waits = Vec::new();
    for _ in 0..8 {
        assert_eq!(r.verify("999999", mono).unwrap(), json!(false));
        let w = r.wait(mono);
        waits.push(w);
        mono += w;
        r.now.fetch_add(w as i64, Ordering::SeqCst);
    }
    assert_eq!(waits, [60_000.0, 120_000.0, 240_000.0, 480_000.0, 900_000.0, 900_000.0, 900_000.0, 900_000.0]);
    // A restart with the wall clock set back keeps the stored deadline, capped.
    let store = r.store.clone();
    assert_eq!(r.verify("999999", mono).unwrap(), json!(false));
    let mut r = run(store, T0);
    assert_eq!(r.wait(0.0), 900_000.0, "the stored deadline outlives the run, at most 15 min");
    assert_eq!(r.verify(PIN, 0.0).unwrap(), json!(false));
    // Once the wait ran out, the right PIN opens and the brake is gone.
    let mono = 0.0;
    r.now.store(T0 + 86_400_000, Ordering::SeqCst);
    assert_eq!(r.verify(PIN, mono).unwrap(), json!(true));
    assert_eq!(r.committed(&keys::AREGOLAND_APP_LOCK_FAILURES), None);
    assert_eq!(r.wait(mono), 0.0);
}

#[test]
fn the_recovery_shares_the_brake_and_opens_nothing_under_it() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": record(PIN, json!(ROUNDS)) }));
    for _ in 0..6 {
        assert_eq!(r.act(json!({ "op": "recover", "noValue": false, "inputMatches": false, "mono": 0.0 })).unwrap(), json!("mismatch"));
    }
    assert_eq!(r.wait(0.0), 30_000.0, "one counter for both ways");
    assert_eq!(r.verify(PIN, 0.0).unwrap(), json!(false), "the PIN way is braked too");
    // Even a matching value is not taken while the brake stands.
    assert_eq!(r.act(json!({ "op": "recover", "noValue": false, "inputMatches": true, "mono": 0.0 })).unwrap(), json!("wait"));
    assert_eq!(r.ask(json!({ "q": "active" })), json!(true), "the lock still stands");
    // Nothing that could open: no_value comes first, and resets nothing.
    assert_eq!(r.act(json!({ "op": "recover", "noValue": true, "inputMatches": true, "mono": 60_000.0 })).unwrap(), json!("no_value"));
    assert_eq!(r.ask(json!({ "q": "active" })), json!(true));
}

#[test]
fn a_tampered_record_opens_nothing() {
    let mut r = rig();
    let mut flipped = record(PIN, json!(ROUNDS));
    let mut hash = crypto::b64_decode(flipped["hashB64"].as_str().unwrap()).unwrap();
    hash[0] ^= 1;
    flipped["hashB64"] = json!(crypto::b64(&hash));
    r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": flipped }));
    assert_eq!(r.verify(PIN, 0.0).unwrap(), json!(false), "a flipped hash");
    assert_eq!(r.failures()["count"], json!(1), "and it counts");

    // A shorter stored hash never equals the 32-byte candidate.
    let mut short = record(PIN, json!(ROUNDS));
    short["hashB64"] = json!(crypto::b64(&crypto::b64_decode(short["hashB64"].as_str().unwrap()).unwrap()[..16]));
    r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": short }));
    assert_eq!(r.verify(PIN, 0.0).unwrap(), json!(false), "a cut hash");

    // What WebCrypto could not read is refused — neither opened nor counted.
    for rounds in [json!(0), json!(-1), json!("many"), json!(null), json!(1e12)] {
        r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": record(PIN, rounds.clone()) }));
        assert!(matches!(r.verify(PIN, 0.0), Err(CoreError::Refused("pin_record"))), "rounds {rounds}");
    }
    let mut salt = record(PIN, json!(ROUNDS));
    salt["saltB64"] = json!("@@not base64@@");
    r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": salt }));
    assert!(matches!(r.verify(PIN, 0.0), Err(CoreError::Refused("pin_record"))), "a broken salt");
    assert_eq!(r.failures()["count"], json!(2), "a refused record counts nothing");

    // A record with no PIN in it opens nothing at all.
    for lock in [json!({ "pin": null }), json!({ "pin": false, "biometric": { "credentialIdB64": "x" } }), json!([record(PIN, json!(ROUNDS))]), json!("pin")] {
        r.put(&keys::AREGOLAND_APP_LOCK, &lock);
        assert_eq!(r.verify(PIN, 0.0).unwrap(), json!(false), "{lock}");
    }

    // A failures record with a deadline far ahead locks out for at most 15 min.
    r.put(&keys::AREGOLAND_APP_LOCK_FAILURES, &json!({ "count": 3, "until": 9e15 }));
    assert_eq!(r.wait(0.0), 900_000.0, "capped");
}

#[test]
fn a_refused_write_never_fakes_a_lock_state() {
    let mut r = rig();
    // A PIN the store does not take is no lock — even though it lies on the shelf.
    r.store.full.store(true, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "enablePin", "pin": PIN, "salt": crypto::b64(&[1u8; 16]) })).unwrap(), json!(false));
    assert!(r.store.get(&keys::AREGOLAND_APP_LOCK).unwrap().is_some(), "the refused record lies on the shelf");
    assert_eq!(r.ask(json!({ "q": "active" })), json!(false), "and is never read");
    assert_eq!(r.ask(json!({ "q": "pinEnabled" })), json!(false));

    // Switching a factor off that the store refuses keeps the lock (safe direction).
    r.store.full.store(false, Ordering::SeqCst);
    r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": record(PIN, json!(ROUNDS)), "biometric": { "credentialIdB64": "Y3JlZA" } }));
    r.store.full.store(true, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "disablePin" })).unwrap(), json!(false), "not off");
    assert_eq!(r.ask(json!({ "q": "pinEnabled" })), json!(true), "the PIN still guards");
    assert_eq!(r.act(json!({ "op": "disableBiometric" })).unwrap(), json!(false));
    assert_eq!(r.ask(json!({ "q": "biometricEnabled" })), json!(true));

    // A refused counter still holds the wait for this run: five free failures
    // were stored, the sixth is refused.
    r.store.full.store(false, Ordering::SeqCst);
    for _ in 0..5 {
        assert_eq!(r.verify("000000", 0.0).unwrap(), json!(false));
    }
    r.store.full.store(true, Ordering::SeqCst);
    assert_eq!(r.verify("000000", 0.0).unwrap(), json!(false));
    assert_eq!(r.failures(), json!({ "count": 5, "until": 0 }), "the sixth is not stored");
    assert_eq!(r.wait(0.0), 30_000.0, "the session holds the deadline");
    assert_eq!(r.verify(PIN, 0.0).unwrap(), json!(false), "the right PIN waits too");

    // A refused setting writes no stamp and releases no latch.
    r.store.full.store(false, Ordering::SeqCst);
    r.act(json!({ "op": "latch" })).unwrap();
    assert_eq!(r.ask(json!({ "q": "latched" })), json!(true));
    r.store.full.store(true, Ordering::SeqCst);
    let off = json!({ "offlineLockEnabled": false, "lastContactLockEnabled": false, "lastContactWindowMs": 86_400_000, "lastContactEudiEnabled": false }).to_string();
    assert_eq!(r.act(json!({ "op": "setSecurity", "record": off })).unwrap(), json!(false));
    assert_eq!(r.ask(json!({ "q": "latched" })), json!(true), "the latch stays");
    assert_eq!(r.committed(&keys::AREGOLAND_LAST_CONTACT), None, "no stamp");
}

#[test]
fn the_latch_survives_a_restart_and_a_fresh_contact() {
    let mut r = rig();
    r.act(json!({ "op": "setSecurity", "record": json!({ "offlineLockEnabled": false, "lastContactLockEnabled": true, "lastContactWindowMs": 60_000, "lastContactEudiEnabled": true }).to_string() })).unwrap();
    r.now.store(T0 + 120_000, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "stale", "windowMs": 60_000 })).unwrap(), json!(true));
    r.act(json!({ "op": "latch" })).unwrap();
    // The thief brings the device online: a contact is stamped, the latch stays.
    r.act(json!({ "op": "contact" })).unwrap();
    assert_eq!(r.act(json!({ "op": "stale", "windowMs": 60_000 })).unwrap(), json!(false));
    assert_eq!(r.ask(json!({ "q": "latched" })), json!(true));
    // A restart is no way past it either.
    let store = r.store.clone();
    let mut r = run(store, T0 + 130_000);
    assert_eq!(r.ask(json!({ "q": "latched" })), json!(true));
    // Setting the clock back past the last contact counts as stale.
    r.now.store(T0 - 3_600_000, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "stale", "windowMs": 86_400_000 })).unwrap(), json!(true));
    // Only the proven unlock secret opens it.
    r.act(json!({ "op": "unlockEudi" })).unwrap();
    assert_eq!(r.ask(json!({ "q": "latched" })), json!(false));
}

/// 3642bt: a store that refuses every write FROM THE START (the counter never
/// lands) still brakes in this run — the run counts its own failures.
#[test]
fn a_store_refusing_from_the_start_still_brakes() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_APP_LOCK, &json!({ "pin": record(PIN, json!(ROUNDS)) }));
    r.store.full.store(true, Ordering::SeqCst);
    for i in 0..5 {
        assert_eq!(r.verify("000000", 0.0).unwrap(), json!(false));
        assert_eq!(r.wait(0.0), 0.0, "attempt {} is free", i + 1);
    }
    assert_eq!(r.failures(), Value::Null, "nothing landed in the store");
    assert_eq!(r.verify("000000", 0.0).unwrap(), json!(false));
    assert_eq!(r.wait(0.0), 30_000.0, "the sixth failure of the run waits 30 s");
    assert_eq!(r.verify(PIN, 1_000.0).unwrap(), json!(false), "the right PIN under the brake");
    assert_eq!(r.verify("000000", 30_000.0).unwrap(), json!(false));
    assert_eq!(r.wait(30_000.0), 60_000.0, "and it doubles");
    // The right PIN after the wait opens and the run's count goes.
    assert_eq!(r.verify(PIN, 90_000.0).unwrap(), json!(true));
    for _ in 0..5 {
        r.verify("000000", 90_000.0).unwrap();
    }
    assert_eq!(r.wait(90_000.0), 0.0, "five fresh failures are free again");
}
