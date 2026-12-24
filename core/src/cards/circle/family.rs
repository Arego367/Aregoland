//! The circle's family parts (card 11 11.24 and 11.25, 3893b), moved into the
//! core from `src/app/lib/family-rewards.ts` and
//! `src/app/lib/family-group-migrate.ts`. Both web files are adapters over
//! this since.
//!
//! * [`RewardsAction`]/[`RewardsQuery`] — the family points ledger
//!   `aregoland_family_rewards` (809h): an append-only list of awards, one point
//!   per confirmed task (and occurrence) and child. The receive hardening keeps
//!   only well-formed awards whose id is bound to the child they credit, always
//!   worth one point (2943 D10); the union insert lets the first awarder and
//!   child stand, a newer stamp replace, and clamps a stamp from the future;
//!   a guardian mints only for a child of his; who sent a packet about a child —
//!   the child, a guardian of it or neither — is [`sender_role`], pocket money's
//!   rule too (4477xd); the balance and the day streak
//!   run over all device ids of one child (1347a).
//! * [`MoveQuery`]/[`MoveAction`] — the old family group's move into a normal
//!   group (1039b, 1380, 2950h): which legacy records become groups (only mine,
//!   only where the level lets a group come into being here — otherwise they
//!   wait), with the creator as owner and the names as sent; which stored cards
//!   lose the family mark; the once-only marker.
//!
//! What stays on the web: the change event and the pot of the ledger (the
//! distributor's JSON-array pot writes the same key), the delivery to the
//! child and co-guardians, the local day; for the move, reading and dropping
//! the legacy stores (undeclared keys of a line that no longer exists), the
//! writes through the group, chat and share adapters, and what other cards
//! answer (my device id, whether a child is mine, a child's aliases, the names
//! as sent, the level, the chat rows) — handed in, or asked for with `{need}`.

use serde_json::{json, Value};

use super::groups::{array, chain, entries, get, iso, load_members, member, meta_all, parse_date};
use crate::cards::people::js::{self, Lit};
use crate::doors::keys;
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The legacy family groups' stores the move drops (`family-group-migrate.ts`).
const FAMILY_GROUPS: &str = "aregoland_family_groups";
const FAMILY_GROUP_HOLD: &str = "aregoland_family_group_hold";
const FAMILY_GROUP_PENDING_PREFIX: &str = "aregoland_family_group_pending_";

/// `FAMILY_REWARD_POINTS`: one confirmed task is one point.
pub const FAMILY_REWARD_POINTS: f64 = 1.0;
/// `AWARD_FUTURE_SLACK_MS`.
const AWARD_FUTURE_SLACK_MS: f64 = 5.0 * 60.0 * 1000.0;
/// The streak looks back at most this many days.
const STREAK_CAP: usize = 3660;
/// The scenarios' made-up children (as pocket money's, whose module is not in the start module).
const TEST_CHILD: &str = "testlauf-";

#[derive(Debug, Clone)]
pub enum RewardsAction {
    /// `upsertFamilyAward(raw)` — the raw award as JSON text.
    Upsert { raw: String },
    /// `mintFamilyRewardOnConfirm(child, task, today, occ)` — `me` and whether
    /// the child is mine handed in.
    Mint { child: String, task: String, today: String, occ: Option<String>, me: String, mine: bool },
    /// A scenario's awards of its made-up child leave the ledger (4477xd) — any other child's stay.
    DropTest { child: String },
}

#[derive(Debug, Clone)]
pub enum RewardsQuery {
    Load {},
    /// `sanitizeFamilyAward(raw)`.
    Sanitize { raw: String },
    /// `familyRewardBalance(child, today)` — the child's aliases handed in.
    Balance { today: String, aliases: Vec<String> },
    /// `deriveRewardStreak(days, today)`.
    Streak { days: Vec<String>, today: String },
    /// The points one confirmed task is worth (4456bs: the web's copy is gone).
    Points,
    /// Is a confirmed task's reward mine to mint: an own id, a child id, the child mine (4456bv).
    Mine { me: String, child: String, my_child: bool },
    /// A local day as `YYYY-MM-DD` (the year unpadded, as JavaScript writes it).
    Day { y: f64, m: f64, d: f64 },
    /// Whom a reward goes to: the child and the family round's guardians — or,
    /// without a round, a child account's own guardians.
    Targets { child: String, round: Option<Vec<String>>, is_child: bool, guardians: Vec<String> },
    /// Who sent a pocket money or reward packet about `child`.
    Sender(Sender),
}

