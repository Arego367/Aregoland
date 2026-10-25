//! Writes `native/shared/generated/vectors/cloud-file-v3-core.json` (3835d):
//! `WCv3` files sealed by the core (`core/src/formats/cloud_v3.rs`) for the
//! web app to open with `decryptDownload` (`scripts/native-shared/vectors/
//! cloud-file-v3.ts` → `check`), on the uploading device (device wrap) and
//! on another own device (account wrap) — the other half of
//! `cloud-file-v3.json`. Chunk sizes other than the writer's 64 KiB show that
//! the reader takes the head's.
//!
//! Keys and IVs come from the system: written once and committed, re-run
//! only when the format changes.
//!
//!   cargo run --example cloud_v3_vectors   (in core/)

use aregoland_core::crypto::{self, hex};
use aregoland_core::formats::cloud;
use aregoland_core::formats::cloud_v3::{self, Sealer};
use serde_json::json;

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/cloud-file-v3-core.json");

fn pattern(n: usize, salt: usize) -> Vec<u8> {
    (0..n).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

fn main() {
    let secret = "core-account-secret-3835d";
    let eudi = "c3".repeat(32);
    let master = cloud::new_master_key().unwrap();
    let other = cloud::new_master_key().unwrap();
    let mut files = Vec::new();
    for (i, (size, chunk)) in [(0usize, cloud_v3::CHUNK), (100, cloud_v3::CHUNK), (3000, 1024), (2048, 1024), (1, 1)].into_iter().enumerate() {
        let salt = 80 + i;
        let sealer = Sealer::with(&master, secret, &crypto::random().unwrap(), &crypto::random().unwrap(), &crypto::random().unwrap(), &crypto::random().unwrap(), chunk).unwrap();
        let blob = cloud_v3::seal_all(sealer, &pattern(size, salt)).unwrap();
        files.push(json!({ "size": size, "salt": salt, "chunk": chunk, "blob": hex(&blob) }));
    }
    let doc = json!({
        "about": "WCv3 files sealed by the core, opened by the web app's decryptDownload on the uploading device and on another own device (3835d)",
        "account": { "accountSecret": secret, "eudiHash": eudi, "deviceId": "AL-CORE-V3-0001", "masterKey": hex(&master[..]), "otherDeviceId": "AL-CORE-V3-0002", "otherMasterKey": hex(&other[..]) },
        "files": files,
    });
    std::fs::write(OUT, serde_json::to_string_pretty(&doc).unwrap() + "\n").unwrap();
    println!("wrote {OUT}");
}
