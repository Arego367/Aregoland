//! Aregoland's shared core (Vision 1B.2A.3L, N1). Today it holds the 1:1
//! sessions on vodozemac (`olm`), the wire forms the web app puts around them
//! (`wire`, 3640g), the MLS groups on openmls (`mls`, 3640h; on the web since
//! 3901a) and the WebAssembly face (`wasm`) for the web app
//! (3534c); the native apps grow the rest of the core from here.

// The frame every module of N2 stands on (3642j): the doors as types, the
// profile store, the world rule and the view-model contract.
pub mod cards;
pub mod crypto;
pub mod doors;
pub mod formats;
pub mod js;
pub mod jsv;
pub mod store;
pub mod transport;
pub mod viewmodel;
pub mod world;

pub mod olm;
// A report about a house's public page (cover 4457 piece 6): native builds;
// on the web its own small module (ceo 4457j) — the public page loads no card.
#[cfg(any(not(target_arch = "wasm32"), feature = "page-module"))]
pub mod page_report;
// The e-mail link of a public page and a page report (4458k), in the same module.
#[cfg(any(not(target_arch = "wasm32"), feature = "page-module"))]
pub mod page_mailto;
// The 1:1 wire forms: on the web too since the N2 P2P step (the data
// channel's frames run from the start module, `wasm_p2p`); not in the cards
// module, which does not read them.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod wire;

// The call state machines (N2 "P2P and calls"): native builds and the start
// module, like the line they run on.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod calls;

// Native side only until the web app runs on it (N2): the module the web
// app ships stays as it is.
#[cfg(not(target_arch = "wasm32"))]
pub mod device_accent;
// The native apps' face (N2 bindings, 3997, card 0.133): the app model
// through UniFFI for Kotlin, Swift and C#. Never in a WebAssembly module —
// the web has its own face (`wasm`).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi;
// The native apps' server session (6085, card 0.133): the signed-in line and
// its session token, beside `ffi`'s ServerLine.
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_session;
// The native apps' pair line (6147d, card 0.135): the shared signaling line
// of the pair rooms, beside the session's login line.
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_line;
// The native peer link's frames and ephemeral key (6147g, card 0.135).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_peer;
// The native mesh line (6147dx, card 0.133): the core's mesh for a native driver (the Nest line).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_mesh;
// The native chat media store (6147ef, card 0.133): file bytes sealed beside the profile.
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_media;
// The own Nest's keys for the native apps (6256d, card 10): material, envelopes, rest keys.
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_nest;
// Files of the own Wolke opened on the device (7282c, card 10 10.37).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_cloud;
// Card 6's questions answered inside the core (4478cw, card 6 6.23): a received house state.
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house;
// What a house's envelope carries besides its state, and what this device sends into a house (4478cx, 4478cy).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_line;
// The own lines to the houses' nodes: who dials where, the second way of a house's envelopes (4478cz).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_node;
// One sealed message between this device and its house's node (4478eb).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_node_olm;
// A house's tasks: a change made here with its sendings, what others send, and the page's rows (4478au).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_tasks;
// The channel keys of a house's chat: given, taken, asked for (4478ax).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_keys;
// Joining a house by invitation (4478as).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_join;
// „Häuser entdecken": the public house search (4478at).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_search;
// „Melden" on a found house: the report of a page (4478eo).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_report;
// This member's own signed device list in its houses (4478di).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_devices;
// A house without a server, one that refuses me, and leaving a house (4478fv, gb).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_shut;
// A house between the person's own devices: the pot `own_house` (4478dc).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_mirror;
// A house's appointments (4478av).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_posts;
// A change of a house is heard at once (4478gy).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_version;
// Points between the members of a house: what goes out, what comes in, the page (6791bd).
#[cfg(not(target_arch = "wasm32"))]
pub mod ffi_house_points;
#[cfg(not(target_arch = "wasm32"))]
uniffi::setup_scaffolding!("aregoland_core");
// MLS: native builds, and on the web the MLS module only (3901a, CEO 3901n).
#[cfg(any(not(target_arch = "wasm32"), feature = "mls-module"))]
pub mod mls;

// The app model's face (`AppCore`) in the start and the cards module; the
// test module (feature `test-module`, 3642bl) carries no card and has its own
// face (`testmode::TestCore`).
#[cfg(all(target_arch = "wasm32", not(feature = "test-module"), not(feature = "mls-module"), not(feature = "page-module")))]
pub mod wasm;
// The 1:1 sessions only in the start module (card 0.134.5).
#[cfg(all(target_arch = "wasm32", not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"), not(feature = "page-module")))]
pub mod wasm_olm;
// The P2P line's frames, also only in the start module: the first P2P line
// opens at start, before the cards module stands (card 0.134.5).
#[cfg(all(target_arch = "wasm32", not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"), not(feature = "page-module")))]
pub mod wasm_p2p;
// The MLS module's face (3901a): the group operations over stored bytes.
#[cfg(all(target_arch = "wasm32", feature = "mls-module"))]
pub mod wasm_mls;
// The page module's face (4457ab): the report rules of a public page.
#[cfg(all(target_arch = "wasm32", feature = "page-module"))]
pub mod wasm_page;
// Card 10's byte face only in the cards module (3835k).
#[cfg(all(target_arch = "wasm32", feature = "cards-module"))]
pub mod wasm_cloud;
// Argon2id and BLAKE2b for the web (5356b): only in the cards module — the
// recovery key's words are never needed before the cards module stands.
#[cfg(all(target_arch = "wasm32", feature = "cards-module"))]
pub mod wasm_kdf;

// The test mode's rules (card 0.130, 3642bl) — only in a test build, on every
// target: the web's third module `aregoland_testmode`, a native test app.
#[cfg(feature = "test-module")]
pub mod testmode;
