//! The rules behind Kochen's list, recipe page and saved filters (0.1.106),
//! moved from the web's `cooking.ts` (4460h):
//!
//! * **Servings** (`servingsOf`): a recipe's own number, rounded, at most 24;
//!   none (or below 1) is 4.
//! * **The list** (`recipeFits`, `countFitting`, `recipeMatches`,
//!   `visibleRecipes`, `sectionsByMeal`): a saved filter (favourites, meals,
//!   sorts, without my allergens, own or from the net), the search in name and
//!   ingredients, favourites first if wanted, then by name in the locale's
//!   order, and the sections by meal in the settings' order.
//! * **Amounts** (`scaleAmount`, `splitAmount`, `joinAmount`): the leading
//!   number scaled, 1000 ml / g rolled over to l / kg, a count unit in German
//!   or English following its number with its first letter's case.
//! * **Shops, kcal, days, planning** (`ingredientsByShop`, `kcalPerServing`,
//!   `addDaysIso`, `shoppingEffect`).
//!
//! The order by name is the locale's collation, which only the web knows
//! (`Intl.Collator`): the adapter hands in each recipe's rank in that order
//! (`ranks`, equal names equal ranks) and the core sorts by it, stably as V8.
//! `toLocaleLowerCase()` is the root lower case ([`jsx::to_lower`]).
//!
//! Arguments cross as JSON text (absent = `undefined`); the scale factor as
//! the text of the number (`String(factor)`, so NaN and Infinity cross too).
//! Where the web threw a `TypeError` the core refuses with
//! [`jsx::TYPE_ERROR`]. Known differences, on values the app never passes:
//! an amount unit named like a member of `Object.prototype` („1000
//! constructor") does not roll over into the function's text; a list of two
//! or more recipes where one has no text name refuses as a whole; days that
//! are not a number, `null`, `undefined` or a text count as a text; the
//! calendar is the proleptic one without a time zone (the web's local
//! calendar differs only in a zone that skips a midnight).

use std::collections::BTreeSet;

use serde_json::Value;

use super::jsx::{self, num_string, prop, same, to_js_string, to_lower, trim, truthy};
use super::text::{allergens_all, is_letter, text};
use crate::js::js_number;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text::js_space;
use crate::viewmodel::CoreError;

type R<T> = Result<T, CoreError>;

/// For how many persons a recipe is written when it does not say.
pub const DEFAULT_SERVINGS: f64 = 4.0;
pub const MAX_SERVINGS: f64 = 24.0;

#[derive(Debug, Clone)]
pub enum RulesQuery {
    /// `recipeMediaIds(r)` (4460ci): the photo or video, the media, each step's media.
    MediaIds { recipe: Option<String> },
    Servings { recipe: Option<String> },
    Mine { recipe: Option<String>, mine: Option<String> },
    Fits { recipe: Option<String>, filter: Option<String>, mine: Option<String> },
    Count { recipes: Option<String>, filter: Option<String>, mine: Option<String> },
    Matches { recipe: Option<String>, query: Option<String> },
    /// `ranks[i]`: the place of `recipes[i]`'s name in the locale's order.
    Visible { recipes: Option<String>, filter: Option<String>, settings: Option<String>, query: Option<String>, ranks: Vec<f64> },
    Sections { list: Option<String>, meals: Option<String> },
    /// `factor`: the text of the number.
    Scale { amount: Option<String>, factor: String },
    Split { amount: Option<String> },
    Join { number: Option<String>, unit: Option<String> },
    Shops { ingredients: Option<String>, shops: Option<String> },
    Kcal { recipe: Option<String> },
    AddDays { iso: Option<String>, days: Option<String> },
    /// `stocked`: the Set's members.
    Effect { recipes: Option<String>, stocked: Option<String> },
}

// ── JavaScript the rules lean on ────────────────────────────────────────────

/// `Math.round(x)`: halves up, `-0` kept.
fn js_round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}

