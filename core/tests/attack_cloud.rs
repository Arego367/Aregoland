//! Attacks on the cloud's formats (3642k): every changed byte, the wrong key,
//! the wrong secret, the wrong path, cut and empty input and random garbage —
//! nothing opens and nothing panics. Material from `cloud.json` and from the
//! core itself.

use aregoland_core::crypto::{self, hex_decode};
use aregoland_core::formats::cloud::{self, ChunkError, ChunkOpener, ChunkSealer, ItemMeta};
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

const SECRET: &str = "attack-account-secret";

fn flipped(blob: &[u8], i: usize) -> Vec<u8> {
    let mut b = blob.to_vec();
    b[i] ^= 0x01;
    b
}

/// A tiny deterministic generator for the garbage loops (no crate for it).
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u8 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 56) as u8
    }
    fn bytes(&mut self, n: usize) -> Vec<u8> {
        (0..n).map(|_| self.next()).collect()
    }
}

#[test]
fn attack_backup_package() {
    let v = vectors();
    let s = v["account"]["accountSecret"].as_str().unwrap();
    let key = cloud::backup_key(s).unwrap();
    let blob = bytes(&v["backup"]["blob"]);
    for i in 0..blob.len() {
        assert!(cloud::open_backup(&key, &flipped(&blob, i)).is_err(), "byte {i} changed still opens");
    }
    assert!(cloud::open_backup(&cloud::backup_key("another secret").unwrap(), &blob).is_err());
    assert!(cloud::open_backup_package("another secret", None, &blob).is_err());
    // The other account-derived keys are other keys.
    assert!(cloud::open_backup(&cloud::file_wrap_key(s).unwrap(), &blob).is_err());
    assert!(cloud::open_backup(&cloud::master_wrap_key(s).unwrap(), &blob).is_err());
    for n in 0..blob.len() {
        assert!(cloud::open_backup(&key, &blob[..n]).is_err(), "cut at {n} opens");
    }
}

/// Legacy (eudi) packages open only where the caller vouches for the
/// provider's date, and new packages are never sealed under that key.
#[test]
fn attack_legacy_eudi_window() {
    let eudi = "ef".repeat(32);
    let legacy = cloud::legacy_eudi_backup_key(&eudi).unwrap();
    let old = cloud::seal_backup(&legacy, b"old package").unwrap();
    assert!(cloud::open_backup_package(SECRET, None, &old).is_err(), "legacy package opens without the window");
    assert_eq!(&**cloud::open_backup_package(SECRET, Some(&eudi), &old).unwrap(), b"old package");
    assert!(cloud::open_backup_package(SECRET, Some("another eudi"), &old).is_err());
    assert!(cloud::is_legacy_eudi_window(Some("2026-07-31T23:59:59.999Z")));
    for late in [Some("2026-08-01T00:00:00.000Z"), Some("2026-10-21T12:00:00Z"), Some("not a date"), Some("2026-07-01T00:00:00"), None] {
        assert!(!cloud::is_legacy_eudi_window(late), "{late:?} opens the window");
    }
}

fn file_material() -> (Value, Vec<u8>, [u8; 32], String) {
    let v = vectors();
    let blob = bytes(&v["file"]["blob"]);
    let master = key32(&v["account"]["masterKey"]);
    let s = v["account"]["accountSecret"].as_str().unwrap().to_string();
    (v, blob, master, s)
}

#[test]
fn attack_file_every_byte_and_cut() {
    let (v, blob, master, s) = file_material();
    let own = cloud::seal_file_with(&master, &s, b"own content", &key32(&v["file"]["fileKey"]), &[0x11; 12], &[0x22; 12], &[0x44; 12]).unwrap();
    for b in [&own, &blob] {
        assert!(cloud::open_file(&[&master], &s, None, b).is_ok(), "the untouched file must open");
        for i in 0..b.len() {
            assert!(cloud::open_file(&[&master], &s, None, &flipped(b, i)).is_err(), "byte {i} changed still opens");
        }
    }
    for n in 0..blob.len() {
        assert!(cloud::open_file(&[&master], &s, None, &blob[..n]).is_err(), "cut at {n} opens");
    }
    assert!(cloud::open_file(&[&[9u8; 32]], "another secret", Some("a third"), &blob).is_err(), "wrong keys open");
    assert!(cloud::open_file(&[], &s, None, &[]).is_err());
}

