//! ATTACK: A KEY USED TWICE (Native-Umbau.md §6, N1 3640a). If two messages
//! were sealed under one message key, an eavesdropper could set them against
//! each other.
//!
//! 1. The same plaintext sent twice gives two different ciphertexts, each
//!    readable once.
//! 2. A session stored and reloaded between two sends does not send under the
//!    key it already used (the store keeps the advanced state).
//!
//! Runs as: cargo test --test attack_key_reuse   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_key_reuse.rs.patch — encrypt works
//!          on a copy of the session, so the chain never moves on.

mod common;
use aregoland_core::olm::Session;

const PICKLE_KEY: [u8; 32] = [9; 32];

#[test]
fn same_plaintext_twice_differs() {
    let mut l = common::line();
    let one = l.a.encrypt(b"gleich").unwrap();
    let two = l.a.encrypt(b"gleich").unwrap();
    assert_ne!(one.body, two.body, "two sends never share a ciphertext");
    assert_eq!(l.b.decrypt(one.message_type, &one.body).unwrap(), b"gleich");
    assert_eq!(l.b.decrypt(two.message_type, &two.body).unwrap(), b"gleich");
}

#[test]
fn reload_does_not_reuse_a_key() {
    let mut l = common::line();
    let one = l.a.encrypt(b"vor dem laden").unwrap();
    let mut reloaded = Session::from_pickle(&l.a.pickle(&PICKLE_KEY).unwrap(), &PICKLE_KEY).unwrap();
    let two = reloaded.encrypt(b"vor dem laden").unwrap();
    assert_ne!(one.body, two.body);
    assert_eq!(l.b.decrypt(one.message_type, &one.body).unwrap(), b"vor dem laden");
    assert_eq!(l.b.decrypt(two.message_type, &two.body).unwrap(), b"vor dem laden");
}
