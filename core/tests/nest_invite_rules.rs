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

/// 5738: the Nest's answer to a claim.
#[test]
fn a_claims_answer_reads_as_one_verdict() {
    use aregoland_core::cards::cloud::nest_invite::claim_verdict;
    assert_eq!(claim_verdict(200.0, true, None), "taken");
    assert_eq!(claim_verdict(200.0, false, None), "refused", "200 without ok is no place");
    assert_eq!(claim_verdict(409.0, false, Some("link_refused")), "held", "the server holds the place's link");
    assert_eq!(claim_verdict(409.0, false, Some("claiming")), "busy");
    assert_eq!(claim_verdict(429.0, false, Some("too_many_auth_failures")), "busy");
    assert_eq!(claim_verdict(410.0, false, Some("claim_expired")), "gone");
    assert_eq!(claim_verdict(410.0, false, Some("claim_gone")), "gone");
    assert_eq!(claim_verdict(401.0, false, Some("unauthorized")), "gone", "the claim's key is no longer there");
    assert_eq!(claim_verdict(400.0, false, Some("storage_proof_required")), "refused");
    assert_eq!(claim_verdict(409.0, false, Some("other")), "refused");
}

/// 5738 (D3): the owner's app says yes by itself only to the place it opened for a child.
#[test]
fn only_a_childs_own_place_is_approved() {
    use aregoland_core::cards::cloud::nest_invite::approvals;
    let note = |dev: &str, child: bool, withdrawn: bool| json!({
        "id": format!("http://192.168.1.20:8765#{dev}"), "placeId": dev, "nest": "http://192.168.1.20:8765/",
        "contactDeviceId": "AL-KID-1", "until": NOW + 86_400_000.0, "deviceId": format!("AL-{dev}"),
        "child": child, "withdrawn": withdrawn, "updatedAt": "2026-12-02T20:00:00.000Z",
    });
    let notes = json!([note("p1", true, false), note("p2", false, false), note("p3", true, true)]);
    let hold = |dev: &str, state: &str| json!({ "deviceId": dev, "childId": "AL-KID-OLD", "state": state });
    let holds = json!([hold("AL-p1", "pending"), hold("AL-p2", "pending"), hold("AL-p3", "pending"), hold("AL-p1", "unconfirmed"), hold("AL-other", "pending")]);
    assert_eq!(approvals(&holds, &notes, NOW), json!([{ "deviceId": "AL-p1", "childId": "AL-KID-OLD", "contactDeviceId": "AL-KID-1" }]));
    assert_eq!(approvals(&holds, &notes, NOW + 2.0 * 86_400_000.0), json!([]), "a note past its until approves nothing");
    assert_eq!(approvals(&json!(null), &notes, NOW), json!([]));
}
