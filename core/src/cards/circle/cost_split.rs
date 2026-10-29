//! Kosten teilen (11.22, block 0.1.24), moved from `src/app/lib/cost-split.ts`:
//! an overview and cash book per group — NO real money (no bank or payment
//! link). Who paid what, who took part, who owes whom. Travels only P2P to
//! the group's members (like the other areas), lies locally, never on the
//! server — no index (iron rule).
//!
//! Two kinds of item, both union by id + LWW over `updatedAt`:
//!  * an expense (amount, payer, participants, split, receipt);
//!  * a settlement — a pay-back (debtor → creditor), two-sided: the debtor
//!    says „paid" (`claimed`), the creditor confirms (`confirmed`). Only
//!    `confirmed` counts.
//!
//! Amounts are always cents. The split hands out the remainder cents
//! DETERMINISTICALLY (largest fraction first, a tie by device id), so every
//! device shows the same debts; the debt overview nets every expense and
//! every confirmed settlement into the simplified pair debts.
//!
//! What lives here: the two records `aregoland_cost_expenses` and
//! `aregoland_cost_settlements` (read through the shelf, written whole, at
//! most 2000 items per group and list, 2950b), the readers (newest first,
//! the stored name, the count, the claimed settlements), the own writers
//! (create and remove an expense; claim, confirm and retract a settlement),
//! the split and the debt overview, the receipt's questions (refusal,
//! covered), the merge for both ways in (from a member with the creator,
//! debtor and creditor rules; from my own device), the group's clean-up and
//! move of the records, and the local drop of a removal note.
//!
//! What stays on the web (`cost-split.ts`): the events, the ids
//! (`crypto.getRandomValues`, asked for through the ask loop — `rid` — where
//! the web code drew one, after the bounds), the distributor's pots, the
//! outgoing wire form (own-name gate) and its send event, who is a member of
//! the group (`isCostSenderMember`, group store + account proof), the pending
//! queues per line (the receipt queue layer).

use serde_json::{json, Value};

use super::area;
use super::ask::{Ask, Run};
use super::stamp;
use crate::cards::cooking::jsx::{self, Lit};
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// At most this many items of one group per list, live and removal marks
/// (2950b): a NEW item beyond it is refused, nothing already here goes.
const MAX_ITEMS_PER_GROUP: usize = 2000;
/// 4004d: what a MEMBER may bring stops this many items below the cap, so a
/// member who fills a group's list never blocks my own new items there.
const MEMBER_RESERVE: usize = 100;
/// 4004d: the lengths a received or own item may carry (UTF-16 units, as
/// JavaScript counts) — the ids and names as the other circle parts
/// (`area::ID_MAX`, `area::NAME_MAX`), the note as the Pinnwand's text.
const NOTE_MAX: usize = 2000;
const MIME_MAX: usize = 100;
const STAMP_MAX: usize = 64;
/// An amount in cents: at most ten million euros (2950b) — every sum the
/// debt overview builds stays a safe integer.
const MAX_COST_CENTS: f64 = 1_000_000_000.0;
/// At most this many participants per expense, shares 0..this each (2950b).
const MAX_COST_PARTICIPANTS: usize = 200;
const MAX_COST_SHARES: f64 = 1000.0;
/// `Number.MAX_SAFE_INTEGER`.
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

