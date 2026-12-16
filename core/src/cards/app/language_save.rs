//! The native app's own language choice (card 0 0.30, cover 6417): `{"language":
//! {"op": "save", "code": "<code>"}}` writes the code into `aregoland_language`,
//! the same key the web's `setLanguage` writes through its store door and a
//! guardian's take-over writes in card 2's `guardianApply`. Only a code of card
//! 0's language list ([`super::settings::LANGUAGES`]) is written — a code the
//! list does not know is refused before any write, so a native screen can never
//! store a language the app has no texts for. Answers whether the store took it.
//! Native only — the web loads the language first and writes through its own
//! door, so the cards module does not grow.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::doors::keys;
use crate::viewmodel::{Context, CoreError};

/// A code card 0's language list does not know.
pub const UNKNOWN_LANGUAGE: &str = "language: unknown code";

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum LanguageAction {
    Save { code: String },
}

pub fn act(cx: &Context, a: LanguageAction) -> Result<Value, CoreError> {
    match a {
        LanguageAction::Save { code } => {
            if !super::settings::LANGUAGES.iter().any(|(c, _, _)| *c == code) {
                return Err(CoreError::Refused(UNKNOWN_LANGUAGE));
            }
            Ok(json!(cx.store.put(&keys::AREGOLAND_LANGUAGE, code.as_bytes()).is_ok()))
        }
    }
}
