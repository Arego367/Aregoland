//! Shared kit of the signaling-line tests (3642l, `transport::line`):
//! fixed randomness, software identities, a signer that can refuse, and a
//! few readers for what the line sends.
#![allow(dead_code)]

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use aregoland_core::crypto::{P256Public, P256Secret};
use aregoland_core::formats::account::{self, LineProof, LinePurpose};
use aregoland_core::transport::line::{Entropy, IdentitySigner, Mode, Prover, SharedProver, SignalLine, Signer, SoftwareIdentity, SoftwareKey};
use aregoland_core::transport::{LineCommand, LineEvent, LineMachine, Millis};
use serde_json::Value;

pub const T0: Millis = 1_792_584_000_000;
pub const SELF_ID: &str = "00000000-0000-4000-8000-000000000001";

/// Jitter at a fixed point (`unit`), frame keys numbered, one fixed selfId.
pub struct FixedEntropy {
    pub unit: f64,
    pub keys: Arc<AtomicUsize>,
}

impl Entropy for FixedEntropy {
    fn unit(&mut self) -> f64 {
        self.unit
    }
    fn frame_key(&mut self) -> String {
        let n = self.keys.fetch_add(1, Ordering::SeqCst) as u8;
        frame_key_n(n)
    }
    fn uuid(&mut self) -> String {
        SELF_ID.into()
    }
}

/// The n-th frame key the fixed entropy hands out.
pub fn frame_key_n(n: u8) -> String {
    aregoland_core::crypto::hex(&[n.wrapping_add(0xa0); 32])
}

pub fn secret(seed: u8) -> P256Secret {
    let mut d = [seed; 32];
    d[0] = 0x11;
    P256Secret::from_bytes(&d).unwrap()
}

/// An identity whose signing can be switched off (the cancelled touch, the
/// locked phone) and whose signatures are counted.
pub struct Touchy {
    inner: SoftwareIdentity,
    pub refuse: Arc<AtomicBool>,
    pub signed: Arc<AtomicUsize>,
}

impl Signer for Touchy {
    fn public_key(&self) -> P256Public {
        self.inner.public_key()
    }
    fn sign(&mut self, data: &str) -> Option<String> {
        if self.refuse.load(Ordering::SeqCst) {
            return None;
        }
        self.signed.fetch_add(1, Ordering::SeqCst);
        self.inner.sign(data)
    }
}

impl IdentitySigner for Touchy {
    fn device_id(&self) -> &str {
        self.inner.device_id()
    }
}

pub struct Me {
    pub prover: SharedProver,
    pub device_id: String,
    pub public: P256Public,
    pub refuse: Arc<AtomicBool>,
    pub signed: Arc<AtomicUsize>,
}

pub fn me(seed: u8) -> Me {
    let inner = SoftwareIdentity::new(secret(seed));
    let device_id = inner.device_id().to_string();
    let public = inner.public_key();
    let refuse = Arc::new(AtomicBool::new(false));
    let signed = Arc::new(AtomicUsize::new(0));
    let id = Touchy { inner, refuse: refuse.clone(), signed: signed.clone() };
    let prover = Prover::new_with(Box::new(id), Box::new(SoftwareKey::new(secret(seed.wrapping_add(100))))).shared();
    Me { prover, device_id, public, refuse, signed }
}

pub fn entropy(unit: f64) -> Box<FixedEntropy> {
    Box::new(FixedEntropy { unit, keys: Arc::new(AtomicUsize::new(0)) })
}

pub fn mux(me: &Me, unit: f64) -> SignalLine {
    SignalLine::new_with(Mode::Mux, me.prover.clone(), entropy(unit))
}

pub fn login(me: &Me, unit: f64) -> SignalLine {
    SignalLine::new_with(Mode::Login(Default::default()), me.prover.clone(), entropy(unit))
}

/// The texts of the `Send` commands.
pub fn sent(cmds: &[LineCommand]) -> Vec<String> {
    cmds.iter().filter_map(|c| if let LineCommand::Send(t) = c { Some(t.clone()) } else { None }).collect()
}

pub fn json(t: &str) -> Value {
    serde_json::from_str(t).unwrap()
}

pub fn types(cmds: &[LineCommand]) -> Vec<String> {
    cmds.iter()
        .map(|c| match c {
            LineCommand::Open => "OPEN".to_string(),
            LineCommand::Close => "CLOSE".to_string(),
            LineCommand::Send(t) => json(t)["type"].as_str().unwrap_or("?").to_string(),
        })
        .collect()
}

pub fn text(l: &mut SignalLine, now: Millis, t: &str) -> Vec<LineCommand> {
    l.handle(now, LineEvent::Text(t.to_string()))
}

pub fn challenge(l: &mut SignalLine, now: Millis, nonce: &str) -> Vec<LineCommand> {
    text(l, now, &format!("{{\"type\":\"auth_challenge\",\"nonce\":\"{nonce}\"}}"))
}

/// The proof of a sent frame verifies for `nonce` / `purpose` / `fk` at `now`.
pub fn proof_ok(frame: &str, nonce: &str, purpose: LinePurpose, fk: &str, now: Millis) -> bool {
    LineProof::from_value(&json(frame)).is_some_and(|p| p.verify(nonce, purpose, fk, now as f64))
}

/// An open mux line with `rooms` joined under nonce `N1`.
pub fn open_mux(me: &Me, rooms: &[&str]) -> SignalLine {
    let mut l = mux(me, 1.0);
    for r in rooms {
        l.join_room(T0, r);
    }
    l.handle(T0, LineEvent::Opened);
    challenge(&mut l, T0, "N1");
    for r in rooms {
        text(&mut l, T0, &format!("{{\"type\":\"joined\",\"room\":\"{r}\",\"peers\":1}}"));
    }
    l.take_notes();
    l
}

pub fn attest(key: &str, text: &str) -> String {
    account::attest_frame(key, text)
}
