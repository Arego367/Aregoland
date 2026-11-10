//! The credit schedule's own questions (11.14 pocket money; cover 4456, piece
//! 4456h): the JSON face over [`super::credit`], which the budget used inside
//! the core since 4004a and pocket money now asks directly — the credit dates
//! of a rule, the due dates of a schedule, the credits a schedule carries,
//! closing a schedule at a change, where its history begins, the first start
//! after it, lifting stored credits into `carried`, the union of two
//! `carried` lists, the merge of a received schedule and the shape a received
//! history must have.
//!
//! Every value crosses as JSON text (the web's member order is kept); the
//! answers the rules need of the web — `Date.parse` of a day the core does
//! not read, `localeCompare` — come through [`Ask`] (`{need}`). The credits
//! a schedule carries name the ones whose id the caller draws (`idFor(date)`)
//! with [`ID_FOR`]; the web puts its own id there.

use serde_json::{json, Value};

use super::ask::{Ask, Halt};
use super::credit;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The id the caller's `idFor(date)` gives — filled in by the web.
pub const ID_FOR: &str = "\u{0}idFor";

#[derive(Debug, Clone)]
pub struct CreditQuery {
    q: String,
    args: Vec<(String, Option<String>)>,
    answers: Option<Value>,
}

impl CreditQuery {
    pub fn parse(v: Value) -> Result<CreditQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "credit question")?;
        let names: &[&str] = match q.as_str() {
            "datesBetween" => &["rule", "from", "until"],
            "dueDates" => &["config", "today"],
            "scheduled" => &["schedule", "today"],
            "close" => &["prev", "today", "legacy"],
            "historyRoot" => &["schedule"],
            "startAfter" => &["history", "today"],
            "legacyCarried" => &["stored", "root"],
            "mergeCarried" => &["a", "b"],
            "mergeIncoming" => &["local", "remote", "now"],
            "validHistory" => &["c", "prefix"],
            "calendarDate" => &["v"],
            "creditId" => &["child", "date"],
            other => return Err(format!("credit question: unknown variant `{other}`")),
        };
        // Each argument as the JSON text of its value; a missing one is `undefined`.
        let mut args = Vec::new();
        for n in names {
            args.push((n.to_string(), m.opt_string(n)?));
        }
        let answers = m.opt_value("answers")?;
        m.done()?;
        Ok(CreditQuery { q, args, answers })
    }
}

fn parse(t: &str) -> Result<Jv, CoreError> {
    Jv::parse(t).ok_or_else(|| CoreError::Format("credit: an argument is no JSON".into()))
}

fn text(v: Vec<Jv>) -> Value {
    json!(Jv::Arr(v).text())
}

fn strs(v: Vec<Vec<u16>>) -> Value {
    text(v.into_iter().map(Jv::Str).collect())
}

pub fn query(_cx: &Context, q: CreditQuery) -> Result<Value, CoreError> {
    let mut ask = Ask::new(q.answers.clone()).map_err(CoreError::Format)?;
    let mut vals = std::collections::HashMap::new();
    for (k, t) in &q.args {
        if let Some(t) = t {
            vals.insert(k.clone(), parse(t)?);
        }
    }
    let a = |k: &str| vals.get(k);
    let need = |k: &str| a(k).cloned().unwrap_or(Jv::Null);
    let run: Result<Value, CoreError> = (|| {
        Ok(match q.q.as_str() {
            "datesBetween" => strs(credit::dates_between(&mut ask, &need("rule"), a("from"), a("until"))?),
            "dueDates" => strs(credit::due_dates(&mut ask, &need("config"), a("today"))?),
            "scheduled" => {
                let id_for = |_d: &[u16]| Jv::s(ID_FOR);
                text(credit::scheduled(&mut ask, &need("schedule"), &id_for, &need("today"))?)
            }
            "close" => {
                let legacy = credit::iterate_or_empty(a("legacy"))?;
                let (history, carried) = credit::close(&mut ask, &need("prev"), &need("today"), legacy)?;
                json!({ "history": Jv::Arr(history).text(), "carried": Jv::Arr(carried).text() })
            }
            "historyRoot" => credit::history_root(&need("schedule"))?.map_or(Value::Null, |r| json!(r.text())),
            "startAfter" => json!(credit::start_after_history(&credit::iterate_or_empty(a("history"))?, &need("today")).text()),
            "legacyCarried" => text(credit::legacy_carried(&mut ask, &credit::iterate_or_empty(a("stored"))?, a("root"))?),
            "mergeCarried" => {
                // `[...a, ...b]`: each must be iterable, as the spread needs.
                let mut items = credit::iterate(a("a"))?;
                items.extend(credit::iterate(a("b"))?);
                text(credit::merge_carried(&mut ask, items)?)
            }
            "mergeIncoming" => {
                let now = match a("now") {
                    Some(Jv::Num(n)) => *n,
                    _ => f64::NAN,
                };
                credit::merge_incoming(&mut ask, a("local").filter(|l| !matches!(l, Jv::Null)), &need("remote"), now)?.map_or(Value::Null, |r| json!(r.text()))
            }
            "validHistory" => {
                let prefix = a("prefix").and_then(Jv::as_str).map(crate::jsv::jv::lossy).unwrap_or_default();
                json!(credit::valid_history(&need("c"), &prefix))
            }
            "calendarDate" => json!(credit::is_calendar_date(a("v"))),
            // `creditIdFor(childId, date)`: `pm-${childId}-${date}`.
            "creditId" => {
                let t = |k: &str| a(k).map_or("undefined".to_string(), |v| crate::js::js_string(&v.to_value()));
                json!(format!("pm-{}-{}", t("child"), t("date")))
            }
            other => return Err(CoreError::Format(format!("credit question `{other}`"))),
        })
    })();
    // A rule that failed on a stand-in answer is asked again with the answer.
    ask.finish(run.map_err(Halt::Err))
}
