//! „Aus PDF eintragen" of a Kreis timetable (card 11 11.31, 5186): the text
//! a school's PDF holds — read on the device by the web's PDF block (pdf.js,
//! `src/app/lib/pdf-text.ts`, 0.1.122; a scanned page through the photo block
//! 0.1.114) — turned into the entries of „Ferien und Termine". Pure: text in,
//! found entries out; nothing is stored here, the web writes the ticked ones
//! through the plan's own writer (`freeDay`) exactly as the form does.
//!
//! The rules (sheet `Schultermine-PDF-Fassung2-5186.html`, card „Was die App
//! beim Lesen selbst entscheidet"):
//! * A line with a date becomes an entry: `TT.MM.JJJJ`, `TT.MM.JJ`, `TT.MM.`
//!   (the school year decides the year: August–December the first year,
//!   January–July the second — named in the text as „2026/27" or
//!   „2026/2027", else the one `today` lies in). Two dates joined by „–",
//!   „-", „bis" (or only blanks, a table's „von | bis" columns) are one
//!   span; other dates on the line are entries of their own with the same
//!   name. A span backwards or longer than [`SPAN_MAX_DAYS`] is no entry.
//! * The name is the rest of the line, without weekdays and times; a line
//!   with only dates takes the last line before it that had no date (a
//!   heading such as „Bewegliche Ferientage").
//! * Kind: „beweglicher Ferientag", „Ferientag", „unterrichtsfrei",
//!   „schulfrei" → `holiday` (Termin · schulfrei); else „Ferien" in the name
//!   → `holidays`; else `event` (Termin).
//! * Present: what already stands in the plan — the web hands in `taken`,
//!   the plan's own entries and the state's public holidays and school
//!   holidays as `{ from, to, free }`. An entry is present when one of them
//!   has the same span, or when it is free (`holidays` / `holiday`) and each
//!   of its days is already free.

use serde_json::{json, Value};

/// Longer than this is no entry (a whole school year „01.08.–31.07.").
pub const SPAN_MAX_DAYS: i64 = 70;
/// What the form's name field keeps (`maxLength={80}`).
pub const NAME_MAX: usize = 80;
/// Lines read at most — a PDF of 200 pages is not a school's date list.
const LINES_MAX: usize = 4000;
/// Entries given back at most.
const FOUND_MAX: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Day {
    y: i32,
    m: u32,
    d: u32,
}

impl Day {
    fn iso(self) -> String {
        format!("{:04}-{:02}-{:02}", self.y, self.m, self.d)
    }
    fn parse(s: &str) -> Option<Day> {
        let b = s.as_bytes();
        if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
            return None;
        }
        let y = s.get(0..4)?.parse().ok()?;
        let m = s.get(5..7)?.parse().ok()?;
        let d = s.get(8..10)?.parse().ok()?;
        valid(y, m, d).then_some(Day { y, m, d })
    }
    /// Days since 1970-01-01 (Howard Hinnant's days_from_civil).
    fn number(self) -> i64 {
        let y = i64::from(self.y) - i64::from(self.m <= 2);
        let era = y.div_euclid(400);
        let yoe = y - era * 400;
        let m = i64::from(self.m);
        let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + i64::from(self.d) - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146_097 + doe - 719_468
    }
}

fn leap(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn valid(y: i32, m: u32, d: u32) -> bool {
    let max = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap(y) => 29,
        2 => 28,
        _ => return false,
    };
    (1900..=2200).contains(&y) && d >= 1 && d <= max
}

/// A date as it stands in the line: day, month, the year if written.
#[derive(Debug, Clone, Copy)]
struct Token {
    start: usize,
    end: usize,
    d: u32,
    m: u32,
    y: Option<i32>,
}

fn digits(c: &[char], mut i: usize, max: usize) -> (u32, usize) {
    let start = i;
    let mut v = 0u32;
    while i < c.len() && i - start < max && c[i].is_ascii_digit() {
        v = v * 10 + c[i].to_digit(10).unwrap_or(0);
        i += 1;
    }
    (v, i - start)
}

