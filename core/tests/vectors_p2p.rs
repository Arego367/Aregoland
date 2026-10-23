//! The ECDH layer of a P2P line against the web app's vectors (p2p.json,
//! 3642k): the core reads both `ek`, derives the same session key, opens the
//! web's introductions and control frames, and seals the same bytes from the
//! same IV.

use aregoland_core::crypto::{b64_decode, hex, P256Secret};
use aregoland_core::formats::p2p::{self, SessionKey};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/p2p.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

fn secret(jwk: &Value) -> P256Secret {
    P256Secret::from_jwk_d(s(&jwk["d"])).unwrap()
}

/// Initiator's key (from the responder's `ek` in the answer), responder's key (from the offer's `ek`).
fn keys(v: &Value) -> (SessionKey, SessionKey) {
    let i = SessionKey::derive(&secret(&v["initiator"]["privateJwk"]), &p2p::parse_ek(&v["answer"]["ek"]).unwrap());
    let r = SessionKey::derive(&secret(&v["responder"]["privateJwk"]), &p2p::parse_ek(&v["offer"]["ek"]).unwrap());
    (i, r)
}

fn iv_of(frame: &str) -> [u8; 12] {
    let f: Value = serde_json::from_str(frame).unwrap();
    b64_decode(s(&f["ct"])).unwrap()[..12].try_into().unwrap()
}

#[test]
fn derives_the_web_session_key_from_each_side() {
    let v = vectors();
    let (i, r) = keys(&v);
    assert_eq!(hex(i.raw()), s(&v["sessionKeyHex"]));
    assert_eq!(hex(r.raw()), s(&v["sessionKeyHex"]));
    // The `ek` the core exports for the web's key is the web's `ek`.
    let ek = p2p::ek_jwk(&secret(&v["initiator"]["privateJwk"]).public());
    assert_eq!(ek, v["initiator"]["ek"]);
    assert_eq!(v["offer"]["ek"], v["initiator"]["ek"]);
}

#[test]
fn opens_and_reproduces_both_introductions() {
    let v = vectors();
    let (i, r) = keys(&v);
    for f in v["idFrames"].as_array().unwrap() {
        let key = if s(&f["from"]) == "initiator" { &r } else { &i };
        let relay = serde_json::to_string(&f["relay"]).unwrap();
        assert_eq!(p2p::open_id_relay(key, &relay).unwrap(), s(&f["plaintext"]));
        let opened = p2p::open_frame(key, s(&f["frame"])).unwrap();
        assert_eq!(opened.app_type.as_deref(), Some(p2p::ID_TYPE));
        let again = p2p::seal_frame_with(key, Some(p2p::ID_TYPE), s(&f["plaintext"]), &iv_of(s(&f["frame"]))).unwrap();
        assert_eq!(again, s(&f["frame"]));
        let wrapped: Value = serde_json::from_str(&p2p::id_relay(&again)).unwrap();
        assert_eq!(wrapped, f["relay"]);
    }
}

#[test]
fn opens_and_reproduces_the_control_frames() {
    let v = vectors();
    let (_, r) = keys(&v);
    let u = &v["untagged"];
    let opened = p2p::open_frame(&r, s(&u["frame"])).unwrap();
    assert_eq!((opened.app_type, opened.text.as_str()), (None, s(&u["plaintext"])));
    assert_eq!(hex(&iv_of(s(&u["frame"]))), s(&u["ivHex"]));
    assert_eq!(p2p::seal_frame_with(&r, None, s(&u["plaintext"]), &iv_of(s(&u["frame"]))).unwrap(), s(&u["frame"]));
    let t = &v["tagged"];
    let opened = p2p::open_frame(&r, s(&t["frame"])).unwrap();
    assert_eq!((opened.app_type.as_deref(), opened.text.as_str()), (Some(s(&t["t"])), s(&t["plaintext"])));
    assert_eq!(p2p::seal_frame_with(&r, Some(s(&t["t"])), s(&t["plaintext"]), &iv_of(s(&t["frame"]))).unwrap(), s(&t["frame"]));
}
