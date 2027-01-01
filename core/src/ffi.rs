//! The native apps' face of the app model (N2 bindings, 3997; card 0.133):
//! what the Kotlin, Swift and C# apps call. UniFFI generates their side from
//! this file (`core/bindgen`, `scripts/core-bindings.sh`); the generated
//! files lie in `native/shared/generated/bindings/`.
//!
//! It is the WebAssembly face (`wasm::AppCore`) for a native app: one
//! `AppCore` per open profile, every module card behind it as JSON
//! (`viewmodel::JsonFace`) — `read`, `query`, `act` by card number, and a
//! listener told which card changed. The difference is the store: a native
//! app hands in no store door, it names the profile's SQLite file and the
//! seal key from the platform keystore (`store::sqlite`, 3642j).
//!
//! Change notices reach a listener only after the action returned, outside
//! the core's lock: a listener may read (or act) on the same `AppCore`
//! without waiting on itself.

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use crate::store::sqlite::SqliteStore;
use crate::store::StoreError;
use crate::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use crate::world::World;

/// Why a call into the core did not go through. The same three kinds the
/// web's adapter reads from the WebAssembly face's error text.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
pub enum CoreFault {
    /// A rule of the card said no; `rule` names it, the app shows its own
    /// sentence for it (`viewmodel::CoreError::Refused`).
    Refused { rule: String },
    /// The input does not have the card's shape (a JSON that is none, an
    /// action the card does not know, a card number no card has).
    Format { detail: String },
    /// The profile store failed: the file cannot be opened, a value does not
    /// open with the seal key, the disk is full.
    Store { detail: String },
    /// The exchange with the server failed: no connection, a certificate
    /// that is not pinned, a timeout ([`ServerLine`]). Any HTTP status is an
    /// answer, never this.
    Net { detail: String },
}

impl std::fmt::Display for CoreFault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CoreFault::Refused { rule } => write!(f, "refused: {rule}"),
            CoreFault::Format { detail } => write!(f, "format: {detail}"),
            CoreFault::Store { detail } => write!(f, "store: {detail}"),
            CoreFault::Net { detail } => write!(f, "net: {detail}"),
        }
    }
}

impl std::error::Error for CoreFault {}

impl From<CoreError> for CoreFault {
    fn from(e: CoreError) -> Self {
        match e {
            CoreError::Refused(rule) => CoreFault::Refused { rule: rule.to_string() },
            CoreError::Format(detail) => CoreFault::Format { detail },
            CoreError::Store(e) => CoreFault::Store { detail: e.to_string() },
        }
    }
}

impl From<StoreError> for CoreFault {
    fn from(e: StoreError) -> Self {
        CoreFault::Store { detail: e.to_string() }
    }
}

fn format(detail: String) -> CoreFault {
    CoreFault::Format { detail }
}

/// The app's side of the change channel: `changed(card)` after a module
/// changed that card's state.
#[uniffi::export(callback_interface)]
pub trait ChangeListener: Send + Sync {
    fn changed(&self, card: u8);
}

type Listeners = Mutex<Vec<(u64, Arc<dyn ChangeListener>)>>;

/// One open profile.
#[derive(uniffi::Object)]
pub struct AppCore {
    model: Mutex<AppModel>,
    /// Cards a module named while the lock was held, told after it.
    pending: Arc<Mutex<Vec<Card>>>,
    listeners: Listeners,
    next: Mutex<u64>,
    /// 6147ef: the chat media store beside the profile (`ffi_media`).
    media: crate::ffi_media::MediaFiles,
}

impl AppCore {
    /// The chat media store (6147ef) — its door is `ffi_media`'s.
    pub(crate) fn media(&self) -> &crate::ffi_media::MediaFiles {
        &self.media
    }
}

/// A panic's message, as far as it is text (`panic!` with a literal or a
/// format), cut to 160 characters at a character boundary.
fn panic_text(payload: &(dyn std::any::Any + Send)) -> String {
    let text = payload
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "no message".to_string());
    text.chars().take(160).collect()
}

fn card_of(n: u8) -> Result<Card, CoreFault> {
    Card::from_number(n).ok_or_else(|| format(format!("no module card {n}")))
}

