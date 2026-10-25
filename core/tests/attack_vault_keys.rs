//! Attacks on what card 13 carries as secrets beside the entries (3828c): the
//! passkeys' private keys, the 2FA keys the scanner reads, the passwords the
//! generator draws.
//!
//! * A sealed passkey list never opens with a wrong seal key and is never
//!   written over; a passkey without its whole P-256 private key, or a stored
//!   one that was tampered with, is never taken.
//! * No answer or error text carries a private key or a 2FA key that it
//!   should not: refusals name only why, deletions name only ids.
//! * A counter-based (HOTP) account never comes in, from a link or a
//!   transfer; broken or hostile transfers end in „none", never in a panic.
//! * The generator makes a password only from the platform's bytes: none
//!   invented when they run out, a rejected byte never used, every chosen
//!   set in every password, no look-alike when they are left out.
//! * A message of another shape is refused before anything is written.

mod vault_rig;

use std::sync::Arc;

use aregoland_core::cards::passwords::generator::generate;
use aregoland_core::cards::passwords::otpauth::{parse_migration, parse_uri};
use aregoland_core::jsv::jv::{u16s, Jv};
use aregoland_core::store::sqlite::SqliteStore;
use aregoland_core::store::{Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SECRET_D: &str = "c2VjcmV0LXByaXZhdGUtc2NhbGFyLTM4Mjhj";
const SECRET_OTP: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

fn model(store: Arc<dyn Store>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_761_048_000_000) })
}

fn passkey(extra: Value) -> Value {
    let mut p = json!({
        "id": "cred-1", "entryId": "e-1", "rpId": "github.com", "userName": "aras", "userHandle": "dXNlcg",
        "privateKey": { "kty": "EC", "crv": "P-256", "d": SECRET_D, "x": "eA", "y": "eQ" },
        "createdAt": "2026-10-21T12:00:00.000Z", "createdOn": "Pixel 8",
    });
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    p
}

fn add(m: &mut AppModel, p: &Value) -> Result<Value, CoreError> {
    m.act(Card::Passwords, json!({ "passkeys": { "op": "add", "input": p.to_string() } }))
}

fn list(m: &AppModel) -> Result<String, CoreError> {
    m.query(Card::Passwords, json!({ "passkeys": { "q": "list" } })).map(|v| v["text"].as_str().unwrap().to_string())
}

fn db_path(name: &str) -> std::path::PathBuf {
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("attack_vault_keys");
    std::fs::create_dir_all(&dir).unwrap();
    let p = dir.join(name);
    for ext in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", p.display()));
    }
    p
}

#[test]
fn a_wrong_seal_key_opens_no_passkey_and_writes_nothing_over_it() {
    let p = db_path("wrong-key.sqlite");
    let right = [3u8; 32];
    {
        let mut m = model(Arc::new(SqliteStore::open(&p, &right).unwrap()));
        assert!(add(&mut m, &passkey(json!({})))
            .unwrap()["entry"]
            .is_string());
    }
    let raw: Vec<u8> = ["", "-wal"].iter().filter_map(|ext| std::fs::read(format!("{}{ext}", p.display())).ok()).flatten().collect();
    assert!(!raw.windows(SECRET_D.len()).any(|w| w == SECRET_D.as_bytes()), "the file holds no private key in plain text");
    let mut wrong = model(Arc::new(SqliteStore::open(&p, &[4u8; 32]).unwrap()));
    assert!(matches!(list(&wrong), Err(CoreError::Store(StoreError::Sealed(_)))), "a wrong key reads no list — not an empty one");
    assert!(add(&mut wrong, &passkey(json!({ "id": "cred-2" }))).is_err(), "no new list over a list that does not open");
    for a in [json!({ "op": "remove", "id": "\"cred-1\"" }), json!({ "op": "removeOf", "entryId": "\"e-1\"" })] {
        assert!(wrong.act(Card::Passwords, json!({ "passkeys": a })).is_err(), "{a}");
    }
    drop(wrong);
    let m = model(Arc::new(SqliteStore::open(&p, &right).unwrap()));
    let back: Value = serde_json::from_str(&list(&m).unwrap()).unwrap();
    assert_eq!(back.as_array().unwrap().len(), 1, "the passkey is still there");
    assert_eq!(back[0]["privateKey"]["d"], SECRET_D);
}

