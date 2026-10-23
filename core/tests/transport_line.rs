//! The signaling line (3642l, `transport::line::SignalLine`) driven through
//! its whole protocol, as `signaling-mux.ts` and the inbox line of
//! `use-inbox-listener.ts` run it: sign-in, joins, refusals, routing,
//! keepalive, timeouts and the reconnect ladder. Time is handed in.

mod line_kit;

use std::sync::atomic::Ordering;

use aregoland_core::formats::account::LinePurpose;
use aregoland_core::transport::line::*;
use aregoland_core::transport::{LineCommand, LineEvent, LineMachine};
use line_kit::*;

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbb";
const B: &str = "aaaaaaaaaaaaaaaaaaaaaaaa:cccccccccccccccccccccccc";

fn joined(l: &mut SignalLine, now: i64, room: &str) -> Vec<LineCommand> {
    text(l, now, &format!("{{\"type\":\"joined\",\"room\":\"{room}\",\"peers\":2,\"gegenseite\":true}}"))
}

fn rejected(l: &mut SignalLine, now: i64, room: &str, reason: &str) -> Vec<LineCommand> {
    text(l, now, &format!("{{\"type\":\"join_rejected\",\"room\":\"{room}\",\"reason\":\"{reason}\"}}"))
}

// ── mux: open, nonce, proving joins ─────────────────────────────────────────

#[test]
fn a_join_wave_shares_one_nonce_and_each_join_proves_itself() {
    let me = me(1);
    let mut l = mux(&me, 1.0);
    assert_eq!(l.join_room(T0, A), vec![LineCommand::Open]);
    assert_eq!(l.join_room(T0, B), vec![], "one line for all rooms");
    assert_eq!(l.join_state(A), "angemeldet, nicht drin");
    let out = l.handle(T0, LineEvent::Opened);
    assert_eq!(types(&out), vec!["auth_challenge_request"], "the nonce is asked once, the joins wait for it");
    assert_eq!(l.take_notes(), vec![LineNote::LineOpen]);
    assert_eq!(l.join_state(A), "tritt bei");
    let out = challenge(&mut l, T0 + 5, "N1");
    let joins = sent(&out);
    assert_eq!(joins.len(), 2);
    for (frame, room) in joins.iter().zip([A, B]) {
        let v = json(frame);
        assert_eq!(v["type"], "join");
        assert_eq!(v["roomId"], room);
        assert_eq!(v["selfId"], SELF_ID);
        assert_eq!(v["mux"], true);
        assert_eq!(v["deviceId"], me.device_id.as_str());
        assert!(proof_ok(frame, "N1", LinePurpose::Join, "", T0 + 5), "the join's proof is bound to this line's nonce");
    }
    assert_eq!(me.signed.load(Ordering::SeqCst), 1, "one identity signature for the whole wave");
    joined(&mut l, T0 + 10, A);
    assert!(l.is_room_joined(A));
    assert!(!l.is_room_joined(B));
    assert_eq!(l.join_state(A), "drin");
    assert_eq!(l.take_notes(), vec![LineNote::Joined { room: A.into(), peers: Some(2.0), gegenseite: Some(true) }]);
    // A room joined on the open line goes out at once with the line's nonce.
    let c = "aaaaaaaaaaaaaaaaaaaaaaaa:dddddddddddddddddddddddd";
    let out = l.join_room(T0 + 20, c);
    assert_eq!(types(&out), vec!["join"]);
    assert!(proof_ok(&sent(&out)[0], "N1", LinePurpose::Join, "", T0 + 20));
    assert_eq!(l.room_ids(), vec![A.to_string(), B.to_string(), c.to_string()]);
}

#[test]
fn no_nonce_in_ten_seconds_sends_the_joins_unproven_p14() {
    let me = me(2);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    assert!(sent(&l.tick(T0 + LINE_NONCE_WAIT_MS - 1)).is_empty());
    let out = l.tick(T0 + LINE_NONCE_WAIT_MS);
    let v = json(&sent(&out)[0]);
    assert_eq!(v["type"], "join");
    assert!(v.get("signature").is_none() && v.get("binding").is_none(), "no nonce → no proof, but the join goes out");
    assert_eq!(me.signed.load(Ordering::SeqCst), 0);
    // A late nonce is not the answer to anything any more.
    assert!(challenge(&mut l, T0 + LINE_NONCE_WAIT_MS + 1, "LATE").is_empty());
    // The next need asks again.
    let out = l.join_room(T0 + 11_000, B);
    assert_eq!(types(&out), vec!["auth_challenge_request"]);
}

