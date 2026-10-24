//! The price view in Geld (3527, card 9.9). EXAMPLE ONLY: nothing is bought,
//! nothing is charged, nothing leaves the device and nothing is stored — the
//! „Kaufen" button opens the development window (9.7). The prices are
//! constants here; the per-month line, the discount badge and the best plan
//! are derived from them, so a changed price can never show a stale saving.
//!
//! Numbers cross the border as JavaScript writes them (`String(n)`, with `-0`
//! as "-0"), so `NaN`, the infinities and `-0` — what JavaScript's arithmetic
//! gives for a plan of zero months — come back as the web code gave them.

use serde::Serialize;
use serde_json::Value;

use crate::jsv::wire::Members;
use crate::js::js_num;
use crate::viewmodel::CoreError;

/// One plan: the price for the whole period, in euro cents, paid once in advance.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct PricePlan {
    pub id: &'static str,
    pub months: i64,
    pub cents: i64,
}

pub const PRICE_PLANS: [PricePlan; 3] = [
    PricePlan { id: "1", months: 1, cents: 100 },
    PricePlan { id: "6", months: 6, cents: 450 },
    PricePlan { id: "12", months: 12, cents: 800 },
];

/// The plan chosen when the card opens (Aras: the longest, cheapest one).
pub const DEFAULT_PRICE_PLAN: &str = "12";

/// The base every saving is measured against: paying the one-month price
/// every month.
const BASE: PricePlan = PRICE_PLANS[0];

/// The plan marked „Bestpreis" — the lowest price per month (the first of
/// equals, as `reduce` with `<` keeps it).
pub fn best_price_plan() -> &'static str {
    let per = |p: &PricePlan| p.cents as f64 / p.months as f64;
    PRICE_PLANS.iter().skip(1).fold(&PRICE_PLANS[0], |best, p| if per(p) < per(best) { p } else { best }).id
}

#[derive(Debug, Clone, Serialize)]
pub struct PricesRead {
    pub plans: Vec<PricePlan>,
    pub default: &'static str,
    pub best: &'static str,
}

pub(super) fn read() -> PricesRead {
    PricesRead { plans: PRICE_PLANS.to_vec(), default: DEFAULT_PRICE_PLAN, best: best_price_plan() }
}

/// `{"q": …}` of the `prices` part; numbers as `String(n)` text.
#[derive(Debug, Clone)]
pub enum PricesQuery {
    /// `formatEuro(cents)` → the text.
    FormatEuro { cents: f64 },
    /// `centsPerMonth(plan)` with `Number(plan.months)`, `Number(plan.cents)`.
    PerMonth { months: f64, cents: f64 },
    /// `discountPercent(plan)`, the same members.
    Discount { months: f64, cents: f64 },
}

fn number(m: &mut Members, k: &str) -> Result<f64, String> {
    num_from_text(&m.string(k)?).ok_or_else(|| format!("prices query: `{k}` is no number text"))
}

impl PricesQuery {
    pub(super) fn read(q: &str, mut m: Members) -> Result<PricesQuery, String> {
        let out = match q {
            "formatEuro" => PricesQuery::FormatEuro { cents: number(&mut m, "cents")? },
            "perMonth" => PricesQuery::PerMonth { months: number(&mut m, "months")?, cents: number(&mut m, "cents")? },
            "discount" => PricesQuery::Discount { months: number(&mut m, "months")?, cents: number(&mut m, "cents")? },
            other => return Err(format!("prices query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

pub(super) fn query(q: PricesQuery) -> Result<Value, CoreError> {
    Ok(Value::String(match q {
        PricesQuery::FormatEuro { cents } => format_euro(cents),
        PricesQuery::PerMonth { months, cents } => num_text(cents_per_month(months, cents)),
        PricesQuery::Discount { months, cents } => num_text(discount_percent(months, cents)),
    }))
}

/// A number from `String(n)` (and "-0").
pub fn num_from_text(t: &str) -> Option<f64> {
    match t {
        "NaN" => Some(f64::NAN),
        "Infinity" => Some(f64::INFINITY),
        "-Infinity" => Some(f64::NEG_INFINITY),
        _ if t.bytes().any(|b| b.is_ascii_alphabetic() && !matches!(b, b'e' | b'E')) => None,
        _ => t.parse().ok(),
    }
}

/// `String(n)`, with `-0` as "-0".
pub fn num_text(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity" } else { "-Infinity" }.into()
    } else if n == 0.0 && n.is_sign_negative() {
        "-0".into()
    } else {
        js_num(n)
    }
}

/// JavaScript's `Math.round`: the nearest integer, halves towards +∞, and
/// `-0` for what rounds to zero from below.
pub fn js_round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 {
        -0.0
    } else {
        r
    }
}

/// `centsPerMonth`: the price per month, rounded to the cent.
pub fn cents_per_month(months: f64, cents: f64) -> f64 {
    js_round(cents / months)
}

/// `discountPercent`: whole percent saved against paying the one-month price
/// every month; 0 for the base. The `1e-9` keeps a saving that is exactly a
/// whole percent from falling to the one below in floating point.
pub fn discount_percent(months: f64, cents: f64) -> f64 {
    let full = (BASE.cents as f64 / BASE.months as f64) * months;
    (((full - cents) / full) * 100.0 + 1e-9).floor()
}

/// `formatEuro`: „1,00 €" — euro amounts are always written in euro (P15).
/// What `Intl.NumberFormat("de-DE", {style: "currency", currency: "EUR"})`
/// writes for `cents / 100`: the shortest decimal digits of the double,
/// rounded half away from zero to two places, `.` between thousands, `,`
/// before the cents, a no-break space before `€`, `-` before what is negative
/// (`-0` and what rounds to zero from below too).
pub fn format_euro(cents: f64) -> String {
    let v = cents / 100.0;
    let sign = if !v.is_nan() && v.is_sign_negative() { "-" } else { "" };
    if v.is_nan() {
        return "NaN\u{a0}€".into();
    }
    if v.is_infinite() {
        return format!("{sign}∞\u{a0}€");
    }
    // The shortest digits that read back as this double, and where the point is.
    let sci = format!("{:e}", v.abs());
    let (mant, exp) = sci.split_once('e').expect("{:e} has an exponent");
    let digits: Vec<u8> = mant.bytes().filter(|b| *b != b'.').collect();
    let point = exp.parse::<i64>().expect("exponent") + 1;
    // Whole cents (as digits) and the next digit, which decides the rounding.
    let digit_at = |i: i64| -> u8 { if i >= 0 && (i as usize) < digits.len() { digits[i as usize] } else { b'0' } };
    let mut whole: Vec<u8> = (0..(point + 2).max(0)).map(digit_at).collect();
    if whole.is_empty() {
        whole.push(b'0');
    }
    if digit_at(point + 2) >= b'5' {
        let mut i = whole.len();
        loop {
            if i == 0 {
                whole.insert(0, b'1');
                break;
            }
            i -= 1;
            if whole[i] == b'9' {
                whole[i] = b'0';
            } else {
                whole[i] += 1;
                break;
            }
        }
    }
    while whole.len() < 3 {
        whole.insert(0, b'0');
    }
    let (int, frac) = whole.split_at(whole.len() - 2);
    let int: Vec<u8> = {
        let start = int.iter().position(|&d| d != b'0').unwrap_or(int.len() - 1);
        int[start..].to_vec()
    };
    let mut grouped = String::new();
    for (i, d) in int.iter().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(*d as char);
    }
    format!("{sign}{grouped},{}\u{a0}€", std::str::from_utf8(frac).expect("digits"))
}