#[derive(Debug, Clone)]
pub enum CostQuery {
    /// `readArr(key)` (JSON text) — the distributor's state and backfill.
    List { kind: String },
    /// `loadExpenses(groupId)` (JSON text).
    Load { group_id: String },
    /// `loadSettlements(groupId)` (JSON text).
    Settlements { group_id: String },
    /// `costCount(groupId)`.
    Count { group_id: String },
    /// `claimedSettlements(groupId)` (JSON text).
    Claimed { group_id: String },
    /// `computeDebts(groupId)` (JSON text).
    Debts { group_id: String },
    /// `costStoredName(groupId, deviceId)` (JSON text, or `null`).
    Name { group_id: String, device_id: String },
    /// `splitByWeight(amountCents, weights)`: the map's entries (JSON text);
    /// `weights` as JSON text, `amount` absent = not a JSON number.
    Split { amount: Option<f64>, weights: Option<String> },
    /// `splitExpense(e)`: the map's entries (JSON text).
    SplitExpense { expense: Option<String> },
    /// `costItemRefusal(kind, item, sender)` (`sender` absent = `null`).
    Refusal { kind: String, item: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// `isCostItemCovered(kind, item)`.
    Covered { kind: String, item: Option<String>, answers: Option<Value> },
}

#[derive(Debug, Clone)]
pub enum CostAction {
    /// `createExpense(groupId, input, me)`: `input` and `me.deviceId` as JSON
    /// text. The id is asked for (`rid("exp")`) where the web drew it.
    Create { group_id: String, input: Option<String>, device_id: Option<String>, answers: Option<Value> },
    /// `removeExpense(id)`.
    Remove { id: String, answers: Option<Value> },
    /// `claimSettlement(groupId, from, to, amountCents, me)`: the values as
    /// JSON text. The id is asked for (`rid("stl")`).
    Claim { group_id: String, from: Option<String>, to: Option<String>, amount: Option<String>, device_id: Option<String>, answers: Option<Value> },
    /// `confirmSettlement(id)`.
    Confirm { id: String, answers: Option<Value> },
    /// `removeSettlement(id)`.
    Retract { id: String, answers: Option<Value> },
    /// `applyReceivedCostItem(kind, item, sender)` (`sender` set) and
    /// `applySyncedCostItem(kind, item)` (absent): `{ok, clean}` — the
    /// cleaned item the web mirrors to my other devices.
    Merge { kind: String, item: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// The record half of `removeGroupCostsLocal(groupId)`.
    RemoveGroup { group_id: String, answers: Option<Value> },
    /// The record half of `moveGroupCostsLocal(from, to)`.
    Move { from: String, to: String, answers: Option<Value> },
    /// `dropCostItemLocal(key, id)` — a removal note from my own device.
    Drop { kind: String, id: Option<String>, answers: Option<Value> },
}

impl CostQuery {
    pub fn parse(v: Value) -> Result<CostQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "cost question")?;
        let q = match q.as_str() {
            "list" => CostQuery::List { kind: m.string("kind")? },
            "load" => CostQuery::Load { group_id: m.string("groupId")? },
            "settlements" => CostQuery::Settlements { group_id: m.string("groupId")? },
            "count" => CostQuery::Count { group_id: m.string("groupId")? },
            "claimed" => CostQuery::Claimed { group_id: m.string("groupId")? },
            "debts" => CostQuery::Debts { group_id: m.string("groupId")? },
            "name" => CostQuery::Name { group_id: m.string("groupId")?, device_id: m.string("deviceId")? },
            "split" => CostQuery::Split { amount: m.opt_number("amount")?, weights: m.opt_string("weights")? },
            "splitExpense" => CostQuery::SplitExpense { expense: m.opt_string("expense")? },
            "refusal" => CostQuery::Refusal { kind: m.string("kind")?, item: m.opt_string("item")?, sender: m.opt_string("sender")?, answers: m.value("answers") },
            "covered" => CostQuery::Covered { kind: m.string("kind")?, item: m.opt_string("item")?, answers: m.value("answers") },
            other => return Err(format!("cost question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl CostAction {
    pub fn parse(v: Value) -> Result<CostAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "cost action")?;
        let a = match op.as_str() {
            "create" => CostAction::Create {
                group_id: m.string("groupId")?,
                input: m.opt_string("input")?,
                device_id: m.opt_string("deviceId")?,
                answers: m.value("answers"),
            },
            "remove" => CostAction::Remove { id: m.string("id")?, answers: m.value("answers") },
            "claim" => CostAction::Claim {
                group_id: m.string("groupId")?,
                from: m.opt_string("from")?,
                to: m.opt_string("to")?,
                amount: m.opt_string("amount")?,
                device_id: m.opt_string("deviceId")?,
                answers: m.value("answers"),
            },
            "confirm" => CostAction::Confirm { id: m.string("id")?, answers: m.value("answers") },
            "retract" => CostAction::Retract { id: m.string("id")?, answers: m.value("answers") },
            "merge" => CostAction::Merge { kind: m.string("kind")?, item: m.opt_string("item")?, sender: m.opt_string("sender")?, answers: m.value("answers") },
            "removeGroup" => CostAction::RemoveGroup { group_id: m.string("groupId")?, answers: m.value("answers") },
            "move" => CostAction::Move { from: m.string("from")?, to: m.string("to")?, answers: m.value("answers") },
            "drop" => CostAction::Drop { kind: m.string("kind")?, id: m.opt_string("id")?, answers: m.value("answers") },
            other => return Err(format!("cost action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

// ── JavaScript the web code leaned on ────────────────────────────────────────

fn now_of(cx: &Context) -> f64 {
    cx.clock.now() as f64
}

fn iso_now(now: f64) -> Jv {
    Jv::s(&crate::js::iso(now as i64))
}

/// `kind === "expense" ? EXPENSE_KEY : SETTLE_KEY`.
fn key_of(kind: &str) -> LocalKey {
    if kind == "expense" { keys::AREGOLAND_COST_EXPENSES } else { keys::AREGOLAND_COST_SETTLEMENTS }
}

/// `ToNumber(v)` (`undefined` is `None`).
fn to_number(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => *b as u8 as f64,
        Some(Jv::Num(n)) => *n,
        Some(other) => crate::js::js_number(&Value::String(lossy(&jsx::to_js_string(Some(other))))),
    }
}

/// `Math.round(x)`: the nearest integer, a half towards +∞.
fn js_round(x: f64) -> f64 {
    if !x.is_finite() || x.trunc() == x {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}

/// `Math.max(0, x)` of a number.
fn max0(x: f64) -> f64 {
    if x.is_nan() {
        f64::NAN
    } else if x > 0.0 {
        x
    } else {
        0.0
    }
}

fn is_safe_integer(n: f64) -> bool {
    n.is_finite() && n.trunc() == n && n.abs() <= MAX_SAFE
}

/// `isCostCents(n)`: a safe integer in 0..=1e9.
fn is_cost_cents(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Num(n)) if is_safe_integer(*n) && *n >= 0.0 && *n <= MAX_COST_CENTS)
}

/// `isCostShares(n)`: `undefined`, or an integer in 0..=1000.
fn is_cost_shares(v: Option<&Jv>) -> bool {
    match v {
        None => true,
        Some(Jv::Num(n)) => n.is_finite() && n.trunc() == *n && *n >= 0.0 && *n <= MAX_COST_SHARES,
        _ => false,
    }
}

/// `wireName(v)`: a string, else `""`.
fn wire_name(v: Option<&Jv>) -> Jv {
    match v {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    }
}

/// `typeof v === "string" ? v : fallback`.
fn str_or(v: Option<&Jv>, fallback: Jv) -> Jv {
    match v {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => fallback,
    }
}

/// `v.length` as JavaScript reads it (`null` / `undefined` throw).
fn length_of(v: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Err(jsx::type_err()),
        Some(Jv::Arr(a)) => Ok(Some(Jv::Num(a.len() as f64))),
        Some(Jv::Str(s)) => Ok(Some(Jv::Num(s.len() as f64))),
        Some(Jv::Obj(o)) => Ok(o.get("length").cloned()),
        Some(_) => Ok(None),
    }
}

/// `v.<method>(…)` of an array method: the array, else the `TypeError` of
/// calling what is not a function.
fn array<'a>(v: Option<&'a Jv>) -> Result<&'a [Jv], CoreError> {
    match v {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(jsx::type_err()),
    }
}

/// `readArr(key)`: `readLocalList`, `[]` for anything else.
fn read(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    jsx::read_list(cx, key)
}

/// `writeArr(key, items)`: `true` = it lies there (stored, or on the shelf).
/// Nothing is written while an answer is missing.
fn write(cx: &Context, ask: &Ask, key: &LocalKey, items: Vec<Jv>) -> Run<bool> {
    ask.check()?;
    Ok(jsx::place(cx, key, &Jv::Arr(items).text()))
}

/// `groupHasRoom(all, groupId)`: fewer than 2000 items of the group
/// (`x?.groupId === groupId`); from a member (4004d) fewer than 2000 minus
/// the reserve.
fn group_has_room(all: &[Jv], group: Option<&Jv>, from_member: bool) -> bool {
    let cap = if from_member { MAX_ITEMS_PER_GROUP - MEMBER_RESERVE } else { MAX_ITEMS_PER_GROUP };
    all.iter().filter(|x| jsx::same(jsx::get(Some(x), "groupId"), group)).count() < cap
}

/// 4004d: a text member longer than `max` (absent or not a text passes —
/// the form rules decide those).
fn too_long(v: Option<&Jv>, max: usize) -> bool {
    matches!(v, Some(Jv::Str(s)) if s.len() > max)
}

/// 4004d: every text an item carries within its length — ids, names, note,
/// receipt, stamps, and each participant's device id and name.
fn within_lengths(item: &Jv) -> bool {
    let f = |k: &str| jsx::get(Some(item), k);
    let ids = ["id", "groupId", "createdBy", "payerDeviceId", "fromDeviceId", "toDeviceId", "receiptId"];
    let names = ["payerName", "fromName", "toName"];
    if ids.iter().any(|k| too_long(f(k), area::ID_MAX)) || names.iter().any(|k| too_long(f(k), area::NAME_MAX)) {
        return false;
    }
    if too_long(f("note"), NOTE_MAX) || too_long(f("receiptMime"), MIME_MAX) || too_long(f("createdAt"), STAMP_MAX) || too_long(f("updatedAt"), STAMP_MAX) {
        return false;
    }
    match f("participants") {
        Some(Jv::Arr(ps)) => ps.iter().all(|p| !too_long(jsx::get(Some(p), "deviceId"), area::ID_MAX) && !too_long(jsx::get(Some(p), "name"), area::NAME_MAX)),
        _ => true,
    }
}

/// `list.filter((x) => x.groupId === groupId && !x.deleted)` (throws on `null`).
fn live_of(list: &[Jv], group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let g = Jv::s(group_id);
    let mut out = Vec::new();
    for x in list {
        if area::in_group(x, &g)? && !jsx::truthy(jsx::get(Some(x), "deleted")) {
            out.push(x.clone());
        }
    }
    Ok(out)
}

/// `loadExpenses(groupId)`: the group's expenses (not removed), newest first.
fn load_expenses(list: &[Jv], group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let mut out = live_of(list, group_id)?;
    // `(a, b) => (a.createdAt < b.createdAt ? 1 : -1)`
    jsx::v8_sort(&mut out, &mut |a, b| !jsx::lt(jsx::get(Some(a), "createdAt"), jsx::get(Some(b), "createdAt")));
    Ok(out)
}

// ── A `Map` keyed by SameValueZero ───────────────────────────────────────────

/// A key of a JavaScript `Map`: a primitive by its value, an object or an
/// array (a device id from a garbled record) by its identity.
#[derive(Debug, Clone)]
enum Key {
    Undefined,
    Value(Jv),
    Object(usize, Jv),
}

impl Key {
    fn same(&self, o: &Key) -> bool {
        match (self, o) {
            (Key::Undefined, Key::Undefined) => true,
            (Key::Value(a), Key::Value(b)) => a.strict_eq(b),
            (Key::Object(a, _), Key::Object(b, _)) => a == b,
            _ => false,
        }
    }
    fn value(&self) -> Option<&Jv> {
        match self {
            Key::Undefined => None,
            Key::Value(v) | Key::Object(_, v) => Some(v),
        }
    }
}

/// Hands out the identities of the objects read as keys: every read of a
/// member of a parsed record is another object.
#[derive(Default)]
struct Objects(usize);

impl Objects {
    fn key(&mut self, v: Option<&Jv>) -> Key {
        match v {
            None => Key::Undefined,
            Some(o @ (Jv::Arr(_) | Jv::Obj(_))) => {
                self.0 += 1;
                Key::Object(self.0, o.clone())
            }
            Some(p) => Key::Value(p.clone()),
        }
    }
}

/// `new Map<key, number>()` in insertion order.
#[derive(Default)]
struct JsMap(Vec<(Key, f64)>);

impl JsMap {
    fn get(&self, k: &Key) -> Option<f64> {
        self.0.iter().find(|(x, _)| x.same(k)).map(|(_, v)| *v)
    }
    fn set(&mut self, k: &Key, v: f64) {
        match self.0.iter_mut().find(|(x, _)| x.same(k)) {
            Some(e) => e.1 = v,
            None => self.0.push((k.clone(), v)),
        }
    }
    /// `[...map]` as JSON text (`undefined` as `null`, as in an array).
    fn entries_text(&self) -> String {
        Jv::Arr(self.0.iter().map(|(k, v)| Jv::Arr(vec![k.value().cloned().unwrap_or(Jv::Null), Jv::Num(*v)])).collect()).text()
    }
}

/// Sorts `n` positions with V8's sort by `less`.
fn sorted_positions(n: usize, less: &mut dyn FnMut(usize, usize) -> bool) -> Vec<usize> {
    let mut order: Vec<Jv> = (0..n).map(|k| Jv::Num(k as f64)).collect();
    let pos = |v: &Jv| match v {
        Jv::Num(k) => *k as usize,
        _ => unreachable!(),
    };
    jsx::v8_sort(&mut order, &mut |a, b| less(pos(a), pos(b)));
    order.iter().map(pos).collect()
}

/// `splitByWeight(amountCents, weights)`: `amountCents` proportional to the
/// weights; the cents lost to rounding down go to the largest fractions
/// first, a tie by device id — the same on every device. The same f64
/// operations in the same order as the web.
fn split_by_weight(amount: f64, weights: &[(Key, f64)]) -> JsMap {
    let mut out = JsMap::default();
    let total = weights.iter().fold(0.0, |s, (_, w)| s + max0(*w));
    if total <= 0.0 || amount <= 0.0 {
        for (d, _) in weights {
            out.set(d, 0.0);
        }
        return out;
    }
    let mut allocated = 0.0;
    let mut fracs: Vec<(Key, f64)> = Vec::with_capacity(weights.len());
    for (d, w) in weights {
        let exact = (amount * max0(*w)) / total;
        let floor = exact.floor();
        out.set(d, floor);
        allocated += floor;
        fracs.push((d.clone(), exact - floor));
    }
    let remainder = amount - allocated;
    // `(a, b) => b.frac - a.frac || (a.deviceId < b.deviceId ? -1 : 1)`
    let order = sorted_positions(fracs.len(), &mut |a, b| {
        let d = fracs[b].1 - fracs[a].1;
        if d != 0.0 && !d.is_nan() { d < 0.0 } else { jsx::lt(fracs[a].0.value(), fracs[b].0.value()) }
    });
    let mut i = 0usize;
    while (i as f64) < remainder && i < order.len() {
        let d = &fracs[order[i]].0;
        out.set(d, out.get(d).unwrap_or(0.0) + 1.0);
        i += 1;
    }
    out
}

/// `splitExpense(e)`: what every participant owes of this expense.
fn split_expense(objects: &mut Objects, e: &Jv) -> Result<JsMap, CoreError> {
    let shares = jsx::same(jsx::get(Some(e), "splitMode"), Some(&Jv::s("shares")));
    let mut weights = Vec::new();
    for p in array(jsx::prop(Some(e), "participants")?)? {
        let device = objects.key(jsx::prop(Some(p), "deviceId")?);
        let weight = if shares {
            // `Math.max(0, p.shares ?? 1)`
            match jsx::get(Some(p), "shares") {
                None | Some(Jv::Null) => 1.0,
                s => max0(to_number(s)),
            }
        } else {
            1.0
        };
        weights.push((device, weight));
    }
    Ok(split_by_weight(to_number(jsx::get(Some(e), "amountCents")), &weights))
}

/// `computeDebts(groupId)`: from every expense and every CONFIRMED
/// settlement the net balances, then greedily the pair debts „A → B: X",
/// in device id order — the same on every device.
///
/// 2950b: it runs in the render path, so it counts only items within the
/// bounds, takes only safe integers into the balances and has a fixed
/// number of steps. An item from before 2950 with `1e999` froze every
/// member's app (Infinity − Infinity = NaN, the loop never got on).
fn compute_debts(cx: &Context, group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let mut objects = Objects::default();
    let mut net = JsMap::default();
    let add = |net: &mut JsMap, d: &Key, c: f64| {
        let v = net.get(d).unwrap_or(0.0) + c;
        net.set(d, v);
    };
    for e in load_expenses(&read(cx, &keys::AREGOLAND_COST_EXPENSES), group_id)? {
        let f = |k: &str| jsx::get(Some(&e), k);
        if !is_cost_cents(f("amountCents")) {
            continue;
        }
        let Some(Jv::Arr(parts)) = f("participants") else { continue };
        if parts.len() > MAX_COST_PARTICIPANTS || !parts.iter().all(|p| is_cost_shares(jsx::get(Some(p), "shares"))) {
            continue;
        }
        // The payer gets EXACTLY what was spread over the participants, not
        // `amountCents`: every expense nets to 0 by construction.
        let mut distributed = 0.0;
        for (d, c) in split_expense(&mut objects, &e)?.0 {
            add(&mut net, &d, -c);
            distributed += c;
        }
        let payer = objects.key(f("payerDeviceId"));
        add(&mut net, &payer, distributed);
    }
    for s in live_of(&read(cx, &keys::AREGOLAND_COST_SETTLEMENTS), group_id)? {
        let f = |k: &str| jsx::get(Some(&s), k);
        if !jsx::same(f("status"), Some(&Jv::s("confirmed"))) || !is_cost_cents(f("amountCents")) {
            continue;
        }
        let amt = to_number(f("amountCents"));
        let from = objects.key(f("fromDeviceId"));
        add(&mut net, &from, amt); // the debtor paid back → balance up
        let to = objects.key(f("toDeviceId"));
        add(&mut net, &to, -amt); // the creditor received → balance down
    }
    // `Array.from(net.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1))`
    let entries = net.0;
    let order = sorted_positions(entries.len(), &mut |a, b| jsx::lt(entries[a].0.value(), entries[b].0.value()));
    let mut creditors: Vec<(Key, f64)> = Vec::new();
    let mut debtors: Vec<(Key, f64)> = Vec::new();
    for k in order {
        let (d, c) = &entries[k];
        if !is_safe_integer(*c) {
            continue;
        }
        if *c > 0.0 {
            creditors.push((d.clone(), *c));
        } else if *c < 0.0 {
            debtors.push((d.clone(), -*c));
        }
    }
    let mut debts = Vec::new();
    let (mut ci, mut di) = (0, 0);
    // Each step settles at least one side; the bound only guards against a
    // value that slipped past the checks above.
    let mut steps = creditors.len() + debtors.len();
    while ci < creditors.len() && di < debtors.len() && steps > 0 {
        steps -= 1;
        let give = creditors[ci].1.min(debtors[di].1);
        if give > 0.0 {
            let mut o = Lit::new();
            o.set("fromDeviceId", debtors[di].0.value().cloned());
            o.set("toDeviceId", creditors[ci].0.value().cloned());
            o.set("amountCents", Some(Jv::Num(give)));
            debts.push(o.done());
        }
        creditors[ci].1 -= give;
        debtors[di].1 -= give;
        if creditors[ci].1 == 0.0 {
            ci += 1;
        }
        if debtors[di].1 == 0.0 {
            di += 1;
        }
    }
    Ok(debts)
}

/// `costStoredName(groupId, deviceId)`: the name the group's cost items
/// bring for a device — payer or participant of an expense (newest first),
/// else debtor or creditor of a settlement. The fallback for a member who is
/// no contact (2828).
fn stored_name(cx: &Context, group_id: &str, device_id: &str) -> Result<Option<Jv>, CoreError> {
    let d = Jv::s(device_id);
    // `n && n.trim() ? n : null` — a name that is no string has no `trim`.
    let named = |n: Option<&Jv>| -> Result<bool, CoreError> {
        match n {
            Some(Jv::Str(s)) => Ok(!text::trim(s).is_empty()),
            Some(v) if v.truthy() => Err(jsx::type_err()),
            _ => Ok(false),
        }
    };
    for e in load_expenses(&read(cx, &keys::AREGOLAND_COST_EXPENSES), group_id)? {
        if jsx::same(jsx::get(Some(&e), "payerDeviceId"), Some(&d)) && named(jsx::get(Some(&e), "payerName"))? {
            return Ok(jsx::get(Some(&e), "payerName").cloned());
        }
        for x in array(jsx::prop(Some(&e), "participants")?)? {
            if jsx::same(jsx::prop(Some(x), "deviceId")?, Some(&d)) && named(jsx::get(Some(x), "name"))? {
                return Ok(jsx::get(Some(x), "name").cloned());
            }
        }
    }
    for s in live_of(&read(cx, &keys::AREGOLAND_COST_SETTLEMENTS), group_id)? {
        let f = |k: &str| jsx::get(Some(&s), k);
        if jsx::same(f("fromDeviceId"), Some(&d)) && named(f("fromName"))? {
            return Ok(f("fromName").cloned());
        }
        if jsx::same(f("toDeviceId"), Some(&d)) && named(f("toName"))? {
            return Ok(f("toName").cloned());
        }
    }
    Ok(None)
}

pub fn query(cx: &Context, q: CostQuery) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let text = |list: Vec<Jv>| Value::String(Jv::Arr(list).text());
    match q {
        CostQuery::List { kind } => Ok(text(read(cx, &key_of(&kind)))),
        CostQuery::Load { group_id } => Ok(text(load_expenses(&read(cx, &keys::AREGOLAND_COST_EXPENSES), &group_id)?)),
        CostQuery::Settlements { group_id } => Ok(text(live_of(&read(cx, &keys::AREGOLAND_COST_SETTLEMENTS), &group_id)?)),
        CostQuery::Count { group_id } => Ok(json!(live_of(&read(cx, &keys::AREGOLAND_COST_EXPENSES), &group_id)?.len())),
        CostQuery::Claimed { group_id } => {
            let all = live_of(&read(cx, &keys::AREGOLAND_COST_SETTLEMENTS), &group_id)?;
            let claimed = Jv::s("claimed");
            Ok(text(all.into_iter().filter(|s| jsx::same(jsx::get(Some(s), "status"), Some(&claimed))).collect()))
        }
        CostQuery::Debts { group_id } => Ok(text(compute_debts(cx, &group_id)?)),
        CostQuery::Name { group_id, device_id } => Ok(match stored_name(cx, &group_id, &device_id)? {
            Some(n) => Value::String(n.text()),
            None => Value::Null,
        }),
        CostQuery::Split { amount, weights } => {
            // `weights.reduce(…)` / `for (const w of weights)` — an array of `{deviceId, weight}`.
            let weights = area::value(weights)?;
            let mut objects = Objects::default();
            let mut ws = Vec::new();
            for w in array(weights.as_ref())? {
                ws.push((objects.key(jsx::prop(Some(w), "deviceId")?), to_number(jsx::get(Some(w), "weight"))));
            }
            Ok(Value::String(split_by_weight(amount.unwrap_or(f64::NAN), &ws).entries_text()))
        }
        CostQuery::SplitExpense { expense } => {
            let e = area::value(expense)?;
            let e = e.as_ref().ok_or_else(jsx::type_err)?;
            Ok(Value::String(split_expense(&mut Objects::default(), e)?.entries_text()))
        }
        CostQuery::Refusal { kind, item, sender, answers } => {
            let item = area::value(item)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = refusal(cx, &mut ask, &kind, item.as_ref(), sender.map(|s| Jv::s(&s)).as_ref(), now).map(|r| r.map_or(Value::Null, |w| Value::String(w.into())));
            ask.finish(r)
        }
        CostQuery::Covered { kind, item, answers } => {
            let item = area::value(item)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = (|| -> Run<Value> {
                // `isCostItemCovered`: the id lies here with this state or a newer one.
                let at = stamp::ms(&mut ask, jsx::get(item.as_ref(), "updatedAt"), now);
                let id = jsx::get(item.as_ref(), "id");
                for s in read(cx, &key_of(&kind)) {
                    if jsx::same(jsx::prop(Some(&s), "id")?, id) && stamp::ms(&mut ask, jsx::get(Some(&s), "updatedAt"), now) >= at {
                        return Ok(Value::Bool(true));
                    }
                }
                Ok(Value::Bool(false))
            })();
            ask.finish(r)
        }
    }
}

pub fn act(cx: &Context, a: CostAction) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let answers = match &a {
        CostAction::Create { answers, .. }
        | CostAction::Remove { answers, .. }
        | CostAction::Claim { answers, .. }
        | CostAction::Confirm { answers, .. }
        | CostAction::Retract { answers, .. }
        | CostAction::Merge { answers, .. }
        | CostAction::RemoveGroup { answers, .. }
        | CostAction::Move { answers, .. }
        | CostAction::Drop { answers, .. } => answers.clone(),
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let ask = &mut ask;
    let r = (|| -> Run<Value> {
        match a {
            CostAction::Create { group_id, input, device_id, .. } => create(cx, ask, &group_id, area::value(input)?, area::value(device_id)?, now),
            // 4004d: an expense already removed is not stamped again.
            CostAction::Remove { id, .. } => mutate(cx, ask, &keys::AREGOLAND_COST_EXPENSES, &id, |e| !jsx::truthy(jsx::get(Some(e), "deleted")), |o| {
                o.set("deleted", Some(Jv::Bool(true)));
                o.set("updatedAt", Some(iso_now(now)));
            }),
            CostAction::Claim { group_id, from, to, amount, device_id, .. } => {
                claim(cx, ask, &group_id, area::value(from)?, area::value(to)?, area::value(amount)?, area::value(device_id)?, now)
            }
            // 4004d: a retracted settlement is not confirmed.
            CostAction::Confirm { id, .. } => mutate(cx, ask, &keys::AREGOLAND_COST_SETTLEMENTS, &id, |s| is_claimed(s) && !jsx::truthy(jsx::get(Some(s), "deleted")), |o| {
                o.set("status", Some(Jv::s("confirmed")));
                o.set("updatedAt", Some(iso_now(now)));
            }),
            // 2950b: only while it is `claimed` — a confirmed settlement is
            // counted and stays (its receivers would not take the retraction).
            CostAction::Retract { id, .. } => mutate(cx, ask, &keys::AREGOLAND_COST_SETTLEMENTS, &id, |s| is_claimed(s) && !jsx::truthy(jsx::get(Some(s), "deleted")), |o| {
                o.set("deleted", Some(Jv::Bool(true)));
                o.set("updatedAt", Some(iso_now(now)));
            }),
            CostAction::Merge { kind, item, sender, .. } => {
                let item = area::value(item)?;
                let sender = sender.map(|s| Jv::s(&s));
                let no = || Ok(json!({ "ok": false, "clean": Value::Null }));
                if refusal(cx, ask, &kind, item.as_ref(), sender.as_ref(), now)?.is_some() {
                    return no();
                }
                let Some(clean) = clean_item(&kind, item.as_ref(), now) else { return no() };
                if !merge_by_id(cx, ask, &key_of(&kind), &clean, sender.is_some(), now)? {
                    return no();
                }
                Ok(json!({ "ok": true, "clean": clean.text() }))
            }
            CostAction::RemoveGroup { group_id, .. } => remove_group(cx, ask, &group_id),
            CostAction::Move { from, to, .. } => move_group(cx, ask, &from, &to),
            CostAction::Drop { kind, id, .. } => {
                // `dropCostItemLocal`: the item LOCALLY away — no removal note, no fan-out.
                let id = area::value(id)?;
                let key = key_of(&kind);
                let all = read(cx, &key);
                let mut rest = Vec::new();
                for x in &all {
                    if !jsx::same(jsx::prop(Some(x), "id")?, id.as_ref()) {
                        rest.push(x.clone());
                    }
                }
                if rest.len() == all.len() {
                    return Ok(Value::Bool(false));
                }
                Ok(Value::Bool(write(cx, ask, &key, rest)?))
            }
        }
    })();
    std::mem::take(ask).finish(r)
}

fn is_claimed(s: &Jv) -> bool {
    jsx::same(jsx::get(Some(s), "status"), Some(&Jv::s("claimed")))
}

/// The bounds `createExpense` and `claimSettlement` share: a real finite
/// number (4004d: no text, no list — `Math.round` took `' 0x10 '` and `[7]`),
/// `Math.round(x)`, a safe integer of at least one cent and at most 1e9.
fn own_cents(v: Option<&Jv>) -> Option<f64> {
    let Some(Jv::Num(x)) = v else { return None };
    if !x.is_finite() {
        return None;
    }
    let n = js_round(*x);
    (is_cost_cents(Some(&Jv::Num(n))) && n > 0.0).then_some(n)
}

/// `createExpense(groupId, input, me)` — the wire form for the fan-out,
/// `null` when out of bounds, out of room or stored nowhere (2950b).
fn create(cx: &Context, ask: &mut Ask, group_id: &str, input: Option<Jv>, device_id: Option<Jv>, now: f64) -> Run<Value> {
    let input = input.as_ref();
    let Some(amount) = own_cents(jsx::prop(input, "amountCents")?) else { return Ok(Value::Null) };
    let participants = jsx::get(input, "participants");
    // `input.participants.length > MAX || !input.participants.every((p) => isCostShares(p.shares))`
    if jsx::gt(length_of(participants)?.as_ref(), Some(&Jv::Num(MAX_COST_PARTICIPANTS as f64))) {
        return Ok(Value::Null);
    }
    for p in array(participants)? {
        if !is_cost_shares(jsx::prop(Some(p), "shares")?) {
            return Ok(Value::Null);
        }
    }
    let at = iso_now(now);
    let id = ask.rid("exp").unwrap_or_default();
    // `input.note.trim() || "—"`
    let note = match jsx::get(input, "note") {
        Some(Jv::Str(s)) => text::trim(s).to_vec(),
        _ => return Err(jsx::type_err().into()),
    };
    let f = |k: &str| jsx::get(input, k).cloned();
    let mut e = Lit::new();
    e.set("id", Some(Jv::Str(id)));
    e.set("groupId", Some(Jv::s(group_id)));
    e.set("note", Some(if note.is_empty() { Jv::s("—") } else { Jv::Str(note) }));
    e.set("amountCents", Some(Jv::Num(amount)));
    e.set("payerDeviceId", f("payerDeviceId"));
    e.set("payerName", f("payerName"));
    e.set("participants", f("participants"));
    e.set("splitMode", Some(Jv::s(if jsx::same(jsx::get(input, "splitMode"), Some(&Jv::s("shares"))) { "shares" } else { "equal" })));
    e.set("receiptId", f("receiptId"));
    e.set("receiptMime", f("receiptMime"));
    e.set("createdBy", device_id);
    e.set("createdAt", Some(at.clone()));
    e.set("updatedAt", Some(at));
    let expense = e.done();
    add_own(cx, ask, &keys::AREGOLAND_COST_EXPENSES, group_id, expense)
}

/// `claimSettlement(groupId, from, to, amountCents, me)`: the debtor says
/// „paid" (`claimed`).
#[allow(clippy::too_many_arguments)]
fn claim(cx: &Context, ask: &mut Ask, group_id: &str, from: Option<Jv>, to: Option<Jv>, amount: Option<Jv>, device_id: Option<Jv>, now: f64) -> Run<Value> {
    let Some(cents) = own_cents(amount.as_ref()) else { return Ok(Value::Null) };
    let at = iso_now(now);
    let id = ask.rid("stl").unwrap_or_default();
    let (from, to) = (from.as_ref(), to.as_ref());
    let mut s = Lit::new();
    s.set("id", Some(Jv::Str(id)));
    s.set("groupId", Some(Jv::s(group_id)));
    s.set("fromDeviceId", jsx::prop(from, "deviceId")?.cloned());
    s.set("fromName", jsx::prop(from, "name")?.cloned());
    s.set("toDeviceId", jsx::prop(to, "deviceId")?.cloned());
    s.set("toName", jsx::prop(to, "name")?.cloned());
    s.set("amountCents", Some(Jv::Num(cents)));
    s.set("status", Some(Jv::s("claimed")));
    s.set("createdBy", device_id);
    s.set("createdAt", Some(at.clone()));
    s.set("updatedAt", Some(at));
    let settlement = s.done();
    add_own(cx, ask, &keys::AREGOLAND_COST_SETTLEMENTS, group_id, settlement)
}

/// An own new item: room in its group, pushed, stored — else `null`.
fn add_own(cx: &Context, ask: &mut Ask, key: &LocalKey, group_id: &str, item: Jv) -> Run<Value> {
    // 4004d: what this device stores, every member takes — the same lengths.
    if !within_lengths(&item) {
        return Ok(Value::Null);
    }
    let mut all = read(cx, key);
    if !group_has_room(&all, Some(&Jv::s(group_id)), false) {
        return Ok(Value::Null);
    }
    all.push(item.clone());
    if !write(cx, ask, key, all)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(item.text()))
}

