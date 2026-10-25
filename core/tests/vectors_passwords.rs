//! The vault's entries and 2FA codes, against the web app's vectors
//! (passwords.json, 3642z; writer `scripts/native-shared/vectors/passwords.ts`,
//! written before the web ran them on the core): card 13 replays every step
//! through the JSON face exactly as the web's adapters (`entries.ts`,
//! `otp-code.ts`) call it, and gives the same answers, fires the same change
//! events and stores the same bytes. The one-time codes are those of the
//! extension's pure TypeScript copy (`totp.ts`, `base32.ts`), RFC 4226 and
//! RFC 6238 included.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const KEY: &str = "aregoland_passwords";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/passwords.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The web's store door: a refused write stays on the shelf (`readLocal` sees
/// it, the store does not hold it) until a write lands.
#[derive(Default)]
struct ShelfStore {
    inner: MemoryStore,
    shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    refusing: AtomicBool,
}

impl Store for ShelfStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.refusing.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("quota".into()));
        }
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<ShelfStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(ShelfStore::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

fn key() -> LocalKey {
    LocalKey::known(KEY).expect("declared")
}

fn t(v: &Value) -> String {
    v.as_str().map(|s| serde_json::to_string(s).unwrap()).unwrap_or_else(|| v.to_string())
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Passwords, json!({ "entries": a }))
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Passwords, json!({ "entries": q }))
    }
    fn list(&self) -> String {
        self.ask(json!({ "q": "list" })).unwrap()["text"].as_str().unwrap().to_string()
    }
    fn committed(&self) -> Value {
        self.store.inner.get(&key()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

/// What the web made of a core error: a TypeError the code threw.
fn threw(r: &Result<Value, CoreError>) -> Option<Value> {
    match r {
        Err(CoreError::Format(m)) if m.starts_with("TypeError") => Some(json!({ "threw": "TypeError" })),
        _ => None,
    }
}

fn text_or_null(v: &Value) -> Value {
    Value::String(v.as_str().map(str::to_string).unwrap_or_else(|| "null".into()))
}

#[test]
fn constants_match_the_web() {
    let v = vectors();
    let r = rig();
    assert_eq!(r.ask(json!({ "q": "constants" })).unwrap(), v["constants"], "PALETTE_TONES");
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    let mut r = rig();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        r.store.inner.remove(&key()).unwrap();
        r.store.shelf.lock().unwrap().clear();
        r.store.refusing.store(false, Ordering::SeqCst);
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("{name} step {i} ({})", step["op"]);
            r.now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
            let uuids: Vec<String> = step["uuids"].as_array().unwrap().iter().map(t).collect();
            let mut events = 0;
            let ret: Value = match step["op"].as_str().unwrap() {
                "raw" => {
                    match step["value"].as_str() {
                        None => r.store.inner.remove(&key()).unwrap(),
                        Some(s) => r.store.inner.put(&key(), s.as_bytes()).unwrap(),
                    }
                    Value::Null
                }
                "refuse" => {
                    r.store.refusing.store(step["on"].as_bool().unwrap(), Ordering::SeqCst);
                    Value::Null
                }
                "add" => {
                    // The adapter: is it usable (this may throw), then an id, then the write.
                    let input = step["input"].as_str().unwrap();
                    match r.ask(json!({ "q": "usable", "input": input })) {
                        Err(e) => threw(&Err(e)).unwrap_or_else(|| panic!("{at}: not a TypeError")),
                        Ok(Value::Bool(false)) => {
                            assert!(uuids.is_empty(), "{at}: the web drew no id");
                            text_or_null(&Value::Null)
                        }
                        Ok(_) => {
                            assert_eq!(uuids.len(), 1, "{at}: one id");
                            let done = r.act(json!({ "op": "add", "input": input, "id": uuids[0] })).unwrap();
                            events += done["wrote"].as_bool().unwrap() as u64;
                            text_or_null(&done["entry"])
                        }
                    }
                }
                "update" => {
                    let res = r.act(json!({ "op": "update", "id": t(&step["id"]), "input": step["input"] }));
                    match threw(&res) {
                        Some(x) => x,
                        None => {
                            let done = res.unwrap();
                            events += done["wrote"].as_bool().unwrap() as u64;
                            text_or_null(&done["entry"])
                        }
                    }
                }
                "remove" => {
                    let done = r.act(json!({ "op": "remove", "id": t(&step["id"]) })).unwrap();
                    events += done["wrote"].as_bool().unwrap() as u64;
                    done["removed"].clone()
                }
                "import" => {
                    let res = r.act(json!({ "op": "import", "accounts": step["accounts"], "fallback": t(&step["fallback"]), "ids": uuids }));
                    match threw(&res) {
                        Some(x) => x,
                        None => {
                            let done = res.unwrap();
                            events += done["wrote"].as_bool().unwrap() as u64;
                            json!(done["added"].as_array().unwrap().len())
                        }
                    }
                }
                "get" => text_or_null(&r.ask(json!({ "q": "get", "id": t(&step["id"]) })).unwrap()),
                "hasOtp" => r.ask(json!({ "q": "hasOtp", "entries": r.list(), "secret": t(&step["secret"]) })).unwrap(),
                "count" => r.ask(json!({ "q": "count", "entries": r.list() })).unwrap(),
                other => panic!("{at}: no op {other}"),
            };
            assert_eq!(ret, step["ret"], "{at}: answer");
            assert_eq!(json!(events), step["events"], "{at}: change events");
            assert_eq!(r.committed(), step["after"]["store"], "{at}: stored bytes");
            assert_eq!(json!(r.list()), step["after"]["loaded"], "{at}: read back");
        }
    }
}

