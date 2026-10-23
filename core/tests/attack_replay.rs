//! ATTACK: REPLAY (Native-Umbau.md §6, N1 3640a). Someone who saw a message on
//! the wire sends it again, or steals the device state after it was read.
//!
//! 1. A message is read once; the same bytes again are refused.
//! 2. Forward secrecy: the session state stored after reading a message —
//!    what a thief of the device finds — cannot read that message any more,
//!    nor the first message of the line.
//! 3. Messages that arrive out of order are each read once, to their own
//!    plaintext, and none of them a second time. (Order itself is not a
//!    promise of the ratchet; the app orders by its own clocks.)
//!
//! Runs as: cargo test --test attack_replay   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_replay.rs.patch — decrypt works on
//!          a copy of the session, so reading does not use up the key.

mod common;
use aregoland_core::olm::Session;

const PICKLE_KEY: [u8; 32] = [3; 32];

#[test]
fn a_message_is_read_once() {
    let mut l = common::line();
    let m = l.a.encrypt(b"einmal").unwrap();
    assert_eq!(l.b.decrypt(m.message_type, &m.body).unwrap(), b"einmal");
    assert!(l.b.decrypt(m.message_type, &m.body).is_err(), "the same message again is refused");
    let next = l.a.encrypt(b"weiter").unwrap();
    assert_eq!(l.b.decrypt(next.message_type, &next.body).unwrap(), b"weiter", "the line still works");
}

#[test]
fn stolen_state_reads_no_old_message() {
    let mut l = common::line();
    let captured: Vec<_> = (0..3).map(|i| l.a.encrypt(format!("alt {i}").as_bytes()).unwrap()).collect();
    for (i, m) in captured.iter().enumerate() {
        assert_eq!(l.b.decrypt(m.message_type, &m.body).unwrap(), format!("alt {i}").as_bytes());
    }
    let stolen = l.b.pickle(&PICKLE_KEY).unwrap();
    let mut thief = Session::from_pickle(&stolen, &PICKLE_KEY).unwrap();
    for m in &captured {
        assert!(thief.decrypt(m.message_type, &m.body).is_err(), "a read message stays closed to a later state");
    }
    assert!(thief.decrypt(l.first.0, &l.first.1).is_err(), "so does the first message");
}

#[test]
fn out_of_order_each_once() {
    let mut l = common::line();
    let ms: Vec<_> = (0..5).map(|i| l.a.encrypt(format!("nr {i}").as_bytes()).unwrap()).collect();
    for i in [3usize, 0, 4, 1, 2] {
        assert_eq!(l.b.decrypt(ms[i].message_type, &ms[i].body).unwrap(), format!("nr {i}").as_bytes());
    }
    for m in &ms {
        assert!(l.b.decrypt(m.message_type, &m.body).is_err(), "no message of the batch a second time");
    }
}
