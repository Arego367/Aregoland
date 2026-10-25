//! The call state machines (N2 step "P2P and calls"; card 0.134.6): the
//! platform keeps the media engine, the peer connections and the timers; what
//! a call is in and what follows from an event is decided here, sans-IO.
//! Start module only — a call can ring at start, before the cards module
//! stands (card 0.134.5).

pub mod house;
pub mod one_to_one;
