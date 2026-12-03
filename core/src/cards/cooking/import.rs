//! Getting recipes in from outside (0.1.106 part 3), moved from the web's
//! `recipe-import.ts` (4460i):
//!
//! * **A page** (`recipeFromHtml`): the schema.org `Recipe` a page publishes
//!   for search engines in its `application/ld+json` blocks — name,
//!   ingredients, steps, persons; entities and tags decoded; the host the
//!   name when the recipe has none.
//! * **Wikibooks-Kochbuch** (`recipeFromWikitext`, `wikiPlain`,
//!   `wikibooksUrl`, the search word and the hits of `searchWikibooks`): a
//!   recipe page's wikitext — the RezeptBox's „Portionen" and „Vegetarisch",
//!   the sections „Zutaten" and „Zubereitung", the markup to plain text, the
//!   page's address; the navigation pages left out of a search.
//!
//! The requests, the URL parser (the adapter hands in a link's `hostname`,
//! `null` when it is no URL) and the ingredient ids (drawn on the web, asked
//! for with `{need: n}` as the photo does) stay on the web. Each regular
//! expression of the web file is written out as the scan it does, in the
//! comment above it. Where the web threw, the core refuses: a TypeError
//! ([`jsx::TYPE_ERROR`]), a code point out of range (`&#1114112;`,
//! [`RANGE_ERROR`]), half a surrogate pair in a page title ([`URI_ERROR`]).
//! Known difference: a page's text with half a surrogate pair standing
//! unescaped inside a JSON block is read with U+FFFD in its place.

use serde_json::{json, Value};

use super::jsx::{self, prop, to_js_string, to_lower, trim, truthy};
use super::text::{split_line, text};
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text::js_space;
use crate::viewmodel::CoreError;

type R<T> = Result<T, CoreError>;

/// `String.fromCodePoint` out of range: the adapter throws a `RangeError`.
pub const RANGE_ERROR: &str = "cooking-range-error";
/// `encodeURI` on half a surrogate pair: the adapter throws a `URIError`.
pub const URI_ERROR: &str = "cooking-uri-error";

pub const WIKIBOOKS_SOURCE: &str = "Wikibooks-Kochbuch";
pub const WIKIBOOKS_LICENCE: &str = "CC BY-SA 4.0";
const PREFIX: &str = "Kochbuch/";

#[derive(Debug, Clone)]
pub enum ImportQuery {
    /// `recipeFromHtml(html, url)` with the URL's host and the ids drawn so far.
    Html { html: Option<String>, url: Option<String>, hostname: Option<String>, ids: Vec<String> },
    /// `recipeFromWikitext(title, wikitext)` with the ids drawn so far.
    Wikitext { title: Option<String>, wikitext: Option<String>, ids: Vec<String> },
    /// `wikiPlain(text)`.
    Plain { text: Option<String> },
    /// `wikibooksUrl(title)`.
    Url { title: Option<String> },
    /// The search word `searchWikibooks` sends, or `null` when it asks nothing.
    SearchWord { query: Option<String> },
    /// The hits of the search's answer (`data.query?.search ?? []`).
    Hits { search: Option<String> },
}

// ── scanning ────────────────────────────────────────────────────────────────

fn ascii_lower(u: u16) -> u16 {
    if (b'A' as u16..=b'Z' as u16).contains(&u) { u + 32 } else { u }
}

/// `pat` (ASCII) at `i`, case-blind as `/i` compares ASCII.
fn at_ci(s: &[u16], i: usize, pat: &str) -> bool {
    let p = pat.as_bytes();
    i + p.len() <= s.len() && p.iter().enumerate().all(|(k, &c)| ascii_lower(s[i + k]) == ascii_lower(c as u16))
}

fn at(s: &[u16], i: usize, pat: &str) -> bool {
    let p = pat.as_bytes();
    i + p.len() <= s.len() && p.iter().enumerate().all(|(k, &c)| s[i + k] == c as u16)
}

fn find_ci(s: &[u16], from: usize, pat: &str) -> Option<usize> {
    (from..s.len()).find(|&i| at_ci(s, i, pat))
}

