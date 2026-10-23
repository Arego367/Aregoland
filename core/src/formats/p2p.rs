//! The ECDH layer of a 1:1 P2P line (card 4.18; TS `src/app/lib/p2p-crypto.ts`,
//! used by `src/app/lib/p2p-manager.ts` in `startWebRTC`, `sendIdHandshake`,
//! `encryptForRelay` and `decryptForConn`) and the frame it alone carries
//! first: the introduction `{t:"id"}`.
//!
//! ```text
//! offer / answer   {"type":"offer"|"answer","sdp",…,"ek": JWK of an ephemeral P-256 ECDH key}
//! session key      ECDH(own ephemeral, peer ek).x (32 bytes) used AS the AES-256-GCM key
//!                  — no KDF, no AAD, one key for both directions
//! text form        base64(iv (12) ‖ ciphertext ‖ tag)              (encryptMessage)
//! frame            {"t":<app type>,"ct":<text form>}  or  {"ct":…} untagged
//! id over relay    {"type":"id_relay","payload":<frame>}           (server passes it blind)
//! ```
//!
//! What this layer does NOT give (card 4.18, „What still leaves on the ECDH
//! layer alone"; audit P1-6, 3204): the `ek` travel unsigned through the
//! signaling server, so the server can sit in the middle. Only the ID-bound
//! session proves the peer. This layer therefore carries nothing with a name:
//! the first introduction (bundle, key packages, capabilities — the name
//! follows sealed, 3207), receipts and control signals. Which frames a line
//! still accepts on this layer once its proven session stands (only `id`,
//! 2912w; none after a proven frame, 2943) is the line's rule, not the
//! format's.

use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, P256Public, P256Secret, Result};

const IV: usize = 12;
/// The app type of the first introduction.
pub const ID_TYPE: &str = "id";

/// The JSON string literal JSON.stringify writes.
fn js(s: &str) -> String {
    serde_json::to_string(s).expect("a str always serialises")
}

/// `exportECDHPublicKey`: the `ek` JWK with the members WebCrypto exports for
/// a public ECDH key (`key_ops: []`, `ext: true`); the peer reads only `kty`,
/// `crv`, `x`, `y`, and the member order carries no meaning.
pub fn ek_jwk(public: &P256Public) -> Value {
    let (x, y) = public.jwk_xy();
    serde_json::json!({ "key_ops": [], "ext": true, "kty": "EC", "crv": "P-256", "x": x, "y": y })
}

/// `importECDHPublicKey`: the peer's `ek` out of an offer or answer.
pub fn parse_ek(jwk: &Value) -> Result<P256Public> {
    let field = |k: &str| jwk.get(k).and_then(Value::as_str);
    if field("kty") != Some("EC") || field("crv") != Some("P-256") {
        return Err(CryptoError::Input("ek is not a P-256 JWK"));
    }
    match (field("x"), field("y")) {
        (Some(x), Some(y)) => P256Public::from_jwk(x, y),
        _ => Err(CryptoError::Input("ek without x, y")),
    }
}

/// The AES-256-GCM key of a line (`deriveSessionKey`).
pub struct SessionKey(Zeroizing<[u8; 32]>);

impl SessionKey {
    /// From this side's ephemeral key and the peer's `ek`.
    pub fn derive(own: &P256Secret, peer: &P256Public) -> SessionKey {
        SessionKey(own.ecdh(peer))
    }

    /// The raw key — for vectors only (the web app's key is non-extractable).
    pub fn raw(&self) -> &[u8; 32] {
        &self.0
    }
}

/// `encryptMessage`: base64(iv ‖ ct ‖ tag) of the UTF-8 text.
pub fn encrypt_text(key: &SessionKey, plaintext: &str) -> Result<String> {
    encrypt_text_with(key, plaintext, &crypto::random::<IV>()?)
}

