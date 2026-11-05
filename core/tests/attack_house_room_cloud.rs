//! Attacks on the house cloud's room gate (4015a,
//! `core/src/cards/house/room_cloud.rs`). Index records and relay requests
//! come from the members of a house over the house line; a sender writes and
//! signs his own record, so every field in it — its stamp, its status, its
//! room, its parent folder, its public switch — is his to choose. A removed
//! member still has his old rights record in the pot, an ex-delegate still has
//! his old delegation, a neighbouring house uses the same ids, and a broken or
//! hostile index can carry a cycle or a chain thousands of folders deep. None
//! of it may see, write or delete what the house did not give. (A plain
//! `member` is the legacy name of a guest — the house store loads it so; a
//! writer holds a custom role.)

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;
const DAY: f64 = 86_400_000.0;
const S: &str = "space-attack";
const S2: &str = "space-neighbour";
const F: &str = "f0f0f0f0f0f0f0f0f0f0f0f0";
const W: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const G: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const D: &str = "d1d1d1d1d1d1d1d1d1d1d1d1";
const DX: &str = "d2d2d2d2d2d2d2d2d2d2d2d2";
const RM: &str = "888888888888888888888888";
const ME: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
const R1: &str = "room-a";
const FR1: &str = "fold-room-a";
const HASH: &str = "abababababababababababababababababababababababababababababababab";

struct World2 {
    model: AppModel,
    index: Map<String, Value>,
    bridges: Value,
}

fn delegation(who: &str, issued: f64, expires: f64) -> Value {
    json!({ "v": 1, "space_id": S, "founder_id": F, "delegate_device_id": who, "capabilities": ["assign-room-rights"], "issued_at": issued, "expires_at": expires })
}

fn house() -> Value {
    json!({
        "id": S, "name": "H", "founderId": F, "createdAt": "2026-01-01T00:00:00.000Z",
        "members": [
            { "deviceId": F, "role": "founder" }, { "deviceId": W, "role": "schreiber" }, { "deviceId": G, "role": "guest" },
            { "deviceId": D, "role": "member" }, { "deviceId": DX, "role": "member" }, { "deviceId": ME, "role": "member" }
        ],
        "removedMembers": [{ "deviceId": RM }],
        "rooms": [{ "id": R1, "name": "A", "cloudFolderId": FR1 }],
        "roleDelegations": [delegation(D, NOW - 5.0 * DAY, NOW + 25.0 * DAY), delegation(DX, NOW - 40.0 * DAY, NOW - 10.0 * DAY)]
    })
}

fn neighbour() -> Value {
    json!({ "id": S2, "name": "N", "founderId": RM, "members": [{ "deviceId": RM, "role": "founder" }], "rooms": [{ "id": R1, "name": "A", "cloudFolderId": "fold-neighbour" }] })
}

fn world(spaces: Value, rights: Value, index: Value) -> World2 {
    let store = Arc::new(MemoryStore::default());
    store.put(&keys::AREGOLAND_SPACES, spaces.to_string().as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_SPACE_ROOM_RIGHTS, rights.to_string().as_bytes()).unwrap();
    let model = AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) });
    World2 { model, index: index.as_object().cloned().unwrap_or_default(), bridges: json!([F]) }
}

fn rights(room: &str, member: &str, space: &str, all: bool) -> Value {
    json!({ "id": format!("{room}:{member}"), "spaceId": space, "roomId": room, "memberDeviceId": member, "canSee": all, "canUpload": all, "canDelete": all, "updatedAt": "2026-10-01T00:00:00.000Z" })
}

