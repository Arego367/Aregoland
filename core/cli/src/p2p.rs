//! The 1:1 line to a web device (3640j), the way `p2p-manager.ts` builds it:
//!
//! * the pair room `<idA>:<idB>` (sorted) on the signaling line, joined with
//!   the line-bound proof; whoever is in the room first offers when the other
//!   joins;
//! * WebRTC with the server's STUN/TURN (`/turn-credentials`), one ordered
//!   data channel `chat`; `offer`/`answer` carry an ephemeral ECDH P-256 key
//!   (`ek`) whose shared secret is the AES-256-GCM key of the first frames
//!   (`p2p-crypto.ts`), `ice` the candidates;
//! * the introduction `{t:'id', ct}` sealed with that key — device id, key,
//!   capabilities and the signed bundle with its Olm part; the peer's is
//!   checked (`bundle::verify_peer`);
//! * from then on the Olm line: binary frames `[1][0x10|0x11][body]` around
//!   the packed plaintext (`aregoland_core::wire`), Olm sessions from
//!   `aregoland_core::olm`; a chat message `{_t:'msg',id,text,at}` (no app
//!   type), its receipt `msg_ack` with `["<id>"]`.

use crate::bundle::{own_bundle, verify_peer};
use crate::crypto::{b64, is_self_certifying, random_bytes, unb64, P256};
use crate::state::{now_ms, State};
use crate::ws::Line;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use aregoland_core::olm::{Account, Session};
use aregoland_core::wire;
use bytes::Bytes;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use webrtc::api::APIBuilder;
use webrtc::data_channel::data_channel_init::RTCDataChannelInit;
use webrtc::data_channel::data_channel_message::DataChannelMessage;
use webrtc::data_channel::RTCDataChannel;
use webrtc::ice_transport::ice_candidate::RTCIceCandidateInit;
use webrtc::ice_transport::ice_server::RTCIceServer;
use webrtc::peer_connection::configuration::RTCConfiguration;
use webrtc::peer_connection::sdp::session_description::RTCSessionDescription;
use webrtc::peer_connection::RTCPeerConnection;

pub type Result<T> = std::result::Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn room_of(a: &str, b: &str) -> String {
    let mut v = [a, b];
    v.sort();
    v.join(":")
}

/// What happens on the line, for the caller's log and checks.
#[derive(Debug, Clone)]
#[allow(dead_code)] // read through the Debug log line
pub enum Event {
    Open,
    PeerIntroduced { olm: bool },
    Chat { id: String, text: String },
    Ack(Vec<String>),
    /// The MLS KeyPackages the peer offered in its introduction (379e), base64.
    KeyPackages(Vec<String>),
    /// An `mls_welcome` from the peer (380a): the Welcome's inner, unchecked.
    MlsWelcome(Value),
    Other { app_type: String },
    Note(String),
}

enum Rtc {
    Candidate(Value),
    Channel(Arc<RTCDataChannel>),
    Open,
    Message(DataChannelMessage),
    State(String),
}

pub struct PairLine {
    pub peer: String,
    room: String,
    pc: Option<Arc<RTCPeerConnection>>,
    channel: Option<Arc<RTCDataChannel>>,
    open: bool,
    eph: Option<P256>,
    ecdh: Option<Aes256Gcm>,
    peer_bundle: Option<Value>,
    pending_ice: Vec<Value>,
    tx: mpsc::UnboundedSender<Rtc>,
    rx: mpsc::UnboundedReceiver<Rtc>,
    ice: Vec<RTCIceServer>,
    /// The KeyPackages this side offers in its introduction (`mlsKeyPackages`), base64.
    pub key_packages: Vec<String>,
}

async fn ice_servers(token: &str) -> Vec<RTCIceServer> {
    let url = format!("{}/turn-credentials", crate::contact::http_base());
    let Ok(r) = reqwest::Client::new().get(&url).header("x-session-token", token).send().await else { return vec![] };
    let Ok(c) = r.json::<Value>().await else { return vec![] };
    let mut out = vec![];
    let strs = |v: &Value| v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect::<Vec<_>>()).unwrap_or_default();
    let stun = strs(&c["stunUrls"]);
    if !stun.is_empty() {
        out.push(RTCIceServer { urls: stun, ..Default::default() });
    }
    let turn = strs(&c["urls"]);
    if let (false, Some(u), Some(p)) = (turn.is_empty(), c["username"].as_str(), c["credential"].as_str()) {
        out.push(RTCIceServer { urls: turn, username: u.into(), credential: p.into(), ..Default::default() });
    }
    out
}

