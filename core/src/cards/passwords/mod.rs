//! Card 13, the password vault (`Doku/13 Passwords Module.md`), in the core
//! (N2, 3642z). It lives in the cards module (card 0.134.5): the web loads it
//! after the first paint and the vault's screen waits for it.
//!
//! Parts moved so far:
//! * `entries` — the entries `aregoland_passwords` and their writers
//!   (13.1–13.5).
//! * `otp` — the running 2FA code (HOTP/TOTP, 13.3).
//! * `cards` — customer cards and tickets `aregoland_vault_cards`, the code
//!   fit rules, the list split on a day (13.10, 3828b).
//! * `filters` — the own filters `aregoland_vault_filters` and the built-in
//!   filters' menu `aregoland_vault_filter_menu` (3828b).
//! * `passkeys` — the passkeys `aregoland_vault_passkeys` (13.11, 3828c).
//! * `otpauth` — the 2FA scanner's readers: `otpauth://`, Google's transfer
//!   and its collector, the link built back (13.4, 3828c).
//! * `generator` — the password generator over the platform's random bytes
//!   (13.3, 3828c).
//! * `pkpass` — a wallet file's `pass.json` into the card or ticket form, a
//!   bundle into one ticket (13.10, 3828d).
//! * `autofill` — the autofill card's two markers on this phone (13.7, 3828d).
//! * `feed` — what the vault devices get (the snapshot), may say (`want`)
//!   and are declared as (the server's list, the pairing code's label)
//!   (13.8, 3828e).
//! * `domain` — which entries belong to the page or app asking: the host of
//!   a text, the registrable domain by the public suffix list, the match
//!   (13.8, 597aw/597ax, 3005aa; 4460f). The browser extension carries no
//!   core: its stand-in `extension/src/stand-ins/domain-match.ts` is held
//!   against the same vectors.
//!
//! Still on the web, and why (card 13 13.12/13.13): what needs the device or
//! the app language (today's date in the device's zone, the search and the
//! order by name in ICU, the day badge), the wallet file's zip container and
//! the local day of a pass's date text, the randomness, the vault devices'
//! sealing (`vault-material.ts`, shared with the extension) and the server
//! calls. The device vault under the store (card 0.88) and the feed's sealed
//! formats are in `crate::formats::vault`.
//!
//! Across the border: `{"<part>": {"op": …}}` for a writer, `{"<part>":
//! {"q": …}}` for a question — e.g. `{"entries": {"op": "add", …}}`,
//! `{"otp": {"q": "code", …}}`, `{"feed": {"q": "snapshot", …}}`. The readers are written by hand
//! (`crate::jsv::wire`): serde's derived tagged-enum readers cost ~100 KB of
//! WebAssembly per part.

use serde::de::{Deserialize, Deserializer, Error as _};
use serde::Serialize;
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod autofill;
pub mod cards;
pub mod domain;
pub mod entries;
pub mod feed;
pub mod filters;
pub mod generator;
pub mod host_chars;
pub mod otp;
pub mod otpauth;
pub mod passkeys;
pub mod pkpass;
pub(crate) mod rows;

#[derive(Debug, Default)]
pub struct Passwords {
    pub entries: entries::Entries,
    pub cards: cards::Cards,
    pub filters: filters::Filters,
    pub passkeys: passkeys::Passkeys,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordsRead {
    /// The entries as stored and read back, as JSON text.
    pub entries: String,
    /// The cards and tickets, as JSON text.
    pub cards: String,
    /// The own filters, as JSON text.
    pub filters: String,
    /// The passkeys, as JSON text.
    pub passkeys: String,
}

#[derive(Debug, Clone)]
pub enum PasswordsAction {
    Entries(entries::EntriesAction),
    Cards(cards::CardsAction),
    Filters(filters::FiltersAction),
    Passkeys(passkeys::PasskeysAction),
    Autofill(autofill::AutofillAction),
}

#[derive(Debug, Clone)]
pub enum PasswordsQuery {
    Entries(entries::EntriesQuery),
    Otp(otp::OtpQuery),
    Cards(cards::CardsQuery),
    Filters(filters::FiltersQuery),
    Passkeys(passkeys::PasskeysQuery),
    Otpauth(otpauth::OtpauthQuery),
    Generator(generator::GeneratorQuery),
    Pkpass(pkpass::PkpassQuery),
    Autofill(autofill::AutofillQuery),
    Feed(feed::FeedQuery),
    Domain(domain::DomainQuery),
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
            "cards" => cards::CardsAction::from_json(v).map(PasswordsAction::Cards),
            "filters" => filters::FiltersAction::from_json(v).map(PasswordsAction::Filters),
            "passkeys" => passkeys::PasskeysAction::from_json(v).map(PasswordsAction::Passkeys),
            "autofill" => autofill::AutofillAction::from_json(v).map(PasswordsAction::Autofill),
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
            "cards" => cards::CardsQuery::from_json(v).map(PasswordsQuery::Cards),
            "filters" => filters::FiltersQuery::from_json(v).map(PasswordsQuery::Filters),
            "passkeys" => passkeys::PasskeysQuery::from_json(v).map(PasswordsQuery::Passkeys),
            "otpauth" => otpauth::OtpauthQuery::from_json(v).map(PasswordsQuery::Otpauth),
            "generator" => generator::GeneratorQuery::from_json(v).map(PasswordsQuery::Generator),
            "pkpass" => pkpass::PkpassQuery::from_json(v).map(PasswordsQuery::Pkpass),
            "autofill" => autofill::AutofillQuery::from_json(v).map(PasswordsQuery::Autofill),
            "feed" => feed::FeedQuery::from_json(v).map(PasswordsQuery::Feed),
            "domain" => domain::DomainQuery::from_json(v).map(PasswordsQuery::Domain),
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
        Ok(PasswordsRead { entries: self.entries.read(cx)?, cards: self.cards.read(cx)?, filters: self.filters.read(cx)?, passkeys: self.passkeys.read(cx)? })
    }

    fn query(&self, cx: &Context, q: PasswordsQuery) -> Result<Value, CoreError> {
        match q {
            PasswordsQuery::Entries(q) => self.entries.query(cx, q),
            PasswordsQuery::Otp(q) => otp::query(q),
            PasswordsQuery::Cards(q) => self.cards.query(cx, q),
            PasswordsQuery::Filters(q) => self.filters.query(cx, q),
            PasswordsQuery::Passkeys(q) => self.passkeys.query(cx, q),
            PasswordsQuery::Otpauth(q) => q.answer(),
            PasswordsQuery::Generator(q) => q.answer(),
            PasswordsQuery::Pkpass(q) => q.answer(),
            PasswordsQuery::Autofill(q) => autofill::query(cx, q),
            PasswordsQuery::Feed(q) => q.answer(cx),
            PasswordsQuery::Domain(q) => q.answer(),
        }
    }

    fn act(&mut self, cx: &Context, action: PasswordsAction) -> Result<Value, CoreError> {
        let (done, wrote) = match action {
            PasswordsAction::Entries(a) => self.entries.act(cx, a)?,
            PasswordsAction::Cards(a) => self.cards.act(cx, a)?,
            PasswordsAction::Filters(a) => self.filters.act(cx, a)?,
            PasswordsAction::Passkeys(a) => self.passkeys.act(cx, a)?,
            PasswordsAction::Autofill(a) => autofill::act(cx, a)?,
        };
        if wrote {
            cx.changes.changed(Card::Passwords);
        }
        Ok(done)
    }
}
