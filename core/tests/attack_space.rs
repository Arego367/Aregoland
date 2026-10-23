//! ATTACK: THE HOUSE CLOUD'S FOLDER-KEY FORMATS (3642k, `formats/space.rs`).
//! The server stores every wrapped key, body and name and can hand back any
//! of them changed, cut, relabelled or moved to another record.
//!
//! 1. Wrapped key: every changed byte, another device id, another key, every
//!    cut, a payload of the wrong length — nothing unwraps.
//! 2. `SFv1`: every changed byte, another key, missing / other AAD, a cut, a
//!    relabelled magic — nothing opens.
//! 3. `SFv2` / `enc:fn2:`: moved to another house, folder, record or kind, or
//!    relabelled to the unbound form — nothing opens.
//! 4. `enc:fn1:`: every changed byte of the sealed part, another key.
//! 5. Garbage of every length into every reader: an error, never a panic.
//!
//! Runs as: cargo test --test attack_space   (in core/)

use aregoland_core::crypto::{b64, b64_decode, P256Secret};
use aregoland_core::formats::cross_owner;
use aregoland_core::formats::space::{self, Binding, FolderKey, Kind};

const SPACE: &str = "space-1";
const ID: &str = "AL-MEMBER-0001";

fn bind() -> Binding<'static> {
    Binding { kind: Kind::File, folder_id: "folder-1", record_id: "file-1" }
}

fn plain() -> Vec<u8> {
    (0..100u8).collect()
}

#[test]
fn wrapped_key_binds_device_key_and_every_byte() {
    let me = P256Secret::generate().unwrap();
    let fk = FolderKey::generate().unwrap();
    let wrapped = space::wrap(&fk, ID, &me.public()).unwrap();
    let back = space::unwrap(&wrapped, &me, ID).unwrap();
    assert_eq!((back.key_id.as_str(), &back.key[..]), (fk.key_id.as_str(), &fk.key[..]));
    assert!(space::unwrap(&wrapped, &me, "AL-MEMBER-0002").is_err(), "another device id unwraps");
    assert!(space::unwrap(&wrapped, &P256Secret::generate().unwrap(), ID).is_err(), "another key unwraps");
    let blob = b64_decode(&wrapped).unwrap();
    for i in 0..blob.len() {
        let mut b = blob.clone();
        b[i] ^= 0x01;
        assert!(space::unwrap(&b64(&b), &me, ID).is_err(), "byte {i} changed still unwraps");
    }
    for n in 0..blob.len() {
        assert!(space::unwrap(&b64(&blob[..n]), &me, ID).is_err(), "cut at {n} unwraps");
    }
    assert!(space::unwrap("", &me, ID).is_err());
    assert!(space::unwrap("not base64!", &me, ID).is_err());
}

#[test]
fn wrapped_payload_must_be_exactly_id_and_key() {
    let me = P256Secret::generate().unwrap();
    let good = { let mut p = vec![3u8]; p.extend_from_slice(b"fk-"); p.extend_from_slice(&[7u8; 32]); p };
    assert!(space::unwrap(&b64(&cross_owner::seal(ID, &me.public(), &good).unwrap()), &me, ID).is_ok());
    let mut longer = good.clone();
    longer.push(0);
    let shorter = &good[..good.len() - 1];
    let lying = { let mut p = good.clone(); p[0] = 4; p };
    for bad in [&[][..], &[0u8][..], &longer[..], shorter, &lying[..], &[255u8; 40][..]] {
        let w = b64(&cross_owner::seal(ID, &me.public(), bad).unwrap());
        assert!(space::unwrap(&w, &me, ID).is_err(), "payload of {} bytes unwraps", bad.len());
    }
}

#[test]
fn sfv1_every_byte_key_and_aad() {
    let fk = FolderKey::generate().unwrap();
    let other = FolderKey::generate().unwrap();
    for aad in [&b""[..], b"piece|3|7"] {
        let blob = space::seal_file_v1(&fk, &plain(), aad).unwrap();
        assert_eq!(&**space::open_file_v1(&fk, &blob, aad).unwrap(), &plain()[..]);
        assert!(space::open_file_v1(&other, &blob, aad).is_err(), "another key opens");
        let wrong: &[u8] = if aad.is_empty() { b"x" } else { b"" };
        assert!(space::open_file_v1(&fk, &blob, wrong).is_err(), "other AAD opens");
        assert!(space::open_file_v1(&fk, &blob, b"piece|3|8").is_err());
        for i in 0..blob.len() {
            let mut b = blob.clone();
            b[i] ^= 0x80;
            assert!(space::open_file_v1(&fk, &b, aad).is_err(), "byte {i} changed still opens");
        }
        for n in 0..blob.len() {
            assert!(space::open_file_v1(&fk, &blob[..n], aad).is_err(), "cut at {n} opens");
        }
    }
    let blob = space::seal_file_v1(&fk, b"", b"").unwrap();
    assert_eq!(blob.len(), space::FILE_HEADER_LEN + 16);
    assert!(space::open_file_v1(&fk, &blob, b"").unwrap().is_empty());
}

