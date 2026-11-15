//! Attacks on the guardian small rules (cover 4456, piece 4456b): a
//! co-guardian witness is a permission, so a bent store or a refused write
//! must not make one, nor an empty id, nor a pile run past the cap; a dropped
//! guardian is only taken over when the note names it AND it is anchored —
//! an anchor alone, or a note alone, never makes a guardian; a FSK 0/6 child
//! never follows its own links switch; the round never counts my own devices
//! as people of a group; and the JSON faces refuse bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_041_200_000) };
    (AppModel::new(cx), store)
}

fn consented(m: &AppModel, child: &str) -> Value {
    m.query(Card::Account, json!({ "childConsent": { "q": "coGuardians", "child": child } })).unwrap()
}

fn remember(m: &mut AppModel, child: &str, guardian: &str) -> Value {
    m.act(Card::Account, json!({ "childConsent": { "op": "rememberCoGuardian", "child": child, "guardian": guardian, "at": "2026-11-07T09:00:00.000Z" } })).unwrap()
}

#[test]
fn a_bent_consent_store_witnesses_nobody() {
    let (m, store) = rig();
    for bent in [r#"{"childId":"K","guardianId":"EVIL"}"#, r#"[{"childId":"K","guardianId":5}]"#, r#"[{"childId":["K"],"guardianId":"EVIL"}]"#, r#"[["K","EVIL"]]"#, r#"[{"childId":"K ","guardianId":"EVIL"}]"#] {
        store.put(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS, bent.as_bytes()).unwrap();
        assert_eq!(consented(&m, "K"), json!([]), "{bent}");
    }
    // An empty child asks nothing, even when an entry carries it.
    store.put(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS, br#"[{"childId":"","guardianId":"EVIL"}]"#).unwrap();
    assert_eq!(consented(&m, ""), json!([]));
}

#[test]
fn an_empty_id_is_never_remembered_and_the_pile_stays_capped() {
    let (mut m, store) = rig();
    assert_eq!(remember(&mut m, "", "G")["saved"], json!(false));
    assert_eq!(remember(&mut m, "K", "")["saved"], json!(false));
    assert!(store.get(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS).unwrap().is_none());
    for i in 0..500 {
        remember(&mut m, "K", &format!("G{i}"));
    }
    let list = consented(&m, "K");
    assert_eq!(list.as_array().unwrap().len(), 32);
    assert_eq!(list[31], json!("G499"));
    // The same pair again is one entry, not two.
    remember(&mut m, "K", "G499");
    assert_eq!(consented(&m, "K").as_array().unwrap().len(), 32);
}

#[test]
fn an_anchor_alone_or_a_note_alone_makes_no_guardian() {
    let (m, store) = rig();
    let adopt = |anchored: Value| m.query(Card::Account, json!({ "guardianNotes": { "q": "adoptable", "anchored": anchored } })).unwrap();
    // No note: an anchored id is not taken.
    assert_eq!(adopt(json!(["EVIL"])), json!([]));
    store.put(&keys::AREGOLAND_GUARDIAN_DROP_NOTE, br#"["G1",""]"#).unwrap();
    // A note, no anchor: nothing.
    assert_eq!(adopt(json!([])), json!([]));
    // An anchor not in the note, an empty anchor: nothing.
    assert_eq!(adopt(json!(["EVIL", ""])), json!([]));
    assert_eq!(adopt(json!(["G1", "EVIL"])), json!(["G1"]));
    // The reason is only shown for a child.
    let shown = |child: bool| m.query(Card::Account, json!({ "guardianNotes": { "q": "dropShown", "child": child } })).unwrap();
    assert_eq!(shown(false), json!(false));
    assert_eq!(shown(true), json!(true));
}

#[test]
fn a_locked_child_never_follows_its_own_switch() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_ALLOW_LINKS, b"1").unwrap();
    let links = |locked: bool| m.query(Card::App, json!({ "settings": { "q": "links", "locked": locked } })).unwrap();
    assert_eq!(links(true)["allowed"], json!(false));
    assert_eq!(links(true)["hint"], json!("links.blockedGuardian"));
    for bent in ["1", "TRUE", "true ", "yes"] {
        store.put(&keys::AREGOLAND_CHILD_ALLOW_LINKS, bent.as_bytes()).unwrap();
        assert_eq!(links(true)["allowed"], json!(false), "{bent}");
    }
    // The guardian's value does nothing for a free account.
    store.put(&keys::AREGOLAND_CHILD_ALLOW_LINKS, b"true").unwrap();
    store.remove(&keys::AREGOLAND_ALLOW_LINKS).unwrap();
    assert_eq!(links(false)["allowed"], json!(false));
}

#[test]
fn my_own_devices_never_make_a_round() {
    let (m, _) = rig();
    let round = |q: Value| m.query(Card::Circle, json!({ "round": q })).unwrap();
    assert_eq!(round(json!({ "q": "inRound", "ids": ["me", "me"], "round": ["me"], "mine": ["me"] })), json!(false));
    assert_eq!(round(json!({ "q": "inRound", "ids": [], "round": [], "mine": [] })), json!(false));
    // A task is not done by my status alone once people are invited.
    assert_eq!(round(json!({ "q": "taskDone", "status": "done", "members": [null] })), json!(false));
    assert_eq!(round(json!({ "q": "taskDone", "status": "done ", "members": [] })), json!(false));
}

