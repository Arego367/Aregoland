//! The own account's device roster (card 2 „Geräte", 2.7.x; Multi-Device 506,
//! 941, 1531, 2943), moved into the core from `src/app/lib/account-devices.ts`
//! and the record rules of `src/app/lib/device-profile.ts` (3642o, card 2 rest
//! part 3, 3906c): the list `aregoland_account_devices` (one entry per device
//! of this account: key, main-device mark, core stamp, the certificates and
//! bundle that ride along opaquely, the device's profile with its own stamp),
//! this device's own profile `aregoland_own_device_profile`, and the share
//! stamp `aregoland_account_devices_share_at`.
//!
//! **Start module** (card 0.134.5): the list is the permission „is this one of
//! MY devices" — every gate on an incoming frame of an own device, the
//! suspension and revocation checks, the account-secret count ask it from the
//! first second.
//!
//! What stays on the web: checking that a device id is the fingerprint of its
//! key (WebCrypto, `isKeySelfCertifying` — its answer comes in), learning a
//! seal certificate and a Signal bundle, the session's set of devices this run
//! replaced itself, the registry request (`readOwnClusterDevices`; its answer
//! comes in), reading the shell's platform, the browser's user agent and the
//! version, the locale's names for the kinds and the numbered words, the
//! page's events and the device-sync send. 5461 (cover 4455's importers
//! audit) moved the last rules that had stayed beside the adapters: the
//! device count's union, the prune's allowed set, „never forget yourself",
//! the kind from the user agent, the list labels and „shows anything".
//!
//! **JavaScript's rules kept.** The list is read PAST the catch-up shelf on
//! purpose (1409z: it is a permission, not a queue — a device the store never
//! took may not count); everything else reads through it. Records are edited
//! as JavaScript holds them: a member keeps its place, a new one goes last, an
//! array read as a map keeps named members beside its elements and loses them
//! when written, a missing member stays missing (`JSON.stringify` drops
//! `undefined`). `Date.parse` reads the forms devices write (`toISOString`);
//! JavaScript's fallback parser reads more, which no device sends — those
//! count as no time (0), as a broken one did.

use serde_json::{json, Value};

use crate::cards::account::identity::store_device_name;
use crate::doors::{keys, LocalKey};
use crate::js::{iso, parse_iso, JsObject};
use crate::jsv::jv::{lossy, type_error, u16s, Jv};
use crate::jsv::text::{js_space, trim};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// TS `FUTURE_STAMP_SLACK_MS`: a stamp further ahead freezes an entry against
/// every later change (2943) — not taken.
pub(super) const FUTURE_SLACK_MS: i64 = 10 * 60 * 1000;
pub(super) const MAX_NAME_LEN: usize = 60;
const MAX_VERSION_LEN: usize = 40;
const KINDS: [&str; 6] = ["android", "ios", "windows", "macos", "linux", "unknown"];

// ── the actions and questions ───────────────────────────────────────────────

/// What the web knows of this device's own entry (`buildSelfDevice`): the
/// identity's id, key and main-device mark and the opaque companions — only
/// those that are there.
#[derive(Debug, Clone)]
pub struct SelfParts {
    pub device_id: String,
    pub public_jwk: Jv,
    pub is_main: bool,
    pub account_key_cert: Option<Jv>,
    pub seal_cert: Option<Jv>,
    pub signal_bundle: Option<Jv>,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// `getShareUpdatedAt`: set once when missing.
    ShareAt,
    /// `ensureSelf`; `{entry, changed}`.
    Ensure(SelfParts),
    /// `mergeDevice` after the web's self-certification and learning.
    Merge { device: Jv, self_id: String },
    /// `refreshOwnDeviceProfile` with the detected facts and the kind's label.
    Refresh { self_id: String, facts: Jv, label: String },
    /// `renameAccountDevice`: the entry to send on, or `null`.
    Rename { device_id: String, name: String, self_id: String },
    /// `applyPeerDeviceName`: the entry to send on, or `null`.
    PeerName { device_id: String, name: String, profile_at: String, self_id: String },
    /// `forgetAccountDevice`'s list half.
    Forget { device_id: String },
    /// `pruneUnlinked` over the registry's answer about the own cluster
    /// (`readOwnClusterDevices` as JSON text) and this device's id.
    Prune { cluster: Jv, self_id: String },
}

#[derive(Debug, Clone)]
pub enum Query {
    /// `getAccountRoster` as JSON text.
    List,
    /// The entries that are only a pairing's note (7180), this device left out, as JSON text.
    Bare { self_id: String },
    /// The truthy device ids of the list (`ownAccountDeviceCount`'s own half).
    Ids,
    /// `getOwnDeviceProfile` as JSON text.
    OwnProfile,
    /// The first look of `mergeDevice` (all but the key's self-certification).
    Admit { device: Jv, forgotten: bool, self_id: String },
    /// TS `sanitizeDeviceProfile` of any value (the contact rosters and the
    /// names given to a contact's devices read profiles by the same rule).
    Sanitize { raw: Jv },
    /// TS `suggestDeviceName` over the kind's label and the names taken.
    Suggest { base: String, taken: Vec<String> },
    /// TS `ownAccountDeviceCount`: without `cluster` whether the registry is
    /// worth asking (`null`: no own list yet, no reason), with the registry's
    /// answer the count or `null` (5461).
    Count { cluster: Option<Jv> },
    /// TS `forgetAccountDevice`'s first look: never nothing, never this device (5461).
    Forgettable { device_id: String, self_id: String },
    /// TS `detectDeviceKind` over the shell's platform, the user agent and
    /// `Number(maxTouchPoints ?? 0)` (5461).
    Kind { platform: String, ua: String, touch: Option<f64> },
    /// TS `resolveDeviceLabels` over the devices (JSON text) and the locale's
    /// „Device N" for every place; `[[deviceId, label], …]` as JSON text (5461).
    Labels { devices: Jv, numbered: Vec<String> },
    /// TS `hasDeviceProfile` of any value (JSON text) (5461).
    HasProfile { profile: Jv },
}

