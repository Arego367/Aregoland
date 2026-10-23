//! Attacks on the signaling line (3642l). The line checks four things itself:
//! the server's MAC on server-built frames (`srv`, 1859), whose answer an
//! `auth_ok` is (2943), which nonce it binds its proofs to (2955), and which
//! room a frame belongs to (740/1847). Each test below is one attack; each
//! went red once with the mutant named in its doc (patches under
//! `$W/mutants/`), then the source was restored.

mod line_kit;

use std::sync::atomic::Ordering;

use aregoland_core::formats::account::{LineProof, LinePurpose};
use aregoland_core::transport::line::*;
use aregoland_core::transport::{LineEvent, LineMachine};
use line_kit::*;

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbb";

fn attested_of(notes: &[LineNote]) -> Vec<bool> {
    notes
        .iter()
        .filter_map(|n| match n {
            LineNote::Signal { attested, .. } | LineNote::Frame { attested, .. } => Some(*attested),
            _ => None,
        })
        .collect()
}

/// A login line, signed in and answered, one room (its inbox).
fn line(seed: u8) -> (SignalLine, String) {
    let me = me(seed);
    let mut l = login(&me, 1.0);
    l.join_room(T0, &format!("inbox:{}", me.device_id));
    l.start(T0);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "NL");
    text(&mut l, T0, "{\"type\":\"auth_ok\",\"proven\":true}");
    l.take_notes();
    let fk = l.frame_key().unwrap().to_string();
    (l, fk)
}

/// Forged: a relayed frame with a MAC that is not the server's (one digit
/// off, a MAC under another key, upper-case hex, no MAC at all).
/// Mutant `attested-any-srv`: `attested = frame_key.is_some() && split_server_frame(raw).is_some()`.
#[test]
fn a_forged_srv_mac_is_not_the_servers_word() {
    let (mut l, fk) = line(1);
    let body = "{\"type\":\"account_deleted\"}";
    let good = attest(&fk, body);
    let mut bad = good.clone();
    let i = bad.len() - 3;
    let flip = if &bad[i..i + 1] == "0" { "1" } else { "0" };
    bad.replace_range(i..i + 1, flip);
    let other_key = attest(&frame_key_n(0x40), body);
    let upper = format!("{}{}\"}}", &good[..good.len() - 66], good[good.len() - 66..good.len() - 2].to_uppercase());
    for t in [&bad, &other_key, &upper, &body.to_string()] {
        text(&mut l, T0, t);
    }
    text(&mut l, T0, &good);
    assert_eq!(attested_of(&l.take_notes()), vec![false, false, false, false, true]);
}

/// Tampered and truncated: the body changed under a valid MAC, the MAC cut
/// short, the closing brace gone, text after the MAC.
/// Mutant `attested-any-srv` (as above).
#[test]
fn a_tampered_or_truncated_srv_frame_does_not_verify() {
    let (mut l, fk) = line(2);
    let good = attest(&fk, "{\"type\":\"account_fsk_synced\",\"fsk\":12}");
    let tampered = good.replace("12", "18");
    let cut = format!("{}\"}}", &good[..good.len() - 4]);
    let open = good[..good.len() - 1].to_string();
    let trailing = format!("{good} ");
    for t in [&tampered, &cut, &open, &trailing] {
        text(&mut l, T0, t);
    }
    assert!(attested_of(&l.take_notes()).iter().all(|a| !a));
}

/// Replayed: a frame the server attested on the PREVIOUS line (its key) is
/// relayed into the new one. Mutant `frame-key-kept`: `boot` keeps the old
/// frame key instead of drawing a new one.
#[test]
fn a_srv_frame_from_the_previous_line_is_not_attested_on_the_next() {
    let (mut l, old_key) = line(3);
    let old = attest(&old_key, "{\"type\":\"al_id_changed\",\"al_id\":\"X\"}");
    l.handle(T0, LineEvent::Closed);
    l.tick(T0 + 1_000);
    l.handle(T0 + 1_000, LineEvent::Opened);
    challenge(&mut l, T0 + 1_000, "NL2");
    text(&mut l, T0 + 1_000, "{\"type\":\"auth_ok\",\"proven\":true}");
    l.take_notes();
    assert_ne!(l.frame_key().unwrap(), old_key);
    text(&mut l, T0 + 1_001, &old);
    assert_eq!(attested_of(&l.take_notes()), vec![false]);
}