#[test]
fn a_passkey_without_its_whole_key_or_tampered_is_never_taken() {
    let r = vault_rig::rig();
    let mut m = r.m;
    for bad in [
        json!({ "privateKey": { "kty": "EC", "crv": "P-256", "x": "eA", "y": "eQ" } }),
        json!({ "privateKey": { "kty": "RSA", "crv": "P-256", "d": SECRET_D, "x": "eA", "y": "eQ" } }),
        json!({ "privateKey": { "kty": "EC", "crv": "P-384", "d": SECRET_D, "x": "eA", "y": "eQ" } }),
        json!({ "privateKey": SECRET_D }),
        json!({ "id": "cred/1" }),
        json!({ "userHandle": "a=b" }),
        json!({ "rpId": "localhost" }),
        json!({ "entryId": "" }),
    ] {
        let done = add(&mut m, &passkey(bad.clone())).unwrap();
        assert!(done["entry"].is_null() && done["wrote"] == json!(false), "{bad}: not stored, nothing written");
    }
    assert_eq!(r.store.inner.get(&vault_rig::key("aregoland_vault_passkeys")).unwrap(), None, "the store was never touched");

    // A stored list with tampered rows: only the whole ones are read, and the
    // next write keeps only them.
    let mut tampered = passkey(json!({ "id": "cred-t" }));
    tampered["privateKey"]["kty"] = json!("oct");
    let good = { let mut g = passkey(json!({ "id": "cred-g" })); g["updatedAt"] = json!("u"); g };
    let mut t2 = tampered.clone();
    t2["updatedAt"] = json!("u");
    r.store.inner.put(&vault_rig::key("aregoland_vault_passkeys"), json!([t2, good]).to_string().as_bytes()).unwrap();
    let back: Value = serde_json::from_str(&list(&m).unwrap()).unwrap();
    assert_eq!(back.as_array().unwrap().iter().map(|p| p["id"].clone()).collect::<Vec<_>>(), vec![json!("cred-g")]);
    for p in [json!({ "q": "isPasskey", "value": t2.to_string() })] {
        assert_eq!(m.query(Card::Passwords, json!({ "passkeys": p })).unwrap(), json!(false));
    }
}

fn no_secret(what: &str, text: &str) {
    assert!(!text.contains(SECRET_D), "{what} carries the private key: {text}");
    assert!(!text.contains(SECRET_OTP), "{what} carries the 2FA key: {text}");
}

#[test]
fn answers_and_errors_carry_no_key_they_should_not() {
    let r = vault_rig::rig();
    let mut m = r.m;
    add(&mut m, &passkey(json!({}))).unwrap();
    // A broken add throws — its text names no member's value.
    let err = add(&mut m, &passkey(json!({ "rpId": 7 }))).unwrap_err();
    no_secret("an add's error", &format!("{err:?}"));
    let err = m.act(Card::Passwords, json!({ "passkeys": { "op": "add", "input": format!("{{\"d\":\"{SECRET_D}\"") } })).unwrap_err();
    no_secret("a garbled add's error", &format!("{err:?}"));
    // Deleting an entry's passkeys names their ids only.
    let done = m.act(Card::Passwords, json!({ "passkeys": { "op": "removeOf", "entryId": "\"e-1\"" } })).unwrap();
    no_secret("removeOf", &done.to_string());
    assert_eq!(done["removedIds"], json!(["\"cred-1\""]));

    // The 2FA scanner: a refusal names why, never the key.
    for link in [
        format!("otpauth://hotp/Bank:aras?secret={SECRET_OTP}&counter=3"),
        format!("otpauth://totp/Bank?secret={SECRET_OTP}&algorithm=MD5"),
        format!("otpauth://totp/Bank?secret={SECRET_OTP}&digits=7"),
        format!("otpauth://steam/Bank?secret={SECRET_OTP}"),
        format!("otpauth://totp/Bank?secret={SECRET_OTP}1"),
    ] {
        let got = m.query(Card::Passwords, json!({ "otpauth": { "q": "parse", "text": serde_json::to_string(&link).unwrap() } })).unwrap();
        assert!(got.as_str().unwrap().contains("\"ok\":false"), "{link}: refused");
        no_secret("a refused link", got.as_str().unwrap());
    }
}

