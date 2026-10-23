//! Shared setup of the core's attack tests (Native-Umbau.md §6, N1 3640a).
//! Each `attack_*.rs` is one attack with its own mutant under
//! `tests/mutants/core/tests/<file>.patch` (repo root): the mutant opens the
//! hole in `core/src/olm.rs` the test is there to catch, and the test goes red.
#![allow(dead_code)]

use aregoland_core::olm::{Account, Session};

pub struct Line {
    pub alice: Account,
    pub bob: Account,
    /// Alice's side, opened against Bob's bundle.
    pub a: Session,
    /// Bob's side, opened from Alice's first (pre-key) message.
    pub b: Session,
    /// That first message: (type, body).
    pub first: (u32, Vec<u8>),
}

/// Alice opens a line to Bob, the way two devices do after a bundle exchange,
/// and Bob answers once so both sides have turned the ratchet.
pub fn line() -> Line {
    let alice = Account::new();
    let mut bob = Account::new();
    let fallback = bob.generate_fallback_key().expect("fallback key");
    let mut a = alice.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
    let first = a.encrypt(b"erste").unwrap();
    assert_eq!(first.message_type, 0, "setup: the first message is a pre-key message");
    let inbound = bob.create_inbound_session(&alice.curve25519_key(), &first.body).unwrap();
    assert_eq!(inbound.plaintext, b"erste");
    let mut b = inbound.session;
    let reply = b.encrypt(b"antwort").unwrap();
    assert_eq!(a.decrypt(reply.message_type, &reply.body).unwrap(), b"antwort");
    Line { alice, bob, a, b, first: (first.message_type, first.body) }
}

/// Deterministic xorshift64* — the fuzz runs are the same on every run, so a
/// red one can be replayed by its seed. No crate needed.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed.max(1))
    }
    pub fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
    pub fn bytes(&mut self, n: usize) -> Vec<u8> {
        (0..n).map(|_| self.next() as u8).collect()
    }
}
