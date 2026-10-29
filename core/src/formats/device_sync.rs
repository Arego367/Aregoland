//! The own-device sync channel (card 4.49; TS `src/app/lib/device-sync.ts`,
//! pair rooms in `src/app/lib/device-sync-mesh.ts`): every device of one
//! account meets its siblings on a channel derived from the account, and
//! every frame on it is sealed with a key only the account's devices hold.
//!
//! ```text
//! channelId = base64url(HKDF-SHA-256(utf8(eudiHash), salt utf8("aregoland-device-sync-channel"),
//!                                     info utf8("v1"), 32))[0..32]          — a meeting point, not a secret
//! key       = HKDF-SHA-256(utf8(accountSecret), salt utf8("aregoland-device-sync-key"),
//!                          info utf8("v1"), 32)                              — AES-256-GCM, no AAD
//! pair room = prefix ‖ base64url(SHA-256(utf8(channelId ‖ "|" ‖ sorted(own, peer).join("|"))))[0..32]
//!
//! envelope  plaintext = utf8(JSON.stringify({...event, _bind: {id, sender, ob}}))
//!           wire      = {"id","sender","iv":b64(12),"ciphertext":b64(ct ‖ tag)[,"ob"]}
//!           id = ob for an outbox change (stable: resends dedupe), else a fresh UUID
//! receipt   plaintext = utf8('{"_ack":{"ob","from","to"}}')
//!           wire      = {"_dsack2":1,"sender","iv","ciphertext"}
//! old form  {"_dsack": ob, "sender"} — clear, sent only to senders without `_bind`
//! ```
//!
//! `_bind` (2943) seals the clear `id`, `sender` and `ob` into the ciphertext:
//! without it a relay could move a valid ciphertext under another `ob` and get
//! a foreign outbox entry acked. The receipt names the pair (`from`, `to`), so
//! it cannot be replayed towards another sibling. The sender on the wire must
//! be the peer the pair room was laid for (1530, S17) — the caller hands that
//! peer in as `from_peer`.
//!
//! The key follows the account secret: after a rotation (685) the previous key
//! still READS during the grace window (`prev`), and never seals. What stays
//! the caller's: the replay memory (seen ids), the sealed-peer memory that
//! decides whether a clear receipt still counts, the outbox, and the rotation
//! frames `{_dsrot}` (their own module). The relay wrapper `{_dsrelay: frame}`
//! and the chunk frames `{__dsc,i,n,d}` of the mesh carry the sealed frame
//! string as it is and add no crypto.
//!
//! Vectors: `native/shared/generated/vectors/device-sync.json` (web) and
//! `device-sync-core.json` (this module).

use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError};

const HKDF_INFO_VERSION: &str = "v1";
const HKDF_SALT_CHANNEL: &str = "aregoland-device-sync-channel";
const HKDF_SALT_KEY: &str = "aregoland-device-sync-key";
const IV: usize = 12;
/// The prefix of the WebRTC pair rooms (`DeviceSyncMesh`'s default).
pub const PAIR_ROOM_PREFIX: &str = "dsrtc:";

/// Why a frame was not taken. Every refusal of the web app's receive path has
/// its own case, so a test can tell a binding mismatch from a wrong key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncError {
    Crypto(CryptoError),
    /// Not JSON, not an object, a field missing or not a string.
    Malformed,
    /// Our own frame coming back.
    OwnEcho,
    /// The frame claims another sender than the line's peer (1530, S17).
    WrongPeer,
    /// Neither the current nor the previous key opens it.
    DoesNotOpen,
    /// The sealed `_bind` does not match the clear fields (a moved ciphertext).
    Binding,
    /// A receipt that names another pair than this line's.
    NotOurPair,
    /// An event to seal that is not a JSON object, or already carries `_bind`.
    Event,
}

impl From<CryptoError> for SyncError {
    fn from(e: CryptoError) -> Self {
        SyncError::Crypto(e)
    }
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for SyncError {}

pub type Result<T> = std::result::Result<T, SyncError>;

/// The sync key of one account secret (AES-256-GCM).
pub struct SyncKey(Zeroizing<[u8; 32]>);

impl SyncKey {
    /// The key from the account secret as stored (base64url text — the HKDF
    /// input is its UTF-8, not the decoded bytes, as in the web app).
    pub fn derive(account_secret: &str) -> crypto::Result<SyncKey> {
        let bits = crypto::hkdf_sha256(account_secret.as_bytes(), HKDF_SALT_KEY.as_bytes(), HKDF_INFO_VERSION.as_bytes(), 32)?;
        let mut k = Zeroizing::new([0u8; 32]);
        k.copy_from_slice(&bits);
        Ok(SyncKey(k))
    }

