//! The house cloud relay's flow rules (5201d, card 10 10.56) against the web
//! app's vectors (house-relay-flow.json; writer
//! `scripts/native-shared/vectors/house-relay-flow.ts`, written before
//! `space-cloud-relay.ts` asked these rules of the core). Each frame the web
//! got is routed again on the core and what the web sent back must follow
//! from the core's answer: the gates before anything, the bridge's door and
//! limits, whether a chunk, go or cancel belongs to its transfer, a full
//! storage moving on, the folders an upload must be allowed in, the member's
//! bridge pick and the pieces of a download; the slot this device serves is
//! asked on the stores the steps ran on.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-relay-flow.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new(v: &Value) -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(v["now"].as_i64().unwrap()) });
        let r = Rig { m, store };
        for (k, t) in v["stores"].as_object().unwrap() {
            if let Some(t) = t.as_str() {
                r.store.put(&LocalKey::known(k).unwrap_or_else(|| panic!("no key {k}")), t.as_bytes()).unwrap();
            }
        }
        r
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseRelay": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
}

fn t(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { Value::String(v.to_string()) }
}

fn step<'a>(v: &'a Value, name: &str) -> &'a Value {
    v["steps"].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no step {name}"))
}

/// The ops of the frames a step sent, as `op` or `op reason`.
fn sent(s: &Value) -> Vec<String> {
    s["sends"].as_array().unwrap().iter().map(|x| {
        let f = &x[2];
        match f["reason"].as_str() {
            Some(r) => format!("{} {r}", f["op"].as_str().unwrap()),
            None => f["op"].as_str().unwrap().to_string(),
        }
    }).collect()
}

/// Card 6's member check as the bridge asks it (the founder, a member or a member's further device).
fn member(v: &Value, space: &str, who: &str) -> bool {
    v["houses"].as_array().unwrap().iter().filter(|h| h["id"] == space).any(|h| {
        h["founderId"] == who
            || h["members"].as_array().unwrap().iter().any(|m| m["deviceId"] == who || m["memberDevices"]["devices"].as_array().is_some_and(|d| d.iter().any(|x| x["deviceId"] == who)))
    })
}

#[test]
fn every_bridge_frame_routed_and_admitted_again() {
    let v = vectors();
    let r = Rig::new(&v);
    let mut played = 0;
    for s in v["steps"].as_array().unwrap().iter().filter(|s| s["side"] == "bridge") {
        let name = s["name"].as_str().unwrap();
        let m = &s["message"];
        let op = m["op"].as_str().unwrap();
        let routed = r.ask(json!({ "q": "route", "sender": s["sender"], "me": s["me"], "msgSpace": t(&m["space_id"]), "envelopeSpace": s["envSpace"], "op": op, "own": Value::Null, "ok": false }));
        let out = sent(s);
        if routed["to"] == "ignore" {
            assert!(out.is_empty(), "{name}: ignored, yet sent {out:?}");
            played += 1;
            continue;
        }
        assert_eq!(routed["to"], "bridge", "{name}");
        let sender = routed["sender"].as_str().unwrap();
        let is_member = member(&v, m["space_id"].as_str().unwrap(), sender);
        // The open counts never reach the limit but in the steps that say so.
        let (mine, all) = if name.starts_with("open transfer r-c3") || name.starts_with("a fourth open transfer") { (3, 3) } else { (0, 0) };
        let entry = r.ask(json!({ "q": "bridgeEntry", "op": op, "member": is_member, "openOfSender": mine, "openTotal": all }));
        match entry.as_str().unwrap() {
            "rejectDenied" => assert_eq!(out, ["reject denied"], "{name}"),
            "rejectError" => assert_eq!(out, ["reject error"], "{name}"),
            "ignore" => assert!(out.is_empty(), "{name}: {out:?}"),
            "go" => {}
            e => panic!("{name}: {e}"),
        }
        played += 1;
    }
    assert!(played >= 35, "played {played}");
    // The gates before anything: the sender trimmed, never this device, the envelope's house.
    let padded = step(&v, "a padded sender is trimmed (a member)");
    let routed = r.ask(json!({ "q": "route", "sender": padded["sender"], "me": padded["me"], "msgSpace": t(&padded["message"]["space_id"]), "envelopeSpace": padded["envSpace"], "op": "upload-offer", "own": Value::Null, "ok": false }));
    assert_eq!(routed, json!({ "to": "bridge", "sender": v["member"] }));
    for name in ["no sender", "this device itself", "the message names another house"] {
        assert!(sent(step(&v, name)).is_empty(), "{name}");
    }
}

