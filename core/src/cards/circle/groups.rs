//! The circle's groups (card 11 11.35–11.45, 1188/1380/1414/2950), moved into
//! the core from `src/app/lib/menschen-group-members.ts` (3893a, part of
//! 3642x). The web file is an adapter over this since; it keeps the change
//! event, the device sync's pot (`group`) and its send-back latch, the
//! signatures (issuing and checking a founder proof is WebCrypto), the hooks
//! of the move and the teardown, and the chat row the sync writes beside a
//! group.
//!
//! Two records, one per store, both `{ <groupId>: … }`:
//!
//! * `aregoland_group_members` — the member list per group. Read, a stored
//!   role other than `owner` is `member` (1380: the old `admin` gives no right
//!   any more). Written only through [`save_members`]: a group whose id moved
//!   away (1414) or that I removed (1599) is not brought back by a write that
//!   finds no list; my own name stands in a list I sign only while every
//!   member may see it (2943t #2); and every write lifts the group's sync
//!   stamp, which sits on the meta.
//! * `aregoland_group_meta` — name, picture and the founder binding. Written
//!   through [`save_meta`] and the device sync ([`apply_incoming`]); both go
//!   through [`keep_binding`], which keeps what this device EARNED (a checked
//!   founder proof, its rollback stamp, the owner handover chain, the arrival)
//!   over a rebuild from the wire (1380, 2950e/n, 3509s).
//!
//! What the web hands in, because other cards and the web own it: whether an
//! id moved away (`moved`) or was removed by me (`removed`), my device id
//! (`me`), and — asked for with `{need}` only when the rule reaches it —
//! whether every member may see my name and that name, whether a level lets
//! a group come into being here (`mayJoin`), which ids are mine or known.
//!
//! The stores are read the way JavaScript read them: any JSON may stand
//! there; where the web code threw a `TypeError` the core refuses with
//! [`js::TYPE_ERROR`] (the card 4 rule the adapter throws as `TypeError`).
//! A member named like a function of `Object.prototype` reads as an empty,
//! truthy object (a function spreads to nothing and has none of these
//! members), and `x.__proto__ = v` writes no member.

use serde_json::{json, Value};

use crate::cards::people::js::{self, Lit};
use crate::doors::keys;
use crate::doors::LocalKey;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// `FUTURE_TOLERANCE_MS` of `group-founder-binding.ts`: the clock skew a
/// founder proof's stamp may run ahead.
pub const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;

/// `NO_NAME` of `shareable-name.ts`.
const NO_NAME: &str = "";

/// The inner `_t` of the decrypted packets that are group traffic (4.12, 3509ae).
const GROUP_TRAFFIC_TYPES: [&str; 8] =
    ["group_msg", "group_file_start", "group_file_chunk", "group_event", "group_call_ring", "group_call_cancel", "group_call_key", "group_call_live"];

/// The names a plain object or array answers through its prototype.
const PROTO_NAMES: [&str; 12] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

/// What the gated member write needs from the web, once asked.
#[derive(Debug, Clone, Default)]
pub struct NameIn {
    /// `ownRosterDeviceId()` — `""` when none.
    pub me: String,
    /// `memberListMayCarryMyName(ids)` for the ids the core named.
    pub may: Option<bool>,
    /// `ownShareableName()`.
    pub name: Option<String>,
}

#[derive(Debug, Clone)]
pub enum GroupsAction {
    /// `saveGroupMembers(id, members)`.
    SaveMembers { id: String, members: String, moved: bool, removed: bool, quiet: bool, names: NameIn },
    /// `addGroupMember(id, member)` — the member with its `Object.keys`.
    AddMember { id: String, member: String, keys: Option<Vec<String>>, moved: bool, removed: bool, quiet: bool, names: NameIn },
    /// `removeGroupMember(id, deviceId)`.
    RemoveMember { id: String, device: String, moved: bool, removed: bool, quiet: bool, names: NameIn },
    /// `deleteGroupMembers(id)`.
    DeleteMembers { id: String },
    /// `saveGroupMeta(meta)` — the meta with its `Object.keys`.
    SaveMeta { meta: String, keys: Option<Vec<String>>, moved: bool, removed: bool },
    /// `setGroupMembershipEnded(id, ended)`.
    Ended { id: String, ended: bool, moved: bool, removed: bool },
    /// `deleteGroupMeta(id)` / `deleteGroupMetaLocalOnly(id)` (the sync note is the web's).
    DeleteMeta { id: String },
    /// `applyIncomingGroup(raw)` — the device sync's upsert.
    Apply { group: String, moved: bool, may_join: bool, readmitted: bool },
    /// The device sync's removal of a group.
    Remove { id: String },
    /// `rememberFounderProof(id, verdict)` — the checked verdict as JSON text.
    Remember { id: String, verdict: String, moved: bool, removed: bool },
}

#[derive(Debug, Clone)]
pub enum GroupsQuery {
    /// `loadGroupMembers(id)`.
    Members { id: String },
    /// `loadGroupMeta(id)`.
    Meta { id: String },
    /// `listGroupIds()`.
    Ids {},
    /// `id in <the meta record>` — for the done-invitation rows.
    Has { id: String },
    /// `isMemberOfAnyGroup(deviceId)`.
    Any { device: String },
    /// `groupRosterNameOf(deviceId)`.
    RosterName { device: String },
    /// `isVouchedGroupCoMember(deviceId, checks)` — the ids that are mine and
    /// known, once the core named them.
    Vouched { device: String, mine: Option<Vec<String>>, known: Option<Vec<String>> },
    /// 6510: the vouch of one example group (roster and meta as JSON text),
    /// nothing read from the store — the scenario's question.
    VouchedRule { device: String, members: String, meta: String, mine: Vec<String>, known: Vec<String> },
    /// `isGroupTraffic(text)`.
    Traffic { text: String },
    /// One group as it travels to my other devices (`collectGroup`).
    Collect { id: String },
    /// Every group as it travels (`readState` of the pot).
    State {},
    /// `handedOverOwnerIds(id)`.
    HandedOver { id: String },
    /// Is a handover chain stored here (the founder's list no longer heals)?
    Chained { id: String },
    /// `buildMirror(members, verdict, me, isSenderEntry)`.
    Mirror { members: String, verdict: String, me: String, my_name: String, senders: Option<Vec<String>>, judged: bool, may: Option<bool> },
    /// The member list `createGroup` starts with.
    Founding { owner: String, owner_keys: Option<Vec<String>>, members: Vec<(String, Option<Vec<String>>)> },
}

fn names_in(m: &mut Members) -> Result<NameIn, String> {
    Ok(NameIn {
        me: m.opt_string("me")?.unwrap_or_default(),
        may: match m.value("may") {
            None | Some(Value::Null) => None,
            Some(Value::Bool(b)) => Some(b),
            Some(_) => return Err("groups: `may` is no boolean".into()),
        },
        name: m.opt_string("name")?,
    })
}

fn opt_strings(m: &mut Members, k: &str) -> Result<Option<Vec<String>>, String> {
    match m.opt_list(k)? {
        None => Ok(None),
        Some(l) => Ok(Some(l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("groups: `{k}` holds a non-string"))).collect::<Result<_, _>>()?)),
    }
}

