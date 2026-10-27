//! Attacks on the web's stored MLS forms as the core opens them (3901a):
//! a ts-mls group record and a key package bag value (`mls-legacy.json`),
//! and the core's own stored forms through `mls::ops`.
//!
//! * forged — a record with bytes changed or cut is refused, or opens into a
//!   group that reads nothing as other content (1 200 seeded rounds, no
//!   panic); a ts-mls tree whose leaf signature was changed is refused; a bag
//!   value whose keys are not the key package's is refused;
//! * replayed — an opened record reads no message the device read before it
//!   was stored, and a late message only once;
//! * foreign — a record, Welcome or GroupInfo of another house is refused,
//!   and a bag value is refused beside another device's key package;
//! * over-long — a record, a bag value, a message or a batch past its bound
//!   is refused before it is read;
//! * removed — a record of a group the device was removed from does not
//!   open, and a removed device's resync answers „removed", never a rejoin.
//!
//! Runs as: cargo test --test attack_mls_legacy   (in core/)
//! Mutant:  tests/mutants/core/tests/attack_mls_legacy.rs.patch — the
//!          import takes any group state (the active check removed).

use aregoland_core::mls::{self, ops, Processed};
use serde_json::Value;

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/");

fn doc() -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{DIR}mls-legacy.json")).unwrap()).unwrap()
}
fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn b64(s: &str) -> Vec<u8> {
    aregoland_core::crypto::b64_decode(s).unwrap()
}
fn record(d: &Value, who: &str) -> Vec<u8> {
    b64(d["records"][who]["encodedState"].as_str().unwrap())
}
const SPACE: &str = "alt-haus";

/// A small seeded stream (xorshift), so the rounds repeat.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
}

#[test]
fn a_forged_record_never_reads_as_other_content() {
    let d = doc();
    let good = record(&d, "bob");
    let late: Vec<(Vec<u8>, String)> = d["late"].as_array().unwrap().iter().map(|m| (unhex(m["hex"].as_str().unwrap()), m["text"].as_str().unwrap().to_string())).collect();
    let mut rng = Rng(0x0003_901a);
    let mut opened = 0;
    for round in 0..1200 {
        let mut bad = good.clone();
        match round % 3 {
            0 => {
                let i = (rng.next() as usize) % bad.len();
                bad[i] ^= 1 << (rng.next() % 8);
            }
            1 => bad.truncate((rng.next() as usize) % bad.len()),
            _ => {
                let i = (rng.next() as usize) % bad.len();
                bad.insert(i, rng.next() as u8);
            }
        }
        let Ok((state, _)) = ops::group_open(&bad, SPACE) else { continue };
        opened += 1;
        for (m, text) in &late {
            if let Ok((_, Processed::Application { plaintext, .. })) = ops::process(&state, SPACE, m) {
                assert_eq!(&plaintext, text.as_bytes(), "round {round}: a forged record read other content");
            }
        }
    }
    // Most changes are refused at once; the ones that open (a changed byte in
    // a secret of another leaf, say) still read nothing false.
    assert!(opened < 1200);
}

#[test]
fn a_forged_tree_or_bag_value_is_refused() {
    let d = doc();
    let good = record(&d, "bob");
    // Bob's leaf in the record's tree is his key package's leaf node (he
    // only spoke): its signature (64 bytes, just before the package's empty
    // extensions and its own signature) stands in the record once. Changed,
    // the tree does not verify and the record does not open.
    let kp = b64(d["records"]["bob"]["encodedKeyPackage"].as_str().unwrap());
    let sig = &kp[kp.len() - 130..kp.len() - 66];
    let at = good.windows(64).position(|w| w == sig).expect("Bob's leaf signature in the record");
    let mut forged_tree = good.clone();
    forged_tree[at + 7] ^= 0x20;
    assert!(ops::group_open(&forged_tree, SPACE).is_err(), "a tree with a forged leaf signature must not open");
    let mut removed = good.clone();
    let tail = b"\x06active";
    assert_eq!(&removed[removed.len() - tail.len()..], tail);
    removed.truncate(removed.len() - tail.len());
    removed.extend_from_slice(b"\x10removedFromGroup");
    assert!(ops::group_open(&removed, SPACE).is_err(), "a removed group's record must not open");
    // A bag value beside another device's key package.
    let erin = &d["erin"];
    let bob_kp = b64(d["records"]["bob"]["encodedKeyPackage"].as_str().unwrap());
    assert!(ops::private_open(&bob_kp, erin["bagValue"].as_str().unwrap()).is_err());
    // A bag value with one key changed.
    let raw = b64(erin["bagValue"].as_str().unwrap());
    let mut v: Value = serde_json::from_slice(&raw).unwrap();
    let mut hpke = b64(v["hpkePrivateKey"].as_str().unwrap());
    hpke[10] ^= 1; // not byte 0: X25519 clamps its low bits, a flip there is the same key
    v["hpkePrivateKey"] = Value::String(aregoland_core::crypto::b64(&hpke));
    let forged = aregoland_core::crypto::b64(serde_json::to_string(&v).unwrap().as_bytes());
    assert!(ops::private_open(&unhex(erin["keyPackageHex"].as_str().unwrap()), &forged).is_err());
    // A core private state beside a key package it does not hold.
    let mine = ops::key_packages("AL-ALT-E", 1).unwrap().remove(0);
    let other = ops::key_packages("AL-ALT-E", 1).unwrap().remove(0);
    assert!(ops::private_open(&other.public, &aregoland_core::crypto::b64(&mine.private)).is_err());
    assert!(ops::private_open(&mine.public, &aregoland_core::crypto::b64(&mine.private)).is_ok());
}