#[test]
fn a_chunk_go_or_cancel_belongs_to_its_transfer() {
    let v = vectors();
    let r = Rig::new(&v);
    let (m, g, s, other) = (&v["member"], &v["guest"], &v["space"], &v["otherSpace"]);
    let held = json!({ "requester": m, "spaceId": s });
    let by = |sender: &Value, space: &Value| r.ask(json!({ "q": "heldBy", "held": t(&held), "sender": sender, "msgSpace": t(space) }));
    // `a chunk from someone else`, `a chunk naming another house`, `a go from someone else` sent nothing.
    assert_eq!(by(g, s), json!(false));
    assert!(sent(step(&v, "a chunk from someone else")).is_empty());
    assert_eq!(by(m, other), json!(false));
    assert!(sent(step(&v, "a chunk naming another house")).is_empty());
    assert!(sent(step(&v, "a go from someone else")).is_empty());
    assert_eq!(by(m, s), json!(true));
    assert_eq!(sent(step(&v, "the member's chunk: the full storage, then the next slot")), ["upload-result"]);
    assert_eq!(sent(step(&v, "the go: the bytes stream to the member")), ["download-chunk"]);
    assert_eq!(r.ask(json!({ "q": "heldBy", "held": Value::Null, "sender": m, "msgSpace": t(s) })), json!(false));
    // Only the requester cancels: G's cancel changes nothing, M's ends the transfer — the chunk after it is dropped.
    let cancel = |who: &Value| r.ask(json!({ "q": "mayCancel", "requester": t(m), "sender": who }));
    assert_eq!(cancel(g), json!(false));
    assert_eq!(cancel(m), json!(true));
    assert!(sent(step(&v, "a chunk after the cancel")).is_empty());
    assert_eq!(r.ask(json!({ "q": "mayCancel", "sender": m })), json!(false), "no requester, no cancel");
}

#[test]
fn a_full_storage_moves_on_and_the_upload_gate() {
    let v = vectors();
    let r = Rig::new(&v);
    let s = step(&v, "the member's chunk: the full storage, then the next slot");
    let puts = s["storage"].as_array().unwrap();
    assert_eq!(puts.len(), 2, "the full slot, then the next");
    assert!(puts[0].as_str().unwrap().contains("/full/") && puts[1].as_str().unwrap().contains("/room/"));
    let failed = |adapter: bool, status: f64| r.ask(json!({ "q": "uploadFailed", "adapterError": adapter, "status": status }));
    assert_eq!(failed(true, 507.0), json!("next"));
    assert_eq!(failed(true, 413.0), json!("next"));
    assert_eq!(failed(true, 403.0), json!("stop"));
    assert_eq!(failed(false, 507.0), json!("stop"));
    let gate = r.ask(json!({ "q": "uploadGate", "claimed": "\"fo-top\"", "real": "[\"fo-2\",\"fo-top\",\"fo-2\"]" }));
    assert_eq!(gate, json!("[\"fo-top\",\"fo-2\"]"));
}

