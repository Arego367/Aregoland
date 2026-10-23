//! ATTACK: WRONG SENDER AND WRONG LINE (Native-Umbau.md §6, N1 3640a).
//!
//! 1. A first message from Mallory, presented as coming from Alice (the
//!    caller hands in the identity key it learned for Alice), opens nothing.
//! 2. A message of one line is refused on another line, even between the same
//!    two accounts (a second session).
//! 3. A new line is not mistaken for the old one: `matches_pre_key` holds only
//!    for the session the pre-key message made.
//! 4. A forged bundle signature is refused.
//!
//! Runs as: cargo test --test attack_identity   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_identity.rs.patch — the inbound
//!          session takes the identity key out of the message instead of the
//!          one the caller learned.

mod common;
use aregoland_core::olm::{verify_ed25519, Account};

#[test]
fn foreign_first_message_opens_nothing() {
    let alice = Account::new();
    let mallory = Account::new();
    let mut bob = Account::new();
    let fallback = bob.generate_fallback_key().unwrap();
    let mut m = mallory.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
    let first = m.encrypt(b"ich bin alice").unwrap();
    assert!(
        bob.create_inbound_session(&alice.curve25519_key(), &first.body).is_err(),
        "Mallory's first message under Alice's learned key is refused"
    );
}

#[test]
fn another_line_reads_nothing() {
    let mut one = common::line();
    let fallback = one.bob.generate_fallback_key().unwrap();
    let mut a2 = one.alice.create_outbound_session(&one.bob.curve25519_key(), &fallback).unwrap();
    let f2 = a2.encrypt(b"zweite leitung").unwrap();
    let mut b2 = one.bob.create_inbound_session(&one.alice.curve25519_key(), &f2.body).unwrap().session;
    assert_ne!(b2.session_id(), one.b.session_id());
    let m = one.a.encrypt(b"nur fuer leitung eins").unwrap();
    assert!(b2.decrypt(m.message_type, &m.body).is_err(), "line two cannot read line one");
    assert_eq!(one.b.decrypt(m.message_type, &m.body).unwrap(), b"nur fuer leitung eins");
    assert!(one.b.matches_pre_key(&one.first.1));
    assert!(!one.b.matches_pre_key(&f2.body), "the new line's first message is not the old line's");
    assert!(b2.matches_pre_key(&f2.body));
    assert!(!b2.matches_pre_key(b"garbage"));
}

#[test]
fn forged_bundle_signature_refused() {
    let bob = Account::new();
    let mallory = Account::new();
    let bundle = b"fallback-key-bytes";
    let forged = mallory.sign(bundle);
    assert!(!verify_ed25519(&bob.ed25519_key(), bundle, &forged), "Mallory's signature is not Bob's");
    assert!(!verify_ed25519(&bob.ed25519_key(), bundle, "kein-base64"), "garbage is no signature");
    assert!(!verify_ed25519("kein-schluessel", bundle, &bob.sign(bundle)), "garbage is no key");
    assert!(verify_ed25519(&bob.ed25519_key(), bundle, &bob.sign(bundle)));
}
