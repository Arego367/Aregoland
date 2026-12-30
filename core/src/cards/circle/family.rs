//! The circle's family parts (card 11 11.24 and 11.25, 3893b), moved into the
//! core from `src/app/lib/family-sender.ts` and
//! `src/app/lib/family-group-migrate.ts`. Both web files are adapters over
//! this since.
//!
//! * [`Sender`] — who sent a pocket money packet about a child: the child, a
//!   guardian of it or neither ([`sender_role`], 4477xd). The family points
//!   that stood here too are gone (6791bb, Vision#124).
//! * [`MoveQuery`]/[`MoveAction`] — the old family group's move into a normal
//!   group (1039b, 1380, 2950h): which legacy records become groups (only mine,
//!   only where the level lets a group come into being here — otherwise they
//!   wait), with the creator as owner and the names as sent; which stored cards
//!   lose the family mark; the once-only marker.
//!
//! What stays on the web: for the move, reading and dropping
//! the legacy stores (undeclared keys of a line that no longer exists), the
//! writes through the group, chat and share adapters, and what other cards
//! answer (my device id, whether a child is mine, a child's aliases, the names
//! as sent, the level, the chat rows) — handed in, or asked for with `{need}`.

use serde_json::{json, Value};

use super::groups::{array, chain, entries, get, iso, load_members, meta_all};
use crate::cards::people::js::{self, Lit};
use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The legacy family groups' stores the move drops (`family-group-migrate.ts`).
const FAMILY_GROUPS: &str = "aregoland_family_groups";
const FAMILY_GROUP_HOLD: &str = "aregoland_family_group_hold";
const FAMILY_GROUP_PENDING_PREFIX: &str = "aregoland_family_group_pending_";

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

impl Sender {
    pub fn parse(v: Value) -> Result<Self, String> {
        let mut m = Members::object(v, "family sender query")?;
        let out = Sender {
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

fn text_of<'a>(o: &'a Jv, k: &str) -> Option<&'a [u16]> {
    o.get(k).and_then(Jv::as_str)
}

// ── who sent a packet about a child ─────────────────────────────────────────

/// `pocketMoneySenderRole` (11.14): `Ok` = the sender is the `child`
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

pub fn query_sender(s: &Sender) -> Value {
    match sender_role(s) {
        Ok(role) => json!({ "role": role }),
        Err(why) => json!({ "role": null, "why": why }),
    }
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
