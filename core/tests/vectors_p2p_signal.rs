//! The P2P line's signaling shapes against the web app's own answers
//! (`p2p-signal.json`, N2 step "P2P and calls", second part): every pair-room
//! frame built and read, the introduction's payload and what is read from a
//! peer's, a call signal written and read, the house call's sealed SDP/ICE
//! and its frames.

use aregoland_core::crypto::{hex_decode, P256Public};
use aregoland_core::formats::p2p::parse_ek;
use aregoland_core::formats::p2p_signal::{self as sig, HouseBody, HouseSignal, IdPayloadParts, RelayKind, RoomSignal, SdpKind};
use aregoland_core::jsv::jv::Jv;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/p2p-signal.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_else(|| panic!("not a string: {v}"))
}

fn parsed(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| panic!("core wrote no JSON: {text}"))
}

/// A member of a frame's text as JSON text, in its own member order.
fn member_text(frame: &str, k: &str) -> Option<String> {
    Jv::parse(frame).unwrap().get(k).map(Jv::text)
}

/// The web's answer: `Ok(value)` or `Err(message)` for `{threw}`.
fn answer(v: &Value) -> Result<&Value, String> {
    match v.get("threw") {
        Some(Value::String(m)) => Err(m.clone()),
        Some(_) => Err(String::new()),
        None => Ok(v),
    }
}

fn room_json(r: &RoomSignal) -> Value {
    match r {
        RoomSignal::Sdp { kind, sdp, signal_capable, .. } => json!({ "type": kind.name(), "sdp": sdp, "ek": "taken", "signalCapable": signal_capable }),
        RoomSignal::Reoffer => json!({ "type": "reoffer" }),
        RoomSignal::Ice { candidate } => json!({ "type": "ice", "candidate": parsed(candidate) }),
        RoomSignal::Relay { kind, payload } => json!({ "type": kind.name(), "payload": payload }),
        RoomSignal::Refused(reason) => json!({ "type": "refused", "reason": reason }),
        RoomSignal::Other => json!({ "type": "other" }),
    }
}

#[test]
fn room_frames_read_as_the_web_read_them() {
    let v = vectors();
    for c in v["room"]["read"].as_array().unwrap() {
        let label = s(&c["label"]);
        let msg = s(&c["msg"]);
        let got = sig::read_room_signal(msg);
        assert_eq!(room_json(&got), c["got"], "{label}");
        // The key taken is the one the frame carried.
        if let RoomSignal::Sdp { ek, .. } = &got {
            let want: P256Public = parse_ek(&parsed(msg)["ek"]).unwrap();
            assert_eq!(ek, &want, "{label}: ek");
        }
    }
}

#[test]
fn room_frames_are_built_as_the_web_built_them() {
    let v = vectors();
    for c in v["room"]["build"].as_array().unwrap() {
        let label = s(&c["label"]);
        let want = s(&c["text"]);
        let f = parsed(want);
        let got = match s(&f["type"]) {
            t @ ("offer" | "answer") => sig::sdp_frame(SdpKind::from_name(t).unwrap(), s(&f["sdp"]), &member_text(want, "ek").unwrap(), f["signalCapable"] == true).unwrap(),
            "ice" => sig::ice_frame(&member_text(want, "candidate").unwrap()).unwrap(),
            "reoffer" => sig::reoffer_frame(),
            "id_relay" => sig::relay_frame(RelayKind::Id, s(&f["payload"])),
            "call_relay" => sig::relay_frame(RelayKind::Call, s(&f["payload"])),
            t => panic!("{label}: unknown frame {t}"),
        };
        assert_eq!(got, want, "{label}");
    }
}

fn opt(v: &Value) -> Option<&str> {
    v.as_str()
}

