//! ATTACK: A REMOVED DEVICE (Native-Umbau.md §6, N1 3640h). A member removed
//! from a house — a lost phone taken out, a person who left — keeps its state.
//!
//! 1. After its removal (one device alone, the case ts-mls 1.6.2 gets wrong,
//!    cover 3645) it reads no message of the new epoch, and no message of any
//!    later one.
//! 2. It learns it was removed (`still_member` false).
//! 3. Its saved state, loaded again, reads nothing new either.
//!
//! Runs as: cargo test --test attack_mls_removed   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_mls_removed.rs.patch — removal by
//!          device id removes nobody (the id compare is inverted away).

use aregoland_core::mls::{MlsClient, Processed};

#[test]
fn removed_device_reads_nothing_new() {
    let a = MlsClient::new("AL-A").unwrap();
    let b = MlsClient::new("AL-B").unwrap();
    let c = MlsClient::new("AL-C").unwrap();
    let mut ga = a.create_group("haus").unwrap();
    let (_, welcome) = ga.add_members(&a, &[&b.key_package().unwrap(), &c.key_package().unwrap()]).unwrap();
    let mut gb = b.join_from_welcome(&welcome).unwrap();
    let mut gc = c.join_from_welcome(&welcome).unwrap();

    let commit = ga.remove_members(&a, &["AL-C"]).unwrap();
    assert_eq!(ga.members(), ["AL-A", "AL-B"]);
    assert_eq!(gb.process(&b, &commit).unwrap(), Processed::Commit { epoch: 2, still_member: true });
    let saved = c.export_state().unwrap();
    assert_eq!(gc.process(&c, &commit).unwrap(), Processed::Commit { epoch: 2, still_member: false });
    assert!(!gc.is_active());

    let m = ga.encrypt(&a, b"nach dem Entfernen").unwrap();
    assert!(matches!(gb.process(&b, &m).unwrap(), Processed::Application { .. }));
    assert!(gc.process(&c, &m).is_err(), "the removed device reads nothing of the new epoch");

    let up = ga.self_update(&a).unwrap();
    gb.process(&b, &up).unwrap();
    let later = ga.encrypt(&a, b"noch spaeter").unwrap();
    assert!(gc.process(&c, &later).is_err(), "nor of a later one");

    let old = MlsClient::import_state(&saved).unwrap();
    let mut g_old = old.load_group("haus").unwrap().unwrap();
    assert!(g_old.process(&old, &m).is_err(), "its saved state reads nothing new");
}
