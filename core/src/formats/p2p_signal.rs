//! The P2P line's signaling shapes (N2 step "P2P and calls", second part;
//! card 0.134.6; TS `src/app/lib/p2p-signal.ts`, used by
//! `src/app/lib/p2p-manager.ts` and `src/app/lib/space-call-manager.ts`):
//! what a 1:1 line and a house call send through the signaling server, built
//! and read. Vectors: `p2p-signal.json` (the web's answers),
//! `p2p-signal-core.json` (the other way).
//!
//! ```text
//! pair room   {"type":"offer"|"answer","sdp","ek":<JWK>,"signalCapable"}   {"type":"ice","candidate"}
//!             {"type":"reoffer"}   {"type":"id_relay"|"call_relay","payload":<sealed frame>}
//! intro       the identity payload + capabilities, bundle, name rule, MLS key packages
//! call        {"_t":"call","action","callType","sdp","candidate","restart","reason","nonce"}
//! house       {"type":"space_call_sdp","spaceId","targetId","sdpType","sealedSdp"}
//!             {"type":"space_call_ice","spaceId","targetId","sealedCandidate"}
//!             sealed = {"v":1,"iv":b64(12),"ct":b64(AES-256-GCM ct‖tag)} under the sender's call key
//! ```
//!
//! Everything a frame carries is read the way JavaScript held it: member
//! order kept ([`Jv`]), strings as UTF-16. A frame of a known type that
//! cannot be taken is refused with its reason; nothing here throws on what a
//! peer or the server sends.

use crate::crypto::{self, CryptoError, P256Public};
use crate::formats::p2p::parse_ek;
use crate::jsv::jv::{lossy, str_text, u16s, Jv};

fn js(s: &str) -> String {
    str_text(&u16s(s))
}

fn parse_obj(text: &str) -> Option<Jv> {
    Jv::parse(text).filter(Jv::is_obj)
}

/// A member as a Rust string (a lone surrogate becomes U+FFFD, as it does
/// crossing into the web's `&str` anyway).
fn str_of(v: Option<&Jv>) -> Option<String> {
    v.and_then(Jv::as_str).map(lossy)
}

/// `!!v && typeof v === "object"` — an object or a list.
fn is_object_like(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_) | Jv::Arr(_)))
}

// ── The pair room ───────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SdpKind {
    Offer,
    Answer,
}

