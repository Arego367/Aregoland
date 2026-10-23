//! Keys from what a person types or reads off a screen (N2, 3642k): a short
//! code, the EUDI proof, a PIN, Code S of a Nest — byte for byte what the web
//! app derives and seals. Vectors: `native/shared/generated/vectors/pins.json`
//! (web) and `pins-core.json` (core).
//!
//! Every derivation runs PBKDF2-HMAC-SHA-256 at the app's own count (the five
//! `*_ITERATIONS` constants below mirror the TS constants of the same name;
//! `pins.json` → `iterations` carries what the TS sources declare, and the
//! vector test holds both together).
//!
//! ```text
//! short code (TS src/app/lib/short-code-crypto.ts, card 2.3, 366x):
//!   key    = PBKDF2(utf8(upper(code) without white space), utf8("aregoland/short-code/sc1"), 200 000, 32)
//!   stored = "enc:sc1:" + base64( iv (12) | AES-256-GCM(utf8(text)) ‖ tag )      no AAD
//!
//! EUDI recovery (TS src/app/auth/eudi-recovery.ts, 867; normalising: readable-secret.ts):
//!   n          = self:   trim, upper case, drop white space and "-"
//!                wallet: trim only
//!   root       = PBKDF2(utf8(n), utf8("aregoland/eudi-recovery/v1"), 200 000, 32)
//!   recoveryId = base64url( HKDF(root, salt utf8("aregoland-eudi-recovery-id"),  info "v1", 32) )
//!   vault key  =           HKDF(root, salt utf8("aregoland-eudi-recovery-key"), info "v1", 32)
//!   sealed     = base64( iv (12) | AES-256-GCM(utf8(JSON vault)) ‖ tag )         no AAD
//!   proof fp   = hex SHA-256(utf8(source "|" n))
//!   vault fp   = hex SHA-256(utf8(eudi_hash "|" account_secret "|" sorted guardian ids joined ","
//!                                [ "|" identities by id: id:profile_root:account_secret:d:hidden(1/0) joined "," ]))
//!
//! PIN record (TS src/app/auth/app-lock.ts, 1258c; src/app/auth/reports-pin.ts, card 0.1.104):
//!   {saltB64, hashB64, iters}, hash = PBKDF2(utf8(pin), salt (16), iters, 32)
//!   app lock: localStorage aregoland_app_lock = {pin?: record, biometric?: {credentialIdB64}}
//!   reports:  localStorage aregoland_reports_pin = record
//!
//! Nest key half (TS src/app/lib/nest-pairing.ts `nestKeyHalf`, 2949al):
//!   bits = PBKDF2(raw P-256 point (65), utf8("aregoland/nest-code-s/v1|" + upper(code S1)), 200 000, 4)
//!   6 characters, each the top 5 bits of what is left of bits (big-endian u32),
//!   from ABCDEFGHJKLMNPQRSTUVWXYZ23456789
//! ```
//!
//! The JavaScript string operations the formats lean on are taken as
//! JavaScript does them: `trim` and `\s` use ECMAScript's white space (U+FEFF
//! is in it, U+0085 is not — unlike Rust's `char::is_whitespace`), and
//! upper-casing is full Unicode case mapping (`ß` → `SS`), as both
//! `toUpperCase` and `str::to_uppercase` do.
//!
//! Base64 is read strictly (canonical, padded); the browser's `atob` also
//! takes text without padding or with white space. Every writer of these
//! formats writes the canonical form.

use serde_json::Value;
use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, P256Public, Result};

const IV: usize = 12;
const TAG: usize = 16;

// ── JavaScript string semantics ─────────────────────────────────────────────

/// ECMAScript's WhiteSpace and LineTerminator — what `trim()` and `\s` take.
pub(crate) fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}'
            | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// `String.prototype.trim`.
pub(crate) fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// `new TextDecoder().decode(bytes)`: a leading BOM goes, broken UTF-8 turns
/// into U+FFFD (the same maximal-subpart rule as `from_utf8_lossy`).
pub(crate) fn text_decode(bytes: &[u8]) -> String {
    let body = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    String::from_utf8_lossy(body).into_owned()
}

