//! The line key and the introduction of one native peer link (card 0 App
//! Module.md 0.135, „Line key and introduction"; cover 6147, part 6147h) —
//! the part of the web's `p2p-manager.ts` that sits between the WebRTC build
//! and Olm: `deriveSessionKey` on the offer or the accepted answer,
//! `sendIdHandshake`, `processIdRelay`/`flushPendingIdRelay` (3309) and
//! `processIdFrame`. Written once here, sans-IO, for every native app; the
//! web stays on `p2p-manager.ts`.
//!
//! **The key.** Each build of a line carries a fresh ephemeral key
//! (`ffi_peer::PeerKey`); the offer and the answer carry its public half
//! (`ek`). The answerer derives the line's AES-256-GCM key when the offer
//! comes, the offerer when the answer is taken ([`IntroLine::keyed`]). The key
//! dies with the build ([`IntroLine::reset`]).
//!
//! **The introduction out** ([`IntroLine::intro`]): the identity payload
//! (`{deviceId, displayName, publicKeyJwk}`) with the capabilities and the
//! key packages (`formats::p2p_signal::id_payload`), over exactly one way —
//! the open data channel, else the room's blind relay (`id_relay`) — as the
//! card App part `idframe` `send` decides. Before Olm (6147i) it goes sealed
//! by the line key and therefore without a name (3207).
//!
//! **The introduction in** ([`IntroLine::relay_in`], [`IntroLine::channel_in`]):
//! opened with the line key; one that came over the relay before the key is
//! held (at most four, `idframe` `relayHold`) and read once the key stands.
//! What it may change is `idframe` `take`, with the self-certification of
//! its key (the id is the key's fingerprint, 454ax) and the room's own peer
//! (2943 C MED 11) as the facts — the peer proven against the contact.

pub mod olm;

use std::collections::VecDeque;

use serde_json::{json, Value};

use crate::cards::app::id_frame;
use crate::crypto::{self, P256Secret};
use crate::formats::account;
use crate::formats::p2p::{self, SessionKey, ID_TYPE};
use crate::formats::p2p_signal::{self, IdPayloadParts, RelayKind};

/// How an introduction leaves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntroOut {
    /// Through the room's relay (the frame goes to the pair room), else on
    /// the data channel (the frame goes on it as text).
    pub relay: bool,
    pub frame: String,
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
    /// Its signed live bundle (JSON text) when it may be checked (Olm, 6147i).
    pub bundle: Option<String>,
    /// Its MLS key packages (JSON list text) when they may be stored.
    pub key_packages: Option<String>,
}

/// A relayed introduction, taken.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelayIn {
    /// Kept until the line key stands.
    Held,
    /// Four wait already; this one goes.
    Dropped,
    Read(Introduced),
    Unread(String),
}

/// A text frame from the data channel, taken.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChannelIn {
    Read(Introduced),
    /// Another frame of the ECDH layer, opened: its app type and text (6147k).
    Frame { app_type: Option<String>, text: String },
    /// Not readable here (no key, an Olm frame before 6147i, a broken seal).
    Unread(String),
}

/// One build's line key and introduction state.
pub struct IntroLine {
    /// The pair room's peer (the id the room names), when known.
    peer: Option<String>,
    key: Option<SessionKey>,
    held: VecDeque<String>,
    /// 3207: the line's own introduction still owes the name (it went without).
    name_owed: bool,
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

impl IntroLine {
    /// The link of [room], this side being [me].
    pub fn new(room: &str, me: Option<&str>) -> IntroLine {
        IntroLine { peer: peer_for_room(room, me), key: None, held: VecDeque::new(), name_owed: false }
    }

    /// The peer's `ek` with this build's own key: the line key. The relayed
    /// introductions that waited for it are read now, in their order.
    pub fn keyed(&mut self, own: &P256Secret, peer_ek: &str) -> crypto::Result<Vec<Introduced>> {
        let peer = p2p::parse_ek_text(peer_ek)?;
        self.key = Some(SessionKey::derive(own, &peer));
        let held: Vec<String> = self.held.drain(..).collect();
        Ok(held.iter().filter_map(|payload| match self.relay_in(payload) {
            RelayIn::Read(i) => Some(i),
            _ => None,
        }).collect())
    }

