//! The house's MLS group (card 6 6.27 / 6.141 part 11, 4018a): the decisions
//! of `mls/welcome.ts`, `mls/welcome-pending.ts`, `mls/member-device-resolution.ts`,
//! `mls/mode.ts`, `mls/auto-switch.ts` (`shouldRunSwitch`, the Welcome of each
//! added device) and `mls/commit-broadcast.ts` (the broadcast's wire form, which
//! frame is one) with the receiver's choice in `use-mls-commit-receiver.ts`
//! (1215/1216/1253/340c/380a/586be/3510ac/3510cq).
//!
//! * **The Welcome** (`mls_welcome`, 380a): `{v:1, spaceId, welcome,
//!   ownKeyPackage, epoch}`; taken only in that form, and only from the device
//!   acting for the founder of a house this device already holds
//!   (`isFounderSender`, card 2) — `founder`, `not-founder` or `unknown-space`
//!   (the Welcome is held until the house arrives). The sender comes from the
//!   pair room, never from the packet.
//! * **The Welcome outbox** (`aregoland_mls_welcome_pending_<room>`): one per
//!   house (`welcome:<spaceId>`), a fresher one replaces the older; the stored
//!   text is written as the web wrote it.
//! * **Who gets a leaf** (1253): every member id and the devices of its own
//!   signed device list; a member without one is pending, and a leaf is removed
//!   only once every member answered — or when it is a house node's leaf
//!   (3510cq), which never has a list.
//! * **Which protocol** (1215): `encryptionProtocol` as set, else MLS from the
//!   threshold of members on; the switch runs only on the device acting for
//!   the founder, once.
//! * **The threshold** (1215, `mls/threshold.ts`, 4930b): the device's own
//!   override first, then the build's, then 1000 members; an override counts
//!   as `Number.parseInt(text, 10)` when that is finite and above 0.
//! * **The broadcast** on `space-mls:<id>`: `{algo:'mls-rfc9420-v1', kind,
//!   msg, epoch, senderRegistrationId, senderDeviceId[, targetDeviceId]}`;
//!   a frame is one only with that marker and one of the four kinds; the
//!   receiver drops its own echo and a tree answer meant for another device.
//!
//! The MLS state itself is the core's MLS module (`core/src/mls/ops.rs`); the
//! sockets, the pair rooms, the stores and the timers stay web.

use super::js;
use super::roles::S;
use super::sync::members::{elements, iterate, opt};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{lossy, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 17] = [
    "isMlsWelcomeInner",
    "mlsWelcomeInner",
    "welcomeSenderVerdict",
    "welcomePendingLoad",
    "welcomePendingAdd",
    "welcomePendingRemove",
    "resolveSpaceMemberDevices",
    "planMlsMembership",
    "isNodeLeafId",
    "withHouseNodes",
    "desiredEncryptionMode",
    "activeEncryptionMode",
    "mlsThreshold",
    "shouldRunSwitch",
    "encodeBroadcastMessage",
    "isMlsBroadcastMessage",
    "mlsBroadcastRoute",
];

/// The broadcast's wire marker.
pub const ALGO: &str = "mls-rfc9420-v1";
pub const BROADCAST_KINDS: [&str; 5] = ["commit", "application", "resync-request", "resync-tree", "rejoin-request"];
/// The prefix of a Welcome outbox entry's key.
pub const PENDING_KEY_PREFIX: &str = "welcome:";

fn obj(pairs: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// `typeof v === "string" && !!v`.
fn text(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

/// `v.k` where `v` is an object (`typeof v === 'object'` and not null).
fn member<'a>(v: &'a Jv, k: &str) -> Option<&'a Jv> {
    v.get(k)
}

/// `isMlsWelcomeInner(value)`.
pub fn is_welcome_inner(v: Option<&Jv>) -> bool {
    let Some(v) = v else { return false };
    if !v.truthy() || !matches!(v, Jv::Obj(_) | Jv::Arr(_)) {
        return false;
    }
    matches!(member(v, "v"), Some(Jv::Num(n)) if *n == 1.0)
        && text(member(v, "spaceId"))
        && text(member(v, "welcome"))
        && text(member(v, "ownKeyPackage"))
}

/// The Welcome of one added device (`commitAddsAndFanout`).
pub fn welcome_inner(space: Option<Jv>, welcome: Option<Jv>, own: Option<Jv>, epoch: Option<Jv>) -> Jv {
    obj(vec![("v", Some(Jv::Num(1.0))), ("spaceId", space), ("welcome", welcome), ("ownKeyPackage", own), ("epoch", epoch)])
}

