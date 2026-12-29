//! The account key's certificate and device binding (card 2 „Konto-Schlüssel",
//! 834, 1221k, 1559, 1622, 1843), moved into the core from
//! `src/app/lib/account-key-cert.ts` (3642o, card 2 rest part 5c, 3995a):
//!
//! * the stored records `aregoland_account_key_cert` (`{pub, sig}`: the
//!   device key's signature over the account key) and
//!   `aregoland_account_device_binding` (`{pub, deviceId, sig}`: the account
//!   key's signature over this device's id) — each valid only for the
//!   current account key and the current identity (7180: the certificate only
//!   while the device key of now signed it);
//! * the two payloads (`aregoland-account-key-cert:v1:` + the key's canonical
//!   form, `aregoland-account-device-binding:v1:` + the id);
//! * the chain checks: device id → device key (self-certifying) → account key
//!   (the certificate) → payload (the account key's signature), with and
//!   without the question whether the account key is retired, the
//!   certificate alone, and the acting device's certificate through a key it
//!   converged from (only over carried, checked `merge` statements);
//! * the own certificate for an actor's proof (the current one, or the old
//!   one when the key only converged since);
//! * the pairing payload's anchor: carried unchecked into a stored contact
//!   request, or proven over the whole chain (and not bound while the key's
//!   succession is contested).
//!
//! **Start module** (card 0.134.5): every pairing payload carries the binding
//! and every received device list, house proof and group proof checks the
//! chain; the lineage part this asks is in the start module too.
//!
//! What stays on the web: making both signatures (the device key may be
//! WebAuthn or the Android key store; the account key is WebCrypto), the
//! further identities' own certificates (`identities/`), the seal cert and
//! the self entry's announcement after a new certificate, the page's event
//! and the two warnings a pairing logs.
//!
//! **JavaScript's rules kept.** Values cross as JSON text; truthiness is
//! JavaScript's; a key is read as WebCrypto's `importKey` reads it — for the
//! device id as an extractable key (`ext: false` refused), for `verify` as
//! the lineage part reads it; a raw signature is read with the browser's
//! forgiving `atob`; a device id that is no string never self-certifies (the
//! web threw and caught).

use std::collections::HashSet;
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::cards::account::account_key::{canonical, load_record};
use crate::cards::account::lineage::{verify_key, Lineage};
use crate::cards::account::roster::{truthy, Io};
use crate::crypto::P256Public;
use crate::doors::keys;
use crate::formats::account::{key_self_certifies, verify_any_identity_signature};
use crate::js::{atob, JsObject};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