/// `x ?? []` before an array method: `null`/`undefined` are the empty list.
fn or_empty(v: Option<&Jv>) -> Option<&Jv> {
    match v {
        None | Some(Jv::Null) => None,
        x => x,
    }
}

/// The elements an array method (`map`, `some`, `every`, `filter`, `find`)
/// runs over: only an array has them (`None` = the `?? []`).
fn elements(v: Option<&Jv>) -> R<&[Jv]> {
    match v {
        None => Ok(&[]),
        Some(Jv::Arr(a)) => Ok(a),
        Some(_) => Err(jsx::type_err()),
    }
}

/// `v` read from where JavaScript calls a method on it: `null` and
/// `undefined` throw.
fn defined(v: Option<&Jv>) -> R<Option<&Jv>> {
    match v {
        None | Some(Jv::Null) => Err(jsx::type_err()),
        x => Ok(x),
    }
}

/// `for (const x of v)`: an array by its elements, a text by its code points.
fn iterate(v: Option<&Jv>) -> R<Vec<Jv>> {
    match v {
        None => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(Jv::Str(s)) => Ok(code_points(s).into_iter().map(|c| Jv::Str(c.to_vec())).collect()),
        Some(_) => Err(jsx::type_err()),
    }
}

fn code_points(s: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let pair = (0xD800..0xDC00).contains(&s[i]) && i + 1 < s.len() && (0xDC00..0xE000).contains(&s[i + 1]);
        let n = if pair { 2 } else { 1 };
        out.push(&s[i..i + n]);
        i += n;
    }
    out
}

/// `v.length` (`undefined` for what has none).
fn length(v: Option<&Jv>) -> R<Option<usize>> {
    match v {
        None | Some(Jv::Null) => Err(jsx::type_err()),
        Some(Jv::Arr(a)) => Ok(Some(a.len())),
        Some(Jv::Str(s)) => Ok(Some(s.len())),
        Some(_) => Ok(None),
    }
}

/// `hay.includes(item)`: a list by SameValueZero, a text by its substring.
fn includes(hay: Option<&Jv>, item: Option<&Jv>) -> R<bool> {
    match hay {
        Some(Jv::Arr(a)) => Ok(a.iter().any(|x| same(Some(x), item))),
        Some(Jv::Str(s)) => Ok(contains(s, &to_js_string(item))),
        _ => Err(jsx::type_err()),
    }
}

fn contains(hay: &[u16], pat: &[u16]) -> bool {
    pat.is_empty() || hay.windows(pat.len()).any(|w| w == pat)
}

/// `String(n)` with the first point a comma.
fn format_amount(n: f64) -> U16 {
    let mut s = u16s(&num_string(n));
    if let Some(p) = s.iter().position(|&u| u == b'.' as u16) {
        s[p] = b',' as u16;
    }
    s
}

fn digits_from(s: &[u16], i: usize) -> usize {
    let mut j = i;
    while j < s.len() && (b'0' as u16..=b'9' as u16).contains(&s[j]) {
        j += 1;
    }
    j
}

fn spaces_from(s: &[u16], i: usize) -> usize {
    let mut j = i;
    while j < s.len() && js_space(s[j]) {
        j += 1;
    }
    j
}

/// `^\s*(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+))?`: (number, divisor, end), each
/// as a range of `s`.
struct Lead {
    number: (usize, usize),
    divisor: Option<(usize, usize)>,
    end: usize,
}

fn lead(s: &[u16]) -> Option<Lead> {
    let start = spaces_from(s, 0);
    let mut j = digits_from(s, start);
    if j == start {
        return None;
    }
    if j < s.len() && (s[j] == b'.' as u16 || s[j] == b',' as u16) {
        let k = digits_from(s, j + 1);
        if k > j + 1 {
            j = k;
        }
    }
    let number = (start, j);
    let mut divisor = None;
    let mut end = j;
    let k = spaces_from(s, j);
    if k < s.len() && s[k] == b'/' as u16 {
        let d0 = spaces_from(s, k + 1);
        let d1 = digits_from(s, d0);
        if d1 > d0 {
            divisor = Some((d0, d1));
            end = d1;
        }
    }
    Some(Lead { number, divisor, end })
}

