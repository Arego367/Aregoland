//! Attack tests on the house call's state machine (N2 step "P2P and calls",
//! fifth part; Native-Umbau.md §6): the server — and a member through it —
//! sends any frame, in any order, and the platform's own steps finish late.
//! What must hold: a hostile roster cannot make this device offer to itself
//! or twice to anyone; an SFU lost mid-call stays lost for the call, whatever
//! a re-join claims; the reconnect never gives up while the call runs and
//! never opens a line once it ended; a kick, an end or an error leaves
//! nothing of the call behind; and no run of events starts a second mode
//! switch while one is running. The test file has its mutant under
//! `tests/mutants/core/tests/`.

use aregoland_core::calls::house::{Event, HouseCallMachine, Mode, State, RECONNECT_DELAYS_MS};
use aregoland_core::jsv::jv::Jv;

const ME: &str = "dev-m";

fn j(text: &str) -> Jv {
    Jv::parse(text).unwrap_or_else(|| panic!("no JSON: {text}"))
}

fn join(m: &mut HouseCallMachine) {
    m.act(Event::Join { space_id: "space-1".into(), device_id: ME.into(), media_type: "audio".into(), e2ee: true });
}

/// A roster frame through its three steps; the commands of all three.
fn roster(m: &mut HouseCallMachine, frame: &str) -> Vec<Jv> {
    let f = j(frame);
    let mut out = m.act(Event::Frame(f.clone()));
    out.extend(m.act(Event::RosterKeysOut(f.clone())));
    out.extend(m.act(Event::RosterDone(f)));
    out
}

fn named<'a>(cmds: &'a [Jv], c: &str) -> Vec<&'a Jv> {
    cmds.iter().filter(|x| x.get("c").is_some_and(|v| v.is_str(c))).collect()
}

fn ids(v: Option<&Jv>) -> Vec<String> {
    match v {
        Some(Jv::Arr(a)) => a.iter().map(|x| aregoland_core::jsv::jv::lossy(x.as_str().expect("an id is a string"))).collect(),
        _ => Vec::new(),
    }
}