fn find(s: &[u16], from: usize, pat: &str) -> Option<usize> {
    (from..s.len()).find(|&i| at(s, i, pat))
}

/// For every index, the first index at or after it where `pred` holds
/// (`usize::MAX` when none): one pass, so no scan runs over the text twice.
fn next_where(s: &[u16], pred: impl Fn(usize) -> bool) -> Vec<usize> {
    let mut next = vec![usize::MAX; s.len() + 1];
    for i in (0..s.len()).rev() {
        next[i] = if pred(i) { i } else { next[i + 1] };
    }
    next
}

fn spaces_from(s: &[u16], i: usize) -> usize {
    let mut j = i;
    while j < s.len() && js_space(s[j]) {
        j += 1;
    }
    j
}

/// `.replace(/\s+/g, " ").trim()`.
fn squeeze(s: &[u16]) -> U16 {
    let mut out: U16 = Vec::with_capacity(s.len());
    for &u in s {
        if js_space(u) {
            if out.last() != Some(&(b' ' as u16)) {
                out.push(b' ' as u16);
            }
        } else {
            out.push(u);
        }
    }
    trim(&out).to_vec()
}

/// Every literal `from` replaced by `to`, left to right.
fn replace_all(s: &[u16], from: &str, to: &str) -> U16 {
    let n = from.len();
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if at(s, i, from) {
            out.extend(u16s(to));
            i += n;
        } else {
            out.push(s[i]);
            i += 1;
        }
    }
    out
}