/// A member that carries `JSON.stringify(value)`.
pub(super) fn text(m: &mut Members, k: &str) -> Result<Jv, String> {
    Jv::parse(&m.string(k)?).ok_or_else(|| format!("roster: `{k}` is no JSON text"))
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("roster: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "roster action")?;
        let out = match op.as_str() {
            "shareAt" => Action::ShareAt,
            "ensure" => Action::Ensure(SelfParts {
                device_id: m.string("deviceId")?,
                public_jwk: text(&mut m, "publicKeyJwk")?,
                is_main: m.bool("isMain")?,
                account_key_cert: opt_text(&mut m, "accountKeyCert")?,
                seal_cert: opt_text(&mut m, "sealCert")?,
                signal_bundle: opt_text(&mut m, "signalBundle")?,
            }),
            "merge" => Action::Merge { device: text(&mut m, "device")?, self_id: m.string("selfId")? },
            "refresh" => Action::Refresh { self_id: m.string("selfId")?, facts: text(&mut m, "facts")?, label: m.string("label")? },
            "rename" => Action::Rename { device_id: m.string("deviceId")?, name: m.string("name")?, self_id: m.string("selfId")? },
            "peerName" => Action::PeerName {
                device_id: m.string("deviceId")?,
                name: m.string("name")?,
                profile_at: m.string("profileAt")?,
                self_id: m.string("selfId")?,
            },
            "forget" => Action::Forget { device_id: m.string("deviceId")? },
            "prune" => Action::Prune { cluster: text(&mut m, "cluster")?, self_id: m.string("selfId")? },
            other => return Err(format!("roster action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "roster question")?;
        let out = match q.as_str() {
            "list" => Query::List,
            "ids" => Query::Ids,
            "bare" => Query::Bare { self_id: m.string("selfId")? },
            "ownProfile" => Query::OwnProfile,
            "admit" => Query::Admit { device: text(&mut m, "device")?, forgotten: m.bool("forgotten")?, self_id: m.string("selfId")? },
            "sanitize" => Query::Sanitize { raw: text(&mut m, "raw")? },
            "suggest" => Query::Suggest { base: m.string("base")?, taken: m.strings("taken")? },
            "count" => Query::Count { cluster: opt_text(&mut m, "cluster")? },
            "forgettable" => Query::Forgettable { device_id: m.string("deviceId")?, self_id: m.string("selfId")? },
            "kind" => Query::Kind { platform: m.string("platform")?, ua: m.string("ua")?, touch: m.opt_number("touch")? },
            "labels" => Query::Labels { devices: text(&mut m, "devices")?, numbered: m.strings("numbered")? },
            "hasProfile" => Query::HasProfile { profile: text(&mut m, "profile")? },
            other => return Err(format!("roster question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the store ───────────────────────────────────────────────────────────────

pub(super) struct Io<'a> {
    pub(super) cx: &'a Context,
    pub(super) now: i64,
    pub(super) wrote: bool,
}

impl<'a> Io<'a> {
    pub(super) fn new(cx: &'a Context) -> Io<'a> {
        Io { cx, now: cx.clock.now(), wrote: false }
    }
    /// `readLocal(key)`: a refused write on the shelf counts.
    pub(super) fn get(&self, key: &LocalKey) -> Option<String> {
        self.cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
    }
    /// `localStorage.getItem(key)`: only what the store took (1409z).
    fn committed(&self, key: &LocalKey) -> Option<String> {
        self.cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
    }
    /// `writeLocal(key, value)`: `false` when the store refused.
    pub(super) fn put(&mut self, key: &LocalKey, value: &str) -> bool {
        self.wrote = true;
        self.cx.store.put(key, value.as_bytes()).is_ok()
    }
}

// ── values as JavaScript reads them ─────────────────────────────────────────

/// `v.k` of a value JavaScript holds: an object's member; nothing on anything
/// else (`null.k` is checked where the web would throw).
pub(super) fn member<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    v.and_then(|v| v.get(k))
}

pub(super) fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `a === b` where either side may be `undefined`.
fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    }
}

/// `v ?? ""`.
pub(super) fn or_empty(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::s(""),
        Some(x) => x.clone(),
    }
}

/// `v ?? w` over `undefined` and `null`.
fn nullish_or(v: Option<&Jv>, w: Option<&Jv>) -> Option<Jv> {
    match v {
        None | Some(Jv::Null) => w.cloned(),
        Some(x) => Some(x.clone()),
    }
}

/// TS `stampOf`: `Date.parse(iso ?? "")`, broken or missing = 0.
pub(super) fn stamp(v: Option<&Jv>) -> i64 {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)).unwrap_or(0),
        _ => 0,
    }
}

/// The property key JavaScript makes of a value (`map[v]`).
pub(super) fn key_of(v: &Jv) -> String {
    match v {
        Jv::Str(s) => lossy(s),
        other => other.text(),
    }
}

fn lower(s: &[u16]) -> Vec<u16> {
    u16s(&String::from_utf16_lossy(s).to_lowercase())
}

// ── the profile's record rules (device-profile.ts) ──────────────────────────

/// TS `cleanText`: control characters become spaces, white space runs one
/// space, trimmed, cut to `max` UTF-16 units (it may cut a pair, as `slice` did).
pub(super) fn clean_text(raw: Option<&Jv>, max: usize) -> Vec<u16> {
    let Some(Jv::Str(s)) = raw else { return Vec::new() };
    let mut out: Vec<u16> = Vec::with_capacity(s.len());
    for &u in s {
        let u = if u < 0x20 || u == 0x7f { b' ' as u16 } else { u };
        if js_space(u) {
            if out.last() != Some(&(b' ' as u16)) {
                out.push(b' ' as u16);
            }
        } else {
            out.push(u);
        }
    }
    let mut t = trim(&out).to_vec();
    t.truncate(max);
    t
}

/// TS `sanitizeDeviceProfile`: only the known members in their known shapes,
/// and none at all without a readable, not-too-far-ahead `profileAt` (a
/// profile without its stamp could never be ordered against another).
pub(super) fn sanitize(raw: Option<&Jv>, now: i64) -> JsObject<Jv> {
    let src = raw.filter(|v| matches!(v, Jv::Obj(_)));
    let mut out = JsObject::new();
    let name = clean_text(member(src, "name"), MAX_NAME_LEN);
    if !name.is_empty() {
        out.set("name", Jv::Str(name));
    }
    if let Some(k @ Jv::Str(_)) = member(src, "kind") {
        if KINDS.iter().any(|x| k.is_str(x)) {
            out.set("kind", k.clone());
        }
    }
    if let Some(s) = member(src, "shell").filter(|s| s.is_str("app") || s.is_str("browser")) {
        out.set("shell", s.clone());
    }
    let version = clean_text(member(src, "appVersion"), MAX_VERSION_LEN);
    if !version.is_empty() {
        out.set("appVersion", Jv::Str(version));
    }
    if let Some(p @ Jv::Str(s)) = member(src, "profileAt") {
        if parse_iso(&lossy(s)).is_some_and(|t| t <= now + FUTURE_SLACK_MS) {
            out.set("profileAt", p.clone());
        }
    }
    if !out.contains("profileAt") {
        return JsObject::new();
    }
    out
}

/// TS `sameDeviceProfile`: name, kind, shell and version (the stamp is no content).
fn same_profile(a: Option<&Jv>, b: &Jv) -> bool {
    if !truthy(a) {
        return false;
    }
    ["name", "kind", "shell", "appVersion"].iter().all(|k| or_empty(member(a, k)).strict_eq(&or_empty(b.get(k))))
}

/// TS `suggestDeviceName`: the kind's label, numbered past the names taken
/// (case- and space-blind), up to 99; past that the bare label.
fn suggest_name(base: &str, taken: &[Vec<u16>]) -> Vec<u16> {
    let used: Vec<Vec<u16>> = taken.iter().map(|t| lower(trim(t))).filter(|t| !t.is_empty()).collect();
    let free = |c: &str| !used.contains(&lower(&u16s(c)));
    if free(base) {
        return u16s(base);
    }
    (2..100).map(|n| format!("{base} {n}")).find(|c| free(c)).map_or_else(|| u16s(base), |c| u16s(&c))
}

// ── the list as JavaScript holds it ─────────────────────────────────────────

/// The parsed list: an object, or an array (read as a map, its named members
/// stay beside the elements and are lost when written).
pub(super) enum Map {
    Obj(JsObject<Jv>),
    Arr(Vec<Jv>, JsObject<Jv>),
}

impl Map {
    pub(super) fn get(&self, k: &str) -> Option<&Jv> {
        match self {
            Map::Obj(o) => o.get(k),
            Map::Arr(_, named) => named.get(k),
        }
    }
    pub(super) fn set(&mut self, k: &str, v: Jv) {
        match self {
            Map::Obj(o) => o.set(k, v),
            Map::Arr(_, named) => named.set(k, v),
        }
    }
    pub(super) fn contains(&self, k: &str) -> bool {
        self.get(k).is_some()
    }
    pub(super) fn remove(&mut self, k: &str) -> bool {
        match self {
            Map::Obj(o) => o.remove(k).is_some(),
            Map::Arr(_, named) => named.remove(k).is_some(),
        }
    }
    /// `Object.values(map)`.
    pub(super) fn values(&self) -> Vec<Jv> {
        match self {
            Map::Obj(o) => o.iter().map(|(_, v)| v.clone()).collect(),
            Map::Arr(a, named) => a.iter().cloned().chain(named.iter().map(|(_, v)| v.clone())).collect(),
        }
    }
    /// `Object.entries(map)`: an array's indices first, then its named members.
    pub(super) fn entries(&self) -> Vec<(String, Jv)> {
        match self {
            Map::Obj(o) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
            Map::Arr(a, named) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).chain(named.iter().map(|(k, v)| (k.to_string(), v.clone()))).collect(),
        }
    }
    /// `JSON.parse(text ?? "{}")` taken when it is an object or an array, else empty.
    pub(super) fn parse(text: Option<String>) -> Map {
        match Jv::parse(&text.unwrap_or_else(|| "{}".into())) {
            Some(Jv::Obj(o)) => Map::Obj(o),
            Some(Jv::Arr(a)) => Map::Arr(a, JsObject::new()),
            _ => Map::Obj(JsObject::new()),
        }
    }
    pub(super) fn text(&self) -> String {
        match self {
            Map::Obj(o) => Jv::Obj(o.clone()).text(),
            Map::Arr(a, _) => Jv::Arr(a.clone()).text(),
        }
    }
}

