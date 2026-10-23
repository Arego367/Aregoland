//! Own-device sync engine (3642l) driven through its protocol: two or three
//! engines on the in-memory line of `sync_net` (pair rooms on a stand-in
//! server, a stand-in WebRTC driver).
//!
//! Covered: change and receipt; a line drop with the resend at the next
//! meeting; a repeat that is dropped (and re-acknowledged); a foreign key
//! refused (and counted as broken sync); a meeting over the relay only, with
//! its receipt back (3642al); the snapshot request and the first snapshot after
//! pairing; the old key's grace window (685/1531).

mod sync_net;

use aregoland_core::doors::keys;
use aregoland_core::formats::device_sync::{self, SyncError, SyncKey};
use aregoland_core::store::Store;
use aregoland_core::transport::sync::mesh::{LinkState, DIRECT_RETRY_INTERVAL_MS};
use aregoland_core::transport::sync::{self as sync, grace, LinkEvent, Output, Refusal, RECENT_SEND_WINDOW_MS, RECENT_SNAPSHOT_WINDOW_MS};
use serde_json::Value;
use sync_net::*;

const A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const B: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const C: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";

fn acked(net: &Net, id: &str, ob: &str) -> bool {
    net.dev(id).has(|o| matches!(o, Output::Acked { ob: x } if x == ob))
}

fn refused(net: &Net, id: &str, why: &Refusal) -> usize {
    net.dev(id).log.iter().filter(|o| matches!(o, Output::Refused { why: w, .. } if w == why)).count()
}

fn changes(net: &Net, id: &str) -> Vec<Value> {
    net.dev(id).events_of("sync_change").into_iter().cloned().collect()
}

#[test]
fn meeting_on_start_opens_direct_and_asks_for_state() {
    let net = Net::new(&[A, B], true);
    for (me, other) in [(A, B), (B, A)] {
        assert_eq!(net.dev(me).engine.link_state(other), Some(LinkState::Connected), "{me} → {other}");
        assert!(net.dev(me).has(|o| matches!(o, Output::PeerReachable { peer } if peer == other)));
        // The meeting's „what came since X?", sealed, once.
        assert_eq!(net.dev(me).events_of("sync_state_request").len(), 1, "{me} got one state request");
        assert!(net.dev(me).refusals().is_empty(), "{me}: {:?}", net.dev(me).refusals());
    }
    // Both sides laid the same pair room.
    assert_eq!(net.room(A, B), net.room(B, A));
    assert!(net.room(A, B).starts_with("dsrtc:"));
}

#[test]
fn change_and_receipt() {
    let mut net = Net::new(&[A, B], true);
    let now = net.now;
    let ev = change("c1", "Ada", "2026-10-21T12:00:00.000Z");
    let ob = net.engine(A).broadcast(&ev, now).expect("a lasting change gets an outbox id");
    net.run();

    // B opened it: the event as sent, `_bind` taken off.
    let got = changes(&net, B);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0], serde_json::from_str::<Value>(&ev).unwrap());
    assert!(got[0].get("_bind").is_none());
    assert_eq!(net.dev(B).events.iter().find(|(_, e)| e["type"] == "sync_change").unwrap().0, A);

    // The envelope on the wire: id = ob, clear ob, sender A.
    let envs = net.envelopes_with_ob(A, B);
    assert_eq!(envs.len(), 1);
    let env: Value = serde_json::from_str(&envs[0]).unwrap();
    assert_eq!((env["id"].as_str(), env["ob"].as_str(), env["sender"].as_str()), (Some(ob.as_str()), Some(ob.as_str()), Some(A)));

    // B's sealed receipt came back and cleared the outbox (store key gone).
    assert_eq!(net.receipts(B, A).len(), 1);
    assert!(acked(&net, A, &ob));
    assert!(net.dev(A).engine.outbox().is_empty());
    assert_eq!(net.dev(A).stored(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX), None);

    // Each side now knows the other sends sealed (downgrade guard), stored.
    assert!(net.dev(A).engine.sealed_peers().has(B));
    assert!(net.dev(B).engine.sealed_peers().has(A));
    assert_eq!(net.dev(B).stored(&keys::AREGOLAND_DEVICE_SYNC_SEALED_PEERS).as_deref(), Some(&*format!("[\"{A}\"]")));

    // The replay memory is written after its delay, in the web's row form.
    let seen = net.dev(B).engine.seen().get(&ob).cloned().expect("remembered");
    assert_eq!((seen.ob.as_deref(), seen.sealed), (Some(ob.as_str()), true));
    assert_eq!(net.dev(B).stored(&keys::AREGOLAND_DEVICE_SYNC_SEEN), None, "not before its delay");
    net.advance(2_000);
    let stored = net.dev(B).stored(&keys::AREGOLAND_DEVICE_SYNC_SEEN).unwrap();
    assert!(stored.contains(&format!("[\"{ob}\",\"=\",1,{now}]")), "{stored}");
}

