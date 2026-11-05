//! JavaScript values the way the web app's code holds them (N2), shared by the
//! module cards: [`jv::Jv`] keeps JavaScript's member order and UTF-16 strings
//! (a text cut by `slice` may end in half a surrogate pair), [`wire`] reads a
//! card's actions and questions off their JSON by hand (serde's derived
//! tagged-enum readers cost ~100 KB of WebAssembly per card, 3642bi), and
//! [`text`] holds JavaScript's `trim` and `localeCompare` for the texts the
//! cards compare. First written for card 0's reports part (3642bi); moved here
//! with the split of the core (3642by) because every card uses them.

pub mod canon;
pub mod jv;
pub mod text;
pub mod wire;
