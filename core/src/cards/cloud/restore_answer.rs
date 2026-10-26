//! What the restore button says after a run (3835ap; TS
//! `src/app/lib/cloud-restore-answer.ts`, 1754; card 10 10.44).
//!
//! A run is `failed` (nothing came back and something broke — unless the run
//! knows a cause the user can act on), `complete`, or `partial`: one line per
//! area that did not come back complete, in tile order with `unknown` last,
//! and what the user can do about it.
//!
//! Two limits this rule keeps:
//! * the criterion is the run's `shortfall`, filled by the engine where it
//!   happens — no reason or error text decides anything;
//! * no name from the cloud reaches the screen: a category is whatever stood
//!   before the first dot of an object's name, chosen by whoever laid it
//!   there. It maps to one of our own areas, anything else is `unknown`.

use crate::jsv::jv::Jv;

use super::backup_rules::{tile_of, TILES};

/// The causes the engine names, their hints, and the hints' order.
const HINTS: [(&str, &str); 5] = [
    ("unknown_category", "unknown"),
    ("unsealed", "olderApp"),
    ("storage_full", "storageFull"),
    ("not_usable", "notUsable"),
    ("older_than_before", "olderThanBefore"),
];

fn area_of(category: &str) -> &'static str {
    // The account anchor package belongs to „Mein Konto"; it is in no tile.
    if category == "account" {
        return "account";
    }
    tile_of(category).map(|t| t.id).unwrap_or("unknown")
}

/// Packages carry the bare category, elements `<category>/<item>`.
fn category_part(name: &str) -> &str {
    name.split_once('/').map(|(c, _)| c).unwrap_or(name)
}

fn text(v: Option<&Jv>) -> String {
    v.and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default()
}

fn list(v: Option<&Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

fn num(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) => *n,
        _ => 0.0,
    }
}

/// `cloudRestoreAnswer`.
pub fn answer(run: &Jv) -> Jv {
    let shortfall = list(run.get("shortfall"));
    let failed = list(run.get("failed"));
    let came_back = list(run.get("restored")).len() as f64 + num(run.get("binary").and_then(|b| b.get("restored")));
    let reload = came_back > 0.0;
    let causes = |s: &Jv| list(s.get("causes")).iter().map(|c| text(Some(c))).collect::<Vec<_>>();
    let specific = shortfall.iter().any(|s| causes(s).iter().any(|c| c != "not_usable"));
    let ran = run.get("ran").is_some_and(Jv::truthy);
    if !ran || (came_back == 0.0 && !failed.is_empty() && !specific) {
        return shape("failed", Vec::new(), Vec::new(), false);
    }

    // „nothing" sticks: an area once without anything stays so.
    let mut got: Vec<(&'static str, Jv)> = Vec::new();
    let mut note = |area: &'static str, what: Jv| match got.iter_mut().find(|(a, _)| *a == area) {
        Some((_, w)) if w.is_str("nothing") => {}
        Some((_, w)) => *w = what,
        None => got.push((area, what)),
    };
    let mut hints: Vec<&str> = Vec::new();
    for s in shortfall {
        let category = text(s.get("category"));
        note(area_of(category_part(&category)), s.get("got").cloned().unwrap_or(Jv::Null));
        for c in causes(s) {
            if let Some((_, h)) = HINTS.iter().find(|(cause, _)| *cause == c) {
                hints.push(h);
            }
        }
    }
    // What is left over in `failed` (named by no shortfall) still did not come back.
    let named: Vec<String> = shortfall.iter().map(|s| text(s.get("category"))).collect();
    for f in failed {
        let category = text(f.get("category"));
        if named.contains(&category) {
            continue;
        }
        note(area_of(category_part(&category)), Jv::s("nothing"));
        hints.push("notUsable");
    }

    if got.is_empty() {
        return shape("complete", Vec::new(), Vec::new(), reload);
    }
    let lines = TILES.iter().map(|t| t.id).chain(["unknown"]).filter_map(|area| {
        got.iter().find(|(a, _)| *a == area).map(|(a, w)| {
            let mut l = Jv::obj();
            l.set("area", Jv::s(a));
            l.set("got", w.clone());
            Jv::Obj(l)
        })
    });
    let ordered = HINTS.iter().map(|(_, h)| *h).filter(|h| hints.contains(h)).map(Jv::s).collect();
    shape("partial", lines.collect(), ordered, reload)
}

fn shape(kind: &str, lines: Vec<Jv>, hints: Vec<Jv>, reload: bool) -> Jv {
    let mut o = Jv::obj();
    o.set("kind", Jv::s(kind));
    o.set("lines", Jv::Arr(lines));
    o.set("hints", Jv::Arr(hints));
    o.set("reload", Jv::Bool(reload));
    Jv::Obj(o)
}
