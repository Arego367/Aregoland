//! Who a device is and what it proves (N2, 3642k) — byte for byte what the
//! web app derives, signs and checks. Vectors:
//! `native/shared/generated/vectors/account.json` (web) and
//! `account-core.json` (core).
//!
//! ```text
//! device id (TS src/app/auth/crypto.ts `deriveDeviceIdFromJwk`, 329a/376):
//!   lowercase hex of SHA-256(raw P-256 point, 65 bytes)[0..12]        24 characters
//!   self-certifies (learned-identity-keys.ts, 1949): both ids without a leading
//!   "AC-" (any case) and every "-", lower case; the claimed one 24 hex and equal
//!
//! identity signature (crypto.ts `signData` / `verifyAnyIdentitySignature`, 1074a):
//!   software / Android keystore = base64( ECDSA-P256-SHA256(utf8(data)) r ‖ s )
//!   WebAuthn = "WA1:" + base64url(JSON {s: b64u(DER sig), a: b64u(authenticatorData),
//!                                       c: b64u(clientDataJSON)})
//!     signed bytes  = authenticatorData ‖ SHA-256(clientDataJSON)
//!     clientData    = {type:"webauthn.get", challenge: b64u(SHA-256(utf8(data))), origin, crossOrigin}
//!     origin        = one of the app's (WEBAUTHN_ALLOWED_ORIGINS) or http(s)://localhost[:port]
//!     authData      = SHA-256(utf8(origin host)) (32) | flags (UP = bit 0 set) | count (4) | …
//!   `verifyData` (room messages, successions) takes the first form only.
//!
//! account key (account-key-cert.ts 1221/1559, account-key.ts 1450, card 11.36):
//!   canonical  = JSON.stringify({kty, crv, x, y})
//!   cert       = device key signs  "aregoland-account-key-cert:v1:" + canonical(account key)
//!   binding    = account key signs "aregoland-account-device-binding:v1:" + deviceId
//!   derive     = HKDF-SHA-256(ikm utf8(JWK d text), salt utf8("aregoland/account-key/derive/v1"), info utf8(info))
//!   fingerprint= the device id of the account key
//!   succession (account-key-lineage.ts 1843):
//!     "aregoland-account-key-succession:v1:" + JSON.stringify({kind, prev: canonical, next: canonical, at})
//!     signed by prev (prevSig) AND next (nextSig), both in the software form
//!
//! proof record (TS src/app/auth/account-proof-fp.ts, 2941):
//!   {v:1, fp, commit, reveals[≤ 8]}, all lowercase hex SHA-256
//!   fp     = SHA-256(utf8(source "|" normalized proof))   (pins.rs)
//!   reveal = SHA-256(utf8("aregoland/proof-renew/v1|" source "|" normalized))
//!   commit = SHA-256(utf8("aregoland/proof-commit/v1|" reveal))
//!
//! line proof (TS src/app/auth/ownership-proof.ts, 2955; checked by server.js `verifyLineSessionProof`):
//!   signature = identity signs  "aregoland/ws-session/v1|<deviceId>|<session x>|<session y>|<timestamp ms>"
//!   binding   = session key signs "aregoland/ws-bind/v1|<deviceId>|<line nonce>|<purpose>|<frame key hex or empty>"
//!
//! server frame (TS src/app/lib/server-frame-proof.ts, signaling-server/server-frame-proof.js, 1859):
//!   text "{…}" → "{…" + ',"srv":"' + hex HMAC-SHA-256(frame key (32), utf8("aregoland-server-frame:v1\n" + text)) + '"}'
//!
//! pairing ack (TS src/app/lib/pairing-ack-proof.ts, 1301u/1989s/1989y):
//!   proof  = base64url( HMAC-SHA-256(key = b64u-decoded nonce (32), utf8(domain "|" norm(scanner) "|" norm(target))) )
//!   joined = the joining device signs "aregoland/device-add-joined-key/v1|" norm(scanner) "|" norm(qr target) "|" norm(joined)
//!
//! room sender key (crypto.ts 1175c): AES-256-GCM, key = base64 of 32 bytes,
//!   {iv: base64 (12), ct: base64(ciphertext ‖ tag)} over utf8(text), no AAD
//! ```
//!
//! The JavaScript reading the formats lean on (`trim`, `TextDecoder`, `===`
//! on parsed JSON numbers) is taken from `pins.rs`. Where the browser's
//! parsers are looser than this module — `atob` takes non-canonical base64,
//! `new URL` takes percent-encoded or oddly slashed localhost origins — the
//! core refuses: it never accepts what the web app refuses.

use serde_json::{json, Value};
use zeroize::Zeroizing;

use super::pins::{self, ct_eq, json_str, js_len, text_decode, EudiProof};
use crate::crypto::{self, CryptoError, P256Public, P256Secret, Result};

// ── keys as JWK ─────────────────────────────────────────────────────────────

/// A public key from a JWK as WebCrypto imports it for `verify`: `kty` EC,
/// `crv` P-256, `x`/`y` on the curve. A JWK that carries `d` is a private
/// key, which WebCrypto refuses for `verify` — refused here too.
pub fn public_from_jwk(jwk: &Value) -> Option<P256Public> {
    if jwk["kty"] != "EC" || jwk["crv"] != "P-256" || !jwk["d"].is_null() {
        return None;
    }
    P256Public::from_jwk(jwk["x"].as_str()?, jwk["y"].as_str()?).ok()
}

