//! The cloud's formats against the web app's vectors (`cloud.json`, 3642k):
//! the core opens what the web sealed, and seals the same bytes from the same
//! keys and IVs. (`pwcv1` / `pw1Name` in the same file: `vectors_cross_owner.rs`.)

use aregoland_core::crypto::{b64_decode, hex, hex_decode};
use aregoland_core::formats::cloud::{self, ChunkOpener, ChunkSealer, ItemMeta};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn bytes(v: &Value) -> Vec<u8> {
    hex_decode(v.as_str().unwrap()).unwrap()
}

fn key32(v: &Value) -> [u8; 32] {
    bytes(v).try_into().unwrap()
}

fn iv(b: &[u8]) -> [u8; 12] {
    b.try_into().unwrap()
}

fn secret(v: &Value) -> &str {
    v["account"]["accountSecret"].as_str().unwrap()
}

#[test]
fn backup_package_opens_and_reproduces() {
    let v = vectors();
    let blob = bytes(&v["backup"]["blob"]);
    let key = cloud::backup_key(secret(&v)).unwrap();
    let plain = cloud::open_backup(&key, &blob).unwrap();
    assert_eq!(hex(&plain), v["backup"]["plaintext"].as_str().unwrap());
    assert_eq!(&**cloud::open_backup_package(secret(&v), None, &blob).unwrap(), &plain[..]);
    assert_eq!(cloud::seal_backup_with(&key, &plain, &iv(&blob[4..16])).unwrap(), blob);
}

#[test]
fn file_opens_by_both_wraps_and_reproduces() {
    let v = vectors();
    let f = &v["file"];
    let blob = bytes(&f["blob"]);
    let master = key32(&v["account"]["masterKey"]);
    let s = secret(&v);
    let want = f["plaintext"].as_str().unwrap();
    // The uploading device: its master key opens the device wrap.
    assert_eq!(hex(&cloud::open_file(&[&master], s, None, &blob).unwrap()), want);
    // Another own device: no master key of its own fits, the account wrap opens.
    assert_eq!(hex(&cloud::open_file(&[&[7u8; 32]], s, None, &blob).unwrap()), want);
    // After a rotation, in the grace period: only the previous secret fits.
    assert_eq!(hex(&cloud::open_file(&[], "rotated-secret", Some(s), &blob).unwrap()), want);

    // Layout: "WCv2" | iv1 | 0x0030 | wrapD (48) | iv3 | 0x0030 | wrapA (48) | iv2 | content.
    assert_eq!(&blob[16..18], &[0, 48]);
    assert_eq!(&blob[78..80], &[0, 48]);
    let file_key = key32(&f["fileKey"]);
    let again = cloud::seal_file_with(&master, s, &hex_decode(want).unwrap(), &file_key, &iv(&blob[4..16]), &iv(&blob[66..78]), &iv(&blob[128..140])).unwrap();
    assert_eq!(hex(&again), hex(&blob));
    assert_eq!(cloud::plaintext_size(blob.len() as u64, cloud::parse_iso_ms("2026-10-21T12:00:00.000Z")), 500);
}

#[test]
fn name_opens_and_reproduces() {
    let v = vectors();
    let n = &v["name"];
    let master = key32(&v["account"]["masterKey"]);
    let stored = n["stored"].as_str().unwrap();
    let eudi = v["account"]["eudiHash"].as_str();
    assert_eq!(cloud::open_name(&[&[1u8; 32], &master], eudi, stored).unwrap(), n["plaintext"].as_str().unwrap());
    let raw = b64_decode(&stored[cloud::NAME_PREFIX.len()..]).unwrap();
    let again = cloud::seal_text_with(&master, cloud::NAME_PREFIX, n["plaintext"].as_str().unwrap(), &iv(&raw[..12])).unwrap();
    assert_eq!(again, stored);
    assert_eq!(cloud::open_name(&[&master], eudi, "Urlaub.jpg").unwrap(), "Urlaub.jpg");
}

#[test]
fn master_copy_unlocks_and_reproduces() {
    let v = vectors();
    let mc = &v["masterCopy"];
    let copy = bytes(&mc["copy"]);
    let s = secret(&v);
    assert_eq!(copy.len(), cloud::MASTER_COPY_LEN);
    let got = cloud::unlock_master_copy(s, None, &copy).unwrap();
    assert_eq!(hex(&got.master[..]), mc["masterKey"].as_str().unwrap());
    assert!(!got.with_previous);
    assert_eq!(cloud::lock_master_copy_with(s, &got.master, &iv(&copy[..12])).unwrap(), copy);
    // The key from the copy opens what the app sealed under it.
    let name = &mc["name"];
    assert_eq!(cloud::open_name(&[&got.master], None, name["stored"].as_str().unwrap()).unwrap(), name["plaintext"].as_str().unwrap());
    assert_eq!(cloud::master_copy_file(mc["deviceId"].as_str().unwrap()), "ck/master-AL-CLOUD-DEVICE-0002");
}

fn meta(c: &Value) -> ItemMeta {
    let m = &c["meta"];
    ItemMeta {
        item_id: m["itemId"].as_str().unwrap().into(),
        updated_at: m["updatedAt"].as_str().unwrap().into(),
        device_id: m["deviceId"].as_str().unwrap().into(),
    }
}

#[test]
fn chunked_item_opens_and_reproduces() {
    let v = vectors();
    let c = &v["chunks"];
    let key = cloud::backup_key(secret(&v)).unwrap();
    let mk = c["manifestKey"].as_str().unwrap();
    let manifest = bytes(&c["manifest"]);
    let part = bytes(&c["part"]);
    assert_eq!(hex(&cloud::object_id(mk)), c["objectId"].as_str().unwrap());

    let mut opener = ChunkOpener::open(&key, mk, &manifest, &meta(c)).unwrap();
    assert_eq!(opener.manifest().to_json(), c["manifestJson"].as_str().unwrap());
    assert_eq!(opener.next_part_key().unwrap(), c["partKey"].as_str().unwrap());
    let plain = opener.open_next(&part).unwrap();
    assert_eq!(hex(&plain), c["plaintext"].as_str().unwrap());
    assert_eq!(opener.next_part_key(), None);
    opener.finish().unwrap();

    let sealer = ChunkSealer::new(&key, mk, meta(c), plain.len() as u64).unwrap();
    let (part_key, again) = sealer.seal_part_with(0, &plain, &iv(&part[4..16])).unwrap();
    assert_eq!(part_key, c["partKey"].as_str().unwrap());
    assert_eq!(hex(&again), hex(&part));
    assert_eq!(hex(&sealer.seal_manifest_with(&iv(&manifest[4..16])).unwrap()), hex(&manifest));

    let l = &c["loose"];
    let (index, total) = (l["index"].as_u64().unwrap() as u32, l["total"].as_u64().unwrap() as u32);
    let blob = bytes(&l["blob"]);
    let id = cloud::object_id(mk);
    let opened = cloud::open_backup(&key, &blob).unwrap();
    assert_eq!(hex(cloud::decode_part(&id, index, total, &opened).unwrap()), l["payload"].as_str().unwrap());
    let encoded = cloud::encode_part(&id, index, total, &bytes(&l["payload"]));
    assert_eq!(cloud::seal_backup_with(&key, &encoded, &iv(&blob[4..16])).unwrap(), blob);
}
