//! The web app's face of `olm` (3534c; in the start module only — the cards
//! module of the split carries no 1:1 sessions, card 0.134.5): wasm-bindgen classes the TypeScript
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