/// `{kty, crv, x, y}` of a public key, as the app writes a public JWK.
pub fn public_jwk(key: &P256Public) -> Value {
    let (x, y) = key.jwk_xy();
    json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y })
}

/// TS `canonicalPublicJwk` / `canonicalAccountKeyPub` / `canonicalPub`:
/// `JSON.stringify({kty, crv, x, y})` — the one string every account-key
/// signature and comparison is over.
pub fn canonical_public_jwk(key: &P256Public) -> String {
    let (x, y) = key.jwk_xy();
    format!("{{\"kty\":\"EC\",\"crv\":\"P-256\",\"x\":{},\"y\":{}}}", json_str(&x), json_str(&y))
}

// ── device id ───────────────────────────────────────────────────────────────

/// TS `DEVICE_ID_BYTES`: 96 bits of the key's SHA-256.
pub const DEVICE_ID_BYTES: usize = 12;

/// TS `deriveDeviceIdFromJwk`: the device's address is its key's fingerprint,
/// so a server cannot put a foreign key under an id (454r).
pub fn device_id(key: &P256Public) -> String {
    crypto::hex(&crypto::sha256(&[&key.raw()])[..DEVICE_ID_BYTES])
}

fn is_hex_run(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// TS `isDeviceId`: 12 or 24 hex (any case, trimmed), or the old
/// `AC-xx(xx)-…` groups (two to four hex per group, at least two groups).
pub fn is_device_id(value: &str) -> bool {
    let v = pins::js_trim(value);
    if is_hex_run(v, 12) || is_hex_run(v, 24) {
        return true;
    }
    let Some(rest) = v.strip_prefix("AC-") else { return false };
    let groups: Vec<&str> = rest.split('-').collect();
    groups.len() >= 2 && groups.iter().all(|g| (2..=4).contains(&g.len()) && g.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// TS `deviceIdHex` / `normalizedId`: a leading `AC-` (any case) and every
/// `-` out, lower case — the form app (hex) and Nest (`AC-…`) share.
pub fn normalized_id(id: &str) -> String {
    let body = match id.get(..3) {
        Some(p) if p.eq_ignore_ascii_case("AC-") => &id[3..],
        _ => id,
    };
    body.replace('-', "").to_lowercase()
}

/// TS `deviceIdSelfCertifies`: only full 96-bit ids count (the 48-bit ones
/// are switched off with the server anchor, 374).
pub fn device_id_self_certifies(derived: &str, claimed: &str) -> bool {
    let d = normalized_id(derived);
    let c = normalized_id(claimed);
    !d.is_empty() && js_len(&c) == 24 && d == c
}

/// TS `isKeySelfCertifying`: does `key` belong to the claimed id?
pub fn key_self_certifies(claimed: &str, key: &P256Public) -> bool {
    !claimed.is_empty() && device_id_self_certifies(&device_id(key), claimed)
}

// ── identity signatures ─────────────────────────────────────────────────────

const WA1_PREFIX: &str = "WA1:";

/// TS `signData` with a software key: base64(r ‖ s) over utf8(data).
pub fn sign_data(key: &P256Secret, data: &str) -> String {
    crypto::b64(&key.sign(data.as_bytes()))
}

fn verify_raw(key: &P256Public, sig_b64: &str, data: &str) -> bool {
    match crypto::b64_decode(sig_b64) {
        Ok(sig) => key.verify(data.as_bytes(), &sig),
        Err(_) => false,
    }
}

/// TS `verifyData`: the software form only — a `WA1:` signature is refused
/// (a WebAuthn identity cannot sign every message without a touch, 1175a).
pub fn verify_data(key: &P256Public, signature: &str, data: &str) -> bool {
    !signature.starts_with(WA1_PREFIX) && verify_raw(key, signature, data)
}

/// TS `verifyAnyIdentitySignature`: the software / keystore form and the
/// WebAuthn hull `WA1:` (a guardian may sign with a hardware key, 297).
pub fn verify_any_identity_signature(key: &P256Public, signature: &str, data: &str) -> bool {
    match signature.strip_prefix(WA1_PREFIX) {
        Some(body) => verify_webauthn_assertion(key, body, data),
        None => verify_raw(key, signature, data),
    }
}

/// The challenge a WebAuthn authenticator signs for `data`: SHA-256(utf8(data)).
pub fn webauthn_challenge(data: &str) -> [u8; 32] {
    crypto::sha256(&[data.as_bytes()])
}

/// The `WA1:` text around what a platform authenticator hands back (the
/// native shell holds the authenticator; the hull is the core's).
pub fn encode_wa1(der_signature: &[u8], authenticator_data: &[u8], client_data_json: &[u8]) -> String {
    let payload = format!(
        "{{\"s\":\"{}\",\"a\":\"{}\",\"c\":\"{}\"}}",
        crypto::b64url(der_signature),
        crypto::b64url(authenticator_data),
        crypto::b64url(client_data_json)
    );
    format!("{WA1_PREFIX}{}", crypto::b64url(payload.as_bytes()))
}

/// TS `base64UrlToBuffer` (crypto.ts): `-`/`_` mapped, padding added, read
/// as base64 — canonical only (the browser's `atob` is looser).
fn b64url_loose(s: &str) -> Option<Vec<u8>> {
    let mut t: String = s.chars().map(|c| match c { '-' => '+', '_' => '/', c => c }).collect();
    t.push_str(&"=".repeat((4 - s.len() % 4) % 4));
    crypto::b64_decode(&t).ok()
}

fn parse_json_bytes(bytes: &[u8]) -> Option<Value> {
    serde_json::from_str(&text_decode(bytes)).ok()
}

/// The `WA1:` body against `key` and `data` (TS `verifyWebAuthnAssertion`,
/// the port of server.js): challenge = SHA-256(data), the RP checks, the DER
/// signature over authenticatorData ‖ SHA-256(clientDataJSON).
fn verify_webauthn_assertion(key: &P256Public, body: &str, data: &str) -> bool {
    let check = || -> Option<bool> {
        let payload = parse_json_bytes(&b64url_loose(body)?)?;
        let sig_der = b64url_loose(payload["s"].as_str()?)?;
        let auth_data = b64url_loose(payload["a"].as_str()?)?;
        let client_data_json = b64url_loose(payload["c"].as_str()?)?;
        let client_data = parse_json_bytes(&client_data_json)?;
        if client_data["type"] != "webauthn.get" {
            return Some(false);
        }
        let challenge = b64url_loose(client_data["challenge"].as_str()?)?;
        if !ct_eq(&challenge, &webauthn_challenge(data)) || !webauthn_rp_checks_pass(&auth_data, &client_data) {
            return Some(false);
        }
        let raw = der_to_raw_p256(&sig_der)?;
        let mut signed = auth_data;
        signed.extend_from_slice(&crypto::sha256(&[&client_data_json]));
        Some(key.verify(&signed, &raw))
    };
    check().unwrap_or(false)
}

/// TS `WEBAUTHN_ALLOWED_ORIGINS` (mirror of server.js, 2955 E) with the
/// host each one's `new URL(…).hostname` gives.
fn allowed_origin_host(origin: &str) -> Option<&str> {
    const DOMAINS: [&str; 3] = ["aregoland.eu", "aregoland.de", "aregoland.com"];
    const SUBS: [&str; 4] = ["", "www.", "app.", "dev."];
    if let Some(host) = origin.strip_prefix("https://") {
        if DOMAINS.iter().any(|d| SUBS.iter().any(|p| host.strip_prefix(p) == Some(d))) {
            return Some(host);
        }
    }
    match origin {
        "https://tauri.localhost" | "http://tauri.localhost" => Some("tauri.localhost"),
        "tauri://localhost" => Some("localhost"),
        "aregoland://app.localhost" => Some("app.localhost"),
        _ => None,
    }
}

/// `http(s)://localhost[:port]` with an optional user part and any path,
/// query or fragment — what `new URL` reads as protocol http/https and
/// hostname `localhost` (development, any port), in its plain spelling.
fn is_dev_localhost(origin: &str) -> bool {
    let lower = origin.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("http://").or_else(|| lower.strip_prefix("https://")) else { return false };
    let authority = rest.split(['/', '?', '#', '\\']).next().unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or("");
    let (host, port) = match host_port.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (host_port, None),
    };
    let port_ok = match port {
        None => true,
        Some("") => true,
        Some(p) => p.bytes().all(|b| b.is_ascii_digit()) && p.trim_start_matches('0').len() <= 5 && p.parse::<u32>().is_ok_and(|n| n <= 65535),
    };
    host == "localhost" && port_ok
}

/// TS `webAuthnOriginHost`: the host whose SHA-256 the rpIdHash must be, or
/// `None` for an origin that is not the app's.
pub fn webauthn_origin_host(origin: &str) -> Option<String> {
    if js_len(origin) > 200 {
        return None;
    }
    if is_dev_localhost(origin) {
        return Some("localhost".to_string());
    }
    allowed_origin_host(origin).map(str::to_string)
}

/// TS `webAuthnRpChecksPass`: origin among the app's, no cross-origin frame,
/// user present, rpIdHash = SHA-256(host). The sign count is not read.
fn webauthn_rp_checks_pass(auth_data: &[u8], client_data: &Value) -> bool {
    if auth_data.len() < 37 || client_data["crossOrigin"] == Value::Bool(true) {
        return false;
    }
    let Some(host) = client_data["origin"].as_str().and_then(webauthn_origin_host) else { return false };
    auth_data[32] & 0x01 != 0 && ct_eq(&auth_data[..32], &crypto::sha256(&[host.as_bytes()]))
}

/// The DER signature of a `WA1:` hull → WebCrypto's `r ‖ s`, STRICT DER
/// (3642ag, finding 3642ae item 7): `SEQUENCE { INTEGER r, INTEGER s }` with a
/// short-form sequence length that is exactly the rest, each integer minimal
/// (one leading zero only before a high bit, never negative, never zero) and at
/// most 32 bytes of value, nothing after `s`. The web's
/// `derToRawSignatureP256` is looser — it skips the sequence length, cuts an
/// overlong length short and ignores trailing bytes — so another spelling of
/// the same valid signature opened there; the core refuses those spellings, and
/// the web adapter follows when the account module moves onto the core.
pub fn der_to_raw_p256(der: &[u8]) -> Option<[u8; 64]> {
    if der.len() < 2 || der[0] != 0x30 || der[1] & 0x80 != 0 || usize::from(der[1]) != der.len() - 2 {
        return None;
    }
    let (r, rest) = der_integer(&der[2..])?;
    let (s, rest) = der_integer(rest)?;
    if !rest.is_empty() {
        return None;
    }
    let mut out = [0u8; 64];
    out[32 - r.len()..32].copy_from_slice(r);
    out[64 - s.len()..].copy_from_slice(s);
    Some(out)
}

/// One minimal, positive, non-zero DER INTEGER of at most 32 value bytes;
/// gives its value without the sign byte and what follows it.
fn der_integer(b: &[u8]) -> Option<(&[u8], &[u8])> {
    if b.len() < 2 || b[0] != 0x02 || b[1] & 0x80 != 0 {
        return None;
    }
    let len = usize::from(b[1]);
    let body = b.get(2..2 + len)?;
    let first = *body.first()?;
    if first & 0x80 != 0 {
        return None; // negative
    }
    let value = if first == 0 {
        // A leading zero only where the next byte has its high bit set.
        match body.get(1) {
            Some(next) if next & 0x80 != 0 => &body[1..],
            _ => return None,
        }
    } else {
        body
    };
    if value.len() > 32 {
        return None;
    }
    Some((value, &b[2 + len..]))
}

// ── account key: certificate, binding, derivation ───────────────────────────

const CERT_DOMAIN: &str = "aregoland-account-key-cert:v1:";
const DEVICE_BINDING_DOMAIN: &str = "aregoland-account-device-binding:v1:";
const DERIVE_SALT: &[u8] = b"aregoland/account-key/derive/v1";

/// TS `accountKeyCertPayload`: what the DEVICE key signs to vouch for the account key.
pub fn account_key_cert_payload(account: &P256Public) -> String {
    format!("{CERT_DOMAIN}{}", canonical_public_jwk(account))
}

/// TS `accountDeviceBindingPayload`: what the ACCOUNT key signs about a device.
pub fn account_device_binding_payload(device_id: &str) -> String {
    format!("{DEVICE_BINDING_DOMAIN}{device_id}")
}

/// The certificate: this device's key stands for this account key (1221k).
pub fn sign_account_key_cert(device: &P256Secret, account: &P256Public) -> String {
    sign_data(device, &account_key_cert_payload(account))
}

/// The binding: the account key stands for this device id (1559).
pub fn sign_account_device_binding(account: &P256Secret, device_id: &str) -> String {
    sign_data(account, &account_device_binding_payload(device_id))
}

/// TS `certificateHolds` (links 1 and 2): the device key belongs to the id,
/// and it signed the certificate for the account key. Whether the account
/// key has since been retired is the lineage's question, not the format's.
pub fn verify_account_key_certificate(device_id: &str, device: &P256Public, account: &P256Public, cert: &str) -> bool {
    !cert.is_empty() && key_self_certifies(device_id, device) && verify_any_identity_signature(device, cert, &account_key_cert_payload(account))
}

/// TS `verifyStoredAccountKeyChain`: device id → device key → account key →
/// the payload the account key signed.
pub fn verify_account_key_chain(device_id: &str, device: &P256Public, account: &P256Public, cert: &str, payload: &str, account_signature: &str) -> bool {
    !account_signature.is_empty()
        && verify_account_key_certificate(device_id, device, account, cert)
        && verify_any_identity_signature(account, account_signature, payload)
}

/// TS `deriveFromAccountKey`: a stable secret for `info`, the same on every
/// device of the account (1450). The input is the stored JWK `d` TEXT, as
/// the app feeds it to HKDF; refused like the app refuses (no `d`, no info,
/// a length outside 1..=64).
pub fn derive_from_account_key(d: &str, info: &str, len: usize) -> Result<Zeroizing<Vec<u8>>> {
    if d.is_empty() || info.is_empty() || !(1..=64).contains(&len) {
        return Err(CryptoError::Input("account key derivation"));
    }
    crypto::hkdf_sha256(d.as_bytes(), DERIVE_SALT, info.as_bytes(), len)
}

/// TS `accountKeyFingerprint`: the account key's device id.
pub fn account_key_fingerprint(account: &P256Public) -> String {
    device_id(account)
}

// ── account key succession ──────────────────────────────────────────────────

const SUCCESSION_DOMAIN: &str = "aregoland-account-key-succession:v1:";

/// TS `AccountKeySuccessionKind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SuccessionKind {
    /// `rotate` — the key changed when a device was removed.
    Rotate,
    /// `merge` — two keys of one account ran together.
    Merge,
}

impl SuccessionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SuccessionKind::Rotate => "rotate",
            SuccessionKind::Merge => "merge",
        }
    }
}