#[test]
fn transient_events_do_not_wait_in_the_outbox() {
    let mut net = Net::new(&[A, B], true);
    let now = net.now;
    assert_eq!(net.engine(A).broadcast(r#"{"type":"call_handled","callerDeviceId":"x"}"#, now), None);
    net.run();
    assert!(net.dev(A).engine.outbox().is_empty());
    assert_eq!(net.dev(B).events_of("call_handled").len(), 1, "it still went live");
    assert!(net.receipts(B, A).is_empty(), "no ob, no receipt");
}

#[test]
fn newer_state_of_the_same_entity_replaces_the_waiting_one() {
    let mut net = Net::new(&[A, B], true);
    net.line_down(B);
    let now = net.now;
    let first = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    let second = net.engine(A).broadcast(&change("c1", "Ada L.", "2026-10-21T12:00:01.000Z"), now).unwrap();
    net.engine(A).broadcast(&change("c2", "Bob", "2026-10-21T12:00:01.000Z"), now).unwrap();
    let ids: Vec<&str> = net.dev(A).engine.outbox().items().iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids.len(), 2);
    assert!(!ids.contains(&first.as_str()) && ids[0] == second);
    net.line_up(B);
    let names: Vec<String> = changes(&net, B).iter().map(|e| e["item"]["name"].as_str().unwrap().to_string()).collect();
    assert_eq!(names, ["Ada L.", "Bob"]);
    assert!(net.dev(A).engine.outbox().is_empty());
}

#[test]
fn line_drop_then_resend_at_the_next_meeting() {
    let mut net = Net::new(&[A, B], true);
    net.line_down(B);
    assert_eq!(net.dev(A).engine.link_state(B), Some(LinkState::Offline));
    assert!(!net.dev(A).engine.present_own_device_ids().contains(&B.to_string()));

    net.advance(1_000);
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    assert!(net.envelopes_with_ob(A, B).is_empty(), "nothing left while B is away");
    assert_eq!(net.dev(A).engine.outbox().items().len(), 1);
    // The outbox is in the store in the web's record form.
    let stored = net.dev(A).stored(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX).unwrap();
    assert!(stored.starts_with(&format!("[{{\"id\":\"{ob}\",\"key\":\"sync_change:contact:c1\",\"event\":{{")), "{stored}");
    assert!(stored.ends_with(&format!(",\"queuedAt\":{now}}}]")), "{stored}");

    net.advance(20_000);
    net.line_up(B);
    // The meeting drained the outbox: delivered once, acknowledged, cleared.
    assert_eq!(changes(&net, B).len(), 1);
    assert!(acked(&net, A, &ob));
    assert!(net.dev(A).engine.outbox().is_empty());
    assert_eq!(net.dev(A).engine.link_state(B), Some(LinkState::Connected));
}

#[test]
fn outbox_survives_a_restart_and_goes_at_the_first_meeting() {
    let mut net = Net::new(&[A, B], true);
    net.line_down(B);
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    // A restarts from its store.
    let store = net.dev(A).store.clone();
    net.engine(A).stop();
    net.run();
    net.devs.retain(|d| d.id != A);
    net.advance(10_000);
    net.add(A, store, SECRET);
    net.run();
    assert_eq!(net.dev(A).engine.outbox().items().len(), 1);
    net.line_up(B);
    assert_eq!(changes(&net, B).len(), 1);
    assert!(acked(&net, A, &ob));
}

#[test]
fn a_repeat_is_dropped_and_acknowledged_again() {
    let mut net = Net::new(&[A, B], true);
    // The receipt is lost on the way back.
    net.swallow.push((B.into(), A.into(), 1));
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    assert_eq!(changes(&net, B).len(), 1);
    assert!(!acked(&net, A, &ob));
    assert_eq!(net.dev(A).engine.outbox().items().len(), 1);

    // A meeting within RECENT_SEND_WINDOW_MS does not send it again (2943).
    net.line_down(B);
    net.line_up(B);
    assert_eq!(net.envelopes_with_ob(A, B).len(), 1);

    // After the window the next meeting resends; B drops the repeat, answers
    // the receipt again (for the ob it opened), A clears.
    net.advance(RECENT_SEND_WINDOW_MS + 1_000);
    net.line_down(B);
    net.line_up(B);
    assert_eq!(net.envelopes_with_ob(A, B).len(), 2);
    assert_eq!(changes(&net, B).len(), 1, "the repeat did not reach the handlers");
    assert_eq!(refused(&net, B, &Refusal::Repeat), 1);
    assert_eq!(net.receipts(B, A).len(), 2);
    assert!(acked(&net, A, &ob));
    assert!(net.dev(A).engine.outbox().is_empty());
}

#[test]
fn a_foreign_key_is_refused_and_counted() {
    // X joined by hash recovery (662): same channel, other account secret —
    // it meets A but reads nothing, and nothing of it is read.
    const X: &str = "f9f9f9f9f9f9f9f9f9f9f9f9";
    let mut net = Net::empty(true);
    net.add(A, store_for(A, &[A, X]), SECRET);
    net.add(X, store_for(X, &[A, X]), "QW5PdGhlci1hY2NvdW50LXNlY3JldA");
    net.run();
    assert_eq!(net.dev(A).engine.link_state(X), Some(LinkState::Connected));
    // The meeting's state request already did not open (count 1).
    assert_eq!(refused(&net, A, &Refusal::Frame(SyncError::DoesNotOpen)), 1);
    for k in 0..2 {
        let now = net.now;
        net.engine(X).broadcast(&change(&format!("x{k}"), "X", "2026-10-21T12:00:00.000Z"), now).unwrap();
        net.run();
    }
    assert!(net.dev(A).events.iter().all(|(from, _)| from != X), "nothing of X reached the handlers");
    assert_eq!(refused(&net, A, &Refusal::Frame(SyncError::DoesNotOpen)), 3);
    assert!(net.receipts(A, X).is_empty(), "no receipt for what did not open");
    assert_eq!(net.dev(X).engine.outbox().items().len(), 2);
    // Three in a row: broken sync, stored, toast once.
    assert!(net.dev(A).has(|o| matches!(o, Output::BrokenChanged)));
    assert_eq!(net.dev(A).log.iter().filter(|o| matches!(o, Output::BrokenToast)).count(), 1);
    let broken = sync::load_sync_decrypt_failure(net.dev(A).store()).expect("broken mark");
    assert_eq!(broken.since, "2026-10-21T12:00:00.000Z");
    assert!(net.dev(A).stored(&keys::AREGOLAND_DEVICE_SYNC_BROKEN).unwrap().contains(X));
}

#[test]
fn relay_only_meeting_gets_its_receipt_back() {
    // NAT on both sides: no direct channel ever opens.
    let mut net = Net::new(&[A, B], false);
    assert_eq!(net.dev(A).engine.link_state(B), Some(LinkState::Connecting));
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    assert!(net.wire.iter().all(|w| w.from != A), "nothing leaves before the relay is allowed");

    // A's second failed try puts A on the relay — a fresh meeting: the outbox
    // goes through the pair room. A ticks first, so B has not fallen back by
    // its own count when the envelope arrives (3642al).
    net.advance(DIRECT_RETRY_INTERVAL_MS);
    assert_eq!(net.dev(A).engine.link_state(B), Some(LinkState::Relay));
    assert_eq!(changes(&net, B).len(), 1);
    assert!(net.wire.iter().all(|w| w.room.is_some()), "every frame went over the relay");
    assert!(!net.dev(B).has(|o| matches!(o, Output::ReceiptNotSent { .. })), "{:?}", net.dev(B).log);
    assert_eq!(net.receipts(B, A).len(), 1);
    assert!(acked(&net, A, &ob));
    assert!(net.dev(A).engine.outbox().is_empty());
    assert_eq!(net.dev(B).engine.link_state(A), Some(LinkState::Relay));
    // The relay frame is the web's shape.
    let w = net.wire.iter().find(|w| w.from == A).unwrap();
    let v: Value = serde_json::from_str(&w.text).unwrap();
    assert_eq!(v.as_object().unwrap().keys().collect::<Vec<_>>(), ["_dsrelay", "room"]);
    assert_eq!(v["room"], net.room(A, B));
}

#[test]
fn a_receipt_that_cannot_leave_is_reported() {
    // B hears A's envelope on the room while its own link has no way back.
    let mut net = Net::new(&[A, B], true);
    let room = net.room(B, A);
    let raw = device_sync::seal_envelope(&SyncKey::derive(SECRET).unwrap(), A, &change("c9", "Z", "2026-10-21T12:00:00.000Z"), Some("ob-9")).unwrap();
    net.line_down(B);
    // Only the frame, not the room (the line is down): B cannot answer.
    let now = net.now;
    net.engine(B).link_event(LinkEvent::Signal { room, text: format!("{{\"_dsrelay\":{},\"room\":\"r\"}}", serde_json::to_string(&raw).unwrap()) }, now);
    net.run();
    assert_eq!(changes(&net, B).len(), 1);
    assert!(net.dev(B).has(|o| matches!(o, Output::ReceiptNotSent { ob, why: "no line", .. } if ob == "ob-9")), "{:?}", net.dev(B).log);
}

#[test]
fn three_devices_each_get_the_change() {
    let mut net = Net::new(&[A, B, C], true);
    let now = net.now;
    let ob = net.engine(B).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    assert_eq!(changes(&net, A).len(), 1);
    assert_eq!(changes(&net, C).len(), 1);
    assert_eq!(net.receipts(A, B).len(), 1);
    assert_eq!(net.receipts(C, B).len(), 1);
    assert!(acked(&net, B, &ob));
    // Rooms are per pair.
    assert_ne!(net.room(A, B), net.room(A, C));
    assert_ne!(net.room(A, C), net.room(B, C));
}

#[test]
fn snapshot_request_and_the_first_snapshot_after_pairing() {
    let mut net = Net::empty(true);
    net.add(A, store_for(A, &[A, B]), SECRET);
    let b_store = store_for(B, &[A, B]);
    sync::mark_device_needs_initial_snapshot(b_store.as_ref()).unwrap();
    net.add(B, b_store, SECRET);
    assert!(net.dev(B).engine.needs_initial_snapshot());
    net.run();

    // B asked: its meeting request and the full one of a fresh device.
    let reqs = net.dev(A).events_of("sync_state_request").len();
    assert_eq!(reqs, 2, "{:?}", net.dev(A).events);
    for e in net.dev(A).events_of("sync_state_request") {
        assert_eq!(e["since"], Value::Null);
        assert_eq!(e["ts"], "2026-10-21T12:00:00.000Z");
    }
    assert!(net.dev(B).engine.outbox().is_empty(), "requests never wait");

    // A's host answers with a full state; B notes the first snapshot.
    assert!(net.engine(A).send_event_to(B, r#"{"type":"sync_state","full":true,"pots":{},"ts":"2026-10-21T12:00:00.000Z"}"#));
    net.run();
    assert_eq!(net.dev(B).events_of("sync_state").len(), 1);
    assert!(net.dev(B).has(|o| matches!(o, Output::InitialSnapshotReceived)));
    assert!(!net.dev(B).engine.needs_initial_snapshot());
    assert_eq!(net.dev(B).stored(&keys::AREGOLAND_DEVICE_SYNC_NEEDS_INITIAL), None);
    assert!(net.receipts(B, A).is_empty(), "a live answer carries no ob");

    // At most once a minute per peer.
    net.dev_mut(A).clear_log();
    net.line_down(B);
    net.line_up(B);
    assert!(net.dev(A).events_of("sync_state_request").is_empty());
    net.advance(RECENT_SNAPSHOT_WINDOW_MS);
    net.line_down(B);
    net.line_up(B);
    assert_eq!(net.dev(A).events_of("sync_state_request").len(), 1);
}

#[test]
fn the_host_builds_the_state_request() {
    let mut net = Net::empty(true);
    net.add(A, store_for(A, &[A, B]), SECRET);
    net.add(B, store_for(B, &[A, B]), SECRET);
    net.engine(B).set_state_request_builder(|peer, full, _now| Some(format!("{{\"type\":\"sync_state_request\",\"since\":\"2026-10-20T00:00:00.000Z\",\"peer\":\"{peer}\",\"full\":{full}}}")));
    net.run();
    let reqs = net.dev(A).events_of("sync_state_request");
    assert_eq!(reqs.len(), 1);
    assert_eq!((reqs[0]["since"].as_str(), reqs[0]["peer"].as_str(), reqs[0]["full"].as_bool()), (Some("2026-10-20T00:00:00.000Z"), Some(A), Some(false)));
}

#[test]
fn future_timestamps_are_clamped_on_receipt() {
    let mut net = Net::new(&[A, B], true);
    let now = net.now;
    net.engine(A).broadcast(&change("c1", "Ada", "2030-01-01T00:00:00.000Z"), now).unwrap();
    net.run();
    let got = &changes(&net, B)[0];
    assert_eq!(got["ts"], "2026-10-21T12:00:00.000Z");
    assert_eq!(got["updatedAt"], "2026-10-21T12:00:00.000Z");
}

fn rotated_a_store(prev_at: i64) -> std::sync::Arc<aregoland_core::store::MemoryStore> {
    let s = store_for(A, &[A, B]);
    s.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV, OLD_SECRET.as_bytes()).unwrap();
    s.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, prev_at.to_string().as_bytes()).unwrap();
    s
}

#[test]
fn old_key_opens_within_its_grace_window_and_not_after() {
    // A rotated a day ago (new SECRET, OLD_SECRET in its window); B has not yet.
    let mut net = Net::empty(true);
    net.add(A, rotated_a_store(T0 - 24 * 3_600_000), SECRET);
    net.add(B, store_for(B, &[A, B]), OLD_SECRET);
    net.run();
    assert!(net.dev(A).engine.has_prev_key());

    let now = net.now;
    let ob = net.engine(B).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    assert_eq!(changes(&net, A).len(), 1, "the old key opened it");
    // A answers with its current key — B cannot read that yet (as the web
    // app: the rotation module brings B the new secret).
    assert_eq!(net.receipts(A, B).len(), 1);
    assert!(!acked(&net, B, &ob));
    assert!(refused(&net, B, &Refusal::Frame(SyncError::DoesNotOpen)) >= 1);

    // A receipt sealed with the old key opens at A too.
    let a_ob = net.engine(A).broadcast(&change("c2", "Bob", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    let old_ack = device_sync::seal_ack(&SyncKey::derive(OLD_SECRET).unwrap(), B, A, &a_ob).unwrap();
    net.inject(A, LinkEvent::DirectFrame { peer: B.into(), text: old_ack });
    assert!(acked(&net, A, &a_ob));

    // Fourteen days after the rotation the window is shut: refused, both
    // stored keys gone, the derived old key dropped.
    net.now = T0 - 24 * 3_600_000 + grace::PREV_GRACE_MS + 1;
    let now = net.now;
    net.engine(B).broadcast(&change("c3", "Cy", "2026-11-04T12:00:00.000Z"), now).unwrap();
    net.run();
    assert_eq!(changes(&net, A).len(), 1, "nothing more opened");
    assert!(refused(&net, A, &Refusal::Frame(SyncError::DoesNotOpen)) >= 1);
    assert!(!net.dev(A).engine.has_prev_key());
    assert_eq!(net.dev(A).stored(&keys::AREGOLAND_ACCOUNT_SECRET_PREV), None);
    assert_eq!(net.dev(A).stored(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT), None);
}

#[test]
fn grace_stamp_rules() {
    let s = aregoland_core::store::MemoryStore::new();
    assert_eq!(grace::prev_account_secret(&s, T0), None);
    s.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV, b"old").unwrap();
    // No stamp: stamped now, open.
    assert_eq!(grace::prev_account_secret(&s, T0).as_deref(), Some("old"));
    assert_eq!(s.get(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT).unwrap().unwrap(), T0.to_string().as_bytes());
    // A future stamp is pulled back to now.
    s.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, (T0 + 99_999).to_string().as_bytes()).unwrap();
    assert!(grace::prev_account_secret(&s, T0).is_some());
    assert_eq!(s.get(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT).unwrap().unwrap(), T0.to_string().as_bytes());
    // Garbage stamp: restamped.
    s.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, b"soon").unwrap();
    assert!(grace::prev_account_secret(&s, T0 + 5).is_some());
    assert_eq!(s.get(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT).unwrap().unwrap(), (T0 + 5).to_string().as_bytes());
    // Exactly at the edge still open, one past closed and cleared.
    assert!(grace::prev_account_secret(&s, T0 + 5 + grace::PREV_GRACE_MS).is_some());
    assert_eq!(grace::prev_account_secret(&s, T0 + 6 + grace::PREV_GRACE_MS), None);
    assert_eq!(s.get(&keys::AREGOLAND_ACCOUNT_SECRET_PREV).unwrap(), None);
}