#[test]
fn a_cancelled_touch_sends_the_join_without_proof_and_caches_nothing() {
    let me = me(3);
    me.refuse.store(true, Ordering::SeqCst);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    let out = challenge(&mut l, T0, "N1");
    let v = json(&sent(&out)[0]);
    assert_eq!(v["type"], "join");
    assert!(v.get("signature").is_none());
    // proof_required → the one fresh try asks the key again (nothing cached).
    me.refuse.store(false, Ordering::SeqCst);
    let out = rejected(&mut l, T0 + 1, A, "proof_required");
    assert!(proof_ok(&sent(&out)[0], "N1", LinePurpose::Join, "", T0 + 1));
    assert_eq!(me.signed.load(Ordering::SeqCst), 1);
}

#[test]
fn the_session_signature_is_kept_four_minutes_by_absolute_age() {
    let me = me(4);
    let mut p = me.prover.lock().unwrap();
    let a = p.proof(T0, "N", LinePurpose::Join, "").unwrap();
    let b = p.proof(T0 + PROOF_MAX_AGE_MS, "N", LinePurpose::Join, "").unwrap();
    assert_eq!(a.timestamp, b.timestamp);
    assert_eq!(me.signed.load(Ordering::SeqCst), 1);
    let c = p.proof(T0 + PROOF_MAX_AGE_MS + 1, "N", LinePurpose::Join, "").unwrap();
    assert_ne!(c.timestamp, a.timestamp);
    assert_eq!(me.signed.load(Ordering::SeqCst), 2);
    // A clock that jumps back past four minutes signs anew too.
    let d = p.proof(T0 - 1, "N", LinePurpose::Join, "").unwrap();
    assert_eq!(d.timestamp, (T0 - 1).to_string());
    assert_eq!(me.signed.load(Ordering::SeqCst), 3);
    p.reset();
    p.proof(T0 - 1, "N", LinePurpose::Join, "").unwrap();
    assert_eq!(me.signed.load(Ordering::SeqCst), 4, "reset forgets the cached signature");
    assert!(p.proof(T0, "", LinePurpose::Join, "").is_none(), "no nonce, no proof");
}

#[test]
fn a_further_identity_joins_its_pair_room_as_itself() {
    let me = me(5);
    let other = line_kit::me(6);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.join_room_as(T0, B, other.prover.clone());
    l.handle(T0, LineEvent::Opened);
    let out = challenge(&mut l, T0, "N1");
    let joins = sent(&out);
    assert_eq!(json(&joins[0])["deviceId"], me.device_id.as_str());
    assert_eq!(json(&joins[1])["deviceId"], other.device_id.as_str());
    assert!(proof_ok(&joins[1], "N1", LinePurpose::Join, "", T0));
}

// ── mux: answers and routing ────────────────────────────────────────────────

#[test]
fn presence_and_room_frames_are_routed_by_room() {
    let me = me(7);
    let mut l = open_mux(&me, &[A, B]);
    text(&mut l, T0, &format!("{{\"type\":\"peer_joined\",\"room\":\"{B}\",\"peers\":2,\"gegenseite\":false}}"));
    text(&mut l, T0, &format!("{{\"type\":\"peer_left\",\"room\":\"{A}\",\"peers\":1}}"));
    let offer = format!("{{\"type\":\"offer\",\"sdp\":\"x\",\"room\":\"{B}\"}}");
    text(&mut l, T0, &offer);
    text(&mut l, T0, "{\"type\":\"offer\",\"sdp\":\"no room, two rooms\"}");
    text(&mut l, T0, "{\"type\":\"offer\",\"room\":\"not-mine\"}");
    text(&mut l, T0, "{\"type\":\"peer_joined\",\"room\":\"not-mine\",\"peers\":2}");
    text(&mut l, T0, "not json");
    text(&mut l, T0, "[1,2]");
    text(&mut l, T0, &format!("{{\"type\":\"peer_joined\",\"room\":\"{A}\",\"peers\":\"2\"}}"));
    assert_eq!(
        l.take_notes(),
        vec![
            LineNote::PeerJoined { room: B.into(), peers: Some(2.0), gegenseite: Some(false) },
            LineNote::PeerLeft { room: A.into(), peers: Some(1.0) },
            LineNote::Signal { room: B.into(), text: offer, attested: false },
            // `peers` that is not a number is absent (the consumer's fail-open)
            LineNote::PeerJoined { room: A.into(), peers: None, gegenseite: None },
        ]
    );
}

#[test]
fn with_one_room_a_frame_without_room_goes_to_it() {
    let me = me(8);
    let mut l = open_mux(&me, &[A]);
    text(&mut l, T0, "{\"type\":\"ice\",\"c\":1}");
    text(&mut l, T0, "{\"type\":\"ice\",\"room\":\"\"}");
    let notes = l.take_notes();
    assert_eq!(notes.len(), 2);
    assert!(matches!(&notes[0], LineNote::Signal { room, .. } if room == A));
}

