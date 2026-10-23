//! Writes `native/shared/generated/vectors/p2p-core.json` (3642k): a P2P
//! line the core opened on the ECDH layer — both ephemeral keys with their
//! `ek`, the introduction of each side as the `id_relay` the server passes
//! on, and an untagged and a tagged control frame — for the web app to read
//! with its own `deriveSessionKey` and `decryptForConn`. The other half of
//! `p2p.json`.
//!
//! Keys and IVs come from the system, so every run writes other bytes:
//! written once and committed, re-run only when the format changes.
//!
//!   cargo run --example p2p_vectors   (in core/)

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::p2p::{self, SessionKey, ID_TYPE};
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/p2p-core.json");

fn private_jwk(k: &P256Secret) -> Value {
    let (x, y) = k.public().jwk_xy();
    json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": k.jwk_d().as_str(), "ext": true })
}

fn main() {
    let (initiator, responder) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let (ek_i, ek_r) = (p2p::ek_jwk(&initiator.public()), p2p::ek_jwk(&responder.public()));
    // Each side from its own half and the other's `ek`, as offer and answer carry them.
    let key_i = SessionKey::derive(&initiator, &p2p::parse_ek(&ek_r).unwrap());
    let key_r = SessionKey::derive(&responder, &p2p::parse_ek(&ek_i).unwrap());
    assert_eq!(key_i.raw(), key_r.raw());

    let id_frame = |key: &SessionKey, from: &str, plaintext: Value| {
        let text = serde_json::to_string(&plaintext).unwrap();
        let frame = p2p::seal_frame(key, Some(ID_TYPE), &text).unwrap();
        let relay: Value = serde_json::from_str(&p2p::id_relay(&frame)).unwrap();
        json!({ "from": from, "frame": frame, "relay": relay, "plaintext": text })
    };
    let receipt = r#"{"type":"msg_ack","id":"m-core-1"}"#;
    let doc = json!({
        "format": "p2p-core",
        "note": "A P2P line on the ECDH layer made by the core (core/src/formats/p2p.rs) for the web app to read with deriveSessionKey and decryptForConn. Written by `cargo run --example p2p_vectors`.",
        "initiator": { "privateJwk": private_jwk(&initiator), "ek": ek_i },
        "responder": { "privateJwk": private_jwk(&responder), "ek": ek_r },
        "idFrames": [
            id_frame(&key_i, "initiator", json!({ "deviceId": "c0a1e0000000000000000001", "signalCapable": true, "deliveryCapable": true, "compactWire": 1, "note": "Kern → Web, ä\"\\" })),
            id_frame(&key_r, "responder", json!({ "deviceId": "c0a1e0000000000000000002", "signalCapable": false })),
        ],
        "untagged": { "frame": p2p::seal_frame(&key_i, None, "hallo vom Kern ✓").unwrap(), "plaintext": "hallo vom Kern ✓" },
        "tagged": { "frame": p2p::seal_frame(&key_i, Some("msg_ack"), receipt).unwrap(), "t": "msg_ack", "plaintext": receipt },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