#[test]
fn sfv2_opens_only_at_its_place() {
    let fk = FolderKey::generate().unwrap();
    let blob = space::seal_file_v2(&fk, SPACE, &bind(), &plain()).unwrap();
    assert_eq!(&**space::open_file_body(&fk, SPACE, &bind(), &blob).unwrap(), &plain()[..]);
    let b = bind();
    for (space_id, moved) in [
        ("space-2", b),
        (SPACE, Binding { folder_id: "folder-2", ..b }),
        (SPACE, Binding { record_id: "file-2", ..b }),
        (SPACE, Binding { kind: Kind::FileName, ..b }),
        (SPACE, Binding { folder_id: "", ..b }),
    ] {
        assert!(space::open_file_body(&fk, space_id, &moved, &blob).is_err(), "opens at {space_id} {moved:?}");
    }
    // Relabelled to the unbound form: opened without AAD, it must not open.
    let mut relabelled = blob.clone();
    relabelled[..4].copy_from_slice(space::FILE_MAGIC_V1);
    assert!(space::open_file_body(&fk, SPACE, &bind(), &relabelled).is_err(), "SFv2 relabelled SFv1 opens");
    assert!(space::open_file_v1(&fk, &relabelled, b"").is_err());
    for i in 0..blob.len() {
        let mut t = blob.clone();
        t[i] ^= 0x01;
        assert!(space::open_file_body(&fk, SPACE, &bind(), &t).is_err(), "byte {i} changed still opens");
    }
    for n in 0..blob.len() {
        assert!(space::open_file_body(&fk, SPACE, &bind(), &blob[..n]).is_err(), "cut at {n} opens");
    }
    assert!(space::open_file_body(&FolderKey::generate().unwrap(), SPACE, &bind(), &blob).is_err());
}

fn flip_name(stored: &str, i: usize) -> String {
    let sep = stored.rfind(':').unwrap();
    let mut body = b64_decode(&stored[sep + 1..]).unwrap();
    body[i] ^= 0x01;
    format!("{}{}", &stored[..=sep], b64(&body))
}

#[test]
fn names_fn1_and_fn2() {
    let fk = FolderKey::generate().unwrap();
    let name = "Fotos Sommerfest ä";
    let fn1 = space::seal_name_fn1(&fk, name).unwrap();
    let nb = Binding { kind: Kind::FileName, folder_id: "folder-1", record_id: "file-1" };
    let fn2 = space::seal_name_fn2(&fk, SPACE, &nb, name).unwrap();
    assert_eq!(space::open_name_fn1(&fk, &fn1).unwrap(), name);
    assert_eq!(space::open_name_fn2(&fk, SPACE, &nb, &fn2).unwrap(), name);
    let body_len = b64_decode(&fn1[fn1.rfind(':').unwrap() + 1..]).unwrap().len();
    for i in 0..body_len {
        assert!(space::open_name_fn1(&fk, &flip_name(&fn1, i)).is_err(), "fn1 byte {i} changed still opens");
        assert!(space::open_name_fn2(&fk, SPACE, &nb, &flip_name(&fn2, i)).is_err(), "fn2 byte {i} changed still opens");
    }
    let other = FolderKey::generate().unwrap();
    assert!(space::open_name_fn1(&other, &fn1).is_err());
    assert!(space::open_name_fn2(&other, SPACE, &nb, &fn2).is_err());
    for (sp, moved) in [
        ("space-2", nb),
        (SPACE, Binding { record_id: "file-2", ..nb }),
        (SPACE, Binding { folder_id: "folder-2", ..nb }),
        (SPACE, Binding { kind: Kind::FolderName, ..nb }),
    ] {
        assert!(space::open_name_fn2(&fk, sp, &moved, &fn2).is_err(), "fn2 opens at {sp} {moved:?}");
    }
    // Relabelled between the forms: fn2 read as fn1 (no AAD) and fn1 as fn2.
    assert!(space::open_name_fn1(&fk, &fn2.replacen("enc:fn2:", "enc:fn1:", 1)).is_err());
    assert!(space::open_name_fn2(&fk, SPACE, &nb, &fn1.replacen("enc:fn1:", "enc:fn2:", 1)).is_err());
    // Malformed: no key id, no separator, empty, cut body.
    let body = &fn1[fn1.rfind(':').unwrap() + 1..];
    for bad in ["", "enc:fn1:", "enc:fn1::", &format!("enc:fn1::{body}"), &format!("enc:fn1:{body}"), &fn1[..fn1.len() - 4]] {
        assert!(space::open_name_fn1(&fk, bad).is_err(), "{bad:?} opens");
    }
    assert_eq!(space::name_key_id("enc:fn1::abc"), None);
    assert_eq!(space::name_key_id("enc:sn1:3:abc"), None);
    // A key id with ':' would cut itself short in the name: refused.
    let colon = FolderKey::from_parts("fk-a:b", &[1u8; 32]).unwrap();
    assert!(space::seal_name_fn1(&colon, "x").is_err());
    assert!(space::seal_name_fn2(&colon, SPACE, &nb, "x").is_err());
}

