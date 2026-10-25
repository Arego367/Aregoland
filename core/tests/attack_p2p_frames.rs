//! Attacks on the P2P line's frames as the web now runs them from the core
//! (N2 step "P2P and calls"): the ECDH text form under tampering, truncation,
//! wrong and foreign keys and replay; the compact frame's reader under
//! oversized and lying lengths and random bytes; the media frames under
//! tampering and foreign keys; and no answer that carries a secret.

use aregoland_core::crypto::{self, b64, P256Secret};
use aregoland_core::formats::media_frame::{self, MeshOpened};
use aregoland_core::formats::p2p::{self, SessionKey};
use aregoland_core::js;
use aregoland_core::wire;
use serde_json::{json, Value};

fn line() -> (SessionKey, SessionKey, P256Secret) {
    let (a, b) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let ka = SessionKey::derive(&a, &p2p::parse_ek(&p2p::ek_jwk(&b.public())).unwrap());
    let kb = SessionKey::derive(&b, &p2p::parse_ek(&p2p::ek_jwk(&a.public())).unwrap());
    (ka, kb, a)
}

const INTRO: &str = r#"{"deviceId":"5f75c5d3beba300a85aff817","signalCapable":true,"compactWire":1}"#;

#[test]
fn attack_text_form_tampered_truncated_and_relaxed_base64() {
    let (a, b, _) = line();
    let ct = p2p::encrypt_text(&a, INTRO).unwrap();
    let raw = js::atob(&ct).unwrap();
    // Every byte of iv, ciphertext and tag is bound.
    for i in 0..raw.len() {
        let mut t = raw.clone();
        t[i] ^= 0x80;
        assert!(p2p::decrypt_text(&b, &b64(&t)).is_err(), "byte {i} changed still opens");
    }
    // Every cut is refused, also the one that leaves iv + tag.
    for n in 0..raw.len() {
        assert!(p2p::decrypt_text(&b, &b64(&raw[..n])).is_err(), "cut to {n} still opens");
    }
    // The forgiving reading of base64 (the browser's `atob`) changes the
    // spelling, never the bytes: white space and missing padding open to the
    // same text, anything else in the alphabet is refused.
    let spaced = format!(" {}\n{}\t", &ct[..7], &ct[7..]);
    assert_eq!(p2p::decrypt_text(&b, &spaced).unwrap(), INTRO);
    assert_eq!(p2p::decrypt_text(&b, ct.trim_end_matches('=')).unwrap(), INTRO);
    for bad in [ct.replace('+', "-").replace('/', "_"), format!("{ct}A"), format!("{ct}é"), format!("{ct}==")] {
        if bad != ct {
            assert!(p2p::decrypt_text(&b, &bad).is_err(), "{bad:?} opens");
        }
    }
}

#[test]
fn attack_wrong_key_foreign_line_and_replay() {
    let (a, b, _) = line();
    let (c, _, _) = line();
    let frame = p2p::seal_frame(&a, Some("id"), INTRO).unwrap();
    // Another line's key (a frame meant for another device) does not open it.
    assert!(p2p::open_frame(&c, &frame).is_err());
    let ct = serde_json::from_str::<Value>(&frame).unwrap()["ct"].as_str().unwrap().to_owned();
    assert!(p2p::decrypt_text(&c, &ct).is_err());
    // A frame sealed on the line from b to a is read only by a — the key is
    // one for both directions (card 4.18), so b reads its own frame too: the
    // layer does not tell sender from receiver, the line's rules do.
    let back = p2p::encrypt_text(&b, "x").unwrap();
    assert_eq!(p2p::decrypt_text(&a, &back).unwrap(), "x");
    // No replay guard in this layer (card 4.18): a replayed frame opens to the
    // same text again. What travels here is idempotent (the introduction,
    // receipts, control signals by id); duplicates are the line's to drop.
    assert_eq!(p2p::open_frame(&b, &frame).unwrap().text, INTRO);
    assert_eq!(p2p::open_frame(&b, &frame).unwrap().text, INTRO);
    // A fresh IV each time: the same text never seals to the same frame.
    assert_ne!(p2p::seal_frame(&a, Some("id"), INTRO).unwrap(), frame);
}

#[test]
fn attack_ek_that_is_not_a_public_p256_key() {
    let other = P256Secret::generate().unwrap();
    let good = p2p::ek_jwk(&other.public());
    assert!(p2p::parse_ek(&good).is_ok());
    let mut with_d = good.clone();
    with_d["d"] = json!(other.jwk_d().as_str());
    let mut ops = good.clone();
    ops["key_ops"] = json!("deriveKey");
    let mut null_ops = good.clone();
    null_ops["key_ops"] = Value::Null;
    for (name, ek) in [("d", with_d), ("key_ops string", ops), ("key_ops null", null_ops), ("array", json!([good.clone()])), ("number", json!(7))] {
        assert!(p2p::parse_ek(&ek).is_err(), "{name} taken");
    }
    for text in ["", "null", "{", "\"ek\"", "[]"] {
        assert!(p2p::parse_ek_text(text).is_err(), "{text:?} taken");
    }
}

