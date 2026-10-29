//! The own-device sync's sent forms through card 2's JSON face (part `sync`,
//! 3996e, card 2 rest part 7c), against the web app's vectors
//! (device-sync.json; its writer `scripts/native-shared/vectors/device-sync.ts`
//! wrote them while the web still sealed on WebCrypto): the keys set as
//! `startOnce` sets them give the web's channel id; every envelope and the
//! receipt are sealed to the same bytes from the web's wire id and IV, and open
//! as the web's `openEnvelope` / `handleIncomingFrame` opened them — the
//! plaintext in its own member order, the binding checked, the old unbound
//! envelope readable, the previous key reading only inside the grace.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::crypto::{b64_decode, hex};
use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/device-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

const T0: i64 = 1_793_300_000_000;

fn rig() -> (AppModel, Arc<MemoryStore>, Arc<AtomicI64>) {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    (m, store, now)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "sync": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "sync": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
}

fn iv_hex(wire: &str) -> String {
    let w: Value = serde_json::from_str(wire).unwrap();
    hex(&b64_decode(s(&w["iv"])).unwrap())
}

fn keys_of(m: &mut AppModel, v: &Value) -> Value {
    act(m, json!({ "op": "keys", "eudi": v["material"]["eudiHash"], "secret": v["material"]["accountSecret"] }))
}

#[test]
fn the_keys_give_the_web_channel() {
    let v = vectors();
    let (mut m, _, _) = rig();
    assert_eq!(keys_of(&mut m, &v)["channelId"], v["material"]["channelId"]);
}

#[test]
fn every_envelope_is_sealed_and_opened_as_the_web_did() {
    let v = vectors();
    let (mut m, _, _) = rig();
    keys_of(&mut m, &v);
    let (sender, receiver) = (s(&v["sender"]), s(&v["receiver"]));
    for (name, e) in v["envelopes"].as_object().unwrap() {
        let wire = s(&e["wire"]);
        let w: Value = serde_json::from_str(wire).unwrap();
        let mut q = json!({ "q": "envelope", "sender": sender, "event": e["eventJson"], "id": w["id"], "iv": iv_hex(wire) });
        if let Some(ob) = e["ob"].as_str() {
            q["ob"] = json!(ob);
        }
        assert_eq!(ask(&m, q), json!(wire), "{name}: the card seals other bytes");
        let o = act(&mut m, json!({ "op": "open", "own": receiver, "from": sender, "raw": wire }));
        assert_eq!(o["result"], json!("ok"), "{name}");
        assert_eq!(o["bound"], json!(true), "{name}");
        assert_eq!(o["plain"], e["plaintext"], "{name}: the plaintext as sealed, in its order");
    }
}

#[test]
fn the_receipt_is_sealed_and_opened_as_the_web_did() {
    let v = vectors();
    let (mut m, _, _) = rig();
    keys_of(&mut m, &v);
    let a = &v["ack"];
    let wire = s(&a["wire"]);
    let again = ask(&m, json!({ "q": "ack", "own": a["from"], "to": a["to"], "ob": a["ob"], "iv": iv_hex(wire) }));
    assert_eq!(again, json!(wire));
    let ob = act(&mut m, json!({ "op": "openAck", "own": a["to"], "from": a["from"], "raw": wire }));
    assert_eq!(ob, a["ob"]);
}

#[test]
fn the_old_unbound_envelope_opens_unbound() {
    let v = vectors();
    let (mut m, _, _) = rig();
    keys_of(&mut m, &v);
    let o = act(&mut m, json!({ "op": "open", "own": v["receiver"], "from": v["sender"], "raw": v["legacy"]["wire"] }));
    assert_eq!(o["result"], json!("ok"));
    assert_eq!(o["bound"], json!(false), "its sender gets the clear receipt");
    assert_eq!(serde_json::from_str::<Value>(s(&o["plain"])).unwrap(), v["legacy"]["event"]);
}

#[test]
fn the_previous_key_reads_only_inside_the_grace() {
    let v = vectors();
    let (mut m, store, now) = rig();
    let prev = s(&v["material"]["prevAccountSecret"]);
    store.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV, prev.as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, T0.to_string().as_bytes()).unwrap();
    act(&mut m, json!({ "op": "keys", "eudi": v["material"]["eudiHash"], "secret": v["material"]["accountSecret"], "prev": prev }));
    let open = |m: &mut AppModel| act(m, json!({ "op": "open", "own": v["receiver"], "from": v["sender"], "raw": v["prevKeyEnvelope"]["wire"] }));
    let o = open(&mut m);
    assert_eq!(o["result"], json!("ok"), "inside the grace the previous key reads");
    assert_eq!(serde_json::from_str::<Value>(s(&o["plain"])).unwrap()["id"], v["prevKeyEnvelope"]["event"]["id"]);
    now.store(T0 + 14 * 24 * 60 * 60_000 + 1, Ordering::SeqCst);
    let o = open(&mut m);
    assert_eq!(o["result"], json!("failed"), "after the grace it reads no more");
    assert_eq!(o["droppedPrev"], json!(true), "and leaves the running sync (1531)");
    assert!(store.get(&keys::AREGOLAND_ACCOUNT_SECRET_PREV).unwrap().is_none(), "the stored secret went with it");
    assert_eq!(open(&mut m)["droppedPrev"], json!(false));
}