/// „`prev` is retired, its successor is `next`" (TS `AccountKeySuccession`, v 1).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Succession {
    pub kind: SuccessionKind,
    pub prev: P256Public,
    pub next: P256Public,
    pub at: String,
    pub prev_sig: String,
    pub next_sig: String,
}

fn succession_canonical(kind: SuccessionKind, prev: &P256Public, next: &P256Public, at: &str) -> String {
    format!(
        "{SUCCESSION_DOMAIN}{{\"kind\":\"{}\",\"prev\":{},\"next\":{},\"at\":{}}}",
        kind.as_str(),
        json_str(&canonical_public_jwk(prev)),
        json_str(&canonical_public_jwk(next)),
        json_str(at)
    )
}

impl Succession {
    /// TS `createAccountKeySuccession`: both private halves sign — the old
    /// one because only it can hand over, the new one because only it can
    /// accept. A key cannot succeed itself.
    pub fn create(kind: SuccessionKind, prev: &P256Secret, next: &P256Secret, at: &str) -> Result<Succession> {
        let (p, n) = (prev.public(), next.public());
        if p == n {
            return Err(CryptoError::Input("a key cannot succeed itself"));
        }
        let canon = succession_canonical(kind, &p, &n, at);
        Ok(Succession { kind, prev_sig: sign_data(prev, &canon), next_sig: sign_data(next, &canon), prev: p, next: n, at: at.to_string() })
    }