/// `.replace(/<[^>]+>/g, to)`: a `<`, at least one unit, the first `>`.
fn strip_tags(s: &[u16], to: &str) -> U16 {
    let mut next_gt = vec![usize::MAX; s.len() + 1];
    for i in (0..s.len()).rev() {
        next_gt[i] = if s[i] == b'>' as u16 { i } else { next_gt[i + 1] };
    }
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'<' as u16 {
            let j = next_gt[i + 1];
            if j != usize::MAX && j > i + 1 {
                out.extend(u16s(to));
                i = j + 1;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

fn push_code_point(out: &mut U16, cp: u32) {
    if cp >= 0x10000 {
        let c = cp - 0x10000;
        out.push(0xD800 + (c >> 10) as u16);
        out.push(0xDC00 + (c & 0x3FF) as u16);
    } else {
        out.push(cp as u16);
    }
}

fn digits_end(s: &[u16], i: usize) -> usize {
    let mut j = i;
    while j < s.len() && (b'0' as u16..=b'9' as u16).contains(&s[j]) {
        j += 1;
    }
    j
}

/// `decodeEntities(s)`: tags to a space, the named entities, `&#n;`
/// (`String.fromCodePoint`, which throws past U+10FFFF), white space squeezed.
fn decode_entities(s: &[u16]) -> R<U16> {
    let mut t = strip_tags(s, " ");
    for (from, to) in [("&nbsp;", " "), ("&amp;", "&"), ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"), ("&lt;", "<"), ("&gt;", ">")] {
        t = replace_all(&t, from, to);
    }
    // /&#(\d+);/g
    let mut out = Vec::with_capacity(t.len());
    let mut i = 0;
    while i < t.len() {
        if at(&t, i, "&#") {
            let d = digits_end(&t, i + 2);
            if d > i + 2 && d < t.len() && t[d] == b';' as u16 {
                let n: f64 = lossy(&t[i + 2..d]).parse().unwrap_or(f64::INFINITY);
                if n > 1_114_111.0 {
                    return Err(CoreError::Refused(RANGE_ERROR));
                }
                push_code_point(&mut out, n as u32);
                i = d + 1;
                continue;
            }
        }
        out.push(t[i]);
        i += 1;
    }
    Ok(squeeze(&out))
}

/// `parseInt(s, 10)` when it is a whole number 1..99.
fn persons(s: &[u16]) -> Option<f64> {
    let mut i = spaces_from(s, 0);
    if i < s.len() && s[i] == b'-' as u16 {
        return None; // negative or -0: never 1..99
    }
    if i < s.len() && s[i] == b'+' as u16 {
        i += 1;
    }
    let end = digits_end(s, i);
    if end == i {
        return None;
    }
    let mut n = 0.0;
    for &u in &s[i..end] {
        n = n * 10.0 + (u - b'0' as u16) as f64;
        if n > 99.0 {
            return None;
        }
    }
    (n >= 1.0).then_some(n)
}

// ── ingredients ─────────────────────────────────────────────────────────────

/// The non-empty lines of `toIngredients`, trimmed.
fn ingredient_lines(lines: &[U16]) -> Vec<U16> {
    lines.iter().map(|l| trim(l).to_vec()).filter(|l| !l.is_empty()).collect()
}

/// `toIngredients(lines)` with the ids handed in (as many as lines).
fn to_ingredients(lines: &[U16], ids: &[String]) -> Vec<Jv> {
    lines
        .iter()
        .zip(ids)
        .map(|(l, id)| {
            let (amount, name) = split_line(l);
            let mut o = Jv::obj();
            o.set("id", Jv::s(id));
            o.set("name", Jv::Str(name));
            if let Some(a) = amount.filter(|a| !a.is_empty()) {
                o.set("amount", Jv::Str(a));
            }
            Jv::Obj(o)
        })
        .collect()
}

enum Found {
    Recipe(Jv),
    Need(usize),
}

fn answer(f: Found) -> Value {
    match f {
        Found::Recipe(r) => json!({ "recipe": r.text() }),
        Found::Need(n) => json!({ "need": n }),
    }
}

// ── a page ──────────────────────────────────────────────────────────────────

/// `html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)`,
/// each block's content: the tag runs to its first `>`; the content to the
/// first `</script>` after it.
fn ld_blocks(s: &[u16]) -> Vec<(usize, usize)> {
    let quote = |u: Option<&u16>| matches!(u, Some(&q) if q == b'"' as u16 || q == b'\'' as u16);
    let next_gt = next_where(s, |i| s[i] == b'>' as u16);
    // Where `type=` + quote + `application/ld+json` + quote begins (it holds no `>`).
    let next_typed = next_where(s, |k| at_ci(s, k, "type=") && quote(s.get(k + 5)) && at_ci(s, k + 6, "application/ld+json") && quote(s.get(k + 25)));
    let mut out = Vec::new();
    let mut pos = 0;
    while let Some(i) = find_ci(s, pos, "<script") {
        let tag_end = next_gt[i + 7];
        if tag_end == usize::MAX {
            break;
        }
        let typed = next_typed[i + 7] < tag_end;
        if !typed {
            pos = i + 1;
            continue;
        }
        let Some(end) = find_ci(s, tag_end + 1, "</script>") else { break };
        out.push((tag_end + 1, end));
        pos = end + 9;
    }
    out
}

fn is_recipe_type(t: Option<&Jv>) -> bool {
    match t {
        Some(Jv::Str(s)) => s == &u16s("Recipe"),
        Some(Jv::Arr(a)) => a.iter().any(|x| x.as_str() == Some(u16s("Recipe").as_slice())),
        _ => false,
    }
}

/// `findRecipeNode(node)`.
fn find_recipe_node(node: &Jv) -> Option<&Jv> {
    match node {
        Jv::Arr(items) => items.iter().find_map(find_recipe_node),
        Jv::Obj(o) => {
            if is_recipe_type(o.get("@type")) {
                Some(node)
            } else if truthy(o.get("@graph")) {
                find_recipe_node(o.get("@graph")?)
            } else {
                None
            }
        }
        _ => None,
    }
}

/// `decodeEntities(v).split(/(?<=\.)\s+(?=[A-ZÄÖÜ])|\n+/)`: the decoded text
/// holds single spaces only, so a cut is a space after a full stop before a
/// capital.
fn sentences(d: &[u16]) -> Vec<U16> {
    let capital = |u: u16| (b'A' as u16..=b'Z' as u16).contains(&u) || u == 0xC4 || u == 0xD6 || u == 0xDC;
    let mut out = Vec::new();
    let mut start = 0;
    for p in 1..d.len().saturating_sub(1) {
        if d[p] == b' ' as u16 && d[p - 1] == b'.' as u16 && capital(d[p + 1]) {
            out.push(d[start..p].to_vec());
            start = p + 1;
        }
    }
    out.push(d[start..].to_vec());
    out
}

/// `instructionTexts(v)`.
fn instruction_texts(v: Option<&Jv>, out: &mut Vec<U16>) -> R<()> {
    let Some(v) = v.filter(|v| v.truthy()) else { return Ok(()) };
    match v {
        Jv::Str(s) => {
            for t in sentences(&decode_entities(s)?) {
                let t = trim(&t);
                if !t.is_empty() {
                    out.push(t.to_vec());
                }
            }
        }
        Jv::Arr(items) => {
            for x in items {
                instruction_texts(Some(x), out)?;
            }
        }
        Jv::Obj(o) => {
            if truthy(o.get("itemListElement")) {
                return instruction_texts(o.get("itemListElement"), out);
            }
            let one = match (o.get("text"), o.get("name")) {
                (Some(Jv::Str(t)), _) => Some(t),
                (_, Some(Jv::Str(n))) => Some(n),
                _ => None,
            };
            if let Some(t) = one {
                let d = decode_entities(t)?;
                if !d.is_empty() {
                    out.push(d);
                }
            }
        }
        _ => {}
    }
    Ok(())
}

/// `servingsFrom(v)`.
fn servings_from(v: Option<&Jv>) -> Option<f64> {
    let first = match v {
        Some(Jv::Arr(a)) => a.first(),
        x => x,
    };
    let s = match first {
        None | Some(Jv::Null) => Vec::new(),
        x => to_js_string(x),
    };
    persons(&s)
}

/// `recipeFromHtml(html, url)`.
fn from_html(html: Option<&Jv>, url: Option<&Jv>, hostname: Option<&Jv>, ids: &[String]) -> R<Found> {
    let s = text(html)?;
    for (a, b) in ld_blocks(s) {
        let Some(data) = Jv::parse(&lossy(&s[a..b])) else { continue };
        let Some(r) = find_recipe_node(&data) else { continue };
        let name = match r.get("name") {
            Some(Jv::Str(n)) => decode_entities(n)?,
            _ => Vec::new(),
        };
        let list = match (r.get("recipeIngredient"), r.get("ingredients")) {
            (Some(Jv::Arr(a)), _) => a.as_slice(),
            (_, Some(Jv::Arr(a))) => a.as_slice(),
            _ => &[],
        };
        let mut decoded = Vec::new();
        for x in list {
            if let Jv::Str(t) = x {
                decoded.push(decode_entities(t)?);
            }
        }
        let lines = ingredient_lines(&decoded);
        if ids.len() < lines.len() {
            return Ok(Found::Need(lines.len()));
        }
        let ingredients = to_ingredients(&lines, ids);
        let mut steps = Vec::new();
        instruction_texts(r.get("recipeInstructions"), &mut steps)?;
        if name.is_empty() && ingredients.is_empty() {
            continue;
        }
        // `new URL(url).hostname.replace(/^www\./, "")`, the link itself when it is no URL.
        let host: Option<Jv> = match hostname {
            Some(Jv::Str(h)) => Some(Jv::Str(if at(h, 0, "www.") { h[4..].to_vec() } else { h.clone() })),
            _ => url.cloned(),
        };
        let mut o = Jv::obj();
        match (name.is_empty(), &host) {
            (false, _) => o.set("name", Jv::Str(name)),
            (true, Some(h)) => o.set("name", h.clone()),
            (true, None) => {}
        }
        o.set("ingredients", Jv::Arr(ingredients));
        o.set("steps", Jv::Arr(steps.into_iter().map(Jv::Str).collect()));
        if let Some(n) = servings_from(r.get("recipeYield")) {
            o.set("servings", Jv::Num(n));
        }
        let mut src = Jv::obj();
        if let Some(h) = host {
            src.set("name", h);
        }
        if let Some(u) = url {
            src.set("url", u.clone());
        }
        o.set("source", Jv::Obj(src));
        return Ok(Found::Recipe(Jv::Obj(o)));
    }
    Ok(Found::Recipe(Jv::Null))
}

// ── Wikibooks ───────────────────────────────────────────────────────────────

/// `encodeURI(s)`.
fn encode_uri(s: &[u16]) -> R<U16> {
    const KEEP: &[u8] = b";,/?:@&=+$-_.!~*'()#";
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let u = s[i];
        if u < 0x80 && ((u as u8).is_ascii_alphanumeric() || KEEP.contains(&(u as u8))) {
            out.push(u);
            i += 1;
            continue;
        }
        let (cp, n) = if (0xD800..0xDC00).contains(&u) {
            match s.get(i + 1) {
                Some(&l) if (0xDC00..0xE000).contains(&l) => (0x10000 + (((u as u32) - 0xD800) << 10) + ((l as u32) - 0xDC00), 2),
                _ => return Err(CoreError::Refused(URI_ERROR)),
            }
        } else if (0xDC00..0xE000).contains(&u) {
            return Err(CoreError::Refused(URI_ERROR));
        } else {
            (u as u32, 1)
        };
        let mut buf = [0u8; 4];
        for b in char::from_u32(cp).expect("a scalar value").encode_utf8(&mut buf).bytes() {
            out.extend(u16s(&format!("%{b:02X}")));
        }
        i += n;
    }
    Ok(out)
}

/// `wikibooksUrl(title)`.
fn wikibooks_url(title: &[u16]) -> R<U16> {
    let under: U16 = title.iter().map(|&u| if u == b' ' as u16 { b'_' as u16 } else { u }).collect();
    let mut out = u16s("https://de.wikibooks.org/wiki/");
    out.extend(encode_uri(&under)?);
    Ok(out)
}

/// `hitName(title)`.
fn hit_name(title: &[u16]) -> U16 {
    if at(title, 0, PREFIX) { trim(&title[PREFIX.len()..]).to_vec() } else { title.to_vec() }
}

/// `wikiPlain(s)`.
pub fn wiki_plain(s: &[u16]) -> U16 {
    // /<!--[\s\S]*?-->/g
    // A search that found nothing finds nothing later either.
    let mut no_close = false;
    let mut a = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if !no_close && at(s, i, "<!--") {
            match find(s, i + 4, "-->") {
                Some(e) => {
                    i = e + 3;
                    continue;
                }
                None => no_close = true,
            }
        }
        a.push(s[i]);
        i += 1;
    }
    // /<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/gi
    let a_gt = next_where(&a, |i| a[i] == b'>' as u16);
    let mut no_end = false;
    let mut b = Vec::with_capacity(a.len());
    let mut i = 0;
    while i < a.len() {
        if at_ci(&a, i, "<ref") {
            let gt = a_gt[i + 4];
            if gt != usize::MAX {
                if gt > i + 4 && a[gt - 1] == b'/' as u16 {
                    i = gt + 1;
                    continue;
                }
                if !no_end {
                    match find_ci(&a, gt + 1, "</ref>") {
                        Some(e) => {
                            i = e + 6;
                            continue;
                        }
                        None => no_end = true,
                    }
                }
            }
        }
        b.push(a[i]);
        i += 1;
    }
    // /\{\{[^{}]*\}\}/g
    let brace = |u: u16| u == b'{' as u16 || u == b'}' as u16;
    let mut c = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if at(&b, i, "{{") {
            let mut j = i + 2;
            while j < b.len() && !brace(b[j]) {
                j += 1;
            }
            if at(&b, j, "}}") {
                i = j + 2;
                continue;
            }
        }
        c.push(b[i]);
        i += 1;
    }
    // /\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g → "$1"
    let c_close = next_where(&c, |i| c[i] == b']' as u16);
    let mut d = Vec::with_capacity(c.len());
    let mut i = 0;
    while i < c.len() {
        if at(&c, i, "[[") {
            let close = c_close[i + 2];
            if close != usize::MAX {
                if at(&c, close, "]]") {
                    let inner = &c[i + 2..close];
                    let from = inner.iter().position(|&u| u == b'|' as u16).map_or(0, |p| p + 1);
                    d.extend_from_slice(&inner[from..]);
                    i = close + 2;
                    continue;
                }
            }
        }
        d.push(c[i]);
        i += 1;
    }
    // /\[https?:\/\/\S+\s([^\]]*)\]/g → "$1"
    let d_space = next_where(&d, |i| js_space(d[i]));
    let d_close = next_where(&d, |i| d[i] == b']' as u16);
    let mut e = Vec::with_capacity(d.len());
    let mut i = 0;
    while i < d.len() {
        let scheme = if at(&d, i, "[https://") { 9 } else if at(&d, i, "[http://") { 8 } else { 0 };
        if scheme > 0 {
            let j = d_space[i + scheme].min(d.len());
            if j > i + scheme && j < d.len() {
                let close = d_close[j + 1];
                if close != usize::MAX {
                    e.extend_from_slice(&d[j + 1..close]);
                    i = close + 1;
                    continue;
                }
            }
        }
        e.push(d[i]);
        i += 1;
    }
    // /'''|''/g
    let mut f = Vec::with_capacity(e.len());
    let mut i = 0;
    while i < e.len() {
        if at(&e, i, "'''") {
            i += 3;
        } else if at(&e, i, "''") {
            i += 2;
        } else {
            f.push(e[i]);
            i += 1;
        }
    }
    let g = replace_all(&f, "&nbsp;", " ");
    squeeze(&strip_tags(&g, ""))
}

