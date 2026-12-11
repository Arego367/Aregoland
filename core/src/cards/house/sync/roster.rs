//! How a received roster is taken in (`spaces-domain.ts`, 1172c/1221/1536/
//! 880/2957/3301/3404), moved into the core (4007a): the reward ledgers
//! (`mergeRewardAwardsOnly`, and inside every merge), the old sender's full
//! replacement (`mergeSpaceMembers`), the union merge with its removal
//! tombstones (`mergeSpaceRoster`), the tombstone list itself
//! (`sanitizeRemovedMembers`, `addRemovedMember`, `clearRemovedMember`) and
//! the narrowing of a member's proven devices (`narrowMemberDevices`), and
//! the device ids of a member and of a house (`memberDeviceIds`,
//! `spaceMemberDeviceIds`, `memberHasDevice`, 5307) and the member behind a
//! device id (`findSpaceMember`, `isSpaceMemberDevice`, `isSameSpacePerson`,
//! `countAbsentPeople`, `spaceAwaitsFounder`, 5326) and which name a member
//! shows (`memberNameInfo`, 5330) — the rules themselves
//! stand in `members.rs`, where the sync and the sender keys read them.
//!
//! The rules in words:
//!
//! * A reward ledger is only ever united, never replaced: well-formed awards
//!   only (a non-empty `id`, finite positive `points` floored, a `YYYY-MM-DD`
//!   day); on the same `id` the local award wins. `points`/`streak`/
//!   `lastTaskDoneDay` stay strictly local.
//! * The proven device list, the pre-key bundles and an `is_child` flag never
//!   come from the line (cut from every incoming member); the local ones stay.
//! * Every incoming stamp more than five minutes ahead of now is clamped to
//!   now; `joinedAt` merges as its maximum (`lastSeen` is dropped, 6177), the wake choice,
//!   the AL-ID (shape-checked) and the name each by their own stamp, the
//!   rest of a member by `updatedAt` (a tie: the incoming one).
//! * A wake choice changes only when the AUTHENTICATED sender is that member
//!   (one of its devices) or the founder (one of the founder's devices).
//! * An incoming tombstone counts only when the AUTHENTICATED sender may
//!   remove members here (5947): the founder (one of the founder's devices),
//!   or a sender the caller judged by the LOCAL roster and rights table
//!   (admin, `removeMembers`, my own devices — `removalSenderMay`). Anyone
//!   else only removes its own member (farewell): a tombstone on another
//!   member relayed by a plain member or a guest is dropped from the merge.
//! * An unknown member is added only when the AUTHENTICATED sender may add
//!   here (5948, the 2912w rule): the founder (one of the founder's devices)
//!   or a sender the caller judged by the LOCAL roster and rights table
//!   (admin, `inviteMembers`, my own devices — `addSenderMay`), or when the
//!   member carries its own verified role grant (`grantedAt`). From anyone
//!   else a `joinedAt` counts only up to that grant time (none: the local
//!   anchor stays), and an old payload is a union without removals. A first
//!   contact (no local roster) is the admission gate's.
//! * A tombstone removes a member whose `joinedAt` is not younger; it never
//!   touches the founder, a member locally holding the founder role (unless a
//!   verified founder change released it), or my own member — each with all
//!   their devices. A removed device never returns as someone's sibling.
//! * An empty incoming roster says nothing, its tombstones neither. An old
//!   sender (no tombstone field) replaces the roster, but the founder and my
//!   own member survive it and the local tombstones still hold.
//!
//! The lines drawn: answers cross as JSON, so a member set to `undefined`
//! inside the merge is simply absent (no caller reads the difference, and no
//! such member is ever set again later in the same record). `null` answers
//! "unchanged" for `mergeRewardAwardsOnly` and `narrowMemberDevices` — the
//! adapter hands back the caller's own value. A `deviceId` that is an object
//! is never the same as another (`members.rs`). `nowMs` of
//! `sanitizeRemovedMembers` is a number inside the years 0000–9999 (callers
//! pass `Date.now()`); outside them the core refuses with a plain error.

use serde_json::Value;

use super::super::js::{nullish, R};
use super::ask::{iso_of, Ask, Run};
use super::members::{self as mb, dot, elements, opt, same, truthy};
use super::{arg, text};
use crate::cards::house::store;
use crate::cards::people::js::{self as pjs, type_err};
use crate::js::JsObject;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// `CLOCK_SKEW_TOLERANCE_MS`.
const SKEW_MS: f64 = 5.0 * 60.0 * 1000.0;
/// `MAX_REMOVED_MEMBERS`.
const MAX_REMOVED: usize = 500;
/// `MAX_MEMBER_NAME_LENGTH`.
const MAX_NAME: usize = 200;
/// `MAX_AL_ID_LENGTH`.
const MAX_AL_ID: usize = 64;
/// The stamps `clampMemberStamps` clamps, in its order.
const STAMPS: [&str; 5] = ["updatedAt", "joinedAt", "wakeAt", "alIdAt", "displayNameAt"];

/// The ops of this part (`None` = not one of them).
pub fn run(cx: &Context, ask: &mut Ask, op: &str, m: &mut Members) -> Option<Run<Value>> {
    match dispatch(cx, ask, op, m) {
        Ok(None) => None,
        Ok(Some(v)) => Some(Ok(v)),
        Err(e) => Some(Err(e)),
    }
}