/// Every `T.M.`, `TT.MM.`, `TT.MM.JJ`, `TT.MM.JJJJ` of a line, left to right.
/// The dot after the month is required: „3.5 km" or „19.30 Uhr" is no date.
fn tokens(c: &[char]) -> Vec<Token> {
    let digit_at = |k: usize| c.get(k).is_some_and(|x| x.is_ascii_digit());
    let mut out = Vec::new();
    let mut i = 0;
    while i < c.len() {
        if !c[i].is_ascii_digit() || (i > 0 && (c[i - 1].is_ascii_digit() || c[i - 1] == '.')) {
            i += 1;
            continue;
        }
        let (d, nd) = digits(c, i, 2);
        let mut j = i + nd;
        if digit_at(j) || c.get(j) != Some(&'.') {
            i = j;
            continue;
        }
        j += 1;
        // „12. 10. 2026" — one blank after a dot.
        if c.get(j) == Some(&' ') && digit_at(j + 1) {
            j += 1;
        }
        let (m, nm) = digits(c, j, 2);
        if nm == 0 || digit_at(j + nm) || c.get(j + nm) != Some(&'.') {
            i = j.max(i + 1);
            continue;
        }
        j += nm + 1;
        let k = if c.get(j) == Some(&' ') && digit_at(j + 1) { j + 1 } else { j };
        let (yv, ny) = digits(c, k, 4);
        let mut y = None;
        if ny == 4 && !digit_at(k + ny) {
            y = i32::try_from(yv).ok();
            j = k + ny;
        } else if ny == 2 && !digit_at(k + ny) && !matches!(c.get(k + ny), Some('.') | Some(':')) {
            y = i32::try_from(2000 + yv).ok();
            j = k + ny;
        } else if ny > 0 && k == j {
            // „1.2.3": digits glued to the dot that are no year.
            i = k + ny;
            continue;
        }
        if (1..=31).contains(&d) && (1..=12).contains(&m) {
            out.push(Token { start: i, end: j, d, m, y });
        }
        i = j;
    }
    out
}

const WEEKDAYS: [&str; 14] = [
    "mo", "di", "mi", "do", "fr", "sa", "so", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag",
];

fn is_weekday(word: &str) -> bool {
    let w: String = word.trim_matches(|c: char| matches!(c, '.' | ',' | '(' | ')' | ':' | ';')).to_lowercase();
    WEEKDAYS.contains(&w.as_str())
}

/// Does the text between two dates join them into one span?
fn joins(between: &str) -> bool {
    let kept: Vec<String> = between
        .split_whitespace()
        .filter(|w| !is_weekday(w))
        .map(|w| w.trim_matches(|c: char| matches!(c, ',' | '(' | ')' | '|' | ';')).to_lowercase())
        .filter(|w| !w.is_empty())
        .collect();
    match kept.as_slice() {
        [] => true,
        [one] => matches!(one.as_str(), "-" | "–" | "—" | "bis" | "-bis" | "bis:"),
        [a, b] => a == "bis" && matches!(b.as_str(), "zum" | "einschl." | "einschließlich"),
        _ => false,
    }
}

/// „19:00 Uhr", „19.30 Uhr", „19 Uhr", „ab 8:00" — times are no part of the name.
fn is_time(word: &str, next: Option<&str>) -> bool {
    let w = word.trim_matches(|c: char| matches!(c, ',' | '(' | ')' | ';'));
    let lw = w.to_lowercase();
    if lw == "uhr" || lw == "h" {
        return true;
    }
    let next_uhr = next.is_some_and(|n| n.trim_matches(|c: char| matches!(c, ',' | ')' | ';')).eq_ignore_ascii_case("uhr"));
    let parts: Vec<&str> = w.split([':', '.']).filter(|p| !p.is_empty()).collect();
    let numeric = !parts.is_empty() && parts.len() <= 2 && parts.iter().all(|p| p.len() <= 2 && p.chars().all(|c| c.is_ascii_digit()));
    numeric && (w.contains(':') || next_uhr || lw.ends_with('h'))
}

fn clean_name(raw: &str) -> String {
    let words: Vec<&str> = raw.split_whitespace().collect();
    let mut kept: Vec<&str> = Vec::new();
    for (i, w) in words.iter().enumerate() {
        if is_weekday(w) || is_time(w, words.get(i + 1).copied()) {
            continue;
        }
        let lw = w.to_lowercase();
        if (lw == "ab" || lw == "um" || lw == "von" || lw == "bis") && words.get(i + 1).is_some_and(|n| is_time(n, words.get(i + 2).copied())) {
            continue;
        }
        // A table's column bar alone is no word of the name.
        if w.chars().all(|c| c == '|') {
            continue;
        }
        kept.push(w);
    }
    // „Elternsprechtag 12.11. und 13.11." — the joining word stays behind.
    let connector = |w: &&str| matches!(w.to_lowercase().as_str(), "und" | "&" | "+" | "sowie" | "oder" | "u." | ",");
    while kept.last().is_some_and(connector) {
        kept.pop();
    }
    while kept.first().is_some_and(connector) {
        kept.remove(0);
    }
    let joined = kept.join(" ");
    let mut s = joined.replace("()", "").replace("( )", "");
    let edge = |c: char| c.is_whitespace() || matches!(c, '-' | '–' | '—' | ':' | ',' | ';' | '|' | '/' | '*' | '•' | '·');
    s = s.trim_matches(edge).to_string();
    // A bracket only goes at the edge when its partner is missing.
    if s.ends_with(')') && !s.contains('(') {
        s.pop();
    }
    if s.starts_with('(') && !s.contains(')') {
        s.remove(0);
    }
    s = s.trim_matches(edge).to_string();
    let s: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    s.chars().take(NAME_MAX).collect::<String>().trim_end().to_string()
}