/// `parseFloat` / `Number` of ASCII digits with at most one point.
fn decimal(s: &[u16]) -> f64 {
    let t: String = s.iter().map(|&u| if u == b',' as u16 { '.' } else { u as u8 as char }).collect();
    t.parse().unwrap_or(f64::NAN)
}

/// `^(\s*)(\p{L}+)(?!\p{L})` with the `u` flag: (end of the spaces, end of the word).
fn unit_word(s: &[u16]) -> Option<(usize, usize)> {
    let ws = spaces_from(s, 0);
    let mut j = ws;
    while j < s.len() {
        let u = s[j];
        let (cp, n) = if (0xD800..0xDC00).contains(&u) && j + 1 < s.len() && (0xDC00..0xE000).contains(&s[j + 1]) {
            (0x10000 + (((u as u32) - 0xD800) << 10) + ((s[j + 1] as u32) - 0xDC00), 2)
        } else {
            (u as u32, 1)
        };
        if (0xD800..0xE000).contains(&cp) || !is_letter(cp) {
            break;
        }
        j += n;
    }
    (j > ws).then_some((ws, j))
}

/// `Number(s)` for a text.
fn str_to_num(s: &[u16]) -> f64 {
    js_number(&Value::String(lossy(s)))
}

// ── the calendar (ECMA-262 MakeDay and TimeClip on whole days) ──────────────

const MS_PER_DAY: f64 = 86_400_000.0;

/// Days from 1970-01-01 to the first of month `m` (0..11) of year `y`.
fn days_from_civil(y: f64, m: f64) -> f64 {
    let (y, m) = (y as i64, m as i64 + 1);
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146_097 + doe - 719_468) as f64
}

/// The calendar date of a day number: (year, month 0..11, day 1..31).
fn civil(z: f64) -> (f64, f64, f64) {
    let z = z as i64 + 719_468;
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y as f64, (m - 1) as f64, d as f64)
}

/// MakeDay: the day number, NaN when not finite (each part truncated, as V8).
fn make_day(y: f64, m: f64, d: f64) -> f64 {
    if !y.is_finite() || !m.is_finite() || !d.is_finite() {
        return f64::NAN;
    }
    let (y, m, d) = (y.trunc(), m.trunc(), d.trunc());
    let ym = y + (m / 12.0).floor();
    // Far outside TimeClip's range: no date (engines give up there too).
    if ym.abs() > 1.0e6 {
        return f64::NAN;
    }
    days_from_civil(ym, m.rem_euclid(12.0)) + d - 1.0
}

/// A day number a Date can hold (TimeClip of its midnight), else NaN.
fn clip_day(day: f64) -> f64 {
    if !day.is_finite() || (day * MS_PER_DAY).abs() > 8.64e15 {
        f64::NAN
    } else {
        day
    }
}

// ── the rules ───────────────────────────────────────────────────────────────

/// Count units whose word changes with the number („1 Prise", „2 Prisen").
/// Units that keep their form („2 Bund", „2 EL") are not listed.
const UNIT_PLURALS: [(&str, &str); 30] = [
    ("Prise", "Prisen"), ("Zehe", "Zehen"), ("Scheibe", "Scheiben"), ("Dose", "Dosen"),
    ("Packung", "Packungen"), ("Tasse", "Tassen"), ("Flasche", "Flaschen"), ("Knolle", "Knollen"),
    ("Stange", "Stangen"), ("Tüte", "Tüten"), ("Messerspitze", "Messerspitzen"), ("Kugel", "Kugeln"),
    ("Schote", "Schoten"), ("Zweig", "Zweige"), ("Staude", "Stauden"), ("Handvoll", "Handvoll"),
    ("pinch", "pinches"), ("clove", "cloves"), ("slice", "slices"), ("can", "cans"), ("tin", "tins"),
    ("cup", "cups"), ("bunch", "bunches"), ("sprig", "sprigs"), ("stalk", "stalks"), ("packet", "packets"),
    ("pack", "packs"), ("bottle", "bottles"), ("tablespoon", "tablespoons"), ("teaspoon", "teaspoons"),
];