fn flag(m: &mut Members, k: &str) -> Result<bool, String> {
    match m.value(k) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(b)) => Ok(b),
        Some(_) => Err(format!("groups: `{k}` is no boolean")),
    }
}

/// `{text, keys}` of a caller's object.
fn keyed(v: Value) -> Result<(String, Option<Vec<String>>), String> {
    let mut m = Members::object(v, "groups member")?;
    let text = m.string("text")?;
    let keys = opt_strings(&mut m, "keys")?;
    m.done()?;
    Ok((text, keys))
}

impl GroupsAction {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (op, mut m) = Members::tagged(v, "op", "groups action")?;
        let a = match op.as_str() {
            "saveMembers" => GroupsAction::SaveMembers {
                id: m.string("id")?,
                members: m.string("members")?,
                moved: flag(&mut m, "moved")?,
                removed: flag(&mut m, "removed")?,
                quiet: flag(&mut m, "quiet")?,
                names: names_in(&mut m)?,
            },
            "addMember" => GroupsAction::AddMember {
                id: m.string("id")?,
                member: m.string("member")?,
                keys: opt_strings(&mut m, "keys")?,
                moved: flag(&mut m, "moved")?,
                removed: flag(&mut m, "removed")?,
                quiet: flag(&mut m, "quiet")?,
                names: names_in(&mut m)?,
            },
            "removeMember" => GroupsAction::RemoveMember {
                id: m.string("id")?,
                device: m.string("device")?,
                moved: flag(&mut m, "moved")?,
                removed: flag(&mut m, "removed")?,
                quiet: flag(&mut m, "quiet")?,
                names: names_in(&mut m)?,
            },
            "deleteMembers" => GroupsAction::DeleteMembers { id: m.string("id")? },
            "saveMeta" => GroupsAction::SaveMeta {
                meta: m.string("meta")?,
                keys: opt_strings(&mut m, "keys")?,
                moved: flag(&mut m, "moved")?,
                removed: flag(&mut m, "removed")?,
            },
            "ended" => GroupsAction::Ended { id: m.string("id")?, ended: m.bool("ended")?, moved: flag(&mut m, "moved")?, removed: flag(&mut m, "removed")? },
            "deleteMeta" => GroupsAction::DeleteMeta { id: m.string("id")? },
            "apply" => GroupsAction::Apply {
                group: m.string("group")?,
                moved: flag(&mut m, "moved")?,
                may_join: flag(&mut m, "mayJoin")?,
                readmitted: flag(&mut m, "readmitted")?,
            },
            "remove" => GroupsAction::Remove { id: m.string("id")? },
            "remember" => GroupsAction::Remember { id: m.string("id")?, verdict: m.string("verdict")?, moved: flag(&mut m, "moved")?, removed: flag(&mut m, "removed")? },
            other => return Err(format!("groups action: unknown op `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl GroupsQuery {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (q, mut m) = Members::tagged(v, "q", "groups query")?;
        let out = match q.as_str() {
            "members" => GroupsQuery::Members { id: m.string("id")? },
            "meta" => GroupsQuery::Meta { id: m.string("id")? },
            "ids" => GroupsQuery::Ids {},
            "has" => GroupsQuery::Has { id: m.string("id")? },
            "any" => GroupsQuery::Any { device: m.string("device")? },
            "rosterName" => GroupsQuery::RosterName { device: m.string("device")? },
            "vouched" => GroupsQuery::Vouched { device: m.string("device")?, mine: opt_strings(&mut m, "mine")?, known: opt_strings(&mut m, "known")? },
            "vouchedRule" => GroupsQuery::VouchedRule {
                device: m.string("device")?,
                members: m.string("members")?,
                meta: m.string("meta")?,
                mine: opt_strings(&mut m, "mine")?.unwrap_or_default(),
                known: opt_strings(&mut m, "known")?.unwrap_or_default(),
            },
            "traffic" => GroupsQuery::Traffic { text: m.string("text")? },
            "collect" => GroupsQuery::Collect { id: m.string("id")? },
            "state" => GroupsQuery::State {},
            "handedOver" => GroupsQuery::HandedOver { id: m.string("id")? },
            "chained" => GroupsQuery::Chained { id: m.string("id")? },
            "mirror" => GroupsQuery::Mirror {
                members: m.string("members")?,
                verdict: m.string("verdict")?,
                me: m.string("me")?,
                my_name: m.string("myName")?,
                senders: opt_strings(&mut m, "senders")?,
                judged: flag(&mut m, "judged")?,
                may: match m.value("may") {
                    None | Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(b),
                    Some(_) => return Err("groups: `may` is no boolean".into()),
                },
            },
            "founding" => GroupsQuery::Founding {
                owner: m.string("owner")?,
                owner_keys: opt_strings(&mut m, "ownerKeys")?,
                members: m.list("members")?.into_iter().map(keyed).collect::<Result<_, _>>()?,
            },
            other => return Err(format!("groups query: unknown q `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── JavaScript's ways with the two records ──────────────────────────────────

/// `readJson(key, {})`: the parsed record, `{}` when none or unparsable.
pub(super) fn read_all(cx: &Context, key: &LocalKey) -> Jv {
    match js::read(cx, key) {
        Some(raw) if !raw.is_empty() => js::parse_stored(&raw).unwrap_or_else(|| Jv::Obj(Jv::obj())),
        _ => Jv::Obj(Jv::obj()),
    }
}

pub(super) fn members_all(cx: &Context) -> Jv {
    read_all(cx, &keys::AREGOLAND_GROUP_MEMBERS)
}

pub(super) fn meta_all(cx: &Context) -> Jv {
    read_all(cx, &keys::AREGOLAND_GROUP_META)
}

fn write_members(cx: &Context, all: &Jv) {
    js::write(cx, &keys::AREGOLAND_GROUP_MEMBERS, &all.text());
}

fn write_meta(cx: &Context, all: &Jv) {
    js::write(cx, &keys::AREGOLAND_GROUP_META, &all.text());
}

/// A function of the prototype as this code sees it: truthy, spreads to
/// nothing, has none of the members it reads.
fn proto_value() -> Jv {
    Jv::Obj(Jv::obj())
}

/// `all[id]`: `null`/`undefined` throw; an own member (a string's and an
/// array's index and `length`), else a prototype's function — every other
/// value reaches `Object.prototype` too.
pub(super) fn get(all: &Jv, id: &str) -> Result<Option<Jv>, CoreError> {
    let own = match all {
        Jv::Obj(o) => o.get(id).cloned(),
        other => js::index(Some(other), id)?,
    };
    Ok(own.or_else(|| PROTO_NAMES.contains(&id).then(proto_value)))
}

/// `v?.k` — `null`/`undefined` give `undefined`, anything else is read.
pub(super) fn chain(v: Option<&Jv>, k: &str) -> Result<Option<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        Some(x) => get(x, k),
    }
}

/// `v.k` on a value known not to be `null`/`undefined`.
pub(super) fn member(v: &Jv, k: &str) -> Result<Option<Jv>, CoreError> {
    get(v, k)
}

/// `all[id] = v` in strict code; `__proto__` without an own member sets the
/// prototype, which no write keeps.
fn set(all: &mut Jv, id: &str, v: Jv) -> Result<(), CoreError> {
    if id == "__proto__" && matches!(all, Jv::Obj(o) if !o.contains(id)) {
        return Ok(());
    }
    js::set_member(all, id, v)
}

/// `Object.values(v)` / `Object.entries(v)`: `null` throws.
pub(super) fn entries(v: &Jv) -> Result<Vec<(String, Jv)>, CoreError> {
    match v {
        Jv::Null => Err(js::type_err()),
        Jv::Obj(o) => Ok(o.iter().map(|(k, x)| (k.to_string(), x.clone())).collect()),
        Jv::Arr(a) => Ok(a.iter().enumerate().map(|(i, x)| (i.to_string(), x.clone())).collect()),
        Jv::Str(s) => Ok(s.iter().enumerate().map(|(i, u)| (i.to_string(), Jv::Str(vec![*u]))).collect()),
        _ => Ok(Vec::new()),
    }
}

/// A list a method of `Array.prototype` is called on: anything else throws.
pub(super) fn array(v: Option<&Jv>) -> Result<&Vec<Jv>, CoreError> {
    match v {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(js::type_err()),
    }
}

/// `x.length` as `?.length` reads it.
fn length(v: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    chain(v, "length")
}

/// `a > b` of two JavaScript values (two texts compare, else as numbers).
fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x > y,
        _ => js::number(a) > js::number(b),
    }
}

/// `a <= b` (NaN on either side is false).
fn le(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x <= y,
        _ => js::number(a) <= js::number(b),
    }
}

/// `Math.max(a, b)`: NaN wins.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) }
}

/// `x ?? d`.
fn or(v: Option<Jv>, d: Jv) -> Jv {
    match v {
        None | Some(Jv::Null) => d,
        Some(x) => x,
    }
}

/// `typeof v === "number" && Number.isFinite(v) ? v : 0` — a rollback stamp.
fn proof_stamp(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    }
}