/// The own changes of one item (`removeExpense`, `confirmSettlement`,
/// `removeSettlement`): found and allowed, `{...item, …}`, stored — the new
/// item, else `null`.
fn mutate(cx: &Context, ask: &mut Ask, key: &LocalKey, id: &str, allowed: impl Fn(&Jv) -> bool, change: impl FnOnce(&mut Lit)) -> Run<Value> {
    let mut all = read(cx, key);
    let Some(i) = area::find_index(&all, Some(&Jv::s(id)))? else { return Ok(Value::Null) };
    if !allowed(&all[i]) {
        return Ok(Value::Null);
    }
    let mut o = Lit::new();
    o.spread(Some(&all[i]));
    change(&mut o);
    let next = o.done();
    all[i] = next.clone();
    if !write(cx, ask, key, all)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(next.text()))
}

/// `sanitizeParticipants(p)`: duplicate device ids out (the first wins),
/// `None` = the list breaks a bound (2950b) — the whole item is refused.
fn sanitize_participants(p: Option<&Jv>) -> Option<Vec<Jv>> {
    let Some(Jv::Arr(p)) = p else { return Some(Vec::new()) };
    if p.len() > MAX_COST_PARTICIPANTS {
        return None;
    }
    let mut out = Vec::new();
    let mut seen: Vec<&[u16]> = Vec::new();
    for x in p {
        let Some(Jv::Str(d)) = jsx::get(Some(x), "deviceId") else { continue };
        if seen.contains(&d.as_slice()) {
            continue;
        }
        let shares = jsx::get(Some(x), "shares");
        if !is_cost_shares(shares) {
            return None;
        }
        seen.push(d);
        let mut o = Lit::new();
        o.set("deviceId", Some(Jv::Str(d.clone())));
        o.set("name", Some(wire_name(jsx::get(Some(x), "name"))));
        o.set("shares", shares.filter(|s| matches!(s, Jv::Num(_))).cloned());
        out.push(o.done());
    }
    Some(out)
}

