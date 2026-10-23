//! Sealed at rest against the web app's vectors (sealed-store.json, 3642k):
//! under the stand-in's at-rest key the core opens what the app sealed and
//! seals the same bytes from the same IVs — small values, text, one-segment,
//! empty and two-segment blobs — and reads and writes the mirror's value
//! encoding as the app does.

use aregoland_core::crypto::{hex, hex_decode, sha256};
use aregoland_core::formats::sealed_store::{self as ss, IdbValue, SealedBytes};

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

/// `pattern(n, salt)` of the vector writer: byte i = (i·31 + salt) mod 251.
fn pattern(n: usize, salt: usize) -> Vec<u8> {
    (0..n).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

fn small(v: &serde_json::Value) -> SealedBytes {
    SealedBytes { iv: hex_decode(s(&v["iv"])).unwrap().try_into().unwrap(), data: hex_decode(s(&v["data"])).unwrap() }
}

#[test]
fn opens_and_reproduces_a_small_value() {
    let v = vectors();
    let k = key(&v);
    let b = &v["bytes"];
    let sealed = small(b);
    let plain = ss::open_bytes(&k, &sealed, s(&b["aad"])).unwrap();
    assert_eq!(hex(&plain), s(&b["plaintext"]));
    assert_eq!(ss::seal_bytes_with(&k, &plain, s(&b["aad"]), &sealed.iv).unwrap(), sealed);
}

#[test]
fn opens_and_reproduces_a_text() {
    let v = vectors();
    let k = key(&v);
    let t = &v["text"];
    let sealed = small(t);
    assert_eq!(ss::open_text(&k, &sealed, s(&t["aad"])).unwrap(), s(&t["plaintext"]));
    assert_eq!(ss::seal_text_with(&k, s(&t["plaintext"]), s(&t["aad"]), &sealed.iv).unwrap(), sealed);
}

#[test]
fn opens_and_reproduces_a_one_segment_blob() {
    let v = vectors();
    let k = key(&v);
    let b = &v["blobOneSegment"];
    let sealed = hex_decode(s(&b["sealed"])).unwrap();
    let plain = ss::open_blob(&k, &sealed, s(&b["aad"])).unwrap();
    assert_eq!(hex(&plain), s(&b["plaintext"]));
    let iv: [u8; 12] = sealed[..12].try_into().unwrap();
    assert_eq!(hex(&ss::seal_blob_with(&k, &plain, s(&b["aad"]), &[iv]).unwrap()), s(&b["sealed"]));
}

#[test]
fn opens_and_reproduces_an_empty_blob() {
    let v = vectors();
    let k = key(&v);
    let b = &v["blobEmpty"];
    let sealed = hex_decode(s(&b["sealed"])).unwrap();
    assert_eq!(sealed.len(), 12 + 16, "an empty blob is one empty segment");
    assert!(ss::open_blob(&k, &sealed, s(&b["aad"])).unwrap().is_empty());
    let iv: [u8; 12] = sealed[..12].try_into().unwrap();
    assert_eq!(hex(&ss::seal_blob_with(&k, b"", s(&b["aad"]), &[iv]).unwrap()), s(&b["sealed"]));
}

/// The web vector carries the two-segment blob only by its length, hash, first
/// IV and second segment (4 MiB of hex is too much): the core seals the same
/// plaintext with the same two IVs and must hit that hash — then those ARE the
/// web's bytes, and the core opens them.
#[test]
fn reproduces_and_opens_the_two_segment_blob() {
    let v = vectors();
    let k = key(&v);
    let b = &v["blobTwoSegments"];
    let plain = pattern(b["plaintextPattern"]["length"].as_u64().unwrap() as usize, b["plaintextPattern"]["salt"].as_u64().unwrap() as usize);
    assert_eq!(ss::segment_count(plain.len()), 2);
    let second = hex_decode(s(&b["secondSegment"])).unwrap();
    let ivs = [hex_decode(s(&b["firstSegmentIv"])).unwrap().try_into().unwrap(), second[..12].try_into().unwrap()];
    let sealed = ss::seal_blob_with(&k, &plain, s(&b["aad"]), &ivs).unwrap();
    assert_eq!(sealed.len() as u64, b["sealedLength"].as_u64().unwrap());
    assert_eq!(hex(&sha256(&[&sealed])), s(&b["sealedSha256"]));
    assert_eq!(&sealed[ss::SEALED_SEGMENT_BYTES..], &second[..]);
    assert_eq!(&**ss::open_blob(&k, &sealed, s(&b["aad"])).unwrap(), &plain[..]);
    // Segment by segment, as a streaming caller reads it.
    let first = ss::open_segment(&k, s(&b["aad"]), 0, false, &sealed[..ss::SEALED_SEGMENT_BYTES]).unwrap();
    let last = ss::open_segment(&k, s(&b["aad"]), 1, true, &second).unwrap();
    assert_eq!([&first[..], &last[..]].concat(), plain);
}

#[test]
fn a_blob_of_exactly_one_segment_is_one_segment() {
    let k = [7u8; 32];
    let plain = pattern(ss::SEGMENT_BYTES, 1);
    assert_eq!(ss::segment_count(plain.len()), 1);
    let sealed = ss::seal_blob(&k, &plain, "chat-media|x").unwrap();
    assert_eq!(sealed.len(), ss::SEALED_SEGMENT_BYTES);
    assert_eq!(&**ss::open_blob(&k, &sealed, "chat-media|x").unwrap(), &plain[..]);
}

#[test]
fn reads_and_writes_the_mirror_value() {
    let v = vectors();
    let encoded = &v["idbMirrorValue"]["encoded"];
    let decoded = ss::decode_idb_value(encoded).unwrap();
    let IdbValue::Object(members) = &decoded else { panic!("the sample is an object") };
    let get = |k: &str| members.iter().find(|(m, _)| m == k).map(|(_, v)| v.clone()).unwrap();
    assert_eq!(get("ab"), IdbValue::ArrayBuffer(pattern(5, 1)));
    assert_eq!(get("u8"), IdbValue::Uint8Array(pattern(4, 2)));
    assert_eq!(get("list"), IdbValue::Array(vec![IdbValue::Uint8Array(pattern(2, 3)), IdbValue::String("x".into())]));
    assert_eq!(get("none"), IdbValue::Null);
    assert_eq!(get("ok"), IdbValue::Bool(true));
    assert_eq!(get("n"), IdbValue::Number(3.into()));
    assert_eq!(get("id"), IdbValue::String("k1".into()));
    assert_eq!(&ss::encode_idb_value(&decoded), encoded);
}
