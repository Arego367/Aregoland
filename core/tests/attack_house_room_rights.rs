//! Card 6's room rights under attack (4010d): forged, replayed, foreign and
//! over-long changes against the receive gate and the member door, through the
//! JSON face, on real signed records from the vector file
//! (house-room-rights.json). The signature checks and the deletion notes are
//! the core's own account card, as in the app.

use std::cell::Cell;
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-rights.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case<'a>(doc: &'a Value, name: &str) -> &'a Value {
    doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
}

fn made(doc: &Value, name: &str) -> Value {
    serde_json::from_str(case(doc, name)["ret"].as_str().unwrap()).unwrap()
}

const NOW: f64 = 1_792_584_000_000.0;

struct World2 {
    store: Arc<MemoryStore>,
    m: AppModel,
    account: AppModel,
    chains: Cell<usize>,
    retired: Cell<usize>,
    device: Value,
}

impl World2 {
    /// The house state of the vectors (`seed` of a case) on a fresh store.
    fn new(doc: &Value) -> World2 {
        let store = Arc::new(MemoryStore::default());
        let seed = &case(doc, "incoming: a signed record")["seed"];
        store.put(&keys::AREGOLAND_SPACES, seed["aregoland_spaces"].as_str().unwrap().as_bytes()).unwrap();
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) });
        let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        World2 { store, m, account, chains: Cell::new(0), retired: Cell::new(0), device: case(doc, "incoming: a request from a member")["device"].clone() }
    }

    fn records(&self) -> Value {
        self.store.get(&keys::AREGOLAND_SPACE_ROOM_RIGHTS).unwrap().map(|b| serde_json::from_slice(&b).unwrap()).unwrap_or(json!([]))
    }

    /// One roles op (writers run their last round as an action): its `{ret, changed, send}` or answer.
    fn op(&mut self, op: &str, args: Value, write: bool) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..2000 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                let out = if write {
                    let mut q = base.clone();
                    q.insert("clock".into(), json!(NOW.to_string()));
                    q.insert("op".into(), json!(op));
                    q.insert("answers".into(), Value::Object(answers));
                    self.m.act(Card::House, json!({ "roles": q })).expect("the core writes")
                } else {
                    done
                };
                return out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let p = |i: usize| -> Value { a[i].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null) };
                let ans = match n["fn"].as_str().unwrap() {
                    "chain" => {
                        self.chains.set(self.chains.get() + 1);
                        let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(true));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "retired" => {
                        self.retired.set(self.retired.get() + 1);
                        json!(false)
                    }
                    "dateParse" => Value::Null,
                    "signer" => self.device["signer"].clone(),
                    "sibling" => self.device["sibling"].clone(),
                    "cert" => self.device["cert"].clone(),
                    "resurrection" => self.m.query(Card::Account, json!({ "sync": { "q": "resurrection", "pot": p(0), "id": p(1), "ts": p(2) } })).unwrap(),
                    "markTombstone" => {
                        self.m.act(Card::Account, json!({ "sync": { "op": "mark", "pot": p(0), "id": p(1), "at": p(2) } })).unwrap();
                        Value::Null
                    }
                    "clearTombstone" => {
                        self.m.act(Card::Account, json!({ "sync": { "op": "clear", "pot": p(0), "id": p(1) } })).unwrap();
                        Value::Null
                    }
                    "exportTombstones" => serde_json::from_str(self.m.query(Card::Account, json!({ "sync": { "q": "export", "pots": p(0) } })).unwrap().as_str().unwrap()).unwrap(),
                    f => panic!("{op}: unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), ans);
            }
        }
        panic!("{op}: still asking")
    }

    fn incoming(&mut self, message: Value, sender: &Value) -> Value {
        self.op("applyIncomingRoomRights", json!({ "message": message, "envelope": { "spaceId": message["space_id"], "senderDeviceId": sender } }), true)
    }

    fn gate(&self, op: &str, args: Value) -> Value {
        let q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).chain([("q".to_string(), json!(op))]).collect();
        let out = self.m.query(Card::House, json!({ "gate": q })).unwrap();
        serde_json::from_str(out.as_str().unwrap()).unwrap()
    }
}