fn dispatch(cx: &Context, ask: &mut Ask, op: &str, m: &mut Members) -> Run<Option<Value>> {
    let now = cx.clock.now() as f64;
    let unchanged = |v: Option<Jv>| v.map_or(Value::Null, text);
    Ok(Some(match op {
        "mergeRewardAwardsOnly" => {
            let (e, i) = (arg(m, "existing")?, arg(m, "incoming")?);
            unchanged(awards_only(e.as_ref(), i.as_ref())?)
        }
        "mergeSpaceMembers" => {
            let (e, i, o) = (arg(m, "existing")?, arg(m, "incoming")?, arg(m, "opts")?);
            text(merge_members(ask, e.as_ref(), i.as_ref(), o.as_ref())?)
        }
        "sanitizeRemovedMembers" => {
            let (raw, ms) = (arg(m, "raw")?, arg(m, "nowMs")?);
            let ms = pjs::number(ms.as_ref());
            if !(-62_167_219_200_000.0..=253_402_300_799_999.0).contains(&ms) && !ms.is_nan() {
                return Err(crate::cards::house::bad("house sync: `nowMs` outside the years 0000–9999".into()).into());
            }
            text(Jv::Arr(sanitize_removed(ask, raw.as_ref(), ms)))
        }
        "addRemovedMember" => {
            let (r, d, at) = (arg(m, "removed")?, arg(m, "deviceId")?, arg(m, "removedAt")?);
            text(Jv::Arr(add_removed(ask, now, r.as_ref(), d, at)?))
        }
        "clearRemovedMember" => {
            let (r, d) = (arg(m, "removed")?, arg(m, "deviceId")?);
            text(Jv::Arr(without_device(r.as_ref(), d.as_ref())?))
        }
        "mergeSpaceRoster" => {
            let (l, i) = (arg(m, "local")?, arg(m, "incoming")?);
            let (f, s, o) = (arg(m, "founderId")?, arg(m, "selfDeviceId")?, arg(m, "opts")?);
            text(merge_roster(ask, now, l.as_ref(), i.as_ref(), f.as_ref(), s.as_ref(), o.as_ref())?)
        }
        // 5307: the device ids of a member and of a house (`members.rs`).
        "memberDeviceIds" => {
            let member = arg(m, "member")?.unwrap_or(Jv::Null);
            text(Jv::Arr(mb::device_ids(&member)?.into_iter().map(|id| id.unwrap_or(Jv::Null)).collect()))
        }
        "spaceMemberDeviceIds" => text(Jv::Arr(mb::space_device_ids(arg(m, "members")?.as_ref())?)),
        "memberHasDevice" => {
            let (member, device) = (arg(m, "member")?.unwrap_or(Jv::Null), arg(m, "deviceId")?);
            text(Jv::Bool(mb::has_device(&member, device.as_ref())?))
        }
        // 5326: the member behind a device id (`members.rs`). `findSpaceMember`
        // answers the member's place in `members` (`null` = none): the web
        // hands back its own object, not a copy of what crossed.
        "findSpaceMember" => {
            let (ms, d) = (arg(m, "members")?, arg(m, "deviceId")?);
            match mb::find_at(ms.as_ref(), d.as_ref())? {
                Some(i) => text(Jv::Num(i as f64)),
                None => Value::Null,
            }
        }
        "isSpaceMemberDevice" => {
            let (ms, d) = (arg(m, "members")?, arg(m, "deviceId")?);
            text(Jv::Bool(mb::is_member_device(ms.as_ref(), d.as_ref())?))
        }
        "isSameSpacePerson" => {
            let (ms, a, b) = (arg(m, "members")?, arg(m, "a")?, arg(m, "b")?);
            text(Jv::Bool(mb::same_person(ms.as_ref(), a.as_ref(), b.as_ref())?))
        }
        "countAbsentPeople" => {
            let (abs, ms) = (arg(m, "absences")?.unwrap_or(Jv::Null), arg(m, "members")?);
            text(Jv::Num(mb::count_absent(&abs, ms.as_ref())? as f64))
        }
        "spaceAwaitsFounder" => {
            let (sp, me) = (arg(m, "space")?, arg(m, "myDeviceId")?);
            text(Jv::Bool(mb::awaits_founder(sp.as_ref(), me.as_ref())?))
        }
        // 5330: which name a house member shows (`members.rs`). The web's
        // look-ups are asked (`nick`, `ownName`, `known`); `unknown` is the
        // placeholder the web shows when none is known.
        "memberNameInfo" => {
            let (member, me, unknown) = (arg(m, "member")?, arg(m, "me")?, arg(m, "unknown")?);
            let info = mb::name_info(member.as_ref(), me.as_ref(), ask)?;
            let mut o = JsObject::new();
            o.set("name", info.clone().or(unknown).unwrap_or(Jv::Null));
            o.set("known", Jv::Bool(info.is_some()));
            text(Jv::Obj(o))
        }
        "narrowMemberDevices" => {
            let (member, ids) = (arg(m, "member")?, arg(m, "removedDeviceIds")?);
            let ids: Vec<Option<Jv>> = match ids {
                None | Some(Jv::Null) => Vec::new(),
                Some(v) => mb::iterate(&v)?.into_iter().map(Some).collect(),
            };
            unchanged(narrow(member.as_ref(), &ids)?)
        }
        _ => return Ok(None),
    }))
}

// ── small JavaScript pieces ────────────────────────────────────────────────

/// A `Map`/`Set` keyed by SameValueZero (objects never the same).
struct Keyed<V>(Vec<(Option<Jv>, V)>);

impl<V: Clone> Keyed<V> {
    fn new() -> Self {
        Keyed(Vec::new())
    }
    fn pos(&self, k: Option<&Jv>) -> Option<usize> {
        self.0.iter().position(|(x, _)| same(x.as_ref(), k))
    }
    /// `map.set(k, v)`: an existing key keeps its place.
    fn set(&mut self, k: Option<Jv>, v: V) {
        match self.pos(k.as_ref()) {
            Some(i) => self.0[i].1 = v,
            None => self.0.push((k, v)),
        }
    }
    fn get(&self, k: Option<&Jv>) -> Option<V> {
        self.pos(k).map(|i| self.0[i].1.clone())
    }
    fn has(&self, k: Option<&Jv>) -> bool {
        self.pos(k).is_some()
    }
    fn delete(&mut self, k: Option<&Jv>) {
        if let Some(i) = self.pos(k) {
            self.0.remove(i);
        }
    }
    fn values(&self) -> Vec<V> {
        self.0.iter().map(|(_, v)| v.clone()).collect()
    }
}

