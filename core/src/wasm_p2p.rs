//! The web app's face of the P2P line's frames and signaling shapes (N2 P2P
//! step; start module only — the first P2P line opens at start, before the
//! cards module stands, card 0.134.5). The TypeScript adapters
//! `src/app/lib/wire-frame.ts`, `src/app/lib/p2p-crypto.ts` and
//! `src/app/lib/p2p-signal.ts` and `src/app/lib/p2p-receive.ts` call these; errors arrive in JS as thrown
//! `Error`s whose message names the refusal, never a key or a plaintext.
//!
//! Texts that may hold a lone surrogate (a JavaScript string can, a Rust
//! string cannot) cross as UTF-16 units, so the packer sees exactly what the
//! web app holds. Everything else crosses as `&str`, which wasm-bindgen
//! encodes like `TextEncoder` (a lone surrogate becomes U+FFFD) — the same
//! bytes the web app's own code encrypted before.

use wasm_bindgen::prelude::*;

use crate::crypto::{P256Public, P256Secret};
use crate::formats::p2p::{self, SessionKey};
use crate::formats::p2p_receive::{self as rx, LineFrame, LineState};
use crate::formats::p2p_signal::{self as sig, HouseBody, HouseSignal, IdPayloadParts, RelayKind, RoomSignal, SdpKind};
use crate::jsv::jv::Jv;
use crate::wire;

fn err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

// ── The data channel's compact frame (wire-frame.ts) ───────────────────────

/// `packPlaintext(text, appType)`.
#[wasm_bindgen(js_name = wirePack)]
pub fn wire_pack(text: &[u16], app_type: &[u16]) -> Result<Vec<u8>, JsError> {
    wire::pack_plaintext_js(text, app_type).map_err(err)
}

/// `packPlaintextChecked(text, appType)`: `undefined` where the proof on the
/// whole fails.
#[wasm_bindgen(js_name = wirePackChecked)]
pub fn wire_pack_checked(text: &[u16], app_type: &[u16]) -> Option<Vec<u8>> {
    wire::pack_plaintext_checked(text, app_type)
}

#[wasm_bindgen(getter_with_clone)]
pub struct WireUnpacked {
    #[wasm_bindgen(js_name = appType)]
    pub app_type: Option<String>,
    pub text: Vec<u16>,
}

/// `unpackPlaintext(bytes)`.
#[wasm_bindgen(js_name = wireUnpack)]
pub fn wire_unpack(bytes: &[u8]) -> Result<WireUnpacked, JsError> {
    let p = wire::unpack_plaintext(bytes).map_err(err)?;
    Ok(WireUnpacked { app_type: p.app_type, text: p.text })
}

/// `encodeFrame(type, body)`: the type must be a whole number 0..=255.
#[wasm_bindgen(js_name = wireEncodeFrame)]
pub fn wire_encode_frame(frame_type: f64, body: &[u8]) -> Result<Vec<u8>, JsError> {
    wire::encode_frame_js(frame_type, body).map_err(err)
}

#[wasm_bindgen(getter_with_clone)]
pub struct WireFrameParts {
    #[wasm_bindgen(js_name = frameType)]
    pub frame_type: u8,
    pub body: Vec<u8>,
}

/// `decodeFrame(bytes)`.
#[wasm_bindgen(js_name = wireDecodeFrame)]
pub fn wire_decode_frame(bytes: &[u8]) -> Result<WireFrameParts, JsError> {
    let (frame_type, body) = wire::decode_frame(bytes).map_err(err)?;
    Ok(WireFrameParts { frame_type, body: body.to_vec() })
}

/// `olmFrameType(olmType)`.
#[wasm_bindgen(js_name = wireOlmFrameType)]
pub fn wire_olm_frame_type(olm_type: f64) -> Result<u8, JsError> {
    wire::olm_frame_type_js(olm_type).map_err(err)
}

/// `olmTypeOfFrame(frameType)`: `undefined` for a Signal frame.
#[wasm_bindgen(js_name = wireOlmTypeOfFrame)]
pub fn wire_olm_type_of_frame(frame_type: f64) -> Option<u32> {
    wire::olm_type_of_frame_js(frame_type)
}