impl SdpKind {
    pub fn name(self) -> &'static str {
        match self {
            SdpKind::Offer => "offer",
            SdpKind::Answer => "answer",
        }
    }

    pub fn from_name(s: &str) -> Option<SdpKind> {
        match s {
            "offer" => Some(SdpKind::Offer),
            "answer" => Some(SdpKind::Answer),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RelayKind {
    /// 538/550y: the sealed introduction.
    Id,
    /// 448bs: a sealed call signal.
    Call,
}

impl RelayKind {
    pub fn name(self) -> &'static str {
        match self {
            RelayKind::Id => "id_relay",
            RelayKind::Call => "call_relay",
        }
    }
}

/// `offer` / `answer`: the SDP and this side's ephemeral `ek` (its JWK as
/// JSON text, written in its own member order); `signalCapable` = this side
/// can speak the proven session (379e). Refused when the `ek` is no P-256
/// public key — a frame the peer would refuse is never sent.
pub fn sdp_frame(kind: SdpKind, sdp: &str, ek: &str, signal_capable: bool) -> crypto::Result<String> {
    let jwk = parse_obj(ek).ok_or(CryptoError::Input("ek is no JSON object"))?;
    parse_ek(&jwk.to_value())?;
    Ok(format!(
        "{{\"type\":\"{}\",\"sdp\":{},\"ek\":{},\"signalCapable\":{signal_capable}}}",
        kind.name(),
        js(sdp),
        jwk.text()
    ))
}

/// One ICE candidate of this side (its `toJSON()` as JSON text).
pub fn ice_frame(candidate: &str) -> crypto::Result<String> {
    let c = parse_obj(candidate).ok_or(CryptoError::Input("candidate is no JSON object"))?;
    Ok(format!("{{\"type\":\"ice\",\"candidate\":{}}}", c.text()))
}

/// 680: „your side is dead, offer again".
pub fn reoffer_frame() -> String {
    "{\"type\":\"reoffer\"}".to_string()
}

/// A sealed frame the server passes on blind.
pub fn relay_frame(kind: RelayKind, payload: &str) -> String {
    format!("{{\"type\":\"{}\",\"payload\":{}}}", kind.name(), js(payload))
}

/// A pair-room frame as the line reads it.
#[derive(Debug, Clone, PartialEq)]
pub enum RoomSignal {
    Sdp { kind: SdpKind, sdp: String, ek: P256Public, signal_capable: bool },
    Reoffer,
    /// The candidate as JSON text, its members in their order.
    Ice { candidate: String },
    Relay { kind: RelayKind, payload: String },
    /// A frame of a known type that cannot be taken.
    Refused(String),
    /// Not a signaling frame of the line (the mux's own, another type, none).
    Other,
}

/// A frame the signaling mux handed to the line (its JSON text), read.
pub fn read_room_signal(text: &str) -> RoomSignal {
    let Some(m) = parse_obj(text) else { return RoomSignal::Other };
    let Some(ty) = str_of(m.get("type")) else { return RoomSignal::Other };
    match ty.as_str() {
        "offer" | "answer" => {
            let kind = SdpKind::from_name(&ty).expect("matched above");
            let Some(sdp) = str_of(m.get("sdp")) else { return RoomSignal::Refused(format!("{ty} without sdp")) };
            let ek = match m.get("ek") {
                Some(ek @ Jv::Obj(_)) => ek,
                _ => return RoomSignal::Refused(format!("{ty} without ek")),
            };
            match parse_ek(&ek.to_value()) {
                Ok(ek) => RoomSignal::Sdp { kind, sdp, ek, signal_capable: matches!(m.get("signalCapable"), Some(Jv::Bool(true))) },
                Err(e) => RoomSignal::Refused(e.to_string()),
            }
        }
        "reoffer" => RoomSignal::Reoffer,
        "ice" => match m.get("candidate") {
            Some(c @ Jv::Obj(_)) => RoomSignal::Ice { candidate: c.text() },
            _ => RoomSignal::Refused("ice without candidate".into()),
        },
        "id_relay" | "call_relay" => {
            let kind = if ty == "id_relay" { RelayKind::Id } else { RelayKind::Call };
            match str_of(m.get("payload")) {
                Some(payload) => RoomSignal::Relay { kind, payload },
                None => RoomSignal::Refused(format!("{ty} without payload")),
            }
        }
        _ => RoomSignal::Other,
    }
}

// ── The introduction `{t:"id"}` ─────────────────────────────────────────────

/// The capabilities an introduction claims, in the order they are written;
/// `compactWire` stands between the two groups.
pub(crate) const CAPS: [&str; 5] = ["deliveryCapable", "haveCapable", "groupAckCapable", "groupAreaAckCapable", "groupTimelineAckCapable"];
/// 4348d: `groupAreaSwitchAckCapable` — it acknowledges the area switch (`_ob` → `pkt_ack`).
/// 4349: `chatSignalAckCapable` — it acknowledges a correction, a deleted message and a deleted chat.
/// 4349b: `restoreAckCapable` — it acknowledges a history restore ask and a completed restored history.
/// 4349c: `calendarResyncAckCapable` — it acknowledges the shared appointments back.
/// 4350a: `houseRelayAckCapable` — it acknowledges a Haus booking and absence.
/// 4350b: `roomTaskAckCapable` — it acknowledges a Haus room task.
/// 4350c: `shoppingAckCapable` — it acknowledges the household's shopping list.
/// 4350d: `pocketMoneyAckCapable` — it acknowledges a child's pocket money.
/// 4350e: `familyRoundAckCapable` — it acknowledges a child's family round.
pub(crate) const CAPS_AFTER_WIRE: [&str; 14] = [
    "planAckCapable",
    "spreadAckCapable",
    "attachmentAckCapable",
    "momentSmallCapable",
    "mealSuggestionCapable",
    "groupAreaSwitchAckCapable",
    "chatSignalAckCapable",
    "restoreAckCapable",
    "calendarResyncAckCapable",
    "houseRelayAckCapable",
    "roomTaskAckCapable",
    "shoppingAckCapable",
    "pocketMoneyAckCapable",
    "familyRoundAckCapable",
];

/// What goes into this side's introduction beside the identity payload.
#[derive(Debug, Clone, Copy, Default)]
pub struct IdPayloadParts<'a> {
    /// This side can speak the proven session (its store is there; 379e).
    pub signal_capable: bool,
    /// The introduction travels sealed by the proven session (3207).
    pub over_signal: bool,
    /// A further identity (3301 H4b): its name is its outward nickname.
    pub own: bool,
    /// 2943 (K MED 2): the peer may see the name.
    pub name_visible: bool,
    /// 379e: this side's signed live bundle as JSON.
    pub bundle: Option<&'a str>,
    /// 381: the stored MLS key package pool (its text).
    pub mls_pool: Option<&'a str>,
    /// The single key package from before the pool.
    pub mls_legacy: Option<&'a str>,
}