/// `o[k] = v` where `v` may be `undefined` (left out, see the module doc).
fn put(o: &mut JsObject<Jv>, k: &str, v: Option<Jv>) {
    match v {
        Some(v) => o.set(k, v),
        None => {
            o.remove(k);
        }
    }
}

/// `v ? (Date.parse(v) || 0) : 0`.
fn stamp(ask: &mut Ask, v: Option<&Jv>) -> f64 {
    if !truthy(v) {
        return 0.0;
    }
    match ask.parse_of(v) {
        Some(n) if !n.is_nan() => n,
        _ => 0.0,
    }
}

/// `maxIso(a, b)`: the later of two stamps, `undefined`-tolerant.
fn max_iso(ask: &mut Ask, a: Option<Jv>, b: Option<Jv>) -> Option<Jv> {
    if !truthy(a.as_ref()) {
        return b;
    }
    if !truthy(b.as_ref()) {
        return a;
    }
    let (x, y) = (stamp(ask, a.as_ref()), stamp(ask, b.as_ref()));
    if x >= y {
        a
    } else {
        b
    }
}

/// `clampFutureIso(iso, nowMs)`: the stamp, or now when it lies beyond the
/// skew; `true` when clamped.
fn clamp(ask: &mut Ask, iso: &Jv, now: f64) -> (Jv, bool) {
    let t = match ask.parse_of(Some(iso)) {
        Some(n) if !n.is_nan() => n,
        _ => 0.0,
    };
    if t > now + SKEW_MS {
        (iso_of(now), true)
    } else {
        (iso.clone(), false)
    }
}

/// `normalizeMemberRoles(m)` (through the house store, as the web does):
/// `null`/`undefined` throw.
fn normalize(m: &Jv) -> R<JsObject<Jv>> {
    if nullish(Some(m)) {
        return Err(type_err());
    }
    Ok(store::normalize_roles(m.spread()))
}

/// `withWakeFields(m, {})`.
fn without_wake(mut o: JsObject<Jv>) -> JsObject<Jv> {
    o.remove("wake");
    o.remove("wakeAt");
    o
}

/// `normalizeSpaceWakePref(v)`.
fn wake_pref(v: Jv) -> Jv {
    if v.is_str("all") || v.is_str("mentions") || v.is_str("muted") {
        v
    } else {
        Jv::s("mentions")
    }
}

// ── the reward ledgers ─────────────────────────────────────────────────────

/// `AWARD_DAY_PATTERN`: `^\d{4}-\d{2}-\d{2}$` (ASCII digits, nothing after).
fn award_day(d: &[u16]) -> bool {
    d.len() == 10 && d.iter().enumerate().all(|(i, &u)| if i == 4 || i == 7 { u == b'-' as u16 } else { (b'0' as u16..=b'9' as u16).contains(&u) })
}

/// `sanitizeRewardAwards(raw)`.
fn awards(raw: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Arr(a)) = raw else { return Vec::new() };
    let mut out = Vec::new();
    for item in a {
        // An array is an object too, but holds none of the three members.
        let Jv::Obj(o) = item else { continue };
        let Some(Jv::Str(id)) = o.get("id") else { continue };
        if id.is_empty() {
            continue;
        }
        let Some(Jv::Num(points)) = o.get("points") else { continue };
        if !points.is_finite() || *points <= 0.0 {
            continue;
        }
        let Some(Jv::Str(day)) = o.get("day") else { continue };
        if !award_day(day) {
            continue;
        }
        let mut a = Jv::obj();
        a.set("id", Jv::Str(id.clone()));
        a.set("points", Jv::Num(points.floor()));
        a.set("day", Jv::Str(day.clone()));
        out.push(Jv::Obj(a));
    }
    out
}

fn award_id(a: &Jv) -> U16 {
    a.get("id").and_then(Jv::as_str).unwrap_or_default().to_vec()
}

/// `mergeRewardAwards(existing, incoming)` (`None` = `undefined`).
fn merge_awards(existing: Option<&Jv>, incoming: Option<&Jv>) -> Option<Jv> {
    let local = awards(existing);
    let remote = awards(incoming);
    if local.is_empty() {
        return (!remote.is_empty()).then(|| Jv::Arr(remote));
    }
    if remote.is_empty() {
        return Some(Jv::Arr(local));
    }
    let mut by_id: Vec<(U16, Jv)> = Vec::new();
    for a in remote.into_iter().chain(local) {
        let id = award_id(&a);
        match by_id.iter_mut().find(|(k, _)| *k == id) {
            Some(slot) => slot.1 = a,
            None => by_id.push((id, a)),
        }
    }
    Some(Jv::Arr(by_id.into_iter().map(|(_, a)| a).collect()))
}

/// `mergeRewardAwardsOnly(existing, incoming)`: the members, or `None` when
/// no new award came (`changed: false` — the members are `existing ?? []`).
fn awards_only(existing: Option<&Jv>, incoming: Option<&Jv>) -> R<Option<Jv>> {
    if nullish(incoming) || !truthy(dot(incoming, "length")?.as_ref()) {
        return Ok(None);
    }
    let mut by_id: Keyed<Jv> = Keyed::new();
    for m in elements(incoming)? {
        by_id.set(dot(Some(m), "deviceId")?, m.clone());
    }
    let local = match existing {
        None | Some(Jv::Null) => Vec::new(),
        other => elements(other)?.clone(),
    };
    let mut changed = false;
    let mut out = Vec::with_capacity(local.len());
    for m in local {
        let inc = by_id.get(dot(Some(&m), "deviceId")?.as_ref());
        let fresh = awards(opt(inc.as_ref(), "rewardAwards")?.as_ref());
        if fresh.is_empty() {
            out.push(m);
            continue;
        }
        let own = dot(Some(&m), "rewardAwards")?;
        let known: Vec<Option<Jv>> = match &own {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Arr(a)) => a.iter().map(|a| dot(Some(a), "id")).collect::<R<_>>()?,
            Some(_) => return Err(type_err()),
        };
        if fresh.iter().all(|a| known.iter().any(|k| same(k.as_ref(), a.get("id")))) {
            out.push(m);
            continue;
        }
        changed = true;
        let mut o = m.spread();
        put(&mut o, "rewardAwards", merge_awards(own.as_ref(), Some(&Jv::Arr(fresh))));
        out.push(Jv::Obj(o));
    }
    Ok(changed.then(|| Jv::Arr(out)))
}