fn json(text: &str, what: &str) -> Result<serde_json::Value, CoreFault> {
    serde_json::from_str(text).map_err(|e| format(format!("{what} is no JSON: {e}")))
}

impl AppCore {
    fn model(&self) -> MutexGuard<'_, AppModel> {
        // A listener that panicked must not lock the profile for good.
        self.model.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Runs one call on the profile's model (6409). The native library is
    /// built with `panic = "unwind"` (`[profile.native]` of core/Cargo.toml),
    /// so a panic in a module comes back here instead of ending the app's
    /// process: the model it left half-changed is dropped, a fresh one is
    /// made on the same store, channel and clock — everything the profile
    /// holds lives in the store, a write the panic cut short was never
    /// committed — every card is marked changed (told by the caller once the
    /// lock is released) and the call answers [`CoreFault::Format`] with
    /// „core panicked, fresh core“, the card and the panic's text. The web's
    /// twin is `app-core.ts`'s fresh core after a WebAssembly trap (6399,
    /// card 0.134.3). Under `panic = "abort"` (the web build) nothing comes
    /// back to catch.
    fn on_model<T>(&self, card: Card, call: impl FnOnce(&mut AppModel) -> Result<T, CoreError>) -> Result<T, CoreFault> {
        let mut m = self.model();
        // The guard lives outside the unwinding: the model's lock is not
        // poisoned, the dropped model's own locks go with it.
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| call(&mut *m))) {
            Ok(done) => done.map_err(CoreFault::from),
            Err(payload) => {
                // Notes of its own: the panic may have left the old ones half-changed.
                let cx = Context::new(m.cx.store.clone(), m.cx.world, m.cx.changes.clone(), m.cx.clock.clone());
                *m = AppModel::new(cx);
                let all = m.cards();
                drop(m);
                self.pending.lock().unwrap_or_else(|p| p.into_inner()).extend(all);
                Err(format(format!("core panicked, fresh core: card={} {}", card.number(), panic_text(payload.as_ref()))))
            }
        }
    }

    /// The profile's store, for a native piece that keeps its own state in
    /// it (the Olm book, `ffi_peer::PeerOlm`, 6147i).
    pub(crate) fn store(&self) -> Arc<dyn crate::store::Store> {
        self.model().cx.store.clone()
    }

    /// The profile's clock, in milliseconds.
    pub(crate) fn clock_ms(&self) -> i64 {
        self.model().cx.clock.now()
    }

    /// A store of `card` changed outside its actions: the listeners hear it.
    pub(crate) fn changed(&self, card: Card) {
        self.pending.lock().unwrap_or_else(|p| p.into_inner()).push(card);
        self.tell();
    }

    /// Tells every listener what the last call changed, once per card and
    /// in the order the cards changed.
    fn tell(&self) {
        let cards: Vec<Card> = std::mem::take(&mut *self.pending.lock().unwrap_or_else(|p| p.into_inner()));
        if cards.is_empty() {
            return;
        }
        let mut once: Vec<Card> = Vec::with_capacity(cards.len());
        for c in cards {
            if !once.contains(&c) {
                once.push(c);
            }
        }
        let now: Vec<Arc<dyn ChangeListener>> = self.listeners.lock().unwrap_or_else(|p| p.into_inner()).iter().map(|(_, l)| l.clone()).collect();
        for card in once {
            for l in &now {
                l.changed(card.number());
            }
        }
    }
}

