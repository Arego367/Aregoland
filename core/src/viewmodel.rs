//! The view-model contract (N2 frame, 3642j; Native-Umbau.md §1.1 correction 1).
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

use std::sync::{Arc, Mutex};

use crate::store::{Store, StoreError};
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

type Listener = Box<dyn Fn(Card) + Send + Sync>;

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
        self.listeners.lock().unwrap().push((*n, Box::new(f)));
        *n
    }

    pub fn unsubscribe(&self, id: u64) {
        self.listeners.lock().unwrap().retain(|(i, _)| *i != id);
    }

    pub fn changed(&self, card: Card) {
        for (_, f) in self.listeners.lock().unwrap().iter() {
            f(card);
        }
    }
}

/// What every module works with: the profile's store, its world, and the
/// change channel.
#[derive(Clone)]
pub struct Context {
    pub store: Arc<dyn Store>,
    pub world: World,
    pub changes: Changes,
}

/// A module card's face toward the UI.
pub trait ViewModel {
    /// The card this module implements.
    const CARD: Card;
    /// Everything the card's screens show, in one value.
    type Read;
    /// Everything a person can do on the card's screens.
    type Action;

    fn read(&self, cx: &Context) -> Result<Self::Read, CoreError>;

    /// Runs one action. On success the module has written what it changed
    /// and called `cx.changes.changed(Self::CARD)`.
    fn act(&mut self, cx: &Context, action: Self::Action) -> Result<(), CoreError>;
}