#[test]
fn the_member_side_replayed() {
    let v = vectors();
    let r = Rig::new(&v);
    let mut played = 0;
    for s in v["steps"].as_array().unwrap().iter().filter(|s| s["side"] == "member") {
        let name = s["name"].as_str().unwrap();
        let kind = if name.starts_with("upload") { "upload" } else { "download" };
        // The member's transfer as the adapter keeps it: picking, then a winner.
        let mut winner: Option<String> = None;
        let mut pieces: Vec<i64> = Vec::new();
        let mut last: Option<i64> = None;
        let mut outcome = "pending".to_string();
        for f in s["fed"].as_array().unwrap() {
            if outcome != "pending" {
                break;
            }
            let from = f["from"].as_str().unwrap();
            let m = &f["message"];
            let op = m["op"].as_str().unwrap();
            let own = json!({ "offering": winner.is_none(), "winner": winner, "type": kind });
            let routed = r.ask(json!({ "q": "route", "sender": from, "me": s["me"], "msgSpace": t(&m["space_id"]), "envelopeSpace": v["space"], "op": op, "own": t(&own), "ok": m["ok"].as_bool().unwrap_or(false) }));
            match routed["to"].as_str().unwrap() {
                "offer" => match r.ask(json!({ "q": "offerAnswer", "op": op, "reason": t(&m["reason"]) })).as_str().unwrap() {
                    "win" => winner = Some(from.to_string()),
                    "denied" => outcome = "denied".into(),
                    _ => {}
                },
                "uploadResult" => outcome = if m["ok"] == true { "ok".into() } else { "failed".into() },
                "downloadChunk" => {
                    let seq = m["seq"].as_i64().unwrap();
                    if !pieces.contains(&seq) {
                        pieces.push(seq);
                    }
                    if m["last"] == true {
                        last = Some(seq);
                    }
                    if r.ask(json!({ "q": "complete", "count": pieces.len(), "lastSeq": last })) == json!(true) {
                        outcome = "ok".into();
                    }
                }
                "downloadResult" => outcome = "failed".into(),
                "cancel" => outcome = "cancelled".into(),
                _ => {}
            }
        }
        let ret = s["ret"].as_str().unwrap();
        let expect = match outcome.as_str() {
            "ok" => !ret.contains("throws"),
            "denied" => ret.contains("RoomCloudAccessDeniedError"),
            "failed" => ret.contains("throws") && !ret.contains("Denied") && !ret.contains("relay_cancelled"),
            "cancelled" => ret.contains("relay_cancelled"),
            _ => false,
        };
        assert!(expect, "{name}: the core says {outcome}, the web gave {ret}");
        // The winner got the stream: an upload's chunks, a download's go.
        if let Some(w) = &winner {
            let to_winner = s["sends"].as_array().unwrap().iter().filter(|x| x[0] == json!(w)).count();
            assert!(to_winner >= 1 || outcome == "denied", "{name}: nothing went to the winner {w}");
        }
        played += 1;
    }
    assert_eq!(played, 8);
}

#[test]
fn the_slot_this_device_serves() {
    let v = vectors();
    let r = Rig::new(&v);
    let (s, me) = (v["space"].as_str().unwrap(), v["bridge"].as_str().unwrap());
    let slot = |folder: &str, pos: Value, provider: &str, who: &str| r.ask(json!({ "q": "bridgeSlot", "spaceId": s, "folderId": folder, "position": pos, "provider": provider, "me": who }));
    let bucket = |x: Value| -> Option<String> { x.as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()["bucket"].as_str().unwrap().to_string()) };
    assert_eq!(bucket(slot("fo-top", json!(0), "custom-s3", me)), Some("full".into()));
    assert_eq!(bucket(slot("fo-top", json!(1), "custom-s3", me)), Some("room".into()));
    assert_eq!(bucket(slot("fo-sub", json!(1), "custom-s3", me)), Some("room".into()), "a subfolder serves its top folder's chain");
    assert_eq!(slot("fo-top", json!(0), "webdav", me), Value::Null, "the slot holds another provider");
    assert_eq!(slot("fo-top", json!(2), "custom-s3", me), Value::Null, "no slot there");
    assert_eq!(slot("fo-none", json!(0), "custom-s3", me), Value::Null, "a folder without slots");
    assert_eq!(slot("fo-top", json!("0"), "custom-s3", me), slot("fo-top", json!(0), "custom-s3", me), "a position as text names the same slot id");
    // The bridge served the download from the first slot of the provider: the full bucket.
    assert!(step(&v, "the go: the bytes stream to the member")["storage"][0].as_str().unwrap().contains("/full/"));
}
