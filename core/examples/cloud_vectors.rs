//! Writes `native/shared/generated/vectors/cloud-core.json` (3642k): the
//! cloud's formats sealed by the core (`core/src/formats/cloud.rs`) for the
//! web app to open with its own readers (`scripts/native-shared/vectors/cloud.ts`
//! → `core`) — the other half of `cloud.json`.
//!
//! Keys and IVs come from the system, so every run writes other bytes:
//! written once and committed, re-run only when a format changes.
//!
//!   cargo run --example cloud_vectors   (in core/)

use aregoland_core::crypto::{self, hex};
use aregoland_core::formats::cloud::{self, ChunkSealer, ItemMeta};
use serde_json::json;

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/cloud-core.json");

fn pattern(n: usize, salt: usize) -> Vec<u8> {
    (0..n).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

fn main() {
    let secret = "core-account-secret-0001";
    let eudi = "c0".repeat(32);
    let device = "AL-CORE-CLOUD-0001";
    let master = cloud::new_master_key().unwrap();
    let other_master = cloud::new_master_key().unwrap();
    let backup_key = cloud::backup_key(secret).unwrap();

    let backup_plain = br#"{"pot":"contacts","from":"core"}"#.to_vec();
    let backup = cloud::seal_backup(&backup_key, &backup_plain).unwrap();
    let legacy_plain = pattern(64, 40);
    let legacy = cloud::seal_backup(&cloud::legacy_eudi_backup_key(&eudi).unwrap(), &legacy_plain).unwrap();
    let file_plain = pattern(700, 41);
    let file = cloud::seal_file(&master, secret, &file_plain).unwrap();
    let name = "Befund März.pdf";
    let url = "https://aregoland.eu/lesezeichen?x=1";
    let old_name = "Altordner Ü";
    let url_stored = cloud::seal_text_with(&master[..], cloud::URL_PREFIX, url, &crypto::random().unwrap()).unwrap();
    let bk_stored = cloud::seal_text_with(&cloud::legacy_eudi_backup_key(&eudi).unwrap(), cloud::BACKUP_NAME_PREFIX, old_name, &crypto::random().unwrap()).unwrap();

    let copy_device = "AL-CORE-CLOUD-0002";
    let copy_master = cloud::new_master_key().unwrap();
    let copy = cloud::lock_master_copy(secret, &copy_master).unwrap();
    let copy_name = "Kopie aus dem Kern.txt";

    // An item in three parts (100, 100, 50 bytes): a small part size, so the
    // vector stays small — the reader takes the parts the manifest counts.
    let meta = ItemMeta { item_id: "kern-video-1".into(), updated_at: "2026-10-22T08:30:00.000Z".into(), device_id: device.into() };
    let manifest_key = "Aregoland-Dateien/Fotos/media/file/a2Vybi12aWRlby0x.1792657800000.QUwtQ09SRS1DTE9VRC0wMDAx.bcv1";
    let item = pattern(250, 42);
    let sealer = ChunkSealer::with_chunk_size(&backup_key, manifest_key, meta.clone(), item.len() as u64, 100).unwrap();
    let parts: Vec<String> = (0..sealer.manifest().parts)
        .map(|i| {
            let r = sealer.range(i);
            hex(&sealer.seal_part(i, &item[r.start as usize..r.end as usize]).unwrap().1)
        })
        .collect();

    let doc = json!({
        "format": "cloud-core",
        "note": "The cloud's formats sealed by the core (core/src/formats/cloud.rs) for the web app to open: BKv1 (and one under the legacy eudi key), WCv2 (device and account wrap), enc:wn1:/enc:wu1:/enc:bk1:, the master key's locked copy, an item in three parts. Written by `cargo run --example cloud_vectors`.",
        "account": { "accountSecret": secret, "eudiHash": eudi, "deviceId": device, "masterKey": hex(&master[..]) },
        "otherDevice": { "deviceId": "AL-CORE-CLOUD-0003", "masterKey": hex(&other_master[..]) },
        "backup": { "plaintext": hex(&backup_plain), "blob": hex(&backup) },
        "backupLegacy": { "plaintext": hex(&legacy_plain), "blob": hex(&legacy) },
        "file": { "plaintext": hex(&file_plain), "blob": hex(&file) },
        "name": { "plaintext": name, "stored": cloud::seal_name(&master, name).unwrap() },
        "url": { "plaintext": url, "stored": url_stored },
        "backupName": { "plaintext": old_name, "stored": bk_stored },
        "masterCopy": {
            "deviceId": copy_device, "masterKey": hex(&copy_master[..]), "copy": hex(&copy),
            "name": { "plaintext": copy_name, "stored": cloud::seal_name(&copy_master, copy_name).unwrap() },
        },
        "chunks": {
            "manifestKey": manifest_key,
            "meta": { "itemId": meta.item_id, "updatedAt": meta.updated_at, "deviceId": meta.device_id },
            "plaintext": hex(&item),
            "manifest": hex(&sealer.seal_manifest().unwrap()),
            "parts": parts,
        },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
