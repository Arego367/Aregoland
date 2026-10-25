//! Attacks on the password vault (card 13, 3642z): the most sensitive store
//! of the app.
//!
//! * A sealed vault never opens with a wrong key, with changed bytes or under
//!   another key name — neither the native store (`store::sqlite`) nor the
//!   web's device vault format (`formats::vault`) nor the snapshot the vault
//!   devices get — and a vault that does not open is never written over.
//! * A refused write loses nothing: the stored list stays as it was, nothing
//!   travels, and the web's shelf keeps what the person meant.
//! * A foreign or tampered entry is never taken into the list.
//! * The 2FA codes are RFC 4226 / RFC 6238's.
//! * No secret leaves through a question that should not carry it (counts,
//!   checks, names, error texts), and a message of another shape — unknown
//!   members, a second part, garbled JSON, a missing id — is refused before
//!   anything is written.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::formats::vault::{self, LocalStore, VaultError, VaultFrame};
use aregoland_core::store::sqlite::SqliteStore;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SECRET_PW: &str = "hunter2-unique-pw";
const SECRET_OTP: &str = "JBSWY3DPEHPK3PXP";

fn key() -> LocalKey {
    LocalKey::known("aregoland_passwords").unwrap()
}

fn model(store: Arc<dyn Store>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_761_048_000_000) })
}

fn add(m: &mut AppModel, input: Value, id: &str) -> Result<Value, CoreError> {
    m.act(Card::Passwords, json!({ "entries": { "op": "add", "input": input.to_string(), "id": json!(id).to_string() } }))
}

fn list(m: &AppModel) -> Result<String, CoreError> {
    m.query(Card::Passwords, json!({ "entries": { "q": "list" } })).map(|v| v["text"].as_str().unwrap().to_string())
}

fn secret_entry() -> Value {
    json!({ "name": "Bank", "username": "aras", "password": SECRET_PW, "otp": {
        "secret": SECRET_OTP, "account": "a", "issuer": "Bank", "algorithm": "SHA1", "digits": 6, "period": 30 } })
}

fn db_path(name: &str) -> std::path::PathBuf {
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("attack_passwords");
    std::fs::create_dir_all(&dir).unwrap();
    let p = dir.join(name);
    for ext in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", p.display()));
    }
    p
}

fn raw_file(p: &std::path::Path) -> Vec<u8> {
    let mut out = Vec::new();
    for ext in ["", "-wal"] {
        if let Ok(b) = std::fs::read(format!("{}{ext}", p.display())) {
            out.extend(b);
        }
    }
    out
}

fn contains(hay: &[u8], needle: &str) -> bool {
    hay.windows(needle.len()).any(|w| w == needle.as_bytes())
}

#[test]
fn a_wrong_seal_key_opens_no_entry_and_writes_nothing_over_it() {
    let p = db_path("wrong-key.sqlite");
    let right = [7u8; 32];
    {
        let mut m = model(Arc::new(SqliteStore::open(&p, &right).unwrap()));
        let done = add(&mut m, secret_entry(), "id-1").unwrap();
        assert!(done["entry"].is_string(), "stored with the right key");
    }
    let raw = raw_file(&p);
    assert!(!contains(&raw, SECRET_PW) && !contains(&raw, SECRET_OTP) && !contains(&raw, "Bank"), "the file holds no plain text");

    // Another seal key: nothing opens, and no writer puts a list over it.
    let mut wrong = model(Arc::new(SqliteStore::open(&p, &[8u8; 32]).unwrap()));
    assert!(matches!(list(&wrong), Err(CoreError::Store(StoreError::Sealed(_)))), "a wrong key reads no list — not an empty one");
    assert!(wrong.read(Card::Passwords).is_err(), "nor a read model");
    let get = wrong.query(Card::Passwords, json!({ "entries": { "q": "get", "id": "\"id-1\"" } }));
    assert!(matches!(get, Err(CoreError::Store(StoreError::Sealed(_)))));
    assert!(add(&mut wrong, json!({ "name": "Over" }), "id-2").is_err(), "no new list over a vault that does not open");
    for a in [
        json!({ "op": "update", "id": "\"id-1\"", "input": "{\"name\":\"X\"}" }),
        json!({ "op": "remove", "id": "\"id-1\"" }),
        json!({ "op": "import", "accounts": "[{\"issuer\":\"I\"}]", "fallback": "\"F\"", "ids": ["\"id-3\""] }),
    ] {
        assert!(wrong.act(Card::Passwords, json!({ "entries": a })).is_err(), "{a}");
    }
    drop(wrong);

    // The right key still opens the one entry, untouched.
    let m = model(Arc::new(SqliteStore::open(&p, &right).unwrap()));
    let back: Value = serde_json::from_str(&list(&m).unwrap()).unwrap();
    assert_eq!(back.as_array().unwrap().len(), 1);
    assert_eq!(back[0]["password"], SECRET_PW);
}

