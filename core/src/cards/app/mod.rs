//! Card 0, the app as a whole (`Doku/0 App Module.md`), in the core (N2,
//! 3642n). One view model with one part per area; each area moves in its own
//! step (3642bf FSK gates, 3642bg settings and profiles, 3642bh
//! notifications, 3642bi reports and support, 3642bj app lock, 3642bk
//! diagnostics, 3642bl the test-mode driver) and adds its part here.
//!
//! **Two modules (card 0.134.5).** The web's start module carries the parts
//! the first screen needs (age level, settings, app lock, notifications,
//! diagnostics); the cards module carries the reports part (3642bz) and loads
//! after the first paint. Each wasm build registers this card with its own
//! parts, the web routes a part by its key (`CARDS_MODULE_APP_PARTS` in
//! `app-core.ts`); native builds carry all parts in one card.
//!
//! The withdrawal echo (4458h, start module): [`echo`] — the Nachklang's
//! snapshots, what is shown, where a withdrawn free task stands.
//!
//! Across the border an action, a question and an answer name their part:
//! `{"fsk": {"op": "self", "level": 12}}`, `{"fsk": {"q": "has", "feature":
//! "tile:discover"}}`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod app_lock;
/// 4477w: the native app's store read (`local_read.rs`).
#[cfg(not(target_arch = "wasm32"))]
pub mod local_read;
/// 6417: the native app's own language choice (`language_save.rs`).
#[cfg(not(target_arch = "wasm32"))]
pub mod language_save;
#[cfg(not(target_arch = "wasm32"))]
pub mod color_row_save;
pub mod fsk;
// The live line's beat (4454b): a start-module part, the lines run from the first second.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod line;
// The delivery store's face (4454d): a start-module part, every send asks it.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod delivery;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod delivery_circle;
pub mod delivery_contact;
pub mod delivery_door;
pub mod delivery_queue;
pub mod delivery_rooms;
pub mod delivery_rest;
pub mod delivery_rules;
pub mod delivery_stall;
pub mod delivery_targets;
pub mod delivery_wake;
pub mod delivery_tap;
pub mod delivery_sending;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod line_mux;
// The wishes for Aregoland (7240): the word check while typing, the list's order.
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod public_wishes;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod reports;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod data_export;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod export_archive;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod data_import;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod echo;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod version;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod gossip;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod gossip_catchup;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod gossip_gates;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod olm_rules;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod key_packages;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod sender_key_ask;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod sender_key_store;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod sender_key_dist;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod wire_small;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod app_names;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod rx_gate;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod rx_ack;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod rx_in;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_gate;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod send_table;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_small;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod auto_policy;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod incoming_transfers;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod media_retrieval;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod file_chunk_store;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod transfer_gate;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod storage_limit;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod chat_media_form;
pub mod picked_file;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod chat_media_backup;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod chat_media_migration;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod chat_media_sweep;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod tap_preview;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_log;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_targets;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod guardian_targets;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod ring_gate;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod fan_out;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_media;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_mic;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_queue;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_line;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_direct;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod call_path;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod id_frame;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod moment_rx;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod attach_rx;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod file_rx;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod chat_rx;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod nest_in;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod packet_rx;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod signal_rx;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
pub mod rest_rx;
pub mod diag;
// The Nest send gate (3835m, CEO 3835g): a start-module part; card 10 (cards
// module) reads a placement through its `placement_for`, so it is built in both.
pub mod nest_gate;
pub mod notif;
// The push triggers (4460c): the table is card 0's `notif` question in the
// start module, the rules are card 5's part `triggers` in the cards module —
// built in both, as the Nest send gate.
pub mod push_triggers;
pub mod settings;
// The own colour row (4460b): read by every colour field from the first
// screen on, so a start-module part beside the settings.
pub mod color_row;
// The colours of a thing (4460ax): the ready colours, a stored colour's
// value, its name, lettering and nearest ready colour — read by every
// painted appointment and colour field from the first screen on.
pub mod event_color;

