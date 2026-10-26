//! Attacks on the P2P line's signaling shapes (N2 step "P2P and calls",
//! second part): what a peer or the signaling server could send or slip in,
//! and what must never leave this side.

use aregoland_core::crypto::{b64, b64_decode, P256Secret};
use aregoland_core::formats::p2p::ek_jwk;
use aregoland_core::formats::p2p_signal::{self as sig, HouseSignal, IdPayloadParts, RoomSignal, SdpKind};
use serde_json::{json, Value};

fn parsed(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

fn ek_text() -> String {
    ek_jwk(&P256Secret::generate().unwrap().public()).to_string()
}

#[test]
fn a_private_key_never_passes_as_an_ek_either_way() {
    let k = P256Secret::generate().unwrap();
    let (x, y) = k.public().jwk_xy();
    let private = json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": k.jwk_d().as_str() });
    // Sending: this side never puts a private half on the wire.
    assert!(sig::sdp_frame(SdpKind::Offer, "v=0", &private.to_string(), true).is_err());
    // Receiving: a server handing one in is refused, not derived from.
    let msg = json!({ "type": "offer", "sdp": "v=0", "ek": private }).to_string();
    assert_eq!(sig::read_room_signal(&msg), RoomSignal::Refused("bad input: ek carries a private key".into()));
}

#[test]
fn an_ek_off_the_curve_is_refused() {
    let a = ek_jwk(&P256Secret::generate().unwrap().public());
    let b = ek_jwk(&P256Secret::generate().unwrap().public());
    let forged = json!({ "kty": "EC", "crv": "P-256", "x": a["x"], "y": b["y"] });
    let msg = json!({ "type": "answer", "sdp": "v=0", "ek": forged }).to_string();
    assert!(matches!(sig::read_room_signal(&msg), RoomSignal::Refused(_)));
}

#[test]
fn ids_and_payloads_cannot_break_out_of_their_string() {
    // A target id or payload carrying JSON syntax stays one string member.
    let hostile = r#"x","type":"space_call_kick","targetId":"AL-VICTIM"#;
    let f = sig::house_sdp_frame(Some(hostile), hostile, SdpKind::Offer, r#"{"v":1,"iv":"","ct":""}"#).unwrap();
    let v = parsed(&f);
    assert_eq!(v["type"], "space_call_sdp");
    assert_eq!(v["targetId"], hostile);
    let r = sig::relay_frame(sig::RelayKind::Id, hostile);
    assert_eq!(parsed(&r)["type"], "id_relay");
    assert_eq!(parsed(&r)["payload"], hostile);
    // A sealed body or a candidate must be a JSON object, never raw text.
    assert!(sig::house_ice_frame(None, "AL-B", r#"{"v":1},"type":"x"#).is_err());
    assert!(sig::house_ice_frame(None, "AL-B", "1").is_err());
    assert!(sig::house_sdp_frame(None, "AL-B", SdpKind::Offer, hostile).is_err());
    assert!(sig::ice_frame(r#"{"candidate":"c"}, "type":"offer"#).is_err());
    assert!(sig::sdp_frame(SdpKind::Answer, hostile, &format!("{}, \"x\":1", ek_text()), true).is_err());
}

#[test]
fn over_ecdh_the_introduction_never_names_anyone() {
    let identity = json!({ "deviceId": "AL-1", "displayName": "Aras Wilkat", "publicKeyJwk": {} }).to_string();
    for (own, name_visible) in [(false, false), (false, true), (true, false), (true, true)] {
        let parts = IdPayloadParts { signal_capable: true, over_signal: false, own, name_visible, ..Default::default() };
        let p = parsed(&sig::id_payload(&identity, &parts).unwrap());
        assert!(p.get("displayName").is_none(), "own={own} visible={name_visible}");
        // …and says nothing about a name either (3207): a peer would drop the one it knows.
        assert!(p.get("nameWithheld").is_none(), "own={own} visible={name_visible}");
    }
    // Over the proven session a peer that may not see it gets none, and is told.
    let parts = IdPayloadParts { over_signal: true, name_visible: false, ..Default::default() };
    let p = parsed(&sig::id_payload(&identity, &parts).unwrap());
    assert!(p.get("displayName").is_none());
    assert_eq!(p["nameWithheld"], true);
}

#[test]
fn a_peer_cannot_claim_a_capability_with_a_truthy_value() {
    let caps = parsed(&sig::read_id_caps(r#"{"deliveryCapable":"true","haveCapable":1,"planAckCapable":{},"compactWire":"9","nameWithheld":"yes"}"#).unwrap());
    for (k, v) in caps.as_object().unwrap() {
        match k.as_str() {
            "compactWire" => assert_eq!(v, 0),
            "keyPackages" => assert_eq!(v, &json!([])),
            _ => assert_eq!(v, false, "{k}"),
        }
    }
    // A fractional or endless version is no version.
    for t in [r#"{"compactWire":1.5}"#, r#"{"compactWire":-0.5}"#] {
        assert_eq!(parsed(&sig::read_id_caps(t).unwrap())["compactWire"], 0, "{t}");
    }
}

#[test]
fn a_call_signal_carries_nothing_but_its_members() {
    let text = r#"{"_t":"call","action":"offer","__proto__":{"admin":true},"constructor":1,"room":"AL-X","sdp":"v=0"}"#;
    let read = parsed(&sig::read_call_signal(text).unwrap());
    assert_eq!(read, json!({ "_t": "call", "action": "offer", "sdp": "v=0" }));
    let written = parsed(&sig::call_signal_text(text).unwrap());
    assert_eq!(written, json!({ "_t": "call", "action": "offer", "sdp": "v=0" }));
    // Not a call signal at all: nothing reaches the call machine.
    for t in [r#"{"_t":"Call","action":"offer"}"#, r#"{"_t":"call","action":["offer"]}"#, r#"[{"_t":"call","action":"offer"}]"#, ""] {
        assert!(sig::read_call_signal(t).is_none(), "{t}");
    }
}

#[test]
fn a_house_signal_opens_only_under_its_senders_key() {
    let (alice, bob) = ([7u8; 32], [8u8; 32]);
    let sealed = sig::seal_house_signal(&alice, "v=0 alice").unwrap();
    assert_eq!(sig::open_house_signal(&alice, &sealed).unwrap(), "v=0 alice");
    // The server relabels Alice's offer as Bob's: Bob's key does not open it.
    let relabelled = json!({ "type": "space_call_sdp", "fromId": "AL-BOB", "sdpType": "offer", "sealedSdp": parsed(&sealed) }).to_string();
    let HouseSignal::Sdp { sealed: body, .. } = sig::read_house_signal(&relabelled) else { panic!("not read") };
    assert!(sig::open_house_signal(&bob, &body).is_err());
    // Changed bytes, a swapped IV, a cut tag do not open.
    let v = parsed(&sealed);
    let other = parsed(&sig::seal_house_signal(&alice, "v=0 alice").unwrap());
    let mut ct = b64_decode(v["ct"].as_str().unwrap()).unwrap();
    ct[2] ^= 1;
    let flipped = b64(&ct);
    for forged in [
        json!({ "v": 1, "iv": other["iv"], "ct": v["ct"] }),
        json!({ "v": 1, "iv": v["iv"], "ct": flipped }),
        json!({ "v": 1, "iv": v["iv"], "ct": &v["ct"].as_str().unwrap()[..8] }),
        json!({ "v": 1, "iv": 5, "ct": v["ct"] }),
        json!([v["iv"], v["ct"]]),
    ] {
        assert!(sig::open_house_signal(&alice, &forged.to_string()).is_err(), "{forged}");
    }
    // A key of a length the call keys never have is refused, not padded.
    assert!(sig::seal_house_signal(&[1u8; 24], "x").is_err());
    assert!(sig::open_house_signal(&[7u8; 31], &sealed).is_err());
}

#[test]
fn a_plain_candidate_never_enters_a_house_call() {
    let msg = json!({ "type": "space_call_ice", "fromId": "AL-B", "candidate": { "candidate": "candidate:1 1 udp 1 203.0.113.9 9 typ host" } }).to_string();
    assert!(matches!(sig::read_house_signal(&msg), HouseSignal::Refused(_)));
}

#[test]
fn hostile_texts_end_as_refusals_not_panics() {
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let deep_obj = format!("{{\"type\":\"ice\",\"candidate\":{}}}", deep);
    let texts = ["", "{", "null", "\"offer\"", "{\"type\":\"offer\",\"sdp\":\"\\ud800\",\"ek\":{}}", deep.as_str(), deep_obj.as_str()];
    for t in texts {
        let _ = sig::read_room_signal(t);
        let _ = sig::read_house_signal(t);
        assert!(sig::read_call_signal(t).is_none());
        assert!(sig::read_id_caps(t).is_err() || t == "{\"type\":\"offer\",\"sdp\":\"\\ud800\",\"ek\":{}}");
        assert!(sig::open_house_signal(&[0u8; 32], t).is_err());
    }
    assert_eq!(sig::read_room_signal(&deep_obj), RoomSignal::Other);
}
