//! `PWv1` / `enc:pw1:` against the web app's vectors (cloud.json, 3642k):
//! the core opens what the web sealed, and seals the same bytes from the
//! same ephemeral key and IV.

use aregoland_core::crypto::{hex, hex_decode, P256Public, P256Secret};
use aregoland_core::formats::cross_owner;

fn vectors() -> serde_json::Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn secret(jwk: &serde_json::Value) -> P256Secret {
    P256Secret::from_jwk_d(jwk["d"].as_str().unwrap()).unwrap()
}

fn public(jwk: &serde_json::Value) -> P256Public {
    P256Public::from_jwk(jwk["x"].as_str().unwrap(), jwk["y"].as_str().unwrap()).unwrap()
}

#[test]
fn opens_and_reproduces_the_web_blob() {
    let v = &vectors()["pwcv1"];
    let r = &v["recipient"];
    let blob = hex_decode(v["blob"].as_str().unwrap()).unwrap();
    let me = secret(&r["privateJwk"]);
    let id = r["deviceId"].as_str().unwrap();
    let plain = cross_owner::open(&me, id, &blob).unwrap();
    assert_eq!(hex(&plain), v["plaintext"].as_str().unwrap());
    assert_eq!(cross_owner::plaintext_size(blob.len()), plain.len());

    let eph = secret(&v["ephemeralPrivateJwk"]);
    let mut iv = [0u8; 12];
    iv.copy_from_slice(&blob[69..81]);
    let again = cross_owner::seal_with(id, &public(&r["publicJwk"]), &plain, &eph, &iv).unwrap();
    assert_eq!(hex(&again), v["blob"].as_str().unwrap());
}

#[test]
fn opens_the_web_name() {
    let v = vectors();
    let r = &v["pwcv1"]["recipient"];
    let name = &v["pw1Name"];
    let got = cross_owner::open_text(&secret(&r["privateJwk"]), r["deviceId"].as_str().unwrap(), name["stored"].as_str().unwrap()).unwrap();
    assert_eq!(got, name["plaintext"].as_str().unwrap());
    assert_eq!(cross_owner::open_text(&secret(&r["privateJwk"]), "x", "Altname.pdf").unwrap(), "Altname.pdf");
}

/// Attack test: bound to the recipient's id, its key, every byte.
#[test]
fn attack_pwcv1_binding() {
    let v = &vectors()["pwcv1"];
    let r = &v["recipient"];
    let me = secret(&r["privateJwk"]);
    let id = r["deviceId"].as_str().unwrap();
    let blob = hex_decode(v["blob"].as_str().unwrap()).unwrap();
    assert!(cross_owner::open(&me, "AL-SOMEONE-ELSE", &blob).is_err(), "another device id opens it");
    assert!(cross_owner::open(&P256Secret::generate().unwrap(), id, &blob).is_err(), "another key opens it");
    for i in [0, 4, 70, 81, blob.len() - 1] {
        let mut b = blob.clone();
        b[i] ^= 0x01;
        assert!(cross_owner::open(&me, id, &b).is_err(), "byte {i} changed still opens");
    }
    assert!(cross_owner::open(&me, id, &blob[..blob.len() - 1]).is_err());
    assert!(cross_owner::open(&me, id, &blob[..cross_owner::HEADER_LEN + 15]).is_err());
    let fresh = cross_owner::seal(id, &me.public(), b"x").unwrap();
    let fresh2 = cross_owner::seal(id, &me.public(), b"x").unwrap();
    assert_ne!(fresh, fresh2, "two seals of the same text are the same bytes");
    assert_eq!(&**cross_owner::open(&me, id, &fresh).unwrap(), b"x");
}
