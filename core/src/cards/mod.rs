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

use crate::viewmodel::JsonFace;

pub mod app;

/// The cards the first screen needs (start module).
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
fn start_cards() -> Vec<Box<dyn JsonFace>> {
    vec![Box::new(app::App::default())]
}

/// The cards loaded after the first paint (cards module). Empty until the
/// first card moves in (card 8, Discover, its own cover after 3642by).
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
fn later_cards() -> Vec<Box<dyn JsonFace>> {
    Vec::new()
}

/// Every module card this build carries, freshly made.
pub fn all() -> Vec<Box<dyn JsonFace>> {
    #[allow(unused_mut)]
    let mut out: Vec<Box<dyn JsonFace>> = Vec::new();
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    out.extend(start_cards());
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    out.extend(later_cards());
    out
}