// ── who may change a wake choice ───────────────────────────────────────────

/// `wakeChangeGate(localMembers, opts)`.
enum Gate {
    All,
    Nobody,
    Sender(Jv),
}

fn gate(members: Option<&Jv>, opts: Option<&Jv>) -> R<Gate> {
    if !truthy(opts) {
        return Ok(Gate::All);
    }
    let sender = match dot(opts, "wakeSenderDeviceId")? {
        None => return Ok(Gate::All),
        Some(s) if !s.truthy() => return Ok(Gate::Nobody),
        Some(s) => s,
    };
    let mut founder: Vec<Option<Jv>> = Vec::new();
    let fid = dot(opts, "founderId")?;
    if truthy(fid.as_ref()) {
        founder.push(fid.clone());
        if let Some(fm) = mb::find(members, fid.as_ref())? {
            founder.extend(mb::device_ids(&fm)?);
        }
    }
    if founder.iter().any(|d| same(d.as_ref(), Some(&sender))) {
        return Ok(Gate::All);
    }
    Ok(Gate::Sender(sender))
}

fn may(g: &Gate, member: Option<&Jv>, local: Option<&Jv>) -> R<bool> {
    Ok(match g {
        Gate::All => true,
        Gate::Nobody => false,
        Gate::Sender(s) => {
            same(member, Some(s)) || (truthy(local) && mb::device_ids(local.unwrap())?.iter().any(|d| same(d.as_ref(), Some(s))))
        }
    })
}

// ── who may remove a member ────────────────────────────────────────────────

/// 5947: the incoming tombstones the AUTHENTICATED sender may lay. Absent
/// `removalSenderDeviceId` = as before (local callers, tests); `''` = an
/// unknown sender, none. The founder (the trusted `founderId`, one of
/// the founder member's devices) and a sender the caller judged allowed by the
/// local rights (`removalSenderMay`: admin, `removeMembers`, own devices) lay
/// every tombstone; anyone else only the ones on its own member — the member
/// the sender is a device of (or the sender's own id when it is unknown here).
fn removal_gate(members: Option<&Jv>, founder: Option<&Jv>, opts: Option<&Jv>, tombs: Vec<Jv>) -> R<Vec<Jv>> {
    if !truthy(opts) || tombs.is_empty() {
        return Ok(tombs);
    }
    let sender = match dot(opts, "removalSenderDeviceId")? {
        None => return Ok(tombs),
        Some(s) if !s.truthy() => return Ok(Vec::new()),
        Some(s) => s,
    };
    if matches!(dot(opts, "removalSenderMay")?, Some(Jv::Bool(true))) {
        return Ok(tombs);
    }
    if truthy(founder) {
        if same(founder, Some(&sender)) {
            return Ok(tombs);
        }
        if let Some(fm) = mb::find(members, founder)? {
            if mb::device_ids(&fm)?.iter().any(|d| same(d.as_ref(), Some(&sender))) {
                return Ok(tombs);
            }
        }
    }
    let own: Vec<Option<Jv>> = match mb::find(members, Some(&sender))? {
        Some(m) => mb::device_ids(&m)?,
        None => vec![Some(sender.clone())],
    };
    Ok(tombs.into_iter().filter(|t| own.iter().any(|d| same(d.as_ref(), t.get("deviceId")))).collect())
}

// ── who may add a member ───────────────────────────────────────────────────

/// 5948: what the AUTHENTICATED sender may add to the roster.
enum AddGate {
    /// Every incoming member as it comes (founder side, a sender the caller
    /// judged allowed, a first contact, or no gate asked for).
    All,
    /// A plain sender: only members with a verified role grant, each
    /// `joinedAt` capped at its grant time — `(deviceId, granted_at ms)`.
    Granted(Vec<(Option<Jv>, f64)>),
}

/// 5948 (the 2912w rule): absent `addSenderDeviceId` = as before (local
/// callers, tests). An empty local roster is a first contact — the admission
/// gate decided it before the merge. The founder (the trusted `founderId`,
/// one of the founder member's devices) and a sender the caller judged
/// allowed by the LOCAL rights (`addSenderMay`: admin, `inviteMembers`, my own
/// devices) add anyone; anyone else (`''` = an unknown sender too) only
/// members whose verified grant stands in `grantedAt` (deviceId → ms).
fn add_gate(members: Option<&Jv>, founder: Option<&Jv>, opts: Option<&Jv>) -> R<AddGate> {
    if !truthy(opts) {
        return Ok(AddGate::All);
    }
    let Some(sender) = dot(opts, "addSenderDeviceId")? else { return Ok(AddGate::All) };
    if nullish(members) || !truthy(dot(members, "length")?.as_ref()) {
        return Ok(AddGate::All);
    }
    if sender.truthy() {
        if matches!(dot(opts, "addSenderMay")?, Some(Jv::Bool(true))) {
            return Ok(AddGate::All);
        }
        if truthy(founder) {
            if same(founder, Some(&sender)) {
                return Ok(AddGate::All);
            }
            if let Some(fm) = mb::find(members, founder)? {
                if mb::device_ids(&fm)?.iter().any(|d| same(d.as_ref(), Some(&sender))) {
                    return Ok(AddGate::All);
                }
            }
        }
    }
    let mut granted = Vec::new();
    if let Some(Jv::Obj(o)) = dot(opts, "grantedAt")? {
        for (k, v) in o.iter() {
            if let Jv::Num(ms) = v {
                if ms.is_finite() {
                    granted.push((Some(Jv::s(k)), *ms));
                }
            }
        }
    }
    Ok(AddGate::Granted(granted))
}

