//! Attacks on the pieces of a download entry (4015e,
//! `core/src/cards/house/download_chunks.rs`). The pieces lie in the house's
//! own storage, where anyone with write access to it can swap, shorten or
//! rewrite them; the reader puts them together into a stream a player plays.
//! A piece from another place or another entry, a shorter piece that agrees
//! with itself, a head that lies about its length, a changed checksum or body
//! and odd numbers must all be refused — never shifted bytes under a range
//! that promises more.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use base64::Engine;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn op(m: &AppModel, name: &str, args: Value) -> Result<Value, CoreError> {
    let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    q.insert("q".into(), json!(name));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    let out = m.query(Card::House, json!({ "roles": q }))?;
    Ok(serde_json::from_str(out.as_str().unwrap()).unwrap())
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// An open piece as the web builds it: the core's head, then the plain bytes.
fn piece(m: &AppModel, index: u32, count: u32, plain: &[u8]) -> Vec<u8> {
    let head = op(m, "chunkHeader", json!({ "index": index, "count": count, "length": plain.len(), "hash": hex(&Sha256::digest(plain)) })).unwrap();
    let mut out = base64::engine::general_purpose::STANDARD.decode(head.as_str().unwrap()).unwrap();
    out.extend_from_slice(plain);
    out
}

/// The whole read of an open piece: head check, then body check. `Ok(())` = taken.
fn read(m: &AppModel, frame: &[u8], index: Value, count: Value, expected: Option<usize>) -> Result<(), String> {
    let mut a = json!({ "head": b64(&frame[..frame.len().min(48)]), "frameLength": frame.len(), "index": index, "count": count });
    if frame.len() < 48 {
        a["head"] = json!(b64(&[frame.to_vec(), vec![0; 48 - frame.len()]].concat()));
    }
    if let Some(e) = expected {
        a["expectedLength"] = json!(e);
    }
    let h = op(m, "chunkHeaderCheck", a).map_err(|e| format!("{e:?}"))?;
    if let Some(r) = h.get("reason") {
        return Err(r.as_str().unwrap().into());
    }
    let body = &frame[48.min(frame.len())..];
    let b = op(m, "chunkBodyCheck", json!({ "length": h["length"], "plainLength": body.len(), "want": hex(&frame[16..48]), "got": hex(&Sha256::digest(body)) })).unwrap();
    match b.get("reason") {
        Some(r) => Err(r.as_str().unwrap().into()),
        None => Ok(()),
    }
}

#[test]
fn a_piece_belongs_to_one_place_of_one_entry() {
    let m = model();
    let p = piece(&m, 1, 3, &[7; 100]);
    assert_eq!(read(&m, &p, json!(1), json!(3), Some(100)), Ok(()));
    assert_eq!(read(&m, &p, json!(2), json!(3), Some(100)), Err("wrong_index".into()), "moved to another place");
    assert_eq!(read(&m, &p, json!(1), json!(4), Some(100)), Err("wrong_count".into()), "from an entry with more pieces");
}

#[test]
fn a_shorter_piece_that_agrees_with_itself_is_refused() {
    let m = model();
    // Consistent in itself — the head names its own shorter length and checksum.
    let short = piece(&m, 1, 3, &[7; 60]);
    assert_eq!(read(&m, &short, json!(1), json!(3), None), Ok(()), "alone it holds");
    assert_eq!(read(&m, &short, json!(1), json!(3), Some(100)), Err("wrong_length".into()), "the record demands the full piece");
    // A head that claims the full length over a short body.
    let mut lying = piece(&m, 1, 3, &[7; 100]);
    lying.truncate(48 + 60);
    assert_eq!(read(&m, &lying, json!(1), json!(3), Some(100)), Err("wrong_length".into()));
    // A head that claims 2^32 - 1 bytes.
    let mut huge = piece(&m, 1, 3, &[7; 100]);
    huge[12..16].copy_from_slice(&u32::MAX.to_be_bytes());
    assert_eq!(read(&m, &huge, json!(1), json!(3), Some(100)), Err("wrong_length".into()));
}

#[test]
fn a_changed_checksum_body_or_magic_is_refused() {
    let m = model();
    let good = piece(&m, 0, 1, b"Kapitel eins");
    let mut sum = good.clone();
    sum[30] ^= 1;
    assert_eq!(read(&m, &sum, json!(0), json!(1), None), Err("hash_mismatch".into()));
    let mut body = good.clone();
    let last = body.len() - 1;
    body[last] ^= 1;
    assert_eq!(read(&m, &body, json!(0), json!(1), None), Err("hash_mismatch".into()));
    let mut magic = good.clone();
    magic[3] = b'2';
    assert_eq!(read(&m, &magic, json!(0), json!(1), None), Err("bad_magic".into()));
    assert_eq!(read(&m, &good[..47], json!(0), json!(1), None), Err("too_small".into()));
}

#[test]
fn odd_numbers_never_match() {
    let m = model();
    let p = piece(&m, 2, 5, &[1, 2, 3]);
    for (index, count) in [(json!("2"), json!(5)), (json!(2.5), json!(5)), (json!(null), json!(5)), (json!(2), json!("5")), (json!(-4294967294i64), json!(5))] {
        assert!(read(&m, &p, index.clone(), count.clone(), None).is_err(), "{index} / {count}");
    }
    // The head's numbers wrap as JavaScript's `>>> 0`, so a negative number writes as its unsigned twin.
    let wrapped = op(&m, "chunkHeader", json!({ "index": -1, "count": 1, "length": 0, "hash": hex(&Sha256::digest(b"")) })).unwrap();
    let bytes = base64::engine::general_purpose::STANDARD.decode(wrapped.as_str().unwrap()).unwrap();
    assert_eq!(&bytes[4..8], &[0xff; 4]);
}

#[test]
fn junk_and_huge_input_is_bounded() {
    let m = model();
    // A head that is no base64, a hash that is no SHA-256: refused as the adapter's error, never taken.
    assert!(op(&m, "chunkHeaderCheck", json!({ "head": "%%%", "frameLength": 100, "index": 0, "count": 1 })).is_err());
    assert!(op(&m, "chunkHeader", json!({ "index": 0, "count": 1, "length": 1, "hash": "ab" })).is_err());
    // An entry of a petabyte in 8 MiB pieces: counted, not walked.
    let n = op(&m, "chunkCountFor", json!({ "sizeBytes": 1e15, "chunkBytes": 8388608 })).unwrap();
    assert_eq!(n.as_f64(), Some(119209290.0));
    let plan = op(&m, "chunkBytesFor", json!({ "access": "open", "sizeBytes": 1e300 })).unwrap();
    assert_eq!(plan.as_f64(), Some(8388608.0));
}