fn standard() -> World2 {
    world(
        json!([house(), neighbour()]),
        json!([rights(R1, W, S, true), rights(R1, RM, S, true), rights(R1, G, S2, true)]),
        json!({
            "folder": [
                { "id": FR1, "spaceId": S, "parentFolderId": null },
                { "id": "fold-free", "spaceId": S, "parentFolderId": null, "createdByDeviceId": W },
                { "id": "fold-neighbour", "spaceId": S2, "parentFolderId": null }
            ],
            "file": [
                { "id": "file-room", "spaceId": S, "folderId": FR1, "createdByDeviceId": W },
                { "id": "file-mine", "spaceId": S, "folderId": "fold-free", "createdByDeviceId": W, "deletedAt": null },
                { "id": "file-founder", "spaceId": S, "folderId": "fold-free", "createdByDeviceId": F, "deletedAt": null },
                { "id": "file-x", "spaceId": S2, "folderId": "fold-neighbour", "createdByDeviceId": RM }
            ],
            "fileDeleteRequest": [{ "id": "req-decided", "spaceId": S, "spaceFileId": "file-mine", "requestedByDeviceId": W, "status": "rejected", "decidedByDeviceId": F }],
            "download": []
        }),
    )
}

impl World2 {
    fn answer(&self, need: &Value) -> Value {
        let a: Vec<Value> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())).collect();
        let list = |k: &str| self.index.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
        match need["fn"].as_str().unwrap() {
            "record" => list(a[0].as_str().unwrap()).into_iter().find(|r| r["id"] == a[1]).map_or(Value::Null, |r| json!(r.to_string())),
            "folders" => json!(Value::Array(list("folder").into_iter().filter(|r| r["spaceId"] == a[0]).collect()).to_string()),
            "bridges" => self.bridges.clone(),
            f => panic!("asked {f}"),
        }
    }

    fn ask(&self, op: &str, args: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut q = Map::new();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            for (k, v) in args.as_object().unwrap() {
                q.insert(k.clone(), json!(v.to_string()));
            }
            let out = self.model.query(Card::House, json!({ "roles": q }))?;
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                return Ok(match out {
                    Value::String(t) => serde_json::from_str(&t).unwrap(),
                    other => other,
                });
            };
            for n in need {
                answers.insert(n["key"].as_str().unwrap().into(), self.answer(n));
            }
        }
        panic!("{op}: still asking");
    }

    fn bridge(&self, folder: Value, op: &str, who: &str) -> Value {
        self.ask("evaluateRoomCloudAccess", json!({ "spaceId": S, "folderId": folder, "op": op, "requesterDeviceId": who, "me": ME })).unwrap()
    }

    fn write(&self, kind: &str, record: Value, signer: &str, at: f64) -> String {
        let v = self.ask("mayDeviceWriteIndexRecord", json!({ "args": { "spaceId": S, "kind": kind, "record": record, "signerDeviceId": signer, "at": at, "now": NOW } })).unwrap();
        v.as_str().unwrap().to_string()
    }

    fn delete(&self, kind: &str, id: &str, claimed: Value, signer: &str, at: f64) -> bool {
        self.ask("mayDeviceDeleteIndexRecord", json!({ "args": { "spaceId": S, "kind": kind, "recordId": id, "claimedRoomId": claimed, "signerDeviceId": signer, "at": at, "now": NOW } })).unwrap() == json!(true)
    }
}

#[test]
fn a_removed_member_keeps_no_room_rights() {
    let w = standard();
    // His rights record is still in the pot; he is no current member.
    for op in ["see", "upload", "delete"] {
        assert_eq!(w.bridge(json!(FR1), op, RM)["reason"], json!("not-member"), "{op}");
        assert_eq!(w.bridge(json!("fold-free"), op, RM)["allowed"], json!(false), "{op}");
    }
    assert_eq!(w.write("file", json!({ "id": "f-new", "spaceId": S, "folderId": FR1, "createdByDeviceId": RM }), RM, NOW), "deny");
    assert!(!w.delete("file", "file-room", Value::Null, RM, NOW));
    // A rights record of another house does not count here.
    assert_eq!(w.bridge(json!(FR1), "see", G)["reason"], json!("denied"));
}

