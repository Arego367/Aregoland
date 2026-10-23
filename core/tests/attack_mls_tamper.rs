//! ATTACK: MLS TAMPER (Native-Umbau.md §6, N1 3640h). Someone on the path
//! changes a group message or a commit.
//!
//! 1. Every changed byte of an application message: refused, or (where the
//!    TLS framing makes the change meaningless) the very same plaintext —
//!    never other content.
//! 2. Every cut of a commit is refused and leaves the group in its epoch.
//! 3. A message of another group (another house) is refused.
//!
//! Runs as: cargo test --test attack_mls_tamper   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_mls_tamper.rs.patch — a message
//!          that fails is handed out as its raw bytes.

use aregoland_core::mls::{MlsClient, Processed};

fn pair(space: &str) -> (MlsClient, MlsClient, aregoland_core::mls::Group, aregoland_core::mls::Group) {
    let a = MlsClient::new("AL-A").unwrap();
    let b = MlsClient::new("AL-B").unwrap();
    let mut ga = a.create_group(space).unwrap();
    let (_, welcome) = ga.add_members(&a, &[&b.key_package().unwrap()]).unwrap();
    let gb = b.join_from_welcome(&welcome).unwrap();
    (a, b, ga, gb)
}

#[test]
fn changed_messages_never_read_as_other_content() {
    let (a, b, mut ga, _) = pair("haus");
    let m = ga.encrypt(&a, b"unveraendert").unwrap();
    let before = b.export_state().unwrap();
    for i in 0..m.len() {
        let mut x = m.clone();
        x[i] ^= 0x01;
        let c = MlsClient::import_state(&before).unwrap();
        let mut g = c.load_group("haus").unwrap().unwrap();
        if let Ok(Processed::Application { plaintext, .. }) = g.process(&c, &x) {
            assert_eq!(plaintext, b"unveraendert", "byte {i} changed reads as other content");
        }
    }
}

#[test]
fn cut_commits_are_refused() {
    let (a, b, mut ga, mut gb) = pair("haus");
    let commit = ga.self_update(&a).unwrap();
    for n in 0..commit.len() {
        assert!(gb.process(&b, &commit[..n]).is_err(), "commit cut to {n} bytes is refused");
    }
    assert_eq!(gb.epoch(), 1);
    assert!(matches!(gb.process(&b, &commit).unwrap(), Processed::Commit { epoch: 2, .. }));
}

#[test]
fn another_houses_message_is_refused() {
    let (a, _, mut ga, _) = pair("haus-eins");
    let (_, b2, _, mut gb2) = pair("haus-zwei");
    let m = ga.encrypt(&a, b"nur fuer haus eins").unwrap();
    assert!(gb2.process(&b2, &m).is_err());
}
