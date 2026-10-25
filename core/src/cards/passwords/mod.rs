//! Card 13, the password vault (`Doku/13 Passwords Module.md`), in the core
//! (N2, 3642z). It lives in the cards module (card 0.134.5): the web loads it
//! after the first paint and the vault's screen waits for it.
//!
//! Parts moved so far:
//! * `entries` — the entries `aregoland_passwords` and their writers
//!   (13.1–13.5).
//! * `otp` — the running 2FA code (HOTP/TOTP, 13.3).
//!
//! Still on the web (their own covers): cards and tickets, own filters,
//! passkeys, the 2FA scanner's link parser, the generator, the vault devices'
//! feed. The device vault under the store (card 0.88) and the feed's sealed
//! formats are in `crate::formats::vault`.
//!
//! Across the border: `{"entries": {"op": "add", …}}`, `{"entries": {"q":
//! "list"}}`, `{"otp": {"q": "code", …}}`. The readers are written by hand
//! (`crate::jsv::wire`): serde's derived tagged-enum readers cost ~100 KB of
//! WebAssembly per part.

use serde::de::{Deserialize, Deserializer, Error as _};
use serde::Serialize;
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod entries;
pub mod otp;

#[derive(Debug, Default)]
pub struct Passwords {
    pub entries: entries::Entries,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordsRead {
    /// The entries as stored and read back, as JSON text.
    pub entries: String,
}

#[derive(Debug, Clone)]
pub enum PasswordsAction {
    Entries(entries::EntriesAction),
}

#[derive(Debug, Clone)]
pub enum PasswordsQuery {
    Entries(entries::EntriesQuery),
    Otp(otp::OtpQuery),
}

/// `{"<part>": {…}}` — exactly one member.
fn part(v: Value, what: &'static str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    if m.len() != 1 {
        return Err(format!("{what}: one part expected"));
    }
    let (k, v) = m.into_iter().next().expect("one member");
    Ok((k, v))
}

impl<'de> Deserialize<'de> for PasswordsAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, v) = part(Value::deserialize(d)?, "passwords action").map_err(D::Error::custom)?;
        match k.as_str() {
            "entries" => entries::EntriesAction::from_json(v).map(PasswordsAction::Entries),
            other => Err(format!("passwords action: unknown variant `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for PasswordsQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, v) = part(Value::deserialize(d)?, "passwords query").map_err(D::Error::custom)?;
        match k.as_str() {
            "entries" => entries::EntriesQuery::from_json(v).map(PasswordsQuery::Entries),
            "otp" => otp::OtpQuery::from_json(v).map(PasswordsQuery::Otp),
            other => Err(format!("passwords query: unknown variant `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl ViewModel for Passwords {
    const CARD: Card = Card::Passwords;
    type Read = PasswordsRead;
    type Action = PasswordsAction;
    type Query = PasswordsQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<PasswordsRead, CoreError> {
        Ok(PasswordsRead { entries: self.entries.read(cx)? })
    }

    fn query(&self, cx: &Context, q: PasswordsQuery) -> Result<Value, CoreError> {
        match q {
            PasswordsQuery::Entries(q) => self.entries.query(cx, q),
            PasswordsQuery::Otp(q) => otp::query(q),
        }
    }

    fn act(&mut self, cx: &Context, action: PasswordsAction) -> Result<Value, CoreError> {
        let (done, wrote) = match action {
            PasswordsAction::Entries(a) => self.entries.act(cx, a)?,
        };
        if wrote {
            cx.changes.changed(Card::Passwords);
        }
        Ok(done)
    }
}