/// `cleanCostItem(kind, item)`: the wire form brought into the stored form;
/// `None` = form or bounds broken (2950b).
fn clean_item(kind: &str, item: Option<&Jv>, now: f64) -> Option<Jv> {
    let i = match item {
        Some(i @ (Jv::Obj(_) | Jv::Arr(_))) => i,
        _ => return None,
    };
    let f = |k: &str| jsx::get(Some(i), k);
    let (Some(id @ Jv::Str(ids)), Some(group @ Jv::Str(gs))) = (f("id"), f("groupId")) else { return None };
    if ids.is_empty() || gs.is_empty() {
        return None;
    }
    // 2950x: a received amount is at least one cent, like a created one.
    if !is_cost_cents(f("amountCents")) || to_number(f("amountCents")) <= 0.0 {
        return None;
    }
    let mut o = Lit::new();
    o.set("id", Some(id.clone()));
    o.set("groupId", Some(group.clone()));
    o.set("createdBy", Some(str_or(f("createdBy"), Jv::s(""))));
    o.set("createdAt", Some(str_or(f("createdAt"), iso_now(now))));
    o.set("updatedAt", Some(str_or(f("updatedAt"), Jv::s(""))));
    o.set("deleted", matches!(f("deleted"), Some(Jv::Bool(true))).then_some(Jv::Bool(true)));
    o.set("amountCents", f("amountCents").cloned());
    if kind == "expense" {
        let participants = sanitize_participants(f("participants"))?;
        o.set("note", Some(str_or(f("note"), Jv::s("—"))));
        o.set("payerDeviceId", Some(str_or(f("payerDeviceId"), Jv::s(""))));
        o.set("payerName", Some(wire_name(f("payerName"))));
        o.set("participants", Some(Jv::Arr(participants)));
        o.set("splitMode", Some(Jv::s(if jsx::same(f("splitMode"), Some(&Jv::s("shares"))) { "shares" } else { "equal" })));
        o.set("receiptId", f("receiptId").filter(|v| matches!(v, Jv::Str(_))).cloned());
        o.set("receiptMime", f("receiptMime").filter(|v| matches!(v, Jv::Str(_))).cloned());
    } else {
        o.set("fromDeviceId", Some(str_or(f("fromDeviceId"), Jv::s(""))));
        o.set("fromName", Some(wire_name(f("fromName"))));
        o.set("toDeviceId", Some(str_or(f("toDeviceId"), Jv::s(""))));
        o.set("toName", Some(wire_name(f("toName"))));
        o.set("status", Some(Jv::s(if jsx::same(f("status"), Some(&Jv::s("confirmed"))) { "confirmed" } else { "claimed" })));
    }
    // 4004d: an over-long text makes the whole item malformed.
    Some(o.done()).filter(within_lengths)
}

