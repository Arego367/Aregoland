//! Writes `native/shared/generated/vectors/sealed-store-core.json` (3642k):
//! a small value, a text, a one-segment, an empty and a two-segment blob
//! sealed at rest by the core, and the mirror sample encoded by it — for the
//! web app's `media-at-rest.ts` and `idb-mirror.ts` to read; the other half
//! of `sealed-store.json`.
//!
//! Sealed under the at-rest key of `sealed-store.json` — the key the vector
//! stand-in gives the web app, since the app reads only under ITS key. The
//! two-segment blob goes by its IVs, length and hash (its 4 MiB would not fit
//! a committed file): the check makes the app seal the same plaintext from
//! the same IVs, which must hit the core's hash, and opens that.
//!
//! The IVs come from the system, so every run writes other bytes: written
//! once and committed, re-run only when the format changes.
//!
//!   cargo run --example sealed_store_vectors   (in core/)

use aregoland_core::crypto::{hex, hex_decode, sha256};
use aregoland_core::formats::sealed_store::{self as ss, IdbValue};
use serde_json::json;

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors");

/// `pattern(n, salt)` of the vector writer: byte i = (i·31 + salt) mod 251.
fn pattern(n: usize, salt: usize) -> Vec<u8> {
    (0..n).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

fn main() {
    let web: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{DIR}/sealed-store.json")).unwrap()).unwrap();
    let key_hex = web["atRestKey"].as_str().unwrap();
    let key: [u8; 32] = hex_decode(key_hex).unwrap().try_into().unwrap();

    let small = pattern(80, 20);
    let bytes = ss::seal_bytes(&key, &small, "chat-media|core-1").unwrap();
    let text = "Notiz für später ✓";
    let sealed_text = ss::seal_text(&key, text, "pending-file|core-2|meta").unwrap();
    let one = pattern(2000, 21);
    let blob_one = ss::seal_blob(&key, &one, "chat-media|core-3").unwrap();
    let blob_empty = ss::seal_blob(&key, b"", "chat-media|core-4").unwrap();
    let (big_len, big_salt) = (ss::SEGMENT_BYTES + 777, 22);
    let big = ss::seal_blob(&key, &pattern(big_len, big_salt), "chat-media|core-5").unwrap();
    let cut = ss::SEALED_SEGMENT_BYTES;

    // The web writer's mirror sample (`mirrorSample` in sealed.ts).
    let sample = IdbValue::Object(vec![
        ("id".into(), IdbValue::String("k1".into())),
        ("n".into(), IdbValue::Number(3.into())),
        ("ok".into(), IdbValue::Bool(true)),
        ("none".into(), IdbValue::Null),
        ("ab".into(), IdbValue::ArrayBuffer(pattern(5, 1))),
        ("u8".into(), IdbValue::Uint8Array(pattern(4, 2))),
        ("list".into(), IdbValue::Array(vec![IdbValue::Uint8Array(pattern(2, 3)), IdbValue::String("x".into())])),
    ]);

    let doc = json!({
        "format": "sealed-store-core",
        "note": "Values and blobs sealed at rest by the core (core/src/formats/sealed_store.rs) under the at-rest key of sealed-store.json, and the mirror sample as the core encodes it, for the web app to read. Written by `cargo run --example sealed_store_vectors`.",
        "atRestKey": key_hex,
        "bytes": { "aad": "chat-media|core-1", "plaintext": hex(&small), "iv": hex(&bytes.iv), "data": hex(&bytes.data) },
        "text": { "aad": "pending-file|core-2|meta", "plaintext": text, "iv": hex(&sealed_text.iv), "data": hex(&sealed_text.data) },
        "blobOneSegment": { "aad": "chat-media|core-3", "plaintext": hex(&one), "sealed": hex(&blob_one) },
        "blobEmpty": { "aad": "chat-media|core-4", "sealed": hex(&blob_empty) },
        "blobTwoSegments": {
            "aad": "chat-media|core-5",
            "plaintextPattern": { "length": big_len, "salt": big_salt },
            "ivs": [hex(&big[..12]), hex(&big[cut..cut + 12])],
            "sealedLength": big.len(),
            "sealedSha256": hex(&sha256(&[&big])),
        },
        "idbMirrorValue": { "encoded": ss::encode_idb_value(&sample) },
    });
    let out = format!("{DIR}/sealed-store-core.json");
    std::fs::write(&out, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {out}");
}
