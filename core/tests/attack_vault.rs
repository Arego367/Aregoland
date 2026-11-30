//! Attacks on the vault's formats (3642k): every changed byte, the wrong key,
//! an entry moved under another name, a header changed from outside, cut and
//! garbage input — nothing may open, and nothing may panic.

use aregoland_core::crypto::{self, P256Secret};
use aregoland_core::formats::vault::{self, js, js_string, LocalStore, Subkey, VaultError, VaultFrame, VaultHeader};

const DEK: [u8; 32] = [7u8; 32];

/// Deterministic garbage without a crate: SHA-256 in counter mode.
fn garbage(seed: u32, len: usize) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0u32;
    while out.len() < len {
        out.extend_from_slice(&crypto::sha256(&[&seed.to_le_bytes(), &i.to_le_bytes()]));
        i += 1;
    }
    out.truncate(len);
    out
}

fn entry(store: &LocalStore, name: &str, value: &str) -> (Vec<u16>, Vec<u16>) {
    store.seal_with(&js_string(name), &js_string(value), &[3u8; 12]).unwrap()
}

#[test]
fn attack_entry_every_byte_and_unit() {
    let store = LocalStore::new(&DEK);
    let (name, value) = entry(&store, "aregoland_x", "{\"geheim\":1}");
    assert!(store.open(&name, &value).is_ok());
    let bytes = vault::dense_to_bytes(&value).unwrap();
    for i in 0..bytes.len() {
        for bit in [0x01u8, 0x80] {
            let mut b = bytes.clone();
            b[i] ^= bit;
            assert!(store.open(&name, &vault::bytes_to_dense(&b)).is_err(), "byte {i} ^ {bit:#x} still opens");
        }
    }
    for i in 0..name.len() {
        let mut n = name.clone();
        n[i] ^= 1;
        assert!(store.open(&n, &value).is_err(), "stored name unit {i} changed still opens");
    }
    for i in 0..value.len() {
        let mut v = value.clone();
        v[i] ^= 1;
        assert!(store.open(&name, &v).is_err(), "stored value unit {i} changed still opens");
    }
}

#[test]
fn attack_entry_flags_are_bound() {
    // "ab" as UTF-8 is two bytes, which also read as one UTF-16 unit: only the
    // AAD keeps a flipped flag from opening as another value.
    let store = LocalStore::new(&DEK);
    let (name, value) = entry(&store, "k", "ab");
    let mut b = vault::dense_to_bytes(&value).unwrap();
    b[1] ^= 1;
    assert_eq!(store.open(&name, &vault::bytes_to_dense(&b)), Err(VaultError::Open));
    b[1] = 2;
    assert!(matches!(store.open(&name, &vault::bytes_to_dense(&b)), Err(VaultError::Form(_))));
    b[1] = 0;
    b[0] = 2;
    assert!(matches!(store.open(&name, &vault::bytes_to_dense(&b)), Err(VaultError::Form(_))));
}

#[test]
fn attack_entry_wrong_key_and_moved_entry() {
    let store = LocalStore::new(&DEK);
    let (name_a, value_a) = entry(&store, "a", "1");
    let (name_b, _) = entry(&store, "b", "2");
    assert!(LocalStore::new(&[8u8; 32]).open(&name_a, &value_a).is_err(), "another data key opens it");
    assert!(store.open(&name_b, &value_a).is_err(), "an entry moved under another name opens");
}

/// The name inside the plaintext must hash to the name outside — even when the
/// AAD was made for the outside name (an entry sealed for another place).
#[test]
fn attack_entry_inner_name_bound() {
    let store = LocalStore::new(&DEK);
    let outside = store.stored_name(&js_string("outside"));
    let inner: Vec<u8> = js_string("inside").iter().flat_map(|u| u.to_le_bytes()).collect();
    let mut plain = (inner.len() as u32).to_le_bytes().to_vec();
    plain.extend_from_slice(&inner);
    plain.extend_from_slice(b"value");
    let mut aad = vec![1u8, 0];
    aad.extend(outside.iter().flat_map(|u| u.to_le_bytes()));
    let nonce = [5u8; 12];
    let sealed = crypto::chacha20poly1305_seal(&vault::subkey(&DEK, Subkey::LocalValue), &nonce, &aad, &plain).unwrap();
    let mut bytes = vec![1u8, 0];
    bytes.extend_from_slice(&nonce);
    bytes.extend_from_slice(&sealed);
    assert_eq!(store.open(&outside, &vault::bytes_to_dense(&bytes)), Err(VaultError::Open));
}

