//! The 1:1 Olm sessions of a native app (card 0 App Module.md 0.135, „Olm
//! sessions"; cover 6147, part 6147i) — the web's `src/app/lib/olm/sessions.ts`,
//! `store.ts`, the bundle half of `signal/key-manager.ts` and
//! `signal/peer-bundle-store.ts`, once in Rust for every native app.
//!
//! **Where it lies.** In the profile store (sealed SQLite, `crate::store`),
//! under the keys `olm/store.ts` declares for the native apps: the account
//! (`aregoland_olm_account`: its pickle, the pickle key, when its fallback key
//! was made, the registration id), the sessions per peer
//! (`aregoland_olm_sessions_<peer>`, newest first), the Olm identity key last
//! bound to a peer (`aregoland_olm_trusted_<peer>`), the peer's checked
//! bundle (`aregoland_peer_bundle_<peer>`) and the own signed bundle
//! (`aregoland_olm_bundle`). Every state change is in the store before a
//! ciphertext or plaintext is handed out (3425bh).
//!
//! **The rules** are the web's, asked from `cards::app::olm_rules` (trust,
//! anchor, which session encrypts, a message's kind, a stale fallback key,
//! the sessions kept, the first-use grants, the repair gate) — the grants and
//! the gate live in this book's own [`OlmRules`].
//!
//! **The bundle** (379e, v2 since 3534g): `{v:2, deviceId, registrationId,
//! olm:{identityKey, fallbackKey}, accountSig}`, `accountSig` the identity
//! key's signature over `deviceId:olm-bundle:v2:registrationId:identityKey:
//! fallbackKey`. The fallback key turns over weekly; vodozemac keeps the one
//! before, so a peer on last week's bundle still gets through.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::cards::app::olm_rules::{self as rules, OlmRules};
use crate::crypto;
use crate::doors::{families, keys, LocalKey};
use crate::formats::account;
use crate::jsv::jv::Jv;
use crate::olm::{Account, Session};
use crate::store::Store;

/// `FALLBACK_KEY_ROTATION_MS`: a fallback key older than a week is turned over.
pub const FALLBACK_KEY_ROTATION_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// Why a message did not seal or open (the web's error classes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OlmFault {
    /// No session and no bundle with Olm keys (`OlmNoSessionError`).
    NoSession,
    /// A first message with an identity key not bound to the peer (`OlmUntrustedError`).
    Untrusted,
    /// A first message on a fallback key rotated away (`OlmStaleKeyError`).
    Stale(String),
    /// Anything else: a broken message, the store, a pickle.
    Other(String),
}

impl std::fmt::Display for OlmFault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OlmFault::NoSession => write!(f, "olm_no_session"),
            OlmFault::Untrusted => write!(f, "olm_untrusted_identity"),
            OlmFault::Stale(d) => write!(f, "olm_stale_key: {d}"),
            OlmFault::Other(d) => write!(f, "{d}"),
        }
    }
}

type Result<T> = std::result::Result<T, OlmFault>;

fn other(e: impl std::fmt::Display) -> OlmFault {
    OlmFault::Other(e.to_string())
}

/// An opened message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opened {
    pub plaintext: Vec<u8>,
    /// A pre-key message (type 0): the peer opened a session on us (`olmType`).
    pub pre_key: bool,
    /// 4703s: it opened a new session beside standing ones — the peer started over.
    pub restarted: bool,
}

struct Loaded {
    account: Account,
    pickle_key: Zeroizing<Vec<u8>>,
    fallback_created_at: f64,
    registration_id: u32,
}

/// One profile's Olm state.
pub struct OlmBook {
    store: Arc<dyn Store>,
    rules: OlmRules,
    loaded: Option<Loaded>,
    live: HashMap<String, Vec<Session>>,
}

fn s(text: &str) -> Jv {
    Jv::s(text)
}

fn opt(text: Option<&str>) -> Jv {
    text.map_or(Jv::Null, Jv::s)
}