/// Lines that carry a date but name no entry („Stand: 01.09.2026").
fn is_noise(name: &str) -> bool {
    let l = name.to_lowercase();
    let l = l.trim_end_matches(':');
    matches!(l, "stand" | "datum" | "seite" | "gedruckt" | "erstellt" | "erstellt am" | "stand vom" | "druckdatum") || name.chars().all(|c| !c.is_alphabetic())
}

/// The first year of the school year the text names („2026/27",
/// „2026/2027", „2026 / 27").
fn school_year_in(text: &str) -> Option<i32> {
    let c: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i + 4 <= c.len() {
        let before_ok = i == 0 || !c[i - 1].is_ascii_digit();
        let (y, n) = digits(&c, i, 4);
        if before_ok && n == 4 && (1990..=2200).contains(&y) && !c.get(i + 4).is_some_and(|x| x.is_ascii_digit()) {
            let mut j = i + 4;
            while c.get(j) == Some(&' ') {
                j += 1;
            }
            if matches!(c.get(j), Some('/') | Some('-') | Some('–')) {
                j += 1;
                while c.get(j) == Some(&' ') {
                    j += 1;
                }
                let (y2, n2) = digits(&c, j, 4);
                let after = c.get(j + n2).is_some_and(|x| x.is_ascii_digit());
                if !after && ((n2 == 2 && y2 == (y + 1) % 100) || (n2 == 4 && y2 == y + 1)) {
                    return i32::try_from(y).ok();
                }
            }
        }
        i += 1;
    }
    None
}

fn school_year_of(today: Day) -> i32 {
    if today.m >= 8 { today.y } else { today.y - 1 }
}

/// The year of a date written without one.
fn in_school_year(first: i32, m: u32) -> i32 {
    if m >= 8 { first } else { first + 1 }
}

fn day_of(t: &Token, y: i32) -> Option<Day> {
    valid(y, t.m, t.d).then_some(Day { y, m: t.m, d: t.d })
}

/// One span of a line: from, to.
fn spans(line: &[char], toks: &[Token], first_year: i32) -> (Vec<(Day, Day)>, Vec<(usize, usize)>) {
    let mut out = Vec::new();
    let mut cut = Vec::new();
    let mut k = 0;
    while k < toks.len() {
        let a = toks[k];
        let pair = toks.get(k + 1).filter(|b| joins(&line[a.end..b.start].iter().collect::<String>()));
        if let Some(b) = pair {
            let (ya, yb) = match (a.y, b.y) {
                (Some(ya), Some(yb)) => (ya, yb),
                (None, Some(yb)) => (if (a.m, a.d) > (b.m, b.d) { yb - 1 } else { yb }, yb),
                (Some(ya), None) => (ya, if (b.m, b.d) < (a.m, a.d) { ya + 1 } else { ya }),
                (None, None) => {
                    let ya = in_school_year(first_year, a.m);
                    (ya, if (b.m, b.d) < (a.m, a.d) { ya + 1 } else { in_school_year(first_year, b.m).max(ya) })
                }
            };
            if let (Some(from), Some(to)) = (day_of(&a, ya), day_of(b, yb)) {
                out.push((from, to));
            }
            cut.push((a.start, b.end));
            k += 2;
        } else {
            let y = a.y.unwrap_or_else(|| in_school_year(first_year, a.m));
            if let Some(d) = day_of(&a, y) {
                out.push((d, d));
            }
            cut.push((a.start, a.end));
            k += 1;
        }
    }
    (out, cut)
}

/// The kind of an entry by its name.
pub fn kind_of(name: &str) -> &'static str {
    let l = name.to_lowercase();
    if l.contains("ferientag") || l.contains("unterrichtsfrei") || l.contains("schulfrei") {
        "holiday"
    } else if l.contains("ferien") {
        "holidays"
    } else {
        "event"
    }
}

/// What already stands in the plan (handed in by the web).
#[derive(Debug, Clone)]
pub struct Taken {
    from: Day,
    to: Day,
    free: bool,
}

