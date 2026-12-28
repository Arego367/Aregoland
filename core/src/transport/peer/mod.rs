//! The line key, the introduction and the Olm frames of one native peer link
//! (card 0 App Module.md 0.135, „Line key and introduction" and „Olm on the
//! line"; cover 6147, parts 6147h and 6147az) — the part of the web's
//! `p2p-manager.ts` between the WebRTC build and the receive branches:
//! `deriveSessionKey` on the offer or the accepted answer, `sendIdHandshake`,
//! `encryptForRelay`, `decryptForConn`, `decryptOlm`,
//! `reintroduceOverOlmWedge`, `processIdRelay`/`flushPendingIdRelay` (3309),
//! `processIdFrame` and `chooseOlm`. Written once here, sans-IO, for every
//! native app; the web stays on `p2p-manager.ts`.
//!
//! **The key.** Each build of a line carries a fresh ephemeral key
//! (`ffi_peer::PeerKey`); the offer and the answer carry its public half
//! (`ek`). The answerer derives the line's AES-256-GCM key when the offer
//! comes, the offerer when the answer is taken ([`IntroLine::keyed`]). The key
//! dies with the build ([`IntroLine::reset`]); the Olm line does not.
//!
//! **The introduction out** ([`IntroLine::intro`]): the identity payload
//! (`{deviceId, displayName, publicKeyJwk}`) with the capabilities, the own
//! signed bundle and the key packages (`formats::p2p_signal::id_payload`),
//! over exactly one way — the open data channel, else the room's blind relay
//! (`id_relay`) — as the card App part `idframe` `send` decides. Sealed by the
//! Olm line once it stands (`{t:"olm",type,body}` around `{_st:"id",_sp}`,
//! then with the name as `nameVisible` allows), else by the line key without
//! a name (3207).
//!
//! **What comes in** ([`IntroLine::relay_in`], [`IntroLine::channel_text`],
//! [`IntroLine::channel_binary`]): read by `formats::p2p_receive` — an Olm
//! frame opens in the profile's Olm book (`olm::OlmBook`) under the care rules
//! of `idframe` (`olmType` first-use grant, `olmTwin` and `olmMarks`,
//! `olmFailed` with `restart` and the repair gate, `olmRead`), an ECDH frame
//! only while the line allows it (`ecdh_ciphertext`; on an Olm line it says
//! the peer never moved and the introduction goes once more over ECDH,
//! `reintro`). An introduction is judged by `idframe` `take` against the
//! room's peer and its self-certifying key; its bundle, once checked
//! (`learnBundle`), moves the line to Olm (`bundleOlm`). One that came over
//! the relay before the key is held (at most four, `relayHold`).

pub mod olm;
pub mod send;
/// The wake series, one for every platform (3998f).
pub use crate::transport::delivery::wake_series as wake;

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::cards::app::id_frame;
use crate::crypto::{self, P256Secret};
use crate::formats::account;
use crate::formats::p2p::{self, SessionKey, ID_TYPE};
use crate::formats::p2p_receive::{self as rx, LineFrame, LineState};
use crate::formats::p2p_signal::{self, IdPayloadParts, RelayKind};
use crate::jsv::jv::{lossy, Jv};

use olm::{OlmBook, OlmFault};
use send::{Facts, Packet, SendBox, Sealer, Sent, Wire};

/// 4887c: after the first three, one „olm frame unreadable" line per 30 s.
pub const UNREADABLE_LOG_EVERY_MS: f64 = 30_000.0;

/// How an introduction leaves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntroOut {
    /// Through the room's relay (the frame goes to the pair room), else on
    /// the data channel (the frame goes on it as text).
    pub relay: bool,
    pub frame: String,
}

/// What the own introduction is made of, asked of the app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntroAsk {
    /// The identity payload (`{deviceId, displayName, publicKeyJwk}`, JSON text).
    pub identity: String,
    /// The own signed live bundle (JSON text), when there is one.
    pub bundle: Option<String>,
    /// 2943 (K MED 2): the peer may see the name (asked only when [`IntroLine::asks_name`]).
    pub name_visible: bool,
    /// 4703p: over the ECDH layer, as a first contact (the wedge).
    pub via_ecdh: bool,
    pub channel_open: bool,
    pub ws_open: bool,
}