/// The text `accountSig` signs.
pub fn canonical_bundle(device_id: &str, registration_id: u32, identity_key: &str, fallback_key: &str) -> String {
    [device_id, "olm-bundle:v2", &registration_id.to_string(), identity_key, fallback_key].join(":")
}

/// `verifyPeerBundle`: a v2 bundle of the expected id, with Olm keys, signed
/// by the identity key that self-certifies the id. Returns its Olm keys.
pub fn verify_bundle(expected: &str, public_key_jwk: &Value, bundle: &Value) -> Option<(String, String)> {
    if bundle.get("v") != Some(&json!(2)) || bundle.get("deviceId").and_then(Value::as_str) != Some(expected) {
        return None;
    }
    let sig = bundle.get("accountSig").and_then(Value::as_str)?;
    let reg = bundle.get("registrationId").and_then(Value::as_u64).filter(|r| *r <= u32::MAX as u64)? as u32;
    let olm = bundle.get("olm")?;
    let ik = olm.get("identityKey").and_then(Value::as_str)?;
    let fk = olm.get("fallbackKey").and_then(Value::as_str)?;
    let key = account::public_from_jwk(public_key_jwk)?;
    if !account::key_self_certifies(expected, &key) {
        return None;
    }
    account::verify_any_identity_signature(&key, sig, &canonical_bundle(expected, reg, ik, fk)).then(|| (ik.to_string(), fk.to_string()))
}

impl OlmBook {
    pub fn new(store: Arc<dyn Store>) -> OlmBook {
        OlmBook { store, rules: OlmRules::default(), loaded: None, live: HashMap::new() }
    }

    fn read(&self, key: &LocalKey) -> Result<Option<String>> {
        Ok(self.store.get(key).map_err(other)?.map(|b| String::from_utf8_lossy(&b).into_owned()))
    }

    fn write(&self, key: &LocalKey, text: &str) -> Result<()> {
        self.store.put(key, text.as_bytes()).map_err(other)
    }

    fn save_account(&self) -> Result<()> {
        let l = self.loaded.as_ref().ok_or_else(|| other("no account"))?;
        let rec = json!({
            "pickle": l.account.pickle(&l.pickle_key).map_err(other)?,
            "pickleKey": crypto::b64(&l.pickle_key),
            "fallbackCreatedAt": l.fallback_created_at,
            "registrationId": l.registration_id,
        });
        self.write(&keys::AREGOLAND_OLM_ACCOUNT, &rec.to_string())
    }

    /// The account, loaded or made once (`initializeOlm`). A stored pickle
    /// that does not open is an error, never replaced by a new account: that
    /// would be a new identity for every contact.
    fn account(&mut self, now: f64) -> Result<&mut Loaded> {
        if self.loaded.is_none() {
            match self.read(&keys::AREGOLAND_OLM_ACCOUNT)? {
                Some(text) => {
                    let rec: Value = serde_json::from_str(&text).map_err(other)?;
                    let pickle_key = Zeroizing::new(crypto::b64_decode(rec["pickleKey"].as_str().unwrap_or("")).map_err(other)?);
                    let account = Account::from_pickle(rec["pickle"].as_str().unwrap_or(""), &pickle_key).map_err(OlmFault::Other)?;
                    self.loaded = Some(Loaded {
                        account,
                        pickle_key,
                        fallback_created_at: rec["fallbackCreatedAt"].as_f64().unwrap_or(0.0),
                        registration_id: rec["registrationId"].as_u64().map_or_else(new_registration_id, |r| r as u32),
                    });
                }
                None => {
                    let mut account = Account::new();
                    account.generate_fallback_key();
                    self.loaded = Some(Loaded {
                        account,
                        pickle_key: Zeroizing::new(crypto::random::<32>().map_err(other)?.to_vec()),
                        fallback_created_at: now,
                        registration_id: new_registration_id(),
                    });
                    self.save_account()?;
                }
            }
        }
        Ok(self.loaded.as_mut().expect("loaded above"))
    }