/// TS `loadRoster`: past the shelf (1409z); anything but an object or an array is empty.
fn load(io: &Io) -> Map {
    Map::parse(io.committed(&keys::AREGOLAND_ACCOUNT_DEVICES))
}

/// The list a save builds on, with a refused write waiting on the shelf
/// (6916): built on the stored one alone, the next save dropped the shelved
/// device, and removing it missed it — it came back as one of mine once there
/// was room.
fn load_to_save(io: &Io) -> Map {
    Map::parse(io.get(&keys::AREGOLAND_ACCOUNT_DEVICES))
}

/// A list the store refused earlier is laid down now if there is room: the
/// shelf would do it without raising the share stamp, and the receivers would
/// never take the changed list. `true` = it lies there now.
fn settle(io: &mut Io) -> Result<bool, CoreError> {
    let Some(waiting) = io.get(&keys::AREGOLAND_ACCOUNT_DEVICES) else { return Ok(false) };
    if io.committed(&keys::AREGOLAND_ACCOUNT_DEVICES).as_deref() == Some(waiting.as_str()) || !io.put(&keys::AREGOLAND_ACCOUNT_DEVICES, &waiting) {
        return Ok(false);
    }
    notify(io)?;
    Ok(true)
}

fn save(io: &mut Io, map: &Map) -> bool {
    io.put(&keys::AREGOLAND_ACCOUNT_DEVICES, &map.text())
}

