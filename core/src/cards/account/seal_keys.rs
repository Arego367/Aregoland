//! Card 2, the seal keys and the learned identity keys (cover 4455 piece c,
//! N2 3642o): the web app's `device-seal-key.ts` and
//! `learned-identity-keys.ts` before they ran on the core.
//!
//! * **The device's own seal key** (`aregoland_device_seal_key`, 876y/2952):
//!   a device without a usable software identity key lays a pure ECDH seal
//!   key pair once and never replaces it; its certificate is the identity
//!   key's signature over `aregoland-seal-key:v1|<id>|<canonical key>|<at>`,
//!   or — on a passkey device — the account key's over the account domain,
//!   carrying the account key, the identity key's account-key certificate
//!   and, after a convergence, the succession statements. The own cert counts
//!   only while it names the stored seal key and (account form) the CURRENT
//!   account key; a cert is attached only to the seal key it names.
//! * **A received seal cert** (`verifySealCert`): the id is the identity key's
//!   fingerprint, the key a P-256 public key, then either the identity
//!   signature or the whole chain — the actor account-key certificate (a
//!   carried lineage of at most 16, never a retired key) and the account key's
//!   plain signature.
//! * **The learned identity keys** (`aregoland_learned_identity_keys`, 374):
//!   learned from the live handshake and presence after the self-certifying
//!   check, a name kept unless the peer withholds it, a checked seal key kept
//!   while the identity key stays the same, a seal cert learned only when it
//!   holds and is newer, and the key a sealed envelope to a device uses.
//!   An entry nobody on this device needs any more goes 30 days after it was
//!   last learned or needed (`tidy`, 6930, asked once per app start).
//! * **The id arithmetic** (`deviceIdHex`, `deviceIdSelfCertifies`,
//!   `isKeySelfCertifying`): one answer for „does this key fit this id".
//!
//! The web keeps the platform: generating the ECDH pair, signing with the
//! identity key (keystore, WebAuthn) or the account key, and the reseal of
//! what a guardian holds when a seal key changed (it is told `newSeal`). The
//! stored forms are unchanged; both stores are read past the shelf of refused
//! writes, as `localStorage.getItem` read them.

use serde_json::{json, Value};

use crate::cards::account::account_key::canonical;
use crate::cards::account::cert::{actor_certificate_holds, current_account_key, own_identity, own_signed, plain_signature_holds, self_certifying, signature_holds};
use crate::cards::account::lineage::{Lineage, MAX_CARRIED_SUCCESSIONS};
use crate::cards::account::roster::Map;
use crate::doors::keys;
use crate::formats::account::{device_id_self_certifies, normalized_id};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::transport::sync::json::{iso, JsObject};
use crate::viewmodel::{Context, CoreError};

const SEAL_CERT_DOMAIN: &str = "aregoland-seal-key:v1|";
const SEAL_CERT_ACCOUNT_DOMAIN: &str = "aregoland-seal-key:v1:account|";

