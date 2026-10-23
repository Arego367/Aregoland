//! Writes `native/shared/generated/vectors/space-core.json` (3642k): a folder
//! key wrapped for a member, `SFv1` with and without AAD, an `enc:fn1:` name,
//! a bound `SFv2` body and a bound `enc:fn2:` name, all sealed by the core —
//! for the web app to open with its own `unwrapFolderKey`,
//! `decryptFileWithFolderKey`, `decryptNameWithFolderKey`,
//! `decryptSpaceFileBlob` and `decryptSpaceCloudName`. The other half of
//! `space.json`, in its layout (plus `fn2`, which the web writer cannot write
//! without its Signal store).
//!
//! The keys and IVs come from the system, so every run writes other bytes:
//! written once and committed, re-run only when the format changes.
//!
//!   cargo run --example space_vectors   (in core/)

use aregoland_core::crypto::{hex, P256Secret};
use aregoland_core::formats::space::{self, Binding, FolderKey, Kind};
use serde_json::json;

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/space-core.json");
const SPACE_ID: &str = "space-core-0001";
const FOLDER_ID: &str = "folder-core-0001";
const FILE_ID: &str = "file-core-0001";

fn main() {
    let member = P256Secret::generate().unwrap();
    let id = "AL-CORE-MEMBER-0001";
    let (x, y) = member.public().jwk_xy();
    let fk = FolderKey::generate().unwrap();
    let wrapped = space::wrap(&fk, id, &member.public()).unwrap();
    // pattern(300, 30), as in space.json.
    let plain: Vec<u8> = (0..300u32).map(|i| ((i * 31 + 30) % 251) as u8).collect();
    let aad = b"core-aad";
    let file = Binding { kind: Kind::File, folder_id: FOLDER_ID, record_id: FILE_ID };
    let name_bind = Binding { kind: Kind::FileName, folder_id: FOLDER_ID, record_id: FILE_ID };
    let doc = json!({
        "format": "space-core",
        "note": "The space formats sealed by the core (core/src/formats/space.rs) for the web app to open. Written by `cargo run --example space_vectors`; the layout is space.json's, plus fn2.",
        "folderKey": {
            "keyId": fk.key_id, "keyBytes": hex(&fk.key[..]), "wrapped": wrapped,
            "recipient": {
                "deviceId": id,
                "privateJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": member.jwk_d().as_str(), "ext": true },
                "publicJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y, "ext": true },
            },
        },
        "sfv1": {
            "plaintext": hex(&plain),
            "blob": hex(&space::seal_file_v1(&fk, &plain, b"").unwrap()),
            "aad": hex(aad),
            "blobWithAad": hex(&space::seal_file_v1(&fk, &plain, aad).unwrap()),
        },
        "fn1": { "plaintext": "Befund März", "stored": space::seal_name_fn1(&fk, "Befund März").unwrap() },
        "sfv2": {
            "spaceId": SPACE_ID, "folderId": FOLDER_ID, "fileId": FILE_ID, "kind": "file",
            "aad": String::from_utf8(space::binding_aad(SPACE_ID, &file).unwrap()).unwrap(),
            "plaintext": hex(&plain),
            "blob": hex(&space::seal_file_v2(&fk, SPACE_ID, &file, &plain).unwrap()),
        },
        "contentHash": {
            "hash": space::content_hash(&plain),
            "otherHash": space::content_hash(&(0..300u32).map(|i| ((i * 31 + 31) % 251) as u8).collect::<Vec<_>>()),
        },
        "fn2": {
            "note": "The folder key above as the house's name key (folder id __space-names__).",
            "spaceId": SPACE_ID, "kind": "file-name", "folderId": FOLDER_ID, "recordId": FILE_ID,
            "plaintext": "Grillfest 2026.jpg",
            "stored": space::seal_name_fn2(&fk, SPACE_ID, &name_bind, "Grillfest 2026.jpg").unwrap(),
        },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
