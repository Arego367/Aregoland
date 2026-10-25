//! The Kreis tile's unread count (card 11 11.1, Forgejo #98), moved into the
//! core from `chats.ts getGroupUnread` (3642x). The web's function is an
//! adapter over this since.
//!
//! The sum of unread messages over the GROUP rows of the chat list — the
//! counter at the Kreis tile. Since groups live only in the Kreis (1039h) the
//! two counters are strictly apart: here the groups, at the Menschen tile the
//! 1:1 chats. A hidden identity's group is not in the Kreis list, so it does
//! not count either (3301 H5c) — which rows those are is the identities
//! card's rule, handed in as `hiddenAt`.
//!
//! The sum is JavaScript's `reduce` with `+`, coercions included: the chat
//! list is the chat engine's record, and whatever lies in it, the count must
//! be what the web counted (`vectors/circle.json` → `tile`). While the cards
//! module loads, the web shows no count at all (card 0.134.5).

use serde_json::{json, Value};

use crate::doors::keys;
use crate::js::js_num;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The rule a JavaScript `TypeError` of `getGroupUnread` is refused under.
pub const TYPE_ERROR: &str = "kreis-tile-type-error";

#[derive(Debug, Clone)]
pub enum TileQuery {
    /// `getGroupUnread()`; `hidden_at` are the rows (by index) the identities
    /// card's `isHiddenConversation` hides.
    Unread { hidden_at: Vec<usize> },
}

impl TileQuery {
    pub fn parse(v: Value) -> Result<TileQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "tile question")?;
        let q = match q.as_str() {
            "unread" => {
                let list = m.list("hiddenAt")?;
                let hidden_at = list
                    .into_iter()
                    .map(|v| v.as_u64().map(|n| n as usize).ok_or_else(|| "tile unread: `hiddenAt` holds no index".to_string()))
                    .collect::<Result<_, _>>()?;
                TileQuery::Unread { hidden_at }
            }
            other => return Err(format!("tile question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

pub fn query(cx: &Context, q: TileQuery) -> Result<Value, CoreError> {
    match q {
        TileQuery::Unread { hidden_at } => unread(cx, &hidden_at),
    }
}

/// A primitive as JavaScript's `+` sees its operands.
#[derive(Debug, Clone)]
enum Prim {
    Undefined,
    Null,
    Bool(bool),
    Num(f64),
    Str(U16),
}

fn type_error() -> CoreError {
    CoreError::Refused(TYPE_ERROR)
}

/// `Number::toString` with the three values JSON has no form for.
fn num_text(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity" } else { "-Infinity" }.into()
    } else {
        js_num(n)
    }
}

/// `ToPrimitive`: a parsed object has only data members, so its own
/// `toString` (never callable) leaves nothing to convert with — a
/// `TypeError`; otherwise `Object.prototype.toString`. An array is its
/// `join(",")`.
fn prim(v: Option<&Jv>) -> Result<Prim, CoreError> {
    Ok(match v {
        None => Prim::Undefined,
        Some(Jv::Null) => Prim::Null,
        Some(Jv::Bool(b)) => Prim::Bool(*b),
        Some(Jv::Num(n)) => Prim::Num(*n),
        Some(Jv::Str(s)) => Prim::Str(s.clone()),
        Some(Jv::Obj(o)) => {
            if o.contains("toString") {
                return Err(type_error());
            }
            Prim::Str(u16s("[object Object]"))
        }
        Some(Jv::Arr(a)) => {
            let mut out: U16 = Vec::new();
            for (i, e) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                match e {
                    Jv::Null => {}
                    other => out.extend(text(&prim(Some(other))?)),
                }
            }
            Prim::Str(out)
        }
    })
}

fn text(p: &Prim) -> U16 {
    match p {
        Prim::Undefined => u16s("undefined"),
        Prim::Null => u16s("null"),
        Prim::Bool(b) => u16s(if *b { "true" } else { "false" }),
        Prim::Num(n) => u16s(&num_text(*n)),
        Prim::Str(s) => s.clone(),
    }
}

fn number(p: &Prim) -> f64 {
    match p {
        Prim::Undefined => f64::NAN,
        Prim::Null => 0.0,
        Prim::Bool(b) => f64::from(u8::from(*b)),
        Prim::Num(n) => *n,
        // Never reached: a string on either side concatenates.
        Prim::Str(_) => f64::NAN,
    }
}

/// `a + b`.
fn add(a: &Prim, b: Option<&Jv>) -> Result<Prim, CoreError> {
    let b = prim(b)?;
    Ok(match (a, &b) {
        (Prim::Str(_), _) | (_, Prim::Str(_)) => {
            let mut s = text(a);
            s.extend(text(&b));
            Prim::Str(s)
        }
        _ => Prim::Num(number(a) + number(&b)),
    })
}

fn unread(cx: &Context, hidden_at: &[usize]) -> Result<Value, CoreError> {
    // `JSON.parse(readLocal(CHATS_KEY) ?? '[]')`, a throw → `[]`.
    let raw = cx.store.get(&keys::AREGOLAND_CHATS).ok().flatten();
    let rows = match raw {
        None => Jv::Arr(Vec::new()),
        Some(b) => std::str::from_utf8(&b).ok().and_then(Jv::parse).unwrap_or(Jv::Arr(Vec::new())),
    };
    // `.reduce` of anything but an array throws.
    let Jv::Arr(rows) = rows else { return Err(type_error()) };
    let mut sum = Prim::Num(0.0);
    for (i, c) in rows.iter().enumerate() {
        // `c.isGroup` of `null` throws; a primitive or an array has none.
        let is_group = match c {
            Jv::Null => return Err(type_error()),
            Jv::Obj(o) => o.get("isGroup").is_some_and(Jv::truthy),
            _ => false,
        };
        if !is_group || hidden_at.contains(&i) {
            continue;
        }
        sum = add(&sum, c.get("unreadCount"))?;
    }
    Ok(match sum {
        Prim::Num(n) if n.is_finite() => json!({ "sum": crate::jsv::jv::num_value(n) }),
        Prim::Num(n) => json!({ "nonFinite": num_text(n) }),
        Prim::Str(s) => json!({ "sum": lossy(&s) }),
        // Not reached: the sum starts at 0, and `+` gives a number or a string.
        _ => Value::Null,
    })
}
