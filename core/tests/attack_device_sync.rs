//! Attacks on the own-device sync channel (3642k): nothing that a key holder
//! did not seal for this pair opens, and nothing panics. The relay (server)
//! and anyone else on the pair room are the attacker: they see and replay
//! frames, move ciphertexts between clear fields, forge receipts.

use aregoland_core::crypto::{self, b64, b64_decode};
use aregoland_core::formats::device_sync::{self, SyncError, SyncKey};
use serde_json::{json, Value};

const PHONE: &str = "AL-SYNC-PHONE-0001";
const LAPTOP: &str = "AL-SYNC-LAPTOP-0002";
const TABLET: &str = "AL-SYNC-TABLET-0003";
const EVENT: &str = r#"{"type":"sync_change","pot":"contacts","op":"upsert","id":"c-1","item":{"name":"Jörg"}}"#;
const OB: &str = "0b0b0b0b-0000-4000-8000-000000000001";

fn key() -> SyncKey {
    SyncKey::derive("cXVpdGUtYS1zZWNyZXQtZm9yLXRoZS1hY2NvdW50").unwrap()
}

fn wire() -> String {
    device_sync::seal_envelope(&key(), PHONE, EVENT, Some(OB)).unwrap()
}

fn with(raw: &str, f: impl FnOnce(&mut serde_json::Map<String, Value>)) -> String {
    let mut v: Value = serde_json::from_str(raw).unwrap();
    f(v.as_object_mut().unwrap());
    v.to_string()
}

fn open(raw: &str) -> Result<device_sync::Opened, SyncError> {
    device_sync::open_envelope(&key(), None, LAPTOP, PHONE, raw)
}

#[test]
fn attack_envelope_every_byte_of_iv_and_ciphertext() {
    let w = wire();
    assert!(open(&w).is_ok());
    for field in ["iv", "ciphertext"] {
        let v: Value = serde_json::from_str(&w).unwrap();
        let bytes = b64_decode(v[field].as_str().unwrap()).unwrap();
        for i in 0..bytes.len() {
            let mut b = bytes.clone();
            b[i] ^= 0x01;
            let bad = with(&w, |o| { o.insert(field.into(), json!(b64(&b))); });
            assert_eq!(open(&bad).unwrap_err(), SyncError::DoesNotOpen, "{field} byte {i} changed still opens");
        }
        // Truncated at every length, and empty.
        for n in 0..bytes.len() {
            let bad = with(&w, |o| { o.insert(field.into(), json!(b64(&bytes[..n]))); });
            assert!(open(&bad).is_err(), "{field} cut to {n} still opens");
        }
    }
}

#[test]
fn attack_envelope_moved_under_other_clear_fields() {
    let w = wire();
    // Another ob (the relay wants a foreign outbox entry acked), no ob, another id.
    let other_ob = with(&w, |o| { o.insert("ob".into(), json!("0b0b0b0b-0000-4000-8000-0000000000ff")); });
    assert_eq!(open(&other_ob).unwrap_err(), SyncError::Binding);
    let no_ob = with(&w, |o| { o.remove("ob"); });
    assert_eq!(open(&no_ob).unwrap_err(), SyncError::Binding);
    let null_ob = with(&w, |o| { o.insert("ob".into(), Value::Null); });
    assert_eq!(open(&null_ob).unwrap_err(), SyncError::Binding);
    let other_id = with(&w, |o| { o.insert("id".into(), json!("another-id")); });
    assert_eq!(open(&other_id).unwrap_err(), SyncError::Binding);
    // A live-only envelope given an ob afterwards.
    let vol = device_sync::seal_envelope(&key(), PHONE, EVENT, None).unwrap();
    let vol_ob = with(&vol, |o| { o.insert("ob".into(), json!(OB)); });
    assert_eq!(open(&vol_ob).unwrap_err(), SyncError::Binding);
    // The tablet re-sends the phone's envelope as its own on its own pair room.
    let as_tablet = with(&w, |o| { o.insert("sender".into(), json!(TABLET)); });
    assert_eq!(device_sync::open_envelope(&key(), None, LAPTOP, TABLET, &as_tablet).unwrap_err(), SyncError::Binding);
}

#[test]
fn attack_envelope_wrong_line_wrong_key_own_echo() {
    let w = wire();
    assert_eq!(device_sync::open_envelope(&key(), None, LAPTOP, TABLET, &w).unwrap_err(), SyncError::WrongPeer);
    assert_eq!(device_sync::open_envelope(&key(), None, PHONE, PHONE, &w).unwrap_err(), SyncError::OwnEcho);
    let stranger = SyncKey::derive("another-account-secret").unwrap();
    assert_eq!(device_sync::open_envelope(&stranger, None, LAPTOP, PHONE, &w).unwrap_err(), SyncError::DoesNotOpen);
    // A previous key opens nothing the current one sealed, and vice versa only in the window.
    let sealed_prev = device_sync::seal_envelope(&stranger, PHONE, EVENT, None).unwrap();
    assert!(device_sync::open_envelope(&key(), None, LAPTOP, PHONE, &sealed_prev).is_err());
    assert!(device_sync::open_envelope(&key(), Some(&stranger), LAPTOP, PHONE, &sealed_prev).is_ok());
}