/// `new Date(n).toISOString()`.
pub(super) fn iso(n: f64) -> Jv {
    Jv::s(&crate::js::iso(n as i64))
}

/// `Date.parse(v)` as a number (NaN for none).
pub(super) fn parse_date(v: Option<&Jv>) -> f64 {
    js::date_ms(v).unwrap_or(f64::NAN)
}

// ── the member lists ────────────────────────────────────────────────────────

/// A stored role other than `owner` reads as `member` (1380).
fn normalize(m: &Jv) -> Result<Jv, CoreError> {
    let owner = match m {
        Jv::Null => false,
        x => js::is_text(member(x, "role")?.as_ref(), "owner"),
    };
    if owner {
        return Ok(m.clone());
    }
    let mut o = m.spread();
    o.set("role", Jv::s("member"));
    Ok(Jv::Obj(o))
}

/// `loadGroupMembers(id)` on a read record.
fn members_of(all: &Jv, id: &str) -> Result<Vec<Jv>, CoreError> {
    match get(all, id)? {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => a.iter().map(normalize).collect(),
        Some(_) => Err(js::type_err()),
    }
}

pub(super) fn load_members(cx: &Context, id: &str) -> Result<Vec<Jv>, CoreError> {
    members_of(&members_all(cx), id)
}

/// What a gated write answered.
enum Wrote {
    /// The id moved away or was removed by me, and no list stands: nothing written.
    Gated,
    /// The name rule needs the web first: the member ids, as the list names them.
    Need(Vec<Jv>),
    /// Written; `touched` = the meta's stamp was lifted (the meta record was written).
    Done { touched: bool },
}

/// `withOwnNameGated(members)`: `Err(ids)` while the web has not answered.
fn own_name_gated(members: &Jv, names: &NameIn) -> Result<Result<Jv, Vec<Jv>>, CoreError> {
    if names.me.is_empty() {
        return Ok(Ok(members.clone()));
    }
    let list = array(Some(members))?;
    let mut mine = None;
    for m in list {
        let id = chain(Some(m), "deviceId")?;
        if js::is_text(id.as_ref(), &names.me) && js::is_text(member(m, "role")?.as_ref(), "owner") {
            mine = Some(m.clone());
            break;
        }
    }
    let Some(mine) = mine else { return Ok(Ok(members.clone())) };
    let ids = list.iter().map(|m| match m {
        Jv::Null => Err(js::type_err()),
        x => Ok(member(x, "deviceId")?.unwrap_or(Jv::Null)),
    });
    let ids: Vec<Jv> = ids.collect::<Result<_, _>>()?;
    let Some(may) = names.may else { return Ok(Err(ids)) };
    let has_name = js::truthy(member(&mine, "displayName")?.as_ref());
    let rename = |to: &Jv| -> Result<Jv, CoreError> {
        let mut out = Vec::with_capacity(list.len());
        for m in list {
            let id = match m {
                Jv::Null => return Err(js::type_err()),
                x => member(x, "deviceId")?,
            };
            out.push(if js::is_text(id.as_ref(), &names.me) { js::with_member(m, "displayName", to.clone()) } else { m.clone() });
        }
        Ok(Jv::Arr(out))
    };
    if may {
        if has_name {
            return Ok(Ok(members.clone()));
        }
        let name = names.name.clone().unwrap_or_default();
        return Ok(Ok(if name.is_empty() { members.clone() } else { rename(&Jv::s(&name))? }));
    }
    if !has_name {
        return Ok(Ok(members.clone()));
    }
    Ok(Ok(rename(&Jv::s(NO_NAME))?))
}

/// `saveGroupMembers(id, members)`.
fn save_members(cx: &Context, id: &str, members: &Jv, moved: bool, removed: bool, quiet: bool, names: &NameIn) -> Result<Wrote, CoreError> {
    let mut all = members_all(cx);
    let stands = js::truthy(get(&all, id)?.as_ref());
    if !stands && (moved || removed) {
        return Ok(Wrote::Gated);
    }
    let gated = match own_name_gated(members, names)? {
        Ok(list) => list,
        Err(ids) => return Ok(Wrote::Need(ids)),
    };
    set(&mut all, id, gated)?;
    write_members(cx, &all);
    let touched = !quiet && touch_meta(cx, id)?;
    Ok(Wrote::Done { touched })
}

/// `touchGroupMeta(id)`: the group's sync stamp moves on.
fn touch_meta(cx: &Context, id: &str) -> Result<bool, CoreError> {
    let mut all = meta_all(cx);
    let meta = get(&all, id)?;
    let Some(meta) = meta.filter(Jv::truthy) else { return Ok(false) };
    let stamp = next_stamp(cx, member(&meta, "updatedAt")?.as_ref());
    let next = js::with_member(&meta, "updatedAt", stamp);
    set(&mut all, id, next)?;
    write_meta(cx, &all);
    Ok(true)
}

/// `nextGroupStamp(prev)` (2950e): now, but always past the stamp it replaces.
fn next_stamp(cx: &Context, prev: Option<&Jv>) -> Jv {
    let before = parse_date(match prev {
        None | Some(Jv::Null) => None,
        x => x,
    });
    let now = cx.clock.now() as f64;
    iso(if before.is_finite() && before >= now { before + 1.0 } else { now })
}

