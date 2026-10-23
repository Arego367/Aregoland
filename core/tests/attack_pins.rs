//! Attacks on the keys from what a person types (3642k): every field of a
//! sealed value changed, the wrong code, proof or PIN, cut short, empty,
//! garbage — nothing opens, nothing panics. Starts from the web app's own
//! vectors (pins.json). PBKDF2 runs at the app's 200 000 rounds, so the
//! per-byte loops reuse one derived key where the API allows it.

use aregoland_core::crypto::{self, b64_decode, P256Secret};
use aregoland_core::formats::pins::{self, AppLockState, EudiProof, PinRecord, ProofSource};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/pins.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

fn garbage(n: usize) -> Vec<u8> {
    let mut len = [0u8; 1];
    crypto::fill_random(&mut len).unwrap();
    let mut b = vec![0u8; (len[0] as usize) % n];
    crypto::fill_random(&mut b).unwrap();
    b
}

#[test]
fn attack_short_code() {
    let v = &vectors()["shortCode"];
    let (code, sealed) = (s(&v["code"]), s(&v["sealed"]));
    let blob = b64_decode(sealed.strip_prefix(pins::SHORT_CODE_PREFIX).unwrap()).unwrap();
    // iv first and last, ciphertext first, tag first and last.
    let n = blob.len();
    for i in [0, 11, 12, n - 16, n - 1] {
        let mut b = blob.clone();
        b[i] ^= 0x01;
        let t = format!("{}{}", pins::SHORT_CODE_PREFIX, crypto::b64(&b));
        assert!(pins::short_code_open(code, &t).is_err(), "byte {i} changed still opens");
    }
    assert!(pins::short_code_open("K7QX2N", sealed).is_err(), "another code");
    let cut = format!("{}{}", pins::SHORT_CODE_PREFIX, crypto::b64(&blob[..27]));
    assert!(pins::short_code_open(code, &cut).is_err(), "shorter than iv + tag");
    assert!(pins::short_code_open(code, pins::SHORT_CODE_PREFIX).is_err(), "empty");
    assert!(pins::short_code_open(code, "enc:sc1:###").is_err(), "not base64");
    let a = pins::short_code_seal(code, "x").unwrap();
    assert_ne!(a, pins::short_code_seal(code, "x").unwrap(), "two seals of the same text are the same bytes");
}

#[test]
fn attack_recovery_vault() {
    let doc = vectors();
    let w = &doc["eudi"]["wallet"];
    let proof = EudiProof { source: ProofSource::Wallet, value: s(&w["proof"]["value"]).into() };
    let mat = pins::derive_recovery_material(&proof).unwrap();
    let sealed = s(&w["sealed"]);
    assert!(pins::open_recovery_vault(&mat, sealed).is_ok(), "setup");
    let blob = b64_decode(sealed).unwrap();
    for i in 0..blob.len() {
        let mut b = blob.clone();
        b[i] ^= 0x01;
        assert!(pins::open_recovery_vault(&mat, &crypto::b64(&b)).is_err(), "byte {i} changed still opens");
    }
    for n in [1, 16, blob.len() - 28, blob.len()] {
        assert!(pins::open_recovery_vault(&mat, &crypto::b64(&blob[..blob.len() - n])).is_err(), "cut by {n}");
    }
    let self_mat = pins::derive_recovery_material(&EudiProof { source: ProofSource::SelfDeclared, value: proof.value.clone() }).unwrap();
    assert_ne!(self_mat.recovery_id, mat.recovery_id, "the source is part of the proof");
    assert!(pins::open_recovery_vault(&self_mat, sealed).is_err(), "the same value as a typed proof");
    let other = pins::derive_recovery_material(&EudiProof { source: ProofSource::Wallet, value: format!("{}x", proof.value.trim()) }).unwrap();
    assert!(pins::open_recovery_vault(&other, sealed).is_err(), "another proof");
    assert!(pins::derive_recovery_material(&EudiProof { source: ProofSource::SelfDeclared, value: " - ".into() }).is_err(), "an empty proof");
    // Opens, but is no vault: refused, not half-read.
    for not_vault in ["{}", "[]", "null", "{\"v\":2,\"eudi_hash\":\"a\",\"account_secret\":\"b\"}", "{\"v\":1,\"eudi_hash\":\"\",\"account_secret\":\"b\"}", "{\"v\":1,\"eudi_hash\":\"a\"}", "kein JSON"] {
        let t = pins::seal_recovery_vault(&mat, not_vault).unwrap();
        assert!(pins::open_recovery_vault(&mat, &t).is_err(), "{not_vault}");
    }
    for _ in 0..1000 {
        assert!(pins::open_recovery_vault(&mat, &crypto::b64(&garbage(200))).is_err());
        assert!(pins::open_recovery_vault(&mat, &String::from_utf8_lossy(&garbage(100))).is_err());
        let _ = pins::RecoveryVault::from_json(&String::from_utf8_lossy(&garbage(200)));
        let g = String::from_utf8_lossy(&garbage(60)).into_owned();
        let _ = pins::normalize_eudi_proof(&g, ProofSource::SelfDeclared);
        let _ = pins::is_self_eudi_proof_value(&g);
    }
}

