//! Keys from what a person types, against the web app's vectors (pins.json,
//! 3642k): the core opens what the web sealed, derives the same marks and
//! records, and seals the same bytes from the same IV and salt.

use aregoland_core::crypto::{b64_decode, P256Public};
use aregoland_core::formats::pins::{self, AppLockState, EudiProof, PinRecord, ProofSource, RecoveryVault};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/pins.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

fn proof(v: &Value) -> EudiProof {
    EudiProof { source: ProofSource::from_stored(s(&v["source"])), value: s(&v["value"]).to_string() }
}

fn iv_of(b64: &str) -> [u8; 12] {
    b64_decode(b64).unwrap()[..12].try_into().unwrap()
}

#[test]
fn iterations_are_the_apps() {
    let it = &vectors()["iterations"];
    assert_eq!(it["shortCode"], pins::SHORT_CODE_ITERATIONS);
    assert_eq!(it["eudiRoot"], pins::EUDI_ROOT_ITERATIONS);
    assert_eq!(it["appLockPin"], pins::APP_LOCK_PIN_ITERATIONS);
    assert_eq!(it["reportsPin"], pins::REPORTS_PIN_ITERATIONS);
    assert_eq!(it["nestKeyHalf"], pins::NEST_KEY_HALF_ITERATIONS);
}

#[test]
fn short_code_opens_and_reproduces() {
    let v = &vectors()["shortCode"];
    let sealed = s(&v["sealed"]);
    for code in [s(&v["code"]), s(&v["typedCode"])] {
        assert_eq!(pins::short_code_open(code, sealed).unwrap(), s(&v["plaintext"]), "code {code:?}");
    }
    let iv = iv_of(sealed.strip_prefix(pins::SHORT_CODE_PREFIX).unwrap());
    assert_eq!(pins::short_code_seal_with(s(&v["code"]), s(&v["plaintext"]), &iv).unwrap(), sealed);
    assert_eq!(pins::short_code_open("X", "Alter Name").unwrap(), "Alter Name", "old plain text reads as it is");
}

#[test]
fn eudi_normalising_is_the_apps() {
    for c in vectors()["eudi"]["normalize"].as_array().unwrap() {
        let src = ProofSource::from_stored(s(&c["source"]));
        assert_eq!(pins::normalize_eudi_proof(s(&c["value"]), src), s(&c["normalized"]), "{:?}", c["value"]);
        assert_eq!(pins::is_self_eudi_proof_value(s(&c["value"])), c["isSelf"].as_bool().unwrap(), "{:?}", c["value"]);
    }
}

#[test]
fn eudi_recovery_opens_and_reproduces() {
    let doc = vectors();
    for w in [&doc["eudi"]["self"], &doc["eudi"]["wallet"]] {
        let p = proof(&w["proof"]);
        let mat = pins::derive_recovery_material(&p).unwrap();
        assert_eq!(mat.recovery_id, s(&w["recoveryId"]));
        assert_eq!(pins::eudi_proof_fingerprint(&p), s(&w["fingerprint"]));

        let json = s(&w["vaultJson"]);
        let sealed = s(&w["sealed"]);
        assert_eq!(pins::open_recovery_vault_text(&mat, sealed).unwrap(), json);
        let vault = pins::open_recovery_vault(&mat, sealed).unwrap();
        assert_eq!(vault, RecoveryVault::from_json(json).unwrap());
        assert_eq!(vault.to_json(), json, "the vault writes back to the app's JSON");
        assert_eq!(pins::recovery_vault_fingerprint(&vault), s(&w["vaultFingerprint"]));
        assert_eq!(pins::seal_recovery_vault_with(&mat, json, &iv_of(sealed)).unwrap(), sealed);
    }
}

#[test]
fn pin_records_verify_and_reproduce() {
    let doc = vectors();
    let lock = AppLockState::parse(&doc["appLock"]["stored"].to_string()).unwrap();
    let rec = lock.pin.clone().unwrap();
    let pin = s(&doc["appLock"]["pin"]);
    assert!(rec.verify(pin));
    assert!(!rec.verify("000000"));
    let again = PinRecord::new_with(pin, rec.iters, rec.salt.as_slice().try_into().unwrap()).unwrap();
    assert_eq!(again, rec);
    assert_eq!(AppLockState::parse(&lock.to_json()).unwrap(), lock);

    let rp = PinRecord::parse_reports_pin(&doc["reportsPin"]["stored"].to_string()).unwrap();
    let pin = s(&doc["reportsPin"]["pin"]);
    assert!(rp.verify(pin));
    assert_eq!(PinRecord::new_with(pin, rp.iters, rp.salt.as_slice().try_into().unwrap()).unwrap(), rp);
    assert_eq!(rp.iters, pins::REPORTS_PIN_ITERATIONS);
}

#[test]
fn nest_key_half_is_the_apps() {
    let v = &vectors()["nestKeyHalf"];
    let key = P256Public::from_jwk(s(&v["publicJwk"]["x"]), s(&v["publicJwk"]["y"])).unwrap();
    assert_eq!(pins::nest_key_half(&key, s(&v["codeS1"])).unwrap(), s(&v["half"]));
    assert_eq!(pins::nest_key_half(&key, &s(&v["codeS1"]).to_uppercase()).unwrap(), s(&v["half"]), "S1 is upper-cased");
}