/// TS `bumpShareUpdatedAt` (1531s): the stamp is a version number and rises
/// strictly — two changes in one millisecond would otherwise share a stamp,
/// and the receivers' last-writer-wins would refuse the shrunk list (a removed
/// device stayed a recipient of a child's reports). A stamp that does not
/// read as a time throws, as `toISOString` of an invalid date did.
fn notify(io: &mut Io) -> Result<(), CoreError> {
    let now = u16s(&iso(io.now));
    let standing = u16s(&io.get(&keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_AT).unwrap_or_default());
    let next = if now > standing {
        lossy(&now)
    } else {
        let t = parse_iso(&lossy(&standing)).ok_or_else(|| CoreError::Format("RangeError: Invalid time value".into()))?;
        iso(t + 1)
    };
    io.put(&keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_AT, &next);
    Ok(())
}

/// TS `getOwnDeviceProfile`.
fn own_profile(io: &Io) -> JsObject<Jv> {
    match Jv::parse(&io.get(&keys::AREGOLAND_OWN_DEVICE_PROFILE).unwrap_or_else(|| "{}".into())) {
        Some(v) => sanitize(Some(&v), io.now),
        None => JsObject::new(),
    }
}

fn save_own_profile(io: &mut Io, p: JsObject<Jv>) -> bool {
    io.put(&keys::AREGOLAND_OWN_DEVICE_PROFILE, &Jv::Obj(p).text())
}

/// `{ ...a, name, profileAt }`.
fn with_name(a: &Jv, name: Jv, at: Jv) -> JsObject<Jv> {
    let mut o = a.spread();
    o.set("name", name);
    o.set("profileAt", at);
    o
}

// ── the rules ───────────────────────────────────────────────────────────────

/// TS `sameDeviceContent`: what is shared changed? (`updatedAt` and
/// `profileAt` are only the stamps; the profile counts — a new version or a
/// new name must be shared again.)
fn same_content(a: Option<&Jv>, b: &Jv) -> bool {
    if !truthy(a) {
        return false;
    }
    let sub = |v: Option<&Jv>, k: &str| member(v.filter(|x| !matches!(x, Jv::Null)), k).cloned();
    same(member(a, "deviceId"), b.get("deviceId"))
        && same(member(a, "isMain"), b.get("isMain"))
        && member(a, "publicKeyJwk").map(Jv::text) == b.get("publicKeyJwk").map(Jv::text)
        && or_empty(member(a, "accountKeyCert")).strict_eq(&or_empty(b.get("accountKeyCert")))
        && or_empty(sub(member(a, "sealCert"), "sig").as_ref()).strict_eq(&or_empty(sub(b.get("sealCert"), "sig").as_ref()))
        && or_empty(sub(member(a, "signalBundle"), "accountSig").as_ref()).strict_eq(&or_empty(sub(b.get("signalBundle"), "accountSig").as_ref()))
        && same_profile(a, b)
}

/// TS `ensureSelf`: this device's entry in the list, re-stamped only when its
/// content changed (no new version, signature and share at every start).
fn ensure(io: &mut Io, p: SelfParts) -> Result<(Value, bool), CoreError> {
    let settled = settle(io)?;
    let mut map = load_to_save(io);
    let mut base = JsObject::new();
    base.set("deviceId", Jv::s(&p.device_id));
    base.set("publicKeyJwk", p.public_jwk);
    base.set("isMain", Jv::Bool(p.is_main));
    base.set("updatedAt", Jv::s(&iso(io.now)));
    if let Some(c) = p.account_key_cert {
        base.set("accountKeyCert", c);
    }
    if let Some(c) = p.seal_cert {
        base.set("sealCert", c);
    }
    if let Some(b) = p.signal_bundle {
        base.set("signalBundle", b);
    }
    for (k, v) in own_profile(io).iter() {
        base.set(k, v.clone());
    }
    let existing = map.get(&p.device_id).filter(|e| e.truthy());
    // 7180: the stamp only rises. After the clock went back (or after a
    // sibling's faster clock was answered in `merge`), a stamp of „now" would
    // lie below the one the siblings hold, and they would refuse the change.
    let held = stamp(member(existing, "updatedAt"));
    if held >= io.now && held <= io.now + FUTURE_SLACK_MS {
        base.set("updatedAt", Jv::s(&iso(held + 1)));
    }
    let base = Jv::Obj(base);
    if let Some(existing) = existing.filter(|e| same_content(Some(e), &base)) {
        return Ok((json!(existing.text()), settled));
    }
    map.set(&p.device_id, base.clone());
    // 2943: only a stored list raises the share stamp.
    let saved = save(io, &map);
    if saved {
        notify(io)?;
    }
    Ok((json!(base.text()), saved || settled))
}

