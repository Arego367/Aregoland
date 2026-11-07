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
}

impl std::fmt::Display for CoreFault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CoreFault::Refused { rule } => write!(f, "refused: {rule}"),
            CoreFault::Format { detail } => write!(f, "format: {detail}"),
            CoreFault::Store { detail } => write!(f, "store: {detail}"),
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
        let changes = Changes::new();
        let pending: Arc<Mutex<Vec<Card>>> = Arc::default();
        let into = pending.clone();
        changes.subscribe(move |card| into.lock().unwrap_or_else(|p| p.into_inner()).push(card));
        let model = AppModel::new(Context { store: Arc::new(store), world, changes, clock: Clock::system() });
        Ok(Arc::new(AppCore { model: Mutex::new(model), pending, listeners: Mutex::default(), next: Mutex::new(0) }))
    }

    /// The card numbers the core carries, in card order.
    pub fn cards(&self) -> Vec<u8> {
        self.model().cards().into_iter().map(Card::number).collect()
    }

    /// The card's read model as JSON.
    pub fn read(&self, card: u8) -> Result<String, CoreFault> {
        let card = card_of(card)?;
        Ok(self.model().read(card)?.to_string())
    }

    /// Answers one question (JSON) of the card's rules, as JSON.
    pub fn query(&self, card: u8, query: String) -> Result<String, CoreFault> {
        let card = card_of(card)?;
        let q = json(&query, "the query")?;
        Ok(self.model().query(card, q)?.to_string())
    }

    /// Runs one action (JSON) of the card; its outcome as JSON. The
    /// listeners hear about it once the core's lock is released, before the
    /// call returns to the app.
    pub fn act(&self, card: u8, action: String) -> Result<String, CoreFault> {
        let card = card_of(card)?;
        let a = json(&action, "the action")?;
        let done = self.model().act(card, a);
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