/// `sendIdHandshake`'s introduction: the identity payload with the
/// capabilities, the bundle, the name rule and the key packages. Over the
/// ECDH layer alone it carries no name and says nothing about one (3207); a
/// peer that may not see the name gets none and is told so (2943 K MED 2); a
/// further identity keeps its nickname (3301 H4b).
pub fn id_payload(identity: &str, parts: &IdPayloadParts) -> Result<String, &'static str> {
    let Some(Jv::Obj(mut p)) = Jv::parse(identity) else {
        return Err(if Jv::parse(identity).is_some() { "identity payload is not a JSON object" } else { "identity payload is no JSON" });
    };
    p.set("signalCapable", Jv::Bool(parts.signal_capable));
    for k in CAPS {
        p.set(k, Jv::Bool(true));
    }
    p.set("compactWire", Jv::Num(crate::wire::COMPACT_WIRE_VERSION as f64));
    for k in CAPS_AFTER_WIRE {
        p.set(k, Jv::Bool(true));
    }
    if let Some(bundle) = parts.bundle.filter(|b| !b.is_empty()) {
        p.set("signalBundle", Jv::parse(bundle).ok_or("bundle is no JSON")?);
    }
    if !parts.over_signal {
        p.remove("displayName");
    } else if !parts.own && !parts.name_visible {
        p.remove("displayName");
        p.set("nameWithheld", Jv::Bool(true));
    }
    // An unreadable pool gives no key packages at all — not the legacy one either.
    match parts.mls_pool.filter(|t| !t.is_empty()).map(Jv::parse) {
        Some(None) => {}
        Some(Some(Jv::Arr(pool))) if !pool.is_empty() => {
            let first = pool[0].clone();
            p.set("mlsKeyPackages", Jv::Arr(pool));
            p.set("mlsKeyPackage", first);
        }
        _ => {
            if let Some(legacy) = parts.mls_legacy.filter(|l| !l.is_empty()) {
                p.set("mlsKeyPackages", Jv::Arr(vec![Jv::s(legacy)]));
                p.set("mlsKeyPackage", Jv::s(legacy));
            }
        }
    }
    Ok(Jv::Obj(p).text())
}