/// 6930: how long a learned entry stays that nothing here names any more — as
/// long as a declined request is remembered (`requests.rs` `DECLINED_MS`).
pub const LEARNED_KEEP_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// 6930: the stores that name a person this device still deals with: people,
/// houses, groups, guardians, open requests, chats and calls, and what waits
/// to be sent (it is sealed only when it goes). The block list and the
/// declined marks are none: they need no key.
const NAMED_IN: &[&crate::doors::LocalKey] = &[
    &keys::AREGOLAND_CONTACTS,
    &keys::AREGOLAND_CONTACT_DEVICE_ROSTERS,
    &keys::AREGOLAND_IDENTITY_CONTACTS,
    &keys::AREGOLAND_ACCOUNT_DEVICES,
    &keys::AREGOLAND_SPACES,
    &keys::AREGOLAND_GROUP_MEMBERS,
    &keys::AREGOLAND_GROUP_META,
    &keys::AREGOLAND_LINKED_CHILDREN,
    // A child's guardians stand in its identity record, witnessed or not.
    &keys::AREGOLAND_IDENTITY,
    &keys::AREGOLAND_GUARDIAN_ANCHORS,
    &keys::AREGOLAND_GUARDIAN_APPROVED,
    // Whom I released to a child: often nobody I know myself (`openReleaseSealCerts`).
    &keys::AREGOLAND_CALL_GRANTS,
    &keys::AREGOLAND_CO_GUARDIAN_CONSENTS,
    &keys::AREGOLAND_CONTACT_REQUESTS,
    &keys::AREGOLAND_CONTACT_OUTBOX,
    &keys::AREGOLAND_PENDING_SHARES,
    &keys::AREGOLAND_CONTACT_NESTS,
    &keys::AREGOLAND_CONTACT_SHARES,
    &keys::AREGOLAND_PENDING_CONTACT_REVOKES,
    &keys::AREGOLAND_PENDING_GUARDIAN_RELAYS,
    &keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES,
    &keys::AREGOLAND_CROSS_OWNER_OUTBOX,
    &keys::AREGOLAND_DELIVERY_QUEUE,
    &keys::AREGOLAND_PENDING_JOIN_REQUESTS,
    &keys::AREGOLAND_HELD_JOIN_RESPONSES,
    &keys::AREGOLAND_PARENT_INBOX,
    &keys::AREGOLAND_PARENT_CALENDAR_INBOX,
    &keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX,
    &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX,
    &keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX,
    &keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX,
    &keys::AREGOLAND_CHILD_LINK_PENDING,
    &keys::AREGOLAND_CHILD_LINK_REQUESTS,
    &keys::AREGOLAND_CHILD_LINK_CONSENT_REQUESTS,
    &keys::AREGOLAND_PAIRING_OFFERS,
    &keys::AREGOLAND_CHATS,
    &keys::AREGOLAND_CALL_LOG,
    &keys::AREGOLAND_NEST_MAIL_HELD,
    &keys::AREGOLAND_SPACE_LEAVE_PENDING,
    &keys::AREGOLAND_GROUP_INVITATIONS_HELD,
    &keys::AREGOLAND_CALENDAR_INVITES_HELD,
];

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `canonicalSealJwk`.
    Canon { jwk: Jv },
    /// The string a seal cert signs (`account`: the account domain).
    Payload { device: String, jwk: Jv, at: f64, account: bool },
    /// TS `loadSealKey` as JSON text, or null.
    Record,
    /// TS `getOwnSealCert`.
    Own,
    /// TS `getDeviceSealPrivateKey`.
    PrivateKey,
    /// TS `verifySealCert`: `{jwk, at}` (the key as JSON text), or null.
    Verify { device: String, identity: Jv, cert: Jv },
    /// What `issueSealCert` does for this identity: `{skip}`, `{existing}`, or
    /// `{form, …}` with what must be signed.
    Issue { device: Option<String>, has_private: bool, key_type: Option<String> },
    /// TS `getSealingKey`: the seal key's JSON text, or null for the identity key.
    Sealing { device: String, identity: Jv },
    /// TS `getLearnedSealCert` (6473n): the verified seal cert kept for this
    /// device and exactly this identity key (JSON text), or null.
    SealCert { device: String, identity: Jv },
    /// TS `getLearnedIdentityKey` (JSON text or null).
    Learned { device: String },
    /// TS `getLearnedIdentityName`.
    LearnedName { device: String },
    /// TS `deviceIdHex`.
    Hex { id: String },
    /// TS `deviceIdSelfCertifies`.
    SelfCertifies { derived: String, claimed: String },
    /// TS `isKeySelfCertifying`.
    KeyFits { device: String, jwk: Jv },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// `ensureDeviceSealKey`'s write: the record from the generated pair.
    Lay { public: Jv, private: Jv },
    /// The cert built from the signature (`{cert}` as JSON text) — the account
    /// form is checked as a receiver checks it, and attached only to the seal
    /// key it names: `{cert}` or `{cert: null}`.
    Attach { device: String, identity: Jv, seal: Jv, at: f64, sig: String, account: Option<(Jv, String, Option<Jv>)> },
    /// TS `storeLearnedIdentityKey`.
    Store { device: String, jwk: Jv, name: Option<String>, drop_name: bool },
    /// TS `learnSealCert`: `{stored, newSeal}`.
    LearnSeal { device: String, identity: Jv, cert: Jv },
    /// TS `learnPresenceKeyAndSealCert` (and `learnIdentityKeyFromPresence`
    /// without certs): `{learned, newSeal}`.
    LearnPresence { device: String, jwk: Jv, name: Option<String>, certs: Option<Jv> },
    /// `tidyLearnedKeys` (6930): the number of entries that went.
    Tidy,
}

