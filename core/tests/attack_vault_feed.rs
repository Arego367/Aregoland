//! Attacks on the vault's way to other devices (card 13, 3828e): the feed to
//! the vault devices and the sync of the vault's own pots.
//!
//! * The snapshot a vault device gets never carries a note, a card, a ticket
//!   or a card's id in a filter — whatever the stored vault holds.
//! * A vault device can only ask (`want`); a key, a snapshot, another version
//!   or anything garbled from it is dropped.
//! * What the server declares about the vault devices is only believed in its
//!   shape: no id, no device; a key that is no object, no key (then it is
//!   sent nothing); no answer, no change.
//! * Sync tampering: an item of another shape from another device is refused
//!   at every vault pot, and a menu from another device can neither hide
//!   „Alle" nor bring in names that are no filter.
//! * The new lists never open with a wrong seal key and are never written
//!   over — a writer that cannot read the list writes nothing.

mod vault_rig;

use std::sync::Arc;

use aregoland_core::store::sqlite::SqliteStore;
use aregoland_core::store::{Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOTE: &str = "Tresor-Notiz PIN 4711 nur hier";
const CARD_CODE: &str = "KUNDENKARTE-3828-GEHEIM";

fn ask(m: &AppModel, part: &str, q: Value) -> Result<Value, CoreError> {
    m.query(Card::Passwords, json!({ part: q }))
}

fn act(m: &mut AppModel, part: &str, a: Value) -> Result<Value, CoreError> {
    m.act(Card::Passwords, json!({ part: a }))
}

fn put(r: &vault_rig::Rig, key: &str, v: Value) {
    r.store.inner.put(&vault_rig::key(key), v.to_string().as_bytes()).unwrap();
}

const ISO: &str = "2026-10-21T12:00:00.000Z";

#[test]
fn the_snapshot_never_carries_a_note_or_a_card() {
    let r = vault_rig::rig();
    put(&r, "aregoland_passwords", json!([
        { "id": "gh", "name": "GitHub", "note": NOTE, "password": "pw", "tone": "teal", "createdAt": ISO, "updatedAt": ISO },
        { "note": NOTE, "id": "n", "name": "Note first", "tone": "teal", "createdAt": ISO, "updatedAt": ISO },
    ]));
    put(&r, "aregoland_vault_cards", json!([
        { "id": "card-1", "kind": "card", "name": "Karte", "code": { "value": CARD_CODE, "format": "qr" }, "tone": "blue", "createdAt": ISO, "updatedAt": ISO },
        { "id": "t-1", "kind": "ticket", "name": "Konzert", "date": "2026-11-14", "seats": [{ "code": { "value": CARD_CODE, "format": "qr" } }], "tone": "blue", "createdAt": ISO, "updatedAt": ISO },
    ]));
    put(&r, "aregoland_vault_filters", json!([{ "id": "f", "name": "Alles", "entryIds": ["gh", "card-1", "t-1", "n"], "createdAt": ISO, "updatedAt": ISO }]));
    let snap = ask(&r.m, "feed", json!({ "q": "snapshot", "at": 1 })).unwrap();
    let text = snap.as_str().unwrap();
    assert!(!text.contains(NOTE) && !text.contains("\"note\""), "no note: {text}");
    assert!(!text.contains(CARD_CODE) && !text.contains("card-1") && !text.contains("t-1"), "no card, no ticket: {text}");
    let v: Value = serde_json::from_str(text).unwrap();
    assert_eq!(v["filters"][0]["entryIds"], json!(["gh", "n"]), "a filter names only password entries");
    assert_eq!(v["items"].as_array().unwrap().len(), 2, "both entries go, without their notes");
}

#[test]
fn a_vault_device_can_only_ask() {
    let r = vault_rig::rig();
    let accept = |f: &str| ask(&r.m, "feed", json!({ "q": "accept", "frame": f })).unwrap() == json!(true);
    assert!(accept("{\"v\":1,\"t\":\"want\"}"));
    for f in [
        "{\"v\":1,\"t\":\"key\",\"env\":\"enc:pw1:AAAA\"}",
        "{\"v\":1,\"t\":\"snap\",\"iv\":\"AAAA\",\"ct\":\"AAAA\"}",
        "{\"v\":2,\"t\":\"want\"}",
        "{\"v\":\"1\",\"t\":\"want\"}",
        "{\"t\":\"want\"}",
        "{\"v\":1,\"t\":\"Want\"}",
        "[{\"v\":1,\"t\":\"want\"}]",
        "{\"v\":1,\"t\":\"want\"",
        "",
        "want",
    ] {
        assert!(!accept(f), "{f} is dropped");
    }
    let huge = format!("{{\"v\":1,\"t\":\"key\",\"env\":\"{}\"}}", "A".repeat(1 << 20));
    assert!(!accept(&huge), "a huge key frame is dropped");
}

#[test]
fn the_declared_devices_are_believed_only_in_their_shape() {
    let r = vault_rig::rig();
    let devices = |answer: Value| ask(&r.m, "feed", json!({ "q": "devices", "answer": answer.to_string() })).unwrap();
    let got = devices(json!({ "vault_devices": [
        { "device_id": "ext-1", "public_key_jwk": "not a key" },
        { "device_id": { "id": "ext-2" }, "public_key_jwk": { "kty": "EC" } },
        { "device_id": "ext-3", "public_key_jwk": null, "device_name": { "evil": true }, "last_seen_at": 0 },
    ] }));
    let list: Value = serde_json::from_str(got["devices"].as_str().unwrap()).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 2, "a device without a text id is no device");
    for d in list.as_array().unwrap() {
        assert!(d["publicKeyJwk"].is_null(), "no key → nothing will be sent to it: {d}");
        assert!(d["deviceName"].is_string() && (d["lastSeenAt"].is_null() || d["lastSeenAt"].is_string()), "{d}");
    }
    assert_eq!(devices(Value::Null)["devices"], Value::Null, "no answer: the list that stands stays");
}