/// `costItemRefusal(kind, item, senderDeviceId)` (2950b): why a received
/// item is not taken, or `None` when nothing stands in its way.
///  * `malformed` — form or bounds broken, the stamp no date;
///  * `future` — stamped more than five minutes ahead of this device's clock;
///  * `unauthorized` — only the CREATOR of an expense changes or removes it;
///    a settlement is claimed and retracted only by the debtor, confirmed
///    only by the creditor; a confirmed or retracted settlement is final;
///    who, what and how much never change. The sender counts as the named
///    device when it IS it or is account-proven for it.
///
/// `sender: None` = from one of MY devices (sync): no sender binding. An
/// item not newer than what lies here is never refused.
fn refusal(cx: &Context, ask: &mut Ask, kind: &str, item: Option<&Jv>, sender: Option<&Jv>, now: f64) -> Run<Option<&'static str>> {
    let Some(clean) = clean_item(kind, item, now) else { return Ok(Some("malformed")) };
    let c = |k: &str| jsx::get(Some(&clean), k);
    // `Number.isFinite(Date.parse(clean.updatedAt))`
    let parsed = match c("updatedAt") {
        Some(Jv::Str(s)) if !s.is_empty() => ask.date_parse(s).is_some_and(f64::is_finite),
        _ => false,
    };
    if !parsed {
        return Ok(Some("malformed"));
    }
    if !stamp::acceptable(ask, c("updatedAt"), now) {
        return Ok(Some("future"));
    }
    let Some(sender) = sender else {
        // 4004d: from my own device too, no item changes its group by its id.
        let all = read(cx, &key_of(kind));
        let stored = area::find_index(&all, c("id"))?.map(|i| &all[i]);
        if stored.is_some_and(|st| !jsx::same(jsx::get(Some(st), "groupId"), c("groupId"))) {
            return Ok(Some("unauthorized"));
        }
        return Ok(None);
    };
    // `isSameActor(deviceId, sender)`: the device itself, or proven on its account.
    let is = |ask: &mut Ask, named: Option<&Jv>| jsx::truthy(named) && (jsx::same(named, Some(sender)) || ask.account_proven(named, Some(sender)));
    let all = read(cx, &key_of(kind));
    let stored = area::find_index(&all, c("id"))?.map(|i| &all[i]);
    if let Some(stored) = stored {
        if !stamp::newer(ask, c("updatedAt"), jsx::get(Some(stored), "updatedAt"), now) {
            return Ok(None);
        }
    }
    let no = Ok(Some("unauthorized"));
    let s = |k: &str| jsx::get(stored, k);
    if kind == "expense" {
        let Some(_) = stored else { return if is(ask, c("createdBy")) { Ok(None) } else { no } };
        if !jsx::same(s("groupId"), c("groupId")) || !jsx::same(s("createdBy"), c("createdBy")) {
            return no;
        }
        return if is(ask, s("createdBy")) { Ok(None) } else { no };
    }
    let confirmed = jsx::same(c("status"), Some(&Jv::s("confirmed")));
    let deleted = jsx::truthy(c("deleted"));
    let Some(_) = stored else {
        if confirmed {
            return if !deleted && is(ask, c("toDeviceId")) { Ok(None) } else { no };
        }
        return if is(ask, c("fromDeviceId")) { Ok(None) } else { no };
    };
    if jsx::truthy(s("deleted")) || jsx::same(s("status"), Some(&Jv::s("confirmed"))) {
        return no;
    }
    if ["groupId", "fromDeviceId", "toDeviceId", "amountCents"].iter().any(|k| !jsx::same(s(k), c(k))) {
        return no;
    }
    if confirmed {
        return if !deleted && is(ask, s("toDeviceId")) { Ok(None) } else { no };
    }
    if is(ask, s("fromDeviceId")) { Ok(None) } else { no }
}