/// A transfer payload (protobuf) with one account.
fn transfer(secret: &[u8], kind: u8) -> String {
    let mut params = vec![0x0a, secret.len() as u8];
    params.extend(secret);
    params.extend([0x12, 4]);
    params.extend(b"aras");
    params.extend([0x1a, 4]);
    params.extend(b"Bank");
    params.extend([0x20, 1, 0x28, 1, 0x30, kind]);
    let mut p = vec![0x0a, params.len() as u8];
    p.extend(params);
    use std::fmt::Write;
    let b64 = {
        const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut s = String::new();
        for c in p.chunks(3) {
            let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
            for (i, sh) in [18, 12, 6, 0].iter().enumerate() {
                if i <= c.len() {
                    s.push(A[((n >> sh) & 63) as usize] as char);
                }
            }
        }
        s
    };
    let mut url = String::from("otpauth-migration://offline?data=");
    for b in b64.bytes() {
        match b {
            b'+' => url.push_str("%2B"),
            b'/' => url.push_str("%2F"),
            _ => write!(url, "{}", b as char).unwrap(),
        }
    }
    url
}

#[test]
fn a_counter_based_account_never_comes_in() {
    let hotp = parse_uri(&u16s(&format!("otpauth://HOTP/x?secret={SECRET_OTP}")));
    assert_eq!(hotp.text(), "{\"ok\":false,\"reason\":\"counter_based\"}");
    let part = parse_migration(&u16s(&transfer(b"12345678901234567890", 1))).unwrap();
    assert_eq!(part.get("accounts"), Some(&Jv::Arr(vec![])), "the HOTP account is not taken");
    let refused = part.get("refused").unwrap().text();
    assert!(refused.contains("counter_based") && refused.contains("Bank: aras"), "it is named as refused: {refused}");
    no_secret("a refused transfer account", &refused);
    // The same account as TOTP comes in, with its key.
    let ok = parse_migration(&u16s(&transfer(b"12345678901234567890", 2))).unwrap();
    assert!(ok.get("accounts").unwrap().text().contains("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"));
}

#[test]
fn hostile_transfers_end_in_none_never_in_a_panic() {
    // Declared lengths past the end, varints of every length, wrong wire
    // types, deep nesting — and a stream of random payloads.
    let hostile: Vec<Vec<u8>> = vec![
        vec![0x0a, 0xff, 0xff, 0xff, 0xff, 0x0f],
        vec![0x0a, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01],
        vec![0x0f],
        vec![0x09, 1],
        vec![0x0a, 0x03, 0x0a, 0xff, 0x7f],
        [vec![0x0a; 2000], vec![0x00; 10]].concat(),
    ];
    let mut seed = 0x3828_c0de_u64;
    let mut random = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let mut all = hostile;
    for _ in 0..3000 {
        let n = (random() % 64) as usize;
        all.push((0..n).map(|_| random() as u8).collect());
    }
    let b64 = |p: &[u8]| {
        const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let mut s = String::new();
        for c in p.chunks(3) {
            let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
            for (i, sh) in [18, 12, 6, 0].iter().enumerate() {
                if i <= c.len() {
                    s.push(A[((n >> sh) & 63) as usize] as char);
                }
            }
        }
        s
    };
    let mut nones = 0;
    for p in &all {
        let got = std::panic::catch_unwind(|| parse_migration(&u16s(&format!("otpauth-migration://offline?data={}", b64(p)))));
        let got = got.expect("no panic on a hostile transfer");
        if got.is_none() {
            nones += 1;
        }
    }
    assert!(nones > all.len() / 2, "most random payloads are no transfer ({nones} of {})", all.len());
}

fn opts(v: Value) -> Jv {
    Jv::from_value(&v)
}

