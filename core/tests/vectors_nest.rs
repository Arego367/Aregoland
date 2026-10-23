//! The Nest byte transport against the web app's vectors (nest.json, 3642k):
//! the core derives the same material, opens what the app sealed, seals the
//! same bytes from the same IVs, writes the same signature and the same held
//! proof the Nest writes.

use aregoland_core::crypto::{hex, hex_decode};
use aregoland_core::formats::nest::{self, Sealed, SignatureCheck};

fn vectors() -> serde_json::Value {
    let p = format!("{}/../native/shared/generated/vectors/nest.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &serde_json::Value) -> &str {
    v.as_str().unwrap()
}

fn material(v: &serde_json::Value) -> nest::NestMaterial {
    let m = &v["material"];
    nest::derive_material(s(&m["eudiHash"]), s(&m["accountSecret"])).unwrap()
}

fn iv_of(b64: &str) -> [u8; 12] {
    aregoland_core::crypto::b64_decode(b64).unwrap().try_into().unwrap()
}

/// `/bytes/photos/abc?part=2` of `https://nest.example:8443/bytes/photos/abc?part=2`.
fn path_of(url: &str) -> &str {
    let after = &url[url.find("://").unwrap() + 3..];
    &after[after.find('/').unwrap()..]
}

#[test]
fn derives_the_same_material() {
    let v = vectors();
    let mat = material(&v);
    assert_eq!(mat.channel_id, s(&v["material"]["channelId"]));
    assert_eq!(mat.auth_token.as_str(), s(&v["material"]["authToken"]));
    assert_eq!(hex(&mat.key[..]), s(&v["material"]["key"]));
}

#[test]
fn opens_and_reproduces_the_control_message() {
    let v = vectors();
    let mat = material(&v);
    let c = &v["control"];
    let sealed = Sealed { iv: s(&c["iv"]).into(), ct: s(&c["ct"]).into() };
    assert_eq!(nest::open_control(&mat.key, &sealed).unwrap(), s(&c["plaintext"]));
    let again = nest::seal_control_with(&mat.key, s(&c["plaintext"]), &iv_of(s(&c["iv"]))).unwrap();
    assert_eq!(again, sealed);
}

#[test]
fn opens_and_reproduces_the_piece_both_forms() {
    let v = vectors();
    let mat = material(&v);
    let p = &v["piece"];
    let plain = hex_decode(s(&p["plaintext"])).unwrap();
    assert_eq!(nest::sha256_hex(&plain), s(&p["sha256"]));
    let sealed = Sealed { iv: s(&p["iv"]).into(), ct: s(&p["ct"]).into() };
    assert_eq!(hex(&nest::open_bytes(&mat.key, &sealed).unwrap()), s(&p["plaintext"]));
    assert_eq!(nest::seal_bytes_with(&mat.key, &plain, &iv_of(s(&p["iv"]))).unwrap(), sealed);

    let wire = hex_decode(s(&p["wireBody"])).unwrap();
    assert_eq!(hex(&nest::open_piece(&mat.key, &wire).unwrap()), s(&p["plaintext"]));
    assert_eq!(hex(&nest::seal_piece_with(&mat.key, &plain, &iv_of(s(&p["iv"]))).unwrap()), s(&p["wireBody"]));
}

#[test]
fn opens_and_reproduces_the_empty_piece() {
    let v = vectors();
    let mat = material(&v);
    let e = &v["emptyPiece"];
    let wire = hex_decode(s(&e["wireBody"])).unwrap();
    assert!(nest::open_piece(&mat.key, &wire).unwrap().is_empty());
    assert_eq!(hex(&nest::seal_piece_with(&mat.key, b"", &iv_of(s(&e["iv"]))).unwrap()), s(&e["wireBody"]));
    let sealed = Sealed { iv: s(&e["iv"]).into(), ct: s(&e["ct"]).into() };
    assert!(nest::open_bytes(&mat.key, &sealed).unwrap().is_empty());
}

#[test]
fn writes_and_accepts_the_same_signature() {
    let v = vectors();
    let mat = material(&v);
    let sig = &v["signature"];
    let now = sig["now"].as_u64().unwrap();
    let path = path_of(s(&sig["url"]));
    assert_eq!(nest::sign_request(&mat.auth_token, s(&sig["method"]), path, now), s(&sig["header"]));
    assert_eq!(nest::check_request(&mat.auth_token, s(&sig["header"]), s(&sig["method"]), path, now), SignatureCheck::Valid);
    let edge = nest::SIGNATURE_WINDOW_MS;
    assert_eq!(nest::check_request(&mat.auth_token, s(&sig["header"]), s(&sig["method"]), path, now + edge), SignatureCheck::Valid);
    assert_eq!(nest::check_request(&mat.auth_token, s(&sig["header"]), s(&sig["method"]), path, now - edge), SignatureCheck::Valid);
    assert_eq!(nest::check_request(&mat.auth_token, s(&sig["header"]), s(&sig["method"]), path, now + edge + 1), SignatureCheck::Stale);
}

#[test]
fn writes_and_accepts_the_same_held_proof() {
    let v = vectors();
    let mat = material(&v);
    let h = &v["held"];
    assert_eq!(nest::held_proof(&mat.auth_token, s(&h["hash"]), s(&h["nonceHex"])), s(&h["proof"]));
    assert!(nest::held_proof_matches(&mat.auth_token, s(&h["hash"]), s(&h["nonceHex"]), s(&h["proof"])));
    let n = nest::held_nonce().unwrap();
    assert_eq!(n.len(), 2 * nest::HELD_NONCE_LEN);
    assert!(n.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
}

#[test]
fn fresh_seals_round_trip_and_differ() {
    let mat = material(&vectors());
    let a = nest::seal_piece(&mat.key, b"stueck").unwrap();
    let b = nest::seal_piece(&mat.key, b"stueck").unwrap();
    assert_ne!(a, b, "two seals of the same piece are the same bytes");
    assert_eq!(&**nest::open_piece(&mat.key, &a).unwrap(), b"stueck");
    let c = nest::seal_control(&mat.key, "{\"t\":\"want\"}").unwrap();
    assert_eq!(nest::open_control(&mat.key, &c).unwrap(), "{\"t\":\"want\"}");
}
