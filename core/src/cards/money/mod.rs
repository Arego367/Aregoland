//! Card 9, Money (`Doku/9 Money Module.md`), in the core (N2, 3642v): the
//! donation account, the transfer code (EPC-QR / GiroCode) both ways and the
//! example price view. Moved from `src/app/lib/donation.ts`,
//! `src/app/lib/epc-code.ts` and `src/app/lib/money-prices.ts`; those files
//! are adapters over this since, their comments keep the reasons for the web,
//! these files keep the rules.
//!
//! The area stores nothing and calls no server (card 9 „Storage: none",
//! „Server endpoints: none"): the code is made on the device, the transfer
//! happens in the person's banking app. So the card has no actions — only its
//! read model (the account, the price table) and questions.
//!
//! What stays on the web: the screen (`MoneyScreen.tsx`, the clipboard and its
//! answer), the scanner that reads a code (`scan-classify.ts`, card 2) and the
//! development window. There is no age level on any of it (9.6).
//!
//! Across the border a question names its part: `{"epc": {"q": "parse",
//! "raw": "…"}}`, `{"prices": {"q": "formatEuro", "cents": "450"}}`. Read by
//! hand (`wire::Members`): a derived internally tagged enum costs WebAssembly
//! for little here.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::jsv::wire::Members;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod epc;
pub mod prices;

/// The donation account. A real IBAN — a transfer there arrives (1349g).
pub const DONATION_IBAN: &str = "DE78 2004 1177 0757 9634 00";

/// The recipient name in the transfer code (an EPC mandatory field). It must be
/// the ACCOUNT HOLDER, not the project name: since October 2025 banks compare
/// the name with the real account holder and warn the donor on a mismatch
/// („Name stimmt nicht überein"). Delivery hangs on the IBAN alone.
pub const DONATION_RECIPIENT: &str = "Aras Wilkat";

/// Card 9's module: nothing lives in it while the app runs.
#[derive(Debug, Default)]
pub struct Money;

#[derive(Debug, Clone, Serialize)]
pub struct DonationRead {
    pub iban: &'static str,
    pub recipient: &'static str,
}

/// Everything the Geld area shows that is not a text of the locale.
#[derive(Debug, Clone, Serialize)]
pub struct MoneyRead {
    pub donation: DonationRead,
    pub prices: prices::PricesRead,
}

#[derive(Debug, Clone)]
pub enum MoneyQuery {
    Epc(epc::EpcQuery),
    Prices(prices::PricesQuery),
}

impl<'de> Deserialize<'de> for MoneyQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let Value::Object(m) = Value::deserialize(d)? else { return Err(D::Error::custom("money query: expected an object")) };
        let mut it = m.into_iter();
        let (Some((part, q)), None) = (it.next(), it.next()) else {
            return Err(D::Error::custom("money query: expected one part"));
        };
        let (name, members) = Members::tagged(q, "q", "money query").map_err(D::Error::custom)?;
        match part.as_str() {
            "epc" => epc::EpcQuery::read(&name, members).map(MoneyQuery::Epc),
            "prices" => prices::PricesQuery::read(&name, members).map(MoneyQuery::Prices),
            other => Err(format!("money query: unknown variant `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

/// The card has no actions: nothing is bought, charged or stored (9.9).
#[derive(Debug, Clone)]
pub enum MoneyAction {}

impl<'de> Deserialize<'de> for MoneyAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let _ = Value::deserialize(d)?;
        Err(D::Error::custom("money action: the card has no actions"))
    }
}

impl ViewModel for Money {
    const CARD: Card = Card::Money;
    type Read = MoneyRead;
    type Action = MoneyAction;
    type Query = MoneyQuery;
    type Done = Value;

    fn read(&self, _cx: &Context) -> Result<MoneyRead, CoreError> {
        Ok(MoneyRead {
            donation: DonationRead { iban: DONATION_IBAN, recipient: DONATION_RECIPIENT },
            prices: prices::read(),
        })
    }

    fn query(&self, _cx: &Context, q: MoneyQuery) -> Result<Value, CoreError> {
        match q {
            MoneyQuery::Epc(q) => epc::query(q),
            MoneyQuery::Prices(q) => prices::query(q),
        }
    }

    fn act(&mut self, _cx: &Context, action: MoneyAction) -> Result<Value, CoreError> {
        match action {}
    }
}
