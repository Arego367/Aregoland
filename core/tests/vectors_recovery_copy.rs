//! The sealed recovery copy (5356av) against what the web gives
//! (`recovery-copy.json`; writer `scripts/native-shared/vectors/recovery-copy.ts`,
//! the cards module's face `core/src/wasm_kdf.rs`): the reference blob opens
//! natively to the same content from every text, and every refused blob is
//! refused with the same words.

use aregoland_core::crypto::argon2::KdfRecord;
use aregoland_core::crypto::{b64url_decode, CryptoError};
use aregoland_core::formats::recovery_copy;
use aregoland_core::formats::recovery_key::RecoveryWords;
use serde_json::Value;

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/recovery-copy.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The face `recovery_copy_open`, with its words.
fn open(text: &str, record: &str, blob: &str) -> Result<String, String> {
    let record: KdfRecord = serde_json::from_str(record).map_err(|e| format!("format: Argon2id record: {e}"))?;
    let words = |e: CryptoError| format!("crypto: {e}");
    let secret = RecoveryWords::parse(text).map_err(words)?.key(&record).map_err(words)?;
    let blob = b64url_decode(blob).map_err(words)?;
    let content = recovery_copy::open(&secret, &blob).map_err(words)?;
    String::from_utf8(content.to_vec()).map_err(|_| "format: recovery copy content is no text".into())
}

#[test]
fn opened_alike() {
    let d = doc();
    let rows = d["opened"].as_array().unwrap();
    assert_eq!(rows.len(), 4, "three texts on form 1, the QR on form 2 (5931d)");
    for r in rows {
        let got = open(r["text"].as_str().unwrap(), r["record"].as_str().unwrap(), r["blob"].as_str().unwrap()).unwrap();
        assert_eq!(got, r["content"].as_str().unwrap(), "{}", r["text"]);
    }
}

#[test]
fn refused_alike() {
    let d = doc();
    let rows = d["refused"].as_array().unwrap();
    assert_eq!(rows.len(), 7);
    for r in rows {
        let got = open(r["text"].as_str().unwrap(), r["record"].as_str().unwrap(), r["blob"].as_str().unwrap()).err().unwrap_or_else(|| "no refusal".into());
        assert_eq!(got, r["refusal"].as_str().unwrap());
    }
}
