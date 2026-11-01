//! Attacks on the account card's child account part (3900af): a child's
//! signed notice tells its guardian that something happened on the child's
//! account, so it must not be forged or bent — a notice signed under another
//! key and carrying that key, a notice whose content was changed after
//! signing, a signature moved from another notice, signature fields smuggled
//! into what is signed, a broken signature field; and the server's answer
//! about a child's anchor or the account check must not be read wider than
//! it is.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::account::{device_id, public_jwk, sign_data};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_570_400_000) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, q: Value) -> Result<Value, String> {
    m.query(Card::Account, json!({ "childAccount": q })).map_err(|e| e.to_string())
}

fn data(m: &AppModel, p: &Value) -> String {
    ask(m, json!({ "q": "noticeData", "payload": p.to_string() })).unwrap().as_str().unwrap().to_string()
}

fn check(m: &AppModel, child: &str, inner: &Value, known: Value) -> String {
    ask(m, json!({ "q": "noticeCheck", "child": child, "inner": inner.to_string(), "known": known })).unwrap().as_str().unwrap().to_string()
}

#[test]
fn a_notice_under_another_key_or_changed_after_signing_is_bad() {
    let m = rig();
    let (kid, evil) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let kid_id = device_id(&kid.public());
    let p = json!({ "t": "child_cloud_service_added", "provider": "nest" });
    let mut good = p.clone();
    good["notice_sig"] = json!(sign_data(&kid, &data(&m, &p)));
    good["notice_jwk"] = public_jwk(&kid.public());
    assert_eq!(check(&m, &kid_id, &good, Value::Null), "signed");
    // The evil device signs with its own key and carries it: the key does not certify the child.
    let mut forged = p.clone();
    forged["notice_sig"] = json!(sign_data(&evil, &data(&m, &p)));
    forged["notice_jwk"] = public_jwk(&evil.public());
    assert_eq!(check(&m, &kid_id, &forged, Value::Null), "bad");
    // The key this device knows for the child wins over whatever is carried —
    // even over a carried key that does certify the child (a key the device
    // has moved on from, say): the device's own knowledge decides.
    assert_eq!(check(&m, &kid_id, &forged, public_jwk(&kid.public())), "bad");
    assert_eq!(check(&m, &kid_id, &good, public_jwk(&evil.public())), "bad");
    // Changed after signing.
    let mut changed = good.clone();
    changed["provider"] = json!("evil-cloud");
    assert_eq!(check(&m, &kid_id, &changed, Value::Null), "bad");
    // A member added after signing.
    let mut added = good.clone();
    added["extra"] = json!(true);
    assert_eq!(check(&m, &kid_id, &added, Value::Null), "bad");
    // A signature moved from another notice.
    let other = json!({ "t": "child_cloud_service_added", "provider": "drive" });
    let mut moved = other.clone();
    moved["notice_sig"] = good["notice_sig"].clone();
    moved["notice_jwk"] = good["notice_jwk"].clone();
    assert_eq!(check(&m, &kid_id, &moved, Value::Null), "bad");
}

#[test]
fn the_signed_form_is_one_whatever_the_order_and_never_signs_itself() {
    let m = rig();
    let a = json!({ "b": 1, "a": [2, { "d": null, "c": "x" }] });
    let b: Value = serde_json::from_str(r#"{"a":[2,{"c":"x","d":null}],"b":1}"#).unwrap();
    assert_eq!(data(&m, &a), data(&m, &b), "the member order does not matter");
    // The signature fields never sign themselves.
    let mut with = a.clone();
    with["notice_sig"] = json!("anything");
    with["notice_jwk"] = json!({ "kty": "EC" });
    assert_eq!(data(&m, &with), data(&m, &a));
    assert!(data(&m, &a).starts_with("aregoland-child-notice:v1:"), "its own domain: no other signature of the child reads as a notice");
}

#[test]
fn a_broken_signature_field_is_bad_and_a_missing_one_unsigned() {
    let m = rig();
    let kid = P256Secret::generate().unwrap();
    let id = device_id(&kid.public());
    assert_eq!(check(&m, &id, &json!({ "t": "x" }), Value::Null), "unsigned");
    for sig in [json!(""), json!(5), json!(null), json!(["s"]), json!({ "s": 1 })] {
        assert_eq!(check(&m, &id, &json!({ "t": "x", "notice_sig": sig, "notice_jwk": public_jwk(&kid.public()) }), Value::Null), "bad", "{sig}");
    }
    assert_eq!(check(&m, &id, &json!({ "t": "x", "notice_sig": "abc" }), Value::Null), "bad", "no key at all");
}

#[test]
fn the_servers_answer_is_read_no_wider_than_it_is() {
    let m = rig();
    let read = |d: Option<&str>| {
        let mut q = json!({ "q": "anchorAnswer", "child": "KID" });
        if let Some(d) = d { q["data"] = json!(d); }
        ask(&m, q).unwrap()
    };
    assert_eq!(read(None), json!({ "errorCode": "no_anchor" }));
    assert_eq!(read(Some("[1]")), json!({ "errorCode": "no_anchor" }));
    let a = read(Some(r#"{"account_anchor":"A","guardian_1":{"id":"G"},"guardian_2":["G2"],"fsk_level":"x","minted":"no"}"#));
    assert_eq!(a["anchor"]["serverGuardianIds"], json!([]), "only texts name a guardian");
    assert_eq!(a["anchor"]["fskLevel"], json!(0));
    assert_eq!(a["action"], json!("account_anchor_created"), "a truthy minted is a creation, as before");
    // An unknown server state is never „not looser": the check runs again.
    assert_eq!(ask(&m, json!({ "q": "looser", "serverLevel": 12, "localIsChild": false })).unwrap(), json!(true));
    assert!(ask(&m, json!({ "q": "looser", "serverIsChild": "yes", "localIsChild": false })).is_err());
    assert!(ask(&m, json!({ "q": "noticeData", "payload": "{" })).is_err());
}