    /// TS `verifyAccountKeySuccession`: both signatures over the canonical
    /// form, in the software form only (`verifyData`).
    pub fn verify(&self) -> bool {
        if self.prev == self.next || self.prev_sig.is_empty() || self.next_sig.is_empty() {
            return false;
        }
        let canon = succession_canonical(self.kind, &self.prev, &self.next, &self.at);
        verify_data(&self.prev, &self.prev_sig, &canon) && verify_data(&self.next, &self.next_sig, &canon)
    }

    /// TS `wellFormedSuccession` on a parsed value; the keys as WebCrypto
    /// would import them for the check.
    pub fn from_value(v: &Value) -> Option<Succession> {
        if !pins::is_one(&v["v"]) {
            return None;
        }
        let kind = match v["kind"].as_str()? {
            "rotate" => SuccessionKind::Rotate,
            "merge" => SuccessionKind::Merge,
            _ => return None,
        };
        let s = Succession {
            kind,
            prev: public_from_jwk(&v["prev"])?,
            next: public_from_jwk(&v["next"])?,
            at: v["at"].as_str()?.to_string(),
            prev_sig: v["prevSig"].as_str().filter(|s| !s.is_empty())?.to_string(),
            next_sig: v["nextSig"].as_str().filter(|s| !s.is_empty())?.to_string(),
        };
        (s.prev != s.next).then_some(s)
    }

