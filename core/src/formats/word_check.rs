//! The word list's check (7240): words that may not be written where
//! everybody reads. The app asks it while a person types; the server asks the
//! same rules again at every write (`signaling-server/word-list.js`, where they
//! are told in words) — CHANGE BOTH TOGETHER.
//!
//! Tied to no area: the caller hands the text and the listed words in, so a
//! list of a house or a group can use the same check.

use std::collections::HashSet;

/// At most this many signs between two letters of one word.
const GAP_MAX: usize = 3;
/// One letter is followed this often within one word; longer rows are read as three.
const RUN_MAX: usize = 12;

/// One letter as the check reads it; `at` is its place among the text's characters.
struct Letter {
    c: char,
    at: usize,
    letter: bool,
    digit: bool,
    space: bool,
}

/// A row of equal letters of a listed word.
struct Run {
    c: char,
    n: usize,
}

/// The first listed word in a text: which entry, and how it stands there.
#[derive(Debug, PartialEq)]
pub struct Hit {
    pub index: usize,
    pub written: String,
}

/// What a sign or digit can stand for; `*` and `#` stand for any one letter.
fn stands_for(sign: char, c: char) -> bool {
    match sign {
        '*' | '#' => true,
        '0' => c == 'o',
        '1' | '!' | '|' => c == 'i' || c == 'l',
        '3' | '€' => c == 'e',
        '4' | '@' => c == 'a',
        '5' | '$' => c == 's',
        '7' => c == 't',
        '8' => c == 'b',
        _ => false,
    }
}

/// Doubled, these are never another word.
fn stretched_from_two(c: char) -> bool {
    matches!(c, 'u' | 'i' | 'y' | 'ä' | 'ö' | 'ü')
}

fn unseen(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{feff}' | '\u{2060}' | '\u{200b}'..='\u{200f}')
}

fn mark(c: char) -> bool {
    matches!(c, '\u{300}'..='\u{36f}')
}

fn letters_of(chars: &[char]) -> Vec<Letter> {
    let mut out: Vec<(char, usize)> = Vec::new();
    for (at, &ch) in chars.iter().enumerate() {
        if unseen(ch) {
            continue;
        }
        if mark(ch) {
            if ch == '\u{308}' {
                if let Some(last) = out.last_mut() {
                    last.0 = match last.0 {
                        'a' => 'ä',
                        'o' => 'ö',
                        'u' => 'ü',
                        other => other,
                    };
                }
            }
            continue;
        }
        // Full-width signs.
        let ch = match ch {
            '\u{ff01}'..='\u{ff5e}' => char::from_u32(ch as u32 - 0xfee0).unwrap_or(ch),
            _ => ch,
        };
        for c in ch.to_lowercase() {
            if c == 'ß' {
                out.push(('s', at));
                out.push(('s', at));
            } else if !mark(c) {
                out.push((c, at));
            }
        }
    }
    // „fuuuuuuuuck“ reads like „fuuuck“: a longer row says nothing more.
    let mut kept: Vec<(char, usize)> = Vec::with_capacity(out.len());
    for (c, at) in out {
        let n = kept.len();
        if n >= 3 && c.is_alphabetic() && kept[n - 3..].iter().all(|k| k.0 == c) {
            kept[n - 1].1 = at;
        } else {
            kept.push((c, at));
        }
    }
    kept.into_iter().map(|(c, at)| Letter { c, at, letter: c.is_alphabetic(), digit: c.is_ascii_digit(), space: c.is_whitespace() }).collect()
}

/// The form an entry is compared by; empty when it is no single word.
pub fn word_key(word: &str) -> String {
    let chars: Vec<char> = word.trim().chars().collect();
    let l = letters_of(&chars);
    if l.iter().all(|x| x.letter || x.digit) {
        l.iter().map(|x| x.c).collect()
    } else {
        String::new()
    }
}

/// A place in the text while a word is followed: where, in which row of its
/// letters, how many of the row are read, how many signs stood for a letter,
/// how many rows are doubled where that could be another word, and how many
/// are stretched for sure.
type Place = (usize, usize, usize, usize, usize, usize);

/// Follows one listed word from `i`; every place is visited once, so no text can make it run long.
struct Walk<'a> {
    t: &'a [Letter],
    i: usize,
    runs: &'a [Run],
    total: usize,
    /// Single letters with spaces between.
    spaced: bool,
    seen: HashSet<Place>,
    open: Vec<Place>,
}

