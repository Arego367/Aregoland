//! Writes `native/shared/generated/vectors/device-sync-core.json` (3642k):
//! envelopes and a sealed receipt the core made on the own-device sync
//! channel, for the web app to open with its own receive path
//! (`DeviceSyncManager.handleIncomingFrame`) — the other half of
//! `device-sync.json`.
//!
//! Secrets, ids and IVs come from the system, so every run writes other
//! bytes: written once and committed, re-run only when the format changes.
//!
//!   cargo run --example device_sync_vectors   (in core/)

use aregoland_core::crypto::{self, b64url, sha256};
use aregoland_core::formats::device_sync::{self, PAIR_ROOM_PREFIX};
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/device-sync-core.json");
const CORE: &str = "AL-CORE-DEVICE-0001";
const WEB: &str = "AL-WEB-DEVICE-0002";

fn main() {
    let eudi_hash = crypto::hex(&sha256(&[&crypto::random::<32>().unwrap()]));
    let account_secret = b64url(&crypto::random::<32>().unwrap());
    let (channel_id, key) = device_sync::derive(&eudi_hash, &account_secret).unwrap();

    let events: [(&str, Value, bool); 4] = [
        ("outbox", json!({ "type": "sync_change", "pot": "contacts", "op": "upsert", "id": "c-core-1",
            "item": { "id": "c-core-1", "name": "Zoë Ğül", "note": "Ä\"\\/ <>&\n\u{1}", "n": 7, "ok": false, "none": null },
            "updatedAt": "2026-10-23T09:00:00.000Z", "origin": "Kern", "ts": "2026-10-23T09:00:01.000Z" }), true),
        ("remove", json!({ "type": "sync_change", "pot": "contacts", "op": "remove", "id": "c-core-2",
            "updatedAt": "2026-10-23T09:00:00.000Z", "origin": "Kern", "ts": "2026-10-23T09:00:01.000Z" }), true),
        ("volatile", json!({ "type": "sync_change", "pot": "contacts", "op": "upsert", "id": "c-core-1", "vol": true,
            "item": { "id": "c-core-1", "name": "Zoë" }, "updatedAt": "2026-10-23T09:00:00.000Z", "origin": "Kern", "ts": "2026-10-23T09:00:01.000Z" }), false),
        ("request", json!({ "type": "sync_state_request", "since": null, "ts": "2026-10-23T09:00:01.000Z" }), false),
    ];
    let mut envelopes = serde_json::Map::new();
    for (name, event, outbox) in events {
        let ob = outbox.then(|| device_sync::random_uuid().unwrap());
        let event_json = serde_json::to_string(&event).unwrap();
        let wire = device_sync::seal_envelope(&key, CORE, &event_json, ob.as_deref()).unwrap();
        envelopes.insert(name.into(), json!({ "event": event, "eventJson": event_json, "ob": ob, "wire": wire }));
    }
    // The core's receipt for an outbox entry of the web device.
    let ack_ob = device_sync::random_uuid().unwrap();
    let ack = device_sync::seal_ack(&key, CORE, WEB, &ack_ob).unwrap();

    let doc = json!({
        "format": "device-sync-core",
        "note": "Envelopes and a sealed receipt made by the core (core/src/formats/device_sync.rs) for the web app to open with DeviceSyncManager.handleIncomingFrame. Written by `cargo run --example device_sync_vectors`.",
        "material": { "eudiHash": eudi_hash, "accountSecret": account_secret, "channelId": channel_id, "keyHex": crypto::hex(key.raw()) },
        "pairRoom": { "own": CORE, "peer": WEB, "prefix": PAIR_ROOM_PREFIX, "room": device_sync::pair_room(PAIR_ROOM_PREFIX, &channel_id, CORE, WEB) },
        "sender": CORE,
        "receiver": WEB,
        "envelopes": envelopes,
        "ack": { "ob": ack_ob, "from": CORE, "to": WEB, "wire": ack },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
