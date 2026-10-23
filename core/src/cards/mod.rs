//! The module cards that live in the core (N2, steps 3642n–3642aa): one
//! module per card, each a [`crate::viewmodel::ViewModel`]. [`all`] is the
//! list [`crate::viewmodel::AppModel::new`] registers; a module step adds its
//! card here when the web runs that card from the core.

use crate::viewmodel::JsonFace;

pub mod app;

/// Every module card the core carries, freshly made.
pub fn all() -> Vec<Box<dyn JsonFace>> {
    vec![Box::new(app::App::default())]
}
