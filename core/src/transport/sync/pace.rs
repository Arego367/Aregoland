//! The own-device sync's per-peer throttles and its heal tick (5985c): one
//! set of gates for the web (account card part `sync`, questions `pace` /
//! `healTickMs`, behind `device-sync-pace.ts`) and for [`super::SyncEngine`].
//!
//! * [`Gate::Snapshot`] — a „what came since X?" to the same sibling at most
//!   once a minute (577l, 869).
//! * [`Gate::Offer`] — a restore-offer request to the same sibling at most
//!   every 20 s (869).
//! * [`Gate::Fetch`] — a pending way-back fetch asked again at most every
//!   90 s (2943cj).
//! * [`Gate::Reseed`] / [`Gate::ReseedHidden`] — the heal tick learns the
//!   account's devices at most every minute, in the background every five
//!   minutes (3435b).
//! * [`Gate::Sent`] — an outbox entry sent to a sibling within the last 5 s
//!   counts as just sent; the drain on a fresh meeting does not send it
//!   again (2943).
//!
//! The heal tick runs every [`PERIODIC_HEAL_MS`] (607g).

use crate::transport::Millis;

pub const RECENT_SEND_WINDOW_MS: Millis = 5_000;
pub const RECENT_SNAPSHOT_WINDOW_MS: Millis = 60_000;
pub const FETCH_RETRY_MS: Millis = 90_000;
pub const RESTORE_OFFER_WINDOW_MS: Millis = 20_000;
pub const PERIODIC_HEAL_MS: Millis = 30_000;
pub const RESEED_MS: Millis = 60_000;
pub const RESEED_HIDDEN_MS: Millis = 5 * 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    Snapshot,
    Offer,
    Fetch,
    Reseed,
    ReseedHidden,
    Sent,
}

impl Gate {
    pub fn parse(name: &str) -> Option<Gate> {
        Some(match name {
            "snapshot" => Gate::Snapshot,
            "offer" => Gate::Offer,
            "fetch" => Gate::Fetch,
            "reseed" => Gate::Reseed,
            "reseedHidden" => Gate::ReseedHidden,
            "sent" => Gate::Sent,
            _ => return None,
        })
    }
}

/// May it go now (`last`: the last one, 0 for never)? For [`Gate::Sent`]:
/// is the send at `last` still recent?
pub fn may(gate: Gate, last: f64, now: f64) -> bool {
    let gap = now - last;
    let window = |w: Millis| !(gap < w as f64);
    match gate {
        Gate::Snapshot => window(RECENT_SNAPSHOT_WINDOW_MS),
        Gate::Offer => window(RESTORE_OFFER_WINDOW_MS),
        Gate::Fetch => gap >= FETCH_RETRY_MS as f64,
        Gate::Reseed => window(RESEED_MS),
        Gate::ReseedHidden => window(RESEED_HIDDEN_MS),
        Gate::Sent => gap <= RECENT_SEND_WINDOW_MS as f64,
    }
}