    /// The keys the bundle carries; a fallback key older than a week is turned over first.
    fn public_keys(&mut self, now: f64) -> Result<(String, String, u32)> {
        let l = self.account(now)?;
        if now - l.fallback_created_at > FALLBACK_KEY_ROTATION_MS {
            l.account.generate_fallback_key();
            l.fallback_created_at = now;
            self.save_account()?;
        }
        let l = self.loaded.as_ref().expect("loaded above");
        let fk = l.account.fallback_key().ok_or_else(|| other("olm_no_fallback_key"))?;
        Ok((l.account.curve25519_key(), fk, l.registration_id))
    }

    /// The own signed bundle (JSON text) for [device_id]: the stored one while
    /// it says exactly this, else a new one signed by [sign]; none when the
    /// key would not sign (the introduction then goes without one).
    pub fn own_bundle(&mut self, device_id: &str, now: f64, sign: &dyn Fn(&str) -> Option<String>) -> Result<Option<String>> {
        let (ik, fk, reg) = self.public_keys(now)?;
        if let Some(text) = self.read(&keys::AREGOLAND_OLM_BUNDLE)? {
            if let Ok(b) = serde_json::from_str::<Value>(&text) {
                let same = b["v"] == 2 && b["deviceId"] == device_id && b["registrationId"] == reg && b["olm"]["identityKey"] == ik.as_str() && b["olm"]["fallbackKey"] == fk.as_str();
                if same {
                    return Ok(Some(text));
                }
            }
        }
        let Some(sig) = sign(&canonical_bundle(device_id, reg, &ik, &fk)) else { return Ok(None) };
        let bundle = json!({ "v": 2, "deviceId": device_id, "registrationId": reg, "olm": { "identityKey": ik, "fallbackKey": fk }, "accountSig": sig }).to_string();
        self.write(&keys::AREGOLAND_OLM_BUNDLE, &bundle)?;
        Ok(Some(bundle))
    }

    /// `verifyAndStoreLearnedBundle`: a peer's bundle checked and kept.
    /// Returns whether it carries Olm keys (it always does once checked).
    pub fn learn_bundle(&mut self, peer: &str, public_key_jwk: &str, bundle: &str) -> Result<bool> {
        let jwk: Value = serde_json::from_str(public_key_jwk).map_err(other)?;
        let b: Value = serde_json::from_str(bundle).map_err(other)?;
        if verify_bundle(peer, &jwk, &b).is_none() {
            return Ok(false);
        }
        self.write(&families::AREGOLAND_PEER_BUNDLE_.key(peer), &b.to_string())?;
        Ok(true)
    }

    /// The Olm keys of the peer's learned bundle.
    fn bundle_keys(&self, peer: &str) -> Option<(String, String)> {
        let b: Value = serde_json::from_str(&self.read(&families::AREGOLAND_PEER_BUNDLE_.key(peer)).ok()??).ok()?;
        let olm = b.get("olm")?;
        Some((olm.get("identityKey")?.as_str()?.to_string(), olm.get("fallbackKey")?.as_str()?.to_string()))
    }

    fn sessions(&mut self, peer: &str) -> Result<&mut Vec<Session>> {
        if !self.live.contains_key(peer) {
            let key = self.loaded.as_ref().ok_or_else(|| other("no account"))?.pickle_key.clone();
            let mut list = Vec::new();
            if let Some(text) = self.read(&families::AREGOLAND_OLM_SESSIONS_.key(peer))? {
                let rec: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                for p in rec["sessions"].as_array().into_iter().flatten() {
                    // An unreadable one is dropped at the next save.
                    if let Some(s) = p["pickle"].as_str().and_then(|p| Session::from_pickle(p, &key).ok()) {
                        list.push(s);
                    }
                }
            }
            self.live.insert(peer.to_string(), list);
        }
        Ok(self.live.get_mut(peer).expect("inserted above"))
    }

    fn save_sessions(&mut self, peer: &str, now: f64) -> Result<()> {
        let key = self.loaded.as_ref().ok_or_else(|| other("no account"))?.pickle_key.clone();
        let cap = rules::SESSIONS_KEPT as usize;
        let list = self.sessions(peer)?;
        list.truncate(cap);
        let mut out = Vec::new();
        for (i, s) in list.iter().enumerate() {
            out.push(json!({ "pickle": s.pickle(&key).map_err(other)?, "lastUsed": now - i as f64 }));
        }
        self.write(&families::AREGOLAND_OLM_SESSIONS_.key(peer), &json!({ "sessions": out }).to_string())
    }