    /// The record as the app sends it.
    pub fn to_value(&self) -> Value {
        json!({ "v": 1, "kind": self.kind.as_str(), "prev": public_jwk(&self.prev), "next": public_jwk(&self.next),
                "at": self.at, "prevSig": self.prev_sig, "nextSig": self.next_sig })
    }
}

// ── the account's proof record ──────────────────────────────────────────────

/// TS `MAX_REVEALS`: a successor carries at most the last eight reveals.
pub const MAX_REVEALS: usize = 8;

/// TS `AccountProofRecord` (v 1): the fingerprint of the account's EUDI
/// proof, the commitment a successor must open, the predecessors' reveals.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountProofRecord {
    pub fp: String,
    pub commit: String,
    pub reveals: Vec<String>,
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn sha256_hex(text: &str) -> String {
    crypto::hex(&crypto::sha256(&[text.as_bytes()]))
}

/// TS `proofReveal`: what a successor shows to open the commitment.
pub fn proof_reveal(proof: &EudiProof) -> String {
    let n = pins::normalize_eudi_proof(&proof.value, proof.source);
    sha256_hex(&format!("aregoland/proof-renew/v1|{}|{n}", proof.source.as_str()))
}

/// TS `revealCommit`.
pub fn reveal_commit(reveal: &str) -> String {
    sha256_hex(&format!("aregoland/proof-commit/v1|{reveal}"))
}

/// What [`AccountProofRecord::adopt_own`] decided (TS `adoptOwnProof`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Adopted {
    /// Store this record.
    Stored(AccountProofRecord),
    /// The stored record is already this proof's.
    Same,
    /// Keep the stored record: an empty proof, or a renewal that cannot open it.
    Kept,
}

/// What [`AccountProofRecord::judge_incoming`] decided (TS `takeIncomingAccountProof`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Incoming {
    /// Store the incoming record.
    Store,
    /// Accepted, but the stored record already carries as much.
    Keep,
    /// Refused.
    Refuse,
}

impl AccountProofRecord {
    /// TS `parseAccountProofRecord`: v 1, `fp` and `commit` 64 lowercase
    /// hex; of `reveals` only such strings, the last eight.
    pub fn parse(text: &str) -> Option<AccountProofRecord> {
        AccountProofRecord::from_value(&serde_json::from_str(text).ok()?)
    }

    pub fn from_value(v: &Value) -> Option<AccountProofRecord> {
        if !pins::is_one(&v["v"]) {
            return None;
        }
        let fp = v["fp"].as_str().filter(|s| is_hex64(s))?.to_string();
        let commit = v["commit"].as_str().filter(|s| is_hex64(s))?.to_string();
        let mut reveals: Vec<String> = match &v["reveals"] {
            Value::Array(a) => a.iter().filter_map(Value::as_str).filter(|s| is_hex64(s)).map(str::to_string).collect(),
            _ => Vec::new(),
        };
        let cut = reveals.len().saturating_sub(MAX_REVEALS);
        reveals.drain(..cut);
        Some(AccountProofRecord { fp, commit, reveals })
    }