impl Walk<'_> {
    fn read(&mut self, (p, r, k, stands, soft, sure): Place) {
        let run = &self.runs[r];
        let mut spaces = 0;
        for g in 0..=GAP_MAX {
            let Some(x) = self.t.get(p + g) else { return };
            let real = x.c == run.c;
            let gap_fits = p == self.i || !self.spaced || spaces > 0;
            let alone = !self.spaced || self.t.get(p + g + 1).is_none_or(|n| !n.letter);
            // A stretched letter is really there; at most half of the word's letters are other signs.
            let other = !real && stands_for(x.c, run.c) && k < run.n && (stands + 1) * 2 <= self.total;
            if gap_fits && alone && (real || other) {
                let next = (p + g + 1, r, k + 1, stands + usize::from(!real), soft, sure);
                if self.seen.insert(next) {
                    self.open.push(next);
                }
            }
            if p == self.i || x.letter || x.digit || (x.space && !self.spaced) {
                return;
            }
            if x.space {
                spaces += 1;
            }
        }
    }

    /// The end (exclusive) of the longest writing of the word.
    fn end(mut self) -> Option<usize> {
        let mut best = None;
        self.read((self.i, 0, 0, 0, 0, 0));
        while let Some((p, r, k, stands, soft0, sure0)) = self.open.pop() {
            if k < RUN_MAX {
                self.read((p, r, k, stands, soft0, sure0));
            }
            let run = &self.runs[r];
            if k < run.n {
                continue;
            }
            let (mut soft, mut sure) = (soft0, sure0);
            if k > run.n {
                if k >= 3 || stretched_from_two(run.c) {
                    sure = (sure + 1).min(2);
                } else {
                    soft = (soft + 1).min(2);
                }
            }
            if r + 1 < self.runs.len() {
                self.read((p, r + 1, 0, stands, soft, sure));
            } else if self.t.get(p).is_none_or(|n| !n.letter) && (soft == 0 || soft + sure >= 2) && self.total - stands >= 2 && best.is_none_or(|b| p > b) {
                best = Some(p);
            }
        }
        best
    }
}

/// An entry with a digit in it counts only exactly as it stands.
fn end_of_exact(t: &[Letter], i: usize, key: &[char]) -> Option<usize> {
    let end = i + key.len();
    if end > t.len() || t[i..end].iter().zip(key).any(|(x, c)| x.c != *c) {
        return None;
    }
    match t.get(end) {
        Some(after) if after.letter || after.digit => None,
        _ => Some(end),
    }
}

struct Word {
    index: usize,
    exact: bool,
    key: Vec<char>,
    runs: Vec<Run>,
}

fn word_of(index: usize, key: &str) -> Word {
    let key: Vec<char> = key.chars().collect();
    let mut runs: Vec<Run> = Vec::new();
    for &c in &key {
        match runs.last_mut() {
            Some(last) if last.c == c => last.n += 1,
            _ => runs.push(Run { c, n: 1 }),
        }
    }
    Word { index, exact: key.iter().any(char::is_ascii_digit), key, runs }
}

/// The first listed word in `text`; `keys` are [`word_key`]s.
pub fn find_listed_word(text: &str, keys: &[String]) -> Option<Hit> {
    let chars: Vec<char> = text.chars().collect();
    let t = letters_of(&chars);
    // A word can only stand here if at least half of its letters do.
    let there: HashSet<char> = t.iter().map(|x| x.c).collect();
    let words: Vec<Word> = keys
        .iter()
        .enumerate()
        .map(|(i, k)| word_of(i, k))
        .filter(|w| w.key.len() >= 2 && (w.exact || w.key.iter().filter(|c| there.contains(c)).count() * 2 >= w.key.len()))
        .collect();
    for i in 0..t.len() {
        if t[i].space || (i > 0 && t[i - 1].letter && t[i].letter) {
            continue;
        }
        let mut hit: Option<(usize, usize)> = None;
        for w in &words {
            let end = if w.exact {
                if i > 0 && (t[i - 1].letter || t[i - 1].digit) {
                    continue;
                }
                end_of_exact(&t, i, &w.key)
            } else {
                // A word begins with a letter or a sign for exactly this one, never with „*“.
                let first = w.runs[0].c;
                if (i > 0 && t[i - 1].letter) || matches!(t[i].c, '*' | '#') || !(t[i].c == first || stands_for(t[i].c, first)) {
                    continue;
                }
                let walk = |spaced| Walk { t: &t, i, runs: &w.runs, total: w.key.len(), spaced, seen: HashSet::new(), open: Vec::new() }.end();
                let alone = t.get(i + 1).is_none_or(|n| !n.letter);
                walk(false).max(if w.key.len() >= 3 && alone { walk(true) } else { None })
            };
            if let Some(end) = end.filter(|e| hit.is_none_or(|(h, _)| *e > h)) {
                hit = Some((end, w.index));
            }
        }
        if let Some((end, index)) = hit {
            return Some(Hit { index, written: chars[t[i].at..=t[end - 1].at].iter().collect() });
        }
    }
    None
}