/// `/^==+\s*(.*?)\s*==+\s*$/` on one line: the heading's name, if it is one.
fn heading(l: &[u16]) -> Option<U16> {
    let k_max = l.iter().take_while(|&&u| u == b'=' as u16).count();
    if k_max < 2 {
        return None;
    }
    // The tail `\s*==+\s*$`: its run of `=` ends at `e` (trailing space cut).
    let e = l.iter().rposition(|&u| !js_space(u)).map_or(0, |i| i + 1);
    let r = l[..e].iter().rposition(|&u| u != b'=' as u16).map_or(0, |i| i + 1);
    if e < r + 2 {
        return None;
    }
    // The lowest `w` with `l[w..r]` all space.
    let w = l[..r].iter().rposition(|&u| !js_space(u)).map_or(0, |i| i + 1);
    let terminator = |u: u16| matches!(u, 0x0A | 0x0D | 0x2028 | 0x2029);
    for k in (2..=k_max).rev() {
        let ws = spaces_from(l, k) - k;
        for w1 in (0..=ws).rev() {
            let p = k + w1;
            if p + 2 > e {
                continue;
            }
            let q = if p >= r || w <= p { p } else { w };
            if l[p..q].iter().any(|&u| terminator(u)) {
                continue;
            }
            return Some(l[p..q].to_vec());
        }
    }
    None
}

