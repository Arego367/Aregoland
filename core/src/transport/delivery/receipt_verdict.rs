//! Whether a received packet is filed — the receipt's verdict (P16, 4454bg;
//! card 0's part `delivery`, card 0 0.134.8). TS counterpart:
//! `src/app/lib/receipt-verdict.ts`.
//!
//! * A receipt is due for „filed" and for „never" (sending again changes
//!   nothing), not for „not yet" (it should come again).
//! * A receive branch that has no handler, or whose handler threw, filed
//!   nothing: „not yet".
//! * **The stored yes.** Only the chat history may vouch that a message is
//!   stored: it is issued one yes per stored message (room and id). A yes the
//!   history did not issue counts as not filed; a yes counts for ONE packet
//!   only; it binds to the message id the receipt is for and to its room — the
//!   room's match is the caller's question, asked once the part names the room.
//!
//! The yes's identity is the platform's (a JavaScript object can't cross the
//! border); the part keeps what each yes was issued for, by token.

/// What redeeming a yes says.
#[derive(Debug, Clone, PartialEq)]
pub enum Redeem {
    /// Not issued by the history.
    Unvouched,
    /// Redeemed before.
    Reused,
    /// Issued for another message id (or the receipt names none).
    Misbound,
    /// The id fits; the room it was issued for, for the caller's match.
    Room(String),
}

#[derive(Debug, Default)]
pub struct StoredYes {
    next: u64,
    issued: Vec<(u64, String, String, bool)>,
}

impl StoredYes {
    /// A yes for a message stored in `room` under `id`.
    pub fn issue(&mut self, room: &str, id: &str) -> u64 {
        self.next += 1;
        self.issued.push((self.next, room.to_string(), id.to_string(), false));
        self.next
    }

    /// Redeem a yes (`None`: not one the history issued) for the receipt of `expect`.
    pub fn redeem(&mut self, token: Option<u64>, expect: Option<&str>) -> Redeem {
        let Some(slot) = token.and_then(|t| self.issued.iter_mut().find(|(k, ..)| *k == t)) else { return Redeem::Unvouched };
        if slot.3 {
            return Redeem::Reused;
        }
        slot.3 = true;
        match expect {
            Some(e) if !e.is_empty() && e == slot.2 => Redeem::Room(slot.1.clone()),
            _ => Redeem::Misbound,
        }
    }

    /// `vouchedIdOf`: the id a yes vouches for.
    pub fn id_of(&self, token: u64) -> Option<&str> {
        self.issued.iter().find(|(k, ..)| *k == token).map(|(_, _, id, _)| id.as_str())
    }

    /// The platform let go of the yes (its object is gone).
    pub fn forget(&mut self, token: u64) {
        self.issued.retain(|(k, ..)| *k != token);
    }
}

/// `receiptIsDue`: a receipt for „filed" and „never", not for „not yet".
pub fn due(filed: &str) -> bool {
    filed != "not-yet"
}
