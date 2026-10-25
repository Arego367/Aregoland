//! Attack tests on the 1:1 call's state machine (N2 step "P2P and calls",
//! fourth part; Native-Umbau.md §6): the peer sends any call signal, in any
//! order, as often as it likes, and the platform's own setup steps finish
//! late. What must hold: the peer cannot keep this side ringing past the cap,
//! cannot ring it with an ICE-restart offer, cannot take over or end a running
//! call with a second offer, cannot confirm a ring this side never started;
//! a stale setup step never brings a call back; and every run of events keeps
//! the machine's invariants. The test file has its mutant under
//! `tests/mutants/core/tests/`.

use aregoland_core::calls::one_to_one::{
    CallMachine, CallState, CallTimer, CallType, Command, Event, Phase, SignalIn, RING_ACCEPT_MAX_TOTAL_MS, RING_TIMEOUT_MS,
};

fn sig(action: &str, sdp: Option<&str>) -> Event {
    Event::Signal { signal: SignalIn { action: action.into(), call_type: Some(CallType::Audio), sdp: sdp.map(Into::into), restart: None } }
}

fn dialled(m: &mut CallMachine) {
    m.act(Event::Start { call_type: CallType::Audio });
    let gen = m.read().gen;
    m.act(Event::OutgoingPc { gen });
    m.act(Event::OfferMade { gen, sdp: "v=0 a".into() });
}

fn sends_hangup(cmds: &[Command]) -> bool {
    cmds.iter().any(|c| matches!(c, Command::Send { signal } if signal.action == "hangup"))
}

/// Feeds events with a clock: every armed deadline fires when its time comes.
struct Clock {
    m: CallMachine,
    now: i64,
    due: Vec<(CallTimer, i64)>,
}

impl Clock {
    fn act(&mut self, ev: Event) -> Vec<Command> {
        let cmds = self.m.act(ev);
        for c in &cmds {
            match c {
                Command::Arm { timer, ms } => {
                    self.due.retain(|(t, _)| t != timer);
                    self.due.push((*timer, self.now + ms));
                }
                Command::Clear { timer } => self.due.retain(|(t, _)| t != timer),
                _ => {}
            }
        }
        cmds
    }

    /// Runs the clock to `until`, firing what falls due.
    fn run(&mut self, until: i64) {
        loop {
            let next = self.due.iter().filter(|(_, at)| *at <= until).min_by_key(|(_, at)| *at).copied();
            let Some((timer, at)) = next else { break };
            self.now = at;
            self.due.retain(|(t, _)| *t != timer);
            self.act(Event::Timer { timer, connected: Some(false) });
        }
        self.now = until;
    }
}

#[test]
fn the_peer_cannot_keep_this_side_ringing_past_the_cap() {
    let mut c = Clock { m: CallMachine::new(), now: 0, due: Vec::new() };
    c.act(Event::Start { call_type: CallType::Audio });
    let gen = c.m.read().gen;
    c.act(Event::OutgoingPc { gen });
    c.act(Event::OfferMade { gen, sdp: "v=0 a".into() });
    // A forged callaccept every 20 s, for ten minutes.
    let first = 1_000;
    let mut t = first;
    let mut ended_at = None;
    while t < 600_000 {
        c.run(t);
        if c.m.read().state == CallState::Idle {
            ended_at.get_or_insert(c.now);
        }
        c.act(Event::AcceptPending { now: t });
        t += 20_000;
    }
    let ended_at = ended_at.expect("still ringing after ten minutes of forged accepts");
    // Extended up to the cap after the first, then one ring window — no more.
    assert!(ended_at > first + RING_ACCEPT_MAX_TOTAL_MS - 20_000, "ended too early, at {ended_at}");
    assert!(ended_at <= first + RING_ACCEPT_MAX_TOTAL_MS + RING_TIMEOUT_MS + 20_000, "ended only at {ended_at}");
}