#[test]
fn attack_entry_truncated_empty_garbage() {
    let store = LocalStore::new(&DEK);
    let (name, value) = entry(&store, "aregoland_x", "wert");
    let bytes = vault::dense_to_bytes(&value).unwrap();
    for len in 0..bytes.len() {
        assert!(store.open(&name, &vault::bytes_to_dense(&bytes[..len])).is_err(), "cut to {len} bytes opens");
    }
    for len in 0..value.len() {
        assert!(store.open(&name, &value[..len]).is_err(), "cut to {len} units opens");
    }
    assert!(store.open(&[], &[]).is_err());
    for seed in 0..2000u32 {
        let g = garbage(seed, (seed as usize) % 120);
        let units: Vec<u16> = g.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        assert!(store.open(&name, &units).is_err());
        assert!(store.open(&name, &vault::bytes_to_dense(&g)).is_err());
        let _ = vault::dense_to_bytes(&units);
    }
}

#[test]
fn attack_dense_refuses_what_it_did_not_write() {
    let good = vault::bytes_to_dense(&[0xab, 0xcd, 0xef]);
    assert_eq!(vault::dense_to_bytes(&good).unwrap(), [0xab, 0xcd, 0xef]);
    // Padding bits that are not zero.
    let mut g = good.clone();
    *g.last_mut().unwrap() |= 1;
    assert_eq!(vault::dense_to_bytes(&g), None);
    // Padding count past 14, a unit below or above the range, a count that does not add up.
    for bad in [vec![0x080f, 0x0800], vec![0x07ff], vec![0x0800, 0x07ff], vec![0x0800, 0x8800], vec![0x0801, 0x0800], vec![0xd800]] {
        assert_eq!(vault::dense_to_bytes(&bad), None, "{bad:x?}");
    }
    assert_eq!(vault::dense_to_bytes(&[]), None);
    // A unit past U+87FF where the counts do add up (8 groups = 15 bytes).
    for at in 1..9 {
        let mut z = vault::bytes_to_dense(&[0u8; 15]);
        assert_eq!(z.len(), 9);
        z[at] = 0x8800;
        assert_eq!(vault::dense_to_bytes(&z), None, "unit {at} past the range reads");
    }
}

fn header() -> VaultHeader {
    VaultHeader::create_with(&DEK, "00112233445566778899aabbccddeeff", 1792584000000.0, true, &["db-a"]).unwrap()
}

#[test]
fn attack_header_every_field() {
    let h = header();
    let text = h.to_text();
    assert!(VaultHeader::parse(&text).unwrap().mac_valid(&DEK));
    assert!(!VaultHeader::parse(&text).unwrap().mac_valid(&[8u8; 32]), "another data key checks it");
    let other_dek = crypto::b64(&[9u8; 32]);
    let changes = [
        ("\"id\":\"00112233445566778899aabbccddeeff\"", "\"id\":\"00112233445566778899aabbccddeefe\""),
        ("\"created\":1792584000000", "\"created\":1792584000001"),
        (&*format!("\"dek\":\"{}\"", crypto::b64(&DEK)), &*format!("\"dek\":\"{other_dek}\"")),
        ("\"kind\":\"none\"", "\"kind\":\"nonf\""),
        ("\"local\":true", "\"local\":false"),
        ("\"idb\":{\"db-a\":true}", "\"idb\":{\"db-a\":true,\"db-b\":true}"),
        ("\"idb\":{\"db-a\":true}", "\"idb\":{}"),
        ("\"slots\":[", "\"slots\":[{\"kind\":\"x\"},"),
    ];
    for (from, to) in changes {
        assert!(text.contains(from), "{from}");
        let t = text.replacen(from, to, 1);
        // Shape still right: only the MAC tells.
        let parsed = VaultHeader::parse(&t).unwrap();
        assert!(!parsed.mac_valid(&DEK), "{to} still checks");
    }
    // The MAC itself: every character of it.
    let mac = text.split("\"mac\":\"").nth(1).unwrap().trim_end_matches("\"}").to_string();
    for i in 0..mac.len() {
        let mut m = mac.clone().into_bytes();
        m[i] = if m[i] == b'A' { b'B' } else { b'A' };
        let t = text.replace(&mac, std::str::from_utf8(&m).unwrap());
        assert!(!VaultHeader::parse(&t).unwrap().mac_valid(&DEK), "mac char {i} changed still checks");
    }
    for bad_mac in ["", "AAAA", "not base64!", &crypto::b64(&[0u8; 32])] {
        let t = text.replace(&mac, bad_mac);
        assert!(!VaultHeader::parse(&t).unwrap().mac_valid(&DEK));
    }
}