#[test]
fn sync_tampering_is_refused_at_every_vault_pot() {
    let r = vault_rig::rig();
    let refused = |part: &str, q: &str, item: Value| ask(&r.m, part, json!({ "q": q, "value": item.to_string() })).unwrap() == json!(false);
    let card = json!({ "id": "c", "kind": "card", "name": "K", "code": { "value": "x", "format": "qr" }, "tone": "blue", "createdAt": ISO, "updatedAt": ISO });
    assert!(!refused("cards", "isItem", card.clone()), "the untouched card is taken");
    for (k, v) in [
        ("code", json!({ "value": "x".repeat(2001), "format": "qr" })),
        ("code", json!({ "value": "x", "format": "aztec" })),
        ("kind", json!("password")),
        ("tone", json!("#ff0000")),
        ("name", json!("")),
    ] {
        let mut bad = card.clone();
        bad[k] = v;
        assert!(refused("cards", "isItem", bad.clone()), "card {bad}");
    }
    let ticket = json!({ "id": "t", "kind": "ticket", "name": "T", "date": "2026-11-14", "seats": vec![json!({ "code": { "value": "s", "format": "qr" } }); 21], "tone": "blue", "createdAt": ISO, "updatedAt": ISO });
    assert!(refused("cards", "isItem", ticket), "21 seats");
    let filter = json!({ "id": "f", "name": "F", "entryIds": vec![json!("e"); 5001], "createdAt": ISO, "updatedAt": ISO });
    assert!(refused("filters", "isFilter", filter), "5001 entries");
    assert!(refused("filters", "isFilter", json!({ "id": "f", "name": "F", "entryIds": [{ "$ne": 1 }], "createdAt": ISO, "updatedAt": ISO })), "an id that is no text");
    let pk = json!({ "id": "p", "entryId": "e", "rpId": "a.de", "userName": "u", "userHandle": "AA", "privateKey": { "kty": "RSA", "crv": "P-256", "d": "d", "x": "x", "y": "y" }, "createdAt": ISO, "createdOn": "o", "updatedAt": ISO });
    assert!(refused("passkeys", "isPasskey", pk), "an RSA key");
    let entry = json!({ "id": "e", "name": "E", "tone": "teal", "createdAt": ISO, "updatedAt": ISO, "otp": { "secret": "S", "account": "a", "issuer": "i", "algorithm": "MD5", "digits": 6, "period": 30 } });
    assert!(refused("entries", "isEntry", entry), "an unknown 2FA algorithm");

    // A menu from another device: „Alle" stays, unknown names fall out.
    let mut m = r.m;
    let done = act(&mut m, "filters", json!({ "op": "menuApply", "value": "{\"hidden\":[\"all\",\"__proto__\",\"codes\",{\"x\":1}]}" })).unwrap();
    assert_eq!(done["ok"], json!(true));
    assert_eq!(r.store.inner.get(&vault_rig::key("aregoland_vault_filter_menu")).unwrap().unwrap(), b"{\"hidden\":[\"codes\"]}");
}