/// Reordered / relayed `auth_ok`: one that arrives before our `auth` went out
/// (it can only be a relay) and a second one after the answer are not the
/// answer to our sign-in. Mutant `auth-ok-any`: take every `auth_ok` as the
/// answer, whatever the auth state.
#[test]
fn only_the_first_auth_ok_after_our_auth_is_the_answer() {
    let me = me(4);
    let mut l = login(&me, 1.0);
    l.start(T0);
    l.handle(T0, LineEvent::Opened);
    l.take_notes();
    // before our auth (the nonce is still out)
    text(&mut l, T0, "{\"type\":\"auth_ok\",\"proven\":true,\"is_child\":false}");
    let early = l.take_notes();
    assert!(early.iter().all(|n| !matches!(n, LineNote::AuthOk { .. })), "{early:?}");
    challenge(&mut l, T0, "NL");
    text(&mut l, T0, "{\"type\":\"auth_ok\",\"proven\":false}");
    assert!(matches!(&l.take_notes()[..], [LineNote::AuthOk { proven: false, sent_proof: true, .. }]));
    text(&mut l, T0, "{\"type\":\"auth_ok\",\"proven\":true,\"is_child\":true}");
    let late = l.take_notes();
    assert!(late.iter().all(|n| !matches!(n, LineNote::AuthOk { .. })), "a relayed second auth_ok: {late:?}");
}

/// Wrong nonce: an `auth_challenge` nobody asked for (a relay, before our
/// request) and a second one after ours must not decide what our proofs are
/// bound to. Mutant `nonce-unasked`: take any `auth_challenge` nonce.
#[test]
fn a_nonce_nobody_asked_for_or_a_second_one_is_not_taken() {
    let me = me(5);
    let c = "aaaaaaaaaaaaaaaaaaaaaaaa:cccccccccccccccccccccccc";
    // A line whose nonce wait ran out stands open without a nonce and without
    // a request out: a challenge planted now must not be taken.
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    l.tick(T0 + LINE_NONCE_WAIT_MS);
    assert!(challenge(&mut l, T0 + LINE_NONCE_WAIT_MS + 1, "PLANTED").is_empty());
    let out = l.join_room(T0 + LINE_NONCE_WAIT_MS + 2, c);
    assert_eq!(types(&out), vec!["auth_challenge_request"], "the line asks for its own");
    let out = challenge(&mut l, T0 + LINE_NONCE_WAIT_MS + 3, "OWN");
    assert!(proof_ok(&sent(&out)[0], "OWN", LinePurpose::Join, "", T0 + LINE_NONCE_WAIT_MS + 3));
    // A second challenge after ours does not rebind the next joins.
    assert!(challenge(&mut l, T0 + LINE_NONCE_WAIT_MS + 4, "EVIL").is_empty());
    let out = l.join_room(T0 + LINE_NONCE_WAIT_MS + 5, "aaaaaaaaaaaaaaaaaaaaaaaa:dddddddddddddddddddddddd");
    assert!(proof_ok(&sent(&out)[0], "OWN", LinePurpose::Join, "", T0 + LINE_NONCE_WAIT_MS + 5));
    // On a connecting line nothing is read at all.
    let mut never = mux(&me, 1.0);
    never.join_room(T0, A);
    assert!(challenge(&mut never, T0, "PLANTED").is_empty());
    assert_eq!(types(&never.handle(T0, LineEvent::Opened)), vec!["auth_challenge_request"]);
}

/// A nonce out of form (empty, longer than 64) is not taken.
/// Mutant `nonce-any-length`: drop the length check.
#[test]
fn a_nonce_out_of_form_is_not_taken() {
    let me = me(7);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    assert!(challenge(&mut l, T0, "").is_empty());
    assert!(challenge(&mut l, T0, &"n".repeat(65)).is_empty());
    assert!(text(&mut l, T0, "{\"type\":\"auth_challenge\",\"nonce\":7}").is_empty());
    let out = challenge(&mut l, T0, &"n".repeat(64));
    assert_eq!(types(&out), vec!["join"]);
}