    /// The raw key — for vectors only (the web app's key is non-extractable).
    pub fn raw(&self) -> &[u8; 32] {
        &self.0
    }
}

/// `deriveSyncMaterial`: the channel id from the account anchor, the key from
/// the account secret — two inputs on purpose (662): a device that joined by
/// hash recovery meets its siblings but reads nothing.
pub fn derive(eudi_hash: &str, account_secret: &str) -> crypto::Result<(String, SyncKey)> {
    Ok((channel_id(eudi_hash)?, SyncKey::derive(account_secret)?))
}

pub fn channel_id(eudi_hash: &str) -> crypto::Result<String> {
    let bits = crypto::hkdf_sha256(eudi_hash.as_bytes(), HKDF_SALT_CHANNEL.as_bytes(), HKDF_INFO_VERSION.as_bytes(), 32)?;
    Ok(crypto::b64url(&bits)[..32].to_string())
}

/// The pair room both devices compute alike; the server sees an opaque hash.
/// Sorted as JavaScript sorts strings (by UTF-16 code units).
pub fn pair_room(prefix: &str, channel_id: &str, own: &str, peer: &str) -> String {
    let mut pair = [own, peer];
    pair.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    let digest = crypto::sha256(&[format!("{channel_id}|{}|{}", pair[0], pair[1]).as_bytes()]);
    format!("{prefix}{}", &crypto::b64url(&digest)[..32])
}

// ── JSON as JSON.stringify writes it ────────────────────────────────────────

/// A JSON string literal; serde_json escapes exactly what JSON.stringify
/// escapes (`"`, `\`, controls, `\u00xx` in lowercase).
fn js(s: &str) -> String {
    serde_json::to_string(s).expect("a str always serialises")
}

fn js_opt(s: Option<&str>) -> String {
    s.map(js).unwrap_or_else(|| "null".to_string())
}

/// A fresh `crypto.randomUUID()` (version 4).
pub fn random_uuid() -> crypto::Result<String> {
    let mut b = crypto::random::<16>()?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = crypto::hex(&b);
    Ok(format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..]))
}

fn str_field<'a>(o: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    o.get(k).and_then(Value::as_str)
}

/// A truthy string field (`!env.id` refuses the empty string, too).
fn required<'a>(o: &'a Map<String, Value>, k: &str) -> Result<&'a str> {
    str_field(o, k).filter(|s| !s.is_empty()).ok_or(SyncError::Malformed)
}

fn parse_object(raw: &[u8]) -> Result<Map<String, Value>> {
    match serde_json::from_slice::<Value>(raw) {
        Ok(Value::Object(o)) => Ok(o),
        _ => Err(SyncError::Malformed),
    }
}

fn open_with(key: &SyncKey, prev: Option<&SyncKey>, iv_b64: &str, ct_b64: &str) -> Result<Zeroizing<Vec<u8>>> {
    let iv = crypto::b64_decode(iv_b64).map_err(|_| SyncError::DoesNotOpen)?;
    let ct = crypto::b64_decode(ct_b64).map_err(|_| SyncError::DoesNotOpen)?;
    if let Ok(p) = crypto::aes_gcm_decrypt(&key.0[..], &iv, b"", &ct) {
        return Ok(p);
    }
    // 685: the grace window after a rotation — read, never seal.
    match prev {
        Some(k) => crypto::aes_gcm_decrypt(&k.0[..], &iv, b"", &ct).map_err(|_| SyncError::DoesNotOpen),
        None => Err(SyncError::DoesNotOpen),
    }
}

// ── What kind of frame ──────────────────────────────────────────────────────

/// Which branch of `handleIncomingFrame` a frame takes, in its order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameKind {
    /// `{_dsrot}` — account-secret rotation, its own module.
    Rotation,
    /// `{_dsack2: 1, …}` — the sealed receipt.
    SealedAck,
    /// `{_dsack: ob, sender}` — the old clear receipt.
    ClearAck,
    /// Anything else is read as an envelope.
    Envelope,
}

pub fn kind(raw: &str) -> Result<FrameKind> {
    let o = parse_object(raw.as_bytes())?;
    Ok(if o.get("_dsrot").is_some_and(Value::is_string) {
        FrameKind::Rotation
    } else if o.get("_dsack2").and_then(Value::as_f64) == Some(1.0) {
        FrameKind::SealedAck
    } else if o.get("_dsack").is_some_and(Value::is_string) {
        FrameKind::ClearAck
    } else {
        FrameKind::Envelope
    })
}

