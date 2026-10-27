//! Attacks on the child-link code (3906b, card 2 rest part 2). The code binds
//! a child to a guardian: whoever gets a child to read a forged code becomes
//! the guardian anchor (834), and a code without its one-time part would let
//! anyone who knows a public device id fill a guardian's inbox (1357, S12).
//! What an attacker controls: the scanned or typed text (another code type
//! under a look-alike stamp, a short or foreign id, a part in the wrong
//! shape, Unicode look-alikes, lone surrogates, over-long input) and extra
//! members in a question.

use std::sync::Arc;
use std::time::Instant;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ID: &str = "0123456789abcdef01234567";
const T: &str = "0a1b2c3d4e5f";

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

fn read(m: &AppModel, scanned: &str) -> Value {
    m.query(Card::Account, json!({ "childLink": { "q": "read", "scanned": Jv::s(scanned).text() } })).unwrap()
}

#[test]
fn other_code_types_are_no_child_link() {
    let m = model();
    // A device, vault, contact or house code with a child-link body binds nobody.
    for t in ['d', 'v', 'c', 's', 'x', '\u{212a}'] {
        assert_eq!(read(&m, &format!("AG1{t}:{ID}.{T}")), Value::Null, "type {t}");
    }
    assert_eq!(read(&m, &format!("AG2k:{ID}.{T}")), Value::Null, "another scheme version");
    assert_eq!(read(&m, &format!("XAG1k:{ID}.{T}")), Value::Null);
}

#[test]
fn an_old_code_without_its_one_time_part_is_refused() {
    let m = model();
    // 1357: the public id alone opens nothing — stamped or typed bare.
    for s in [format!("AG1k:{ID}"), ID.to_string(), format!("AG1k:{ID}."), format!("{ID}.{T}")] {
        assert_eq!(read(&m, &s), Value::Null, "{s}");
    }
}

#[test]
fn forged_ids_and_parts_are_refused() {
    let m = model();
    for s in [
        // short ids the server certifies not (2942d), and one too long
        format!("AG1k:0123456789ab.{T}"),
        format!("AG1k:AC-01-23.{T}"),
        format!("AG1k:{ID}0.{T}"),
        // look-alike digits (full width) and letters
        format!("AG1k:\u{ff10}123456789abcdef01234567.{T}"),
        format!("AG1k:{ID}.\u{ff10}a1b2c3d4e5f"),
        // a part in the wrong shape, or a smuggled third field
        format!("AG1k:{ID}.{T}0"),
        format!("AG1k:{ID}.0a1b2c3d4e5g"),
        format!("AG1k:{ID}.{T}.{T}"),
        format!("AG1k:{ID}.{T}\u{0}"),
        // a lone surrogate (never a code; must not throw)
        format!("AG1k:{ID}\u{fffd}.{T}"),
    ] {
        assert_eq!(read(&m, &s), Value::Null, "{s}");
    }
    let lone = r#""AG1k:0123456789abcdef01234567\ud800.0a1b2c3d4e5f""#;
    assert_eq!(m.query(Card::Account, json!({ "childLink": { "q": "read", "scanned": lone } })).unwrap(), Value::Null);
}

#[test]
fn over_long_input_is_refused_quickly() {
    let m = model();
    for s in [format!("AG1k:{}.{T}", "a".repeat(4 << 20)), format!("AG1k:{}", ".".repeat(1 << 20)), " ".repeat(4 << 20)] {
        let t0 = Instant::now();
        assert_eq!(read(&m, &s), Value::Null);
        assert!(t0.elapsed().as_secs() < 5, "an over-long code takes no time to refuse");
    }
}

#[test]
fn the_signed_string_binds_every_field() {
    let m = model();
    let signed = |parent: &str, ticket: &str| {
        let q = json!({ "q": "signed", "childId": Jv::s("c").text(), "parentId": Jv::s(parent).text(), "timestamp": Jv::s("2026-10-27T08:00:00.000Z").text(), "ticket": Jv::s(ticket).text() });
        m.query(Card::Account, json!({ "childLink": q })).unwrap()
    };
    // Every code the reader takes has a dot-free part of fixed shape: a forged
    // code cannot shift a field into another and keep the child's signature.
    let a = signed(ID, T);
    let b = signed(ID, "0a1b2c3d4e5e");
    let c = signed("fedcba9876543210fedcba98", T);
    assert_ne!(a, b);
    assert_ne!(a, c);
    assert_eq!(a, json!(Jv::s(&format!("cchild_link{ID}2026-10-27T08:00:00.000Z.{T}")).text()));
}

#[test]
fn extra_members_are_refused() {
    let m = model();
    let q = json!({ "q": "read", "scanned": Jv::s(&format!("AG1k:{ID}.{T}")).text(), "trusted": true });
    assert!(m.query(Card::Account, json!({ "childLink": q })).is_err());
    let q = json!({ "q": "read", "scanned": format!("AG1k:{ID}.{T}") });
    assert!(m.query(Card::Account, json!({ "childLink": q })).is_err(), "a raw string is no JSON text");
}