    pub fn has_key(&self) -> bool {
        self.key.is_some()
    }

    pub fn name_owed(&self) -> bool {
        self.name_owed
    }

    /// The build is gone: its key and what waited for it go with it.
    pub fn reset(&mut self) {
        self.key = None;
        self.held.clear();
        self.name_owed = false;
    }

    /// The own introduction, sealed, and its way; `None` when it cannot go
    /// (no way open, no key, no identity). `identity` is the identity
    /// payload (`{deviceId, displayName, publicKeyJwk}` as JSON text).
    pub fn intro(&mut self, identity: &str, channel_open: bool, ws_open: bool) -> Option<IntroOut> {
        let plan = idframe("send", json!({
            "channelOpen": channel_open, "wsOpen": ws_open, "hasKey": self.key.is_some(),
            // Olm comes with 6147i: no proven session yet.
            "hasSession": false, "hasPayload": !identity.is_empty(), "via": Value::Null, "own": false,
        }));
        if plan.get("go") != Some(&Value::Bool(true)) {
            return None;
        }
        if let Some(Value::Bool(owed)) = plan.get("owed") {
            self.name_owed = *owed;
        }
        let over_signal = plan.get("overSignal") == Some(&Value::Bool(true));
        let parts = IdPayloadParts { signal_capable: false, over_signal, own: false, name_visible: true, ..Default::default() };
        let payload = p2p_signal::id_payload(identity, &parts).ok()?;
        let sealed = p2p::seal_frame(self.key.as_ref()?, Some(ID_TYPE), &payload).ok()?;
        let relay = plan.get("path").and_then(Value::as_str) != Some("channel");
        Some(IntroOut { relay, frame: if relay { p2p_signal::relay_frame(RelayKind::Id, &sealed) } else { sealed } })
    }

    /// The payload of an `id_relay` the room passed on (`processIdRelay`).
    pub fn relay_in(&mut self, payload: &str) -> RelayIn {
        let Some(key) = self.key.as_ref() else {
            let plan = idframe("relayHold", json!({ "hasKey": false, "hasSession": false, "held": self.held.len() }));
            return if plan.as_str() == Some("hold") {
                self.held.push_back(payload.to_string());
                RelayIn::Held
            } else {
                RelayIn::Dropped
            };
        };
        match p2p::open_frame(key, payload) {
            Ok(o) if o.app_type.as_deref() == Some(ID_TYPE) => match self.read(&o.text) {
                Some(i) => RelayIn::Read(i),
                None => RelayIn::Unread("introduction unreadable".into()),
            },
            Ok(_) => RelayIn::Unread("relay carries no introduction".into()),
            Err(e) => RelayIn::Unread(e.to_string()),
        }
    }

    /// A text frame from the data channel.
    pub fn channel_in(&self, text: &str) -> ChannelIn {
        let Some(key) = self.key.as_ref() else { return ChannelIn::Unread("no line key".into()) };
        match p2p::open_frame(key, text) {
            Ok(o) if o.app_type.as_deref() == Some(ID_TYPE) => match self.read(&o.text) {
                Some(i) => ChannelIn::Read(i),
                None => ChannelIn::Unread("introduction unreadable".into()),
            },
            Ok(o) => ChannelIn::Frame { app_type: o.app_type, text: o.text },
            Err(e) => ChannelIn::Unread(e.to_string()),
        }
    }

    /// `processIdFrame`: what the introduction claims, judged.
    fn read(&self, text: &str) -> Option<Introduced> {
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
            // Olm's store comes with 6147i.
            "hasStore": false, "keyPackages": packages, "f": { "selfCert": self_cert },
        }));
        let yes = |k: &str| take.get(k) == Some(&Value::Bool(true));
        Some(Introduced {
            device_id,
            public_key_jwk: jwk.map(Value::to_string).unwrap_or_default(),
            display_name: name.map(str::to_string),
            contact: yes("contact"),
            no_name: yes("noName"),
            learn_key: yes("learnKey"),
            drop_name: yes("dropName"),
            caps: yes("caps").then_some(caps_text.clone()),
            bundle: if yes("bundle") { bundle.map(Value::to_string) } else { None },
            key_packages: yes("keyPackages").then(|| caps.get("keyPackages").map(Value::to_string)).flatten(),
        })
    }
}