impl PairLine {
    pub async fn open(s: &State, line: &mut Line, peer: &str) -> Result<PairLine> {
        let room = room_of(&s.device_id(), peer);
        let token = line.session_token().ok_or("no session token")?.to_string();
        let ice = ice_servers(&token).await;
        line.join(s, &room).await?;
        let (tx, rx) = mpsc::unbounded_channel();
        let peer_bundle = s.contacts.get(peer).and_then(|c| c.bundle.clone());
        Ok(PairLine { peer: peer.into(), room, pc: None, channel: None, open: false, eph: None, ecdh: None, peer_bundle, pending_ice: vec![], tx, rx, ice, key_packages: vec![] })
    }

    async fn new_pc(&mut self) -> Result<Arc<RTCPeerConnection>> {
        if let Some(old) = self.pc.take() {
            old.close().await.ok();
        }
        self.channel = None;
        self.open = false;
        // The CLI is always the DTLS client (measured 23.10.2026): as DTLS server,
        // webrtc-rs 0.12 refuses Chromium's ClientHello with a fatal
        // IllegalParameter alert, while as client it completes with Chromium
        // (Windows app). The Linux app's WebKitGTK (GStreamer) never answers the
        // client's ClientHello — an open interop gap of this test tool, card 0.133.
        let api = APIBuilder::new().build();
        let pc = Arc::new(api.new_peer_connection(RTCConfiguration { ice_servers: self.ice.clone(), ..Default::default() }).await.map_err(err)?);
        let tx = self.tx.clone();
        pc.on_ice_candidate(Box::new(move |c| {
            let tx = tx.clone();
            Box::pin(async move {
                if let Some(c) = c {
                    let _ = tx.send(Rtc::State(format!("own candidate {} {}", c.typ, c.protocol)));
                    if let Ok(j) = c.to_json() {
                        let v = json!({ "candidate": j.candidate, "sdpMid": j.sdp_mid, "sdpMLineIndex": j.sdp_mline_index, "usernameFragment": j.username_fragment });
                        let _ = tx.send(Rtc::Candidate(v));
                    }
                }
            })
        }));
        let tx = self.tx.clone();
        pc.on_data_channel(Box::new(move |dc| {
            let tx = tx.clone();
            Box::pin(async move {
                let _ = tx.send(Rtc::Channel(dc));
            })
        }));
        let tx = self.tx.clone();
        let tx2 = self.tx.clone();
        pc.on_ice_connection_state_change(Box::new(move |st| {
            let _ = tx2.send(Rtc::State(format!("ice {st}")));
            Box::pin(async {})
        }));
        pc.on_peer_connection_state_change(Box::new(move |st| {
            let _ = tx.send(Rtc::State(format!("pc {st}")));
            Box::pin(async {})
        }));
        self.pc = Some(pc.clone());
        Ok(pc)
    }

    fn bind(&mut self, dc: Arc<RTCDataChannel>) {
        let _ = self.tx.send(Rtc::State(format!("channel {} bound, {}", dc.label(), dc.ready_state())));
        if dc.ready_state() == webrtc::data_channel::data_channel_state::RTCDataChannelState::Open {
            let _ = self.tx.send(Rtc::Open);
        }
        let tx = self.tx.clone();
        dc.on_open(Box::new(move || {
            let _ = tx.send(Rtc::Open);
            Box::pin(async {})
        }));
        let tx = self.tx.clone();
        dc.on_message(Box::new(move |m| {
            let _ = tx.send(Rtc::Message(m));
            Box::pin(async {})
        }));
        self.channel = Some(dc);
    }

    fn ek(&mut self) -> Value {
        let eph = P256::generate();
        let mut jwk = eph.jwk();
        jwk["ext"] = json!(true);
        jwk["key_ops"] = json!([]);
        self.eph = Some(eph);
        jwk
    }