#[test]
fn a_refused_pair_room_is_joined_and_then_refused_1831() {
    let me = me(9);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    l.take_notes();
    text(&mut l, T0, &format!("{{\"type\":\"joined\",\"peers\":1,\"room\":\"{A}\",\"gegenseite\":false,\"abgewiesen\":true}}"));
    assert_eq!(
        l.take_notes(),
        vec![LineNote::Joined { room: A.into(), peers: Some(1.0), gegenseite: Some(false) }, LineNote::Refused { room: A.into() }]
    );
    assert!(l.is_room_joined(A));
}

#[test]
fn send_to_room_only_into_a_confirmed_room_on_an_open_line() {
    let me = me(10);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    assert_eq!(l.send_to_room(T0, A, "{\"type\":\"offer\"}"), Err(SendRefused::LineDown));
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    assert_eq!(l.send_to_room(T0, A, "{\"type\":\"offer\"}"), Err(SendRefused::NotJoined));
    joined(&mut l, T0, A);
    assert_eq!(l.send_to_room(T0, A, "[1]"), Err(SendRefused::NotAnObject));
    assert_eq!(l.send_to_room(T0, B, "{}"), Err(SendRefused::NotJoined));
    assert_eq!(sent(&l.send_to_room(T0, A, "{}").unwrap()), vec![format!("{{\"room\":\"{A}\"}}")]);
    // A caller's own `room` is replaced (the spread puts ours last and wins).
    let out = sent(&l.send_to_room(T0, A, "{\"room\":\"x\",\"type\":\"ice\"}").unwrap());
    assert_eq!(json(&out[0])["room"], A);
    assert_eq!(l.send_line(T0, "{\"type\":\"update_presence\"}").map(|c| sent(&c)), Ok(vec!["{\"type\":\"update_presence\"}".to_string()]));
    assert_eq!(l.send_line(T0, "nope"), Err(SendRefused::NotAnObject));
}

#[test]
fn leaving_the_last_room_closes_the_line_quietly() {
    let me = me(11);
    let mut l = open_mux(&me, &[A, B]);
    assert_eq!(sent(&l.leave_room(T0, A)), vec![frames::leave(A)]);
    assert!(l.is_line_open());
    assert!(!l.has_room(A));
    assert_eq!(l.leave_room(T0, A), vec![], "leaving twice says nothing");
    let out = l.leave_room(T0, B);
    assert_eq!(out, vec![LineCommand::Send(frames::leave(B)), LineCommand::Close]);
    assert!(l.handle(T0, LineEvent::Closed).is_empty());
    assert!(l.take_notes().is_empty(), "our own close is no line drop");
    assert!(l.tick(T0 + 60_000).is_empty(), "no reconnect without rooms");
    // A new room opens a fresh line.
    assert_eq!(l.join_room(T0 + 61_000, A), vec![LineCommand::Open]);
}

// ── mux: the join without an answer (1847) ──────────────────────────────────

#[test]
fn a_join_without_answer_is_sent_again_each_step_longer() {
    let me = me(12);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    let mut at = T0;
    for wait in [10_000, 20_000, 40_000, 60_000, 60_000] {
        // the ping beat runs beside; answer it so the line stays
        assert!(!types(&l.tick(at + wait - 1)).contains(&"join".to_string()));
        let out = l.tick(at + wait);
        assert!(types(&out).contains(&"join".to_string()), "join again after {wait}");
        text(&mut l, at + wait, "{\"type\":\"pong\"}");
        at += wait;
    }
    joined(&mut l, at, A);
    assert!(!types(&l.tick(at + 120_000)).contains(&"join".to_string()), "answered: no more joins");
}

