//! Incoming contact recommendations (card 4 4.29, 343b „Teilen"):
//! `aregoland_contact_shares`, moved into the core from
//! `src/app/lib/contact-shares.ts` (3882a).
//!
//! A contact of mine (X) sends me the card of one of its contacts (A); it
//! shows in the Menschen list as „Empfehlung" until I ask A myself or drop
//! it — nobody is connected without their own consent. Several
//! recommendations of the same person are merged (the newest wins, no
//! duplicate). Per device, no sync; read past the web's shelf
//! (`localStorage.getItem`, as the web did).
//!
//! What stays on the web: the locked child accounts' refusal (4.9, before a
//! recommendation is stored), the change event.

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum SharesAction {
    /// `addContactShare(share)` — JSON text.
    Add { share: String },
    /// `removeContactShare(id)`.
    Remove { id: String },
}

#[derive(Debug, Clone)]
pub enum SharesQuery {
    /// `loadContactShares()` (JSON text).
    List {},
    /// `getContactShare(id)` (JSON text or `null` for none).
    Get { id: String },
}

/// The stored array; `[]` for none, no JSON, no array.
fn load(cx: &Context) -> Vec<Jv> {
    let Some(raw) = js::committed(cx, &keys::AREGOLAND_CONTACT_SHARES).filter(|r| !r.is_empty()) else { return Vec::new() };
    match js::parse_stored(&raw) {
        Some(Jv::Arr(items)) => items,
        _ => Vec::new(),
    }
}

/// `s.recommendedDeviceId` of each entry — a `null` entry throws.
fn rec<'a>(s: &'a Jv) -> Result<Option<&'a Jv>, CoreError> {
    prop(Some(s), "recommendedDeviceId")
}

pub fn act(cx: &Context, a: SharesAction) -> Result<Value, CoreError> {
    match a {
        SharesAction::Add { share } => {
            let share = js::parse(&share)?;
            let mut kept = Vec::new();
            for s in load(cx) {
                // `share.recommendedDeviceId` is read per entry (none: never).
                if !js::same(rec(&s)?, prop(Some(&share), "recommendedDeviceId")?) {
                    kept.push(s);
                }
            }
            kept.push(share);
            js::write(cx, &keys::AREGOLAND_CONTACT_SHARES, &Jv::Arr(kept).text());
            Ok(json!(true))
        }
        SharesAction::Remove { id } => {
            let before = load(cx);
            let jid = Jv::s(&id);
            let mut after = Vec::with_capacity(before.len());
            for s in &before {
                if !js::same(rec(s)?, Some(&jid)) {
                    after.push(s.clone());
                }
            }
            if after.len() == before.len() {
                return Ok(json!(false));
            }
            js::write(cx, &keys::AREGOLAND_CONTACT_SHARES, &Jv::Arr(after).text());
            Ok(json!(true))
        }
    }
}

pub fn query(cx: &Context, q: SharesQuery) -> Result<Value, CoreError> {
    Ok(match q {
        SharesQuery::List {} => json!(Jv::Arr(load(cx)).text()),
        SharesQuery::Get { id } => {
            let jid = Jv::s(&id);
            for s in load(cx) {
                if js::same(rec(&s)?, Some(&jid)) {
                    return Ok(json!(s.text()));
                }
            }
            Value::Null
        }
    })
}
