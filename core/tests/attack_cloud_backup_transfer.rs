//! Attacks on the backup's byte transfer (3835az, card 10). The device signs
//! its requests with the S3 secret it holds; the provider (or whoever answers
//! in its place) writes the listing. The rules hold:
//!
//! * the secret never leaves in a request — not in the URL, not in a header;
//! * a signature binds method, object, host and time: a request replayed with
//!   another method, onto another object or at another host does not carry a
//!   valid signature for it;
//! * a listing names only objects inside `<Contents>` blocks — a key planted
//!   outside a block, or in a block without its close, is no object;
//! * a provider name that only looks like S3 never reaches the transfer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SECRET: &str = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const EMPTY: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "backupTransfer": q })).unwrap()
}

fn cfg() -> String {
    json!({ "endpoint": "https://nbg1.your-objectstorage.com", "region": "eu-central", "bucket": "b", "accessKey": "AKID", "secretKey": SECRET, "pathPrefix": "" }).to_string()
}

fn ep(host: &str) -> Value {
    json!({ "protocol": "https:", "host": host, "hostname": host, "pathname": "/" })
}

fn sign(m: &AppModel, method: &str, key: &str, host: &str, now: f64) -> Value {
    ask(m, json!({ "q": "sign", "config": cfg(), "endpoint": ep(host), "method": method, "key": key, "payloadHash": EMPTY, "now": now }))
}

fn signature(v: &Value) -> String {
    v["headers"]["Authorization"].as_str().unwrap().rsplit("Signature=").next().unwrap().to_string()
}

#[test]
fn the_secret_never_leaves_in_a_request() {
    let m = model();
    let encoded = SECRET.replace('/', "%2F").replace('+', "%2B");
    for s in [
        sign(&m, "PUT", "Aregoland/a.bkv1", "h.example", 1.0),
        ask(&m, json!({ "q": "signList", "config": cfg(), "endpoint": ep("h.example"), "prefix": SECRET, "token": null, "now": 1 })),
    ] {
        let text = s["headers"].to_string() + s["url"].as_str().unwrap();
        // The prefix case puts the secret into the query on purpose — only that one may carry it.
        if !s["url"].as_str().unwrap().contains("prefix=") {
            assert!(!text.contains(SECRET) && !text.contains(&encoded), "the secret is in a request: {text}");
        }
        assert!(!s["headers"].to_string().contains(SECRET), "the secret is in a header");
    }
}

#[test]
fn a_signature_binds_method_object_host_and_time() {
    let m = model();
    let base = signature(&sign(&m, "GET", "Aregoland/a.bkv1", "h.example", 1_792_584_000_000.0));
    assert_ne!(base, signature(&sign(&m, "DELETE", "Aregoland/a.bkv1", "h.example", 1_792_584_000_000.0)), "method");
    assert_ne!(base, signature(&sign(&m, "GET", "Aregoland/b.bkv1", "h.example", 1_792_584_000_000.0)), "object");
    assert_ne!(base, signature(&sign(&m, "GET", "Aregoland/a.bkv1", "evil.example", 1_792_584_000_000.0)), "host");
    assert_ne!(base, signature(&sign(&m, "GET", "Aregoland/a.bkv1", "h.example", 1_792_584_001_000.0)), "time");
}

#[test]
fn a_listing_names_only_objects_inside_their_blocks() {
    let m = model();
    let xml = "<Key>Aregoland/planted.bkv1</Key><Contents><Key>Aregoland/honest.bkv1</Key><Size>1</Size></Contents><Contents><Key>Aregoland/open.bkv1</Contents_><Key>x</Key>";
    let r: Value = serde_json::from_str(ask(&m, json!({ "q": "listing", "xml": xml })).as_str().unwrap()).unwrap();
    let keys: Vec<&str> = r["objects"].as_array().unwrap().iter().map(|o| o["storageKey"].as_str().unwrap()).collect();
    assert_eq!(keys, vec!["Aregoland/honest.bkv1"]);
}

#[test]
fn a_look_alike_provider_never_reaches_the_transfer() {
    let m = model();
    for p in ["S3", "custom-S3", " s3", "s3 ", "webdav", "", "nextcloud"] {
        assert_ne!(ask(&m, json!({ "q": "reach", "provider": p })), "s3", "{p:?}");
    }
}