/// The head is the content's AAD: a head rebuilt around a VALID wrap of the
/// same file key (new iv3) must not open the content.
#[test]
fn attack_file_head_is_bound() {
    let (v, web, master, s) = file_material();
    let file_key = key32(&v["file"]["fileKey"]);
    // The web's blob and one the core sealed itself (so a sealer that drops
    // the AAD on both sides is caught too).
    let own = cloud::seal_file_with(&master, &s, b"own content", &file_key, &[0x11; 12], &[0x22; 12], &[0x44; 12]).unwrap();
    let iv3 = [0x33u8; 12];
    let wrap_a = crypto::aes_gcm_encrypt(&cloud::file_wrap_key(&s).unwrap(), &iv3, b"", &file_key).unwrap();
    for blob in [&own, &web] {
        assert!(cloud::open_file(&[], &s, None, blob).is_ok(), "the untouched file must open");
        let mut forged = blob.clone();
        forged[66..78].copy_from_slice(&iv3);
        forged[80..128].copy_from_slice(&wrap_a);
        assert!(cloud::open_file(&[&master], &s, None, &forged).is_err(), "a rebuilt head still opens the content");
        assert!(cloud::open_file(&[], &s, None, &forged).is_err());
    }
    let blob = web;
    // Relabelled as WCv1 (no AAD): refused as well.
    let mut v1 = blob.clone();
    v1[3] = b'1';
    assert!(cloud::open_file(&[&master], &s, None, &v1).is_err());
    // A length field that points past the end.
    let mut long = blob.clone();
    long[16] = 0xff;
    long[17] = 0xff;
    assert!(cloud::open_file(&[&master], &s, None, &long).is_err());
}

/// A wrap that holds a 16-byte key is refused — the app never wraps one, and
/// AES-128 must not open the content (WebCrypto itself would take it).
#[test]
fn attack_file_short_file_key() {
    let master = [5u8; 32];
    let short = [6u8; 16];
    let (iv1, iv3, iv2) = ([1u8; 12], [3u8; 12], [2u8; 12]);
    let wrap_d = crypto::aes_gcm_encrypt(&master, &iv1, b"", &short).unwrap();
    let wrap_a = crypto::aes_gcm_encrypt(&cloud::file_wrap_key(SECRET).unwrap(), &iv3, b"", &short).unwrap();
    let mut head = b"WCv2".to_vec();
    head.extend_from_slice(&iv1);
    head.extend_from_slice(&(wrap_d.len() as u16).to_be_bytes());
    head.extend_from_slice(&wrap_d);
    head.extend_from_slice(&iv3);
    head.extend_from_slice(&(wrap_a.len() as u16).to_be_bytes());
    head.extend_from_slice(&wrap_a);
    head.extend_from_slice(&iv2);
    let ct = crypto::aes_gcm_encrypt(&short, &iv2, &head, b"content").unwrap();
    let blob = [head, ct].concat();
    assert!(cloud::open_file(&[&master], SECRET, None, &blob).is_err(), "a 16-byte file key opens");
}

#[test]
fn attack_file_v1_is_read_only_by_its_device() {
    // A WCv1 file as the app wrote it before 2949.
    let master = [5u8; 32];
    let fk = [8u8; 32];
    let (iv1, iv2) = ([1u8; 12], [2u8; 12]);
    let wrap = crypto::aes_gcm_encrypt(&master, &iv1, b"", &fk).unwrap();
    let mut blob = b"WCv1".to_vec();
    blob.extend_from_slice(&iv1);
    blob.extend_from_slice(&(wrap.len() as u16).to_be_bytes());
    blob.extend_from_slice(&wrap);
    blob.extend_from_slice(&iv2);
    blob.extend_from_slice(&crypto::aes_gcm_encrypt(&fk, &iv2, b"", b"alt").unwrap());
    assert_eq!(&**cloud::open_file(&[&[0u8; 32], &master], SECRET, None, &blob).unwrap(), b"alt");
    assert!(cloud::open_file(&[&[0u8; 32]], SECRET, None, &blob).is_err());
    for i in 0..blob.len() {
        assert!(cloud::open_file(&[&master], SECRET, None, &flipped(&blob, i)).is_err(), "WCv1 byte {i} changed still opens");
    }
}