/// What a read introduction claims and what it may change (`idframe` `take`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Introduced {
    pub device_id: String,
    /// The identity key as JSON text, proven to be the id's (when [`Self::learn_key`]).
    pub public_key_jwk: String,
    pub display_name: Option<String>,
    /// It may reach the contact store (with its name, or none when [`Self::no_name`]).
    pub contact: bool,
    pub no_name: bool,
    /// The key may be learned for the id.
    pub learn_key: bool,
    /// The name it withheld drops the cached one.
    pub drop_name: bool,
    /// Its capabilities (`readIdCaps` shape, JSON text) when they count.
    pub caps: Option<String>,
    /// Its bundle was checked and kept (`learnBundle`).
    pub bundle_kept: bool,
    /// Its MLS key packages (JSON list text) when they may be stored.
    pub key_packages: Option<String>,
}

/// What a frame brought.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Got {
    Intro(Introduced),
    /// Another opened frame: its app type (`None` = untagged chat) and text (6147k).
    Frame { app_type: Option<String>, text: String },
    /// A relayed introduction kept until the line key stands.
    Held,
    /// A relayed introduction past the four held.
    Dropped,
    /// 5464c: the second copy of an Olm frame this line opened already.
    Twin,
    /// Not taken, with the reason.
    Unread(String),
}

/// Which introduction goes again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Again {
    No,
    /// The line's own (Olm when it stands).
    Line,
    /// 4703p: over the ECDH layer, to a peer stuck outside Olm.
    Ecdh,
}

/// A frame taken, with what follows from it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Taken {
    pub got: Got,
    pub again: Again,
    /// 454br/4703s: the line converged on Olm or the peer started over —
    /// what is still unacknowledged goes again (6147j).
    pub flush: bool,
    /// A line for the connection trail.
    pub log: Option<String>,
}

impl Taken {
    fn got(got: Got) -> Taken {
        Taken { got, again: Again::No, flush: false, log: None }
    }
}

/// One link's line key, introduction and Olm state.
pub struct IntroLine {
    /// The pair room's peer (the id the room names), when known.
    peer: Option<String>,
    book: Option<Arc<Mutex<OlmBook>>>,
    key: Option<SessionKey>,
    held: VecDeque<String>,
    /// 3207: the line's own introduction still owes the name (it went without).
    name_owed: bool,
    /// The line is on Olm (`signalSession`); it outlives a build.
    olm: bool,
    /// 2943 (G MED 8): a checked (Olm) frame came on this channel.
    proven: bool,
    /// 5464c: the marks of the Olm frames opened.
    marks: VecDeque<String>,
    restart_at: Option<f64>,
    reintro_at: Option<f64>,
    unreadable: u32,
    unreadable_at: Option<f64>,
    /// The compact wire version the peer announced (`compactWire`); a teardown forgets it.
    peer_wire: f64,
    /// The peer announced the have-ask (`haveCapable`); a teardown forgets it.
    have_capable: bool,
    /// What goes out on this line (6147j).
    outbox: SendBox,
}

/// `peerForRoom`: a pair room is `<id>:<id>`; the peer is the id that is not
/// mine. Any other room names none.
pub fn peer_for_room(room: &str, me: Option<&str>) -> Option<String> {
    let me = me.filter(|m| !m.is_empty())?;
    let (a, b) = room.split_once(':')?;
    if b.contains(':') {
        return None;
    }
    let peer = if a == me { b } else if b == me { a } else { return None };
    (!peer.is_empty()).then(|| peer.to_string())
}

fn idframe(q: &str, a: Value) -> Value {
    id_frame::query(&json!({ "q": q, "a": a.to_string() })).unwrap_or(Value::Null)
}

fn yes(v: &Value, k: &str) -> bool {
    v.get(k) == Some(&Value::Bool(true))
}