#[test]
fn a_tampered_or_foreign_sealed_value_never_opens() {
    let p = db_path("tamper.sqlite");
    let k = [9u8; 32];
    {
        let mut m = model(Arc::new(SqliteStore::open(&p, &k).unwrap()));
        add(&mut m, secret_entry(), "id-1").unwrap();
    }
    let db = rusqlite::Connection::open(&p).unwrap();
    let sealed: Vec<u8> = db.query_row("SELECT value FROM kv WHERE name = 'aregoland_passwords'", [], |r| r.get(0)).unwrap();

    // One flipped byte anywhere in the sealed value.
    for at in [1, 13, sealed.len() / 2, sealed.len() - 1] {
        let mut bad = sealed.clone();
        bad[at] ^= 1;
        db.execute("UPDATE kv SET value = ?1 WHERE name = 'aregoland_passwords'", [&bad]).unwrap();
        let m = model(Arc::new(SqliteStore::open(&p, &k).unwrap()));
        assert!(matches!(list(&m), Err(CoreError::Store(StoreError::Sealed(_)))), "byte {at} flipped");
    }

    // A value sealed for another key name (same seal key) put in its place.
    {
        let s = SqliteStore::open(&p, &k).unwrap();
        s.put(&LocalKey::known("aregoland_vault_cards").unwrap(), b"[]").unwrap();
    }
    let foreign: Vec<u8> = db.query_row("SELECT value FROM kv WHERE name = 'aregoland_vault_cards'", [], |r| r.get(0)).unwrap();
    db.execute("UPDATE kv SET value = ?1 WHERE name = 'aregoland_passwords'", [&foreign]).unwrap();
    let m = model(Arc::new(SqliteStore::open(&p, &k).unwrap()));
    assert!(matches!(list(&m), Err(CoreError::Store(StoreError::Sealed(_)))), "a value moved from another key does not open");
}