/// Replay across lines: a join captured on one line proves nothing on another
/// (another nonce), nor as another purpose, nor after five minutes.
#[test]
fn a_captured_join_proves_nothing_elsewhere() {
    let me = me(8);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    let out = challenge(&mut l, T0, "LINE1");
    let p = LineProof::from_value(&json(&sent(&out)[0])).unwrap();
    assert!(p.verify("LINE1", LinePurpose::Join, "", T0 as f64));
    assert!(!p.verify("LINE2", LinePurpose::Join, "", T0 as f64), "another line's nonce");
    assert!(!p.verify("LINE1", LinePurpose::Auth, "", T0 as f64), "another purpose");
    assert!(!p.verify("LINE1", LinePurpose::Join, &frame_key_n(1), T0 as f64), "another frame key");
    assert!(!p.verify("LINE1", LinePurpose::Join, "", (T0 + 5 * 60_000 + 1) as f64), "stale");
    // and the machine itself binds the next line's joins to the next nonce
    l.handle(T0, LineEvent::Closed);
    l.tick(T0 + 1_000);
    l.handle(T0 + 1_000, LineEvent::Opened);
    let out = challenge(&mut l, T0 + 1_000, "LINE2");
    assert!(proof_ok(&sent(&out)[0], "LINE2", LinePurpose::Join, "", T0 + 1_000));
    assert!(!proof_ok(&sent(&out)[0], "LINE1", LinePurpose::Join, "", T0 + 1_000));
}

/// A stale session stamp (older than four minutes) is never sent — the
/// server would refuse it and a clock that jumped back must not keep it.
/// Mutant `age-signed`: `(now - ts) <= MAX` without `abs`.
#[test]
fn a_clock_jumping_back_does_not_keep_a_stamp_fresh() {
    let me = me(9);
    let mut p = me.prover.lock().unwrap();
    let first = p.proof(T0, "N", LinePurpose::Join, "").unwrap();
    let back = p.proof(T0 - PROOF_MAX_AGE_MS - 1, "N", LinePurpose::Join, "").unwrap();
    assert_ne!(back.timestamp, first.timestamp);
    assert_eq!(me.signed.load(Ordering::SeqCst), 2);
}

/// Wrong peer: frames and presence for a room this line never registered —
/// or registered under a look-alike name — reach no room.
/// Mutant `route-any-room`: route a named room even when it is not ours.
#[test]
fn frames_for_a_room_that_is_not_ours_reach_nobody() {
    let me = me(10);
    let mut l = open_mux(&me, &[A]);
    let evil = "aaaaaaaaaaaaaaaaaaaaaaaa:eeeeeeeeeeeeeeeeeeeeeeee";
    text(&mut l, T0, &format!("{{\"type\":\"offer\",\"sdp\":\"x\",\"room\":\"{evil}\"}}"));
    text(&mut l, T0, &format!("{{\"type\":\"offer\",\"room\":\"{} \"}}", A));
    text(&mut l, T0, &format!("{{\"type\":\"peer_joined\",\"room\":\"{evil}\",\"peers\":2}}"));
    text(&mut l, T0, &format!("{{\"type\":\"joined\",\"room\":\"{evil}\"}}"));
    text(&mut l, T0, &format!("{{\"type\":\"join_rejected\",\"room\":\"{evil}\",\"reason\":\"full\"}}"));
    assert_eq!(l.take_notes(), vec![]);
    assert!(!l.is_room_joined(evil));
    assert!(!l.has_room(evil));
    assert_eq!(l.send_to_room(T0, evil, "{}"), Err(SendRefused::NotJoined));
}

/// A server (or relay) that answers every join with `proof_required` gets ONE
/// fresh signature per room and line, not a loop of touches.
/// Mutant `no-reprove-brake`: never mark the room as reproved.
#[test]
fn proof_required_for_ever_costs_one_touch_not_a_loop() {
    let me = me(11);
    let mut l = mux(&me, 1.0);
    l.join_room(T0, A);
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    let mut joins = 0;
    for i in 0..50 {
        let out = text(&mut l, T0 + i, &format!("{{\"type\":\"join_rejected\",\"room\":\"{A}\",\"reason\":\"proof_required\"}}"));
        joins += types(&out).iter().filter(|t| *t == "join").count();
    }
    assert_eq!(joins, 1);
    assert_eq!(me.signed.load(Ordering::SeqCst), 2, "the first proof and one fresh one");
}

/// A frame that arrives on a line after we closed it (a late frame of the old
/// socket) is not read. Mutant `read-when-closed`: drop the open check in `handle`.
#[test]
fn frames_after_the_line_went_are_not_read() {
    let (mut l, fk) = line(12);
    let srv = attest(&fk, "{\"type\":\"account_deleted\"}");
    l.handle(T0, LineEvent::Closed);
    l.take_notes();
    text(&mut l, T0, &srv);
    text(&mut l, T0, "{\"type\":\"auth_ok\",\"proven\":true}");
    assert_eq!(l.take_notes(), vec![]);
}
