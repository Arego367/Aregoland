//! Writes `native/shared/generated/vectors/p2p-signal-core.json` (N2 step
//! "P2P and calls", second part): SDP and candidates the core sealed under a
//! house call key, and pair-room, house and call frames it built — for the
//! web app to open with WebCrypto as `space-call-manager.ts` did before and
//! to read with its own readers. The other half of `p2p-signal.json`.
//!
//! Keys and IVs come from the system, so every run writes other bytes:
//! written once and committed, re-run only when the format changes.
//!
//!   cargo run --example p2p_signal_vectors   (in core/)

use aregoland_core::crypto::{self, hex, P256Secret};
use aregoland_core::formats::p2p::ek_jwk;
use aregoland_core::formats::p2p_signal::{self as sig, HouseBody, RelayKind, SdpKind};
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/p2p-signal-core.json");
const SDP: &str = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=Kern\r\nt=0 0\r\n";
const CANDIDATE: &str = r#"{"candidate":"candidate:1 1 udp 2122260223 192.0.2.4 51000 typ host","sdpMid":"0","sdpMLineIndex":0}"#;

fn main() {
    let key: [u8; 32] = crypto::random().unwrap();
    let plains = [SDP, CANDIDATE, "", "Kern → Web, ä\"\\ 😀"];
    let sealed: Vec<Value> = plains
        .iter()
        .map(|p| json!({ "plaintext": p, "sealed": serde_json::from_str::<Value>(&sig::seal_house_signal(&key, p).unwrap()).unwrap() }))
        .collect();
    let ek = ek_jwk(&P256Secret::generate().unwrap().public()).to_string();
    let sealed_sdp = sig::seal_house_signal(&key, SDP).unwrap();
    let frames = [
        ("offer", "room", sig::sdp_frame(SdpKind::Offer, SDP, &ek, true).unwrap()),
        ("answer", "room", sig::sdp_frame(SdpKind::Answer, SDP, &ek, false).unwrap()),
        ("ice", "room", sig::ice_frame(CANDIDATE).unwrap()),
        ("reoffer", "room", sig::reoffer_frame()),
        ("id relay", "room", sig::relay_frame(RelayKind::Id, r#"{"t":"id","ct":"AAAA"}"#)),
        ("call relay", "room", sig::relay_frame(RelayKind::Call, r#"{"t":"olm","b":"AQID"}"#)),
        ("house sealed offer", "house", sig::house_sdp_frame(Some("space-core"), "AL-B", SdpKind::Offer, &HouseBody::Sealed(&sealed_sdp)).unwrap()),
        ("house plain answer", "house", sig::house_sdp_frame(Some("space-core"), "AL-B", SdpKind::Answer, &HouseBody::Plain(SDP)).unwrap()),
        ("house sealed candidate", "house", sig::house_ice_frame(None, "AL-C", &HouseBody::Sealed(&sealed_sdp)).unwrap()),
        ("call offer", "call", sig::call_signal_text(r#"{"_t":"call","action":"offer","callType":"video","sdp":"v=0","nonce":"core-1"}"#).unwrap()),
        ("call hangup", "call", sig::call_signal_text(r#"{"_t":"call","action":"hangup","callType":"audio","reason":"rejected","nonce":"core-2"}"#).unwrap()),
    ];
    let doc = json!({
        "format": "p2p-signal-core",
        "note": "SDP/ICE sealed by the core (core/src/formats/p2p_signal.rs) under a house call key, and frames it built, for the web app to open with WebCrypto and read with its own readers (a house frame gets the fromId the server sets). Written by `cargo run --example p2p_signal_vectors`.",
        "keyHex": hex(&key),
        "sealed": sealed,
        "frames": frames.iter().map(|(label, kind, text)| json!({ "label": label, "kind": kind, "text": text })).collect::<Vec<_>>(),
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