    /// `{"v":1,"fp":…,"commit":…,"reveals":[…]}` in the app's field order.
    pub fn to_json(&self) -> String {
        let reveals: Vec<String> = self.reveals.iter().map(|r| json_str(r)).collect();
        format!("{{\"v\":1,\"fp\":{},\"commit\":{},\"reveals\":[{}]}}", json_str(&self.fp), json_str(&self.commit), reveals.join(","))
    }

    /// TS `mayReplaceAccountProof`: the same proof only with the same
    /// commitment; another proof only with a reveal that opens the stored
    /// commitment — a stranger who reads the record cannot renew it.
    pub fn may_replace(stored: Option<&AccountProofRecord>, incoming: &AccountProofRecord) -> bool {
        let Some(stored) = stored else { return true };
        if incoming.fp == stored.fp {
            return incoming.commit == stored.commit;
        }
        incoming.reveals.iter().any(|r| reveal_commit(r) == stored.commit)
    }

    /// TS `takeIncomingAccountProof`, the decision without the storing.
    pub fn judge_incoming(stored: Option<&AccountProofRecord>, incoming: &AccountProofRecord) -> Incoming {
        if let Some(s) = stored {
            if s.fp == incoming.fp && s.reveals.len() >= incoming.reveals.len() {
                return Incoming::Keep;
            }
        }
        if AccountProofRecord::may_replace(stored, incoming) { Incoming::Store } else { Incoming::Refuse }
    }

    /// TS `adoptOwnProof`: the record for this device's own (new) proof;
    /// a renewal needs the proof it replaces.
    pub fn adopt_own(stored: Option<&AccountProofRecord>, proof: &EudiProof, prev: Option<&EudiProof>) -> Adopted {
        if pins::normalize_eudi_proof(&proof.value, proof.source).is_empty() {
            return Adopted::Kept;
        }
        let fp = pins::eudi_proof_fingerprint(proof);
        let commit = reveal_commit(&proof_reveal(proof));
        let Some(stored) = stored else { return Adopted::Stored(AccountProofRecord { fp, commit, reveals: Vec::new() }) };
        if stored.fp == fp {
            return Adopted::Same;
        }
        let Some(prev) = prev else { return Adopted::Kept };
        let prev_reveal = proof_reveal(prev);
        if reveal_commit(&prev_reveal) != stored.commit {
            return Adopted::Kept;
        }
        let mut reveals = stored.reveals.clone();
        reveals.push(prev_reveal);
        let cut = reveals.len().saturating_sub(MAX_REVEALS);
        reveals.drain(..cut);
        Adopted::Stored(AccountProofRecord { fp, commit, reveals })
    }
}

// ── line proof ──────────────────────────────────────────────────────────────

/// TS `LinePurpose` and the further identity's `auth-identity`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinePurpose {
    /// The login of a line.
    Auth,
    /// A room join on it.
    Join,
    /// A further own identity on a line that proved its own (3301 F6).
    AuthIdentity,
}

impl LinePurpose {
    pub fn as_str(self) -> &'static str {
        match self {
            LinePurpose::Auth => "auth",
            LinePurpose::Join => "join",
            LinePurpose::AuthIdentity => "auth-identity",
        }
    }
}

/// TS `LineProofFields` (auth_v 3): the identity vouches for this run's
/// session key once, the session key signs the line's nonce.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LineProof {
    pub device_id: String,
    pub public_key: P256Public,
    /// The identity's signature over [`session_proof_data`].
    pub signature: String,
    /// Milliseconds since the epoch, as text.
    pub timestamp: String,
    pub session_key: P256Public,
    /// The session key's signature over [`line_binding_data`].
    pub binding: String,
}

/// What the identity signs about the session key.
pub fn session_proof_data(device_id: &str, session: &P256Public, timestamp: &str) -> String {
    let (x, y) = session.jwk_xy();
    format!("aregoland/ws-session/v1|{device_id}|{x}|{y}|{timestamp}")
}

/// What the session key signs for one line.
pub fn line_binding_data(device_id: &str, nonce: &str, purpose: LinePurpose, frame_key_hex: &str) -> String {
    format!("aregoland/ws-bind/v1|{device_id}|{nonce}|{}|{frame_key_hex}", purpose.as_str())
}

/// Server.js' five minutes either side for the session timestamp.
pub const LINE_PROOF_MAX_AGE_MS: f64 = 5.0 * 60.0 * 1000.0;

impl LineProof {
    /// TS `getLineProof` / `getIdentityLineProof` with a software identity.
    pub fn create(identity: &P256Secret, device_id: &str, session: &P256Secret, timestamp_ms: u64, nonce: &str, purpose: LinePurpose, frame_key_hex: &str) -> LineProof {
        let timestamp = timestamp_ms.to_string();
        let session_key = session.public();
        LineProof {
            device_id: device_id.to_string(),
            public_key: identity.public(),
            signature: sign_data(identity, &session_proof_data(device_id, &session_key, &timestamp)),
            binding: sign_data(session, &line_binding_data(device_id, nonce, purpose, frame_key_hex)),
            timestamp,
            session_key,
        }
    }