/// A member holding JSON text; absent = `undefined` (`None`).
fn opt_jv(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("seal keys: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

fn jv(m: &mut Members, k: &str) -> Result<Jv, String> {
    Ok(opt_jv(m, k)?.unwrap_or(Jv::Null))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "seal keys question")?;
        let out = match q.as_str() {
            "canon" => Query::Canon { jwk: jv(&mut m, "jwk")? },
            "payload" => Query::Payload { device: m.string("device")?, jwk: jv(&mut m, "jwk")?, at: m.number("at")?, account: m.bool("account")? },
            "record" => Query::Record,
            "own" => Query::Own,
            "privateKey" => Query::PrivateKey,
            "verify" => Query::Verify { device: m.string("device")?, identity: jv(&mut m, "identity")?, cert: jv(&mut m, "cert")? },
            "issue" => Query::Issue { device: m.opt_string("device")?, has_private: m.bool("hasPrivate")?, key_type: m.opt_string("keyType")? },
            "sealing" => Query::Sealing { device: m.string("device")?, identity: jv(&mut m, "identity")? },
            "sealCert" => Query::SealCert { device: m.string("device")?, identity: jv(&mut m, "identity")? },
            "learned" => Query::Learned { device: m.string("device")? },
            "learnedName" => Query::LearnedName { device: m.string("device")? },
            "hex" => Query::Hex { id: m.string("id")? },
            "selfCertifies" => Query::SelfCertifies { derived: m.string("derived")?, claimed: m.string("claimed")? },
            "keyFits" => Query::KeyFits { device: m.string("device")?, jwk: jv(&mut m, "jwk")? },
            other => return Err(format!("seal keys question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "seal keys action")?;
        let out = match op.as_str() {
            "lay" => Action::Lay { public: jv(&mut m, "public")?, private: jv(&mut m, "private")? },
            "attach" => {
                let device = m.string("device")?;
                let identity = jv(&mut m, "identity")?;
                let seal = jv(&mut m, "seal")?;
                let at = m.number("at")?;
                let sig = m.string("sig")?;
                let account = match opt_jv(&mut m, "accountKeyJwk")? {
                    Some(k) => Some((k, m.string("accountKeyCert")?, opt_jv(&mut m, "lineage")?)),
                    None => None,
                };
                Action::Attach { device, identity, seal, at, sig, account }
            }
            "store" => Action::Store { device: m.string("device")?, jwk: jv(&mut m, "jwk")?, name: m.opt_string("name")?, drop_name: m.opt_value("dropName")?.is_some_and(|v| crate::js::truthy(Some(&v))) },
            "learnSeal" => Action::LearnSeal { device: m.string("device")?, identity: jv(&mut m, "identity")?, cert: jv(&mut m, "cert")? },
            "learnPresence" => Action::LearnPresence { device: m.string("device")?, jwk: jv(&mut m, "jwk")?, name: m.opt_string("name")?, certs: opt_jv(&mut m, "certs")? },
            "tidy" => Action::Tidy,
            other => return Err(format!("seal keys action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the forms ───────────────────────────────────────────────────────────────

/// `${at}`.
fn num(at: f64) -> String {
    crate::js::js_num(at)
}

fn payload(device: &str, jwk: &Jv, at: f64, account: bool) -> String {
    let domain = if account { SEAL_CERT_ACCOUNT_DOMAIN } else { SEAL_CERT_DOMAIN };
    format!("{domain}{device}|{}|{}", canonical(Some(jwk)), num(at))
}

/// TS `isP256PublicJwk`.
fn is_p256(jwk: Option<&Jv>) -> bool {
    let Some(k) = jwk.filter(|k| k.is_obj()) else { return false };
    k.get("kty").is_some_and(|v| v.is_str("EC")) && k.get("crv").is_some_and(|v| v.is_str("P-256")) && matches!(k.get("x"), Some(Jv::Str(_))) && matches!(k.get("y"), Some(Jv::Str(_)))
}

/// `JSON.parse(canonicalSealJwk(jwk))`.
fn canonical_jv(jwk: &Jv) -> Jv {
    Jv::parse(&canonical(Some(jwk))).unwrap_or(Jv::Null)
}

// ── the own seal key ────────────────────────────────────────────────────────

/// With a refused write waiting on the shelf (6916): these are keys, no
/// permissions — each one is proven where it is used. Past the shelf, a full
/// store made a new seal key at every ask and forgot the learned ones.
fn stored(cx: &Context, key: &crate::doors::LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// TS `loadSealKey`: `{publicKeyJwk, privateKeyJwk}` both truthy, else none.
fn load_seal(cx: &Context) -> Option<Jv> {
    let raw = stored(cx, &keys::AREGOLAND_DEVICE_SEAL_KEY)?;
    if raw.is_empty() {
        return None;
    }
    let parsed = Jv::parse(&raw)?;
    (parsed.get("publicKeyJwk").is_some_and(Jv::truthy) && parsed.get("privateKeyJwk").is_some_and(Jv::truthy)).then_some(parsed)
}

fn put_seal(cx: &Context, rec: &Jv) -> bool {
    cx.store.put(&keys::AREGOLAND_DEVICE_SEAL_KEY, rec.text().as_bytes()).is_ok()
}

fn same_canon(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    canonical(a) == canonical(b)
}

/// TS `getOwnSealCert`. 7180: only one made for the identity of now — linking
/// gives a device that already had an account a new id, and siblings refuse a
/// certificate that names the old one.
fn own_cert(cx: &Context) -> Option<Jv> {
    let rec = load_seal(cx)?;
    let cert = rec.get("cert").filter(|c| c.truthy())?.clone();
    if !same_canon(cert.get("jwk"), rec.get("publicKeyJwk")) {
        return None;
    }
    if cert.get("by").is_some_and(|b| b.is_str("account")) {
        let current = current_account_key(cx).filter(|c| c.truthy())?;
        let named = cert.get("accountKeyJwk").filter(|k| k.truthy())?;
        if canonical(Some(named)) != canonical(Some(&current)) {
            return None;
        }
    }
    made_for_me(cx, &cert).then_some(cert)
}

/// Does the certificate's signature name this device's id (and, in the
/// identity form, come from its key)? Without a readable identity: as stored.
fn made_for_me(cx: &Context, cert: &Jv) -> bool {
    let Some((device, identity)) = own_identity(cx) else { return true };
    let (Some(jwk), Some(Jv::Str(sig)), Some(Jv::Num(at))) = (cert.get("jwk"), cert.get("sig"), cert.get("at")) else { return false };
    let (sig, account) = (lossy(sig), cert.get("by").is_some());
    let data = payload(&device, jwk, *at, account);
    let signer = if account { cert.get("accountKeyJwk").cloned().unwrap_or(Jv::Null) } else { identity };
    own_signed(&signer, &sig, &data, || {
        if account {
            plain_signature_holds(&signer, &sig, &data)
        } else {
            signature_holds(&signer, Some(&Jv::s(&sig)), &data)
        }
    })
}

/// TS `verifySealCert`.
fn verify(lineage: &Lineage, cx: &Context, device: &str, identity: &Jv, cert: &Jv) -> Option<(Jv, f64)> {
    if device.is_empty() || !identity.truthy() || !cert.truthy() || !matches!(cert, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let jwk = cert.get("jwk").filter(|j| j.truthy() && matches!(j, Jv::Obj(_) | Jv::Arr(_)))?;
    let Some(Jv::Str(sig)) = cert.get("sig") else { return None };
    let at = match cert.get("at") {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => return None,
    };
    if !is_p256(Some(jwk)) {
        return None;
    }
    // `isKeySelfCertifying` asks `typeof jwk === "object"` first.
    if !matches!(identity, Jv::Obj(_) | Jv::Arr(_)) || !self_certifying(&Jv::s(device), identity) {
        return None;
    }
    let sig = lossy(sig);
    match cert.get("by") {
        None => {
            if !signature_holds(identity, Some(&Jv::s(&sig)), &payload(device, jwk, at, false)) {
                return None;
            }
        }
        Some(by) => {
            if !by.is_str("account") || !is_p256(cert.get("accountKeyJwk")) {
                return None;
            }
            let Some(Jv::Str(account_cert)) = cert.get("accountKeyCert") else { return None };
            let account = canonical_jv(cert.get("accountKeyJwk")?);
            let carried = match cert.get("lineage") {
                None => Jv::Null,
                Some(Jv::Arr(a)) if a.len() <= MAX_CARRIED_SUCCESSIONS => Jv::Arr(a.clone()),
                Some(_) => return None,
            };
            if !actor_certificate_holds(lineage, cx, &Jv::s(device), identity, &account, &Jv::Str(account_cert.clone()), &carried) {
                return None;
            }
            if !plain_signature_holds(&account, &sig, &payload(device, jwk, at, true)) {
                return None;
            }
        }
    }
    Some((canonical_jv(jwk), at))
}

fn verified_value(v: Option<(Jv, f64)>) -> Value {
    v.map_or(Value::Null, |(jwk, at)| json!({ "jwk": jwk.text(), "at": crate::jsv::jv::num_value(at) }))
}

/// TS `issueSealCert`'s decisions before anything is signed.
fn issue(cx: &Context, device: Option<&str>, has_private: bool, key_type: Option<&str>) -> Value {
    if device.is_none_or(|d| d.is_empty()) {
        return json!({ "skip": true });
    }
    if has_private {
        return json!({ "skip": true });
    }
    if let Some(c) = own_cert(cx) {
        return json!({ "existing": c.text() });
    }
    if key_type == Some("webauthn") {
        match current_account_key(cx).filter(|k| k.truthy()) {
            None => json!({ "skip": true }),
            Some(k) => json!({ "form": "account", "accountKeyJwk": k.text() }),
        }
    } else {
        json!({ "form": "identity" })
    }
}

#[allow(clippy::too_many_arguments)]
fn attach(lineage: &Lineage, cx: &Context, device: &str, identity: &Jv, seal: &Jv, at: f64, sig: &str, account: Option<&(Jv, String, Option<Jv>)>) -> Value {
    let mut o = JsObject::new();
    o.set("jwk", canonical_jv(seal));
    o.set("at", Jv::Num(at));
    o.set("sig", Jv::s(sig));
    if let Some((key, key_cert, lin)) = account {
        o.set("by", Jv::s("account"));
        o.set("accountKeyJwk", canonical_jv(key));
        o.set("accountKeyCert", Jv::s(key_cert));
        if let Some(l) = lin {
            o.set("lineage", l.clone());
        }
    }
    let cert = Jv::Obj(o);
    // Store only what a receiver accepts (the account key may have changed while signing).
    if account.is_some() && verify(lineage, cx, device, identity, &cert).is_none() {
        return json!({ "cert": null });
    }
    // Never attach the cert to a different seal key than the one it names.
    let Some(current) = load_seal(cx) else { return json!({ "cert": null }) };
    if !same_canon(current.get("publicKeyJwk"), Some(seal)) {
        return json!({ "cert": null });
    }
    let mut rec = current.spread();
    rec.set("cert", cert.clone());
    put_seal(cx, &Jv::Obj(rec));
    json!({ "cert": cert.text() })
}

// ── the learned identity keys ───────────────────────────────────────────────

/// TS `loadMap`: an object or an array, else empty.
fn load_map(cx: &Context) -> Map {
    Map::parse(stored(cx, &keys::AREGOLAND_LEARNED_IDENTITY_KEYS).filter(|r| !r.is_empty()))
}

fn save_map(cx: &Context, map: &Map) {
    let _ = cx.store.put(&keys::AREGOLAND_LEARNED_IDENTITY_KEYS, map.text().as_bytes());
}

/// `a?.k === b?.k` of members that may be missing.
fn member_eq(a: &Jv, b: &Jv, k: &str) -> bool {
    match (a.get(k), b.get(k)) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

/// TS `sameKey`.
fn same_key(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    let (Some(a), Some(b)) = (a, b) else { return false };
    a.truthy() && b.truthy() && ["kty", "crv", "x", "y"].iter().all(|k| member_eq(a, b, k))
}

fn entry<'m>(map: &'m Map, device: &str) -> Option<&'m Jv> {
    map.get(device)
}

fn store(cx: &Context, device: &str, jwk: &Jv, name: Option<&str>, drop_name: bool) {
    if device.is_empty() || !jwk.truthy() {
        return;
    }
    let mut map = load_map(cx);
    let prev = entry(&map, device).cloned();
    let keep_name = if drop_name {
        None
    } else {
        match name {
            Some(n) => Some(Jv::s(n)),
            None => prev.as_ref().and_then(|p| p.get("name").cloned()),
        }
    };
    let mut o = JsObject::new();
    o.set("jwk", jwk.clone());
    if let Some(n) = keep_name.filter(Jv::truthy) {
        o.set("name", n);
    }
    o.set("ts", Jv::Num(cx.clock.now() as f64));
    if let Some(p) = &prev {
        if p.get("sealJwk").is_some_and(Jv::truthy) && same_key(p.get("jwk"), Some(jwk)) {
            o.set("sealJwk", p.get("sealJwk").cloned().unwrap_or(Jv::Null));
            if let Some(at) = p.get("sealAt").filter(|a| a.truthy()) {
                o.set("sealAt", at.clone());
            }
            if let Some(c) = p.get("sealCert").filter(|c| c.truthy()) {
                o.set("sealCert", c.clone());
            }
        }
    }
    map.set(device, Jv::Obj(o));
    save_map(cx, &map);
}

fn seal_at(e: &Jv) -> Option<f64> {
    match e.get("sealAt") {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// TS `learnSealCert`: `(stored, newSeal)`.
fn learn_seal(lineage: &Lineage, cx: &Context, device: &str, identity: &Jv, cert: &Jv) -> (bool, bool) {
    if device.is_empty() || !identity.truthy() || !cert.truthy() {
        return (false, false);
    }
    let map = load_map(cx);
    if let Some(known) = entry(&map, device).filter(|k| k.truthy()) {
        // 6473n: an entry learned before the cert was kept takes the same cert once more, so it can be passed on.
        if same_key(known.get("jwk"), Some(identity)) && known.get("sealCert").is_some_and(Jv::truthy) {
            if let (Some(known_at), Some(Jv::Num(at))) = (seal_at(known), cert.get("at")) {
                if *at <= known_at {
                    return (false, false);
                }
            }
        }
    }
    let Some((jwk, at)) = verify(lineage, cx, device, identity, cert) else { return (false, false) };
    let mut map = load_map(cx);
    let prev = entry(&map, device).cloned();
    let prev = prev.filter(|p| !matches!(p, Jv::Null));
    if let Some(p) = &prev {
        let has_cert = p.get("sealCert").is_some_and(Jv::truthy);
        if p.truthy() && same_key(p.get("jwk"), Some(identity)) && seal_at(p).is_some_and(|k| at < k || (at <= k && has_cert)) {
            return (false, false);
        }
    }
    let mut o = JsObject::new();
    let keep_jwk = prev.as_ref().filter(|p| p.truthy() && same_key(p.get("jwk"), Some(identity))).and_then(|p| p.get("jwk").cloned());
    o.set("jwk", keep_jwk.unwrap_or_else(|| identity.clone()));
    if let Some(n) = prev.as_ref().and_then(|p| p.get("name")).filter(|n| n.truthy()) {
        o.set("name", n.clone());
    }
    let ts = prev.as_ref().and_then(|p| p.get("ts")).filter(|t| !matches!(t, Jv::Null)).cloned();
    o.set("ts", ts.unwrap_or(Jv::Num(cx.clock.now() as f64)));
    o.set("sealJwk", jwk.clone());
    o.set("sealAt", Jv::Num(at));
    // 6473n: the verified cert itself, so a recommendation can hand it on (a stranger gets no cert from the server).
    o.set("sealCert", cert.clone());
    map.set(device, Jv::Obj(o));
    save_map(cx, &map);
    let new_seal = !prev.as_ref().and_then(|p| p.get("sealJwk")).is_some_and(Jv::truthy) || !same_key(prev.as_ref().and_then(|p| p.get("sealJwk")), Some(&jwk));
    (true, new_seal)
}

/// Every run of exactly 24 hex digits in `text` — the form of a full id.
fn ids_in(text: &[u8], mut found: impl FnMut(&str)) {
    for run in text.split(|b| !matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        if run.len() == 24 {
            if let Ok(id) = std::str::from_utf8(run) {
                found(id);
            }
        }
    }
}

/// 6930: an entry older than [`LEARNED_KEEP_MS`] goes when no store of
/// [`NAMED_IN`] names its id; a named one is stamped anew, so it stays another
/// 30 days after its person is gone. A store that cannot be read stops the
/// run: nobody is forgotten on a guess.
fn tidy(cx: &Context) -> Result<usize, CoreError> {
    let map = load_map(cx);
    let now = cx.clock.now() as f64;
    let old: std::collections::HashSet<String> = map
        .entries()
        .into_iter()
        // Without a stamp, or with one ahead of the clock, nothing says it is fresh.
        .filter(|(_, e)| !matches!(e.get("ts"), Some(Jv::Num(t)) if *t <= now && now - t < LEARNED_KEEP_MS))
        .map(|(id, _)| id)
        .collect();
    if old.is_empty() {
        return Ok(0);
    }
    let mut named = std::collections::HashSet::new();
    for key in NAMED_IN {
        if let Some(text) = cx.store.get(key)? {
            ids_in(&text, |id| {
                if old.contains(id) {
                    named.insert(id.to_string());
                }
            });
        }
    }
    let mut next = load_map(cx);
    for id in &old {
        match entry(&map, id).filter(|e| named.contains(id) && matches!(e, Jv::Obj(_))) {
            Some(e) => {
                let mut o = e.spread();
                o.set("ts", Jv::Num(now));
                next.set(id, Jv::Obj(o));
            }
            None => {
                next.remove(id);
            }
        }
    }
    save_map(cx, &next);
    Ok(old.len() - named.len())
}

fn key_fits(device: &str, jwk: &Jv) -> bool {
    !device.is_empty() && matches!(jwk, Jv::Obj(_) | Jv::Arr(_)) && self_certifying(&Jv::s(device), jwk)
}

// ── the doors ───────────────────────────────────────────────────────────────

pub fn query(lineage: &Lineage, cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Canon { jwk } => json!(canonical(Some(&jwk))),
        Query::Payload { device, jwk, at, account } => json!(payload(&device, &jwk, at, account)),
        Query::Record => load_seal(cx).map_or(Value::Null, |r| json!(r.text())),
        Query::Own => own_cert(cx).map_or(Value::Null, |c| json!(c.text())),
        Query::PrivateKey => load_seal(cx).and_then(|r| r.get("privateKeyJwk").cloned()).map_or(Value::Null, |k| json!(k.text())),
        Query::Verify { device, identity, cert } => verified_value(verify(lineage, cx, &device, &identity, &cert)),
        Query::Issue { device, has_private, key_type } => issue(cx, device.as_deref(), has_private, key_type.as_deref()),
        Query::Sealing { device, identity } => {
            if device.is_empty() || !identity.truthy() {
                Value::Null
            } else {
                let map = load_map(cx);
                match entry(&map, &device) {
                    Some(e) if e.get("sealJwk").is_some_and(Jv::truthy) && same_key(e.get("jwk"), Some(&identity)) => json!(e.get("sealJwk").map(Jv::text)),
                    _ => Value::Null,
                }
            }
        }
        Query::SealCert { device, identity } => {
            if device.is_empty() || !identity.truthy() {
                Value::Null
            } else {
                let map = load_map(cx);
                match entry(&map, &device) {
                    Some(e) if e.get("sealCert").is_some_and(Jv::truthy) && same_key(e.get("jwk"), Some(&identity)) => json!(e.get("sealCert").map(Jv::text)),
                    _ => Value::Null,
                }
            }
        }
        Query::Learned { device } => {
            let map = load_map(cx);
            match (!device.is_empty()).then(|| entry(&map, &device)).flatten().and_then(|e| e.get("jwk")) {
                Some(Jv::Null) | None => Value::Null,
                Some(k) => json!(k.text()),
            }
        }
        Query::LearnedName { device } => {
            let map = load_map(cx);
            match (!device.is_empty()).then(|| entry(&map, &device)).flatten().and_then(|e| e.get("name")) {
                Some(Jv::Null) | None => Value::Null,
                Some(n) => json!(n.text()),
            }
        }
        Query::Hex { id } => json!(normalized_id(&id)),
        Query::SelfCertifies { derived, claimed } => json!(device_id_self_certifies(&derived, &claimed)),
        Query::KeyFits { device, jwk } => json!(key_fits(&device, &jwk)),
    })
}

pub fn act(lineage: &Lineage, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        Action::Lay { public, private } => {
            let mut o = JsObject::new();
            o.set("publicKeyJwk", public);
            o.set("privateKeyJwk", private);
            o.set("createdAt", Jv::s(&iso(cx.clock.now())));
            let rec = Jv::Obj(o);
            put_seal(cx, &rec);
            (json!(rec.text()), true)
        }
        Action::Attach { device, identity, seal, at, sig, account } => {
            let out = attach(lineage, cx, &device, &identity, &seal, at, &sig, account.as_ref());
            let wrote = !out["cert"].is_null();
            (out, wrote)
        }
        Action::Store { device, jwk, name, drop_name } => {
            store(cx, &device, &jwk, name.as_deref(), drop_name);
            (Value::Null, true)
        }
        Action::LearnSeal { device, identity, cert } => {
            let (stored, new_seal) = learn_seal(lineage, cx, &device, &identity, &cert);
            (json!({ "stored": stored, "newSeal": new_seal }), stored)
        }
        Action::LearnPresence { device, jwk, name, certs } => {
            if !key_fits(&device, &jwk) {
                return Ok((json!({ "learned": false, "newSeal": false }), false));
            }
            store(cx, &device, &jwk, name.as_deref(), false);
            let mut new_seal = false;
            if let Some(Jv::Obj(c)) = &certs {
                if let Some(cert) = c.get(&device) {
                    new_seal = learn_seal(lineage, cx, &device, &jwk, cert).1;
                }
            }
            (json!({ "learned": true, "newSeal": new_seal }), true)
        }
        Action::Tidy => {
            let gone = tidy(cx)?;
            (json!(gone), gone > 0)
        }
    })
}