// ── The ECDH layer and the sealed introduction (p2p-crypto.ts) ─────────────

/// A peer's `ek`, read (`importECDHPublicKey`).
#[wasm_bindgen]
pub struct P2pPeerKey(P256Public);

#[wasm_bindgen]
impl P2pPeerKey {
    /// From the JSON text of the `ek` JWK.
    #[wasm_bindgen(js_name = fromJwk)]
    pub fn from_jwk(jwk: &str) -> Result<P2pPeerKey, JsError> {
        p2p::parse_ek_text(jwk).map(P2pPeerKey).map_err(err)
    }
}

/// A line's AES-256-GCM key (`deriveSessionKey`). It never leaves the core:
/// the web held it as a non-extractable CryptoKey before, and nothing here
/// hands its bytes out.
#[wasm_bindgen]
pub struct P2pSessionKey(SessionKey);

#[wasm_bindgen]
impl P2pSessionKey {
    /// From this side's ephemeral private key (JWK member `d`) and the peer's `ek`.
    pub fn derive(own_d: &str, peer: &P2pPeerKey) -> Result<P2pSessionKey, JsError> {
        let own = P256Secret::from_jwk_d(own_d).map_err(err)?;
        Ok(P2pSessionKey(SessionKey::derive(&own, &peer.0)))
    }

    /// `encryptMessage`: base64(iv ‖ ct ‖ tag), a fresh IV each time.
    #[wasm_bindgen(js_name = encryptText)]
    pub fn encrypt_text(&self, plaintext: &str) -> Result<String, JsError> {
        p2p::encrypt_text(&self.0, plaintext).map_err(err)
    }

    /// `decryptMessage`.
    #[wasm_bindgen(js_name = decryptText)]
    pub fn decrypt_text(&self, encoded: &str) -> Result<String, JsError> {
        p2p::decrypt_text(&self.0, encoded).map_err(err)
    }

    /// The ECDH frame of `encryptForRelay`: `{"t":…,"ct":…}`, `{"ct":…}` untagged.
    #[wasm_bindgen(js_name = sealFrame)]
    pub fn seal_frame(&self, app_type: Option<String>, plaintext: &str) -> Result<String, JsError> {
        p2p::seal_frame(&self.0, app_type.as_deref(), plaintext).map_err(err)
    }
}

// ── The signaling shapes (p2p-signal.ts) ───────────────────────────────────
//
// Frames cross as their JSON text: the adapter hands `JSON.stringify` of
// what the mux gave it, and parses what comes back before the mux sends it.

fn sdp_kind(kind: &str) -> Result<SdpKind, JsError> {
    SdpKind::from_name(kind).ok_or_else(|| JsError::new("sdp type"))
}

/// `sdpFrame(type, sdp, ek, signalCapable)`, the `ek` as JSON text.
#[wasm_bindgen(js_name = p2pSdpFrame)]
pub fn p2p_sdp_frame(kind: &str, sdp: &str, ek: &str, signal_capable: bool) -> Result<String, JsError> {
    sig::sdp_frame(sdp_kind(kind)?, sdp, ek, signal_capable).map_err(err)
}

/// `iceFrame(candidate)`, the candidate as JSON text.
#[wasm_bindgen(js_name = p2pIceFrame)]
pub fn p2p_ice_frame(candidate: &str) -> Result<String, JsError> {
    sig::ice_frame(candidate).map_err(err)
}

/// `reofferFrame()`.
#[wasm_bindgen(js_name = p2pReofferFrame)]
pub fn p2p_reoffer_frame() -> String {
    sig::reoffer_frame()
}

/// `relayFrame(type, payload)`.
#[wasm_bindgen(js_name = p2pRelayFrame)]
pub fn p2p_relay_frame(kind: &str, payload: &str) -> Result<String, JsError> {
    let kind = match kind {
        "id_relay" => RelayKind::Id,
        "call_relay" => RelayKind::Call,
        _ => return Err(JsError::new("relay type")),
    };
    Ok(sig::relay_frame(kind, payload))
}

