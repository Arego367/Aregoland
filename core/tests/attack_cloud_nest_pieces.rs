//! Attacks on the Nest pieces' rules (3835l, card 10): a held proof counts
//! only for this hash, this nonce and this account's token (someone in
//! between on an `http://` Nest cannot make a device drop its original); a
//! separated profile never puts its secret into the account's recovery vault;
//! a device that is not the remover never hands an older secret over a stamp
//! in the forgeable band (3004t).

use std::sync::Arc;

use aregoland_core::formats::nest;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "nestPieces": q })).unwrap()
}

#[test]
fn a_held_proof_counts_only_for_its_hash_nonce_and_token() {
    let m = model();
    let (token, hash, nonce) = ("token-of-the-account", "ab".repeat(32), "00".repeat(16));
    let held = |proof: String| ask(&m, json!({ "q": "heldAnswer", "token": token, "hash": hash, "nonce": nonce, "body": json!({ "held": true, "proof": proof }).to_string() }));
    assert_eq!(held(nest::held_proof(token, &hash, &nonce)), true);
    assert_eq!(held(nest::held_proof(token, &hash, &"11".repeat(16))), false, "an old proof for another nonce was taken");
    assert_eq!(held(nest::held_proof(token, &"cd".repeat(32), &nonce)), false, "a proof for another file was taken");
    assert_eq!(held(nest::held_proof("someone-else", &hash, &nonce)), false, "a proof without the account token was taken");
    let plain_done = ask(&m, json!({ "q": "heldAnswer", "token": token, "hash": hash, "nonce": nonce, "body": "{\"hash\":\"x\",\"held\":true}" }));
    assert_eq!(plain_done, false, "a plain „done\" was taken as proof");
}

#[test]
fn a_separated_profile_never_fills_the_account_vault() {
    let m = model();
    let v = ask(&m, json!({ "q": "vault", "main": false, "eudiHash": "e", "secret": "PROFILE-SECRET", "child": false, "createdAt": "2026-10-21T12:00:00.000Z" }));
    assert!(v.is_null(), "the account vault took a profile's secret: {v}");
}

#[test]
fn only_the_remover_hands_over_past_a_forgeable_stamp() {
    let m = model();
    let own = "2026-10-21T12:00:00.000Z";
    let own_ms = 1_792_584_000_000_i64;
    // Two minutes after the own rotation, a Nest stamp 2.5 minutes after it:
    // inside the forgeable band, not „from the future".
    let nest_at = "2026-10-21T12:02:30.000Z";
    for removal in [false, true] {
        let got = ask(&m, json!({ "q": "handoverStamp", "nestRotatedAt": nest_at, "own": own, "now": own_ms + 120_000, "ownRemoval": removal }));
        if removal {
            assert_eq!(got, "2026-10-21T12:02:30.001Z", "the remover is held back");
        } else {
            assert!(got.is_null(), "a lagging device handed over past a newer stamp: {got}");
        }
    }
}