/// `olmFrameKey`: type, length and the last 32 bytes (Olm's MAC among them).
fn frame_mark(message_type: u32, body: &[u8]) -> String {
    format!("{message_type}:{}:{}", body.len(), crypto::b64(&body[body.len().saturating_sub(32)..]))
}

fn jv_text(v: &Jv) -> String {
    match v {
        Jv::Str(s) => lossy(s),
        other => other.text(),
    }
}

impl IntroLine {
    /// The link of [room], this side being [me]; [book] the profile's Olm
    /// sessions (none: the line stays on the line key).
    pub fn new(room: &str, me: Option<&str>, book: Option<Arc<Mutex<OlmBook>>>) -> IntroLine {
        IntroLine {
            peer: peer_for_room(room, me),
            book,
            key: None,
            held: VecDeque::new(),
            name_owed: false,
            olm: false,
            proven: false,
            marks: VecDeque::new(),
            restart_at: None,
            reintro_at: None,
            unreadable: 0,
            unreadable_at: None,
            peer_wire: 0.0,
            have_capable: false,
            outbox: SendBox::new(room),
        }
    }

    fn with_book<T>(&self, f: impl FnOnce(&mut OlmBook) -> T) -> Option<T> {
        let book = self.book.as_ref()?;
        let mut b = book.lock().unwrap_or_else(|p| p.into_inner());
        Some(f(&mut b))
    }

    /// The peer's `ek` with this build's own key: the line key. The relayed
    /// introductions that waited for it are read now, in their order.
    pub fn keyed(&mut self, own: &P256Secret, peer_ek: &str, now: f64) -> crypto::Result<Vec<Taken>> {
        let peer = p2p::parse_ek_text(peer_ek)?;
        self.key = Some(SessionKey::derive(own, &peer));
        let held: Vec<String> = self.held.drain(..).collect();
        Ok(held.iter().map(|payload| self.relay_in(payload, now)).collect())
    }

    pub fn has_key(&self) -> bool {
        self.key.is_some()
    }

    pub fn name_owed(&self) -> bool {
        self.name_owed
    }

    /// The line is on Olm.
    pub fn on_olm(&self) -> bool {
        self.olm
    }

    /// The build is gone: its key, the channel's proof and what waited for
    /// the key go with it; the Olm line stays.
    pub fn reset(&mut self) {
        self.key = None;
        self.held.clear();
        self.proven = false;
        // 5984c: the capabilities a teardown forgets; the next introduction sets them anew.
        self.peer_wire = 0.0;
        self.have_capable = false;
    }

    /// One plain packet out (6147j, [`send`]): the row's checks, sealed, or held for the line.
    pub fn send(&mut self, p: Packet, facts: Facts, now: f64) -> Sent {
        let mut outbox = std::mem::take(&mut self.outbox);
        let out = outbox.send(self, p, facts, now);
        self.outbox = outbox;
        out
    }

    /// The line stands (anew): what was held goes now, in its order.
    pub fn flush(&mut self, facts: Facts, now: f64) -> Vec<(Packet, Sent)> {
        let mut outbox = std::mem::take(&mut self.outbox);
        let out = outbox.flush(self, facts, now);
        self.outbox = outbox;
        out
    }

    /// The peer's receipt (`msg_ack`) for these ids.
    pub fn acked(&mut self, ids: &[String]) -> usize {
        self.outbox.acked(ids)
    }

    /// The ids whose receipt is late: back into the box for the next line.
    pub fn late(&mut self, now: f64) -> Vec<String> {
        self.outbox.late(now)
    }

    /// When the next receipt is due, if one waits.
    pub fn next_late(&self) -> Option<f64> {
        self.outbox.next_late()
    }

    /// How many packets wait for the line.
    pub fn held_out(&self) -> usize {
        self.outbox.held()
    }

    /// The receiver refused this send for good (6147ez).
    pub fn refuse_send(&mut self, id: &str) {
        self.outbox.refuse(id)
    }

    /// A streamed send's receipt timer, once its chunks went (6147ez).
    pub fn arm_file(&mut self, p: Packet, delivery: bool, rest: bool, now: f64) -> Option<u64> {
        self.outbox.arm_file(p, delivery, rest, now)
    }