/// 7180: an entry that carries nothing only its device can make — no account
/// key certificate, seal certificate or Signal bundle. That is the note the
/// pairing device writes about the new one (`recordPairedAccountDevice`),
/// stamped with ITS clock.
fn bare(v: Option<&Jv>) -> bool {
    !["accountKeyCert", "sealCert", "signalBundle"].iter().any(|k| truthy(member(v, k)))
}

/// Is `device`'s core newer than the one held? What the device says about
/// itself beats a bare note whatever the stamps, and a bare note never beats
/// it (7180): the two stamps come from two clocks. With the pairing device's
/// clock ahead, the new device's own entry was refused for good, no house
/// listed it, and no house ever reached it.
fn core_is_newer(existing: Option<&Jv>, device: &Jv) -> bool {
    if !truthy(existing) {
        return true;
    }
    match (bare(existing), bare(Some(device))) {
        (true, false) => true,
        (false, true) => false,
        _ => stamp(device.get("updatedAt")) > stamp(member(existing, "updatedAt")),
    }
}

/// TS `entryIsNewer`: a newer core or a newer profile.
fn entry_is_newer(existing: Option<&Jv>, device: &Jv, now: i64) -> bool {
    if core_is_newer(existing, device) {
        return true;
    }
    let incoming = sanitize(Some(device), now);
    incoming.get("profileAt").is_some_and(|at| stamp(Some(at)) > stamp(member(existing, "profileAt")))
}

/// A sibling's bare note about this device, not older than the own full entry:
/// it does not hold what this device said about itself, and an app before 7180
/// would refuse it at that stamp.
fn note_about_me(existing: Option<&Jv>, device: &Jv) -> bool {
    truthy(existing) && !bare(existing) && bare(Some(device)) && stamp(device.get("updatedAt")) >= stamp(member(existing, "updatedAt"))
}

/// `mergeDevice`'s first look: the members it needs, not forgotten this run,
/// no core stamp far ahead (2943: it would freeze the entry), and something
/// newer than what the list holds.
fn admit(io: &Io, device: &Jv, forgotten: bool, self_id: &str) -> bool {
    if !device.truthy() || !["deviceId", "publicKeyJwk", "updatedAt"].iter().all(|k| truthy(device.get(k))) || forgotten {
        return false;
    }
    if stamp(device.get("updatedAt")) > io.now + FUTURE_SLACK_MS {
        return false;
    }
    let map = load(io);
    let id = key_of(device.get("deviceId").expect("checked"));
    let existing = map.get(&id);
    // 7180: a sibling holds only a bare note about THIS device — `merge` answers it.
    (id == self_id && note_about_me(existing, device)) || entry_is_newer(existing, device, io.now)
}

/// TS `mergeDevice`, after the key's self-certification and the learning:
/// two lanes, each with its own stamp (941) — the core (key, main mark,
/// `updatedAt`) and the profile (`profileAt`). A sender with a stale core who
/// only renames does not reset the core; a sender without a profile (an old
/// device) does not wipe one. The certificates and the bundle follow the core,
/// and an incoming state without them keeps the ones there (1221k, 2952,
/// 3305: lasting statements nobody can make for another device).
fn merge(io: &mut Io, device: &Jv, self_id: &str) -> Result<bool, CoreError> {
    let Some(id) = device.get("deviceId").map(key_of) else { return Ok(false) };
    let settled = settle(io)?;
    let mut map = load_to_save(io);
    let existing = map.get(&id).filter(|e| e.truthy()).cloned();
    let ex = existing.as_ref();
    if id == self_id && note_about_me(ex, device) {
        // 7180: the own entry, stamped past the note — the web announces it.
        let mut own = existing.as_ref().map(Jv::spread).unwrap_or_default();
        own.set("updatedAt", Jv::s(&iso(stamp(device.get("updatedAt")) + 1)));
        map.set(&id, Jv::Obj(own));
        if !save(io, &map) {
            return Ok(settled);
        }
        notify(io)?;
        return Ok(true);
    }
    let core_newer = core_is_newer(ex, device);
    let incoming = sanitize(Some(device), io.now);
    let profile_newer = incoming.get("profileAt").is_some_and(|at| stamp(Some(at)) > stamp(member(ex, "profileAt")));
    if !core_newer && !profile_newer {
        return Ok(settled);
    }
    let pick = |k: &str| -> Option<Jv> {
        let ours = member(ex, k);
        let mine = if core_newer { device.get(k) } else { ours };
        nullish_or(mine, ours)
    };
    let (cert, seal, bundle) = (pick("accountKeyCert"), pick("sealCert"), pick("signalBundle"));
    let mut entry = JsObject::new();
    entry.set("deviceId", device.get("deviceId").cloned().expect("read above"));
    let core = |k: &str| if core_newer { device.get(k).cloned() } else { member(ex, k).cloned() };
    if let Some(v) = core("publicKeyJwk") {
        entry.set("publicKeyJwk", v);
    }
    let main = if core_newer { Some(Jv::Bool(device.get("isMain").is_some_and(|v| *v == Jv::Bool(true)))) } else { member(ex, "isMain").cloned() };
    if let Some(v) = main {
        entry.set("isMain", v);
    }
    if let Some(v) = core("updatedAt") {
        entry.set("updatedAt", v);
    }
    for (k, v) in [("accountKeyCert", cert), ("sealCert", seal), ("signalBundle", bundle)] {
        if let Some(v) = v.filter(Jv::truthy) {
            entry.set(k, v);
        }
    }
    // `stripEmpty`: empty profile members are not written at all.
    for k in ["name", "kind", "shell", "appVersion", "profileAt"] {
        let v = if profile_newer { incoming.get(k) } else { member(ex, k) };
        if let Some(v) = v.filter(|v| v.truthy()) {
            entry.set(k, v.clone());
        }
    }
    map.set(&id, Jv::Obj(entry));
    if !save(io, &map) {
        return Ok(settled);
    }
    // This device renamed by a sibling: the own profile and name follow, or
    // `ensureSelf` would write the old name straight back (ping-pong).
    if profile_newer && id == self_id {
        let name = incoming.get("name").cloned();
        save_own_profile(io, incoming);
        if let Some(Jv::Str(n)) = name {
            store_device_name(io.cx, &lossy(&n));
            io.wrote = true;
        }
    }
    notify(io)?;
    Ok(true)
}