/// `judgeWelcomeSender(spaceId, sender)` over the stored house list's text.
pub(super) fn sender_verdict(spaces: Option<&Jv>, space_id: Option<&Jv>, sender: Option<&Jv>) -> S<&'static str> {
    // `JSON.parse(readLocal(SPACES_KEY) ?? '[]')`, `[]` when it throws.
    let parsed = match spaces {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(Jv::Str(t)) => Jv::parse(&lossy(t)).unwrap_or(Jv::Arr(Vec::new())),
        Some(_) => Jv::Arr(Vec::new()),
    };
    let Jv::Arr(list) = parsed else { return Ok("unknown-space") };
    let found = list.iter().find(|s| s.truthy() && pjs::same(s.get("id"), space_id));
    match found {
        None => Ok("unknown-space"),
        Some(space) => Ok(if crate::cards::account::founder::is_sender(Some(space), sender)? { "founder" } else { "not-founder" }),
    }
}

/// `JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]')`, `[]` when it throws.
fn pending_load(t: Option<&Jv>) -> Jv {
    match t {
        Some(Jv::Str(s)) => Jv::parse(&lossy(s)).unwrap_or(Jv::Arr(Vec::new())),
        _ => Jv::Arr(Vec::new()),
    }
}

/// `queue.filter((q) => q.key !== key)`.
fn pending_without(queue: &Jv, key: &Jv) -> S<Vec<Jv>> {
    let Jv::Arr(items) = queue else { return Err(pjs::type_err().into()) };
    let mut out = Vec::new();
    for q in items {
        let k = pjs::index(Some(q), "key")?;
        if !pjs::same(k.as_ref(), Some(key)) {
            out.push(q.clone());
        }
    }
    Ok(out)
}

/// `queue.filter((q) => q.key !== undefined)`.
fn pending_load_keyed(t: Option<&Jv>) -> S<Vec<Jv>> {
    let Jv::Arr(items) = pending_load(t) else { return Err(pjs::type_err().into()) };
    let mut out = Vec::new();
    for q in items {
        if pjs::index(Some(&q), "key")?.is_some() {
            out.push(q);
        }
    }
    Ok(out)
}

/// The text written after adding `inner` to the room's outbox.
fn pending_add(t: Option<&Jv>, inner: Option<&Jv>) -> S<Jv> {
    let space = pjs::index(inner, "spaceId")?;
    let mut key: U16 = PENDING_KEY_PREFIX.encode_utf16().collect();
    key.extend(js::string_of(space.as_ref()));
    let key = Jv::Str(key);
    let mut queue = pending_without(&pending_load(t), &key)?;
    queue.push(obj(vec![("key", Some(key)), ("inner", inner.cloned())]));
    Ok(Jv::s(&Jv::Arr(queue).text()))
}

/// The text written after removing `key` — `null` when the outbox is empty (the entry goes).
fn pending_remove(t: Option<&Jv>, key: Option<&Jv>) -> S<Jv> {
    let remaining = match key {
        Some(k) => pending_without(&pending_load(t), k)?,
        // `q.key !== undefined`: only entries with a key stay.
        None => pending_load_keyed(t)?,
    };
    Ok(if remaining.is_empty() { Jv::Null } else { Jv::s(&Jv::Arr(remaining).text()) })
}

/// `resolveSpaceMemberDevices(members)`.
pub(super) fn resolve(members: Option<&Jv>) -> S<Jv> {
    let list = match members {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => iterate(v)?,
    };
    let (mut devices, mut seen): (Vec<Jv>, Seen) = (Vec::new(), Seen::default());
    let (mut pending, mut waiting): (Vec<Jv>, Seen) = (Vec::new(), Seen::default());
    let add = |set: &mut Vec<Jv>, seen: &mut Seen, v: &Jv| {
        if seen.insert(v) {
            set.push(v.clone());
        }
    };
    for m in &list {
        let id = opt(Some(m), "deviceId")?;
        if !text(id.as_ref()) {
            continue;
        }
        let id = id.unwrap();
        add(&mut devices, &mut seen, &id);
        let proof = opt(Some(m), "memberDevices")?;
        let listed = match &proof {
            Some(p) if p.truthy() => match pjs::index(Some(p), "devices")? {
                Some(Jv::Arr(a)) => Some(a),
                _ => None,
            },
            _ => None,
        };
        let Some(listed) = listed else {
            add(&mut pending, &mut waiting, &id);
            continue;
        };
        for d in &listed {
            let did = opt(Some(d), "deviceId")?;
            if text(did.as_ref()) {
                add(&mut devices, &mut seen, did.as_ref().unwrap());
            }
        }
    }
    let complete = pending.is_empty();
    Ok(obj(vec![("devices", Some(Jv::Arr(devices))), ("pending", Some(Jv::Arr(pending))), ("complete", Some(Jv::Bool(complete)))]))
}

