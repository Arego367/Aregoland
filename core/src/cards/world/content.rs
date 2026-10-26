//! The age ceiling of the world's content (card 7 7.17, 7.19, 7.22), moved
//! into the core from `src/app/lib/world-content-source.ts` (3642t), and the
//! catalogue tables of `world-mock-data.ts`.
//!
//! **Above the level is never loaded (2946f, Aras 2943s).** The mock items
//! lie one module per level on the web (`world-items-fsk<N>.ts`) and the
//! adapter imports only the levels up to the ceiling — so the items are NOT
//! here: this part answers the ceiling, and filters what the adapter loaded.
//! A real feed must keep the same promise: the ceiling goes out with the
//! request.
//!
//! **Display, not a protection promise.** The ceiling and the guardian's
//! world lever are enforced on the device only; the level and the lever come
//! in as inputs (card 0's level, card 2's lever), read by the adapter.

use crate::jsv::jv::{u16s, Jv, U16};

use super::rec::{contains, includes, join, js_string, lower, number};

/// `ARD_ZDF_BROADCASTERS`: id, name, group.
pub const BROADCASTERS: &[(&str, &str, &str)] = &[
    ("das-erste", "Das Erste", "ard"),
    ("br", "BR", "ard"),
    ("ndr", "NDR", "ard"),
    ("wdr", "WDR", "ard"),
    ("mdr", "MDR", "ard"),
    ("hr", "hr", "ard"),
    ("swr", "SWR", "ard"),
    ("rbb", "RBB", "ard"),
    ("sr", "SR", "ard"),
    ("radio-bremen", "Radio Bremen", "ard"),
    ("zdf", "ZDF", "zdf"),
    ("zdfneo", "ZDFneo", "zdf"),
    ("zdfinfo", "ZDFinfo", "zdf"),
    ("kika", "KiKA", "zdf"),
    ("phoenix", "Phoenix", "zdf"),
    ("arte", "Arte", "zdf"),
    ("3sat", "3sat", "zdf"),
];

/// `WORLD_CATEGORIES`, grouped by topic (not alphabetically): current
/// affairs → knowledge → culture → moving pictures → entertainment → life →
/// sport and games → children. The id `news` stays; its German label is
/// „Nachrichten". The label is `world.category.<id>`.
pub const CATEGORIES: &[&str] = &[
    "news", "politics", "economy", "science", "history", "nature", "culture", "music", "audiobook", "podcast", "movies", "series",
    "documentary", "entertainment", "comedy", "life", "food", "health", "travel", "tech", "sport", "games", "children",
];

/// `WORLD_SHOWS`: id, name, broadcaster, the age level of its content. The
/// show search offers only what the world ceiling allows (2946h).
pub const SHOWS: &[(&str, &str, &str, f64)] = &[
    ("tagesschau", "Tagesschau", "das-erste", 12.0),
    ("heute", "heute", "zdf", 12.0),
    ("logo", "logo!", "kika", 6.0),
    ("maus", "Die Sendung mit der Maus", "wdr", 0.0),
    ("markus-lanz", "Markus Lanz", "zdf", 12.0),
    ("maybrit-illner", "Maybrit Illner", "zdf", 12.0),
    ("anne-will", "Anne Will", "das-erste", 12.0),
    ("tatort", "Tatort", "das-erste", 12.0),
    ("terra-x", "Terra X", "zdf", 6.0),
    ("kulturzeit", "Kulturzeit", "3sat", 12.0),
];

fn obj(members: &[(&str, Jv)]) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        o.set(k, v.clone());
    }
    Jv::Obj(o)
}

/// The three tables as the web module exported them (JSON text each).
pub fn tables() -> (String, String, String) {
    let b = Jv::Arr(BROADCASTERS.iter().map(|(id, name, group)| obj(&[("id", Jv::s(id)), ("name", Jv::s(name)), ("group", Jv::s(group))])).collect());
    let c = Jv::Arr(CATEGORIES.iter().map(|id| obj(&[("id", Jv::s(id)), ("labelKey", Jv::s(&format!("world.category.{id}")))])).collect());
    let s = Jv::Arr(
        SHOWS
            .iter()
            .map(|(id, name, bc, fsk)| obj(&[("id", Jv::s(id)), ("name", Jv::s(name)), ("broadcaster", Jv::s(bc)), ("fsk", Jv::Num(*fsk))]))
            .collect(),
    );
    (b.text(), c.text(), s.text())
}

