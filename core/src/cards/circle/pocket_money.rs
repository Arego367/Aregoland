//! Pocket money (card 11 11.14), moved into the core from
//! `src/app/lib/pocket-money.ts` piece by piece (cover 4456): 4456r the
//! configs — the configs per child `aregoland_pocket_money_config` read from
//! every shape, a child's config (its own id, else the newest over the
//! child's ids), the shape a config must have, lifting stored credits into
//! `carried` records of the ledger `aregoland_pocket_money_ledger` (`pmk-`
//! ids, insert-only), setting a config (the old schedule closed at the change,
//! the new one starting after its history), a received config (the shape, a
//! stamp not from the future, its carried credits lifted, the merge over the
//! stamp with `carried` united) and pocket money that belongs to no known
//! child.
//!
//! **Cards module** (card 0.134.5), beside the credit schedule (`credit`) it
//! is computed with: the Kreis screens and the receivers wait for it.
//!
//! An operation is computed in memory first; while an answer of the web is
//! missing (`Date.parse` of a stamp the core does not read, `localeCompare`)
//! it answers `{need}` and writes nothing. A write counts as held when the
//! store took it or keeps it on its shelf (`placeLocal` !== "nowhere").
//!
//! What stays on the web: the child's ids (card 2, handed in), today and the
//! time a config is stamped with, mirroring to the own devices (the pots),
//! the event.

use serde_json::{json, Value};

use super::ask::{Ask, Run};
use super::credit;
use super::stamp;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::{Context, CoreError};

const MAX_CENTS: f64 = 100_000.0;

#[derive(Debug, Clone)]
pub enum PocketQuery {
    /// TS `loadPocketMoneyConfigs()` (and the config pot's state), as JSON text.
    Configs,
    /// TS `getPocketMoneyConfig(childId)` with the child's ids: JSON text or null.
    Config { child: String, aliases: Vec<String>, answers: Option<Value> },
    /// TS `hasUnassignedPocketMoney` with the ids of every known child.
    Unassigned { known: Vec<String> },
}

#[derive(Debug, Clone)]
pub enum PocketAction {
    /// TS `setPocketMoneyConfig(args)`: `{config, fresh}` (the new `carried` records, for the pot).
    Set { args: String, aliases: Vec<String>, today: String, at: String, answers: Option<Value> },
    /// TS `liftPocketMoneyCarried(childId)`: `{config, fresh}`.
    Lift { child: String, aliases: Vec<String>, answers: Option<Value> },
    /// TS `applyIncomingPocketMoneyConfig(raw)`: `{taken, fresh, written}`.
    Incoming { raw: String, now: f64, answers: Option<Value> },
}