/// `isNodeLeafId(id)`: `/^node-[A-Za-z0-9_-]{8,64}$/.test(String(id))`.
pub fn is_node_leaf(id: Option<&Jv>) -> bool {
    let s = js::string_of(id);
    let Some(rest) = s.strip_prefix(&"node-".encode_utf16().collect::<Vec<_>>()[..]) else { return false };
    (8..=64).contains(&rest.len()) && rest.iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || u == b'_' as u16 || u == b'-' as u16))
}

/// A JavaScript `Set` of values that came through JSON (SameValueZero: texts,
/// numbers, booleans and null by value, objects never the same) — hashed, so
/// a roster of tens of thousands of devices stays linear.
#[derive(Default)]
struct Seen {
    texts: std::collections::HashSet<U16>,
    other: Vec<Jv>,
}

impl Seen {
    fn of(items: &[Jv]) -> Seen {
        let mut s = Seen::default();
        for v in items {
            s.insert(v);
        }
        s
    }

    fn has(&self, x: &Jv) -> bool {
        match x {
            Jv::Str(t) => self.texts.contains(t),
            Jv::Arr(_) | Jv::Obj(_) => false,
            _ => self.other.iter().any(|v| v.strict_eq(x)),
        }
    }

    /// Adds `x`; `true` when it was not there.
    fn insert(&mut self, x: &Jv) -> bool {
        match x {
            Jv::Str(t) => self.texts.insert(t.clone()),
            Jv::Arr(_) | Jv::Obj(_) => true,
            _ if self.has(x) => false,
            _ => {
                self.other.push(x.clone());
                true
            }
        }
    }
}

/// `planMlsMembership({myDeviceId, resolution, currentLeaves})`.
pub(super) fn plan(my: Option<&Jv>, resolution: Option<&Jv>, leaves: Option<&Jv>) -> S<Jv> {
    let devices = pjs::index(resolution, "devices")?;
    let soll = Seen::of(&iterate(devices.as_ref().ok_or_else(pjs::type_err)?)?);
    let ist = Seen::of(&iterate(leaves.ok_or_else(pjs::type_err)?)?);
    let devices = elements(devices.as_ref())?;
    let missing: Vec<Jv> = devices.iter().filter(|id| !pjs::same(Some(id), my) && !ist.has(id)).cloned().collect();
    let leaves = elements(leaves)?;
    let complete = pjs::index(resolution, "complete")?.is_some_and(|c| c.truthy());
    let stale: Vec<Jv> = leaves.iter().filter(|id| !pjs::same(Some(id), my) && !soll.has(id) && (complete || is_node_leaf(Some(id)))).cloned().collect();
    Ok(obj(vec![("missing", Some(Jv::Arr(missing))), ("stale", Some(Jv::Arr(stale)))]))
}

/// `withHouseNodes(resolution, nodes)`.
pub(super) fn with_nodes(resolution: Option<&Jv>, nodes: Option<&Jv>) -> S<Option<Jv>> {
    let nodes = match nodes {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(pjs::type_err().into()),
    };
    let mut extra = Vec::new();
    // `resolution.devices` read once a node leaf asks for it; a list is hashed (`includes` is SameValueZero).
    let mut held: Option<(Jv, Option<Seen>)> = None;
    for id in &nodes {
        if !is_node_leaf(Some(id)) {
            continue;
        }
        if held.is_none() {
            let devices = pjs::index(resolution, "devices")?.ok_or_else(pjs::type_err)?;
            let seen = match &devices {
                Jv::Arr(a) => Some(Seen::of(a)),
                _ => None,
            };
            held = Some((devices, seen));
        }
        let (devices, seen) = held.as_ref().unwrap();
        let there = match seen {
            Some(seen) => seen.has(id),
            None => pjs::includes(devices, Some(id))?,
        };
        if !there {
            extra.push(id.clone());
        }
    }
    if extra.is_empty() {
        return Ok(resolution.cloned());
    }
    let devices = pjs::index(resolution, "devices")?;
    let mut all = iterate(devices.as_ref().ok_or_else(pjs::type_err)?)?;
    all.extend(extra);
    let mut o = resolution.map(Jv::spread).unwrap_or_else(Jv::obj);
    o.set("devices", Jv::Arr(all));
    Ok(Some(Jv::Obj(o)))
}

