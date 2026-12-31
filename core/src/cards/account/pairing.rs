//! The device pairing guards of card 2 (2.5.x „Gerät per QR koppeln", 1301u,
//! 1301ab, 1989s/1989y, 580/582c/876y), moved into the core from
//! `src/app/lib/pairing-ack-proof.ts`, `src/app/lib/pairing-code-gate.ts` and
//! `src/app/lib/device-pairing.ts` (3642o). The web's files are adapters over
//! this since; this file keeps the rules and their reasons.
//!
//! What stays on the web: drawing the nonce and the short code (the platform's
//! randomness; card 13's vault pairing draws a code synchronously, before the
//! cards module may stand), sealing and opening the anchor (the device's
//! opening key), the relay, the events and the waiters, signing the joined
//! key with the device's own — possibly non-extractable — key and checking
//! that signature (`verifyAnyIdentitySignature`), building the device code
//! (the seal key is the platform's) and the old JSON code (WebCrypto's JWK
//! import rules).
//!
//! **Runtime only.** Nothing here is stored: a nonce is a secret between this
//! device and the target and has no business on the disk („Die Zahl lebt nur
//! im Speicher dieser Seite"), and the anchors a pairing screen collects live
//! as long as the screen. Reloading the page drops both — and with them the
//! waiter that could have reported a success, so that is no loss (1301aq).
//!
//! **Texts at the border.** A received anchor and the answers that hand an
//! object back to the web (the opened anchor, the picked anchor, the read
//! device code) cross as JSON TEXT: the web keeps their member order and any
//! half surrogate pair a sender put in, exactly as `JSON.parse` gave them.

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use crate::crypto::{self, P256Public};
use crate::formats::account::{device_id, device_id_self_certifies, joined_key_proof_data, normalized_id, public_from_jwk, verify_any_identity_signature};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

// ── the table ───────────────────────────────────────────────────────────────

/// TS `PAIR_CODE_CHARSET`: the alphabet of Code A at the Nest, without 0/O
/// and 1/I — easy to type off a screen.
pub const PAIR_CODE_CHARSET: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/// TS `PAIR_CODE_LENGTH`. 32^6 ≈ 1.07 billion codes.
pub const PAIR_CODE_LENGTH: usize = 6;
/// TS `MAX_COLLECTED_ANCHORS`: an attacker may send anchors with any codes,
/// hoping one fits what the person types; with at most this many collected
/// the chance stays below 1 in 60 million. A full inbox drops its OLDEST —
/// a real anchor can then be pushed out and the pairing fails: a nuisance,
/// not a takeover; the person pairs again.
pub const MAX_COLLECTED_ANCHORS: usize = 16;
/// TS `PAIR_ACK_TIMEOUT_MS`: how long the pairing device waits for the ack.
/// Up to 1301ab it was 20 s; since the person reads the code and types it on
/// the other device it is the Nest's 3 minutes (Code A). The wider window for
/// a forged ack is carried by the proof since 1301u, not by the shortness.
pub const PAIR_ACK_TIMEOUT_MS: u64 = 180_000;
/// TS `MAX_NONCES_PER_TARGET`: pairing twice with the same device leaves two
/// anchors with two codes at the target (1301ab); if the person types the
/// first one, the ack proves the FIRST nonce. With one remembered nonce a
/// pairing that worked would stand as unconfirmed — so the last four count.
pub const MAX_NONCES_PER_TARGET: usize = 4;
pub const DEVICE_ADD_ACK_DOMAIN: &str = "aregoland/device-add-ack/v1";
pub const NEST_PAIR_ACK_DOMAIN: &str = "aregoland/nest-pair-ack/v1";
/// 1989s: the second statement of the same ack — under WHICH id the new
/// device really joined. The proof above binds the id of the QR, the
/// onboarding identity the device throws away when it joins; the new id would
/// stand unproven in the frame and a relay could swap it, so the pairing
/// device would write a device into its roster that never exists, and the
/// child-to-guardian queue would never empty again (cover 1989). Computed
/// over the same nonce from the anchor — no new secret, no new way.
pub const DEVICE_ADD_JOINED_DOMAIN: &str = "aregoland/device-add-joined/v1";
/// TS `ANCHOR_VERSION` of the sealed account anchor.
const ANCHOR_VERSION: f64 = 1.0;
/// What the web throws for an anchor that opened but is none.
pub const BAD_ANCHOR: &str = "device_pairing_bad_anchor";