/// What a peer's introduction claims, as JSON text in the web's shape
/// (`IdCaps` of `p2p-signal.ts`): each capability `true` only when it says
/// `true`; `compactWire` a whole number or 0; `nameWithheld`; the key
/// packages — the pool if it is a list, else the single one if it is truthy.
pub fn read_id_caps(text: &str) -> Result<String, &'static str> {
    let info = match Jv::parse(text) {
        Some(Jv::Obj(o)) => o,
        Some(_) => return Err("introduction is not a JSON object"),
        None => return Err("introduction is no JSON"),
    };
    let mut out = Jv::obj();
    for k in CAPS.iter().chain(CAPS_AFTER_WIRE.iter()) {
        out.set(k, Jv::Bool(matches!(info.get(k), Some(Jv::Bool(true)))));
    }
    let wire = match info.get("compactWire") {
        Some(Jv::Num(n)) if n.is_finite() && n.trunc() == *n => *n,
        _ => 0.0,
    };
    out.set("compactWire", Jv::Num(wire));
    out.set("nameWithheld", Jv::Bool(matches!(info.get("nameWithheld"), Some(Jv::Bool(true)))));
    let packages = match (info.get("mlsKeyPackages"), info.get("mlsKeyPackage")) {
        (Some(pool @ Jv::Arr(_)), _) => pool.clone(),
        (_, Some(one)) if one.truthy() => Jv::Arr(vec![one.clone()]),
        _ => Jv::Arr(Vec::new()),
    };
    out.set("keyPackages", packages);
    Ok(Jv::Obj(out).text())
}

// ── A call signal ───────────────────────────────────────────────────────────

/// The members a call signal carries, in the order they are written.
const CALL_MEMBERS: [&str; 8] = ["_t", "action", "callType", "sdp", "candidate", "restart", "reason", "nonce"];

fn is_call(m: &Jv) -> bool {
    m.get("_t").is_some_and(|t| t.is_str("call")) && matches!(m.get("action"), Some(Jv::Str(_)))
}

/// A call signal (its JSON text) as it goes into the sealed frame: its known
/// members in a fixed order, nothing else.
pub fn call_signal_text(signal: &str) -> Result<String, &'static str> {
    let Some(Jv::Obj(m)) = Jv::parse(signal).filter(is_call) else { return Err("not a call signal") };
    let mut out = Jv::obj();
    for k in CALL_MEMBERS {
        if let Some(v) = m.get(k) {
            out.set(k, v.clone());
        }
    }
    Ok(Jv::Obj(out).text())
}

/// An opened call frame's text read as a call signal (its JSON text in the
/// written order); `None` when it is none. A member of the wrong type counts
/// as absent; an unknown action passes (older versions ignore it).
pub fn read_call_signal(text: &str) -> Option<String> {
    let Jv::Obj(m) = Jv::parse(text).filter(is_call)? else { return None };
    let mut out = Jv::obj();
    out.set("_t", Jv::s("call"));
    out.set("action", m.get("action")?.clone());
    let kept = |k: &str, v: &Jv| match k {
        "callType" => v.is_str("audio") || v.is_str("video"),
        "sdp" | "nonce" => matches!(v, Jv::Str(_)),
        "candidate" => v.is_obj(),
        "restart" => matches!(v, Jv::Bool(true)),
        "reason" => v.is_str("rejected"),
        _ => false,
    };
    for k in &CALL_MEMBERS[2..] {
        if let Some(v) = m.get(k).filter(|v| kept(k, v)) {
            out.set(k, v.clone());
        }
    }
    Some(Jv::Obj(out).text())
}

// ── The house call's SDP/ICE (448bs) ────────────────────────────────────────

const IV: usize = 12;

/// Seals an SDP or a candidate's JSON under this side's call key:
/// `{"v":1,"iv","ct"}`, AES-GCM, a fresh IV.
pub fn seal_house_signal(key: &[u8], plaintext: &str) -> crypto::Result<String> {
    seal_house_signal_with(key, plaintext, &crypto::random::<IV>()?)
}

/// [`seal_house_signal`] with the IV given — for vectors only.
pub fn seal_house_signal_with(key: &[u8], plaintext: &str, iv: &[u8; IV]) -> crypto::Result<String> {
    let ct = crypto::aes_gcm_encrypt(key, iv, b"", plaintext.as_bytes())?;
    Ok(format!("{{\"v\":1,\"iv\":{},\"ct\":{}}}", js(&crypto::b64(iv)), js(&crypto::b64(&ct))))
}

