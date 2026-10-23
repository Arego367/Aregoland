//! The web app's face of `olm` (3534c): wasm-bindgen classes the TypeScript
//! layer `src/app/lib/olm/` calls. Errors arrive in JS as thrown strings.

use wasm_bindgen::prelude::*;

use crate::olm;

fn js(e: String) -> JsError {
    JsError::new(&e)
}

#[wasm_bindgen]
pub struct OlmAccount(olm::Account);

#[wasm_bindgen(getter_with_clone)]
pub struct OlmEncrypted {
    #[wasm_bindgen(js_name = messageType)]
    pub message_type: u32,
    pub body: Vec<u8>,
}

#[wasm_bindgen(getter_with_clone)]
pub struct OlmInbound {
    session: Option<OlmSession>,
    pub plaintext: Vec<u8>,
}

#[wasm_bindgen]
impl OlmInbound {
    /// The new session; taken once.
    #[wasm_bindgen(js_name = takeSession)]
    pub fn take_session(&mut self) -> Option<OlmSession> {
        self.session.take()
    }
}

#[wasm_bindgen]
impl OlmAccount {
    #[wasm_bindgen(constructor)]
    pub fn new() -> OlmAccount {
        OlmAccount(olm::Account::new())
    }

    #[wasm_bindgen(js_name = fromPickle)]
    pub fn from_pickle(pickle: &str, key: &[u8]) -> Result<OlmAccount, JsError> {
        olm::Account::from_pickle(pickle, key).map(OlmAccount).map_err(js)
    }

    pub fn pickle(&self, key: &[u8]) -> Result<String, JsError> {
        self.0.pickle(key).map_err(js)
    }

    #[wasm_bindgen(js_name = curve25519Key)]
    pub fn curve25519_key(&self) -> String {
        self.0.curve25519_key()
    }

    #[wasm_bindgen(js_name = ed25519Key)]
    pub fn ed25519_key(&self) -> String {
        self.0.ed25519_key()
    }

    pub fn sign(&self, message: &[u8]) -> String {
        self.0.sign(message)
    }

    #[wasm_bindgen(js_name = generateFallbackKey)]
    pub fn generate_fallback_key(&mut self) -> Option<String> {
        self.0.generate_fallback_key()
    }

    #[wasm_bindgen(js_name = fallbackKey)]
    pub fn fallback_key(&self) -> Option<String> {
        self.0.fallback_key()
    }

    #[wasm_bindgen(js_name = createOutboundSession)]
    pub fn create_outbound_session(
        &self,
        identity_key: &str,
        fallback_key: &str,
    ) -> Result<OlmSession, JsError> {
        self.0.create_outbound_session(identity_key, fallback_key).map(OlmSession).map_err(js)
    }

    #[wasm_bindgen(js_name = createInboundSession)]
    pub fn create_inbound_session(
        &mut self,
        their_identity_key: &str,
        pre_key_body: &[u8],
    ) -> Result<OlmInbound, JsError> {
        let inbound = self.0.create_inbound_session(their_identity_key, pre_key_body).map_err(js)?;
        Ok(OlmInbound { session: Some(OlmSession(inbound.session)), plaintext: inbound.plaintext })
    }
}

impl Default for OlmAccount {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
pub struct OlmSession(olm::Session);

#[wasm_bindgen]
impl OlmSession {
    #[wasm_bindgen(js_name = fromPickle)]
    pub fn from_pickle(pickle: &str, key: &[u8]) -> Result<OlmSession, JsError> {
        olm::Session::from_pickle(pickle, key).map(OlmSession).map_err(js)
    }

    pub fn pickle(&self, key: &[u8]) -> Result<String, JsError> {
        self.0.pickle(key).map_err(js)
    }

    #[wasm_bindgen(js_name = sessionId)]
    pub fn session_id(&self) -> String {
        self.0.session_id()
    }

    #[wasm_bindgen(js_name = matchesPreKey)]
    pub fn matches_pre_key(&self, pre_key_body: &[u8]) -> bool {
        self.0.matches_pre_key(pre_key_body)
    }

    pub fn encrypt(&mut self, plaintext: &[u8]) -> Result<OlmEncrypted, JsError> {
        let e = self.0.encrypt(plaintext).map_err(js)?;
        Ok(OlmEncrypted { message_type: e.message_type, body: e.body })
    }