#[test]
fn the_read_model_is_the_list() {
    let mut r = rig();
    r.now.store(1_000, Ordering::SeqCst);
    r.act(json!({ "op": "add", "input": "{\"name\":\"A\"}", "id": "\"x\"" })).unwrap();
    let read = r.m.read(Card::Passwords).unwrap();
    assert_eq!(read["entries"].as_str().unwrap(), r.list());
}

#[test]
fn shapes_names_and_counts() {
    let v = vectors();
    let r = rig();
    for s in v["shapes"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "isEntry", "value": s["value"] })).unwrap(), s["ok"], "isPasswordEntry({})", s["value"]);
    }
    for n in v["names"].as_array().unwrap() {
        assert_eq!(json!(r.ask(json!({ "q": "nameFor", "account": n["account"], "fallback": t(&n["fallback"]) })).unwrap()), n["name"], "entryNameFor({})", n["account"]);
    }
    for c in v["counts"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "count", "entries": c["entries"] })).unwrap(), c["count"], "count({})", c["entries"]);
    }
}

/// `secret` is the key's JSON text.
fn code(r: &Rig, secret: &str, at: &Value, algorithm: &Value, digits: &Value, period: &Value) -> Value {
    r.m.query(Card::Passwords, json!({ "otp": { "q": "code", "secret": secret, "at": at, "algorithm": algorithm, "digits": digits, "period": period } }))
        .unwrap()
}

#[test]
fn one_time_codes_as_the_extension_computes_them() {
    let v = vectors();
    let r = rig();
    let otp = &v["otp"];
    for h in otp["hotp"].as_array().unwrap() {
        let at = json!(h["counter"].as_f64().unwrap() * 30_000.0);
        assert_eq!(code(&r, &t(&h["secret"]), &at, &json!("SHA1"), &json!(6), &json!(30))["code"], h["code"], "HOTP {}", h["counter"]);
    }
    for c in otp["rfc6238"].as_array().unwrap() {
        assert_eq!(code(&r, &t(&c["secret"]), &c["at"], &c["algorithm"], &c["digits"], &c["period"])["code"], c["code"], "RFC 6238 {} {}", c["algorithm"], c["at"]);
    }
    for c in otp["codes"].as_array().unwrap() {
        let got = code(&r, c["secret"].as_str().unwrap(), &c["at"], &c["algorithm"], &c["digits"], &c["period"]);
        if c["code"].is_null() {
            assert!(got.is_null(), "{c}: no code for a refused key");
        } else {
            assert_eq!(got["code"], c["code"], "{c}");
            assert_eq!(got["left"].as_f64(), c["left"].as_f64(), "{c}: seconds left");
        }
    }
}

#[test]
fn base32_as_the_extension_reads_it() {
    use aregoland_core::cards::passwords::otp::{base32_decode, normalize_base32};
    use aregoland_core::jsv::jv::Jv;
    let v = vectors();
    for b in v["otp"]["base32"].as_array().unwrap() {
        let Some(Jv::Str(units)) = Jv::parse(b["text"].as_str().unwrap()) else { panic!("{}: no string", b["text"]) };
        assert_eq!(normalize_base32(&units).map(Value::String).unwrap_or(Value::Null), b["normal"], "normalizeBase32({})", b["text"]);
        let hex = base32_decode(&units).map(|k| k.iter().map(|x| format!("{x:02x}")).collect::<String>());
        assert_eq!(hex.map(Value::String).unwrap_or(Value::Null), b["hex"], "base32Decode({})", b["text"]);
    }
}