/// Length as JavaScript counts it (UTF-16 code units).
pub(crate) fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Compares in time independent of where the first difference is.
pub(crate) fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// iv ‖ AES-256-GCM(plaintext) ‖ tag, as base64 — the short-code and vault body.
fn seal_iv_first(key: &[u8], iv: &[u8; IV], plaintext: &[u8]) -> Result<String> {
    let ct = crypto::aes_gcm_encrypt(key, iv, b"", plaintext)?;
    let mut out = Vec::with_capacity(IV + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok(crypto::b64(&out))
}

fn open_iv_first(key: &[u8], b64: &str) -> Result<Zeroizing<Vec<u8>>> {
    let bytes = crypto::b64_decode(b64)?;
    if bytes.len() < IV + TAG {
        return Err(CryptoError::Input("sealed value too short"));
    }
    crypto::aes_gcm_decrypt(key, &bytes[..IV], b"", &bytes[IV..])
}

// ── short code `enc:sc1:` ───────────────────────────────────────────────────

pub const SHORT_CODE_PREFIX: &str = "enc:sc1:";
const SHORT_CODE_SALT: &[u8] = b"aregoland/short-code/sc1";
/// TS `PBKDF2_ITERATIONS` in short-code-crypto.ts.
pub const SHORT_CODE_ITERATIONS: u32 = 200_000;

/// The code as typed: upper case, every white space out (TS `normalizeCode`).
fn short_code_key(code: &str) -> Result<Zeroizing<Vec<u8>>> {
    let norm: String = code.to_uppercase().chars().filter(|c| !is_js_space(*c)).collect();
    crypto::pbkdf2_sha256(norm.as_bytes(), SHORT_CODE_SALT, SHORT_CODE_ITERATIONS, 32)
}

/// `enc:sc1:` + base64(iv ‖ AES-GCM(text)), keyed by the code alone.
pub fn short_code_seal(code: &str, text: &str) -> Result<String> {
    short_code_seal_with(code, text, &crypto::random::<IV>()?)
}

/// [`short_code_seal`] with the IV given — for vectors only.
pub fn short_code_seal_with(code: &str, text: &str, iv: &[u8; IV]) -> Result<String> {
    Ok(format!("{SHORT_CODE_PREFIX}{}", seal_iv_first(&short_code_key(code)?, iv, text.as_bytes())?))
}

/// The text of an `enc:sc1:` value; a value without the prefix is old plain
/// text and comes back as it is (as the web app reads it).
pub fn short_code_open(code: &str, stored: &str) -> Result<String> {
    let Some(b64) = stored.strip_prefix(SHORT_CODE_PREFIX) else { return Ok(stored.to_string()) };
    let plain = open_iv_first(&short_code_key(code)?, b64)?;
    Ok(text_decode(&plain))
}

// ── EUDI proof and recovery ─────────────────────────────────────────────────

/// Where an EUDI proof comes from (TS `EudiProofSource`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProofSource {
    /// `self` — the test phase's self-declared proof, typed by the person.
    SelfDeclared,
    /// `wallet` — handed over by the EUDI wallet, taken as it comes.
    Wallet,
}

impl ProofSource {
    pub fn as_str(self) -> &'static str {
        match self {
            ProofSource::SelfDeclared => "self",
            ProofSource::Wallet => "wallet",
        }
    }

    /// As the app reads a stored source: anything but `wallet` is `self`.
    pub fn from_stored(s: &str) -> ProofSource {
        if s == "wallet" { ProofSource::Wallet } else { ProofSource::SelfDeclared }
    }
}

/// The person's EUDI proof (TS `EudiProof`): the input of every derivation here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EudiProof {
    pub source: ProofSource,
    pub value: String,
}

const READABLE_ALPHABET: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const READABLE_LEN: usize = 24;

/// TS `normalizeEudiProofValue`: a typed proof ignores case, white space and
/// dashes; a wallet value is only trimmed (its case may matter).
pub fn normalize_eudi_proof(value: &str, source: ProofSource) -> String {
    match source {
        ProofSource::Wallet => js_trim(value).to_string(),
        ProofSource::SelfDeclared => js_trim(value).to_uppercase().chars().filter(|c| !is_js_space(*c) && *c != '-').collect(),
    }
}

