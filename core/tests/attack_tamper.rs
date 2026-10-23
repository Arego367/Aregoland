//! ATTACK: TAMPER AND CUT (Native-Umbau.md §6, N1 3640a). Someone on the path
//! changes a message, cuts it short, or relabels its type.
//!
//! 1. A single flipped bit in a normal message never reads as anything but
//!    the true plaintext — almost every one is refused.
//! 2. Every cut (each shorter prefix) and an added byte are refused.
//! 3. A normal message sent as a pre-key message, an unknown type, and the
//!    first message sent as a normal one are refused.
//! 4. A changed byte in the first (pre-key) message never opens a session
//!    with other content.
//! None of these hands bytes out as if they were the plaintext.
//!
//! Measured 23.10.2026 (vodozemac 0.11.1): Olm's MAC is taken over the
//! message's fields as vodozemac re-encodes them, not over the bytes as they
//! came. A flipped bit that only turns a protobuf field tag into an unknown
//! field (bit 283 of a normal message: the chain index tag, whose value is 0
//! and so the default) leaves the fields the same, and the message reads —
//! to the same plaintext, once. Nothing about the content can be changed that
//! way; the test pins exactly that and no more.
//!
//! Runs as: cargo test --test attack_tamper   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_tamper.rs.patch — a failed decrypt
//!          falls back to handing the body out as it came.

mod common;
use aregoland_core::olm::{Account, Session};

const PICKLE_KEY: [u8; 32] = [1; 32];

#[test]
fn no_flipped_bit_changes_the_content() {
    let mut l = common::line();
    let m = l.a.encrypt(b"unveraendert").unwrap();
    let before = l.b.pickle(&PICKLE_KEY).unwrap();
    let mut read = 0;
    for i in 0..m.body.len() * 8 {
        let mut body = m.body.clone();
        body[i / 8] ^= 1 << (i % 8);
        // Each try on the state before it, so one accepted variant does not
        // hide the next.
        let mut b = Session::from_pickle(&before, &PICKLE_KEY).unwrap();
        if let Ok(plain) = b.decrypt(m.message_type, &body) {
            assert_eq!(plain, b"unveraendert", "bit {i} flipped reads as other content");
            read += 1;
        }
    }
    assert!(read * 50 < m.body.len() * 8, "{read} of {} flipped bits read at all", m.body.len() * 8);
    assert_eq!(l.b.decrypt(m.message_type, &m.body).unwrap(), b"unveraendert", "the true message still reads");
}

#[test]
fn every_cut_is_refused() {
    let mut l = common::line();
    let m = l.a.encrypt(b"ganz").unwrap();
    for n in 0..m.body.len() {
        assert!(l.b.decrypt(m.message_type, &m.body[..n]).is_err(), "cut to {n} bytes is refused");
    }
    let mut longer = m.body.clone();
    longer.push(0);
    assert!(l.b.decrypt(m.message_type, &longer).is_err(), "a byte added is refused");
    assert_eq!(l.b.decrypt(m.message_type, &m.body).unwrap(), b"ganz");
}

#[test]
fn relabelled_type_is_refused() {
    let mut l = common::line();
    let m = l.a.encrypt(b"typ").unwrap();
    assert_eq!(m.message_type, 1);
    assert!(l.b.decrypt(0, &m.body).is_err(), "a normal message as pre-key is refused");
    assert!(l.b.decrypt(7, &m.body).is_err(), "an unknown type is refused");
    assert!(l.b.decrypt(1, &l.first.1).is_err(), "the first message as a normal one is refused");
}

#[test]
fn changed_first_message_opens_nothing() {
    let alice = Account::new();
    let mut bob = Account::new();
    let fallback = bob.generate_fallback_key().unwrap();
    let mut a = alice.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
    let first = a.encrypt(b"hallo").unwrap();
    for i in 0..first.body.len() {
        let mut body = first.body.clone();
        body[i] ^= 0x40;
        if let Ok(inbound) = bob.create_inbound_session(&alice.curve25519_key(), &body) {
            assert_eq!(inbound.plaintext, b"hallo", "byte {i} changed opened a session with other content");
        }
    }
    let ok = bob.create_inbound_session(&alice.curve25519_key(), &first.body).unwrap();
    assert_eq!(ok.plaintext, b"hallo");
}
