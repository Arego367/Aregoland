//! The first start's rules (card 3 3.1), moved into the core from
//! `quarantineUnreadableIdentity` (`src/app/auth/identity.ts`),
//! `classifyIdentityCreateError` (`BootProblemScreen.tsx`) and the staged
//! link's outcome in `App.tsx` (3642q).
//!
//! What stays on the web: creating the identity (WebCrypto, the Android key
//! store, the server's id check), asking the server about a staged link, and
//! reading the identity (card 2's `loadIdentity`, whose answer comes in as
//! `readable`), the store door's failure state and whether the page has
//! `crypto.subtle` (inputs of the classification).

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use super::{read_local, write_local};
use crate::doors::keys;
use crate::viewmodel::Context;

#[derive(Debug, Clone)]
pub enum BootAction {
    /// `quarantineUnreadableIdentity`, with card 2's answer whether the
    /// stored identity reads (`loadIdentity() !== null`).
    Quarantine { readable: bool },
}

#[derive(Debug, Clone)]
pub enum BootQuery {
    /// `classifyIdentityCreateError`: what `createIdentity` threw (its
    /// message), the store door's failure for the identity key
    /// (`"full"`/`"blocked"`/none) and whether `crypto.subtle` is there.
    Problem { message: String, failure: Option<String>, subtle: bool },
    /// The staged device link's outcome → the reason the boot stops with.
    Staged { outcome: String },
}

impl BootAction {
    pub(super) fn read(v: Value) -> Result<BootAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "boot action")?;
        let a = match op.as_str() {
            "quarantine" => BootAction::Quarantine { readable: m.bool("readable")? },
            other => return Err(format!("boot action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl BootQuery {
    pub(super) fn read(v: Value) -> Result<BootQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "boot query")?;
        let a = match q.as_str() {
            "problem" => BootQuery::Problem { message: m.string("message")?, failure: m.opt_string("failure")?, subtle: m.bool("subtle")? },
            "staged" => BootQuery::Staged { outcome: m.string("outcome")? },
            other => return Err(format!("boot query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

pub fn query(q: BootQuery) -> Value {
    match q {
        BootQuery::Problem { message, failure, subtle } => json!(if message == "identity_storage_full" {
            if failure.as_deref() == Some("blocked") { "storage_blocked" } else { "storage_full" }
        } else if message == "no_secure_context" || !subtle {
            // No retry for this one: it would fail the same way.
            "no_secure_context"
        } else {
            "other"
        }),
        // 2942aj: never a silent new account over a staged link — not linked
        // or no answer stops the start with its reason.
        BootQuery::Staged { outcome } => match outcome.as_str() {
            "unknown" => json!("link_pending"),
            "not_linked" => json!("link_refused"),
            _ => Value::Null,
        },
    }
}

pub fn act(cx: &Context, a: BootAction) -> Value {
    match a {
        // 2942: a blob that lies there but does not read is NOT „no
        // identity". Until 2942 the boot created a new one OVER it and the old
        // account was gone without anybody having pressed anything. The raw
        // value is copied aside first (the first one found stays), the
        // original is left untouched, and the answer `true` stops the boot.
        BootAction::Quarantine { readable } => {
            let Some(raw) = read_local(cx, &keys::AREGOLAND_IDENTITY).filter(|r| !r.is_empty()) else { return json!(false) };
            if readable {
                return json!(false);
            }
            if read_local(cx, &keys::AREGOLAND_IDENTITY_QUARANTINE).is_none() {
                let _ = write_local(cx, &keys::AREGOLAND_IDENTITY_QUARANTINE, &raw);
            }
            json!(true)
        }
    }
}
