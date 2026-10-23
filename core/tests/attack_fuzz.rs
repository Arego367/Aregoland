//! ATTACK: GARBAGE INPUT (Native-Umbau.md §6, N1 3640a). Everything that comes
//! from outside — message bodies, pre-key messages, keys, pickles from a
//! changed file — is fed random and mutated bytes. Nothing may panic (the
//! release build aborts on a panic: the app would die on one bad frame), and
//! nothing may read as a message or open a session.
//!
//! Deterministic (seeded); a red run names its seed and round.
//!
//! Runs as: cargo test --test attack_fuzz   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_fuzz.rs.patch — the pre-key parse
//!          unwraps instead of returning an error.

mod common;
use aregoland_core::olm::{message_from_parts, pre_key_identity_key, verify_ed25519, Account, Session};
use common::Rng;

const ROUNDS: usize = 3000;
const PICKLE_KEY: [u8; 32] = [5; 32];

fn mutate(rng: &mut Rng, base: &[u8]) -> Vec<u8> {
    let mut v = base.to_vec();
    match rng.below(4) {
        0 => {
            if !v.is_empty() {
                let i = rng.below(v.len());
                v[i] ^= 1 + rng.below(255) as u8;
            }
        }
        1 => v.truncate(rng.below(v.len() + 1)),
        2 => {
            let n = 1 + rng.below(16);
            v.extend(rng.bytes(n));
        }
        _ => {
            if !v.is_empty() {
                let i = rng.below(v.len());
                let n = rng.below(v.len() - i + 1);
                let junk = rng.bytes(n);
                v[i..i + n].copy_from_slice(&junk);
            }
        }
    }
    v
}

fn input(rng: &mut Rng, base: &[u8]) -> Vec<u8> {
    if rng.below(3) == 0 {
        let n = rng.below(300);
        rng.bytes(n)
    } else {
        mutate(rng, base)
    }
}

#[test]
fn messages_never_panic_nor_read() {
    let mut l = common::line();
    let normal = l.a.encrypt(b"vorlage").unwrap();
    let mut rng = Rng::new(0xA7E6_0001);
    for round in 0..ROUNDS {
        let body = input(&mut rng, &normal.body);
        let t = rng.below(3) as u32;
        let _ = message_from_parts(t, &body);
        let _ = pre_key_identity_key(&body);
        if body != normal.body {
            assert!(l.b.decrypt(t, &body).is_err(), "seed A7E60001 round {round}: garbage read as a message");
        }
    }
    assert_eq!(l.b.decrypt(normal.message_type, &normal.body).unwrap(), b"vorlage", "the line survived");
}

#[test]
fn pre_key_input_never_panics() {
    let l = common::line();
    let mut bob = Account::new();
    let alice_key = l.alice.curve25519_key();
    let mut rng = Rng::new(0xA7E6_0002);
    for round in 0..ROUNDS {
        let body = input(&mut rng, &l.first.1);
        let _ = pre_key_identity_key(&body);
        let _ = l.b.matches_pre_key(&body);
        if let Ok(inbound) = bob.create_inbound_session(&alice_key, &body) {
            panic!("seed A7E60002 round {round}: garbage opened a session ({} bytes out)", inbound.plaintext.len());
        }
    }
}

#[test]
fn keys_and_pickles_never_panic() {
    let l = common::line();
    let account_pickle = l.alice.pickle(&PICKLE_KEY).unwrap();
    let session_pickle = l.a.pickle(&PICKLE_KEY).unwrap();
    let key = l.bob.curve25519_key();
    let mut rng = Rng::new(0xA7E6_0003);
    for _ in 0..ROUNDS {
        let ap = String::from_utf8_lossy(&mutate(&mut rng, account_pickle.as_bytes())).into_owned();
        let sp = String::from_utf8_lossy(&mutate(&mut rng, session_pickle.as_bytes())).into_owned();
        let k = String::from_utf8_lossy(&mutate(&mut rng, key.as_bytes())).into_owned();
        let n = rng.below(40);
        let pk = rng.bytes(n);
        let _ = Account::from_pickle(&ap, &PICKLE_KEY);
        let _ = Account::from_pickle(&account_pickle, &pk);
        let _ = Session::from_pickle(&sp, &PICKLE_KEY);
        let _ = l.alice.create_outbound_session(&k, &k);
        let _ = verify_ed25519(&k, b"x", &k);
    }
}
