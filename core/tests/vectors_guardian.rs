//! The guardian line's forms against the web app's vectors (guardian.json,
//! 3642k): the setting and every relay envelope open and are sealed again to
//! the same bytes; the seal certificate verifies.

use aregoland_core::crypto::{b64_decode, P256Public, P256Secret};
use aregoland_core::formats::guardian::{self, Recipient, SealCert, Setting};

fn vectors() -> serde_json::Value {
    let p = format!("{}/../native/shared/generated/vectors/guardian.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &serde_json::Value) -> &str {
    v.as_str().unwrap()
}

fn secret(jwk: &serde_json::Value) -> P256Secret {
    P256Secret::from_jwk_d(s(&jwk["d"])).unwrap()
}

fn public(jwk: &serde_json::Value) -> P256Public {
    P256Public::from_jwk(s(&jwk["x"]), s(&jwk["y"])).unwrap()
}

fn iv_of(b64_blob: &str) -> [u8; 12] {
    b64_decode(b64_blob).unwrap()[69..81].try_into().unwrap()
}

#[test]
fn opens_and_reproduces_the_setting() {
    let v = &vectors()["setting"];
    let child = &v["child"];
    let id = s(&child["deviceId"]);
    let got = guardian::open_setting(&secret(&child["privateJwk"]), id, s(&v["payload"])).unwrap();
    assert_eq!(got, Setting::Sealed(s(&v["plaintext"]).to_string()));
    let again = guardian::seal_setting_with(id, &public(&child["publicJwk"]), s(&v["plaintext"]), &secret(&v["ephemeralPrivateJwk"]), &iv_of(s(&v["payload"]))).unwrap();
    assert_eq!(again, s(&v["payload"]));
    // The old plaintext form passes as it came.
    let old = r#"["space-1","space-2"]"#;
    assert_eq!(guardian::open_setting(&secret(&child["privateJwk"]), id, old).unwrap(), Setting::Plain(old.to_string()));
}

#[test]
fn every_guardian_device_opens_its_relay_and_the_bytes_repeat() {
    let v = &vectors()["relay"];
    let json = s(&v["payloadJson"]);
    let parsed: serde_json::Value = serde_json::from_str(json).unwrap();
    assert_eq!(parsed, v["payload"]);
    let sealed: Vec<&str> = v["sealed"].as_array().unwrap().iter().map(s).collect();
    let guardians = v["guardians"].as_array().unwrap();
    assert_eq!(sealed.len(), guardians.len());
    for g in guardians {
        assert_eq!(guardian::open_relay(&secret(&g["privateJwk"]), s(&g["deviceId"]), &sealed).as_deref(), Some(json), "{}", g["deviceId"]);
    }
    for blob in &sealed {
        assert_eq!(b64_decode(blob).unwrap().len(), 81 + guardian::PADDED_LEN + 16, "every envelope is one size");
    }

    let keys: Vec<P256Public> = guardians.iter().map(|g| public(&g["publicJwk"])).collect();
    let recipients: Vec<Recipient> = guardians.iter().zip(&keys).map(|(g, k)| Recipient { device_id: s(&g["deviceId"]), key: k }).collect();
    let parts: Vec<(P256Secret, [u8; 12])> = v["ephemeralPrivateJwks"].as_array().unwrap().iter().zip(&sealed).map(|(e, b)| (secret(e), iv_of(b))).collect();
    assert_eq!(guardian::seal_relay_with(&recipients, json, &parts).unwrap(), sealed);
}

fn web_cert(v: &serde_json::Value) -> SealCert {
    let c = &v["cert"];
    SealCert { x: s(&c["jwk"]["x"]).into(), y: s(&c["jwk"]["y"]).into(), at: c["at"].as_i64().unwrap(), sig: s(&c["sig"]).into() }
}

#[test]
fn the_web_seal_cert_verifies() {
    let v = &vectors()["sealCert"];
    let identity = public(&v["identityPublicJwk"]);
    let device_id = s(&v["deviceId"]);
    assert_eq!(guardian::device_id(&identity), device_id);
    let cert = web_cert(v);
    assert_eq!(guardian::seal_cert_payload(device_id, &cert.x, &cert.y, cert.at), s(&v["payload"]));
    let seal = guardian::verify_seal_cert(device_id, &identity, &cert).expect("the web cert verifies");
    assert_eq!(seal, P256Public::from_jwk(&cert.x, &cert.y).unwrap());
    // The id in the old dashed AC- spelling is the same id.
    let dashed = format!("AC-{}-{}", &device_id[..12].to_uppercase(), &device_id[12..]);
    assert!(guardian::self_certifies(&dashed, &identity));
}

/// The writer's ECDSA nonce is its own (HMAC-SHA-256 over the key and the
/// message, `vectors/env.ts`), not RFC 6979: the core's signature over the
/// same payload with the same key is another valid signature — measured, not
/// assumed. The identity's private scalar is `pattern(32, 43)` mod n − 1, + 1.
#[test]
fn the_core_signs_the_same_payload_with_another_nonce() {
    let v = &vectors()["sealCert"];
    let pattern: Vec<u8> = (0..32u32).map(|i| ((i * 31 + 43) % 251) as u8).collect();
    let identity = P256Secret::from_bytes(&pattern_scalar(&pattern)).unwrap();
    assert_eq!(identity.public(), public(&v["identityPublicJwk"]), "the scalar is the writer's");
    let cert = web_cert(v);
    let seal = P256Public::from_jwk(&cert.x, &cert.y).unwrap();
    let ours = guardian::issue_seal_cert(&identity, s(&v["deviceId"]), &seal, cert.at);
    assert_eq!((&ours.x, &ours.y, ours.at), (&cert.x, &cert.y, cert.at));
    assert_ne!(ours.sig, cert.sig, "RFC 6979 gave the writer's bytes after all");
    assert!(guardian::verify_seal_cert(s(&v["deviceId"]), &identity.public(), &ours).is_some());
    assert_eq!(ours.sig, guardian::issue_seal_cert(&identity, s(&v["deviceId"]), &seal, cert.at).sig, "RFC 6979 repeats");
}

/// `mod(big(seed), n − 1) + 1` as `p256FromScalar` in `vectors/env.ts`; the
/// pattern is below n − 1, so it is the pattern plus one.
fn pattern_scalar(seed: &[u8]) -> [u8; 32] {
    let mut out: [u8; 32] = seed.try_into().unwrap();
    for b in out.iter_mut().rev() {
        let (n, carry) = b.overflowing_add(1);
        *b = n;
        if !carry {
            break;
        }
    }
    out
}