/// `readRoomSignal(msg)`, the frame as JSON text: the read as JSON text in
/// the web's shape (`RoomSignal` of `p2p-signal.ts`; the `ek` is not in it —
/// the adapter takes it from the frame with `P2pPeerKey.fromJwk`, which reads
/// it by the same rule).
#[wasm_bindgen(js_name = p2pReadRoomSignal)]
pub fn p2p_read_room_signal(text: &str) -> String {
    let mut o = Jv::obj();
    match sig::read_room_signal(text) {
        RoomSignal::Sdp { kind, sdp, signal_capable, .. } => {
            o.set("type", Jv::s(kind.name()));
            o.set("sdp", Jv::s(&sdp));
            o.set("signalCapable", Jv::Bool(signal_capable));
        }
        RoomSignal::Reoffer => o.set("type", Jv::s("reoffer")),
        RoomSignal::Ice { candidate } => {
            o.set("type", Jv::s("ice"));
            o.set("candidate", Jv::parse(&candidate).expect("the core wrote it"));
        }
        RoomSignal::Relay { kind, payload } => {
            o.set("type", Jv::s(kind.name()));
            o.set("payload", Jv::s(&payload));
        }
        RoomSignal::Refused(reason) => {
            o.set("type", Jv::s("refused"));
            o.set("reason", Jv::s(&reason));
        }
        RoomSignal::Other => o.set("type", Jv::s("other")),
    }
    Jv::Obj(o).text()
}

/// `idPayload(identityPayload, parts)`.
#[allow(clippy::too_many_arguments)]
#[wasm_bindgen(js_name = p2pIdPayload)]
pub fn p2p_id_payload(
    identity: &str,
    signal_capable: bool,
    over_signal: bool,
    own: bool,
    name_visible: bool,
    bundle: Option<String>,
    mls_pool: Option<String>,
    mls_legacy: Option<String>,
) -> Result<String, JsError> {
    let parts = IdPayloadParts {
        signal_capable,
        over_signal,
        own,
        name_visible,
        bundle: bundle.as_deref(),
        mls_pool: mls_pool.as_deref(),
        mls_legacy: mls_legacy.as_deref(),
    };
    sig::id_payload(identity, &parts).map_err(JsError::new)
}

/// `readIdCaps(text)`: the caps as JSON text.
#[wasm_bindgen(js_name = p2pReadIdCaps)]
pub fn p2p_read_id_caps(text: &str) -> Result<String, JsError> {
    sig::read_id_caps(text).map_err(JsError::new)
}

/// `callSignalText(signal)`, the signal as JSON text.
#[wasm_bindgen(js_name = p2pCallSignalText)]
pub fn p2p_call_signal_text(signal: &str) -> Result<String, JsError> {
    sig::call_signal_text(signal).map_err(JsError::new)
}

/// `readCallSignal(text)`: the signal as JSON text, `undefined` when it is none.
#[wasm_bindgen(js_name = p2pReadCallSignal)]
pub fn p2p_read_call_signal(text: &str) -> Option<String> {
    sig::read_call_signal(text)
}

/// `sealHouseSignal(key, plaintext)`: `{v,iv,ct}` as JSON text.
#[wasm_bindgen(js_name = houseSignalSeal)]
pub fn house_signal_seal(key: &[u8], plaintext: &str) -> Result<String, JsError> {
    sig::seal_house_signal(key, plaintext).map_err(err)
}

/// `openHouseSignal(key, sealed)`, the sealed object as JSON text.
#[wasm_bindgen(js_name = houseSignalOpen)]
pub fn house_signal_open(key: &[u8], sealed: &str) -> Result<String, JsError> {
    sig::open_house_signal(key, sealed).map_err(err)
}

fn house_body<'a>(sealed: &'a Option<String>, plain: &'a Option<String>) -> Result<HouseBody<'a>, JsError> {
    match (sealed, plain) {
        (Some(s), None) => Ok(HouseBody::Sealed(s)),
        (None, Some(p)) => Ok(HouseBody::Plain(p)),
        _ => Err(JsError::new("house signal body")),
    }
}

