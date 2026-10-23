//! The CLI device's state (3640i): one JSON file in the state folder. A test
//! tool's file, plain on disk — the test accounts it holds are dev accounts.
//!
//! It keeps what the web app keeps in its stores for one identity: the device
//! key (the identity), the account key and its two proofs, the Olm account,
//! the Signal fields of the bundle, and the contacts it made with their
//! learned, checked bundles.

use crate::crypto::{b64, random_bytes, P256};
use crate::signal::CurveKey;
use aregoland_core::olm::Account;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub type Result<T> = std::result::Result<T, String>;

#[derive(Serialize, Deserialize, Clone)]
pub struct Contact {
    pub device_id: String,
    pub display_name: String,
    pub public_key_jwk: Value,
    /// The peer's bundle, checked (`bundle::verify`) before it was kept.
    pub bundle: Option<Value>,
    pub added_at: u64,
    /// How it came: "request-accepted" (we asked, they answered), "accepted"
    /// (they asked, we answered).
    pub how: String,
}

#[derive(Serialize, Deserialize)]
pub struct State {
    pub display_name: String,
    pub device_key_d: String,
    pub account_key_d: String,
    pub olm_pickle: String,
    pub olm_pickle_key_hex: String,
    pub signal_identity_private_hex: String,
    pub signed_pre_key_private_hex: String,
    pub signed_pre_key_signature_b64: String,
    pub registration_id: u32,
    pub signed_pre_key_id: u32,
    #[serde(default)]
    pub contacts: BTreeMap<String, Contact>,
    /// Targets we sent a contact request to (an answer from them is welcome).
    #[serde(default)]
    pub asked: BTreeMap<String, u64>,
    #[serde(default)]
    pub test_role: Option<String>,
    /// Olm sessions per peer device, newest first, pickled under the account's
    /// pickle key (as `olm/store.ts` keeps them).
    #[serde(default)]
    pub olm_sessions: BTreeMap<String, Vec<String>>,
    /// The account this device belongs to (3640k): its anchor hash and the
    /// account secret the sync key comes from.
    #[serde(default)]
    pub eudi_hash: Option<String>,
    #[serde(default)]
    pub account_secret: Option<String>,
    #[serde(skip)]
    pub path: PathBuf,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64
}

impl State {
    pub fn create(dir: &Path, display_name: &str) -> Result<State> {
        let path = dir.join("state.json");
        if path.exists() {
            return Err(format!("{} already holds an identity", path.display()));
        }
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let pickle_key = random_bytes(32);
        let mut olm = Account::new();
        olm.generate_fallback_key();
        let identity = CurveKey::generate();
        let spk = CurveKey::generate();
        let sig = identity.xeddsa_sign(&spk.public_signal());
        let reg = u32::from_be_bytes(random_bytes(4).try_into().unwrap()) % 16380 + 1;
        let s = State {
            display_name: display_name.to_string(),
            device_key_d: P256::generate().d(),
            account_key_d: P256::generate().d(),
            olm_pickle: olm.pickle(&pickle_key)?,
            olm_pickle_key_hex: hex::encode(&pickle_key),
            signal_identity_private_hex: hex::encode(identity.private),
            signed_pre_key_private_hex: hex::encode(spk.private),
            signed_pre_key_signature_b64: b64(&sig),
            registration_id: reg,
            signed_pre_key_id: 1,
            contacts: BTreeMap::new(),
            asked: BTreeMap::new(),
            test_role: None,
            olm_sessions: BTreeMap::new(),
            eudi_hash: None,
            account_secret: None,
            path,
        };
        s.save()?;
        Ok(s)
    }

    pub fn load(dir: &Path) -> Result<State> {
        let path = dir.join("state.json");
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e} (run `init` first)", path.display()))?;
        let mut s: State = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
        s.path = path;
        Ok(s)
    }

    pub fn save(&self) -> Result<()> {
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string_pretty(self).unwrap()).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|e| e.to_string())
    }

    pub fn device_key(&self) -> P256 {
        P256::from_d(&self.device_key_d).expect("device key in state")
    }

    pub fn account_key(&self) -> P256 {
        P256::from_d(&self.account_key_d).expect("account key in state")
    }

    pub fn device_id(&self) -> String {
        self.device_key().device_id()
    }

    pub fn olm(&self) -> Account {
        Account::from_pickle(&self.olm_pickle, &hex::decode(&self.olm_pickle_key_hex).unwrap()).expect("olm account in state")
    }

    /// `accountKeyCert` (the device key over the account key) and
    /// `accountKeySignature` (the account key over the device id) —
    /// `account-key-cert.ts`.
    pub fn account_proofs(&self) -> (Value, String, String) {
        let account = self.account_key();
        let jwk = account.jwk();
        let canonical = json!({ "kty": jwk["kty"], "crv": jwk["crv"], "x": jwk["x"], "y": jwk["y"] }).to_string();
        let cert = self.device_key().sign(&format!("aregoland-account-key-cert:v1:{canonical}"));
        let binding = account.sign(&format!("aregoland-account-device-binding:v1:{}", self.device_id()));
        (jwk, cert, binding)
    }

    pub fn pickle_key(&self) -> Vec<u8> {
        hex::decode(&self.olm_pickle_key_hex).unwrap()
    }

    pub fn save_olm(&mut self, account: &Account) -> Result<()> {
        self.olm_pickle = account.pickle(&self.pickle_key())?;
        self.save()
    }

    pub fn signal_identity(&self) -> CurveKey {
        CurveKey::from_private(hex::decode(&self.signal_identity_private_hex).unwrap().try_into().unwrap())
    }

    pub fn signed_pre_key(&self) -> CurveKey {
        CurveKey::from_private(hex::decode(&self.signed_pre_key_private_hex).unwrap().try_into().unwrap())
    }
}