/// The facts of [`sender_role`], as the platform reads them.
#[derive(Debug, Clone)]
pub struct Sender {
    /// The named sender is the account on the line it came over.
    pub line: bool,
    pub me: String,
    pub child: String,
    pub sender: String,
    /// I am a child account.
    pub is_child: bool,
    /// The child's device ids, `child` among them.
    pub aliases: Vec<String>,
    /// Those of `aliases` linked to me as my child.
    pub linked: Vec<String>,
    /// My own guardians.
    pub guardians: Vec<String>,
    /// The guardians in the child's family round, `null` without one.
    pub round: Option<Vec<String>>,
    /// Those of the child, `guardians` and `round` that are proven to be the sender's account.
    pub proven: Vec<String>,
}

#[derive(Debug, Clone)]
pub enum MoveQuery {
    /// The move's plan over the legacy record (its stored text, `null` = none).
    Plan {
        legacy: Option<String>,
        me: String,
        own_name: Value,
        chats: Vec<String>,
        may_join: Option<Vec<String>>,
        names: Option<Vec<(Value, Value)>>,
        family: Option<Vec<(Value, Value)>>,
    },
    /// The stored cards that still carry the family mark, without it.
    Marks {},
    /// The legacy keys the move drops: the groups, their hold, every pending record (4456bv).
    Drops { keys: Vec<String> },
    /// The open shares of the old family kind (their ids).
    Shares { shares: Vec<Value> },
    /// The chat a moved group gets (JSON text).
    Chat { id: String, name: String, now: f64 },
}

#[derive(Debug, Clone)]
pub enum MoveAction {
    /// The move ran through: set the once-only marker.
    Done {},
}

fn strings(m: &mut Members, k: &str) -> Result<Vec<String>, String> {
    m.strings(k)
}

fn opt_strings(m: &mut Members, k: &str) -> Result<Option<Vec<String>>, String> {
    match m.opt_list(k)? {
        None => Ok(None),
        Some(l) => Ok(Some(l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("family: `{k}` holds a non-string"))).collect::<Result<_, _>>()?)),
    }
}

fn pairs(m: &mut Members, k: &str) -> Result<Option<Vec<(Value, Value)>>, String> {
    match m.opt_list(k)? {
        None => Ok(None),
        Some(l) => Ok(Some(
            l.into_iter()
                .map(|p| match p {
                    Value::Array(mut a) if a.len() == 2 => {
                        let v = a.pop().expect("two");
                        Ok((a.pop().expect("two"), v))
                    }
                    _ => Err(format!("family: `{k}` holds no pair")),
                })
                .collect::<Result<_, _>>()?,
        )),
    }
}