#[test]
fn a_rejected_room_and_a_leaving_peer_take_the_link_offline() {
    let mut net = Net::new(&[A, B], true);
    let room = net.room(A, B);
    net.inject(A, LinkEvent::Rejected { room: room.clone(), reason: "not_a_member".into() });
    assert_eq!(net.dev(A).engine.link_state(B), Some(LinkState::Offline));
    assert!(net.dev(A).has(|o| matches!(o, Output::Diag { what: "Paar-Raum verweigert", .. })));
    let now = net.now;
    net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    assert_eq!(net.dev(A).engine.outbox().items().len(), 1, "it waits");
}

#[test]
fn the_registry_answer_lays_and_tears_down_rooms() {
    let mut net = Net::new(&[A, B], true);
    // The registry no longer lists B: its room is left, the link gone.
    let now = net.now;
    net.engine(A).seed_registry(sync::RegistryAnswer::Listed(vec![A.into()]), now);
    net.run();
    assert_eq!(net.dev(B).engine.link_state(A), Some(LinkState::Offline), "B saw A leave the room");
    assert_eq!(net.dev(A).engine.link_state(B), None);
    assert_eq!(net.dev(A).stored(&keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES).as_deref(), Some("[]"));
    // A list without this device is not a measure: nothing changes.
    net.engine(A).seed_registry(sync::RegistryAnswer::NotAMeasure, now);
    net.engine(A).seed_registry(sync::RegistryAnswer::Listed(vec![A.into(), B.into()]), now);
    net.run();
    assert_eq!(net.dev(A).engine.link_state(B), Some(LinkState::Connected));
}