/// `accountWorldFskCap`: the account's level as the world's ceiling —
/// including the guardian's world lever (694). The level is the hard limit;
/// has the guardian „limited" the world for the FSK-0/6 child or switched it
/// „off", the ceiling is clamped to 0 (with „off" the screen guard blocks as
/// well — belt and braces). From 12 up the lever is gone (mode „on").
pub fn account_cap(level: f64, mode: &str) -> f64 {
    if mode == "on" {
        level
    } else {
        0.0
    }
}

/// `effectiveFskCap`: the ceiling of a filter (mandatory child protection).
/// The account's level is the hard limit; an override can only make it
/// STRICTER (lower), never looser: `Math.min(account, override)` — with
/// JavaScript's coercion of the override (`null` is 0, `"6"` is 6, NaN
/// stays NaN). Without an override the account's.
pub fn filter_cap(account: f64, over: Option<&Jv>) -> f64 {
    match over {
        None => account,
        Some(v) => {
            let o = number(Some(v));
            if account.is_nan() || o.is_nan() {
                f64::NAN
            } else {
                account.min(o)
            }
        }
    }
}

/// `x <= cap` the way JavaScript compares a member with a number.
fn at_most(v: Option<&Jv>, cap: f64) -> bool {
    let n = number(v);
    !n.is_nan() && !cap.is_nan() && n <= cap
}

/// `listShows(query)`: the indices of the shows up to the ceiling, those
/// whose name holds the query (both lower-cased) when there is one.
pub fn shows(cap: f64, query: Option<&[u16]>) -> Vec<usize> {
    let allowed = SHOWS.iter().enumerate().filter(|(_, s)| !cap.is_nan() && s.3 <= cap).map(|(i, _)| i);
    match query.filter(|q| !q.is_empty()) {
        None => allowed.collect(),
        Some(q) => {
            let q = lower(q);
            allowed.filter(|&i| contains(&lower(&u16s(SHOWS[i].1)), &q)).collect()
        }
    }
}

/// `visibleShowIds`: the indices of the chosen shows the device may see
/// now — only ids the show search offers up to the ceiling. A show above it
/// stays stored in the filter but is neither shown nor counted (2946h); ONE
/// rule for overview and editor (2946k).
pub fn visible_shows(cap: f64, chosen: &[Jv]) -> Vec<usize> {
    let allowed: Vec<Jv> = shows(cap, None).into_iter().map(|i| Jv::s(SHOWS[i].0)).collect();
    chosen.iter().enumerate().filter(|(_, id)| allowed.iter().any(|a| a.strict_eq(id))).map(|(i, _)| i).collect()
}

/// What of a filter the feed reads.
pub struct FeedFilter {
    pub broadcasters: Vec<Jv>,
    pub categories: Vec<Jv>,
    pub shows: Vec<Jv>,
    pub content_types: Vec<Jv>,
    pub hide_keywords: Vec<U16>,
}

/// The filtering of `fetchFeed` over the items the adapter loaded up to
/// `cap`: broadcaster, category, show, content type, hidden keywords (case
/// does not matter, in title, description and keywords), and the ceiling on
/// every item once more — in case an item stands in the wrong level file or
/// a higher piece from an earlier, looser ceiling is still in memory. The
/// indices of the items kept, in order.
pub fn feed(cap: f64, f: &FeedFilter, items: &[Jv]) -> Vec<usize> {
    let lowered: Vec<U16> = f.hide_keywords.iter().map(|k| lower(k)).collect();
    let space = u16s(" ");
    items
        .iter()
        .enumerate()
        .filter(|(_, i)| f.broadcasters.is_empty() || includes(&f.broadcasters, i.get("broadcaster")))
        .filter(|(_, i)| f.categories.is_empty() || includes(&f.categories, i.get("category")))
        .filter(|(_, i)| f.shows.is_empty() || (i.get("showId").is_some_and(Jv::truthy) && includes(&f.shows, i.get("showId"))))
        .filter(|(_, i)| f.content_types.is_empty() || includes(&f.content_types, i.get("contentType")))
        .filter(|(_, i)| {
            if lowered.is_empty() {
                return true;
            }
            // `${i.title} ${i.description ?? ""} ${i.keywords.join(" ")}`.toLowerCase()
            let mut hay = js_string(i.get("title"));
            hay.extend_from_slice(&space);
            match i.get("description") {
                None | Some(Jv::Null) => {}
                d => hay.extend(js_string(d)),
            }
            hay.extend_from_slice(&space);
            if let Some(Jv::Arr(k)) = i.get("keywords") {
                hay.extend(join(k, &space));
            }
            let hay = lower(&hay);
            !lowered.iter().any(|kw| contains(&hay, kw))
        })
        .filter(|(_, i)| at_most(i.get("fsk"), cap))
        .map(|(n, _)| n)
        .collect()
}