    /// Server.js `verifyLineSessionProof`, the reader of this format: the id
    /// is the identity key's, the timestamp within five minutes of `now_ms`,
    /// the identity signed the session key (any identity form), the session
    /// key — a software key, never `WA1:` — signed this line's nonce.
    pub fn verify(&self, nonce: &str, purpose: LinePurpose, frame_key_hex: &str, now_ms: f64) -> bool {
        let Ok(ts) = self.timestamp.parse::<f64>() else { return false };
        !nonce.is_empty()
            && !self.device_id.is_empty()
            && !self.signature.is_empty()
            && !self.binding.is_empty()
            && self.binding.len() <= 200
            && ts.is_finite()
            && (now_ms - ts).abs() <= LINE_PROOF_MAX_AGE_MS
            && key_self_certifies(&self.device_id, &self.public_key)
            && verify_any_identity_signature(&self.public_key, &self.signature, &session_proof_data(&self.device_id, &self.session_key, &self.timestamp))
            && verify_data(&self.session_key, &self.binding, &line_binding_data(&self.device_id, nonce, purpose, frame_key_hex))
    }

    /// The fields as an `auth` / `join` / `auth_identity` frame carries them.
    pub fn to_value(&self) -> Value {
        json!({ "deviceId": self.device_id, "publicKeyJwk": public_jwk(&self.public_key), "signature": self.signature,
                "timestamp": self.timestamp, "auth_v": 3, "session_jwk": public_jwk(&self.session_key), "binding": self.binding })
    }

    /// The fields of a frame; `None` when one is missing or no key.
    pub fn from_value(v: &Value) -> Option<LineProof> {
        let sj = &v["session_jwk"];
        Some(LineProof {
            device_id: v["deviceId"].as_str()?.to_string(),
            public_key: public_from_jwk(&v["publicKeyJwk"])?,
            signature: v["signature"].as_str()?.to_string(),
            timestamp: match &v["timestamp"] {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => return None,
            },
            session_key: public_from_jwk(&json!({ "kty": sj["kty"], "crv": sj["crv"], "x": sj["x"], "y": sj["y"] }))?,
            binding: v["binding"].as_str()?.to_string(),
        })
    }
}

// ── server frame ────────────────────────────────────────────────────────────

/// TS / server.js `SERVER_FRAME_DOMAIN`.
pub const SERVER_FRAME_DOMAIN: &str = "aregoland-server-frame:v1\n";
const SRV_FIELD: &str = ",\"srv\":\"";
/// `,"srv":"` + 64 hex + `"}`.
const SRV_SUFFIX_LEN: usize = 8 + 64 + 2;

fn frame_key_bytes(frame_key_hex: &str) -> Option<Vec<u8>> {
    is_hex64(frame_key_hex).then(|| crypto::hex_decode(frame_key_hex).ok()).flatten()
}

/// TS `createFrameKey`: 32 random bytes as 64 hex, one per connection, in
/// memory only (S3).
pub fn create_frame_key() -> Result<String> {
    Ok(crypto::hex(&crypto::random::<32>()?))
}

fn frame_mac(key: &[u8], text: &str) -> [u8; 32] {
    crypto::hmac_sha256(key, &[SERVER_FRAME_DOMAIN.as_bytes(), text.as_bytes()])
}

/// server.js `attestFrame`: appends the MAC to an object text of at least
/// three characters; anything else (or a malformed key) goes out unchanged.
pub fn attest_frame(frame_key_hex: &str, text: &str) -> String {
    let Some(key) = frame_key_bytes(frame_key_hex) else { return text.to_string() };
    if js_len(text) < 3 || !text.starts_with('{') || !text.ends_with('}') {
        return text.to_string();
    }
    format!("{}{SRV_FIELD}{}\"}}", &text[..text.len() - 1], crypto::hex(&frame_mac(&key, text)))
}

/// TS `splitServerFrame`: the text the server computed over and its MAC, for
/// a frame that ends in `,"srv":"<64 lowercase hex>"}`.
pub fn split_server_frame(raw: &str) -> Option<(String, String)> {
    let at = raw.len().checked_sub(SRV_SUFFIX_LEN)?;
    let tail = raw.get(at..)?;
    let mac = tail.strip_prefix(SRV_FIELD)?.strip_suffix("\"}")?;
    is_hex64(mac).then(|| (format!("{}}}", &raw[..at]), mac.to_string()))
}

/// TS `isServerFrame`: the frame carries the field AND it verifies under
/// this connection's key. Any doubt is `false` (S10).
pub fn is_server_frame(raw: &str, frame_key_hex: &str) -> bool {
    let (Some((body, mac)), Some(key)) = (split_server_frame(raw), frame_key_bytes(frame_key_hex)) else { return false };
    crypto::hex_decode(&mac).is_ok_and(|m| crypto::hmac_sha256_verify(&key, &[SERVER_FRAME_DOMAIN.as_bytes(), body.as_bytes()], &m))
}

// ── pairing ack proofs ──────────────────────────────────────────────────────

pub const DEVICE_ADD_ACK_DOMAIN: &str = "aregoland/device-add-ack/v1";
pub const NEST_PAIR_ACK_DOMAIN: &str = "aregoland/nest-pair-ack/v1";
pub const DEVICE_ADD_JOINED_DOMAIN: &str = "aregoland/device-add-joined/v1";
/// TS `MAX_NONCES_PER_TARGET`: how many tries at one target stay checkable.
pub const MAX_NONCES_PER_TARGET: usize = 4;