#[test]
fn garbage_never_opens_and_never_panics() {
    let me = P256Secret::generate().unwrap();
    let fk = FolderKey::generate().unwrap();
    for round in 0..400usize {
        let len = round % 140;
        let mut g = vec![0u8; len];
        aregoland_core::crypto::fill_random(&mut g).unwrap();
        if round % 3 == 0 && len >= 4 {
            g[..4].copy_from_slice(if round % 2 == 0 { space::FILE_MAGIC_V1 } else { space::FILE_MAGIC_V2 });
        }
        if round % 5 == 0 && len >= 4 {
            g[..4].copy_from_slice(cross_owner::MAGIC);
        }
        assert!(space::open_file_v1(&fk, &g, b"").is_err());
        assert!(space::open_file_body(&fk, SPACE, &bind(), &g).is_err());
        assert!(space::unwrap(&b64(&g), &me, ID).is_err());
        let text = format!("enc:fn{}:fk-{}:{}", 1 + round % 2, round, b64(&g));
        assert!(space::open_name_fn1(&fk, &text).is_err());
        assert!(space::open_name_fn2(&fk, SPACE, &bind(), &text).is_err());
        let lossy = String::from_utf8_lossy(&g).into_owned();
        assert!(space::open_name_fn1(&fk, &lossy).is_err());
        let _ = space::name_key_id(&lossy);
    }
}

/// 3642af attack: the storage provider swaps bodies. Two records under one
/// folder key: an old unbound SFv1 body moved onto the other record, and an
/// older version of the same record served as its current body. Under the
/// signed content hash neither opens; the record's own body does.
#[test]
fn content_hash_refuses_a_moved_body_and_an_old_version() {
    let fk = FolderKey::generate().unwrap();
    let a_plain = plain();
    let b_plain: Vec<u8> = (100..200u8).collect();
    let a_old = space::seal_file_v1(&fk, &a_plain, b"").unwrap();
    let b_old = space::seal_file_v1(&fk, &b_plain, b"").unwrap();
    let a_hash = space::content_hash(&a_plain);
    let b = Binding { kind: Kind::File, folder_id: "folder-1", record_id: "file-2" };
    // B's record names B's content: A's body moved there must not open.
    assert!(space::open_file_checked(&fk, SPACE, &b, &a_old, Some(&space::content_hash(&b_plain))).is_err(), "a moved SFv1 body opens under the other record");
    assert_eq!(&*space::open_file_checked(&fk, SPACE, &b, &b_old, Some(&space::content_hash(&b_plain))).unwrap(), &b_plain[..]);
    // A new version of A (bound SFv2): the old SFv1 body served as current is refused.
    let a_new_plain: Vec<u8> = (0..120u8).rev().collect();
    let a_new = space::seal_file_v2(&fk, SPACE, &bind(), &a_new_plain).unwrap();
    let a_new_hash = space::content_hash(&a_new_plain);
    assert!(space::open_file_checked(&fk, SPACE, &bind(), &a_old, Some(&a_new_hash)).is_err(), "an old version opens as the current body");
    assert_eq!(&*space::open_file_checked(&fk, SPACE, &bind(), &a_new, Some(&a_new_hash)).unwrap(), &a_new_plain[..]);
    assert_eq!(&*space::open_file_checked(&fk, SPACE, &bind(), &a_old, Some(&a_hash)).unwrap(), &a_plain[..]);
    // A hash in another spelling is not this hash.
    assert!(space::open_file_checked(&fk, SPACE, &bind(), &a_old, Some(&a_hash.to_uppercase())).is_err());
    assert!(space::open_file_checked(&fk, SPACE, &bind(), &a_old, Some("")).is_err());
}
