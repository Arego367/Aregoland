//! Attack tests on the 1:1 line's receive rules (N2 step "P2P and calls",
//! third part; Native-Umbau.md §6 — attack tests instead of an outside
//! review): forged frames, replayed frames and frames of another session, as
//! a peer, the signaling server or a relay could hand them to the rule. Each
//! test has its mutant under `tests/mutants/core/tests/`.

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::p2p::{self, SessionKey};
use aregoland_core::formats::p2p_receive::{self as rx, LineFrame, LineState};
use aregoland_core::olm::Account;
use aregoland_core::wire;

const OPEN: LineState = LineState { signal_proven: false, session_key: true, signal_session: false };
const ON_SESSION: LineState = LineState { signal_proven: false, session_key: true, signal_session: true };
const PROVEN: LineState = LineState { signal_proven: true, session_key: true, signal_session: true };

fn line() -> SessionKey {
    SessionKey::derive(&P256Secret::generate().unwrap(), &P256Secret::generate().unwrap().public())
}

/// `decryptForConn`'s ECDH way: read, gate, open.
fn receive(key: &SessionKey, line: LineState, raw: &str) -> Result<String, String> {
    let outer = match rx::read_text(raw)? {
        LineFrame::Ecdh { outer } | LineFrame::SignalText { outer } => outer,
        f => return Err(format!("way {}", f.kind())),
    };
    let ct = rx::ecdh_ciphertext(line, &outer)?;
    p2p::decrypt_text(key, &ct).map_err(|e| e.to_string())
}

fn ct_of(frame: &str) -> Vec<u8> {
    let v: serde_json::Value = serde_json::from_str(frame).unwrap();
    aregoland_core::js::atob(v["ct"].as_str().unwrap()).unwrap()
}

fn with_ct(t: &str, ct: &[u8]) -> String {
    use base64::Engine;
    serde_json::json!({ "t": t, "ct": base64::engine::general_purpose::STANDARD.encode(ct) }).to_string()
}