/// The unit word in the form the number wants, first letter's case kept.
fn unit_for_count(word: &[u16], n: f64) -> U16 {
    let w = to_lower(word);
    let Some((one, many)) = UNIT_PLURALS.iter().find(|(one, many)| to_lower(&u16s(one)) == w || to_lower(&u16s(many)) == w) else {
        return word.to_vec();
    };
    let mut form = u16s(if n > 1.0 { many } else { one });
    // `word[0] !== word[0].toLocaleLowerCase()` on the first code unit.
    let upper = to_lower(&word[..1]) != word[..1];
    // Every listed form begins with an ASCII letter.
    let first = form[0] as u8;
    form[0] = if upper { first.to_ascii_uppercase() } else { first.to_ascii_lowercase() } as u16;
    form
}

pub fn servings_of(recipe: Option<&Jv>) -> R<f64> {
    Ok(match prop(recipe, "servings")? {
        Some(Jv::Num(n)) if n.is_finite() && *n >= 1.0 => js_round(*n).min(MAX_SERVINGS),
        _ => DEFAULT_SERVINGS,
    })
}

/// `myAllergensIn(recipe, mine)`.
fn my_allergens(recipe: Option<&Jv>, mine: Option<&Jv>) -> R<Vec<&'static str>> {
    if length(mine)? == Some(0) {
        return Ok(Vec::new());
    }
    let mut names = Vec::new();
    for i in elements(or_empty(prop(recipe, "ingredients")?))? {
        names.push(prop(Some(i), "name")?.cloned().ok_or_else(jsx::type_err)?);
    }
    let mut out = Vec::new();
    for a in allergens_all(Some(&Jv::Arr(names)))? {
        if includes(mine, Some(&Jv::s(a)))? {
            out.push(a);
        }
    }
    Ok(out)
}

/// `recipeFits(recipe, filter, mine)`.
fn fits(recipe: Option<&Jv>, filter: Option<&Jv>, mine: Option<&Jv>) -> R<bool> {
    if !truthy(filter) {
        return Ok(true);
    }
    if truthy(prop(filter, "favoritesOnly")?) && !truthy(prop(recipe, "favorite")?) {
        return Ok(false);
    }
    let meals = or_empty(prop(recipe, "meals")?);
    let wanted = prop(filter, "meals")?;
    if length(wanted)?.is_some_and(|n| n > 0) {
        let mut any = false;
        for id in elements(wanted)? {
            if includes_or_empty(meals, Some(id))? {
                any = true;
                break;
            }
        }
        if !any {
            return Ok(false);
        }
    }
    let sorts = or_empty(prop(recipe, "sorts")?);
    for id in elements(defined(prop(filter, "sorts")?)?)? {
        if !includes_or_empty(sorts, Some(id))? {
            return Ok(false);
        }
    }
    if truthy(prop(filter, "withoutMyAllergens")?) && !my_allergens(recipe, mine)?.is_empty() {
        return Ok(false);
    }
    let origin = prop(filter, "origin")?;
    let source = || -> R<bool> { Ok(truthy(prop(recipe, "source")?)) };
    if same(origin, Some(&Jv::s("own"))) && source()? {
        return Ok(false);
    }
    if same(origin, Some(&Jv::s("net"))) && !source()? {
        return Ok(false);
    }
    Ok(true)
}

/// `(x ?? []).includes(item)`.
fn includes_or_empty(hay: Option<&Jv>, item: Option<&Jv>) -> R<bool> {
    match hay {
        None => Ok(false),
        h => includes(h, item),
    }
}