/// TS `PairingKind`: which ack a nonce waits for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PairingKind {
    Device,
    Nest,
}

impl PairingKind {
    fn domain(self) -> &'static str {
        match self {
            PairingKind::Device => DEVICE_ADD_ACK_DOMAIN,
            PairingKind::Nest => NEST_PAIR_ACK_DOMAIN,
        }
    }
}

/// TS `newAckNonce`: 32 random bytes, base64url, laid into the sealed anchor.
pub fn new_ack_nonce() -> Result<String> {
    Ok(crypto::b64url(&crypto::random::<32>()?))
}

/// TS `ackProof`: only the device that opened the anchor knows the nonce.
/// An empty or undecodable nonce is refused (WebCrypto takes no empty HMAC key).
pub fn ack_proof(domain: &str, nonce: &str, scanner_id: &str, target_id: &str) -> Result<String> {
    let key = b64url_loose(nonce).filter(|k| !k.is_empty()).ok_or(CryptoError::Input("ack nonce"))?;
    let msg = format!("{domain}|{}|{}", normalized_id(scanner_id), normalized_id(target_id));
    Ok(crypto::b64url(&crypto::hmac_sha256(&key, &[msg.as_bytes()])))
}

fn proof_matches_any(domain: &str, nonces: &[String], scanner_id: &str, target_id: &str, proof: &str) -> bool {
    if proof.is_empty() || scanner_id.is_empty() {
        return false;
    }
    nonces.iter().rev().take(MAX_NONCES_PER_TARGET).any(|n| match ack_proof(domain, n, scanner_id, target_id) {
        Ok(want) => ct_eq(want.as_bytes(), proof.as_bytes()),
        Err(_) => false,
    })
}

/// TS `judgeAck`: accepted only with a proof over one of the nonces this
/// device laid into an anchor for `target_id` (the last four).
pub fn judge_ack(kind: PairingKind, nonces: &[String], scanner_id: &str, target_id: &str, proof: &str) -> bool {
    proof_matches_any(kind.domain(), nonces, scanner_id, target_id, proof)
}

/// TS `judgeJoinedId`: the id the new device really joined under, proven
/// over the QR target's nonces in its own domain (1989s).
pub fn judge_joined_id(qr_target_nonces: &[String], scanner_id: &str, joined_id: &str, proof: &str) -> bool {
    !joined_id.is_empty() && proof_matches_any(DEVICE_ADD_JOINED_DOMAIN, qr_target_nonces, scanner_id, joined_id, proof)
}

/// TS `joinedKeyProofData`: what the joining device signs with its NEW key
/// (1989y) — naming a stranger's id would need the stranger's private key.
pub fn joined_key_proof_data(scanner_id: &str, qr_target_id: &str, joined_id: &str) -> String {
    format!(
        "aregoland/device-add-joined-key/v1|{}|{}|{}",
        normalized_id(scanner_id),
        normalized_id(qr_target_id),
        normalized_id(joined_id)
    )
}

// ── room-channel sender key (1175c) ─────────────────────────────────────────

const SENDER_KEY_BYTES: usize = 32;
const SENDER_IV: usize = 12;

/// A sender-key message as it goes in the chat's `enc` wrapper.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SenderSealed {
    /// base64 of the IV.
    pub iv: String,
    /// base64 of ciphertext ‖ tag.
    pub ct: String,
}

fn sender_key(key_b64: &str) -> Result<Zeroizing<Vec<u8>>> {
    let raw = Zeroizing::new(crypto::b64_decode(key_b64)?);
    if raw.len() != SENDER_KEY_BYTES {
        return Err(CryptoError::Input("sender key length"));
    }
    Ok(raw)
}

/// TS `generateSenderKeyBase64`.
pub fn generate_sender_key() -> Result<String> {
    Ok(crypto::b64(&Zeroizing::new(crypto::random::<SENDER_KEY_BYTES>()?)[..]))
}

/// TS `encryptWithSenderKey`, a fresh IV per message.
pub fn seal_with_sender_key(key_b64: &str, text: &str) -> Result<SenderSealed> {
    seal_with_sender_key_with(key_b64, text, &crypto::random::<SENDER_IV>()?)
}

/// [`seal_with_sender_key`] with the IV given — for vectors only.
pub fn seal_with_sender_key_with(key_b64: &str, text: &str, iv: &[u8; SENDER_IV]) -> Result<SenderSealed> {
    let ct = crypto::aes_gcm_encrypt(&sender_key(key_b64)?, iv, b"", text.as_bytes())?;
    Ok(SenderSealed { iv: crypto::b64(iv), ct: crypto::b64(&ct) })
}

/// TS `decryptWithSenderKey`.
pub fn open_with_sender_key(key_b64: &str, sealed: &SenderSealed) -> Result<String> {
    let iv = crypto::b64_decode(&sealed.iv)?;
    let ct = crypto::b64_decode(&sealed.ct)?;
    if iv.is_empty() || ct.len() < 16 {
        return Err(CryptoError::Input("sender key message"));
    }
    Ok(text_decode(&crypto::aes_gcm_decrypt(&sender_key(key_b64)?, &iv, b"", &ct)?))
}
