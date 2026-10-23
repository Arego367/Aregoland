//! ATTACK: THE GUARDIAN LINE (3642k, `formats/guardian.rs`). The server relays
//! every setting and every child report and serves the seal certificates; it
//! can change, cut, swap or forge any of them.
//!
//! 1. Setting: a changed byte never opens to other text; another device id or
//!    key does not open it. A changed magic makes it read as the old plaintext
//!    form — the base64 text as it came, never a decrypted body (as on the web).
//! 2. Relay: a changed envelope is not opened; a device opens only its own; a
//!    plaintext that is not exactly the padded block, or whose length field
//!    points past it, is refused; an oversized payload is not sealed.
//! 3. Seal cert: another seal key, time, device id or identity key, a changed
//!    signature, and a key that signs for an id that is not its fingerprint —
//!    nothing verifies.
//! 4. Garbage into every reader: no panic, nothing opens.
//!
//! Runs as: cargo test --test attack_guardian   (in core/)

use aregoland_core::crypto::{b64, b64_decode, fill_random, P256Secret};
use aregoland_core::formats::cross_owner;
use aregoland_core::formats::guardian::{self, Recipient, SealCert, Setting};

const CHILD: &str = "AL-CHILD-0001";
const SETTING: &str = r#"{"kind":"screen_time","minutes":90}"#;

#[test]
fn setting_every_byte_device_and_key() {
    let child = P256Secret::generate().unwrap();
    let sealed = guardian::seal_setting(CHILD, &child.public(), SETTING).unwrap();
    assert_eq!(guardian::open_setting(&child, CHILD, &sealed).unwrap(), Setting::Sealed(SETTING.into()));
    assert!(guardian::open_setting(&child, "AL-CHILD-0002", &sealed).is_err(), "another device id opens");
    assert!(guardian::open_setting(&P256Secret::generate().unwrap(), CHILD, &sealed).is_err(), "another key opens");
    let blob = b64_decode(&sealed).unwrap();
    for i in 0..blob.len() {
        let mut b = blob.clone();
        b[i] ^= 0x01;
        let text = b64(&b);
        match guardian::open_setting(&child, CHILD, &text) {
            Err(_) => {}
            Ok(Setting::Plain(p)) => assert!(i < 4 && p == text, "byte {i} changed reads as plaintext {p:?}"),
            Ok(Setting::Sealed(s)) => panic!("byte {i} changed still opens: {s:?}"),
        }
    }
    for n in 4..blob.len() {
        assert!(guardian::open_setting(&child, CHILD, &b64(&blob[..n])).is_err(), "cut at {n} opens");
    }
    assert_eq!(guardian::open_setting(&child, CHILD, "").unwrap(), Setting::Plain(String::new()));
}

fn recipients(keys: &[(String, P256Secret)]) -> Vec<(String, aregoland_core::crypto::P256Public)> {
    keys.iter().map(|(id, k)| (id.clone(), k.public())).collect()
}

#[test]
fn relay_each_device_opens_only_its_own_unchanged_envelope() {
    let devs: Vec<(String, P256Secret)> = (1..=3).map(|i| (format!("AL-GUARDIAN-000{i}"), P256Secret::generate().unwrap())).collect();
    let pubs = recipients(&devs);
    let rs: Vec<Recipient> = pubs.iter().map(|(id, k)| Recipient { device_id: id, key: k }).collect();
    let json = r#"{"t":"child_report","text":"Bin angekommen"}"#;
    let sealed = guardian::seal_relay(&rs, json).unwrap();
    let all: Vec<&str> = sealed.iter().map(String::as_str).collect();
    for (i, (id, key)) in devs.iter().enumerate() {
        assert_eq!(guardian::open_relay(key, id, &all).as_deref(), Some(json));
        // Only its own envelope opens for it.
        for (j, env) in all.iter().enumerate() {
            assert_eq!(guardian::open_relay(key, id, &[env]).is_some(), i == j, "{id} opens envelope {j}");
        }
        assert!(guardian::open_relay(key, "AL-STRANGER-0001", &all).is_none());
    }
    let (id, key) = &devs[0];
    let blob = b64_decode(all[0]).unwrap();
    for i in 0..blob.len() {
        let mut b = blob.clone();
        b[i] ^= 0x01;
        assert!(guardian::open_relay(key, id, &[&b64(&b)]).is_none(), "byte {i} changed still opens");
    }
    for n in [0, 1, 80, 81, 96, blob.len() - 1] {
        assert!(guardian::open_relay(key, id, &[&b64(&blob[..n])]).is_none(), "cut at {n} opens");
    }
    assert!(guardian::open_relay(key, id, &[]).is_none());
    assert!(guardian::seal_relay(&[], json).unwrap().is_empty(), "no recipient, still an envelope");
}

