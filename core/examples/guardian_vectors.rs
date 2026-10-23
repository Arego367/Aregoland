//! Writes `native/shared/generated/vectors/guardian-core.json` (3642k): a
//! setting sealed for a child device, a padded relay sealed for two guardian
//! devices and an identity-form seal certificate, all made by the core — for
//! the web app to open and verify with its own
//! `decryptGuardianSettingPayload`, `openGuardianRelay` and `verifySealCert`.
//! The other half of `guardian.json`, in its layout.
//!
//! Keys and IVs come from the system, so every run writes other bytes (the
//! certificate's signature is RFC 6979, deterministic for its key): written
//! once and committed, re-run only when the format changes.
//!
//!   cargo run --example guardian_vectors   (in core/)

use aregoland_core::crypto::{P256Public, P256Secret};
use aregoland_core::formats::guardian::{self, Recipient};
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/guardian-core.json");

fn device(id: &str, key: &P256Secret) -> Value {
    let (x, y) = key.public().jwk_xy();
    json!({
        "deviceId": id,
        "privateJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": key.jwk_d().as_str(), "ext": true },
        "publicJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y, "ext": true },
    })
}

fn public_jwk(k: &P256Public) -> Value {
    let (x, y) = k.jwk_xy();
    json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y, "ext": true })
}

fn main() {
    let child = P256Secret::generate().unwrap();
    let child_id = "AL-CORE-CHILD-0001";
    let setting = r#"{"kind":"visible_spaces","spaces":["space-1","space-2"]}"#;

    let guardians: Vec<(String, P256Secret)> = (1..=2).map(|i| (format!("AL-CORE-GUARDIAN-000{i}"), P256Secret::generate().unwrap())).collect();
    let pubs: Vec<P256Public> = guardians.iter().map(|(_, k)| k.public()).collect();
    let rs: Vec<Recipient> = guardians.iter().zip(&pubs).map(|((id, _), k)| Recipient { device_id: id, key: k }).collect();
    let payload = json!({ "t": "child_report", "at": 1792584000000u64, "text": "Bin bei Oma – alles gut" });
    let payload_json = serde_json::to_string(&payload).unwrap();
    let sealed = guardian::seal_relay(&rs, &payload_json).unwrap();

    let identity = P256Secret::generate().unwrap();
    let device_id = guardian::device_id(&identity.public());
    let seal = P256Secret::generate().unwrap().public();
    let at = 1792584000000i64;
    let cert = guardian::issue_seal_cert(&identity, &device_id, &seal, at);

    let doc = json!({
        "format": "guardian-core",
        "note": "The guardian formats made by the core (core/src/formats/guardian.rs) for the web app to open and verify. Written by `cargo run --example guardian_vectors`; the layout is guardian.json's. The seal certificate's signature is RFC 6979.",
        "setting": {
            "child": device(child_id, &child),
            "plaintext": setting,
            "payload": guardian::seal_setting(child_id, &child.public(), setting).unwrap(),
        },
        "relay": {
            "guardians": guardians.iter().map(|(id, k)| device(id, k)).collect::<Vec<_>>(),
            "payload": payload, "payloadJson": payload_json, "sealed": sealed,
        },
        "sealCert": {
            "deviceId": device_id,
            "identityPublicJwk": public_jwk(&identity.public()),
            "payload": guardian::seal_cert_payload(&device_id, &cert.x, &cert.y, at),
            "cert": { "jwk": { "kty": "EC", "crv": "P-256", "x": cert.x, "y": cert.y }, "at": at, "sig": cert.sig },
        },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
