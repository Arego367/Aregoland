//! The module cards that live in the core (N2, steps 3642n–3642aa): one
//! module per card, each a [`crate::viewmodel::ViewModel`]. [`all`] is the
//! list [`crate::viewmodel::AppModel::new`] registers; a module step adds its
//! card here when the web runs that card from the core.
//!
//! **The split (card 0.134.5, 3642by).** The web runs two WebAssembly modules
//! built from this crate: the start module (`start_cards`) and the cards
//! module (`later_cards`, cargo feature `cards-module`), which loads after the
//! first paint. A card goes into the start module only by a decision on card
//! 0.134.5 (the start budget in `scripts/check-core-wasm.mjs`). Native builds
//! carry both lists in one model.
//!
//! The test module (cargo feature `test-module`, 3642bl) is a third
//! WebAssembly build of this crate: it carries no card — only the test mode's
//! rules (`crate::testmode`) — so neither list is in it.

use crate::viewmodel::JsonFace;

// In both modules, each with its own parts (card 0.134.5): the identity in the
// start module, the pairing guards and the vault fingerprint in the cards module.
pub mod account;
pub mod app;
// Card 11 lives in the cards module (3642x) except its groups, which the
// start module carries (3893a, card 0.134.5: the receivers read them from the
// start on) — the start module registers card 11 with that part only. The test
// module carries no card.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "test-module")))]
pub mod circle;
// Card 10 lives in the cards module only (3642w); native builds carry it too.
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod cloud;
pub mod cooking;
pub mod dashboard;
// Card 5 lives in the cards module only (3642r); native builds carry it too.
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod day;
pub mod diary;
pub mod discover;
// Card 6 lives in the start module (3901b, card 0.134.5): the house store is
// read at start. Native builds carry it too; the cards, test and MLS modules
// do not.
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod house;
pub mod money;
// Card 4 lives in the start module (3882a, card 0.134.5): the contacts are
// read at start. Native builds carry it too; the cards module does not.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod people;
// Card 13 lives in the cards module only (3642z); native builds carry it too.
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod passwords;
// Card 7 lives in the cards module only (3642t); native builds carry it too.
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod world;

/// The cards the first screen needs (start module).
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
fn start_cards() -> Vec<Box<dyn JsonFace>> {
    #[allow(unused_mut)]
    let mut out: Vec<Box<dyn JsonFace>> = vec![
        Box::new(app::App::default()),
        Box::new(dashboard::Dashboard::default()),
        Box::new(account::Account::default()),
        Box::new(people::People::default()),
    ];
    // Card 6 (3901b): not in the MLS module, which compiles this list but
    // registers no card — so that module stays byte for byte.
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "mls-module")))]
    out.push(Box::new(house::House));
    // Card 11's groups (3893a): native builds have them in the one card of
    // `later_cards`.
    #[cfg(target_arch = "wasm32")]
    out.push(Box::new(circle::Circle::default()));
    out
}

/// The cards loaded after the first paint (cards module).
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
fn later_cards() -> Vec<Box<dyn JsonFace>> {
    #[allow(unused_mut)]
    let mut out: Vec<Box<dyn JsonFace>> = vec![
        Box::new(discover::Discover::default()),
        Box::new(money::Money),
        Box::new(cooking::Cooking),
        Box::new(diary::Diary),
        Box::new(world::World::default()),
        Box::new(circle::Circle::default()),
        Box::new(passwords::Passwords::default()),
        Box::new(cloud::Cloud::default()),
        Box::new(day::Day),
    ];
    // Card 0's parts of this module (its reports, 3642bz): the cards module
    // registers card 0 with only those; native builds have them in the one
    // card of `start_cards`.
    #[cfg(target_arch = "wasm32")]
    out.push(Box::new(app::App::default()));
    // Card 2's parts of this module (pairing guards, vault fingerprint); the
    // start module's card 2 carries the identity (3642, card 2 part 2).
    #[cfg(target_arch = "wasm32")]
    out.push(Box::new(account::Account::default()));
    out
}

/// Every module card this build carries, freshly made.
pub fn all() -> Vec<Box<dyn JsonFace>> {
    #[allow(unused_mut)]
    let mut out: Vec<Box<dyn JsonFace>> = Vec::new();
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    out.extend(start_cards());
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    out.extend(later_cards());
    out
}