    /// A further piece of a streamed send, sealed under its row's tag (6147ez).
    pub fn seal_more(&mut self, way: &str, body: &str, now: f64) -> Option<send::Wire> {
        send::seal_more(self, way, body, now)
    }

    /// Whether the next introduction carries the name, so the app must say
    /// whether the peer may see it (`idframe` `send` `askName`).
    pub fn asks_name(&self, via_ecdh: bool) -> bool {
        self.olm && !via_ecdh
    }

    /// `idAgain` „name": the line's own introduction owes the name and the Olm line stands.
    pub fn name_due(&self) -> bool {
        idframe("idAgain", json!({ "why": "name", "nameOwed": self.name_owed, "session": self.olm })) == Value::Bool(true)
    }

    /// The own introduction, sealed, and its way; `None` when it cannot go
    /// (no way open, no key or session, no identity).
    pub fn intro(&mut self, ask: &IntroAsk, now: f64) -> Option<IntroOut> {
        let plan = idframe("send", json!({
            "channelOpen": ask.channel_open, "wsOpen": ask.ws_open, "hasKey": self.key.is_some(),
            "hasSession": self.olm, "hasPayload": !ask.identity.is_empty(),
            "via": if ask.via_ecdh { json!("ecdh") } else { Value::Null }, "own": false,
        }));
        if !yes(&plan, "go") {
            return None;
        }
        if let Some(Value::Bool(owed)) = plan.get("owed") {
            self.name_owed = *owed;
        }
        let parts = IdPayloadParts {
            signal_capable: self.book.is_some(),
            over_signal: yes(&plan, "overSignal"),
            own: false,
            name_visible: if yes(&plan, "askName") { ask.name_visible } else { true },
            bundle: ask.bundle.as_deref(),
            ..Default::default()
        };
        let payload = p2p_signal::id_payload(&ask.identity, &parts).ok()?;
        let sealed = if plan.get("seal").and_then(Value::as_str) == Some("line") && self.olm {
            // `encryptForRelay` on the Olm line: the app type inside, `{t:"olm",type,body}` outside.
            let inner = json!({ "_st": ID_TYPE, "_sp": payload }).to_string();
            let peer = self.peer.clone()?;
            let (t, body) = self.with_book(|b| b.encrypt(&peer, inner.as_bytes(), now))?.ok()?;
            json!({ "t": "olm", "type": t, "body": crypto::b64(&body) }).to_string()
        } else {
            p2p::seal_frame(self.key.as_ref()?, Some(ID_TYPE), &payload).ok()?
        };
        let relay = plan.get("path").and_then(Value::as_str) != Some("channel");
        Some(IntroOut { relay, frame: if relay { p2p_signal::relay_frame(RelayKind::Id, &sealed) } else { sealed } })
    }

    /// The payload of an `id_relay` the room passed on (`processIdRelay`).
    pub fn relay_in(&mut self, payload: &str, now: f64) -> Taken {
        if self.key.is_none() && !self.olm {
            let plan = idframe("relayHold", json!({ "hasKey": false, "hasSession": false, "held": self.held.len() }));
            if plan.as_str() == Some("hold") {
                self.held.push_back(payload.to_string());
                return Taken::got(Got::Held);
            }
            return Taken::got(Got::Dropped);
        }
        match rx::read_text(payload) {
            Ok(frame) => self.take(frame, true, now),
            Err(e) => Taken::got(Got::Unread(e)),
        }
    }

    /// A text frame the data channel carried.
    pub fn channel_text(&mut self, text: &str, now: f64) -> Taken {
        match rx::read_text(text) {
            Ok(frame) => self.take(frame, false, now),
            Err(e) => Taken::got(Got::Unread(e)),
        }
    }

    /// A binary frame the data channel carried (the compact Olm frame).
    pub fn channel_binary(&mut self, bytes: &[u8], now: f64) -> Taken {
        match rx::read_binary(bytes) {
            Ok(frame) => self.take(frame, false, now),
            Err(e) => Taken::got(Got::Unread(e)),
        }
    }