/// TS `isSelfEudiProofValue`: 24 characters of the readable alphabet once normalised.
pub fn is_self_eudi_proof_value(raw: &str) -> bool {
    let n = normalize_eudi_proof(raw, ProofSource::SelfDeclared);
    js_len(&n) == READABLE_LEN && n.chars().all(|c| READABLE_ALPHABET.contains(c))
}

/// TS `eudiProofFingerprint`: recognises the proof, cheap on purpose.
pub fn eudi_proof_fingerprint(proof: &EudiProof) -> String {
    let n = normalize_eudi_proof(&proof.value, proof.source);
    crypto::hex(&crypto::sha256(&[format!("{}|{n}", proof.source.as_str()).as_bytes()]))
}

const EUDI_ROOT_SALT: &[u8] = b"aregoland/eudi-recovery/v1";
/// TS `ROOT_ITERATIONS` in eudi-recovery.ts.
pub const EUDI_ROOT_ITERATIONS: u32 = 200_000;
const EUDI_SALT_ID: &[u8] = b"aregoland-eudi-recovery-id";
const EUDI_SALT_KEY: &[u8] = b"aregoland-eudi-recovery-key";
const EUDI_INFO: &[u8] = b"v1";

/// The two values of one proof (TS `EudiRecoveryMaterial`): the mark the Nest
/// keeps, and the vault key that never leaves the device. Separate HKDF
/// domains over one PBKDF2 root — holding the mark gives no way to the key.
pub struct RecoveryMaterial {
    /// base64url; the Nest's bearer for the vault.
    pub recovery_id: String,
    key: Zeroizing<Vec<u8>>,
}

impl std::fmt::Debug for RecoveryMaterial {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "RecoveryMaterial({}, key …)", self.recovery_id)
    }
}

/// TS `deriveEudiRecoveryMaterial`. An empty proof is refused.
pub fn derive_recovery_material(proof: &EudiProof) -> Result<RecoveryMaterial> {
    let n = normalize_eudi_proof(&proof.value, proof.source);
    if n.is_empty() {
        return Err(CryptoError::Input("empty EUDI proof"));
    }
    let root = crypto::pbkdf2_sha256(n.as_bytes(), EUDI_ROOT_SALT, EUDI_ROOT_ITERATIONS, 32)?;
    let id = crypto::hkdf_sha256(&root, EUDI_SALT_ID, EUDI_INFO, 32)?;
    let key = crypto::hkdf_sha256(&root, EUDI_SALT_KEY, EUDI_INFO, 32)?;
    Ok(RecoveryMaterial { recovery_id: crypto::b64url(&id), key })
}

/// One further identity in the vault (TS `VaultIdentity`, 3301 F4).
#[derive(Debug, Clone, PartialEq)]
pub struct VaultIdentity {
    pub id: String,
    pub profile_root: String,
    pub account_secret: String,
    /// The private JWK as the app keeps it; written back by [`jwk_json`].
    pub recovery_jwk: Value,
    pub nickname: String,
    pub created_at: String,
    pub hidden: bool,
}

/// What the vault holds (TS `RecoveryVault`, v 1).
#[derive(Debug, Clone, PartialEq)]
pub struct RecoveryVault {
    pub eudi_hash: String,
    pub account_secret: String,
    pub guardian_ids: Vec<String>,
    pub created_at: String,
    /// `None` = the field is absent (a vault without identities stays the
    /// bytes it always was).
    pub identities: Option<Vec<VaultIdentity>>,
}

pub(crate) fn json_str(s: &str) -> String {
    // serde_json escapes exactly what JSON.stringify escapes (", \, controls
    // below U+0020 with the same short forms, lower-case \u00xx).
    serde_json::to_string(s).expect("a str always serialises")
}

