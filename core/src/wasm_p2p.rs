//! The web app's face of the P2P line's frames (N2 P2P step; start module
//! only — the first P2P line opens at start, before the cards module stands,
//! card 0.134.5). The TypeScript adapters `src/app/lib/wire-frame.ts` and
//! `src/app/lib/p2p-crypto.ts` call these; errors arrive in JS as thrown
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