#[test]
fn attack_names() {
    let v = vectors();
    let master = key32(&v["account"]["masterKey"]);
    let stored = v["name"]["stored"].as_str().unwrap();
    let raw = crypto::b64_decode(&stored[8..]).unwrap();
    for i in 0..raw.len() {
        let bad = format!("{}{}", cloud::NAME_PREFIX, crypto::b64(&flipped(&raw, i)));
        assert!(cloud::open_name(&[&master], None, &bad).is_err(), "name byte {i} changed still opens");
    }
    assert!(cloud::open_name(&[&[1u8; 32]], None, stored).is_err(), "another master key opens");
    for n in 0..raw.len() {
        let cut = format!("{}{}", cloud::NAME_PREFIX, crypto::b64(&raw[..n]));
        assert!(cloud::open_name(&[&master], None, &cut).is_err(), "cut at {n} opens");
    }
    assert!(cloud::open_name(&[&master], None, "enc:wn1:").is_err());
    assert!(cloud::open_name(&[&master], None, "enc:wn1:%%%").is_err());
    // An address sealed like a name is no name: the prefix does not match,
    // it stays the (sealed) text it is.
    let url = stored.replacen(cloud::NAME_PREFIX, cloud::URL_PREFIX, 1);
    assert_eq!(cloud::open_name(&[&master], None, &url).unwrap(), url);
    assert_eq!(cloud::open_url(&[&master], &url).unwrap(), v["name"]["plaintext"].as_str().unwrap());
    // enc:bk1: needs the eudi hash it was sealed under.
    let bk = cloud::seal_text_with(&cloud::legacy_eudi_backup_key("eudi-a").unwrap(), cloud::BACKUP_NAME_PREFIX, "alt", &[4u8; 12]).unwrap();
    assert_eq!(cloud::open_name(&[], Some("eudi-a"), &bk).unwrap(), "alt");
    assert!(cloud::open_name(&[&master], Some("eudi-b"), &bk).is_err());
    assert!(cloud::open_name(&[&master], None, &bk).is_err());
}

#[test]
fn attack_master_copy() {
    let v = vectors();
    let s = v["account"]["accountSecret"].as_str().unwrap();
    let copy = bytes(&v["masterCopy"]["copy"]);
    for i in 0..copy.len() {
        assert!(cloud::unlock_master_copy(s, None, &flipped(&copy, i)).is_err(), "copy byte {i} changed still unlocks");
    }
    for n in 0..copy.len() {
        assert!(cloud::unlock_master_copy(s, None, &copy[..n]).is_err(), "cut at {n} unlocks");
    }
    assert!(cloud::unlock_master_copy("another secret", Some("a third"), &copy).is_err());
    let prev = cloud::unlock_master_copy("rotated", Some(s), &copy).unwrap();
    assert!(prev.with_previous, "a copy opened by the previous secret must be locked again");
    // Under the wrap key, but not 32 bytes: not a master key.
    let iv = [7u8; 12];
    let long = crypto::aes_gcm_encrypt(&cloud::master_wrap_key(SECRET).unwrap(), &iv, b"", &[1u8; 33]).unwrap();
    assert!(cloud::unlock_master_copy(SECRET, None, &[&iv[..], &long].concat()).is_err(), "a 33-byte copy unlocks");
    // A fresh master key locks and unlocks, and two locks differ.
    let mk = cloud::new_master_key().unwrap();
    let a = cloud::lock_master_copy(SECRET, &mk).unwrap();
    assert_ne!(a, cloud::lock_master_copy(SECRET, &mk).unwrap());
    assert_eq!(&cloud::unlock_master_copy(SECRET, None, &a).unwrap().master[..], &mk[..]);
}

fn item(updated_at: &str) -> ItemMeta {
    ItemMeta { item_id: "video-1".into(), updated_at: updated_at.into(), device_id: "AL-DEV-1".into() }
}

const MK: &str = "Aregoland-Dateien/Fotos/media/file/dmlkZW8tMQ.1792584000000.QUwtREVWLTE.bcv1";
const AT: &str = "2026-10-21T12:00:00.000Z";

/// A core-sealed item of 3 parts (100, 100, 50 bytes).
fn chunked() -> (Vec<u8>, Vec<u8>, Vec<Vec<u8>>, Vec<u8>) {
    let key = cloud::backup_key(SECRET).unwrap().to_vec();
    let plain: Vec<u8> = (0..250u32).map(|i| (i * 7) as u8).collect();
    let sealer = ChunkSealer::with_chunk_size(&key, MK, item(AT), 250, 100).unwrap();
    let parts = (0..3u64)
        .map(|i| {
            let r = sealer.range(i);
            sealer.seal_part(i, &plain[r.start as usize..r.end as usize]).unwrap().1
        })
        .collect();
    (key, sealer.seal_manifest().unwrap(), parts, plain)
}

