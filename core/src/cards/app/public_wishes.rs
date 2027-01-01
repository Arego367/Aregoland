//! The wishes for Aregoland (7240, card 2): what the app decides about them.
//! The wishes themselves, their counts and who may do what stand on the
//! server (`signaling-server/public-wishes.js`) — nothing here is stored.
//!
//! * `word`: the first listed word in a text ([`crate::formats::word_check`]);
//! * `list`: what the list shows and in which order — answers POSITIONS in
//!   the list handed in, which comes newest first;
//! * `similar`: „Gibt es das schon?“ for a typed title, positions too.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::formats::word_check::{find_listed_word, word_key};
use crate::viewmodel::CoreError;

/// A typed word counts for the search and for „Gibt es das schon?“ from here on.
const SEARCH_MIN: usize = 2;
const SIMILAR_WORD_MIN: usize = 4;
const SIMILAR_MAX: usize = 3;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Row {
    pub title: String,
    pub text: String,
    /// „neu“, „angenommen“, „geplant“, „gebaut“, „abgelehnt“.
    pub state: String,
    /// Its designs wait to be picked from.
    pub pick: bool,
    pub released: bool,
    pub ja: i64,
    pub nein: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sort {
    Neu,
    Stimmen,
    Umstritten,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "q")]
pub enum PublicWishesQuery {
    Word { text: String, words: Vec<String> },
    List { rows: Vec<Row>, search: String, sort: Sort, rejected: bool },
    Similar { rows: Vec<Row>, typed: String },
}

#[derive(Serialize)]
struct Listed {
    index: usize,
    written: String,
}

/// Lower case, „ß“ as „ss“ — the search does not care.
fn fold(s: &str) -> String {
    s.to_lowercase().replace('ß', "ss")
}

fn list(rows: &[Row], search: &str, sort: Sort, rejected: bool) -> Vec<usize> {
    let search = fold(search.trim());
    let searching = search.chars().count() >= SEARCH_MIN;
    let mut out: Vec<usize> = (0..rows.len())
        .filter(|&i| {
            let r = &rows[i];
            (rejected || r.state != "abgelehnt") && (!searching || fold(&format!("{} {}", r.title, r.text)).contains(&search))
        })
        .collect();
    // The own unreleased ones first, then those with designs to pick from; stable, so newest first stays below.
    out.sort_by_key(|&i| {
        let r = &rows[i];
        let group = if !r.released { 0 } else if r.pick { 1 } else { 2 };
        let score = match sort {
            Sort::Neu => 0,
            Sort::Stimmen => r.nein - r.ja,
            Sort::Umstritten => -r.ja.min(r.nein),
        };
        (group, score)
    });
    out
}

fn similar(rows: &[Row], typed: &str) -> Vec<usize> {
    let typed = fold(typed);
    let words: Vec<&str> = typed.split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() >= SIMILAR_WORD_MIN).collect();
    let mut hits: Vec<(usize, usize)> = rows
        .iter()
        .enumerate()
        .filter(|(_, r)| r.released)
        .map(|(i, r)| {
            let title = fold(&r.title);
            (words.iter().filter(|w| title.contains(**w)).count(), i)
        })
        .filter(|(n, _)| *n > 0)
        .collect();
    hits.sort_by_key(|&(n, i)| (std::cmp::Reverse(n), i));
    hits.into_iter().take(SIMILAR_MAX).map(|(_, i)| i).collect()
}

pub fn query(q: PublicWishesQuery) -> Result<Value, CoreError> {
    let out = match q {
        PublicWishesQuery::Word { text, words } => {
            let keys: Vec<String> = words.iter().map(|w| word_key(w)).collect();
            serde_json::to_value(find_listed_word(&text, &keys).map(|h| Listed { index: h.index, written: h.written }))
        }
        PublicWishesQuery::List { rows, search, sort, rejected } => serde_json::to_value(list(&rows, &search, sort, rejected)),
        PublicWishesQuery::Similar { rows, typed } => serde_json::to_value(similar(&rows, &typed)),
    };
    out.map_err(|e| CoreError::Format(e.to_string()))
}
