//! What becomes of a sibling's change (4928s; TS `sync-engine.ts`,
//! `applyIncomingEntry` / `applyIncomingRemoval`, card 0 0.134.8): the order
//! of the checks, and the one distinction the watermark hangs on (1708).
//!
//! * `applied` — it lies here now (the deletion note cleared, or marked, and
//!   the history row recorded in the same act).
//! * `declined` — DECIDED not taken: the own stand is newer or equal, a
//!   deletion note covers it, the pot's check refused it, it has no id, it
//!   was not here (a removal). The same entry again meets the same decision;
//!   the watermark may move past it.
//! * `missed` — NOT here although it was wanted: this device does not know
//!   the pot (another app stand), the store refused a write, or the pot
//!   deferred it (a reason that clears by itself, 1730t). After an update, with
//!   room, or when the reason clears it would be taken, so the watermark
//!   stays (P16) — and the reason travels with it (3630f).
//!
//! What stays the platform's: the pots' own callbacks (their id, their stamp
//! as `Date.parse` reads it, their check, their write, their read) — the core
//! gets their answers and decides.

/// Why a wanted entry did not come in (the web's texts, they go into the
/// diagnostics line as they are).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    UnknownPot,
    Refused,
    Deferred,
}

impl Why {
    pub fn text(self) -> &'static str {
        match self {
            Why::UnknownPot => "unbekannter Topf",
            Why::Refused => "Speicher abgelehnt",
            Why::Deferred => "zurückgestellt",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Applied,
    Declined,
    Missed(Why),
}

impl Outcome {
    pub fn name(self) -> &'static str {
        match self {
            Outcome::Applied => "applied",
            Outcome::Declined => "declined",
            Outcome::Missed(_) => "missed",
        }
    }

    pub fn why(self) -> Option<Why> {
        match self {
            Outcome::Missed(w) => Some(w),
            _ => None,
        }
    }
}

/// Before the pot is asked: `None` = go on (the pot's check, then its write).
/// An unknown pot first (its id cannot be read without it), then no id, then
/// a deletion note newer than the entry's stamp.
pub fn entry_plan(known: bool, has_id: bool, resurrection: impl FnOnce() -> bool) -> Option<Outcome> {
    if !known {
        return Some(Outcome::Missed(Why::UnknownPot));
    }
    if !has_id {
        return Some(Outcome::Declined);
    }
    if resurrection() {
        return Some(Outcome::Declined);
    }
    None
}

/// After the pot's check and write. `rejected`: a store write was refused
/// while it ran (1445: „stored" while the store refused is no stored);
/// `deferred`: the pot said „not yet" (1730t).
pub fn entry_done(accepted: bool, rejected: bool, applied: bool, deferred: bool) -> Outcome {
    if !accepted {
        return Outcome::Declined;
    }
    if rejected {
        return Outcome::Missed(Why::Refused);
    }
    if !applied {
        return if deferred { Outcome::Missed(Why::Deferred) } else { Outcome::Declined };
    }
    Outcome::Applied
}

/// Before a removal: `None` = go on (the note is marked, then the pot
/// removes). No id first, then an unknown pot, then 2912x: a removal older
/// than the local entry's last edit loses — the same rule the upsert side
/// applies through the deletion notes. `local_ts`: the local entry's stamp
/// in ms (`None`: not here, or the pot could not be read).
pub fn removal_plan(known: bool, has_id: bool, deleted_at: f64, local_ts: Option<f64>) -> Option<Outcome> {
    if !has_id {
        return Some(Outcome::Declined);
    }
    if !known {
        return Some(Outcome::Missed(Why::UnknownPot));
    }
    if local_ts.is_some_and(|ts| ts > deleted_at) {
        return Some(Outcome::Declined);
    }
    None
}

/// After the note and the pot's removal: a refused write means the entry (or
/// its note) is still not as wanted; not removed means it was not here.
pub fn removal_done(rejected: bool, removed: bool) -> Outcome {
    if rejected {
        return Outcome::Missed(Why::Refused);
    }
    if !removed {
        return Outcome::Declined;
    }
    Outcome::Applied
}

/// `missedText`: the missed entries of one answer, „<pot>: <why> <n>" joined
/// by „, " in the order they were met — pot names only, no content.
pub fn missed_text(entries: &[(String, f64)]) -> String {
    entries.iter().map(|(k, n)| format!("{k} {}", crate::js::js_num(*n))).collect::<Vec<_>>().join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_order_of_the_checks() {
        // An unknown pot wins over everything, also over no id.
        assert_eq!(entry_plan(false, false, || true), Some(Outcome::Missed(Why::UnknownPot)));
        assert_eq!(entry_plan(true, false, || panic!("no id: the notes are not asked")), Some(Outcome::Declined));
        assert_eq!(entry_plan(true, true, || true), Some(Outcome::Declined));
        assert_eq!(entry_plan(true, true, || false), None);
        // A removal: no id first.
        assert_eq!(removal_plan(false, false, 1.0, None), Some(Outcome::Declined));
        assert_eq!(removal_plan(false, true, 1.0, None), Some(Outcome::Missed(Why::UnknownPot)));
        assert_eq!(removal_plan(true, true, 5.0, Some(6.0)), Some(Outcome::Declined));
        assert_eq!(removal_plan(true, true, 5.0, Some(5.0)), None);
    }
}