/// `field(name)`: `/\|\s*name\s*=\s*([^|\n<]*)/i` in the box, trimmed.
fn field(bx: &[u16], name: &str) -> U16 {
    for i in 0..bx.len() {
        if bx[i] != b'|' as u16 {
            continue;
        }
        let j = spaces_from(bx, i + 1);
        if !at_ci(bx, j, name) {
            continue;
        }
        let k = spaces_from(bx, j + name.len());
        if bx.get(k) != Some(&(b'=' as u16)) {
            continue;
        }
        let v = spaces_from(bx, k + 1);
        let end = (v..bx.len()).find(|&x| matches!(bx[x], 0x7C | 0x0A | 0x3C)).unwrap_or(bx.len());
        return trim(&bx[v..end]).to_vec();
    }
    Vec::new()
}

/// `/\{\{:Kochbuch\/_?\s*Vorlage\/_?\s*RezeptBox([\s\S]*?)\}\}/i` → the box's inside.
fn rezept_box(s: &[u16]) -> U16 {
    let mut pos = 0;
    while let Some(i) = find_ci(s, pos, "{{:Kochbuch/") {
        pos = i + 1;
        let mut j = i + 12;
        if s.get(j) == Some(&(b'_' as u16)) {
            j += 1;
        }
        j = spaces_from(s, j);
        if !at_ci(s, j, "Vorlage/") {
            continue;
        }
        j += 8;
        if s.get(j) == Some(&(b'_' as u16)) {
            j += 1;
        }
        j = spaces_from(s, j);
        if !at_ci(s, j, "RezeptBox") {
            continue;
        }
        j += 9;
        if let Some(e) = find(s, j, "}}") {
            return s[j..e].to_vec();
        }
    }
    Vec::new()
}