#[test]
fn a_repeated_accepted_does_not_stretch_the_ring() {
    let mut m = CallMachine::new();
    dialled(&mut m);
    let first = m.act(sig("accepted", None));
    assert!(first.iter().any(|c| matches!(c, Command::Arm { timer: CallTimer::Ring, .. })));
    for _ in 0..50 {
        let again = m.act(sig("accepted", None));
        assert!(!again.iter().any(|c| matches!(c, Command::Arm { .. })), "a repeated accepted re-armed a deadline");
        assert!(m.act(Event::AcceptPending { now: 1 }).is_empty(), "callaccept after accepted changed something");
    }
}

#[test]
fn an_ice_restart_offer_never_rings() {
    for state_before in ["idle", "ended-call"] {
        let mut m = CallMachine::new();
        if state_before == "ended-call" {
            dialled(&mut m);
            m.act(Event::Hangup);
        }
        let cmds = m.act(Event::Signal {
            signal: SignalIn { action: "offer".into(), call_type: Some(CallType::Video), sdp: Some("v=0 r".into()), restart: Some(true) },
        });
        assert!(sends_hangup(&cmds), "a restart offer without a call was not answered with hangup");
        assert_eq!(m.read().state, CallState::Idle, "a restart offer rang ({state_before})");
        assert!(!cmds.iter().any(|c| matches!(c, Command::State { .. } | Command::PrepareIncoming { .. })));
    }
}

#[test]
fn a_second_offer_neither_takes_over_nor_ends_a_running_call() {
    let mut m = CallMachine::new();
    m.act(Event::Signal { signal: SignalIn { action: "offer".into(), call_type: Some(CallType::Audio), sdp: Some("v=0 first".into()), restart: None } });
    let token = m.read().incoming.unwrap();
    m.act(Event::IncomingPc { token });
    m.act(Event::Accept);
    let gen = m.read().gen;
    m.act(Event::AnswerMade { gen, sdp: "v=0 ans".into() });
    m.act(Event::MediaConnected);
    assert_eq!(m.read().state, CallState::Active);
    for i in 0..20 {
        let sdp = format!("v=0 intruder {i}");
        let cmds = m.act(Event::Signal { signal: SignalIn { action: "offer".into(), call_type: Some(CallType::Video), sdp: Some(sdp), restart: None } });
        // In a running call an offer is a renegotiation: answered, never a new ring, never an end.
        assert!(cmds.iter().all(|c| matches!(c, Command::Renegotiate { .. })), "offer {i} did more than renegotiate: {cmds:?}");
        assert_eq!(m.read().state, CallState::Active);
        assert_eq!(m.read().call_type, Some(CallType::Audio), "a second offer changed the call type");
    }
    // The doubled first offer is dropped outright (750).
    let mut r = CallMachine::new();
    r.act(Event::Signal { signal: SignalIn { action: "offer".into(), call_type: Some(CallType::Audio), sdp: Some("v=0 first".into()), restart: None } });
    assert!(r.act(sig("offer", Some("v=0 first"))).is_empty(), "a doubled offer was answered");
    assert!(sends_hangup(&r.act(sig("offer", Some("v=0 other")))), "a second caller was not told busy");
    assert_eq!(r.read().state, CallState::Incoming, "a second caller changed the ringing call");
}

#[test]
fn the_peer_cannot_confirm_a_ring_this_side_never_started() {
    let mut m = CallMachine::new();
    for a in ["ringing", "accepted", "answer"] {
        assert!(m.act(sig(a, Some("v=0"))).is_empty(), "{a} without a call did something");
    }
    assert!(!m.read().peer_ringing && !m.read().remote_accepted);
    // As the callee: the peer's 'ringing' and 'accepted' are not ours to take.
    m.act(sig("offer", Some("v=0 x")));
    assert!(m.act(sig("ringing", None)).is_empty());
    assert!(m.act(sig("accepted", None)).is_empty());
    assert!(!m.read().peer_ringing && !m.read().remote_accepted);
    // A hangup without a call does not flicker the screens.
    let mut idle = CallMachine::new();
    assert!(idle.act(sig("hangup", None)).is_empty());
}