#[test]
fn relay_padding_is_exact() {
    let (id, key) = ("AL-GUARDIAN-0001", P256Secret::generate().unwrap());
    let open = |block: &[u8]| guardian::open_relay(&key, id, &[&b64(&cross_owner::seal(id, &key.public(), block).unwrap())]);
    let mut block = vec![0u8; guardian::PADDED_LEN];
    block[3] = 2;
    block[4..6].copy_from_slice(b"{}");
    assert_eq!(open(&block).as_deref(), Some("{}"));
    assert!(open(&block[..guardian::PADDED_LEN - 1]).is_none(), "a short block opens");
    assert!(open(&[block.clone(), vec![0]].concat()).is_none(), "a long block opens");
    assert!(open(b"{}").is_none(), "an unpadded payload opens");
    for len in [guardian::PAYLOAD_LIMIT as u32 + 1, guardian::PADDED_LEN as u32, u32::MAX] {
        block[..4].copy_from_slice(&len.to_be_bytes());
        assert!(open(&block).is_none(), "length {len} opens");
    }
    block[..4].copy_from_slice(&(guardian::PAYLOAD_LIMIT as u32).to_be_bytes());
    assert!(open(&block).is_some(), "the largest length is refused");
    let k = key.public();
    let r = [Recipient { device_id: id, key: &k }];
    let big = "x".repeat(guardian::PAYLOAD_LIMIT);
    assert!(guardian::seal_relay(&r, &big).is_ok());
    assert!(guardian::seal_relay(&r, &format!("{big}x")).is_err(), "an oversized payload is sealed");
}

#[test]
fn seal_cert_binds_key_time_id_and_identity() {
    let identity = P256Secret::generate().unwrap();
    let id = guardian::device_id(&identity.public());
    let seal = P256Secret::generate().unwrap().public();
    let cert = guardian::issue_seal_cert(&identity, &id, &seal, 1_792_584_000_000);
    assert_eq!(guardian::verify_seal_cert(&id, &identity.public(), &cert), Some(seal.clone()));

    let (ox, oy) = P256Secret::generate().unwrap().public().jwk_xy();
    let mut forged: Vec<(&str, SealCert)> = vec![
        ("other x", SealCert { x: ox.clone(), ..cert.clone() }),
        ("other y", SealCert { y: oy.clone(), ..cert.clone() }),
        ("other key", SealCert { x: ox, y: oy, ..cert.clone() }),
        ("later", SealCert { at: cert.at + 1, ..cert.clone() }),
        ("earlier", SealCert { at: cert.at - 1, ..cert.clone() }),
        ("empty sig", SealCert { sig: String::new(), ..cert.clone() }),
        ("not base64", SealCert { sig: "!!".into(), ..cert.clone() }),
    ];
    let sig = b64_decode(&cert.sig).unwrap();
    for i in 0..sig.len() {
        let mut s = sig.clone();
        s[i] ^= 0x01;
        forged.push(("sig byte", SealCert { sig: b64(&s), ..cert.clone() }));
    }
    forged.push(("sig cut", SealCert { sig: b64(&sig[..63]), ..cert.clone() }));
    for (what, c) in &forged {
        assert!(guardian::verify_seal_cert(&id, &identity.public(), c).is_none(), "{what} verifies");
    }
    // Another device's id, another identity key.
    let stranger = P256Secret::generate().unwrap();
    assert!(guardian::verify_seal_cert(&guardian::device_id(&stranger.public()), &identity.public(), &cert).is_none());
    assert!(guardian::verify_seal_cert(&id, &stranger.public(), &cert).is_none());
    // A server's own key signs a cert for the victim's id: the id is not its fingerprint.
    let server = P256Secret::generate().unwrap();
    let evil = guardian::issue_seal_cert(&server, &id, &server.public(), cert.at);
    assert!(guardian::verify_seal_cert(&id, &server.public(), &evil).is_none(), "a cert for a foreign id verifies");
    // Only a full 96-bit id counts.
    assert!(!guardian::self_certifies(&id[..12], &identity.public()));
    let short = guardian::issue_seal_cert(&identity, &id[..12], &seal, cert.at);
    assert!(guardian::verify_seal_cert(&id[..12], &identity.public(), &short).is_none(), "a 48-bit id verifies");
    // A seal key that is not a point.
    let not_point = SealCert { x: "A".repeat(43), ..cert.clone() };
    assert!(guardian::verify_seal_cert(&id, &identity.public(), &not_point).is_none());
}

#[test]
fn garbage_never_opens_and_never_panics() {
    let key = P256Secret::generate().unwrap();
    let identity = key.public();
    let id = guardian::device_id(&identity);
    for round in 0..300usize {
        let mut g = vec![0u8; round % 200];
        fill_random(&mut g).unwrap();
        if round % 3 == 0 && g.len() >= 4 {
            g[..4].copy_from_slice(cross_owner::MAGIC);
        }
        let text = b64(&g);
        match guardian::open_setting(&key, CHILD, &text) {
            Ok(Setting::Sealed(s)) => panic!("garbage opens as {s:?}"),
            Ok(Setting::Plain(p)) => assert_eq!(p, text),
            Err(_) => {}
        }
        let lossy = String::from_utf8_lossy(&g).into_owned();
        let _ = guardian::open_setting(&key, CHILD, &lossy);
        assert!(guardian::open_relay(&key, &id, &[&text, &lossy]).is_none());
        let cert = SealCert { x: lossy.clone(), y: text.clone(), at: round as i64, sig: text.clone() };
        assert!(guardian::verify_seal_cert(&id, &identity, &cert).is_none());
        assert!(guardian::verify_seal_cert(&lossy, &identity, &cert).is_none());
        let _ = guardian::self_certifies(&lossy, &identity);
    }
}
