//! Aregoland's shared core (Native-Umbau.md, N1). Today it holds the 1:1
//! sessions on vodozemac (`olm`), the wire forms the web app puts around them
//! (`wire`, 3640g) and their WebAssembly face (`wasm`) for the web app
//! (3534c); the native apps grow the rest of the core from here.

pub mod olm;
// Native side only until the web app runs on it (N2): the module the web
// app ships stays as it is.
#[cfg(not(target_arch = "wasm32"))]
pub mod wire;

#[cfg(target_arch = "wasm32")]
pub mod wasm;
