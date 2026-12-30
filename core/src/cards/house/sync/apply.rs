//! A received house state applied (4478ar; card 6 6.23, 6.141): the order the
//! web's inbox (`use-inbox-listener.ts`, branch `space_sync`) runs the house
//! rules in, as one action for the native apps. No rule of its own stands
//! here: every check, merge and gate is the one the web calls, by its name.
//!
//! `applyHouseSync(msg, sender, me, accountKey, clock)`: `msg` is the opened
//! state, `sender` the id the envelope's 1:1 session proves (never a field of
//! `msg`), `accountKey` this account's public key. Asked as a question it
//! writes nothing; run as an action it writes in the round in which nothing is
//! missing any more. `clock` stays the same over the rounds of one state — it
//! stands in the questions, so another moment would ask them anew.
//!
//! Three ways, as on the web:
//!
//! * **refused** — the sender has no say here (`admitSpaceSync`), or the house
//!   was cleared or closed on this device. Nothing changes, nobody is told.
//! * **stale** — the version is not newer: only what carries its own proof or
//!   can only grow comes in (named deletions, list entries this device lacks,
//!   plain fields with a newer stamp, reports, posts, the roster with its
//!   signed records).
//! * **full** — the whole state is merged.
//!
//! What another card keeps, or what has to be said or sent, is not done here
//! but named in the answer: `purgeChannels`, `newChannels` (their read mark),
//! `alIds`, `timetable`, `holidays`, `childConfigs`, `reports`, `events`,
//! `access`, `founderChange`, `dropped`, and under `send` who should be shown
//! this device's state and why.
//!
//! Asked of the platform, beyond what the called rules ask: `folderPolicies`
//! (card 10's check of the signed folder rules) and `folderPoliciesCombine`.

use serde_json::{json, Map, Value};

use super::super::js::{self, R};
use super::super::{lists, store};
use super::ask::{Halt, Run};
use super::audience;
use super::members::{self as mb, same, truthy};
use crate::cards::app::{fsk, gossip};
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

pub const OP: &str = "applyHouseSync";

/// The fields of the founder's succession, gone since 1617.
const SUCCESSION_FIELDS: [&str; 4] = ["heirOrder", "heirEligibility", "inactivitySuccessionDays", "founderDeletion"];
/// Rounds one rule may ask this module's own rules before it counts as stuck.
const MAX_OWN_ROUNDS: usize = 512;

/// `None` = an answer of the platform is still missing.
type Asked<T> = Run<Option<T>>;

macro_rules! got {
    ($e:expr) => {
        match $e? {
            Some(v) => v,
            None => return Ok(None),
        }
    };
}

/// An argument that crosses as JSON text (`undefined` left out).
fn t(v: Option<&Jv>) -> Value {
    v.map_or(Value::Null, |v| Value::String(v.text()))
}

fn txt(v: &Jv) -> Value {
    Value::String(v.text())
}

fn s(v: &str) -> Jv {
    Jv::s(v)
}

