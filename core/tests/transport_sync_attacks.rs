//! Attacks on the own-device sync engine (3642l), on the in-memory line of
//! `sync_net`: a replayed envelope, an envelope moved to another pair room or
//! with its clear fields rewritten, someone else's receipt, a downgraded
//! receipt, and garbage (fixed cases and a seeded fuzz of a real envelope).
//!
//! Each attack was proven red once with a mutant (patches in the report:
//! `$W/mutants/*.patch` of the l-sync copy).

mod sync_net;

use aregoland_core::doors::keys;
use aregoland_core::formats::device_sync::{self, SyncError, SyncKey};
use aregoland_core::transport::sync::mesh::MAX_INFLIGHT_FRAMES;
use aregoland_core::transport::sync::{LinkEvent, Output, Refusal, SyncEngine};
use serde_json::Value;
use sync_net::*;

const A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const B: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const C: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";

fn refused(net: &Net, id: &str, why: &Refusal) -> usize {
    net.dev(id).log.iter().filter(|o| matches!(o, Output::Refused { why: w, .. } if w == why)).count()
}

fn acked(net: &Net, id: &str, ob: &str) -> bool {
    net.dev(id).has(|o| matches!(o, Output::Acked { ob: x } if x == ob))
}

fn n_changes(net: &Net, id: &str) -> usize {
    net.dev(id).events_of("sync_change").len()
}

fn direct(net: &mut Net, to: &str, from: &str, text: &str) {
    net.inject(to, LinkEvent::DirectFrame { peer: from.into(), text: text.into() });
}

fn relayed(raw: &str) -> String {
    format!("{{\"_dsrelay\":{},\"room\":\"x\"}}", serde_json::to_string(raw).unwrap())
}

fn set_field(raw: &str, k: &str, v: &str) -> String {
    let mut o: serde_json::Map<String, Value> = serde_json::from_str(raw).unwrap();
    o.insert(k.into(), Value::String(v.into()));
    serde_json::to_string(&o).unwrap()
}

// ── replay ─────────────────────────────────────────────────────────────────