#[test]
fn the_web_device_vault_and_the_snapshot_open_only_as_sealed() {
    // The list exactly as the card stores it.
    let store = Arc::new(MemoryStore::new());
    let mut m = model(store.clone());
    add(&mut m, secret_entry(), "id-1").unwrap();
    let text = String::from_utf8(store.get(&key()).unwrap().unwrap()).unwrap();
    let name: Vec<u16> = "aregoland_passwords".encode_utf16().collect();
    let value: Vec<u16> = text.encode_utf16().collect();

    // The web's device vault (card 0.88) over that list.
    let dek = [3u8; 32];
    let sealed_store = LocalStore::new(&dek);
    let (stored_name, stored_value) = sealed_store.seal(&name, &value).unwrap();
    let plain = String::from_utf16(&stored_value).unwrap_or_default();
    assert!(!plain.contains(SECRET_PW) && !plain.contains(SECRET_OTP));
    assert_eq!(sealed_store.open(&stored_name, &stored_value).unwrap(), (name.clone(), value.clone()), "the right key opens it");
    assert_eq!(LocalStore::new(&[4u8; 32]).open(&stored_name, &stored_value), Err(VaultError::Open), "a foreign key opens nothing");
    let other_name = sealed_store.stored_name(&"aregoland_vault_cards".encode_utf16().collect::<Vec<_>>());
    assert_eq!(sealed_store.open(&other_name, &stored_value), Err(VaultError::Open), "moved under another name");
    let bytes = vault::dense_to_bytes(&stored_value).unwrap();
    for at in [1, 2, 14, bytes.len() - 1] {
        let mut bad = bytes.clone();
        bad[at] ^= 0x01;
        assert!(sealed_store.open(&stored_name, &vault::bytes_to_dense(&bad)).is_err(), "byte {at} flipped");
    }

    // The snapshot the vault devices get (13.8) — only the vault key opens it.
    let vk = vault::vault_key("account-secret");
    let VaultFrame::Snap { iv, ct } = vault::seal_snapshot(&vk, &format!("{{\"v\":1,\"at\":1,\"items\":{text}}}")).unwrap() else { panic!("snap") };
    assert!(vault::open_snapshot(&vk, &iv, &ct).unwrap().contains(SECRET_PW));
    assert!(vault::open_snapshot(&vault::vault_key("rotated-secret"), &iv, &ct).is_err(), "a rotated or foreign account opens nothing");
    let mut raw = aregoland_core::crypto::b64_decode(&ct).unwrap();
    raw[0] ^= 1;
    assert!(vault::open_snapshot(&vk, &iv, &aregoland_core::crypto::b64(&raw)).is_err(), "a changed snapshot does not open");
}

/// A store that refuses every write while `refusing`, without a shelf (as the
/// native store on a full disk).
#[derive(Default)]
struct Refusing {
    inner: MemoryStore,
    refusing: AtomicBool,
}

