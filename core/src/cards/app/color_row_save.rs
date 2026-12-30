//! The native app's own colour row (card 0 0.1.42, card 5 5.27; cover 4477ld):
//! `{"colorRow": {"op": "save", "value": "<row as JSON text>"}}` cleans the row
//! the way the web's `saveColorRow` does (`cleanColorRow`, [`super::color_row`]:
//! only valid, distinct values, never empty) and writes it into
//! `aregoland_calendar_color_row`, the key the web writes through its store
//! door. Nothing else is written: no other key can be named, so a native screen
//! can only ever store a clean colour row. Answers the row as stored (text), or
//! `false` when the store did not take it. The own devices get it as the value
//! pot `setting_calendar_colors`, which the caller notes (card 2 `sync`
//! `valueSend`). Native only — the web writes through its own door, so the
//! cards module does not grow.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::doors::keys;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum ColorRowAction {
    Save { value: Option<String> },
}

pub fn act(cx: &Context, a: ColorRowAction) -> Result<Value, CoreError> {
    match a {
        ColorRowAction::Save { value } => {
            let parsed = value.as_deref().and_then(crate::jsv::jv::Jv::parse);
            let text = super::color_row::row_text(super::color_row::clean(parsed.as_ref()));
            Ok(if cx.store.put(&keys::AREGOLAND_CALENDAR_COLOR_ROW, text.as_bytes()).is_ok() { json!(text) } else { json!(false) })
        }
    }
}