#[test]
fn the_generator_makes_a_password_only_from_the_platforms_bytes() {
    let all = opts(json!({ "length": 20, "lower": true, "upper": true, "digits": true, "symbols": true, "avoidAmbiguous": false }));
    assert_eq!(generate(&all, &[]).unwrap(), Err(()), "no bytes: it asks for more, it invents none");
    // 74 characters: bytes from 222 on are thrown away, so a stream of only
    // those never makes a password.
    assert_eq!(generate(&all, &[0xff; 4096]).unwrap(), Err(()), "only rejected bytes: no password");
    let mut seed = 7u64;
    let mut bytes = vec![0u8; 4096];
    for b in bytes.iter_mut() {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        *b = (seed >> 56) as u8;
    }
    let pw = generate(&all, &bytes).unwrap().unwrap().unwrap();
    // A rejected byte in front changes nothing: it is skipped, never used
    // (the first draw is over the 26 small letters: 234 and up are rejected).
    let mut skipped = vec![234u8, 255, 240];
    skipped.extend(&bytes);
    assert_eq!(generate(&all, &skipped).unwrap().unwrap().unwrap(), pw, "rejected bytes are skipped");
    // Every prefix too short asks for more — never a shorter or a padded password.
    let used = (1..bytes.len()).find(|&n| generate(&all, &bytes[..n]).unwrap().is_ok()).unwrap();
    for n in [0, used / 2, used - 1] {
        assert_eq!(generate(&all, &bytes[..n]).unwrap(), Err(()), "{n} of the {used} bytes it draws");
    }
    assert_eq!(generate(&all, &bytes[..used]).unwrap().unwrap().unwrap(), pw, "exactly the bytes it draws");
}

#[test]
fn every_chosen_set_is_in_every_password_and_no_look_alike_when_left_out() {
    let mut seed = 0x3828u64;
    for round in 0..300 {
        let mut bytes = vec![0u8; 2048];
        for b in bytes.iter_mut() {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            *b = (seed >> 56) as u8;
        }
        let avoid = round % 2 == 0;
        let o = opts(json!({ "length": 8 + round % 121, "lower": true, "upper": round % 3 != 0, "digits": true, "symbols": round % 5 != 0, "avoidAmbiguous": avoid }));
        let pw = generate(&o, &bytes).unwrap().unwrap().unwrap();
        assert_eq!(pw.len(), 8 + round % 121);
        assert!(pw.bytes().any(|c| c.is_ascii_lowercase()) && pw.bytes().any(|c| c.is_ascii_digit()), "{pw}");
        if round % 3 != 0 {
            assert!(pw.bytes().any(|c| c.is_ascii_uppercase()), "{pw}: upper");
        } else {
            assert!(!pw.bytes().any(|c| c.is_ascii_uppercase()), "{pw}: no upper");
        }
        if avoid {
            assert!(!pw.bytes().any(|c| b"0O1lI".contains(&c)), "{pw}: no look-alike");
        }
    }
}

#[test]
fn messages_of_another_shape_are_refused_and_write_nothing() {
    let r = vault_rig::rig();
    let mut m = r.m;
    for a in [
        json!({ "passkeys": { "op": "add" , "input": passkey(json!({})).to_string(), "extra": 1 } }),
        json!({ "passkeys": { "op": "steal", "input": "{}" } }),
        json!({ "passkeys": { "input": "{}" } }),
        json!({ "passkeys": { "op": "add", "input": "{not json" } }),
        json!({ "passkeys": { "op": "add", "input": passkey(json!({})).to_string() }, "cards": {} }),
    ] {
        assert!(m.act(Card::Passwords, a.clone()).is_err(), "{a}");
    }
    for q in [
        json!({ "generator": { "q": "generate", "opts": "{}" } }),
        json!({ "generator": { "q": "generate", "opts": "{}", "random": "zz" } }),
        json!({ "generator": { "q": "generate", "opts": "{}", "random": "abc" } }),
        json!({ "otpauth": { "q": "parse" } }),
        json!({ "otpauth": { "q": "parse", "text": "\"x\"", "more": 1 } }),
        json!({ "otpauth": { "q": "collect", "state": "{\"parts\":3}", "part": "{}" } }),
    ] {
        assert!(m.query(Card::Passwords, q.clone()).is_err(), "{q}");
    }
    assert_eq!(r.store.inner.get(&vault_rig::key("aregoland_vault_passkeys")).unwrap(), None, "nothing was written");
}