    /// `decryptForConn` and what follows: the opened frame's branch.
    fn take(&mut self, frame: LineFrame, relayed: bool, now: f64) -> Taken {
        let mut out = Taken::got(Got::Unread(String::new()));
        let opened = match frame {
            LineFrame::Olm { olm_type, body, packed } => match self.open_olm(olm_type, &body, now, &mut out) {
                Some(plain) if packed => match rx::opened_packed(&plain) {
                    Ok(o) => o,
                    Err(e) => return Taken { got: Got::Unread(e), ..out },
                },
                Some(plain) => rx::opened_olm_text(&plain),
                None => return out,
            },
            LineFrame::Ecdh { outer } => {
                // 4703p: the peer writes ECDH to a line this side sends Olm on.
                let reintro = idframe("reintro", json!({ "olmLine": self.olm, "hasKey": self.key.is_some(), "at": self.reintro_at, "now": now }));
                if reintro == Value::Bool(true) {
                    self.reintro_at = Some(now);
                    out.again = Again::Ecdh;
                    out.log = Some("peer still on ECDH — introduction sent over ECDH".into());
                }
                let line = LineState { signal_proven: self.proven, session_key: self.key.is_some(), signal_session: self.olm };
                let ct = match rx::ecdh_ciphertext(line, &outer) {
                    Ok(ct) => ct,
                    Err(e) => return Taken { got: Got::Unread(e.into()), ..out },
                };
                let text = match p2p::decrypt_text(self.key.as_ref().expect("ecdh_ciphertext checked the key"), &ct) {
                    Ok(t) => t,
                    Err(e) => return Taken { got: Got::Unread(e.to_string()), ..out },
                };
                rx::Opened { text: Some(Jv::s(&text)), inner: outer }
            }
        };
        let t = opened.inner.get("t").and_then(|t| match t {
            Jv::Str(s) => Some(lossy(s)),
            _ => None,
        });
        let text = opened.text.as_ref().map(jv_text).unwrap_or_default();
        if relayed {
            // `relayInner`: the relay carries only the introduction.
            if t.as_deref() != Some(ID_TYPE) {
                return Taken { got: Got::Unread("relay carries no introduction".into()), ..out };
            }
        }
        if t.as_deref() == Some(ID_TYPE) {
            match self.read(&text, now, &mut out) {
                Some(i) => out.got = Got::Intro(i),
                None => out.got = Got::Unread("introduction unreadable".into()),
            }
            return out;
        }
        out.got = Got::Frame { app_type: t, text };
        out
    }

