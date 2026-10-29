//! Budget mode (11.23), moved from `src/app/lib/group-budget.ts` (4004a): an
//! optional personal allowance per GROUP MEMBER — a plain cash book like
//! pocket money, NO real money. Every member sets their OWN allowance;
//! personal expenses run off it, the rest is „noch frei". For family and
//! normal groups alike.
//!
//! On pocket money's credit rules (`credit.rs`): the same credit schedule
//! with its history, and the same three layers against a double credit,
//! from „per child" to „per member":
//!  1. a FIXED credit id `gb-<groupId>-<memberDeviceId>-<date>`;
//!  2. a day counts ONCE — carried, closed periods, running period, the
//!     first hit wins. The cut: every change sets `startDate` to TODAY and
//!     closes the config before up to today in `history`;
//!  3. credits NEVER travel as rows — every device computes them from the
//!     config. Only the CONFIG (with its history, only from its owner) and
//!     the EXPENSES go over the line.
//!
//! Authority: every member owns ONLY their own budget. A received packet
//! counts only when its sender is account-bound to `memberDeviceId`, and a
//! known row changes only under its stored owner, group and kind.
//!
//! What lives here: the config map `aregoland_budget_config` and the ledger
//! `aregoland_budget_ledger` (read through the shelf, written whole — no
//! cap, the quota of 3000 live rows per member and group instead), their
//! readers (a config, the configs of a group and of all, the ledger with
//! its computed credits, the balance, the count, the expenses for the
//! distributor), the own writers (set a config, migrate the stored credits
//! into `carried`, add and remove an expense), the receive rules
//! (`applyIncomingBudgetConfig`, `applyIncomingBudgetEntry`,
//! `applyReceivedBudgetItem`, `applySyncedBudgetItem`, covered, malformed),
//! a group's local clean-up and move (the credit ids re-derived) and the
//! local drops of a removal note from my own device.
//!
//! What stays on the web (`group-budget.ts`): the events, the expense ids
//! (`rid("gbe")`, asked through [`Ask::rid`] where the code drew one), the
//! LOCAL calendar day (`today()`, handed in), the distributor's pots and
//! mirror, the outgoing send event, who is a member of the group
//! (`isBudgetSenderMember`), the pending queues per line and their slots.

use serde_json::{json, Value};

use super::area;
use super::ask::{Ask, Halt, Run};
use super::credit::{self, ByKey};
use super::stamp;
use crate::cards::cooking::jsx::{self, Lit};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// Most cents of a config per due day.
const MAX_AMOUNT_CENTS: f64 = 100_000.0;
/// 2950f: most cents of ONE expense, the same bound on both sides.
const MAX_EXPENSE_CENTS: f64 = 1_000_000.0;
/// The random band of the EXPENSES — apart from the fixed `gb-` credit ids.
const EXPENSE_ID_PREFIX: &str = "gbe-";
/// The band of the credits (and of `carried`).
const CREDIT_ID_PREFIX: &str = "gb-";
/// 2950b: live rows ONE member may hold in ONE group (received; the own
/// entry checks the same bound). My own devices are exempt.
const MAX_INCOMING_ENTRIES_PER_MEMBER: usize = 3000;
/// 4004d: the lengths a config or an expense may carry (UTF-16 units) — ids
/// as the other circle parts (`area::ID_MAX`), the note as the Pinnwand's
/// text, a stamp as long as any date text needs.
const NOTE_MAX: usize = 2000;
const STAMP_MAX: usize = 64;

/// 4004d: a text member longer than `max` (absent or not a text passes —
/// the form rules decide those).
fn too_long(v: Option<&Jv>, max: usize) -> bool {
    matches!(v, Some(Jv::Str(s)) if s.len() > max)
}

/// 4004d: the texts of a config or an expense within their lengths.
fn within_lengths(v: &Jv) -> bool {
    let f = |k: &str| jsx::get(Some(v), k);
    !["id", "groupId", "memberDeviceId"].iter().any(|k| too_long(f(k), area::ID_MAX))
        && !too_long(f("note"), NOTE_MAX)
        && !["createdAt", "updatedAt", "startDate"].iter().any(|k| too_long(f(k), STAMP_MAX))
}

/// What `toISOString` gives for 0 (`isBudgetItemMalformed`).
const EPOCH_ISO: &str = "1970-01-01T00:00:00.000Z";

/// The names every JavaScript object answers through `Object.prototype` (`key in map`).
const OBJECT_PROTO_NAMES: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

#[derive(Debug, Clone)]
pub enum BudgetQuery {
    /// `getBudgetConfig(groupId, memberDeviceId)` (JSON text).
    Get { group_id: String, member: String },
    /// `listBudgetConfigs(groupId)` (JSON text).
    List { group_id: String },
    /// `listAllBudgetConfigs()` (JSON text) — also the distributor's state.
    ListAll,
    /// `budgetCount(groupId)`.
    Count { group_id: String },
    /// The ledger's expenses (JSON text) — the distributor's state and backfill.
    Expenses,
    /// `loadBudgetLedger(groupId, memberDeviceId, at)` (JSON text).
    Ledger { group_id: String, member: String, at: String, answers: Option<Value> },
    /// `budgetBalanceCents(groupId, memberDeviceId, at)`.
    Balance { group_id: String, member: String, at: String, answers: Option<Value> },
    /// `isBudgetItemCovered(kind, item)`.
    Covered { kind: String, item: Option<String>, answers: Option<Value> },
    /// `isBudgetItemMalformed(kind, item)` (`isBudgetEntryMalformed` is kind `entry`).
    Malformed { kind: String, item: Option<String>, answers: Option<Value> },
}

