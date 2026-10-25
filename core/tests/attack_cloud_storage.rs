//! Attacks on the storage rules' secrets (3835j, card 10): the S3 secret key
//! enters only the signing key — never the URL or a header — and another
//! secret gives another signature; the WebDAV password stands only in the
//! Basic auth line, never in a URL; a device without a PC folder never binds
//! a „eigener PC" entry to itself.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "storage": q })).unwrap()
}

fn sign(m: &AppModel, secret: &str) -> Value {
    let cfg = json!({ "endpoint": "https://s3.example.com", "region": "eu", "bucket": "b", "accessKey": "AK", "secretKey": secret, "pathPrefix": "" });
    let parts = json!({ "protocol": "https:", "host": "s3.example.com", "hostname": "s3.example.com", "pathname": "/" });
    ask(m, json!({ "q": "sign", "config": cfg.to_string(), "endpoint": parts, "method": "PUT", "key": "k", "query": [["uploadId", "u"]], "payloadHash": "h", "now": 1_792_929_600_000_i64 }))
}

#[test]
fn the_s3_secret_never_goes_out_and_is_really_used() {
    let m = model();
    let a = sign(&m, "SECRET-ONE-0123456789");
    assert!(!a.to_string().contains("SECRET"), "the secret key went out: {a}");
    let b = sign(&m, "SECRET-TWO-0123456789");
    assert_ne!(a["headers"]["Authorization"], b["headers"]["Authorization"], "the signature does not depend on the secret");
}

#[test]
fn the_webdav_password_stands_only_in_the_auth_line() {
    let m = model();
    let dav = ask(&m, json!({ "q": "webdav", "url": "https://dav.example.com/", "username": "user", "password": "PASSWORT" }));
    let base = dav["base"].as_str().unwrap();
    assert!(!base.contains("PASSWORT") && !base.contains("user"));
    for key in ["a/b/c.bin", "PASSWORT/x"] {
        for u in ask(&m, json!({ "q": "webdavParents", "base": base, "key": key })).as_array().unwrap() {
            assert!(!u.as_str().unwrap().contains("user:"), "{u}");
        }
    }
    assert_eq!(dav["auth"], "Basic dXNlcjpQQVNTV09SVA==");
}

#[test]
fn a_phone_never_binds_a_pc_entry_to_itself() {
    let m = model();
    let got = ask(&m, json!({ "q": "resolveBinding", "incoming": null, "existing": null, "me": "phone-1", "desktopShell": false }));
    assert!(got.is_null(), "a device without a PC folder bound the entry to itself");
}