#[test]
fn an_ex_delegate_cannot_backdate_into_his_old_window() {
    let w = standard();
    let settings = json!({ "id": S, "spaceId": S, "retentionDays": 1 });
    // A stamp inside his old window: the delegation held then, not now.
    assert_eq!(w.write("settings", settings.clone(), DX, NOW - 20.0 * DAY), "deny");
    assert!(!w.delete("file", "file-founder", Value::Null, DX, NOW - 20.0 * DAY));
    // The live delegate passes; the same stamp in the future does not help DX.
    assert_eq!(w.write("settings", settings.clone(), D, NOW), "allow");
    assert_eq!(w.write("settings", settings, DX, NOW + DAY), "deny");
}

#[test]
fn the_public_switch_is_the_founders_alone() {
    let w = standard();
    let entry = json!({
        "id": "dl", "spaceId": S, "roomId": R1, "access": "open", "contentHash": HASH, "sizeBytes": 1, "entryKeyId": null, "publicListed": true,
        "seal": { "space_id": S, "entry_id": "dl", "content_hash": HASH, "access": "open" }
    });
    assert_eq!(w.write("download", entry.clone(), F, NOW), "allow");
    for who in [D, W, ME] {
        assert_eq!(w.write("download", entry.clone(), who, NOW), "deny", "{who}");
    }
    // A bound entry never goes public, not even from the founder; a seal for
    // another entry or another house does not cover this one.
    let mut bound = entry.clone();
    bound["access"] = json!("bound");
    bound["entryKeyId"] = json!("k1");
    bound["seal"]["access"] = json!("bound");
    assert_eq!(w.write("download", bound, F, NOW), "deny");
    for (k, v) in [("entry_id", json!("dl-other")), ("space_id", json!(S2)), ("content_hash", json!("cd".repeat(32)))] {
        let mut forged = entry.clone();
        forged["seal"][k] = v;
        assert_eq!(w.write("download", forged, F, NOW), "deny", "{k}");
    }
    // An open entry carrying a key, an upper-case hash: refused before any person counts.
    let mut keyed = entry.clone();
    keyed["publicListed"] = json!(false);
    keyed["entryKeyId"] = json!("k1");
    assert_eq!(w.write("download", keyed, F, NOW), "deny");
    let mut upper = entry;
    upper["contentHash"] = json!(HASH.to_uppercase());
    upper["seal"]["content_hash"] = json!(HASH.to_uppercase());
    assert_eq!(w.write("download", upper, F, NOW), "deny");
}

#[test]
fn a_decided_delete_request_is_not_reopened() {
    let w = standard();
    // The member replays his own request as pending with a newer stamp.
    let replay = json!({ "id": "req-decided", "spaceId": S, "spaceFileId": "file-mine", "requestedByDeviceId": W, "status": "pending", "updatedAt": "2026-10-21T12:00:00.000Z" });
    assert_eq!(w.write("fileDeleteRequest", replay, W, NOW), "deny");
    // Deciding is management, and so is clearing the record.
    let decide = json!({ "id": "req-new", "spaceId": S, "spaceFileId": "file-mine", "requestedByDeviceId": W, "status": "accepted" });
    assert_eq!(w.write("fileDeleteRequest", decide, W, NOW), "deny");
    assert!(!w.delete("fileDeleteRequest", "req-decided", Value::Null, W, NOW));
    // Somebody else's request in his name.
    let foreign = json!({ "id": "req-g", "spaceId": S, "spaceFileId": "file-mine", "requestedByDeviceId": W, "status": "pending" });
    assert_eq!(w.write("fileDeleteRequest", foreign, G, NOW), "deny");
    // A new request of his own still goes (GDPR).
    let fresh = json!({ "id": "req-fresh", "spaceId": S, "spaceFileId": "file-mine", "requestedByDeviceId": W, "status": "pending" });
    assert_eq!(w.write("fileDeleteRequest", fresh, W, NOW), "allow");
}

#[test]
fn a_neighbours_ids_reach_nothing_here() {
    let w = standard();
    // The neighbour's folder and file under their own ids.
    assert_eq!(w.bridge(json!("fold-neighbour"), "see", W)["reason"], json!("unknown-folder"));
    let area = w.ask("resolveRoomForIndexRecord", json!({ "spaceId": S, "kind": "file", "recordId": "file-x" })).unwrap();
    assert_eq!(area["known"], json!(false));
    // A file of ours moved under the neighbour's folder is not room-less here.
    assert_eq!(w.write("file", json!({ "id": "file-mine", "spaceId": S, "folderId": "fold-neighbour", "createdByDeviceId": W }), W, NOW), "unresolved");
    // The neighbour's founder is no founder here.
    assert_eq!(w.write("settings", json!({ "id": S, "spaceId": S }), RM, NOW), "deny");
}