#[test]
fn big_frames_go_in_pieces_direct_and_relayed() {
    use aregoland_core::transport::sync::mesh::CHUNK_SIZE;
    for direct_ok in [true, false] {
        let mut net = Net::new(&[A, B], direct_ok);
        if !direct_ok {
            net.advance(DIRECT_RETRY_INTERVAL_MS);
        }
        let big = "x".repeat(CHUNK_SIZE * 2);
        let now = net.now;
        let ev = format!("{{\"type\":\"sync_change\",\"pot\":\"files\",\"op\":\"upsert\",\"id\":\"f1\",\"item\":{{\"blob\":\"{big}\"}},\"ts\":\"2026-10-21T12:00:00.000Z\"}}");
        let ob = net.engine(A).broadcast(&ev, now).unwrap();
        net.run();
        let pieces = net.frames(A, B).into_iter().filter(|f| f.starts_with("{\"__dsc\"")).count();
        assert!(pieces >= 3, "direct_ok={direct_ok}: {pieces} pieces");
        let got = changes(&net, B);
        assert_eq!(got.len(), 1, "direct_ok={direct_ok}");
        assert_eq!(got[0]["item"]["blob"].as_str().unwrap().len(), CHUNK_SIZE * 2);
        assert!(acked(&net, A, &ob));
        assert_eq!(net.dev(B).engine.mesh().pending_pieces(A), 0);
    }
}
