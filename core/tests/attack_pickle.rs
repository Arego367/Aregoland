//! ATTACK: THE STORED STATE (Native-Umbau.md §6, N1 3640a). A lost phone, a
//! copied backup or a raw read of the app's files gives the attacker the
//! pickles, not the key the platform keystore holds.
//!
//! 1. A pickle opens only with its exact 32-byte key: another key, a shorter,
//!    a longer or an empty one is refused, and none is made under a short key.
//! 2. The pickle text holds no plaintext of the line and not even the public
//!    identity key in the clear: the whole pickle is sealed.
//! 3. A changed pickle does not open.
//!
//! Runs as: cargo test --test attack_pickle   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_pickle.rs.patch — a pickle key of
//!          the wrong length is padded or cut to 32 bytes instead of refused.

mod common;
use aregoland_core::olm::{Account, Session};

const KEY: [u8; 32] = [0x42; 32];

#[test]
fn only_the_exact_key_opens() {
    let l = common::line();
    let ap = l.alice.pickle(&KEY).unwrap();
    let sp = l.a.pickle(&KEY).unwrap();
    assert!(Account::from_pickle(&ap, &KEY).is_ok());
    let mut other = KEY;
    other[31] ^= 1;
    let longer = [KEY.as_slice(), &[0x42]].concat();
    for bad in [&other[..], &KEY[..31], &longer[..], &[][..]] {
        assert!(Account::from_pickle(&ap, bad).is_err(), "account pickle opened with a {}-byte wrong key", bad.len());
        assert!(Session::from_pickle(&sp, bad).is_err(), "session pickle opened with a {}-byte wrong key", bad.len());
    }
    assert!(l.alice.pickle(&KEY[..31]).is_err(), "no pickle is made under a short key");
}

#[test]
fn pickle_holds_nothing_in_the_clear() {
    let mut l = common::line();
    let secret = b"GEHEIMER-KLARTEXT-3640";
    let m = l.a.encrypt(secret).unwrap();
    assert_eq!(l.b.decrypt(m.message_type, &m.body).unwrap(), secret);
    for p in [l.a.pickle(&KEY).unwrap(), l.b.pickle(&KEY).unwrap(), l.alice.pickle(&KEY).unwrap()] {
        assert!(!p.contains("GEHEIMER"), "plaintext in a pickle");
        assert!(!p.contains(&l.alice.curve25519_key()), "the identity key stands readable in a pickle");
        assert!(!p.contains('{'), "a pickle is not plain JSON");
    }
}

#[test]
fn changed_pickle_does_not_open() {
    let l = common::line();
    let ap = l.alice.pickle(&KEY).unwrap();
    let mut bytes = ap.into_bytes();
    let mid = bytes.len() / 2;
    bytes[mid] = if bytes[mid] == b'A' { b'B' } else { b'A' };
    assert!(Account::from_pickle(&String::from_utf8(bytes).unwrap(), &KEY).is_err());
}