#[test]
fn a_forged_ecdh_frame_never_opens() {
    let key = line();
    let frame = p2p::seal_frame(&key, Some("id"), r#"{"deviceId":"AL-A"}"#).unwrap();
    assert!(receive(&key, OPEN, &frame).is_ok());
    let ct = ct_of(&frame);
    for i in 0..ct.len() {
        for bit in [0x01u8, 0x80] {
            let mut forged = ct.clone();
            forged[i] ^= bit;
            assert!(receive(&key, OPEN, &with_ct("id", &forged)).is_err(), "byte {i} bit {bit:#x} flipped opened");
        }
    }
    assert!(receive(&key, OPEN, &with_ct("id", &ct[..ct.len() - 1])).is_err(), "the tag cut opened");
    assert!(receive(&key, OPEN, &with_ct("id", &[ct.as_slice(), &[0]].concat())).is_err(), "a byte appended opened");
    assert!(receive(&key, OPEN, &with_ct("id", &ct[..12])).is_err(), "the IV alone opened");
}

#[test]
fn a_frame_of_another_session_never_opens() {
    let key = line();
    for _ in 0..8 {
        let other = line();
        let frame = p2p::seal_frame(&other, Some("id"), r#"{"deviceId":"AL-A"}"#).unwrap();
        assert!(receive(&key, OPEN, &frame).is_err(), "a frame of another line opened");
    }
    // The same two devices on their next line: new ephemeral keys, a new key.
    let (a, b) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let earlier = SessionKey::derive(&a, &b.public());
    let frame = p2p::seal_frame(&earlier, Some("id"), "{}").unwrap();
    let next = SessionKey::derive(&P256Secret::generate().unwrap(), &b.public());
    assert!(receive(&earlier, OPEN, &frame).is_ok());
    assert!(receive(&next, OPEN, &frame).is_err(), "a frame of the earlier line opened on the next");
}

#[test]
fn a_replayed_ecdh_frame_opens_again_but_only_the_introduction_once_a_session_stands() {
    let key = line();
    let intro = p2p::seal_frame(&key, Some("id"), r#"{"deviceId":"AL-A"}"#).unwrap();
    let chat = p2p::seal_frame(&key, None, "hallo").unwrap();
    // The layer has no counter (card 0.134.6, finding): a replay opens.
    assert_eq!(receive(&key, OPEN, &intro), receive(&key, OPEN, &intro));
    assert!(receive(&key, OPEN, &chat).is_ok());
    // Once a session stands, a replayed chat frame is refused; the introduction still opens.
    assert_eq!(receive(&key, ON_SESSION, &chat), Err(rx::FAIL_CLOSED.into()));
    assert!(receive(&key, ON_SESSION, &intro).is_ok());
    // Once a checked frame came, nothing on the ECDH layer opens any more.
    assert_eq!(receive(&key, PROVEN, &intro), Err(rx::AFTER_SIGNAL.into()));
    assert_eq!(receive(&key, PROVEN, &chat), Err(rx::AFTER_SIGNAL.into()));
}

#[test]
fn a_replayed_olm_frame_never_opens_twice() {
    let mut bob = Account::new();
    let fallback = bob.generate_fallback_key().unwrap();
    let alice = Account::new();
    let mut out = alice.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
    let first = out.encrypt(b"first").unwrap();
    let frame = wire::encode_frame(wire::olm_frame_type(first.message_type).unwrap(), &first.body);
    let LineFrame::Olm { olm_type, body, packed: true } = rx::read_binary(&frame).unwrap() else { panic!("not read as Olm") };
    let mut inbound = bob.create_inbound_session(&alice.curve25519_key(), &body).unwrap();
    assert_eq!(inbound.plaintext, b"first");
    // The same pre-key frame again goes to the session it made (`matchesPreKey`) and does not open there.
    assert!(inbound.session.matches_pre_key(&body));
    assert!(inbound.session.decrypt(olm_type, &body).is_err(), "a replayed pre-key frame opened");

    let reply = inbound.session.encrypt(b"reply").unwrap();
    assert_eq!(out.decrypt(reply.message_type, &reply.body).unwrap(), b"reply");
    let second = out.encrypt(b"second").unwrap();
    let normal = wire::encode_frame(wire::olm_frame_type(second.message_type).unwrap(), &second.body);
    let LineFrame::Olm { olm_type, body, .. } = rx::read_binary(&normal).unwrap() else { panic!("not read as Olm") };
    assert_eq!(inbound.session.decrypt(olm_type, &body).unwrap(), b"second");
    assert!(inbound.session.decrypt(olm_type, &body).is_err(), "a replayed normal frame opened");
    // The text envelope of the same message is the same message.
    let text = wire::olm_relay_json(second.message_type, &second.body);
    let LineFrame::Olm { body: again, packed: false, .. } = rx::read_text(&text).unwrap() else { panic!("not read as Olm") };
    assert!(inbound.session.decrypt(olm_type, &again).is_err(), "a replayed Olm text envelope opened");
}

#[test]
fn an_olm_frame_of_another_session_never_opens() {
    let mut bob = Account::new();
    let fallback = bob.generate_fallback_key().unwrap();
    let alice = Account::new();
    let mut out = alice.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
    let first = out.encrypt(b"first").unwrap();
    let mut inbound = bob.create_inbound_session(&alice.curve25519_key(), &first.body).unwrap().session;
    let reply = inbound.encrypt(b"r").unwrap();
    out.decrypt(reply.message_type, &reply.body).unwrap();
    // Mallory's own session with Bob: her normal frames are not Alice's.
    let mallory = Account::new();
    let mut m = mallory.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
    let mf = m.encrypt(b"x").unwrap();
    assert!(inbound.decrypt(mf.message_type, &mf.body).is_err(), "Mallory's frame opened in Alice's session");
    // Her pre-key frame under Alice's identity key is refused.
    assert!(bob.create_inbound_session(&alice.curve25519_key(), &mf.body).is_err(), "a pre-key frame under another identity key opened");
}

#[test]
fn on_a_session_line_no_tag_but_id_passes_the_ecdh_gate() {
    let outer = |t: &str| aregoland_core::jsv::jv::Jv::parse(&format!(r#"{{"t":{t},"ct":"AAAA"}}"#)).unwrap();
    assert!(rx::ecdh_ciphertext(ON_SESSION, &outer(r#""id""#)).is_ok());
    for t in [r#""ID""#, r#""id ""#, r#"" id""#, r#""idx""#, r#""sig""#, r#""call""#, r#""""#, "1", "null", "true", r#"["id"]"#, r#"{"id":1}"#] {
        assert_eq!(rx::ecdh_ciphertext(ON_SESSION, &outer(t)), Err(rx::FAIL_CLOSED), "tag {t} passed the gate");
    }
    let untagged = aregoland_core::jsv::jv::Jv::parse(r#"{"ct":"AAAA"}"#).unwrap();
    assert_eq!(rx::ecdh_ciphertext(ON_SESSION, &untagged), Err(rx::FAIL_CLOSED));
    for state in [PROVEN, LineState { signal_proven: true, session_key: false, signal_session: false }] {
        assert_eq!(rx::ecdh_ciphertext(state, &outer(r#""id""#)), Err(rx::AFTER_SIGNAL));
    }
}

#[test]
fn an_olm_envelope_is_taken_only_as_it_is_written() {
    assert!(matches!(rx::read_text(r#"{"t":"olm","type":1,"body":"AQID"}"#), Ok(LineFrame::Olm { olm_type: 1, packed: false, .. })));
    for bad in [
        r#"{"t":"olm","type":2,"body":"AQID"}"#,
        r#"{"t":"olm","type":-0.5,"body":"AQID"}"#,
        r#"{"t":"olm","type":"1","body":"AQID"}"#,
        r#"{"t":"olm","type":true,"body":"AQID"}"#,
        r#"{"t":"olm","type":1,"body":["AQID"]}"#,
        r#"{"t":"olm","type":1}"#,
        r#"{"t":"olm","body":"AQID"}"#,
    ] {
        assert_eq!(rx::read_text(bad).err().as_deref(), Some(rx::MALFORMED_OLM), "{bad} was taken");
    }
    for bad in [r#"{"t":"olm","type":1,"body":"A*B"}"#, r#"{"t":"olm","type":1,"body":"AAAAA"}"#, r#"{"t":"olm","type":0,"body":"ä"}"#] {
        assert!(rx::read_text(bad).is_err(), "{bad} was taken");
    }
}

#[test]
fn hostile_frames_end_as_refusals_not_panics() {
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    for len in 0..300 {
        let bytes: Vec<u8> = (0..len).map(|_| next() as u8).collect();
        let _ = rx::read_binary(&bytes);
        let _ = rx::opened_packed(&bytes);
        let _ = rx::opened_olm_text(&bytes);
        let text = String::from_utf8_lossy(&bytes);
        let _ = rx::read_text(&text);
    }
    for text in ["{", "[", "\"", "{\"t\":", "{\"t\":\"olm\",\"type\":1e999,\"body\":\"\"}", &"[".repeat(10_000), &format!("{{\"_st\":\"x\",\"_sp\":{}}}", "[".repeat(10_000))] {
        let _ = rx::read_text(text);
        let _ = rx::opened_signal_text(text, aregoland_core::jsv::jv::Jv::Null);
    }
}