fn read_all(key: &[u8], mk: &str, manifest: &[u8], expected: &ItemMeta, parts: &[Vec<u8>]) -> Result<Vec<u8>, ChunkError> {
    let mut o = ChunkOpener::open(key, mk, manifest, expected)?;
    let mut out = Vec::new();
    for p in parts {
        out.extend_from_slice(&o.open_next(p)?);
    }
    o.finish()?;
    Ok(out)
}

#[test]
fn attack_chunks_order_and_origin() {
    let (key, manifest, parts, plain) = chunked();
    assert_eq!(read_all(&key, MK, &manifest, &item(AT), &parts).unwrap(), plain);
    // Same time, another spelling: the path holds milliseconds only.
    assert!(read_all(&key, MK, &manifest, &item("2026-10-21T14:00:00+02:00"), &parts).is_ok());

    let swapped = vec![parts[1].clone(), parts[0].clone(), parts[2].clone()];
    assert!(read_all(&key, MK, &manifest, &item(AT), &swapped).is_err(), "swapped parts open");
    assert!(read_all(&key, MK, &manifest, &item(AT), &parts[..2]).is_err(), "a dropped last part passes");
    let mut extra = parts.clone();
    extra.push(parts[2].clone());
    assert!(read_all(&key, MK, &manifest, &item(AT), &extra).is_err(), "an extra part passes");

    // A part of another item (another path → another object id).
    let other_mk = MK.replace("1792584000000", "1792584000001");
    let other = ChunkSealer::with_chunk_size(&key, &other_mk, item("2026-10-21T12:00:00.001Z"), 250, 100).unwrap();
    let foreign = other.seal_part(1, &plain[100..200]).unwrap().1;
    let mixed = vec![parts[0].clone(), foreign, parts[2].clone()];
    assert!(read_all(&key, MK, &manifest, &item(AT), &mixed).is_err(), "a foreign part opens");

    // The manifest moved under another item's path, or claimed for another version.
    assert!(ChunkOpener::open(&key, &other_mk, &manifest, &item("2026-10-21T12:00:00.001Z")).is_err(), "manifest under a later time opens");
    let mut other_item = item(AT);
    other_item.item_id = "video-2".into();
    assert!(ChunkOpener::open(&key, MK, &manifest, &other_item).is_err());
    let mut other_device = item(AT);
    other_device.device_id = "AL-DEV-2".into();
    assert!(ChunkOpener::open(&key, MK, &manifest, &other_device).is_err());
    // Every byte of the manifest and of each part.
    for i in 0..manifest.len() {
        assert!(ChunkOpener::open(&key, MK, &flipped(&manifest, i), &item(AT)).is_err(), "manifest byte {i} changed still opens");
    }
    for (n, p) in parts.iter().enumerate() {
        for i in 0..p.len() {
            let mut bad = parts.clone();
            bad[n] = flipped(p, i);
            assert!(read_all(&key, MK, &manifest, &item(AT), &bad).is_err(), "part {n} byte {i} changed still opens");
        }
    }
    let wrong = cloud::backup_key("another secret").unwrap();
    assert!(ChunkOpener::open(&wrong, MK, &manifest, &item(AT)).is_err());
}

