//! What Kochen reads out of plain text (0.1.106), moved from the web (4460g):
//!
//! * **Allergens** (`allergens.ts`): the 14 EU allergens (Regulation
//!   1169/2011, Annex II) an ingredient name carries, by a word list and
//!   nothing else. The name is cut into words at every run of non-letters
//!   (JavaScript's `\p{L}`, kept as the table `letters.rs`); a word that holds
//!   a stem marks („Haselnussmus"), „Ei"/„Eier" only as whole words, and the
//!   compounds in [`NOT`] never („Kokosmilch"). It errs towards marking —
//!   Settings › Kochen › Allergien says „prüfe selbst".
//! * **An ingredient line** (`recipe-import.ts` `splitIngredientLine`):
//!   „500 g Hackfleisch" → amount „500 g", name „Hackfleisch"; a line without
//!   an amount stays a name. Shared with the recipe import.
//! * **A recipe from a photo's text** (`recipe-from-text.ts`): headings
//!   „Zutaten" / „Zubereitung" (and their kin); without them lines that begin
//!   with an amount or a list mark are ingredients and what follows is
//!   preparation, numbered or as running sentences. An amount read with a
//!   confidence below 70 is listed in `uncertainIds`. The new ingredients'
//!   ids are drawn on the web (`crypto.randomUUID`) and handed in: asked
//!   without enough, the answer is `{need: n}`.
//!
//! Arguments cross as JSON text (absent = `undefined`); a value that is no
//! text where the web called a string method on it is the card's TypeError
//! ([`jsx::TYPE_ERROR`]).

use serde_json::{json, Value};

use super::jsx;
use super::letters::LETTERS;
use super::settings::ALLERGEN_KEYS;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::js_space;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum TextQuery {
    /// `allergensOfIngredient(name)`.
    Allergens { name: Option<String> },
    /// `allergensOfIngredients(names)`.
    AllergensAll { names: Option<String> },
    /// `splitIngredientLine(line)`.
    Split { line: Option<String> },
    /// `recipeFromPhotoText(result)` with the ids drawn so far.
    Photo { result: Option<String>, ids: Vec<String> },
}

/// Stems that mark an ingredient when a word of its name contains them.
static STEMS: [(&str, &[&str]); 14] = [
    ("gluten", &["mehl", "weizen", "dinkel", "roggen", "gerste", "hafer", "grieß", "griess", "couscous", "bulgur", "nudel", "pasta", "spaghetti", "spätzle", "maultasche", "brot", "brötchen", "semmel", "toast", "paniermehl", "lasagne", "tortellini", "gnocchi", "seitan"]),
    ("crustaceans", &["garnele", "krabbe", "shrimp", "scampi", "hummer", "languste", "krebs", "flusskrebs"]),
    ("egg", &["eigelb", "eiweiß", "eiweiss", "mayonnaise", "mayo"]),
    ("fish", &["fisch", "lachs", "thunfisch", "kabeljau", "seelachs", "forelle", "hering", "makrele", "sardelle", "sardine", "scholle", "dorsch", "zander", "pangasius"]),
    ("peanuts", &["erdnuss", "erdnüsse"]),
    ("soy", &["soja", "tofu", "tempeh", "edamame", "miso"]),
    ("milk", &["milch", "joghurt", "jogurt", "käse", "sahne", "butter", "quark", "parmesan", "mozzarella", "schmand", "frischkäse", "mascarpone", "ricotta", "feta", "gouda", "creme fraiche", "crème fraîche", "kefir", "molke"]),
    ("nuts", &["nuss", "nüsse", "mandel", "cashew", "pistazie", "pekan", "macadamia", "paranuss"]),
    ("celery", &["sellerie"]),
    ("mustard", &["senf"]),
    ("sesame", &["sesam", "tahin"]),
    ("sulphites", &["wein", "sulfit", "trockenobst"]),
    ("lupin", &["lupine"]),
    ("molluscs", &["muschel", "miesmuschel", "tintenfisch", "kalmar", "oktopus", "schnecke", "auster", "jakobsmuschel"]),
];

/// Whole words that mark — too short to be a stem without catching „Eis", „Reis" …
static WORDS: [(&str, &[&str]); 1] = [("egg", &["ei", "eier"])];

/// Compounds a stem would catch but that do not carry the allergen.
static NOT: [(&str, &[&str]); 4] = [
    ("milk", &["kokosmilch", "hafermilch", "sojamilch", "mandelmilch", "reismilch", "erdnussbutter", "kakaobutter", "butterbohne"]),
    ("nuts", &["muskatnuss", "kokosnuss", "kokosnüsse", "erdnuss", "erdnüsse"]),
    ("gluten", &["buchweizenmehl", "reismehl", "maismehl", "kartoffelmehl", "mandelmehl", "kichererbsenmehl", "glutenfrei"]),
    ("sulphites", &["weintraube", "weinstein", "weinbeere"]),
];