#[uniffi::export]
impl AppCore {
    /// Opens (or creates) the profile at `path`. `seal_key`: the profile's 32
    /// bytes from the platform keystore — they never lie in the file.
    /// `world`: `"real"` (live) or `"test"` (dev).
    #[uniffi::constructor]
    pub fn open(path: String, seal_key: Vec<u8>, world: String) -> Result<Arc<AppCore>, CoreFault> {
        let world = match world.as_str() {
            "real" => World::Real,
            "test" => World::Test,
            other => return Err(format(format!("no world {other:?}"))),
        };
        let key: [u8; 32] = seal_key.as_slice().try_into().map_err(|_| format(format!("the seal key has {} bytes, not 32", seal_key.len())))?;
        let store = SqliteStore::open(Path::new(&path), &key)?;
        let media = crate::ffi_media::MediaFiles::new(&path, &key)?;
        let changes = Changes::new();
        let pending: Arc<Mutex<Vec<Card>>> = Arc::default();
        let into = pending.clone();
        changes.subscribe(move |card| into.lock().unwrap_or_else(|p| p.into_inner()).push(card));
        let model = AppModel::new(Context::new(Arc::new(store), world, changes, Clock::system()));
        Ok(Arc::new(AppCore { model: Mutex::new(model), pending, listeners: Mutex::default(), next: Mutex::new(0), media }))
    }

    /// The card numbers the core carries, in card order.
    pub fn cards(&self) -> Vec<u8> {
        self.model().cards().into_iter().map(Card::number).collect()
    }

    /// The card's read model as JSON.
    pub fn read(&self, card: u8) -> Result<String, CoreFault> {
        let card = card_of(card)?;
        let done = self.on_model(card, |m| m.read(card));
        if done.is_err() {
            self.tell(); // after a panic: every card of the fresh model
        }
        Ok(done?.to_string())
    }

    /// Answers one question (JSON) of the card's rules, as JSON.
    pub fn query(&self, card: u8, query: String) -> Result<String, CoreFault> {
        let card = card_of(card)?;
        let q = json(&query, "the query")?;
        let done = self.on_model(card, |m| m.query(card, q));
        if done.is_err() {
            self.tell(); // after a panic: every card of the fresh model
        }
        Ok(done?.to_string())
    }

    /// Runs one action (JSON) of the card; its outcome as JSON. The
    /// listeners hear about it once the core's lock is released, before the
    /// call returns to the app.
    pub fn act(&self, card: u8, action: String) -> Result<String, CoreFault> {
        let card = card_of(card)?;
        let a = json(&action, "the action")?;
        let done = self.on_model(card, |m| m.act(card, a));
        self.tell();
        Ok(done?.to_string())
    }

    /// `listener.changed(card)` after every change a module made; the number
    /// cancels it through [`AppCore::unsubscribe`].
    pub fn subscribe(&self, listener: Box<dyn ChangeListener>) -> u64 {
        let mut n = self.next.lock().unwrap_or_else(|p| p.into_inner());
        *n += 1;
        self.listeners.lock().unwrap_or_else(|p| p.into_inner()).push((*n, Arc::from(listener)));
        *n
    }

    pub fn unsubscribe(&self, id: u64) {
        self.listeners.lock().unwrap_or_else(|p| p.into_inner()).retain(|(i, _)| *i != id);
    }
}

// ── the server (4476d) ──────────────────────────────────────────────────────

/// The app's side of a signed request: it signs `canonical` (the string the
/// route's rule names, UTF-8) with its device key in the platform key store
/// and gives back the signature as the server reads it (base64 of the raw
/// P-256 `r‖s`, as `signData` writes it); `None` when the key would not sign
/// (gone, locked, the person said no).
#[uniffi::export(callback_interface)]
pub trait RequestSigner: Send + Sync {
    fn sign(&self, canonical: String) -> Option<String>;
}

/// One answer of the server: any status is an answer.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ServerAnswer {
    pub status: u16,
    /// The body as text (UTF-8, a broken byte replaced): every route of the
    /// table answers JSON or nothing.
    pub body: String,
}

/// The native apps' one way to the server (card 0.133, 4476d): the core's
/// driver (`transport::net`: rustls with the app's roots and certificate
/// pins, no proxy, no redirects) and the route table (`transport::api`) —
/// the app names a route and its fields, the core builds the request, asks
/// the app's key for the signature and sends it. Blocking: call it off the
/// main thread. One per server base; calls run one after the other.
#[derive(uniffi::Object)]
pub struct ServerLine {
    net: crate::transport::net::Net,
    rt: tokio::runtime::Runtime,
}

