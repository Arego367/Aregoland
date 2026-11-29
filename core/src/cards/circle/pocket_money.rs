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

use super::ask::{Ask, Halt, Run};
use super::credit;
use super::stamp;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::{Context, CoreError};

const MAX_CENTS: f64 = 100_000.0;

/// The child id prefix of the test devices' scenarios; only such a child's ledger may be dropped.
const TEST_CHILD: &str = "testlauf-";

#[derive(Debug, Clone)]
pub enum PocketQuery {
    /// TS `loadPocketMoneyConfigs()` (and the config pot's state), as JSON text.
    Configs,
    /// TS `getPocketMoneyConfig(childId)` with the child's ids: JSON text or null.
    Config { child: String, aliases: Vec<String>, answers: Option<Value> },
    /// TS `hasUnassignedPocketMoney` with the ids of every known child.
    Unassigned { known: Vec<String> },
    /// TS `loadPocketMoneyLedger(childId, today)` (4456s), as JSON text.
    Ledger { child: String, aliases: Vec<String>, today: String, answers: Option<Value> },
    /// TS `loadPocketMoneyRows(childId, today)`, as JSON text.
    Rows { child: String, aliases: Vec<String>, today: String, answers: Option<Value> },
    /// The ledger pot's state (`readLedger()`), as JSON text.
    Entries,
    /// TS `pocketMoneyBalanceCents(childId, today)`.
    Balance { child: String, aliases: Vec<String>, today: String, answers: Option<Value> },
    /// `loadPocketMoneyRequests`: a child's requests over its ids, newest first (4456t).
    Requests { child: String, aliases: Vec<String>, answers: Option<Value> },
    /// The requests pot's state: the stored requests as they lie.
    AllRequests,
    /// `loadPocketMoneyPending`: the queue of one line, as the web hands it in
    /// (4350d: it lies in the travelling pot, `circle-pot.ts`, queue `pocket-money`).
    Pending { queue: String },
    /// `addPocketMoneyPending`: one item per slot, at most 500 per line — the
    /// list to lay, or `null` when the line is full (nothing waiting is dropped).
    PendingParked { queue: String, item: String },
    /// `removePocketMoneyPending`: the list without the item that was sent.
    PendingWithout { queue: String, item: String },
}

