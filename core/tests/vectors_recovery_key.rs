//! The recovery key v:2 (5356n) against what the web gives (`recovery-key.json`;
//! writer `scripts/native-shared/vectors/recovery-key.ts`, the cards module's
//! face `core/src/wasm_kdf.rs`): every text opens to the same public key and
//! fingerprint natively, every refused text is refused with the same words,
//! and a new key's words, QR text and key belong together.

use aregoland_core::crypto::argon2::KdfRecord;
use aregoland_core::crypto::{b64url, CryptoError};
use aregoland_core::formats::recovery_key::{fingerprint_v2, RecoveryWords};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/recovery-key.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The face `recovery_key_open`, with its words.
fn open(text: &str, record: &str) -> Result<String, String> {
    let record: KdfRecord = serde_json::from_str(record).map_err(|e| format!("format: Argon2id record: {e}"))?;
    let words = |e: CryptoError| format!("crypto: {e}");
    let public = RecoveryWords::parse(text).map_err(words)?.key(&record).map_err(words)?.public();
    Ok(json!({ "publicKey": b64url(&public.raw()), "fingerprint": fingerprint_v2(&public) }).to_string())
}

#[test]
fn new_keys_belong_together() {
    for m in doc()["made"].as_array().unwrap() {
        let k = &m["key"];
        let words: Vec<&str> = k["words"].as_array().unwrap().iter().map(|w| w.as_str().unwrap()).collect();
        let w = RecoveryWords::parse_words(&words.join(" ")).unwrap();
        assert_eq!(w.qr_text(), k["qr"].as_str().unwrap());
        let record: KdfRecord = serde_json::from_value(k["record"].clone()).unwrap();
        let public = w.key(&record).unwrap().public();
        assert_eq!(b64url(&public.raw()), k["publicKey"].as_str().unwrap());
        assert_eq!(fingerprint_v2(&public), k["fingerprint"].as_str().unwrap());
    }
}

#[test]
fn opened_alike() {
    let d = doc();
    let rows = d["opened"].as_array().unwrap();
    assert_eq!(rows.len(), 8);
    for r in rows {
        assert_eq!(open(r["text"].as_str().unwrap(), r["record"].as_str().unwrap()).unwrap(), r["answer"].as_str().unwrap(), "{}", r["text"]);
    }
}

#[test]
fn refused_alike() {
    let d = doc();
    for r in d["refused"].as_array().unwrap() {
        let got = open(r["text"].as_str().unwrap(), r["record"].as_str().unwrap()).err().unwrap_or_else(|| "no refusal".into());
        assert_eq!(got, r["refusal"].as_str().unwrap(), "{}", r["text"]);
    }
}