    fn take_ecdh(&mut self, peer_ek: &Value) -> Result<()> {
        let eph = self.eph.as_ref().ok_or("no ephemeral key")?;
        let shared = eph.ecdh_raw(peer_ek)?;
        self.ecdh = Some(Aes256Gcm::new(&shared.into()));
        Ok(())
    }

    /// Offers as the side that was in the room first.
    pub async fn offer(&mut self, line: &mut Line) -> Result<()> {
        let pc = self.new_pc().await?;
        let dc = pc.create_data_channel("chat", Some(RTCDataChannelInit { ordered: Some(true), ..Default::default() })).await.map_err(err)?;
        self.bind(dc);
        let offer = pc.create_offer(None).await.map_err(err)?;
        pc.set_local_description(offer.clone()).await.map_err(err)?;
        let ek = self.ek();
        // The peer gets the offer with `a=setup:active` (the CLI as DTLS client,
        // see `new_pc`); its answer is then `passive`, and webrtc-rs reads its own
        // role from that answer.
        let sdp = offer.sdp.replace("a=setup:actpass", "a=setup:active");
        line.send(&json!({ "type": "offer", "sdp": sdp, "ek": ek, "signalCapable": true, "room": self.room })).await
    }

    /// A frame of the pair room from the signaling line.
    pub async fn on_signal(&mut self, s: &mut State, line: &mut Line, msg: &Value, events: &mut Vec<Event>) -> Result<()> {
        if msg["room"].as_str() != Some(self.room.as_str()) {
            return Ok(());
        }
        match msg["type"].as_str().unwrap_or("") {
            "joined" => {
                let peers = msg["peers"].as_u64().unwrap_or(1);
                events.push(Event::Note(format!("joined, {peers} in the room")));
            }
            "peer_joined" => {
                events.push(Event::Note("peer joined — offering".into()));
                self.offer(line).await?;
            }
            "offer" => {
                let pc = self.new_pc().await?;
                let ek = self.ek();
                self.take_ecdh(&msg["ek"])?;
                pc.set_remote_description(RTCSessionDescription::offer(msg["sdp"].as_str().unwrap_or("").into()).map_err(err)?).await.map_err(err)?;
                for c in std::mem::take(&mut self.pending_ice) {
                    self.add_ice(&c).await;
                }
                let answer = pc.create_answer(None).await.map_err(err)?;
                pc.set_local_description(answer.clone()).await.map_err(err)?;
                line.send(&json!({ "type": "answer", "sdp": answer.sdp, "ek": ek, "signalCapable": true, "room": self.room })).await?;
                events.push(Event::Note("answered an offer".into()));
            }
            "answer" => {
                if let Some(pc) = self.pc.clone() {
                    self.take_ecdh(&msg["ek"])?;
                    pc.set_remote_description(RTCSessionDescription::answer(msg["sdp"].as_str().unwrap_or("").into()).map_err(err)?).await.map_err(err)?;
                    for c in std::mem::take(&mut self.pending_ice) {
                        self.add_ice(&c).await;
                    }
                }
            }
            "ice" => {
                let c = msg["candidate"].clone();
                let ready = match &self.pc {
                    Some(pc) => pc.remote_description().await.is_some(),
                    None => false,
                };
                if ready {
                    self.add_ice(&c).await;
                } else {
                    self.pending_ice.push(c);
                }
            }
            "id_relay" => {
                let payload = msg["payload"].as_str().unwrap_or("").to_string();
                self.receive_text(s, &payload, events).await?;
            }
            _ => {}
        }
        Ok(())
    }

    async fn add_ice(&self, c: &Value) {
        let _ = self.tx.send(Rtc::State(format!("peer candidate {}", c["candidate"].as_str().unwrap_or("").split(' ').nth(7).unwrap_or("?"))));
        if let Some(pc) = &self.pc {
            let init = RTCIceCandidateInit {
                candidate: c["candidate"].as_str().unwrap_or("").into(),
                sdp_mid: c["sdpMid"].as_str().map(String::from),
                sdp_mline_index: c["sdpMLineIndex"].as_u64().map(|x| x as u16),
                username_fragment: c["usernameFragment"].as_str().map(String::from),
            };
            let _ = pc.add_ice_candidate(init).await;
        }
    }

