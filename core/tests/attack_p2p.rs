//! Attacks on the ECDH layer of a P2P line (3642k): a frame opens only under
//! the line's key, the relay carries only introductions, the proven session's
//! frames are never read here, and nothing panics. The `ek` themselves are
//! unsigned by design (card 4.18): a server in the middle is out of this
//! layer's reach, which the tests do not pretend otherwise.

use aregoland_core::crypto::{self, b64, b64_decode, P256Secret};
use aregoland_core::formats::p2p::{self, SessionKey};
use serde_json::{json, Value};

fn line() -> (SessionKey, SessionKey) {
    let (a, b) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let ek_a = p2p::ek_jwk(&a.public());
    let ek_b = p2p::ek_jwk(&b.public());
    (SessionKey::derive(&a, &p2p::parse_ek(&ek_b).unwrap()), SessionKey::derive(&b, &p2p::parse_ek(&ek_a).unwrap()))
}

const INTRO: &str = r#"{"deviceId":"5f75c5d3beba300a85aff817","signalCapable":true}"#;

#[test]
fn attack_frame_every_byte_and_truncation() {
    let (a, b) = line();
    let frame = p2p::seal_frame(&a, Some("id"), INTRO).unwrap();
    assert_eq!(p2p::open_frame(&b, &frame).unwrap().text, INTRO);
    let v: Value = serde_json::from_str(&frame).unwrap();
    let ct = b64_decode(v["ct"].as_str().unwrap()).unwrap();
    for i in 0..ct.len() {
        let mut c = ct.clone();
        c[i] ^= 0x01;
        let bad = json!({ "t": "id", "ct": b64(&c) }).to_string();
        assert!(p2p::open_frame(&b, &bad).is_err(), "byte {i} (iv/ct/tag) changed still opens");
    }
    for n in 0..ct.len() {
        let bad = json!({ "t": "id", "ct": b64(&ct[..n]) }).to_string();
        assert!(p2p::open_frame(&b, &bad).is_err(), "cut to {n} still opens");
    }
}

#[test]
fn attack_wrong_key_and_wrong_ek() {
    let (a, _) = line();
    let (_, other) = line();
    let frame = p2p::seal_frame(&a, Some("id"), INTRO).unwrap();
    assert!(p2p::open_frame(&other, &frame).is_err());
    // An `ek` that is no P-256 point, or no P-256 JWK.
    let good = p2p::ek_jwk(&P256Secret::generate().unwrap().public());
    let mut wrong_crv = good.clone();
    wrong_crv["crv"] = json!("P-384");
    let mut wrong_kty = good.clone();
    wrong_kty["kty"] = json!("OKP");
    let mut off_curve = good.clone();
    let mut y = crypto::b64url_decode(good["y"].as_str().unwrap()).unwrap();
    y[31] ^= 1;
    off_curve["y"] = json!(crypto::b64url(&y));
    let mut short = good.clone();
    short["x"] = json!("AAAA");
    for (name, ek) in [("crv", wrong_crv), ("kty", wrong_kty), ("off curve", off_curve), ("short x", short), ("empty", json!({})), ("string", json!("ek"))] {
        assert!(p2p::parse_ek(&ek).is_err(), "{name} ek accepted");
    }
}

#[test]
fn attack_relay_carries_only_introductions() {
    let (a, b) = line();
    let intro = p2p::seal_frame(&a, Some("id"), INTRO).unwrap();
    assert_eq!(p2p::open_id_relay(&b, &p2p::id_relay(&intro)).unwrap(), INTRO);
    for t in [Some("msg_ack"), Some("call"), None] {
        let other = p2p::seal_frame(&a, t, INTRO).unwrap();
        assert!(p2p::open_id_relay(&b, &p2p::id_relay(&other)).is_err(), "{t:?} passes as an introduction");
    }
    let wrong_wrapper = json!({ "type": "call_relay", "payload": intro }).to_string();
    assert!(p2p::open_id_relay(&b, &wrong_wrapper).is_err());
    assert!(p2p::open_id_relay(&b, r#"{"type":"id_relay"}"#).is_err());
    assert!(p2p::open_id_relay(&b, r#"{"type":"id_relay","payload":7}"#).is_err());
}

#[test]
fn attack_proven_session_frames_are_not_read_here() {
    let (a, b) = line();
    let frame = p2p::seal_frame(&a, Some("id"), INTRO).unwrap();
    let v: Value = serde_json::from_str(&frame).unwrap();
    for t in ["olm", "sig"] {
        let relabelled = json!({ "t": t, "ct": v["ct"] }).to_string();
        assert!(p2p::open_frame(&b, &relabelled).is_err(), "t:{t} read on the ECDH layer");
    }
    assert!(p2p::open_frame(&b, &json!({ "t": 1, "ct": v["ct"] }).to_string()).is_err());
}

#[test]
fn attack_garbage_fuzz_never_panics() {
    let (a, b) = line();
    let frame = p2p::seal_frame(&a, None, "hallo").unwrap();
    for f in ["", "{}", "[]", "null", r#"{"ct":""}"#, r#"{"ct":"!!"}"#, r#"{"ct":"AAAA"}"#] {
        assert!(p2p::open_frame(&b, f).is_err(), "{f:?} opens");
        assert!(p2p::open_id_relay(&b, f).is_err());
        assert!(p2p::decrypt_text(&b, f).is_err());
    }
    for round in 0..3000usize {
        let n = crypto::random::<1>().unwrap()[0] as usize;
        let mut buf = vec![0u8; n];
        crypto::fill_random(&mut buf).unwrap();
        let text = String::from_utf8_lossy(&buf);
        assert!(p2p::open_frame(&b, &text).is_err());
        assert!(p2p::decrypt_text(&b, &b64(&buf)).is_err());
        let _ = p2p::parse_ek(&json!({ "kty": "EC", "crv": "P-256", "x": crypto::b64url(&buf), "y": crypto::b64url(&buf) }));
        let mut fb = frame.clone().into_bytes();
        let at = round % fb.len();
        fb[at] = buf.first().copied().unwrap_or(b'x');
        if let Ok(s) = String::from_utf8(fb) {
            if s != frame {
                // Only the key holder's bytes open, and then to the key holder's text.
                assert!(p2p::open_frame(&b, &s).map(|o| o.text == "hallo").unwrap_or(true));
            }
        }
    }
}