/// `fetchItem`'s hard child-protection barrier in the adapter itself: the
/// first loaded item with the id, and only when it lies at or below the
/// ceiling — an item above it is `None`, whoever knows its id.
pub fn item(cap: f64, items: &[Jv], id: &Jv) -> Option<usize> {
    let i = items.iter().position(|x| x.get("id").is_some_and(|v| v.strict_eq(id)))?;
    let fsk = number(items[i].get("fsk"));
    // `item.fsk > cap` → null; NaN compares false, so it stays.
    if fsk > cap {
        None
    } else {
        Some(i)
    }
}

/// `itemsUpToCap` (the recap of `WorldContentView`): when the ceiling sinks
/// (a level change, the guardian's world lever 694), the higher items must
/// not just lie hidden in the view's state (2946h, Aras 2943s) — they are
/// thrown out at once and the view loads anew. The indices kept, in order.
pub fn up_to(cap: f64, items: &[Jv]) -> Vec<usize> {
    items.iter().enumerate().filter(|(_, i)| at_most(i.get("fsk"), cap)).map(|(n, _)| n).collect()
}

/// `Date.parse(String(v))` with the ISO forms (`rec::date_parse`); NaN
/// otherwise. JavaScript's own fallback forms (`"2026-05-25 20:00"`, a bare
/// year as a number) are not read — the catalogue writes ISO.
fn date_of(v: Option<&Jv>) -> f64 {
    super::rec::date_parse(&js_string(v)).unwrap_or(f64::NAN)
}

/// `worldViewItems` — what the content view shows of the loaded items, in
/// its order. The hard child-protection barrier first: the account's level
/// is the ceiling for ALL items — also for lists filled by hand (an item
/// added before a level was lowered); independent of the filter and adapter
/// logic, the guardian's world lever included (`cap` is the world ceiling).
/// Then „hide seen" (truthy), a list's content types (a filter's are the
/// feed's), and the sort: newest/oldest by `Date.parse(publishedAt)`,
/// shortest/longest by `durationSec`, with JavaScript's `-`; a comparison
/// that comes out NaN counts as equal, and the order of equal items is V8's
/// TimSort's (`Array.prototype.sort`), not just any stable sort's.
pub fn view(cap: f64, entity: &Jv, seen: &[U16], items: &[Jv]) -> Result<Vec<usize>, crate::viewmodel::CoreError> {
    let mut kept: Vec<usize> = up_to(cap, items);
    if entity.get("hideSeen").is_some_and(Jv::truthy) {
        kept.retain(|&n| !matches!(items[n].get("id"), Some(Jv::Str(id)) if seen.contains(id)));
    }
    if entity.get("kind").is_some_and(|k| k.is_str("list")) {
        match entity.get("contentTypes") {
            Some(Jv::Arr(types)) if !types.is_empty() => kept.retain(|&n| includes(types, items[n].get("contentType"))),
            Some(Jv::Str(s)) if !s.is_empty() => kept.retain(|&n| contains(s, &js_string(items[n].get("contentType")))),
            None | Some(Jv::Null) => return Err(crate::jsv::jv::type_error("Cannot read properties of undefined (reading 'length')")),
            _ => {}
        }
    }
    // (by publishedAt as a date — else durationSec as a number, descending?)
    let key = match entity.get("sort") {
        Some(s) if s.is_str("newest") => Some((true, true)),
        Some(s) if s.is_str("oldest") => Some((true, false)),
        Some(s) if s.is_str("shortest") => Some((false, false)),
        Some(s) if s.is_str("longest") => Some((false, true)),
        _ => None,
    };
    let Some((by_date, desc)) = key else { return Ok(kept) };
    let mut order: Vec<Jv> = kept.iter().map(|&n| Jv::Num(n as f64)).collect();
    let val = |j: &Jv| match j {
        Jv::Num(n) if by_date => date_of(items[*n as usize].get("publishedAt")),
        Jv::Num(n) => number(items[*n as usize].get("durationSec")),
        _ => f64::NAN,
    };
    // `cmp(a, b) < 0` — NaN is not below 0.
    crate::cards::cooking::jsx::v8_sort(&mut order, &mut |a, b| {
        let d = if desc { val(b) - val(a) } else { val(a) - val(b) };
        d < 0.0
    });
    Ok(order.iter().map(|j| match j {
        Jv::Num(n) => *n as usize,
        _ => unreachable!("indices only"),
    }).collect())
}