    /// Waits for the next WebRTC event (or `None` after `limit`).
    pub async fn next_rtc(&mut self, s: &mut State, line: &mut Line, limit: Duration, events: &mut Vec<Event>) -> Result<bool> {
        let Ok(Some(ev)) = tokio::time::timeout(limit, self.rx.recv()).await else { return Ok(false) };
        match ev {
            Rtc::Candidate(c) => line.send(&json!({ "type": "ice", "candidate": c, "room": self.room })).await?,
            Rtc::Channel(dc) => self.bind(dc),
            Rtc::State(st) => events.push(Event::Note(format!("rtc: {st}"))),
            Rtc::Open => {
                self.open = true;
                events.push(Event::Open);
                self.send_id(s).await?;
            }
            Rtc::Message(m) => {
                if m.is_string {
                    let t = String::from_utf8_lossy(&m.data).into_owned();
                    self.receive_text(s, &t, events).await?;
                } else {
                    self.receive_frame(s, &m.data, events).await?;
                }
            }
        }
        Ok(true)
    }

    fn ecdh_seal(&self, app_type: Option<&str>, text: &str) -> Result<String> {
        let key = self.ecdh.as_ref().ok_or("no ECDH key yet")?;
        let iv = random_bytes(12);
        let ct = key.encrypt(Nonce::from_slice(&iv), text.as_bytes()).map_err(|_| "seal")?;
        let blob = b64(&[iv.as_slice(), &ct].concat());
        Ok(match app_type {
            Some(t) => json!({ "t": t, "ct": blob }).to_string(),
            None => json!({ "ct": blob }).to_string(),
        })
    }

    /// The introduction over the ECDH layer (no name — 3207: the name travels
    /// only sealed by the session; the CLI has nothing to hide, but keeps the rule).
    async fn send_id(&mut self, s: &State) -> Result<()> {
        let payload = json!({
            "deviceId": s.device_id(),
            "publicKeyJwk": s.device_key().jwk(),
            "signalCapable": true,
            "deliveryCapable": true,
            "compactWire": wire::COMPACT_WIRE_VERSION,
            "spreadAckCapable": true,
            "signalBundle": own_bundle(s),
        });
        let mut payload = payload;
        if !self.key_packages.is_empty() {
            payload["mlsKeyPackages"] = json!(self.key_packages);
        }
        let sealed = self.ecdh_seal(Some("id"), &payload.to_string())?;
        self.channel.as_ref().ok_or("no channel")?.send_text(sealed).await.map_err(err)?;
        Ok(())
    }

    async fn receive_text(&mut self, s: &mut State, raw: &str, events: &mut Vec<Event>) -> Result<()> {
        let msg: Value = serde_json::from_str(raw).map_err(err)?;
        let (app_type, text) = if msg["t"] == "olm" {
            let (t, body) = wire::parse_olm_relay(raw)?;
            let plain = String::from_utf8(self.olm_decrypt(s, t, &body)?).map_err(err)?;
            let (st, sp) = wire::unwrap_app_type(&plain);
            (st, sp)
        } else {
            let key = self.ecdh.as_ref().ok_or("ECDH frame before the key")?;
            let blob = unb64(msg["ct"].as_str().ok_or("no ct")?)?;
            if blob.len() < 28 {
                return Err("ECDH frame too short".into());
            }
            let plain = key.decrypt(Nonce::from_slice(&blob[..12]), &blob[12..]).map_err(|_| "ECDH frame does not open")?;
            (msg["t"].as_str().map(String::from), String::from_utf8(plain).map_err(err)?)
        };
        self.dispatch(s, app_type, text, events).await
    }

    async fn receive_frame(&mut self, s: &mut State, data: &[u8], events: &mut Vec<Event>) -> Result<()> {
        let (ft, body) = wire::decode_frame(data)?;
        let t = wire::olm_type_of_frame(ft).ok_or(format!("frame type {ft} is not Olm (the Signal port is not spoken here)"))?;
        let plain = self.olm_decrypt(s, t, body)?;
        let p = wire::unpack_plaintext(&plain)?;
        let text = p.text_string().ok_or("a text with a lone surrogate")?;
        self.dispatch(s, p.app_type, text, events).await
    }

