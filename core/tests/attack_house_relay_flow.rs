//! Attacks on the house cloud relay's flow rules (5201d, card 10 10.56):
//! what a forged or bent sender, a frame from a loser or another house, a
//! stranger at the bridge, a hijacked transfer, a wrong slot and a bent
//! storage answer get from the core.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000;
const S: &str = "sp-a";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
        Rig { m, store }
    }
    fn put(&self, key: &str, v: Value) {
        self.store.put(&LocalKey::known(key).unwrap(), v.to_string().as_bytes()).unwrap();
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseRelay": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
}

fn t(v: &Value) -> Value {
    Value::String(v.to_string())
}

fn route(r: &Rig, sender: &str, me: &str, msg_space: Value, env: &str, op: &str, own: Value, ok: bool) -> Value {
    r.ask(json!({ "q": "route", "sender": sender, "me": me, "msgSpace": t(&msg_space), "envelopeSpace": env, "op": op, "own": t(&own), "ok": ok }))["to"].clone()
}

#[test]
fn a_frame_cannot_come_from_nowhere_from_this_device_or_another_house() {
    let r = Rig::new();
    for sender in ["", "   ", "\u{feff}", "dev-me", " dev-me\n"] {
        assert_eq!(route(&r, sender, "dev-me", json!(S), S, "upload-offer", Value::Null, false), json!("ignore"), "{sender:?}");
    }
    assert_eq!(route(&r, "dev-m", "dev-me", json!("sp-b"), S, "upload-offer", Value::Null, false), json!("ignore"), "the message names another house");
    assert_eq!(route(&r, "dev-m", "dev-me", json!(S), "", "upload-offer", Value::Null, false), json!("ignore"), "no envelope house");
    assert_eq!(route(&r, "dev-m", "dev-me", json!(7), "7", "upload-offer", Value::Null, false), json!("ignore"), "a house id that is no text");
    assert_eq!(route(&r, "dev-m", "dev-me", Value::Null, S, "upload-offer", Value::Null, false), json!("ignore"));
}

#[test]
fn only_the_winner_speaks_into_a_running_transfer() {
    let r = Rig::new();
    let up = json!({ "offering": false, "winner": "dev-b1", "type": "upload" });
    let down = json!({ "offering": false, "winner": "dev-b1", "type": "download" });
    assert_eq!(route(&r, "dev-b2", "dev-m", json!(S), S, "upload-result", up.clone(), true), json!("ignore"), "a loser's result");
    assert_eq!(route(&r, "dev-b2", "dev-m", json!(S), S, "cancel", up.clone(), false), json!("ignore"), "a loser's cancel");
    assert_eq!(route(&r, "dev-b2", "dev-m", json!(S), S, "download-chunk", down.clone(), false), json!("ignore"), "a loser's chunk");
    assert_eq!(route(&r, "dev-b1", "dev-m", json!(S), S, "upload-result", up.clone(), true), json!("uploadResult"));
    assert_eq!(route(&r, "dev-b1", "dev-m", json!(S), S, "download-chunk", up.clone(), false), json!("ignore"), "a chunk into an upload");
    assert_eq!(route(&r, "dev-b1", "dev-m", json!(S), S, "upload-result", down.clone(), true), json!("ignore"), "a result into a download");
    assert_eq!(route(&r, "dev-b1", "dev-m", json!(S), S, "download-result", down.clone(), true), json!("ignore"), "an ok result is no failure");
    assert_eq!(route(&r, "dev-b1", "dev-m", json!(S), S, "accept", down, false), json!("ignore"), "a late accept after the pick");
    // While it picks, any bridge's accept counts; a reject other than "denied" waits.
    let picking = json!({ "offering": true, "winner": null, "type": "upload" });
    assert_eq!(route(&r, "dev-b2", "dev-m", json!(S), S, "accept", picking, false), json!("offer"));
    for (op, reason, want) in [("accept", Value::Null, "win"), ("reject", json!("denied"), "denied"), ("reject", json!("unsupported"), "wait"), ("reject", json!("DENIED"), "wait"), ("reject", json!(["denied"]), "wait"), ("cancel", Value::Null, "wait")] {
        assert_eq!(r.ask(json!({ "q": "offerAnswer", "op": op, "reason": t(&reason) })), json!(want), "{op} {reason}");
    }
}