/// An object as the web writes it: an `undefined` member is left out.
fn obj(members: &[(&str, Option<Jv>)]) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        if let Some(v) = v {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

/// `{...o, k: v}` where `undefined` is not stored.
fn put(o: &mut JsObject<Jv>, k: &str, v: Option<Jv>) {
    match v {
        Some(v) => o.set(k, v),
        None => {
            o.remove(k);
        }
    }
}

/// `v.k` of a stored house or a received state (never throws on a missing one).
fn of(v: Option<&Jv>, k: &str) -> Option<Jv> {
    js::opt(v, k)
}

fn arr(v: Option<Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `v.rooms ?? v.subrooms`.
fn rooms_of(v: Option<&Jv>) -> Option<Jv> {
    let r = of(v, "rooms");
    if js::nullish(r.as_ref()) { of(v, "subrooms") } else { r }
}

fn ids(v: &[U16]) -> Jv {
    Jv::Arr(v.iter().cloned().map(Jv::Str).collect())
}

fn id_list(v: Option<Jv>) -> Vec<U16> {
    arr(v).into_iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect()
}

fn is_mls(v: Option<&Jv>) -> bool {
    of(v, "encryptionProtocol").is_some_and(|p| p.is_str("mls"))
}

/// The version number of a meta.
fn version_of(meta: Option<&Jv>) -> Option<Jv> {
    of(meta, "version")
}

/// The ids of every channel of a house, the rooms' included.
fn channel_ids(house: Option<&Jv>) -> Vec<U16> {
    let mut out = Vec::new();
    let mut add = |list: Option<Jv>| {
        for c in arr(list) {
            if let Some(Jv::Str(id)) = of(Some(&c), "id") {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
        }
    };
    add(of(house, "channels"));
    for r in arr(rooms_of(house)) {
        add(of(Some(&r), "channels"));
    }
    out
}

/// Who answers a rule's question.
enum Own {
    Given(Value),
    /// Card 6, but an answer it needs itself is still missing.
    Open,
    Platform,
}

/// The run: what is asked, answered, and which sender's rights `may` reads.
struct Host<'a> {
    cx: &'a Context,
    clock: f64,
    answers: Map<String, Value>,
    need: Vec<Value>,
    /// The sender's authority, for the rules that ask `may(group)`.
    auth: Option<Jv>,
}

impl Host<'_> {
    /// One of card 6's rules by its name; the answer as a value.
    fn call(&mut self, part: &str, op: &str, args: Vec<(&str, Value)>) -> Asked<Option<Jv>> {
        let mut known = self.answers.clone();
        for _ in 0..MAX_OWN_ROUNDS {
            let mut m = Map::new();
            for (k, v) in &args {
                m.insert((*k).to_string(), v.clone());
            }
            if part == "roles" {
                m.insert("clock".into(), json!(Jv::Num(self.clock).text()));
            }
            if part != "lists" {
                m.insert("answers".into(), Value::Object(known.clone()));
            }
            let mut m = Members::object(Value::Object(m), "house sync apply").map_err(super::super::bad)?;
            let out = match part {
                "lists" => lists::query(op, &mut m)?,
                "sync" => super::query(self.cx, op, &mut m)?,
                "line" => super::super::line::query(self.cx, op, &mut m)?,
                "roles" => super::super::roles::query(self.cx, op, &mut m)?,
                "rights" => super::super::rights::query(self.cx, op, &mut m)?,
                "server" => super::super::server::query(self.cx, op, &mut m)?,
                _ => return Err(super::super::unknown(part, op).into()),
            };
            m.done().map_err(super::super::bad)?;
            let Some(Value::Array(need)) = out.get("need") else {
                return Ok(Some(match out {
                    Value::Null => None,
                    Value::String(text) => Some(Jv::parse(&text).unwrap_or_else(|| s(&text))),
                    other => Some(Jv::from_value(&other)),
                }));
            };
            let mut open = false;
            for n in need {
                let (key, f) = (n["key"].as_str().unwrap_or_default(), n["fn"].as_str().unwrap_or_default());
                let given: Vec<Option<Jv>> = n["args"].as_array().map(|a| a.iter().map(|x| x.as_str().and_then(Jv::parse)).collect()).unwrap_or_default();
                match self.own_rule(f, &given)? {
                    Own::Given(v) => {
                        known.insert(key.to_string(), v);
                    }
                    // What it hangs on is asked already.
                    Own::Open => open = true,
                    Own::Platform => {
                        open = true;
                        if !self.need.contains(n) {
                            self.need.push(n.clone());
                        }
                    }
                }
            }
            if open {
                return Ok(None);
            }
        }
        Err(super::super::bad(format!("house sync apply: `{op}` keeps asking")).into())
    }

    /// The questions of a rule that card 6 answers itself.
    fn own_rule(&mut self, f: &str, a: &[Option<Jv>]) -> Run<Own> {
        let at = |i: usize| t(a.get(i).and_then(Option::as_ref));
        let done = match f {
            "may" => {
                let group = a.first().and_then(Option::as_ref).and_then(Jv::as_str).map(lossy).unwrap_or_default();
                return Ok(Own::Given(Value::Bool(self.may(&group))));
            }
            "activeNodeGrant" => self.call("roles", "activeNodeGrant", vec![("space", at(0)), ("nodeId", at(1))])?.map(|g| Some(Jv::Bool(truthy(g.as_ref())))),
            "verifyIncomingNodeGrants" | "resolveIncomingFounderId" => self.call("roles", f, vec![("args", at(0))])?,
            "verifyMemberDevices" => self.call("roles", f, vec![("spaceId", at(0)), ("memberId", at(1)), ("proof", at(2)), ("now", at(3))])?,
            "canAccessRoom" => self.call("sync", f, vec![("rooms", at(0)), ("room", at(1)), ("deviceId", at(2)), ("members", at(3))])?,
            "guardians" => self.call("rights", "guardiansOf", vec![("childId", at(0))])?,
            _ => return Ok(Own::Platform),
        };
        Ok(done.map_or(Own::Open, |v| Own::Given(v.map_or(Value::Null, |v| v.to_value()))))
    }

    /// `spaceSyncSenderMay(auth, field)` for the sender (`false` without one).
    fn may(&self, field: &str) -> bool {
        self.auth.as_ref().is_some_and(|a| audience::sender_may(a, field))
    }

    /// A question only another card answers.
    fn platform(&mut self, f: &str, args: Vec<Value>) -> Option<Option<Jv>> {
        let key = Value::Array(std::iter::once(Value::String(f.into())).chain(args.iter().cloned()).collect()).to_string();
        if let Some(v) = self.answers.get(&key) {
            return Some(match v {
                Value::Null => None,
                Value::String(text) => Jv::parse(text),
                other => Some(Jv::from_value(other)),
            });
        }
        self.need.push(json!({ "key": key, "fn": f, "args": args }));
        None
    }

    /// An action of card 6 whose questions are all answered.
    fn act(&self, part: &str, op: &str, args: Vec<(&str, Value)>) -> R<Value> {
        let mut m = Map::new();
        m.insert("answers".into(), Value::Object(self.answers.clone()));
        for (k, v) in args {
            m.insert(k.to_string(), v);
        }
        let mut m = Members::object(Value::Object(m), "house sync apply").map_err(super::super::bad)?;
        match part {
            "roles" => super::super::roles::act(self.cx, op, &mut m),
            "look" => super::super::look::act(self.cx, op, &mut m),
            _ => super::super::emojis::act(self.cx, op, &mut m),
        }
    }
}

/// The records of a state whose signatures count, checked once for both ways.
struct Proven {
    founder: Option<Jv>,
    /// The founder's hand-over was taken: who he was before.
    changed: bool,
    first_sync: bool,
    old_founder: Option<Jv>,
    former: Option<Jv>,
    transfers: Vec<Jv>,
    /// The pinned founder is a sibling of the one the state names.
    sibling: bool,
    delegations: Jv,
    devices: Jv,
    bundles: Jv,
    device_bundles: Jv,
    matrix: Jv,
    grants: Jv,
    al_id: Jv,
    fsk: Jv,
    policies: Vec<Jv>,
    node_grants: Vec<Jv>,
}

struct Call {
    msg: Jv,
    id: Jv,
    sender: Jv,
    me: Jv,
    account_key: Option<Jv>,
}

pub fn query(cx: &Context, m: &mut Members) -> R<Value> {
    entry(cx, m, false)
}

pub fn act(cx: &Context, m: &mut Members) -> R<Value> {
    entry(cx, m, true)
}

fn entry(cx: &Context, m: &mut Members, write: bool) -> R<Value> {
    let answers = match m.opt_value("answers").map_err(super::super::bad)? {
        Some(Value::Object(o)) => o,
        _ => Map::new(),
    };
    let (msg, sender, me) = (js::need(m, "msg")?, js::need(m, "sender")?, js::need(m, "me")?);
    let account_key = js::arg(m, "accountKey")?;
    let Some(Jv::Num(clock)) = js::arg(m, "clock")? else {
        return Err(super::super::bad("house sync apply: `clock` is no number".into()));
    };
    let id = match of(Some(&msg), "space_id") {
        Some(id @ Jv::Str(_)) if id.truthy() => id,
        _ => return Ok(refused("no-house")),
    };
    let mut h = Host { cx, clock, answers, need: Vec::new(), auth: None };
    let out = run(&mut h, &Call { msg, id, sender, me, account_key }, write);
    // As every batched rule: with an answer missing the round's result (or its
    // failure on a stand-in) does not count.
    if !h.need.is_empty() {
        return Ok(json!({ "need": h.need }));
    }
    match out {
        Ok(Some(v)) => Ok(v),
        Ok(None) => Err(super::super::bad("house sync apply: stopped without a question".into())),
        Err(Halt::Err(e)) => Err(e),
    }
}

fn refused(why: &str) -> Value {
    json!({ "how": "refused", "why": why })
}

fn run(h: &mut Host, c: &Call, write: bool) -> Asked<Value> {
    let raw = pjs::read(h.cx, &keys::AREGOLAND_SPACES).unwrap_or_else(|| "[]".into());
    let mut houses = match pjs::parse(&raw)? {
        Jv::Arr(a) => a,
        _ => return Err(pjs::type_err().into()),
    };
    let at = houses.iter().position(|x| same(of(Some(x), "id").as_ref(), Some(&c.id)));
    let local = at.map(|i| houses[i].clone());

    let admitted = got!(admission(h, c, local.as_ref()));
    if !truthy(of(Some(&admitted), "ok").as_ref()) {
        let why = of(Some(&admitted), "reason").and_then(|r| r.as_str().map(lossy)).unwrap_or_default();
        return Ok(Some(refused(&why)));
    }
    // A cleared or closed house does not come back with a late state.
    let cleared = pjs::read(h.cx, &keys::AREGOLAND_DELETED_SPACES).and_then(|x| pjs::parse_stored(&x));
    if arr(cleared).contains(&c.id) {
        return Ok(Some(refused("cleared")));
    }
    if truthy(got!(h.call("roles", "isSpaceDead", vec![("spaceId", txt(&c.id))])).as_ref()) {
        return Ok(Some(refused("closed")));
    }

    let p = got!(proven(h, c, local.as_ref(), of(Some(&admitted), "anchoredFounderId")));
    let mut out = Out::default();
    if let Some(space) = &local {
        h.auth = Some(got!(authority_here(h, c, space, &p)));
        matrix_behind(c, space, &p, &mut out)?;
    }
    let meta = of(Some(&c.msg), "versionMeta");
    let version = if js::nullish(meta.as_ref()) { None } else { gossip::sanitize(meta.as_ref()) };
    if let (Some(space), false) = (&local, js::nullish(meta.as_ref())) {
        let newer = match &version {
            None => false,
            Some(v) => {
                let mut gate = v.spread();
                gate.set("lastChangedBy", c.sender.clone());
                if let Some(role) = of(h.auth.as_ref(), "role") {
                    gate.set("lastChangedRole", role);
                }
                gossip::accept(&held_version(h.cx, &c.id), &Jv::Obj(gate))
            }
        };
        if !newer {
            let next = got!(stale(h, c, space, &p, &mut out));
            if write && h.need.is_empty() {
                if let Some(next) = next {
                    houses[at.unwrap()] = next;
                    out.stored = pjs::write(h.cx, &keys::AREGOLAND_SPACES, &Jv::Arr(houses).text());
                    if out.count_up && out.stored {
                        let member = mb::find(of(Some(space), "members").as_ref(), Some(&c.me))?;
                        let role = of(member.as_ref(), "role").unwrap_or_else(|| s("guest"));
                        gossip::increment(h.cx, &lossy(c.id.as_str().unwrap_or_default()), Some(&c.me), Some(&role))?;
                    }
                }
            }
            return Ok(Some(out.value("stale")));
        }
    }
    full(h, c, houses, at, &p, version, out, write)
}

/// The version meta this device holds for a house (`{}` for none).
fn held_version(cx: &Context, id: &Jv) -> Jv {
    gossip::get(cx, &lossy(id.as_str().unwrap_or_default())).unwrap_or(Jv::Obj(JsObject::new()))
}

/// `admitSpaceSync`: the own join intent comes from the marks this device set.
fn admission(h: &mut Host, c: &Call, local: Option<&Jv>) -> Asked<Jv> {
    let (mut intent, mut asked) = (false, None);
    if local.is_none() {
        let clock = txt(&Jv::Num(h.clock));
        let marks = arr(got!(h.call("server", "loadPendingRequests", vec![("at", clock.clone())])));
        if let Some(mark) = marks.iter().find(|r| same(of(Some(r), "space_id").as_ref(), Some(&c.id))) {
            intent = true;
            asked = of(Some(mark), "gruender_id").filter(Jv::truthy);
        } else if truthy(got!(h.call("roles", "hasSpaceJoinWish", vec![("spaceId", txt(&c.id))])).as_ref()) {
            intent = true;
            asked = got!(h.call("server", "peekHeldJoinResponseFounder", vec![("at", clock), ("spaceId", txt(&c.id))]));
        }
    }
    let house = local.map(|l| obj(&[("members", of(Some(l), "members")), ("founderId", of(Some(l), "founderId")), ("nodeGrants", of(Some(l), "nodeGrants"))]));
    let msg = Some(&c.msg);
    let input = obj(&[
        ("spaceId", Some(c.id.clone())),
        ("senderDeviceId", Some(c.sender.clone())),
        ("myDeviceId", Some(c.me.clone())),
        ("myAccountKeyJwk", c.account_key.clone()),
        ("localSpace", house),
        ("incomingMembers", of(msg, "members").filter(|m| matches!(m, Jv::Arr(_)))),
        ("incomingNodeGrants", of(msg, "nodeGrants")),
        ("hasOwnJoinIntent", Some(Jv::Bool(intent))),
        ("ownJoinFounderId", Some(asked.unwrap_or_else(|| s("")))),
        ("incomingTransfer", of(msg, "founderTransfer")),
        ("incomingChain", of(msg, "founderTransferChain")),
        ("localTransfer", of(local, "founderTransfer")),
        ("localChain", of(local, "founderTransferChain")),
        ("now", Some(Jv::Num(h.clock))),
    ]);
    let at = txt(&Jv::Num(h.clock));
    Ok(got!(h.call("line", "admitSpaceSync", vec![("input", txt(&input)), ("at", at)])).or(Some(Jv::Null)))
}

/// Every signed record of the state against the founder that counts here.
fn proven(h: &mut Host, c: &Call, local: Option<&Jv>, anchored: Option<Jv>) -> Asked<Proven> {
    let msg = Some(&c.msg);
    let now = Jv::Num(h.clock);
    let id = txt(&c.id);
    let (held, sent) = (of(local, "members"), of(msg, "members"));
    let pinned = of(local, "founderId").filter(Jv::truthy).or_else(|| anchored.clone());
    let sibling = got!(h.call("roles", "founderBehindPinnedSibling", vec![
        ("spaceId", id.clone()), ("pinnedFounderId", t(pinned.as_ref())), ("incomingFounderId", t(of(msg, "founderId").as_ref())),
        ("incomingMembers", t(sent.as_ref())), ("now", txt(&now)),
    ])).filter(|v| !matches!(v, Jv::Null));
    let res = got!(h.call("roles", "resolveIncomingFounderId", vec![("args", txt(&obj(&[
        ("spaceId", Some(c.id.clone())),
        ("localFounderId", sibling.clone().or_else(|| of(local, "founderId"))),
        ("incomingFounderId", sibling.clone().or(anchored).or_else(|| of(msg, "founderId"))),
        ("incomingTransfer", of(msg, "founderTransfer")),
        ("incomingChain", of(msg, "founderTransferChain")),
        ("localTransfer", of(local, "founderTransfer")),
        ("localChain", of(local, "founderTransferChain")),
        ("now", Some(now.clone())),
    ])))]));
    let res = res.as_ref();
    let founder = of(res, "founderId");
    let changed = truthy(of(res, "changed").as_ref());
    // `{spaceId, founderId, localGrant, incomingGrant, now}` of the signed records.
    let signed = |k: &str| {
        txt(&obj(&[
            ("spaceId", Some(c.id.clone())), ("founderId", founder.clone()), ("localGrant", of(local, k)),
            ("incomingGrant", of(msg, k)), ("now", Some(now.clone())),
        ]))
    };
    let records = |k: &str| {
        txt(&obj(&[
            ("spaceId", Some(c.id.clone())), ("founderId", founder.clone()), ("local", of(local, k)),
            ("incoming", of(msg, k)), ("now", Some(now.clone())),
        ]))
    };
    let delegations = got!(h.call("roles", "mergeRoleDelegations", vec![
        ("spaceId", id.clone()), ("founderId", t(founder.as_ref())), ("local", t(of(local, "roleDelegations").as_ref())),
        ("incoming", t(of(msg, "roleDelegations").as_ref())),
    ])).unwrap_or(Jv::Arr(Vec::new()));
    let devices = got!(h.call("roles", "computeBestMemberDevices", vec![
        ("spaceId", id.clone()), ("localMembers", t(held.as_ref())), ("incomingMembers", t(sent.as_ref())), ("now", txt(&now)), ("origin", txt(&c.sender)),
    ])).unwrap_or(Jv::Arr(Vec::new()));
    let bundles = got!(h.call("roles", "computeBestMemberBundles", vec![("localMembers", t(held.as_ref())), ("incomingMembers", t(sent.as_ref()))]))
        .unwrap_or(Jv::Arr(Vec::new()));
    let device_bundles = got!(h.call("roles", "computeBestDeviceBundles", vec![
        ("localMembers", t(held.as_ref())), ("incomingMembers", t(sent.as_ref())), ("verifiedDevices", txt(&devices)),
    ])).unwrap_or(Jv::Arr(Vec::new()));
    let matrix = got!(h.call("roles", "resolveIncomingRoleMatrix", vec![("args", txt(&obj(&[
        ("spaceId", Some(c.id.clone())), ("founderId", founder.clone()), ("localCustomRoles", of(local, "customRoles")),
        ("localGrant", of(local, "roleMatrix")), ("incomingCustomRoles", of(msg, "customRoles")), ("incomingGrant", of(msg, "roleMatrix")),
        ("knownDelegations", Some(delegations.clone())), ("now", Some(now.clone())),
    ])))])).unwrap_or(Jv::Null);
    // 3005: a role founder-only here OR in the state is given by no delegate.
    let mut founder_only: Vec<Jv> = Vec::new();
    for from in [local, Some(&matrix)] {
        let space = obj(&[("founderId", founder.clone()), ("customRoles", of(from, "customRoles")), ("roleMatrix", of(from, "roleMatrix"))]);
        for name in arr(got!(h.call("roles", "founderOnlyRoleNames", vec![("space", txt(&space))]))) {
            if !founder_only.contains(&name) {
                founder_only.push(name);
            }
        }
    }
    let grants = got!(h.call("roles", "computeBestGrants", vec![
        ("spaceId", id), ("founderId", t(founder.as_ref())), ("localMembers", t(held.as_ref())), ("incomingMembers", t(sent.as_ref())),
        ("knownDelegations", txt(&delegations)), ("founderOnlyRoles", txt(&Jv::Arr(founder_only))),
    ])).unwrap_or(Jv::Null);
    let al_id = got!(h.call("roles", "resolveIncomingSpaceAlIdGrant", vec![("args", signed("alIdGrant"))])).unwrap_or(Jv::Null);
    let fsk = got!(h.call("roles", "resolveIncomingSpaceFskGrant", vec![("args", signed("fskGrant"))])).unwrap_or(Jv::Null);
    let node_grants = arr(got!(h.call("roles", "verifyIncomingNodeGrants", vec![("args", records("nodeGrants"))])));
    // No signed folder rule in the state: nothing to check.
    let policies = if arr(of(msg, "folderSharePolicies")).is_empty() {
        Vec::new()
    } else {
        match h.platform("folderPolicies", vec![records("folderSharePolicies")]) {
            Some(v) => arr(v),
            None => return Ok(None),
        }
    };
    Ok(Some(Proven {
        old_founder: if changed { of(res, "oldFounderId") } else { None },
        former: if changed { of(res, "formerFounderIds") } else { None },
        first_sync: of(res, "via").is_some_and(|v| v.is_str("first-sync")),
        transfers: arr(of(res, "transfers")),
        sibling: sibling.is_some(),
        founder, changed, delegations, devices, bundles, device_bundles, matrix, grants, al_id, fsk, policies, node_grants,
    }))
}

/// The devices of the house's nodes, with the grants this state just proved.
fn node_readers(h: &mut Host, id: &Jv, founder: Option<Jv>, grants: Option<Jv>) -> Asked<Jv> {
    let space = obj(&[("id", Some(id.clone())), ("founderId", founder), ("nodeGrants", grants)]);
    Ok(got!(h.call("roles", "houseNodeReaders", vec![("space", txt(&space))])).or(Some(Jv::Arr(Vec::new()))))
}

fn combined_grants(h: &mut Host, c: &Call, held: Option<Jv>, p: &Proven) -> Asked<Option<Jv>> {
    h.call("roles", "combineNodeGrants", vec![("local", t(held.as_ref())), ("accepted", txt(&Jv::Arr(p.node_grants.clone()))), ("spaceId", txt(&c.id))])
}

fn combined_policies(h: &mut Host, c: &Call, held: Option<Jv>, p: &Proven) -> Option<Option<Jv>> {
    h.platform("folderPoliciesCombine", vec![t(held.as_ref()), txt(&Jv::Arr(p.policies.clone())), txt(&c.id)])
}

/// What the sender may change, read from the house as it stands here.
fn authority_here(h: &mut Host, c: &Call, space: &Jv, p: &Proven) -> Asked<Jv> {
    let house = Some(space);
    let founder = of(house, "founderId");
    let mut grants = of(house, "nodeGrants");
    if !p.node_grants.is_empty() && same(founder.as_ref(), p.founder.as_ref()) {
        grants = got!(combined_grants(h, c, grants, p));
    }
    let nodes = got!(node_readers(h, &c.id, founder.clone(), grants));
    Ok(Some(audience::sender_authority(&obj(&[
        ("members", of(house, "members")), ("customRoles", of(house, "customRoles")), ("founderId", founder),
        ("senderDeviceId", Some(c.sender.clone())), ("myDeviceId", Some(c.me.clone())), ("houseNodeIds", Some(nodes)),
    ]))?))
}

/// 5921: the sender still holds an older role matrix — show it ours.
fn matrix_behind(c: &Call, space: &Jv, p: &Proven, out: &mut Out) -> Run<()> {
    let house = Some(space);
    if !same(of(house, "founderId").as_ref(), p.founder.as_ref()) || !truthy(Some(&c.sender)) || same(Some(&c.sender), Some(&c.me)) {
        return Ok(());
    }
    let m = Some(&p.matrix);
    if !of(m, "via").is_some_and(|v| v.is_str("local")) || !truthy(p.founder.as_ref()) {
        return Ok(());
    }
    let held = of(m, "roleMatrix");
    let num = |v: Option<Jv>| match v {
        Some(Jv::Num(n)) if n.is_finite() => Some(n),
        _ => None,
    };
    let Some(ours) = num(of(held.as_ref(), "updated_at")) else { return Ok(()) };
    if !same(of(held.as_ref(), "founder_id").as_ref(), p.founder.as_ref()) {
        return Ok(());
    }
    let theirs = num(of(of(Some(&c.msg), "roleMatrix").as_ref(), "updated_at"));
    let members = of(house, "members");
    if theirs.is_none_or(|n| n < ours) && both_members(members.as_ref(), c)? {
        out.send("matrix", vec![c.sender.clone()]);
    }
    Ok(())
}

fn both_members(members: Option<&Jv>, c: &Call) -> Run<bool> {
    Ok(mb::find(members, Some(&c.sender))?.is_some() && mb::find(members, Some(&c.me))?.is_some())
}

/// What this state brings about beyond the house record.
#[derive(Default)]
struct Out {
    members: Map<String, Value>,
    send: Vec<Value>,
    stored: bool,
    /// The house now stands newer than its version says (posts came in).
    count_up: bool,
}

impl Out {
    fn note(&mut self, k: &str, v: Jv) {
        self.members.insert(k.into(), Value::String(v.text()));
    }

    fn send(&mut self, why: &str, to: Vec<Jv>) {
        self.send.push(json!({ "why": why, "to": Jv::Arr(to).to_value() }));
    }

    fn value(mut self, how: &str) -> Value {
        self.members.insert("how".into(), json!(how));
        self.members.insert("stored".into(), json!(self.stored));
        self.members.insert("send".into(), Value::Array(self.send));
        Value::Object(self.members)
    }
}

/// `deletedBySender(removed, msg.listDeletedIds, …)`: the ids the sender names
/// as deleted, beside those `removed` already holds.
fn named_deletions(h: &mut Host, c: &Call, removed: Option<Jv>, local: Option<&Jv>) -> Asked<(Vec<U16>, Vec<U16>)> {
    let none = obj(&[("channelIds", Some(Jv::Arr(Vec::new()))), ("roomIds", Some(Jv::Arr(Vec::new())))]);
    let named = got!(h.call("lists", "deletedBySender", vec![
        ("removed", txt(&removed.unwrap_or(none))), ("incoming", t(of(Some(&c.msg), "listDeletedIds").as_ref())),
        ("mayChannels", Value::Bool(h.may("channels"))), ("mayRooms", Value::Bool(h.may("rooms"))),
        ("localChannels", t(of(local, "channels").as_ref())), ("localRooms", t(rooms_of(local).as_ref())),
    ]));
    Ok(Some((id_list(of(named.as_ref(), "channelIds")), id_list(of(named.as_ref(), "roomIds")))))
}

/// The state's channels as this device may see them, without deleted ones.
fn my_channels(h: &mut Host, c: &Call, deleted: &[U16], members: Option<&Jv>) -> Asked<Option<Jv>> {
    let list = Jv::Arr(lists::without(Some(&Jv::Arr(arr(of(Some(&c.msg), "channels")))), deleted)?);
    h.call("sync", "filterChannelsForRecipient", vec![("channels", txt(&list)), ("recipientId", txt(&c.me)), ("members", t(members))])
}

/// The same of its rooms.
fn my_rooms(h: &mut Host, c: &Call, deleted: &[U16], members: Option<&Jv>, founder: Option<&Jv>) -> Asked<Option<Jv>> {
    let list = Jv::Arr(lists::rooms_without(Some(&Jv::Arr(arr(rooms_of(Some(&c.msg))))), deleted)?);
    h.call("sync", "filterRoomsForRecipient", vec![("rooms", txt(&list)), ("recipientId", txt(&c.me)), ("members", t(members)), ("founderId", t(founder))])
}

/// `mergeSpaceRoster` with what the sender may add, remove and wake.
fn roster(h: &mut Host, c: &Call, held: Option<&Jv>, founder: Option<&Jv>, grants: &Jv, released: Option<Jv>) -> Asked<(Jv, Jv)> {
    let msg = Some(&c.msg);
    let mut granted = JsObject::new();
    for pair in arr(of(Some(grants), "$map")) {
        if let Jv::Arr(kv) = pair {
            if let (Some(Jv::Str(id)), Some(at)) = (kv.first(), of(kv.get(1), "granted_at")) {
                granted.set(&lossy(id), at);
            }
        }
    }
    let opts = obj(&[
        ("wakeSenderDeviceId", Some(c.sender.clone())),
        ("releasedFounderIds", released),
        ("removalSenderDeviceId", Some(c.sender.clone())),
        ("removalSenderMay", Some(Jv::Bool(h.may("removals")))),
        ("addSenderDeviceId", Some(c.sender.clone())),
        ("addSenderMay", Some(Jv::Bool(h.may("adds")))),
        ("grantedAt", Some(Jv::Obj(granted))),
    ]);
    let merged = got!(h.call("sync", "mergeSpaceRoster", vec![
        ("local", txt(&obj(&[("members", of(held, "members")), ("removedMembers", of(held, "removedMembers"))]))),
        ("incoming", txt(&obj(&[("members", of(msg, "members")), ("removedMembers", of(msg, "removedMembers"))]))),
        ("founderId", t(founder)), ("selfDeviceId", txt(&c.me)), ("opts", txt(&opts)),
    ]));
    let m = merged.as_ref();
    Ok(Some((Jv::Arr(arr(of(m, "members"))), Jv::Arr(arr(of(m, "removedMembers"))))))
}

/// The merged roster with only proven roles, devices and key bundles.
fn proven_roster(h: &mut Host, held: Option<&Jv>, members: &Jv, removed: &Jv, founder: Option<&Jv>, handed: Option<&Proven>, grants: &Jv, p: &Proven) -> Asked<Jv> {
    let by_id = arr(of(held, "members")).into_iter().map(|m| Jv::Arr(vec![of(Some(&m), "deviceId").unwrap_or(Jv::Null), m])).collect();
    let args = obj(&[
        ("founderId", founder.cloned()),
        ("oldFounderId", handed.and_then(|p| p.old_founder.clone())),
        ("formerFounderIds", handed.and_then(|p| p.former.clone())),
        ("bestGrants", Some(grants.clone())),
        ("localById", Some(obj(&[("$map", Some(Jv::Arr(by_id)))]))),
    ]);
    let roles = got!(h.call("roles", "applyRosterRoles", vec![("members", txt(members)), ("args", txt(&args))]));
    let gone = Jv::Arr(arr(Some(removed.clone())).iter().filter_map(|r| of(Some(r), "deviceId")).collect());
    let devices = got!(h.call("roles", "applyMemberDevices", vec![("mergedMembers", t(roles.as_ref())), ("best", txt(&p.devices)), ("removedDeviceIds", txt(&gone))]));
    let bundles = arr(got!(h.call("roles", "applyMemberBundles", vec![("mergedMembers", t(devices.as_ref())), ("best", txt(&p.bundles)), ("deviceBundles", txt(&p.device_bundles))])));
    // The answer names the places that stay (`null` = all).
    let list = Jv::Arr(bundles);
    let kept = got!(h.call("roles", "dropFounderSiblingEntries", vec![("members", txt(&list)), ("founderId", t(founder))]));
    Ok(Some(match (kept, list) {
        (Some(Jv::Arr(at)), Jv::Arr(all)) => Jv::Arr(at.iter().filter_map(|i| match i {
            Jv::Num(n) => all.get(*n as usize).cloned(),
            _ => None,
        }).collect()),
        (_, list) => list,
    }))
}

/// What makes two rosters differ for the store (a new key bundle counts).
fn roster_sig(members: &[Jv], removed: &[Jv]) -> R<Vec<String>> {
    let joined = |list: Vec<Jv>, k: &str| {
        let mut ids: Vec<String> = list.iter().map(|x| of(Some(x), k).map_or(String::new(), |v| v.text())).collect();
        ids.sort();
        ids.join("|")
    };
    let mut rows = Vec::new();
    for m in members {
        let o = Some(m);
        let roles = mb::role_list(m)?;
        let devices = of(of(o, "memberDevices").as_ref(), "devices");
        let sig = of(of(of(o, "signalBundle").as_ref(), "bundle").as_ref(), "accountSig");
        let part = |v: Option<Jv>| v.map_or(String::new(), |v| v.text());
        rows.push(format!("m {} {} {} {} {} {} {} {}", part(of(o, "deviceId")), part(of(o, "role")), roles.text(), part(of(o, "displayName")),
            part(of(o, "joinedAt")), joined(arr(of(o, "rewardAwards")), "id"), joined(arr(devices), "deviceId"), part(sig)));
    }
    for r in removed {
        rows.push(format!("r {} {}", t(of(Some(r), "deviceId").as_ref()), t(of(Some(r), "removedAt").as_ref())));
    }
    rows.sort();
    Ok(rows)
}

/// The members of `before` that are not in `after` any more.
fn dropped(before: Option<Jv>, after: &Jv) -> Vec<Jv> {
    let kept: Vec<Jv> = arr(Some(after.clone())).iter().filter_map(|m| of(Some(m), "deviceId")).collect();
    arr(before).iter().filter_map(|m| of(Some(m), "deviceId")).filter(|id| !kept.contains(id)).collect()
}

/// `[k, issued_at]` of signed records, in order of their text.
fn stamps(list: Option<&Jv>, k: &str) -> Vec<String> {
    let mut out: Vec<String> = arr(list.cloned()).iter().map(|r| format!("{} {} {}", t(of(Some(r), k).as_ref()), t(of(Some(r), "issued_at").as_ref()), t(of(Some(r), "capabilities").as_ref()))).collect();
    out.sort();
    out
}

/// A signed record of the state that is newer than the one held here.
fn newer_grant(res: &Jv, k: &str, held: Option<Jv>) -> Option<Jv> {
    if !of(Some(res), "via").is_some_and(|v| v.is_str("incoming")) {
        return None;
    }
    let grant = of(Some(res), k).filter(Jv::truthy)?;
    match (of(held.as_ref(), "issued_at"), of(Some(&grant), "issued_at")) {
        (Some(Jv::Num(have)), Some(Jv::Num(new))) if new <= have => None,
        (Some(Jv::Num(_)), Some(Jv::Num(_))) => Some(grant),
        (Some(Jv::Num(_)), _) => None,
        _ => Some(grant),
    }
}

fn levels_floor(levels: Option<&Jv>) -> Jv {
    let levels = levels.and_then(|l| fsk::normalize_fsk_levels(&l.to_value()));
    Jv::Num(fsk::fsk_levels_floor(levels.as_deref()) as f64)
}

/// `recordListKnownBy`: the ids this sender has shown here.
fn known_by(h: &Host, c: &Call, prev: Option<&Jv>, house: Option<&Jv>) -> R<Option<Jv>> {
    let msg = Some(&c.msg);
    lists::record_known_by(
        prev, c.sender.as_str().unwrap_or_default(), h.may("channels") || h.may("rooms"),
        &lists::ids_of(of(msg, "channels").as_ref(), rooms_of(msg).as_ref()),
        &lists::ids_of(of(house, "channels").as_ref(), rooms_of(house).as_ref()),
    )
}

/// `plainFieldsPick`: `{take, stamps, ownNewer}`.
fn plain_fields(h: &mut Host, c: &Call, local: Option<&Jv>, fallback: bool) -> Asked<Jv> {
    let args = obj(&[("local", local.cloned()), ("incoming", Some(c.msg.clone())), ("fallbackTake", Some(Jv::Bool(fallback)))]);
    Ok(got!(h.call("line", "plainFieldsPick", vec![("args", txt(&args))])).or(Some(Jv::Null)))
}

fn gone_action(h: &mut Host, v: Option<Jv>) -> Asked<Option<Jv>> {
    h.call("roles", "normalizeFounderGoneAction", vec![("value", t(v.as_ref()))])
}

/// A state that is not newer: `None` when the house stays as it is.
fn stale(h: &mut Host, c: &Call, space: &Jv, p: &Proven, out: &mut Out) -> Asked<Option<Jv>> {
    let msg = Some(&c.msg);
    let mut house = space.spread();
    let mut changed = false;
    let lists_too = h.may("channels") || h.may("rooms");
    if lists_too {
        // 5922: what the sender names as deleted goes, however old the rest.
        let held = Jv::Obj(house.clone());
        let (channels, rooms) = got!(named_deletions(h, c, None, Some(&held)));
        if !channels.is_empty() || !rooms.is_empty() {
            let named: Vec<U16> = channels.iter().chain(&rooms).cloned().collect();
            let mut purge = channels.clone();
            for r in arr(rooms_of(Some(&held))) {
                if of(Some(&r), "id").and_then(|i| i.as_str().map(<[u16]>::to_vec)).is_some_and(|i| rooms.contains(&i)) {
                    for id in channel_ids(Some(&obj(&[("channels", of(Some(&r), "channels"))]))) {
                        if !purge.contains(&id) {
                            purge.push(id);
                        }
                    }
                }
            }
            house.set("channels", Jv::Arr(lists::without(of(Some(&held), "channels").as_ref(), &named)?));
            house.set("rooms", Jv::Arr(lists::rooms_without(rooms_of(Some(&held)).as_ref(), &named)?));
            house.remove("subrooms");
            let gone: Vec<Jv> = rooms.iter().chain(&channels).cloned().map(Jv::Str).collect();
            if let Some(next) = lists::note_deleted(of(Some(&held), "listDeletedIds").as_ref(), &gone) {
                house.set("listDeletedIds", next);
            }
            out.note("purgeChannels", ids(&purge));
            changed = true;
        }
        // 2957cx: entries this device never had come in, nothing goes.
        let held = Jv::Obj(house.clone());
        let mut deleted = lists::set_of(of(Some(&held), "listDeletedIds").as_ref());
        deleted.extend(lists::set_of(of(Some(&held), "listUnseenIds").as_ref()));
        let members = Jv::Arr(arr(of(Some(&held), "members")));
        let channels = if h.may("channels") { got!(my_channels(h, c, &deleted, Some(&members))) } else { None };
        let rooms = if h.may("rooms") { got!(my_rooms(h, c, &deleted, Some(&members), of(Some(&held), "founderId").as_ref())) } else { None };
        let (lc, lr) = (Jv::Arr(arr(of(Some(&held), "channels"))), Jv::Arr(arr(rooms_of(Some(&held)))));
        let fresh = lists::new_to_device(Some(&lc), Some(&lr), Some(&Jv::Arr(arr(channels))), Some(&Jv::Arr(arr(rooms))), &deleted)?;
        if truthy(of(Some(&fresh), "added").as_ref()) {
            let (before, ch_before) = (lists::ids_of(Some(&lc), Some(&lr)), channel_ids(Some(&held)));
            put(&mut house, "channels", of(Some(&fresh), "channels"));
            put(&mut house, "rooms", of(Some(&fresh), "rooms"));
            house.remove("subrooms");
            let now = Jv::Obj(house.clone());
            let gained: Vec<U16> = lists::ids_of(of(Some(&now), "channels").as_ref(), of(Some(&now), "rooms").as_ref()).into_iter().filter(|i| !before.contains(i)).collect();
            let new: Vec<U16> = channel_ids(Some(&now)).into_iter().filter(|i| !ch_before.contains(i)).collect();
            out.note("gained", ids(&gained));
            out.note("newChannels", ids(&new));
            changed = true;
        }
    }
    {
        let held = Jv::Obj(house.clone());
        let prev = of(Some(&held), "listKnownBy");
        let next = known_by(h, c, prev.as_ref(), Some(&held))?;
        let differs = got!(h.call("lists", "knownByChanged", vec![("prev", t(prev.as_ref())), ("next", t(next.as_ref()))]));
        if truthy(differs.as_ref()) {
            put(&mut house, "listKnownBy", next);
            changed = true;
        }
    }
    {
        // 5937: a plain field with the newer stamp counts, whatever the version.
        let pick = got!(plain_fields(h, c, Some(&Jv::Obj(house.clone())), false));
        let take = arr(of(Some(&pick), "take"));
        if !take.is_empty() {
            for f in &take {
                let name = f.as_str().map(lossy).unwrap_or_default();
                let Some(v) = of(msg, &name).filter(|v| !matches!(v, Jv::Null)) else { continue };
                let v = match name.as_str() {
                    "features" => Some(store::features(Some(&v))),
                    "founderGoneAction" => got!(gone_action(h, Some(v))),
                    _ => Some(v),
                };
                put(&mut house, &name, v);
            }
            if let Some(st) = of(Some(&pick), "stamps").filter(Jv::truthy) {
                house.set("fieldStamps", st);
            }
            changed = true;
        }
    }
    let held = Jv::Obj(house.clone());
    let members = of(Some(&held), "members");
    if both_members(members.as_ref(), c)? {
        let rep = got!(h.call("sync", "mergeIncomingReports", vec![
            ("local", t(of(Some(&held), "reports").as_ref())), ("remote", t(of(msg, "reports").as_ref())), ("myDeviceId", txt(&c.me)), ("members", t(members.as_ref())),
        ]));
        let added = arr(of(rep.as_ref(), "added"));
        if !added.is_empty() {
            put(&mut house, "reports", of(rep.as_ref(), "reports"));
            out.note("reports", Jv::Arr(added));
            changed = true;
        }
        let gain = got!(h.call("sync", "postsGainedFromStaleSync", vec![
            ("local", t(of(Some(&held), "posts").as_ref())), ("incoming", t(of(msg, "posts").as_ref())), ("deleted", t(of(Some(&held), "listDeletedIds").as_ref())),
        ]));
        if truthy(of(gain.as_ref(), "grew").as_ref()) {
            let posts = of(gain.as_ref(), "posts");
            let mine = got!(h.call("sync", "keepPostsForMe", vec![("posts", t(posts.as_ref())), ("me", txt(&c.me)), ("members", t(members.as_ref()))]));
            put(&mut house, "posts", mine);
            out.count_up = true;
            changed = true;
        }
    }
    if !matches!(of(msg, "removedMembers"), Some(Jv::Arr(_))) {
        let awards = got!(h.call("sync", "mergeRewardAwardsOnly", vec![("existing", t(members.as_ref())), ("incoming", t(of(msg, "members").as_ref()))]));
        if let Some(m) = awards {
            house.set("members", m);
            changed = true;
        }
        return Ok(Some(changed.then_some(Jv::Obj(house))));
    }
    if got!(stale_roster(h, c, &held, p, &mut house, out)) {
        changed = true;
    }
    Ok(Some(changed.then_some(Jv::Obj(house))))
}

/// 1291: the roster and every record that carries its own signature go past the
/// version gate. The signed records count only under the founder held here.
fn stale_roster(h: &mut Host, c: &Call, held: &Jv, p: &Proven, house: &mut JsObject<Jv>, out: &mut Out) -> Asked<bool> {
    let local = Some(held);
    let msg = Some(&c.msg);
    let founder = of(local, "founderId");
    let same_founder = same(p.founder.as_ref(), founder.as_ref());
    let none = obj(&[("$map", Some(Jv::Arr(Vec::new())))]);
    let grants = if same_founder { &p.grants } else { &none };
    let (merged, removed) = got!(roster(h, c, local, founder.as_ref(), grants, None));
    out.note("alIds", merged.clone());
    let members = got!(proven_roster(h, local, &merged, &removed, founder.as_ref(), None, grants, p));
    let mut changed = false;
    let mut set = |house: &mut JsObject<Jv>, k: &str, v: Option<Jv>| {
        put(house, k, v);
        changed = true;
    };
    let (now, before) = (arr(Some(members.clone())), arr(of(local, "members")));
    if roster_sig(&now, &arr(Some(removed.clone())))? != roster_sig(&before, &arr(of(local, "removedMembers")))? {
        out.note("dropped", Jv::Arr(dropped(of(local, "members"), &members)));
        set(house, "members", Some(members));
        set(house, "removedMembers", Some(removed));
    }
    if same_founder {
        if stamps(Some(&p.delegations), "delegate_device_id") != stamps(of(local, "roleDelegations").as_ref(), "delegate_device_id") {
            set(house, "roleDelegations", Some(p.delegations.clone()));
        }
        if of(Some(&p.matrix), "via").is_some_and(|v| v.is_str("incoming")) {
            set(house, "customRoles", of(Some(&p.matrix), "customRoles"));
            set(house, "roleMatrix", of(Some(&p.matrix), "roleMatrix"));
        }
        if let Some(g) = newer_grant(&p.al_id, "alIdGrant", of(local, "alIdGrant")) {
            set(house, "alIdGrant", Some(g));
        }
        if let Some(g) = newer_grant(&p.fsk, "fskGrant", of(local, "fskGrant")) {
            let levels = of(Some(&g), "levels");
            set(house, "fsk", Some(levels_floor(levels.as_ref())));
            set(house, "fskLevels", levels);
            set(house, "fskGrant", Some(g));
        }
        if !p.policies.is_empty() {
            let Some(next) = combined_policies(h, c, of(local, "folderSharePolicies"), p) else { return Ok(None) };
            if stamps(next.as_ref(), "folder_id") != stamps(of(local, "folderSharePolicies").as_ref(), "folder_id") {
                set(house, "folderSharePolicies", next);
            }
        }
        if !p.node_grants.is_empty() {
            let next = got!(combined_grants(h, c, of(local, "nodeGrants"), p));
            if stamps(next.as_ref(), "node_id") != stamps(of(local, "nodeGrants").as_ref(), "node_id") {
                set(house, "nodeGrants", next);
            }
        }
    }
    // 6553: the mark that the house runs on MLS, only from its founder's side.
    if !is_mls(local) && is_mls(msg) && h.may("founderGoneAction") {
        set(house, "encryptionProtocol", Some(s("mls")));
    }
    Ok(Some(changed))
}

/// A newer state, or the first one: the whole house is merged.
#[allow(clippy::too_many_arguments)]
fn full(h: &mut Host, c: &Call, mut houses: Vec<Jv>, at: Option<usize>, p: &Proven, version: Option<Jv>, mut out: Out, write: bool) -> Asked<Value> {
    let msg = Some(&c.msg);
    let local_house = at.map(|i| houses[i].clone());
    let local = local_house.as_ref();
    let id_text = lossy(c.id.as_str().unwrap_or_default());
    let clock = txt(&Jv::Num(h.clock));

    // The roster: who may add and remove is read from the house as it stands.
    let anchor = p.founder.clone().filter(Jv::truthy).or_else(|| of(local, "founderId")).or_else(|| of(msg, "founderId"));
    let (merged, removed) = got!(roster(h, c, local, anchor.as_ref(), &p.grants, p.former.clone()));
    out.note("alIds", merged.clone());
    let founder = if p.changed || p.sibling { p.founder.clone() } else { of(local, "founderId").or_else(|| p.founder.clone()) };
    let same_founder = same(founder.as_ref(), p.founder.as_ref());
    let members = got!(proven_roster(h, local, &merged, &removed, founder.as_ref(), Some(p), &p.grants, p));
    let my_member = mb::find(Some(&members), Some(&c.me))?;

    // On a first sync the sender's rights come from the roster just proved.
    if h.auth.is_none() {
        let nodes = got!(node_readers(h, &c.id, founder.clone(), Some(Jv::Arr(p.node_grants.clone()))));
        h.auth = Some(audience::sender_authority(&obj(&[
            ("members", Some(members.clone())), ("customRoles", of(Some(&p.matrix), "customRoles")), ("founderId", founder.clone()),
            ("senderDeviceId", Some(c.sender.clone())), ("myDeviceId", Some(c.me.clone())), ("houseNodeIds", Some(nodes)),
        ]))?);
    }
    let (may_ch, may_rooms) = (h.may("channels"), h.may("rooms"));

    // Which channels and rooms the sender removed.
    let held_deleted = of(local, "listDeletedIds");
    let deleted = lists::set_of(held_deleted.as_ref());
    let incoming_version = version_of(version.as_ref());
    let local_version = local.and_then(|_| version_of(Some(&held_version(h.cx, &c.id))));
    let changed_at = of(version.as_ref(), "lastChangedAt");
    let gate = got!(h.call("sync", "listDeletionGate", vec![("args", txt(&obj(&[
        ("seen", of(local, "listAuthorityVersion")), ("localVersion", Some(local_version.clone().unwrap_or(Jv::Null))),
        ("incomingVersion", incoming_version.clone()), ("mayChannels", Some(Jv::Bool(may_ch))), ("mayRooms", Some(Jv::Bool(may_rooms))),
    ])))]));
    let (gate_ch, gate_rooms) = (truthy(of(gate.as_ref(), "channels").as_ref()), truthy(of(gate.as_ref(), "rooms").as_ref()));
    let strictly_newer = match (&local_version, &incoming_version) {
        (Some(Jv::Num(have)), Some(Jv::Num(new))) => new > have,
        _ => false,
    };
    let lists_args = |more: &[(&str, Jv)]| {
        let mut o = obj(&[
            ("localChannels", of(local, "channels")), ("localRooms", rooms_of(local)), ("incomingChannels", of(msg, "channels")),
            ("incomingRooms", rooms_of(msg)), ("incomingMembers", of(msg, "members")), ("myDeviceId", Some(c.me.clone())),
            ("founderId", founder.clone()), ("senderChangedAt", changed_at.clone()),
        ]).spread();
        for (k, v) in more {
            o.set(k, v.clone());
        }
        txt(&Jv::Obj(o))
    };
    let absent = if gate_ch || gate_rooms {
        let args = lists_args(&[("channelsAuthoritative", Jv::Bool(gate_ch)), ("roomsAuthoritative", Jv::Bool(gate_rooms))]);
        let gone = got!(h.call("sync", "channelsRemovedBySync", vec![("args", args), ("nowMs", clock.clone())]));
        got!(h.call("lists", "knownToSender", vec![
            ("removed", t(gone.as_ref())), ("knownBy", t(of(local, "listKnownBy").as_ref())), ("sender", txt(&c.sender)), ("localRooms", t(rooms_of(local).as_ref())),
        ]))
    } else {
        None
    };
    let (gone_ch, gone_rooms) = got!(named_deletions(h, c, absent, local));
    let (named_ch, named_rooms) = got!(named_deletions(h, c, None, local));
    let open_args = lists_args(&[("mayChannels", Jv::Bool(may_ch)), ("mayRooms", Jv::Bool(may_rooms)), ("strictlyNewer", Jv::Bool(strictly_newer))]);
    let mut hold_version = truthy(got!(h.call("sync", "syncLeavesDeletionsOpen", vec![("args", open_args), ("nowMs", clock.clone())])).as_ref());
    if !hold_version {
        let args = obj(&[("local", local.cloned()), ("incoming", Some(c.msg.clone())), ("strictlyNewer", Some(Jv::Bool(strictly_newer)))]);
        hold_version = truthy(got!(h.call("line", "syncLeavesGatedFieldsOpen", vec![("args", txt(&args))])).as_ref());
    }
    let gone_posts = arr(got!(h.call("lists", "postsDeletedBySender", vec![
        ("localPosts", t(of(local, "posts").as_ref())), ("incoming", t(of(msg, "listDeletedIds").as_ref())), ("auth", t(h.auth.clone().as_ref())),
        ("sender", txt(&c.sender)), ("members", txt(&members)),
    ])));
    let pick = got!(plain_fields(h, c, local, true));
    let take = arr(of(Some(&pick), "take"));
    let takes = |k: &str| take.iter().any(|x| x.is_str(k));
    let some = |v: Option<Jv>| v.filter(|v| !matches!(v, Jv::Null));
    let reports = got!(h.call("sync", "mergeIncomingReports", vec![
        ("local", t(of(local, "reports").as_ref())), ("remote", t(of(msg, "reports").as_ref())), ("myDeviceId", txt(&c.me)), ("members", txt(&members)),
    ]));
    let own_missing = arr(got!(h.call("sync", "ownPostsMissingIn", vec![
        ("local", t(of(local, "posts").as_ref())), ("incoming", t(of(msg, "posts").as_ref())), ("me", txt(&c.me)), ("deleted", t(held_deleted.as_ref())),
    ])));

    // Posts, channels and rooms.
    let sent_posts = Jv::Arr(lists::without(Some(&Jv::Arr(arr(of(msg, "posts")))), &deleted)?);
    let posts = got!(h.call("sync", "mergeSpacePosts", vec![("local", t(of(local, "posts").as_ref())), ("remote", txt(&sent_posts))])).or_else(|| of(local, "posts"));
    let posts = Jv::Arr(arr(posts).into_iter().filter(|x| !of(Some(x), "id").is_some_and(|i| gone_posts.contains(&i))).collect());
    let posts = if my_member.is_some() {
        got!(h.call("sync", "keepPostsForMe", vec![("posts", txt(&posts)), ("me", txt(&c.me)), ("members", txt(&members))])).unwrap_or(Jv::Arr(Vec::new()))
    } else {
        posts
    };
    let has = |set: &[U16], x: &Jv| of(Some(x), "id").and_then(|i| i.as_str().map(<[u16]>::to_vec)).is_some_and(|i| set.contains(&i));
    let channels = if may_ch {
        let mine = got!(my_channels(h, c, &deleted, Some(&members)));
        got!(h.call("sync", "mergeSpaceChannels", vec![("local", t(of(local, "channels").as_ref())), ("remote", t(mine.as_ref())), ("nowMs", clock.clone())]))
    } else {
        let sent = Jv::Arr(arr(of(msg, "channels")));
        got!(h.call("sync", "mergeChannelActivityOnly", vec![("local", t(of(local, "channels").as_ref())), ("remote", txt(&sent)), ("nowMs", clock.clone())]))
    };
    let channels = Jv::Arr(arr(channels.or_else(|| of(local, "channels"))).into_iter().filter(|x| !has(&gone_ch, x)).collect());
    let held_rooms = Jv::Arr(arr(rooms_of(local)));
    let rooms = if may_rooms {
        let mine = got!(my_rooms(h, c, &deleted, Some(&members), founder.as_ref()));
        got!(h.call("sync", "mergeSpaceRooms", vec![("local", txt(&held_rooms)), ("remote", t(mine.as_ref()))]))
    } else {
        let mine = got!(my_rooms(h, c, &[], Some(&members), founder.as_ref()));
        got!(h.call("sync", "mergeRoomChannelActivityOnly", vec![("local", txt(&held_rooms)), ("remote", t(mine.as_ref())), ("nowMs", clock.clone())]))
    };
    let rooms: Vec<Jv> = arr(Some(rooms.unwrap_or(held_rooms))).into_iter().filter(|r| !has(&gone_rooms, r)).map(|r| {
        let list = arr(of(Some(&r), "channels"));
        if list.iter().any(|x| has(&gone_ch, x)) {
            pjs::with_member(&r, "channels", Jv::Arr(list.into_iter().filter(|x| !has(&gone_ch, x)).collect()))
        } else {
            r
        }
    }).collect();

    // The merged record: the local one with every field the state may set.
    let mut house = local.map(Jv::spread).unwrap_or_default();
    house.set("id", c.id.clone());
    if let Some(seen) = some(of(gate.as_ref(), "seen")) {
        house.set("listAuthorityVersion", seen);
    }
    // `take ? msg.k ?? fallback : local.k ?? fallback`
    let plain = |k: &str, fallback: Option<Jv>| {
        let from = if takes(k) { some(of(msg, k)) } else { some(of(local, k)) };
        from.or(fallback)
    };
    // `(take ? msg.k : undefined) ?? local.k ?? fallback`
    let kept = |k: &str, fallback: Option<Jv>| {
        let sent = if takes(k) { some(of(msg, k)) } else { None };
        sent.or_else(|| some(of(local, k))).or(fallback)
    };
    let name = if takes("name") { some(of(msg, "name")).or_else(|| some(of(local, "name"))) } else { some(of(local, "name")) };
    house.set("name", name.unwrap_or_else(|| s("")));
    put(&mut house, "description", plain("description", Some(s(""))));
    put(&mut house, "template", plain("template", Some(s("community"))));
    put(&mut house, "color", kept("color", Some(s("from-purple-600 to-fuchsia-500"))));
    put(&mut house, "fieldStamps", some(of(Some(&pick), "stamps")));
    if is_mls(msg) && h.may("founderGoneAction") {
        house.set("encryptionProtocol", s("mls"));
    }
    put(&mut house, "founderId", founder.clone());
    house.set("members", members.clone());
    house.set("removedMembers", removed);
    house.set("posts", posts.clone());
    house.set("channels", channels.clone());
    house.set("rooms", Jv::Arr(rooms));
    if same_founder {
        put(&mut house, "customRoles", of(Some(&p.matrix), "customRoles"));
        put(&mut house, "roleMatrix", of(Some(&p.matrix), "roleMatrix"));
        put(&mut house, "alIdGrant", of(Some(&p.al_id), "alIdGrant"));
    } else {
        put(&mut house, "customRoles", some(of(local, "customRoles")).or(Some(Jv::Arr(Vec::new()))));
    }
    put(&mut house, "tags", plain("tags", Some(Jv::Arr(Vec::new()))));
    put(&mut house, "visibility", kept("visibility", Some(s("private"))));
    let sent_fsk = of(Some(&p.fsk), "fskGrant").filter(Jv::truthy);
    if let (true, true, Some(g)) = (same_founder, of(Some(&p.fsk), "via").is_some_and(|v| v.is_str("incoming")), &sent_fsk) {
        let levels = of(Some(g), "levels");
        house.set("fsk", levels_floor(levels.as_ref()));
        put(&mut house, "fskLevels", levels);
        house.set("fskGrant", g.clone());
    } else {
        let levels = some(got!(h.call("roles", "canonicalFskLevels", vec![("value", t(of(local, "fskLevels").as_ref()))])));
        let floor = match &levels {
            Some(l) => levels_floor(Some(l)),
            None => {
                let old = got!(h.call("roles", "canonicalFskLevels", vec![("value", t(of(local, "fsk").as_ref()))]));
                arr(old).into_iter().next().unwrap_or(Jv::Num(18.0))
            }
        };
        house.set("fsk", floor);
        put(&mut house, "fskLevels", levels);
        put(&mut house, "fskGrant", if same_founder { sent_fsk } else { of(local, "fskGrant") });
    }
    let made = gossip::iso_of(h.clock).unwrap_or_default();
    put(&mut house, "createdAt", some(of(local, "createdAt")).or(Some(s(&made))));
    house.set("features", store::features(kept("features", None).as_ref()));
    put(&mut house, "restrictReactions", kept("restrictReactions", Some(Jv::Bool(false))));
    put(&mut house, "joinIdentityRequirement", kept("joinIdentityRequirement", Some(s("displayName"))));
    put(&mut house, "reports", of(reports.as_ref(), "reports"));
    let gone_after = got!(gone_action(h, kept("founderGoneAction", None)));
    put(&mut house, "founderGoneAction", gone_after);
    if h.may("attachmentCloudFolder") && matches!(msg, Some(Jv::Obj(o)) if o.contains("attachmentCloudFolder")) {
        let folder = got!(h.call("sync", "sanitizeAttachmentCloudFolder", vec![("raw", t(of(msg, "attachmentCloudFolder").as_ref()))]));
        put(&mut house, "attachmentCloudFolder", folder);
    }
    if let Some(last) = p.transfers.last() {
        // 2957: the walked chain is remembered, so the next one starts there.
        let fresh = p.changed && p.first_sync;
        let mut links = if fresh { Vec::new() } else { vec![of(local, "founderTransfer").unwrap_or(Jv::Null)] };
        links.extend(p.transfers.iter().cloned());
        let chain = if fresh { Some(Jv::Arr(Vec::new())) } else { of(local, "founderTransferChain") };
        let chain = got!(h.call("roles", "appendFounderTransferChain", vec![("chain", t(chain.as_ref())), ("links", txt(&Jv::Arr(links))), ("spaceId", txt(&c.id))]));
        house.set("founderTransfer", last.clone());
        put(&mut house, "founderTransferChain", chain);
    } else if p.changed {
        house.remove("founderTransfer");
        house.remove("founderTransferChain");
    }
    if same_founder && !p.policies.is_empty() {
        let Some(next) = combined_policies(h, c, of(local, "folderSharePolicies"), p) else { return Ok(None) };
        put(&mut house, "folderSharePolicies", next);
    }
    if same_founder && !p.node_grants.is_empty() {
        let next = got!(combined_grants(h, c, of(local, "nodeGrants"), p));
        put(&mut house, "nodeGrants", next);
    }
    house.set("roleDelegations", if same_founder { p.delegations.clone() } else { Jv::Arr(Vec::new()) });
    for k in SUCCESSION_FIELDS {
        house.remove(k);
    }
    // 3004 / 6306: what the sender has shown here, what is deleted, what is only out of sight.
    let so_far = Jv::Obj(house.clone());
    let shown = lists::ids_of(of(Some(&so_far), "channels").as_ref(), of(Some(&so_far), "rooms").as_ref());
    put(&mut house, "listKnownBy", known_by(h, c, of(local, "listKnownBy").as_ref(), Some(&so_far))?.filter(Jv::truthy));
    let is_named = |i: &U16| named_ch.contains(i) || named_rooms.contains(i);
    let (by_name, unseen): (Vec<U16>, Vec<U16>) = gone_rooms.iter().chain(&gone_ch).cloned().partition(is_named);
    let jvs = |v: Vec<U16>| v.into_iter().map(Jv::Str).collect::<Vec<Jv>>();
    if !by_name.is_empty() {
        if let Some(next) = lists::note_deleted(held_deleted.as_ref(), &jvs(by_name)) {
            house.set("listDeletedIds", next);
        }
    }
    let still: Vec<Jv> = arr(of(local, "listUnseenIds")).into_iter().filter(|x| x.as_str().is_some_and(|i| !shown.iter().any(|k| k == i))).collect();
    let unseen: Vec<U16> = unseen.into_iter().filter(|i| !shown.contains(i)).collect();
    let next = lists::note_deleted(Some(&Jv::Arr(still)), &jvs(unseen)).filter(|l| !arr(Some(l.clone())).is_empty());
    put(&mut house, "listUnseenIds", next);
    if !gone_posts.is_empty() {
        if let Some(next) = lists::note_deleted(house.get("listDeletedIds").cloned().as_ref(), &gone_posts) {
            house.set("listDeletedIds", next);
        }
    }
    let house = Jv::Obj(house);

    // What else the state carries: said here, kept by its own store.
    let refs = pjs::read(h.cx, &keys::AREGOLAND_SPACE_IMAGE_REFS);
    let raw = |v: &Option<String>| txt(&v.as_deref().map_or(Jv::Null, s));
    let images = got!(h.call("roles", "imgApplyIncoming", vec![("raw", raw(&refs)), ("spaceId", txt(&c.id)), ("incoming", t(of(msg, "spaceImages").as_ref()))]));
    let new_refs = if truthy(of(images.as_ref(), "changed").as_ref()) { of(images.as_ref(), "text").and_then(|x| x.as_str().map(lossy)) } else { None };
    let refs_now = new_refs.clone().or(refs);
    let entry = got!(h.call("roles", "imgRefsLoad", vec![("raw", raw(&refs_now)), ("spaceId", txt(&c.id))]));
    let has_bundle = truthy(of(entry.as_ref(), "emojiBundle").as_ref());
    let emojis = if has_bundle {
        None
    } else {
        let mut m = Map::new();
        m.insert("raw".into(), t(of(msg, "customEmojis").as_ref()));
        m.insert("spaceId".into(), txt(&c.id));
        let mut m = Members::object(Value::Object(m), "house sync apply").map_err(super::super::bad)?;
        Some(super::super::emojis::query(h.cx, "sanitize", &mut m)?)
    };
    let templates = of(msg, "taskTemplates").filter(|x| matches!(x, Jv::Arr(_)) && h.may("taskTemplates"));
    for (k, name) in [("timetableEntries", "timetable"), ("schoolHolidays", "holidays")] {
        if let Some(list @ Jv::Arr(_)) = of(msg, k) {
            if h.may("schedule") {
                out.note(name, list);
            }
        }
    }
    if let Some(Jv::Arr(configs)) = of(msg, "childScheduleConfigs") {
        // 3404: a child's times only from someone who may have them, and only
        // those this device may hold.
        let own = truthy(of(h.auth.as_ref(), "self").as_ref());
        let mut from = Vec::new();
        for cfg in configs {
            let child = of(Some(&cfg), "childId").filter(|i| matches!(i, Jv::Str(_)));
            let ok = own || match &child {
                Some(child) => truthy(got!(h.call("sync", "mayReceiveChildData", vec![("childId", txt(child)), ("recipientId", txt(&c.sender)), ("members", txt(&members))])).as_ref()),
                None => false,
            };
            if ok {
                from.push(cfg);
            }
        }
        let mine = got!(h.call("sync", "filterChildConfigsForRecipient", vec![("configs", txt(&Jv::Arr(from))), ("recipientId", txt(&c.me)), ("members", txt(&members))]));
        out.note("childConfigs", Jv::Arr(arr(mine)));
    }
    let look = if truthy(of(msg, "appearance").as_ref()) || truthy(of(msg, "spaceImages").as_ref()) {
        got!(appearance(h, c, entry.as_ref()))
    } else {
        None
    };

    // Who is told what.
    let added = arr(of(reports.as_ref(), "added"));
    if !added.is_empty() {
        out.note("reports", Jv::Arr(added));
    }
    if let (Some(old), Some(new)) = (of(local, "founderId").filter(Jv::truthy), founder.clone().filter(Jv::truthy)) {
        if old != new && (c.me == new || c.me == old) {
            let member = arr(of(msg, "members")).into_iter().find(|m| of(Some(m), "deviceId").as_ref() == Some(&new));
            out.note("founderChange", obj(&[("founderId", Some(new.clone())), ("me", Some(Jv::Bool(c.me == new))), ("displayName", of(member.as_ref(), "displayName"))]));
        }
    }
    if local.is_some() {
        let today = s(&made[..10.min(made.len())]);
        let old: Vec<Jv> = arr(of(local, "posts")).iter().filter_map(|x| of(Some(x), "id")).collect();
        let role = of(my_member.as_ref(), "role");
        let mut events = Vec::new();
        for x in arr(of(msg, "posts")) {
            let e = Some(&x);
            let Some(id) = of(e, "id") else { continue };
            let over = of(e, "eventDate").filter(Jv::truthy).is_some_and(|d| d.as_str() < today.as_str());
            if of(e, "badge").is_some_and(|b| b.is_str("event")) && !old.contains(&id) && of(e, "authorId").as_ref() != Some(&c.me) && !over
                && mb::can_see_content(role.as_ref(), &x)? && of(e, "hide") != Some(Jv::Bool(true))
                && arr(Some(posts.clone())).iter().any(|q| of(Some(q), "id").as_ref() == Some(&id))
            {
                events.push(obj(&[("id", Some(id)), ("title", of(e, "title"))]));
            }
        }
        if !events.is_empty() {
            out.note("events", Jv::Arr(events));
        }
    }
    let access = arr(got!(h.call("roles", "computeAccessChangeNotices", vec![("oldSpace", t(local)), ("newSpace", txt(&house)), ("myId", txt(&c.me))])));
    if !access.is_empty() {
        out.note("access", Jv::Arr(access));
    }
    out.note("dropped", Jv::Arr(dropped(of(local, "members"), &members)));
    out.note("purgeChannels", ids(&gone_ch));
    let had = channel_ids(local);
    let new: Vec<U16> = channel_ids(Some(&house)).into_iter().filter(|i| !had.contains(i)).collect();
    out.note("newChannels", ids(&new));
    got!(who_is_shown(h, c, local, &house, &members, founder.as_ref(), &own_missing, &pick, &shown, &mut out));

    // Every answer is there: this round writes.
    if !write || !h.need.is_empty() {
        return Ok(Some(out.value("full")));
    }
    match at {
        Some(i) => houses[i] = house,
        None => houses.push(house),
    }
    out.stored = pjs::write(h.cx, &keys::AREGOLAND_SPACES, &Jv::Arr(houses).text());
    if let Some(text) = new_refs {
        pjs::write(h.cx, &keys::AREGOLAND_SPACE_IMAGE_REFS, &text);
    }
    if let Some(list) = emojis {
        h.act("emojis", "replace", vec![("spaceId", json!(id_text)), ("list", list)])?;
    }
    if let Some(list) = templates {
        h.act("roles", "replaceTemplates", vec![("clock", clock), ("spaceId", txt(&c.id)), ("templates", txt(&list))])?;
    }
    if let Some(app) = look {
        h.act("look", "save", vec![("id", json!(id_text)), ("app", txt(&app))])?;
    }
    // 3004: a state that leaves something open does not count as seen.
    if let (Some(v), false) = (&version, hold_version) {
        let auth = h.auth.as_ref();
        let flag = |k: &str| truthy(of(auth, k).as_ref());
        let by = obj(&[
            ("deviceId", Some(c.sender.clone())), ("role", of(auth, "role")), ("privileged", Some(Jv::Bool(flag("founder") || flag("admin") || flag("self")))),
        ]);
        let next = gossip::bounded(&held_version(h.cx, &c.id), v, &by, h.clock)?;
        gossip::set(h.cx, &id_text, Some(next));
    }
    Ok(Some(out.value("full")))
}

/// The look that came along: only what is well formed, and the local picture
/// stays while the state names one that still has to be fetched.
fn appearance(h: &mut Host, c: &Call, refs: Option<&Jv>) -> Asked<Option<Jv>> {
    let mut m = Map::new();
    m.insert("raw".into(), t(of(Some(&c.msg), "appearance").as_ref()));
    let mut m = Members::object(Value::Object(m), "house sync apply").map_err(super::super::bad)?;
    let clean = match super::super::look::query(h.cx, "sanitize", &mut m)? {
        Value::String(x) => Jv::parse(&x),
        _ => None,
    };
    let mut o = clean.as_ref().map(Jv::spread).unwrap_or_default();
    if !o.get("icon").is_some_and(Jv::truthy) && truthy(of(refs, "icon").as_ref()) {
        let all = pjs::read(h.cx, &keys::AREGOLAND_SPACE_APPEARANCE).and_then(|x| pjs::parse_stored(&x));
        let held = of(of(all.as_ref(), &lossy(c.id.as_str().unwrap_or_default())).as_ref(), "icon");
        if of(held.as_ref(), "type").is_some_and(|x| x.is_str("image")) {
            put(&mut o, "icon", held);
        }
    }
    let any = ["icon", "banner", "textColor", "look"].iter().any(|k| o.get(k).is_some_and(Jv::truthy));
    Ok(Some(any.then_some(Jv::Obj(o))))
}

/// Who should see this device's state now, and why: the sender lacks a post of
/// mine (4009) or holds an older plain field (5937), this device gained list
/// entries it may pass on (3004b), or the sender's list lacks some of ours.
#[allow(clippy::too_many_arguments)]
fn who_is_shown(h: &mut Host, c: &Call, local: Option<&Jv>, house: &Jv, members: &Jv, founder: Option<&Jv>, own_missing: &[Jv], pick: &Jv, shown: &[U16], out: &mut Out) -> Asked<()> {
    let msg = Some(&c.msg);
    let other = truthy(Some(&c.sender)) && c.sender != c.me;
    if other && !own_missing.is_empty() {
        out.send("ownPosts", vec![c.sender.clone()]);
    }
    if truthy(of(Some(pick), "ownNewer").as_ref()) {
        let mut to = Vec::new();
        for m in arr(Some(members.clone())) {
            if let Some(id) = of(Some(&m), "deviceId").filter(Jv::truthy) {
                if !mb::has_device(&m, Some(&c.me))? {
                    to.push(id);
                }
            }
        }
        out.send("ownFields", to);
    }
    let mine = audience::sender_authority(&obj(&[
        ("members", Some(members.clone())), ("customRoles", of(Some(house), "customRoles")), ("founderId", founder.cloned()), ("senderDeviceId", Some(c.me.clone())),
    ]))?;
    if !audience::sender_may(&mine, "channels") && !audience::sender_may(&mine, "rooms") {
        return Ok(Some(()));
    }
    let before = lists::ids_of(of(local, "channels").as_ref(), rooms_of(local).as_ref());
    let gained: Vec<U16> = shown.iter().filter(|i| !before.contains(i)).cloned().collect();
    if !gained.is_empty() {
        out.note("gained", ids(&gained));
    }
    if other {
        let sees_ch = got!(h.call("sync", "filterChannelsForRecipient", vec![("channels", t(of(Some(house), "channels").as_ref())), ("recipientId", txt(&c.sender)), ("members", txt(members))]));
        let sees_rooms = got!(h.call("sync", "filterRoomsForRecipient", vec![
            ("rooms", t(of(Some(house), "rooms").as_ref())), ("recipientId", txt(&c.sender)), ("members", txt(members)), ("founderId", t(founder)),
        ]));
        let sent = lists::ids_of(of(msg, "channels").as_ref(), rooms_of(msg).as_ref());
        if lists::ids_of(sees_ch.as_ref(), sees_rooms.as_ref()).iter().any(|i| !sent.contains(i)) {
            out.send("listToSender", vec![c.sender.clone()]);
        }
    }
    Ok(Some(()))
}
