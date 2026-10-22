//! Aregoland's shared core (Native-Umbau.md, N1). Today it holds the 1:1
//! sessions on vodozemac (`olm`) and their WebAssembly face (`wasm`) for the
//! web app (3534c); the native apps grow the rest of the core from here.

pub mod olm;

#[cfg(target_arch = "wasm32")]
pub mod wasm;
