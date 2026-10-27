//! Attacks on the house cloud's member→bridge relay (3835dg, card 10 10.56):
//! a member names a key outside its house, sizes and chunk numbers that would
//! fill the bridge's memory, a folder that is not the key's, or a key that
//! hides a download entry's pieces; and whether another house's storage
//! secret slots ever answer for this house. The room gates themselves are
//! card 6's (on the web); these are the core's decisions around them.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const S: &str = "sp-haus-1";
const CHUNK: f64 = 262_144.0;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_792_584_000_000) });
        Rig { m, store }
    }
    fn put(&self, name: &str, v: Value) {
        self.store.put(&LocalKey::known(name).unwrap(), v.to_string().as_bytes()).unwrap();
    }
    fn ask(&self, mut q: Value, name: &str) -> Value {
        q["q"] = json!(name);
        self.m.query(Card::Cloud, json!({ "houseRelay": q })).unwrap()
    }
    fn key_ok(&self, key: Value) -> bool {
        self.ask(json!({ "spaceId": json!(S).to_string(), "storageKey": key.to_string() }), "uploadKey") == json!(true)
    }
    fn list(&self, q: Value, name: &str) -> Value {
        serde_json::from_str(self.ask(q, name).as_str().unwrap()).unwrap()
    }
}

#[test]
fn a_member_uploads_only_into_its_own_house() {
    let r = Rig::new();
    assert!(r.key_ok(json!(format!("space-cloud/{S}/f-1"))));
    for bent in [
        format!("space-cloud/sp-haus-2/f-1"),
        format!("space-cloud/{S}/../sp-haus-2/f-1"),
        format!("space-cloud/{S}/%2e%2e/x"),
        format!("space-cloud/{S}/a\\b"),
        format!("cloud/{S}/f-1"),
        format!("space-cloud/{S}"),
        format!("SPACE-CLOUD/{S}/f-1"),
        format!("space-cloud/{S}/f\u{0}"),
        format!("space-cloud/{S}/{}", "a".repeat(600)),
    ] {
        assert!(!r.key_ok(json!(bent)), "{bent}");
    }
    // A house id that is a prefix of another house's id does not reach into it.
    assert_eq!(r.ask(json!({ "spaceId": "\"sp-haus\"", "storageKey": json!(format!("space-cloud/{S}/f-1")).to_string() }), "uploadKey"), json!(false));
}

#[test]
fn sizes_and_chunk_numbers_cannot_fill_the_bridge() {
    let r = Rig::new();
    let key = json!(format!("space-cloud/{S}/f-1")).to_string();
    let offer = |total: Value| r.ask(json!({ "spaceId": json!(S).to_string(), "totalBytes": total.to_string(), "storageKey": key, "folderId": "\"fo\"", "held": false }), "offer");
    assert_eq!(offer(json!(1_073_741_824u64)), json!(true));
    for t in [json!(1_073_741_825u64), json!(1e300), json!(-1), json!(0.5), json!("1"), json!(null)] {
        assert_eq!(offer(t.clone()), json!(false), "size {t}");
    }
    // An offer of 10 bytes allows one chunk; any other number is refused.
    let seq = |total: f64, s: Value| r.ask(json!({ "totalBytes": total, "seq": s.to_string(), "dataIsString": true }), "chunkSeq");
    assert_eq!(seq(10.0, json!(0)), json!(true));
    for s in [json!(1), json!(1_000_000), json!(-0.5), json!(1e21)] {
        assert_eq!(seq(10.0, s.clone()), json!(false), "seq {s}");
    }
    assert_eq!(seq(3.0 * CHUNK, json!(3)), json!(false));
    // A piece larger than a chunk, or more bytes than offered, breaks the upload;
    // a piece sent again replaces its copy and is not counted twice.
    let piece = |t: f64, rcv: f64, before: f64, len: f64| r.ask(json!({ "totalBytes": t, "receivedBytes": rcv, "before": before, "length": len }), "piece");
    assert_eq!(piece(4.0 * CHUNK, 0.0, 0.0, CHUNK + 1.0), Value::Null);
    assert_eq!(piece(10.0, 10.0, 0.0, 1.0), Value::Null);
    assert_eq!(piece(10.0, 10.0, 10.0, 10.0), json!(10));
    // Both limits on open transfers.
    assert_eq!(r.ask(json!({ "openOfSender": 3, "openTotal": 0 }), "admit"), json!(false));
    assert_eq!(r.ask(json!({ "openOfSender": 0, "openTotal": 12 }), "admit"), json!(false));
}

#[test]
fn the_gate_sees_every_real_folder_and_every_download_piece() {
    let r = Rig::new();
    let key = format!("space-cloud/{S}/f-1");
    r.put("aregoland_space_index_files", json!([
        { "id": "f-1", "spaceId": S, "folderId": "open", "storageKey": key, "storageProvider": "custom-s3" },
        { "id": "f-2", "spaceId": S, "folderId": "closed", "storageKey": key, "storageProvider": "custom-s3" },
        { "id": "f-3", "spaceId": "sp-haus-2", "folderId": "elsewhere", "storageKey": key, "storageProvider": "custom-s3" },
    ]));
    r.put("aregoland_space_index_versions", json!([{ "id": "v-1", "spaceId": S, "fileId": "f-4", "storageKey": key }, { "id": "f-4x", "spaceId": S, "fileId": "f-2", "storageKey": format!("{key}/v-old") }]));
    // A smuggled second record under the same key: the closed folder is gated too, and another house's records never count.
    let folders = r.list(json!({ "spaceId": S, "storageKey": json!(key).to_string(), "provider": "\"custom-s3\"", "anyProvider": false }), "folders");
    assert_eq!(folders, json!(["open", "closed"]));
    let any = r.list(json!({ "spaceId": S, "storageKey": json!(format!("{key}/v-old")).to_string(), "anyProvider": true }), "folders");
    assert_eq!(any, json!(["closed"]), "an old version lies in its file's folder");
    // A download entry's pieces are its room's: `.c<n>` only, not a look-alike.
    let dk = format!("space-downloads/{S}/d-1");
    r.put("aregoland_space_index_downloads", json!([{ "id": "d-1", "spaceId": S, "roomId": "room", "storageKey": dk }]));
    let rooms = |k: String| r.list(json!({ "spaceId": S, "storageKey": json!(k).to_string() }), "downloadRooms");
    assert_eq!(rooms(format!("{dk}.c7")), json!(["room"]));
    assert_eq!(rooms(dk.clone()), json!(["room"]));
    assert_eq!(rooms(format!("{dk}.c7/x")), json!([]));
}

#[test]
fn another_houses_slots_never_answer_for_this_one() {
    let r = Rig::new();
    let slot = |space: &str, folder: &str, position: u32, provider: &str| json!({ "id": format!("{space}:{folder}:{position}"), "spaceId": space, "folderId": folder, "position": position, "provider": provider, "secrets": {}, "updatedAt": "2026-10-21T11:00:00.000Z" });
    r.put("aregoland_space_cloud_folder_secrets", json!([
        slot("sp-haus-2", "fo", 0, "custom-s3"),
        slot(S, "fo-other", 0, "webdav"),
        slot(S, "fo", 1, "custom-s3"),
    ]));
    let slots = r.list(json!({ "spaceId": S, "folderId": "fo", "anyProvider": true, "sorted": true }), "slots");
    assert_eq!(slots, json!([{ "position": 1, "provider": "custom-s3" }]), "neither the other house's slot nor the look-alike folder's");
}