/// `mergeById(key, clean)`: union by id + LWW over `updatedAt` read as a
/// time (2950b/c); a NEW item needs room in its group; `false` also means
/// „stored nowhere".
fn merge_by_id(cx: &Context, ask: &mut Ask, key: &LocalKey, clean: &Jv, from_member: bool, now: f64) -> Run<bool> {
    let c = |k: &str| jsx::get(Some(clean), k);
    let mut all = read(cx, key);
    match area::find_index(&all, c("id"))? {
        None => {
            if !group_has_room(&all, c("groupId"), from_member) {
                return Ok(false);
            }
            all.push(clean.clone());
            write(cx, ask, key, all)
        }
        Some(i) => {
            if !stamp::newer(ask, c("updatedAt"), jsx::get(Some(&all[i]), "updatedAt"), now) {
                return Ok(false);
            }
            all[i] = clean.clone();
            write(cx, ask, key, all)
        }
    }
}

/// The record half of `removeGroupCostsLocal(groupId)` — hard, without a
/// fan-out and without a removal mark: the clean-up at my own leaving
/// (11.26). Only what really left the store counts as gone (2950c): a
/// failed write keeps the list (and its receipts) and answers none gone.
/// `receipts`: the receipt ids of the expenses that went.
fn remove_group(cx: &Context, ask: &mut Ask, group_id: &str) -> Run<Value> {
    let g = Jv::s(group_id);
    let mut gone_lists = Vec::new();
    for key in [keys::AREGOLAND_COST_EXPENSES, keys::AREGOLAND_COST_SETTLEMENTS] {
        let all = read(cx, &key);
        let mut gone = Vec::new();
        for x in &all {
            if area::in_group(x, &g)? {
                gone.push(x.clone());
            }
        }
        if !gone.is_empty() {
            let rest: Vec<Jv> = all.iter().filter(|x| !jsx::same(jsx::get(Some(x), "groupId"), Some(&g))).cloned().collect();
            if !write(cx, ask, &key, rest)? {
                gone.clear();
            }
        }
        gone_lists.push(gone);
    }
    let settlements = gone_lists.pop().unwrap_or_default();
    let expenses = gone_lists.pop().unwrap_or_default();
    let receipts: Vec<Jv> = expenses.iter().filter_map(|e| jsx::get(Some(e), "receiptId").filter(|r| r.truthy()).cloned()).collect();
    Ok(json!({
        "expenses": Jv::Arr(expenses).text(),
        "settlements": Jv::Arr(settlements).text(),
        "receipts": Jv::Arr(receipts).text(),
    }))
}

