//! The view-model contract (N2 frame, 3642j; Vision 1B.2A.3L §1.1 correction 1).
//!
//! One module card → one core module → one view model. A native app holds
//! only drawing, navigation, platform glue and the system surfaces; it reads a
//! module's state through [`ViewModel::read`], changes it only through
//! [`ViewModel::act`], and redraws when [`Changes`] names the module's card.
//! The web app does the same through the WebAssembly face. The bindings
//! (step 3642ab) expose exactly this shape per module.
//!
//! The contract is synchronous over the profile store: SQLite and the
//! browser's storage answer at once. Waiting on the network belongs to the
//! transport (step 3642l), which feeds its results back as actions.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

use crate::store::{Store, StoreError};
use crate::transport::sync::tombstones::Tombstones;
use crate::world::World;

/// The module cards of `Doku/` (card 1 is the table of contents and has no
/// module). The number is the card's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[repr(u8)]
pub enum Card {
    App = 0,
    Account = 2,
    Dashboard = 3,
    People = 4,
    Day = 5,
    House = 6,
    World = 7,
    Discover = 8,
    Money = 9,
    Cloud = 10,
    Circle = 11,
    Diary = 12,
    Passwords = 13,
    Cooking = 14,
}

impl Card {
    pub const ALL: &'static [Card] = &[
        Card::App,
        Card::Account,
        Card::Dashboard,
        Card::People,
        Card::Day,
        Card::House,
        Card::World,
        Card::Discover,
        Card::Money,
        Card::Cloud,
        Card::Circle,
        Card::Diary,
        Card::Passwords,
        Card::Cooking,
    ];

    pub fn number(self) -> u8 {
        self as u8
    }

    /// The card of a number; `None` for 1 (the table of contents) and for
    /// numbers no card has.
    pub fn from_number(n: u8) -> Option<Card> {
        Card::ALL.iter().copied().find(|c| c.number() == n)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreError {
    Store(StoreError),
    /// The action is not allowed in this state (a rule of the card said no).
    /// The text names the rule; the UI shows its own sentence for it.
    Refused(&'static str),
    /// Data the module read does not have the shape its format says.
    Format(String),
}

impl From<StoreError> for CoreError {
    fn from(e: StoreError) -> Self {
        CoreError::Store(e)
    }
}

impl std::fmt::Display for CoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CoreError::Store(e) => write!(f, "{e}"),
            CoreError::Refused(rule) => write!(f, "refused: {rule}"),
            CoreError::Format(e) => write!(f, "format: {e}"),
        }
    }
}

impl std::error::Error for CoreError {}

type Listener = Arc<dyn Fn(Card) + Send + Sync>;

/// Who wants to hear that a card's state changed.
#[derive(Default, Clone)]
pub struct Changes {
    listeners: Arc<Mutex<Vec<(u64, Listener)>>>,
    next: Arc<Mutex<u64>>,
}

impl Changes {
    pub fn new() -> Changes {
        Changes::default()
    }

    /// Registers `f`; the number cancels it through [`Changes::unsubscribe`].
    pub fn subscribe(&self, f: impl Fn(Card) + Send + Sync + 'static) -> u64 {
        let mut n = self.next.lock().unwrap();
        *n += 1;
        self.listeners.lock().unwrap().push((*n, Arc::new(f)));
        *n
    }

    pub fn unsubscribe(&self, id: u64) {
        self.listeners.lock().unwrap().retain(|(i, _)| *i != id);
    }

    /// Tells every listener. They are called on a copy of the list, so a
    /// listener may subscribe or unsubscribe while it is told.
    pub fn changed(&self, card: Card) {
        let now: Vec<Listener> = self.listeners.lock().unwrap().iter().map(|(_, f)| f.clone()).collect();
        for f in now {
            f(card);
        }
    }
}

/// What every module works with: the profile's store, its world, the change
/// channel and the clock.
#[derive(Clone)]
pub struct Context {
    pub store: Arc<dyn Store>,
    /// The deletion notes of `store`, one for every module of this core
    /// (7181): the parsed notes stay from one question to the next. A module
    /// that made its own read the whole stored text anew each time.
    pub notes: Arc<Tombstones>,
    pub world: World,
    pub changes: Changes,
    pub clock: Clock,
}

impl Context {
    pub fn new(store: Arc<dyn Store>, world: World, changes: Changes, clock: Clock) -> Context {
        Context { notes: Arc::new(Tombstones::new(store.clone())), store, world, changes, clock }
    }

    /// `v` when the store refused nothing on this thread since `before`
    /// ([`Store::refusals`] taken before the work): an action whose write was
    /// refused fails instead of answering as if it were done (4477aeq). On
    /// the web a refused write waits on the shelf and counts as taken over.
    pub fn kept<T>(&self, before: u64, v: T) -> Result<T, CoreError> {
        if self.store.refusals() > before {
            return Err(CoreError::Store(StoreError::Backend("refused".into())));
        }
        Ok(v)
    }
}

/// Milliseconds since 1970, as `Date.now()` gives them. Modules read the time
/// only here, so a test or a vector sets it.
#[derive(Clone)]
pub struct Clock(Arc<dyn Fn() -> i64 + Send + Sync>);

impl Clock {
    /// The device's clock (the browser's `Date.now()` on the web).
    pub fn system() -> Clock {
        #[cfg(target_arch = "wasm32")]
        {
            Clock(Arc::new(|| js_sys::Date::now() as i64))
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            Clock(Arc::new(|| {
                std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
            }))
        }
    }