impl RecoveryVault {
    /// `JSON.stringify` of the vault in the field order the app builds it
    /// (`buildRecoveryVault`, nest-recovery.ts).
    pub fn to_json(&self) -> String {
        let ids = self.guardian_ids.iter().map(|g| json_str(g)).collect::<Vec<_>>().join(",");
        let mut out = format!(
            "{{\"v\":1,\"eudi_hash\":{},\"account_secret\":{},\"guardian_ids\":[{ids}],\"created_at\":{}",
            json_str(&self.eudi_hash),
            json_str(&self.account_secret),
            json_str(&self.created_at)
        );
        if let Some(list) = &self.identities {
            let items: Vec<String> = list
                .iter()
                .map(|i| {
                    format!(
                        "{{\"id\":{},\"profile_root\":{},\"account_secret\":{},\"recovery_jwk\":{},\"nickname\":{},\"created_at\":{},\"hidden\":{}}}",
                        json_str(&i.id),
                        json_str(&i.profile_root),
                        json_str(&i.account_secret),
                        jwk_json(&i.recovery_jwk),
                        json_str(&i.nickname),
                        json_str(&i.created_at),
                        i.hidden
                    )
                })
                .collect();
            out.push_str(&format!(",\"identities\":[{}]", items.join(",")));
        }
        out.push('}');
        out
    }

    /// The vault as `openSealedRecoveryVault` reads it: v 1, a non-empty
    /// eudi_hash and account_secret; the rest is filtered, never refused.
    pub fn from_json(text: &str) -> Option<RecoveryVault> {
        let obj: Value = serde_json::from_str(text).ok()?;
        if !is_one(&obj["v"]) {
            return None;
        }
        let eudi_hash = non_empty_str(&obj["eudi_hash"])?;
        let account_secret = non_empty_str(&obj["account_secret"])?;
        let guardian_ids = match &obj["guardian_ids"] {
            Value::Array(a) => a.iter().filter_map(non_empty_str).collect(),
            _ => Vec::new(),
        };
        let identities = match &obj["identities"] {
            Value::Array(a) => Some(a.iter().filter_map(vault_identity).collect()),
            _ => None,
        };
        Some(RecoveryVault { eudi_hash, account_secret, guardian_ids, created_at: str_or_empty(&obj["created_at"]), identities })
    }
}

/// A JWK object as JSON text: `kty`, `crv`, `x`, `y`, `d` first — the order
/// of the app's own JWK literals and of the stand-in's keys — then any other
/// member in sorted order (a parsed `Value` keeps no order; a browser's
/// `exportKey` may order otherwise, which changes the sealed bytes, never what
/// opens). Anything not an object is written as it is.
pub(crate) fn jwk_json(jwk: &Value) -> String {
    let Value::Object(map) = jwk else { return jwk.to_string() };
    const FIRST: [&str; 5] = ["kty", "crv", "x", "y", "d"];
    let head = FIRST.iter().filter_map(|k| map.get(*k).map(|v| (*k, v)));
    let rest = map.iter().filter(|(k, _)| !FIRST.contains(&k.as_str())).map(|(k, v)| (k.as_str(), v));
    let parts: Vec<String> = head.chain(rest).map(|(k, v)| format!("{}:{v}", json_str(k))).collect();
    format!("{{{}}}", parts.join(","))
}

/// `x === 1` for a parsed JSON number (1, 1.0 and 1e0 alike).
pub(crate) fn is_one(v: &Value) -> bool {
    v.as_f64() == Some(1.0)
}

fn non_empty_str(v: &Value) -> Option<String> {
    v.as_str().filter(|s| !s.is_empty()).map(str::to_string)
}