fn listed(l: &[u16]) -> bool {
    matches!(l.first(), Some(&u) if u == b'*' as u16 || u == b'#' as u16)
}

/// `wikiPlain(l.replace(/^[*#]+/, ""))` of the listed lines, empty ones dropped.
fn list_items(lines: &[U16]) -> Vec<U16> {
    lines
        .iter()
        .filter(|l| listed(l))
        .map(|l| wiki_plain(&l[l.iter().take_while(|&&u| u == b'*' as u16 || u == b'#' as u16).count()..]))
        .filter(|t| !t.is_empty())
        .collect()
}

/// `.split(/\n\s*\n/)`: a cut runs from a line feed over the space after it
/// to the last line feed in that space.
fn paragraphs(s: &[u16]) -> Vec<U16> {
    let lf = b'\n' as u16;
    let mut out = Vec::new();
    let (mut p, mut q) = (0, 0);
    while q < s.len() {
        if s[q] == lf {
            let run = spaces_from(s, q + 1);
            if let Some(last) = (q + 1..run).rev().find(|&x| s[x] == lf) {
                out.push(s[p..q].to_vec());
                p = last + 1;
                q = p;
                continue;
            }
        }
        q += 1;
    }
    out.push(s[p..].to_vec());
    out
}

/// `sectionOf(name)`: the first section (in the order first seen) whose name begins so.
fn section_of<'a>(sections: &'a [(U16, Vec<U16>)], name: &str) -> &'a [U16] {
    let n = u16s(name);
    sections.iter().find(|(k, _)| k.starts_with(&n)).map(|(_, v)| v.as_slice()).unwrap_or(&[])
}