/// `houseSdpFrame(spaceId, targetId, sdpType, body)`: the sealed object as
/// JSON text, or the plain SDP.
#[wasm_bindgen(js_name = houseSdpFrame)]
pub fn house_sdp_frame(space: Option<String>, target: &str, kind: &str, sealed: Option<String>, plain: Option<String>) -> Result<String, JsError> {
    sig::house_sdp_frame(space.as_deref(), target, sdp_kind(kind)?, &house_body(&sealed, &plain)?).map_err(err)
}

/// `houseIceFrame(spaceId, targetId, body)`: the sealed object or the plain
/// candidate, each as JSON text.
#[wasm_bindgen(js_name = houseIceFrame)]
pub fn house_ice_frame(space: Option<String>, target: &str, sealed: Option<String>, candidate: Option<String>) -> Result<String, JsError> {
    sig::house_ice_frame(space.as_deref(), target, &house_body(&sealed, &candidate)?).map_err(err)
}

/// `readHouseSignal(msg)`, the frame as JSON text: the read as JSON text in
/// the web's shape (`HouseSignal` of `p2p-signal.ts`).
#[wasm_bindgen(js_name = houseReadSignal)]
pub fn house_read_signal(text: &str) -> String {
    let mut o = Jv::obj();
    match sig::read_house_signal(text) {
        HouseSignal::Sdp { from, kind, sealed, plain } => {
            o.set("type", Jv::s("sdp"));
            o.set("fromId", Jv::s(&from));
            o.set("sdpType", Jv::s(kind.name()));
            if let Some(t) = sealed {
                o.set("sealed", Jv::parse(&t).expect("the core wrote it"));
            }
            if let Some(p) = plain {
                o.set("plain", Jv::s(&p));
            }
        }
        HouseSignal::Ice { from, sealed } => {
            o.set("type", Jv::s("ice"));
            o.set("fromId", Jv::s(&from));
            o.set("sealed", Jv::parse(&sealed).expect("the core wrote it"));
        }
        HouseSignal::Refused(reason) => {
            o.set("type", Jv::s("refused"));
            o.set("reason", Jv::s(&reason));
        }
    }
    Jv::Obj(o).text()
}

// ── The receive rules (p2p-receive.ts) ──────────────────────────────────────
//
// A text frame crosses as `&str`: a raw lone surrogate in it becomes U+FFFD,
// where JavaScript kept it — it never equals a tag the rule asks for, and a
// ciphertext holding one does not open on either side.

/// Which way a frame opens (`LineFrame` of `p2p-receive.ts`); the envelope of
/// a text frame as JSON text.
#[wasm_bindgen(getter_with_clone)]
pub struct P2pLineFrame {
    pub kind: String,
    #[wasm_bindgen(js_name = olmType)]
    pub olm_type: u32,
    #[wasm_bindgen(js_name = frameType)]
    pub frame_type: u8,
    pub packed: bool,
    pub body: Vec<u8>,
    pub outer: String,
}

fn line_frame(f: LineFrame) -> P2pLineFrame {
    let mut out = P2pLineFrame { kind: f.kind().into(), olm_type: 0, frame_type: 0, packed: false, body: Vec::new(), outer: String::new() };
    match f {
        LineFrame::Olm { olm_type, body, packed } => (out.olm_type, out.body, out.packed) = (olm_type, body, packed),
        LineFrame::Signal { frame_type, body } => (out.frame_type, out.body) = (frame_type, body),
        LineFrame::SignalText { outer } | LineFrame::Ecdh { outer } => out.outer = outer.text(),
    }
    out
}

/// `readLineFrame(text)`.
#[wasm_bindgen(js_name = p2pReadLineText)]
pub fn p2p_read_line_text(text: &str) -> Result<P2pLineFrame, JsError> {
    rx::read_text(text).map(line_frame).map_err(err)
}

