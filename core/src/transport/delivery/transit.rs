//! The own Nest as byte source of waiting files (4352d, card 0 0.79 „The file
//! queue in the pot", card 10 „The Nest keeps waiting files"). TS counterpart:
//! `src/app/lib/nest/nest-transit.ts` — the platform reads the Nest's hidden
//! folder and the pot, this decides what goes up and what goes out.
//!
//! The bytes of a waiting file lie in one hidden sealed folder of the account
//! on the own Nest, one entry per order, named by the ORDER's id
//! (`<target>|<receipt>`). Each round on a device:
//!  * **up**: its OWN orders (the device that parked them holds the bytes)
//!    whose content hash is written already and that have no entry yet;
//!  * **out**: an entry whose order carries a deletion note in the pot
//!    (receipt, removal), and an entry older than [`TRANSIT_ORPHAN_MS`] whose
//!    order this device does not hold at all (its deletion note may be pruned).
//!    An entry whose order this device simply has not received yet stays — a
//!    fresh order of a sister must not lose its bytes.

use crate::transport::Millis;

/// An entry without its order this long goes.
pub const TRANSIT_ORPHAN_MS: Millis = 14 * 24 * 60 * 60 * 1000;

/// One file order as the platform reads it.
pub struct TransitOrder {
    pub id: String,
    pub created_by: String,
    /// The content hash once written (a moment after parking); `None` before.
    pub hash: Option<String>,
}

/// One entry of the hidden folder.
pub struct TransitEntry {
    pub path: String,
    pub mtime: f64,
}

fn is_hash(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// What one round on one Nest does: the order ids to put up (in the pot's
/// order) and the entry paths to take out (in the folder's order).
pub fn plan(
    me: &str,
    orders: &[TransitOrder],
    entries: &[TransitEntry],
    gone: &dyn Fn(&str) -> bool,
    now: Millis,
) -> (Vec<String>, Vec<String>) {
    let named: std::collections::HashSet<&str> = entries.iter().map(|e| e.path.as_str()).collect();
    let held: std::collections::HashSet<&str> = orders.iter().map(|o| o.id.as_str()).collect();
    let up = orders
        .iter()
        .filter(|o| !me.is_empty() && o.created_by == me)
        .filter(|o| o.hash.as_deref().is_some_and(is_hash))
        .filter(|o| !named.contains(o.id.as_str()))
        .map(|o| o.id.clone())
        .collect();
    let out = entries
        .iter()
        .filter(|e| gone(&e.path) || (!held.contains(e.path.as_str()) && (now as f64) - e.mtime > TRANSIT_ORPHAN_MS as f64))
        .map(|e| e.path.clone())
        .collect();
    (up, out)
}
