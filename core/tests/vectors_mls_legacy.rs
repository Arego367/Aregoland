//! The web's stored MLS forms of the ts-mls days, opened by the core (3901a,
//! card 0.132): `native/shared/generated/vectors/mls-legacy.json`, written
//! by `scripts/native-shared/vectors/mls-legacy.ts` with ts-mls 1.6.4.
//!
//! Bob's group record opens as an openmls group at the same epoch with the
//! same members; he reads Carol's two messages he had skipped before the
//! record (their keys came along), the line after it (a message, the commit
//! that adds Erin, a message in the new epoch). Erin's bag value opens and
//! joins from Alice's Welcome. Alice's record gives the house cloud's file key
//! ts-mls gave. Alice's record, opened, speaks to opened Bob.
//!
//! Runs as: cargo test --test vectors_mls_legacy   (in core/)
//! Mutant:  tests/mutants/core/tests/vectors_mls_legacy.rs.patch — the
//!          skipped generations are not carried, so Bob's late reads fail.

use aregoland_core::mls::{self, Processed};
use serde_json::Value;

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/");

fn read(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{DIR}{name}")).expect("vector file")).unwrap()
}

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn b64(s: &str) -> Vec<u8> {
    aregoland_core::crypto::b64_decode(s).unwrap()
}

fn space_of(doc: &Value) -> String {
    doc["groupId"].as_str().unwrap().trim_start_matches("aregoland-space:").to_string()
}

#[test]
fn bobs_record_reads_on() {
    let doc = read("mls-legacy.json");
    let state = b64(doc["records"]["bob"]["encodedState"].as_str().unwrap());
    assert!(mls::is_legacy_state(&state));
    let bob = mls::import_group_state(&state).unwrap();
    assert_eq!(bob.device_id(), "AL-ALT-B");
    let mut g = bob.load_group(&space_of(&doc)).unwrap().expect("the group is in the opened state");
    assert_eq!(g.epoch(), doc["records"]["bob"]["epoch"].as_u64().unwrap());
    assert_eq!(g.members(), ["AL-ALT-A", "AL-ALT-B", "AL-ALT-C"]);
    for m in doc["late"].as_array().unwrap() {
        let got = g.process(&bob, &unhex(m["hex"].as_str().unwrap())).unwrap();
        assert_eq!(got, Processed::Application { sender: m["from"].as_str().unwrap().into(), plaintext: m["text"].as_str().unwrap().as_bytes().to_vec() });
    }
    for (i, m) in doc["line"].as_array().unwrap().iter().enumerate() {
        if m["kind"] == "commit" {
            // ts-mls committed an add without an UpdatePath (none is due); the
            // core reads that without merging (the test mode's path check).
            let copy = mls::MlsClient::import_state(&bob.export_state().unwrap()).unwrap();
            let mut gc = copy.load_group(&space_of(&doc)).unwrap().unwrap();
            assert!(!gc.commit_has_path(&copy, &unhex(m["hex"].as_str().unwrap())).unwrap(), "line {i}: the ts-mls add has no path");
        }
        let got = g.process(&bob, &unhex(m["hex"].as_str().unwrap())).unwrap();
        match m["kind"].as_str().unwrap() {
            "application" => assert_eq!(
                got,
                Processed::Application { sender: m["from"].as_str().unwrap().into(), plaintext: m["text"].as_str().unwrap().as_bytes().to_vec() },
                "line {i}"
            ),
            _ => assert_eq!(got, Processed::Commit { epoch: m["epoch"].as_u64().unwrap(), still_member: true }, "line {i}"),
        }
    }
    assert_eq!(g.members(), ["AL-ALT-A", "AL-ALT-B", "AL-ALT-C", "AL-ALT-E"]);
    // A stored state of the core opens again and reads no message twice.
    let again = mls::MlsClient::import_state(&bob.export_state().unwrap()).unwrap();
    let mut g2 = again.load_group(&space_of(&doc)).unwrap().unwrap();
    assert!(g2.process(&again, &unhex(doc["line"][2]["hex"].as_str().unwrap())).is_err());
}

#[test]
fn erins_bag_value_joins() {
    let doc = read("mls-legacy.json");
    let erin = &doc["erin"];
    let client = mls::import_bag_value(&unhex(erin["keyPackageHex"].as_str().unwrap()), erin["bagValue"].as_str().unwrap()).unwrap();
    assert_eq!(client.device_id(), "AL-ALT-E");
    let mut g = client.join_from_welcome(&unhex(erin["welcomeHex"].as_str().unwrap())).unwrap();
    let last = &doc["line"][2];
    assert_eq!(
        g.process(&client, &unhex(last["hex"].as_str().unwrap())).unwrap(),
        Processed::Application { sender: "AL-ALT-A".into(), plaintext: last["text"].as_str().unwrap().as_bytes().to_vec() }
    );
}

#[test]
fn alices_record_gives_the_cloud_key_and_speaks() {
    let doc = read("mls-legacy.json");
    let space = space_of(&doc);
    let alice = mls::import_group_state(&b64(doc["records"]["alice"]["encodedState"].as_str().unwrap())).unwrap();
    let mut ga = alice.load_group(&space).unwrap().unwrap();
    let cloud = &doc["cloud"];
    let key = mls::exporter(&ga.exporter_secret(&alice).unwrap(), cloud["label"].as_str().unwrap(), &unhex(cloud["contextHex"].as_str().unwrap()), 32).unwrap();
    assert_eq!(key, unhex(cloud["keyHex"].as_str().unwrap()));
    let bob = mls::import_group_state(&b64(doc["records"]["bob"]["encodedState"].as_str().unwrap())).unwrap();
    let mut gb = bob.load_group(&space).unwrap().unwrap();
    let m = ga.encrypt(&alice, "aus dem Kern".as_bytes()).unwrap();
    assert_eq!(gb.process(&bob, &m).unwrap(), Processed::Application { sender: "AL-ALT-A".into(), plaintext: "aus dem Kern".as_bytes().to_vec() });
    let commit = ga.remove_members(&alice, &["AL-ALT-C"]).unwrap();
    assert!(matches!(gb.process(&bob, &commit).unwrap(), Processed::Commit { still_member: true, .. }));
    let m = gb.encrypt(&bob, b"ohne Carol").unwrap();
    assert!(matches!(ga.process(&alice, &m).unwrap(), Processed::Application { .. }));
}
