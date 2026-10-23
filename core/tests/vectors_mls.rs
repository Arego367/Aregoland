//! The web app's MLS vectors, read by the core (N1, 3640h):
//! `native/shared/generated/vectors/mls.json`, written by
//! `scripts/native-shared/vectors/mls.ts` with ts-mls and checked by
//! `pnpm build`.
//!
//! The core device AL-KERN (its state in `mls-core-client.json`) opens the
//! web's Welcome, sees the members the web added, reads every application
//! message with its sender, takes the two commits that each remove one web
//! device (the case ts-mls fixed in 1.6.4, cover 3645) and reads what Alice
//! says after each. The core's own files (`mls-core.json`,
//! `mls-core-client.json`) hold well-formed messages. And one measured gap
//! is pinned: ts-mls' GroupInfo does not open here (external_pub without the
//! RFC 9420 length prefix) — when this test turns red there, ts-mls changed
//! and external joins between web and core may work: write it down on card
//! 0.133.
//!
//! Runs as: cargo test --test vectors_mls   (in core/)
//! Mutant:  tests/mutants/core/tests/vectors_mls.rs.patch — a commit is read
//!          but not merged, so the group stays in its old epoch.

use aregoland_core::mls::{MlsClient, Processed};
use serde_json::Value;

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/");

fn read(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{DIR}{name}")).expect("vector file")).unwrap()
}

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn core_client() -> MlsClient {
    MlsClient::import_state(&unhex(read("mls-core-client.json")["stateHex"].as_str().unwrap())).unwrap()
}

#[test]
fn the_web_group_opens_in_the_core() {
    let web = read("mls.json");
    let client = core_client();
    assert_eq!(client.device_id(), web["coreDevice"].as_str().unwrap());
    let mut g = client.join_from_welcome(&unhex(web["welcomeHex"].as_str().unwrap())).unwrap();
    assert_eq!(g.epoch(), 1);
    assert_eq!(g.members(), ["AL-WEB-A", "AL-KERN", "AL-WEB-C", "AL-WEB-E"]);
    let messages = web["messages"].as_array().unwrap();
    let mut saw_commit = false;
    let mut commits = 0usize;
    for (i, m) in messages.iter().enumerate() {
        let got = g.process(&client, &unhex(m["hex"].as_str().unwrap())).unwrap();
        match m["kind"].as_str().unwrap() {
            "application" => assert_eq!(
                got,
                Processed::Application { sender: m["from"].as_str().unwrap().into(), plaintext: m["text"].as_str().unwrap().as_bytes().to_vec() },
                "message {i}"
            ),
            "commit" => {
                saw_commit = true;
                commits += 1;
                assert_eq!(got, Processed::Commit { epoch: m["epoch"].as_u64().unwrap(), still_member: true }, "message {i}");
                assert_eq!(g.members().len(), 4 - commits, "message {i}: the commit removed one device");
            }
            k => panic!("message {i}: unknown kind {k}"),
        }
        assert_eq!(g.epoch(), m["epoch"].as_u64().unwrap(), "message {i}: epoch");
    }
    assert!(saw_commit, "the line holds a commit");
    assert_eq!(g.members(), ["AL-WEB-A", "AL-KERN"], "Carol and Erin are out");
}

#[test]
fn the_web_group_info_does_not_open_here() {
    // Measured 23.10.2026 with ts-mls 1.6.2 and 1.6.4: external_pub is the raw
    // key, not opaque<V>; openmls reads its first byte as a length and fails
    // (EndOfStream or InvalidVectorLength, as the random key falls). The
    // extension is signed, so it cannot be rewritten on the way in.
    let web = read("mls.json");
    let joiner = MlsClient::new("AL-KERN-2").unwrap();
    let gi = unhex(web["groupInfoHex"].as_str().unwrap());
    assert_eq!(external_pub_len(&gi), Some(32), "external_pub is no longer the raw 32-byte key — see the head of this file");
    assert!(joiner.join_external(&gi).is_err(), "ts-mls' GroupInfo opened — see the head of this file");
}

/// The length of the GroupInfo's external_pub extension data, read by hand
/// (RFC 9420: MLSMessage → GroupInfo → GroupContext, extensions).
fn external_pub_len(b: &[u8]) -> Option<usize> {
    fn varint(b: &[u8], i: &mut usize) -> Option<usize> {
        let first = *b.get(*i)?;
        let (n, len) = match first >> 6 {
            0 => (1, (first & 0x3f) as usize),
            1 => (2, (((first & 0x3f) as usize) << 8) | *b.get(*i + 1)? as usize),
            2 => (4, u32::from_be_bytes([first & 0x3f, *b.get(*i + 1)?, *b.get(*i + 2)?, *b.get(*i + 3)?]) as usize),
            _ => return None,
        };
        *i += n;
        Some(len)
    }
    let mut i = 4 + 4; // MLSMessage version + wire format, GroupContext version + suite
    i += varint(b, &mut i)?; // group_id
    i += 8; // epoch
    for _ in 0..3 {
        i += varint(b, &mut i)?; // tree_hash, confirmed_transcript_hash, context extensions
    }
    let end = varint(b, &mut i)? + i;
    while i < end {
        let t = u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]);
        i += 2;
        let n = varint(b, &mut i)?;
        if t == 4 {
            return Some(n);
        }
        i += n;
    }
    None
}

#[test]
fn the_core_files_are_well_formed() {
    let doc = read("mls-core.json");
    let mut all: Vec<&Value> = doc["member"]["messages"].as_array().unwrap().iter().chain(doc["own"]["messages"].as_array().unwrap()).collect();
    let welcome = serde_json::json!({ "hex": doc["own"]["welcomeHex"] });
    all.push(&welcome);
    for m in all {
        let bytes = unhex(m["hex"].as_str().unwrap());
        use openmls::prelude::tls_codec::Deserialize;
        openmls::prelude::MlsMessageIn::tls_deserialize_exact(&bytes).expect("an MLSMessage");
    }
    let kp = unhex(read("mls-core-client.json")["keyPackageHex"].as_str().unwrap());
    let other = MlsClient::new("AL-X").unwrap();
    let mut g = other.create_group("probe").unwrap();
    assert!(g.add_members(&other, &[&kp]).is_ok(), "the core client's key package is valid");
}