const CERT_DOMAIN: &str = "aregoland-account-key-cert:v1:";
const DEVICE_BINDING_DOMAIN: &str = "aregoland-account-device-binding:v1:";
const WA1_PREFIX: &str = "WA1:";

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `getAccountKeyCertSig()` for the page's own identity.
    Sig,
    /// Whether a binding record that reads is stored (`loadDeviceBinding`).
    BindingHeld,
    /// TS `getAccountDeviceBindingSig()` with the identity's device id.
    BindingSig { device_id: Option<Jv> },
    /// TS `getActorAccountKeyCertSig(lineage)`.
    ActorSig { lineage: Option<Jv> },
    /// TS `accountKeyCertPayload(jwk)`.
    Payload { jwk: Option<Jv> },
    /// TS `accountDeviceBindingPayload(deviceId)` (the id as `String(id)`).
    BindingPayload { device_id: Jv },
    /// TS `verifyAccountKeyChain` (`stored: false`) and
    /// `verifyStoredAccountKeyChain` (`stored: true`).
    Chain { stored: bool, sender: Option<Jv>, identity: Option<Jv>, account: Option<Jv>, cert: Option<Jv>, payload: Jv, sig: Option<Jv> },
    /// TS `verifyAccountKeyCertificate` (`actor: false`) and
    /// `verifyActorAccountKeyCertificate` (`actor: true`, with `lineage`).
    Certificate { actor: bool, device_id: Option<Jv>, identity: Option<Jv>, account: Option<Jv>, cert: Option<Jv>, lineage: Option<Jv> },
    /// TS `carriedAccountAnchor(share)`: the fields as JSON text.
    Carried { share: Option<Jv> },
    /// TS `provenAccountAnchor(share)`: `{"v": verdict, "anchor": fields}` as
    /// JSON text; the verdict is `none`, `unproven` (no proof carried, the
    /// web warns), `refused` (the chain fails, the web warns), `contested`
    /// (the web warns) or `bound`.
    Proven { share: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `saveStored({pub: canonical(jwk), sig})`.
    Save { jwk: Option<Jv>, sig: Jv },
    /// The binding record `{pub: canonical(jwk), deviceId, sig}`.
    SaveBinding { jwk: Option<Jv>, device_id: Option<Jv>, sig: Jv },
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("cert: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

fn text(m: &mut Members, k: &str) -> Result<Jv, String> {
    opt_text(m, k)?.ok_or_else(|| format!("cert: `{k}` is missing"))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "cert question")?;
        let out = match q.as_str() {
            "sig" => Query::Sig,
            "bindingHeld" => Query::BindingHeld,
            "bindingSig" => Query::BindingSig { device_id: opt_text(&mut m, "deviceId")? },
            "actorSig" => Query::ActorSig { lineage: opt_text(&mut m, "lineage")? },
            "payload" => Query::Payload { jwk: opt_text(&mut m, "jwk")? },
            "bindingPayload" => Query::BindingPayload { device_id: text(&mut m, "deviceId")? },
            "chain" => Query::Chain {
                stored: m.bool("stored")?,
                sender: opt_text(&mut m, "sender")?,
                identity: opt_text(&mut m, "identity")?,
                account: opt_text(&mut m, "account")?,
                cert: opt_text(&mut m, "cert")?,
                payload: text(&mut m, "payload")?,
                sig: opt_text(&mut m, "sig")?,
            },
            "certificate" => Query::Certificate {
                actor: m.bool("actor")?,
                device_id: opt_text(&mut m, "deviceId")?,
                identity: opt_text(&mut m, "identity")?,
                account: opt_text(&mut m, "account")?,
                cert: opt_text(&mut m, "cert")?,
                lineage: opt_text(&mut m, "lineage")?,
            },
            "carried" => Query::Carried { share: opt_text(&mut m, "share")? },
            "proven" => Query::Proven { share: opt_text(&mut m, "share")? },
            other => return Err(format!("cert question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "cert action")?;
        let out = match op.as_str() {
            "save" => Action::Save { jwk: opt_text(&mut m, "jwk")?, sig: text(&mut m, "sig")? },
            "saveBinding" => Action::SaveBinding { jwk: opt_text(&mut m, "jwk")?, device_id: opt_text(&mut m, "deviceId")?, sig: text(&mut m, "sig")? },
            other => return Err(format!("cert action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the stored records ──────────────────────────────────────────────────────

fn is_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

/// The page's own identity as stored: its device id and its public key.
pub(super) fn own_identity(cx: &Context) -> Option<(String, Jv)> {
    let rec = Jv::parse(&Io::new(cx).get(&keys::AREGOLAND_IDENTITY)?)?;
    let Some(Jv::Str(id)) = rec.get("deviceId") else { return None };
    let id = lossy(id);
    let jwk = rec.get("publicKeyJwk").filter(|j| j.truthy())?.clone();
    (!id.is_empty()).then_some((id, jwk))
}

/// Signatures of this device found good in this run: the own certificates are
/// read at every pairing payload and device list, the check costs one
/// signature each.
static OWN_SIGNED: Mutex<Option<HashSet<String>>> = Mutex::new(None);
const OWN_SIGNED_MAX: usize = 32;

/// `check` once per (`key`, `signature`, `data`); only a good answer is kept.
pub(super) fn own_signed(key: &Jv, signature: &str, data: &str, check: impl FnOnce() -> bool) -> bool {
    let id = format!("{}\u{0}{signature}\u{0}{data}", canonical(Some(key)));
    if OWN_SIGNED.lock().is_ok_and(|c| c.as_ref().is_some_and(|s| s.contains(&id))) {
        return true;
    }
    if !check() {
        return false;
    }
    if let Ok(mut c) = OWN_SIGNED.lock() {
        let set = c.get_or_insert_with(HashSet::new);
        if set.len() >= OWN_SIGNED_MAX {
            set.clear();
        }
        set.insert(id);
    }
    true
}

/// TS `loadStored`: `{pub, sig}` both text, else nothing.
///
/// 7180: and signed by the key this device has NOW. Linking gives a device
/// that already had an account a new identity; the account key and its
/// certificate stay, and a certificate of the old identity proves nothing for
/// the new id: no house listed the device, and none reached it. It counts as
/// missing, so `ensureAccountKeyCert` makes a new one. Without a readable
/// identity there is nothing to hold it against.
fn load_cert(io: &Io) -> Option<Jv> {
    let parsed = Jv::parse(&io.get(&keys::AREGOLAND_ACCOUNT_KEY_CERT)?)?;
    let (true, Some(Jv::Str(key)), Some(Jv::Str(sig))) = (parsed.truthy(), parsed.get("pub"), parsed.get("sig")) else { return None };
    if let Some((_, jwk)) = own_identity(io.cx) {
        let (data, sig) = (format!("{CERT_DOMAIN}{}", lossy(key)), lossy(sig));
        if !own_signed(&jwk, &sig, &data, || signature_holds(&jwk, Some(&Jv::s(&sig)), &data)) {
            return None;
        }
    }
    Some(parsed)
}

/// TS `loadDeviceBinding`: `{pub, deviceId, sig}` all text, else nothing.
fn load_binding(io: &Io) -> Option<Jv> {
    let parsed = Jv::parse(&io.get(&keys::AREGOLAND_ACCOUNT_DEVICE_BINDING)?)?;
    (parsed.truthy() && is_str(parsed.get("pub")) && is_str(parsed.get("deviceId")) && is_str(parsed.get("sig"))).then_some(parsed)
}

/// `stored.pub === canonicalAccountKeyPub(jwk)`.
fn pub_is(stored: &Jv, jwk: Option<&Jv>) -> bool {
    stored.get("pub").is_some_and(|p| *p == Jv::s(&canonical(jwk)))
}

/// The current account key's public half (`getAccountPublicKeyJwk()`).
fn current_key(io: &Io) -> Option<Jv> {
    load_record(io).and_then(|r| r.get("publicKeyJwk").cloned())
}

/// TS `getAccountKeyCertSig()`.
fn cert_sig(io: &Io) -> Option<Jv> {
    let stored = load_cert(io)?;
    let current = current_key(io)?;
    pub_is(&stored, Some(&current)).then(|| stored.get("sig").cloned()).flatten()
}

/// TS `getAccountDeviceBindingSig()` once the identity's id is known.
fn binding_sig(io: &Io, device_id: Option<&Jv>) -> Option<Jv> {
    let stored = load_binding(io)?;
    let current = current_key(io)?;
    let id = device_id?;
    (pub_is(&stored, Some(&current)) && stored.get("deviceId") == Some(id)).then(|| stored.get("sig").cloned()).flatten()
}

// ── the chain ───────────────────────────────────────────────────────────────

/// TS `certPayload(jwk)`.
fn cert_payload(jwk: Option<&Jv>) -> String {
    format!("{CERT_DOMAIN}{}", canonical(jwk))
}

/// `importKey("jwk", jwk, ECDSA P-256, true, ["verify"])` — as for `verify`,
/// and an extractable import refuses a key that says `ext: false`.
pub(crate) fn id_key(jwk: &Jv) -> Option<P256Public> {
    if jwk.get("ext").is_some_and(|e| !e.truthy()) {
        return None;
    }
    verify_key(jwk)
}

/// TS `isKeySelfCertifying(deviceId, jwk)`.
pub(crate) fn self_certifying(device_id: &Jv, jwk: &Jv) -> bool {
    if !device_id.truthy() || !jwk.truthy() {
        return false;
    }
    // `deviceIdHex` reads `.replace` of the id: anything but text threw.
    let Jv::Str(id) = device_id else { return false };
    id_key(jwk).is_some_and(|key| key_self_certifies(&lossy(id), &key))
}

/// TS `verifyAnyIdentitySignature(jwk, signature, data)`.
pub(crate) fn signature_holds(jwk: &Jv, signature: Option<&Jv>, data: &str) -> bool {
    let Some(Jv::Str(sig)) = signature else { return false };
    let Some(key) = verify_key(jwk) else { return false };
    let sig = lossy(sig);
    if sig.starts_with(WA1_PREFIX) {
        return verify_any_identity_signature(&key, &sig, data);
    }
    atob(&sig).is_some_and(|raw| key.verify(data.as_bytes(), &raw))
}

/// TS `certificateHolds`: links 1 and 2, without the retirement question.
fn certificate_holds(device_id: Option<&Jv>, identity: Option<&Jv>, account: Option<&Jv>, cert: Option<&Jv>) -> bool {
    let (Some(device_id), Some(identity)) = (device_id, identity) else { return false };
    if !device_id.truthy() || !identity.truthy() || !truthy(account) || !truthy(cert) {
        return false;
    }
    self_certifying(device_id, identity) && signature_holds(identity, cert, &cert_payload(account))
}

struct Chain<'a> {
    sender: Option<&'a Jv>,
    identity: Option<&'a Jv>,
    account: Option<&'a Jv>,
    cert: Option<&'a Jv>,
    payload: &'a str,
    sig: Option<&'a Jv>,
}

/// TS `verifyStoredAccountKeyChain`.
fn stored_chain(c: &Chain) -> bool {
    if !truthy(c.sig) || !truthy(c.account) {
        return false;
    }
    certificate_holds(c.sender, c.identity, c.account, c.cert) && c.account.is_some_and(|a| signature_holds(a, c.sig, c.payload))
}

/// TS `verifyAccountKeyChain`: a retired account key proves nothing.
fn live_chain(lineage: &Lineage, cx: &Context, c: &Chain) -> bool {
    if !truthy(c.account) || lineage.retired(cx, c.account, None) {
        return false;
    }
    stored_chain(c)
}

/// TS `verifyAccountKeyCertificate`.
fn certificate(lineage: &Lineage, cx: &Context, device_id: Option<&Jv>, identity: Option<&Jv>, account: Option<&Jv>, cert: Option<&Jv>) -> bool {
    if !truthy(account) || lineage.retired(cx, account, None) {
        return false;
    }
    certificate_holds(device_id, identity, account, cert)
}

/// TS `verifyActorAccountKeyCertificate`: also through a predecessor the key
/// converged from — never for a retired key, never past the device's own key.
fn actor_certificate(lineage: &Lineage, cx: &Context, device_id: Option<&Jv>, identity: Option<&Jv>, account: Option<&Jv>, cert: Option<&Jv>, carried: Option<&Jv>) -> bool {
    if certificate(lineage, cx, device_id, identity, account, cert) {
        return true;
    }
    if !truthy(account) || lineage.retired(cx, account, carried) {
        return false;
    }
    lineage.converged(cx, account, carried).iter().any(|prev| certificate_holds(device_id, identity, Some(prev), cert))
}

/// The account key's public half now (`getAccountPublicKeyJwk()`), for card
/// 2's seal keys (4455c).
pub(super) fn current_account_key(cx: &Context) -> Option<Jv> {
    current_key(&Io::new(cx))
}

/// TS `verifyActorAccountKeyCertificate` for card 2's seal keys (4455c).
pub(super) fn actor_certificate_holds(lineage: &Lineage, cx: &Context, device_id: &Jv, identity: &Jv, account: &Jv, cert: &Jv, carried: &Jv) -> bool {
    actor_certificate(lineage, cx, Some(device_id), Some(identity), Some(account), Some(cert), Some(carried))
}

/// TS `verifyData(jwk, signature, data)`: a plain software-key signature —
/// a WebAuthn envelope is refused.
pub(super) fn plain_signature_holds(jwk: &Jv, signature: &str, data: &str) -> bool {
    if signature.starts_with(WA1_PREFIX) {
        return false;
    }
    let Some(key) = verify_key(jwk) else { return false };
    atob(signature).is_some_and(|raw| key.verify(data.as_bytes(), &raw))
}

/// TS `getActorAccountKeyCertSig(lineage)`.
fn actor_sig(lineage: &Lineage, cx: &Context, io: &Io, carried: Option<&Jv>) -> Option<Jv> {
    // `if (current) return current`: an empty signature reads as none.
    if let Some(sig) = cert_sig(io).filter(Jv::truthy) {
        return Some(sig);
    }
    let stored = load_cert(io)?;
    let current = current_key(io)?;
    let prevs = lineage.converged(cx, Some(&current), carried);
    prevs.iter().any(|prev| pub_is(&stored, Some(prev))).then(|| stored.get("sig").cloned()).flatten()
}

// ── the pairing payload's anchor ────────────────────────────────────────────

/// `share?.k`: a member of an object; nothing on anything else.
fn field<'a>(share: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    share.filter(|s| s.truthy()).and_then(|s| s.get(k))
}

/// TS `carriedAccountAnchor`.
fn carried(share: Option<&Jv>) -> Jv {
    let mut o = JsObject::new();
    let jwk = field(share, "accountKeyJwk");
    if truthy(jwk) {
        for k in ["accountKeyJwk", "accountKeyCert", "accountKeySignature"] {
            if let Some(v) = field(share, k).filter(|v| v.truthy()) {
                o.set(k, v.clone());
            }
        }
    }
    Jv::Obj(o)
}

/// JavaScript's `DEVICE_BINDING_DOMAIN + id` for a text id; any other id
/// fails the chain before the payload is read.
fn binding_payload_of(id: Option<&Jv>) -> String {
    match id {
        Some(Jv::Str(s)) => format!("{DEVICE_BINDING_DOMAIN}{}", lossy(s)),
        _ => String::new(),
    }
}

/// TS `provenAccountAnchor`.
fn proven(lineage: &Lineage, cx: &Context, share: Option<&Jv>) -> Jv {
    let verdict = |v: &str, anchor: JsObject<Jv>| {
        let mut o = JsObject::new();
        o.set("v", Jv::s(v));
        o.set("anchor", Jv::Obj(anchor));
        Jv::Obj(o)
    };
    let account = field(share, "accountKeyJwk");
    if !truthy(account) {
        return verdict("none", JsObject::new());
    }
    let cert = field(share, "accountKeyCert");
    let sig = field(share, "accountKeySignature");
    if !truthy(cert) || !truthy(sig) {
        return verdict("unproven", JsObject::new());
    }
    let sender = field(share, "deviceId");
    let payload = binding_payload_of(sender);
    let chain = Chain { sender, identity: field(share, "publicKeyJwk"), account, cert, payload: &payload, sig };
    if !live_chain(lineage, cx, &chain) {
        return verdict("refused", JsObject::new());
    }
    if lineage.contested(cx, account, None) {
        return verdict("contested", JsObject::new());
    }
    let mut anchor = JsObject::new();
    anchor.set("accountKeyJwk", account.cloned().unwrap_or(Jv::Null));
    anchor.set("accountKeyCert", cert.cloned().unwrap_or(Jv::Null));
    verdict("bound", anchor)
}

/// A text that crossed as JSON text (`String(…)` on the web).
fn as_text(v: &Jv) -> String {
    match v {
        Jv::Str(s) => lossy(s),
        other => other.text(),
    }
}

fn or_null(v: Option<Jv>) -> Value {
    match v {
        Some(Jv::Str(s)) => json!(lossy(&s)),
        Some(other) => json!(other.text()),
        None => Value::Null,
    }
}

// ── the part ────────────────────────────────────────────────────────────────

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let mut io = Io::new(cx);
    let out = match a {
        Action::Save { jwk, sig } => {
            let mut o = JsObject::new();
            o.set("pub", Jv::s(&canonical(jwk.as_ref())));
            o.set("sig", sig);
            json!(io.put(&keys::AREGOLAND_ACCOUNT_KEY_CERT, &Jv::Obj(o).text()))
        }
        Action::SaveBinding { jwk, device_id, sig } => {
            let mut o = JsObject::new();
            o.set("pub", Jv::s(&canonical(jwk.as_ref())));
            if let Some(id) = device_id {
                o.set("deviceId", id);
            }
            o.set("sig", sig);
            json!(io.put(&keys::AREGOLAND_ACCOUNT_DEVICE_BINDING, &Jv::Obj(o).text()))
        }
    };
    Ok((out, io.wrote))
}

pub fn query(lineage: &Lineage, cx: &Context, q: Query) -> Result<Value, CoreError> {
    let io = Io::new(cx);
    Ok(match q {
        Query::Sig => or_null(cert_sig(&io)),
        Query::BindingHeld => json!(load_binding(&io).is_some()),
        Query::BindingSig { device_id } => or_null(binding_sig(&io, device_id.as_ref())),
        Query::ActorSig { lineage: carried } => or_null(actor_sig(lineage, cx, &io, carried.as_ref())),
        Query::Payload { jwk } => json!(cert_payload(jwk.as_ref())),
        Query::BindingPayload { device_id } => json!(binding_payload_of(Some(&device_id))),
        Query::Chain { stored, sender, identity, account, cert, payload, sig } => {
            let payload = as_text(&payload);
            let c = Chain { sender: sender.as_ref(), identity: identity.as_ref(), account: account.as_ref(), cert: cert.as_ref(), payload: &payload, sig: sig.as_ref() };
            json!(if stored { stored_chain(&c) } else { live_chain(lineage, cx, &c) })
        }
        Query::Certificate { actor, device_id, identity, account, cert, lineage: carried } => json!(if actor {
            actor_certificate(lineage, cx, device_id.as_ref(), identity.as_ref(), account.as_ref(), cert.as_ref(), carried.as_ref())
        } else {
            certificate(lineage, cx, device_id.as_ref(), identity.as_ref(), account.as_ref(), cert.as_ref())
        }),
        Query::Carried { share } => json!(carried(share.as_ref()).text()),
        Query::Proven { share } => json!(proven(lineage, cx, share.as_ref()).text()),
    })
}
