//! Writes `native/shared/generated/vectors/p2p-receive-core.json` (N2 step
//! "P2P and calls", third part): ECDH frames the core sealed on a line key and
//! plaintexts it packed, each with what the receive rule must make of them —
//! for the web app to receive with its own rule and line key. The other half
//! of `p2p-receive.json`.
//!
//! Keys and IVs come from the system, so every run writes other bytes:
//! written once and committed, re-run only when the format changes.
//!
//!   cargo run --example p2p_receive_vectors   (in core/)

use aregoland_core::crypto::{hex, P256Secret};
use aregoland_core::formats::p2p::{self, ek_jwk, SessionKey};
use aregoland_core::formats::p2p_receive::{self as rx, LineState};
use aregoland_core::wire;
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/p2p-receive-core.json");

fn want(raw: &str, key: &SessionKey) -> Value {
    let line = LineState { signal_proven: false, session_key: true, signal_session: false };
    let rx::LineFrame::Ecdh { outer } = rx::read_text(raw).unwrap() else { panic!("not an ECDH frame: {raw}") };
    let ct = rx::ecdh_ciphertext(line, &outer).unwrap();
    let opened = rx::Opened { text: Some(aregoland_core::jsv::jv::Jv::s(&p2p::decrypt_text(key, &ct).unwrap())), inner: outer };
    serde_json::from_str(&opened.json()).unwrap()
}

fn main() {
    let own = P256Secret::generate().unwrap();
    let peer = P256Secret::generate().unwrap();
    let key = SessionKey::derive(&own, &peer.public());
    let own_jwk = ek_jwk(&own.public());
    let sealed = [
        ("introduction", p2p::seal_frame(&key, Some("id"), r#"{"deviceId":"AL-K","displayName":"Kern"}"#).unwrap()),
        ("untagged", p2p::seal_frame(&key, None, "Kern → Web, ä\"\\ 😀").unwrap()),
        ("call", p2p::seal_frame(&key, Some("call"), r#"{"_t":"call","action":"hangup"}"#).unwrap()),
        ("empty text", p2p::seal_frame(&key, Some("ack"), "").unwrap()),
    ];
    let frames: Vec<Value> = sealed.iter().map(|(label, raw)| json!({ "label": label, "raw": raw, "want": want(raw, &key) })).collect();
    let packs = [
        ("untagged", wire::pack_plaintext("Kern 😀", None).unwrap()),
        ("tagged id", wire::pack_plaintext(r#"{"deviceId":"AL-K"}"#, Some("id")).unwrap()),
        ("a long base64 run", wire::pack_plaintext(&format!("x{}y", "QUJD".repeat(40)), Some("file")).unwrap()),
    ];
    let packed: Vec<Value> = packs
        .iter()
        .map(|(label, bytes)| json!({ "label": label, "hex": hex(bytes), "want": serde_json::from_str::<Value>(&rx::opened_packed(bytes).unwrap().json()).unwrap() }))
        .collect();
    let doc = json!({
        "format": "p2p-receive-core",
        "note": "ECDH frames sealed by the core (core/src/formats/p2p.rs) on a line key, and plaintexts it packed (core/src/wire.rs), each with what the receive rule (core/src/formats/p2p_receive.rs) makes of them; the web receives them with its own rule and the line key from ownD/ownPublic and peerPublic. Written by `cargo run --example p2p_receive_vectors`.",
        "ownD": own.jwk_d().as_str(),
        "ownPublic": own_jwk,
        "peerPublic": ek_jwk(&peer.public()),
        "frames": frames,
        "packed": packed,
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