fn list(table: &'static [(&'static str, &'static [&'static str])], key: &str) -> &'static [&'static str] {
    table.iter().find(|(k, _)| *k == key).map_or(&[], |(_, l)| l)
}

pub(super) fn is_letter(cp: u32) -> bool {
    LETTERS
        .binary_search_by(|&(a, b)| if cp < a { std::cmp::Ordering::Greater } else if cp > b { std::cmp::Ordering::Less } else { std::cmp::Ordering::Equal })
        .is_ok()
}

/// `name.toLocaleLowerCase("de").split(/[^\p{L}]+/u).filter(Boolean)`.
fn words(name: &[u16]) -> Vec<U16> {
    let low = jsx::to_lower(name);
    let mut out = Vec::new();
    let mut cur: U16 = Vec::new();
    let mut i = 0;
    while i < low.len() {
        let u = low[i];
        let (cp, n) = if (0xD800..0xDC00).contains(&u) && i + 1 < low.len() && (0xDC00..0xE000).contains(&low[i + 1]) {
            (0x10000 + (((u as u32) - 0xD800) << 10) + ((low[i + 1] as u32) - 0xDC00), 2)
        } else {
            (u as u32, 1)
        };
        // A lone surrogate is no letter.
        if !(0xD800..0xE000).contains(&cp) && is_letter(cp) {
            cur.extend_from_slice(&low[i..i + n]);
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
        i += n;
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn contains(hay: &[u16], pat: &[u16]) -> bool {
    pat.is_empty() || hay.windows(pat.len()).any(|w| w == pat)
}

/// `allergensOfIngredient(name)`: the allergens one name carries.
pub fn allergens_of(name: &[u16]) -> Vec<&'static str> {
    let ws = words(name);
    let mut found = Vec::new();
    if ws.is_empty() {
        return found;
    }
    for key in ALLERGEN_KEYS {
        let not: Vec<U16> = list(&NOT, key).iter().map(|s| u16s(s)).collect();
        let whole: Vec<U16> = list(&WORDS, key).iter().map(|s| u16s(s)).collect();
        let stems: Vec<U16> = list(&STEMS, key).iter().map(|s| u16s(s)).collect();
        let hit = ws.iter().any(|w| {
            if not.iter().any(|n| contains(w, n)) {
                return false;
            }
            whole.iter().any(|x| x == w) || stems.iter().any(|s| contains(w, s))
        });
        if hit {
            found.push(key);
        }
    }
    found
}

/// The text a string method runs on; anything else throws.
pub(super) fn text(v: Option<&Jv>) -> Result<&[u16], CoreError> {
    match v {
        Some(Jv::Str(s)) => Ok(s),
        _ => Err(jsx::type_err()),
    }
}

/// `allergensOfIngredients(names)`: each once, in the regulation's order.
/// `for (const n of names)` — a list by its elements, a text by its code points.
pub(super) fn allergens_all(names: Option<&Jv>) -> Result<Vec<&'static str>, CoreError> {
    let mut all: Vec<&'static str> = Vec::new();
    let mut add = |n: &[u16]| all.extend(allergens_of(n));
    match names {
        Some(Jv::Arr(items)) => {
            for n in items {
                add(text(Some(n))?);
            }
        }
        Some(Jv::Str(s)) => {
            let mut i = 0;
            while i < s.len() {
                let pair = (0xD800..0xDC00).contains(&s[i]) && i + 1 < s.len() && (0xDC00..0xE000).contains(&s[i + 1]);
                let n = if pair { 2 } else { 1 };
                add(&s[i..i + n]);
                i += n;
            }
        }
        _ => return Err(jsx::type_err()),
    }
    Ok(ALLERGEN_KEYS.iter().copied().filter(|k| all.contains(k)).collect())
}

static UNITS: &[&str] = &[
    "kg", "g", "mg", "l", "ml", "cl", "dl", "el", "tl", "msp", "msp.", "prise", "prisen", "stück", "stk", "stk.", "pck", "pck.", "päckchen", "packung",
    "dose", "dosen", "bund", "becher", "tasse", "tassen", "zehe", "zehen", "scheibe", "scheiben", "glas", "gläser", "zweig", "zweige", "blatt", "blätter",
    "handvoll", "schuss", "spritzer", "würfel", "liter", "gramm", "kilogramm", "esslöffel", "teelöffel",
];
const FRACTIONS: [(u16, &str); 6] = [(0xBD, "1/2"), (0xBC, "1/4"), (0xBE, "3/4"), (0x2153, "1/3"), (0x2154, "2/3"), (0x215B, "1/8")];

fn digit(u: Option<&u16>) -> bool {
    matches!(u, Some(&d) if (b'0' as u16..=b'9' as u16).contains(&d))
}

fn skip_space(s: &[u16], mut i: usize) -> usize {
    while i < s.len() && js_space(s[i]) {
        i += 1;
    }
    i
}

fn skip_digits(s: &[u16], mut i: usize) -> usize {
    while digit(s.get(i)) {
        i += 1;
    }
    i
}

/// `[.,]\d+` at `i`, if it stands there.
fn decimals(s: &[u16], i: usize) -> usize {
    if matches!(s.get(i), Some(&u) if u == b'.' as u16 || u == b',' as u16) && digit(s.get(i + 1)) {
        skip_digits(s, i + 1)
    } else {
        i
    }
}

/// An ingredient line: `(amount, name)`.
pub fn split_line(line: &[u16]) -> (Option<U16>, U16) {
    // `line.trim().replace(/\s+/g, " ")`, then the fraction characters.
    let mut s: U16 = Vec::new();
    for &u in jsx::trim(line) {
        if js_space(u) {
            if s.last() != Some(&(b' ' as u16)) {
                s.push(b' ' as u16);
            }
        } else {
            s.push(u);
        }
    }
    for (k, v) in FRACTIONS {
        if s.contains(&k) {
            let mut out = Vec::new();
            for &u in &s {
                if u == k {
                    out.extend(u16s(v));
                } else {
                    out.push(u);
                }
            }
            s = out;
        }
    }
    // /^(ca\.\s*)?(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?)\s*(.*)$/i
    let lower = |u: u16| if (b'A' as u16..=b'Z' as u16).contains(&u) { u + 32 } else { u };
    let mut start = 0;
    if s.len() >= 3 && lower(s[0]) == b'c' as u16 && lower(s[1]) == b'a' as u16 && s[2] == b'.' as u16 {
        let p = skip_space(&s, 3);
        if digit(s.get(p)) {
            start = p;
        }
    }
    if !digit(s.get(start)) {
        return (None, s);
    }
    let mut i = decimals(&s, skip_digits(&s, start));
    let j = skip_space(&s, i);
    if s.get(j) == Some(&(b'/' as u16)) {
        let k = skip_space(&s, j + 1);
        if digit(s.get(k)) {
            i = skip_digits(&s, k);
        }
    }
    let j = skip_space(&s, i);
    if matches!(s.get(j), Some(&u) if u == b'-' as u16 || u == 0x2013) {
        let k = skip_space(&s, j + 1);
        if digit(s.get(k)) {
            i = decimals(&s, skip_digits(&s, k));
        }
    }
    let qty: U16 = s[..i].iter().copied().filter(|&u| !js_space(u)).collect();
    let rest = &s[skip_space(&s, i)..];
    // /^([A-Za-zÄÖÜäöüß.]+)\s+(.+)$/
    let unit_char = |u: u16| {
        (b'A' as u16..=b'Z' as u16).contains(&u) || (b'a' as u16..=b'z' as u16).contains(&u) || matches!(u, 0xC4 | 0xD6 | 0xDC | 0xE4 | 0xF6 | 0xFC | 0xDF) || u == b'.' as u16
    };
    let run = rest.iter().position(|&u| !unit_char(u)).unwrap_or(rest.len());
    let ws_end = skip_space(rest, run);
    if run > 0 && ws_end > run {
        let after = if ws_end < rest.len() { Some(ws_end) } else if ws_end - run >= 2 { Some(ws_end - 1) } else { None };
        if let Some(a) = after {
            let unit = &rest[..run];
            let low: U16 = unit.iter().map(|&u| if matches!(u, 0xC4 | 0xD6 | 0xDC) { u + 32 } else { lower(u) }).collect();
            if UNITS.iter().any(|x| u16s(x) == low) {
                let mut amount = qty.clone();
                amount.push(b' ' as u16);
                amount.extend_from_slice(unit);
                return (Some(amount), jsx::trim(&rest[a..]).to_vec());
            }
        }
    }
    let rest = jsx::trim(rest);
    if rest.is_empty() {
        (None, s)
    } else {
        (Some(qty), rest.to_vec())
    }
}

fn split_answer(line: &[u16]) -> Jv {
    let (amount, name) = split_line(line);
    let mut o = Jv::obj();
    if let Some(a) = amount {
        o.set("amount", Jv::Str(a));
    }
    o.set("name", Jv::Str(name));
    Jv::Obj(o)
}

/// An ASCII heading at the start, case-blind, ending at a word boundary
/// (`/^(…)\b/i`).
fn heading(t: &[u16], alts: &[&str]) -> bool {
    let word = |u: u16| (u < 128 && (u as u8).is_ascii_alphanumeric()) || u == b'_' as u16;
    alts.iter().any(|a| {
        let a = u16s(a);
        t.len() >= a.len()
            && t.iter().zip(&a).all(|(&x, &y)| x == y || ((b'A' as u16..=b'Z' as u16).contains(&x) && x + 32 == y))
            && !t.get(a.len()).is_some_and(|&u| word(u))
    })
}

const INGREDIENTS_HEAD: [&str; 4] = ["zutaten", "einkaufsliste", "du brauchst", "man braucht"];
const STEPS_HEAD: [&str; 7] = ["zubereitung", "anleitung", "so geht's", "so gehts", "so wird's gemacht", "so wirds gemacht", "arbeitsschritte"];

/// `/^(ca\.\s*)?[\d½¼¾⅓⅔⅛]/`.
fn amount_start(t: &[u16]) -> bool {
    let class = |u: Option<&u16>| digit(u) || matches!(u, Some(&(0xBD | 0xBC | 0xBE | 0x2153 | 0x2154 | 0x215B)));
    if t.starts_with(&u16s("ca.")) && class(t.get(skip_space(t, 3))) {
        return true;
    }
    class(t.first())
}

/// `/^[-•*·–]\s*/`: the length of the mark, if one stands there.
fn list_mark(t: &[u16]) -> Option<usize> {
    matches!(t.first(), Some(&(0x2D | 0x2022 | 0x2A | 0xB7 | 0x2013))).then(|| skip_space(t, 1))
}

/// `line.replace(LIST_MARK, "").trim()`.
fn clean(t: &[u16]) -> &[u16] {
    jsx::trim(&t[list_mark(t).unwrap_or(0)..])
}

/// `/^\d{1,2}\s*[.)]\s+/`: the length of the step number, if one stands there.
fn step_number(t: &[u16]) -> Option<usize> {
    let d = skip_digits(t, 0);
    if d == 0 || d > 2 {
        return None;
    }
    let i = skip_space(t, d);
    if !matches!(t.get(i), Some(&u) if u == b'.' as u16 || u == b')' as u16) {
        return None;
    }
    let e = skip_space(t, i + 1);
    (e > i + 1).then_some(e)
}

fn steps_from(lines: &[U16]) -> Vec<U16> {
    if lines.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<U16> = Vec::new();
    if lines.iter().any(|l| step_number(l).is_some()) {
        for l in lines {
            match step_number(l) {
                Some(n) => out.push(l[n..].to_vec()),
                None if out.is_empty() => out.push(l.clone()),
                None => {
                    let last = out.last_mut().expect("a step");
                    last.push(b' ' as u16);
                    last.extend_from_slice(l);
                }
            }
        }
    } else {
        // Running text: a step is a sentence — split after „." or „!" before
        // a capital (`/(?<=[.!])\s+(?=[A-ZÄÖÜ])/`).
        let mut s: U16 = Vec::new();
        for (i, l) in lines.iter().enumerate() {
            if i > 0 {
                s.push(b' ' as u16);
            }
            s.extend_from_slice(clean(l));
        }
        let mut p = 0;
        let mut q = 0;
        while q < s.len() {
            let after_end = q > 0 && (s[q - 1] == b'.' as u16 || s[q - 1] == b'!' as u16);
            let e = skip_space(&s, q);
            let capital = matches!(s.get(e), Some(&u) if (b'A' as u16..=b'Z' as u16).contains(&u) || matches!(u, 0xC4 | 0xD6 | 0xDC));
            if after_end && e > q && capital {
                out.push(s[p..q].to_vec());
                p = e;
                q = e;
            } else {
                q += 1;
            }
        }
        out.push(s[p..].to_vec());
    }
    out.into_iter().map(|x| jsx::trim(&x).to_vec()).filter(|x| !x.is_empty()).collect()
}

/// `amount.split(/\s+/).length`.
fn word_count(amount: &[u16]) -> usize {
    let mut n = 1;
    let mut i = 0;
    while i < amount.len() {
        if js_space(amount[i]) {
            n += 1;
            i = skip_space(amount, i);
        } else {
            i += 1;
        }
    }
    n
}

const UNCERTAIN: f64 = 70.0;

enum Photo {
    Recipe(Jv),
    Need(usize),
}

/// `recipeFromPhotoText(result)`.
fn photo(result: Option<&Jv>, ids: &[String]) -> Result<Photo, CoreError> {
    let Some(Jv::Arr(all)) = jsx::prop(result, "lines")? else { return Err(jsx::type_err()) };
    let mut lines: Vec<(&Jv, &[u16])> = Vec::new();
    for l in all {
        let t = text(jsx::prop(Some(l), "text")?)?;
        if !jsx::trim(t).is_empty() {
            lines.push((l, t));
        }
    }
    if lines.is_empty() {
        return Ok(Photo::Recipe(Jv::Null));
    }
    #[derive(PartialEq)]
    enum Part {
        Head,
        Ingredients,
        Steps,
    }
    let mut name: U16 = Vec::new();
    let mut ingredient_lines: Vec<(&Jv, U16)> = Vec::new();
    let mut step_lines: Vec<U16> = Vec::new();
    let mut part = Part::Head;
    for (line, t) in lines {
        let t = jsx::trim(t);
        if heading(t, &INGREDIENTS_HEAD) {
            part = Part::Ingredients;
            continue;
        }
        if heading(t, &STEPS_HEAD) {
            part = Part::Steps;
            continue;
        }
        let looks_ingredient = amount_start(clean(t)) || list_mark(t).is_some();
        if part == Part::Head {
            if name.is_empty() && !looks_ingredient {
                name = t.to_vec();
                continue;
            }
            part = if looks_ingredient { Part::Ingredients } else { Part::Steps };
        }
        let ends = matches!(t.last(), Some(&u) if u == b'.' as u16 || u == b'!' as u16);
        if part == Part::Ingredients && !looks_ingredient && ends && t.len() > 30 {
            part = Part::Steps;
        }
        if part == Part::Ingredients {
            ingredient_lines.push((line, clean(t).to_vec()));
        } else {
            step_lines.push(t.to_vec());
        }
    }
    if ids.len() < ingredient_lines.len() {
        return Ok(Photo::Need(ingredient_lines.len()));
    }
    let mut uncertain = Vec::new();
    let mut ingredients = Vec::new();
    for ((line, t), id) in ingredient_lines.iter().zip(ids) {
        let (amount, n) = split_line(t);
        let count = amount.as_deref().map_or(0, word_count);
        let take = count.max(usize::from(amount.is_some()));
        match line.get("words") {
            Some(Jv::Arr(words)) => {
                if amount.is_some() {
                    for w in words.iter().take(take) {
                        if jsx::lt(jsx::prop(Some(w), "confidence")?, Some(&Jv::Num(UNCERTAIN))) {
                            uncertain.push(Jv::s(id));
                            break;
                        }
                    }
                }
            }
            // A text slices too, but has no `some`.
            Some(Jv::Str(_)) if amount.is_none() => {}
            _ => return Err(jsx::type_err()),
        }
        let mut o = Jv::obj();
        o.set("id", Jv::s(id));
        o.set("name", Jv::Str(n));
        if let Some(a) = amount {
            o.set("amount", Jv::Str(a));
        }
        ingredients.push(Jv::Obj(o));
    }
    let steps = steps_from(&step_lines);
    if name.is_empty() && ingredients.is_empty() && steps.is_empty() {
        return Ok(Photo::Recipe(Jv::Null));
    }
    let mut o = Jv::obj();
    o.set("name", Jv::Str(name));
    o.set("ingredients", Jv::Arr(ingredients));
    o.set("steps", Jv::Arr(steps.into_iter().map(Jv::Str).collect()));
    o.set("uncertainIds", Jv::Arr(uncertain));
    Ok(Photo::Recipe(Jv::Obj(o)))
}

fn keys(list: Vec<&'static str>) -> Value {
    Value::String(Jv::Arr(list.into_iter().map(Jv::s).collect()).text())
}

pub fn query(q: TextQuery) -> Result<Value, CoreError> {
    Ok(match q {
        TextQuery::Allergens { name } => keys(allergens_of(text(jsx::parse_opt(name.as_deref())?.as_ref())?)),
        TextQuery::AllergensAll { names } => keys(allergens_all(jsx::parse_opt(names.as_deref())?.as_ref())?),
        TextQuery::Split { line } => Value::String(split_answer(text(jsx::parse_opt(line.as_deref())?.as_ref())?).text()),
        TextQuery::Photo { result, ids } => match photo(jsx::parse_opt(result.as_deref())?.as_ref(), &ids)? {
            Photo::Recipe(r) => json!({ "recipe": r.text() }),
            Photo::Need(n) => json!({ "need": n }),
        },
    })
}