/// TS `refreshOwnDeviceProfile` (941): this device's facts and — while it has
/// none — a numbered suggested name; stamped only on a real change (a new
/// version), so a start does not make a new list version every time.
fn refresh(io: &mut Io, self_id: &str, facts: &Jv, label: &str) -> Result<bool, CoreError> {
    let stored = own_profile(io);
    let typed = trim(stored.get("name").and_then(Jv::as_str).unwrap_or(&[])).to_vec();
    let name = if typed.is_empty() {
        let mut taken = Vec::new();
        for d in load_to_save(io).values() {
            if d == Jv::Null {
                return Err(type_error("Cannot read properties of null (reading 'deviceId')"));
            }
            if !d.get("deviceId").is_some_and(|x| x.is_str(self_id)) {
                if let Some(Jv::Str(n)) = d.get("name") {
                    taken.push(n.clone());
                }
            }
        }
        suggest_name(label, &taken)
    } else {
        typed
    };
    let mut next = facts.spread();
    next.set("name", Jv::Str(name.clone()));
    if same_profile(Some(&Jv::Obj(stored)), &Jv::Obj(next.clone())) {
        return Ok(false);
    }
    // Stored first, announced after (1409f): a profile that lies nowhere is
    // detected again at the next start.
    next.set("profileAt", Jv::s(&iso(io.now)));
    if !save_own_profile(io, next) {
        return Ok(false);
    }
    store_device_name(io.cx, &lossy(&name));
    Ok(true)
}

/// The own profile follows a new name of this device.
fn mirror_own(io: &mut Io, name: &Jv, at: &Jv) {
    let own = with_name(&Jv::Obj(own_profile(io)), name.clone(), at.clone());
    save_own_profile(io, own);
    if let Jv::Str(n) = name {
        store_device_name(io.cx, &lossy(n));
    }
}

/// TS `renameAccountDevice` (941, step C): only the profile lane rises, never
/// the core — this device's view of key and main mark may be older than the
/// renamed device's own.
fn rename(io: &mut Io, device_id: &str, name: &str, self_id: &str) -> Result<Option<Jv>, CoreError> {
    if device_id.is_empty() {
        return Ok(None);
    }
    let at = Jv::s(&iso(io.now));
    let clean = clean_text(Some(&Jv::s(name)), MAX_NAME_LEN);
    if clean.is_empty() {
        return Ok(None);
    }
    let clean = Jv::Str(clean);
    let mut map = load_to_save(io);
    let Some(existing) = map.get(device_id).filter(|e| e.truthy()).cloned() else { return Ok(None) };
    if existing.get("name").is_some_and(|n| n.strict_eq(&clean)) {
        return Ok(None);
    }
    let entry = Jv::Obj(with_name(&existing, clean.clone(), at.clone()));
    map.set(device_id, entry.clone());
    if !save(io, &map) {
        return Ok(None);
    }
    if device_id == self_id {
        mirror_own(io, &clean, &at);
    }
    notify(io)?;
    Ok(Some(entry))
}

/// TS `applyPeerDeviceName` (941): a name an entitled other gave one of my
/// devices (who may is the caller's rule — the guardian line); the newer stamp
/// wins, the core stays untouched.
fn peer_name(io: &mut Io, device_id: &str, name: &str, profile_at: &str, self_id: &str) -> Result<Option<Jv>, CoreError> {
    let mut src = JsObject::new();
    src.set("name", Jv::s(name));
    src.set("profileAt", Jv::s(profile_at));
    let clean = sanitize(Some(&Jv::Obj(src)), io.now);
    let (Some(n), Some(at)) = (clean.get("name").cloned(), clean.get("profileAt").cloned()) else { return Ok(None) };
    let mut map = load_to_save(io);
    let Some(existing) = map.get(device_id).filter(|e| e.truthy()).cloned() else { return Ok(None) };
    if stamp(Some(&at)) <= stamp(existing.get("profileAt")) || existing.get("name").is_some_and(|x| x.strict_eq(&n)) {
        return Ok(None);
    }
    let entry = Jv::Obj(with_name(&existing, n.clone(), at.clone()));
    map.set(device_id, entry.clone());
    if !save(io, &map) {
        return Ok(None);
    }
    if device_id == self_id {
        mirror_own(io, &n, &at);
    }
    notify(io)?;
    Ok(Some(entry))
}

