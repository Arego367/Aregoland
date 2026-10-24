//! Card 2, the account (`Doku/2 Account Module.md`), in the core (N2, 3642o).
//! One view model with one part per area; this step moved the device pairing
//! guards (`pairing`) and the recovery vault's fingerprint (`recovery`). The
//! identity, the device key and the account state the start reads stay on
//! the web for now — they would have to go into the start module, which is a
//! decision on card 0.134.5.
//!
//! Across the border an action, a question and an answer name their part:
//! `{"pairing": {"op": "remember", …}}`, `{"recovery": {"q": "fingerprint",
//! …}}`. The readers are written by hand (`jsv::wire`): serde's derived
//! tagged-enum readers cost ~100 kB of WebAssembly per part (3642bi).

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod pairing;
pub mod recovery;

#[derive(Debug, Default)]
pub struct Account {
    pub pairing: pairing::Pairing,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRead {
    pub pairing: pairing::PairingRead,
}

#[derive(Debug, Clone)]
pub enum AccountAction {
    Pairing(pairing::Action),
}

#[derive(Debug, Clone)]
pub enum AccountQuery {
    Pairing(pairing::Query),
    Recovery(recovery::Query),
}

/// `{"<part>": <inner>}` — exactly one member.
fn part(v: Value, what: &str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    let mut it = m.into_iter();
    match (it.next(), it.next()) {
        (Some((k, inner)), None) => Ok((k, inner)),
        _ => Err(format!("{what}: expected exactly one part")),
    }
}

impl<'de> Deserialize<'de> for AccountAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, inner) = part(Value::deserialize(d)?, "account action").map_err(serde::de::Error::custom)?;
        match k.as_str() {
            "pairing" => pairing::Action::from_value(inner).map(AccountAction::Pairing),
            other => Err(format!("account action: unknown part `{other}`")),
        }
        .map_err(serde::de::Error::custom)
    }
}

impl<'de> Deserialize<'de> for AccountQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, inner) = part(Value::deserialize(d)?, "account question").map_err(serde::de::Error::custom)?;
        match k.as_str() {
            "pairing" => pairing::Query::from_value(inner).map(AccountQuery::Pairing),
            "recovery" => recovery::Query::from_value(inner).map(AccountQuery::Recovery),
            other => Err(format!("account question: unknown part `{other}`")),
        }
        .map_err(serde::de::Error::custom)
    }
}

impl ViewModel for Account {
    const CARD: Card = Card::Account;
    type Read = AccountRead;
    type Action = AccountAction;
    type Query = AccountQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<AccountRead, CoreError> {
        Ok(AccountRead { pairing: self.pairing.read(cx) })
    }

    fn query(&self, cx: &Context, q: AccountQuery) -> Result<Value, CoreError> {
        match q {
            AccountQuery::Pairing(q) => self.pairing.query(cx, q),
            AccountQuery::Recovery(q) => recovery::query(cx, q),
        }
    }

    fn act(&mut self, cx: &Context, action: AccountAction) -> Result<Value, CoreError> {
        let done = match action {
            AccountAction::Pairing(a) => self.pairing.act(cx, a)?,
        };
        cx.changes.changed(Card::Account);
        Ok(done)
    }
}