#[test]
fn a_stale_setup_step_never_brings_a_call_back() {
    let mut m = CallMachine::new();
    m.act(Event::Start { call_type: CallType::Audio });
    let gen = m.read().gen;
    m.act(Event::Hangup);
    for ev in [
        Event::OutgoingPc { gen },
        Event::OfferMade { gen, sdp: "v=0".into() },
        Event::SetupFailed { gen, phase: Phase::Start },
        Event::AnswerMade { gen, sdp: "v=0".into() },
        Event::SetupFailed { gen, phase: Phase::Accept },
    ] {
        assert!(m.act(ev.clone()).is_empty(), "stale {ev:?} did something");
        assert_eq!(m.read().state, CallState::Idle);
        assert!(!m.read().pc);
    }
    // A callee's setup run for an offer that is gone.
    let mut c = CallMachine::new();
    c.act(sig("offer", Some("v=0 1")));
    let old = c.read().incoming.unwrap();
    c.act(sig("hangup", None));
    c.act(sig("offer", Some("v=0 2")));
    assert!(c.act(Event::IncomingPc { token: old }).is_empty(), "the old run built a connection for the new call");
    assert!(c.act(Event::IncomingDone { token: old }).is_empty(), "the old run released the new call's accept");
    assert!(!c.read().pc);
}

#[test]
fn every_run_of_events_keeps_the_invariants() {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    let mut next = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let sdps = ["v=0 a", "v=0 b", "v=0 c"];
    let allowed = |from: CallState, to: CallState| {
        use CallState::*;
        matches!(
            (from, to),
            (Idle, Ringing) | (Idle, Incoming) | (Ringing, Connecting) | (Incoming, Connecting) | (Connecting, Active) | (_, Ended) | (Ended, Idle)
        )
    };
    for run in 0..400 {
        let mut m = CallMachine::new();
        if run % 2 == 0 {
            m.set_device_ids("AL-M", if run % 4 == 0 { "AL-A" } else { "AL-Z" });
        }
        let mut ring_armed = false;
        let mut last_gen = 0;
        for _ in 0..60 {
            let v = m.read();
            let r = next();
            let gen = if r % 5 == 0 { v.gen.saturating_sub(1) } else { v.gen };
            let token = v.incoming.unwrap_or(0) + u64::from(r % 7 == 0);
            let sdp = sdps[(r >> 8) as usize % 3].to_string();
            let ev = match (r >> 16) % 24 {
                0 => Event::Start { call_type: CallType::Audio },
                1 => Event::OutgoingPc { gen },
                2 => Event::OfferMade { gen, sdp },
                3 => Event::SetupFailed { gen, phase: Phase::Start },
                4 => sig("offer", Some(&sdp)),
                5 => sig("answer", Some(&sdp)),
                6 => sig("hangup", None),
                7 => sig("ringing", None),
                8 => sig("accepted", None),
                9 => Event::IncomingPc { token },
                10 => Event::IncomingDone { token },
                11 => Event::IncomingFailed,
                12 => Event::Accept,
                13 => Event::AnswerMade { gen, sdp },
                14 => Event::AnswerApplied { gen, connected: r % 3 == 0 },
                15 => Event::Reject,
                16 => Event::Hangup,
                17 => Event::MediaConnected,
                18 => Event::MediaFailed,
                19 => Event::MediaDisconnected { now: (r % 100_000) as i64 },
                20 => Event::AcceptPending { now: (r % 300_000) as i64 },
                21 => Event::Timer {
                    timer: [CallTimer::Ring, CallTimer::Connect, CallTimer::Reconnect, CallTimer::Resend, CallTimer::RingConfirm][(r >> 24) as usize % 5],
                    connected: Some(r % 2 == 0),
                },
                22 => Event::Signal { signal: SignalIn { action: "offer".into(), call_type: Some(CallType::Video), sdp: Some(sdp), restart: Some(true) } },
                _ => Event::Destroy,
            };
            let before = m.read().state;
            let cmds = m.act(ev.clone());
            let mut from = before;
            let mut glare = false;
            for c in &cmds {
                match c {
                    Command::YieldGlare => {
                        glare = true;
                        from = CallState::Idle;
                    }
                    Command::State { state, .. } => {
                        assert!(allowed(from, *state), "run {run}: {from:?} → {state:?} on {ev:?} (glare {glare})");
                        from = *state;
                    }
                    Command::Arm { timer: CallTimer::Ring, .. } => ring_armed = true,
                    Command::Clear { timer: CallTimer::Ring } => ring_armed = false,
                    _ => {}
                }
            }
            if let Event::Timer { timer: CallTimer::Ring, .. } = ev {
                ring_armed = false;
            }
            let v = m.read();
            assert_ne!(v.state, CallState::Ended, "run {run}: left in 'ended' after {ev:?}");
            assert!(v.gen >= last_gen, "run {run}: the setup token went back");
            last_gen = v.gen;
            if v.state == CallState::Incoming {
                assert!(ring_armed, "run {run}: ringing here without a ring deadline after {ev:?}");
                assert!(v.incoming.is_some(), "run {run}: incoming without its setup run");
            }
            if v.state == CallState::Idle {
                assert!(!v.pc && v.incoming.is_none() && !v.remote_accepted, "run {run}: idle keeps a call's state after {ev:?}");
            }
        }
    }
}