fn str_or_empty(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// TS `readVaultIdentities` for one entry.
fn vault_identity(v: &Value) -> Option<VaultIdentity> {
    let jwk = &v["recovery_jwk"];
    if !(jwk.is_object() || jwk.is_array()) {
        return None;
    }
    Some(VaultIdentity {
        id: non_empty_str(&v["id"])?,
        profile_root: non_empty_str(&v["profile_root"])?,
        account_secret: non_empty_str(&v["account_secret"])?,
        recovery_jwk: jwk.clone(),
        nickname: str_or_empty(&v["nickname"]),
        created_at: str_or_empty(&v["created_at"]),
        hidden: v["hidden"] == Value::Bool(true),
    })
}

/// TS `sealRecoveryVault`; `vault_json` is [`RecoveryVault::to_json`].
pub fn seal_recovery_vault(mat: &RecoveryMaterial, vault_json: &str) -> Result<String> {
    seal_recovery_vault_with(mat, vault_json, &crypto::random::<IV>()?)
}

/// [`seal_recovery_vault`] with the IV given — for vectors only.
pub fn seal_recovery_vault_with(mat: &RecoveryMaterial, vault_json: &str, iv: &[u8; IV]) -> Result<String> {
    seal_iv_first(&mat.key, iv, vault_json.as_bytes())
}

/// The vault's JSON text as it was sealed.
pub fn open_recovery_vault_text(mat: &RecoveryMaterial, sealed: &str) -> Result<String> {
    Ok(text_decode(&open_iv_first(&mat.key, sealed)?))
}

/// TS `openSealedRecoveryVault`: the opened vault, or an error for a wrong
/// proof, a broken blob or a content that is no vault.
pub fn open_recovery_vault(mat: &RecoveryMaterial, sealed: &str) -> Result<RecoveryVault> {
    RecoveryVault::from_json(&open_recovery_vault_text(mat, sealed)?).ok_or(CryptoError::Input("not a recovery vault"))
}

/// `a < b` as JavaScript's default `sort` compares: UTF-16 code units.
fn js_order(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// TS `recoveryVaultFingerprint`. The app sorts identities with
/// `localeCompare`; here by UTF-16 code units, which is the same order for the
/// ids the app makes (lower-case hex and dashes) — not for arbitrary text.
pub fn recovery_vault_fingerprint(vault: &RecoveryVault) -> String {
    let mut guardians: Vec<&str> = vault.guardian_ids.iter().map(String::as_str).collect();
    guardians.sort_by(|a, b| js_order(a, b));
    let identities = match &vault.identities {
        Some(list) if !list.is_empty() => {
            let mut sorted: Vec<&VaultIdentity> = list.iter().collect();
            sorted.sort_by(|a, b| js_order(&a.id, &b.id));
            let parts: Vec<String> = sorted
                .iter()
                .map(|i| {
                    let d = match &i.recovery_jwk["d"] {
                        Value::Null => String::new(),
                        Value::String(s) => s.clone(),
                        other => other.to_string(),
                    };
                    format!("{}:{}:{}:{d}:{}", i.id, i.profile_root, i.account_secret, u8::from(i.hidden))
                })
                .collect();
            format!("|{}", parts.join(","))
        }
        _ => String::new(),
    };
    let material = format!("{}|{}|{}{identities}", vault.eudi_hash, vault.account_secret, guardians.join(","));
    crypto::hex(&crypto::sha256(&[material.as_bytes()]))
}

// ── PIN records ─────────────────────────────────────────────────────────────

/// TS `PIN_ITERATIONS` in app-lock.ts.
pub const APP_LOCK_PIN_ITERATIONS: u32 = 200_000;
/// TS `ITERATIONS` in reports-pin.ts.
pub const REPORTS_PIN_ITERATIONS: u32 = 200_000;
const PIN_SALT: usize = 16;

/// A PIN's check value — never the digits (TS `{saltB64, hashB64, iters}`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PinRecord {
    pub salt: Vec<u8>,
    pub hash: Vec<u8>,
    pub iters: u32,
}

/// A NEW PIN: six or more ASCII digits (TS `isValidPinFormat`,
/// `isValidReportsPin`). A stored shorter one still verifies.
pub fn is_valid_pin(pin: &str) -> bool {
    pin.len() >= 6 && pin.bytes().all(|b| b.is_ascii_digit())
}

fn pin_hash(pin: &str, salt: &[u8], iters: u32) -> Result<Zeroizing<Vec<u8>>> {
    crypto::pbkdf2_sha256(pin.as_bytes(), salt, iters, 32)
}

impl PinRecord {
    /// A record for a new PIN (TS `enablePin` / `setReportsPin`) with a fresh salt.
    pub fn new(pin: &str, iters: u32) -> Result<PinRecord> {
        PinRecord::new_with(pin, iters, &crypto::random::<PIN_SALT>()?)
    }

    /// [`PinRecord::new`] with the salt given — for vectors only.
    pub fn new_with(pin: &str, iters: u32, salt: &[u8; PIN_SALT]) -> Result<PinRecord> {
        if !is_valid_pin(pin) {
            return Err(CryptoError::Input("PIN format"));
        }
        Ok(PinRecord { salt: salt.to_vec(), hash: pin_hash(pin, salt, iters)?.to_vec(), iters })
    }

    /// Does `pin` open this record? Compared in constant time; a record with
    /// an unusable count opens nothing.
    pub fn verify(&self, pin: &str) -> bool {
        match pin_hash(pin, &self.salt, self.iters) {
            Ok(h) => ct_eq(&h, &self.hash),
            Err(_) => false,
        }
    }

    /// `{"saltB64":…,"hashB64":…,"iters":…}` in the app's field order.
    pub fn to_json(&self) -> String {
        format!("{{\"saltB64\":\"{}\",\"hashB64\":\"{}\",\"iters\":{}}}", crypto::b64(&self.salt), crypto::b64(&self.hash), self.iters)
    }

    fn from_value(v: &Value) -> Option<PinRecord> {
        let salt = crypto::b64_decode(v["saltB64"].as_str()?).ok()?;
        let hash = crypto::b64_decode(v["hashB64"].as_str()?).ok()?;
        // WebCrypto takes an unsigned 32-bit count; 0 fails there as here.
        let iters = u32::try_from(v["iters"].as_u64()?).ok().filter(|n| *n > 0)?;
        Some(PinRecord { salt, hash, iters })
    }

    /// The reports PIN as stored (`aregoland_reports_pin`).
    pub fn parse_reports_pin(text: &str) -> Option<PinRecord> {
        PinRecord::from_value(&serde_json::from_str(text).ok()?)
    }
}

/// The app lock as stored (`aregoland_app_lock`, TS `AppLockState`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppLockState {
    pub pin: Option<PinRecord>,
    /// The platform authenticator's credential id (WebAuthn; the hardware
    /// check itself is the authenticator's, not a format of ours).
    pub biometric_credential_id: Option<String>,
}

