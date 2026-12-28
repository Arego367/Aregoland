//! The scenario table of the test mode (3461e, card 0.130): every scenario
//! all test devices carry, with what it needs, the card sections whose
//! function it runs and its steps. One table for every platform's test app —
//! the KZ keeps results under the id, the test-run screen shows „Schritt n
//! von m" from the steps, and the round's order lifts a scenario whose section
//! a change touched (3550). What a scenario DOES stays with each platform (the
//! web's is `src/app/lib/testmode/scenario/<id>.ts`, with its texts).
//!
//! No row stands here (7171): each is a file of its own, `rows/<id>.rs`, one
//! `row(…)` expression under its comments. `build.rs` reads the folder, so two
//! new scenarios share no file. A new function brings its row there and its
//! body on the web (plan 3461a point 6).
//!
//! * `needs`: the capabilities a device must have (`rules::CAPABILITIES`).
//! * `sections`: the card sections it runs (3461aa).
//! * `every_ms`: at most one run in this time on a device (3483) — for a
//!   scenario that spends a pot the server keeps per address, which all test
//!   devices behind one connection share; `None`: every round.
//!
//! The order is the id's, the same as the web catalog's.

/// One scenario's row.
#[derive(Debug, Clone, Copy)]
pub struct Row {
    /// `<category>.<name>` — the KZ keeps results under it.
    pub id: &'static str,
    pub category: &'static str,
    pub needs: &'static [&'static str],
    pub sections: &'static [&'static str],
    pub steps: &'static [&'static str],
    pub every_ms: Option<f64>,
}

const MINUTE: f64 = 60_000.0;
const HOUR: f64 = 60.0 * MINUTE;
const DAY: f64 = 24.0 * HOUR;

const fn row(
    id: &'static str,
    category: &'static str,
    needs: &'static [&'static str],
    sections: &'static [&'static str],
    steps: &'static [&'static str],
    every_ms: Option<f64>,
) -> Row {
    Row { id, category, needs, sections, steps, every_ms }
}

// `SCENARIOS`: every row of `rows/`, by id (build.rs).
include!(concat!(env!("OUT_DIR"), "/testmode_rows.rs"));