#[derive(Debug, Clone)]
pub enum BudgetAction {
    /// `setBudgetConfig(input)` with the web's day.
    Set { input: Option<String>, today: String, answers: Option<Value> },
    /// `migrateBudgetConfig(groupId, memberDeviceId)`.
    Migrate { group_id: String, member: String, answers: Option<Value> },
    /// `addBudgetExpense(input)` with the web's day; its id is asked (`rid`).
    Add { input: Option<String>, today: String, answers: Option<Value> },
    /// `removeBudgetExpense(id, ownerDeviceId)` (both as JSON text).
    Remove { id: Option<String>, owner: Option<String>, answers: Option<Value> },
    /// `applyReceivedBudgetItem(kind, item, senderDeviceId)` without the mirror.
    Receive { kind: String, item: Option<String>, sender: String, answers: Option<Value> },
    /// `applySyncedBudgetItem(kind, item)`.
    Synced { kind: String, item: Option<String>, answers: Option<Value> },
    /// `applyIncomingBudgetConfig(item)` / `applyIncomingBudgetEntry(item, own)`
    /// on their own (no sender binding — the caller's).
    Incoming { kind: String, item: Option<String>, own: bool, answers: Option<Value> },
    /// The record half of `removeGroupBudgetLocal(groupId)`.
    RemoveGroup { group_id: String, answers: Option<Value> },
    /// The record half of `moveGroupBudgetLocal(from, to)`.
    Move { from: String, to: String, answers: Option<Value> },
    /// `dropBudgetConfigLocal(key)` — a removal note from my own device.
    DropConfig { key: String, answers: Option<Value> },
    /// `dropBudgetEntryLocal(id)` (JSON text).
    DropEntry { id: Option<String>, answers: Option<Value> },
}