impl Store for Refusing {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.refusing.load(Ordering::SeqCst) {
            return Err(StoreError::Backend("disk full".into()));
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

#[test]
fn a_refused_write_loses_nothing_and_sends_nothing() {
    let store = Arc::new(Refusing::default());
    let mut m = model(store.clone());
    add(&mut m, secret_entry(), "id-1").unwrap();
    add(&mut m, json!({ "name": "Mail", "password": "m" }), "id-2").unwrap();
    let before = store.inner.get(&key()).unwrap();

    store.refusing.store(true, Ordering::SeqCst);
    let a = add(&mut m, json!({ "name": "Neu" }), "id-3").unwrap();
    assert_eq!(a, json!({ "entry": null, "wrote": true }), "nothing to mirror, the event still goes");
    let u = m.act(Card::Passwords, json!({ "entries": { "op": "update", "id": "\"id-1\"", "input": "{\"name\":\"Weg\"}" } })).unwrap();
    assert!(u["entry"].is_null());
    let r = m.act(Card::Passwords, json!({ "entries": { "op": "remove", "id": "\"id-1\"" } })).unwrap();
    assert_eq!(r["removed"], false, "a delete the store refused reports no delete");
    let i = m.act(Card::Passwords, json!({ "entries": { "op": "import", "accounts": "[{\"issuer\":\"I\",\"secret\":\"AB\"}]", "fallback": "\"F\"", "ids": ["\"id-4\""] } })).unwrap();
    assert_eq!(i["added"], json!([]), "a refused transfer sends none");
    assert_eq!(store.inner.get(&key()).unwrap(), before, "the stored list is byte for byte what it was");
    let back: Value = serde_json::from_str(&list(&m).unwrap()).unwrap();
    assert_eq!(back.as_array().unwrap().len(), 2, "both entries still read");
    assert_eq!(back[0]["password"], SECRET_PW);

    // Space again: the next write lands on top of the kept list.
    store.refusing.store(false, Ordering::SeqCst);
    add(&mut m, json!({ "name": "Danach" }), "id-5").unwrap();
    let back: Value = serde_json::from_str(&list(&m).unwrap()).unwrap();
    assert_eq!(back.as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Bank", "Mail", "Danach"]);
}

#[test]
fn a_foreign_or_tampered_entry_is_never_taken() {
    let store = Arc::new(MemoryStore::new());
    let m = model(store.clone());
    let good = json!({ "id": "a", "name": "A", "tone": "teal", "createdAt": "c", "updatedAt": "u" });
    let mut crafted = Vec::new();
    for (k, v) in [
        ("tone", json!("javascript:alert(1)")),
        ("password", json!({ "toString": "x" })),
        ("note", json!(["n"])),
        ("otp", json!({ "secret": "", "account": "", "issuer": "", "algorithm": "SHA1", "digits": 6, "period": 30 })),
        ("otp", json!({ "secret": "AB", "account": "", "issuer": "", "algorithm": "MD5", "digits": 6, "period": 30 })),
        ("otp", json!({ "secret": "AB", "account": "", "issuer": "", "algorithm": "SHA1", "digits": 7, "period": 30 })),
        ("id", json!(1)),
        ("updatedAt", Value::Null),
    ] {
        let mut e = good.clone();
        e[k] = v;
        crafted.push(e);
    }
    for e in &crafted {
        let ok = m.query(Card::Passwords, json!({ "entries": { "q": "isEntry", "value": e.to_string() } })).unwrap();
        assert_eq!(ok, false, "{e} arrives from another device: refused");
    }
    let mut stored = crafted.clone();
    stored.push(good.clone());
    store.put(&key(), Value::Array(stored).to_string().as_bytes()).unwrap();
    let back: Value = serde_json::from_str(&list(&m).unwrap()).unwrap();
    assert_eq!(back, json!([good]), "only the entry of the right shape is read");
}

fn code(m: &AppModel, secret_bytes: &[u8], at_s: i64, algorithm: &str, digits: u32) -> Value {
    let secret = base32(secret_bytes);
    m.query(Card::Passwords, json!({ "otp": { "q": "code", "secret": json!(secret).to_string(), "at": at_s * 1000, "algorithm": algorithm, "digits": digits, "period": 30 } }))
        .unwrap()
}

fn base32(bytes: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let (mut out, mut acc, mut bits) = (String::new(), 0u32, 0u32);
    for &b in bytes {
        acc = (acc << 8) | u32::from(b);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(A[((acc >> bits) & 31) as usize] as char);
        }
        acc &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(A[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out
}

#[test]
fn the_codes_are_rfc_6238_and_rfc_4226() {
    let m = model(Arc::new(MemoryStore::new()));
    let s1 = b"12345678901234567890";
    let s256 = b"12345678901234567890123456789012";
    let s512 = b"1234567890123456789012345678901234567890123456789012345678901234";
    // RFC 6238 Appendix B.
    for (t, a, b, c) in [
        (59, "94287082", "46119246", "90693936"),
        (1111111109, "07081804", "68084774", "25091201"),
        (1111111111, "14050471", "67062674", "99943326"),
        (1234567890, "89005924", "91819424", "93441116"),
        (2000000000, "69279037", "90698825", "38618901"),
        (20000000000, "65353130", "77737706", "47863826"),
    ] {
        assert_eq!(code(&m, s1, t, "SHA1", 8)["code"], a, "SHA1 t={t}");
        assert_eq!(code(&m, s256, t, "SHA256", 8)["code"], b, "SHA256 t={t}");
        assert_eq!(code(&m, s512, t, "SHA512", 8)["code"], c, "SHA512 t={t}");
    }
    // RFC 4226 Appendix D: HOTP(counter) is TOTP at counter·30 s.
    for (counter, want) in ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"].iter().enumerate() {
        assert_eq!(code(&m, s1, counter as i64 * 30, "SHA1", 6)["code"], *want, "HOTP {counter}");
    }
    // A key that is no base32, or holds no byte, shows no code — never a guess.
    for bad in ["", "A", "JBSW1", "====", "\"\\ud800\""] {
        let secret = if bad.starts_with('"') { bad.to_string() } else { json!(bad).to_string() };
        let got = m.query(Card::Passwords, json!({ "otp": { "q": "code", "secret": secret, "at": 0, "algorithm": "SHA1", "digits": 6, "period": 30 } })).unwrap();
        assert!(got.is_null(), "{bad:?}");
    }
    // An algorithm or a digit count outside the formats is refused, not computed.
    for (alg, digits) in [("MD5", 6.0), ("SHA1", 6.5), ("SHA1", 0.0), ("SHA1", 11.0)] {
        let r = m.query(Card::Passwords, json!({ "otp": { "q": "code", "secret": "\"JBSWY3DPEHPK3PXP\"", "at": 0, "algorithm": alg, "digits": digits, "period": 30 } }));
        assert!(matches!(r, Err(CoreError::Format(_))), "{alg} {digits}");
    }
}

fn stored(store: &MemoryStore) -> Option<Vec<u8>> {
    store.get(&key()).unwrap()
}

fn no_secret(what: &str, text: &str) {
    assert!(!text.contains(SECRET_PW) && !text.contains(SECRET_OTP), "{what} carries a secret: {text}");
}

#[test]
fn questions_that_answer_counts_checks_and_names_carry_no_secret() {
    let store = Arc::new(MemoryStore::new());
    let mut m = model(store.clone());
    add(&mut m, secret_entry(), "id-1").unwrap();
    let all = list(&m).unwrap();
    let otp = json!({ "secret": SECRET_OTP, "account": "a", "issuer": "", "algorithm": "SHA1", "digits": 6, "period": 30 });
    for q in [
        json!({ "q": "count", "entries": all }),
        json!({ "q": "hasOtp", "entries": all, "secret": json!(SECRET_OTP).to_string() }),
        json!({ "q": "hasOtp", "entries": all, "secret": json!("other").to_string() }),
        json!({ "q": "usable", "input": secret_entry().to_string() }),
        json!({ "q": "isEntry", "value": serde_json::from_str::<Value>(&all).unwrap()[0].to_string() }),
        json!({ "q": "nameFor", "account": otp.to_string(), "fallback": "\"F\"" }),
        json!({ "q": "constants" }),
        json!({ "q": "get", "id": "\"no-such-id\"" }),
    ] {
        let a = m.query(Card::Passwords, json!({ "entries": q.clone() })).unwrap();
        no_secret(&q.to_string(), &a.to_string());
    }
    assert_eq!(m.query(Card::Passwords, json!({ "entries": { "q": "count", "entries": all } })).unwrap(), json!({ "all": 1, "passwords": 1, "codes": 1 }));
    // The code question answers the code and the seconds, never the key.
    let c = m.query(Card::Passwords, json!({ "otp": { "q": "code", "secret": json!(SECRET_OTP).to_string(), "at": 0, "algorithm": "SHA1", "digits": 6, "period": 30 } })).unwrap();
    assert_eq!(c.as_object().unwrap().keys().collect::<Vec<_>>(), ["code", "left"]);
    no_secret("code", &c.to_string());
    // Error texts name the rule, never the value that broke it.
    let bad = [
        m.query(Card::Passwords, json!({ "otp": { "q": "code", "secret": json!(SECRET_OTP).to_string(), "at": 0, "algorithm": "SHA1", "digits": 7.5, "period": 30 } })),
        m.query(Card::Passwords, json!({ "entries": { "q": "count", "entries": format!("{{\"password\":\"{SECRET_PW}\"") } })),
        m.act(Card::Passwords, json!({ "entries": { "op": "add", "input": format!("{{\"name\":\"N\",\"password\":\"{SECRET_PW}\",\"note\":7}}"), "id": "\"x\"" } })),
    ];
    for r in bad {
        let e = r.expect_err("refused");
        let text = format!("{e} {e:?}");
        assert!(!text.contains(SECRET_PW) && !text.contains(SECRET_OTP), "error text carries a secret: {text}");
    }
    assert_eq!(serde_json::from_str::<Value>(&list(&m).unwrap()).unwrap().as_array().unwrap().len(), 1);
}

#[test]
fn messages_of_another_shape_are_refused_and_write_nothing() {
    let store = Arc::new(MemoryStore::new());
    let mut m = model(store.clone());
    add(&mut m, secret_entry(), "id-1").unwrap();
    let before = stored(&store);
    let input = json!({ "name": "Neu", "password": "p" }).to_string();
    for a in [
        // Unknown members, a second part, an unknown part or writer.
        json!({ "entries": { "op": "add", "input": input, "id": "\"id-2\"", "admin": true } }),
        json!({ "entries": { "op": "remove", "id": "\"id-1\"", "all": true } }),
        json!({ "entries": { "op": "add", "input": input, "id": "\"id-2\"" }, "otp": { "q": "code" } }),
        json!({ "cards": { "op": "add", "input": input, "id": "\"id-2\"" } }),
        json!({ "entries": { "op": "wipe" } }),
        json!({ "entries": { "input": input, "id": "\"id-2\"" } }),
        json!({ "entries": { "op": 1 } }),
        json!({ "entries": "remove" }),
        json!([]),
        // Values of the wrong kind or garbled JSON text.
        json!({ "entries": { "op": "add", "input": { "name": "Neu" }, "id": "\"id-2\"" } }),
        json!({ "entries": { "op": "add", "input": "{\"name\":", "id": "\"id-2\"" } }),
        json!({ "entries": { "op": "add", "input": input, "id": "\"id-2" } }),
        json!({ "entries": { "op": "add", "input": input } }),
        json!({ "entries": { "op": "update", "id": "\"id-1\"", "input": "{\"name\":\"X\",\"url\":null}" } }),
        json!({ "entries": { "op": "remove", "id": "\u{0}" } }),
        // A transfer with an id short, an id of the wrong kind, accounts no list.
        json!({ "entries": { "op": "import", "accounts": "[{\"issuer\":\"A\"},{\"issuer\":\"B\"}]", "fallback": "\"F\"", "ids": ["\"id-3\""] } }),
        json!({ "entries": { "op": "import", "accounts": "[{\"issuer\":\"A\"}]", "fallback": "\"F\"", "ids": [3] } }),
        json!({ "entries": { "op": "import", "accounts": "{\"issuer\":\"A\"}", "fallback": "\"F\"", "ids": ["\"id-3\""] } }),
    ] {
        assert!(m.act(Card::Passwords, a.clone()).is_err(), "{a} refused");
        assert_eq!(stored(&store), before, "{a} wrote nothing");
    }
    for q in [
        json!({ "entries": { "q": "list", "all": true } }),
        json!({ "entries": { "q": "get", "id": "\"id-1\"", "with": "secret" } }),
        json!({ "entries": { "q": "dump" } }),
        json!({ "otp": { "q": "code", "secret": "\"AB\"", "at": 0, "algorithm": "SHA1", "digits": 6, "period": 30, "key": 1 } }),
        json!({ "otp": { "q": "secret", "id": "\"id-1\"" } }),
        json!({ "otp": { "q": "code", "secret": "AB", "at": 0, "algorithm": "SHA1", "digits": 6, "period": 30 } }),
        json!({ "otp": { "q": "code", "secret": "\"AB\"", "at": 0, "algorithm": "SHA1", "digits": 6, "period": 0 } }),
    ] {
        assert!(m.query(Card::Passwords, q.clone()).is_err(), "{q} refused");
    }
    assert_eq!(stored(&store), before);
}