/// `getDesiredEncryptionMode(space, threshold)`.
pub(super) fn desired(space: Option<&Jv>, threshold: Option<&Jv>) -> S<&'static str> {
    let p = pjs::index(space, "encryptionProtocol")?;
    if pjs::is_text(p.as_ref(), "mls") {
        return Ok("mls");
    }
    if pjs::is_text(p.as_ref(), "sender-keys") {
        return Ok("sender-keys");
    }
    // `space.members?.length ?? 0`
    let count = match opt(space, "members")? {
        None | Some(Jv::Null) => None,
        Some(m) => pjs::index(Some(&m), "length")?,
    };
    let count = match count {
        None | Some(Jv::Null) => 0.0,
        Some(c) => pjs::number(Some(&c)),
    };
    Ok(if count >= pjs::number(threshold) { "mls" } else { "sender-keys" })
}

/// The threshold when nothing overrides it (`DEFAULT_MLS_THRESHOLD_MEMBERS`).
pub const DEFAULT_THRESHOLD: f64 = 1000.0;

/// An override's text as `mls/threshold.ts` read it: `Number.parseInt(raw, 10)`
/// (leading white space, a sign, decimal digits), kept only when finite and
/// above 0. A missing or empty text, or one that is not text, is none.
fn override_of(raw: Option<&Jv>) -> Option<f64> {
    let Some(Jv::Str(u)) = raw else { return None };
    let mut i = u.iter().position(|&c| !crate::cards::dashboard::jsval::is_space_unit(c)).unwrap_or(u.len());
    let neg = match u.get(i) {
        Some(&0x2d) => { i += 1; true }
        Some(&0x2b) => { i += 1; false }
        _ => false,
    };
    let digits: String = u[i..].iter().take_while(|&&c| (0x30..=0x39).contains(&c)).map(|&c| c as u8 as char).collect();
    let n: f64 = digits.parse().ok()?;
    let n = if neg { -n } else { n };
    (n.is_finite() && n > 0.0).then_some(n)
}

/// `getMlsThreshold()`: the device's override (`local`), else the build's
/// (`env`), else the default.
pub(super) fn threshold(local: Option<&Jv>, env: Option<&Jv>) -> f64 {
    override_of(local).or_else(|| override_of(env)).unwrap_or(DEFAULT_THRESHOLD)
}

/// `getActiveEncryptionMode(space)`.
pub(super) fn active(space: Option<&Jv>) -> S<&'static str> {
    Ok(if pjs::is_text(pjs::index(space, "encryptionProtocol")?.as_ref(), "mls") { "mls" } else { "sender-keys" })
}

/// `shouldRunSwitch({space, acting})` at `threshold`.
pub(super) fn should_switch(space: Option<&Jv>, acting: Option<&Jv>, threshold: Option<&Jv>) -> S<bool> {
    if !acting.is_some_and(Jv::truthy) {
        return Ok(false);
    }
    if !pjs::index(space, "founderId")?.is_some_and(|f| f.truthy()) {
        return Ok(false);
    }
    if pjs::is_text(pjs::index(space, "encryptionProtocol")?.as_ref(), "mls") {
        return Ok(false);
    }
    Ok(desired(space, threshold)? == "mls")
}

/// `encodeBroadcastMessage(args)` with the message already base64.
pub fn broadcast(kind: Option<Jv>, msg: Option<Jv>, epoch: Option<Jv>, reg: Option<Jv>, sender: Option<Jv>, target: Option<Jv>) -> Jv {
    let target = target.filter(Jv::truthy);
    obj(vec![
        ("algo", Some(Jv::s(ALGO))),
        ("kind", kind),
        ("msg", msg),
        ("epoch", epoch),
        ("senderRegistrationId", reg),
        ("senderDeviceId", sender),
        ("targetDeviceId", target),
    ])
}