/// Opens a sealed SDP/ICE (its JSON text) with the sender's call key. `iv`
/// and `ct` are read with the browser's forgiving `atob`, the text as
/// `TextDecoder` reads it (bad UTF-8 → U+FFFD, one leading byte order mark
/// dropped); the version is not read, as the web never did.
pub fn open_house_signal(key: &[u8], sealed: &str) -> crypto::Result<String> {
    let s = Jv::parse(sealed).ok_or(CryptoError::Input("sealed signal is no JSON"))?;
    let b64 = |k: &str| str_of(s.get(k)).and_then(|t| crate::js::atob(&t)).ok_or(CryptoError::Input("sealed signal base64"));
    let (iv, ct) = (b64("iv")?, b64("ct")?);
    let plain = crypto::aes_gcm_decrypt(key, &iv, b"", &ct)?;
    let body = plain.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(&plain[..]);
    Ok(String::from_utf8_lossy(body).into_owned())
}

/// A house call frame's sealed body (the object's JSON text) as a member.
/// There is no plain body (3887): SDP and ICE carry the device's addresses.
fn sealed_member(key: &str, sealed: &str) -> crypto::Result<String> {
    Ok(format!("\"{key}\":{}", parse_obj(sealed).ok_or(CryptoError::Input("sealed signal is no JSON object"))?.text()))
}

fn space_id(id: Option<&str>) -> String {
    id.map(js).unwrap_or_else(|| "null".into())
}

/// `space_call_sdp` to one member, sealed.
pub fn house_sdp_frame(space: Option<&str>, target: &str, kind: SdpKind, sealed: &str) -> crypto::Result<String> {
    Ok(format!(
        "{{\"type\":\"space_call_sdp\",\"spaceId\":{},\"targetId\":{},\"sdpType\":\"{}\",{}}}",
        space_id(space),
        js(target),
        kind.name(),
        sealed_member("sealedSdp", sealed)?
    ))
}

/// `space_call_ice` to one member, sealed.
pub fn house_ice_frame(space: Option<&str>, target: &str, sealed: &str) -> crypto::Result<String> {
    Ok(format!(
        "{{\"type\":\"space_call_ice\",\"spaceId\":{},\"targetId\":{},{}}}",
        space_id(space),
        js(target),
        sealed_member("sealedCandidate", sealed)?
    ))
}

/// A member's SDP or ICE as the house call reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HouseSignal {
    /// `sealed` is the object's JSON text, opened with the sender's key.
    Sdp { from: String, kind: SdpKind, sealed: String },
    Ice { from: String, sealed: String },
    Refused(String),
}

/// `space_call_sdp` / `space_call_ice` read (their JSON text). A sealed body
/// is any object or list (it is opened with the sender's key). A plain SDP or
/// candidate is refused (3887): one the server slipped into an E2EE call would
/// take its setup — the device's addresses — out of the seal.
pub fn read_house_signal(text: &str) -> HouseSignal {
    let refused = |r: &str| HouseSignal::Refused(r.into());
    let Some(m) = parse_obj(text) else { return refused("not an object") };
    let ty = m.get("type");
    let ice = ty.is_some_and(|t| t.is_str("space_call_ice"));
    if !ice && !ty.is_some_and(|t| t.is_str("space_call_sdp")) {
        return refused("not a house call signal");
    }
    let Some(from) = str_of(m.get("fromId")) else { return refused("without fromId") };
    if ice {
        if !is_object_like(m.get("sealedCandidate")) {
            return refused("ice without sealed candidate");
        }
        return HouseSignal::Ice { from, sealed: m.get("sealedCandidate").expect("checked").text() };
    }
    let Some(kind) = str_of(m.get("sdpType")).as_deref().and_then(SdpKind::from_name) else { return refused("sdp type") };
    if !is_object_like(m.get("sealedSdp")) {
        return refused("sdp without sealed body");
    }
    HouseSignal::Sdp { from, kind, sealed: m.get("sealedSdp").expect("checked").text() }
}