fn db_path(name: &str) -> std::path::PathBuf {
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("attack_vault_feed");
    std::fs::create_dir_all(&dir).unwrap();
    let p = dir.join(name);
    for ext in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", p.display()));
    }
    p
}

fn model(store: Arc<dyn Store>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_761_048_000_000) })
}

#[test]
fn a_wrong_seal_key_writes_nothing_over_cards_filters_or_the_menu() {
    let p = db_path("wrong-key.sqlite");
    let right = [5u8; 32];
    {
        let mut m = model(Arc::new(SqliteStore::open(&p, &right).unwrap()));
        let card = act(&mut m, "cards", json!({ "op": "addCard", "input": format!("{{\"name\":\"K\",\"code\":{{\"value\":\"{CARD_CODE}\",\"format\":\"qr\"}}}}"), "id": "\"c-1\"" })).unwrap();
        assert!(card["entry"].is_string());
        act(&mut m, "filters", json!({ "op": "add", "input": "{\"name\":\"F\",\"entryIds\":[\"c-1\"]}", "id": "\"f-1\"" })).unwrap();
        act(&mut m, "filters", json!({ "op": "menu", "filter": "\"codes\"", "shown": false })).unwrap();
    }
    let raw: Vec<u8> = ["", "-wal"].iter().filter_map(|ext| std::fs::read(format!("{}{ext}", p.display())).ok()).flatten().collect();
    assert!(!raw.windows(CARD_CODE.len()).any(|w| w == CARD_CODE.as_bytes()), "the file holds no card code in plain text");
    let mut wrong = model(Arc::new(SqliteStore::open(&p, &[6u8; 32]).unwrap()));
    for (part, q) in [("cards", "list"), ("filters", "list"), ("filters", "menu")] {
        assert!(matches!(ask(&wrong, part, json!({ "q": q })), Err(CoreError::Store(StoreError::Sealed(_)))), "{part} {q}: an error, not an empty list");
    }
    assert!(matches!(ask(&wrong, "feed", json!({ "q": "snapshot", "at": 1 })), Err(CoreError::Store(StoreError::Sealed(_)))), "no snapshot of a vault that does not open");
    for (part, a) in [
        ("cards", json!({ "op": "addCard", "input": "{\"name\":\"Over\",\"code\":{\"value\":\"o\",\"format\":\"qr\"}}", "id": "\"c-2\"" })),
        ("cards", json!({ "op": "remove", "id": "\"c-1\"" })),
        ("filters", json!({ "op": "add", "input": "{\"name\":\"Over\",\"entryIds\":[]}", "id": "\"f-2\"" })),
        ("filters", json!({ "op": "remove", "id": "\"f-1\"" })),
        ("filters", json!({ "op": "menu", "filter": "\"cards\"", "shown": false })),
        ("filters", json!({ "op": "menuApply", "value": "{\"hidden\":[]}" })),
    ] {
        assert!(act(&mut wrong, part, a.clone()).is_err(), "{part} {a}");
    }
    drop(wrong);
    let m = model(Arc::new(SqliteStore::open(&p, &right).unwrap()));
    let cards: Value = serde_json::from_str(ask(&m, "cards", json!({ "q": "list" })).unwrap()["text"].as_str().unwrap()).unwrap();
    assert_eq!(cards[0]["code"]["value"], CARD_CODE, "the card is untouched");
    assert_eq!(ask(&m, "filters", json!({ "q": "menu" })).unwrap()["text"], json!("{\"hidden\":[\"codes\"]}"), "the menu is untouched");
}
