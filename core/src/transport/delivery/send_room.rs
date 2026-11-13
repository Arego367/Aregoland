//! The send room's Ausweis (1825p; 4454al). TS counterpart:
//! `src/app/lib/send-room.ts`.
//!
//! A send way that belongs to a row of the delivery table sends only with an
//! Ausweis: issued by one of three origins (`door`, `resend`, `before-door`),
//! each claimed by exactly one module (the platform keeps who holds which); valid until its issuer revokes it (the
//! `before-door` one only once); admitted only for the kinds its way carries.
//! Every refusal is counted, so a send that was refused can tell it from a
//! line that did not take the bytes (1825z).
//!
//! The Ausweis itself is an object of the platform — a copy, a string or an
//! object of the right shape is none (S12) — so the platform holds which
//! object is which token; this register holds what each token may do.

use std::collections::BTreeMap;

use crate::doors::DeliveryKind;

pub const ORIGINS: &[&str] = &["door", "resend", "before-door"];

#[derive(Debug, Clone)]
struct Pass {
    room: String,
    origin: &'static str,
    kind: DeliveryKind,
    valid: bool,
    once: bool,
    used: bool,
}

/// Why an Ausweis was refused — the platform words its log line from it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// A valid Ausweis for another kind than the way carries.
    Kind,
    /// Revoked, or the door-free one already used.
    Revoked,
    /// No Ausweis of this register at all.
    None,
}

#[derive(Debug, Default)]
pub struct SendRooms {
    next: u64,
    passes: BTreeMap<u64, Pass>,
    rejected: u64,
}

impl SendRooms {
    /// `issue`: a new Ausweis for this room and kind (the caller holds the origin).
    pub fn issue(&mut self, origin: &'static str, room: &str, kind: DeliveryKind) -> u64 {
        self.next += 1;
        self.passes.insert(self.next, Pass { room: room.to_string(), origin, kind, valid: true, once: origin == "before-door", used: false });
        self.next
    }

    /// `revoke`: only its own issuer takes an Ausweis back.
    pub fn revoke(&mut self, origin: &str, token: u64) {
        if let Some(p) = self.passes.get_mut(&token) {
            if p.origin == origin {
                p.valid = false;
            }
        }
    }

    /// `admitSendRoom`: the room an Ausweis opens for a way carrying `kinds`,
    /// or why not (counted). `token` none: the platform found no Ausweis object.
    pub fn admit(&mut self, token: Option<u64>, kinds: &[DeliveryKind]) -> Result<String, (Refusal, Option<DeliveryKind>)> {
        let p = token.and_then(|t| self.passes.get_mut(&t));
        match p {
            Some(p) if p.valid && !kinds.contains(&p.kind) => {
                self.rejected += 1;
                Err((Refusal::Kind, Some(p.kind)))
            }
            Some(p) if p.valid => {
                if p.once {
                    p.valid = false;
                }
                p.used = true;
                Ok(p.room.clone())
            }
            Some(p) => {
                self.rejected += 1;
                Err((Refusal::Revoked, Some(p.kind)))
            }
            None => {
                self.rejected += 1;
                Err((Refusal::None, None))
            }
        }
    }

    pub fn kind(&self, token: u64) -> Option<DeliveryKind> {
        self.passes.get(&token).map(|p| p.kind)
    }

    pub fn used(&self, token: u64) -> bool {
        self.passes.get(&token).is_some_and(|p| p.used)
    }

    pub fn rejections(&self) -> u64 {
        self.rejected
    }

    /// `sendRoomRefused`: not used, and a refusal came since `before`.
    pub fn refused(&self, token: u64, before: u64) -> bool {
        !self.used(token) && self.rejected > before
    }

    /// The platform's object is gone (its `WeakMap` let go): so is the entry.
    pub fn forget(&mut self, token: u64) {
        self.passes.remove(&token);
    }
}
