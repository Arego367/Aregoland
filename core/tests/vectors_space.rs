//! The house cloud's folder-key formats against the web app's vectors
//! (space.json, 3642k): the core opens every value the web sealed, and seals
//! the same bytes from the same ephemeral key and IVs.

use aregoland_core::crypto::{b64_decode, hex, hex_decode, P256Public, P256Secret};
use aregoland_core::formats::space::{self, Binding, FolderKey, Kind};

fn vectors() -> serde_json::Value {
    let p = format!("{}/../native/shared/generated/vectors/space.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &serde_json::Value) -> &str {
    v.as_str().unwrap()
}

fn secret(jwk: &serde_json::Value) -> P256Secret {
    P256Secret::from_jwk_d(s(&jwk["d"])).unwrap()
}

fn public(jwk: &serde_json::Value) -> P256Public {
    P256Public::from_jwk(s(&jwk["x"]), s(&jwk["y"])).unwrap()
}

fn iv_at(bytes: &[u8], at: usize) -> [u8; 12] {
    bytes[at..at + 12].try_into().unwrap()
}

fn folder_key(v: &serde_json::Value) -> FolderKey {
    FolderKey::from_parts(s(&v["folderKey"]["keyId"]), &hex_decode(s(&v["folderKey"]["keyBytes"])).unwrap()).unwrap()
}

#[test]
fn unwraps_and_rewraps_the_web_folder_key() {
    let v = &vectors()["folderKey"];
    let r = &v["recipient"];
    let id = s(&r["deviceId"]);
    let fk = space::unwrap(s(&v["wrapped"]), &secret(&r["privateJwk"]), id).unwrap();
    assert_eq!(fk.key_id, s(&v["keyId"]));
    assert_eq!(hex(&fk.key[..]), s(&v["keyBytes"]));

    let blob = b64_decode(s(&v["wrapped"])).unwrap();
    let again = space::wrap_with(&fk, id, &public(&r["publicJwk"]), &secret(&v["ephemeralPrivateJwk"]), &iv_at(&blob, 69)).unwrap();
    assert_eq!(again, s(&v["wrapped"]));
}

#[test]
fn a_fresh_key_has_the_web_shape() {
    let fk = FolderKey::generate().unwrap();
    assert_eq!(fk.key_id.len(), "fk-".len() + 16);
    assert!(fk.key_id.starts_with("fk-") && !fk.key_id.contains(['+', '/', '=', ':']));
    assert_ne!(FolderKey::generate().unwrap().key_id, fk.key_id);
    // The web vector's id has the same shape.
    let web = s(&vectors()["folderKey"]["keyId"]).to_string();
    assert_eq!(web.len(), fk.key_id.len());
}

#[test]
fn opens_and_reproduces_sfv1_with_and_without_aad() {
    let doc = vectors();
    let fk = folder_key(&doc);
    let v = &doc["sfv1"];
    let plain = hex_decode(s(&v["plaintext"])).unwrap();
    let aad = hex_decode(s(&v["aad"])).unwrap();
    for (field, aad) in [("blob", &b""[..]), ("blobWithAad", &aad[..])] {
        let blob = hex_decode(s(&v[field])).unwrap();
        assert_eq!(&**space::open_file_v1(&fk, &blob, aad).unwrap(), &plain[..], "{field}");
        assert_eq!(space::plaintext_size(blob.len()), plain.len());
        let again = space::seal_file_v1_with(&fk, &plain, aad, &iv_at(&blob, 4)).unwrap();
        assert_eq!(hex(&again), s(&v[field]), "{field}");
    }
}

#[test]
fn opens_and_reproduces_the_fn1_name() {
    let doc = vectors();
    let fk = folder_key(&doc);
    let v = &doc["fn1"];
    let stored = s(&v["stored"]);
    assert_eq!(space::name_key_id(stored), Some(fk.key_id.as_str()));
    assert_eq!(space::open_name_fn1(&fk, stored).unwrap(), s(&v["plaintext"]));
    let body = b64_decode(&stored[stored.rfind(':').unwrap() + 1..]).unwrap();
    assert_eq!(space::seal_name_fn1_with(&fk, s(&v["plaintext"]), &iv_at(&body, 0)).unwrap(), stored);
}

#[test]
fn opens_and_reproduces_the_bound_upload_sfv2() {
    let doc = vectors();
    let fk = folder_key(&doc);
    let v = &doc["sfv2"];
    assert_eq!(s(&v["kind"]), "file");
    let space_id = s(&v["spaceId"]);
    let bind = Binding { kind: Kind::File, folder_id: s(&v["folderId"]), record_id: s(&v["fileId"]) };
    assert_eq!(space::binding_aad(space_id, &bind).unwrap(), s(&v["aad"]).as_bytes());
    let blob = hex_decode(s(&v["blob"])).unwrap();
    let plain = hex_decode(s(&v["plaintext"])).unwrap();
    assert_eq!(&**space::open_file_body(&fk, space_id, &bind, &blob).unwrap(), &plain[..]);
    let again = space::seal_file_v2_with(&fk, space_id, &bind, &plain, &iv_at(&blob, 4)).unwrap();
    assert_eq!(hex(&again), s(&v["blob"]));
    // A body from before 2957 (SFv1, no AAD) still opens on the bound path.
    let old = hex_decode(s(&doc["sfv1"]["blob"])).unwrap();
    assert_eq!(&**space::open_file_body(&fk, space_id, &bind, &old).unwrap(), &plain[..]);
}

#[test]
fn binding_aad_escapes_as_json_stringify() {
    // JSON.stringify(["aregoland/space-cloud/aad/v2","folder-name","h\"a\\u","",
    //   "id\n\u0001ä€"]) — what the web would bind for such ids.
    let bind = Binding { kind: Kind::FolderName, folder_id: "", record_id: "id\n\u{1}ä€" };
    let aad = space::binding_aad("h\"a\\u", &bind).unwrap();
    assert_eq!(String::from_utf8(aad).unwrap(), "[\"aregoland/space-cloud/aad/v2\",\"folder-name\",\"h\\\"a\\\\u\",\"\",\"id\\n\\u0001ä€\"]");
    assert!(space::binding_aad("", &bind).is_err());
    assert!(space::binding_aad("x", &Binding { record_id: "", ..bind }).is_err());
}

/// 3642af: the content hash the web signs into the file record is the core's,
/// and under it even the unbound SFv1 body opens only as the content it names.
#[test]
fn the_content_hash_binds_the_old_sfv1_body() {
    let v = vectors();
    let fk = folder_key(&v);
    let plain = hex_decode(s(&v["sfv1"]["plaintext"])).unwrap();
    assert_eq!(space::content_hash(&plain), s(&v["contentHash"]["hash"]));
    let blob = hex_decode(s(&v["sfv1"]["blob"])).unwrap();
    let bind = Binding { kind: Kind::File, folder_id: s(&v["sfv2"]["folderId"]), record_id: s(&v["sfv2"]["fileId"]) };
    let space_id = s(&v["sfv2"]["spaceId"]);
    let got = space::open_file_checked(&fk, space_id, &bind, &blob, Some(s(&v["contentHash"]["hash"]))).unwrap();
    assert_eq!(hex(&got), s(&v["sfv1"]["plaintext"]));
    assert!(space::open_file_checked(&fk, space_id, &bind, &blob, Some(s(&v["contentHash"]["otherHash"]))).is_err());
    assert!(space::open_file_checked(&fk, space_id, &bind, &blob, None).is_ok(), "a record from before 3642af still reads");
}