/// `recipeFromWikitext(title, wikitext)`.
fn from_wikitext(title: Option<&Jv>, wikitext: Option<&Jv>, ids: &[String]) -> R<Found> {
    let w = text(wikitext)?;
    let title = text(title)?;
    let bx = rezept_box(w);
    let mut sections: Vec<(U16, Vec<U16>)> = Vec::new();
    let mut current: Option<usize> = None;
    for raw in w.split(|&u| u == b'\n' as u16) {
        if let Some(h) = heading(raw) {
            let name = to_lower(&h);
            let idx = match sections.iter().position(|(k, _)| *k == name) {
                Some(i) => {
                    sections[i].1.clear();
                    i
                }
                None => {
                    sections.push((name, Vec::new()));
                    sections.len() - 1
                }
            };
            current = (!sections[idx].0.is_empty()).then_some(idx);
            continue;
        }
        if let Some(i) = current {
            sections[i].1.push(raw.to_vec());
        }
    }
    let lines = ingredient_lines(&list_items(section_of(&sections, "zutaten")));
    if ids.len() < lines.len() {
        return Ok(Found::Need(lines.len()));
    }
    let prep = section_of(&sections, "zubereitung");
    let mut steps = list_items(prep);
    if steps.is_empty() {
        let joined = prep.join(&(b'\n' as u16));
        steps = paragraphs(&joined).iter().map(|p| wiki_plain(p)).filter(|t| !t.is_empty()).collect();
    }
    let veg = to_lower(&field(&bx, "Vegetarisch"));
    let mut o = Jv::obj();
    o.set("name", Jv::Str(hit_name(title)));
    o.set("ingredients", Jv::Arr(to_ingredients(&lines, ids)));
    o.set("steps", Jv::Arr(steps.into_iter().map(Jv::Str).collect()));
    if let Some(n) = persons(&field(&bx, "Portionen")) {
        o.set("servings", Jv::Num(n));
    }
    if veg == u16s("vegan") {
        o.set("sorts", Jv::Arr(vec![Jv::s("vegan"), Jv::s("vegetarian")]));
    } else if veg == u16s("ja") {
        o.set("sorts", Jv::Arr(vec![Jv::s("vegetarian")]));
    }
    let mut src = Jv::obj();
    src.set("name", Jv::s(WIKIBOOKS_SOURCE));
    src.set("url", Jv::Str(wikibooks_url(title)?));
    src.set("licence", Jv::s(WIKIBOOKS_LICENCE));
    o.set("source", Jv::Obj(src));
    Ok(Found::Recipe(Jv::Obj(o)))
}

