//! ATTACK: MLS REPLAY (Native-Umbau.md §6, N1 3640h). Someone who saw a group
//! message on the relay (`space-mls:` room) sends it again.
//!
//! 1. An application message is read once; the same bytes again are refused.
//! 2. A commit already merged is refused the second time, and the group stays
//!    in its epoch.
//! 3. A member's state saved after reading a message (what a thief of the
//!    device finds) does not read that message again.
//!
//! Runs as: cargo test --test attack_mls_replay   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_mls_replay.rs.patch — process
//!          works on a copy of the group, so reading does not use up the key.

use aregoland_core::mls::{MlsClient, Processed};

#[test]
fn group_messages_are_read_once() {
    let a = MlsClient::new("AL-A").unwrap();
    let b = MlsClient::new("AL-B").unwrap();
    let mut ga = a.create_group("haus").unwrap();
    let (_, welcome) = ga.add_members(&a, &[&b.key_package().unwrap()]).unwrap();
    let mut gb = b.join_from_welcome(&welcome).unwrap();

    let m = ga.encrypt(&a, b"einmal").unwrap();
    assert!(matches!(gb.process(&b, &m).unwrap(), Processed::Application { .. }));
    assert!(gb.process(&b, &m).is_err(), "the same message again is refused");

    let commit = ga.self_update(&a).unwrap();
    assert_eq!(gb.process(&b, &commit).unwrap(), Processed::Commit { epoch: 2, still_member: true });
    assert!(gb.process(&b, &commit).is_err(), "a merged commit again is refused");
    assert_eq!(gb.epoch(), 2);

    let m2 = ga.encrypt(&a, b"gestohlen").unwrap();
    assert!(matches!(gb.process(&b, &m2).unwrap(), Processed::Application { .. }));
    let stolen = MlsClient::import_state(&b.export_state().unwrap()).unwrap();
    let mut thief = stolen.load_group("haus").unwrap().unwrap();
    assert!(thief.process(&stolen, &m2).is_err(), "the saved state reads no message it already read");
}
