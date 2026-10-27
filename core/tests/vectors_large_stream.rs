//! Large-file streaming against the web app's vectors (large-stream.json,
//! 3835aj card 10; writer `scripts/native-shared/vectors/large-stream.ts`,
//! written before the web ran them on the core): the running SHA-256 over
//! inputs fed whole, byte by byte and in uneven pieces, the spent hasher's
//! refusals, and every range case's core call with the answer as the web's
//! `JSON.stringify` gave it.

use std::sync::Arc;

use aregoland_core::cards::cloud::stream::Sha256Stream;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/large-stream.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn bytes_of(n: usize) -> Vec<u8> {
    (0..n).map(|i| ((i * 31 + 7) % 251) as u8).collect()
}

#[test]
fn the_running_hash_is_one_value_however_it_is_fed() {
    let v = vectors();
    let hashes = v["hashes"].as_array().unwrap();
    assert!(hashes.len() > 20);
    for h in hashes {
        let n = h["length"].as_u64().unwrap() as usize;
        let bytes = bytes_of(n);
        let mut s = Sha256Stream::default();
        let mut off = 0;
        for p in h["pieces"].as_array().unwrap() {
            let p = p.as_u64().unwrap() as usize;
            // `subarray` clamps at the input's end, as the writer's pieces may run past it.
            s.update(&bytes[off.min(n)..(off + p).min(n)]).unwrap();
            off += p;
        }
        if off < n {
            s.update(&bytes[off..]).unwrap();
        }
        assert_eq!(s.bytes_read(), h["bytesRead"].as_f64().unwrap(), "bytes read, {n}");
        assert_eq!(json!(s.digest_hex().unwrap()), h["hex"], "{n} bytes in {:?}", h["pieces"]);
    }
    let a = &v["afterSpent"];
    let mut spent = Sha256Stream::default();
    spent.update(&bytes_of(5)).unwrap();
    assert_eq!(json!(spent.digest_hex().unwrap()), a["hex"]);
    assert_eq!(json!(spent.digest_hex().unwrap_err()), a["second"]);
    assert_eq!(json!(spent.update(&[0]).unwrap_err()), a["more"]);
}

#[test]
fn every_range_case_on_the_core() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    let cases = v["cases"].as_array().unwrap();
    assert!(cases.len() > 100);
    for c in cases {
        let got = m.query(Card::Cloud, json!({ "streamRules": c["call"] })).unwrap_or_else(|e| panic!("{}: {e:?}", c["name"]));
        let text = match got {
            Value::String(t) => t,
            other => other.to_string(),
        };
        assert_eq!(json!(text), c["ret"], "{}", c["name"]);
    }
}