/// TS `PairingKind`: which ack a nonce waits for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Device,
    Nest,
}

impl Kind {
    fn parse(s: &str) -> Result<Kind, String> {
        match s {
            "device" => Ok(Kind::Device),
            "nest" => Ok(Kind::Nest),
            other => Err(format!("pairing: no kind {other:?}")),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Kind::Device => "device",
            Kind::Nest => "nest",
        }
    }

    fn domain(self) -> &'static str {
        match self {
            Kind::Device => DEVICE_ADD_ACK_DOMAIN,
            Kind::Nest => NEST_PAIR_ACK_DOMAIN,
        }
    }
}

// ── the part ────────────────────────────────────────────────────────────────

/// The nonces this page laid into anchors, and the anchors its pairing
/// screens collected.
#[derive(Debug, Default)]
pub struct Pairing {
    /// `<kind>:<normalised target>` → the nonces, oldest first (the last four).
    nonces: BTreeMap<String, Vec<String>>,
    /// One inbox per pairing screen (TS `new AnchorInbox()`), oldest first.
    inboxes: BTreeMap<u64, Vec<Jv>>,
    next_inbox: u64,
}

/// The read model: the table the pairing screens and both platforms share.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingRead {
    pub code_charset: &'static str,
    pub code_length: usize,
    pub max_anchors: usize,
    pub ack_timeout_ms: u64,
    pub max_nonces: usize,
    pub domains: Domains,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct Domains {
    pub device: &'static str,
    pub nest: &'static str,
    pub joined: &'static str,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `rememberAckNonce`.
    Remember { kind: Kind, target: String, nonce: String },
    /// TS `forgetAckNonce`.
    Forget { kind: Kind, target: String },
    /// TS `new AnchorInbox()` at its first `add`: a new inbox, its number.
    InboxOpen,
    /// TS `AnchorInbox.add`; `anchor` is the received anchor's JSON text.
    InboxAdd { inbox: u64, anchor: String },
    /// TS `AnchorInbox.clear` — the inbox is gone afterwards.
    InboxClear { inbox: u64 },
    /// The marker half of TS `markDeviceNeedsInitialSnapshot` (607g): this
    /// device joined and holds nothing yet; its own-device sync asks for the
    /// first full state until it came. Native only — the web writes it itself.
    #[cfg(not(target_arch = "wasm32"))]
    Joined,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `judgeAck` → "accept" | "reject".
    JudgeAck { kind: Kind, scanner: String, target: String, proof: Value },
    /// TS `judgeJoinedId` → "accept" | "reject".
    JudgeJoined { scanner: String, qr_target: String, joined: String, proof: Value },
    /// TS `ackProof`; refused where WebCrypto or `atob` threw.
    AckProof { domain: String, nonce: String, scanner: String, target: String },
    /// TS `joinedKeyProofData`.
    JoinedKeyData { scanner: String, qr_target: String, joined: String },
    /// TS `joinedKeyHolds` (1989y, 3906d): the joined device's `key_proof` is
    /// its key's signature over `joinedKeyProofData` — read with the strict
    /// DER of 3642ag item 7 where it is a WebAuthn hull.
    JoinedHolds { scanner: String, qr_target: String, joined: String, key: Value, proof: Value },
    /// TS `normalizedId`.
    NormalizedId { id: String },
    /// TS `normalizePairCode` (the caller has made the input a string).
    NormalizeCode { input: String },
    /// TS `AnchorInbox` `size`/`hasCoded`/`hasLegacy`/`onlyLegacy`.
    Inbox { inbox: u64 },
    /// TS `AnchorInbox.pick` → `{kind, anchor?}` (the anchor as JSON text).
    Pick { inbox: u64, typed: String },
    /// TS `decodeReceivedAccountAnchor` after opening: the record as JSON text.
    ReadAnchor { plain: String },
    /// TS `parseCompactDeviceAddBody`: the device code as JSON text, or null.
    DeviceCode { body: String },
}