#[test]
fn the_join_retry_is_jittered_to_half() {
    let me = me(13);
    let mut l = mux(&me, 0.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    assert!(types(&l.tick(T0 + 5_000)).contains(&"join".to_string()), "jitter 0 → half the step");
}

// ── mux: refusals ───────────────────────────────────────────────────────────

#[test]
fn proof_required_gets_one_fresh_signature_then_stands_1378() {
    let me = me(14);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    l.take_notes();
    assert_eq!(me.signed.load(Ordering::SeqCst), 1);
    let out = rejected(&mut l, T0 + 1, A, "proof_required");
    assert_eq!(types(&out), vec!["join"]);
    assert_eq!(me.signed.load(Ordering::SeqCst), 2, "the cached proof was dropped and signed anew");
    assert!(l.take_notes().is_empty(), "the first no is not reported");
    let out = rejected(&mut l, T0 + 2, A, "proof_required");
    assert!(out.is_empty(), "one fresh try per room and line");
    assert_eq!(l.take_notes(), vec![LineNote::Rejected { room: A.into(), reason: "proof_required".into() }]);
    assert_eq!(l.join_rejection(A), Some("proof_required"));
    assert_eq!(l.join_state(A), "abgelehnt (proof_required)");
    assert!(l.tick(T0 + 200_000).iter().all(|c| !matches!(c, LineCommand::Send(t) if t.contains("\"join\""))), "no timer repeats it");
    // 3536e: an occasion (unlock, foreground, network) — one more round.
    let out = l.retry_unproven(T0 + 300_000);
    assert_eq!(types(&out), vec!["join"]);
    assert_eq!(l.retry_unproven(T0 + 300_001), vec![], "not while that join is out");
    let out = rejected(&mut l, T0 + 300_002, A, "proof_required");
    assert_eq!(types(&out), vec!["join"], "the brake starts over with the occasion");
    joined(&mut l, T0 + 300_003, A);
    assert_eq!(l.join_rejection(A), None, "a joined clears the reason");
}

#[test]
fn full_is_followed_up_five_times_then_waits_for_an_occasion_1902() {
    let me = me(15);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    l.take_notes();
    let mut at = T0;
    rejected(&mut l, at, A, "full");
    assert_eq!(l.take_notes(), vec![LineNote::Rejected { room: A.into(), reason: "full".into() }]);
    assert_eq!(l.retry_rejected(at, A), vec![], "not while the follow-ups run");
    for wait in FULL_RETRY_DELAYS_MS {
        assert!(!types(&l.tick(at + wait - 1)).contains(&"join".to_string()));
        text(&mut l, at + wait - 1, "{\"type\":\"pong\"}");
        let out = l.tick(at + wait);
        assert!(types(&out).contains(&"join".to_string()), "follow-up after {wait}");
        text(&mut l, at + wait, "{\"type\":\"pong\"}");
        at += wait;
        rejected(&mut l, at, A, "full");
    }
    for _ in 0..10 {
        at += 60_000;
        text(&mut l, at - 1, "{\"type\":\"pong\"}");
        assert!(!types(&l.tick(at)).contains(&"join".to_string()), "the follow-ups ended");
    }
    assert_eq!(l.join_rejection(A), Some("full"), "the reason stays readable (P14)");
    // An outside occasion: exactly one join; another full does not restart the series.
    assert_eq!(types(&l.retry_rejected(at, A)), vec!["join"]);
    assert_eq!(l.retry_rejected(at, A), vec![], "one is out");
    rejected(&mut l, at, A, "full");
    text(&mut l, at + 10_000, "{\"type\":\"pong\"}");
    assert!(!types(&l.tick(at + 10_000)).contains(&"join".to_string()));
}

#[test]
fn a_permanent_no_is_not_repeated() {
    for reason in ["not_a_member", "room_id_too_long", "too_many_rooms", "replaced"] {
        let me = me(16);
        let mut l = mux(&me, 1.0);
        l.join_room(T0, A);
        l.handle(T0, LineEvent::Opened);
        challenge(&mut l, T0, "N1");
        l.take_notes();
        assert!(rejected(&mut l, T0, A, reason).is_empty());
        assert_eq!(l.take_notes(), vec![LineNote::Rejected { room: A.into(), reason: reason.into() }]);
        assert_eq!(l.retry_rejected(T0, A), vec![]);
        assert!(!types(&l.tick(T0 + 10_000)).contains(&"join".to_string()), "{reason}");
    }
}

#[test]
fn a_rejection_without_reason_reads_rejected() {
    let me = me(17);
    let mut l = open_mux(&me, &[A]);
    text(&mut l, T0, &format!("{{\"type\":\"join_rejected\",\"room\":\"{A}\"}}"));
    assert_eq!(l.take_notes(), vec![LineNote::Rejected { room: A.into(), reason: "rejected".into() }]);
}

#[test]
fn custom_full_delays() {
    let me = me(18);
    let mut l = mux(&me, 1.0).with_full_retry_delays(vec![100]);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    rejected(&mut l, T0, A, "full");
    assert!(types(&l.tick(T0 + 100)).contains(&"join".to_string()));
    rejected(&mut l, T0 + 100, A, "full");
    assert!(!types(&l.tick(T0 + 10_000)).contains(&"join".to_string()));
}

// ── keepalive, zombies, wake ────────────────────────────────────────────────

#[test]
fn ping_every_fifteen_seconds_and_a_missing_pong_rebuilds_the_line() {
    let me = me(19);
    let mut l = open_mux(&me, &[A]);
    assert!(l.tick(T0 + HEARTBEAT_INTERVAL_MS - 1).is_empty());
    assert_eq!(sent(&l.tick(T0 + HEARTBEAT_INTERVAL_MS)), vec![frames::PING.to_string()]);
    text(&mut l, T0 + 15_100, "{\"type\":\"pong\"}");
    assert!(l.tick(T0 + 26_000).is_empty(), "answered: the line lives");
    assert_eq!(sent(&l.tick(T0 + 30_000)), vec![frames::PING.to_string()]);
    let out = l.tick(T0 + 30_000 + PONG_TIMEOUT_MS);
    assert_eq!(out, vec![LineCommand::Open], "the zombie goes, a new line at once (no backoff, the Open replaces it)");
    assert!(l.take_notes().is_empty(), "no LineDown for a zombie (2943 G LOW 9)");
    assert!(!l.is_line_open());
    // The new line joins all rooms again, with a new nonce.
    let out = l.handle(T0 + 41_000, LineEvent::Opened);
    assert_eq!(types(&out), vec!["auth_challenge_request"]);
    let out = challenge(&mut l, T0 + 41_001, "N2");
    assert!(proof_ok(&sent(&out)[0], "N2", LinePurpose::Join, "", T0 + 41_001));
}

#[test]
fn wake_probes_an_open_line_with_the_urgent_deadline() {
    let me = me(20);
    let mut l = open_mux(&me, &[A]);
    assert_eq!(sent(&l.wake(T0 + 1, Some(2_500))), vec![frames::PING.to_string()]);
    assert_eq!(l.wake(T0 + 2, None), vec![], "one probe at a time");
    assert_eq!(l.tick(T0 + 2_501), vec![LineCommand::Open], "urgent pong deadline");
}

#[test]
fn wake_rebuilds_a_down_line_past_the_wait_but_keeps_the_count_3630g() {
    let me = me(21);
    let mut l = open_mux(&me, &[A]);
    l.handle(T0, LineEvent::Closed);
    assert_eq!(l.take_notes(), vec![LineNote::LineDown]);
    assert_eq!(l.wake(T0 + 10, None), vec![LineCommand::Open]);
    assert_eq!(l.wake(T0 + 11, None), vec![], "connecting: nothing to do");
    l.handle(T0 + 20, LineEvent::Closed);
    // count kept: the next wait is the second step (2 s), not the first.
    assert_eq!(l.tick(T0 + 20 + 1_999), vec![]);
    assert_eq!(l.tick(T0 + 20 + 2_000), vec![LineCommand::Open]);
}

// ── reconnect ───────────────────────────────────────────────────────────────

#[test]
fn the_mux_reconnect_ladder_and_only_joined_resets_it() {
    let me = me(22);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    let mut at = T0;
    for wait in [1_000, 2_000, 5_000, 15_000, 30_000, 30_000] {
        l.handle(at, LineEvent::Opened); // onopen does not reset the count
        l.handle(at, LineEvent::Closed);
        assert_eq!(l.tick(at + wait - 1), vec![]);
        assert_eq!(l.tick(at + wait), vec![LineCommand::Open], "step {wait}");
        at += wait;
    }
    l.handle(at, LineEvent::Opened);
    challenge(&mut l, at, "N");
    joined(&mut l, at, A);
    l.handle(at, LineEvent::Closed);
    assert_eq!(l.tick(at + 1_000), vec![LineCommand::Open], "a joined reset the ladder");
}

#[test]
fn the_backoff_is_jittered_to_half_on_the_mux() {
    let me = me(23);
    let mut l = mux(&me, 0.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    l.handle(T0, LineEvent::Closed);
    assert_eq!(l.tick(T0 + 500), vec![LineCommand::Open]);
}

#[test]
fn a_hanging_connect_is_dropped_after_ten_seconds() {
    let me = me(24);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    assert_eq!(l.tick(T0 + CONNECT_TIMEOUT_MS - 1), vec![]);
    assert_eq!(l.tick(T0 + CONNECT_TIMEOUT_MS), vec![LineCommand::Close]);
    assert_eq!(l.tick(T0 + CONNECT_TIMEOUT_MS + 1_000), vec![LineCommand::Open], "next try through the backoff");
}

#[test]
fn a_planned_reconnect_is_not_overtaken_by_a_new_room_3630g() {
    let me = me(25);
    let mut l = open_mux(&me, &[A]);
    l.handle(T0, LineEvent::Closed);
    assert_eq!(l.join_room(T0 + 1, B), vec![], "the planned reconnect stands");
    assert_eq!(l.tick(T0 + 1_000), vec![LineCommand::Open]);
    l.handle(T0 + 1_001, LineEvent::Opened);
    let out = challenge(&mut l, T0 + 1_002, "N");
    assert_eq!(sent(&out).len(), 2, "both rooms join when it opens");
}

#[test]
fn reprove_forgets_the_proof_and_rebuilds() {
    let me = me(26);
    let mut l = open_mux(&me, &[A]);
    assert_eq!(me.signed.load(Ordering::SeqCst), 1);
    assert_eq!(l.reprove(T0 + 1), vec![LineCommand::Open]);
    l.handle(T0 + 2, LineEvent::Opened);
    challenge(&mut l, T0 + 3, "N2");
    assert_eq!(me.signed.load(Ordering::SeqCst), 2, "a fresh signature after Jetzt ausweisen");
}

#[test]
fn destroy_closes_for_good() {
    let me = me(27);
    let mut l = open_mux(&me, &[A]);
    assert_eq!(l.destroy(T0), vec![LineCommand::Close]);
    assert_eq!(l.handle(T0, LineEvent::Closed), vec![]);
    assert_eq!(l.join_room(T0, A), vec![]);
    assert_eq!(l.tick(T0 + 100_000), vec![]);
    assert!(l.take_notes().is_empty());
}

#[test]
fn a_stray_open_is_closed_and_frames_before_open_are_ignored() {
    let me = me(28);
    let mut l = mux(&me, 1.0);
    assert_eq!(l.handle(T0, LineEvent::Opened), vec![LineCommand::Close], "an Open nobody asked for");
    assert_eq!(l.handle(T0, LineEvent::Closed), vec![]);
    l.join_room(T0, A);
    assert!(text(&mut l, T0, &format!("{{\"type\":\"joined\",\"room\":\"{A}\"}}")).is_empty());
    assert!(!l.is_room_joined(A));
    assert!(l.take_notes().is_empty());
    // The rooms all left while it connected: the open line is closed at once.
    l.leave_room(T0, A);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.leave_room(T0, A);
    assert_eq!(l.handle(T0, LineEvent::Opened), vec![LineCommand::Close]);
}

#[test]
fn a_drop_resets_the_joins_and_says_line_down() {
    let me = me(29);
    let mut l = open_mux(&me, &[A]);
    assert!(l.is_room_joined(A));
    l.handle(T0, LineEvent::Closed);
    assert!(!l.is_room_joined(A));
    assert_eq!(l.join_state(A), "angemeldet, nicht drin");
    assert_eq!(l.take_notes(), vec![LineNote::LineDown]);
    assert_eq!(l.retry_unproven(T0), vec![]);
    assert_eq!(l.retry_rejected(T0, A), vec![]);
}

#[test]
fn the_system_entropy_and_the_uuid_form() {
    let mut e = SystemEntropy;
    let u = e.unit();
    assert!((0.0..1.0).contains(&u));
    let k = e.frame_key();
    assert_eq!(k.len(), 64);
    assert!(k.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    let id = e.uuid();
    assert_eq!(id.len(), 36);
    assert_eq!(&id[14..15], "4");
    assert!(matches!(&id[19..20], "8" | "9" | "a" | "b"));
    assert_eq!(uuid_v4([0; 16]), "00000000-0000-4000-8000-000000000000");
}

// ── login line ──────────────────────────────────────────────────────────────

fn inbox(me: &Me) -> String {
    format!("inbox:{}", me.device_id)
}

/// A login line up to its `auth` and inbox join, under nonce `NL`.
fn logged_in(me: &Me) -> (SignalLine, Vec<String>) {
    let mut l = login(me, 1.0);
    l.join_room(T0, &inbox(me));
    assert_eq!(l.start(T0), vec![LineCommand::Open]);
    let out = l.handle(T0, LineEvent::Opened);
    assert_eq!(types(&out), vec!["auth_challenge_request"]);
    let out = challenge(&mut l, T0 + 1, "NL");
    (l, sent(&out))
}

#[test]
fn login_signs_in_bound_to_nonce_and_frame_key_then_joins_plainly() {
    let me = me(30);
    let (mut l, out) = logged_in(&me);
    assert_eq!(out.len(), 2);
    let auth = json(&out[0]);
    assert_eq!(auth["type"], "auth");
    assert_eq!(auth["deviceId"], me.device_id.as_str());
    let fk = frame_key_n(0);
    assert_eq!(auth["frame_key"], fk.as_str());
    assert_eq!(l.frame_key(), Some(fk.as_str()));
    assert!(proof_ok(&out[0], "NL", LinePurpose::Auth, &fk, T0 + 1), "bound to nonce AND frame key");
    assert!(!proof_ok(&out[0], "NL", LinePurpose::Join, &fk, T0 + 1));
    assert_eq!(out[1], frames::join_plain(&inbox(&me)));
    assert_eq!(l.take_notes(), vec![LineNote::LineOpen]);
    let ok = "{\"type\":\"auth_ok\",\"device_id\":\"x\",\"proven\":true}";
    text(&mut l, T0 + 2, ok);
    assert_eq!(l.take_notes(), vec![LineNote::AuthOk { proven: true, sent_proof: true, text: ok.into() }]);
    // A frame without `room` is the login line's own, also while only its
    // inbox is joined (use-inbox-listener reads it so; 3642l).
    text(&mut l, T0 + 3, "{\"type\":\"inbox_message\",\"x\":1}");
    assert!(matches!(&l.take_notes()[..], [LineNote::Frame { attested: false, .. }]));
    // A room joined later goes plain, at once; a frame for no room stays the line's own.
    assert_eq!(sent(&l.join_room(T0 + 4, "space-chat:s:c")), vec![frames::join_plain("space-chat:s:c")]);
    text(&mut l, T0 + 5, "{\"type\":\"update_presence\"}");
    assert!(matches!(&l.take_notes()[..], [LineNote::Frame { attested: false, .. }]));
}

#[test]
fn a_login_line_does_not_open_before_start_and_keeps_without_rooms() {
    let me = me(31);
    let mut l = login(&me, 1.0);
    assert_eq!(l.join_room(T0, &inbox(&me)), vec![]);
    assert_eq!(l.start(T0), vec![LineCommand::Open]);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "NL");
    let out = l.leave_room(T0, &inbox(&me));
    assert_eq!(types(&out), vec!["leave"], "the login line stays without rooms");
    assert!(l.is_line_open());
}

#[test]
fn login_without_nonce_goes_unproven_and_hears_proven_false() {
    let me = me(32);
    let mut l = login(&me, 1.0);
    l.join_room(T0, &inbox(&me));
    l.start(T0);
    l.handle(T0, LineEvent::Opened);
    let out = l.tick(T0 + LINE_NONCE_WAIT_MS);
    let s = sent(&out);
    let auth = json(&s[0]);
    assert_eq!(auth["type"], "auth");
    assert!(auth.get("binding").is_none() && auth.get("signature").is_none());
    assert_eq!(auth["frame_key"], frame_key_n(0).as_str(), "the key goes all the same; the server attests nothing without a proof");
    assert_eq!(s[1], frames::join_plain(&inbox(&me)));
    let no = "{\"type\":\"auth_ok\",\"proven\":false}";
    text(&mut l, T0 + LINE_NONCE_WAIT_MS + 1, no);
    let notes = l.take_notes();
    assert_eq!(notes.last(), Some(&LineNote::AuthOk { proven: false, sent_proof: false, text: no.into() }));
}

#[test]
fn an_auth_ok_without_the_field_counts_as_proven_and_auth_error_is_reported() {
    let me = me(33);
    let (mut l, _) = logged_in(&me);
    l.take_notes();
    text(&mut l, T0, "{\"type\":\"auth_ok\"}");
    assert!(matches!(&l.take_notes()[..], [LineNote::AuthOk { proven: true, .. }]), "an old server's auth_ok");
    let me = line_kit::me(34);
    let (mut l, _) = logged_in(&me);
    l.take_notes();
    let err = "{\"type\":\"auth_error\",\"error\":\"account_deleted\"}";
    text(&mut l, T0, err);
    assert_eq!(l.take_notes(), vec![LineNote::AuthError { error: "account_deleted".into(), text: err.into() }]);
}

#[test]
fn the_login_reconnect_ladder_is_not_jittered_and_the_open_resets_it() {
    let me = me(35);
    let mut l = login(&me, 0.0);
    l.start(T0);
    let mut at = T0;
    for wait in [1_000, 2_000, 5_000, 15_000, 60_000, 60_000] {
        l.handle(at, LineEvent::Closed);
        assert_eq!(l.tick(at + wait - 1), vec![], "step {wait}");
        assert_eq!(l.tick(at + wait), vec![LineCommand::Open], "step {wait}");
        at += wait;
    }
    l.handle(at, LineEvent::Opened);
    l.handle(at, LineEvent::Closed);
    assert_eq!(l.tick(at + 1_000), vec![LineCommand::Open], "handleOpen resets the count");
}

#[test]
fn every_new_login_line_draws_a_new_frame_key() {
    let me = me(36);
    let (mut l, _) = logged_in(&me);
    let first = l.frame_key().unwrap().to_string();
    l.handle(T0, LineEvent::Closed);
    assert_eq!(l.frame_key(), None, "the key dies with its line");
    l.tick(T0 + 1_000);
    assert_ne!(l.frame_key().unwrap(), first);
    assert_eq!(l.relogin(T0 + 2_000), vec![LineCommand::Open]);
    assert_eq!(l.frame_key(), Some(frame_key_n(2).as_str()));
}

#[test]
fn server_built_frames_are_attested_under_this_lines_key() {
    let me = me(37);
    let (mut l, _) = logged_in(&me);
    text(&mut l, T0, "{\"type\":\"auth_ok\",\"proven\":true}");
    l.take_notes();
    let fk = l.frame_key().unwrap().to_string();
    let srv = attest(&fk, "{\"type\":\"account_deleted\"}");
    text(&mut l, T0, &srv);
    let in_room = attest(&fk, &format!("{{\"type\":\"inbox_message\",\"room\":\"{}\"}}", inbox(&me)));
    text(&mut l, T0, &in_room);
    text(&mut l, T0, "{\"type\":\"account_deleted\"}");
    assert_eq!(
        l.take_notes(),
        vec![
            LineNote::Frame { text: srv.clone(), attested: true },
            LineNote::Signal { room: inbox(&me), text: in_room, attested: true },
            LineNote::Frame { text: "{\"type\":\"account_deleted\"}".into(), attested: false },
        ],
        "a frame for no room is the login line's own; a room frame goes to its room; without the MAC it is not the server's word"
    );
    // With two rooms, too.
    l.join_room(T0, "space-meta:s");
    text(&mut l, T0, &srv);
    assert_eq!(l.take_notes(), vec![LineNote::Frame { text: srv, attested: true }]);
}

#[test]
fn login_fields_keep_their_places_and_cannot_set_the_lines_own() {
    use serde_json::json;
    let me = me(38);
    let fields = LoginFields {
        before_key: vec![("displayName".into(), json!("Anna")), ("type".into(), json!("evil"))],
        after_key: vec![("fsk_stufe".into(), json!(12)), ("binding".into(), json!("forged")), ("hideOnlineStatus".into(), json!(true))],
        tail: vec![("sealCert".into(), json!("c")), ("frame_key".into(), json!("00"))],
        client_type: Some("aregoland-desktop".into()),
    };
    let mut l = SignalLine::new_with(Mode::Login(fields), me.prover.clone(), entropy(1.0));
    l.start(T0);
    l.handle(T0, LineEvent::Opened);
    let out = challenge(&mut l, T0, "NL");
    let auth = &sent(&out)[0];
    let v = json(auth);
    let order = |k: &str| auth.find(&format!("\"{k}\":")).unwrap();
    assert!(order("type") < order("deviceId") && order("deviceId") < order("displayName"));
    assert!(order("displayName") < order("publicKeyJwk") && order("publicKeyJwk") < order("fsk_stufe"));
    assert!(order("hideOnlineStatus") < order("signature") && order("binding") < order("sealCert"));
    assert!(order("sealCert") < order("frame_key") && order("frame_key") < order("client_type"));
    assert_eq!(v["type"], "auth");
    assert_ne!(v["binding"], "forged");
    assert_eq!(v["frame_key"], frame_key_n(0).as_str());
    assert!(proof_ok(auth, "NL", LinePurpose::Auth, &frame_key_n(0), T0));
}

#[test]
fn a_further_identity_is_proven_on_the_answered_login_line_3301() {
    let me = me(39);
    let mut other = SoftwareIdentity::new(secret(40));
    let other_id = other.device_id().to_string();
    let (mut l, first) = logged_in(&me);
    assert_eq!(l.prove_identity(T0, &mut other), Err(SendRefused::NoProof), "not before the auth_ok");
    text(&mut l, T0, "{\"type\":\"auth_ok\",\"proven\":true}");
    let out = l.prove_identity(T0 + 5, &mut other).unwrap();
    let frame = &sent(&out)[0];
    let v = json(frame);
    assert_eq!(v["type"], "auth_identity");
    assert_eq!(v["deviceId"], other_id.as_str());
    assert_eq!(v["auth_v"], 3);
    assert!(proof_ok(frame, "NL", LinePurpose::AuthIdentity, "", T0 + 5));
    assert!(!proof_ok(frame, "NL", LinePurpose::Auth, "", T0 + 5));
    // Its session key is the line's (one key per app run).
    assert_eq!(json(&first[0])["session_jwk"], v["session_jwk"]);
    let mut m = mux(&me, 1.0);
    assert_eq!(m.prove_identity(T0, &mut other), Err(SendRefused::LineDown));
}