/// The record half of `moveGroupCostsLocal(from, to)` (1414): the same items
/// under the new id. A list whose write failed did not move (2950c) — it
/// counts 0. `expenses` / `settlements`: every item of `to` afterwards of a
/// list that moved, for the mirror to my other devices.
fn move_group(cx: &Context, ask: &mut Ask, from: &str, to: &str) -> Run<Value> {
    if from.is_empty() || to.is_empty() || from == to {
        return Ok(json!({ "n": 0, "expenses": "[]", "settlements": "[]" }));
    }
    let (f, t) = (Jv::s(from), Jv::s(to));
    let mut total = 0;
    let mut moved_lists = Vec::new();
    for key in [keys::AREGOLAND_COST_EXPENSES, keys::AREGOLAND_COST_SETTLEMENTS] {
        let mut n = 0;
        let next: Vec<Jv> = read(cx, &key)
            .into_iter()
            .map(|x| {
                if jsx::same(jsx::get(Some(&x), "groupId"), Some(&f)) {
                    n += 1;
                    let mut o = Lit::new();
                    o.spread(Some(&x));
                    o.set("groupId", Some(t.clone()));
                    o.done()
                } else {
                    x
                }
            })
            .collect();
        if n > 0 && !write(cx, ask, &key, next.clone())? {
            n = 0;
        }
        total += n;
        let moved: Vec<Jv> = if n > 0 { next.into_iter().filter(|x| jsx::same(jsx::get(Some(x), "groupId"), Some(&t))).collect() } else { Vec::new() };
        moved_lists.push(moved);
    }
    let settlements = moved_lists.pop().unwrap_or_default();
    let expenses = moved_lists.pop().unwrap_or_default();
    Ok(json!({ "n": total, "expenses": Jv::Arr(expenses).text(), "settlements": Jv::Arr(settlements).text() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys_of(ids: &[&str]) -> Vec<(Key, f64)> {
        ids.iter().map(|d| (Key::Value(Jv::s(d)), 1.0)).collect()
    }

    #[test]
    fn rounding_as_math_round() {
        for (x, r) in [(2.5, 3.0), (-2.5, -2.0), (0.49, 0.0), (1234.5, 1235.0), (999_999_999.5, 1_000_000_000.0), (-0.4, -0.0)] {
            assert_eq!(js_round(x), r, "{x}");
        }
        assert!(js_round(-0.4).is_sign_negative());
        assert!(js_round(f64::NAN).is_nan());
    }

    #[test]
    fn remainder_to_the_largest_fraction_then_the_smaller_id() {
        let m = split_by_weight(100.0, &keys_of(&["c", "b", "a"]));
        assert_eq!(m.entries_text(), r#"[["c",33],["b",33],["a",34]]"#);
        // UTF-16 order: a surrogate pair sorts below U+FFFF.
        let m = split_by_weight(2.0, &keys_of(&["\u{ffff}", "\u{1F600}", "a"]));
        assert_eq!(m.entries_text(), "[[\"\u{ffff}\",0],[\"\u{1F600}\",1],[\"a\",1]]");
    }

    #[test]
    fn objects_are_keys_by_identity() {
        let mut o = Objects::default();
        let a = o.key(Some(&Jv::Obj(Jv::obj())));
        let b = o.key(Some(&Jv::Obj(Jv::obj())));
        assert!(!a.same(&b) && a.same(&a));
        assert!(o.key(Some(&Jv::Num(5.0))).same(&Key::Value(Jv::Num(5.0))));
        assert!(!Key::Value(Jv::Num(5.0)).same(&Key::Value(Jv::s("5"))));
    }

    #[test]
    fn bounds() {
        assert!(is_cost_cents(Some(&Jv::Num(1e9))) && !is_cost_cents(Some(&Jv::Num(1e9 + 1.0))) && !is_cost_cents(Some(&Jv::Num(f64::INFINITY))));
        assert!(is_cost_shares(None) && is_cost_shares(Some(&Jv::Num(1000.0))) && !is_cost_shares(Some(&Jv::Num(2.5))) && !is_cost_shares(Some(&Jv::Null)));
    }
}
