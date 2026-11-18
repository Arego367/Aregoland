//! Crisis words in a search field (card 4, 555e, DSA 552j, 2941/2941i;
//! 4458i), moved into the core from `src/app/lib/crisis-help.ts`. A search
//! that clearly points to a crisis (suicide, self-harm, sexual violence) in
//! any of the 26 app languages leads to the help offers instead of hits —
//! narrow on purpose: help, not censorship, for every account.
//!
//! * A stem or phrase (`SUBSTRINGS`) counts anywhere in the text; one ending
//!   in `|` only as whole words (short wish sentences whose stem sits in
//!   harmless words).
//! * An ambiguous word (`TOKENS`) counts only as a whole word („Drogen-
//!   missbrauch" does not, „Missbrauch" does).
//!
//! What stays on the web: the text the search is matched in — Unicode NFC,
//! lower case, umlauts written out, everything but letters, marks and digits
//! as one space, the accents folded — the platform's text service, as `Intl`
//! is for dates; the terms here stand in that form already
//! ([`super::crisis_terms`]).

use serde_json::{json, Value};

use super::crisis_terms::{SUBSTRINGS, TOKENS};
use super::js;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum Query {
    /// `isCrisisQuery` — `text` the match text as JSON text (`null` for no search).
    Hit { text: String },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "hit" => Query::Hit { text: m.string("text")? },
        other => return Err(format!("people query: unknown variant `crisis.{other}`")),
    })
}

pub fn hit(text: &str) -> bool {
    if text.is_empty() {
        return false;
    }
    let padded = format!(" {text} ");
    let sub = SUBSTRINGS.iter().any(|term| match term.strip_suffix('|') {
        Some(words) => padded.contains(&format!(" {words} ")),
        None => text.contains(term),
    });
    sub || text.split(' ').any(|t| TOKENS.contains(&t))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Hit { text } => match js::parse(&text)? {
            Jv::Str(s) => json!(hit(&lossy(&s))),
            _ => json!(false),
        },
    })
}