/// [`encrypt_text`] with the IV given — for vectors only.
pub fn encrypt_text_with(key: &SessionKey, plaintext: &str, iv: &[u8; IV]) -> Result<String> {
    let ct = crypto::aes_gcm_encrypt(&key.0[..], iv, b"", plaintext.as_bytes())?;
    let mut out = Vec::with_capacity(IV + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok(crypto::b64(&out))
}

/// `decryptMessage`.
pub fn decrypt_text(key: &SessionKey, encoded: &str) -> Result<String> {
    let buf = crypto::b64_decode(encoded)?;
    if buf.len() < IV + 16 {
        return Err(CryptoError::Open);
    }
    let plain = crypto::aes_gcm_decrypt(&key.0[..], &buf[..IV], b"", &buf[IV..])?;
    // TextDecoder replaces bad UTF-8; a sealed text from a key holder is never
    // bad UTF-8, so refusing it costs nothing and keeps the text honest.
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::Input("text is not UTF-8"))
}

/// `encryptForRelay` without a proven session: `{"t":tag,"ct":…}`, or `{"ct":…}`
/// for the untagged chat text (`wireAppType` gives no tag).
pub fn seal_frame(key: &SessionKey, app_type: Option<&str>, plaintext: &str) -> Result<String> {
    seal_frame_with(key, app_type, plaintext, &crypto::random::<IV>()?)
}

/// [`seal_frame`] with the IV given — for vectors only.
pub fn seal_frame_with(key: &SessionKey, app_type: Option<&str>, plaintext: &str, iv: &[u8; IV]) -> Result<String> {
    let ct = js(&encrypt_text_with(key, plaintext, iv)?);
    Ok(match app_type {
        Some(t) => format!("{{\"t\":{},\"ct\":{ct}}}", js(t)),
        None => format!("{{\"ct\":{ct}}}"),
    })
}

/// An opened ECDH frame: its app type (`None` = untagged) and text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenedFrame {
    pub app_type: Option<String>,
    pub text: String,
}

/// `decryptForConn`'s ECDH branch for a text frame. Frames of the proven
/// session (`t:"olm"`, `t:"sig"`) are not this layer's and are refused here.
pub fn open_frame(key: &SessionKey, frame: &str) -> Result<OpenedFrame> {
    let Ok(Value::Object(msg)) = serde_json::from_str::<Value>(frame) else { return Err(CryptoError::Input("frame is not a JSON object")) };
    let app_type = match msg.get("t") {
        None => None,
        Some(Value::String(t)) if t == "olm" || t == "sig" => return Err(CryptoError::Input("not an ECDH frame")),
        Some(Value::String(t)) => Some(t.clone()),
        Some(_) => return Err(CryptoError::Input("frame type")),
    };
    let ct = msg.get("ct").and_then(Value::as_str).ok_or(CryptoError::Input("frame without ct"))?;
    Ok(OpenedFrame { app_type, text: decrypt_text(key, ct)? })
}

/// `sendIdHandshake` when the data channel is not open: the sealed
/// introduction wrapped for the server's blind relay.
pub fn id_relay(frame: &str) -> String {
    format!("{{\"type\":\"id_relay\",\"payload\":{}}}", js(frame))
}

/// The sealed introduction carried by an `id_relay` message, opened. A frame
/// inside that is not `t:"id"` is refused: the relay carries only that.
pub fn open_id_relay(key: &SessionKey, message: &str) -> Result<String> {
    let Ok(Value::Object(m)) = serde_json::from_str::<Value>(message) else { return Err(CryptoError::Input("relay message")) };
    let m: Map<String, Value> = m;
    if m.get("type").and_then(Value::as_str) != Some("id_relay") {
        return Err(CryptoError::Input("not an id_relay"));
    }
    let payload = m.get("payload").and_then(Value::as_str).ok_or(CryptoError::Input("id_relay without payload"))?;
    let opened = open_frame(key, payload)?;
    if opened.app_type.as_deref() != Some(ID_TYPE) {
        return Err(CryptoError::Input("id_relay does not carry an introduction"));
    }
    Ok(opened.text)
}