#[test]
fn an_event_of_no_known_shape_is_refused() {
    use aregoland_core::calls::one_to_one::commands_json;
    for bad in [
        "", "null", "[]", "7", r#""start""#, "{}", r#"{"e":7}"#, r#"{"e":"nonsense"}"#,
        r#"{"e":"start"}"#, r#"{"e":"start","callType":"screen"}"#, r#"{"e":"start","callType":1}"#,
        r#"{"e":"offerMade","gen":0}"#, r#"{"e":"offerMade","gen":-1,"sdp":""}"#, r#"{"e":"offerMade","gen":0.5,"sdp":""}"#,
        r#"{"e":"offerMade","gen":"0","sdp":""}"#, r#"{"e":"offerMade","gen":1e999,"sdp":""}"#,
        r#"{"e":"setupFailed","gen":0,"phase":"later"}"#, r#"{"e":"signal"}"#, r#"{"e":"signal","signal":null}"#,
        r#"{"e":"signal","signal":{}}"#, r#"{"e":"signal","signal":{"action":"offer","restart":"yes"}}"#,
        r#"{"e":"signal","signal":{"action":"offer","sdp":5}}"#, r#"{"e":"timer","timer":"forever"}"#,
        r#"{"e":"answerApplied","gen":0}"#, r#"{"e":"answerApplied","gen":0,"connected":"true"}"#,
        r#"{"e":"mediaDisconnected"}"#, r#"{"e":"acceptPending","now":null}"#,
    ] {
        assert!(Event::from_json(bad).is_err(), "{bad} was taken as an event");
    }
    // A taken event changes nothing it should not: the commands come out as JSON.
    let mut m = CallMachine::new();
    let ev = Event::from_json(r#"{"e":"signal","signal":{"action":"offer","callType":"video","sdp":"v=0 ä\"","nonce":"x","_t":"call","candidate":{}}}"#).unwrap();
    let out: serde_json::Value = serde_json::from_str(&commands_json(&m.act(ev))).unwrap();
    assert_eq!(out[1]["state"], "incoming");
    assert_eq!(out.as_array().unwrap().last().unwrap()["sdp"], "v=0 ä\"");
}