/// `taken` as the web hands it: JSON text of `[{ from, to, free }]`; what is
/// not of that shape is left out.
pub fn taken_from(text: Option<&str>) -> Vec<Taken> {
    let Some(Value::Array(list)) = text.and_then(|t| serde_json::from_str::<Value>(t).ok()) else { return Vec::new() };
    list.iter()
        .filter_map(|v| {
            let from = Day::parse(v.get("from")?.as_str()?)?;
            let to = Day::parse(v.get("to")?.as_str()?)?;
            (from <= to).then_some(Taken { from, to, free: v.get("free").and_then(Value::as_bool).unwrap_or(false) })
        })
        .collect()
}

fn present(from: Day, to: Day, kind: &str, taken: &[Taken]) -> bool {
    if taken.iter().any(|t| t.from == from && t.to == to) {
        return true;
    }
    if kind == "event" {
        return false;
    }
    let (a, b) = (from.number(), to.number());
    (a..=b).all(|n| taken.iter().any(|t| t.free && t.from.number() <= n && n <= t.to.number()))
}

/// The entries in `text` (lines by "\n"): JSON `[{ name, kind, from, to,
/// present }]` sorted by start, the same name and span once. `today`
/// (`YYYY-MM-DD`, the device's day) decides the school year when the text
/// names none; an unreadable `today` gives no entries.
pub fn found(text: &str, today: &str, taken: &[Taken]) -> Value {
    let Some(today) = Day::parse(today) else { return json!([]) };
    let first_year = school_year_in(text).unwrap_or_else(|| school_year_of(today));
    let mut rows: Vec<(Day, Day, String, &'static str)> = Vec::new();
    let mut heading: Option<String> = None;
    for raw in text.lines().take(LINES_MAX) {
        let line: Vec<char> = raw.chars().collect();
        let toks = tokens(&line);
        if toks.is_empty() {
            let name = clean_name(raw);
            heading = (!name.is_empty() && name.chars().any(char::is_alphabetic)).then_some(name);
            continue;
        }
        let (found_spans, cut) = spans(&line, &toks, first_year);
        let mut rest = String::new();
        let mut at = 0;
        for (s, e) in &cut {
            rest.extend(&line[at..*s]);
            rest.push(' ');
            at = *e;
        }
        rest.extend(&line[at..]);
        let mut name = clean_name(&rest);
        if name.is_empty() || !name.chars().any(char::is_alphabetic) {
            match &heading {
                Some(h) => name = h.clone(),
                None => continue,
            }
        }
        if is_noise(&name) {
            continue;
        }
        for (from, to) in found_spans {
            if from > to || to.number() - from.number() + 1 > SPAN_MAX_DAYS {
                continue;
            }
            let kind = kind_of(&name);
            if !rows.iter().any(|r| r.0 == from && r.1 == to && r.2.to_lowercase() == name.to_lowercase()) {
                rows.push((from, to, name.clone(), kind));
            }
        }
    }
    rows.sort_by(|a, b| (a.0, a.1).cmp(&(b.0, b.1)));
    rows.truncate(FOUND_MAX);
    Value::Array(
        rows.into_iter()
            .map(|(from, to, name, kind)| json!({ "name": name, "kind": kind, "from": from.iso(), "to": to.iso(), "present": present(from, to, kind, taken) }))
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(v: &Value) -> Vec<(String, String, String, String, bool)> {
        v.as_array()
            .unwrap()
            .iter()
            .map(|e| {
                (
                    e["name"].as_str().unwrap().to_string(),
                    e["kind"].as_str().unwrap().to_string(),
                    e["from"].as_str().unwrap().to_string(),
                    e["to"].as_str().unwrap().to_string(),
                    e["present"].as_bool().unwrap(),
                )
            })
            .collect()
    }

    #[test]
    fn a_time_is_no_date() {
        let c: Vec<char> = "Elternabend 19.30 Uhr".chars().collect();
        assert!(tokens(&c).is_empty());
        let c: Vec<char> = "Version 1.2.3, 3.5 km".chars().collect();
        assert!(tokens(&c).is_empty());
    }

    #[test]
    fn school_year_from_the_text() {
        assert_eq!(school_year_in("Termine im Schuljahr 2026/27"), Some(2026));
        assert_eq!(school_year_in("Schuljahr 2026 / 2027"), Some(2026));
        assert_eq!(school_year_in("Telefon 2026/99"), None);
    }

    #[test]
    fn a_heading_names_the_dates_under_it() {
        let v = found("Bewegliche Ferientage\n02.11.2026\nMo, 15.02.2027", "2026-09-01", &[]);
        let n = names(&v);
        assert_eq!(n.len(), 2);
        assert!(n.iter().all(|e| e.0 == "Bewegliche Ferientage" && e.1 == "holiday"));
        assert_eq!(n[1].2, "2027-02-15");
    }
}
