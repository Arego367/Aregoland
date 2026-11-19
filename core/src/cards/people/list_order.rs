//! The Menschen list's order and small rows (card 4; tabs 1021, 2943 K LOW 9,
//! 2758, 4938n, 539a; cover 4458 piece ac), moved into the core from
//! `src/app/lib/menschen-tabs.ts` and `src/app/lib/menschen.ts`:
//!
//! * **The tab orders** — „activity": missed calls or unread first, then the
//!   newest activity, then the name; „calls": never called last (by name),
//!   else the newest call first; „az"/„za": by name. The name's place comes
//!   from the platform's collation (`localeCompare`), handed in as a rank per
//!   row; equal rows keep their order (a stable sort, as JavaScript's).
//! * **A new own tab** — no default, an empty filter, ordered by activity; its
//!   id from the clock and a random draw the web makes.
//! * **A child's contact-scan Bitte as a row** (2758) — sorted by the moment
//!   it asked.
//! * **The row name** (4938n) — the list's name, unless it reads „Unbekannt":
//!   then the peer label (which knows a shared group's members).
//! * **The 539a guard** — a message preview that looks like an internal
//!   control packet (the receive path's list, handed in) is emptied; the row
//!   stays.

use serde_json::{json, Value};

use super::js;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum Query {
    /// `sortByMode(entries, mode)`: per row `[missedCallCount, unreadCount, lastActivity.timestamp, lastCallAt, rank]`; the order as positions.
    Sort { mode: String, rows: Vec<Vec<Value>> },
    /// `newUserTab(label)` — `now` and the random draw handed in.
    NewTab { label: String, now: f64, rand: String },
    /// `guardianBitteEntry(b)` — the peer label handed in.
    Bitte { device_id: String, name: String, asked_at: Value },
    /// `menschenRowName(id)`.
    RowName { named: String, unknown: String, peer: String },
    /// The 539a guard: each row's `lastActivity.type` and whether its preview looks like a control packet.
    Guard { types: Vec<Value>, control: Vec<Value> },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "sort" => Query::Sort {
            mode: m.string("mode")?,
            rows: m.list("rows")?.into_iter().map(|r| r.as_array().cloned().ok_or_else(|| "`rows` holds no list".to_string())).collect::<Result<_, _>>()?,
        },
        "newTab" => Query::NewTab { label: m.string("label")?, now: m.number("now")?, rand: m.string("rand")? },
        "bitte" => Query::Bitte { device_id: m.string("deviceId")?, name: m.string("name")?, asked_at: m.value("askedAt").unwrap_or(Value::Null) },
        "rowName" => Query::RowName { named: m.string("named")?, unknown: m.string("unknown")?, peer: m.string("peer")? },
        "guard" => Query::Guard { types: m.list("types")?, control: m.list("control")? },
        other => return Err(format!("people query: unknown variant `listOrder.{other}`")),
    })
}

/// `x > 0` for what a row holds (a number; anything else is not above zero here).
fn above_zero(v: Option<&Value>) -> bool {
    v.and_then(Value::as_f64).is_some_and(|n| n > 0.0)
}

/// `v ?? 0`, as a number (NaN for what JavaScript's subtraction would not read).
fn or_zero(v: Option<&Value>) -> f64 {
    match v {
        None | Some(Value::Null) => 0.0,
        Some(x) => x.as_f64().unwrap_or(f64::NAN),
    }
}

/// A comparator's answer as JavaScript's sort reads it (NaN is equal).
fn sign(d: f64) -> std::cmp::Ordering {
    if d < 0.0 {
        std::cmp::Ordering::Less
    } else if d > 0.0 {
        std::cmp::Ordering::Greater
    } else {
        std::cmp::Ordering::Equal
    }
}

/// One row's keys as numbers: priority (missed or unread), newest activity, last call (NaN = unreadable), never called, rank.
struct Keys {
    prio: bool,
    ts: f64,
    call: f64,
    never: bool,
    rank: f64,
}

fn keys(r: &[Value]) -> Keys {
    Keys {
        prio: above_zero(r.first()) || above_zero(r.get(1)),
        ts: or_zero(r.get(2)),
        call: or_zero(r.get(3)),
        // `lastCallAt === 0`: only the number zero means never called.
        never: r.get(3).and_then(Value::as_f64) == Some(0.0),
        rank: or_zero(r.get(4)),
    }
}

/// One comparator for all modes (one stable sort in the module): 0 activity, 1 calls, 2 az, 3 za.
fn compare(mode: u8, a: &Keys, b: &Keys) -> std::cmp::Ordering {
    use std::cmp::Ordering::{Greater, Less};
    match mode {
        0 if a.prio != b.prio => {
            if a.prio { Less } else { Greater }
        }
        0 if a.ts != b.ts => sign(b.ts - a.ts),
        0 => sign(a.rank - b.rank),
        1 => match (a.never, b.never) {
            (true, true) => sign(a.rank - b.rank),
            (true, false) => Greater,
            (false, true) => Less,
            _ => sign(b.call - a.call),
        },
        2 => sign(a.rank - b.rank),
        _ => sign(b.rank - a.rank),
    }
}

/// The tab order as positions, `None` for a mode JavaScript's switch does not know.
pub fn sort(mode: &str, rows: &[Vec<Value>]) -> Option<Vec<usize>> {
    let m = match mode {
        "activity" => 0,
        "calls" => 1,
        "az" => 2,
        "za" => 3,
        _ => return None,
    };
    let ks: Vec<Keys> = rows.iter().map(|r| keys(r)).collect();
    let mut idx: Vec<usize> = (0..rows.len()).collect();
    idx.sort_by(|&a, &b| compare(m, &ks[a], &ks[b]));
    Some(idx)
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Sort { mode, rows } => match sort(&mode, &rows) {
            Some(order) => json!(order),
            None => Value::Null,
        },
        Query::NewTab { label, now, rand } => {
            let mut filter = crate::js::JsObject::new();
            for k in ["kinds", "categories", "roomIds"] {
                filter.set(k, Jv::Arr(Vec::new()));
            }
            let mut o = crate::js::JsObject::new();
            o.set("id", Jv::s(&format!("user-{}-{rand}", crate::transport::sync::json::js_num(now))));
            o.set("label", Jv::s(&label));
            o.set("isDefault", Jv::Bool(false));
            o.set("filter", Jv::Obj(filter));
            o.set("sortMode", Jv::s("activity"));
            json!(Jv::Obj(o).text())
        }
        Query::Bitte { device_id, name, asked_at } => {
            let mut act = crate::js::JsObject::new();
            act.set("type", Jv::s("message"));
            if !asked_at.is_null() {
                act.set("timestamp", js::parse(&asked_at.to_string())?);
            }
            let mut o = crate::js::JsObject::new();
            o.set("id", Jv::s(&device_id));
            o.set("kind", Jv::s("person"));
            o.set("avatar", Jv::s(""));
            o.set("name", Jv::s(&name));
            for k in ["unreadCount", "missedCallCount", "lastCallAt"] {
                o.set(k, Jv::Num(0.0));
            }
            o.set("lastActivity", Jv::Obj(act));
            o.set("guardianBitte", Jv::Bool(true));
            json!(Jv::Obj(o).text())
        }
        Query::RowName { named, unknown, peer } => json!(if named == unknown { peer } else { named }),
        Query::Guard { types, control } => {
            let out: Vec<usize> = types.iter().enumerate().filter(|(i, t)| t.as_str() == Some("message") && control.get(*i) == Some(&Value::Bool(true))).map(|(i, _)| i).collect();
            json!(out)
        }
    })
}