/// Manifests that are sealed right but say something the reader refuses.
#[test]
fn attack_chunk_manifest_contents() {
    let key = cloud::backup_key(SECRET).unwrap();
    let m = |json: &str| cloud::seal_backup(&key, json.as_bytes()).unwrap();
    let ok = r#"{"v":1,"itemId":"video-1","updatedAt":"2026-10-21T12:00:00.000Z","deviceId":"AL-DEV-1","size":250,"chunkSize":100,"parts":3}"#;
    assert!(ChunkOpener::open(&key, MK, &m(ok), &item(AT)).is_ok());
    for bad in [
        ok.replace(r#""v":1"#, r#""v":2"#),
        ok.replace(r#""v":1"#, r#""v":"1""#),
        ok.replace(r#""parts":3"#, r#""parts":0"#),
        ok.replace(r#""parts":3"#, r#""parts":1.5"#),
        ok.replace(r#""size":250"#, r#""size":-1"#),
        ok.replace(r#""size":250"#, r#""size":"250""#),
        ok.replace("12:00:00.000Z", "12:00:00.001Z"),
        ok.replace("12:00:00.000Z", "12:00:00"),
        ok.replace(r#""deviceId":"AL-DEV-1","#, ""),
        "null".to_string(),
        "[]".to_string(),
        "{".to_string(),
        String::new(),
    ] {
        assert!(ChunkOpener::open(&key, MK, &m(&bad), &item(AT)).is_err(), "manifest accepted: {bad}");
    }
    // A manifest that claims more bytes than its parts carry.
    let (_, _, parts, _) = chunked();
    let bigger = ok.replace(r#""size":250"#, r#""size":251"#);
    assert!(read_all(&key, MK, &m(&bigger), &item(AT), &parts).is_err(), "size mismatch passes");
    let fewer = ok.replace(r#""parts":3"#, r#""parts":2"#);
    assert!(read_all(&key, MK, &m(&fewer), &item(AT), &parts[..2]).is_err(), "parts sealed as 1..3 of 3 open as 2");
}

#[test]
fn attack_chunk_sealer_refuses_misplaced_payloads() {
    let key = cloud::backup_key(SECRET).unwrap();
    let s = ChunkSealer::with_chunk_size(&key, MK, item(AT), 250, 100).unwrap();
    assert!(s.seal_part(0, &[0u8; 99]).is_err());
    assert!(s.seal_part(2, &[0u8; 100]).is_err());
    assert!(s.seal_part(3, &[]).is_err());
    assert!(ChunkSealer::with_chunk_size(&key, MK, item(AT), 250, 0).is_err());
    assert!(ChunkSealer::new(&key, "no-folder.bcv1", item(AT), 1).is_err());
    assert!(ChunkSealer::new(&key, "A/b.bbv1", item(AT), 1).is_err());
    // An empty item is one empty part.
    let e = ChunkSealer::new(&key, MK, item(AT), 0).unwrap();
    assert_eq!(e.manifest().parts, 1);
    let (_, p) = e.seal_part(0, &[]).unwrap();
    let mut o = ChunkOpener::open(&key, MK, &e.seal_manifest().unwrap(), &item(AT)).unwrap();
    assert!(o.open_next(&p).unwrap().is_empty());
    o.finish().unwrap();
}

/// Random garbage and random changes into every reader: an error each time,
/// never a panic.
#[test]
fn attack_fuzz_garbage() {
    let v = vectors();
    let s = v["account"]["accountSecret"].as_str().unwrap();
    let master = key32(&v["account"]["masterKey"]);
    let key = cloud::backup_key(s).unwrap();
    let seeds = [bytes(&v["backup"]["blob"]), bytes(&v["file"]["blob"]), bytes(&v["masterCopy"]["copy"]), bytes(&v["chunks"]["manifest"])];
    let mk = v["chunks"]["manifestKey"].as_str().unwrap();
    let expected = ItemMeta { item_id: "foto-0001".into(), updated_at: "2026-10-21T12:00:00.000Z".into(), device_id: "AL-CLOUD-DEVICE-0001".into() };
    let mut r = Lcg(0x3642_c10d);
    for round in 0..3000 {
        let blob = if round % 2 == 0 {
            let n = (r.next() as usize) * 2 % 300;
            let mut b = r.bytes(n);
            // Give half of it a real magic, so the parsers go further in.
            if n >= 4 && round % 4 == 0 {
                b[..4].copy_from_slice([b"BKv1", b"WCv2", b"WCv1", b"ABP1"][(round / 4) % 4]);
            }
            b
        } else {
            let mut b = seeds[round % seeds.len()].clone();
            for _ in 0..=(r.next() % 4) {
                let i = r.next() as usize * b.len() / 256;
                b[i] ^= r.next() | 1;
            }
            if r.next().is_multiple_of(3) {
                b.truncate(r.next() as usize * b.len() / 256);
            }
            b
        };
        assert!(cloud::open_backup(&key, &blob).is_err());
        assert!(cloud::open_backup_package(s, Some("ef"), &blob).is_err());
        assert!(cloud::open_file(&[&master], s, Some("prev"), &blob).is_err());
        assert!(cloud::unlock_master_copy(s, Some("prev"), &blob).is_err());
        assert!(ChunkOpener::open(&key, mk, &blob, &expected).is_err());
        let _ = cloud::decode_part(&[0u8; 16], 0, 1, &blob);
        let _ = cloud::ChunkManifest::parse(&blob, &expected);
        let text = format!("enc:wn1:{}", crypto::b64(&blob));
        assert!(cloud::open_name(&[&master], Some("ef"), &text).is_err());
        let _ = cloud::parse_iso_ms(&String::from_utf8_lossy(&blob));
    }
}

