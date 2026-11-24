//! Attacks on the house cloud index sync's rules (5201c, card 10 10.53):
//! what a stranger, a bent roster, a bent message or answer, a flood of held
//! sends or put-back writes, and a folder deletion aimed past the subtree
//! rule get from the core.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const A: &str = "sp-haus-a";
const B: &str = "sp-haus-b";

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
        self.m.query(Card::Cloud, json!({ "houseIndex": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
}

fn t(v: &Value) -> Value {
    Value::String(v.to_string())
}

fn house() -> Value {
    json!({ "id": A, "founderId": "dev-f", "members": [
        { "deviceId": "dev-f" }, { "deviceId": "dev-me" }, { "deviceId": "dev-m", "memberDevices": { "devices": [{ "deviceId": "dev-m2" }] } },
        { "deviceId": "aregoland" }, { "deviceId": "" }, { "name": "no device" },
    ] })
}

#[test]
fn a_stranger_is_no_member_however_it_writes_its_id() {
    let r = Rig::new();
    let member = |id: &str, space: &str, h: &Value| r.ask(json!({ "q": "isMember", "space": t(h), "spaceId": space, "deviceId": id }));
    assert_eq!(member("dev-m2", A, &house()), json!(true), "a member's further device");
    assert_eq!(member("\u{feff} dev-m \n", A, &house()), json!(true), "padding is trimmed as JavaScript trims");
    for id in ["dev-x", "", "   ", "dev-m ", "DEV-M", "dev-m2x"] {
        if id == "dev-m " {
            continue; // trimmed: a member
        }
        assert_eq!(member(id, A, &house()), json!(false), "{id:?}");
    }
    assert_eq!(member("dev-f", "", &house()), json!(false), "no house id");
    assert_eq!(r.ask(json!({ "q": "isMember", "spaceId": A, "deviceId": "dev-f" })), json!(false), "an unknown house: fail-closed");
    // A roster whose members are no list holds no one but the founder.
    let bent = json!({ "id": A, "founderId": "dev-f", "members": { "dev-x": { "deviceId": "dev-x" } } });
    assert_eq!(member("dev-x", A, &bent), json!(false));
    assert_eq!(member("dev-f", A, &bent), json!(true));
}

#[test]
fn the_pushes_never_go_to_this_device_nor_aregoland_and_each_once() {
    let r = Rig::new();
    let got = r.ask(json!({ "q": "recipients", "space": t(&house()), "me": "dev-me" }));
    assert_eq!(got, json!(["dev-f", "dev-m"]));
    assert_eq!(r.ask(json!({ "q": "recipients", "me": "dev-me" })), json!([]), "no house, no one");
}

#[test]
fn a_held_send_cannot_be_bent_into_another_record_or_kept_forever() {
    let r = Rig::new();
    let key = |m: Value| r.ask(json!({ "q": "heldKey", "recipient": "dev-f", "message": t(&m) }));
    let remove = json!({ "op": "remove", "space_id": A, "record_kind": "file", "record_id": "f-1" });
    let write = json!({ "op": "update", "space_id": A, "record_kind": "file", "record": { "id": "f-1" } });
    assert_eq!(key(remove.clone()), key(write), "a removal and a write of one record share a key");
    assert_ne!(key(remove), key(json!({ "op": "remove", "space_id": B, "record_kind": "file", "record_id": "f-1" })), "another house: another key");
    assert_eq!(key(json!({ "op": "add", "space_id": A, "record_kind": "file", "record": "f-1" })), json!("dev-f|sp-haus-a|file|"), "a primitive record has no id");
    for op in ["request", "snapshot", "__proto__", "REMOVE"] {
        assert_eq!(key(json!({ "op": op, "space_id": A })), Value::Null, "{op} is not held");
    }
    // Which answers hold a send: a refusal never, a bent `ok` as JavaScript reads it.
    let failed = |res: Value| r.ask(json!({ "q": "lineFailed", "result": t(&res) }));
    assert_eq!(failed(json!({ "ok": false, "reason": "rejected", "status": 403 })), json!(false));
    assert_eq!(failed(json!({ "ok": false, "reason": "rejected", "status": "503" })), json!(true), "a status text counts as its number");
    assert_eq!(failed(json!({ "ok": false, "reason": "rejected", "status": "x" })), json!(false));
    assert_eq!(failed(json!({ "ok": false, "reason": "rejected" })), json!(false), "no status: 0");
    assert_eq!(failed(json!({ "ok": "false", "reason": "network" })), json!(false), "a truthy ok went through");
    assert_eq!(failed(Value::Null), json!(false));
    // Lifetime: six hours, not a millisecond more; a NaN since never goes.
    let goes = |since: f64, now: f64| r.ask(json!({ "q": "heldGoes", "since": since, "now": now, "recipient": "dev-f", "space": t(&house()), "me": "dev-me" }));
    assert_eq!(goes(0.0, 6.0 * 3_600_000.0), json!(true));
    assert_eq!(goes(0.0, 6.0 * 3_600_000.0 + 1.0), json!(false));
    assert_eq!(r.ask(json!({ "q": "heldGoes", "since": 0, "now": 1, "recipient": "dev-me", "space": t(&house()), "me": "dev-me" })), json!(false), "never to itself");
}

#[test]
fn a_flood_of_held_sends_or_put_back_writes_keeps_500() {
    let r = Rig::new();
    let held: Vec<Value> = (0..500).map(|i| json!([format!("k{i}"), "2026-10-21T12:00:00.000Z"])).collect();
    let p = r.ask(json!({ "q": "holdPlace", "held": t(&Value::Array(held.clone())), "key": "new", "ts": t(&json!("2026-10-21T12:00:00.000Z")) }));
    assert_eq!(p, json!({ "skip": false, "remove": null, "trim": 1 }));
    // An older send does not replace a newer one; a stamp that is no time does.
    let p = r.ask(json!({ "q": "holdPlace", "held": t(&Value::Array(held.clone())), "key": "k7", "ts": t(&json!("2026-10-21T11:00:00.000Z")) }));
    assert_eq!(p["skip"], json!(true));
    let p = r.ask(json!({ "q": "holdPlace", "held": t(&Value::Array(held)), "key": "k7", "ts": t(&json!("gestern")) }));
    assert_eq!(p, json!({ "skip": false, "remove": 7, "trim": 0 }));
    let rows: Vec<Value> = (0..500).map(|i| json!(["file", A, format!("f{i}"), 5])).collect();
    let place = |entry: Value| r.ask(json!({ "q": "deferPlace", "held": t(&Value::Array(rows.clone())), "entry": t(&entry) }));
    assert_eq!(place(json!(["file", A, "f-new", 5])), json!({ "skip": false, "remove": null, "trim": 1 }));
    assert_eq!(place(json!(["file", A, "f3", 5]))["skip"], json!(true), "the same stamp: the held one stays");
    assert_eq!(place(json!(["file", A, "f3", 6])), json!({ "skip": false, "remove": 3, "trim": 0 }));
    assert_eq!(place(json!(["file", B, "f3", 4]))["remove"], Value::Null, "another house's record is its own");
    assert_eq!(place(json!(["folder", A, "f3", 4]))["remove"], Value::Null, "another kind's record is its own");
    assert_eq!(r.ask(json!({ "q": "deferGoes", "since": 0, "now": 600_001 })), json!(false));
}

#[test]
fn a_folder_deletion_cannot_dodge_or_abuse_the_subtree_rule() {
    let r = Rig::new();
    let old = "2026-10-20T12:00:00.000Z";
    r.put("aregoland_space_index_folders", json!([
        { "spaceId": A, "id": "fo-top", "parentFolderId": null, "updatedAt": old },
        { "spaceId": A, "id": "fo-sub", "parentFolderId": "fo-top", "updatedAt": old },
        { "spaceId": B, "id": "fo-b", "parentFolderId": null, "updatedAt": old },
        { "spaceId": A, "id": "fo-loop-1", "parentFolderId": "fo-loop-2", "updatedAt": old },
        { "spaceId": A, "id": "fo-loop-2", "parentFolderId": "fo-loop-1", "updatedAt": old },
    ]));
    r.put("aregoland_space_index_files", json!([
        { "spaceId": A, "id": "f-1", "folderId": "fo-sub", "updatedAt": old },
        { "spaceId": B, "id": "f-b", "folderId": "fo-b", "updatedAt": old },
        { "spaceId": A, "id": "f-loop", "folderId": "fo-loop-2", "updatedAt": old },
    ]));
    let kept = |proof: Value, space: &str, at: f64| r.ask(json!({ "q": "folderKept", "proof": t(&proof), "at": at, "now": NOW, "spaceId": space, "me": "dev-me" }));
    let del = |kind: &str, id: &str| json!({ "record_kind": kind, "record_id": id, "signer_id": "dev-f" });
    let now = NOW as f64;
    let got = kept(del("folder", "fo-top"), A, now);
    assert_eq!(got["snapshotTo"], json!("dev-f"));
    let renewed: Value = serde_json::from_str(got["renewed"].as_str().unwrap()).unwrap();
    assert_eq!(renewed["updatedAt"], json!("2026-10-21T12:00:00.000Z"));
    assert_eq!(kept(del("file", "fo-top"), A, now), Value::Null, "only a folder deletion");
    assert_eq!(kept(del("folder", "fo-b"), A, now), Value::Null, "another house's folder under this house's deletion");
    assert_eq!(kept(del("folder", "fo-top"), A, 0.0), Value::Null, "the folder is newer than the deletion");
    // No time (never so from `deletionTarget`, which falls back to the receive
    // time): as JavaScript compares, the folder is then not newer — kept.
    assert!(!kept(del("folder", "fo-top"), A, f64::NAN).is_null(), "a deletion with no time");
    assert!(!kept(del("folder", "fo-loop-1"), A, now).is_null(), "a circle of folders ends");
    let mine = r.ask(json!({ "q": "folderKept", "proof": t(&json!({ "record_kind": "folder", "record_id": "fo-top", "signer_id": "dev-me" })), "at": now, "now": NOW, "spaceId": A, "me": "dev-me" }));
    assert_eq!(mine["snapshotTo"], Value::Null, "no snapshot to itself");
    let anon = r.ask(json!({ "q": "folderKept", "proof": t(&del("folder", "fo-top")), "at": now, "now": NOW, "spaceId": A, "me": "" }));
    assert_eq!(anon["renewed"], Value::Null, "no own id: kept, not renewed");
}

#[test]
fn healing_rewrites_only_own_open_requests() {
    let r = Rig::new();
    let req = |id: &str, by: &str, status: &str, space: &str| json!({ "spaceId": space, "id": id, "requestedByDeviceId": by, "status": status, "updatedAt": "2026-10-20T12:00:00.000Z" });
    r.put("aregoland_space_index_delete_requests", json!([
        req("r-1", "dev-page", "pending", A), req("r-2", "dev-other", "pending", A), req("r-3", "dev-page", "accepted", A), req("r-4", "dev-page", "pending", B),
    ]));
    let heal = |me: &str, page: &str| -> Vec<Value> { serde_json::from_str(r.ask(json!({ "q": "healRequests", "spaceId": A, "me": me, "page": page })).as_str().unwrap()).unwrap() };
    let healed = heal("dev-house", "dev-page");
    assert_eq!(healed.len(), 1);
    assert_eq!((&healed[0]["id"], &healed[0]["requestedByDeviceId"], &healed[0]["updatedAt"]), (&json!("r-1"), &json!("dev-house"), &json!("2026-10-21T12:00:00.000Z")));
    assert!(heal("dev-page", "dev-page").is_empty(), "the house knows the page's id: nothing");
    assert!(heal("dev-house", "").is_empty(), "no page id: nothing");
}
