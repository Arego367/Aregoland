//! The own-device sync's start caps for a freshly paired device (607g;
//! 5985d): one set of rules for the web (account card part `sync`, questions
//! `initialMayAsk` / `startRetry` / `initialMarked` / `initialMark`, behind
//! `device-sync-start.ts`) and for [`super::SyncEngine`].
//!
//! * The first-snapshot marker (`aregoland_device_sync_needs_initial`): set
//!   by the pairing flow before its reload, cleared by the first snapshot;
//!   set when its stored text is exactly [`MARK`].
//! * The first snapshot is asked without a throttle, but at most
//!   [`INITIAL_SNAPSHOT_MAX_ASKS`] times per meeting phase.
//! * The start retry: when the account anchor was not stored yet at boot,
//!   the start is tried again every [`START_RETRY_MS`], at most
//!   [`START_RETRY_MAX`] times — only while pairing, one timer at a time.

pub const INITIAL_SNAPSHOT_MAX_ASKS: u32 = 40;
pub const START_RETRY_MS: f64 = 2_000.0;
pub const START_RETRY_MAX: f64 = 12.0;
pub const MARK: &str = "1";

/// May the first snapshot be asked again (`asks` so far in this phase)?
pub fn may_ask(asks: f64) -> bool {
    !(asks >= INITIAL_SNAPSHOT_MAX_ASKS as f64)
}

/// The start retry: arm it in this many ms, or not.
pub fn start_retry(pairing: bool, armed: bool, count: f64) -> Option<f64> {
    if !pairing || armed || count >= START_RETRY_MAX {
        return None;
    }
    Some(START_RETRY_MS)
}

/// Is the marker set (its stored text, `None` when none)?
pub fn marked(text: Option<&str>) -> bool {
    text == Some(MARK)
}