impl RewardsAction {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (op, mut m) = Members::tagged(v, "op", "rewards action")?;
        let a = match op.as_str() {
            "upsert" => RewardsAction::Upsert { raw: m.string("raw")? },
            "mint" => RewardsAction::Mint {
                child: m.string("child")?,
                task: m.string("task")?,
                today: m.string("today")?,
                occ: m.opt_string("occ")?,
                me: m.string("me")?,
                mine: m.bool("mine")?,
            },
            "dropTest" => RewardsAction::DropTest { child: m.string("child")? },
            other => return Err(format!("rewards action: unknown op `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl RewardsQuery {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (q, mut m) = Members::tagged(v, "q", "rewards query")?;
        let out = match q.as_str() {
            "load" => RewardsQuery::Load {},
            "sanitize" => RewardsQuery::Sanitize { raw: m.string("raw")? },
            "balance" => RewardsQuery::Balance { today: m.string("today")?, aliases: strings(&mut m, "aliases")? },
            "points" => RewardsQuery::Points,
            "mine" => RewardsQuery::Mine { me: m.string("me")?, child: m.string("child")?, my_child: m.bool("myChild")? },
            "day" => RewardsQuery::Day { y: m.number("y")?, m: m.number("m")?, d: m.number("d")? },
            "targets" => RewardsQuery::Targets { child: m.string("child")?, round: opt_strings(&mut m, "round")?, is_child: m.bool("isChild")?, guardians: strings(&mut m, "guardians")? },
            "sender" => RewardsQuery::Sender(Sender {
                line: m.bool("line")?,
                me: m.string("me")?,
                child: m.string("child")?,
                sender: m.string("sender")?,
                is_child: m.bool("isChild")?,
                aliases: strings(&mut m, "aliases")?,
                linked: strings(&mut m, "linked")?,
                guardians: strings(&mut m, "guardians")?,
                round: opt_strings(&mut m, "round")?,
                proven: strings(&mut m, "proven")?,
            }),
            "streak" => RewardsQuery::Streak { days: strings(&mut m, "days")?, today: m.string("today")? },
            other => return Err(format!("rewards query: unknown q `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl MoveQuery {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (q, mut m) = Members::tagged(v, "q", "family move query")?;
        let out = match q.as_str() {
            "plan" => MoveQuery::Plan {
                legacy: m.opt_string("legacy")?,
                me: m.string("me")?,
                own_name: m.value("ownName").unwrap_or(Value::Null),
                chats: strings(&mut m, "chats")?,
                may_join: opt_strings(&mut m, "mayJoin")?,
                names: pairs(&mut m, "names")?,
                family: pairs(&mut m, "family")?,
            },
            "marks" => MoveQuery::Marks {},
            "drops" => MoveQuery::Drops { keys: strings(&mut m, "keys")? },
            "shares" => MoveQuery::Shares { shares: m.list("shares")? },
            "chat" => MoveQuery::Chat { id: m.string("id")?, name: m.string("name")?, now: m.number("now")? },
            other => return Err(format!("family move query: unknown q `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl MoveAction {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (op, m) = Members::tagged(v, "op", "family move action")?;
        let a = match op.as_str() {
            "done" => MoveAction::Done {},
            other => return Err(format!("family move action: unknown op `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

// ── the ledger ──────────────────────────────────────────────────────────────

/// `/^\d{4}-\d{2}-\d{2}$/`.
fn is_day(s: &[u16]) -> bool {
    let d = |u: u16| (b'0' as u16..=b'9' as u16).contains(&u);
    s.len() == 10
        && s.iter().enumerate().all(|(i, &u)| if i == 4 || i == 7 { u == b'-' as u16 } else { d(u) })
}

/// `readAll()`: the stored list, `[]` for none, unparsable or not a list.
fn read_ledger(cx: &Context) -> Vec<Jv> {
    let raw = js::read(cx, &keys::AREGOLAND_FAMILY_REWARDS).unwrap_or_else(|| "[]".into());
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `writeAll(list)`: `true` when the store took it (the web tells either way).
fn write_ledger(cx: &Context, list: &[Jv]) -> bool {
    js::write(cx, &keys::AREGOLAND_FAMILY_REWARDS, &Jv::Arr(list.to_vec()).text())
}

fn text_of<'a>(o: &'a Jv, k: &str) -> Option<&'a [u16]> {
    o.get(k).and_then(Jv::as_str)
}

/// `sanitizeFamilyAward(a)`: a well-formed award bound to its child, worth one
/// point, its title cut to 200 units — else `None`.
pub fn sanitize(cx: &Context, a: &Jv) -> Option<Jv> {
    if !a.truthy() || !matches!(a, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let id = text_of(a, "id").unwrap_or(&[]);
    let child = text_of(a, "childDeviceId").unwrap_or(&[]);
    let by = text_of(a, "awardedBy").unwrap_or(&[]);
    let day = text_of(a, "day").filter(|d| is_day(d)).unwrap_or(&[]);
    let points_ok = matches!(a.get("points"), Some(Jv::Num(n)) if n.is_finite() && *n > 0.0);
    if id.is_empty() || child.is_empty() || by.is_empty() || day.is_empty() || !points_ok {
        return None;
    }
    let mut tail = u16s(":");
    tail.extend_from_slice(child);
    if !id.ends_with(&tail) {
        return None;
    }
    let mut o = Lit::new();
    o.set("id", Some(Jv::Str(id.to_vec())));
    o.set("childDeviceId", Some(Jv::Str(child.to_vec())));
    o.set("points", Some(Jv::Num(FAMILY_REWARD_POINTS)));
    o.set("day", Some(Jv::Str(day.to_vec())));
    o.set("awardedBy", Some(Jv::Str(by.to_vec())));
    o.set("taskTitle", text_of(a, "taskTitle").map(|t| Jv::Str(t[..t.len().min(200)].to_vec())));
    o.set("updatedAt", Some(match text_of(a, "updatedAt") {
        Some(t) if !t.is_empty() => Jv::Str(t.to_vec()),
        _ => iso(cx.clock.now() as f64),
    }));
    Some(js::lit_jv(&o))
}

/// `upsertFamilyAward(raw)`: `(ok, told)` — `told` = the ledger was written
/// (the web's change event fires then, whether the store took it or not).
fn upsert(cx: &Context, raw: &Jv) -> Result<(bool, bool), CoreError> {
    let Some(mut a) = sanitize(cx, raw) else { return Ok((false, false)) };
    let now = cx.clock.now() as f64;
    if !(parse_date(a.get("updatedAt")) <= now + AWARD_FUTURE_SLACK_MS) {
        a = js::with_member(&a, "updatedAt", iso(now));
    }
    let mut list = read_ledger(cx);
    let mut at = None;
    for (i, x) in list.iter().enumerate() {
        if js::same(member_of(x)?.as_ref(), a.get("id")) {
            at = Some(i);
            break;
        }
    }
    let Some(i) = at else {
        list.push(a);
        return Ok((write_ledger(cx, &list), true));
    };
    let here = &list[i];
    if !js::same(here.get("awardedBy"), a.get("awardedBy")) || !js::same(here.get("childDeviceId"), a.get("childDeviceId")) {
        return Ok((false, false));
    }
    let stored = parse_date(Some(&or_empty(here.get("updatedAt"))));
    let incoming = parse_date(Some(&or_empty(a.get("updatedAt"))));
    if stored >= incoming {
        return Ok((false, false));
    }
    list[i] = a;
    Ok((write_ledger(cx, &list), true))
}

/// `x.id` of a stored element: `null` throws.
fn member_of(x: &Jv) -> Result<Option<Jv>, CoreError> {
    match x {
        Jv::Null => Err(js::type_err()),
        v => member(v, "id"),
    }
}

/// `v || ""`.
fn or_empty(v: Option<&Jv>) -> Jv {
    match v {
        Some(x) if x.truthy() => x.clone(),
        _ => Jv::s(""),
    }
}

fn load(cx: &Context) -> Vec<Jv> {
    read_ledger(cx).iter().filter_map(|a| sanitize(cx, a)).collect()
}

/// `mintFamilyRewardOnConfirm`: `(award, told)`.
fn mint(cx: &Context, child: &str, task: &Jv, today: &str, occ: Option<&str>, me: &str, mine: bool) -> Result<(Option<Jv>, bool), CoreError> {
    if me.is_empty() || child.is_empty() || !mine {
        return Ok((None, false));
    }
    let task_id = member(task, "id")?;
    if !js::truthy(task_id.as_ref()) {
        return Ok((None, false));
    }
    let tid = js::key_of(task_id.as_ref());
    // `occDate ? … : …`: an empty occurrence names none in the id (but is the day).
    let id = match occ {
        Some(o) if !o.is_empty() => format!("{tid}:{o}:{child}"),
        _ => format!("{tid}:{child}"),
    };
    for x in read_ledger(cx) {
        if js::is_text(member_of(&x)?.as_ref(), &id) {
            return Ok((Some(x), false));
        }
    }
    let title = match member(task, "title")? {
        Some(t) if t.truthy() => match t {
            Jv::Str(s) => s[..s.len().min(200)].to_vec(),
            _ => return Err(js::type_err()),
        },
        _ => Vec::new(),
    };
    let mut o = Lit::new();
    o.set("id", Some(Jv::s(&id)));
    o.set("childDeviceId", Some(Jv::s(child)));
    o.set("points", Some(Jv::Num(FAMILY_REWARD_POINTS)));
    o.set("day", Some(Jv::s(occ.unwrap_or(today))));
    o.set("awardedBy", Some(Jv::s(me)));
    o.set("taskTitle", (!title.is_empty()).then_some(Jv::Str(title)));
    o.set("updatedAt", Some(iso(cx.clock.now() as f64)));
    let award = js::lit_jv(&o);
    let (ok, told) = upsert(cx, &award)?;
    Ok((ok.then_some(award), told))
}

/// `Number(part)` of a day's piece (`undefined` for a missing piece).
fn day_part(p: Option<&str>) -> Option<f64> {
    p.map(|t| crate::js::js_number(&Value::String(t.to_string())))
}

/// Days from 1970-01-01 of a proleptic Gregorian date (month 1–12).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// `prevDay(day)`: `Date.UTC(y, m-1, d)` one day back, as `YYYY-MM-DD`
/// (years 0–99 are 1900+, an unreadable piece gives `NaN-NaN-NaN`).
fn prev_day(day: &str) -> String {
    let mut parts = day.split('-');
    let y = day_part(parts.next());
    let m = day_part(parts.next()).unwrap_or(1.0);
    let d = day_part(parts.next()).unwrap_or(1.0);
    let Some(y) = y.filter(|v| v.is_finite()) else { return "NaN-NaN-NaN".into() };
    if !m.is_finite() || !d.is_finite() {
        return "NaN-NaN-NaN".into();
    }
    let mut y = y.trunc() as i64;
    if (0..=99).contains(&y) {
        y += 1900;
    }
    let mi = m.trunc() as i64 - 1;
    let y2 = y + mi.div_euclid(12);
    let mo = mi.rem_euclid(12) + 1;
    let z = days_from_civil(y2, mo, 1) + d.trunc() as i64 - 1 - 1;
    let (yy, mm, dd) = civil_from_days(z);
    format!("{yy}-{mm:02}-{dd:02}")
}

/// `deriveRewardStreak(days, today)`: the gapless chain up to today or
/// yesterday (one day of grace), future days ignored.
pub fn streak(days: &[String], today: &str) -> u32 {
    let t = u16s(today);
    let set: Vec<&String> = days.iter().filter(|d| is_day(&u16s(d)) && u16s(d) <= t).collect();
    if set.is_empty() {
        return 0;
    }
    let has = |c: &str| set.iter().any(|d| d.as_str() == c);
    let mut cursor = if has(today) { today.to_string() } else { prev_day(today) };
    if !has(&cursor) {
        return 0;
    }
    let mut n = 0;
    for _ in 0..STREAK_CAP {
        if !has(&cursor) {
            break;
        }
        n += 1;
        cursor = prev_day(&cursor);
    }
    n
}

/// `familyRewardBalance(child, today)` over the child's aliases.
fn balance(cx: &Context, today: &str, aliases: &[String]) -> Jv {
    let mut awards: Vec<Jv> = load(cx).into_iter().filter(|a| text_of(a, "childDeviceId").is_some_and(|c| aliases.iter().any(|x| u16s(x) == c))).collect();
    awards.sort_by(|a, b| text_of(b, "day").unwrap_or(&[]).cmp(text_of(a, "day").unwrap_or(&[])));
    let days: Vec<String> = awards.iter().map(|a| lossy(text_of(a, "day").unwrap_or(&[]))).collect();
    let mut o = Lit::new();
    o.set("points", Some(Jv::Num(awards.len() as f64 * FAMILY_REWARD_POINTS)));
    o.set("count", Some(Jv::Num(awards.len() as f64)));
    o.set("streak", Some(Jv::Num(streak(&days, today) as f64)));
    o.set("lastDay", awards.first().and_then(|a| a.get("day").cloned()));
    o.set("awards", Some(Jv::Arr(awards)));
    js::lit_jv(&o)
}

/// `pocketMoneySenderRole` (11.14, 11.24): `Ok` = the sender is the `child`
/// itself or a `guardian` of it, `Err` = the check that held it — every one
/// can still change without the same packet changing, so it is no refusal:
///
/// * `line` — the named sender is not bound to the line's account;
/// * `child` — the child is neither me nor linked to me (else any contact
///   could write rows for itself „as the child");
/// * `guardians` — nobody is known as the child's guardian here: on the child
///   itself its own guardians count, elsewhere those in the round it sent;
/// * `round` — the sender is none of them.
pub fn sender_role(s: &Sender) -> Result<&'static str, &'static str> {
    if !s.line {
        return Err("line");
    }
    if s.child.is_empty() || !s.aliases.iter().any(|a| *a == s.me || s.linked.contains(a)) {
        return Err("child");
    }
    let is_sender = |id: &String| *id == s.sender || s.proven.contains(id);
    if is_sender(&s.child) {
        return Ok("child");
    }
    let guardians: &[String] = if s.is_child && s.child == s.me { &s.guardians } else { s.round.as_deref().unwrap_or(&[]) };
    if guardians.is_empty() {
        return Err("guardians");
    }
    if guardians.iter().any(is_sender) {
        Ok("guardian")
    } else {
        Err("round")
    }
}

pub fn act_rewards(cx: &Context, a: RewardsAction) -> Result<Value, CoreError> {
    Ok(match a {
        RewardsAction::Upsert { raw } => {
            let (ok, told) = upsert(cx, &js::parse(&raw)?)?;
            json!({ "ok": ok, "told": told })
        }
        RewardsAction::Mint { child, task, today, occ, me, mine } => {
            let (award, told) = mint(cx, &child, &js::parse(&task)?, &today, occ.as_deref(), &me, mine)?;
            json!({ "award": award.map(|a| a.text()), "told": told })
        }
        RewardsAction::DropTest { child } => {
            if !child.starts_with(TEST_CHILD) {
                return Ok(json!({ "dropped": 0 }));
            }
            let mut list = read_ledger(cx);
            let before = list.len();
            list.retain(|a| !js::is_text(a.get("childDeviceId"), &child));
            let dropped = before - list.len();
            json!({ "dropped": if dropped == 0 || write_ledger(cx, &list) { dropped } else { 0 } })
        }
    })
}

pub fn query_rewards(cx: &Context, q: RewardsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        RewardsQuery::Load {} => json!(Jv::Arr(load(cx)).text()),
        RewardsQuery::Sanitize { raw } => match sanitize(cx, &js::parse(&raw)?) {
            None => Value::Null,
            Some(a) => json!(a.text()),
        },
        RewardsQuery::Balance { today, aliases } => json!(balance(cx, &today, &aliases).text()),
        RewardsQuery::Streak { days, today } => json!(streak(&days, &today)),
        RewardsQuery::Points => crate::jsv::jv::num_value(FAMILY_REWARD_POINTS),
        RewardsQuery::Mine { me, child, my_child } => json!(!me.is_empty() && !child.is_empty() && my_child),
        RewardsQuery::Day { y, m, d } => {
            let two = |n: f64| format!("{:0>2}", crate::js::js_num(n));
            json!(format!("{}-{}-{}", crate::js::js_num(y), two(m), two(d)))
        }
        RewardsQuery::Targets { child, round, is_child, guardians } => {
            let ids = round.unwrap_or_else(|| if is_child { guardians } else { Vec::new() });
            json!(std::iter::once(child).chain(ids).collect::<Vec<_>>())
        }
        RewardsQuery::Sender(s) => match sender_role(&s) {
            Ok(role) => json!({ "role": role }),
            Err(why) => json!({ "role": null, "why": why }),
        },
    })
}

// ── the old family group's move ─────────────────────────────────────────────

/// `readLegacyGroups()` of the record's stored text.
fn legacy_groups(raw: Option<&str>) -> Vec<Jv> {
    let Some(v) = Jv::parse(raw.unwrap_or("{}")) else { return Vec::new() };
    if !matches!(v, Jv::Obj(_)) {
        return Vec::new();
    }
    entries(&v)
        .unwrap_or_default()
        .into_iter()
        .map(|(_, g)| g)
        .filter(|g| g.truthy() && text_of(g, "id").is_some_and(|s| !s.is_empty()) && matches!(g.get("members"), Some(Jv::Arr(_))))
        .collect()
}

fn answer<'a>(list: &'a Option<Vec<(Value, Value)>>, k: &Jv) -> Option<&'a Value> {
    let key = k.to_value();
    list.as_ref()?.iter().find(|(id, _)| id == &key).map(|(_, v)| v)
}

/// The move's plan: `Err(need)` while the web has not answered.
#[allow(clippy::too_many_arguments)]
fn plan(
    cx: &Context,
    legacy: Option<&str>,
    me: &str,
    own_name: &Value,
    chats: &[String],
    may_join: &Option<Vec<String>>,
    names: &Option<Vec<(Value, Value)>>,
    family: &Option<Vec<(Value, Value)>>,
) -> Result<Value, CoreError> {
    if me.is_empty() || js::read(cx, &keys::AREGOLAND_FAMILY_GROUPS_MIGRATED_V1).is_some_and(|m| !m.is_empty()) {
        return Ok(json!({ "skip": true }));
    }
    let metas = meta_all(cx);
    let mine: Vec<Jv> = legacy_groups(legacy)
        .into_iter()
        .filter(|g| array(g.get("members")).map(|l| l.iter().any(|m| chain(Some(m), "deviceId").ok().flatten().is_some_and(|d| d.is_str(me)))).unwrap_or(false))
        .collect();
    // What the rule may turn on, gathered first: the level for every group
    // without a card, the names as sent for every member and creator not me.
    let mut need_join = Vec::new();
    let mut need_names: Vec<Value> = Vec::new();
    for g in &mine {
        let id = lossy(text_of(g, "id").unwrap_or(&[]));
        if !js::truthy(get(&metas, &id)?.as_ref()) {
            need_join.push(id);
        }
        let creator = g.get("creatorId").cloned().unwrap_or(Jv::Null);
        let mut ids = vec![creator];
        for m in array(g.get("members"))? {
            ids.push(chain(Some(m), "deviceId")?.unwrap_or(Jv::Null));
        }
        for d in ids {
            if d.truthy() && !d.is_str(me) && !need_names.contains(&d.to_value()) {
                need_names.push(d.to_value());
            }
        }
    }
    if may_join.is_none() || names.is_none() {
        return Ok(json!({ "need": { "mayJoin": need_join, "names": need_names } }));
    }
    let may = may_join.as_ref().expect("checked");
    // A record without a creator id names nobody: an empty name.
    let name_of = |d: &Jv| -> Value {
        if !d.truthy() {
            json!("")
        } else if d.is_str(me) {
            own_name.clone()
        } else {
            answer(names, d).cloned().unwrap_or(Value::Null)
        }
    };
    let mut steps = Vec::new();
    let mut deferred = Lit::new();
    let mut need_family: Vec<Value> = Vec::new();
    for g in &mine {
        let id = lossy(text_of(g, "id").unwrap_or(&[]));
        let has_meta = js::truthy(get(&metas, &id)?.as_ref());
        if !has_meta && !may.contains(&id) {
            deferred.set(&id, Some(g.clone()));
            continue;
        }
        let name = match g.get("name") {
            Some(n) if n.truthy() => n.to_value(),
            _ => {
                let creator = g.get("creatorId").cloned().unwrap_or(Jv::Null);
                let who = name_of(&creator);
                match answer(family, &Jv::from_value(&who)) {
                    Some(f) => f.clone(),
                    None => {
                        if !need_family.contains(&who) {
                            need_family.push(who);
                        }
                        Value::Null
                    }
                }
            }
        };
        let mut step = json!({ "id": id });
        if !has_meta {
            let created = match g.get("updatedAt") {
                Some(t) if t.truthy() => t.to_value(),
                _ => iso(cx.clock.now() as f64).to_value(),
            };
            // As text: the member order is the stored one.
            let mut o = Lit::new();
            o.set("id", Some(Jv::s(&id)));
            o.set("name", Some(Jv::from_value(&name)));
            o.set("createdAt", Some(Jv::from_value(&created)));
            step["meta"] = json!(js::lit_jv(&o).text());
        }
        if load_members(cx, &id)?.is_empty() {
            let creator = g.get("creatorId").cloned();
            let mut members = Vec::new();
            for m in array(g.get("members"))? {
                let d = chain(Some(m), "deviceId")?;
                let Some(d) = d.filter(Jv::truthy) else { continue };
                let role = if js::same(Some(&d), creator.as_ref()) { "owner" } else { "member" };
                let mut o = Lit::new();
                o.set("deviceId", Some(d.clone()));
                o.set("displayName", Some(Jv::from_value(&name_of(&d))));
                o.set("role", Some(Jv::s(role)));
                members.push(js::lit_jv(&o));
            }
            if !members.is_empty() {
                step["members"] = json!(Jv::Arr(members).text());
            }
        }
        if !chats.contains(&id) {
            step["chat"] = json!({ "name": name });
        }
        steps.push(step);
    }
    if family.is_none() && !need_family.is_empty() {
        return Ok(json!({ "need": { "family": need_family } }));
    }
    let deferred = (!deferred.is_empty()).then(|| js::lit_jv(&deferred).text());
    Ok(json!({ "steps": steps, "deferred": deferred }))
}

/// The stored cards with the family mark, the mark taken off (`{system, ...rest}`),
/// each with its `Object.keys`. Read with a refused write (6912).
fn marks(cx: &Context) -> Vec<Value> {
    let list = match js::read(cx, &keys::AREGOLAND_GROUP_META).as_deref().map(Jv::parse) {
        None => Some(Jv::Obj(Jv::obj())),
        Some(v) => v,
    };
    let Some(v @ Jv::Obj(_)) = list else { return Vec::new() };
    let mut out = Vec::new();
    for (_, meta) in entries(&v).unwrap_or_default() {
        let kind = chain(Some(&meta), "system").ok().flatten();
        if !js::is_text(chain(kind.as_ref(), "kind").ok().flatten().as_ref(), "family") {
            continue;
        }
        let mut rest = meta.spread();
        rest.remove("system");
        let keys: Vec<String> = rest.keys().map(str::to_string).collect();
        out.push(json!({ "text": Jv::Obj(rest).text(), "keys": keys }));
    }
    out
}

pub fn query_move(cx: &Context, q: MoveQuery) -> Result<Value, CoreError> {
    match q {
        MoveQuery::Plan { legacy, me, own_name, chats, may_join, names, family } => {
            plan(cx, legacy.as_deref(), &me, &own_name, &chats, &may_join, &names, &family)
        }
        MoveQuery::Marks {} => Ok(Value::Array(marks(cx))),
        MoveQuery::Drops { keys: all } => {
            let mut out = vec![FAMILY_GROUPS.to_string(), FAMILY_GROUP_HOLD.to_string()];
            out.extend(all.into_iter().filter(|k| k.starts_with(FAMILY_GROUP_PENDING_PREFIX)));
            Ok(json!(out))
        }
        MoveQuery::Shares { shares } => Ok(json!(shares
            .iter()
            .filter(|s| s.get("kind").and_then(Value::as_str) == Some("family_group"))
            .map(|s| s.get("id").cloned().unwrap_or(Value::Null))
            .collect::<Vec<_>>())),
        MoveQuery::Chat { id, name, now } => {
            let mut o = Jv::obj();
            o.set("id", Jv::s(&id));
            o.set("name", Jv::s(&name));
            o.set("avatarUrl", Jv::s(""));
            o.set("isGroup", Jv::Bool(true));
            o.set("lastMessage", Jv::s(""));
            o.set("time", Jv::s(""));
            o.set("sortKey", Jv::Num(now));
            o.set("unreadCount", Jv::Num(0.0));
            o.set("roomId", Jv::s(&id));
            Ok(json!(Jv::Obj(o).text()))
        }
    }
}

pub fn act_move(cx: &Context, a: MoveAction) -> Result<Value, CoreError> {
    match a {
        MoveAction::Done {} => {
            let at = iso(cx.clock.now() as f64);
            Ok(json!(js::write(cx, &keys::AREGOLAND_FAMILY_GROUPS_MIGRATED_V1, &lossy(at.as_str().unwrap_or(&[])))))
        }
    }
}
