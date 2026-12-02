//! 5737b: the Nest invitation's rules (`cards::cloud::nest_invite`, card 10 10.77).

use aregoland_core::cards::cloud::nest_invite::{invite_id, offer_full, origin, MAX_LIFETIME_MS};
use serde_json::{json, Value};

const NOW: f64 = 1_796_000_000_000.0;

fn offer() -> Value {
    json!({
        "placeId": "p1", "nest": "http://192.168.1.20:8765/", "nestDeviceId": null,
        "deviceId": "AL-PLACE-1", "publicKeyJwk": { "kty": "EC" }, "keyHalf": "half",
        "tag": "abcdefghijklmnopqrstuvwx", "claim": "a".repeat(43), "until": NOW + 6.0 * 86_400_000.0,
        "share": 1_000_000, "child": false, "ownerName": "Anna", "ownerDeviceId": "AL-OWNER-1",
        "sentAt": "2026-12-02T20:00:00.000Z",
    })
}

fn with(k: &str, v: Value) -> Value {
    let mut o = offer();
    o[k] = v;
    o
}

#[test]
fn an_offer_of_the_nests_shape_is_taken() {
    assert!(offer_full(&offer(), NOW));
    assert!(offer_full(&with("nestDeviceId", json!("AL-NEST-1")), NOW));
    assert!(offer_full(&with("share", Value::Null), NOW));
}

#[test]
fn a_broken_or_old_offer_is_not() {
    assert!(!offer_full(&with("tag", json!("short")), NOW), "tag of 24");
    assert!(!offer_full(&with("claim", json!("a".repeat(42))), NOW), "claim of 43");
    assert!(!offer_full(&with("nest", json!("ftp://x")), NOW), "http(s) only");
    assert!(!offer_full(&with("until", json!(NOW)), NOW), "gone at until");
    assert!(!offer_full(&with("until", json!(NOW + MAX_LIFETIME_MS + 1.0)), NOW), "no longer than the claim");
    assert!(!offer_full(&with("child", json!("no")), NOW), "child is a flag");
    assert!(!offer_full(&with("sentAt", json!("yesterday")), NOW), "sent time in ISO form");
    assert!(!offer_full(&with("placeId", json!("a/b")), NOW), "place id a token");
    assert!(!offer_full(&with("nestDeviceId", json!(5)), NOW), "nest id null or text");
    assert!(!offer_full(&json!([]), NOW));
}

#[test]
fn the_id_is_the_origin_and_the_place() {
    assert_eq!(origin("HTTP://Nest.Example:80/x/"), Some("http://nest.example".into()));
    assert_eq!(origin("https://n.example:443"), Some("https://n.example".into()));
    assert_eq!(origin("https://n.example:8443/a?b"), Some("https://n.example:8443".into()));
    assert_eq!(origin("file:///etc"), None);
    assert_eq!(invite_id("http://192.168.1.20:8765/", "p1"), Some("http://192.168.1.20:8765#p1".into()));
}