impl BudgetQuery {
    pub fn parse(v: Value) -> Result<BudgetQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "groupBudget question")?;
        let q = match q.as_str() {
            "get" => BudgetQuery::Get { group_id: m.string("groupId")?, member: m.string("memberDeviceId")? },
            "list" => BudgetQuery::List { group_id: m.string("groupId")? },
            "listAll" => BudgetQuery::ListAll,
            "count" => BudgetQuery::Count { group_id: m.string("groupId")? },
            "expenses" => BudgetQuery::Expenses,
            "ledger" => BudgetQuery::Ledger { group_id: m.string("groupId")?, member: m.string("memberDeviceId")?, at: m.string("at")?, answers: m.value("answers") },
            "balance" => BudgetQuery::Balance { group_id: m.string("groupId")?, member: m.string("memberDeviceId")?, at: m.string("at")?, answers: m.value("answers") },
            "covered" => BudgetQuery::Covered { kind: m.string("kind")?, item: m.opt_string("item")?, answers: m.value("answers") },
            "malformed" => BudgetQuery::Malformed { kind: m.string("kind")?, item: m.opt_string("item")?, answers: m.value("answers") },
            other => return Err(format!("groupBudget question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl BudgetAction {
    pub fn parse(v: Value) -> Result<BudgetAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "groupBudget action")?;
        let a = match op.as_str() {
            "set" => BudgetAction::Set { input: m.opt_string("input")?, today: m.string("today")?, answers: m.value("answers") },
            "migrate" => BudgetAction::Migrate { group_id: m.string("groupId")?, member: m.string("memberDeviceId")?, answers: m.value("answers") },
            "add" => BudgetAction::Add { input: m.opt_string("input")?, today: m.string("today")?, answers: m.value("answers") },
            "remove" => BudgetAction::Remove { id: m.opt_string("id")?, owner: m.opt_string("owner")?, answers: m.value("answers") },
            "receive" => BudgetAction::Receive { kind: m.string("kind")?, item: m.opt_string("item")?, sender: m.string("sender")?, answers: m.value("answers") },
            "synced" => BudgetAction::Synced { kind: m.string("kind")?, item: m.opt_string("item")?, answers: m.value("answers") },
            "incoming" => BudgetAction::Incoming { kind: m.string("kind")?, item: m.opt_string("item")?, own: m.bool("own")?, answers: m.value("answers") },
            "removeGroup" => BudgetAction::RemoveGroup { group_id: m.string("groupId")?, answers: m.value("answers") },
            "move" => BudgetAction::Move { from: m.string("from")?, to: m.string("to")?, answers: m.value("answers") },
            "dropConfig" => BudgetAction::DropConfig { key: m.string("key")?, answers: m.value("answers") },
            "dropEntry" => BudgetAction::DropEntry { id: m.opt_string("id")?, answers: m.value("answers") },
            other => return Err(format!("groupBudget action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

fn now_of(cx: &Context) -> f64 {
    cx.clock.now() as f64
}

fn iso_now(now: f64) -> Jv {
    Jv::s(&crate::js::iso(now as i64))
}

// ── The store ───────────────────────────────────────────────────────────────

/// `readConfigs()`: the stored object, `{}` for anything else.
fn read_configs(cx: &Context) -> JsObject<Jv> {
    let text = jsx::read(cx, &keys::AREGOLAND_BUDGET_CONFIG).unwrap_or_else(|| "{}".into());
    match Jv::parse(&text) {
        Some(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

/// `writeConfigs(map)`: `false` = the configs lie NOWHERE (1409g, 2950c).
fn write_configs(cx: &Context, ask: &Ask, map: &JsObject<Jv>) -> Run<bool> {
    ask.check()?;
    Ok(jsx::place(cx, &keys::AREGOLAND_BUDGET_CONFIG, &Jv::Obj(map.clone()).text()))
}

/// `readLedger()`.
fn read_ledger(cx: &Context) -> Vec<Jv> {
    jsx::read_list(cx, &keys::AREGOLAND_BUDGET_LEDGER)
}

/// `writeLedger(all)` — no cap (see the quota).
fn write_ledger(cx: &Context, ask: &Ask, all: &[Jv]) -> Run<bool> {
    ask.check()?;
    Ok(jsx::place(cx, &keys::AREGOLAND_BUDGET_LEDGER, &Jv::Arr(all.to_vec()).text()))
}

/// `budgetConfigKey(groupId, memberDeviceId)`.
fn config_key(g: Option<&Jv>, m: Option<&Jv>) -> String {
    let mut k = jsx::to_js_string(g);
    k.push(b':' as u16);
    k.extend(jsx::to_js_string(m));
    lossy(&k)
}

/// `budgetCreditIdFor(groupId, memberDeviceId, date)`.
fn credit_id(g: Option<&Jv>, m: Option<&Jv>, date: Option<&Jv>) -> Jv {
    let mut s = u16s(CREDIT_ID_PREFIX);
    s.extend(jsx::to_js_string(g));
    s.push(b'-' as u16);
    s.extend(jsx::to_js_string(m));
    s.push(b'-' as u16);
    s.extend(jsx::to_js_string(date));
    Jv::Str(s)
}

/// `readConfigs()[key] ?? null`.
fn config_of(map: &JsObject<Jv>, g: Option<&Jv>, m: Option<&Jv>) -> Jv {
    map.get(&config_key(g, m)).cloned().unwrap_or(Jv::Null)
}

/// `liveEntriesOf(ledger, groupId, memberDeviceId)` (2950b).
fn live_entries_of(ledger: &[Jv], g: Option<&Jv>, m: Option<&Jv>) -> Result<usize, CoreError> {
    let mut n = 0;
    for x in ledger {
        let f = |k: &str| jsx::prop(Some(x), k);
        if jsx::same(f("groupId")?, g) && jsx::same(f("memberDeviceId")?, m) && !jsx::truthy(f("deleted")?) {
            n += 1;
        }
    }
    Ok(n)
}

/// `Object.values(map).filter((c) => c.groupId === groupId)`.
fn list_group(map: &JsObject<Jv>, g: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for (_, c) in map.iter() {
        if jsx::same(jsx::prop(Some(c), "groupId")?, Some(g)) {
            out.push(c.clone());
        }
    }
    Ok(out)
}

// ── The config ──────────────────────────────────────────────────────────────

fn int_in(v: Option<&Jv>, lo: f64, hi: f64) -> bool {
    credit::is_integer(v) && matches!(v, Some(Jv::Num(n)) if *n >= lo && *n <= hi)
}

fn non_empty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

/// `isValidConfigShape(c)`: whole cents, whole days (2950f), a stamp that is
/// a time and not too far ahead (2950c), a history of the right shape.
fn valid_config_shape(ask: &mut Ask, c: Option<&Jv>, now: f64) -> bool {
    let Some(c) = c.filter(|c| c.truthy()) else { return false };
    let f = |k: &str| jsx::get(Some(c), k);
    if !non_empty_str(f("groupId")) || !non_empty_str(f("memberDeviceId")) || !within_lengths(c) {
        return false;
    }
    if !int_in(f("amountCents"), 0.0, MAX_AMOUNT_CENTS) {
        return false;
    }
    let weekly = f("rhythm").is_some_and(|r| r.is_str("weekly"));
    if !weekly && !f("rhythm").is_some_and(|r| r.is_str("monthly")) {
        return false;
    }
    if weekly && !int_in(f("weekday"), 0.0, 6.0) {
        return false;
    }
    if !weekly && !int_in(f("dayOfMonth"), 1.0, 28.0) {
        return false;
    }
    if !credit::is_calendar_date(f("startDate")) || !matches!(f("active"), Some(Jv::Bool(_))) {
        return false;
    }
    if !stamp::acceptable(ask, f("updatedAt"), now) {
        return false;
    }
    credit::valid_history(c, CREDIT_ID_PREFIX)
}

/// `storedCreditsOf(groupId, memberDeviceId)`: the STORED credit rows of a
/// member — the legacy only.
fn stored_credits_of(ledger: &[Jv], g: Option<&Jv>, m: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for e in ledger {
        let f = |k: &str| jsx::prop(Some(e), k);
        if f("kind")?.is_some_and(|k| k.is_str("credit")) && jsx::same(f("groupId")?, g) && jsx::same(f("memberDeviceId")?, m) && !jsx::truthy(f("deleted")?) {
            out.push(e.clone());
        }
    }
    Ok(out)
}

/// `Math.min(MAX, Math.max(0, Math.round(n)))` — since 4004d only over a finite number of at least 0.
fn clamp_amount(v: Option<&Jv>) -> f64 {
    let r = credit::round(credit::to_number(v));
    if r.is_nan() {
        return f64::NAN;
    }
    let r = if r > 0.0 { r } else { 0.0 };
    r.min(MAX_AMOUNT_CENTS)
}

/// `setBudgetConfig(input)`: my own allowance set or changed. THE CUT:
/// `startDate` is always today — a changed amount counts from now, never
/// back; the config before is closed up to today in `history` (the others
/// only hold the newest version and must compute the credits before from it).
fn set(cx: &Context, ask: &mut Ask, input: Option<&Jv>, today: &Jv, now: f64) -> Run<Value> {
    let g = jsx::prop(input, "groupId")?.cloned();
    let m = jsx::prop(input, "memberDeviceId")?.cloned();
    let i = |k: &str| jsx::get(input, k);
    // 4004d: the amount is a real finite number of at least 0 — `-5`,
    // `null` or a text are refused, not stored as 0 (above the most it is
    // still capped).
    if !matches!(i("amountCents"), Some(Jv::Num(n)) if n.is_finite() && *n >= 0.0) {
        return Ok(Value::Null);
    }
    let prev = config_of(&read_configs(cx), g.as_ref(), m.as_ref());
    let (history, carried) = if prev.truthy() {
        let stored = stored_credits_of(&read_ledger(cx), g.as_ref(), m.as_ref())?;
        let root = credit::history_root(&prev)?;
        let legacy = credit::legacy_carried(ask, &stored, root.as_ref())?;
        credit::close(ask, &prev, today, legacy)?
    } else {
        (Vec::new(), Vec::new())
    };
    let weekly = i("rhythm").is_some_and(|r| r.is_str("weekly"));
    let or_one = |v: Option<&Jv>| match v {
        None | Some(Jv::Null) => Jv::Num(1.0),
        Some(x) => x.clone(),
    };
    let mut c = Lit::new();
    c.set("groupId", g);
    c.set("memberDeviceId", m);
    c.set("amountCents", Some(Jv::Num(clamp_amount(i("amountCents")))));
    c.set("rhythm", Some(Jv::s(if weekly { "weekly" } else { "monthly" })));
    if weekly {
        c.set("weekday", Some(or_one(i("weekday"))));
    } else {
        c.set("dayOfMonth", Some(or_one(i("dayOfMonth"))));
    }
    c.set("startDate", Some(credit::start_after_history(&history, today)));
    c.set("active", Some(Jv::Bool(!jsx::same(i("active"), Some(&Jv::Bool(false))))));
    c.set("updatedAt", Some(iso_now(now)));
    c.set("history", Some(Jv::Arr(history)));
    c.set("carried", Some(Jv::Arr(carried)));
    let config = c.done();
    if !valid_config_shape(ask, Some(&config), now) {
        return Ok(Value::Null);
    }
    let mut map = read_configs(cx);
    map.set(&config_key(config.get("groupId"), config.get("memberDeviceId")), config.clone());
    // Stored first, then announced (1409g): the caller fans the return out.
    if !write_configs(cx, ask, &map)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(config.text()))
}

/// `(config.carried ?? [])` and its `[i]` as JavaScript reads them.
fn element(v: &Jv, i: usize) -> Option<Jv> {
    match v {
        Jv::Arr(a) => a.get(i).cloned(),
        Jv::Str(s) => s.get(i).map(|u| Jv::Str(vec![*u])),
        _ => None,
    }
}

/// `migrateBudgetConfig(groupId, memberDeviceId)`: the legacy lifted into
/// the history and a version lifted too poorly healed (11.14, 1889d) — the
/// stored credits up to the history's beginning UNITED with `carried`.
/// The heal's stamp is bound to its predecessor, not to the clock (1889y):
/// `updatedAt + 1 ms`. `null` = nothing to do, or not stored.
fn migrate(cx: &Context, ask: &mut Ask, g: &Jv, m: &Jv, now: f64) -> Run<Value> {
    let config = config_of(&read_configs(cx), Some(g), Some(m));
    if !config.truthy() {
        return Ok(Value::Null);
    }
    let f = |k: &str| jsx::get(Some(&config), k);
    let own = match f("carried") {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(c) => c.clone(),
    };
    let stored = stored_credits_of(&read_ledger(cx), Some(g), Some(m))?;
    let root = credit::history_root(&config)?;
    let legacy = credit::legacy_carried(ask, &stored, root.as_ref())?;
    let carried = credit::merge_carried(ask, credit::spread_two(Some(&own), legacy)?)?;
    let own_len = match &own {
        Jv::Arr(a) => Some(a.len()),
        Jv::Str(s) => Some(s.len()),
        _ => None,
    };
    let unchanged = own_len == Some(carried.len())
        && carried.iter().enumerate().all(|(i, c)| match element(&own, i) {
            Some(o) if o.truthy() => {
                let (of, cf) = (|k: &str| jsx::get(Some(&o), k), |k: &str| jsx::get(Some(c), k));
                jsx::same(of("id"), cf("id")) && jsx::same(of("date"), cf("date")) && jsx::same(of("amountCents"), cf("amountCents"))
            }
            _ => false,
        });
    if f("history").is_some() && unchanged {
        return Ok(Value::Null);
    }
    let mut o = Lit::new();
    o.spread(Some(&config));
    o.set("history", Some(match f("history") {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(h) => h.clone(),
    }));
    o.set("carried", Some(Jv::Arr(carried)));
    // `new Date((Date.parse(config.updatedAt) || 0) + 1).toISOString()`
    let parsed = ask.date_parse(&jsx::to_js_string(f("updatedAt"))).unwrap_or(f64::NAN);
    let base = if parsed.is_nan() { 0.0 } else { parsed };
    let at = credit::iso_string(base + 1.0).ok_or_else(credit::range_err)?;
    o.set("updatedAt", Some(Jv::s(&at)));
    let migrated = o.done();
    if !valid_config_shape(ask, Some(&migrated), now) {
        return Ok(Value::Null);
    }
    let mut map = read_configs(cx);
    map.set(&config_key(Some(g), Some(m)), migrated.clone());
    if !write_configs(cx, ask, &map)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(migrated.text()))
}

/// `applyIncomingBudgetConfig(raw)`: a foreign config by LWW over
/// `updatedAt`, `carried` united (`mergeIncomingSchedule`, 1889d) — a
/// poorer version never wins over a richer one.
fn apply_incoming_config(cx: &Context, ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Run<bool> {
    if !valid_config_shape(ask, raw, now) {
        return Ok(false);
    }
    let c = raw.expect("a valid shape is a value");
    let mut map = read_configs(cx);
    let key = config_key(c.get("groupId"), c.get("memberDeviceId"));
    // 2950c: a stamp lying here from before 2950 that is no time or lies far
    // ahead counts as the oldest — the next real change heals the frozen config.
    let local = match map.get(&key) {
        Some(l) if l.truthy() && stamp::ms(ask, jsx::get(Some(l), "updatedAt"), now) == 0.0 => {
            let mut o = Lit::new();
            o.spread(Some(l));
            o.set("updatedAt", Some(Jv::s("")));
            Some(o.done())
        }
        other => other.cloned(),
    };
    let Some(next) = credit::merge_incoming(ask, local.as_ref(), c, now)? else { return Ok(false) };
    map.set(&key, next);
    write_configs(cx, ask, &map) // not stored ⇒ not taken
}

// ── The ledger ──────────────────────────────────────────────────────────────

/// `budgetCredits(groupId, memberDeviceId, at)`: the credits that count —
/// computed on every device, for the OTHER members too. With a history all
/// come from the config; without (legacy) the stored ones once per day plus
/// the open days of the running period.
fn budget_credits(ask: &mut Ask, map: &JsObject<Jv>, ledger: &[Jv], g: &Jv, m: &Jv, at: &Jv) -> Result<Vec<Jv>, CoreError> {
    let config = config_of(map, Some(g), Some(m));
    let mut stored = stored_credits_of(ledger, Some(g), Some(m))?;
    credit::locale_sort(ask, &mut stored, &|v| jsx::get(Some(v), "id").cloned(), false)?;
    let mut by_date = ByKey::default();
    for e in stored {
        let d = jsx::get(Some(&e), "date").cloned();
        if !by_date.has(d.as_ref()) {
            by_date.set(d.as_ref(), e);
        }
    }
    if !config.truthy() {
        return Ok(by_date.values);
    }
    let to_entry = |id: Option<&Jv>, date: Option<&Jv>, amount: Option<&Jv>| {
        let mut created = jsx::to_js_string(date);
        created.extend(u16s("T00:00:00.000Z"));
        let mut o = Lit::new();
        o.set("id", id.cloned());
        o.set("groupId", Some(g.clone()));
        o.set("memberDeviceId", Some(m.clone()));
        o.set("kind", Some(Jv::s("credit")));
        o.set("amountCents", amount.cloned());
        o.set("date", date.cloned());
        o.set("createdAt", Some(Jv::Str(created)));
        o.done()
    };
    let id_for = |date: &[u16]| credit_id(Some(g), Some(m), Some(&Jv::Str(date.to_vec())));
    if jsx::get(Some(&config), "history").is_some() {
        let credits = credit::scheduled(ask, &config, &id_for, at)?;
        return Ok(credits.iter().map(|c| to_entry(c.get("id"), c.get("date"), c.get("amountCents"))).collect());
    }
    let amount = config.get("amountCents").cloned();
    for date in credit::due_dates(ask, &config, Some(at))? {
        let d = Jv::Str(date);
        if !by_date.has(Some(&d)) {
            let e = to_entry(Some(&id_for(d.as_str().unwrap_or_default())), Some(&d), amount.as_ref());
            by_date.set(Some(&d), e);
        }
    }
    Ok(by_date.values)
}

/// `b.date + b.createdAt`.
fn sort_key(e: &Jv) -> Jv {
    credit::add(jsx::get(Some(e), "date"), jsx::get(Some(e), "createdAt"))
}

/// `loadBudgetLedger(groupId, memberDeviceId, at)`: a member's expenses and
/// computed credits, newest first.
fn ledger_of(cx: &Context, ask: &mut Ask, g: &Jv, m: &Jv, at: &Jv) -> Result<Vec<Jv>, CoreError> {
    let ledger = read_ledger(cx);
    let mut out = Vec::new();
    for e in &ledger {
        let f = |k: &str| jsx::prop(Some(e), k);
        if jsx::same(f("groupId")?, Some(g)) && jsx::same(f("memberDeviceId")?, Some(m)) && !jsx::truthy(f("deleted")?) && !f("kind")?.is_some_and(|k| k.is_str("credit")) {
            out.push(e.clone());
        }
    }
    out.extend(budget_credits(ask, &read_configs(cx), &ledger, g, m, at)?);
    // `(b.date + b.createdAt).localeCompare(a.date + a.createdAt)`
    credit::locale_sort(ask, &mut out, &|v| Some(sort_key(v)), true)?;
    Ok(out)
}

/// `budgetBalanceCents(…)`: credits − expenses in cents, added as
/// JavaScript adds (a stored amount that is text turns the sum into text).
fn balance(list: &[Jv]) -> Jv {
    let mut sum = Jv::Num(0.0);
    for e in list {
        let kind = jsx::get(Some(e), "kind");
        let amount = jsx::get(Some(e), "amountCents");
        // 4004d: an amount that is no number (a stored text) is skipped, as
        // the debt overview does — the balance stays a number.
        if !matches!(amount, Some(Jv::Num(_))) {
            continue;
        }
        if kind.is_some_and(|k| k.is_str("credit")) {
            sum = credit::add(Some(&sum), amount);
        } else if kind.is_some_and(|k| k.is_str("expense")) {
            sum = Jv::Num(credit::to_number(Some(&sum)) - credit::to_number(amount));
        }
    }
    sum
}

/// `addBudgetExpense(input)`: my own expense against my own allowance, the
/// row for the fan-out — or `null` (bounds, quota, not stored).
fn add_expense(cx: &Context, ask: &mut Ask, input: Option<&Jv>, today: &Jv, now: f64) -> Run<Value> {
    // 4004d: a real finite number — no text, no list (`Math.round` took them).
    let Some(Jv::Num(raw)) = jsx::prop(input, "amountCents")?.cloned() else { return Ok(Value::Null) };
    let amount = credit::round(raw);
    // 2950f: the same bounds as on receipt.
    if !credit::is_safe_integer(amount) || amount <= 0.0 || amount > MAX_EXPENSE_CENTS {
        return Ok(Value::Null);
    }
    let Some(id) = ask.rid("gbe") else { return Err(Halt::Need) };
    let i = |k: &str| jsx::get(input, k);
    // `input.note?.trim() || undefined`
    let note = match i("note") {
        None | Some(Jv::Null) => None,
        Some(Jv::Str(s)) => Some(text::trim(s).to_vec()).filter(|t: &U16| !t.is_empty()).map(Jv::Str),
        Some(_) => return Err(jsx::type_err().into()),
    };
    let at = iso_now(now);
    let mut e = Lit::new();
    e.set("id", Some(Jv::Str(id)));
    e.set("groupId", i("groupId").cloned());
    e.set("memberDeviceId", i("memberDeviceId").cloned());
    e.set("kind", Some(Jv::s("expense")));
    e.set("amountCents", Some(Jv::Num(amount)));
    e.set("date", Some(today.clone()));
    e.set("note", note);
    e.set("createdAt", Some(at.clone()));
    e.set("updatedAt", Some(at));
    let entry = e.done();
    // 4004d: what this device stores, every member takes — the same lengths.
    if !within_lengths(&entry) {
        return Ok(Value::Null);
    }
    let mut ledger = read_ledger(cx);
    if live_entries_of(&ledger, entry.get("groupId"), entry.get("memberDeviceId"))? >= MAX_INCOMING_ENTRIES_PER_MEMBER {
        return Ok(Value::Null);
    }
    ledger.push(entry.clone());
    if !write_ledger(cx, ask, &ledger)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(entry.text()))
}

/// `removeBudgetExpense(id, ownerDeviceId)`: my OWN expense taken back
/// (tombstone, LWW). The id alone gives no authority — the owner must match.
fn remove_expense(cx: &Context, ask: &mut Ask, id: Option<&Jv>, owner: Option<&Jv>, now: f64) -> Run<Value> {
    let mut ledger = read_ledger(cx);
    let Some(i) = area::find_index(&ledger, id)? else { return Ok(Value::Null) };
    let local = &ledger[i];
    if !jsx::get(Some(local), "kind").is_some_and(|k| k.is_str("expense")) || !jsx::same(jsx::get(Some(local), "memberDeviceId"), owner) {
        return Ok(Value::Null);
    }
    // 4004d: an expense already removed is not stamped again.
    if jsx::truthy(jsx::get(Some(local), "deleted")) {
        return Ok(Value::Null);
    }
    let mut o = Lit::new();
    o.spread(Some(local));
    o.set("deleted", Some(Jv::Bool(true)));
    o.set("updatedAt", Some(iso_now(now)));
    let next = o.done();
    ledger[i] = next.clone();
    if !write_ledger(cx, ask, &ledger)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(next.text()))
}

/// `isBudgetEntryMalformed(raw)` (2950f): can NO try ever take this row?
/// Whole cents above 0 up to [`MAX_EXPENSE_CENTS`], a real day, a stamp that
/// is a time. A stamp from the FUTURE is not broken — it is taken later.
fn entry_malformed(ask: &mut Ask, raw: Option<&Jv>) -> bool {
    let Some(e) = raw.filter(|e| e.truthy() && matches!(e, Jv::Obj(_) | Jv::Arr(_))) else { return true };
    let f = |k: &str| jsx::get(Some(e), k);
    let Some(Jv::Str(id)) = f("id") else { return true };
    if id.is_empty() || !non_empty_str(f("groupId")) || !non_empty_str(f("memberDeviceId")) || !within_lengths(e) {
        return true;
    }
    if !f("kind").is_some_and(|k| k.is_str("expense")) || !id.starts_with(&u16s(EXPENSE_ID_PREFIX)) {
        return true;
    }
    match f("amountCents") {
        Some(Jv::Num(n)) if credit::is_safe_integer(*n) && *n > 0.0 && *n <= MAX_EXPENSE_CENTS => {}
        _ => return true,
    }
    if !credit::is_calendar_date(f("date")) {
        return true;
    }
    match f("updatedAt") {
        None => false,
        Some(Jv::Str(s)) => !ask.date_parse(s).is_some_and(f64::is_finite),
        Some(_) => true,
    }
}

/// `applyIncomingBudgetEntry(raw, fromOwnDevice)`: insert-only union by id;
/// the ONLY change to a known row is its tombstone (LWW over `updatedAt`).
/// CREDITS are NEVER taken (layer 3) — every device computes them; the id
/// band keeps an „expense" from addressing a credit's fixed id.
fn apply_incoming_entry(cx: &Context, ask: &mut Ask, raw: Option<&Jv>, from_own: bool, now: f64) -> Run<bool> {
    if entry_malformed(ask, raw) {
        return Ok(false);
    }
    let e = raw.expect("a well-formed row is a value");
    let f = |k: &str| jsx::get(Some(e), k);
    if f("updatedAt").is_some() && !stamp::acceptable(ask, f("updatedAt"), now) {
        return Ok(false); // 2950c: too far ahead — later
    }
    let str_or = |v: Option<&Jv>| v.filter(|x| matches!(x, Jv::Str(_))).cloned();
    let mut c = Lit::new();
    c.set("id", f("id").cloned());
    c.set("groupId", f("groupId").cloned());
    c.set("memberDeviceId", f("memberDeviceId").cloned());
    c.set("kind", Some(Jv::s("expense")));
    c.set("amountCents", f("amountCents").cloned());
    c.set("date", f("date").cloned());
    c.set("note", str_or(f("note")));
    c.set("createdAt", Some(str_or(f("createdAt")).unwrap_or_else(|| iso_now(now))));
    c.set("updatedAt", str_or(f("updatedAt")));
    let deleted = matches!(f("deleted"), Some(Jv::Bool(true)));
    if deleted {
        c.set("deleted", Some(Jv::Bool(true)));
    }
    let clean = c.done();
    let cf = |k: &str| jsx::get(Some(&clean), k);
    let mut ledger = read_ledger(cx);
    let Some(i) = area::find_index(&ledger, cf("id"))? else {
        // The quota: how many LIVE rows ONE member may hold in ONE group (2950b)
        // — not for my own devices, they are no stranger.
        if !from_own && !deleted && live_entries_of(&ledger, cf("groupId"), cf("memberDeviceId"))? >= MAX_INCOMING_ENTRIES_PER_MEMBER {
            return Ok(false);
        }
        ledger.push(clean);
        return write_ledger(cx, ask, &ledger); // not stored ⇒ not taken
    };
    // A KNOWN row changes only under its owner in the same group and kind:
    // the id SELECTS the row, it gives no authority.
    let local = ledger[i].clone();
    let lf = |k: &str| jsx::get(Some(&local), k);
    if !jsx::same(lf("groupId"), cf("groupId")) || !jsx::same(lf("memberDeviceId"), cf("memberDeviceId")) || !lf("kind").is_some_and(|k| k.is_str("expense")) {
        return Ok(false);
    }
    // 2950c: compared as a time, not as text.
    let theirs = match lf("updatedAt") {
        None | Some(Jv::Null) => lf("createdAt"),
        some => some,
    };
    if stamp::ms(ask, cf("updatedAt"), now) <= stamp::ms(ask, theirs, now) {
        return Ok(false);
    }
    // Only the mutable fields — NEVER the whole row.
    let mut o = Lit::new();
    o.spread(Some(&local));
    o.set("amountCents", cf("amountCents").cloned());
    o.set("note", cf("note").cloned());
    o.set("date", cf("date").cloned());
    o.set("updatedAt", cf("updatedAt").cloned());
    if deleted {
        o.set("deleted", Some(Jv::Bool(true)));
    }
    ledger[i] = o.done();
    write_ledger(cx, ask, &ledger)
}

/// `isBudgetItemCovered(kind, item)` (1758l): does this device already hold
/// the state the packet carries — or a newer one?
fn covered(cx: &Context, ask: &mut Ask, kind: &str, item: Option<&Jv>, now: f64) -> Result<bool, CoreError> {
    let i = |k: &str| jsx::get(item, k);
    let at = match i("updatedAt") {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    };
    if kind == "config" {
        let (Some(g @ Jv::Str(_)), Some(m @ Jv::Str(_))) = (i("groupId"), i("memberDeviceId")) else { return Ok(false) };
        let stored = config_of(&read_configs(cx), Some(g), Some(m));
        return Ok(stored.truthy() && stamp::ms(ask, jsx::get(Some(&stored), "updatedAt"), now) >= stamp::ms(ask, Some(&at), now));
    }
    for e in read_ledger(cx) {
        if !jsx::same(jsx::prop(Some(&e), "id")?, i("id")) {
            continue;
        }
        let theirs = match jsx::get(Some(&e), "updatedAt") {
            None | Some(Jv::Null) => jsx::get(Some(&e), "createdAt"),
            some => some,
        };
        if stamp::ms(ask, theirs, now) >= stamp::ms(ask, Some(&at), now) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `isBudgetItemMalformed(kind, item)` (2950b): can NO later try take this
/// packet? A stamp from the future, a foreign budget or a full quota are no
/// form error — that may change.
fn malformed(ask: &mut Ask, kind: &str, item: Option<&Jv>, now: f64) -> bool {
    if kind == "entry" {
        return entry_malformed(ask, item);
    }
    let Some(c) = item.filter(|c| c.truthy()) else { return true };
    let Some(Jv::Str(at)) = jsx::get(Some(c), "updatedAt") else { return true };
    if !ask.date_parse(at).is_some_and(f64::is_finite) {
        return true;
    }
    let mut o = Lit::new();
    o.spread(Some(c));
    o.set("updatedAt", Some(Jv::s(EPOCH_ISO)));
    !valid_config_shape(ask, Some(&o.done()), now)
}

/// `applyReceivedBudgetItem(kind, item, senderDeviceId)` without the mirror
/// (the web's): THE OWNER RULE — a packet counts only when its sender is
/// account-bound to `memberDeviceId`; nobody sets or books a foreign budget.
fn receive(cx: &Context, ask: &mut Ask, kind: &str, item: Option<&Jv>, sender: &str, now: f64) -> Run<bool> {
    let owner = jsx::get(item, "memberDeviceId");
    let Some(owner @ Jv::Str(o)) = owner else { return Ok(false) };
    if o.is_empty() {
        return Ok(false);
    }
    let sender = Jv::s(sender);
    if !owner.strict_eq(&sender) && !ask.account_proven(Some(owner), Some(&sender)) {
        return Ok(false);
    }
    match kind {
        "config" => apply_incoming_config(cx, ask, item, now),
        "entry" => apply_incoming_entry(cx, ask, item, false, now),
        _ => Ok(false),
    }
}

/// The record half of `removeGroupBudgetLocal(groupId)`: the configs of ALL
/// members and the whole book of a group — hard, without a fan-out and
/// without a tombstone (my own leaving, 11.26). Only what really left the
/// store counts as gone (2950c).
fn remove_group(cx: &Context, ask: &mut Ask, g: &str) -> Run<Value> {
    let g = Jv::s(g);
    let mut map = read_configs(cx);
    let mut touched = false;
    let mut keys_gone: Vec<String> = Vec::new();
    let entries: Vec<(String, Jv)> = map.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    for (key, config) in &entries {
        if !jsx::same(jsx::get(Some(config), "groupId"), Some(&g)) {
            continue;
        }
        map.remove(key);
        keys_gone.push(key.clone());
        touched = true;
    }
    if touched && !write_configs(cx, ask, &map)? {
        touched = false;
        keys_gone.clear();
    }
    let ledger = read_ledger(cx);
    // Only EXPENSES: credits never saw a pot (they do not travel).
    let mut gone = Vec::new();
    for e in &ledger {
        let f = |k: &str| jsx::prop(Some(e), k);
        if jsx::same(f("groupId")?, Some(&g)) && f("kind")?.is_some_and(|k| k.is_str("expense")) {
            gone.push(e.clone());
        }
    }
    let mut rest = Vec::new();
    for e in &ledger {
        if !jsx::same(jsx::prop(Some(e), "groupId")?, Some(&g)) {
            rest.push(e.clone());
        }
    }
    if rest.len() != ledger.len() {
        if write_ledger(cx, ask, &rest)? {
            touched = true;
        } else {
            gone.clear();
        }
    }
    Ok(json!({ "touched": touched, "keys": keys_gone, "gone": Jv::Arr(gone).text() }))
}

/// The record half of `moveGroupBudgetLocal(from, to)` (1414): the configs
/// and the book under a NEW id. TWO places carry the id: the config's key
/// `<groupId>:<member>` and a CREDIT's id `gb-<groupId>-<member>-<date>` —
/// stored legacy credits and the `carried` entries are re-derived, else the
/// same day stood under two ids. Expenses keep their random id. `n`: configs
/// + rows moved; `configs` / `entries`: everything under `to` afterwards,
/// for the mirror to my other devices.
fn move_group(cx: &Context, ask: &mut Ask, from: &str, to: &str) -> Run<Value> {
    let zero = || Ok(json!({ "n": 0, "configs": "[]", "entries": "[]" }));
    if from.is_empty() || to.is_empty() || from == to {
        return zero();
    }
    let (fj, tj) = (Jv::s(from), Jv::s(to));
    let mut n = 0usize;
    let mut next: JsObject<Jv> = JsObject::new();
    for (key, config) in read_configs(cx).iter() {
        if !jsx::same(jsx::get(Some(config), "groupId"), Some(&fj)) {
            // `nextConfigs["__proto__"] = config` sets the prototype, no member.
            if key != "__proto__" {
                next.set(key, config.clone());
            }
            continue;
        }
        let member = jsx::get(Some(config), "memberDeviceId");
        let mut o = Lit::new();
        o.spread(Some(config));
        o.set("groupId", Some(tj.clone()));
        if let Some(carried) = jsx::get(Some(config), "carried").filter(|c| c.truthy()) {
            let Jv::Arr(items) = carried else { return Err(jsx::type_err().into()) };
            let mut out = Vec::new();
            for c in items {
                let mut x = Lit::new();
                x.spread(Some(c));
                x.set("id", Some(credit_id(Some(&tj), member, jsx::prop(Some(c), "date")?)));
                out.push(x.done());
            }
            o.set("carried", Some(Jv::Arr(out)));
        }
        next.set(&config_key(Some(&tj), member), o.done());
        n += 1;
    }
    // 2950c: a store whose write failed did not move — 0, no mirror.
    if n > 0 && !write_configs(cx, ask, &next)? {
        n = 0;
    }
    let mut m = 0usize;
    let next_ledger: Vec<Jv> = read_ledger(cx)
        .into_iter()
        .map(|e| {
            if !jsx::same(jsx::get(Some(&e), "groupId"), Some(&fj)) {
                return e;
            }
            m += 1;
            let f = |k: &str| jsx::get(Some(&e), k);
            let id = if f("kind").is_some_and(|k| k.is_str("credit")) { Some(credit_id(Some(&tj), f("memberDeviceId"), f("date"))) } else { f("id").cloned() };
            let mut o = Lit::new();
            o.spread(Some(&e));
            o.set("groupId", Some(tj.clone()));
            o.set("id", id);
            o.done()
        })
        .collect();
    if m > 0 && !write_ledger(cx, ask, &next_ledger)? {
        m = 0;
    }
    let under_to = |v: &Jv| jsx::same(jsx::get(Some(v), "groupId"), Some(&tj));
    let configs: Vec<Jv> = if n > 0 { next.iter().map(|(_, c)| c).filter(|c| under_to(c)).cloned().collect() } else { Vec::new() };
    let entries: Vec<Jv> = if m > 0 { next_ledger.iter().filter(|e| under_to(e)).cloned().collect() } else { Vec::new() };
    Ok(json!({ "n": n + m, "configs": Jv::Arr(configs).text(), "entries": Jv::Arr(entries).text() }))
}

/// A balance as the web hands it on: a number, a text, or a non-finite
/// number by its name (JSON has none).
fn sum_value(v: Jv) -> Value {
    match v {
        Jv::Num(n) if !n.is_finite() => json!({ "nonFinite": if n.is_nan() { "NaN" } else if n > 0.0 { "Infinity" } else { "-Infinity" } }),
        Jv::Num(n) => crate::jsv::jv::num_value(n),
        other => other.to_value(),
    }
}

pub fn query(cx: &Context, q: BudgetQuery) -> Result<Value, CoreError> {
    let now = now_of(cx);
    match q {
        BudgetQuery::Get { group_id, member } => Ok(Value::String(config_of(&read_configs(cx), Some(&Jv::s(&group_id)), Some(&Jv::s(&member))).text())),
        BudgetQuery::List { group_id } => Ok(Value::String(Jv::Arr(list_group(&read_configs(cx), &Jv::s(&group_id))?).text())),
        BudgetQuery::ListAll => Ok(Value::String(Jv::Arr(read_configs(cx).iter().map(|(_, c)| c.clone()).collect()).text())),
        BudgetQuery::Count { group_id } => Ok(json!(list_group(&read_configs(cx), &Jv::s(&group_id))?.len())),
        BudgetQuery::Expenses => {
            let mut out = Vec::new();
            for e in read_ledger(cx) {
                if jsx::prop(Some(&e), "kind")?.is_some_and(|k| k.is_str("expense")) {
                    out.push(e);
                }
            }
            Ok(Value::String(Jv::Arr(out).text()))
        }
        BudgetQuery::Ledger { group_id, member, at, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = ledger_of(cx, &mut ask, &Jv::s(&group_id), &Jv::s(&member), &Jv::s(&at)).map(|l| Value::String(Jv::Arr(l).text())).map_err(Into::into);
            ask.finish(r)
        }
        BudgetQuery::Balance { group_id, member, at, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = ledger_of(cx, &mut ask, &Jv::s(&group_id), &Jv::s(&member), &Jv::s(&at)).map(|l| sum_value(balance(&l))).map_err(Into::into);
            ask.finish(r)
        }
        BudgetQuery::Covered { kind, item, answers } => {
            let item = area::value(item)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = covered(cx, &mut ask, &kind, item.as_ref(), now).map(Value::Bool).map_err(Into::into);
            ask.finish(r)
        }
        BudgetQuery::Malformed { kind, item, answers } => {
            let item = area::value(item)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = Ok(Value::Bool(malformed(&mut ask, &kind, item.as_ref(), now)));
            ask.finish(r)
        }
    }
}

/// A config, or an entry from a member (`own` false) or my own device.
fn incoming(cx: &Context, ask: &mut Ask, kind: &str, item: Option<&Jv>, own: bool, now: f64) -> Run<Value> {
    Ok(Value::Bool(match kind {
        "config" => apply_incoming_config(cx, ask, item, now)?,
        "entry" => apply_incoming_entry(cx, ask, item, own, now)?,
        _ => false,
    }))
}

pub fn act(cx: &Context, a: BudgetAction) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let answers = match &a {
        BudgetAction::Set { answers, .. }
        | BudgetAction::Migrate { answers, .. }
        | BudgetAction::Add { answers, .. }
        | BudgetAction::Remove { answers, .. }
        | BudgetAction::Receive { answers, .. }
        | BudgetAction::Synced { answers, .. }
        | BudgetAction::Incoming { answers, .. }
        | BudgetAction::RemoveGroup { answers, .. }
        | BudgetAction::Move { answers, .. }
        | BudgetAction::DropConfig { answers, .. }
        | BudgetAction::DropEntry { answers, .. } => answers.clone(),
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let ask = &mut ask;
    let r = (|| -> Run<Value> {
        match a {
            BudgetAction::Set { input, today, .. } => set(cx, ask, area::value(input)?.as_ref(), &Jv::s(&today), now),
            BudgetAction::Migrate { group_id, member, .. } => migrate(cx, ask, &Jv::s(&group_id), &Jv::s(&member), now),
            BudgetAction::Add { input, today, .. } => add_expense(cx, ask, area::value(input)?.as_ref(), &Jv::s(&today), now),
            BudgetAction::Remove { id, owner, .. } => remove_expense(cx, ask, area::value(id)?.as_ref(), area::value(owner)?.as_ref(), now),
            BudgetAction::Receive { kind, item, sender, .. } => Ok(Value::Bool(receive(cx, ask, &kind, area::value(item)?.as_ref(), &sender, now)?)),
            BudgetAction::Synced { kind, item, .. } => incoming(cx, ask, &kind, area::value(item)?.as_ref(), true, now),
            BudgetAction::Incoming { kind, item, own, .. } => incoming(cx, ask, &kind, area::value(item)?.as_ref(), own, now),
            BudgetAction::RemoveGroup { group_id, .. } => remove_group(cx, ask, &group_id),
            BudgetAction::Move { from, to, .. } => move_group(cx, ask, &from, &to),
            BudgetAction::DropConfig { key, .. } => {
                let mut map = read_configs(cx);
                if !map.contains(&key) && !OBJECT_PROTO_NAMES.contains(&key.as_str()) {
                    return Ok(Value::Bool(false));
                }
                map.remove(&key);
                Ok(Value::Bool(write_configs(cx, ask, &map)?))
            }
            BudgetAction::DropEntry { id, .. } => {
                let id = area::value(id)?;
                let ledger = read_ledger(cx);
                let mut rest = Vec::new();
                for e in &ledger {
                    if !jsx::same(jsx::prop(Some(e), "id")?, id.as_ref()) {
                        rest.push(e.clone());
                    }
                }
                if rest.len() == ledger.len() {
                    return Ok(Value::Bool(false));
                }
                Ok(Value::Bool(write_ledger(cx, ask, &rest)?))
            }
        }
    })();
    std::mem::take(ask).finish(r)
}