impl AppLockState {
    /// `{"pin":…,"biometric":{"credentialIdB64":…}}`; absent parts are left
    /// out. (The app keeps the key order the record had; a lock set up PIN
    /// first — the usual way — is these bytes.)
    pub fn to_json(&self) -> String {
        let mut parts = Vec::new();
        if let Some(p) = &self.pin {
            parts.push(format!("\"pin\":{}", p.to_json()));
        }
        if let Some(id) = &self.biometric_credential_id {
            parts.push(format!("\"biometric\":{{\"credentialIdB64\":{}}}", json_str(id)));
        }
        format!("{{{}}}", parts.join(","))
    }

    /// TS `readState` + what `verifyPin` reads of it. A `pin` part that is no
    /// usable record counts as none (the app would throw on it and not open).
    pub fn parse(text: &str) -> Option<AppLockState> {
        let v: Value = serde_json::from_str(text).ok()?;
        // `typeof x === "object"` — an array passes too, and holds no lock.
        if !(v.is_object() || v.is_array()) {
            return None;
        }
        let pin = PinRecord::from_value(&v["pin"]);
        let biometric_credential_id = v["biometric"]["credentialIdB64"].as_str().map(str::to_string);
        Some(AppLockState { pin, biometric_credential_id })
    }
}

// ── Nest key half (Code S, 2949al) ──────────────────────────────────────────

/// TS `NEST_KEY_HALF_ITERATIONS` in nest-pairing.ts.
pub const NEST_KEY_HALF_ITERATIONS: u32 = 200_000;
const NEST_KEY_HALF_LEN: usize = 6;
const NEST_CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// The second half of a 12-character Code S, from the key that answered the
/// redeem: whoever registers the first half with a key of their own fails it.
pub fn nest_key_half(nest: &P256Public, code_s1: &str) -> Result<String> {
    let salt = format!("aregoland/nest-code-s/v1|{}", code_s1.to_uppercase());
    let bits = crypto::pbkdf2_sha256(&nest.raw(), salt.as_bytes(), NEST_KEY_HALF_ITERATIONS, 4)?;
    let mut acc = u32::from_be_bytes([bits[0], bits[1], bits[2], bits[3]]);
    let mut out = String::with_capacity(NEST_KEY_HALF_LEN);
    for _ in 0..NEST_KEY_HALF_LEN {
        out.push(NEST_CODE_ALPHABET[(acc >> 27) as usize] as char);
        acc <<= 5;
    }
    Ok(out)
}
