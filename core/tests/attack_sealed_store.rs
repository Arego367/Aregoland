//! ATTACK: sealed at rest (3642k). Someone with a copy of the device's
//! storage (a backup, an opened phone) changes, moves, swaps or cuts sealed
//! records — without the at-rest key, which stays in the key store.
//!
//! 1. A small value: every byte of IV and data changed, another record's
//!    AAD, another key, every cut, empty, garbage — nothing opens.
//! 2. A one-segment blob: every byte changed, every cut, an added byte,
//!    another AAD, another key, empty input, garbage — nothing opens.
//! 3. A two-segment blob: segments swapped, dropped, doubled, cut at the
//!    segment border (the „end" mark), a segment moved in from another
//!    record, a byte changed in each field — nothing opens.
//! 4. The mirror value: only an object with exactly one string member
//!    `__ab`/`__u8` is bytes; bad base64 is refused; random JSON never
//!    panics and always round-trips.
//!
//! Runs as: cargo test --test attack_sealed_store   (in core/)

use aregoland_core::crypto::hex_decode;
use aregoland_core::formats::sealed_store::{self as ss, IdbValue, SealedBytes};
use serde_json::json;

fn vectors() -> serde_json::Value {
    let p = format!("{}/../native/shared/generated/vectors/sealed-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &serde_json::Value) -> &str {
    v.as_str().unwrap()
}

fn key(v: &serde_json::Value) -> [u8; 32] {
    hex_decode(s(&v["atRestKey"])).unwrap().try_into().unwrap()
}

fn garbage(seed: &mut u64, n: usize) -> Vec<u8> {
    (0..n)
        .map(|_| {
            *seed ^= *seed << 13;
            *seed ^= *seed >> 7;
            *seed ^= *seed << 17;
            *seed as u8
        })
        .collect()
}

const OTHER_KEY: [u8; 32] = [0x42; 32];

#[test]
fn attack_small_value() {
    let v = vectors();
    let k = key(&v);
    let b = &v["bytes"];
    let aad = s(&b["aad"]);
    let sealed = SealedBytes { iv: hex_decode(s(&b["iv"])).unwrap().try_into().unwrap(), data: hex_decode(s(&b["data"])).unwrap() };
    assert!(ss::open_bytes(&k, &sealed, aad).is_ok(), "the true value opens");
    for i in 0..12 {
        let mut x = sealed.clone();
        x.iv[i] ^= 1;
        assert!(ss::open_bytes(&k, &x, aad).is_err(), "iv byte {i} changed still opens");
    }
    for i in 0..sealed.data.len() {
        let mut x = sealed.clone();
        x.data[i] ^= 1;
        assert!(ss::open_bytes(&k, &x, aad).is_err(), "data byte {i} changed still opens");
    }
    for n in 0..sealed.data.len() {
        let x = SealedBytes { iv: sealed.iv, data: sealed.data[..n].to_vec() };
        assert!(ss::open_bytes(&k, &x, aad).is_err(), "data cut to {n} opens");
    }
    for other in ["chat-media|m2", "chat-media|m1 ", "chat-media|m", "", "pending-file|m1", "chat-media|m1|0|end"] {
        assert!(ss::open_bytes(&k, &sealed, other).is_err(), "opens as record {other:?}");
    }
    assert!(ss::open_bytes(&OTHER_KEY, &sealed, aad).is_err(), "another key opens it");
    // The text record must not open as the small value's record or the other way.
    let t = &v["text"];
    let text = SealedBytes { iv: hex_decode(s(&t["iv"])).unwrap().try_into().unwrap(), data: hex_decode(s(&t["data"])).unwrap() };
    assert!(ss::open_text(&k, &text, aad).is_err(), "a record moved under another id opens");
    let mut seed = 0x5eed_0000_0000_0001;
    for round in 0..2000 {
        let x = SealedBytes { iv: garbage(&mut seed, 12).try_into().unwrap(), data: garbage(&mut seed, round % 100) };
        assert!(ss::open_bytes(&k, &x, aad).is_err(), "garbage opens");
    }
}

#[test]
fn attack_one_segment_blob() {
    let v = vectors();
    let k = key(&v);
    let b = &v["blobOneSegment"];
    let aad = s(&b["aad"]);
    let sealed = hex_decode(s(&b["sealed"])).unwrap();
    assert!(ss::open_blob(&k, &sealed, aad).is_ok(), "the true blob opens");
    for i in 0..sealed.len() {
        let mut x = sealed.clone();
        x[i] ^= 0x10;
        assert!(ss::open_blob(&k, &x, aad).is_err(), "byte {i} changed still opens");
    }
    for n in 0..sealed.len() {
        assert!(ss::open_blob(&k, &sealed[..n], aad).is_err(), "cut to {n} bytes opens");
    }
    let mut longer = sealed.clone();
    longer.push(0);
    assert!(ss::open_blob(&k, &longer, aad).is_err(), "a byte added opens");
    for other in ["chat-media|m3", "chat-media|m2|0|end", ""] {
        assert!(ss::open_blob(&k, &sealed, other).is_err(), "opens as record {other:?}");
    }
    assert!(ss::open_blob(&OTHER_KEY, &sealed, aad).is_err(), "another key opens it");
    // A blob is not a small value and the other way round: the segment AAD differs.
    let as_small = SealedBytes { iv: sealed[..12].try_into().unwrap(), data: sealed[12..].to_vec() };
    assert!(ss::open_bytes(&k, &as_small, aad).is_err(), "a blob opens as a small value");
    let empty = hex_decode(s(&v["blobEmpty"]["sealed"])).unwrap();
    assert!(ss::open_blob(&k, &empty, aad).is_err(), "another record's empty blob opens here");
    let mut seed = 0x5eed_0000_0000_0002;
    for round in 0..2000 {
        assert!(ss::open_blob(&k, &garbage(&mut seed, round % 200), aad).is_err(), "garbage opens");
    }
}

#[test]
fn attack_two_segment_blob() {
    let k = [9u8; 32];
    let aad = "chat-media|big";
    let plain: Vec<u8> = (0..ss::SEGMENT_BYTES + 300).map(|i| (i % 253) as u8).collect();
    let sealed = ss::seal_blob(&k, &plain, aad).unwrap();
    let cut = ss::SEALED_SEGMENT_BYTES;
    let (first, second) = sealed.split_at(cut);
    assert_eq!(&**ss::open_blob(&k, &sealed, aad).unwrap(), &plain[..], "the true blob opens");

    assert!(ss::open_blob(&k, first, aad).is_err(), "the first segment alone (last cut off) opens");
    assert!(ss::open_blob(&k, second, aad).is_err(), "the second segment alone opens");
    assert!(ss::open_blob(&k, &[second, first].concat(), aad).is_err(), "swapped segments open");
    assert!(ss::open_blob(&k, &[first, first].concat(), aad).is_err(), "the first segment twice opens");
    assert!(ss::open_blob(&k, &[first, second, second].concat(), aad).is_err(), "a third segment added opens");
    let foreign = ss::seal_blob(&k, &plain, "chat-media|other").unwrap();
    assert!(ss::open_blob(&k, &[first, &foreign[cut..]].concat(), aad).is_err(), "another record's segment opens");
    // One byte in each field: first IV, first ciphertext, first tag, second
    // IV, second ciphertext, second tag.
    for i in [0, cut / 2, cut - 1, cut, cut + 12, sealed.len() - 1] {
        let mut x = sealed.clone();
        x[i] ^= 1;
        assert!(ss::open_blob(&k, &x, aad).is_err(), "byte {i} changed still opens");
    }
    for n in [cut - 1, cut + 27, sealed.len() - 1] {
        assert!(ss::open_blob(&k, &sealed[..n], aad).is_err(), "cut to {n} bytes opens");
    }
    // The segment marks themselves: a first segment read as the last one, a
    // last read as a middle one, a segment read at another index.
    assert!(ss::open_segment(&k, aad, 0, true, first).is_err());
    assert!(ss::open_segment(&k, aad, 1, false, second).is_err());
    assert!(ss::open_segment(&k, aad, 0, true, second).is_err());
    assert!(ss::open_segment(&k, aad, 0, false, first).is_ok());
}

#[test]
fn attack_mirror_value() {
    // Only exactly one string member is the byte form.
    let tricky = json!({ "__ab": "AAE=", "other": 1 });
    assert_eq!(ss::encode_idb_value(&ss::decode_idb_value(&tricky).unwrap()), tricky);
    assert!(matches!(ss::decode_idb_value(&tricky).unwrap(), IdbValue::Object(_)));
    assert!(matches!(ss::decode_idb_value(&json!({ "__ab": 5 })).unwrap(), IdbValue::Object(_)));
    assert!(matches!(ss::decode_idb_value(&json!({ "__u8": null })).unwrap(), IdbValue::Object(_)));
    assert!(matches!(ss::decode_idb_value(&json!({ "__AB": "AAE=" })).unwrap(), IdbValue::Object(_)));
    assert_eq!(ss::decode_idb_value(&json!({ "__u8": "" })).unwrap(), IdbValue::Uint8Array(vec![]));
    // Bad base64 is refused, deep inside too — never read as other bytes.
    for bad in ["%%", "A", "AAE=x", "AA=E"] {
        assert!(ss::decode_idb_value(&json!({ "__ab": bad })).is_err(), "__ab {bad:?} reads");
        assert!(ss::decode_idb_value(&json!({ "a": [1, { "__u8": bad }] })).is_err(), "nested __u8 {bad:?} reads");
    }
    // Random JSON: never a panic; whatever decodes encodes back to itself.
    let mut seed = 0x5eed_0000_0000_0003;
    for _ in 0..3000 {
        let bytes = garbage(&mut seed, 24);
        let v = random_json(&bytes, &mut 0, 0);
        if let Ok(d) = ss::decode_idb_value(&v) {
            assert_eq!(ss::encode_idb_value(&d), v);
        }
    }
}

/// A JSON value grown from `bytes` (a small grammar walk), biased towards the
/// tagged forms.
fn random_json(bytes: &[u8], at: &mut usize, depth: usize) -> serde_json::Value {
    let mut next = || {
        let b = bytes[*at % bytes.len()];
        *at += 1;
        b
    };
    let pick = next() % if depth > 3 { 5 } else { 8 };
    match pick {
        0 => json!(null),
        1 => json!(next() % 2 == 0),
        2 => json!(next() as i64 - 100),
        3 => json!(["AAE=", "x", "%%", "", "AQID"][next() as usize % 5]),
        4 => {
            let k = ["__ab", "__u8", "id"][next() as usize % 3];
            let v = ["AAE=", "x=", "", "AQID"][next() as usize % 4];
            json!({ k: v })
        }
        5 => {
            let n = next() % 3;
            serde_json::Value::Array((0..n).map(|_| random_json(bytes, at, depth + 1)).collect())
        }
        _ => {
            let n = next() % 3;
            let keys = ["__ab", "__u8", "k", "v"];
            serde_json::Value::Object((0..n).map(|i| (keys[(i as usize + *at) % 4].to_string(), random_json(bytes, at, depth + 1))).collect())
        }
    }
}