/// The navigation and template pages under the prefix:
/// `/\/\s*(Vorlage|…|Rezepte)\b/i`.
fn navigation(t: &[u16]) -> bool {
    const WORDS: [&str; 8] = ["Vorlage", "Navigationsleiste", "Kochkurs", "Zutaten", "Maßangaben", "Kochtechniken", "Kochzubehör", "Rezepte"];
    // `/i` without `u`: ASCII letters by their capital, ö with Ö; ß only itself.
    let canon = |u: u16| if (b'a' as u16..=b'z' as u16).contains(&u) { u - 32 } else if u == 0xF6 { 0xD6 } else { u };
    let word = |u: u16| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || u == b'_' as u16);
    (0..t.len()).filter(|&i| t[i] == b'/' as u16).any(|i| {
        let j = spaces_from(t, i + 1);
        WORDS.iter().any(|w| {
            let w = u16s(w);
            j + w.len() <= t.len()
                && w.iter().enumerate().all(|(k, &c)| canon(t[j + k]) == canon(c))
                && !t.get(j + w.len()).is_some_and(|&u| word(u))
        })
    })
}

/// The hits of a search's answer.
fn hits(search: Option<&Jv>) -> R<Jv> {
    let list = match search {
        Some(Jv::Arr(a)) => a,
        _ => return Err(jsx::type_err()),
    };
    let mut titles = Vec::new();
    for s in list {
        titles.push(prop(Some(s), "title")?);
    }
    let mut out = Vec::new();
    for t in titles {
        if navigation(&to_js_string(t)) {
            continue;
        }
        let title = text(t)?;
        let mut o = Jv::obj();
        o.set("title", Jv::Str(title.to_vec()));
        o.set("name", Jv::Str(hit_name(title)));
        o.set("source", Jv::s(WIKIBOOKS_SOURCE));
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out))
}

// ── the door ────────────────────────────────────────────────────────────────

fn arg(t: &Option<String>) -> R<Option<Jv>> {
    jsx::parse_opt(t.as_deref())
}

pub fn query(q: ImportQuery) -> R<Value> {
    use ImportQuery as Q;
    Ok(match q {
        Q::Html { html, url, hostname, ids } => answer(from_html(arg(&html)?.as_ref(), arg(&url)?.as_ref(), arg(&hostname)?.as_ref(), &ids)?),
        Q::Wikitext { title, wikitext, ids } => answer(from_wikitext(arg(&title)?.as_ref(), arg(&wikitext)?.as_ref(), &ids)?),
        Q::Plain { text: t } => Value::String(Jv::Str(wiki_plain(text(arg(&t)?.as_ref())?)).text()),
        Q::Url { title } => Value::String(Jv::Str(wikibooks_url(text(arg(&title)?.as_ref())?)?).text()),
        Q::SearchWord { query } => {
            let q = trim(text(arg(&query)?.as_ref())?).to_vec();
            if q.len() < 2 {
                Value::String("null".into())
            } else {
                let mut w = q;
                w.extend(u16s(" prefix:"));
                w.extend(u16s(PREFIX));
                Value::String(Jv::Str(w).text())
            }
        }
        Q::Hits { search } => Value::String(hits(arg(&search)?.as_ref())?.text()),
    })
}