/// TS `forgetAccountDevice`'s list half (1531s): out at once, with a raised
/// share stamp — the shrunk list must win at the receivers.
fn forget(io: &mut Io, device_id: &str) -> Result<bool, CoreError> {
    let mut map = load_to_save(io);
    if !map.contains(device_id) {
        return Ok(false);
    }
    map.remove(device_id);
    if !save(io, &map) {
        return Ok(false);
    }
    notify(io)?;
    Ok(true)
}

/// TS `pruneUnlinked`'s list half: entries the registry no longer names under
/// the anchor go (the web asks only an answer that lists this device itself,
/// 1131a, and adds this device to the allowed ids).
fn prune(io: &mut Io, cluster: &Jv, self_id: &str) -> Result<bool, CoreError> {
    // 1131a: only an answer that lists THIS device is a measure — `unanswered`
    // (the server out of reach: nothing is thrown away, S10) and `missing`
    // (the answer is not about this device) may not strike its siblings.
    let Some(devices) = listed(cluster) else { return Ok(false) };
    let mut allowed: Vec<String> = devices.iter().filter_map(|d| d.get("deviceId").and_then(Jv::as_str).map(lossy)).collect();
    if !self_id.is_empty() {
        allowed.push(self_id.to_string()); // never throw this device itself away
    }
    let mut map = load_to_save(io);
    let keep = |k: &str| allowed.iter().any(|a| a == k);
    let mut changed = false;
    match &mut map {
        Map::Obj(o) => {
            let before = o.len();
            o.retain(|k, _| keep(k));
            changed = o.len() != before;
        }
        Map::Arr(a, named) => {
            // `delete arr[i]` leaves a hole, written as `null`.
            for (i, v) in a.iter_mut().enumerate() {
                if !keep(&i.to_string()) {
                    *v = Jv::Null;
                    changed = true;
                }
            }
            let before = named.len();
            named.retain(|k, _| keep(k));
            changed |= named.len() != before;
        }
    }
    if changed && save(io, &map) {
        notify(io)?;
        return Ok(true);
    }
    Ok(false)
}

/// The devices of a registry answer that lists this device (`self === "listed"`).
fn listed(cluster: &Jv) -> Option<Vec<Jv>> {
    if !cluster.get("self").is_some_and(|s| s.is_str("listed")) {
        return None;
    }
    match cluster.get("devices") {
        Some(Jv::Arr(a)) => Some(a.clone()),
        _ => Some(Vec::new()),
    }
}

/// The own ids of the list (truthy `deviceId`s, as the list holds them).
fn own_ids(io: &Io) -> Vec<Jv> {
    load(io).values().iter().filter_map(|d| d.get("deviceId").filter(|v| v.truthy()).cloned()).collect()
}

/// TS `ownAccountDeviceCount` (1989f): the UNION of the own list and the
/// registry's answer about the own cluster — what a contact will count out of
/// the shared list. Storage devices (Nest) are left out: no fan-out reaches
/// them, nobody could ever wait for one. An answer that is not about this
/// device is no number (`null`, 1131a, S10).
fn count(io: &Io, cluster: Option<&Jv>) -> Value {
    let mine = own_ids(io);
    if mine.is_empty() {
        return Value::Null; // the own list does not stand yet — no reason
    }
    let Some(cluster) = cluster else { return json!(true) };
    let Some(devices) = listed(cluster) else { return Value::Null };
    let mut all: Vec<Jv> = Vec::new();
    let mut add = |v: &Jv| {
        // A `Set`: equal texts and numbers once, every object on its own.
        if !all.iter().any(|a| a.strict_eq(v)) {
            all.push(v.clone());
        }
    };
    for id in &mine {
        add(id);
    }
    for d in &devices {
        if truthy(d.get("isStorageDevice")) {
            continue;
        }
        if let Some(id) = d.get("deviceId").filter(|v| v.truthy()) {
            add(id);
        }
    }
    json!(all.len())
}

/// ASCII letters folded as a non-unicode `/…/i` folds them; no other unit
/// ever meets an ASCII one there.
fn has_ci(hay: &[u16], needle: &str) -> bool {
    let n: Vec<u16> = needle.bytes().map(|b| u16::from(b.to_ascii_lowercase())).collect();
    let fold = |u: u16| if (0x41..=0x5a).contains(&u) { u + 32 } else { u };
    !n.is_empty() && hay.len() >= n.len() && hay.windows(n.len()).any(|w| w.iter().zip(&n).all(|(a, b)| fold(*a) == *b))
}

/// TS `detectDeviceKind`: the shell names its platform itself and is always
/// right; else the user agent — Android BEFORE Linux (its agent says „Linux"
/// too), iPadOS 13+ calls itself „Macintosh" and its touch points give it away.
fn kind(platform: &str, ua: &str, touch: Option<f64>) -> &'static str {
    match platform {
        "android" => return "android",
        "ios" => return "ios",
        _ => {}
    }
    let ua = u16s(ua);
    if ua.is_empty() {
        return "unknown";
    }
    let any = |words: &[&str]| words.iter().any(|w| has_ci(&ua, w));
    if any(&["Android"]) {
        "android"
    } else if any(&["iPhone", "iPad", "iPod"]) || (any(&["Macintosh"]) && touch.is_some_and(|t| t > 1.0)) {
        "ios"
    } else if any(&["Windows"]) {
        "windows"
    } else if any(&["Macintosh", "Mac OS X"]) {
        "macos"
    } else if any(&["Linux", "X11", "CrOS"]) {
        "linux"
    } else {
        "unknown"
    }
}

/// `a < b` of two device ids as JavaScript compares two strings (code units).
fn id_of(d: &Jv) -> Result<Vec<u16>, CoreError> {
    match d.get("deviceId") {
        Some(Jv::Str(s)) => Ok(s.clone()),
        _ => Err(type_error("resolveDeviceLabels: a device id is no text")),
    }
}