#[derive(Debug, Default)]
pub struct App {
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub fsk: fsk::Fsk,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub settings: settings::Settings,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub app_lock: app_lock::AppLock,
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    pub reports: reports::Reports,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub diag: diag::Diag,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub notif: notif::Notif,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub delivery: delivery::Delivery,
    /// 4929d: the gossip gates of the open house channels, by instance.
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub gossip_gates: gossip_gates::Gates,
    /// 4930c: the Olm sessions' repair gate (`olm_rules.rs`).
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub olm: olm_rules::OlmRules,
    /// 4930d: the device's MLS key packages (`key_packages.rs`), its learned-store parse kept by text.
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub kp: key_packages::KeyPackages,
    /// 4930f: the sender-key ask's pacers and limiters (`sender_key_ask.rs`), by instance.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    pub skask: sender_key_ask::AskGates,
    /// 3998g: the living devices of guardians and linked children (`guardian_targets.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    pub guardian_targets: guardian_targets::Targets,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRead {
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub fsk: fsk::FskRead,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub settings: settings::SettingsRead,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub app_lock: app_lock::AppLockRead,
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    pub reports: reports::ReportsRead,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub diag: diag::DiagRead,
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    pub notif: notif::NotifRead,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum AppAction {
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Fsk(fsk::FskAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Settings(settings::SettingsAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    AppLock(app_lock::AppLockAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Reports(reports::ReportsAction),
    /// 6417: the native app's own language choice (`language_save.rs`).
    #[cfg(not(target_arch = "wasm32"))]
    Language(language_save::LanguageAction),
    /// 4477ld: the native app's own colour row (`color_row_save.rs`).
    #[cfg(not(target_arch = "wasm32"))]
    ColorRow(color_row_save::ColorRowAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Diag(diag::DiagAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Notif(notif::NotifAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Delivery(Value),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Echo(Value),
    /// 4928i: how far this app is behind the live one (`version.rs`).
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Version(Value),
    /// 4929b: a house's version order (`gossip.rs`).
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Gossip(Value),
    /// 4930c: the rules around the 1:1 Olm sessions (`olm_rules.rs`).
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Olm(Value),
    /// 4930f: the sender-key ask (`sender_key_ask.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Skask(Value),
    /// 3998g: the living devices of guardians and linked children (`guardian_targets.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Guardiantargets(Value),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum AppQuery {
    /// 4477w: the native app's `readLocal` (`local_read.rs`).
    #[cfg(not(target_arch = "wasm32"))]
    Local(local_read::LocalQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Fsk(fsk::FskQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Settings(settings::SettingsQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    AppLock(app_lock::AppLockQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    PublicWishes(public_wishes::PublicWishesQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Reports(reports::ReportsQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    DataExport(data_export::Query),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Diag(diag::DiagQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Notif(notif::NotifQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    NestGate(nest_gate::NestGateQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Line(line::LineQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Delivery(Value),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Echo(Value),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Version(Value),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Gossip(Value),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Olm(Value),
    /// 4930d: the device's MLS key packages (`key_packages.rs`), questions on the stored texts.
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Kp(Value),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Skask(Value),
    /// 3998g: the living devices of guardians and linked children (`guardian_targets.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Guardiantargets(Value),
    /// 4930g: the sender-key stores (`sender_key_store.rs`), questions on the stored texts.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Skstore(Value),
    /// 4930h: sending and rotating sender keys (`sender_key_dist.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Skdist(Value),
    /// 4931b: the live line's small receive rules (`wire_small.rs`): internal packets, the quote of a reply.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Wire(Value),
    /// 4931c: names, rooms and recipients (`app_names.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Names(Value),
    /// 4931d: the live line's sender gate (`rx_gate.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Rxgate(Value),
    /// 4931e: the live line's outbound receipts (`rx_ack.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Rxack(Value),
    /// 4931f: the live line's inbound receipts (`rx_in.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Rxin(Value),
    /// 4931g: the live line's call gate and dedupe (`call_gate.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Callgate(Value),
    /// 5984b: the live line's send table (`send_table.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Sendtable(Value),
    /// 4933b: what this device fetches and uploads by itself (`auto_policy.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Autopolicy(Value),
    /// 4933d: the files on their way into a chat (`incoming_transfers.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Incoming(Value),
    /// 4933e: what a place says whose bytes are missing, and whom it fetches them from (`media_retrieval.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Retrieval(Value),
    /// 4933f: what the incoming file store decides about a transfer (`file_chunk_store.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Chunkstore(Value),
    /// 4933g: what the shared transfer gate decides (`transfer_gate.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Transfergate(Value),
    /// 4933h: how full this device may get and what follows from it (`storage_limit.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Storagelimit(Value),
    /// 4933i: the storage form of chat media (`chat_media_form.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Chatmediaform(Value),
    /// 5988bv: the type of a picked file and which medium of a moment it is (`picked_file.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Pickedfile(Value),
    /// 4933i: the backup source and the preview reduction of chat media (`chat_media_backup.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Chatmediabackup(Value),
    /// 4933i: the migration of inline chat media (`chat_media_migration.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Chatmediamigration(Value),
    /// 4933i: the orphan sweep of chat media (`chat_media_sweep.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Chatmediasweep(Value),
    /// 4933c: the tapped notice at a file's head and which media get a preview (`tap_preview.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Tappreview(Value),
    /// 4932b: small call rules (`call_small.rs`): the decline and its echo, the open requests to call back.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Callsmall(Value),
    /// 4932c: the call log's rules (`call_log.rs`): valid entries, what is stored, the chat line of a call, the missed calls seen.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Calllog(Value),
    /// 4932d: which devices of a contact ring (`call_targets.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Calltargets(Value),
    /// 4932e: who may ring the locked device (`ring_gate.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Ringgate(Value),
    /// 4932f: the call fan-out over a contact's devices (`fan_out.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Fanout(Value),
    /// 4932q: the in-call media changes of a 1:1 call (`call_media.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Callmedia(Value),
    /// 4932r: the microphone watch of a 1:1 call (`call_mic.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Callmic(Value),
    /// 4932s: the outgoing call-signal queue of a 1:1 call (`call_queue.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Callqueue(Value),
    /// 4932t: the line states and incoming tracks of a 1:1 call (`call_line.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Callline(Value),
    /// 4932u: the direct way of a 1:1 call (`call_direct.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Calldirect(Value),
    /// 5462: the call path rules — start policy, relay, chosen pair (`call_path.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Callpath(Value),
    /// 4931h: the live line's id frame (`id_frame.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Idframe(Value),
    /// 4931i: the live line's moment buffers (`moment_rx.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Momentrx(Value),
    /// 4931u: the live line's attachment buffers (`attach_rx.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Attachrx(Value),
    /// 4931v: the live line's file transfer rules (`file_rx.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Filerx(Value),
    /// 4931j: the live line's chat fallback (`chat_rx.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Chatrx(Value),
    /// 4931z: what a device takes back from its Nest (`nest_in.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Nestin(Value),
    /// 4931aa: the live line's packet table (`packet_rx.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Packetrx(Value),
    /// 4931ad: the live line's chat and house signals (`signal_rx.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Signalrx(Value),
    /// 4931ae: the live line's last deciding branches (`rest_rx.rs`).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
    Restrx(Value),
}

impl ViewModel for App {
    const CARD: Card = Card::App;
    type Read = AppRead;
    type Action = AppAction;
    type Query = AppQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<AppRead, CoreError> {
        Ok(AppRead {
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            fsk: self.fsk.read(cx),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            settings: self.settings.read(cx),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            app_lock: self.app_lock.read(cx),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            notif: self.notif.read(cx, &self.fsk),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            diag: self.diag.read(cx),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            reports: self.reports.read(cx),
        })
    }

    fn query(&self, cx: &Context, q: AppQuery) -> Result<Value, CoreError> {
        match q {
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Fsk(q) => self.fsk.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Settings(q) => self.settings.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::AppLock(q) => self.app_lock.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Notif(q) => self.notif.query(cx, &self.fsk, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Diag(q) => self.diag.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::NestGate(q) => nest_gate::NestGate.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Line(q) => line::Line.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Delivery(q) => self.delivery.query(cx, &q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Echo(q) => echo::handle(cx, &q, false),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Version(q) => version::query(cx, &q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Gossip(q) => gossip::query(cx, &self.gossip_gates, &q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Olm(q) => self.olm.query(&q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppQuery::Kp(q) => self.kp.query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Skask(q) => self.skask.query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Guardiantargets(q) => self.guardian_targets.query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Skstore(q) => sender_key_store::query(cx, &q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Skdist(q) => sender_key_dist::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Wire(q) => wire_small::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Names(q) => app_names::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Rxgate(q) => rx_gate::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Rxack(q) => rx_ack::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Rxin(q) => rx_in::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Callgate(q) => call_gate::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Sendtable(q) => send_table::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Callsmall(q) => call_small::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Autopolicy(q) => auto_policy::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Incoming(q) => incoming_transfers::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Retrieval(q) => media_retrieval::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Chunkstore(q) => file_chunk_store::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Transfergate(q) => transfer_gate::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Storagelimit(q) => storage_limit::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Chatmediaform(q) => chat_media_form::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Pickedfile(q) => picked_file::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Chatmediabackup(q) => chat_media_backup::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Chatmediamigration(q) => chat_media_migration::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Chatmediasweep(q) => chat_media_sweep::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Tappreview(q) => tap_preview::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Calllog(q) => call_log::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Calltargets(q) => call_targets::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Ringgate(q) => ring_gate::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Fanout(q) => fan_out::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Callmedia(q) => call_media::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Callmic(q) => call_mic::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Callqueue(q) => call_queue::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Callline(q) => call_line::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Calldirect(q) => call_direct::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Callpath(q) => call_path::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Idframe(q) => id_frame::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Momentrx(q) => moment_rx::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Attachrx(q) => attach_rx::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Filerx(q) => file_rx::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Chatrx(q) => chat_rx::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Nestin(q) => nest_in::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Packetrx(q) => packet_rx::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Signalrx(q) => signal_rx::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppQuery::Restrx(q) => rest_rx::query(&q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AppQuery::PublicWishes(q) => public_wishes::query(q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AppQuery::Reports(q) => self.reports.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AppQuery::DataExport(q) => data_export::query(q),
            #[cfg(not(target_arch = "wasm32"))]
            AppQuery::Local(q) => local_read::query(cx, q),
        }
    }

    fn act(&mut self, cx: &Context, action: AppAction) -> Result<Value, CoreError> {
        // The door's send records change no screen: no change of card 0 is announced (4454d).
        #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
        if let AppAction::Delivery(a) = &action {
            return self.delivery.act(cx, a);
        }
        // 4928i: the drift mark changes no screen either (the web part's hook carries the state).
        #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
        if let AppAction::Version(a) = &action {
            return version::act(cx, a);
        }
        // 4929b: the house versions change no screen either.
        #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
        if let AppAction::Gossip(a) = &action {
            return gossip::act(cx, &mut self.gossip_gates, a);
        }
        // 4477vi: a Nachklang re-read is no change; only one noted or gone is (a listener that reads on every change would never stop).
        #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
        if let AppAction::Echo(a) = &action {
            let done = echo::handle(cx, a, true)?;
            if done.get("saved") == Some(&Value::Bool(true)) {
                cx.changes.changed(Card::App);
            }
            return Ok(done);
        }
        // 4930c: the Olm repair gate changes no screen either.
        #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
        if let AppAction::Olm(a) = &action {
            return self.olm.act(a);
        }
        // 4930f: the sender-key ask's gates change no screen either.
        #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
        if let AppAction::Skask(a) = &action {
            return self.skask.act(a);
        }
        #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
        if let AppAction::Guardiantargets(a) = &action {
            return self.guardian_targets.act(a);
        }
        let done = match action {
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Fsk(a) => serde_json::to_value(self.fsk.act(cx, a)?).map_err(|e| CoreError::Format(e.to_string()))?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Settings(a) => self.settings.act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::AppLock(a) => serde_json::to_value(self.app_lock.act(cx, a)?).map_err(|e| CoreError::Format(e.to_string()))?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Notif(a) => self.notif.act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Delivery(_) => unreachable!("answered above"),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Version(_) => unreachable!("answered above"),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Gossip(_) => unreachable!("answered above"),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Olm(_) => unreachable!("answered above"),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppAction::Skask(_) => unreachable!("answered above"),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"), not(feature = "mls-module"))))]
            AppAction::Guardiantargets(_) => unreachable!("answered above"),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Diag(a) => self.diag.act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AppAction::Echo(_) => unreachable!("answered above"),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AppAction::Reports(a) => serde_json::to_value(self.reports.act(cx, a)?).map_err(|e| CoreError::Format(e.to_string()))?,
            #[cfg(not(target_arch = "wasm32"))]
            AppAction::Language(a) => language_save::act(cx, a)?,
            #[cfg(not(target_arch = "wasm32"))]
            AppAction::ColorRow(a) => color_row_save::act(cx, a)?,
        };
        cx.changes.changed(Card::App);
        Ok(done)
    }
}
