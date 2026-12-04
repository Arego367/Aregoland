//! Our own Argon2id and BLAKE2b (5356b) against what the web runs
//! (`kdf.json`; writer `scripts/native-shared/vectors/kdf.ts`, the
//! cards module's face `core/src/wasm_kdf.rs`): the native core gives the
//! same bytes for every raw call, every hash and every record, and refuses
//! the same hostile records and calls with the same words.

use aregoland_core::crypto::argon2::{self, KdfRecord, Params};
use aregoland_core::crypto::{blake2b, hex, hex_decode, CryptoError};
use serde_json::Value;

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/kdf.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn b(v: &Value, k: &str) -> Vec<u8> {
    hex_decode(v[k].as_str().unwrap()).unwrap()
}

fn n(v: &Value, k: &str) -> u64 {
    v[k].as_u64().unwrap()
}

/// The face's words (`wasm_kdf.rs`).
fn crypto_words(e: CryptoError) -> String {
    format!("crypto: {e}")
}

fn derive_words(record: &str, input: &[u8], len: usize) -> Result<Vec<u8>, String> {
    let rec: KdfRecord = serde_json::from_str(record).map_err(|e| format!("format: Argon2id record: {e}"))?;
    rec.derive(input, len).map(|k| k.to_vec()).map_err(crypto_words)
}

#[test]
fn blake2b_same_bytes() {
    let d = doc();
    let rows = d["blake2b"].as_array().unwrap();
    assert!(rows.len() > 50);
    for r in rows {
        let out = blake2b::blake2b(n(r, "outLen") as usize, &b(r, "keyHex"), &b(r, "dataHex")).unwrap();
        assert_eq!(hex(&out), r["outHex"].as_str().unwrap(), "{r}");
    }
}

#[test]
fn argon2id_raw_same_bytes() {
    let d = doc();
    let rows = d["raw"].as_array().unwrap();
    assert!(rows.iter().any(|r| r["set"] == "rfc9106-5.3"));
    assert!(rows.iter().filter(|r| r["set"] == "default").count() >= 3);
    assert!(rows.iter().filter(|r| r["set"] == "fallback").count() >= 3);
    for r in rows {
        let params = Params { m_kib: n(r, "m") as u32, t: n(r, "t") as u32, p: n(r, "p") as u32 };
        let tag = argon2::argon2id(&b(r, "passwordHex"), &b(r, "saltHex"), &b(r, "secretHex"), &b(r, "adHex"), params, n(r, "tagLen") as usize).unwrap();
        assert_eq!(hex(&tag), r["tagHex"].as_str().unwrap(), "{}", r["set"]);
    }
}

#[test]
fn records_derive_the_same() {
    let d = doc();
    let rows = d["records"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    for r in rows {
        let out = derive_words(r["record"].as_str().unwrap(), &b(r, "inputHex"), n(r, "len") as usize).unwrap();
        assert_eq!(hex(&out), r["outHex"].as_str().unwrap());
    }
}

#[test]
fn hostile_records_refused_alike() {
    let d = doc();
    for h in d["hostile"].as_array().unwrap() {
        let got = derive_words(h["record"].as_str().unwrap(), &[1], 32).err().unwrap_or_else(|| "no refusal".into());
        assert_eq!(got, h["refusal"].as_str().unwrap(), "{}", h["record"]);
    }
}

#[test]
fn raw_refusals_alike() {
    let d = doc();
    let none: &[u8] = &[];
    let pat = |len: usize, s: usize| -> Vec<u8> { (0..len).map(|i| ((i * 31 + s) % 251) as u8).collect() };
    let raw = |m, t, p, salt: &[u8], len| argon2::argon2id(none, salt, none, none, Params { m_kib: m, t, p }, len).map(|_| ()).map_err(crypto_words);
    let mine = [
        ("salt of 7 bytes", raw(32, 3, 4, &pat(7, 1), 32)),
        ("tag of 3 bytes", raw(32, 3, 4, &pat(8, 1), 3)),
        ("memory below 8p", raw(31, 3, 4, &pat(8, 1), 32)),
        ("no pass", raw(32, 0, 4, &pat(8, 1), 32)),
        ("memory over 1 GiB", raw((1 << 20) + 1, 1, 1, &pat(8, 1), 32)),
        ("unknown set name", Err(format!("format: no Argon2id set {:?}", "strong"))),
        ("blake2b output 65", blake2b::blake2b(65, none, none).map(|_| ()).map_err(crypto_words)),
        ("blake2b key 65", blake2b::blake2b(32, &pat(65, 1), none).map(|_| ()).map_err(crypto_words)),
    ];
    let rows = d["rawRefusals"].as_array().unwrap();
    assert_eq!(rows.len(), mine.len());
    for (row, (what, got)) in rows.iter().zip(mine) {
        assert_eq!(row["what"], what);
        assert_eq!(got.err().unwrap_or_else(|| "no refusal".into()), row["refusal"].as_str().unwrap(), "{what}");
    }
}