/// TS `resolveDeviceLabels`: labels for a device list, unique and never the
/// raw device id (card 4: „zeigt AL-ID, nie die Geräte-ID"). (1) a device with
/// a name → its name; (2) without one → „Device N", N its fixed place in the
/// list sorted by id (the same on every device, stable over time); (3) a name
/// twice (two devices gave themselves the same suggestion at once) → the
/// later ones „ (2)", „ (3)", compared without case — the same text may never
/// stand twice in a list. The same id twice keeps its first place and takes
/// the later label (a `Map`).
fn labels(devices: &Jv, numbered: &[String]) -> Result<Vec<(Vec<u16>, Vec<u16>)>, CoreError> {
    let Jv::Arr(list) = devices else { return Err(type_error("devices is not iterable")) };
    let mut ordered: Vec<(Vec<u16>, &Jv)> = list.iter().map(|d| id_of(d).map(|id| (id, d))).collect::<Result<_, _>>()?;
    ordered.sort_by(|a, b| a.0.cmp(&b.0)); // stable, as `Array.prototype.sort`
    let mut out: Vec<(Vec<u16>, Vec<u16>)> = Vec::new();
    let mut used: Vec<(Vec<u16>, usize)> = Vec::new();
    for (index, (id, d)) in ordered.into_iter().enumerate() {
        let own = match member(Some(d), "profile").filter(|p| !matches!(p, Jv::Null)).and_then(|p| p.get("name")) {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Str(s)) => trim(s).to_vec(),
            Some(_) => return Err(type_error("(entry.profile?.name ?? \"\").trim is not a function")),
        };
        let base = if own.is_empty() {
            u16s(numbered.get(index).ok_or_else(|| type_error("resolveDeviceLabels: a numbered word is missing"))?)
        } else {
            own
        };
        let key = crate::jsv::text::to_lower(&base);
        let seen = match used.iter_mut().find(|(k, _)| *k == key) {
            Some((_, n)) => {
                *n += 1;
                *n - 1
            }
            None => {
                used.push((key, 1));
                0
            }
        };
        let label = if seen == 0 { base } else { [base, u16s(&format!(" ({})", seen + 1))].concat() };
        match out.iter_mut().find(|(k, _)| *k == id) {
            Some(slot) => slot.1 = label,
            None => out.push((id, label)),
        }
    }
    Ok(out)
}

/// TS `hasDeviceProfile`: a profile shows something — a name, a kind or a version.
fn has_profile(p: &Jv) -> bool {
    p.truthy() && ["name", "kind", "appVersion"].iter().any(|k| truthy(p.get(k)))
}

// ── the part ────────────────────────────────────────────────────────────────

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let mut io = Io { cx, now: cx.clock.now(), wrote: false };
    let out = match a {
        Action::ShareAt => {
            let ts = io.get(&keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_AT).filter(|t| !t.is_empty());
            json!(match ts {
                Some(t) => t,
                None => {
                    let t = iso(io.now);
                    io.put(&keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_AT, &t);
                    t
                }
            })
        }
        Action::Ensure(p) => {
            let (entry, changed) = ensure(&mut io, p)?;
            json!({ "entry": entry, "changed": changed })
        }
        Action::Merge { device, self_id } => json!(merge(&mut io, &device, &self_id)?),
        Action::Refresh { self_id, facts, label } => json!(refresh(&mut io, &self_id, &facts, &label)?),
        Action::Rename { device_id, name, self_id } => json!(rename(&mut io, &device_id, &name, &self_id)?.map(|e| e.text())),
        Action::PeerName { device_id, name, profile_at, self_id } => {
            json!(peer_name(&mut io, &device_id, &name, &profile_at, &self_id)?.map(|e| e.text()))
        }
        Action::Forget { device_id } => json!(forget(&mut io, &device_id)?),
        Action::Prune { cluster, self_id } => json!(prune(&mut io, &cluster, &self_id)?),
    };
    Ok((out, io.wrote))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    let io = Io { cx, now: cx.clock.now(), wrote: false };
    Ok(match q {
        Query::List => json!(Jv::Arr(load(&io).values()).text()),
        Query::Bare { self_id } => {
            let notes = load(&io).values().into_iter().filter(|d| truthy(d.get("deviceId")) && !d.get("deviceId").is_some_and(|x| x.is_str(&self_id)) && bare(Some(d)));
            json!(Jv::Arr(notes.collect()).text())
        }
        Query::Ids => json!(Jv::Arr(own_ids(&io)).text()),
        Query::OwnProfile => json!(Jv::Obj(own_profile(&io)).text()),
        Query::Admit { device, forgotten, self_id } => json!(admit(&io, &device, forgotten, &self_id)),
        Query::Sanitize { raw } => json!(Jv::Obj(sanitize(Some(&raw), io.now)).text()),
        Query::Suggest { base, taken } => json!(lossy(&suggest_name(&base, &taken.iter().map(|t| u16s(t)).collect::<Vec<_>>()))),
        Query::Count { cluster } => count(&io, cluster.as_ref()),
        Query::Forgettable { device_id, self_id } => json!(!device_id.is_empty() && device_id != self_id),
        Query::Kind { platform, ua, touch } => json!(kind(&platform, &ua, touch)),
        Query::Labels { devices, numbered } => {
            let rows = labels(&devices, &numbered)?;
            json!(Jv::Arr(rows.into_iter().map(|(id, l)| Jv::Arr(vec![Jv::Str(id), Jv::Str(l)])).collect()).text())
        }
        Query::HasProfile { profile } => json!(has_profile(&profile)),
    })
}
