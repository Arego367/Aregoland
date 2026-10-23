//! Writes `native/shared/generated/vectors/olm-core.json` (N1, 3640g): a 1:1
//! line made by the core, in every envelope the web app reads, for the web
//! side to open (`tests/olm-core-vectors.smoke.mjs`) — the other half of
//! `olm.json`. Same layout as `olm.json`.
//!
//! vodozemac takes its randomness from the system here, so every run writes
//! other bytes: the file is written once and committed, not compared. A new
//! one is due when the core's wire forms change.
//!
//!   cargo run --example olm_vectors   (in core/)

use aregoland_core::olm::{Account, Session};
use aregoland_core::wire;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/olm-core.json");

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn utf16le(s: &str) -> String {
    s.encode_utf16().flat_map(|u| u.to_le_bytes()).map(|x| format!("{x:02x}")).collect()
}

fn main() {
    let alice_key: Vec<u8> = (0..32u8).map(|i| i.wrapping_mul(7).wrapping_add(3)).collect();
    let bob_key: Vec<u8> = (0..32u8).map(|i| i.wrapping_mul(11).wrapping_add(5)).collect();
    let alice = Account::new();
    let mut bob = Account::new();
    let fallback = bob.generate_fallback_key().unwrap();
    let accounts = json!({
        "alice": { "pickle": alice.pickle(&alice_key).unwrap(), "pickleKeyHex": hex(&alice_key), "curve25519": alice.curve25519_key(), "ed25519": alice.ed25519_key() },
        "bob": { "pickle": bob.pickle(&bob_key).unwrap(), "pickleKeyHex": hex(&bob_key), "curve25519": bob.curve25519_key(), "ed25519": bob.ed25519_key(), "fallbackKey": fallback },
    });
    let blob = STANDARD.encode((0..120u32).map(|i| (i * 37 % 251) as u8).collect::<Vec<_>>());
    let steps: Vec<(&str, &str, Option<&str>, String)> = vec![
        ("alice", "inbox", None, r#"{"t":"space_sync","space":"kern-haus","rev":1}"#.to_string()),
        ("bob", "frame", None, r#"{"_t":"msg","id":"k-0001","text":"Hallo aus dem Kern – äöüß","at":1792584000000}"#.to_string()),
        ("alice", "relay", Some("msg_ack"), r#"["k-0001"]"#.to_string()),
        ("alice", "frame", Some("file"), format!(r#"{{"id":"k-a","i":0,"d":"{blob}"}}"#)),
        ("bob", "relay", None, "ohne App-Typ über den Notweg".to_string()),
        ("bob", "inbox", None, "zurück über den Briefkasten".to_string()),
    ];
    let mut a: Session = alice.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
    let mut b: Option<Session> = None;
    let mut line: Vec<Value> = Vec::new();
    for (from, envelope, app_type, text) in steps {
        let sender = if from == "alice" { &mut a } else { b.as_mut().unwrap() };
        let mut entry = json!({ "from": from, "envelope": envelope, "appType": app_type, "text": text, "textUtf16le": utf16le(&text) });
        let (t, body) = if envelope == "frame" {
            let packed = wire::pack_plaintext(&text, app_type).unwrap();
            let m = sender.encrypt(&packed).unwrap();
            entry["frameHex"] = json!(hex(&wire::encode_frame(wire::olm_frame_type(m.message_type).unwrap(), &m.body)));
            entry["packedHex"] = json!(hex(&packed));
            (m.message_type, m.body)
        } else {
            let plain = if envelope == "relay" { wire::wrap_app_type(app_type, &text) } else { text.clone() };
            let m = sender.encrypt(plain.as_bytes()).unwrap();
            entry["json"] = json!(if envelope == "relay" { wire::olm_relay_json(m.message_type, &m.body) } else { wire::olm_inbox_json(m.message_type, &m.body) });
            (m.message_type, m.body)
        };
        entry["type"] = json!(t);
        entry["receiverBefore"] = Value::Null;
        if from == "alice" && b.is_none() {
            b = Some(bob.create_inbound_session(&alice.curve25519_key(), &body).unwrap().session);
        } else {
            let (receiver, key) = if from == "alice" { (b.as_mut().unwrap(), &bob_key) } else { (&mut a, &alice_key) };
            entry["receiverBefore"] = json!(receiver.pickle(key).unwrap());
            receiver.decrypt(t, &body).unwrap();
        }
        line.push(entry);
    }
    let doc = json!({
        "format": "olm-core",
        "sources": ["core/src/olm.rs", "core/src/wire.rs", "core/examples/olm_vectors.rs"],
        "note": "Written by the native core (cargo run --example olm_vectors), committed once — vodozemac draws from the system there. Same layout as olm.json; every text here is well-formed, so text always stands beside textUtf16le.",
        "accounts": accounts,
        "after": { "alice": a.pickle(&alice_key).unwrap(), "bob": b.as_ref().unwrap().pickle(&bob_key).unwrap() },
        "line": line,
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