#[test]
fn attack_pin_records() {
    let doc = vectors();
    let lock = AppLockState::parse(&doc["appLock"]["stored"].to_string()).unwrap();
    let rec = lock.pin.unwrap();
    let pin = s(&doc["appLock"]["pin"]);
    assert!(rec.verify(pin), "setup");
    assert!(!rec.verify("482916"), "another PIN");
    assert!(!rec.verify(&format!("{pin}0")), "a longer PIN");
    assert!(!rec.verify(""), "no PIN");
    let mut h = rec.clone();
    h.hash[0] ^= 0x01;
    assert!(!h.verify(pin), "hash changed");
    let mut sa = rec.clone();
    sa.salt[15] ^= 0x01;
    assert!(!sa.verify(pin), "salt changed");
    assert!(!PinRecord { iters: rec.iters - 1, ..rec.clone() }.verify(pin), "count changed");
    assert!(!PinRecord { iters: 0, ..rec.clone() }.verify(pin), "count 0");
    assert!(!PinRecord { hash: rec.hash[..31].to_vec(), ..rec.clone() }.verify(pin), "hash cut short");
    assert!(PinRecord::new_with("12345", 1, &[0; 16]).is_err(), "a new PIN under six digits");
    assert!(PinRecord::new_with("12345a", 1, &[0; 16]).is_err(), "a new PIN with a letter");
    assert!(PinRecord::new_with("١٢٣٤٥٦", 1, &[0; 16]).is_err(), "non-ASCII digits");
    for t in ["", "null", "[]", "{}", "{\"saltB64\":1}", "{\"saltB64\":\"\",\"hashB64\":\"\",\"iters\":-1}", "{\"saltB64\":\"\",\"hashB64\":\"\",\"iters\":1.5}", "{\"saltB64\":\"%%\",\"hashB64\":\"\",\"iters\":1}"] {
        assert!(PinRecord::parse_reports_pin(t).is_none(), "{t}");
        assert!(AppLockState::parse(t).and_then(|l| l.pin).is_none(), "{t}");
    }
    for _ in 0..1000 {
        let g = String::from_utf8_lossy(&garbage(200)).into_owned();
        let _ = PinRecord::parse_reports_pin(&g);
        let _ = AppLockState::parse(&g);
    }
}

#[test]
fn attack_nest_key_half() {
    let v = &vectors()["nestKeyHalf"];
    let key = aregoland_core::crypto::P256Public::from_jwk(s(&v["publicJwk"]["x"]), s(&v["publicJwk"]["y"])).unwrap();
    let half = s(&v["half"]);
    let stranger = P256Secret::generate().unwrap().public();
    assert_ne!(pins::nest_key_half(&stranger, s(&v["codeS1"])).unwrap(), pins::nest_key_half(&key, s(&v["codeS1"])).unwrap(), "a stranger's key gives the same half");
    let mine = pins::nest_key_half(&key, s(&v["codeS1"])).unwrap();
    assert_ne!(pins::nest_key_half(&key, "H4TW9Q").unwrap(), mine, "another first half gives the same half");
    assert_eq!(mine, half, "the web's half");
}