/// A socket frame that is a broadcast: `data?.algo === ALGO && typeof data.kind === 'string' && KINDS.has(data.kind)`.
pub(super) fn is_broadcast(data: Option<&Jv>) -> S<bool> {
    if !pjs::is_text(opt(data, "algo")?.as_ref(), ALGO) {
        return Ok(false);
    }
    let kind = pjs::index(data, "kind")?;
    Ok(BROADCAST_KINDS.iter().any(|k| pjs::is_text(kind.as_ref(), k)))
}

/// What the receiver does with a broadcast (`handleMessage`): `ignore`,
/// `commit`, `resync-request`, `resync-tree` or `rejoin-request` (7095).
pub(super) fn route(msg: Option<&Jv>, my: Option<&Jv>) -> S<&'static str> {
    if pjs::same(pjs::index(msg, "senderDeviceId")?.as_ref(), my) {
        return Ok("ignore");
    }
    let kind = pjs::index(msg, "kind")?;
    Ok(if pjs::is_text(kind.as_ref(), "commit") {
        "commit"
    } else if pjs::is_text(kind.as_ref(), "resync-request") {
        "resync-request"
    } else if pjs::is_text(kind.as_ref(), "rejoin-request") {
        "rejoin-request"
    } else if pjs::is_text(kind.as_ref(), "resync-tree") {
        if pjs::same(pjs::index(msg, "targetDeviceId")?.as_ref(), my) { "resync-tree" } else { "ignore" }
    } else {
        "ignore"
    })
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "isMlsWelcomeInner" => Some(Jv::Bool(is_welcome_inner(a("value")?.as_ref()))),
        "mlsWelcomeInner" => {
            let (s, w, k, e) = (a("spaceId")?, a("welcome")?, a("ownKeyPackage")?, a("epoch")?);
            Some(welcome_inner(s, w, k, e))
        }
        "welcomeSenderVerdict" => {
            let (spaces, id, sender) = (a("spacesText")?, a("spaceId")?, a("senderDeviceId")?);
            Some(Jv::s(sender_verdict(spaces.as_ref(), id.as_ref(), sender.as_ref())?))
        }
        "welcomePendingLoad" => Some(pending_load(a("text")?.as_ref())),
        "welcomePendingAdd" => {
            let (t, inner) = (a("text")?, a("inner")?);
            Some(pending_add(t.as_ref(), inner.as_ref())?)
        }
        "welcomePendingRemove" => {
            let (t, key) = (a("text")?, a("key")?);
            Some(pending_remove(t.as_ref(), key.as_ref())?)
        }
        "resolveSpaceMemberDevices" => Some(resolve(a("members")?.as_ref())?),
        "planMlsMembership" => {
            let (my, res, leaves) = (a("myDeviceId")?, a("resolution")?, a("currentLeaves")?);
            Some(plan(my.as_ref(), res.as_ref(), leaves.as_ref())?)
        }
        "isNodeLeafId" => Some(Jv::Bool(is_node_leaf(a("id")?.as_ref()))),
        "withHouseNodes" => {
            let (res, nodes) = (a("resolution")?, a("nodes")?);
            with_nodes(res.as_ref(), nodes.as_ref())?
        }
        "desiredEncryptionMode" => {
            let (space, t) = (a("space")?, a("threshold")?);
            Some(Jv::s(desired(space.as_ref(), t.as_ref())?))
        }
        "activeEncryptionMode" => Some(Jv::s(active(a("space")?.as_ref())?)),
        "mlsThreshold" => {
            let (local, env) = (a("local")?, a("env")?);
            Some(Jv::Num(threshold(local.as_ref(), env.as_ref())))
        }
        "shouldRunSwitch" => {
            let (space, acting, t) = (a("space")?, a("acting")?, a("threshold")?);
            Some(Jv::Bool(should_switch(space.as_ref(), acting.as_ref(), t.as_ref())?))
        }
        "encodeBroadcastMessage" => {
            let (k, msg, e, reg, s, t) = (a("kind")?, a("msg")?, a("epoch")?, a("senderRegistrationId")?, a("senderDeviceId")?, a("targetDeviceId")?);
            Some(broadcast(k, msg, e, reg, s, t))
        }
        "isMlsBroadcastMessage" => Some(Jv::Bool(is_broadcast(a("data")?.as_ref())?)),
        "mlsBroadcastRoute" => {
            let (msg, my) = (a("msg")?, a("myDeviceId")?);
            Some(Jv::s(route(msg.as_ref(), my.as_ref())?))
        }
        _ => return Err(super::unknown("roles", op).into()),
    })
}