/// The signed record of the vectors (the founder gives M see + upload in room a).
fn signed_record(doc: &Value) -> Value {
    let g = made(doc, "grant: the founder");
    json!({ "spaceId": g["space_id"], "id": format!("{}:{}", g["room_id"].as_str().unwrap(), g["target_device_id"].as_str().unwrap()), "updatedAt": g["updated_at"], "roomId": g["room_id"], "memberDeviceId": g["target_device_id"], "canSee": g["can_see"], "canUpload": g["can_upload"], "canDelete": g["can_delete"], "grant": g })
}

fn msg(space: &Value, op: &str, extra: Value) -> Value {
    let mut o = json!({ "kind": "space-room-rights", "op": op, "space_id": space, "ts": "2026-10-21T12:00:00.000Z" });
    for (k, v) in extra.as_object().unwrap() {
        o[k] = v.clone();
    }
    o
}

fn sender(doc: &Value) -> Value {
    doc["people"]["D"]["id"].clone()
}

#[test]
fn a_grant_never_carries_over_to_another_member_room_or_flag() {
    let doc = vectors();
    let mut w = World2::new(&doc);
    let rec = signed_record(&doc);
    let space = rec["spaceId"].clone();
    let d = sender(&doc);
    // Another member, another room, one flag more: the grant binds exactly its record.
    let other_member = json!({ "memberDeviceId": d, "id": format!("{}:{}", rec["roomId"].as_str().unwrap(), d.as_str().unwrap()) });
    for change in [other_member, json!({ "roomId": "room-4010-b", "id": format!("room-4010-b:{}", rec["memberDeviceId"].as_str().unwrap()) }), json!({ "canDelete": true }), json!({ "updatedAt": "2026-10-21T12:00:00.000Z" })] {
        let mut r = rec.clone();
        for (k, v) in change.as_object().unwrap() {
            r[k] = v.clone();
        }
        w.incoming(msg(&space, "add", json!({ "record": r })), &d);
        assert_eq!(w.records(), json!([]), "{change}");
    }
    w.incoming(msg(&space, "add", json!({ "record": rec })), &d);
    assert_eq!(w.records().as_array().unwrap().len(), 1);
}

#[test]
fn a_withdrawn_right_never_comes_back_by_replay_and_an_old_withdrawal_never_beats_a_new_grant() {
    let doc = vectors();
    let mut w = World2::new(&doc);
    let rec = signed_record(&doc);
    let space = rec["spaceId"].clone();
    let d = sender(&doc);
    let withdrawal = made(&doc, "grant: the founder withdraws");
    w.incoming(msg(&space, "add", json!({ "record": rec.clone() })), &d);
    w.incoming(msg(&space, "remove", json!({ "record_id": rec["id"], "revocation": withdrawal.clone() })), &d);
    assert_eq!(w.records(), json!([]));
    // The note goes, the signed withdrawal stays: the old record replayed stays out.
    w.m.act(Card::Account, json!({ "sync": { "op": "clear", "pot": "space_room_rights", "id": rec["id"] } })).unwrap();
    w.incoming(msg(&space, "add", json!({ "record": rec.clone() })), &d);
    assert_eq!(w.records(), json!([]));
    // A newer record stays against the old withdrawal replayed.
    let mut fresh = World2::new(&doc);
    let newer = case(&doc, "set: the founder gives rights");
    let newer_rec: Value = serde_json::from_str(newer["ret"].as_str().unwrap()).unwrap();
    fresh.incoming(msg(&space, "add", json!({ "record": newer_rec })), &d);
    fresh.incoming(msg(&space, "remove", json!({ "revocation": withdrawal })), &d);
    assert_eq!(fresh.records().as_array().unwrap().len(), 1);
}