#[test]
fn replayed_envelope_is_dropped() {
    let mut net = Net::new(&[A, B], true);
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    let env = net.envelopes_with_ob(A, B).pop().unwrap();
    assert_eq!(n_changes(&net, B), 1);

    // The same frame again, on the direct channel and over the relay.
    direct(&mut net, B, A, &env);
    let room = net.room(B, A);
    net.inject(B, LinkEvent::Signal { room, text: relayed(&env) });
    assert_eq!(n_changes(&net, B), 1, "a replay never reaches the handlers");
    assert_eq!(refused(&net, B, &Refusal::Repeat), 2);
    // Each repeat of a bound envelope gets its receipt again (the resend stops).
    assert_eq!(net.receipts(B, A).len(), 3);

    // With the clear `ob` taken off it is still a repeat — and no receipt.
    let mut o: serde_json::Map<String, Value> = serde_json::from_str(&env).unwrap();
    o.remove("ob");
    direct(&mut net, B, A, &serde_json::to_string(&o).unwrap());
    assert_eq!(n_changes(&net, B), 1);
    assert_eq!(refused(&net, B, &Refusal::Repeat), 3);
    assert_eq!(net.receipts(B, A).len(), 3);

    // A live event (no ob) replayed: the id alone is remembered.
    assert!(net.engine(A).send_event_to(B, r#"{"type":"presence_ping","ts":"2026-10-21T12:00:00.000Z"}"#));
    net.run();
    let live = net.frames(A, B).into_iter().rev().find(|f| !f.contains("\"ob\"") && f.contains("ciphertext")).unwrap();
    let before = net.dev(B).events_of("presence_ping").len();
    direct(&mut net, B, A, &live);
    assert_eq!(net.dev(B).events_of("presence_ping").len(), before);
    let _ = ob;
}

#[test]
fn replay_after_a_restart_is_dropped() {
    let mut net = Net::new(&[A, B], true);
    let now = net.now;
    net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    let env = net.envelopes_with_ob(A, B).pop().unwrap();
    // The replay memory goes to the store after its delay, and at stop.
    net.engine(B).stop();
    let seen = net.dev(B).stored(&keys::AREGOLAND_DEVICE_SYNC_SEEN).expect("written at stop");
    assert!(seen.contains(&device_id_of(&env)));

    // A fresh engine on B's store: the old frame comes over the relay.
    let store: std::sync::Arc<dyn aregoland_core::store::Store> = net.dev(B).store.clone();
    let mut b = SyncEngine::start(store, B, EUDI, SECRET, net.now + 60_000).unwrap();
    let room = b.mesh().room_of(A).unwrap().to_string();
    b.link_event(LinkEvent::Signal { room, text: relayed(&env) }, net.now + 60_000);
    let out = b.drain();
    assert!(!out.iter().any(|o| matches!(o, Output::Event { event, .. } if event["type"] == "sync_change")), "{out:?}");
    assert!(out.iter().any(|o| matches!(o, Output::Refused { why: Refusal::Repeat, .. })));
}

fn device_id_of(env: &str) -> String {
    serde_json::from_str::<Value>(env).unwrap()["id"].as_str().unwrap().to_string()
}

// ── an envelope moved between channels ─────────────────────────────────────

/// B's live event to C, as it went on the B–C channel.
fn b_to_c(net: &mut Net) -> String {
    assert!(net.engine(B).send_event_to(C, r#"{"type":"sync_change","pot":"contact","op":"upsert","id":"m1","item":{"id":"m1"},"ts":"2026-10-21T12:00:00.000Z"}"#));
    net.run();
    net.frames(B, C).into_iter().filter(|f| f.contains("ciphertext") && !f.contains("_dsack2")).last().unwrap()
}

#[test]
fn envelope_moved_to_another_pair_room_is_refused() {
    let mut net = Net::new(&[A, B, C], true);
    // The server (or anyone on the line) takes B's frame and hands it to C
    // on C's room with A, or to A on A's room with C.
    net.swallow.push((B.into(), C.into(), 1));
    let env = b_to_c(&mut net);
    let before_c = n_changes(&net, C);
    direct(&mut net, C, A, &env);
    let room = net.room(A, C);
    net.inject(A, LinkEvent::Signal { room, text: relayed(&env) });
    assert_eq!(n_changes(&net, C), before_c);
    assert!(net.dev(A).events.iter().all(|(_, e)| e["id"] != "m1"));
    assert_eq!(refused(&net, C, &Refusal::Frame(SyncError::WrongPeer)), 1);
    assert_eq!(refused(&net, A, &Refusal::Frame(SyncError::WrongPeer)), 1);
    // The frame is untouched and still good on its own channel.
    direct(&mut net, C, B, &env);
    assert_eq!(n_changes(&net, C), before_c + 1);
}

#[test]
fn envelope_with_rewritten_clear_fields_is_refused() {
    let mut net = Net::new(&[A, B, C], true);
    net.swallow.push((B.into(), C.into(), 1));
    let env = b_to_c(&mut net);
    // (1) the clear sender rewritten to fit the room it is moved into;
    direct(&mut net, C, A, &set_field(&env, "sender", A));
    // (2) a fresh clear id to dodge the replay memory;
    direct(&mut net, C, B, &set_field(&env, "id", "00000000-0000-4000-8000-000000000000"));
    // (3) a clear ob slipped in, so the receipt would clear something else.
    direct(&mut net, C, B, &set_field(&env, "ob", "victim-ob"));
    assert_eq!(refused(&net, C, &Refusal::Frame(SyncError::Binding)), 3);
    assert!(net.dev(C).events.iter().all(|(_, e)| e["id"] != "m1"), "{:?}", net.dev(C).events);
    assert!(net.receipts(C, B).is_empty() && net.receipts(C, A).is_empty());
    // It opened (the key is right), so it is not counted as broken sync.
    assert!(!net.dev(C).has(|o| matches!(o, Output::BrokenChanged)));
}

// ── someone else's receipt ─────────────────────────────────────────────────

#[test]
fn someone_elses_receipt_does_not_clear_the_outbox() {
    let mut net = Net::new(&[A, B, C], true);
    // Every receipt to A is lost; the line keeps a copy.
    net.swallow.push((B.into(), A.into(), 1));
    net.swallow.push((C.into(), A.into(), 1));
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    let from_c = net.receipts(C, A).pop().unwrap();
    assert!(!acked(&net, A, &ob));

    // (1) C's receipt on A's channel with B, unchanged: wrong peer.
    direct(&mut net, A, B, &from_c);
    // (2) the same with its clear sender rewritten to B: it opens, but names
    //     the pair C→A.
    direct(&mut net, A, B, &set_field(&from_c, "sender", B));
    // (3) a receipt B sealed for C (for C's own change), shown to A.
    let c_ob = net.engine(C).broadcast(&change("c2", "Cy", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    let b_to_c = net.receipts(B, C).pop().unwrap();
    direct(&mut net, A, B, &b_to_c);
    // (4) a receipt A itself sent, coming back.
    let a_to_c = net.receipts(A, C).pop().unwrap();
    direct(&mut net, A, B, &a_to_c);

    assert_eq!(refused(&net, A, &Refusal::Frame(SyncError::WrongPeer)), 1);
    assert_eq!(refused(&net, A, &Refusal::Frame(SyncError::NotOurPair)), 2);
    assert_eq!(refused(&net, A, &Refusal::Frame(SyncError::OwnEcho)), 1);
    assert!(!acked(&net, A, &ob), "nothing cleared A's entry");
    assert!(!acked(&net, A, &c_ob));
    assert_eq!(net.dev(A).engine.outbox().items().len(), 1);

    // B's own receipt still clears it.
    let from_b = net.receipts(B, A).into_iter().next().unwrap();
    direct(&mut net, A, B, &from_b);
    assert!(acked(&net, A, &ob));
}

#[test]
fn clear_receipt_from_a_sealed_sibling_is_a_downgrade() {
    let mut net = Net::new(&[A, B], true);
    net.swallow.push((B.into(), A.into(), 1));
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    // B already sent A a sealed frame (its state request): A knows B seals.
    assert!(net.dev(A).engine.sealed_peers().has(B));
    direct(&mut net, A, B, &device_sync::clear_ack(B, &ob));
    assert_eq!(refused(&net, A, &Refusal::Downgrade), 1);
    assert!(!acked(&net, A, &ob));

    // An old sibling that never sealed: its clear receipt counts (web parity).
    let mut net = Net::empty(true);
    net.add(A, store_for(A, &[A, B]), SECRET);
    net.add(B, store_for(B, &[A, B]), SECRET);
    net.dev_mut(A).engine.set_state_request_builder(|_, _, _| None);
    net.dev_mut(B).engine.set_state_request_builder(|_, _, _| None);
    net.run();
    net.swallow.push((B.into(), A.into(), 1));
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    assert!(!net.dev(A).engine.sealed_peers().has(B));
    direct(&mut net, A, B, &device_sync::clear_ack(B, &ob));
    assert!(acked(&net, A, &ob));
}

// ── garbage ────────────────────────────────────────────────────────────────

#[test]
fn garbage_frames_are_refused_without_harm() {
    let mut net = Net::new(&[A, B], true);
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    net.swallow.push((A.into(), B.into(), 1));
    let ob2 = net.engine(A).broadcast(&change("c2", "Bob", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    let held = net.envelopes_with_ob(A, B).pop().unwrap();
    let before = net.dev(B).events.len();
    let key = SyncKey::derive(SECRET).unwrap();
    let sealed = device_sync::seal_envelope_with(&key, A, r#"{"type":"x"}"#, "id-z", None, &[7; 12]).unwrap();
    let cases: Vec<String> = vec![
        String::new(),
        "not json".into(),
        "[]".into(),
        "null".into(),
        "42".into(),
        "{}".into(),
        r#"{"id":1,"sender":"x","iv":"","ciphertext":""}"#.into(),
        format!(r#"{{"id":"i","sender":"{A}","iv":"!!","ciphertext":"??"}}"#),
        format!(r#"{{"id":"i","sender":"{A}","iv":"AAAAAAAAAAAAAAAA","ciphertext":"AAAA"}}"#),
        format!(r#"{{"id":"i","sender":"{A}","iv":"AAAAAAAAAAAAAAAA","ciphertext":"AAAA","ob":7}}"#),
        held[..held.len() / 2].to_string(),
        r#"{"_dsack2":1}"#.into(),
        format!(r#"{{"_dsack2":1,"sender":"{A}","iv":"AAAAAAAAAAAAAAAA","ciphertext":"AAAA"}}"#),
        r#"{"_dsack":5,"sender":"x"}"#.into(),
        format!(r#"{{"_dsack":"","sender":"{A}"}}"#),
        set_field(&sealed, "ciphertext", "AAAA"),
        // Pieces outside their bounds.
        r#"{"__dsc":"p","i":5,"n":2,"d":"x"}"#.into(),
        r#"{"__dsc":"p","i":-1,"n":2,"d":"x"}"#.into(),
        r#"{"__dsc":"p","i":0,"n":0,"d":"x"}"#.into(),
        r#"{"__dsc":"p","i":0,"n":1e9,"d":"x"}"#.into(),
        r#"{"__dsc":"p","i":0.5,"n":2,"d":"x"}"#.into(),
        r#"{"__dsc":"q","i":0,"n":1,"d":"not json"}"#.into(),
        "\u{0}\u{ffff}\u{1F600}".into(),
    ];
    for c in &cases {
        direct(&mut net, B, A, c);
    }
    // The same over the relay, plus relay frames that are not frames.
    let room = net.room(B, A);
    for c in cases.iter().chain([&"{\"_dsrelay\":5}".to_string(), &"{\"_dsrelay\":null}".to_string()]) {
        let text = if c.starts_with("{\"_dsrelay\"") { c.clone() } else { relayed(c) };
        net.inject(B, LinkEvent::Signal { room: room.clone(), text });
    }
    net.inject(B, LinkEvent::Signal { room: room.clone(), text: "garbage".into() });
    net.inject(B, LinkEvent::Signal { room: "dsrtc:not-ours".into(), text: relayed(&held) });

    assert_eq!(net.dev(B).events.len(), before, "nothing reached the handlers: {:?}", &net.dev(B).events[before..]);
    assert!(net.dev(B).engine.mesh().pending_pieces(A) <= 1);
    // A's outbox was not touched by B's garbage at A either.
    for c in &cases {
        direct(&mut net, A, B, c);
    }
    assert!(acked(&net, A, &ob) && !acked(&net, A, &ob2));
    assert_eq!(net.dev(A).engine.outbox().items().len(), 1);
    // And the line still works: the held envelope opens once.
    direct(&mut net, B, A, &held);
    assert_eq!(net.dev(B).events.len(), before + 1);
    assert!(acked(&net, A, &ob2));
}

#[test]
fn pieces_are_bounded() {
    let mut net = Net::new(&[A, B], true);
    // More unfinished frames than allowed: the oldest go.
    for k in 0..(MAX_INFLIGHT_FRAMES + 8) {
        direct(&mut net, B, A, &format!(r#"{{"__dsc":"f{k}","i":0,"n":3,"d":"x"}}"#));
    }
    assert_eq!(net.dev(B).engine.mesh().pending_pieces(A), MAX_INFLIGHT_FRAMES);
    // A piece naming another total is not part of the frame; a repeat counts once.
    direct(&mut net, B, A, r#"{"__dsc":"g","i":0,"n":2,"d":"{\"a\""}"#);
    direct(&mut net, B, A, r#"{"__dsc":"g","i":0,"n":2,"d":"{\"a\""}"#);
    direct(&mut net, B, A, r#"{"__dsc":"g","i":1,"n":3,"d":":1}"}"#);
    assert!(net.dev(B).refusals().is_empty(), "no piece was handed up as a frame: {:?}", net.dev(B).refusals());
    // Stale pieces are swept after a minute without news.
    net.advance(61_000);
    direct(&mut net, B, A, r#"{"__dsc":"h","i":0,"n":2,"d":"x"}"#);
    assert_eq!(net.dev(B).engine.mesh().pending_pieces(A), 1);
}

/// Deterministic xorshift64*: the same run every time, a red one replays.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
}

#[test]
fn fuzzed_envelopes_never_open() {
    let mut net = Net::new(&[A, B], true);
    net.swallow.push((A.into(), B.into(), 1));
    let now = net.now;
    let ob = net.engine(A).broadcast(&change("c1", "Ada", "2026-10-21T12:00:00.000Z"), now).unwrap();
    net.run();
    let held = net.envelopes_with_ob(A, B).pop().unwrap();
    let before = net.dev(B).events.len();
    let bytes = held.as_bytes();
    let alphabet = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=\":,{}[] -_";
    let mut rng = Rng(0x3642_1a11_5eed);
    for _ in 0..600 {
        let mut m = bytes.to_vec();
        let flips = 1 + (rng.next() % 3) as usize;
        for _ in 0..flips {
            let pos = (rng.next() as usize) % m.len();
            let mut c = alphabet[(rng.next() as usize) % alphabet.len()];
            if c == m[pos] {
                c = if c == b'a' { b'b' } else { b'a' };
            }
            m[pos] = c;
        }
        direct(&mut net, B, A, &String::from_utf8(m).unwrap());
    }
    for cut in 0..held.len() {
        direct(&mut net, B, A, &held[..cut]);
    }
    assert_eq!(net.dev(B).events.len(), before, "a bent envelope opened: {:?}", &net.dev(B).events[before..]);
    assert!(!acked(&net, A, &ob));
    direct(&mut net, B, A, &held);
    assert_eq!(net.dev(B).events.len(), before + 1);
    assert!(acked(&net, A, &ob));
}