    /// `decryptOlm`: one Olm message of the pair-room peer, under the care rules.
    fn open_olm(&mut self, message_type: u32, body: &[u8], now: f64, out: &mut Taken) -> Option<Vec<u8>> {
        let Some(peer) = self.peer.clone() else {
            out.got = Got::Unread("olm frame outside a pair room".into());
            return None;
        };
        if self.book.is_none() {
            out.got = Got::Unread("olm frame before the store".into());
            return None;
        }
        let mark = frame_mark(message_type, body);
        let seen = self.marks.contains(&mark);
        if idframe("olmTwin", json!({ "seen": seen, "failed": Value::Null })) == Value::Bool(true) {
            out.got = Got::Twin;
            return None;
        }
        let pre_key = yes(&idframe("olmType", json!({ "type": message_type })), "preKey");
        if pre_key {
            self.with_book(|b| b.grant_first_use(&peer, now));
        }
        let opened = self.with_book(|b| b.decrypt(&peer, message_type, body, now)).expect("book checked above");
        let opened = match opened {
            Ok(o) => o,
            Err(e) => {
                let why = match &e {
                    OlmFault::Stale(_) => "stale",
                    OlmFault::NoSession => "noSession",
                    OlmFault::Untrusted => "untrusted",
                    OlmFault::Other(_) => "other",
                };
                if idframe("olmTwin", json!({ "seen": self.marks.contains(&mark), "failed": why })) == Value::Bool(true) {
                    out.got = Got::Twin;
                    return None;
                }
                out.got = Got::Unread(e.to_string());
                let failed = idframe("olmFailed", json!({ "type": message_type, "error": why }));
                if yes(&failed, "reintroduce") {
                    out.again = Again::Line;
                    out.log = Some("olm stale fallback key — introduction sent again".into());
                }
                if yes(&failed, "repair") && idframe("restart", json!({ "at": self.restart_at, "now": now })) == Value::Bool(true) {
                    self.restart_at = Some(now);
                    if !self.with_book(|b| b.repair_fresh(&peer, now)).unwrap_or(false) {
                        out.log = Some("peer sends on its older Olm session — its new one stands, kept".into());
                    } else {
                        // 4703v: a fresh session first; the introduction goes on it.
                        let fresh = self.with_book(|b| b.start_fresh(&peer, now)).and_then(Result::ok).unwrap_or(false);
                        let onolm = self.choose_olm(&peer, now);
                        out.again = Again::Line;
                        out.log = Some(match (onolm, fresh) {
                            (true, true) => "peer sends on an Olm session we lack — fresh session opened, introduction sent on it",
                            (true, false) => "peer sends on an Olm session we lack — introduction sent on ours",
                            _ => "peer sends Olm, we lack its keys — introduction sent again",
                        }.into());
                    }
                }
                if yes(&failed, "log") {
                    self.unreadable += 1;
                    let due = self.unreadable <= 3 || self.unreadable_at.is_none_or(|at| now - at >= UNREADABLE_LOG_EVERY_MS);
                    if due && out.log.is_none() {
                        self.unreadable_at = Some(now);
                        let st = self.with_book(|b| b.peer_state(&peer, now)).and_then(Result::ok).unwrap_or((0, false, false));
                        let line = if self.olm { "olm" } else if self.key.is_some() { "ecdh" } else { "none" };
                        out.log = Some(format!(
                            "olm frame unreadable why={} type={message_type} line={line} sessions={} bundle={} bound={} ×{}",
                            if why == "noSession" { "no-session" } else { "untrusted" },
                            st.0,
                            if st.1 { "olm" } else { "none" },
                            if st.2 { "yes" } else { "no" },
                            self.unreadable,
                        ));
                    }
                }
                return None;
            }
        };
        self.marks.push_back(mark);
        let drop = idframe("olmMarks", json!({ "kept": self.marks.len() })).as_u64().unwrap_or(0) as usize;
        for _ in 0..drop.min(self.marks.len()) {
            self.marks.pop_front();
        }
        self.proven = true;
        if pre_key {
            self.with_book(|b| b.note_peer_opened(&peer, now));
        }
        let converged = !self.olm;
        self.olm = true;
        if yes(&idframe("olmRead", json!({ "converged": converged, "restarted": opened.restarted })), "flush") {
            out.flush = true;
            if opened.restarted {
                out.log = Some("peer started a new Olm session — unacknowledged resent".into());
            }
        }
        Some(opened.plaintext)
    }

    /// `chooseOlm`: the line moves to Olm when Olm can be talked with the peer.
    fn choose_olm(&mut self, peer: &str, now: f64) -> bool {
        if self.olm {
            return true;
        }
        if self.with_book(|b| b.usable(peer, now)).and_then(Result::ok).unwrap_or(false) {
            self.olm = true;
        }
        self.olm
    }

