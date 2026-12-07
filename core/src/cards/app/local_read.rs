//! The native app's store read (card 0, cover 4477w): `{"local": {"q":
//! "get", "key": "<name>"}}` answers the stored text of a key, or null.
//!
//! Several card questions take a stored text the web reads itself through
//! its store door (`readLocal` in `src/app/lib/local-store.ts`) and hands in
//! — the call log, the calls seen, the shared profiles, the spaces. The
//! native app has no browser storage: its values lie in the core's profile
//! store. This part is its `readLocal`: it reads only a key the declared list
//! knows ([`LocalKey::known`], single or as a family member — a name the
//! list does not declare is refused, never invented) and never a key whose
//! reach is `Stays(Secret)` (a key's material is the core's, not a screen's).
//! A value that is not UTF-8 is answered as the web's string would be read:
//! lossily. Native only — the web has its own door, so the cards module
//! does not grow.

use serde::Deserialize;
use serde_json::Value;

use crate::doors::{LocalKey, Reach, StayReason};
use crate::viewmodel::{Context, CoreError};

/// A name the declared key list does not know.
pub const UNKNOWN_KEY: &str = "local: key not declared";
/// A key whose value is secret material.
pub const SECRET_KEY: &str = "local: secret key";

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "q", rename_all = "camelCase", deny_unknown_fields)]
pub enum LocalQuery {
    Get { key: String },
}

pub fn query(cx: &Context, q: LocalQuery) -> Result<Value, CoreError> {
    match q {
        LocalQuery::Get { key } => {
            let key = LocalKey::known(&key).ok_or(CoreError::Refused(UNKNOWN_KEY))?;
            if key.reach() == Reach::Stays(StayReason::Secret) {
                return Err(CoreError::Refused(SECRET_KEY));
            }
            Ok(match cx.store.get(&key)? {
                Some(bytes) => Value::String(String::from_utf8_lossy(&bytes).into_owned()),
                None => Value::Null,
            })
        }
    }
}