#[test]
fn an_opened_record_reads_nothing_twice() {
    let d = doc();
    let (state, legacy) = ops::group_open(&record(&d, "bob"), SPACE).unwrap();
    assert!(legacy);
    let late = unhex(d["late"][0]["hex"].as_str().unwrap());
    let (after, p) = ops::process(&state, SPACE, &late).unwrap();
    assert!(matches!(p, Processed::Application { .. }));
    let after = after.unwrap();
    assert!(ops::process(&after.state, SPACE, &late).is_err(), "a late message read twice");
    // The message Bob read before his record is not read again.
    let before = unhex(d["readBefore"][0]["hex"].as_str().unwrap());
    assert!(ops::process(&state, SPACE, &before).is_err(), "a message read before the record read again");
    let (state2, _) = ops::group_open(&record(&d, "bob"), SPACE).unwrap();
    let opened = ops::group_open(&state2, SPACE).unwrap();
    assert!(!opened.1, "a core state opens as itself");
    assert_eq!(opened.0, state2);
}

#[test]
fn foreign_houses_are_refused() {
    let d = doc();
    let rec = record(&d, "bob");
    assert!(ops::group_open(&rec, "anderes-haus").is_err());
    let (state, _) = ops::group_open(&rec, SPACE).unwrap();
    assert!(ops::process(&state, "anderes-haus", &unhex(d["late"][0]["hex"].as_str().unwrap())).is_err());
    // A Welcome of the old house, taken for another house.
    let erin = &d["erin"];
    let private = ops::private_open(&unhex(erin["keyPackageHex"].as_str().unwrap()), erin["bagValue"].as_str().unwrap()).unwrap();
    assert!(ops::join(&private, &unhex(erin["welcomeHex"].as_str().unwrap()), "anderes-haus").is_err());
    assert!(ops::join(&private, &unhex(erin["welcomeHex"].as_str().unwrap()), SPACE).is_ok());
    // A GroupInfo of another house.
    let kp = ops::key_packages("AL-X", 1).unwrap().remove(0);
    let other = ops::found(&kp.private, "anderes-haus").unwrap();
    let (gi, _) = ops::group_info(&other.state, "anderes-haus").unwrap();
    assert!(ops::resync(&state, SPACE, &gi).is_err());
}

#[test]
fn over_long_input_is_refused_before_it_is_read() {
    let big = vec![0u8; mls::MAX_LEGACY_STATE + 1];
    let mut legacy_head = big.clone();
    legacy_head[1] = 1;
    assert!(ops::group_open(&legacy_head, SPACE).is_err());
    assert!(ops::private_open(b"x", &"A".repeat(4096)).is_err());
    let kp = ops::key_packages("AL-X", 1).unwrap().remove(0);
    let g = ops::found(&kp.private, SPACE).unwrap();
    assert!(ops::process(&g.state, SPACE, &vec![0u8; ops::MAX_MESSAGE + 1]).is_err());
    assert!(ops::encrypt(&g.state, SPACE, &vec![0u8; ops::MAX_MESSAGE + 1]).is_err());
    assert!(ops::key_packages("AL-X", ops::MAX_BATCH + 1).is_err());
    assert!(ops::remove(&g.state, SPACE, &vec!["AL-Y".to_string(); ops::MAX_CHANGE + 1]).is_err());
}

#[test]
fn a_removed_device_resyncs_into_removed_not_back_in() {
    let a_kp = ops::key_packages("AL-A", 1).unwrap().remove(0);
    let b_kp = ops::key_packages("AL-B", 1).unwrap().remove(0);
    let c_kp = ops::key_packages("AL-C", 1).unwrap().remove(0);
    let a = ops::found(&a_kp.private, SPACE).unwrap();
    let added = ops::add(&a.state, SPACE, &[b_kp.public.clone(), c_kp.public.clone()]).unwrap();
    let welcome = added.welcome.unwrap();
    let b = ops::join(&b_kp.private, &welcome, SPACE).unwrap();
    let c = ops::join(&c_kp.private, &welcome, SPACE).unwrap();
    // C misses its own removal and a later commit; then it asks to catch up.
    let removed = ops::remove(&added.after.state, SPACE, &["AL-C".to_string()]).unwrap().unwrap();
    let later = ops::add(&removed.after.state, SPACE, &[]).unwrap();
    let (gi, _) = ops::group_info(&later.after.state, SPACE).unwrap();
    assert!(matches!(ops::resync(&c.state, SPACE, &gi).unwrap(), ops::Resynced::SelfRemoved));
    // B missed the same two commits and is still a member: it catches up.
    let ops::Resynced::Joined { after, commit } = ops::resync(&b.state, SPACE, &gi).unwrap() else { panic!("B must catch up") };
    assert_eq!(after.info.members.iter().filter(|m| *m == "AL-B").count(), 1, "the old leaf is gone");
    let (a_after, p) = ops::process(&later.after.state, SPACE, &commit).unwrap();
    assert!(matches!(p, Processed::Commit { still_member: true, .. }));
    let (_, msg) = ops::encrypt(&after.state, SPACE, b"wieder da").unwrap();
    assert!(matches!(ops::process(&a_after.unwrap().state, SPACE, &msg).unwrap().1, Processed::Application { .. }));
    // A GroupInfo that is not ahead does nothing.
    assert!(matches!(ops::resync(&later.after.state, SPACE, &gi).unwrap(), ops::Resynced::NotAhead));
    // The removal itself, read by C live: C learns it is out, no state left.
    let (none, p) = ops::process(&c.state, SPACE, &removed.commit).unwrap();
    assert!(none.is_none());
    assert!(matches!(p, Processed::Commit { still_member: false, .. }));
}
