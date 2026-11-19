//! The e-mail link of a house's public page and of a page report (cover 4458
//! piece k; card 6 „Kontakt", 3347r), moved into the core from
//! `src/app/lib/mailto-href.ts`: a contact field links as `mailto:` only when
//! it is ONE plain address — the form `^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$` after
//! `trim`, and none of `? & # % , ; / : < > "` (no second recipient, no
//! `?cc=`/`?body=`, no scheme) — else it stays text (`null`).
//!
//! It answers through the page module's face (`page_report::query`,
//! question `mailtoHref`): the public page bundle loads no card (0.134.5).

use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::jsv::text::{js_space, trim};
use crate::viewmodel::CoreError;

/// The marks that make a field more than one plain address.
const NOT_PLAIN: &str = "?&#%,;/:<>\"";

/// `^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$` over UTF-16 units: `\s`, `@` and `.`
/// are single BMP units, so a surrogate (paired or lone) is an ordinary mark.
fn plain_form(e: &[u16]) -> bool {
    if e.iter().any(|&u| js_space(u)) {
        return false;
    }
    let at = b'@' as u16;
    let mut halves = e.split(|&u| u == at);
    let (Some(local), Some(domain), None) = (halves.next(), halves.next(), halves.next()) else { return false };
    let parts: Vec<&[u16]> = domain.split(|&u| u == b'.' as u16).collect();
    !local.is_empty() && parts.len() >= 2 && parts.iter().all(|p| !p.is_empty())
}

/// `mailtoHref(raw)`: `mailto:<address>` or `None`. `raw` `null`/`undefined`
/// reads as ""; anything but a text throws as `(raw ?? "").trim()` does.
pub fn mailto_href(raw: Option<&Jv>) -> Result<Option<U16>, CoreError> {
    let email: &[u16] = match raw {
        None | Some(Jv::Null) => &[],
        Some(Jv::Str(s)) => trim(s),
        Some(_) => return Err(type_error("(raw ?? \"\").trim is not a function")),
    };
    if !plain_form(email) || email.iter().any(|&u| u < 0x80 && NOT_PLAIN.as_bytes().contains(&(u as u8))) {
        return Ok(None);
    }
    let mut out = u16s("mailto:");
    out.extend_from_slice(email);
    Ok(Some(out))
}