#[test]
fn attack_header_shape_cut_and_garbage() {
    let text = header().to_text();
    for (from, to) in [
        ("\"v\":1", "\"v\":2"),
        ("\"v\":1", "\"v\":\"1\""),
        ("\"created\":1792584000000", "\"created\":\"1792584000000\""),
        ("\"local\":true", "\"local\":1"),
        ("\"idb\":{\"db-a\":true}", "\"idb\":null"),
        ("\"kind\":\"none\"", "\"kind\":7"),
        ("\"slots\":[", "\"slots\":[[],"),
        ("{\"v\"", "[{\"v\""),
    ] {
        assert!(VaultHeader::parse(&text.replacen(from, to, 1)).is_err(), "{to} parses");
    }
    for len in 0..text.len() {
        assert!(VaultHeader::parse(&text[..len]).is_err(), "cut to {len} parses");
    }
    assert!(VaultHeader::parse(&format!("{}{}", "[".repeat(100_000), "]".repeat(100_000))).is_err());
    assert!(VaultHeader::parse("{\"s\":\"\\ud800\"}").is_err());
    for seed in 0..3000u32 {
        let mut g = garbage(seed, (seed as usize) % 200);
        // Bias toward JSON's own characters so the parser goes deep.
        let alphabet = b"{}[]\":,0123456789-+.eE truefalsnul\\u\"abc";
        for b in g.iter_mut() {
            *b = alphabet[(*b as usize) % alphabet.len()];
        }
        let s = String::from_utf8(g).unwrap();
        if let Ok(h) = VaultHeader::parse(&s) {
            assert!(!h.mac_valid(&DEK));
        }
        let _ = VaultFrame::parse(&s);
        let _ = js::parse(&s).map(|v| js::stringify(&v));
    }
}

#[test]
fn attack_snapshot() {
    let key = vault::vault_key("secret-a");
    let snap = r#"{"v":1,"at":1,"items":[]}"#;
    let VaultFrame::Snap { iv, ct } = vault::seal_snapshot(&key, snap).unwrap() else { unreachable!() };
    assert_eq!(vault::open_snapshot(&key, &iv, &ct).unwrap(), snap);
    assert_eq!(vault::open_snapshot(&vault::vault_key("secret-b"), &iv, &ct), Err(VaultError::Open), "a rotated secret opens it");
    let ct_bytes = crypto::b64_decode(&ct).unwrap();
    for i in 0..ct_bytes.len() {
        let mut b = ct_bytes.clone();
        b[i] ^= 1;
        assert!(vault::open_snapshot(&key, &iv, &crypto::b64(&b)).is_err(), "ct byte {i} changed opens");
    }
    let iv_bytes = crypto::b64_decode(&iv).unwrap();
    for i in 0..iv_bytes.len() {
        let mut b = iv_bytes.clone();
        b[i] ^= 1;
        assert!(vault::open_snapshot(&key, &crypto::b64(&b), &ct).is_err(), "iv byte {i} changed opens");
    }
    for len in 0..ct_bytes.len() {
        assert!(vault::open_snapshot(&key, &iv, &crypto::b64(&ct_bytes[..len])).is_err());
    }
    assert!(vault::open_snapshot(&key, "", "").is_err());
    assert!(vault::open_snapshot(&key, &crypto::b64(&[0u8; 16]), &ct).is_err());
    // Sealed right, but not a snapshot.
    for not_snap in [r#"{"v":2,"items":[]}"#, r#"{"v":1,"items":{}}"#, r#"{"v":1}"#, "[]", "null", "{"] {
        let VaultFrame::Snap { iv, ct } = vault::seal_snapshot(&key, not_snap).unwrap() else { unreachable!() };
        assert!(matches!(vault::open_snapshot(&key, &iv, &ct), Err(VaultError::Form(_))), "{not_snap} opens as a snapshot");
    }
    for seed in 0..500u32 {
        let g = garbage(seed, 12 + (seed as usize) % 64);
        assert!(vault::open_snapshot(&key, &crypto::b64(&g[..12]), &crypto::b64(&g[12..])).is_err());
    }
}

