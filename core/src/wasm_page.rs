//! The page module's face (4457ab; ceo 4457j, card 0.134.5): the report rules
//! of a house's public page (`crate::page_report`) for the public page bundle
//! and the app, one call per question — `q` and its input as JSON text, the
//! answer as JSON text. A JavaScript error the rules name (`TypeError: …`,
//! `RangeError: …`) comes back as that error's message.

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn page_query(q: &str, input: &str) -> Result<String, JsError> {
    crate::page_report::query(q, input).map_err(|e| JsError::new(&e.to_string()))
}