    fn drop_sessions(&mut self, peer: &str) -> Result<()> {
        self.live.remove(peer);
        self.store.remove(&families::AREGOLAND_OLM_SESSIONS_.key(peer)).map_err(other)
    }

    fn bound(&self, peer: &str) -> Result<Option<String>> {
        self.read(&families::AREGOLAND_OLM_TRUSTED_.key(peer))
    }

    /// Binds [key] to the peer; another key than before drops the old sessions (re-anchor).
    fn bind(&mut self, peer: &str, key: &str) -> Result<()> {
        let before = self.bound(peer)?;
        match rules::anchor(Some(&opt(before.as_deref())), Some(&s(key))) {
            "same" => return Ok(()),
            "rebind" => self.drop_sessions(peer)?,
            _ => {}
        }
        self.write(&families::AREGOLAND_OLM_TRUSTED_.key(peer), key)
    }

    /// `olmUsableFor`: a learned bundle with Olm keys, or a standing session.
    pub fn usable(&mut self, peer: &str, now: f64) -> Result<bool> {
        if self.bundle_keys(peer).is_some() {
            return Ok(true);
        }
        self.account(now)?;
        Ok(!self.sessions(peer)?.is_empty())
    }

    /// `olmPeerState`: sessions held, a bundle, a bound key — for the diagnostics.
    pub fn peer_state(&mut self, peer: &str, now: f64) -> Result<(u32, bool, bool)> {
        self.account(now)?;
        let n = self.sessions(peer)?.len() as u32;
        Ok((n, self.bundle_keys(peer).is_some(), self.bound(peer)?.is_some()))
    }

    /// `olmEncrypt`: on the newest session, else on a new one from the
    /// learned bundle's keys. In the store before it is handed out.
    pub fn encrypt(&mut self, peer: &str, plaintext: &[u8], now: f64) -> Result<(u32, Vec<u8>)> {
        self.account(now)?;
        let bundle = self.bundle_keys(peer);
        if let Some((ik, _)) = &bundle {
            let before = self.bound(peer)?;
            if rules::anchor(Some(&opt(before.as_deref())), Some(&s(ik))) != "same" {
                self.bind(peer, ik)?;
            }
        }
        let count = self.sessions(peer)?.len();
        match rules::enc_plan(bundle.is_some(), count as f64) {
            "none" => return Err(OlmFault::NoSession),
            "open" => {
                let (ik, fk) = bundle.expect("plan open has a bundle");
                let fresh = self.loaded.as_ref().expect("loaded").account.create_outbound_session(&ik, &fk).map_err(OlmFault::Other)?;
                self.sessions(peer)?.insert(0, fresh);
            }
            _ => {}
        }
        let out = self.sessions(peer)?[0].encrypt(plaintext).map_err(OlmFault::Other)?;
        self.save_sessions(peer, now)?;
        Ok((out.message_type, out.body))
    }