#[test]
fn attack_envelope_missing_fields_and_garbage() {
    let w = wire();
    for f in ["id", "sender", "iv", "ciphertext"] {
        assert_eq!(open(&with(&w, |o| { o.remove(f); })).unwrap_err(), SyncError::Malformed, "without {f}");
        assert_eq!(open(&with(&w, |o| { o.insert(f.into(), json!("")); })).unwrap_err(), SyncError::Malformed, "empty {f}");
        assert_eq!(open(&with(&w, |o| { o.insert(f.into(), json!(7)); })).unwrap_err(), SyncError::Malformed, "number {f}");
    }
    for raw in ["", "null", "[]", "\"x\"", "{", "{}", "1"] {
        assert!(open(raw).is_err(), "{raw:?} opens");
        assert!(device_sync::open_ack(&key(), None, LAPTOP, PHONE, raw).is_err());
        assert!(device_sync::open_clear_ack(LAPTOP, PHONE, raw).is_err());
        let _ = device_sync::kind(raw);
    }
    // A key holder's envelope whose plaintext is not an object, or whose `_bind` is no object.
    let k = key();
    let iv = [7u8; 12];
    for plain in ["[1,2]", "\"text\"", "not json", r#"{"type":"x","_bind":"x"}"#, r#"{"type":"x","_bind":[]}"#] {
        let ct = crypto::aes_gcm_encrypt(k.raw(), &iv, b"", plain.as_bytes()).unwrap();
        let raw = json!({ "id": OB, "sender": PHONE, "iv": b64(&iv), "ciphertext": b64(&ct), "ob": OB }).to_string();
        assert!(open(&raw).is_err(), "plaintext {plain} opens");
    }
    // Sealing refuses what is no event.
    for ev in ["", "[]", "{", r#"{"_bind":1}"#] {
        assert_eq!(device_sync::seal_envelope(&k, PHONE, ev, None).unwrap_err(), SyncError::Event);
    }
}

#[test]
fn attack_garbage_fuzz_never_panics() {
    let k = key();
    let w = wire();
    for round in 0..3000u32 {
        let n = (crypto::random::<1>().unwrap()[0] as usize) * 2;
        let mut buf = vec![0u8; n];
        crypto::fill_random(&mut buf).unwrap();
        let text = String::from_utf8_lossy(&buf);
        assert!(open(&text).is_err());
        assert!(device_sync::open_ack(&k, Some(&k), LAPTOP, PHONE, &text).is_err());
        let _ = device_sync::kind(&text);
        // Random bytes spliced into a real wire.
        let mut wb = w.clone().into_bytes();
        let at = (round as usize * 7) % wb.len();
        wb[at] = buf.first().copied().unwrap_or(b'x');
        if let Ok(s) = String::from_utf8(wb) {
            if s != w {
                let _ = open(&s);
            }
        }
    }
}

#[test]
fn attack_receipt_bound_to_its_pair() {
    let k = key();
    let ack = device_sync::seal_ack(&k, LAPTOP, PHONE, OB).unwrap();
    assert_eq!(device_sync::open_ack(&k, None, PHONE, LAPTOP, &ack).unwrap(), OB);
    // Replayed towards another sibling: the tablet is not `to`.
    assert_eq!(device_sync::open_ack(&k, None, TABLET, LAPTOP, &ack).unwrap_err(), SyncError::NotOurPair);
    // Arrives on another pair room than its sender's.
    assert_eq!(device_sync::open_ack(&k, None, PHONE, TABLET, &ack).unwrap_err(), SyncError::WrongPeer);
    // The tablet relabels the laptop's receipt as its own: sealed `from` still names the laptop.
    let relabelled = with(&ack, |o| { o.insert("sender".into(), json!(TABLET)); });
    assert_eq!(device_sync::open_ack(&k, None, PHONE, TABLET, &relabelled).unwrap_err(), SyncError::NotOurPair);
    // Wrong key, every byte, truncation.
    assert_eq!(device_sync::open_ack(&SyncKey::derive("x").unwrap(), None, PHONE, LAPTOP, &ack).unwrap_err(), SyncError::DoesNotOpen);
    let v: Value = serde_json::from_str(&ack).unwrap();
    for field in ["iv", "ciphertext"] {
        let bytes = b64_decode(v[field].as_str().unwrap()).unwrap();
        for i in 0..bytes.len() {
            let mut b = bytes.clone();
            b[i] ^= 0x80;
            let bad = with(&ack, |o| { o.insert(field.into(), json!(b64(&b))); });
            assert!(device_sync::open_ack(&k, None, PHONE, LAPTOP, &bad).is_err(), "{field} byte {i}");
        }
        for n in 0..bytes.len() {
            let bad = with(&ack, |o| { o.insert(field.into(), json!(b64(&bytes[..n]))); });
            assert!(device_sync::open_ack(&k, None, PHONE, LAPTOP, &bad).is_err(), "{field} cut to {n}");
        }
    }
    // An envelope is no receipt, even sealed under the same key.
    let as_ack = with(&wire(), |o| { o.insert("_dsack2".into(), json!(1)); o.insert("sender".into(), json!(LAPTOP)); });
    assert!(device_sync::open_ack(&k, None, PHONE, LAPTOP, &as_ack).is_err());
    // `_dsack2` must be 1.
    let two = with(&ack, |o| { o.insert("_dsack2".into(), json!(2)); });
    assert_eq!(device_sync::open_ack(&k, None, PHONE, LAPTOP, &two).unwrap_err(), SyncError::Malformed);
}

#[test]
fn attack_clear_receipt_line_checks() {
    let c = device_sync::clear_ack(LAPTOP, OB);
    assert_eq!(device_sync::open_clear_ack(PHONE, TABLET, &c).unwrap_err(), SyncError::WrongPeer);
    assert_eq!(device_sync::open_clear_ack(LAPTOP, LAPTOP, &c).unwrap_err(), SyncError::OwnEcho);
}