    async fn dispatch(&mut self, s: &mut State, app_type: Option<String>, text: String, events: &mut Vec<Event>) -> Result<()> {
        match app_type.as_deref() {
            Some("id") => {
                let info: Value = serde_json::from_str(&text).map_err(err)?;
                let id = info["deviceId"].as_str().unwrap_or("");
                if id != self.peer || !is_self_certifying(id, &info["publicKeyJwk"]) {
                    return Err(format!("introduction from {id}: not the room's peer, or its key does not certify it"));
                }
                if let Some(b) = info.get("signalBundle").filter(|b| verify_peer(id, &info["publicKeyJwk"], b)) {
                    self.peer_bundle = Some(b.clone());
                    if let Some(c) = s.contacts.get_mut(id) {
                        c.bundle = Some(b.clone());
                    }
                    s.save()?;
                }
                events.push(Event::PeerIntroduced { olm: self.peer_bundle.as_ref().and_then(|b| b.get("olm")).is_some() });
                let kps: Vec<String> = info["mlsKeyPackages"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                if !kps.is_empty() {
                    events.push(Event::KeyPackages(kps));
                }
            }
            None => {
                let m: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                if m["_t"] == "msg" {
                    let id = m["id"].as_str().unwrap_or("").to_string();
                    events.push(Event::Chat { id: id.clone(), text: m["text"].as_str().unwrap_or("").into() });
                    self.send_olm(s, Some("msg_ack"), &json!([id]).to_string()).await?;
                } else {
                    events.push(Event::Other { app_type: format!("untagged {}", m["_t"]) });
                }
            }
            Some("msg_ack") => {
                let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                let ids = v.as_array().or_else(|| v["ids"].as_array()).cloned().unwrap_or_default();
                events.push(Event::Ack(ids.iter().filter_map(|x| x.as_str().map(String::from)).collect()));
            }
            Some("mls_welcome") => events.push(Event::MlsWelcome(serde_json::from_str(&text).unwrap_or(Value::Null))),
            Some(t) => events.push(Event::Other { app_type: t.into() }),
        }
        Ok(())
    }

    fn sessions(&self, s: &State) -> Vec<Session> {
        let key = s.pickle_key();
        s.olm_sessions.get(&self.peer).map(|v| v.iter().filter_map(|p| Session::from_pickle(p, &key).ok()).collect()).unwrap_or_default()
    }

    fn store_sessions(&self, s: &mut State, sessions: &[Session]) -> Result<()> {
        let key = s.pickle_key();
        let pickles = sessions.iter().take(5).map(|x| x.pickle(&key)).collect::<std::result::Result<Vec<_>, _>>()?;
        s.olm_sessions.insert(self.peer.clone(), pickles);
        s.save()
    }

    /// `olmDecrypt`: a normal message on any session; a pre-key message on the
    /// session it belongs to, else a new inbound session — only for the Olm
    /// identity key of the peer's checked bundle.
    fn olm_decrypt(&self, s: &mut State, t: u32, body: &[u8]) -> Result<Vec<u8>> {
        let mut sessions = self.sessions(s);
        for i in 0..sessions.len() {
            if t == 0 && !sessions[i].matches_pre_key(body) {
                continue;
            }
            if let Ok(plain) = sessions[i].decrypt(t, body) {
                let hit = sessions.remove(i);
                sessions.insert(0, hit);
                self.store_sessions(s, &sessions)?;
                return Ok(plain);
            }
        }
        if t != 0 {
            return Err("an Olm message no session reads".into());
        }
        let ik = self.peer_bundle.as_ref().and_then(|b| b["olm"]["identityKey"].as_str()).ok_or("a first Olm message before the peer's checked bundle")?;
        let mut account: Account = s.olm();
        let inbound = account.create_inbound_session(ik, body)?;
        s.save_olm(&account)?;
        sessions.insert(0, inbound.session);
        self.store_sessions(s, &sessions)?;
        Ok(inbound.plaintext)
    }

    /// Sends on the Olm line as a binary frame (the peer reads the compact wire).
    pub async fn send_olm(&self, s: &mut State, app_type: Option<&str>, text: &str) -> Result<()> {
        let mut sessions = self.sessions(s);
        if sessions.is_empty() {
            let b = self.peer_bundle.as_ref().ok_or("no checked bundle of the peer yet")?;
            let (ik, fk) = (b["olm"]["identityKey"].as_str().ok_or("bundle without Olm part")?, b["olm"]["fallbackKey"].as_str().ok_or("no fallback key")?);
            sessions.push(s.olm().create_outbound_session(ik, fk)?);
        }
        let packed = wire::pack_plaintext(text, app_type)?;
        let m = sessions[0].encrypt(&packed)?;
        self.store_sessions(s, &sessions)?;
        let frame = wire::encode_frame(wire::olm_frame_type(m.message_type)?, &m.body);
        self.channel.as_ref().ok_or("no channel")?.send(&Bytes::from(frame)).await.map_err(err)?;
        Ok(())
    }

    /// A chat message (`{_t:'msg', id, text, at}`, no app type). Returns its id.
    pub async fn send_chat(&self, s: &mut State, text: &str) -> Result<String> {
        let id = format!("kern-cli-{}-{}", now_ms(), hex::encode(random_bytes(4)));
        let m = json!({ "_t": "msg", "id": id, "text": text, "at": now_ms() });
        self.send_olm(s, None, &m.to_string()).await?;
        Ok(id)
    }

    pub fn ready(&self) -> bool {
        self.open && self.peer_bundle.as_ref().and_then(|b| b.get("olm")).is_some()
    }

    pub async fn close(&mut self) {
        if let Some(pc) = self.pc.take() {
            pc.close().await.ok();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn room_is_sorted() {
        assert_eq!(room_of("bbb", "aaa"), "aaa:bbb");
        assert_eq!(room_of("aaa", "bbb"), "aaa:bbb");
    }

    /// The ECDH layer as `p2p-crypto.ts` builds it: both sides derive the same
    /// AES-256-GCM key from their ephemeral P-256 keys, `ct` = base64(iv | ct).
    #[test]
    fn ecdh_frames_open_on_the_other_side() {
        let a = P256::generate();
        let b = P256::generate();
        let ka = Aes256Gcm::new(&a.ecdh_raw(&b.jwk()).unwrap().into());
        let kb = Aes256Gcm::new(&b.ecdh_raw(&a.jwk()).unwrap().into());
        let iv = random_bytes(12);
        let ct = ka.encrypt(Nonce::from_slice(&iv), b"{\"deviceId\":\"x\"}".as_slice()).unwrap();
        let frame = json!({ "t": "id", "ct": b64(&[iv.as_slice(), &ct].concat()) });
        let blob = unb64(frame["ct"].as_str().unwrap()).unwrap();
        assert_eq!(kb.decrypt(Nonce::from_slice(&blob[..12]), &blob[12..]).unwrap(), b"{\"deviceId\":\"x\"}");
        let mut bad = blob.clone();
        bad[20] ^= 1;
        assert!(kb.decrypt(Nonce::from_slice(&bad[..12]), &bad[12..]).is_err());
    }

    /// A chat message goes out as the web reads it: an Olm frame around the
    /// packed plaintext, and opens on the other side to the same JSON.
    #[test]
    fn chat_frame_round_trip() {
        let alice = Account::new();
        let mut bob = Account::new();
        let fk = bob.generate_fallback_key().unwrap();
        let mut a = alice.create_outbound_session(&bob.curve25519_key(), &fk).unwrap();
        let text = json!({ "_t": "msg", "id": "k-1", "text": "[Testlauf] chat.text abcd1234", "at": 1 }).to_string();
        let m = a.encrypt(&wire::pack_plaintext(&text, None).unwrap()).unwrap();
        let frame = wire::encode_frame(wire::olm_frame_type(m.message_type).unwrap(), &m.body);
        let (ft, body) = wire::decode_frame(&frame).unwrap();
        assert_eq!(wire::olm_type_of_frame(ft), Some(0));
        let inbound = bob.create_inbound_session(&alice.curve25519_key(), body).unwrap();
        let p = wire::unpack_plaintext(&inbound.plaintext).unwrap();
        assert_eq!((p.text_string().unwrap(), p.app_type), (text, None));
    }
}