/// `readLineFrame(bytes)`.
#[wasm_bindgen(js_name = p2pReadLineBinary)]
pub fn p2p_read_line_binary(bytes: &[u8]) -> Result<P2pLineFrame, JsError> {
    rx::read_binary(bytes).map(line_frame).map_err(err)
}

/// `ecdhCiphertext(line, outer)`, the envelope as JSON text.
#[wasm_bindgen(js_name = p2pEcdhCiphertext)]
pub fn p2p_ecdh_ciphertext(signal_proven: bool, session_key: bool, signal_session: bool, outer: &str) -> Result<String, JsError> {
    let outer = Jv::parse(outer).ok_or_else(|| JsError::new("envelope is no JSON"))?;
    rx::ecdh_ciphertext(LineState { signal_proven, session_key, signal_session }, &outer).map_err(err)
}

/// `openedPacked(plain)` as `{"text","innerMsg"}`.
#[wasm_bindgen(js_name = p2pOpenedPacked)]
pub fn p2p_opened_packed(plain: &[u8]) -> Result<String, JsError> {
    rx::opened_packed(plain).map(|o| o.json()).map_err(err)
}

/// `openedOlmText(plain)` as `{"text"?,"innerMsg"}`.
#[wasm_bindgen(js_name = p2pOpenedOlmText)]
pub fn p2p_opened_olm_text(plain: &[u8]) -> String {
    rx::opened_olm_text(plain).json()
}

/// `openedSignalText(decrypted, outer)` as `{"text"?,"innerMsg"}`, the envelope as JSON text.
#[wasm_bindgen(js_name = p2pOpenedSignalText)]
pub fn p2p_opened_signal_text(decrypted: &str, outer: &str) -> Result<String, JsError> {
    let outer = Jv::parse(outer).ok_or_else(|| JsError::new("envelope is no JSON"))?;
    Ok(rx::opened_signal_text(decrypted, outer).json())
}

// ── The 1:1 call's state machine (call-machine.ts) ──────────────────────────
//
// Events, commands and the view cross as JSON text in the shapes of
// `call-machine.ts`.

/// One call's state machine (`CallMachine` of `call-machine.ts`).
#[wasm_bindgen]
pub struct P2pCallMachine(crate::calls::one_to_one::CallMachine);

#[wasm_bindgen]
impl P2pCallMachine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> P2pCallMachine {
        P2pCallMachine(crate::calls::one_to_one::CallMachine::new())
    }

    #[wasm_bindgen(js_name = setDeviceIds)]
    pub fn set_device_ids(&mut self, local: &str, peer: &str) {
        self.0.set_device_ids(local, peer);
    }

    /// `act(event)`: the commands, in their order. An event of no known shape is refused.
    pub fn act(&mut self, event: &str) -> Result<String, JsError> {
        let ev = crate::calls::one_to_one::Event::from_json(event).map_err(|e| JsError::new(&format!("call event: {e}")))?;
        Ok(crate::calls::one_to_one::commands_json(&self.0.act(ev)))
    }

    pub fn read(&self) -> String {
        self.0.read().json()
    }
}

impl Default for P2pCallMachine {
    fn default() -> Self {
        Self::new()
    }
}

// ── The house call's state machine (space-call-machine.ts) ──────────────────

/// One house call's state machine (`SpaceCallMachine` of `space-call-machine.ts`).
#[wasm_bindgen]
pub struct P2pHouseCallMachine(crate::calls::house::HouseCallMachine);

#[wasm_bindgen]
impl P2pHouseCallMachine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> P2pHouseCallMachine {
        P2pHouseCallMachine(crate::calls::house::HouseCallMachine::new())
    }

    /// `act(event)`: the commands, in their order. An event of no known shape is refused.
    pub fn act(&mut self, event: &str) -> Result<String, JsError> {
        let ev = crate::calls::house::Event::from_json(event).map_err(|e| JsError::new(&format!("house call event: {e}")))?;
        Ok(crate::calls::house::commands_json(&self.0.act(ev)))
    }

    pub fn read(&self) -> String {
        self.0.read().json()
    }
}

impl Default for P2pHouseCallMachine {
    fn default() -> Self {
        Self::new()
    }
}