#[test]
fn a_stranger_gets_nothing_and_a_snapshot_goes_only_to_the_authenticated_sender() {
    let doc = vectors();
    let mut w = World2::new(&doc);
    let rec = signed_record(&doc);
    let space = rec["spaceId"].clone();
    w.incoming(msg(&space, "add", json!({ "record": rec.clone() })), &sender(&doc));
    let out = w.incoming(msg(&space, "request", json!({ "requester_id": "elsewhere" })), &json!("stranger"));
    assert_eq!(out["send"], json!([]));
    let out = w.incoming(msg(&space, "add", json!({ "record": rec.clone() })), &json!("gone-1"));
    assert_eq!((out["changed"].clone(), out["send"].clone()), (json!(false), json!([])));
    // A member asking: the snapshot goes to him, whatever requester_id says.
    let out = w.incoming(msg(&space, "request", json!({ "requester_id": "elsewhere" })), &sender(&doc));
    let to: Vec<&Value> = out["send"].as_array().unwrap().iter().map(|s| &s["to"]).collect();
    assert!(!to.is_empty() && to.iter().all(|t| **t == sender(&doc)), "{to:?}");
    // The envelope names the house; a message for another house is dropped.
    let out = w.op("applyIncomingRoomRights", json!({ "message": msg(&space, "add", json!({ "record": rec })), "envelope": { "spaceId": "space-4010-nebenan", "senderDeviceId": sender(&doc) } }), true);
    assert_eq!(out["changed"], json!(false));
}

#[test]
fn a_snapshot_flood_is_capped_before_any_check() {
    let doc = vectors();
    let mut w = World2::new(&doc);
    let rec = signed_record(&doc);
    let space = rec["spaceId"].clone();
    // Each record carries its own grant (a founder of its own: asked whether its key is retired,
    // then refused before any chain check), so none is asked twice.
    let flood: Vec<Value> = (0..3000).map(|i| {
        let mut r = rec.clone();
        r["grant"]["founder_id"] = json!(format!("x{i}"));
        r
    }).collect();
    w.incoming(msg(&space, "snapshot", json!({ "records": flood, "revocations": [], "tombstones": {} })), &sender(&doc));
    assert!(w.retired.get() <= 400 && w.chains.get() <= 400, "{} key checks, {} chain checks", w.retired.get(), w.chains.get());
}

#[test]
fn a_delegate_with_the_role_power_only_hands_out_no_room_rights() {
    let doc = vectors();
    let g = made(&doc, "grant: a delegate with the role power only signs (and is refused later)");
    let mut w = World2::new(&doc);
    let r = json!({ "spaceId": g["space_id"], "id": format!("{}:{}", g["room_id"].as_str().unwrap(), g["target_device_id"].as_str().unwrap()), "updatedAt": g["updated_at"], "roomId": g["room_id"], "memberDeviceId": g["target_device_id"], "canSee": g["can_see"], "canUpload": g["can_upload"], "canDelete": g["can_delete"], "grant": g });
    w.incoming(msg(&r["spaceId"], "add", json!({ "record": r })), &sender(&doc));
    assert_eq!(w.records(), json!([]));
}

#[test]
fn the_member_door_knows_founder_siblings_and_removals_and_nothing_of_broken_state() {
    let doc = vectors();
    let w = World2::new(&doc);
    let (space, f, m) = (json!("space-4010-rooms"), doc["people"]["F"]["id"].clone(), doc["people"]["M"]["id"].clone());
    assert_eq!(w.gate("isSpaceMemberDevice", json!({ "spaceId": space, "deviceId": f })), json!(true));
    assert_eq!(w.gate("isSpaceMemberDevice", json!({ "spaceId": space, "deviceId": "m-tablet" })), json!(true));
    assert_eq!(w.gate("isSpaceMemberDevice", json!({ "spaceId": space, "deviceId": "gone-1" })), json!(false));
    assert_eq!(w.gate("judgeChannelSender", json!({ "channelId": "ch-room-1", "senderDeviceId": "gone-1" })), json!("removed"));
    assert_eq!(w.gate("judgeChannelSender", json!({ "channelId": "ch-room-1", "senderDeviceId": m })), json!("member"));
    // A changed state is read at once; a broken one knows no house.
    w.store.put(&keys::AREGOLAND_SPACES, b"{broken").unwrap();
    assert_eq!(w.gate("isSpaceMemberDevice", json!({ "spaceId": space, "deviceId": f })), json!(false));
    assert_eq!(w.gate("judgeChannelSender", json!({ "channelId": "ch-room-1", "senderDeviceId": m })), json!("no-space"));
    // An over-long house state still answers.
    let members: Vec<Value> = (0..20_000).map(|i| json!({ "deviceId": format!("d{i}") })).collect();
    w.store.put(&keys::AREGOLAND_SPACES, json!([{ "id": "big", "members": members }]).to_string().as_bytes()).unwrap();
    assert_eq!(w.gate("isSpaceMemberDevice", json!({ "spaceId": "big", "deviceId": "d19999" })), json!(true));
}
