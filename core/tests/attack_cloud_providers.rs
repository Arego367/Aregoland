//! Attacks on the provider parts of card 10 (3835h): the provider secrets
//! (an S3 key, a WebDAV or NextCloud password) never stand in the index
//! record that names the account, a password provider over plain http to the
//! internet never becomes an account, and a secret removed on one device is
//! not brought back by an older copy from another.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::tombstones::Tombstones;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_929_600_000;

fn model() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| T0) };
    (AppModel::new(cx), store)
}

fn stored(store: &MemoryStore, key: &aregoland_core::doors::LocalKey) -> String {
    store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or_default()
}

fn https(host: &str) -> Value {
    json!({ "protocol": "https:", "host": host, "hostname": host, "pathname": "/" })
}

#[test]
fn the_secret_never_stands_in_the_index_record() {
    let (mut m, store) = model();
    for (provider, config, parts) in [
        ("custom-s3", r#"{"endpoint":"https://s3.example.com","bucket":"b","accessKey":"AK","secretKey":"S3-SECRET-1"}"#, https("s3.example.com")),
        ("webdav", r#"{"url":"https://dav.example.com","username":"u","password":"DAV-SECRET-2"}"#, https("dav.example.com")),
        ("nextcloud", r#"{"url":"https://nc.example.com","username":"u","password":"NC-SECRET-3"}"#, https("nc.example.com")),
    ] {
        let done = m
            .act(Card::Cloud, json!({ "wallet": { "op": "create", "uuid": format!("u-{provider}"), "provider": provider, "label": "x", "config": config, "quotaBytes": null, "parts": parts } }))
            .unwrap();
        let index = done["index"].as_str().unwrap();
        assert!(!index.contains("SECRET"), "{provider}: the record for the siblings carries the secret: {index}");
        assert!(done["account"].as_str().unwrap().find("SECRET").is_none(), "{provider}: the screen's account shows the secret");
    }
    let pot = stored(&store, &keys::AREGOLAND_CLOUD_INDEX_PROVIDERS);
    assert!(!pot.contains("SECRET"), "the index pot holds a secret: {pot}");
    let list = m.query(Card::Cloud, json!({ "wallet": { "q": "list", "owner": "o" } })).unwrap();
    assert!(!list.as_str().unwrap().contains("SECRET"), "the wallet list shows a secret");
    // The secrets are in their own store, where the wallet's edit form reads them back.
    assert!(stored(&store, &keys::AREGOLAND_CLOUD_FOLDER_SECRETS).contains("S3-SECRET-1"));
}

#[test]
fn a_password_over_plain_http_to_the_internet_is_no_account() {
    let (mut m, store) = model();
    let parts = json!({ "protocol": "http:", "host": "dav.example.com", "hostname": "dav.example.com", "pathname": "/" });
    let done = m
        .act(Card::Cloud, json!({ "wallet": { "op": "create", "uuid": "u-1", "provider": "webdav", "label": "x", "config": r#"{"url":"http://dav.example.com","password":"PW"}"#, "quotaBytes": null, "parts": parts } }))
        .unwrap();
    assert_eq!(done["problem"], "url_insecure_http");
    assert_eq!(stored(&store, &keys::AREGOLAND_CLOUD_INDEX_PROVIDERS), "", "a refused account left an index record");
    assert_eq!(stored(&store, &keys::AREGOLAND_CLOUD_FOLDER_SECRETS), "", "a refused account left its password");
    // The parser's hostname counts, not the text: `http://nas.local@evil.example` goes to evil.example.
    let tricked = json!({ "protocol": "http:", "host": "evil.example", "hostname": "evil.example", "pathname": "/" });
    let q = m.query(Card::Cloud, json!({ "url": { "q": "problem", "provider": "nextcloud", "value": "http://nas.local@evil.example", "parts": tricked } })).unwrap();
    assert_eq!(q, "url_insecure_http");
}

#[test]
fn a_removed_secret_does_not_come_back_from_an_older_copy() {
    let (mut m, store) = model();
    let rec = |secret: &str, at: &str| format!(r#"{{"id":"f-1:0","folderId":"f-1","position":0,"provider":"custom-s3","secrets":{{"secretKey":"{secret}"}},"updatedAt":"{at}"}}"#);
    m.act(Card::Cloud, json!({ "secrets": { "op": "save", "record": rec("OLD", "2026-10-21T12:00:00.000Z") } })).unwrap();
    // Removed here: the engine leaves its deletion note (syncRemove).
    m.act(Card::Cloud, json!({ "secrets": { "op": "remove", "id": "f-1:0" } })).unwrap();
    Tombstones::new(store.clone()).mark("cloud_folder_secret", "f-1:0", 1_792_929_660_000.0, T0).unwrap();
    // A sibling that was away sends its older copy.
    let done = m.act(Card::Cloud, json!({ "secrets": { "op": "save", "record": rec("OLD", "2026-10-21T12:00:30.000Z") } })).unwrap();
    assert_eq!(done["ret"], false, "an older copy came back");
    assert!(!stored(&store, &keys::AREGOLAND_CLOUD_FOLDER_SECRETS).contains("OLD"));
}
