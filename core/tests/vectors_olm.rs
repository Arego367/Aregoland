//! The web app's Olm vectors, read by the core (N1, 3640g):
//! `native/shared/generated/vectors/olm.json`, written by
//! `scripts/native-shared/vectors/olm.ts` from the app's own functions and
//! checked by `pnpm build`.
//!
//! And the other way's file, `olm-core.json` (written by
//! `examples/olm_vectors.rs`, opened by the web app on every `pnpm build`),
//! still opens in the core.
//!
//! Every message of the line opens here, from its envelope (inbox JSON, relay
//! JSON, binary frame), with the receiver's pickled state, to exactly the
//! text and app type the web app sent; the first message names Alice and
//! opens Bob's session from his account; every packed plaintext is what the
//! core's own packer writes for that text, byte for byte; and the core's
//! envelopes for the same message are the web app's strings.
//!
//! Runs as: cargo test --test vectors_olm   (in core/)
//! Mutant:  tests/mutants/core/tests/vectors_olm.rs.patch — the app-type
//!          wrapper written through serde_json's sorted map (`_sp` before
//!          `_st`), the mistake `wire::wrap_app_type` avoids by hand.

use aregoland_core::olm::{pre_key_identity_key, Account, Session};
use aregoland_core::wire;
use serde_json::Value;

const WEB: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/olm.json");
const CORE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/olm-core.json");

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn utf16le(s: &str) -> Vec<u16> {
    unhex(s).chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect()
}

#[test]
fn the_web_line_opens_in_the_core() {
    open_line(WEB);
}

/// The core's own line (`examples/olm_vectors.rs`, which the web side opens
/// on every `pnpm build`) still opens here too — a change to the wire forms
/// that leaves it behind is red on both sides.
#[test]
fn the_core_line_still_opens() {
    open_line(CORE);
}

fn open_line(path: &str) {
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("vector file")).unwrap();
    let acc = &doc["accounts"];
    let key = |who: &str| unhex(acc[who]["pickleKeyHex"].as_str().unwrap());
    let mut bob = Account::from_pickle(acc["bob"]["pickle"].as_str().unwrap(), &key("bob")).unwrap();
    let alice = Account::from_pickle(acc["alice"]["pickle"].as_str().unwrap(), &key("alice")).unwrap();
    assert_eq!(alice.curve25519_key(), acc["alice"]["curve25519"].as_str().unwrap());
    assert_eq!(bob.fallback_key().as_deref(), acc["bob"]["fallbackKey"].as_str());
    let alice_key = acc["alice"]["curve25519"].as_str().unwrap();

    let line = doc["line"].as_array().unwrap();
    assert!(line.len() >= 6, "the line has its six messages");
    let mut bob_session_id = None;
    let mut seen = std::collections::BTreeSet::new();
    for (i, m) in line.iter().enumerate() {
        let envelope = m["envelope"].as_str().unwrap();
        seen.insert(envelope.to_string());
        let app_type = m["appType"].as_str();
        let text = utf16le(m["textUtf16le"].as_str().unwrap());
        if let Some(t) = m["text"].as_str() {
            assert_eq!(t.encode_utf16().collect::<Vec<_>>(), text, "message {i}: text and textUtf16le agree");
        }
        let (t, body) = match envelope {
            "frame" => {
                let frame = unhex(m["frameHex"].as_str().unwrap());
                let (ft, body) = wire::decode_frame(&frame).unwrap();
                (wire::olm_type_of_frame(ft).expect("an Olm frame"), body.to_vec())
            }
            "relay" => wire::parse_olm_relay(m["json"].as_str().unwrap()).unwrap(),
            "inbox" => wire::parse_olm_inbox(m["json"].as_str().unwrap()).unwrap(),
            e => panic!("message {i}: unknown envelope {e}"),
        };
        assert_eq!(t as u64, m["type"].as_u64().unwrap(), "message {i}: type");

        let plain = if i == 0 {
            assert_eq!(t, 0, "the first message is a pre-key message");
            assert_eq!(pre_key_identity_key(&body).unwrap(), alice_key, "it names Alice");
            let inbound = bob.create_inbound_session(alice_key, &body).unwrap();
            bob_session_id = Some(inbound.session.session_id());
            inbound.plaintext
        } else {
            let receiver = if m["from"] == "alice" { "bob" } else { "alice" };
            let mut s = Session::from_pickle(m["receiverBefore"].as_str().unwrap(), &key(receiver)).unwrap();
            if receiver == "bob" {
                assert_eq!(Some(s.session_id()), bob_session_id, "message {i}: on the line's session");
            }
            s.decrypt(t, &body).unwrap()
        };

        match envelope {
            "frame" => {
                let got = wire::unpack_plaintext(&plain).unwrap();
                assert_eq!(got.text, text, "message {i}: text");
                assert_eq!(got.app_type.as_deref(), app_type, "message {i}: app type");
                assert_eq!(plain, unhex(m["packedHex"].as_str().unwrap()), "message {i}: the packed plaintext as sent");
                if let Some(s) = got.text_string() {
                    assert_eq!(wire::pack_plaintext(&s, app_type).unwrap(), plain, "message {i}: the core packs it the same");
                }
                let frame = wire::encode_frame(wire::olm_frame_type(t).unwrap(), &body);
                assert_eq!(frame, unhex(m["frameHex"].as_str().unwrap()), "message {i}: the core's frame");
            }
            "relay" => {
                let s = String::from_utf8(plain).unwrap();
                let (st, sp) = wire::unwrap_app_type(&s);
                assert_eq!(st.as_deref(), app_type, "message {i}: app type");
                assert_eq!(sp.encode_utf16().collect::<Vec<_>>(), text, "message {i}: text");
                assert_eq!(wire::wrap_app_type(app_type, &sp), s, "message {i}: the core wraps it the same");
                assert_eq!(wire::olm_relay_json(t, &body), m["json"].as_str().unwrap(), "message {i}: the core's relay envelope");
            }
            _ => {
                assert_eq!(String::from_utf8(plain).unwrap().encode_utf16().collect::<Vec<_>>(), text, "message {i}: text");
                assert_eq!(wire::olm_inbox_json(t, &body), m["json"].as_str().unwrap(), "message {i}: the core's inbox envelope");
            }
        }
    }
    for e in ["inbox", "relay", "frame"] {
        assert!(seen.contains(e), "the line carries a {e} envelope");
    }
}