/// The incoming member as a plain sender may bring it: `None` = not taken
/// (unknown here and without a verified grant). A known member keeps its
/// local join anchor unless a grant vouches for a later one (up to its time),
/// so a plain member can neither write a stranger in nor lift a tombstone by
/// stamping „now".
fn add_allowed(ask: &mut Ask, g: &AddGate, inc: Jv, known: bool) -> R<Option<Jv>> {
    let AddGate::Granted(list) = g else { return Ok(Some(inc)) };
    let id = dot(Some(&inc), "deviceId")?;
    let grant = list.iter().find(|(d, _)| same(d.as_ref(), id.as_ref())).map(|(_, ms)| *ms);
    let Some(ms) = grant else {
        if !known {
            return Ok(None);
        }
        let mut o = inc.spread();
        o.remove("joinedAt");
        return Ok(Some(Jv::Obj(o)));
    };
    let joined = dot(Some(&inc), "joinedAt")?;
    if !truthy(joined.as_ref()) || stamp(ask, joined.as_ref()) <= ms {
        return Ok(Some(inc));
    }
    let mut o = inc.spread();
    o.set("joinedAt", iso_of(ms));
    Ok(Some(Jv::Obj(o)))
}

// ── a member's own stamps ──────────────────────────────────────────────────

type Fields = Vec<(&'static str, Jv)>;

/// `pickWakePref(local, inc)`.
fn pick_wake(ask: &mut Ask, local: Option<&Jv>, inc: Option<&Jv>) -> R<Fields> {
    let l = stamp(ask, opt(local, "wakeAt")?.as_ref());
    let i = stamp(ask, opt(inc, "wakeAt")?.as_ref());
    let win = if i > l { inc } else { local };
    let wake = opt(win, "wake")?;
    if !truthy(wake.as_ref()) {
        return Ok(Vec::new());
    }
    let at = dot(win, "wakeAt")?;
    if !truthy(at.as_ref()) {
        return Ok(Vec::new());
    }
    Ok(vec![("wake", wake_pref(wake.unwrap())), ("wakeAt", at.unwrap())])
}

/// `pickMemberAlId(local, inc)`.
fn pick_al_id(ask: &mut Ask, local: Option<&Jv>, inc: Option<&Jv>) -> R<Fields> {
    let l = stamp(ask, opt(local, "alIdAt")?.as_ref());
    let i = stamp(ask, opt(inc, "alIdAt")?.as_ref());
    let win = if i > l { inc } else { local };
    let al = ask.al_id(opt(win, "alId")?.as_ref());
    let at = opt(win, "alIdAt")?;
    match al {
        Some(al) if !al.is_empty() && truthy(at.as_ref()) && al.len() <= MAX_AL_ID => Ok(vec![("alId", Jv::Str(al)), ("alIdAt", at.unwrap())]),
        _ => Ok(Vec::new()),
    }
}

/// `pickMemberName(local, inc)`.
fn pick_name(ask: &mut Ask, local: Option<&Jv>, inc: Option<&Jv>) -> R<Fields> {
    let l = stamp(ask, opt(local, "displayNameAt")?.as_ref());
    let i = stamp(ask, opt(inc, "displayNameAt")?.as_ref());
    if l == 0.0 && i == 0.0 {
        return Ok(Vec::new());
    }
    let win = if i > l { inc } else { local };
    let at = opt(win, "displayNameAt")?;
    if !truthy(at.as_ref()) {
        return Ok(Vec::new());
    }
    match dot(win, "displayName")? {
        Some(Jv::Str(n)) if n.len() <= MAX_NAME => Ok(vec![("displayName", Jv::Str(n)), ("displayNameAt", at.unwrap())]),
        _ => Ok(Vec::new()),
    }
}

/// `sanitizeIncomingMember(m, nowMs)`: proof, bundles and child flag cut,
/// future stamps clamped, the AL-ID shape-checked.
fn sanitize_incoming(ask: &mut Ask, m: &Jv, now: f64) -> R<Jv> {
    let mut cur = m.clone();
    let mut cut = false;
    for k in ["memberDevices", "signalBundle", "deviceBundles", "is_child", "lastSeen"] {
        if dot(Some(m), k)?.is_some() {
            cut = true;
            break;
        }
    }
    if cut {
        let mut o = m.spread();
        for k in ["memberDevices", "signalBundle", "deviceBundles", "is_child", "lastSeen"] {
            o.remove(k);
        }
        cur = Jv::Obj(o);
    }
    // clampMemberStamps
    let mut clamped = false;
    let mut vals: Vec<(&str, Option<Jv>)> = Vec::new();
    for k in STAMPS {
        let v = dot(Some(&cur), k)?;
        let v = match v {
            Some(v) if v.truthy() => {
                let (c, ch) = clamp(ask, &v, now);
                clamped |= ch;
                Some(c)
            }
            other => other,
        };
        vals.push((k, v));
    }
    if clamped {
        let mut o = cur.spread();
        for (k, v) in vals {
            put(&mut o, k, v);
        }
        cur = Jv::Obj(o);
    }
    let (al, at) = (dot(Some(&cur), "alId")?, dot(Some(&cur), "alIdAt")?);
    if al.is_none() && at.is_none() {
        return Ok(cur);
    }
    let picked = pick_al_id(ask, None, Some(&cur))?;
    let get = |k: &str| picked.iter().find(|(x, _)| *x == k).map(|(_, v)| v.clone());
    let (pal, pat) = (get("alId"), get("alIdAt"));
    if same(pal.as_ref(), al.as_ref()) && same(pat.as_ref(), at.as_ref()) {
        return Ok(cur);
    }
    let mut o = cur.spread();
    put(&mut o, "alId", pal);
    put(&mut o, "alIdAt", pat);
    Ok(Jv::Obj(o))
}

/// Spreads `...wake`, `...alId`, `...name`, `...rewardAwards`. The sign of
/// life `lastSeen` is gone (6177): an old entry's stamp is dropped here.
fn spread_merged(o: &mut JsObject<Jv>, joined: Option<Jv>, picks: Vec<Fields>, awards: Option<Jv>) {
    if let Some(j) = joined.filter(Jv::truthy) {
        o.set("joinedAt", j);
    }
    o.remove("lastSeen");
    for (k, v) in picks.into_iter().flatten() {
        o.set(k, v);
    }
    if let Some(a) = awards {
        o.set("rewardAwards", a);
    }
}

/// The local-only members after a merge: the ledger's balance, then the
/// proof and the bundles where the local entry holds them.
fn keep_local(o: &mut JsObject<Jv>, local: &Jv) -> R<()> {
    for k in ["points", "streak", "lastTaskDoneDay"] {
        put(o, k, dot(Some(local), k)?);
    }
    for k in ["memberDevices", "signalBundle", "deviceBundles"] {
        if let Some(v) = dot(Some(local), k)?.filter(Jv::truthy) {
            o.set(k, v);
        }
    }
    Ok(())
}

/// A member without the sign of life `lastSeen` (6177: gone, Aras) — an
/// entry stored before keeps it only until its house's next merge.
fn without_seen(m: &Jv) -> R<Jv> {
    if dot(Some(m), "lastSeen")?.is_none() {
        return Ok(m.clone());
    }
    let mut o = m.spread();
    o.remove("lastSeen");
    Ok(Jv::Obj(o))
}

// ── the old sender's full replacement ──────────────────────────────────────

/// `mergeSpaceMembers(existing, incoming, opts)`.
fn merge_members(ask: &mut Ask, existing: Option<&Jv>, incoming: Option<&Jv>, opts: Option<&Jv>) -> R<Jv> {
    if nullish(incoming) || !truthy(dot(incoming, "length")?.as_ref()) {
        return Ok(match existing {
            None | Some(Jv::Null) => Jv::Arr(Vec::new()),
            Some(e) => e.clone(),
        });
    }
    let mut by_id: Keyed<Jv> = Keyed::new();
    if !nullish(existing) {
        for m in elements(existing)? {
            by_id.set(dot(Some(m), "deviceId")?, m.clone());
        }
    }
    let g = gate(existing, opts)?;
    let mut out = Vec::new();
    for inc in elements(incoming)? {
        let id = dot(Some(inc), "deviceId")?;
        let local = by_id.get(id.as_ref());
        // 3404: an old sender's `is_child` is dropped.
        let mut rest = inc.spread();
        rest.remove("is_child");
        // 6177: no sign of life is kept, from an old sender either.
        rest.remove("lastSeen");
        let normalized = store::normalize_roles(rest);
        let wf = may(&g, id.as_ref(), local.as_ref())?;
        let Some(local) = local.filter(Jv::truthy) else {
            out.push(Jv::Obj(if wf { normalized } else { without_wake(normalized) }));
            continue;
        };
        // mergeSpaceMembersEntry
        let awards = merge_awards(dot(Some(&local), "rewardAwards")?.as_ref(), dot(Some(inc), "rewardAwards")?.as_ref());
        let wake = pick_wake(ask, Some(&local), if wf { Some(inc) } else { None })?;
        let al = pick_al_id(ask, Some(&local), Some(inc))?;
        let name = pick_name(ask, Some(&local), Some(inc))?;
        let mut o = if wf { normalized } else { without_wake(normalized) };
        spread_merged(&mut o, None, vec![wake, al, name], awards);
        keep_local(&mut o, &local)?;
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out))
}