#[test]
fn attack_frames_and_key_frame() {
    for bad in ["", "{}", "null", "[]", r#"{"v":2,"t":"want"}"#, r#"{"v":1,"t":"snap","iv":"x"}"#, r#"{"v":1,"t":"key"}"#, r#"{"v":1,"t":"key","env":5}"#, r#"{"v":1,"t":"other"}"#] {
        assert_eq!(VaultFrame::parse(bad), None, "{bad}");
    }
    assert!(!VaultFrame::accept_from_vault_device(r#"{"v":1,"t":"key","env":"x"}"#));
    let device = P256Secret::generate().unwrap();
    let key = vault::vault_key("secret");
    let VaultFrame::Key { env } = vault::key_frame("AL-VAULT-1", &device.public(), &key).unwrap() else { unreachable!() };
    assert_eq!(&vault::open_key_frame(&device, "AL-VAULT-1", &env).unwrap()[..], &key[..]);
    assert!(vault::open_key_frame(&device, "AL-VAULT-2", &env).is_err(), "another device id opens the key");
    assert!(vault::open_key_frame(&P256Secret::generate().unwrap(), "AL-VAULT-1", &env).is_err(), "another device key opens it");
    // A plain value would come back as it is from open_text: never a key.
    assert!(vault::open_key_frame(&device, "AL-VAULT-1", &vault::key_to_text(&key)).is_err());
    // A sealed text that is not 32 bytes of key.
    let short = aregoland_core::formats::cross_owner::seal_text("AL-VAULT-1", &device.public(), &crypto::b64(&[1u8; 31])).unwrap();
    assert!(vault::open_key_frame(&device, "AL-VAULT-1", &short).is_err());
    for i in [8, 20, env.len() - 3] {
        let mut e = env.clone().into_bytes();
        e[i] = if e[i] == b'A' { b'B' } else { b'A' };
        assert!(vault::open_key_frame(&device, "AL-VAULT-1", std::str::from_utf8(&e).unwrap()).is_err(), "env char {i} changed opens");
    }
}

/// Parts (5393/5394): a value above 958 sealed bytes lies as a head and parts.
/// A missing, changed, swapped or foreign part, a part under another tag and a
/// changed head refuse; nothing panics.
#[test]
fn attack_entry_parts() {
    let store = LocalStore::new(&DEK);
    let (name, value) = (js_string("aregoland_big"), js_string(&"x".repeat(2500)));
    let pairs = store.seal_raw_with(&name, &value, &[3u8; 12], &[0xab, 0x01, 0x00, 0xff]).unwrap();
    assert_eq!(pairs.len(), 4, "three parts and the head");
    assert!(pairs.iter().all(|(_, v)| v.len() <= vault::MAX_RAW_CHARS));
    let (stored, head_value) = pairs.last().unwrap().clone();
    let head = vault::PartsHead::parse(&head_value).unwrap();
    assert_eq!((head.tag, head.count), ([0xab, 0x01, 0x00, 0xff], 3));
    let part0 = head.part_name(&stored, 0);
    assert_eq!(String::from_utf16(&part0[part0.len() - 11..]).unwrap(), ".ab0100ff.0");
    assert!(pairs[..3].iter().all(|(k, _)| vault::is_part_name(k)));
    assert!(!vault::is_part_name(&stored));
    let get = |set: &Vec<(Vec<u16>, Vec<u16>)>| {
        let set = set.clone();
        move |k: &[u16]| set.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone())
    };
    assert_eq!(store.open_raw(&stored, &head_value, get(&pairs)).unwrap(), (name.clone(), value.clone()));
    // The head alone is no entry.
    assert!(store.open(&stored, &head_value).is_err());
    assert!(store.open_raw(&stored, &head_value, |_| None).is_err());
    // Each part missing.
    for n in 0..3 {
        let mut set = pairs.clone();
        set.remove(n);
        assert!(store.open_raw(&stored, &head_value, get(&set)).is_err(), "part {n} missing");
    }
    // Two parts swapped (the last is shorter, so swap 0 and 1).
    let mut set = pairs.clone();
    let (a, b) = (set[0].1.clone(), set[1].1.clone());
    set[0].1 = b;
    set[1].1 = a;
    assert!(store.open_raw(&stored, &head_value, get(&set)).is_err(), "parts swapped");
    // Every unit of every part changed.
    for p in 0..3 {
        for i in 0..pairs[p].1.len() {
            let mut set = pairs.clone();
            set[p].1[i] ^= 1;
            assert!(store.open_raw(&stored, &head_value, get(&set)).is_err(), "part {p} unit {i}");
        }
    }
    // The head under another tag, or naming fewer or more parts.
    for other in [vault::PartsHead { tag: [0xab, 0x01, 0x00, 0xfe], count: 3 }, vault::PartsHead { count: 2, ..head }, vault::PartsHead { count: 4, ..head }] {
        assert!(store.open_raw(&stored, &other.to_value(), get(&pairs)).is_err(), "{other:?}");
    }
    // A head that counts no part is no head.
    assert_eq!(vault::PartsHead::parse(&vault::PartsHead { count: 0, ..head }.to_value()), None);
    // The parts of another entry under this name's head.
    let other_name = js_string("aregoland_other");
    let theirs = store.seal_raw_with(&other_name, &value, &[3u8; 12], &head.tag).unwrap();
    let moved: Vec<(Vec<u16>, Vec<u16>)> = theirs[..3].iter().enumerate().map(|(n, (_, v))| (head.part_name(&stored, n as u32), v.clone())).collect();
    assert!(store.open_raw(&stored, &head_value, get(&moved)).is_err(), "foreign parts");
    // A format-1 value of any length is still read in one piece.
    let (n1, v1) = store.seal_with(&name, &value, &[3u8; 12]).unwrap();
    assert!(v1.len() > vault::MAX_RAW_CHARS);
    assert_eq!(store.open_raw(&n1, &v1, |_| None).unwrap(), (name.clone(), value.clone()));
    // Short values stay one piece; 958 bytes is the last that fits.
    let one = store.seal_raw(&name, &js_string("kurz")).unwrap();
    assert_eq!(one.len(), 1);
    assert_eq!(store.open_raw(&one[0].0, &one[0].1, |_| None).unwrap().1, js_string("kurz"));
    let name_bytes = 2 * name.len();
    let fits = 958 - (2 + 12 + 16 + 4 + name_bytes);
    assert_eq!(store.seal_raw(&name, &js_string(&"y".repeat(fits))).unwrap().len(), 1);
    assert_eq!(store.seal_raw(&name, &js_string(&"y".repeat(fits + 1))).unwrap().len(), 3, "two parts and the head");
    // Garbage heads and part names never panic.
    for seed in 0..200u32 {
        let g = vault::bytes_to_dense(&garbage(seed, 9));
        let _ = store.open_raw(&stored, &g, get(&pairs));
        let _ = vault::is_part_name(&g);
    }
}