fn field_list(text: &str, what: &str) -> Result<Vec<(String, serde_json::Value)>, CoreFault> {
    // An array of [name, value] pairs: the order is the request's (a JSON
    // object would lose it — the core's serde_json sorts members).
    let v = json(text, what)?;
    let list = v.as_array().ok_or_else(|| format(format!("{what} is no array of [name, value] pairs")))?;
    list.iter()
        .map(|p| match p.as_array().map(Vec::as_slice) {
            Some([serde_json::Value::String(n), v]) => Ok((n.clone(), v.clone())),
            _ => Err(format(format!("{what}: {p} is no [name, value] pair"))),
        })
        .collect()
}

#[uniffi::export]
impl ServerLine {
    /// A line to `base_url` (`https://app.aregoland.eu`) with the app's
    /// roots and pins.
    #[uniffi::constructor]
    pub fn open(base_url: String) -> Result<Arc<ServerLine>, CoreFault> {
        let net = crate::transport::net::Net::new(&base_url).map_err(|e| CoreFault::Net { detail: e.to_string() })?;
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| CoreFault::Net { detail: format!("no runtime: {e}") })?;
        Ok(Arc::new(ServerLine { net, rt }))
    }

    /// One call of the route table. `route`: its name (`eudi-register`);
    /// `signer_id`: the own device id that signs; `path`: the `{}` segments;
    /// `query` and `body`: JSON arrays of `[name, value]` pairs in the order
    /// the app writes them, without the proof fields (the core adds
    /// signature, stamp and key); `public_jwk`: the self-certifying key to
    /// send along (JSON text) or none; `token`: the session token where the
    /// route takes one. A route without a signature never asks `signer`.
    #[allow(clippy::too_many_arguments)]
    pub fn call(
        &self,
        route: String,
        signer_id: String,
        path: Vec<String>,
        query: String,
        body: String,
        public_jwk: Option<String>,
        token: Option<String>,
        signer: Box<dyn RequestSigner>,
    ) -> Result<ServerAnswer, CoreFault> {
        use crate::transport::api;
        let r = api::route(&route).ok_or_else(|| format(format!("no route {route:?}")))?;
        let mut call = api::Call::new(r, &signer_id);
        call.path = path;
        call.query = field_list(&query, "the query")?
            .into_iter()
            .map(|(k, v)| match v {
                serde_json::Value::String(s) => Ok((k, s)),
                other => Err(format(format!("query value {k:?} is no text: {other}"))),
            })
            .collect::<Result<_, _>>()?;
        call.body = field_list(&body, "the body")?;
        if let Some(j) = public_jwk {
            call.public_jwk = Some(json(&j, "the public key")?);
        }
        let prepared = api::prepare(&call, crate::transport::net::now_ms()).map_err(|e| format(format!("{e:?}")))?;
        let signature = match prepared.canonical.clone() {
            None => None,
            Some(c) => Some(signer.sign(c).ok_or_else(|| CoreFault::Refused { rule: "sign".into() })?),
        };
        let req = prepared.finish(signature.as_deref(), token.as_deref());
        let resp = self.rt.block_on(self.net.request(req)).map_err(|e| CoreFault::Net { detail: e.to_string() })?;
        Ok(ServerAnswer { status: resp.status, body: String::from_utf8_lossy(&resp.body).into_owned() })
    }
}

/// The PWCv1 seal of `text` for one recipient device (`enc:pw1:` + base64,
/// the web's `encryptStringForRecipient`, 366x): what only that device opens.
/// `recipient_jwk`: its public key as JSON text (`x`/`y`, P-256). The native
/// apps seal their own name with it for a pairing or a request (4477ba).
#[uniffi::export]
pub fn seal_for_recipient(recipient_device_id: String, recipient_jwk: String, text: String) -> Result<String, CoreFault> {
    let jwk = json(&recipient_jwk, "the recipient key")?;
    let part = |k: &str| jwk.get(k).and_then(serde_json::Value::as_str).ok_or_else(|| format(format!("the recipient key has no `{k}`")));
    let key = crate::crypto::P256Public::from_jwk(part("x")?, part("y")?).map_err(|e| format(format!("the recipient key: {e}")))?;
    crate::formats::cross_owner::seal_text(&recipient_device_id, &key, &text).map_err(|e| format(format!("seal: {e}")))
}