    /// `olmDecrypt`: a normal message on every session of the peer; a pre-key
    /// message on its own session, else a new one — only for an identity key
    /// the trust rule admits.
    pub fn decrypt(&mut self, peer: &str, message_type: u32, body: &[u8], now: f64) -> Result<Opened> {
        self.account(now)?;
        match rules::kind(Some(&Jv::Num(message_type as f64))) {
            "normal" => {
                let list = self.sessions(peer)?;
                let hit = (0..list.len()).find_map(|i| list[i].decrypt(message_type, body).ok().map(|p| (i, p)));
                let Some((i, plain)) = hit else { return Err(OlmFault::NoSession) };
                if i > 0 {
                    let first = list.remove(i);
                    list.insert(0, first);
                }
                self.save_sessions(peer, now)?;
                Ok(Opened { plaintext: plain, pre_key: false, restarted: false })
            }
            "prekey" => {
                let list = self.sessions(peer)?;
                if let Some(i) = list.iter().position(|s| s.matches_pre_key(body)) {
                    let plain = list[i].decrypt(message_type, body).map_err(OlmFault::Other)?;
                    if i > 0 {
                        let first = list.remove(i);
                        list.insert(0, first);
                    }
                    self.save_sessions(peer, now)?;
                    return Ok(Opened { plaintext: plain, pre_key: true, restarted: false });
                }
                let sender = crate::olm::pre_key_identity_key(body).map_err(OlmFault::Other)?;
                let bundle_key = self.bundle_keys(peer).map(|(ik, _)| ik);
                let bound = self.bound(peer)?;
                let first_use = self.rules.admits(None, Some(&s(peer)), now);
                let trusted = rules::trust(Some(&s(&sender)), Some(&opt(bundle_key.as_deref())), Some(&opt(bound.as_deref())), Some(&Jv::Bool(first_use)));
                if !trusted.truthy() {
                    return Err(OlmFault::Untrusted);
                }
                let inbound = match self.loaded.as_mut().expect("loaded").account.create_inbound_session(&sender, body) {
                    Ok(i) => i,
                    Err(text) => {
                        let wide: Vec<u16> = text.encode_utf16().collect();
                        return Err(if rules::inbound_error(&wide) == "stale" { OlmFault::Stale(text) } else { OlmFault::Other(text) });
                    }
                };
                self.rules.spend(None, Some(&s(peer)));
                self.bind(peer, &sender)?;
                let list = self.sessions(peer)?;
                let restarted = !list.is_empty();
                list.insert(0, inbound.session);
                self.save_sessions(peer, now)?;
                self.save_account()?;
                Ok(Opened { plaintext: inbound.plaintext, pre_key: true, restarted })
            }
            _ => Err(other(format!("olm_message_type {message_type}"))),
        }
    }

    /// `olmStartFresh` (4703v/5269c): a new outbound session from the learned
    /// bundle, put first; the ones held stay (the cap cuts the oldest).
    pub fn start_fresh(&mut self, peer: &str, now: f64) -> Result<bool> {
        self.account(now)?;
        let Some((ik, fk)) = self.bundle_keys(peer) else { return Ok(false) };
        self.bind(peer, &ik)?;
        let fresh = self.loaded.as_ref().expect("loaded").account.create_outbound_session(&ik, &fk).map_err(OlmFault::Other)?;
        self.sessions(peer)?.insert(0, fresh);
        self.save_sessions(peer, now)?;
        Ok(true)
    }

    /// `allowOlmFirstUseFor`: the live pair room's peer may open ONE session
    /// without a known bundle, for a short while (2943 C4).
    pub fn grant_first_use(&mut self, peer: &str, now: f64) {
        self.rules.grant(None, Some(&s(peer)), now);
    }

    /// `notePeerOpenedSession` (5034c).
    pub fn note_peer_opened(&mut self, peer: &str, now: f64) {
        self.rules.note(None, Some(&s(peer)), now);
    }

    /// `olmRepairFor`: `true` = start fresh, `false` = keep (the peer's own new session is young).
    pub fn repair_fresh(&self, peer: &str, now: f64) -> bool {
        self.rules.repair(None, Some(&s(peer)), now) == "fresh"
    }

    /// `dropOlmPeer` (3534f): the peer's sessions, bound key and bundle go.
    pub fn drop_peer(&mut self, peer: &str) -> Result<()> {
        self.drop_sessions(peer)?;
        self.store.remove(&families::AREGOLAND_OLM_TRUSTED_.key(peer)).map_err(other)?;
        self.store.remove(&families::AREGOLAND_PEER_BUNDLE_.key(peer)).map_err(other)
    }
}

/// `newRegistrationId`: 1..=16380.
fn new_registration_id() -> u32 {
    let n = crypto::random::<2>().map(u16::from_le_bytes).unwrap_or(1);
    ((n & 0x3fff) % 16380 + 1) as u32
}