#[test]
fn introductions_are_built_as_the_web_built_them() {
    let v = vectors();
    for c in v["introduction"]["build"].as_array().unwrap() {
        let label = s(&c["label"]);
        let p = &c["parts"];
        let parts = IdPayloadParts {
            signal_capable: p["signalCapable"] == true,
            over_signal: p["overSignal"] == true,
            own: p["own"] == true,
            name_visible: p["nameVisible"] == true,
            bundle: opt(&p["bundle"]),
            mls_pool: opt(&p["mlsPool"]),
            mls_legacy: opt(&p["mlsLegacy"]),
        };
        match (answer(&c["got"]), sig::id_payload(s(&c["identityPayload"]), &parts)) {
            (Ok(want), Ok(got)) => assert_eq!(got, s(want), "{label}"),
            (Err(want), Err(got)) => assert_eq!(got, want, "{label}: refusal"),
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
    }
}

#[test]
fn introductions_are_read_as_the_web_read_them() {
    let v = vectors();
    for c in v["introduction"]["read"].as_array().unwrap() {
        let label = s(&c["label"]);
        match (answer(&c["got"]), sig::read_id_caps(s(&c["text"]))) {
            (Ok(want), Ok(got)) => assert_eq!(&parsed(&got), want, "{label}"),
            (Err(want), Err(got)) => assert_eq!(got, want, "{label}: refusal"),
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
    }
}

#[test]
fn call_signals_are_written_and_read_as_the_web_did() {
    let v = vectors();
    for c in v["call"]["write"].as_array().unwrap() {
        let label = s(&c["label"]);
        match (answer(&c["got"]), sig::call_signal_text(s(&c["signal"]))) {
            (Ok(want), Ok(got)) => assert_eq!(got, s(want), "{label}"),
            (Err(want), Err(got)) => assert_eq!(got, want, "{label}: refusal"),
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
    }
    for c in v["call"]["read"].as_array().unwrap() {
        let label = s(&c["label"]);
        let got = sig::read_call_signal(s(&c["text"])).map(|t| parsed(&t)).unwrap_or(Value::Null);
        assert_eq!(got, c["got"], "{label}");
    }
}

#[test]
fn house_signals_seal_and_open_as_the_web_did() {
    let v = vectors();
    let key = hex_decode(s(&v["house"]["keyHex"])).unwrap();
    for c in v["house"]["seal"].as_array().unwrap() {
        let label = s(&c["label"]);
        let sealed = &c["sealed"];
        let iv: [u8; 12] = aregoland_core::crypto::b64_decode(s(&sealed["iv"])).unwrap().try_into().unwrap();
        let got = sig::seal_house_signal_with(&key, s(&c["plaintext"]), &iv).unwrap();
        assert_eq!(&parsed(&got), sealed, "{label}");
        assert_eq!(sig::open_house_signal(&key, &got).unwrap(), s(&c["plaintext"]), "{label}: opened");
    }
    for c in v["house"]["open"].as_array().unwrap() {
        let label = s(&c["label"]);
        let k = hex_decode(s(&c["keyHex"])).unwrap();
        match (answer(&c["got"]), sig::open_house_signal(&k, s(&c["sealed"]))) {
            (Ok(want), Ok(got)) => assert_eq!(got, s(want), "{label}"),
            (Err(_), Err(_)) => {}
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
    }
}

#[test]
fn house_frames_are_built_and_read_as_the_web_did() {
    let v = vectors();
    for c in v["house"]["frames"].as_array().unwrap() {
        let label = s(&c["label"]);
        let want = s(&c["text"]);
        let f = parsed(want);
        let space = f["spaceId"].as_str();
        let target = s(&f["targetId"]);
        let got = if f["type"] == "space_call_sdp" {
            let kind = SdpKind::from_name(s(&f["sdpType"])).unwrap();
            match member_text(want, "sealedSdp") {
                Some(sealed) => sig::house_sdp_frame(space, target, kind, &HouseBody::Sealed(&sealed)),
                None => sig::house_sdp_frame(space, target, kind, &HouseBody::Plain(s(&f["sdp"]))),
            }
        } else {
            match member_text(want, "sealedCandidate") {
                Some(sealed) => sig::house_ice_frame(space, target, &HouseBody::Sealed(&sealed)),
                None => sig::house_ice_frame(space, target, &HouseBody::Plain(&member_text(want, "candidate").unwrap())),
            }
        };
        assert_eq!(got.unwrap(), want, "{label}");
    }
    for c in v["house"]["read"].as_array().unwrap() {
        let label = s(&c["label"]);
        let got = match sig::read_house_signal(s(&c["msg"])) {
            HouseSignal::Sdp { from, kind, sealed, plain } => {
                let mut o = json!({ "type": "sdp", "fromId": from, "sdpType": kind.name() });
                if let Some(t) = sealed {
                    o["sealed"] = parsed(&t);
                }
                if let Some(p) = plain {
                    o["plain"] = json!(p);
                }
                o
            }
            HouseSignal::Ice { from, sealed } => json!({ "type": "ice", "fromId": from, "sealed": parsed(&sealed) }),
            HouseSignal::Refused(reason) => json!({ "type": "refused", "reason": reason }),
        };
        assert_eq!(got, c["got"], "{label}");
    }
}
