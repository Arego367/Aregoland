//! Attacks on the joined key's proof and the DER reading (3906d). A joining
//! device that names a key it does not hold would make the scanning device
//! (a child's, say) seal its reports for a stranger (1989y); a WebAuthn
//! signature in a second spelling is a second message from one signature (the
//! web's `derToRawSignatureP256` mirrors the core's rule tested here).
//! What an attacker controls: the named key, the proof (forged, replayed for
//! another pairing, of another key, in another DER spelling, over-long), and
//! extra members.

use std::sync::Arc;

use aregoland_core::crypto::{self, P256Secret};
use aregoland_core::formats::account::{der_to_raw_p256, joined_key_proof_data, public_jwk, sign_data};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SCANNER: &str = "0123456789abcdef01234567";
const TARGET: &str = "fedcba9876543210fedcba98";
const JOINED: &str = "aaaabbbbccccddddeeeeffff";

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

fn holds(m: &AppModel, scanner: &str, target: &str, joined: &str, key: &Value, proof: Value) -> bool {
    m.query(Card::Account, json!({ "pairing": { "q": "joinedHolds", "scanner": scanner, "qrTarget": target, "joined": joined, "key": key, "proof": proof } })).unwrap() == json!(true)
}

#[test]
fn only_the_named_keys_own_proof_for_this_pairing_holds() {
    let m = model();
    let mine = P256Secret::generate().unwrap();
    let other = P256Secret::generate().unwrap();
    let key = public_jwk(&mine.public());
    let proof = sign_data(&mine, &joined_key_proof_data(SCANNER, TARGET, JOINED));
    assert!(holds(&m, SCANNER, TARGET, JOINED, &key, json!(proof)));
    // A stranger's key named with my proof, my key with a stranger's proof.
    assert!(!holds(&m, SCANNER, TARGET, JOINED, &public_jwk(&other.public()), json!(proof)));
    assert!(!holds(&m, SCANNER, TARGET, JOINED, &key, json!(sign_data(&other, &joined_key_proof_data(SCANNER, TARGET, JOINED)))));
    // Replayed for another pairing: another scanner, target or joined id.
    assert!(!holds(&m, TARGET, SCANNER, JOINED, &key, json!(proof)));
    assert!(!holds(&m, SCANNER, JOINED, JOINED, &key, json!(proof)));
    assert!(!holds(&m, SCANNER, TARGET, SCANNER, &key, json!(proof)));
    // A proof that is no text, a key that is no P-256 key.
    for p in [json!(null), json!(5), json!([proof.clone()]), json!({ "s": proof.clone() }), json!(""), json!("WA1:")] {
        assert!(!holds(&m, SCANNER, TARGET, JOINED, &key, p.clone()), "{p}");
    }
    for k in [json!(null), json!("key"), json!({}), json!({ "kty": "EC", "crv": "P-384", "x": key["x"], "y": key["y"] })] {
        assert!(!holds(&m, SCANNER, TARGET, JOINED, &k, json!(proof)), "{k}");
    }
}

#[test]
fn over_long_input_holds_nothing() {
    let m = model();
    let mine = P256Secret::generate().unwrap();
    let key = public_jwk(&mine.public());
    assert!(!holds(&m, SCANNER, TARGET, JOINED, &key, json!("A".repeat(4 << 20))));
    assert!(!holds(&m, SCANNER, TARGET, JOINED, &key, json!(format!("WA1:{}", "A".repeat(4 << 20)))));
}

#[test]
fn der_spellings_other_than_the_minimal_one_are_none() {
    let raw = |der: &[u8]| der_to_raw_p256(der).map_or(Value::Null, |r| json!(crypto::b64(&r)));
    let r = [0x11u8; 32];
    let s = [0x22u8; 32];
    let int = |v: &[u8]| [vec![0x02, v.len() as u8], v.to_vec()].concat();
    let body = [int(&r), int(&s)].concat();
    let minimal = [vec![0x30, body.len() as u8], body.clone()].concat();
    assert!(raw(&minimal).is_string());
    for bad in [
        [vec![0x30, 0x81, body.len() as u8], body.clone()].concat(),            // long-form length
        [minimal.clone(), vec![0]].concat(),                                     // a byte after it
        [vec![0x30, body.len() as u8 + 1], vec![0x02, 33, 0], r.to_vec(), int(&s)].concat(), // superfluous zero
        [vec![0x30, body.len() as u8 - 1], body.clone()].concat(),              // wrong sequence length
        [vec![0x30, 68], int(&[0x80u8; 32]), int(&s)].concat(),                // negative r
        [vec![0x30, 70], int(&[0x11u8; 33]), int(&s)].concat(),                // 33 value bytes
        vec![0x30, 0],                                                          // empty
        vec![0u8; 300],                                                         // garbage
    ] {
        assert_eq!(raw(&bad), Value::Null, "{bad:02x?}");
    }
}