// ── reading the wire ────────────────────────────────────────────────────────

fn take(v: Value, tag: &str, what: &'static str) -> Result<(String, Map<String, Value>), String> {
    let Value::Object(mut m) = v else { return Err(format!("{what}: expected an object")) };
    match m.remove(tag) {
        Some(Value::String(t)) => Ok((t, m)),
        Some(_) => Err(format!("{what}: `{tag}` is no string")),
        None => Err(format!("{what}: missing field `{tag}`")),
    }
}

fn whole(m: &mut Members, k: &str) -> Result<u64, String> {
    let n = m.number(k)?;
    if n >= 0.0 && n.fract() == 0.0 && n < 9.007_199_254_740_992e15 {
        Ok(n as u64)
    } else {
        Err(format!("pairing: `{k}` is no inbox number"))
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, rest) = take(v, "op", "pairing action")?;
        let mut m = Members::object(Value::Object(rest), "pairing action")?;
        let a = match op.as_str() {
            "remember" => Action::Remember { kind: Kind::parse(&m.string("kind")?)?, target: m.string("target")?, nonce: m.string("nonce")? },
            "forget" => Action::Forget { kind: Kind::parse(&m.string("kind")?)?, target: m.string("target")? },
            "inboxOpen" => Action::InboxOpen,
            "inboxAdd" => Action::InboxAdd { inbox: whole(&mut m, "inbox")?, anchor: m.string("anchor")? },
            "inboxClear" => Action::InboxClear { inbox: whole(&mut m, "inbox")? },
            #[cfg(not(target_arch = "wasm32"))]
            "joined" => Action::Joined,
            other => return Err(format!("pairing action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut rest) = take(v, "q", "pairing question")?;
        // The proof is any value the frame carried (a missing one is `undefined`).
        let proof = rest.remove("proof");
        let judged = matches!(q.as_str(), "judgeAck" | "judgeJoined" | "joinedHolds");
        if proof.is_some() && !judged {
            return Err("pairing question: unknown field `proof`".into());
        }
        let proof = proof.unwrap_or(Value::Null);
        let mut m = Members::object(Value::Object(rest), "pairing question")?;
        let out = match q.as_str() {
            "judgeAck" => Query::JudgeAck { kind: Kind::parse(&m.string("kind")?)?, scanner: m.string("scanner")?, target: m.string("target")?, proof },
            "judgeJoined" => Query::JudgeJoined { scanner: m.string("scanner")?, qr_target: m.string("qrTarget")?, joined: m.string("joined")?, proof },
            "ackProof" => Query::AckProof { domain: m.string("domain")?, nonce: m.string("nonce")?, scanner: m.string("scanner")?, target: m.string("target")? },
            "joinedKeyData" => Query::JoinedKeyData { scanner: m.string("scanner")?, qr_target: m.string("qrTarget")?, joined: m.string("joined")? },
            "joinedHolds" => Query::JoinedHolds {
                scanner: m.string("scanner")?,
                qr_target: m.string("qrTarget")?,
                joined: m.string("joined")?,
                key: m.value("key").unwrap_or(Value::Null),
                proof,
            },
            "normalizedId" => Query::NormalizedId { id: m.string("id")? },
            "normalizeCode" => Query::NormalizeCode { input: m.string("input")? },
            "inbox" => Query::Inbox { inbox: whole(&mut m, "inbox")? },
            "pick" => Query::Pick { inbox: whole(&mut m, "inbox")?, typed: m.string("typed")? },
            "readAnchor" => Query::ReadAnchor { plain: m.string("plain")? },
            "deviceCode" => Query::DeviceCode { body: m.string("body")? },
            other => return Err(format!("pairing question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the rules ───────────────────────────────────────────────────────────────

fn nonce_key(kind: Kind, target: &str) -> String {
    format!("{}:{}", kind.name(), normalized_id(target))
}

/// `atob` after the web's base64url → base64 step (`-`→`+`, `_`→`/`, padded
/// to a multiple of four): the browser's forgiving base64 — ASCII white space
/// dropped, one or two `=` at the end of a multiple of four taken off, the
/// bits left over after the last whole byte ignored. `None` where `atob`
/// throws.
fn atob_url(s: &str) -> Option<Vec<u8>> {
    let mut t: Vec<u16> = s.encode_utf16().map(|u| match u {
        0x2D => 0x2B,
        0x5F => 0x2F,
        u => u,
    }).collect();
    // `'==='.slice((s.length + 3) % 4)` and `'='.repeat((4 - len % 4) % 4)`
    // are the same padding: by the length in UTF-16 units, before white space
    // is dropped.
    let pad = (4 - t.len() % 4) % 4;
    t.extend(std::iter::repeat_n(0x3D, pad));
    t.retain(|&u| !matches!(u, 0x09 | 0x0A | 0x0C | 0x0D | 0x20));
    if t.len() % 4 == 0 {
        if t.ends_with(&[0x3D, 0x3D]) {
            t.truncate(t.len() - 2);
        } else if t.ends_with(&[0x3D]) {
            t.truncate(t.len() - 1);
        }
    }
    if t.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(t.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for u in t {
        let v = match u {
            0x41..=0x5A => u - 0x41,
            0x61..=0x7A => u - 0x61 + 26,
            0x30..=0x39 => u - 0x30 + 52,
            0x2B => 62,
            0x2F => 63,
            _ => return None,
        } as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// TS `ackProof`: `base64url(HMAC-SHA-256(key = the nonce's bytes,
/// utf8(domain "|" norm(scanner) "|" norm(target))))`. The nonce went sealed
/// to the target only, so only the target can form this. HMAC and not the
/// nonce itself: the ack travels in clear over the server; sending the nonce
/// back would show it, the HMAC says nothing about it and binds both ids too
/// — an ack for A is none for B. An empty key WebCrypto refuses, so does this.
pub fn ack_proof(domain: &str, nonce: &str, scanner: &str, target: &str) -> Option<String> {
    let key = atob_url(nonce).filter(|k| !k.is_empty())?;
    let msg = format!("{domain}|{}|{}", normalized_id(scanner), normalized_id(target));
    Some(crypto::b64url(&crypto::hmac_sha256(&key, &[msg.as_bytes()])))
}

/// `a === b` over UTF-16 units, without stopping at the first difference.
fn same_text(a: &str, b: &str) -> bool {
    let (a, b): (Vec<u16>, Vec<u16>) = (a.encode_utf16().collect(), b.encode_utf16().collect());
    a.len() == b.len() && a.iter().zip(&b).fold(0u16, |d, (x, y)| d | (x ^ y)) == 0
}

/// Pinned since 1301aq (the transition of 1301u is over — the proof is in
/// the built-in bundle of the last releases, the web, the OTA bundle and the
/// Nest node, measured in the content): a proof is there AND one nonce
/// remembered here fits → accept; everything else → reject. „Everything
/// else" includes a missing proof and an unknown nonce: after a reload the
/// waiter that could report success is gone with the nonce, so that is no
/// real loss. In doubt the safe state stands (**P16**): „not confirmed yet"
/// instead of a success nobody proved.
fn proof_fits(domain: &str, nonces: &[String], scanner: &str, target: &str, proof: &Value) -> bool {
    let Value::String(proof) = proof else { return false };
    if proof.is_empty() || nonces.is_empty() || scanner.is_empty() {
        return false;
    }
    nonces.iter().any(|n| ack_proof(domain, n, scanner, target).is_some_and(|want| same_text(&want, proof)))
}

/// TS `normalizePairCode`: what the person types, in the code's form — upper
/// case, only the alphabet's characters, at most six.
pub fn normalize_code(input: &str) -> String {
    input.to_uppercase().chars().filter(|c| PAIR_CODE_CHARSET.contains(*c)).take(PAIR_CODE_LENGTH).collect()
}

/// The anchor's code as the inbox reads it: JavaScript truthiness says
/// whether it has one; only a string can match.
fn code_of(anchor: &Jv) -> Option<&Jv> {
    anchor.get("pairCode")
}

fn coded(anchor: &Jv) -> bool {
    code_of(anchor).is_some_and(Jv::truthy)
}

fn flags(list: &[Jv]) -> Value {
    let has_coded = list.iter().any(coded);
    json!({
        "size": list.len(),
        "hasCoded": has_coded,
        // At least one anchor without a code — also beside coded ones (those
        // may be a stranger's).
        "hasLegacy": list.iter().any(|a| !coded(a)),
        "onlyLegacy": !list.is_empty() && !has_coded,
    })
}

/// TS `AnchorInbox.pick`. THE RACE IS NOT WON, IT IS RESOLVED: up to 1301ab
/// the first anchor decided, an attacker only had to be faster and the real
/// one after it was dropped. Now the device COLLECTS anchors and takes the one
/// whose code the person types — only the real pairing device shows it. NO
/// SOFT TRANSITION: an anchor WITHOUT a code (a pairing device on an old
/// version) is never taken; the safe state stays (**P16**) and the screen says
/// why and who resolves it (**P14**).
fn pick(list: &[Jv], typed: &str) -> Value {
    if list.is_empty() {
        return json!({ "kind": "empty" });
    }
    if !list.iter().any(coded) {
        return json!({ "kind": "only-legacy" });
    }
    let code = normalize_code(typed);
    if code.len() != PAIR_CODE_LENGTH {
        return json!({ "kind": "no-match" });
    }
    // Newest to oldest: the same code twice (one pairing device sending again)
    // means the youngest anchor counts.
    for a in list.iter().rev() {
        if let Some(Jv::Str(c)) = code_of(a) {
            let want = u16s(&code);
            if c.len() == want.len() && c.iter().zip(&want).fold(0u16, |d, (x, y)| d | (x ^ y)) == 0 {
                return json!({ "kind": "match", "anchor": a.text() });
            }
        }
    }
    json!({ "kind": "no-match" })
}

/// TS `decodeReceivedAccountAnchor` after the opening: `JSON.parse`, then the
/// version and the hash must be there; the rest is optional and additive.
fn read_anchor(plain: &str) -> Result<String, CoreError> {
    let rec = Jv::parse(plain).ok_or(CoreError::Refused(BAD_ANCHOR))?;
    if !rec.truthy() {
        return Err(CoreError::Refused(BAD_ANCHOR));
    }
    let v_ok = matches!(rec.get("v"), Some(Jv::Num(n)) if *n == ANCHOR_VERSION);
    let hash = match rec.get("eudi_hash") {
        Some(Jv::Str(h)) if !h.is_empty() => h.clone(),
        _ => return Err(CoreError::Refused(BAD_ANCHOR)),
    };
    if !v_ok {
        return Err(CoreError::Refused(BAD_ANCHOR));
    }
    // The account secret (662) — a guardian's anchor for a child's new phone
    // carries none (876): the guardian does not hold it and must not.
    let secret = match rec.get("account_secret") {
        Some(Jv::Str(s)) if !trim(s).is_empty() => Jv::Str(s.clone()),
        _ => Jv::Null,
    };
    // 876: a child device's guardians travel along — only witnessed ones
    // (guardian-witness.ts); absent (self pairing, old sender) the list is empty.
    let guardians = match rec.get("guardian_ids") {
        Some(Jv::Arr(items)) => items.iter().filter(|g| matches!(g, Jv::Str(s) if !s.is_empty())).cloned().collect(),
        _ => Vec::new(),
    };
    // 1301u: the nonce the ack proves its sender with.
    let nonce = match rec.get("ack_nonce") {
        Some(Jv::Str(n)) if !n.is_empty() => Jv::Str(n.clone()),
        _ => Jv::Null,
    };
    // 1301ab: the short code, taken only in its form — an anchor with a broken
    // code counts as one without, and that one is never taken.
    let code = match rec.get("pair_code") {
        Some(Jv::Str(c)) if c.len() == PAIR_CODE_LENGTH && c.iter().all(|u| *u < 0x80 && PAIR_CODE_CHARSET.as_bytes().contains(&(*u as u8))) => Jv::Str(c.clone()),
        _ => Jv::Null,
    };
    let mut out = JsObject::new();
    out.set("eudiHash", Jv::Str(hash));
    out.set("accountSecret", secret);
    out.set("guardianIds", Jv::Arr(guardians));
    out.set("ackNonce", nonce);
    out.set("pairCode", code);
    // 2941cq: raw — `takeIncomingAccountProof` checks it when the anchor is taken.
    out.set("proofFp", rec.get("proof_fp").cloned().unwrap_or(Jv::Null));
    Ok(Jv::Obj(out).text())
}

/// TS `jwkFromRawPoint`: 65 bytes `0x04 | X | Y` → the public JWK as the app
/// writes it; anything else is none. No curve check here — that is the
/// identity key's import, below.
fn jwk_from_raw(raw: &[u8]) -> Option<Jv> {
    if raw.len() != 65 || raw[0] != 0x04 {
        return None;
    }
    let mut o = JsObject::new();
    o.set("kty", Jv::s("EC"));
    o.set("crv", Jv::s("P-256"));
    o.set("x", Jv::s(&crypto::b64url(&raw[1..33])));
    o.set("y", Jv::s(&crypto::b64url(&raw[33..65])));
    o.set("ext", Jv::Bool(true));
    o.set("key_ops", Jv::Arr(vec![Jv::s("verify")]));
    Some(Jv::Obj(o))
}

/// TS `parseCompactDeviceAddBody`: `<deviceId>:<raw point b64url>`, since 876y
/// optionally `:<seal point b64url>` from a device whose identity key is
/// hardware (no ECDH with it — the anchor is sealed to the seal key). The
/// self-certification checks EXACTLY the identity key (the device id is its
/// fingerprint, so no foreign key can be slipped under an id); the seal key
/// is envelope material and proves nothing. A third part that is there but
/// empty, unreadable or no point of P-256 refuses the whole code (4476eu): the
/// code was cut off while copying, and without its seal key the anchor would
/// be sealed to a key the device cannot open.
fn device_code(body: &str) -> Option<String> {
    let parts: Vec<&str> = body.split(':').collect();
    if parts.len() != 2 && parts.len() != 3 {
        return None;
    }
    let (id, key) = (parts[0], parts[1]);
    if id.is_empty() || key.is_empty() {
        return None;
    }
    let raw = atob_url(key)?;
    let jwk = jwk_from_raw(&raw)?;
    // The import checks that the point lies on P-256 — a forged point fails here.
    let public = P256Public::from_raw(&raw).ok()?;
    if !device_id_self_certifies(&device_id(&public), id) {
        return None;
    }
    let seal = match parts.get(2) {
        None => None,
        Some(part) => {
            let raw = atob_url(part)?;
            P256Public::from_raw(&raw).ok()?;
            Some(jwk_from_raw(&raw)?)
        }
    };
    let mut o = JsObject::new();
    o.set("deviceId", Jv::s(id));
    o.set("publicKeyJwk", jwk);
    if let Some(seal) = seal {
        o.set("sealPublicKeyJwk", seal);
    }
    Some(Jv::Obj(o).text())
}

impl Pairing {
    pub fn read(&self, _cx: &Context) -> PairingRead {
        PairingRead {
            code_charset: PAIR_CODE_CHARSET,
            code_length: PAIR_CODE_LENGTH,
            max_anchors: MAX_COLLECTED_ANCHORS,
            ack_timeout_ms: PAIR_ACK_TIMEOUT_MS,
            max_nonces: MAX_NONCES_PER_TARGET,
            domains: Domains { device: DEVICE_ADD_ACK_DOMAIN, nest: NEST_PAIR_ACK_DOMAIN, joined: DEVICE_ADD_JOINED_DOMAIN },
        }
    }

    fn inbox(&self, n: u64) -> &[Jv] {
        self.inboxes.get(&n).map(Vec::as_slice).unwrap_or(&[])
    }

    pub fn query(&self, _cx: &Context, q: Query) -> Result<Value, CoreError> {
        Ok(match q {
            Query::JudgeAck { kind, scanner, target, proof } => {
                let nonces = self.nonces.get(&nonce_key(kind, &target)).map(Vec::as_slice).unwrap_or(&[]);
                verdict(proof_fits(kind.domain(), nonces, &scanner, &target, &proof))
            }
            Query::JudgeJoined { scanner, qr_target, joined, proof } => {
                // Checked against the nonces remembered for the QR target (there
                // is no other), but in the own domain and over the NEW id. A
                // missing proof is no attack but an older app: the caller then
                // writes nothing and everything stays as before (**S15**, **P18**).
                let nonces = self.nonces.get(&nonce_key(Kind::Device, &qr_target)).map(Vec::as_slice).unwrap_or(&[]);
                verdict(!joined.is_empty() && proof_fits(DEVICE_ADD_JOINED_DOMAIN, nonces, &scanner, &joined, &proof))
            }
            Query::AckProof { domain, nonce, scanner, target } => {
                Value::String(ack_proof(&domain, &nonce, &scanner, &target).ok_or(CoreError::Refused("ack-nonce"))?)
            }
            Query::JoinedKeyData { scanner, qr_target, joined } => Value::String(joined_key_proof_data(&scanner, &qr_target, &joined)),
            // A key that does not read as a P-256 public key, or a proof that is
            // no text, holds nothing — as WebCrypto's import and the web's
            // `typeof` check refused them.
            Query::JoinedHolds { scanner, qr_target, joined, key, proof } => {
                let holds = match (public_from_jwk(&key), proof.as_str()) {
                    (Some(k), Some(sig)) => verify_any_identity_signature(&k, sig, &joined_key_proof_data(&scanner, &qr_target, &joined)),
                    _ => false,
                };
                Value::Bool(holds)
            }
            Query::NormalizedId { id } => Value::String(normalized_id(&id)),
            Query::NormalizeCode { input } => Value::String(normalize_code(&input)),
            Query::Inbox { inbox } => flags(self.inbox(inbox)),
            Query::Pick { inbox, typed } => pick(self.inbox(inbox), &typed),
            Query::ReadAnchor { plain } => Value::String(read_anchor(&plain)?),
            Query::DeviceCode { body } => device_code(&body).map(Value::String).unwrap_or(Value::Null),
        })
    }

    pub fn act(&mut self, cx: &Context, a: Action) -> Result<Value, CoreError> {
        Ok(match a {
            Action::Remember { kind, target, nonce } => {
                let list = self.nonces.entry(nonce_key(kind, &target)).or_default();
                list.push(nonce);
                let over = list.len().saturating_sub(MAX_NONCES_PER_TARGET);
                list.drain(..over);
                Value::Null
            }
            Action::Forget { kind, target } => {
                self.nonces.remove(&nonce_key(kind, &target));
                Value::Null
            }
            Action::InboxOpen => {
                self.next_inbox += 1;
                self.inboxes.insert(self.next_inbox, Vec::new());
                json!(self.next_inbox)
            }
            Action::InboxAdd { inbox, anchor } => {
                // Deliberately WITHOUT replacing per sender: `from` stands in
                // the frame, and whoever can forge it would otherwise clear the
                // real anchor away. A repeated send carries a new code anyway;
                // the old one stays and does no harm — the cap holds the memory.
                let anchor = Jv::parse(&anchor).ok_or_else(|| CoreError::Format("pairing: the anchor is no JSON".into()))?;
                let list = self.inboxes.get_mut(&inbox).ok_or(CoreError::Refused("no-such-inbox"))?;
                list.push(anchor);
                let over = list.len().saturating_sub(MAX_COLLECTED_ANCHORS);
                list.drain(..over);
                Value::Null
            }
            Action::InboxClear { inbox } => {
                self.inboxes.remove(&inbox);
                Value::Null
            }
            #[cfg(not(target_arch = "wasm32"))]
            Action::Joined => json!(crate::transport::sync::mark_device_needs_initial_snapshot(cx.store.as_ref()).is_ok()),
        })
    }
}

fn verdict(accept: bool) -> Value {
    Value::String(if accept { "accept" } else { "reject" }.into())
}