impl PocketQuery {
    pub fn parse(v: Value) -> Result<PocketQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "pocket money question")?;
        let out = match q.as_str() {
            // The web's asking loop sends `answers` with every question.
            "configs" => {
                m.opt_value("answers")?;
                PocketQuery::Configs
            }
            "config" => PocketQuery::Config { child: m.string("child")?, aliases: m.strings("aliases")?, answers: m.opt_value("answers")? },
            "unassigned" => {
                m.opt_value("answers")?;
                PocketQuery::Unassigned { known: m.strings("known")? }
            }
            other => return Err(format!("pocket money question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl PocketAction {
    pub fn parse(v: Value) -> Result<PocketAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "pocket money action")?;
        let out = match op.as_str() {
            "set" => PocketAction::Set { args: m.string("args")?, aliases: m.strings("aliases")?, today: m.string("today")?, at: m.string("at")?, answers: m.opt_value("answers")? },
            "lift" => PocketAction::Lift { child: m.string("child")?, aliases: m.strings("aliases")?, answers: m.opt_value("answers")? },
            "incoming" => PocketAction::Incoming { raw: m.string("raw")?, now: m.number("now")?, answers: m.opt_value("answers")? },
            other => return Err(format!("pocket money action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn raw(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// TS `readConfigs`: an object, else `{}`.
fn configs(cx: &Context) -> JsObject<Jv> {
    match raw(cx, &keys::AREGOLAND_POCKET_MONEY_CONFIG).map_or(Some(Jv::Obj(Jv::obj())), |t| Jv::parse(&t)) {
        Some(Jv::Obj(o)) => o,
        _ => Jv::obj(),
    }
}

/// `readLocalList`: a list, else `[]`.
fn list(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    match raw(cx, key).filter(|t| !t.is_empty()).and_then(|t| Jv::parse(&t)) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `placeLocal(key, text) !== "nowhere"`: stored, or kept on the store's shelf.
fn held_put(cx: &Context, key: &LocalKey, text: &str) -> bool {
    cx.store.put(key, text.as_bytes()).is_ok() || raw(cx, key).as_deref() == Some(text)
}

fn str_of(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(v) => crate::js::js_string(&v.to_value()),
    }
}

fn has(set: &[String], v: Option<&Jv>) -> bool {
    v.and_then(Jv::as_str).is_some_and(|s| set.iter().any(|x| x.encode_utf16().eq(s.iter().copied())))
}

/// The in-memory state of one operation; written at its end.
struct Tx {
    configs: JsObject<Jv>,
    ledger: Vec<Jv>,
    fresh: Vec<Jv>,
    write_ledger: Option<bool>,
}

impl Tx {
    fn new(cx: &Context) -> Tx {
        Tx { configs: configs(cx), ledger: list(cx, &keys::AREGOLAND_POCKET_MONEY_LEDGER), fresh: Vec::new(), write_ledger: None }
    }

    /// TS `getPocketMoneyConfig`: its own id, else the newest over the child's ids.
    fn config(&self, ask: &mut Ask, child: &str, aliases: &[String], now: f64) -> Option<Jv> {
        let mut best = self.configs.get(child).filter(|c| !matches!(c, Jv::Null)).cloned();
        for a in aliases {
            let Some(c) = self.configs.get(a).filter(|c| c.truthy()) else { continue };
            let newer = match &best {
                None => true,
                Some(b) => stamp::ms(ask, c.get("updatedAt"), now) > stamp::ms(ask, b.get("updatedAt"), now),
            };
            if newer {
                best = Some(c.clone());
            }
        }
        best
    }

    /// TS `storedCreditsOf`: the stored credit records of the child's ids (`null` throws).
    fn stored_credits(&self, aliases: &[String]) -> Result<Vec<Jv>, CoreError> {
        let mut out = Vec::new();
        for e in &self.ledger {
            if e.prop("kind")?.is_some_and(|k| k.is_str("credit")) && has(aliases, e.get("childId")) {
                out.push(e.clone());
            }
        }
        Ok(out)
    }

    /// TS `carriedFor`: the ledger's `carried` records of the child's ids, united with the config's.
    fn carried_for(&self, ask: &mut Ask, child: &str, aliases: &[String], now: f64) -> Result<Vec<Jv>, CoreError> {
        let mut records = Vec::new();
        for e in &self.ledger {
            if e.prop("kind")?.is_some_and(|k| k.is_str("carried")) && has(aliases, e.get("childId")) && e.get("refId").is_some_and(|r| r.as_str().is_some()) {
                let mut o = Jv::obj();
                o.set("id", e.get("refId").cloned().unwrap_or(Jv::Null));
                if let Some(d) = e.get("date") {
                    o.set("date", d.clone());
                }
                if let Some(a) = e.get("amountCents") {
                    o.set("amountCents", a.clone());
                }
                records.push(Jv::Obj(o));
            }
        }
        let own = self.config(ask, child, aliases, now).and_then(|c| c.get("carried").cloned()).filter(|c| !matches!(c, Jv::Null));
        let mut items = match own {
            None => Vec::new(),
            Some(c) => credit::iterate(Some(&c))?,
        };
        items.extend(records);
        credit::merge_carried(ask, items)
    }

    /// TS `storeCarriedRecords`: the `carried` records not yet in the ledger (insert-only).
    fn store_carried(&mut self, config: &Jv, credits: &[Jv]) -> Result<bool, CoreError> {
        let mut known: Vec<String> = Vec::new();
        for e in &self.ledger {
            known.push(str_of(e.prop("id")?));
        }
        let mut fresh = Vec::new();
        for c in credits {
            let id = format!("pmk-{}-{}", str_of(c.prop("id")?), str_of(c.prop("amountCents")?));
            if known.contains(&id) {
                continue;
            }
            known.push(id.clone());
            let mut o = Jv::obj();
            o.set("id", Jv::s(&id));
            if let Some(v) = config.get("childId") {
                o.set("childId", v.clone());
            }
            o.set("kind", Jv::s("carried"));
            for (to, from) in [("refId", "id"), ("amountCents", "amountCents"), ("date", "date")] {
                if let Some(v) = c.get(from) {
                    o.set(to, v.clone());
                }
            }
            if let Some(v) = config.get("configuredBy") {
                o.set("createdBy", v.clone());
            }
            o.set("createdAt", Jv::s(&format!("{}T00:00:00.000Z", str_of(c.get("date")))));
            fresh.push(Jv::Obj(o));
        }
        if fresh.is_empty() {
            return Ok(false);
        }
        self.ledger.extend(fresh.iter().cloned());
        self.fresh.extend(fresh);
        self.write_ledger = Some(true);
        Ok(true)
    }

    /// Lifting a config's stored credits (its own and the legacy ones below its root).
    fn lift(&mut self, ask: &mut Ask, config: &Jv, aliases: &[String]) -> Result<bool, CoreError> {
        let mut items = match config.get("carried").filter(|c| !matches!(c, Jv::Null)) {
            None => Vec::new(),
            Some(c) => credit::iterate(Some(c))?,
        };
        let root = credit::history_root(config)?;
        items.extend(credit::legacy_carried(ask, &self.stored_credits(aliases)?, root.as_ref())?);
        let candidates = credit::merge_carried(ask, items)?;
        self.store_carried(config, &candidates)
    }

    /// The writes, in the web's order; `false` when the ledger was not held.
    fn commit_ledger(&self, cx: &Context) -> bool {
        held_put(cx, &keys::AREGOLAND_POCKET_MONEY_LEDGER, &Jv::Arr(self.ledger.clone()).text())
    }
}

/// TS `isValidConfigShape`.
fn valid_config(c: &Jv) -> bool {
    if !c.truthy() || !c.get("childId").and_then(Jv::as_str).is_some_and(|s| !s.is_empty()) {
        return false;
    }
    let amount = c.get("amountCents");
    if !credit::is_integer(amount) || credit::to_number(amount) <= 0.0 || credit::to_number(amount) > MAX_CENTS {
        return false;
    }
    let whole_in = |k: &str, lo: f64, hi: f64| credit::is_integer(c.get(k)) && (lo..=hi).contains(&credit::to_number(c.get(k)));
    match c.get("rhythm") {
        Some(r) if r.is_str("weekly") => {
            if !whole_in("weekday", 0.0, 6.0) {
                return false;
            }
        }
        Some(r) if r.is_str("monthly") => {
            if !whole_in("dayOfMonth", 1.0, 28.0) {
                return false;
            }
        }
        _ => return false,
    }
    if !c.get("startDate").and_then(Jv::as_str).is_some_and(credit::date_shaped) {
        return false;
    }
    if !matches!(c.get("active"), Some(Jv::Bool(_))) {
        return false;
    }
    credit::valid_history(c, "pm-")
}

fn halted<T>(ask: Ask, r: Run<T>, f: impl FnOnce(T) -> Value) -> Result<Value, CoreError> {
    ask.finish(r.map(f))
}

pub fn query(cx: &Context, q: PocketQuery) -> Result<Value, CoreError> {
    match q {
        PocketQuery::Configs => Ok(json!(Jv::Obj(configs(cx)).text())),
        PocketQuery::Config { child, aliases, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let tx = Tx::new(cx);
            let now = cx.clock.now() as f64;
            let c = tx.config(&mut ask, &child, &aliases, now);
            halted(ask, Ok(()), |_| c.map_or(Value::Null, |c| json!(c.text())))
        }
        PocketQuery::Unassigned { known } => {
            let stray = |v: Option<&Jv>| v.and_then(Jv::as_str).is_some_and(|s| !s.is_empty() && !known.iter().any(|k| k.encode_utf16().eq(s.iter().copied())));
            let mut out = configs(cx).iter().any(|(k, _)| !k.is_empty() && !known.iter().any(|x| x == k));
            if !out {
                for e in list(cx, &keys::AREGOLAND_POCKET_MONEY_LEDGER) {
                    // `e?.childId`: a `null` entry has none.
                    if stray(e.get("childId")) {
                        out = true;
                        break;
                    }
                }
            }
            if !out {
                for r in list(cx, &keys::AREGOLAND_POCKET_MONEY_REQUESTS) {
                    if stray(r.get("childId")) {
                        out = true;
                        break;
                    }
                }
            }
            Ok(json!(out))
        }
    }
}

fn set(cx: &Context, ask: &mut Ask, args: &Jv, aliases: &[String], today: &str, at: &str) -> Run<Value> {
    let now = cx.clock.now() as f64;
    let mut tx = Tx::new(cx);
    let child = str_of(args.get("childId"));
    // `if (prev)` / `prev ? … : …`: a config that is falsy counts as none.
    let prev = tx.config(ask, &child, aliases, now).filter(Jv::truthy);
    if let Some(p) = &prev {
        tx.lift(ask, p, aliases)?;
    }
    let today_jv = Jv::s(today);
    let (history, carried) = match &prev {
        Some(p) => {
            let carried_now = tx.carried_for(ask, &child, aliases, now)?;
            credit::close(ask, p, &today_jv, carried_now)?
        }
        None => (Vec::new(), Vec::new()),
    };
    let start = credit::start_after_history(&history, &today_jv);
    let weekly = args.get("rhythm").is_some_and(|r| r.is_str("weekly"));
    let monthly = args.get("rhythm").is_some_and(|r| r.is_str("monthly"));
    let mut o = Jv::obj();
    if let Some(v) = args.get("childId") {
        o.set("childId", v.clone());
    }
    o.set("amountCents", Jv::Num(credit::round(credit::to_number(args.get("amountCents")))));
    if let Some(v) = args.get("rhythm") {
        o.set("rhythm", v.clone());
    }
    // `weekday: … ? args.weekday : undefined` — an `undefined` member is left out when written.
    if weekly {
        if let Some(v) = args.get("weekday") {
            o.set("weekday", v.clone());
        }
    }
    if monthly {
        if let Some(v) = args.get("dayOfMonth") {
            o.set("dayOfMonth", v.clone());
        }
    }
    o.set("startDate", start);
    if let Some(v) = args.get("active") {
        o.set("active", v.clone());
    }
    if let Some(v) = args.get("configuredBy") {
        o.set("configuredBy", v.clone());
    }
    o.set("updatedAt", Jv::s(at));
    o.set("history", Jv::Arr(history));
    o.set("carried", Jv::Arr(carried));
    let config = Jv::Obj(o);
    ask.check()?;
    // The writes, in order: the lifted records, then the config.
    let lifted = tx.write_ledger.is_some() && tx.commit_ledger(cx);
    let fresh = if lifted { Jv::Arr(tx.fresh.clone()).text() } else { "[]".into() };
    if !valid_config(&config) {
        return Ok(json!({ "config": null, "fresh": fresh }));
    }
    let mut map = configs(cx);
    map.set(&child, config.clone());
    if !held_put(cx, &keys::AREGOLAND_POCKET_MONEY_CONFIG, &Jv::Obj(map).text()) {
        return Ok(json!({ "config": null, "fresh": fresh }));
    }
    Ok(json!({ "config": config.text(), "fresh": fresh }))
}

fn lift_action(cx: &Context, ask: &mut Ask, child: &str, aliases: &[String]) -> Run<Value> {
    let now = cx.clock.now() as f64;
    let mut tx = Tx::new(cx);
    let Some(config) = tx.config(ask, child, aliases, now).filter(Jv::truthy) else {
        ask.check()?;
        return Ok(json!({ "config": null, "fresh": "[]" }));
    };
    let added = tx.lift(ask, &config, aliases)?;
    if !added {
        ask.check()?;
        return Ok(json!({ "config": null, "fresh": "[]" }));
    }
    let carried = tx.carried_for(ask, child, aliases, now)?;
    ask.check()?;
    if !tx.commit_ledger(cx) {
        return Ok(json!({ "config": null, "fresh": "[]" }));
    }
    let mut o = config.spread();
    o.set("carried", Jv::Arr(carried));
    Ok(json!({ "config": Jv::Obj(o).text(), "fresh": Jv::Arr(tx.fresh.clone()).text() }))
}

fn incoming(cx: &Context, ask: &mut Ask, c: &Jv, now: f64) -> Run<Value> {
    let no = json!({ "taken": false, "fresh": "[]", "written": false });
    if !valid_config(c) {
        return Ok(no);
    }
    let acceptable = stamp::acceptable(ask, c.get("updatedAt"), now);
    ask.check()?;
    if !acceptable {
        return Ok(no);
    }
    let mut tx = Tx::new(cx);
    let own = match c.get("carried").filter(|x| !matches!(x, Jv::Null)) {
        None => Vec::new(),
        Some(x) => credit::iterate(Some(x))?,
    };
    tx.store_carried(c, &own)?;
    let child = str_of(c.get("childId"));
    let local = tx.configs.get(&child).cloned();
    let next = credit::merge_incoming(ask, local.as_ref().filter(|l| !matches!(l, Jv::Null)), c, now)?;
    ask.check()?;
    let lifted = tx.write_ledger.is_some() && tx.commit_ledger(cx);
    let fresh = if lifted { Jv::Arr(tx.fresh.clone()).text() } else { "[]".into() };
    let Some(next) = next else { return Ok(json!({ "taken": lifted, "fresh": fresh, "written": false })) };
    let mut map = configs(cx);
    map.set(&child, next);
    if !held_put(cx, &keys::AREGOLAND_POCKET_MONEY_CONFIG, &Jv::Obj(map).text()) {
        return Ok(json!({ "taken": false, "fresh": fresh, "written": false }));
    }
    Ok(json!({ "taken": true, "fresh": fresh, "written": true }))
}

pub fn act(cx: &Context, a: PocketAction) -> Result<Value, CoreError> {
    let parse = |t: &str| Jv::parse(t).ok_or_else(|| CoreError::Format("pocket money: not JSON".into()));
    match a {
        PocketAction::Set { args, aliases, today, at, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let args = parse(&args)?;
            let r = set(cx, &mut ask, &args, &aliases, &today, &at);
            ask.finish(r)
        }
        PocketAction::Lift { child, aliases, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = lift_action(cx, &mut ask, &child, &aliases);
            ask.finish(r)
        }
        PocketAction::Incoming { raw, now, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let c = parse(&raw)?;
            let r = incoming(cx, &mut ask, &c, now);
            ask.finish(r)
        }
    }
}
