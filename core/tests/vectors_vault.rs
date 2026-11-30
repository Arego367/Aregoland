//! The vault's formats against the web app's vectors (vault.json, 3642k): the
//! core opens what the web wrote, and writes the same bytes from the same
//! keys and nonces.

use aregoland_core::crypto::{self, b64_decode, hex, hex_decode};
use aregoland_core::formats::vault::{self, LocalStore, Subkey, VaultFrame, VaultHeader};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/vault.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn h(v: &Value) -> Vec<u8> {
    hex_decode(v.as_str().unwrap()).unwrap()
}

fn utf16(v: &Value) -> Vec<u16> {
    h(v).chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

#[test]
fn primitives_give_the_web_bytes() {
    let p = &vectors()["primitives"];
    for v in p["sha256"].as_array().unwrap() {
        assert_eq!(hex(&crypto::sha256(&[&h(&v["input"])])), s(&v["digest"]));
    }
    for v in p["hmacSha256"].as_array().unwrap() {
        assert_eq!(hex(&crypto::hmac_sha256(&h(&v["key"]), &[&h(&v["message"])])), s(&v["mac"]));
    }
    for v in p["hkdfSha256"].as_array().unwrap() {
        let okm = crypto::hkdf_sha256(&h(&v["ikm"]), &h(&v["salt"]), &h(&v["info"]), v["length"].as_u64().unwrap() as usize).unwrap();
        assert_eq!(hex(&okm), s(&v["okm"]));
    }
    let chacha = p["chacha20Poly1305"].as_array().unwrap();
    assert_eq!(chacha.len(), 3);
    for v in chacha {
        let (key, nonce, aad) = (h(&v["key"]), h(&v["nonce"]), h(&v["aad"]));
        assert_eq!(hex(&crypto::chacha20poly1305_seal(&key, &nonce, &aad, &h(&v["plaintext"])).unwrap()), s(&v["sealed"]));
        assert_eq!(hex(&crypto::chacha20poly1305_open(&key, &nonce, &aad, &h(&v["sealed"])).unwrap()), s(&v["plaintext"]));
    }
}

#[test]
fn dense_both_ways() {
    let d = vectors()["dense"].as_array().unwrap().clone();
    assert_eq!(d.len(), 7);
    for v in &d {
        let bytes = h(&v["bytes"]);
        if v["denseUtf16le"].is_null() {
            // The web never stores an empty value in dense form; the core still round-trips it.
            assert!(bytes.is_empty());
            assert_eq!(vault::bytes_to_dense(&bytes), vec![0x0800]);
            assert_eq!(vault::dense_to_bytes(&[0x0800]).unwrap(), bytes);
            continue;
        }
        let text = utf16(&v["denseUtf16le"]);
        assert_eq!(vault::bytes_to_dense(&bytes), text, "{} bytes", bytes.len());
        assert_eq!(vault::dense_to_bytes(&text).unwrap(), bytes);
        assert_eq!(vault::dense_length(bytes.len()), text.len());
    }
}

#[test]
fn header_subkeys_mac_and_text() {
    let v = &vectors()["header"];
    let dek: [u8; 32] = h(&v["dek"]).try_into().unwrap();
    for k in Subkey::ALL {
        assert_eq!(hex(&vault::subkey(&dek, k)), s(&v["subkeys"][k.label()]), "{}", k.label());
    }
    let text = s(&v["headerJson"]);
    let parsed = VaultHeader::parse(text).unwrap();
    assert!(parsed.mac_valid(&dek));
    assert_eq!(parsed.to_text(), text);
    assert_eq!(parsed.idb_names().unwrap(), ["aregoland-a", "aregoland-b"]);
    assert_eq!(*parsed.open_none_slot().unwrap(), dek);
    let made = VaultHeader::create_with(&dek, "00112233445566778899aabbccddeeff", 1792584000000.0, true, &["aregoland-b", "aregoland-a"]).unwrap();
    assert_eq!(made.to_text(), text);
}

#[test]
fn opens_and_reproduces_the_web_store() {
    let v = &vectors()["localStore"];
    let text = s(&v["headerJson"]);
    let header = VaultHeader::parse(text).unwrap();
    let dek = header.open_none_slot().unwrap();
    assert_eq!(&dek[..], &b64_decode(s(&v["dek"])).unwrap()[..]);
    assert!(header.mac_valid(&dek[..]));
    assert_eq!(header.to_text(), text);
    // The web made it with `migrated.local` false and re-signed it after the
    // (empty) plaintext migration: the same two steps give the same text.
    let mut again = VaultHeader::create_with(&dek, header.id(), header.created(), false, &[]).unwrap();
    assert_ne!(again.to_text(), text);
    again.mark_local_migrated(&dek[..]).unwrap();
    assert_eq!(again.to_text(), text);

    let store = LocalStore::new(&dek[..]);
    let entries = v["entries"].as_array().unwrap();
    let values = v["values"].as_array().unwrap();
    let raw: Vec<(Vec<u16>, Vec<u16>)> = entries.iter().map(|e| (utf16(&e["storedKeyUtf16le"]), utf16(&e["storedValueUtf16le"]))).collect();
    for (e, (_, stored_value)) in entries.iter().zip(&raw) {
        assert_eq!(hex(&vault::dense_to_bytes(stored_value).unwrap()), s(&e["storedValueBytes"]));
    }
    let lookup = |k: &[u16]| raw.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
    let heads: Vec<&(Vec<u16>, Vec<u16>)> = raw.iter().filter(|(n, _)| !vault::is_part_name(n)).collect();
    assert_eq!(heads.len(), values.len());
    let mut parted = 0;
    for (stored_name, stored_value) in heads {
        let (name, value) = store.open_raw(stored_name, stored_value, lookup).unwrap();
        let want = values.iter().find(|x| utf16(&x["nameUtf16le"]) == name).expect("an entry for a written name");
        assert_eq!(value, utf16(&want["valueUtf16le"]));
        assert_eq!(&store.stored_name(&name), stored_name);
        // The same nonce (and tag) give the same raw pairs, in the web's write order.
        let (nonce, tag, mine): ([u8; 12], [u8; 4], Vec<(Vec<u16>, Vec<u16>)>) = match vault::PartsHead::parse(stored_value) {
            None => {
                assert!(stored_value.len() <= vault::MAX_RAW_CHARS);
                (vault::dense_to_bytes(stored_value).unwrap()[2..14].try_into().unwrap(), [0; 4], vec![(stored_name.clone(), stored_value.clone())])
            }
            Some(head) => {
                parted += 1;
                assert!(head.count > 1);
                let mut pairs: Vec<(Vec<u16>, Vec<u16>)> = (0..head.count).map(|n| { let k = head.part_name(stored_name, n); let v = lookup(&k).unwrap(); (k, v) }).collect();
                let first = vault::dense_to_bytes(&pairs[0].1).unwrap();
                pairs.push((stored_name.clone(), stored_value.clone()));
                (first[2..14].try_into().unwrap(), head.tag, pairs)
            }
        };
        let again = store.seal_raw_with(&name, &value, &nonce, &tag).unwrap();
        assert!(again.iter().all(|(_, v)| v.len() <= vault::MAX_RAW_CHARS));
        assert_eq!(again, mine);
        // One piece is still read (what the web wrote before 5393).
        let (n1, v1) = store.seal_with(&name, &value, &nonce).unwrap();
        assert_eq!(store.open_raw(&n1, &v1, |_| None).unwrap(), (name, value));
    }
    assert_eq!(parted, 1, "the long value lies in parts");
    // Every part belongs to a head.
    assert_eq!(raw.iter().filter(|(n, _)| vault::is_part_name(n)).count(), 3);
    // The lone-surrogate value went with the UTF-16 flag.
    assert!(entries.iter().any(|e| { let b = h(&e["storedValueBytes"]); b[0] == 1 && b[1] == 1 }));
}

#[test]
fn feed_key_channel_and_snapshot() {
    let f = &vectors()["feed"];
    assert_eq!(vault::channel_id(s(&f["eudiHash"])), s(&f["channelId"]));
    let key = vault::vault_key(s(&f["accountSecret"]));
    assert_eq!(hex(&key[..]), s(&f["vaultKey"]));
    assert_eq!(&vault::key_from_text(&vault::key_to_text(&key)).unwrap()[..], &key[..]);
    let (iv, ct) = (s(&f["frame"]["iv"]), s(&f["frame"]["ct"]));
    assert_eq!(vault::open_snapshot(&key, iv, ct).unwrap(), s(&f["snapshotJson"]));
    let iv_bytes: [u8; 12] = b64_decode(iv).unwrap().try_into().unwrap();
    let frame = vault::seal_snapshot_with(&key, s(&f["snapshotJson"]), &iv_bytes).unwrap();
    assert_eq!(frame, VaultFrame::Snap { iv: iv.into(), ct: ct.into() });
    // Key order is free on the way in (serde_json writes these sorted).
    let wire = serde_json::to_string(&serde_json::json!({ "v": 1, "t": "snap", "iv": iv, "ct": ct })).unwrap();
    assert_eq!(VaultFrame::parse(&wire).unwrap(), frame);
    assert_eq!(VaultFrame::parse(&frame.to_text()).unwrap(), frame);
    assert_eq!(VaultFrame::Want.to_text(), r#"{"v":1,"t":"want"}"#);
    assert!(VaultFrame::accept_from_vault_device(r#"{"t":"want","v":1}"#));
    assert!(!VaultFrame::accept_from_vault_device(&frame.to_text()));
}

/// The header MAC covers `JSON.stringify` output: numbers and member order as
/// node 22 writes them (taken from `JSON.stringify` there, 3642k).
#[test]
fn json_text_is_what_javascript_writes() {
    use vault::js;
    let numbers = [
        (1.0, "1"), (0.0, "0"), (-0.0, "0"), (1792584000000.0, "1792584000000"), (0.1, "0.1"), (1e21, "1e+21"),
        (1e-7, "1e-7"), (123456789012345680000.0, "123456789012345680000"), (1.5e-6, "0.0000015"), (-2.5, "-2.5"),
        (5e-324, "5e-324"), (f64::MAX, "1.7976931348623157e+308"), (0.000001, "0.000001"), (100.0, "100"),
        (1e20, "100000000000000000000"), (123e-20, "1.23e-18"), (f64::INFINITY, "null"),
    ];
    for (n, want) in numbers {
        assert_eq!(js::number(n), want, "{n:e}");
    }
    let o = js::parse("{\"b\":1,\"2\":2,\"a\":3,\"1\":4,\"01\":5,\"4294967295\":6,\"4294967294\":7,\"s\":\"\\u0001\\\"\\\\\\n\u{2028}\\/é\",\"b\":8}").unwrap();
    assert_eq!(js::stringify(&o), "{\"1\":4,\"2\":2,\"4294967294\":7,\"b\":8,\"a\":3,\"01\":5,\"4294967295\":6,\"s\":\"\\u0001\\\"\\\\\\n\u{2028}/é\"}");
    assert_eq!(js::parse("1e400"), Some(js::Json::Num(f64::INFINITY)));
}