fn wrote(w: Wrote, list: Option<Jv>) -> Value {
    let mut out = match w {
        Wrote::Gated => json!({ "done": false }),
        Wrote::Need(ids) => return json!({ "need": Jv::Arr(ids).text() }),
        Wrote::Done { touched } => json!({ "done": true, "touched": touched }),
    };
    if let Some(l) = list {
        out["list"] = Value::String(l.text());
    }
    out
}

// ── the meta and its founder binding ────────────────────────────────────────

/// `keptProofAt(proof)` (2950e): a kept stamp from the future counts as none.
fn kept_proof_at(cx: &Context, proof: Option<&Jv>) -> Result<f64, CoreError> {
    let at = proof_stamp(chain(proof, "issued_at")?.as_ref());
    Ok(if at <= cx.clock.now() as f64 + FUTURE_TOLERANCE_MS { at } else { 0.0 })
}

/// `stableJson(v)` of `group-owner-handover.ts`.
fn stable(v: Option<&Jv>) -> String {
    match v {
        None => "null".into(),
        Some(Jv::Arr(a)) => format!("[{}]", a.iter().map(|x| stable(Some(x))).collect::<Vec<_>>().join(",")),
        Some(Jv::Obj(o)) => {
            let mut keys: Vec<&str> = o.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            let parts: Vec<String> = keys.iter().map(|k| format!("{}:{}", Jv::Str(u16s(k)).text(), stable(o.get(k)))).collect();
            format!("{{{}}}", parts.join(","))
        }
        Some(x) => x.text(),
    }
}

/// `ownerHandoverCanonical(l)`.
fn canonical(l: &Jv) -> Result<String, CoreError> {
    let mut o = Lit::new();
    o.set("group_id", member(l, "group_id")?);
    o.set("from", member(l, "from_member_id")?);
    o.set("to", member(l, "to_member_id")?);
    o.set("issued_at", member(l, "issued_at")?);
    Ok(format!("group-owner-handover|v1|{}", js::lit_jv(&o).text()))
}

/// `sameHandoverLink(a, b)` (2950ah): the same link in every field.
fn same_link(a: Option<&Jv>, b: Option<&Jv>) -> Result<bool, CoreError> {
    let (Some(a), Some(b)) = (a.filter(|x| x.truthy()), b.filter(|x| x.truthy())) else { return Ok(false) };
    let nul = |v: Option<Jv>| or(v, Jv::Null);
    Ok(js::same(member(a, "v")?.as_ref(), member(b, "v")?.as_ref())
        && canonical(a)? == canonical(b)?
        && js::same(member(a, "sig")?.as_ref(), member(b, "sig")?.as_ref())
        && stable(member(a, "account_key_jwk")?.as_ref()) == stable(member(b, "account_key_jwk")?.as_ref())
        && stable(Some(&nul(member(a, "account_key_lineage")?))) == stable(Some(&nul(member(b, "account_key_lineage")?)))
        && stable(Some(&nul(member(a, "from_identity_public_key_jwk")?))) == stable(Some(&nul(member(b, "from_identity_public_key_jwk")?)))
        && js::same(Some(&nul(member(a, "from_account_key_cert")?)), Some(&nul(member(b, "from_account_key_cert")?))))
}