#[derive(Debug, Clone)]
pub enum PocketAction {
    /// TS `setPocketMoneyConfig(args)`: `{config, fresh}` (the new `carried` records, for the pot).
    Set { args: String, aliases: Vec<String>, today: String, at: String, answers: Option<Value> },
    /// TS `liftPocketMoneyCarried(childId)`: `{config, fresh}`.
    Lift { child: String, aliases: Vec<String>, answers: Option<Value> },
    /// TS `applyIncomingPocketMoneyConfig(raw)`: `{taken, fresh, written}`.
    Incoming { raw: String, now: f64, answers: Option<Value> },
    /// TS `applyIncomingPocketMoneyEntry(raw)` (4456s): `{applied}`.
    Entry { raw: String, answers: Option<Value> },
    /// TS `applyPocketMoneyEntryFromPeer(raw, senderIsChild)`: `{applied}`.
    Peer { raw: String, child: bool, answers: Option<Value> },
    /// TS `addPocketMoneyExpense(args)` (the id drawn by the web, asked): `{entry}`.
    /// `deposit` (5489): TS `addPocketMoneyDeposit(args)` — the same booking
    /// by a guardian, only it raises the balance (kind `deposit`, id `pmd-`).
    Expense { args: String, today: String, at: String, answers: Option<Value>, deposit: bool },
    /// TS `addPocketMoneyCorrection(args)`: `{entry}`.
    Correction { args: String, aliases: Vec<String>, today: String, at: String, answers: Option<Value> },
    /// TS `markPocketMoneyPaid(request, paidBy)` up to resolving the request: `{entry, earlier}`.
    Paid { request: String, by: String, today: String, at: String, answers: Option<Value> },
    /// TS `confirmPocketMoneyReceived(entryId)`: `{entry}`.
    Confirm { id: String, at: String },
    /// `addPocketMoneyRequest` (4456t): `{request}` or `null`.
    Request { args: String, at: String, answers: Option<Value> },
    /// `resolvePocketMoneyRequest`: only an open request.
    Resolve { id: String, status: String, by: String, at: String },
    /// `applyIncomingPocketMoneyRequest`.
    RequestIn { raw: String, answers: Option<Value> },
    /// `applyPocketMoneyRequestFromPeer`: only the child opens, only a guardian resolves.
    RequestPeer { raw: String, child: bool, answers: Option<Value> },
    /// The test devices' scenario `family.pocket-deposit` (5489) tidies after
    /// itself: every record of a TEST child (`testlauf-…`) leaves the ledger.
    /// A real child's ledger stays insert-only — any other id is refused.
    DropTest { child: String },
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
            "entries" => {
                m.opt_value("answers")?;
                PocketQuery::Entries
            }
            "ledger" => PocketQuery::Ledger { child: m.string("child")?, aliases: m.strings("aliases")?, today: m.string("today")?, answers: m.opt_value("answers")? },
            "rows" => PocketQuery::Rows { child: m.string("child")?, aliases: m.strings("aliases")?, today: m.string("today")?, answers: m.opt_value("answers")? },
            "balance" => PocketQuery::Balance { child: m.string("child")?, aliases: m.strings("aliases")?, today: m.string("today")?, answers: m.opt_value("answers")? },
            "requests" => PocketQuery::Requests { child: m.string("child")?, aliases: m.strings("aliases")?, answers: m.opt_value("answers")? },
            "allRequests" => {
                m.opt_value("answers")?;
                PocketQuery::AllRequests
            }
            "pending" => {
                m.opt_value("answers")?;
                PocketQuery::Pending { queue: m.string("queue")? }
            }
            "pendingParked" => {
                m.opt_value("answers")?;
                PocketQuery::PendingParked { queue: m.string("queue")?, item: m.string("item")? }
            }
            "pendingWithout" => {
                m.opt_value("answers")?;
                PocketQuery::PendingWithout { queue: m.string("queue")?, item: m.string("item")? }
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
            "entry" => PocketAction::Entry { raw: m.string("raw")?, answers: m.opt_value("answers")? },
            "peer" => PocketAction::Peer { raw: m.string("raw")?, child: m.bool("child")?, answers: m.opt_value("answers")? },
            "expense" => PocketAction::Expense { args: m.string("args")?, today: m.string("today")?, at: m.string("at")?, answers: m.opt_value("answers")?, deposit: false },
            "deposit" => PocketAction::Expense { args: m.string("args")?, today: m.string("today")?, at: m.string("at")?, answers: m.opt_value("answers")?, deposit: true },
            "correction" => PocketAction::Correction { args: m.string("args")?, aliases: m.strings("aliases")?, today: m.string("today")?, at: m.string("at")?, answers: m.opt_value("answers")? },
            "paid" => PocketAction::Paid { request: m.string("request")?, by: m.string("by")?, today: m.string("today")?, at: m.string("at")?, answers: m.opt_value("answers")? },
            "confirm" => {
                m.opt_value("answers")?;
                PocketAction::Confirm { id: m.string("id")?, at: m.string("at")? }
            }
            "request" => PocketAction::Request { args: m.string("args")?, at: m.string("at")?, answers: m.opt_value("answers")? },
            "resolve" => {
                m.opt_value("answers")?;
                PocketAction::Resolve { id: m.string("id")?, status: m.string("status")?, by: m.string("by")?, at: m.string("at")? }
            }
            "requestIn" => PocketAction::RequestIn { raw: m.string("raw")?, answers: m.opt_value("answers")? },
            "dropTest" => {
                m.opt_value("answers")?;
                PocketAction::DropTest { child: m.string("child")? }
            }
            "requestPeer" => PocketAction::RequestPeer { raw: m.string("raw")?, child: m.bool("child")?, answers: m.opt_value("answers")? },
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


// ── The ledger (4456s) ──────────────────────────────────────────────────────

const MAX_WIRE_ID: usize = 200;
const MAX_WIRE_TEXT: usize = 4000;

fn is_str_eq(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

/// A Map key as JavaScript tells values apart (type and value).
fn key_text(v: Option<&Jv>) -> String {
    v.map_or("undefined".into(), Jv::text)
}

/// TS `onePerDate`: sorted by id (`localeCompare`), the first one of each day.
fn one_per_date(ask: &mut Ask, credits: &[Jv]) -> Result<Vec<Jv>, CoreError> {
    let mut sorted = credits.to_vec();
    credit::locale_sort(ask, &mut sorted, &|e: &Jv| e.get("id").cloned(), false)?;
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for e in sorted {
        let k = key_text(e.get("date"));
        if !seen.contains(&k) {
            seen.push(k);
            out.push(e);
        }
    }
    Ok(out)
}

/// TS `creditEntriesFor`: the schedule's credits as ledger rows, else the stored ones.
fn credit_entries(tx: &Tx, ask: &mut Ask, child: &str, aliases: &[String], today: &str, now: f64) -> Result<Vec<Jv>, CoreError> {
    let config = tx.config(ask, child, aliases, now).filter(Jv::truthy);
    let stored = one_per_date(ask, &tx.stored_credits(aliases)?)?;
    let Some(config) = config else { return Ok(stored) };
    let mut sched = config.spread();
    sched.set("history", config.get("history").filter(|h| !matches!(h, Jv::Null)).cloned().unwrap_or(Jv::Arr(Vec::new())));
    sched.set("carried", Jv::Arr(tx.carried_for(ask, child, aliases, now)?));
    let owner = str_of(config.get("childId"));
    let id_for = |d: &[u16]| Jv::s(&format!("pm-{}-{}", owner, crate::jsv::jv::lossy(d)));
    let credits = credit::scheduled(ask, &Jv::Obj(sched), &id_for, &Jv::s(today))?;
    Ok(credits
        .into_iter()
        .map(|c| {
            let mut o = Jv::obj();
            for (k, v) in [("id", c.get("id")), ("childId", config.get("childId"))] {
                if let Some(v) = v {
                    o.set(k, v.clone());
                }
            }
            o.set("kind", Jv::s("credit"));
            for (k, v) in [("amountCents", c.get("amountCents")), ("date", c.get("date")), ("createdBy", config.get("configuredBy"))] {
                if let Some(v) = v {
                    o.set(k, v.clone());
                }
            }
            o.set("createdAt", Jv::s(&format!("{}T00:00:00.000Z", str_of(c.get("date")))));
            Jv::Obj(o)
        })
        .collect())
}

/// TS `loadPocketMoneyLedger`: the own records and the credits, newest first.
fn ledger_of(tx: &Tx, ask: &mut Ask, child: &str, aliases: &[String], today: &str, now: f64) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for e in &tx.ledger {
        let k = e.prop("kind")?;
        if !is_str_eq(k, "credit") && !is_str_eq(k, "carried") && has(aliases, e.get("childId")) {
            out.push(e.clone());
        }
    }
    out.extend(credit_entries(tx, ask, child, aliases, today, now)?);
    credit::locale_sort(ask, &mut out, &|e: &Jv| Some(credit::add(e.get("date"), e.get("createdAt"))), true)?;
    Ok(out)
}

/// TS `latestCorrections`: per corrected record the newest correction.
fn latest_corrections(entries: &[Jv]) -> Result<Vec<(Jv, Jv)>, CoreError> {
    let mut best: Vec<(Jv, Jv)> = Vec::new();
    for e in entries {
        if !is_str_eq(e.prop("kind")?, "correction") || !e.get("refId").is_some_and(Jv::truthy) {
            continue;
        }
        let r = e.get("refId").cloned().unwrap_or(Jv::Null);
        let at = best.iter().position(|(k, _)| key_text(Some(k)) == key_text(Some(&r)));
        let wins = match at {
            None => true,
            Some(i) => {
                let p = &best[i].1;
                let same = match (e.get("createdAt"), p.get("createdAt")) {
                    (Some(a), Some(b)) => a.strict_eq(b),
                    (None, None) => true,
                    _ => false,
                };
                if !same { credit::gt(e.get("createdAt"), p.get("createdAt")) } else { credit::gt(e.get("id"), p.get("id")) }
            }
        };
        if wins {
            match at {
                Some(i) => best[i].1 = e.clone(),
                None => best.push((r, e.clone())),
            }
        }
    }
    Ok(best)
}

fn u16_len(v: &Jv) -> Option<usize> {
    v.as_str().map(|s| s.len())
}

fn wire_id(v: Option<&Jv>) -> bool {
    v.and_then(u16_len).is_some_and(|n| n > 0 && n <= MAX_WIRE_ID)
}

fn opt_wire_id(v: Option<&Jv>) -> bool {
    v.is_none() || wire_id(v)
}

/// TS `applyIncomingPocketMoneyEntry`'s checks of a received record.
fn valid_entry(e: &Jv) -> bool {
    if !e.is_obj() || !wire_id(e.get("id")) || !wire_id(e.get("childId")) {
        return false;
    }
    if !opt_wire_id(e.get("createdBy")) || !(e.get("note").is_none() || e.get("note").and_then(u16_len).is_some_and(|n| n <= MAX_WIRE_TEXT)) || !opt_wire_id(e.get("refId")) || !opt_wire_id(e.get("updatedAt")) {
        return false;
    }
    if let Some(p) = e.get("payoutStatus") {
        if !p.is_str("pending_child") && !p.is_str("confirmed") {
            return false;
        }
    }
    let kind = e.get("kind");
    if !["credit", "expense", "deposit", "payout", "correction", "carried"].iter().any(|k| is_str_eq(kind, k)) {
        return false;
    }
    // `isBoundedEntry`.
    if !matches!(e.get("amountCents"), Some(Jv::Num(n)) if *n <= MAX_CENTS) || !credit::is_calendar_date(e.get("date")) {
        return false;
    }
    let amount = e.get("amountCents");
    let n = credit::to_number(amount);
    if is_str_eq(kind, "carried") {
        let Some(r) = e.get("refId").and_then(Jv::as_str) else { return false };
        if !crate::jsv::jv::lossy(r).starts_with("pm-") || !credit::is_integer(amount) || n < 0.0 || n > MAX_CENTS {
            return false;
        }
        if !e.get("date").and_then(Jv::as_str).is_some_and(credit::date_shaped) {
            return false;
        }
        if !is_str_eq(e.get("id"), &format!("pmk-{}-{}", str_of(e.get("refId")), str_of(amount))) {
            return false;
        }
    } else if is_str_eq(kind, "correction") {
        let Some(r) = e.get("refId") else { return false };
        if r.as_str().is_none_or(|s| s.is_empty()) || e.get("id").is_some_and(|id| id.strict_eq(r)) || !credit::is_integer(amount) || n < 0.0 {
            return false;
        }
    } else if !credit::is_integer(amount) || n <= 0.0 {
        return false;
    }
    e.get("date").and_then(u16_len).is_some_and(|n| n <= 32) && e.get("createdAt").and_then(u16_len).is_some_and(|n| n <= 64)
}

/// TS `pickEntryFields`: the record's own members, in its order.
fn pick_entry(e: &Jv) -> Jv {
    let mut o = Jv::obj();
    for k in ["id", "childId", "kind", "amountCents", "date", "createdBy", "createdAt", "note", "payoutStatus", "updatedAt", "refId"] {
        if let Some(v) = e.get(k) {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

/// TS `applyIncomingPocketMoneyEntry` over the in-memory ledger: `true` when taken (then written by the caller).
fn take_entry(tx: &mut Tx, ask: &mut Ask, e: &Jv) -> Result<bool, CoreError> {
    if !valid_entry(e) {
        return Ok(false);
    }
    let mut idx = None;
    for (i, x) in tx.ledger.iter().enumerate() {
        if x.prop("id")?.is_some_and(|id| e.get("id").is_some_and(|eid| eid.strict_eq(id))) {
            idx = Some(i);
            break;
        }
    }
    let Some(i) = idx else {
        tx.ledger.push(pick_entry(e));
        return Ok(true);
    };
    let local = tx.ledger[i].clone();
    if !is_str_eq(local.get("kind"), "payout") || !is_str_eq(e.get("kind"), "payout") {
        return Ok(false);
    }
    if is_str_eq(local.get("payoutStatus"), "confirmed") || !is_str_eq(e.get("payoutStatus"), "confirmed") {
        return Ok(false);
    }
    let at = |ask: &mut Ask, v: Option<&Jv>| {
        let t = str_of(v);
        let ms = ask.date_parse(&t.encode_utf16().collect::<Vec<u16>>()).unwrap_or(f64::NAN);
        if ms.is_nan() || ms == 0.0 { 0.0 } else { ms }
    };
    let local_stamp = local.get("updatedAt").filter(|u| !matches!(u, Jv::Null)).or(local.get("createdAt")).cloned();
    let local_at = at(ask, local_stamp.as_ref());
    let remote = e.get("updatedAt").cloned().unwrap_or(Jv::s(""));
    let remote_at = at(ask, Some(&remote));
    if remote_at <= local_at {
        return Ok(false);
    }
    let mut o = local.spread();
    o.set("payoutStatus", Jv::s("confirmed"));
    match e.get("updatedAt") {
        Some(u) => o.set("updatedAt", u.clone()),
        None => {
            o.remove("updatedAt");
        }
    }
    tx.ledger[i] = Jv::Obj(o);
    Ok(true)
}

fn trim_or_none(v: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    match v {
        None => Ok(None),
        Some(Jv::Str(s)) => {
            let t = crate::formats::pins::js_trim(&crate::jsv::jv::lossy(s)).to_string();
            Ok(if t.is_empty() { None } else { Some(Jv::s(&t)) })
        }
        Some(_) => Err(crate::jsv::jv::type_error("note.trim is not a function")),
    }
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
        PocketQuery::Entries => Ok(json!(Jv::Arr(list(cx, &keys::AREGOLAND_POCKET_MONEY_LEDGER)).text())),
        PocketQuery::Ledger { child, aliases, today, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let tx = Tx::new(cx);
            let r = ledger_of(&tx, &mut ask, &child, &aliases, &today, cx.clock.now() as f64).map_err(Halt::Err);
            ask.finish(r.map(|l| json!(Jv::Arr(l).text())))
        }
        PocketQuery::Rows { child, aliases, today, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let tx = Tx::new(cx);
            let r = (|| -> Result<Value, CoreError> {
                let entries = ledger_of(&tx, &mut ask, &child, &aliases, &today, cx.clock.now() as f64)?;
                let corr = latest_corrections(&entries)?;
                let mut rows = Vec::new();
                for e in &entries {
                    if e.get("kind").is_some_and(|k| k.is_str("correction")) {
                        continue;
                    }
                    let c = e.get("id").and_then(|id| corr.iter().find(|(k, _)| k.strict_eq(id)).map(|(_, v)| v.clone()));
                    let mut o = Jv::obj();
                    o.set("entry", e.clone());
                    let amount = match &c { Some(c) => c.get("amountCents").cloned(), None => e.get("amountCents").cloned() };
                    if let Some(a) = amount {
                        o.set("amountCents", a);
                    }
                    // `correction.note ?? entry.note`.
                    let note = match &c {
                        Some(c) => c.get("note").filter(|n| !matches!(n, Jv::Null)).or(e.get("note")).cloned(),
                        None => e.get("note").cloned(),
                    };
                    if let Some(n) = note {
                        o.set("note", n);
                    }
                    if let Some(c) = c {
                        o.set("correction", c);
                    }
                    rows.push(Jv::Obj(o));
                }
                Ok(json!(Jv::Arr(rows).text()))
            })();
            ask.finish(r.map_err(Halt::Err))
        }
        PocketQuery::Balance { child, aliases, today, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let tx = Tx::new(cx);
            let r = (|| -> Result<Value, CoreError> {
                let mine = ledger_of(&tx, &mut ask, &child, &aliases, &today, cx.clock.now() as f64)?;
                let corr = latest_corrections(&mine)?;
                let mut sum = Jv::Num(0.0);
                for e in &mine {
                    let amount = e.get("id").and_then(|id| corr.iter().find(|(k, _)| k.strict_eq(id))).and_then(|(_, c)| c.get("amountCents").filter(|a| !matches!(a, Jv::Null)).cloned()).or_else(|| e.get("amountCents").cloned());
                    let kind = e.get("kind");
                    // A deposit (5489) raises the balance like a credit.
                    if kind.is_some_and(|k| k.is_str("credit") || k.is_str("deposit")) {
                        sum = credit::add(Some(&sum), amount.as_ref());
                    } else if kind.is_some_and(|k| k.is_str("expense")) || (kind.is_some_and(|k| k.is_str("payout")) && e.get("payoutStatus").is_some_and(|p| p.is_str("confirmed"))) {
                        sum = Jv::Num(credit::to_number(Some(&sum)) - credit::to_number(amount.as_ref()));
                    }
                }
                Ok(sum.to_value())
            })();
            ask.finish(r.map_err(Halt::Err))
        }
        PocketQuery::Requests { child: _, aliases, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = requests_of(cx, &mut ask, &aliases).map_err(Halt::Err);
            ask.finish(r.map(|l| json!(Jv::Arr(l).text())))
        }
        PocketQuery::AllRequests => Ok(json!(Jv::Arr(list(cx, &keys::AREGOLAND_POCKET_MONEY_REQUESTS)).text())),
        PocketQuery::Pending { queue } => Ok(json!(Jv::Arr(pending(&queue)).text())),
        PocketQuery::PendingParked { queue, item } => {
            let item = Jv::parse(&item).ok_or_else(|| CoreError::Format("pocket money: not JSON".into()))?;
            let key = slot_key(&item)?;
            let mut kept = Vec::new();
            for p in pending(&queue) {
                if slot_key(&p)? != key {
                    kept.push(p);
                }
            }
            if kept.len() >= PENDING_CAP {
                return Ok(json!({ "queue": null }));
            }
            kept.push(item);
            Ok(json!({ "queue": Jv::Arr(kept).text() }))
        }
        PocketQuery::PendingWithout { queue, item } => {
            let item = Jv::parse(&item).ok_or_else(|| CoreError::Format("pocket money: not JSON".into()))?;
            let key = slot_key(&item)?;
            let stamp = stamp_of(&item)?;
            let mut kept = Vec::new();
            for p in pending(&queue) {
                if !(slot_key(&p)? == key && same(&stamp_of(&p)?, &stamp)) {
                    kept.push(p);
                }
            }
            Ok(json!({ "queue": Jv::Arr(kept).text() }))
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
        PocketAction::Entry { raw, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let e = parse(&raw)?;
            let r = (|| -> Run<Value> {
                let mut tx = Tx::new(cx);
                let taken = take_entry(&mut tx, &mut ask, &e)?;
                ask.check()?;
                Ok(json!({ "applied": taken && tx.commit_ledger(cx) }))
            })();
            ask.finish(r)
        }
        PocketAction::Peer { raw, child, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let e = parse(&raw)?;
            let r = (|| -> Run<Value> {
                let no = Ok(json!({ "applied": false }));
                let kind = e.get("kind");
                if !e.truthy() || kind.and_then(Jv::as_str).is_none() {
                    return no;
                }
                if is_str_eq(kind, "credit") || is_str_eq(kind, "carried") || (child && (is_str_eq(kind, "expense") || is_str_eq(kind, "deposit") || is_str_eq(kind, "correction"))) {
                    return no;
                }
                let mut tx = Tx::new(cx);
                if is_str_eq(kind, "payout") {
                    let confirm = is_str_eq(e.get("payoutStatus"), "confirmed");
                    if confirm != child {
                        return no;
                    }
                    if confirm {
                        let mut known = false;
                        for x in &tx.ledger {
                            if x.prop("id")?.is_some_and(|id| e.get("id").is_some_and(|eid| eid.strict_eq(id))) && is_str_eq(x.get("kind"), "payout") {
                                known = true;
                                break;
                            }
                        }
                        if !known {
                            return no;
                        }
                    }
                }
                let taken = take_entry(&mut tx, &mut ask, &e)?;
                ask.check()?;
                Ok(json!({ "applied": taken && tx.commit_ledger(cx) }))
            })();
            ask.finish(r)
        }
        PocketAction::DropTest { child } => {
            if !child.starts_with(TEST_CHILD) {
                return Ok(json!({ "dropped": 0 }));
            }
            let mut tx = Tx::new(cx);
            let before = tx.ledger.len();
            tx.ledger.retain(|e| !is_str_eq(e.get("childId"), &child));
            let dropped = before - tx.ledger.len();
            Ok(json!({ "dropped": if dropped == 0 || tx.commit_ledger(cx) { dropped } else { 0 } }))
        }
        PocketAction::Expense { args, today, at, answers, deposit } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let a = parse(&args)?;
            let r = (|| -> Run<Value> {
                let amount = a.get("amountCents");
                let n = credit::to_number(amount);
                if !credit::is_integer(amount) || n <= 0.0 || n > MAX_CENTS {
                    return Ok(json!({ "entry": null }));
                }
                let id = ask.rid(if deposit { "pmd" } else { "pme" });
                let note = trim_or_none(a.get("note"))?;
                ask.check()?;
                let mut o = Jv::obj();
                o.set("id", Jv::Str(id.unwrap_or_default()));
                if let Some(v) = a.get("childId") {
                    o.set("childId", v.clone());
                }
                o.set("kind", Jv::s(if deposit { "deposit" } else { "expense" }));
                o.set("amountCents", amount.cloned().unwrap_or(Jv::Null));
                o.set("date", Jv::s(&today));
                if let Some(nv) = note {
                    o.set("note", nv);
                }
                if let Some(v) = a.get("createdBy") {
                    o.set("createdBy", v.clone());
                }
                o.set("createdAt", Jv::s(&at));
                let entry = Jv::Obj(o);
                let mut tx = Tx::new(cx);
                tx.ledger.push(entry.clone());
                Ok(json!({ "entry": if tx.commit_ledger(cx) { json!(entry.text()) } else { Value::Null } }))
            })();
            ask.finish(r)
        }
        PocketAction::Correction { args, aliases, today, at, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let a = parse(&args)?;
            let r = (|| -> Run<Value> {
                let none = Ok(json!({ "entry": null }));
                let amount = a.get("amountCents");
                if !credit::is_integer(amount) || credit::to_number(amount) < 0.0 {
                    return none;
                }
                let child = str_of(a.get("childId"));
                let mut tx = Tx::new(cx);
                let list = ledger_of(&tx, &mut ask, &child, &aliases, &today, cx.clock.now() as f64)?;
                let target = list.into_iter().find(|e| match (e.get("id"), a.get("refId")) {
                    (Some(x), Some(y)) => x.strict_eq(y),
                    (None, None) => true,
                    _ => false,
                });
                let Some(target) = target else {
                    ask.check()?;
                    return none;
                };
                if !has(&aliases, target.get("childId")) || is_str_eq(target.get("kind"), "correction") {
                    ask.check()?;
                    return none;
                }
                let id = ask.rid("pmc");
                // `args.note?.trim() || undefined`.
                let note = match a.get("note") {
                    None | Some(Jv::Null) => None,
                    v => trim_or_none(v)?,
                };
                let mut o = Jv::obj();
                o.set("id", Jv::Str(id.unwrap_or_default()));
                if let Some(v) = a.get("childId") {
                    o.set("childId", v.clone());
                }
                o.set("kind", Jv::s("correction"));
                o.set("amountCents", amount.cloned().unwrap_or(Jv::Null));
                if let Some(v) = target.get("date") {
                    o.set("date", v.clone());
                }
                if let Some(nv) = note {
                    o.set("note", nv);
                }
                if let Some(v) = a.get("createdBy") {
                    o.set("createdBy", v.clone());
                }
                o.set("createdAt", Jv::s(&at));
                if let Some(v) = a.get("refId") {
                    o.set("refId", v.clone());
                }
                let entry = Jv::Obj(o);
                let taken = take_entry(&mut tx, &mut ask, &entry)?;
                ask.check()?;
                if !taken || !tx.commit_ledger(cx) {
                    return none;
                }
                Ok(json!({ "entry": entry.text() }))
            })();
            ask.finish(r)
        }
        PocketAction::Paid { request, by, today, at, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let q = parse(&request)?;
            let r = (|| -> Run<Value> {
                let none = Ok(json!({ "entry": null, "earlier": null }));
                if !is_str_eq(q.get("kind"), "cash") || !is_str_eq(q.get("status"), "open") {
                    return none;
                }
                let amount = q.get("amountCents");
                let n = amount.filter(|a| !matches!(a, Jv::Null)).map_or(0.0, |a| credit::to_number(Some(a)));
                if !credit::is_integer(amount) || n <= 0.0 {
                    return none;
                }
                let note = match q.get("text") {
                    None | Some(Jv::Null) => None,
                    v => trim_or_none(v)?,
                };
                let mut o = Jv::obj();
                let id = format!("pmp-{}", str_of(q.get("id")));
                o.set("id", Jv::s(&id));
                if let Some(v) = q.get("childId") {
                    o.set("childId", v.clone());
                }
                o.set("kind", Jv::s("payout"));
                o.set("amountCents", amount.cloned().unwrap_or(Jv::Null));
                o.set("date", Jv::s(&today));
                if let Some(nv) = note {
                    o.set("note", nv);
                }
                o.set("createdBy", Jv::s(&by));
                o.set("createdAt", Jv::s(&at));
                o.set("payoutStatus", Jv::s("pending_child"));
                o.set("updatedAt", Jv::s(&at));
                let entry = Jv::Obj(o);
                let mut tx = Tx::new(cx);
                for x in &tx.ledger {
                    if x.prop("id")?.is_some_and(|v| v.is_str(&id)) {
                        return Ok(json!({ "entry": null, "earlier": x.text() }));
                    }
                }
                let taken = take_entry(&mut tx, &mut ask, &entry)?;
                ask.check()?;
                if !taken || !tx.commit_ledger(cx) {
                    return none;
                }
                Ok(json!({ "entry": entry.text(), "earlier": null }))
            })();
            ask.finish(r)
        }
        PocketAction::Confirm { id, at } => {
            let mut tx = Tx::new(cx);
            let mut idx = None;
            for (i, x) in tx.ledger.iter().enumerate() {
                if x.prop("id")?.is_some_and(|v| v.is_str(&id)) {
                    idx = Some(i);
                    break;
                }
            }
            let Some(i) = idx else { return Ok(json!({ "entry": null })) };
            let local = tx.ledger[i].clone();
            if !is_str_eq(local.get("kind"), "payout") || !is_str_eq(local.get("payoutStatus"), "pending_child") {
                return Ok(json!({ "entry": null }));
            }
            let mut o = local.spread();
            o.set("payoutStatus", Jv::s("confirmed"));
            o.set("updatedAt", Jv::s(&at));
            let updated = Jv::Obj(o);
            tx.ledger[i] = updated.clone();
            Ok(json!({ "entry": if tx.commit_ledger(cx) { json!(updated.text()) } else { Value::Null } }))
        }
        PocketAction::Request { args, at, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let args = parse(&args)?;
            let r = request_add(cx, &mut ask, &args, &at);
            ask.finish(r)
        }
        PocketAction::Resolve { id, status, by, at } => request_resolve(cx, &id, &status, &by, &at),
        PocketAction::RequestIn { raw, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = parse(&raw)?;
            let out = request_in(cx, &mut ask, &r).map(|t| json!({ "applied": t }));
            ask.finish(out)
        }
        PocketAction::RequestPeer { raw, child, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = parse(&raw)?;
            let out = (|| -> Run<Value> {
                // `if (!r) return false`; a primitive has no status.
                if !r.truthy() {
                    return Ok(json!({ "applied": false }));
                }
                let open = is_str_eq(r.get("status"), "open");
                if open != child {
                    return Ok(json!({ "applied": false }));
                }
                Ok(json!({ "applied": request_in(cx, &mut ask, &r)? }))
            })();
            ask.finish(out)
        }
    }
}

// ── Requests and the queue per line (4456t) ──────────────────────────────────

/// `PENDING_CAP_PER_ROOM`: a full line refuses the new item, nothing waiting is dropped (2950f).
const PENDING_CAP: usize = 500;

/// `v.k` that throws the web's `TypeError` on `undefined`/`null`.
fn jprop<'a>(v: Option<&'a Jv>, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    crate::cards::cooking::jsx::prop(v, k)
}

/// `` `${v}` ``.
fn js_text(v: Option<&Jv>) -> Vec<u16> {
    crate::cards::cooking::jsx::to_js_string(v)
}

/// `===` of two read values (`None` = `undefined`).
fn same(a: &Option<Jv>, b: &Option<Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

/// `readRequests` filtered over the child's ids, sorted `b.createdAt.localeCompare(a.createdAt)`.
fn requests_of(cx: &Context, ask: &mut Ask, aliases: &[String]) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for r in list(cx, &keys::AREGOLAND_POCKET_MONEY_REQUESTS) {
        if has(aliases, jprop(Some(&r), "childId")?) {
            out.push(r);
        }
    }
    credit::locale_sort(ask, &mut out, &|r: &Jv| r.get("createdAt").cloned(), true)?;
    Ok(out)
}

/// `writeRequests`: held when stored or on the shelf.
fn write_requests(cx: &Context, items: Vec<Jv>) -> bool {
    held_put(cx, &keys::AREGOLAND_POCKET_MONEY_REQUESTS, &Jv::Arr(items).text())
}

fn request_add(cx: &Context, ask: &mut Ask, args: &Jv, at: &str) -> Run<Value> {
    let no = Ok(json!({ "request": null }));
    let kind = args.get("kind");
    let amount = args.get("amountCents");
    let cash = is_str_eq(kind, "cash");
    if cash && (!credit::is_integer(amount) || credit::to_number(amount) <= 0.0 || credit::to_number(amount) > MAX_CENTS) {
        return no;
    }
    // `args.text?.trim() || undefined`.
    let text = match args.get("text").filter(|t| !matches!(t, Jv::Null)) {
        None => None,
        Some(Jv::Str(s)) => {
            let t = crate::formats::pins::js_trim(&crate::jsv::jv::lossy(s)).to_string();
            (!t.is_empty()).then(|| Jv::s(&t))
        }
        Some(_) => return Err(Halt::Err(crate::cards::cooking::jsx::type_err())),
    };
    if is_str_eq(kind, "wish") && text.is_none() {
        return no;
    }
    let id = ask.rid("pmr");
    ask.check()?;
    let Some(id) = id else { return Err(Halt::Err(CoreError::Format("pocket money: the drawn id is no text".into()))) };
    let mut o = Jv::obj();
    o.set("id", Jv::Str(id));
    for (k, v) in [("childId", args.get("childId").cloned()), ("kind", kind.cloned()), ("text", text), ("amountCents", if cash { amount.cloned() } else { None })] {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    o.set("status", Jv::s("open"));
    if let Some(v) = args.get("createdBy") {
        o.set("createdBy", v.clone());
    }
    o.set("createdAt", Jv::s(at));
    o.set("updatedAt", Jv::s(at));
    let request = Jv::Obj(o);
    let mut items = list(cx, &keys::AREGOLAND_POCKET_MONEY_REQUESTS);
    items.push(request.clone());
    if !write_requests(cx, items) {
        return no;
    }
    Ok(json!({ "request": request.text() }))
}

fn request_resolve(cx: &Context, id: &str, status: &str, by: &str, at: &str) -> Result<Value, CoreError> {
    let mut items = list(cx, &keys::AREGOLAND_POCKET_MONEY_REQUESTS);
    let mut idx = None;
    for (i, r) in items.iter().enumerate() {
        if jprop(Some(r), "id")?.is_some_and(|v| v.is_str(id)) {
            idx = Some(i);
            break;
        }
    }
    let Some(i) = idx else { return Ok(json!({ "request": null })) };
    if !is_str_eq(items[i].get("status"), "open") {
        return Ok(json!({ "request": null }));
    }
    let mut o = items[i].spread();
    o.set("status", Jv::s(status));
    o.set("resolvedBy", Jv::s(by));
    o.set("updatedAt", Jv::s(at));
    let updated = Jv::Obj(o);
    items[i] = updated.clone();
    if !write_requests(cx, items) {
        return Ok(json!({ "request": null }));
    }
    Ok(json!({ "request": updated.text() }))
}

/// `isOptWireText`.
fn opt_wire_text(v: Option<&Jv>) -> bool {
    v.is_none() || v.and_then(u16_len).is_some_and(|n| n <= MAX_WIRE_TEXT)
}

/// TS `applyIncomingPocketMoneyRequest`: insert by id; a status change only
/// with a newer stamp not from the future, never back to open.
fn request_in(cx: &Context, ask: &mut Ask, r: &Jv) -> Run<bool> {
    if !r.truthy() || !matches!(r, Jv::Obj(_) | Jv::Arr(_)) || !wire_id(r.get("id")) || !wire_id(r.get("childId")) {
        return Ok(false);
    }
    if !opt_wire_id(r.get("createdBy")) || !opt_wire_text(r.get("text")) || !opt_wire_id(r.get("resolvedBy")) {
        return Ok(false);
    }
    let amount = r.get("amountCents");
    if amount.is_some() && !credit::is_integer(amount) {
        return Ok(false);
    }
    let kind = r.get("kind");
    if !is_str_eq(kind, "wish") && !is_str_eq(kind, "cash") {
        return Ok(false);
    }
    let status = r.get("status");
    if !["open", "done", "declined"].iter().any(|s| is_str_eq(status, s)) {
        return Ok(false);
    }
    let short = |k: &str| r.get(k).and_then(|v| v.as_str()).is_some_and(|s| s.len() <= 64);
    if !short("createdAt") || !short("updatedAt") {
        return Ok(false);
    }
    let cash = is_str_eq(kind, "cash");
    if cash && (!credit::is_integer(amount) || credit::to_number(amount) <= 0.0) {
        return Ok(false);
    }
    let mut items = list(cx, &keys::AREGOLAND_POCKET_MONEY_REQUESTS);
    if cash && credit::to_number(amount) > MAX_CENTS {
        return Ok(false);
    }
    let mut idx = None;
    for (i, x) in items.iter().enumerate() {
        if jprop(Some(x), "id")?.is_some_and(|v| r.get("id").is_some_and(|id| id.strict_eq(v))) {
            idx = Some(i);
            break;
        }
    }
    let Some(i) = idx else {
        let mut o = Jv::obj();
        for k in ["id", "childId", "kind", "status", "createdBy", "createdAt", "updatedAt", "text", "amountCents", "resolvedBy"] {
            if let Some(v) = r.get(k) {
                o.set(k, v.clone());
            }
        }
        items.push(Jv::Obj(o));
        return Ok(write_requests(cx, items));
    };
    let now = cx.clock.now() as f64;
    let acceptable = stamp::acceptable(ask, r.get("updatedAt"), now);
    ask.check()?;
    if !acceptable {
        return Ok(false);
    }
    let local = items[i].clone();
    let local_at = stamp::ms(ask, local.get("updatedAt"), now);
    let remote_at = stamp::ms(ask, r.get("updatedAt"), now);
    ask.check()?;
    if remote_at <= local_at {
        return Ok(false);
    }
    if !is_str_eq(local.get("status"), "open") && is_str_eq(status, "open") {
        return Ok(false);
    }
    let mut o = local.spread();
    o.set("status", status.cloned().unwrap_or(Jv::Null));
    // `resolvedBy: r.resolvedBy` — `undefined` is not written.
    match r.get("resolvedBy") {
        Some(v) => o.set("resolvedBy", v.clone()),
        None => {
            o.remove("resolvedBy");
        }
    }
    o.set("updatedAt", r.get("updatedAt").cloned().unwrap_or(Jv::Null));
    items[i] = Jv::Obj(o);
    Ok(write_requests(cx, items))
}

/// A line's queue as the web hands it in: a list, `[]` for anything else
/// (4350d: the core no longer reads or writes `aregoland_pocket_money_pending_<room>`).
fn pending(queue: &str) -> Vec<Jv> {
    match Jv::parse(queue) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `pendingSlotKey`: a config per child, a record or a request per id.
fn slot_key(p: &Jv) -> Result<Vec<u16>, CoreError> {
    let kind = jprop(Some(p), "kind")?;
    let (tag, body, member) = if is_str_eq(kind, "config") {
        ("c:", "config", "childId")
    } else if is_str_eq(kind, "entry") {
        ("e:", "entry", "id")
    } else {
        ("r:", "request", "id")
    };
    let mut out: Vec<u16> = tag.encode_utf16().collect();
    out.extend(js_text(jprop(jprop(Some(p), body)?, member)?));
    Ok(out)
}

/// `pendingStampOf`: the stamp that was sent — a record's `updatedAt ?? createdAt`,
/// a request's `updatedAt`, a config's stamp with its `carried` by content.
fn stamp_of(p: &Jv) -> Result<Option<Jv>, CoreError> {
    let kind = jprop(Some(p), "kind")?;
    if is_str_eq(kind, "entry") {
        let e = jprop(Some(p), "entry")?;
        return Ok(match jprop(e, "updatedAt")? {
            None | Some(Jv::Null) => jprop(e, "createdAt")?.cloned(),
            Some(u) => Some(u.clone()),
        });
    }
    if is_str_eq(kind, "request") {
        return Ok(jprop(jprop(Some(p), "request")?, "updatedAt")?.cloned());
    }
    let c = jprop(Some(p), "config")?;
    let carried = match jprop(c, "carried")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(crate::cards::cooking::jsx::type_err()),
    };
    let mut parts: Vec<Vec<u16>> = Vec::new();
    for x in &carried {
        let mut t = js_text(jprop(Some(x), "date")?);
        t.push(u16::from(b'|'));
        t.extend(js_text(jprop(Some(x), "id")?));
        t.push(u16::from(b'|'));
        t.extend(js_text(jprop(Some(x), "amountCents")?));
        parts.push(t);
    }
    let mut out = js_text(jprop(c, "updatedAt")?);
    out.push(u16::from(b'#'));
    out.extend(parts.join(&u16::from(b',')));
    Ok(Some(Jv::Str(out)))
}