    /// `processIdFrame`: what the introduction claims, judged; its bundle kept
    /// and, checked, the line moved to Olm (the introduction then goes again on it).
    fn read(&mut self, text: &str, now: f64, out: &mut Taken) -> Option<Introduced> {
        let info: Value = serde_json::from_str(text).ok()?;
        let caps_text = p2p_signal::read_id_caps(text).ok()?;
        let caps: Value = serde_json::from_str(&caps_text).ok()?;
        let device_id = info.get("deviceId").and_then(Value::as_str).unwrap_or("").to_string();
        let jwk = info.get("publicKeyJwk").filter(|k| k.is_object());
        let name = info.get("displayName").and_then(Value::as_str).filter(|n| !n.is_empty());
        let bundle = info.get("signalBundle").filter(|b| !b.is_null());
        let packages = caps.get("keyPackages").and_then(Value::as_array).map_or(0, Vec::len);
        // 454ax: the id is the key's fingerprint.
        let self_cert = jwk.and_then(account::public_from_jwk).is_some_and(|k| account::key_self_certifies(&device_id, &k));
        let take = idframe("take", json!({
            "deviceId": if device_id.is_empty() { Value::Null } else { json!(device_id) },
            "hasKey": jwk.is_some(), "hasName": name.is_some(),
            "nameWithheld": caps.get("nameWithheld") == Some(&Value::Bool(true)),
            "peer": self.peer, "hasBundle": bundle.is_some(),
            "hasStore": self.book.is_some(), "keyPackages": packages, "f": { "selfCert": self_cert },
        }));
        if yes(&take, "caps") {
            self.peer_wire = caps.get("compactWire").and_then(Value::as_f64).unwrap_or(0.0);
            self.have_capable = caps.get("haveCapable") == Some(&Value::Bool(true));
        }
        let jwk_text = jwk.map(Value::to_string).unwrap_or_default();
        let mut bundle_kept = false;
        if yes(&take, "bundle") {
            let b = bundle.map(Value::to_string).unwrap_or_default();
            bundle_kept = self.with_book(|book| book.learn_bundle(&device_id, &jwk_text, &b)).and_then(Result::ok).unwrap_or(false);
            // 3534e/4931aj: a checked bundle with Olm keys moves the line to Olm.
            if yes(&idframe("bundleOlm", json!({ "verifiedOlm": bundle_kept, "onOlm": self.olm })), "choose") && self.choose_olm(&device_id, now) {
                out.again = Again::Line;
                out.flush = true;
                out.log = Some("line on Olm (peer's live bundle)".into());
            }
        }
        Some(Introduced {
            device_id,
            public_key_jwk: jwk_text,
            display_name: name.map(str::to_string),
            contact: yes(&take, "contact"),
            no_name: yes(&take, "noName"),
            learn_key: yes(&take, "learnKey"),
            drop_name: yes(&take, "dropName"),
            caps: yes(&take, "caps").then_some(caps_text.clone()),
            bundle_kept,
            key_packages: yes(&take, "keyPackages").then(|| caps.get("keyPackages").map(Value::to_string)).flatten(),
        })
    }
}

impl Sealer for IntroLine {
    fn keyed(&self) -> bool {
        self.key.is_some()
    }

    fn proven(&self) -> bool {
        self.olm
    }

    fn have_capable(&self) -> bool {
        self.have_capable
    }

    /// `encryptForConn`: the compact Olm frame towards a peer that announced
    /// it (when the packed text proves itself), else `encryptForRelay`'s text.
    fn seal(&mut self, app_type: Option<&str>, text: &str, now: f64) -> Option<Wire> {
        if self.olm {
            let peer = self.peer.clone()?;
            if self.peer_wire >= crate::wire::COMPACT_WIRE_VERSION as f64 {
                let units: Vec<u16> = text.encode_utf16().collect();
                let ty: Vec<u16> = app_type.unwrap_or("").encode_utf16().collect();
                if let Some(packed) = crate::wire::pack_plaintext_checked(&units, &ty) {
                    let (t, body) = self.with_book(|b| b.encrypt(&peer, &packed, now))?.ok()?;
                    return Some(Wire::Binary(crate::wire::encode_frame(crate::wire::olm_frame_type(t).ok()?, &body)));
                }
            }
            let inner = match app_type {
                Some(t) => json!({ "_st": t, "_sp": text }).to_string(),
                None => text.to_string(),
            };
            let (t, body) = self.with_book(|b| b.encrypt(&peer, inner.as_bytes(), now))?.ok()?;
            return Some(Wire::Text(json!({ "t": "olm", "type": t, "body": crypto::b64(&body) }).to_string()));
        }
        p2p::seal_frame(self.key.as_ref()?, app_type, text).ok().map(Wire::Text)
    }
}