/// `recipeMatches(recipe, query)`.
fn matches(recipe: Option<&Jv>, query: Option<&Jv>) -> R<bool> {
    let q = to_lower(trim(text(query)?));
    if q.is_empty() {
        return Ok(true);
    }
    if contains(&to_lower(text(prop(recipe, "name")?)?), &q) {
        return Ok(true);
    }
    for i in elements(or_empty(prop(recipe, "ingredients")?))? {
        if contains(&to_lower(text(prop(Some(i), "name")?)?), &q) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `visibleRecipes(recipes, filter, settings, query)` with the names' ranks.
fn visible(recipes: Option<&Jv>, filter: Option<&Jv>, settings: Option<&Jv>, query: Option<&Jv>, ranks: &[f64]) -> R<Jv> {
    let all = elements(defined(recipes)?)?;
    if ranks.len() != all.len() {
        return Err(CoreError::Format("cooking rules: `ranks` does not match the recipes".into()));
    }
    let mut list: Vec<(&Jv, f64)> = Vec::new();
    for (r, rank) in all.iter().zip(ranks) {
        if fits(Some(r), filter, prop(settings, "allergens")?)? && matches(Some(r), query)? {
            list.push((r, *rank));
        }
    }
    if list.len() >= 2 {
        let fav_first = truthy(prop(prop(settings, "view")?, "favoritesFirst")?);
        let mut keyed = Vec::with_capacity(list.len());
        for (r, rank) in list {
            let fav = truthy(prop(Some(r), "favorite")?);
            // `a.name.localeCompare(…)`: only a text has it.
            text(prop(Some(r), "name")?)?;
            keyed.push((if fav_first && fav { 0u8 } else if fav_first { 1 } else { 0 }, rank, r));
        }
        keyed.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
        return Ok(Jv::Arr(keyed.into_iter().map(|(_, _, r)| r.clone()).collect()));
    }
    Ok(Jv::Arr(list.into_iter().map(|(r, _)| r.clone()).collect()))
}

/// `sectionsByMeal(list, meals)`.
fn sections(list: Option<&Jv>, meals: Option<&Jv>) -> R<Jv> {
    let meals = elements(defined(meals)?)?;
    let mut known: Vec<Option<&Jv>> = Vec::new();
    for m in meals {
        known.push(prop(Some(m), "id")?);
    }
    let list = elements(defined(list)?)?;
    let mut out = Vec::new();
    let section = |meal: Jv, recipes: Vec<Jv>| {
        let mut o = Jv::obj();
        o.set("meal", meal);
        o.set("recipes", Jv::Arr(recipes));
        Jv::Obj(o)
    };
    for m in meals {
        let id = prop(Some(m), "id")?;
        let mut in_it = Vec::new();
        for r in list {
            if includes_or_empty(or_empty(prop(Some(r), "meals")?), id)? {
                in_it.push(r.clone());
            }
        }
        if !in_it.is_empty() {
            out.push(section(m.clone(), in_it));
        }
    }
    let mut none = Vec::new();
    for r in list {
        let mut any = false;
        for id in elements(or_empty(prop(Some(r), "meals")?))? {
            if known.iter().any(|k| same(*k, Some(id))) {
                any = true;
                break;
            }
        }
        if !any {
            none.push(r.clone());
        }
    }
    if !none.is_empty() {
        out.push(section(Jv::Null, none));
    }
    Ok(Jv::Arr(out))
}

/// `scaleAmount(amount, factor)`; `None` = `undefined` handed back.
fn scale(amount: Option<&Jv>, factor: f64) -> R<Option<Jv>> {
    if factor == 1.0 {
        return Ok(amount.cloned());
    }
    let s = to_js_string(amount);
    let Some(m) = lead(&s) else { return Ok(amount.cloned()) };
    let mut n = decimal(&s[m.number.0..m.number.1]);
    if let Some((a, b)) = m.divisor {
        n /= decimal(&s[a..b]);
    }
    if !n.is_finite() {
        return Ok(amount.cloned());
    }
    // `amount.slice(…)`: only a text has it.
    text(amount)?;
    let mut scaled = n * factor;
    let rest = &s[m.end..];
    let unit = unit_word(rest);
    let bigger = unit.and_then(|(ws, end)| match String::from_utf16_lossy(&rest[ws..end]).as_str() {
        "ml" => Some("l"),
        "g" => Some("kg"),
        _ => None,
    });
    let mut out;
    if let (Some(bigger), Some((ws, end))) = (bigger, unit) {
        if scaled >= 1000.0 {
            scaled /= 1000.0;
            out = format_amount(js_round(scaled * 100.0) / 100.0);
            out.extend_from_slice(&rest[..ws]);
            out.extend(u16s(bigger));
            out.extend_from_slice(&rest[end..]);
            return Ok(Some(Jv::Str(out)));
        }
    }
    let shown = js_round(scaled * 10.0) / 10.0;
    out = format_amount(shown);
    match unit {
        Some((ws, end)) => {
            out.extend_from_slice(&rest[..ws]);
            out.extend(unit_for_count(&rest[ws..end], shown));
            out.extend_from_slice(&rest[end..]);
        }
        None => out.extend_from_slice(rest),
    }
    Ok(Some(Jv::Str(out)))
}

/// `splitAmount(amount)`.
fn split(amount: Option<&Jv>) -> R<Jv> {
    let s = match amount {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => to_js_string(Some(v)),
    };
    let mut o = Jv::obj();
    match lead(&s) {
        None => {
            let unit = match amount {
                None | Some(Jv::Null) => Vec::new(),
                Some(Jv::Str(t)) => trim(t).to_vec(),
                Some(_) => return Err(jsx::type_err()),
            };
            o.set("number", Jv::Str(Vec::new()));
            o.set("unit", Jv::Str(unit));
        }
        Some(m) => {
            let number: U16 = s[m.number.0..m.end].iter().copied().filter(|&u| !js_space(u)).collect();
            o.set("number", Jv::Str(number));
            o.set("unit", Jv::Str(trim(&s[m.end..]).to_vec()));
        }
    }
    Ok(Jv::Obj(o))
}

/// `joinAmount(number, unit)`.
fn join(number: Option<&Jv>, unit: Option<&Jv>) -> R<Jv> {
    let n = trim(text(number)?).to_vec();
    let u = trim(text(unit)?).to_vec();
    let mut out: U16 = Vec::new();
    for part in [n, u].into_iter().filter(|p| !p.is_empty()) {
        if !out.is_empty() {
            out.push(b' ' as u16);
        }
        out.extend(part);
    }
    Ok(Jv::Str(out))
}

/// `ingredientsByShop(ingredients, shops)`.
fn shops(ingredients: Option<&Jv>, shops: Option<&Jv>) -> R<Jv> {
    let mut groups: Vec<(U16, Vec<Jv>)> = Vec::new();
    for ing in iterate(defined(ingredients)?)? {
        let shop: U16 = match prop(Some(&ing), "store")? {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Str(s)) => trim(s).to_vec(),
            Some(_) => return Err(jsx::type_err()),
        };
        let low = to_lower(&shop);
        let mut key = None;
        for s in elements(defined(shops)?)? {
            if to_lower(text(Some(s))?) == low {
                key = Some(text(Some(s))?.to_vec());
                break;
            }
        }
        let key = key.unwrap_or(shop);
        match groups.iter().position(|(k, _)| *k == key) {
            Some(i) => groups[i].1.push(ing),
            None => groups.push((key, vec![ing])),
        }
    }
    if groups.len() >= 2 {
        let list = elements(defined(shops)?)?;
        let rank = |shop: &U16| -> f64 {
            if shop.is_empty() {
                return 9_007_199_254_740_991.0;
            }
            match list.iter().position(|s| s.as_str() == Some(shop.as_slice())) {
                Some(i) => i as f64,
                None => list.len() as f64,
            }
        };
        groups.sort_by(|a, b| rank(&a.0).total_cmp(&rank(&b.0)));
    }
    Ok(Jv::Arr(
        groups
            .into_iter()
            .map(|(shop, list)| {
                let mut o = Jv::obj();
                o.set("shop", Jv::Str(shop));
                o.set("ingredients", Jv::Arr(list));
                Jv::Obj(o)
            })
            .collect(),
    ))
}

/// `kcalPerServing(recipe)`: `None` = `null`.
fn kcal(recipe: Option<&Jv>) -> R<Option<f64>> {
    let mut parts = Vec::new();
    for i in elements(or_empty(prop(recipe, "ingredients")?))? {
        if let Some(Jv::Num(k)) = prop(Some(i), "kcal")? {
            if *k > 0.0 {
                parts.push(*k);
            }
        }
    }
    if parts.is_empty() {
        return Ok(None);
    }
    let total = parts.iter().fold(0.0, |s, k| s + k);
    Ok(Some(js_round(total / servings_of(recipe)? / 10.0) * 10.0))
}

fn pad2(n: f64) -> U16 {
    let mut s = u16s(&num_string(n));
    while s.len() < 2 {
        s.insert(0, b'0' as u16);
    }
    s
}

/// `addDaysIso(iso, days)` on the calendar.
fn add_days(iso: Option<&Jv>, days: Option<&Jv>) -> R<Jv> {
    let s = text(iso)?;
    let parts: Vec<&[u16]> = s.split(|&u| u == b'-' as u16).collect();
    let num = |i: usize| parts.get(i).map_or(f64::NAN, |p| str_to_num(p));
    let (mut y, m, d) = (num(0), num(1), num(2));
    // `d + days`: a number adds, anything else that is no number joins as text.
    let date = match days {
        None => f64::NAN,
        Some(Jv::Null) => d,
        Some(Jv::Bool(b)) => d + *b as u8 as f64,
        Some(Jv::Num(n)) => d + n,
        Some(other) => {
            let mut t = if parts.len() > 2 { u16s(&num_string(d)) } else { u16s("NaN") };
            t.extend(to_js_string(Some(other)));
            str_to_num(&t)
        }
    };
    if !y.is_nan() {
        let yi = y.trunc();
        if (0.0..=99.0).contains(&yi) {
            y = 1900.0 + yi;
        }
    }
    let day = clip_day(make_day(y, m - 1.0, date));
    if day.is_nan() {
        return Ok(Jv::s("NaN-NaN-NaN"));
    }
    let (cy, cm, cd) = civil(day);
    let mut out = u16s(&num_string(cy));
    out.push(b'-' as u16);
    out.extend(pad2(cm + 1.0));
    out.push(b'-' as u16);
    out.extend(pad2(cd));
    Ok(Jv::Str(out))
}

/// `shoppingEffect(recipes, stocked)`.
fn effect(recipes: Option<&Jv>, stocked: Option<&Jv>) -> R<Jv> {
    let mut on_list: BTreeSet<U16> = BTreeSet::new();
    let mut in_stock: BTreeSet<U16> = BTreeSet::new();
    for r in iterate(defined(recipes)?)? {
        for ing in iterate(or_empty(prop(Some(&r), "ingredients")?))? {
            let key = to_lower(trim(text(prop(Some(&ing), "name")?)?));
            if key.is_empty() {
                continue;
            }
            let has = match stocked {
                Some(Jv::Arr(a)) => a.iter().any(|x| x.as_str() == Some(key.as_slice())),
                _ => return Err(jsx::type_err()),
            };
            if has {
                in_stock.insert(key);
            } else {
                on_list.insert(key);
            }
        }
    }
    let mut o = Jv::obj();
    o.set("onList", Jv::Num(on_list.len() as f64));
    o.set("inStock", Jv::Num(in_stock.len() as f64));
    Ok(Jv::Obj(o))
}

// ── the door ────────────────────────────────────────────────────────────────

fn arg(t: &Option<String>) -> R<Option<Jv>> {
    jsx::parse_opt(t.as_deref())
}

/// `(list ?? []).map((m) => m.id)` onto `out` (`undefined` written as `null`).
fn ids_of(list: Option<&Jv>, out: &mut Vec<Jv>) -> R<()> {
    let list = match list {
        None | Some(Jv::Null) => None,
        x => x,
    };
    for m in elements(list)? {
        out.push(prop(Some(m), "id")?.cloned().unwrap_or(Jv::Null));
    }
    Ok(())
}

/// `recipeMediaIds(r)`: the ids of a recipe's media in the device's store.
fn media_ids(r: Option<&Jv>) -> R<Jv> {
    let mut out = Vec::new();
    if let Some(pv) = prop(r, "photoVideo")? {
        if pv.truthy() {
            out.push(pv.clone());
        }
    }
    ids_of(prop(r, "media")?, &mut out)?;
    let steps = match prop(r, "stepDetails")? {
        None | Some(Jv::Null) => None,
        x => x,
    };
    for d in elements(steps)? {
        ids_of(prop(Some(d), "media")?, &mut out)?;
    }
    Ok(Jv::Arr(out))
}

/// The answer: the value's JSON text, `null` for `undefined`.
fn answer(v: Option<Jv>) -> Value {
    v.map_or(Value::Null, |v| Value::String(v.text()))
}

pub fn query(q: RulesQuery) -> R<Value> {
    use RulesQuery as Q;
    Ok(match q {
        Q::Servings { recipe } => answer(Some(Jv::Num(servings_of(arg(&recipe)?.as_ref())?))),
        Q::Mine { recipe, mine } => {
            let found = my_allergens(arg(&recipe)?.as_ref(), arg(&mine)?.as_ref())?;
            answer(Some(Jv::Arr(found.into_iter().map(Jv::s).collect())))
        }
        Q::Fits { recipe, filter, mine } => answer(Some(Jv::Bool(fits(arg(&recipe)?.as_ref(), arg(&filter)?.as_ref(), arg(&mine)?.as_ref())?))),
        Q::Count { recipes, filter, mine } => {
            let (recipes, filter, mine) = (arg(&recipes)?, arg(&filter)?, arg(&mine)?);
            let mut n = 0;
            for r in elements(defined(recipes.as_ref())?)? {
                if fits(Some(r), filter.as_ref(), mine.as_ref())? {
                    n += 1;
                }
            }
            answer(Some(Jv::Num(n as f64)))
        }
        Q::Matches { recipe, query } => answer(Some(Jv::Bool(matches(arg(&recipe)?.as_ref(), arg(&query)?.as_ref())?))),
        Q::Visible { recipes, filter, settings, query, ranks } => {
            answer(Some(visible(arg(&recipes)?.as_ref(), arg(&filter)?.as_ref(), arg(&settings)?.as_ref(), arg(&query)?.as_ref(), &ranks)?))
        }
        Q::Sections { list, meals } => answer(Some(sections(arg(&list)?.as_ref(), arg(&meals)?.as_ref())?)),
        Q::Scale { amount, factor } => answer(scale(arg(&amount)?.as_ref(), str_to_num(&u16s(&factor)))?),
        Q::Split { amount } => answer(Some(split(arg(&amount)?.as_ref())?)),
        Q::Join { number, unit } => answer(Some(join(arg(&number)?.as_ref(), arg(&unit)?.as_ref())?)),
        Q::Shops { ingredients, shops: list } => answer(Some(shops(arg(&ingredients)?.as_ref(), arg(&list)?.as_ref())?)),
        Q::Kcal { recipe } => answer(Some(kcal(arg(&recipe)?.as_ref())?.map_or(Jv::Null, Jv::Num))),
        Q::AddDays { iso, days } => answer(Some(add_days(arg(&iso)?.as_ref(), arg(&days)?.as_ref())?)),
        Q::Effect { recipes, stocked } => answer(Some(effect(arg(&recipes)?.as_ref(), arg(&stocked)?.as_ref())?)),
        Q::MediaIds { recipe } => answer(Some(media_ids(arg(&recipe)?.as_ref())?)),
    })
}