#[test]
fn a_group_appointment_reaches_alltag_only_by_its_stage() {
    // 4699 (card 0.1.121): default „none"; „mine" without one I only look at
    // (4699n) or do not attend; an unknown stage is „none".
    let (m, _) = rig();
    let shown = |grouped: bool, stage: Option<&str>, attending: bool, view_only: bool| {
        let mut q = json!({ "q": "alltagShown", "grouped": grouped, "attending": attending, "viewOnly": view_only });
        if let Some(st) = stage { q["stage"] = json!(st); }
        m.query(Card::Circle, json!({ "round": q })).unwrap()
    };
    assert_eq!(shown(false, None, true, false), json!(true));
    assert_eq!(shown(false, Some("none"), false, false), json!(false), "an own one only for the others stays out");
    assert_eq!(shown(true, None, true, false), json!(false));
    assert_eq!(shown(true, Some("none"), true, false), json!(false));
    assert_eq!(shown(true, Some("Mine"), true, false), json!(false));
    assert_eq!(shown(true, Some("mine"), true, false), json!(true));
    assert_eq!(shown(true, Some("mine"), true, true), json!(false));
    assert_eq!(shown(true, Some("mine"), false, false), json!(false));
    assert_eq!(shown(true, Some("all"), false, true), json!(true));
    // 4699n: a received group stays only where it stands, I am in it and the sender is a member.
    let keep = |known: bool, ended: bool, member: bool| m.query(Card::Circle, json!({ "round": { "q": "keepGroup", "known": known, "ended": ended, "member": member } })).unwrap();
    assert_eq!(keep(true, false, true), json!(true));
    assert_eq!(keep(false, false, true), json!(false));
    assert_eq!(keep(true, true, true), json!(false));
    assert_eq!(keep(true, false, false), json!(false));
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [
        json!({ "round": { "q": "split", "onlyHere": [1] } }),
        json!({ "round": { "q": "split", "onlyHere": "x" } }),
        json!({ "round": { "q": "inRound", "ids": [5], "round": [], "mine": [] } }),
        json!({ "round": { "q": "taskDone", "status": "done", "members": [5] } }),
        json!({ "round": { "q": "inRound", "ids": [], "round": [], "mine": [], "extra": 1 } }),
        json!({ "round": { "q": "alltagShown", "grouped": "yes", "attending": true, "viewOnly": false } }),
        json!({ "round": { "q": "alltagShown", "grouped": true, "stage": 3, "attending": true, "viewOnly": false } }),
        json!({ "round": { "q": "keepGroup", "known": true, "ended": false } }),
    ] {
        assert!(m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    assert!(m.query(Card::App, json!({ "settings": { "q": "links" } })).is_err());
    assert!(m.query(Card::App, json!({ "settings": { "q": "links", "locked": "yes" } })).is_err());
    assert!(m.query(Card::Account, json!({ "guardianNotes": { "q": "dropShown" } })).is_err());
    assert!(m.query(Card::Account, json!({ "guardianNotes": { "q": "adoptable", "anchored": [5] } })).is_err());
    assert!(m.act(Card::Account, json!({ "childConsent": { "op": "rememberCoGuardian", "child": "K", "guardian": "G" } })).is_err());
    assert!(m.query(Card::Account, json!({ "childConsent": { "q": "coGuardians", "child": 5 } })).is_err());
}

/// 4616a: a yes for a child that left this guardian goes — a purge names the
/// children, a proven list names the only ones that stay; nothing else moves.
#[test]
fn a_yes_goes_with_the_child_that_left() {
    let (mut m, store) = rig();
    remember(&mut m, "K1", "G1");
    remember(&mut m, "K1", "G2");
    remember(&mut m, "K2", "G1");
    remember(&mut m, "K3", "G1");
    let forget = |m: &mut AppModel, a: Value| m.act(Card::Account, json!({ "childConsent": a })).unwrap();
    // A purge of K2 takes K2's yes and only that.
    assert_eq!(forget(&mut m, json!({ "op": "forgetCoGuardianChildren", "drop": ["K2"] }))["changed"], json!(true));
    assert_eq!(consented(&m, "K2"), json!([]));
    assert_eq!(consented(&m, "K1"), json!(["G1", "G2"]));
    // The same again changes nothing and writes nothing.
    assert_eq!(forget(&mut m, json!({ "op": "forgetCoGuardianChildren", "drop": ["K2"] }))["changed"], json!(false));
    // A proven list with K1 only: K3 goes.
    assert_eq!(forget(&mut m, json!({ "op": "forgetCoGuardianChildren", "keep": ["K1"] }))["changed"], json!(true));
    assert_eq!(consented(&m, "K3"), json!([]));
    assert_eq!(consented(&m, "K1"), json!(["G1", "G2"]));
    // No children left: the store is gone, not an empty list.
    assert_eq!(forget(&mut m, json!({ "op": "forgetCoGuardianChildren", "keep": [] }))["changed"], json!(true));
    assert!(store.get(&keys::AREGOLAND_CO_GUARDIAN_CONSENTS).unwrap().is_none());
    // A bent list is refused.
    assert!(m.act(Card::Account, json!({ "childConsent": { "op": "forgetCoGuardianChildren", "drop": [5] } })).is_err());
}