    /// A clock that reads `f` (tests, vectors).
    pub fn from_fn(f: impl Fn() -> i64 + Send + Sync + 'static) -> Clock {
        Clock(Arc::new(f))
    }

    /// A clock standing at `ms`.
    pub fn fixed(ms: i64) -> Clock {
        Clock::from_fn(move || ms)
    }

    pub fn now(&self) -> i64 {
        (self.0)()
    }
}

/// A module card's face toward the UI.
pub trait ViewModel {
    /// The card this module implements.
    const CARD: Card;
    /// Everything the card's screens show, in one value.
    type Read;
    /// Everything a person can do on the card's screens.
    type Action;
    /// The questions the card's rules answer ([`ViewModel::query`]); `()` for
    /// a card without questions.
    type Query;
    /// What an action answers (a new id, „did anything change"); `()` when
    /// it answers nothing.
    type Done;

    fn read(&self, cx: &Context) -> Result<Self::Read, CoreError>;

    /// A question the card's rules answer without changing anything — a gate
    /// („may this level see that?"), or a slice of the read model a screen
    /// needs on its own (one day, one contact). Its shape is the module's
    /// `Query`; a card without questions refuses (the default).
    fn query(&self, _cx: &Context, _q: Self::Query) -> Result<Value, CoreError> {
        Err(CoreError::Refused(NO_QUERY))
    }

    /// Runs one action. On success the module has written what it changed
    /// and called `cx.changes.changed(Self::CARD)`.
    fn act(&mut self, cx: &Context, action: Self::Action) -> Result<Self::Done, CoreError>;
}

/// A view model as the UI sees it across a language border (N2, 3642n): the
/// read model and the actions as JSON. Every [`ViewModel`] whose `Read`
/// serialises and whose `Action` deserialises is one, so a module writes its
/// typed view model and gets this face for free. The web's adapters (WASM)
/// and the bindings (3642ab) go through it.
pub trait JsonFace: Send {
    fn card(&self) -> Card;
    fn read_json(&self, cx: &Context) -> Result<Value, CoreError>;
    fn query_json(&self, cx: &Context, q: Value) -> Result<Value, CoreError>;
    /// An action that does not have the module's action shape is
    /// [`CoreError::Format`] — never a guess at what was meant.
    fn act_json(&mut self, cx: &Context, action: Value) -> Result<Value, CoreError>;
}

impl<T> JsonFace for T
where
    T: ViewModel + Send,
    T::Read: Serialize,
    T::Action: DeserializeOwned,
    T::Query: DeserializeOwned,
    T::Done: Serialize,
{
    fn card(&self) -> Card {
        T::CARD
    }

    fn read_json(&self, cx: &Context) -> Result<Value, CoreError> {
        serde_json::to_value(self.read(cx)?).map_err(|e| CoreError::Format(e.to_string()))
    }

    fn query_json(&self, cx: &Context, q: Value) -> Result<Value, CoreError> {
        let q = serde_json::from_value(q).map_err(|e| CoreError::Format(format!("{:?} query: {e}", T::CARD)))?;
        self.query(cx, q)
    }

    fn act_json(&mut self, cx: &Context, action: Value) -> Result<Value, CoreError> {
        let action = serde_json::from_value(action).map_err(|e| CoreError::Format(format!("{:?} action: {e}", T::CARD)))?;
        serde_json::to_value(self.act(cx, action)?).map_err(|e| CoreError::Format(e.to_string()))
    }
}

/// The whole app model of one profile: its context and every module card the
/// core already carries. A card not (yet) in the core answers
/// [`CoreError::Refused`] with `"card-not-in-core"`.
pub struct AppModel {
    pub cx: Context,
    faces: BTreeMap<Card, Box<dyn JsonFace>>,
}

/// The rule a card that has no core module yet answers with.
pub const CARD_NOT_IN_CORE: &str = "card-not-in-core";

/// The rule a card without questions answers [`ViewModel::query`] with.
pub const NO_QUERY: &str = "card-has-no-query";

impl AppModel {
    /// The model with every module card the core carries (`crate::cards`).
    pub fn new(cx: Context) -> AppModel {
        let mut m = AppModel::empty(cx);
        for face in crate::cards::all() {
            m.add(face);
        }
        m
    }

    /// The model with no module (tests of the frame).
    pub fn empty(cx: Context) -> AppModel {
        AppModel { cx, faces: BTreeMap::new() }
    }

    /// Adds a module; a second module for the same card replaces the first.
    pub fn add(&mut self, face: Box<dyn JsonFace>) {
        self.faces.insert(face.card(), face);
    }

    /// The cards the core carries, in card order.
    pub fn cards(&self) -> Vec<Card> {
        self.faces.keys().copied().collect()
    }

    pub fn read(&self, card: Card) -> Result<Value, CoreError> {
        self.faces.get(&card).ok_or(CoreError::Refused(CARD_NOT_IN_CORE))?.read_json(&self.cx)
    }

    pub fn query(&self, card: Card, q: Value) -> Result<Value, CoreError> {
        self.faces.get(&card).ok_or(CoreError::Refused(CARD_NOT_IN_CORE))?.query_json(&self.cx, q)
    }

    pub fn act(&mut self, card: Card, action: Value) -> Result<Value, CoreError> {
        let face = self.faces.get_mut(&card).ok_or(CoreError::Refused(CARD_NOT_IN_CORE))?;
        face.act_json(&self.cx, action)
    }
}
