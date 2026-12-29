//! The core's own sealed formats (N2, 3642k), byte for byte what the web app
//! writes and reads — each module names its TS source. Each side opens
//! what the other writes; nothing compares the two any more (card 0.131), so a
//! change goes into both together.

pub mod account;
pub mod cloud;
// The chunked file format `WCv3` (3835d).
pub mod cloud_v3;
pub mod cross_owner;
pub mod device_sync;
pub mod guardian;
pub mod handover;
// Place, time and device data out of a picked medium (5988bv).
pub mod media_clean;
pub mod media_frame;
pub mod nest;
pub mod nest_rest;
pub mod olm_bundle;
pub mod p2p;
// The signaling shapes lean on the 1:1 wire forms, which the cards module
// does not carry (lib.rs); they run from the start module (`wasm_p2p`).
// The receive rules read the same wire forms; start module only as well.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod p2p_receive;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod p2p_signal;
pub mod pins;
// The recovery key v:2 (5356n): 7 words, the QR text, the key pair.
pub mod recovery_copy;
pub mod recovery_key;
pub mod sealed_store;
pub mod space;
pub mod vault;
// Words that may not be written where everybody reads (7240).
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod word_check;