    pub fn decrypt(&mut self, message_type: u32, body: &[u8]) -> Result<Vec<u8>, JsError> {
        self.0.decrypt(message_type, body).map_err(js)
    }
}

#[wasm_bindgen(js_name = preKeyIdentityKey)]
pub fn pre_key_identity_key(body: &[u8]) -> Result<String, JsError> {
    olm::pre_key_identity_key(body).map_err(js)
}

#[wasm_bindgen(js_name = verifyEd25519)]
pub fn verify_ed25519(key: &str, message: &[u8], signature: &str) -> bool {
    olm::verify_ed25519(key, message, signature)
}

// ── The app model (N2, 3642n) ────────────────────────────────────────────
//
// One `AppCore` per page, made at boot (`src/app/lib/core/app-core.ts`). Its
// store is the web's own store door (`local-store.ts`), handed in as four
// functions, so what the core writes goes through the same reach check,
// sealing and refusal bookkeeping as every other write of the web app. The
// module cards cross as JSON (`viewmodel::JsonFace`).

use std::sync::Arc;

use js_sys::{Array, Function, Reflect};

use crate::doors::{KeyFamily, LocalKey};
use crate::store::{Store, StoreError};
use crate::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use crate::world::World;

/// A JS function held by the core. The WebAssembly module runs on one thread
/// (no shared memory, no workers into it), so the `Send`/`Sync` the store and
/// the change channel ask for cannot be broken here.
struct JsFn(Function);
unsafe impl Send for JsFn {}
unsafe impl Sync for JsFn {}

impl JsFn {
    fn from(obj: &JsValue, name: &str) -> Result<JsFn, JsError> {
        Reflect::get(obj, &JsValue::from_str(name))
            .ok()
            .and_then(|f| f.dyn_into::<Function>().ok())
            .map(JsFn)
            .ok_or_else(|| JsError::new(&format!("store: no function {name}")))
    }
}

fn thrown(e: JsValue) -> StoreError {
    StoreError::Backend(e.as_string().or_else(|| Reflect::get(&e, &"message".into()).ok().and_then(|m| m.as_string())).unwrap_or_else(|| "the store threw".into()))
}

/// The web's store door: `get(name) → string | null`, `committed(name) →
/// string | null` (without the shelf of refused writes), `put(name, value) →
/// boolean` (false = refused, e.g. full), `remove(name)`, `list(prefix) →
/// string[]`.
struct JsStore {
    get: JsFn,
    committed: JsFn,
    put: JsFn,
    remove: JsFn,
    list: JsFn,
}

impl Store for JsStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        let v = self.get.0.call1(&JsValue::NULL, &JsValue::from_str(key.name())).map_err(thrown)?;
        Ok(v.as_string().map(String::into_bytes))
    }

    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        let v = self.committed.0.call1(&JsValue::NULL, &JsValue::from_str(key.name())).map_err(thrown)?;
        Ok(v.as_string().map(String::into_bytes))
    }

    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        // The web stores text; a module that keeps bytes encodes them first.
        let text = std::str::from_utf8(value).map_err(|_| StoreError::Backend(format!("{}: the web store keeps text only", key.name())))?;
        let ok = self.put.0.call2(&JsValue::NULL, &JsValue::from_str(key.name()), &JsValue::from_str(text)).map_err(thrown)?;
        if ok.as_bool() == Some(true) {
            Ok(())
        } else {
            Err(StoreError::Backend(format!("{}: the store refused the write", key.name())))
        }
    }

    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.remove.0.call1(&JsValue::NULL, &JsValue::from_str(key.name())).map_err(thrown)?;
        Ok(())
    }

    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        let names = self.list.0.call1(&JsValue::NULL, &JsValue::from_str(family.prefix())).map_err(thrown)?;
        let mut out: Vec<LocalKey> = Array::from(&names)
            .iter()
            .filter_map(|n| n.as_string())
            .filter(|n| n.starts_with(family.prefix()) && n.len() > family.prefix().len())
            .map(|n| family.key(&n[family.prefix().len()..]))
            .collect();
        out.sort_by(|a, b| a.name().cmp(b.name()));
        Ok(out)
    }
}

/// `"refused: <rule>"`, `"format: …"`, `"store: …"` — the adapter
/// (`app-core.ts`) turns the first into its typed refusal.
fn core_err(e: CoreError) -> JsError {
    JsError::new(&e.to_string())
}

fn card_of(n: u8) -> Result<Card, JsError> {
    Card::from_number(n).ok_or_else(|| JsError::new(&format!("format: no module card {n}")))
}

#[wasm_bindgen]
pub struct AppCore(AppModel);

#[wasm_bindgen]
impl AppCore {
    /// `world`: `"real"` (live) or `"test"` (dev); `store`: the four
    /// functions of the web's store door.
    #[wasm_bindgen(constructor)]
    pub fn new(world: &str, store: JsValue) -> Result<AppCore, JsError> {
        let world = match world {
            "real" => World::Real,
            "test" => World::Test,
            other => return Err(JsError::new(&format!("format: no world {other:?}"))),
        };
        let store = JsStore {
            get: JsFn::from(&store, "get")?,
            committed: JsFn::from(&store, "committed")?,
            put: JsFn::from(&store, "put")?,
            remove: JsFn::from(&store, "remove")?,
            list: JsFn::from(&store, "list")?,
        };
        Ok(AppCore(AppModel::new(Context { store: Arc::new(store), world, changes: Changes::new(), clock: Clock::system() })))
    }

    /// The card numbers the core carries.
    pub fn cards(&self) -> Vec<u8> {
        self.0.cards().into_iter().map(Card::number).collect()
    }

    /// The card's read model as JSON.
    pub fn read(&self, card: u8) -> Result<String, JsError> {
        self.0.read(card_of(card)?).map(|v| v.to_string()).map_err(core_err)
    }

    /// Answers one question (JSON) of the card's rules, as JSON.
    pub fn query(&self, card: u8, q: &str) -> Result<String, JsError> {
        let q = serde_json::from_str(q).map_err(|e| JsError::new(&format!("format: query is no JSON: {e}")))?;
        self.0.query(card_of(card)?, q).map(|v| v.to_string()).map_err(core_err)
    }

    /// Runs one action (JSON) of the card; its outcome as JSON.
    pub fn act(&mut self, card: u8, action: &str) -> Result<String, JsError> {
        let action = serde_json::from_str(action).map_err(|e| JsError::new(&format!("format: action is no JSON: {e}")))?;
        self.0.act(card_of(card)?, action).map(|v| v.to_string()).map_err(core_err)
    }

    /// `f(cardNumber)` after every change a module made; the number cancels it.
    pub fn subscribe(&self, f: Function) -> f64 {
        let f = JsFn(f);
        self.0.cx.changes.subscribe(move |card| {
            // A listener that throws must not stop the others nor the action.
            let _ = f.0.call1(&JsValue::NULL, &JsValue::from(card.number()));
        }) as f64
    }

    pub fn unsubscribe(&self, id: f64) {
        self.0.cx.changes.unsubscribe(id as u64);
    }
}