// ── the tombstone list ─────────────────────────────────────────────────────

fn tomb_id(t: &Jv) -> U16 {
    t.get("deviceId").and_then(Jv::as_str).unwrap_or_default().to_vec()
}

/// `sanitizeRemovedMembers(raw, nowMs)`: well-formed entries, future stamps
/// clamped, the youngest per device, newest first, at most 500.
fn sanitize_removed(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Vec<Jv> {
    let Some(Jv::Arr(a)) = raw else { return Vec::new() };
    // id → (entry, Date.parse of its removedAt)
    let mut by_id: Vec<(U16, Jv, f64)> = Vec::new();
    for item in a {
        let Jv::Obj(o) = item else { continue };
        let Some(Jv::Str(id)) = o.get("deviceId") else { continue };
        if id.is_empty() {
            continue;
        }
        let Some(at @ Jv::Str(at_s)) = o.get("removedAt") else { continue };
        match ask.date_parse(at_s) {
            Some(ms) if ms != 0.0 && !ms.is_nan() => {}
            _ => continue,
        }
        let (clamped, _) = clamp(ask, at, now);
        let cms = ask.parse_of(Some(&clamped)).unwrap_or(f64::NAN);
        let prev = by_id.iter().position(|(k, _, _)| k == id);
        if prev.is_none_or(|p| cms > by_id[p].2) {
            let mut t = Jv::obj();
            t.set("deviceId", Jv::Str(id.clone()));
            t.set("removedAt", clamped);
            match prev {
                Some(p) => {
                    by_id[p].1 = Jv::Obj(t);
                    by_id[p].2 = cms;
                }
                None => by_id.push((id.clone(), Jv::Obj(t), cms)),
            }
        }
    }
    let ms: Vec<(U16, f64)> = by_id.iter().map(|(k, _, m)| (k.clone(), *m)).collect();
    let ms_of = |t: &Jv| {
        let id = tomb_id(t);
        ms.iter().find(|(k, _)| *k == id).map_or(f64::NAN, |(_, m)| *m)
    };
    let mut list: Vec<Jv> = by_id.into_iter().map(|(_, t, _)| t).collect();
    crate::cards::cooking::jsx::v8_sort(&mut list, &mut |a, b| {
        // Date.parse(b) - Date.parse(a) || (a.deviceId < b.deviceId ? -1 : 1)
        let d = ms_of(b) - ms_of(a);
        if d != 0.0 && !d.is_nan() {
            d < 0.0
        } else {
            tomb_id(a) < tomb_id(b)
        }
    });
    list.truncate(MAX_REMOVED);
    list
}

/// `(removed ?? []).filter(t => t.deviceId !== deviceId)`.
pub(crate) fn without_device(removed: Option<&Jv>, device: Option<&Jv>) -> R<Vec<Jv>> {
    let list = match removed {
        None | Some(Jv::Null) => return Ok(Vec::new()),
        other => elements(other)?,
    };
    let mut out = Vec::new();
    for t in list {
        if !same(dot(Some(t), "deviceId")?.as_ref(), device) {
            out.push(t.clone());
        }
    }
    Ok(out)
}

/// `addRemovedMember(removed, deviceId, removedAt)`.
pub(crate) fn add_removed(ask: &mut Ask, now: f64, removed: Option<&Jv>, device: Option<Jv>, at: Option<Jv>) -> R<Vec<Jv>> {
    let mut list = without_device(removed, device.as_ref())?;
    let mut t = Jv::obj();
    put(&mut t, "deviceId", device);
    put(&mut t, "removedAt", at);
    list.push(Jv::Obj(t));
    Ok(sanitize_removed(ask, Some(&Jv::Arr(list)), now))
}

// ── narrowing a member's proven devices ────────────────────────────────────

/// `narrowMemberDevices(member, removedDeviceIds)`: `None` = the member
/// unchanged.
pub(crate) fn narrow(member: Option<&Jv>, removed: &[Option<Jv>]) -> R<Option<Jv>> {
    let proof = dot(member, "memberDevices")?;
    let devices = opt(proof.as_ref(), "devices")?;
    if !truthy(opt(devices.as_ref(), "length")?.as_ref()) || removed.is_empty() {
        return Ok(None);
    }
    let list = elements(devices.as_ref())?;
    let mut kept = Vec::new();
    for d in list {
        let id = dot(Some(d), "deviceId")?;
        if !removed.iter().any(|r| same(r.as_ref(), id.as_ref())) {
            kept.push(d.clone());
        }
    }
    if kept.len() == list.len() {
        return Ok(None);
    }
    let mut p = proof.as_ref().map(Jv::spread).unwrap_or_default();
    p.set("devices", Jv::Arr(kept));
    let mut o = member.map(Jv::spread).unwrap_or_default();
    o.set("memberDevices", Jv::Obj(p));
    Ok(Some(Jv::Obj(o)))
}

// ── the union merge with tombstones ────────────────────────────────────────

/// `applyMemberTombstones(members, removed)`.
fn apply_tombstones(ask: &mut Ask, members: Jv, removed: Vec<Jv>) -> R<Jv> {
    let mut out = Jv::obj();
    if removed.is_empty() {
        out.set("members", members);
        out.set("removedMembers", Jv::Arr(removed));
        return Ok(Jv::Obj(out));
    }
    let mut by_id: Keyed<Jv> = Keyed::new();
    for t in removed {
        by_id.set(t.get("deviceId").cloned(), t);
    }
    let mut surviving = Vec::new();
    for m in mb::iterate(&members)? {
        let id = dot(Some(&m), "deviceId")?;
        if let Some(t) = by_id.get(id.as_ref()) {
            let at = ask.parse_of(t.get("removedAt")).unwrap_or(f64::NAN);
            if at >= stamp(ask, dot(Some(&m), "joinedAt")?.as_ref()) {
                continue;
            }
            by_id.delete(id.as_ref());
        }
        surviving.push(m);
    }
    let ids: Vec<Option<Jv>> = by_id.0.iter().map(|(k, _)| k.clone()).collect();
    let mut kept = Vec::with_capacity(surviving.len());
    for m in surviving {
        kept.push(narrow(Some(&m), &ids)?.unwrap_or(m));
    }
    out.set("members", Jv::Arr(kept));
    out.set("removedMembers", Jv::Arr(by_id.values()));
    Ok(Jv::Obj(out))
}

/// `mergeSpaceRoster(local, incoming, founderId, selfDeviceId, opts)`.
fn merge_roster(ask: &mut Ask, now: f64, local: Option<&Jv>, incoming: Option<&Jv>, founder: Option<&Jv>, me: Option<&Jv>, opts: Option<&Jv>) -> R<Jv> {
    // 2957: wake choices only from the member itself or the founder.
    let wake_opts = if truthy(opts) {
        let mut o = opts.unwrap().spread();
        let f = dot(opts, "founderId")?;
        put(&mut o, "founderId", if nullish(f.as_ref()) { founder.cloned() } else { f });
        Some(Jv::Obj(o))
    } else {
        None
    };
    let lm = dot(local, "members")?;
    let g = gate(lm.as_ref(), wake_opts.as_ref())?;
    // The ids no tombstone touches: founder and me (both local), every local
    // founder not released by a verified founder change — with all devices.
    let mut guarded: Keyed<()> = Keyed::new();
    for id in [founder, me] {
        if truthy(id) {
            guarded.set(id.cloned(), ());
        }
    }
    let released: Vec<Jv> = match opt(opts, "releasedFounderIds")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.into_iter().filter(|id| !same(Some(id), founder) && !same(Some(id), me)).collect(),
        Some(_) => return Err(type_err()),
    };
    let local_items = match &lm {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => mb::iterate(v)?,
    };
    for m in &local_items {
        let id = dot(Some(m), "deviceId")?;
        if released.iter().any(|r| same(Some(r), id.as_ref())) {
            continue;
        }
        let founder_role = dot(Some(m), "role")?.is_some_and(|r| r.is_str("founder"))
            || matches!(dot(Some(m), "roles")?, Some(Jv::Arr(r)) if r.iter().any(|x| x.is_str("founder")));
        if founder_role {
            guarded.set(id, ());
        }
    }
    for m in &local_items {
        let ids = mb::device_ids(m)?;
        if ids.iter().any(|id| guarded.has(id.as_ref())) {
            for id in ids {
                guarded.set(id, ());
            }
        }
    }
    let unguarded = |list: Vec<Jv>, guarded: &Keyed<()>| -> Vec<Jv> { list.into_iter().filter(|t| !guarded.has(t.get("deviceId"))).collect() };
    let local_removed = unguarded(sanitize_removed(ask, dot(local, "removedMembers")?.as_ref(), now), &guarded);

    // 5948: a plain sender adds only members with a verified grant; its old
    // payload (no tombstone field) is read as a union without removals.
    let adds = add_gate(lm.as_ref(), founder, opts)?;
    let inc_removed = match (dot(incoming, "removedMembers")?, &adds) {
        (r @ Some(Jv::Arr(_)), _) => r,
        (_, AddGate::Granted(_)) => Some(Jv::Arr(Vec::new())),
        (r, AddGate::All) => r,
    };
    let Some(inc_removed @ Jv::Arr(_)) = inc_removed else {
        // The old sender: full replacement (stamps clamped first); the
        // founder and my own member survive it, local tombstones still hold.
        let clamped = match dot(incoming, "members")? {
            None | Some(Jv::Null) => None,
            Some(Jv::Arr(a)) => Some(Jv::Arr(a.iter().map(|m| sanitize_incoming(ask, m, now)).collect::<R<_>>()?)),
            Some(_) => return Err(type_err()),
        };
        let replaced = merge_members(ask, lm.as_ref(), clamped.as_ref(), wake_opts.as_ref())?;
        let local_list = match &lm {
            None | Some(Jv::Null) => Vec::new(),
            other => elements(other.as_ref())?.clone(),
        };
        let mut rescued = Vec::new();
        for m in local_list {
            if !mb::device_ids(&m)?.iter().any(|id| guarded.has(id.as_ref())) {
                continue;
            }
            let own = dot(Some(&m), "deviceId")?;
            let mut held = false;
            for r in elements(Some(&replaced))? {
                if mb::device_ids(r)?.iter().any(|id| same(id.as_ref(), own.as_ref())) {
                    held = true;
                    break;
                }
            }
            if !held {
                rescued.push(m);
            }
        }
        let all = if rescued.is_empty() {
            replaced
        } else {
            let mut all = elements(Some(&replaced))?.clone();
            all.extend(rescued);
            Jv::Arr(all)
        };
        return apply_tombstones(ask, all, local_removed);
    };

    // An empty roster says nothing about members — nor about removals.
    let inc_members = match dot(incoming, "members")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(v) => v,
    };
    if !truthy(dot(Some(&inc_members), "length")?.as_ref()) {
        let mut out = Jv::obj();
        out.set("members", lm.filter(|v| !nullish(Some(v))).unwrap_or(Jv::Arr(Vec::new())));
        out.set("removedMembers", Jv::Arr(local_removed));
        return Ok(Jv::Obj(out));
    }
    let mut both = local_removed;
    let inc_tombs = sanitize_removed(ask, Some(&inc_removed), now);
    both.extend(removal_gate(lm.as_ref(), founder, opts, inc_tombs)?);
    let removed = unguarded(sanitize_removed(ask, Some(&Jv::Arr(both)), now), &guarded);

    // Union + each member's last writer.
    let mut by_id: Keyed<Jv> = Keyed::new();
    for m in &local_items {
        by_id.set(dot(Some(m), "deviceId")?, without_seen(m)?);
    }
    for raw in mb::iterate(&inc_members)? {
        let inc = sanitize_incoming(ask, &raw, now)?;
        let id = dot(Some(&inc), "deviceId")?;
        let local_m = by_id.get(id.as_ref());
        let Some(inc) = add_allowed(ask, &adds, inc, local_m.as_ref().is_some_and(Jv::truthy))? else { continue };
        let wf = may(&g, id.as_ref(), local_m.as_ref())?;
        let Some(lm_) = local_m.filter(Jv::truthy) else {
            let fresh = normalize(&inc)?;
            by_id.set(id, Jv::Obj(if wf { fresh } else { without_wake(fresh) }));
            continue;
        };
        let awards = merge_awards(dot(Some(&lm_), "rewardAwards")?.as_ref(), dot(Some(&inc), "rewardAwards")?.as_ref());
        let joined = max_iso(ask, dot(Some(&lm_), "joinedAt")?, dot(Some(&inc), "joinedAt")?);
        let wake = pick_wake(ask, Some(&lm_), if wf { Some(&inc) } else { None })?;
        let al = pick_al_id(ask, Some(&lm_), Some(&inc))?;
        let name = pick_name(ask, Some(&lm_), Some(&inc))?;
        let inc_stamp = stamp(ask, dot(Some(&inc), "updatedAt")?.as_ref());
        let local_stamp = stamp(ask, dot(Some(&lm_), "updatedAt")?.as_ref());
        let merged = if inc_stamp >= local_stamp {
            let n = normalize(&inc)?;
            let mut o = if wf { n } else { without_wake(n) };
            spread_merged(&mut o, joined, vec![wake, al, name], awards);
            keep_local(&mut o, &lm_)?;
            o
        } else {
            let mut o = lm_.spread();
            spread_merged(&mut o, joined, vec![wake, al, name], awards);
            o
        };
        by_id.set(id, Jv::Obj(merged));
    }
    apply_tombstones(ask, Jv::Arr(by_id.values()), removed)
}
