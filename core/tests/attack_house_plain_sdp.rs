//! Attack on the house call's setup (3887, card 0.134.6 „Findings" (1)): a
//! plain SDP the signaling server slips into an E2EE house call. Every sender
//! seals its SDP and ICE (they carry the device's addresses); a plain one
//! read would take the call's setup out of its seal without anyone noticing.

use aregoland_core::formats::p2p_signal::{self as sig, HouseSignal};
use serde_json::{json, Value};

const SDP: &str = "v=0\r\no=- 1 2 IN IP4 203.0.113.9\r\nc=IN IP4 203.0.113.9\r\n";

fn parsed(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

#[test]
fn a_plain_sdp_never_enters_a_house_call() {
    // Alone, of either type, or beside a sealed body that is no object.
    for msg in [
        json!({ "type": "space_call_sdp", "fromId": "AL-B", "sdpType": "offer", "sdp": SDP }),
        json!({ "type": "space_call_sdp", "fromId": "AL-B", "sdpType": "answer", "sdp": SDP }),
        json!({ "type": "space_call_sdp", "fromId": "AL-B", "sdpType": "offer", "sealedSdp": null, "sdp": SDP }),
        json!({ "type": "space_call_sdp", "fromId": "AL-B", "sdpType": "offer", "sealedSdp": "x", "sdp": SDP }),
    ] {
        assert!(matches!(sig::read_house_signal(&msg.to_string()), HouseSignal::Refused(_)), "{msg}");
    }
}

#[test]
fn beside_a_sealed_body_the_plain_one_is_not_read() {
    let key = [7u8; 32];
    let sealed = sig::seal_house_signal(&key, "v=0 sealed").unwrap();
    let both = json!({ "type": "space_call_sdp", "fromId": "AL-B", "sdpType": "offer", "sealedSdp": parsed(&sealed), "sdp": SDP }).to_string();
    let HouseSignal::Sdp { sealed: body, .. } = sig::read_house_signal(&both) else { panic!("not read") };
    assert_eq!(sig::open_house_signal(&key, &body).unwrap(), "v=0 sealed");
}

#[test]
fn this_side_builds_no_plain_house_frame() {
    // The builders take a sealed object only: an SDP or a candidate as text is refused.
    assert!(sig::house_sdp_frame(Some("space-1"), "AL-B", sig::SdpKind::Offer, SDP).is_err());
    assert!(sig::house_ice_frame(Some("space-1"), "AL-B", "candidate:1 1 udp 1 203.0.113.9 9 typ host").is_err());
    let sealed = sig::seal_house_signal(&[7u8; 32], SDP).unwrap();
    let f = parsed(&sig::house_sdp_frame(Some("space-1"), "AL-B", sig::SdpKind::Answer, &sealed).unwrap());
    assert!(f.get("sdp").is_none());
    assert_eq!(f["sealedSdp"], parsed(&sealed));
}