#[test]
fn a_stranger_or_a_flood_gets_nothing_from_the_bridge() {
    let r = Rig::new();
    let entry = |op: &str, member: bool, a: f64, b: f64| r.ask(json!({ "q": "bridgeEntry", "op": op, "member": member, "openOfSender": a, "openTotal": b }));
    assert_eq!(entry("upload-offer", false, 0.0, 0.0), json!("rejectDenied"));
    assert_eq!(entry("download-request", false, 0.0, 0.0), json!("rejectDenied"));
    for op in ["upload-chunk", "download-go", "cancel", "upload-result"] {
        assert_eq!(entry(op, false, 0.0, 0.0), json!("ignore"), "{op}");
    }
    assert_eq!(entry("upload-offer", true, 3.0, 3.0), json!("rejectError"), "three open of the sender");
    assert_eq!(entry("download-request", true, 0.0, 12.0), json!("rejectError"), "twelve open in all");
    assert_eq!(entry("upload-chunk", true, 3.0, 12.0), json!("go"), "a running transfer's chunk passes the limits");
    assert_eq!(entry("upload-offer", true, 2.0, 11.0), json!("go"));
}

#[test]
fn a_transfer_cannot_be_hijacked_or_cancelled_by_another() {
    let r = Rig::new();
    let held = json!({ "requester": "dev-m", "spaceId": S });
    let by = |sender: &str, space: Value| r.ask(json!({ "q": "heldBy", "held": t(&held), "sender": sender, "msgSpace": t(&space) }));
    assert_eq!(by("dev-m", json!(S)), json!(true));
    assert_eq!(by("dev-x", json!(S)), json!(false));
    assert_eq!(by("dev-m", json!("sp-b")), json!(false));
    assert_eq!(by("dev-m ", json!(S)), json!(false), "the bridge compares the trimmed sender it routed");
    assert_eq!(by("dev-m", Value::Null), json!(false));
    let cancel = |req: Value, sender: &str| r.ask(json!({ "q": "mayCancel", "requester": t(&req), "sender": sender }));
    assert_eq!(cancel(json!("dev-m"), "dev-x"), json!(false));
    assert_eq!(cancel(Value::Null, "dev-x"), json!(false));
    assert_eq!(cancel(json!("dev-m"), "dev-m"), json!(true));
    // The upload gate keeps the claimed folder AND every real one.
    let gate = r.ask(json!({ "q": "uploadGate", "claimed": "\"fo-open\"", "real": "[\"fo-locked\"]" }));
    assert_eq!(gate, json!("[\"fo-open\",\"fo-locked\"]"));
    assert_eq!(r.ask(json!({ "q": "complete", "count": 2, "lastSeq": 2 })), json!(false), "a piece missing");
    assert_eq!(r.ask(json!({ "q": "complete", "count": 3 })), json!(false), "no last piece yet");
}

#[test]
fn no_wrong_slot_and_no_moving_on_past_a_refusal() {
    let r = Rig::new();
    r.put("aregoland_space_index_folders", json!([{ "spaceId": S, "id": "fo-top", "parentFolderId": null, "updatedAt": "2026-10-20T12:00:00.000Z" }]));
    r.put("aregoland_space_cloud_folder_secrets", json!([
        { "id": format!("{S}:fo-top:0"), "spaceId": S, "folderId": "fo-top", "position": 0, "provider": "aregoland-desktop", "secrets": {}, "config": { "desktop_device_id": "dev-pc" }, "updatedAt": "2026-10-20T12:00:00.000Z" },
        { "id": format!("sp-b:fo-top:0"), "spaceId": "sp-b", "folderId": "fo-top", "position": 0, "provider": "custom-s3", "secrets": { "secretKey": "SK" }, "config": { "bucket": "b" }, "updatedAt": "2026-10-20T12:00:00.000Z" },
    ]));
    let slot = |space: &str, provider: &str, me: &str| r.ask(json!({ "q": "bridgeSlot", "spaceId": space, "folderId": "fo-top", "position": 0, "provider": provider, "me": me }));
    assert_eq!(slot(S, "custom-s3", "dev-pc"), Value::Null, "the slot holds another provider");
    assert_eq!(slot(S, "aregoland-desktop", "dev-other"), Value::Null, "an own-PC slot serves only its PC");
    assert!(!slot(S, "aregoland-desktop", "dev-pc").is_null());
    assert_eq!(slot("sp-c", "custom-s3", "dev-pc"), Value::Null, "another house's slot never answers");
    for (adapter, status, want) in [(true, 507.0, "next"), (true, 401.0, "stop"), (true, 500.0, "stop"), (false, 507.0, "stop"), (true, f64::NAN, "stop")] {
        let st = if status.is_nan() { Value::Null } else { json!(status) };
        assert_eq!(r.ask(json!({ "q": "uploadFailed", "adapterError": adapter, "status": st })), json!(want), "{adapter} {status}");
    }
}
