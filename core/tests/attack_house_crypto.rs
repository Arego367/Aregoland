//! Attacks on the house cloud's crypto rules (3835dp, card 10 10.58): whether
//! a sealed body or name can be moved to another place and still open (the
//! binding), whether ids can shift a field of the binding, whether a body
//! whose record lost its markers is handed out as plaintext, whether a bent
//! name form is read as an epoch or a key, and whether a short body is taken
//! as sealed. The sealing itself is WebCrypto's; these are the core's
//! decisions around it.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::Arc;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_792_584_000_000) })
}

fn ask(m: &AppModel, mut q: Value, name: &str) -> Value {
    q["q"] = json!(name);
    m.query(Card::Cloud, json!({ "houseCrypto": q })).unwrap()
}

fn aad(m: &AppModel, space: &str, kind: &str, folder: &str, record: &str) -> Value {
    let j = |s: &str| json!(s).to_string();
    ask(m, json!({ "spaceId": j(space), "kind": j(kind), "folderId": j(folder), "recordId": j(record) }), "aad")
}

#[test]
fn a_sealed_thing_opens_only_where_it_was_sealed() {
    let m = model();
    let here = aad(&m, "sp-1", "file", "fo-1", "fi-1");
    for (what, other) in [
        ("another house", aad(&m, "sp-2", "file", "fo-1", "fi-1")),
        ("another folder", aad(&m, "sp-1", "file", "fo-2", "fi-1")),
        ("another file", aad(&m, "sp-1", "file", "fo-1", "fi-2")),
        ("the file's name instead of its body", aad(&m, "sp-1", "file-name", "fo-1", "fi-1")),
    ] {
        assert_ne!(here, other, "{what}");
    }
    // No id can shift a field boundary: the binding is a JSON array.
    assert_ne!(aad(&m, "sp-1", "file", "a", "b\",\"c"), aad(&m, "sp-1", "file", "a\",\"b", "c"));
    assert_ne!(aad(&m, "sp|1", "file", "fo", "fi"), aad(&m, "sp", "file", "1|fo", "fi"));
    // Without a house or a record nothing is sealed at all.
    assert_eq!(aad(&m, "", "file", "fo", "fi"), Value::Null);
    assert_eq!(aad(&m, "sp-1", "file", "fo", ""), Value::Null);
}

#[test]
fn a_body_without_its_markers_is_not_handed_out_as_plaintext() {
    let m = model();
    for magic in ["SCv1", "SCv2", "SFv1", "SFv2"] {
        let head: Vec<u8> = magic.bytes().collect();
        assert_eq!(ask(&m, json!({ "head": head, "length": 64 }), "legacyCarriesCipher"), json!(true), "{magic}");
    }
    // The path is the record's: a folder key id wins over an epoch, and no marker means legacy.
    assert_eq!(ask(&m, json!({ "folderKeyId": "\"k\"", "mlsEpoch": "3" }), "openPath"), json!("folderKey"));
    assert_eq!(ask(&m, json!({ "mlsEpoch": "0" }), "openPath"), json!("mls"), "epoch 0 is an epoch");
    // A short body is never taken as sealed, whatever its first bytes say.
    let sc2: Vec<u8> = "SCv2".bytes().collect();
    assert_eq!(ask(&m, json!({ "head": sc2, "length": 31 }), "mlsBodyForm"), json!(r#"{"error":"space_cloud_crypto_blob_too_small"}"#));
    let sf2: Vec<u8> = "SFv2".bytes().collect();
    assert_eq!(ask(&m, json!({ "head": sf2, "length": 31 }), "folderBodyBound"), json!(false));
}

#[test]
fn a_bent_name_is_read_as_neither_epoch_nor_key() {
    let m = model();
    let form = |s: &str| -> Value {
        let t = ask(&m, json!({ "stored": json!(s).to_string() }), "parseName");
        serde_json::from_str(t.as_str().unwrap()).unwrap()
    };
    for bent in ["enc:sn2:-1:QQ", "enc:sn2:1e3:QQ", "enc:sn2: 1:QQ", "enc:sn2:0x10:QQ", "enc:sn2:9999999999999999:QQ", "enc:sn1::QQ", "enc:sn2:１:QQ"] {
        assert_eq!(form(bent)["form"], json!("error"), "{bent}");
    }
    for bent in ["enc:fn2::QQ", "enc:fn2:QQ", "enc:fn1::QQ"] {
        assert_eq!(form(bent)["error"], json!("space_cloud_crypto_name_bad_key_id"), "{bent}");
    }
    // A key id with a colon cannot travel in a name (it would shift the payload).
    assert_eq!(ask(&m, json!({ "keyId": "\"a:b\"" }), "nameKeyIdUsable"), json!(false));
}