#[test]
fn a_guest_and_a_writer_stay_in_their_lanes() {
    let w = standard();
    assert_eq!(w.bridge(json!("fold-free"), "upload", G)["allowed"], json!(false));
    assert_eq!(w.bridge(json!("fold-free"), "see", G)["allowed"], json!(true));
    assert_eq!(w.write("file", json!({ "id": "f-g", "spaceId": S, "folderId": "fold-free", "createdByDeviceId": G }), G, NOW), "deny");
    // A writer may not take over or trash the founder's file in the room-less area.
    assert_eq!(w.write("file", json!({ "id": "file-founder", "spaceId": S, "folderId": "fold-free", "createdByDeviceId": W, "deletedAt": null }), W, NOW), "deny");
    assert_eq!(w.write("file", json!({ "id": "file-founder", "spaceId": S, "folderId": "fold-free", "createdByDeviceId": F, "deletedAt": "2026-10-21T12:00:00.000Z" }), W, NOW), "deny");
    assert!(!w.delete("file", "file-founder", Value::Null, W, NOW));
    assert!(w.delete("file", "file-mine", Value::Null, W, NOW));
    // A claimed room only counts for a record this device does not know.
    assert!(!w.delete("file", "file-founder", json!(R1), G, NOW));
    // A download record with no room is never fair game.
    assert!(!w.delete("download", "dl-gone", Value::Null, W, NOW));
}

#[test]
fn odd_requesters_never_pass_as_someone() {
    let w = standard();
    for who in [json!(5), json!({ "deviceId": F }), json!([F])] {
        let out = w.ask("evaluateRoomCloudAccess", json!({ "spaceId": S, "folderId": FR1, "op": "see", "requesterDeviceId": who, "me": ME }));
        assert!(out.is_err(), "{who}: {out:?}");
    }
    // Neither does an unknown op get a tick.
    let v = w.bridge(json!(FR1), "share", W);
    assert_ne!(v["allowed"], json!(true));
}

#[test]
fn a_cycle_and_a_deep_chain_fail_closed_and_fast() {
    // A cycle that never reaches a room.
    let w = world(
        json!([house()]),
        json!([]),
        json!({ "folder": [{ "id": "c1", "spaceId": S, "parentFolderId": "c2" }, { "id": "c2", "spaceId": S, "parentFolderId": "c1" }] }),
    );
    assert_eq!(w.bridge(json!("c1"), "upload", W)["reason"], json!("unknown-folder"));
    assert_eq!(w.write("file", json!({ "id": "f", "spaceId": S, "folderId": "c1", "createdByDeviceId": W }), W, NOW), "unresolved");
    // 5,000 folders deep, ending in the room: resolved, without a stack, in time.
    let mut list = vec![json!({ "id": FR1, "spaceId": S, "parentFolderId": null })];
    for i in 0..5_000 {
        let parent = if i == 0 { FR1.to_string() } else { format!("deep-{}", i - 1) };
        list.push(json!({ "id": format!("deep-{i}"), "spaceId": S, "parentFolderId": parent }));
    }
    let w = world(json!([house()]), json!([rights(R1, W, S, true)]), json!({ "folder": list }));
    let t = Instant::now();
    let v = w.bridge(json!("deep-4999"), "upload", W);
    assert_eq!(v["reason"], json!("granted"));
    assert_eq!(v["roomId"], json!(R1));
    assert!(t.elapsed() < Duration::from_secs(20), "{:?}", t.elapsed());
    // An over-long requester id is just somebody nobody knows.
    let long = "a".repeat(100_000);
    assert_eq!(w.bridge(json!(FR1), "see", &long)["reason"], json!("not-member"));
}