// ── Envelope ────────────────────────────────────────────────────────────────

/// `encodeEnvelope`: seals one event. `event_json` is the event as
/// JSON.stringify writes it (compact; the core's own events come from
/// `serde_json::to_string`, the same form). `ob` = outbox ack id of a lasting
/// change, `None` for a live-only event.
pub fn seal_envelope(key: &SyncKey, sender: &str, event_json: &str, ob: Option<&str>) -> Result<String> {
    let id = match ob {
        Some(ob) => ob.to_string(),
        None => random_uuid()?,
    };
    seal_envelope_with(key, sender, event_json, &id, ob, &crypto::random::<IV>()?)
}

/// [`seal_envelope`] with the wire id and IV given — for vectors only.
pub fn seal_envelope_with(key: &SyncKey, sender: &str, event_json: &str, id: &str, ob: Option<&str>, iv: &[u8; IV]) -> Result<String> {
    let event = parse_object(event_json.as_bytes()).map_err(|_| SyncError::Event)?;
    if event.contains_key("_bind") {
        return Err(SyncError::Event);
    }
    // {...event, _bind}: the event's own members in their order, `_bind` last.
    let inner = event_json.trim();
    let inner = &inner[1..inner.len() - 1];
    let bind = format!("\"_bind\":{{\"id\":{},\"sender\":{},\"ob\":{}}}", js(id), js(sender), js_opt(ob));
    let plaintext = if event.is_empty() { format!("{{{bind}}}") } else { format!("{{{inner},{bind}}}") };
    let ct = crypto::aes_gcm_encrypt(&key.0[..], iv, b"", plaintext.as_bytes())?;
    let mut wire = format!(
        "{{\"id\":{},\"sender\":{},\"iv\":{},\"ciphertext\":{}",
        js(id),
        js(sender),
        js(&crypto::b64(iv)),
        js(&crypto::b64(&ct))
    );
    if let Some(ob) = ob {
        wire.push_str(&format!(",\"ob\":{}", js(ob)));
    }
    wire.push('}');
    Ok(wire)
}

/// An opened envelope: the event without `_bind`, and what the receipt needs.
#[derive(Debug, Clone, PartialEq)]
pub struct Opened {
    pub id: String,
    pub sender: String,
    pub ob: Option<String>,
    /// The event as the handlers get it (`_bind` removed).
    pub event: Map<String, Value>,
    /// It carried `_bind`: its sender reads the sealed receipt ([`seal_ack`]);
    /// an unbound (pre-2943) sender gets the clear one ([`clear_ack`]).
    pub bound: bool,
    /// The opened plaintext as it was sealed, `_bind` still in it — the web
    /// parses it itself, so the event keeps its members' order (3996e).
    pub plain: String,
}

/// `handleIncomingFrame` → `openEnvelope` for an envelope that came on the
/// pair room of `from_peer`. `prev` is the previous key while the grace window
/// is open (the caller asks `getPrevAccountSecret`'s equal), else `None`.
pub fn open_envelope(key: &SyncKey, prev: Option<&SyncKey>, own_device_id: &str, from_peer: &str, raw: &str) -> Result<Opened> {
    let env = parse_object(raw.as_bytes())?;
    let id = required(&env, "id")?;
    let iv = required(&env, "iv")?;
    let ct = required(&env, "ciphertext")?;
    let sender = required(&env, "sender")?;
    if sender == own_device_id {
        return Err(SyncError::OwnEcho);
    }
    if sender != from_peer {
        return Err(SyncError::WrongPeer);
    }
    // `env.ob ?? null`: a missing `ob` and a `null` one are the same; another
    // type is a frame the web app would bind-check as unequal.
    let ob = match env.get("ob") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.as_str()),
        Some(_) => return Err(SyncError::Malformed),
    };
    let plain = open_with(key, prev, iv, ct)?;
    let mut event = parse_object(&plain).map_err(|_| SyncError::DoesNotOpen)?;
    let plain_text = String::from_utf8_lossy(&plain).into_owned();
    // `const sealed = !!bind`: a missing or falsy `_bind` is an old sender's
    // envelope, and the web app hands it on as it came.
    let falsy = |v: &Value| matches!(v, Value::Null | Value::Bool(false)) || v.as_f64() == Some(0.0) || v.as_str() == Some("");
    let bound = match event.get("_bind") {
        None => false,
        Some(v) if falsy(v) => false,
        Some(_) => match event.remove("_bind") {
        Some(Value::Object(b)) => {
            let b_ob = match b.get("ob") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s.as_str()),
                Some(_) => return Err(SyncError::Binding),
            };
            if str_field(&b, "id") != Some(id) || str_field(&b, "sender") != Some(sender) || b_ob != ob {
                return Err(SyncError::Binding);
            }
            true
        }
        // A `_bind` that is not an object can never match the clear fields.
        _ => return Err(SyncError::Binding),
        },
    };
    Ok(Opened { id: id.to_string(), sender: sender.to_string(), ob: ob.map(str::to_string), event, bound, plain: plain_text })
}