/// `chainExtends(longer, shorter)`.
fn chain_extends(longer: Option<&Jv>, shorter: Option<&Jv>) -> Result<bool, CoreError> {
    let empty = Jv::Arr(Vec::new());
    let a = match longer { None | Some(Jv::Null) => &empty, Some(x) => x };
    let b = match shorter { None | Some(Jv::Null) => &empty, Some(x) => x };
    if gt(js::index(Some(b), "length")?.as_ref(), js::index(Some(a), "length")?.as_ref()) {
        return Ok(false);
    }
    for (i, l) in array(Some(b))?.iter().enumerate() {
        if !same_link(js::index(Some(a), &i.to_string())?.as_ref(), Some(l))? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// `longerChain(here, incoming)` (2950n): the chain that extends the other; on
/// a fork the one already here.
fn longer_chain(here: Option<Jv>, incoming: Option<Jv>) -> Result<Option<Jv>, CoreError> {
    let li = length(incoming.as_ref())?;
    if !js::truthy(li.as_ref()) {
        return Ok(here);
    }
    let lh = length(here.as_ref())?;
    if !js::truthy(lh.as_ref()) {
        return Ok(incoming);
    }
    Ok(if gt(li.as_ref(), lh.as_ref()) && chain_extends(incoming.as_ref(), here.as_ref())? { incoming } else { here })
}

/// `keepFounderBinding(prev, next)` — the one latch for both write ways into
/// the meta record (1380): what this device earned survives a rebuild.
///
/// * the rollback stamp only grows, and a stamp from the future counts as none;
/// * a replacing proof must speak about this group and be at least as new as
///   the kept one (2950e);
/// * the owner handover chain only grows (2950n), for both kinds of group;
/// * the arrival is written once (3509s).
fn keep_binding(cx: &Context, prev: Option<&Jv>, next: &Lit) -> Result<Lit, CoreError> {
    let limit = cx.clock.now() as f64 + FUTURE_TOLERANCE_MS;
    let incoming_at = proof_stamp(js::lit_get(next, "founderProofAt"));
    let at = proof_stamp(chain(prev, "founderProofAt")?.as_ref()).max(if incoming_at <= limit { incoming_at } else { 0.0 });
    let prev_proof = chain(prev, "founderProof")?;
    let incoming = js::lit_get(next, "founderProof").cloned();
    let usable = match &incoming {
        Some(p) if p.truthy() => {
            let issued = or(member(p, "issued_at")?, Jv::Num(0.0));
            let fits = js::same(member(p, "group_id")?.as_ref(), js::lit_get(next, "id"))
                && js::number(Some(&issued)) >= kept_proof_at(cx, prev_proof.as_ref())?;
            fits.then(|| p.clone())
        }
        _ => None,
    };
    let kept = match &usable {
        Some(p) => Some(p.clone()),
        None => prev_proof.clone(),
    };
    let handover = longer_chain(chain(prev_proof.as_ref(), "owner_handover")?, chain(usable.as_ref(), "owner_handover")?)?;
    let proof = match &kept {
        Some(k) if k.truthy() && js::truthy(length(handover.as_ref())?.as_ref()) => Some(js::with_member(k, "owner_handover", handover.clone().unwrap_or(Jv::Null))),
        _ => kept,
    };
    let mut out = next.clone();
    out.set("founderProof", proof);
    out.set("founderProofAt", (at != 0.0).then_some(Jv::Num(at)));
    out.set("ownerHandover", longer_chain(chain(prev, "ownerHandover")?, js::lit_get(next, "ownerHandover").cloned())?);
    let arrival = match chain(prev, "arrival")? {
        None | Some(Jv::Null) => js::lit_get(next, "arrival").cloned(),
        kept => kept,
    };
    out.set("arrival", arrival);
    Ok(out)
}

/// `saveGroupMeta(meta)`: replaces the entry, keeping the binding and the end
/// of my membership; `false` = gated (moved away, removed by me).
fn save_meta(cx: &Context, meta: &Lit, moved: bool, removed: bool) -> Result<bool, CoreError> {
    let mut all = meta_all(cx);
    let id = js::key_of(js::lit_get(meta, "id"));
    let prev = get(&all, &id)?;
    if !js::truthy(prev.as_ref()) && (moved || removed) {
        return Ok(false);
    }
    let with_mark = if meta.contains("membershipEndedAt") {
        meta.clone()
    } else {
        let mut m = meta.clone();
        m.set("membershipEndedAt", chain(prev.as_ref(), "membershipEndedAt")?);
        m
    };
    let mut entry = keep_binding(cx, prev.as_ref(), &with_mark)?;
    entry.set("updatedAt", Some(next_stamp(cx, chain(prev.as_ref(), "updatedAt")?.as_ref())));
    set(&mut all, &id, js::lit_jv(&entry))?;
    write_meta(cx, &all);
    Ok(true)
}

/// `rememberFounderProof(id, verdict)`: the checked proof kept for passing on
/// and as the rollback latch — the stamp moves only with an ATTESTED list.
fn remember(cx: &Context, id: &str, verdict: &Jv, moved: bool, removed: bool) -> Result<Option<(bool, Option<Jv>)>, CoreError> {
    if !js::is_text(verdict.get("kind"), "accept") {
        return Ok(None);
    }
    let Some(meta) = get(&meta_all(cx), id)?.filter(Jv::truthy) else { return Ok(None) };
    let vproof = verdict.get("proof").cloned().unwrap_or(Jv::Null);
    let v_issued = member(&vproof, "issued_at")?;
    let attested = verdict.get("attested").is_some_and(Jv::truthy);
    let stored_at = member(&meta, "founderProofAt")?;
    let next_at = if attested { Some(Jv::Num(js_max(proof_stamp(stored_at.as_ref()), js::number(v_issued.as_ref())))) } else { stored_at.clone() };
    let meta_proof = member(&meta, "founderProof")?;
    let newer = js::number(v_issued.as_ref()) >= kept_proof_at(cx, meta_proof.as_ref())?;
    let proof = if newer { Some(vproof.clone()) } else { meta_proof.clone() };
    let same_issued = !newer || js::same(chain(meta_proof.as_ref(), "issued_at")?.as_ref(), v_issued.as_ref());
    let same_at = !attested || js::same(stored_at.as_ref(), next_at.as_ref());
    let v_len = or(length(chain(Some(&vproof), "owner_handover")?.as_ref())?, Jv::Num(0.0));
    let m_len = or(length(chain(meta_proof.as_ref(), "owner_handover")?.as_ref())?, Jv::Num(0.0));
    if same_issued && same_at && le(Some(&v_len), Some(&m_len)) {
        return Ok(Some((false, None)));
    }
    let chain_now = longer_chain(chain(proof.as_ref(), "owner_handover")?, chain(Some(&vproof), "owner_handover")?)?;
    let founder_proof = match &proof {
        Some(p) if p.truthy() && js::truthy(length(chain_now.as_ref())?.as_ref()) => Some(js::with_member(p, "owner_handover", chain_now.unwrap_or(Jv::Null))),
        _ => proof,
    };
    let mut next = js::lit_from(&meta, None);
    next.set("founderProof", founder_proof);
    next.set("founderProofAt", next_at);
    let same_id = js::is_text(js::lit_get(&next, "id"), id);
    let written_as = js::lit_get(&next, "id").cloned();
    Ok(Some((save_meta(cx, &next, moved && same_id, removed && same_id)?, written_as)))
}

// ── the device sync ─────────────────────────────────────────────────────────

/// `isValidGroupShape(g)`.
fn valid_shape(g: &Jv) -> bool {
    let text = |k: &str| matches!(g.get(k), Some(Jv::Str(_)));
    let Jv::Obj(_) = g else { return false };
    if !js::as_str(g.get("id")).is_some_and(|s| !s.is_empty()) || !text("name") || !text("updatedAt") {
        return false;
    }
    let Some(Jv::Arr(members)) = g.get("members") else { return false };
    members.iter().all(|m| m.truthy() && js::as_str(m.get("deviceId")).is_some_and(|s| !s.is_empty()))
}

enum Applied {
    No,
    Defer,
    NeedReadmit,
    Yes,
}

/// `applyIncomingGroup(raw)`: a state of one of my other devices, taken
/// last-write-wins — written as it came, past the stamping writers, but
/// through the founder latch, with the claimed rollback stamp dropped (S13:
/// the web lifts it from the checked proof afterwards).
fn apply_incoming(cx: &Context, raw: &str, moved: bool, may_join: bool, readmitted: bool) -> Result<Applied, CoreError> {
    let Some(g) = Jv::parse(raw) else { return Ok(Applied::No) };
    if !valid_shape(&g) {
        return Ok(Applied::No);
    }
    let id = js::key_of(g.get("id"));
    let mut meta_map = meta_all(cx);
    let local = get(&meta_map, &id)?;
    let known = js::truthy(local.as_ref());
    if !known && moved {
        return Ok(Applied::No);
    }
    if !known && !may_join {
        return Ok(Applied::Defer);
    }
    if known {
        let here = parse_date(Some(&or(member(local.as_ref().expect("known"), "updatedAt")?, Jv::s(""))));
        let there = parse_date(g.get("updatedAt"));
        if here >= (if there.is_nan() || there == 0.0 { 0.0 } else { there }) {
            return Ok(Applied::No);
        }
    }
    if !readmitted {
        return Ok(Applied::NeedReadmit);
    }
    let mut meta = g.spread();
    let members = meta.remove("members").unwrap_or(Jv::Null);
    let mut next = js::lit_from(&Jv::Obj(meta), None);
    next.set("founderProofAt", None);
    let entry = keep_binding(cx, local.as_ref(), &next)?;
    set(&mut meta_map, &id, js::lit_jv(&entry))?;
    write_meta(cx, &meta_map);
    let mut all = members_all(cx);
    set(&mut all, &id, members)?;
    write_members(cx, &all);
    Ok(Applied::Yes)
}

/// `applyRemoveGroup(id)`: another device of mine removed the group.
fn apply_remove(cx: &Context, id: &str) -> Result<bool, CoreError> {
    let mut meta_map = meta_all(cx);
    let mut all = members_all(cx);
    let had = js::has_in(&meta_map, id)? || js::has_in(&all, id)?;
    if !had {
        return Ok(false);
    }
    js::delete_member(&mut meta_map, id)?;
    write_meta(cx, &meta_map);
    js::delete_member(&mut all, id)?;
    write_members(cx, &all);
    Ok(true)
}

/// `collectGroup(id)`: the meta with its member list, as it travels.
fn collect(cx: &Context, id: &str) -> Result<Option<Jv>, CoreError> {
    let Some(meta) = get(&meta_all(cx), id)?.filter(Jv::truthy) else { return Ok(None) };
    let mut o = meta.spread();
    let stamp = or(member(&meta, "updatedAt")?, iso(cx.clock.now() as f64));
    o.set("updatedAt", stamp);
    o.set("members", Jv::Arr(load_members(cx, id)?));
    Ok(Some(Jv::Obj(o)))
}

fn keys_of(v: &Jv) -> Result<Vec<String>, CoreError> {
    Ok(entries(v)?.into_iter().map(|(k, _)| k).collect())
}

/// `delete all[id]` behind `id in all`; `false` = nothing there.
fn delete_from(cx: &Context, key: &LocalKey, id: &str) -> Result<bool, CoreError> {
    let mut all = read_all(cx, key);
    if !js::has_in(&all, id)? {
        return Ok(false);
    }
    js::delete_member(&mut all, id)?;
    js::write(cx, key, &all.text());
    Ok(true)
}

// ── the readers ─────────────────────────────────────────────────────────────

/// `isVouchedGroupCoMember` (2950e): `None` until the web said which ids are
/// mine and known — then a co-member counts only in a group I still stand in,
/// whose membership did not end, and whose owner is me or someone I know, or
/// whose owner brought me into it while he was my contact (`arrival`, 6510) —
/// or whose owner took it over from such a one ([`former_owners`], 7277).
fn vouched(cx: &Context, device: &str, mine: Option<&[String]>, known: Option<&[String]>) -> Result<Result<bool, Vec<String>>, CoreError> {
    if device.is_empty() {
        return Ok(Ok(false));
    }
    let all = members_all(cx);
    let (Some(mine), Some(known)) = (mine, known) else {
        // The ids the answer may turn on, gathered leniently (the answer
        // round reads the record exactly).
        let mut ids: Vec<String> = Vec::new();
        if let Ok(groups) = entries(&all) {
            let metas = meta_all(cx);
            for (gid, members) in groups {
                let Jv::Arr(list) = members else { continue };
                if !list.iter().any(|m| m.get("deviceId").is_some_and(|d| d.is_str(device))) {
                    continue;
                }
                // 7277: a former owner stands in no roster any more, but he
                // vouches for the one who took over.
                let former = former_owners(get(&metas, &gid).ok().flatten().as_ref(), &list);
                for id in list.iter().filter_map(|m| m.get("deviceId")).chain(former.iter()) {
                    if let Jv::Str(d) = id {
                        let d = crate::jsv::jv::lossy(d);
                        if !ids.contains(&d) {
                            ids.push(d);
                        }
                    }
                }
            }
        }
        return Ok(Err(ids));
    };
    for (gid, members) in entries(&all)? {
        let meta = || -> Result<Jv, CoreError> { Ok(or(get(&meta_all(cx), &gid)?, Jv::Null)) };
        if group_vouches(array(Some(&members))?, &meta, device, mine, known)? {
            return Ok(Ok(true));
        }
    }
    Ok(Ok(false))
}

/// One group's answer to the vouch (2950e, 6510): `device` stands in the
/// roster, I stand in it too, my membership did not end — and the owner is me
/// or someone I know, or the owner brought me into it while he was my contact,
/// or one of these holds for an owner before him in the checked handover chain.
/// Pure over the roster and the meta (read only once both roster checks
/// passed, as before), so the scenario asks exactly this rule with example
/// records (`vouchedRule`, nothing stored).
fn group_vouches(list: &[Jv], meta_of: &dyn Fn() -> Result<Jv, CoreError>, device: &str, mine: &[String], known: &[String]) -> Result<bool, CoreError> {
    let is = |set: &[String], v: Option<&Jv>| v.and_then(Jv::as_str).is_some_and(|s| set.iter().any(|x| x.encode_utf16().eq(s.iter().copied())));
    // `members.some(f)`: stops at the first hit; a `null` before it throws.
    let some = |list: &[Jv], f: &dyn Fn(&Jv) -> Result<bool, CoreError>| -> Result<bool, CoreError> {
        for m in list {
            if m == &Jv::Null {
                return Err(js::type_err());
            }
            if f(m)? {
                return Ok(true);
            }
        }
        Ok(false)
    };
    if !some(list, &|m| Ok(js::is_text(member(m, "deviceId")?.as_ref(), device)))? {
        return Ok(false);
    }
    if !some(list, &|m| Ok(is(mine, member(m, "deviceId")?.as_ref())))? {
        return Ok(false);
    }
    let meta = meta_of()?;
    if js::truthy(chain(Some(&meta), "membershipEndedAt")?.as_ref()) {
        return Ok(false);
    }
    // 6510: the group's owner brought me into it while he was my contact
    // (`arrival`, written once when the group came here, never from the wire,
    // 3509s) — he and his roster stay vouched when he is no contact any more.
    // Removing a contact ends the 1:1 relation, not a shared circle (1875e);
    // before, an owner I removed as contact read as a stranger, and his group
    // messages and Termin invitations were acknowledged and dropped. Only the
    // owner himself: a group a member brought me into still needs an owner I
    // know (no hearsay, 2950e).
    let arrival = chain(Some(&meta), "arrival")?;
    let brought_by_contact = matches!(chain(arrival.as_ref(), "byContact")?, Some(Jv::Bool(true)));
    let by = chain(arrival.as_ref(), "by")?.filter(|b| matches!(b, Jv::Str(_)));
    // 7277: the owner left and handed the group over. Whoever vouched for the
    // roster before vouches for the owner his signed handover names — the
    // members who stay are often no contacts of each other, and everything
    // between them was acknowledged and dropped from that moment on.
    let former = former_owners(Some(&meta), list);
    if former.iter().any(|d| is(mine, Some(d)) || is(known, Some(d)) || (brought_by_contact && by.as_ref().is_some_and(|b| d.strict_eq(b)))) {
        return Ok(true);
    }
    if let (true, Some(b)) = (brought_by_contact, &by) {
        if some(list, &|m| Ok(js::is_text(member(m, "role")?.as_ref(), "owner") && member(m, "deviceId")?.is_some_and(|d| d.strict_eq(b))))? {
            return Ok(true);
        }
    }
    some(list, &|m| {
        if !js::is_text(member(m, "role")?.as_ref(), "owner") {
            return Ok(false);
        }
        let d = member(m, "deviceId")?;
        Ok(is(mine, d.as_ref()) || is(known, d.as_ref()))
    })
}

/// The owners this group had before the one its roster names (7277), from the
/// stored handover chain — checked when it arrived (2950n), so no member can
/// write himself or a friend into it. Walked back from the current owner link
/// by link: a chain that does not end at him says nothing about him. A roster
/// without an owner (the owner left and could not sign a handover) keeps the
/// last one it had: the end of the chain, or the founder its checked proof
/// names — nobody can change such a roster any more.
pub(crate) fn former_owners(meta: Option<&Jv>, list: &[Jv]) -> Vec<Jv> {
    let text = |v: Option<&Jv>| v.filter(|x| matches!(x, Jv::Str(t) if !t.is_empty())).cloned();
    let proof = meta.and_then(|m| m.get("founderProof"));
    let links = match proof.and_then(|p| p.get("owner_handover")).or_else(|| meta.and_then(|m| m.get("ownerHandover"))) {
        Some(Jv::Arr(a)) => a.as_slice(),
        _ => &[],
    };
    let owners: Vec<&Jv> = list.iter().filter(|m| js::is_text(m.get("role"), "owner")).filter_map(|m| m.get("deviceId")).collect();
    let end = links.last().and_then(|l| text(l.get("to_member_id")));
    let mut out = Vec::new();
    if owners.is_empty() {
        out.extend(end.clone().or_else(|| text(proof.and_then(|p| p.get("founder_member_id")))));
    } else if !end.as_ref().is_some_and(|e| owners.iter().any(|o| o.strict_eq(e))) {
        return out;
    }
    let mut to = end;
    for l in links.iter().rev() {
        if !matches!((text(l.get("to_member_id")), &to), (Some(a), Some(b)) if a.strict_eq(b)) {
            break;
        }
        to = text(l.get("from_member_id"));
        out.extend(to.clone());
    }
    out
}

/// `groupRosterNameOf(deviceId)` (2943cz): the first real name a roster holds.
fn roster_name(cx: &Context, device: &str) -> Result<Option<Jv>, CoreError> {
    if device.is_empty() {
        return Ok(None);
    }
    for (_, members) in entries(&members_all(cx))? {
        let mut found = None;
        for m in array(Some(&members))? {
            if m == &Jv::Null {
                return Err(js::type_err());
            }
            if js::is_text(member(m, "deviceId")?.as_ref(), device) {
                found = Some(m.clone());
                break;
            }
        }
        let name = match found.map(|m| member(&m, "displayName")).transpose()?.flatten() {
            None | Some(Jv::Null) => None,
            Some(Jv::Str(s)) => Some(js::trim(&s)),
            Some(_) => return Err(js::type_err()),
        };
        let Some(name) = name else { continue };
        let hex = name.len() >= 12 && name.iter().all(|u| (*u < 128) && (*u as u8).is_ascii_hexdigit());
        if !name.is_empty() && !Jv::Str(name.clone()).is_str(device) && !hex {
            return Ok(Some(Jv::Str(name)));
        }
    }
    Ok(None)
}

/// `buildMirror` (1380, 2950e): the wire list in mirror form — roles from the
/// verdict (the founder's signed list), for the old kind only the sender's own
/// claim to be owner; I am always in it, named only if every member may see it.
fn mirror(
    members: &Jv,
    verdict: &Jv,
    me: &str,
    my_name: &str,
    senders: Option<&[String]>,
    judged: bool,
    may: Option<bool>,
) -> Result<Result<Vec<Lit>, (Option<Vec<String>>, Option<Vec<String>>)>, CoreError> {
    let accept = js::is_text(verdict.get("kind"), "accept");
    let owner_id = verdict.get("ownerMemberId");
    let mut wanted: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for m in array(Some(members))? {
        let id = match m {
            x if x.truthy() => member(x, "deviceId")?,
            _ => continue,
        };
        let Some(Jv::Str(d)) = id.clone() else { continue };
        if d.is_empty() {
            continue;
        }
        let ds = crate::jsv::jv::lossy(&d);
        let role = if !accept && judged {
            match senders {
                None => {
                    wanted.push(ds.clone());
                    "member"
                }
                Some(s) if !s.contains(&ds) => "member",
                Some(_) => if js::is_text(member(m, "role")?.as_ref(), "owner") { "owner" } else { "member" },
            }
        } else if accept {
            if js::same(id.as_ref(), owner_id) { "owner" } else { "member" }
        } else if js::is_text(member(m, "role")?.as_ref(), "owner") {
            "owner"
        } else {
            "member"
        };
        let mut e = Lit::new();
        e.set("deviceId", id);
        e.set("displayName", Some(or(member(m, "displayName")?, Jv::s(NO_NAME))));
        e.set("avatar", member(m, "avatar")?);
        e.set("role", Some(Jv::s(role)));
        out.push(e);
    }
    let ids: Vec<String> = out.iter().filter_map(|e| js::as_str(js::lit_get(e, "deviceId")).map(crate::jsv::jv::lossy)).collect();
    let mine_in = ids.iter().any(|d| d == me);
    let want_senders = !accept && judged && senders.is_none();
    if want_senders || (!mine_in && may.is_none()) {
        return Ok(Err((want_senders.then_some(wanted), (!mine_in && may.is_none()).then_some(ids))));
    }
    if !mine_in {
        let mut e = Lit::new();
        e.set("deviceId", Some(Jv::s(me)));
        e.set("displayName", Some(Jv::s(if may == Some(true) { my_name } else { NO_NAME })));
        e.set("role", Some(Jv::s("member")));
        out.push(e);
    }
    Ok(Ok(out))
}

/// The list `createGroup` starts with: the founder as owner, then every other
/// member once, as a member unless it says otherwise.
fn founding(owner: &Lit, members: &[Lit]) -> Vec<Jv> {
    let mut out: Vec<(Option<Jv>, Lit)> = Vec::new();
    let owner_id = js::lit_get(owner, "deviceId").cloned();
    let mut o = owner.clone();
    o.set("role", Some(Jv::s("owner")));
    out.push((owner_id.clone(), o));
    for m in members {
        let id = js::lit_get(m, "deviceId").cloned();
        if js::same(id.as_ref(), owner_id.as_ref()) {
            continue;
        }
        if out.iter().any(|(k, _)| js::same(k.as_ref(), id.as_ref())) {
            continue;
        }
        let mut e = Lit::new();
        e.set("role", Some(Jv::s("member")));
        js::lit_spread(&mut e, m);
        out.push((id, e));
    }
    out.into_iter().map(|(_, e)| js::lit_jv(&e)).collect()
}

/// A meta write's answer with the `id` the rebuilt meta carried (`undefined`
/// left out): the web tells and broadcasts under it, as `meta.id` did.
fn written(mut out: Value, id: Option<&Jv>) -> Value {
    if let Some(id) = id {
        out["id"] = id.to_value();
    }
    out
}

/// `isGroupTraffic(text)` (4.12, 3509ae).
pub(crate) fn traffic(text: &str) -> bool {
    Jv::parse(text).is_some_and(|p| GROUP_TRAFFIC_TYPES.iter().any(|t| js::is_text(p.get("_t"), t)))
}

pub fn act(cx: &Context, a: GroupsAction) -> Result<Value, CoreError> {
    Ok(match a {
        GroupsAction::SaveMembers { id, members, moved, removed, quiet, names } => {
            wrote(save_members(cx, &id, &js::parse(&members)?, moved, removed, quiet, &names)?, None)
        }
        GroupsAction::AddMember { id, member: m, keys, moved, removed, quiet, names } => {
            let incoming = js::lit_of(&m, keys.as_deref())?;
            let current = load_members(cx, &id)?;
            let device = js::lit_get(&incoming, "deviceId").cloned();
            let at = current.iter().position(|c| js::same(c.get("deviceId"), device.as_ref()));
            let mut next = current.clone();
            match at {
                Some(i) => {
                    let mut e = js::lit_from(&current[i], None);
                    js::lit_spread(&mut e, &incoming);
                    let role = or(current[i].get("role").cloned(), or(js::lit_get(&incoming, "role").cloned(), Jv::s("member")));
                    e.set("role", Some(role));
                    next[i] = js::lit_jv(&e);
                }
                None => {
                    let mut e = Lit::new();
                    e.set("role", Some(Jv::s("member")));
                    js::lit_spread(&mut e, &incoming);
                    next.push(js::lit_jv(&e));
                }
            }
            let list = Jv::Arr(next);
            let w = save_members(cx, &id, &list, moved, removed, quiet, &names)?;
            wrote(w, Some(list))
        }
        GroupsAction::RemoveMember { id, device, moved, removed, quiet, names } => {
            let current = load_members(cx, &id)?;
            let next: Vec<Jv> = current.iter().filter(|m| !js::is_text(m.get("deviceId"), &device)).cloned().collect();
            if next.len() == current.len() {
                return Ok(json!({ "done": false, "list": Jv::Arr(current).text() }));
            }
            let list = Jv::Arr(next);
            let w = save_members(cx, &id, &list, moved, removed, quiet, &names)?;
            wrote(w, Some(list))
        }
        GroupsAction::DeleteMembers { id } => json!({ "done": delete_from(cx, &keys::AREGOLAND_GROUP_MEMBERS, &id)? }),
        GroupsAction::SaveMeta { meta, keys, moved, removed } => json!({ "done": save_meta(cx, &js::lit_of(&meta, keys.as_deref())?, moved, removed)? }),
        GroupsAction::Ended { id, ended, moved, removed } => {
            let Some(meta) = get(&meta_all(cx), &id)?.filter(Jv::truthy) else { return Ok(json!({ "changed": false })) };
            if js::truthy(member(&meta, "membershipEndedAt")?.as_ref()) == ended {
                return Ok(json!({ "changed": false }));
            }
            let mut next = js::lit_from(&meta, None);
            next.set("membershipEndedAt", ended.then(|| iso(cx.clock.now() as f64)));
            let same_id = js::is_text(js::lit_get(&next, "id"), &id);
            let done = save_meta(cx, &next, moved && same_id, removed && same_id)?;
            written(json!({ "changed": true, "done": done }), js::lit_get(&next, "id"))
        }
        GroupsAction::DeleteMeta { id } => json!({ "done": delete_from(cx, &keys::AREGOLAND_GROUP_META, &id)? }),
        GroupsAction::Apply { group, moved, may_join, readmitted } => match apply_incoming(cx, &group, moved, may_join, readmitted)? {
            Applied::No => json!({ "ok": false }),
            Applied::Defer => json!({ "ok": false, "defer": true }),
            Applied::NeedReadmit => json!({ "need": "readmit" }),
            Applied::Yes => json!({ "ok": true }),
        },
        GroupsAction::Remove { id } => json!({ "had": apply_remove(cx, &id)? }),
        GroupsAction::Remember { id, verdict, moved, removed } => match remember(cx, &id, &js::parse(&verdict)?, moved, removed)? {
            None | Some((false, _)) => json!({ "done": false }),
            Some((true, as_id)) => written(json!({ "done": true }), as_id.as_ref()),
        },
    })
}

pub fn query(cx: &Context, q: GroupsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        GroupsQuery::Members { id } => json!(Jv::Arr(load_members(cx, &id)?).text()),
        GroupsQuery::Meta { id } => match get(&meta_all(cx), &id)? {
            None | Some(Jv::Null) => Value::Null,
            Some(m) => json!(m.text()),
        },
        GroupsQuery::Ids {} => json!(keys_of(&meta_all(cx))?),
        GroupsQuery::Has { id } => json!(js::has_in(&meta_all(cx), &id).unwrap_or(false)),
        GroupsQuery::Any { device } => {
            if device.is_empty() {
                return Ok(json!(false));
            }
            for (_, members) in entries(&members_all(cx))? {
                for m in array(Some(&members))? {
                    if m == &Jv::Null {
                        return Err(js::type_err());
                    }
                    if js::is_text(member(m, "deviceId")?.as_ref(), &device) {
                        return Ok(json!(true));
                    }
                }
            }
            json!(false)
        }
        GroupsQuery::RosterName { device } => match roster_name(cx, &device)? {
            None => Value::Null,
            Some(n) => n.to_value(),
        },
        GroupsQuery::VouchedRule { device, members, meta, mine, known } => {
            let members = js::parse(&members)?;
            let meta = js::parse(&meta)?;
            json!(group_vouches(array(Some(&members))?, &|| Ok(meta.clone()), &device, &mine, &known)?)
        }
        GroupsQuery::Vouched { device, mine, known } => match vouched(cx, &device, mine.as_deref(), known.as_deref())? {
            Ok(b) => json!(b),
            Err(ids) => json!({ "need": ids }),
        },
        GroupsQuery::Traffic { text } => json!(traffic(&text)),
        GroupsQuery::Collect { id } => match collect(cx, &id)? {
            None => Value::Null,
            Some(g) => json!(g.text()),
        },
        GroupsQuery::State {} => {
            let mut out = Vec::new();
            for id in keys_of(&meta_all(cx))? {
                if let Some(g) = collect(cx, &id)? {
                    out.push(Value::String(g.text()));
                }
            }
            Value::Array(out)
        }
        GroupsQuery::HandedOver { id } => {
            let meta = or(get(&meta_all(cx), &id)?, Jv::Null);
            let on_proof = chain(chain(Some(&meta), "founderProof")?.as_ref(), "owner_handover")?;
            let list = or(on_proof.filter(|v| !matches!(v, Jv::Null)).or(chain(Some(&meta), "ownerHandover")?), Jv::Arr(Vec::new()));
            let mut out: Vec<Jv> = Vec::new();
            for l in array(Some(&list))? {
                if l == &Jv::Null {
                    return Err(js::type_err());
                }
                let from = or(member(l, "from_member_id")?, Jv::Null);
                if !out.iter().any(|x| x == &from) {
                    out.push(from);
                }
            }
            json!(Jv::Arr(out).text())
        }
        GroupsQuery::Chained { id } => {
            let meta = or(get(&meta_all(cx), &id)?, Jv::Null);
            let c = chain(chain(Some(&meta), "founderProof")?.as_ref(), "owner_handover")?;
            json!(js::truthy(length(c.as_ref())?.as_ref()))
        }
        GroupsQuery::Mirror { members, verdict, me, my_name, senders, judged, may } => {
            match mirror(&js::parse(&members)?, &js::parse(&verdict)?, &me, &my_name, senders.as_deref(), judged, may)? {
                Ok(list) => json!({ "list": list.iter().map(|e| json!({ "text": js::lit_jv(e).text(), "keys": e.keys().collect::<Vec<_>>() })).collect::<Vec<_>>() }),
                Err((senders, ids)) => json!({ "need": { "senders": senders, "may": ids } }),
            }
        }
        GroupsQuery::Founding { owner, owner_keys, members } => {
            let owner = js::lit_of(&owner, owner_keys.as_deref())?;
            let members: Vec<Lit> = members.iter().map(|(t, k)| js::lit_of(t, k.as_deref())).collect::<Result<_, _>>()?;
            json!(Jv::Arr(founding(&owner, &members)).text())
        }
    })
}