#[test]
fn a_hostile_roster_never_makes_this_device_offer_to_itself_or_twice() {
    let mut m = HouseCallMachine::new();
    join(&mut m);
    let cmds = roster(&mut m, &format!(r#"{{"type":"space_call_joined","participants":["{ME}","dev-x","dev-x",7,null,{{"id":"dev-y"}},["dev-z"],"dev-n","{ME}"]}}"#));
    let offers: Vec<String> = named(&cmds, "meshOffers").iter().flat_map(|o| ids(o.get("ids"))).collect();
    assert!(!offers.contains(&ME.to_string()), "offered to itself: {offers:?}");
    let mut seen = offers.clone();
    seen.dedup();
    assert_eq!(seen, offers, "offered twice");
    assert_eq!(offers, ["dev-x", "dev-n"], "the initiator rule, in the roster's order");
    let view = m.read();
    assert_eq!(view.participant_ids, vec![ME.to_string(), "dev-x".into(), "dev-n".into()], "the roster kept something that is no id");
    // Joining itself, or a number, changes nothing.
    let before = m.read().participant_ids;
    roster(&mut m, &format!(r#"{{"type":"space_call_participant_joined","deviceId":"{ME}"}}"#));
    roster(&mut m, r#"{"type":"space_call_participant_joined","deviceId":7}"#);
    roster(&mut m, r#"{"type":"space_call_participant_joined","deviceId":"dev-x"}"#);
    assert_eq!(m.read().participant_ids, before);
}

#[test]
fn an_sfu_lost_mid_call_stays_lost_whatever_a_rejoin_claims() {
    let mut m = HouseCallMachine::new();
    join(&mut m);
    let big = r#"{"type":"space_call_joined","participants":["dev-a","dev-m","dev-c","dev-d"],"sfuAvailable":true,"sfuThreshold":2}"#;
    let cmds = roster(&mut m, big);
    assert_eq!(named(&cmds, "switchToSfu").len(), 1);
    m.act(Event::SfuConnected);
    m.act(Event::SfuSwitchEnd);
    assert_eq!(m.read().mode, Mode::Sfu);
    m.act(Event::SfuLost);
    m.act(Event::MoveResult { ok: false, same: true });
    m.act(Event::MeshKeysOut);
    m.act(Event::MeshDone { ok: true });
    assert_eq!(m.read().mode, Mode::Mesh);
    // The server, after a reconnect, still claims the SFU node — for this call it is gone.
    for _ in 0..5 {
        let again = roster(&mut m, big);
        assert!(named(&again, "switchToSfu").is_empty(), "went back to a lost SFU");
        assert!(!m.read().sfu_available);
    }
}

#[test]
fn the_reconnect_never_gives_up_in_a_call_and_never_opens_a_line_after_it() {
    let mut m = HouseCallMachine::new();
    join(&mut m);
    roster(&mut m, r#"{"type":"space_call_joined","participants":["dev-a","dev-m"]}"#);
    let mut delays = Vec::new();
    for _ in 0..40 {
        let cmds = m.act(Event::LineClosed { join_pending: false });
        for a in named(&cmds, "arm") {
            let Some(Jv::Num(ms)) = a.get("ms") else { panic!("arm without ms") };
            delays.push(*ms as i64);
        }
        let open = m.act(Event::ReconnectTimer);
        assert_eq!(named(&open, "openLine").len(), 1, "the call stopped reconnecting");
    }
    assert_eq!(delays.len(), 40);
    assert!(delays.iter().all(|d| RECONNECT_DELAYS_MS.contains(d)), "a delay outside the backoff: {delays:?}");
    assert_eq!(*delays.last().unwrap(), *RECONNECT_DELAYS_MS.last().unwrap(), "the backoff does not settle on its last step");
    m.act(Event::LineClosed { join_pending: false });
    m.act(Event::Leave);
    for _ in 0..5 {
        assert!(m.act(Event::ReconnectTimer).is_empty(), "a line opened after the call ended");
        assert!(m.act(Event::LineClosed { join_pending: false }).is_empty());
        assert!(m.act(Event::LineTimeout { second_line: false, join_pending: false }).is_empty());
    }
}

#[test]
fn a_kick_an_end_or_an_error_leaves_nothing_of_the_call() {
    for end in [
        r#"{"type":"space_call_kicked"}"#,
        r#"{"type":"space_call_ended"}"#,
        r#"{"type":"space_call_error","error":"call_full","cap":8}"#,
    ] {
        let mut m = HouseCallMachine::new();
        join(&mut m);
        roster(&mut m, r#"{"type":"space_call_joined","participants":["dev-a","dev-m","dev-c"],"moderatorIds":["dev-m"],"guestIds":["dev-c"],"sfuAvailable":true,"sfuThreshold":1}"#);
        m.act(Event::LineClosed { join_pending: false });
        let cmds = m.act(Event::Frame(j(end)));
        assert_eq!(named(&cmds, "teardown").len(), 1, "{end}: no teardown");
        let v = m.read();
        assert_eq!(v.state, State::Idle, "{end}");
        assert!(v.participant_ids.is_empty() && v.guest_ids.is_empty() && v.moderator_ids.is_empty() && v.space_id.is_none(), "{end}: {v:?}");
        assert!(!v.reconnecting && !v.transitioning && !v.moving && v.mode == Mode::Mesh && !v.sfu_stranded, "{end}: {v:?}");
        assert!(m.act(Event::SfuConnected).iter().any(|c| c.get("c").is_some_and(|x| x.is_str("sfuAbandon"))), "{end}: a late SFU took over an ended call");
        assert!(m.act(Event::ReconnectTimer).is_empty());
    }
}

#[test]
fn no_run_of_events_starts_a_second_mode_switch_while_one_runs() {
    let mut seed = 0x51_7cc1_b727_220au64;
    let mut next = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let peers = ["dev-a", "dev-c", "dev-d", "dev-e", "dev-f", "dev-g", "dev-h", "dev-i", "dev-j", "dev-z"];
    for run in 0..300 {
        let mut m = HouseCallMachine::new();
        let mut switching = false;
        for _ in 0..80 {
            let r = next();
            let p = peers[(r >> 8) as usize % peers.len()];
            let n = 1 + (r >> 16) as usize % peers.len();
            let list: Vec<String> = std::iter::once(format!("\"{ME}\"")).chain(peers[..n].iter().map(|p| format!("\"{p}\""))).collect();
            let joined = format!(r#"{{"type":"space_call_joined","participants":[{}],"sfuAvailable":{},"sfuThreshold":{}}}"#, list.join(","), r % 3 != 0, 1 + (r >> 24) % 7);
            let ev = match (r >> 32) % 22 {
                0 => Event::Join { space_id: "s".into(), device_id: ME.into(), media_type: "video".into(), e2ee: r % 2 == 0 },
                1 | 2 => Event::Frame(j(&joined)),
                3 => Event::RosterKeysOut(j(&joined)),
                4 => Event::RosterDone(j(&joined)),
                5 => Event::Frame(j(&format!(r#"{{"type":"space_call_participant_joined","deviceId":"{p}"}}"#))),
                6 => Event::RosterDone(j(&format!(r#"{{"type":"space_call_participant_joined","deviceId":"{p}"}}"#))),
                7 => Event::Frame(j(&format!(r#"{{"type":"space_call_participant_left","deviceId":"{p}"}}"#))),
                8 => Event::RosterDone(j(&format!(r#"{{"type":"space_call_participant_left","deviceId":"{p}"}}"#))),
                9 => Event::SfuConnected,
                10 => Event::SfuFailed,
                11 => Event::SfuSwitchEnd,
                12 => Event::MeshKeysOut,
                13 => Event::MeshDone { ok: r % 2 == 0 },
                14 => Event::SfuLost,
                15 => Event::MoveResult { ok: r % 2 == 0, same: r % 3 == 0 },
                16 => Event::Frame(j(r#"{"type":"space_call_sfu_moved"}"#)),
                17 => Event::LineClosed { join_pending: r % 2 == 0 },
                18 => Event::ReconnectTimer,
                19 => Event::Frame(j(r#"{"type":"space_call_kicked"}"#)),
                20 => Event::Leave,
                _ => Event::JoinFailed,
            };
            let before = m.read();
            let ends = matches!(ev, Event::SfuSwitchEnd | Event::MeshDone { .. });
            let cmds = m.act(ev.clone());
            let starts = named(&cmds, "switchToSfu").len() + named(&cmds, "leaveSfu").len();
            if before.transitioning && !ends {
                assert_eq!(starts, 0, "run {run}: a second switch while one ran, on {ev:?}");
            }
            assert!(starts <= 1 || (named(&cmds, "leaveSfu").len() == starts && named(&cmds, "stranded").len() > 0), "run {run}: two switches at once on {ev:?}");
            let _ = switching;
            switching = m.read().transitioning;
            let v = m.read();
            assert_ne!(v.state, State::Leaving, "run {run}: left in 'leaving'");
            let mut seen = v.participant_ids.clone();
            seen.sort();
            seen.dedup();
            assert_eq!(seen.len(), v.participant_ids.len(), "run {run}: a participant twice");
            for o in named(&cmds, "meshOffers") {
                for id in ids(o.get("ids")) {
                    assert!(id.as_str() > ME, "run {run}: offered against the initiator rule to {id}");
                }
            }
            for a in named(&cmds, "openLine") {
                if a.get("reconnect").is_some_and(|x| *x == Jv::Bool(true)) {
                    assert_eq!(v.state, State::Active, "run {run}: reconnected outside a running call");
                }
            }
            if v.state == State::Idle {
                assert!(v.participant_ids.is_empty() && v.space_id.is_none() && !v.transitioning && !v.moving && v.mode == Mode::Mesh, "run {run}: idle keeps the call: {v:?}");
            }
        }
    }
}

#[test]
fn an_event_of_no_known_shape_is_refused() {
    for bad in [
        "", "null", "[]", r#"{"e":"join"}"#, r#"{"e":"join","spaceId":"s","deviceId":"d","mediaType":"screen","e2ee":true}"#,
        r#"{"e":"join","spaceId":"s","deviceId":"d","mediaType":"audio","e2ee":"yes"}"#, r#"{"e":"lineTimeout","secondLine":true}"#,
        r#"{"e":"meshDone"}"#, r#"{"e":"moveResult","ok":true}"#, r#"{"e":"nonsense"}"#, r#"{"e":5}"#,
    ] {
        assert!(Event::from_json(bad).is_err(), "{bad} was taken as an event");
    }
    // A frame event takes any frame; one that is no object does nothing.
    let mut m = HouseCallMachine::new();
    join(&mut m);
    for f in [r#"{"e":"frame"}"#, r#"{"e":"frame","frame":null}"#, r#"{"e":"frame","frame":[1,2]}"#, r#"{"e":"frame","frame":"space_call_ended"}"#] {
        assert!(m.act(Event::from_json(f).unwrap()).is_empty(), "{f} did something");
    }
    assert_eq!(m.read().state, State::Joining);
}