// ── Receipts ────────────────────────────────────────────────────────────────

/// `sendAck` (sealed): the receipt for `ob`, from this device to the sender.
pub fn seal_ack(key: &SyncKey, own_device_id: &str, to_peer: &str, ob: &str) -> Result<String> {
    seal_ack_with(key, own_device_id, to_peer, ob, &crypto::random::<IV>()?)
}

/// [`seal_ack`] with the IV given — for vectors only.
pub fn seal_ack_with(key: &SyncKey, own_device_id: &str, to_peer: &str, ob: &str, iv: &[u8; IV]) -> Result<String> {
    let plaintext = format!("{{\"_ack\":{{\"ob\":{},\"from\":{},\"to\":{}}}}}", js(ob), js(own_device_id), js(to_peer));
    let ct = crypto::aes_gcm_encrypt(&key.0[..], iv, b"", plaintext.as_bytes())?;
    Ok(format!(
        "{{\"_dsack2\":1,\"sender\":{},\"iv\":{},\"ciphertext\":{}}}",
        js(own_device_id),
        js(&crypto::b64(iv)),
        js(&crypto::b64(&ct))
    ))
}

/// A sealed receipt that came on the pair room of `from_peer`: the outbox id
/// it clears — only if a key holder sealed it, and it names this pair.
pub fn open_ack(key: &SyncKey, prev: Option<&SyncKey>, own_device_id: &str, from_peer: &str, raw: &str) -> Result<String> {
    let ack = parse_object(raw.as_bytes())?;
    if ack.get("_dsack2").and_then(Value::as_f64) != Some(1.0) {
        return Err(SyncError::Malformed);
    }
    let sender = str_field(&ack, "sender");
    if sender == Some(own_device_id) {
        return Err(SyncError::OwnEcho);
    }
    if sender != Some(from_peer) {
        return Err(SyncError::WrongPeer);
    }
    let (Some(iv), Some(ct)) = (str_field(&ack, "iv"), str_field(&ack, "ciphertext")) else { return Err(SyncError::Malformed) };
    let plain = open_with(key, prev, iv, ct)?;
    let body = parse_object(&plain).map_err(|_| SyncError::DoesNotOpen)?;
    let Some(Value::Object(b)) = body.get("_ack") else { return Err(SyncError::DoesNotOpen) };
    let (Some(ob), Some(from), Some(to)) = (str_field(b, "ob"), str_field(b, "from"), str_field(b, "to")) else {
        return Err(SyncError::DoesNotOpen);
    };
    if from != from_peer || to != own_device_id {
        return Err(SyncError::NotOurPair);
    }
    Ok(ob.to_string())
}

/// The clear receipt for an unbound (pre-2943) envelope — its sender reads
/// nothing else. Forgeable by anyone on the line: see [`open_clear_ack`].
pub fn clear_ack(own_device_id: &str, ob: &str) -> String {
    format!("{{\"_dsack\":{},\"sender\":{}}}", js(ob), js(own_device_id))
}

/// The outbox id of a clear receipt from `from_peer`. The caller honours it
/// only while that peer never sent a bound envelope or a sealed receipt
/// (`SEALED_PEERS_KEY`) — the format alone cannot tell.
pub fn open_clear_ack(own_device_id: &str, from_peer: &str, raw: &str) -> Result<String> {
    let ack = parse_object(raw.as_bytes())?;
    let ob = str_field(&ack, "_dsack").ok_or(SyncError::Malformed)?;
    let sender = str_field(&ack, "sender");
    if sender == Some(own_device_id) {
        return Err(SyncError::OwnEcho);
    }
    if sender != Some(from_peer) {
        return Err(SyncError::WrongPeer);
    }
    Ok(ob.to_string())
}