#[test]
fn attack_compact_reader_lengths_and_random_bytes() {
    // A length that claims more than the frame holds, up to the varint's
    // 35 bits, is refused — none of them may wrap to a short length.
    for len in [1u64, 2, 0xffff, 1 << 31, 1 << 32, (1 << 32) + 1, (1 << 35) - 1] {
        let mut p = vec![0u8, 0u8];
        let mut n = len;
        while n >= 0x80 {
            p.push((n as u8 & 0x7f) | 0x80);
            n >>= 7;
        }
        p.push(n as u8);
        assert!(wire::unpack_plaintext(&p).is_err(), "length {len} with no bytes read");
    }
    // A varint of six groups is refused, not read further.
    assert!(wire::unpack_plaintext(&[0, 0, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]).is_err());
    // An app type of 256 bytes cannot be packed.
    let long = vec![b'a' as u16; 256];
    assert!(wire::pack_plaintext_js(&[], &long).is_err());
    assert!(wire::pack_plaintext_checked(&[], &long).is_none());
    // Random bytes never panic the reader, and what it reads packs back to the
    // same text (the proof on the whole holds for any input it accepts).
    for _ in 0..3000 {
        let n = crypto::random::<1>().unwrap()[0] as usize;
        let mut buf = vec![0u8; n];
        crypto::fill_random(&mut buf).unwrap();
        let _ = wire::decode_frame(&buf);
        if let Ok(p) = wire::unpack_plaintext(&buf) {
            let app: Vec<u16> = p.app_type.as_deref().unwrap_or("").encode_utf16().collect();
            match wire::pack_plaintext_js(&p.text, &app) {
                Ok(packed) => assert_eq!(wire::unpack_plaintext(&packed).unwrap(), p),
                // Bad UTF-8 in the app type reads as U+FFFD (three bytes
                // each); past 255 bytes it cannot be packed again.
                Err(_) => assert!(p.app_type.unwrap().len() > 255),
            }
        }
    }
}

#[test]
fn attack_media_frames_tampered_and_foreign() {
    let key = crypto::random::<32>().unwrap();
    let other = crypto::random::<32>().unwrap();
    let data = b"an encoded video frame of some length";
    let frame = media_frame::mesh_seal(&key, 7, &[1; 8], data).unwrap();
    assert_eq!(media_frame::mesh_open(Some(&key), &frame), MeshOpened::Opened(data.to_vec().into()));
    for i in 0..frame.len() {
        let mut t = frame.clone();
        t[i] ^= 1;
        assert_eq!(media_frame::mesh_open(Some(&key), &t), MeshOpened::Dropped, "byte {i}");
    }
    assert_eq!(media_frame::mesh_open(Some(&other), &frame), MeshOpened::Dropped);
    for n in 28..frame.len() {
        assert_eq!(media_frame::mesh_open(Some(&key), &frame[..n]), MeshOpened::Dropped, "cut to {n}");
    }
    // The web worker's rule, kept and reported: shorter than iv + tag passes
    // as it came (it takes such a frame for an unencrypted one).
    assert_eq!(media_frame::mesh_open(Some(&key), &frame[..27]), MeshOpened::AsIs);
    // Each sender's raw key gives its own LiveKit frame key.
    assert_ne!(*media_frame::livekit_frame_key(&key).unwrap(), *media_frame::livekit_frame_key(&other).unwrap());
    assert_ne!(&media_frame::livekit_frame_key(&key).unwrap()[..], &key[..], "the raw key is not used as is");
}

#[test]
fn attack_no_secret_in_answers() {
    let (a, b, own) = line();
    let d = own.jwk_d().to_string();
    let key_b64 = b64(a.raw());
    let key_hex = crypto::hex(a.raw());
    let secret_text = "geheimer Inhalt 4711";
    let ct = p2p::encrypt_text(&a, secret_text).unwrap();
    let raw = js::atob(&ct).unwrap();
    let mut tampered = raw.clone();
    tampered[13] ^= 1;
    let mut errors: Vec<String> = vec![
        p2p::decrypt_text(&b, &b64(&tampered)).unwrap_err().to_string(),
        p2p::decrypt_text(&b, "!!").unwrap_err().to_string(),
        p2p::open_frame(&b, &json!({ "t": "id", "ct": b64(&tampered) }).to_string()).unwrap_err().to_string(),
        p2p::parse_ek_text(&json!({ "kty": "EC", "crv": "P-256", "d": d }).to_string()).unwrap_err().to_string(),
        P256Secret::from_jwk_d("AAAA").unwrap_err().to_string(),
    ];
    errors.push(format!("{own:?}"));
    for e in &errors {
        for secret in [d.as_str(), key_b64.as_str(), key_hex.as_str(), secret_text] {
            assert!(!e.contains(secret), "an answer carries a secret: {e}");
        }
    }
}
