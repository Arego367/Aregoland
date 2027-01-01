//! The device roster as it is shared with contacts and received from them
//! (card 2 „Geräte", card 4 4.49; Multi-Device phase 2, 506, 691, 941, 1500,
//! 1606, 1949), moved into the core from `src/app/lib/device-roster-share.ts`,
//! `contact-device-rosters.ts`, `roster-attestation.ts` and
//! `peer-device-names.ts` (3642o, card 2 rest part 3b, 3906p):
//!
//! * the forms that are signed — the roster (devices and version stamp), the
//!   profiles, the names given to a peer's devices, the attestation (1500:
//!   who the listed devices are and whose list it is) and the attestable
//!   devices;
//! * the signature cache per version stamp (`aregoland_account_devices_share_sig`:
//!   a re-share does not sign again — a hardware key would ask for a touch);
//! * the names this device gave a contact's devices (`aregoland_peer_device_names`);
//! * the contacts' rosters (`aregoland_contact_device_rosters`): the gate on a
//!   received list (stamp not far ahead, at most 32 devices), last writer wins
//!   per contact, the stored attestation and its upgrade on the same version,
//!   the entries kept of a received list, a newer profile kept over an older
//!   one, the readers.
//!
//! **Start module** (card 0.134.5): the contacts' devices are read at the
//! start — by every fan-out to a contact's devices, the person index and the
//! call targets.
//!
//! What stays on the web: making and checking every signature (WebCrypto,
//! the account key and its chain), self-certifying a listed device's key and
//! learning its seal certificate, the session's set of devices an
//! attestation proved (the „proof" is recomputed at every start, 1606m — its
//! ids come in), the session's removal counter (a removal while a check runs
//! wins), whose roster may carry names (the guardian line), the contacts'
//! account-key pins, the page's events and the line.
//!
//! **JavaScript's rules kept.** All records cross as JSON text and keep
//! JavaScript's member order — the canonical forms are what is signed, byte for
//! byte. Lists are sorted by device id the way `<` and `>` compare (UTF-16
//! units for text); ids that are no text compare as equal (JavaScript would
//! coerce them — no device sends such ids). A member read on `null` throws
//! where the web threw. `Date.parse` reads the forms devices write.

use serde_json::{json, Value};

use crate::cards::account::roster::{clean_text, member, or_empty, sanitize, text, truthy, Map, FUTURE_SLACK_MS, MAX_NAME_LEN};
use crate::doors::{keys, LocalKey};
use crate::js::{iso, parse_iso, JsObject};
use crate::jsv::jv::{lossy, type_error, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// TS `MAX_ROSTER_DEVICES`: more devices than an account plausibly has is
/// refused whole (an over-long list costs every receiver a key check each).
const MAX_ROSTER_DEVICES: usize = 32;
/// TS `ROSTER_ATTEST_DOMAIN`: the attestation's own domain, so its signature
/// can never stand for another form.
const ROSTER_ATTEST_DOMAIN: &str = "aregoland-contact-device-roster:v1:";
/// How much of an account key's lineage a stored attestation keeps (1606m).
const MAX_LINEAGE: usize = 16;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `canonicalRoster(devices, updatedAt)`.
    CanonRoster { devices: Jv, updated_at: Jv },
    /// TS `canonicalProfiles(devices)`.
    CanonProfiles { devices: Jv },
    /// TS `canonicalPeerProfiles(rows)`.
    CanonPeer { rows: Jv },
    /// The own list as one recipient gets it (3977): the profiles only for the
    /// family line, the entries else without them.
    ForPeer { devices: Jv, family: bool },
    /// TS `attestableDevices(devices)`.
    Attestable { devices: Jv },
    /// TS `canonicalRosterAttestation(sender, devices, updatedAt)`.
    CanonAttestation { sender: Jv, devices: Jv, updated_at: Jv },
    /// The cached signature of a list version (`cachedRosterSignature`).
    CachedSig { updated_at: String },
    PeerName { device_id: String },
    PeerNames,
    /// TS `getContactDevices`.
    Devices { contact: String },
    /// TS `getAttestedContactDevices` with the session's proven ids.
    Attested { contact: String, ids: Vec<String> },
    /// TS `findContactByDevice` over the session's proven ids per contact.
    Find { device_id: String, proven: Jv },
    /// TS `getAllContactRosters` without the session's ids.
    All,
    /// TS `legacyRosterAnchors`.
    Legacy,
    /// `saveContactRoster`'s gate on a received list.
    Gate { contact: String, msg: Jv },
    /// Is the stored list as new or newer than this version?
    Stale { contact: String, updated_at: Jv },
    /// One entry of a received list as it is kept (after the web's key check).
    Kept { device: Jv, with_profiles: bool },
    /// The stored attestations to check again (`verifyStoredAttestations`).
    Stored,
    /// The stored attestation's signature of one contact.
    StoredSig { contact: String },
    /// `verifyStoredAttestations` after one stored attestation was checked
    /// again: the proven ids that the stored list knew, or `null` when the
    /// stored signature is no longer the one checked (5461).
    Recheck { contact: String, ids: Vec<String>, known: Jv, sig: Jv },
    /// `noteProven`'s announcement: the ids proven now and not before, the
    /// contact's own known id never among them (2952, 5461).
    Added { contact: String, before: Vec<String>, ids: Vec<String> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `writeSigCache`.
    WriteSig { updated_at: String, signature: String },
    /// TS `setPeerDeviceName`; the entry or `null`.
    SetPeerName { device_id: String, name: String },
    /// TS `dropPeerDeviceNameIfOlder`.
    DropPeerName { device_id: String, other: Option<String> },
    /// TS `forgetPeerDeviceNames`.
    ForgetPeerNames { ids: Vec<String> },
    /// `upgradeAttestation`: the ids to note as proven, or `null`.
    Upgrade { contact: String, msg: Jv, attested: Vec<String>, before: Vec<String> },
    /// `saveContactRoster`'s write: the ids to note as proven, or `null`.
    Save { contact: String, msg: Jv, kept: Vec<Jv>, attested: Vec<String> },
    /// TS `removeContactRoster`'s store half; `true` = it was there.
    Remove { contact: String },
    /// TS `dropContactProfiles` (3977): the profile members (name, kind,
    /// shell, app version, their stamp) leave the stored lists of these
    /// contacts; keys, main marks and attestations stay. `true` = one went.
    DropProfiles { contacts: Vec<String> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "rosters question")?;
        let out = match q.as_str() {
            "canonRoster" => Query::CanonRoster { devices: text(&mut m, "devices")?, updated_at: text(&mut m, "updatedAt")? },
            "canonProfiles" => Query::CanonProfiles { devices: text(&mut m, "devices")? },
            "canonPeer" => Query::CanonPeer { rows: text(&mut m, "rows")? },
            "forPeer" => Query::ForPeer { devices: text(&mut m, "devices")?, family: m.bool("family")? },
            "attestable" => Query::Attestable { devices: text(&mut m, "devices")? },
            "canonAttestation" => Query::CanonAttestation { sender: text(&mut m, "sender")?, devices: text(&mut m, "devices")?, updated_at: text(&mut m, "updatedAt")? },
            "cachedSig" => Query::CachedSig { updated_at: m.string("updatedAt")? },
            "peerName" => Query::PeerName { device_id: m.string("deviceId")? },
            "peerNames" => Query::PeerNames,
            "devices" => Query::Devices { contact: m.string("contact")? },
            "attested" => Query::Attested { contact: m.string("contact")?, ids: m.strings("ids")? },
            "find" => Query::Find { device_id: m.string("deviceId")?, proven: text(&mut m, "proven")? },
            "all" => Query::All,
            "legacy" => Query::Legacy,
            "gate" => Query::Gate { contact: m.string("contact")?, msg: text(&mut m, "msg")? },
            "stale" => Query::Stale { contact: m.string("contact")?, updated_at: text(&mut m, "updatedAt")? },
            "kept" => Query::Kept { device: text(&mut m, "device")?, with_profiles: m.bool("withProfiles")? },
            "stored" => Query::Stored,
            "storedSig" => Query::StoredSig { contact: m.string("contact")? },
            "recheck" => Query::Recheck { contact: m.string("contact")?, ids: m.strings("ids")?, known: text(&mut m, "known")?, sig: text(&mut m, "sig")? },
            "added" => Query::Added { contact: m.string("contact")?, before: m.strings("before")?, ids: m.strings("ids")? },
            other => return Err(format!("rosters question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "rosters action")?;
        let out = match op.as_str() {
            "writeSig" => Action::WriteSig { updated_at: m.string("updatedAt")?, signature: m.string("signature")? },
            "setPeerName" => Action::SetPeerName { device_id: m.string("deviceId")?, name: m.string("name")? },
            "dropPeerName" => Action::DropPeerName { device_id: m.string("deviceId")?, other: m.opt_string("other")? },
            "forgetPeerNames" => Action::ForgetPeerNames { ids: m.strings("ids")? },
            "upgrade" => Action::Upgrade { contact: m.string("contact")?, msg: text(&mut m, "msg")?, attested: m.strings("attested")?, before: m.strings("before")? },
            "save" => {
                let kept = m.strings("kept")?.iter().map(|t| Jv::parse(t).ok_or_else(|| "rosters: a kept entry is no JSON text".to_string())).collect::<Result<_, _>>()?;
                Action::Save { contact: m.string("contact")?, msg: text(&mut m, "msg")?, kept, attested: m.strings("attested")? }
            }
            "remove" => Action::Remove { contact: m.string("contact")? },
            "dropProfiles" => Action::DropProfiles { contacts: m.strings("contacts")? },
            other => return Err(format!("rosters action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the store ───────────────────────────────────────────────────────────────

struct Io<'a> {
    cx: &'a Context,
    now: i64,
    wrote: bool,
}

impl Io<'_> {
    /// `localStorage.getItem(key)`: the contacts' device lists count only as
    /// the store took them — whom a device belongs to is a permission.
    fn committed(&self, key: &LocalKey) -> Option<String> {
        self.cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
    }
    /// With a refused write waiting on the shelf (6916).
    fn get(&self, key: &LocalKey) -> Option<String> {
        self.cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
    }
    fn put(&mut self, key: &LocalKey, value: &str) -> bool {
        self.wrote = true;
        self.cx.store.put(key, value.as_bytes()).is_ok()
    }
    /// The names this device gave: no permission, so the shelf counts.
    fn names(&self) -> Map {
        Map::parse(self.get(&keys::AREGOLAND_PEER_DEVICE_NAMES))
    }
}

// ── values as JavaScript reads them ─────────────────────────────────────────

/// `v.k` where `null.k` throws.
fn prop<'a>(v: &'a Jv, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    v.prop(k)
}

/// `Date.parse(v)`: `None` for NaN.
fn parse_time(v: Option<&Jv>) -> Option<i64> {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)),
        _ => None,
    }
}

/// `a < b` for two device ids: UTF-16 order for text, numbers by value; other
/// pairs compare as equal (see the module notes).
fn id_order(a: Option<&Jv>, b: Option<&Jv>) -> std::cmp::Ordering {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x.cmp(y),
        (Some(Jv::Num(x)), Some(Jv::Num(y))) => x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal),
        _ => std::cmp::Ordering::Equal,
    }
}

fn set_some(o: &mut JsObject<Jv>, k: &str, v: Option<&Jv>) {
    if let Some(v) = v {
        o.set(k, v.clone());
    }
}

/// `Array.isArray(v) ? v : throw` for a list the web called `.filter`/`.map` on.
fn list<'a>(v: &'a Jv, what: &str) -> Result<&'a Vec<Jv>, CoreError> {
    match v {
        Jv::Arr(a) => Ok(a),
        _ => Err(type_error(&format!("{what} is not a function"))),
    }
}

fn arr_strs(ids: &[String]) -> Jv {
    Jv::Arr(ids.iter().map(|s| Jv::s(s)).collect())
}

// ── the signed forms ────────────────────────────────────────────────────────

/// TS `canonicalRoster`: sorted by id, only the members that decide (id, key,
/// main mark) and the version stamp — sender and receiver compute the same
/// string whatever the order and the per-device stamps.
pub(super) fn canon_roster(devices: &Jv, updated_at: &Jv) -> Result<String, CoreError> {
    let mut rows = Vec::new();
    for d in devices.iterate()? {
        let mut o = JsObject::new();
        set_some(&mut o, "deviceId", prop(&d, "deviceId")?);
        set_some(&mut o, "publicKeyJwk", d.get("publicKeyJwk"));
        o.set("isMain", Jv::Bool(d.get("isMain") == Some(&Jv::Bool(true))));
        rows.push(o);
    }
    rows.sort_by(|a, b| id_order(a.get("deviceId"), b.get("deviceId")));
    let mut out = JsObject::new();
    out.set("devices", Jv::Arr(rows.into_iter().map(Jv::Obj).collect()));
    out.set("updatedAt", updated_at.clone());
    Ok(Jv::Obj(out).text())
}

/// TS `canonicalProfiles`: the profiles with a stamp, sorted by id.
pub(super) fn canon_profiles(devices: &Jv) -> Result<String, CoreError> {
    let mut rows = Vec::new();
    for d in list(devices, "devices.filter")? {
        let at = prop(d, "profileAt")?;
        if !matches!(at, Some(Jv::Str(s)) if !s.is_empty()) {
            continue;
        }
        let mut o = JsObject::new();
        set_some(&mut o, "deviceId", d.get("deviceId"));
        for k in ["name", "kind", "shell", "appVersion"] {
            o.set(k, or_empty(d.get(k)));
        }
        set_some(&mut o, "profileAt", at);
        rows.push(o);
    }
    rows.sort_by(|a, b| id_order(a.get("deviceId"), b.get("deviceId")));
    let mut out = JsObject::new();
    out.set("profiles", Jv::Arr(rows.into_iter().map(Jv::Obj).collect()));
    Ok(Jv::Obj(out).text())
}

/// TS `canonicalPeerProfiles`.
fn canon_peer(rows: &Jv) -> Result<String, CoreError> {
    let mut out_rows = Vec::new();
    for r in rows.iterate()? {
        let mut o = JsObject::new();
        set_some(&mut o, "deviceId", prop(&r, "deviceId")?);
        set_some(&mut o, "name", r.get("name"));
        set_some(&mut o, "profileAt", r.get("profileAt"));
        out_rows.push(o);
    }
    out_rows.sort_by(|a, b| id_order(a.get("deviceId"), b.get("deviceId")));
    let mut out = JsObject::new();
    out.set("peerProfiles", Jv::Arr(out_rows.into_iter().map(Jv::Obj).collect()));
    Ok(Jv::Obj(out).text())
}

/// TS `attestableDevices`: only a device with id, key and account-key
/// certificate can be attested.
pub(super) fn attestable(devices: &Jv) -> Vec<Jv> {
    let Jv::Arr(a) = devices else { return Vec::new() };
    a.iter().filter(|d| ["deviceId", "publicKeyJwk", "accountKeyCert"].iter().all(|k| truthy(d.get(k)))).cloned().collect()
}

/// TS `canonicalRosterAttestation` (1500): the sender, each device's id, its
/// public key's point (never a private member), its certificate and main
/// mark, sorted by id, under the attestation's own domain.
pub(super) fn canon_attestation(sender: &Jv, devices: &Jv, updated_at: &Jv) -> Result<String, CoreError> {
    let mut rows = Vec::new();
    for d in list(devices, "devices.map")? {
        let mut o = JsObject::new();
        set_some(&mut o, "id", prop(d, "deviceId")?);
        let jwk = d.get("publicKeyJwk");
        let mut key = JsObject::new();
        for k in ["kty", "crv", "x", "y"] {
            set_some(&mut key, k, member(jwk, k));
        }
        o.set("key", Jv::s(&Jv::Obj(key).text()));
        set_some(&mut o, "cert", d.get("accountKeyCert"));
        o.set("main", Jv::Bool(d.get("isMain") == Some(&Jv::Bool(true))));
        rows.push(o);
    }
    rows.sort_by(|a, b| id_order(a.get("id"), b.get("id")));
    let mut out = JsObject::new();
    out.set("sender", sender.clone());
    out.set("devices", Jv::Arr(rows.into_iter().map(Jv::Obj).collect()));
    out.set("updatedAt", updated_at.clone());
    Ok(format!("{ROSTER_ATTEST_DOMAIN}{}", Jv::Obj(out).text()))
}

// ── the names this device gave a contact's devices ─────────────────────────

/// A name entry that reads: text name, text id, a stamp that parses.
fn readable_name(e: &Jv, need_id: bool) -> bool {
    matches!(e.get("name"), Some(Jv::Str(s)) if !s.is_empty())
        && (!need_id || matches!(e.get("deviceId"), Some(Jv::Str(s)) if !s.is_empty()))
        && parse_time(e.get("profileAt")).is_some()
}

/// TS `getPeerDeviceName`.
fn peer_name(io: &Io, device_id: &str) -> Option<Jv> {
    if device_id.is_empty() {
        return None;
    }
    io.names().get(device_id).filter(|e| e.truthy() && readable_name(e, false)).cloned()
}

// ── the contacts' rosters ───────────────────────────────────────────────────

/// The lists that count: a permission, so only what the store really holds.
fn rosters(io: &Io) -> Map {
    Map::parse(io.committed(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS))
}

/// The lists a save builds on, with a refused write waiting on the shelf
/// (6916): built on the stored ones alone, the next contact's list dropped the
/// shelved one, and a removed contact's list came back once there was room.
fn rosters_to_save(io: &Io) -> Map {
    Map::parse(io.get(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS))
}

/// The attestation a received list would store (1606m): only one that was
/// just proven, with the lineage cut to its last 16 links.
fn attestation_of(msg: &Jv, attested: &[String]) -> Option<Jv> {
    let (sig, key) = (msg.get("rosterAttestation").filter(|v| v.truthy())?, msg.get("accountKeyJwk").filter(|v| v.truthy())?);
    if attested.is_empty() {
        return None;
    }
    let mut o = JsObject::new();
    o.set("sig", sig.clone());
    o.set("accountKeyJwk", key.clone());
    if let Some(Jv::Arr(l)) = msg.get("accountKeyLineage") {
        if !l.is_empty() {
            o.set("lineage", Jv::Arr(l[l.len().saturating_sub(MAX_LINEAGE)..].to_vec()));
        }
    }
    Some(Jv::Obj(o))
}

/// `entry.devices.map(d => d.deviceId)`.
fn ids_of(devices: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let devices = devices.ok_or_else(|| type_error("Cannot read properties of undefined (reading 'map')"))?;
    list(devices, "devices.map")?.iter().map(|d| prop(d, "deviceId").map(|v| v.cloned().unwrap_or(Jv::Null))).collect()
}

fn intersect(ids: &[String], known: &[Jv]) -> Vec<String> {
    ids.iter().filter(|id| known.iter().any(|k| k.is_str(id))).cloned().collect()
}

/// `saveContactRoster`'s gate: a contact, a version stamp that reads and is
/// not more than ten minutes ahead (it would win every later round), a list,
/// at most 32 devices.
fn gate(io: &Io, contact: &str, msg: &Jv) -> bool {
    let (devices, updated) = (msg.get("devices"), msg.get("updatedAt"));
    if contact.is_empty() || !truthy(updated) {
        return false;
    }
    let Some(Jv::Arr(devices)) = devices else { return false };
    match parse_time(updated) {
        Some(t) if t <= io.now + FUTURE_SLACK_MS => devices.len() <= MAX_ROSTER_DEVICES,
        _ => false,
    }
}

/// `existing && Date.parse(existing.updatedAt) >= Date.parse(updatedAt)`.
fn newer_or_same(existing: Option<&Jv>, updated_at: Option<&Jv>) -> bool {
    if !truthy(existing) {
        return false;
    }
    matches!((parse_time(member(existing, "updatedAt")), parse_time(updated_at)), (Some(a), Some(b)) if a >= b)
}

/// TS `upgradeAttestation`: the same version again, now with an attestation
/// that proves more (or with another account key) — the list stays, the
/// attestation is stored. The ids to note as proven, or `None`.
fn upgrade(io: &mut Io, contact: &str, msg: &Jv, attested: &[String], before: &[String]) -> Result<Option<Vec<String>>, CoreError> {
    let Some(attestation) = attestation_of(msg, attested) else { return Ok(None) };
    let mut store = rosters_to_save(io);
    let Some(existing) = store.get(contact).cloned() else { return Ok(None) };
    let (a, b) = (parse_time(existing.get("updatedAt")), parse_time(msg.get("updatedAt")));
    if a.is_none() || a != b {
        return Ok(None);
    }
    let known = ids_of(existing.get("devices"))?;
    let next = intersect(attested, &known);
    if next.is_empty() {
        return Ok(None);
    }
    let stored_key = member(existing.get("attestation"), "accountKeyJwk").filter(|k| **k != Jv::Null).map_or_else(|| "null".to_string(), Jv::text);
    let same_key = stored_key == attestation.get("accountKeyJwk").map_or_else(|| "null".to_string(), Jv::text);
    if same_key && before.len() == next.len() && next.iter().all(|id| before.contains(id)) {
        return Ok(None);
    }
    let mut entry = existing.spread();
    entry.set("attestation", attestation);
    store.set(contact, Jv::Obj(entry));
    io.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, &store.text());
    Ok(Some(next))
}

/// TS `keepSelfCertified`'s entry of one device (after the web checked its
/// key): the members that are known, the main mark as a strict `true`, a
/// stamp that is text or the epoch, the profile only where it was proven.
pub(super) fn kept(device: &Jv, with_profiles: bool, now: i64) -> Option<Jv> {
    if !device.truthy() || !truthy(device.get("deviceId")) || !truthy(device.get("publicKeyJwk")) {
        return None;
    }
    let mut o = JsObject::new();
    set_some(&mut o, "deviceId", device.get("deviceId"));
    set_some(&mut o, "publicKeyJwk", device.get("publicKeyJwk"));
    o.set("isMain", Jv::Bool(device.get("isMain") == Some(&Jv::Bool(true))));
    o.set("updatedAt", match device.get("updatedAt") {
        Some(t @ Jv::Str(_)) => t.clone(),
        _ => Jv::s(&iso(0)),
    });
    for k in ["accountKeyCert", "sealCert"] {
        if let Some(v) = device.get(k).filter(|v| v.truthy()) {
            o.set(k, v.clone());
        }
    }
    if with_profiles {
        for (k, v) in sanitize(Some(device), now).iter() {
            o.set(k, v.clone());
        }
    }
    Some(Jv::Obj(o))
}

/// The profile members of a device entry (941) — what [`sanitize`] keeps.
const PROFILE_MEMBERS: [&str; 5] = ["name", "kind", "shell", "appVersion", "profileAt"];

/// 3977: an ordinary contact shows my devices nowhere; it needs their ids,
/// keys and the main mark, and gets no more (GDPR Art. 5 (1) c).
fn for_peer(devices: Jv, family: bool) -> Jv {
    let Jv::Arr(list) = devices else { return Jv::Arr(Vec::new()) };
    if family {
        return Jv::Arr(list);
    }
    Jv::Arr(
        list.into_iter()
            .map(|d| match d {
                Jv::Obj(mut o) => {
                    for k in PROFILE_MEMBERS {
                        o.remove(k);
                    }
                    Jv::Obj(o)
                }
                other => other,
            })
            .collect(),
    )
}

/// TS `keepNewerProfiles` (941): a stored profile newer than the incoming one
/// stays — the entry then is its core members and that profile.
fn keep_newer_profiles(next: Vec<Jv>, previous: &Jv, now: i64) -> Result<Vec<Jv>, CoreError> {
    let len = match previous {
        Jv::Arr(a) => a.len(),
        Jv::Str(s) => s.len(),
        _ => 0,
    };
    if len == 0 {
        return Ok(next);
    }
    let previous = list(previous, "previous.map")?;
    let mut before: Vec<(Jv, Jv)> = Vec::new();
    for d in previous {
        let id = prop(d, "deviceId")?.cloned().unwrap_or(Jv::Null);
        match before.iter_mut().find(|(k, _)| k.strict_eq(&id) || (*k == Jv::Null && id == Jv::Null)) {
            Some(slot) => slot.1 = d.clone(),
            None => before.push((id, d.clone())),
        }
    }
    Ok(next
        .into_iter()
        .map(|d| {
            let id = d.get("deviceId").cloned().unwrap_or(Jv::Null);
            let Some((_, old)) = before.iter().find(|(k, _)| k.strict_eq(&id)) else { return d };
            if !truthy(old.get("profileAt")) {
                return d;
            }
            let incoming = parse_time(d.get("profileAt"));
            if matches!((incoming, parse_time(old.get("profileAt"))), (Some(i), Some(o)) if i >= o) {
                return d;
            }
            let mut o = JsObject::new();
            for k in ["deviceId", "publicKeyJwk", "isMain", "updatedAt"] {
                set_some(&mut o, k, d.get(k));
            }
            for (k, v) in sanitize(Some(old), now).iter() {
                o.set(k, v.clone());
            }
            Jv::Obj(o)
        })
        .collect())
}

/// `saveContactRoster`'s write, read again after the web's awaits: a list
/// that became as new or newer meanwhile wins. The ids to note as proven
/// (possibly none), or `None` where nothing was written.
fn save(io: &mut Io, contact: &str, msg: &Jv, kept: Vec<Jv>, attested: &[String]) -> Result<Option<Vec<String>>, CoreError> {
    if newer_or_same(rosters(io).get(contact), msg.get("updatedAt")) {
        return Ok(None);
    }
    let mut store = rosters_to_save(io);
    let current = store.get(contact).cloned();
    // A newer list the store refused wins too; the same one is tried again.
    if matches!((parse_time(member(current.as_ref(), "updatedAt")), parse_time(msg.get("updatedAt"))), (Some(a), Some(b)) if a > b) {
        return Ok(None);
    }
    let known: Vec<Jv> = kept.iter().filter_map(|d| d.get("deviceId").cloned()).collect();
    let previous = member(current.as_ref().filter(|c| **c != Jv::Null), "devices").cloned().filter(|v| *v != Jv::Null).unwrap_or(Jv::Arr(Vec::new()));
    let devices = keep_newer_profiles(kept, &previous, io.now)?;
    let mut entry = JsObject::new();
    entry.set("devices", Jv::Arr(devices));
    set_some(&mut entry, "updatedAt", msg.get("updatedAt"));
    if let Some(a) = attestation_of(msg, attested) {
        entry.set("attestation", a);
    }
    store.set(contact, Jv::Obj(entry));
    io.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, &store.text());
    Ok(Some(intersect(attested, &known)))
}

// ── the part ────────────────────────────────────────────────────────────────

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    let io = Io { cx, now: cx.clock.now(), wrote: false };
    Ok(match q {
        Query::CanonRoster { devices, updated_at } => json!(canon_roster(&devices, &updated_at)?),
        Query::CanonProfiles { devices } => json!(canon_profiles(&devices)?),
        Query::CanonPeer { rows } => json!(canon_peer(&rows)?),
        Query::ForPeer { devices, family } => json!(for_peer(devices, family).text()),
        Query::Attestable { devices } => json!(Jv::Arr(attestable(&devices)).text()),
        Query::CanonAttestation { sender, devices, updated_at } => json!(canon_attestation(&sender, &devices, &updated_at)?),
        // TS `readSigCache`: an object with a text stamp and a text signature.
        Query::CachedSig { updated_at } => {
            let cached = io.get(&keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_SIG).and_then(|t| Jv::parse(&t));
            match cached.as_ref().map(|c| (c.get("updatedAt"), c.get("signature"))) {
                Some((Some(at), Some(sig @ Jv::Str(_)))) if at.is_str(&updated_at) => sig.to_value(),
                _ => Value::Null,
            }
        }
        Query::PeerName { device_id } => peer_name(&io, &device_id).map_or(Value::Null, |e| json!(e.text())),
        // TS `getAllPeerDeviceNames`.
        Query::PeerNames => {
            let all: Vec<Jv> = io.names().values().into_iter().filter(|e| e.truthy() && readable_name(e, true)).collect();
            json!(Jv::Arr(all).text())
        }
        Query::Devices { contact } => {
            if contact.is_empty() {
                return Ok(json!("[]"));
            }
            let store = rosters(&io);
            let devices = member(store.get(&contact).filter(|e| **e != Jv::Null), "devices").filter(|d| **d != Jv::Null);
            json!(devices.map_or_else(|| "[]".to_string(), Jv::text))
        }
        Query::Attested { contact, ids } => {
            if contact.is_empty() {
                return Ok(json!("[]"));
            }
            let store = rosters(&io);
            let Some(entry) = store.get(&contact).filter(|e| e.truthy()) else { return Ok(json!("[]")) };
            if ids.is_empty() {
                return Ok(json!("[]"));
            }
            let empty = Jv::Arr(Vec::new());
            let devices = entry.get("devices").filter(|d| **d != Jv::Null).unwrap_or(&empty);
            let out: Vec<Jv> = list(devices, "devices.filter")?.iter().filter(|d| matches!(d.get("deviceId"), Some(Jv::Str(s)) if !s.is_empty() && ids.iter().any(|i| Jv::Str(s.clone()).is_str(i)))).cloned().collect();
            json!(Jv::Arr(out).text())
        }
        Query::Find { device_id, proven } => {
            if device_id.is_empty() {
                return Ok(Value::Null);
            }
            for (contact, entry) in rosters(&io).entries() {
                let attested = proven.get(&contact);
                if !matches!(attested, Some(Jv::Arr(a)) if a.iter().any(|x| x.is_str(&device_id))) {
                    continue;
                }
                let devices = prop(&entry, "devices")?.filter(|d| **d != Jv::Null).cloned().unwrap_or(Jv::Arr(Vec::new()));
                let found = match &devices {
                    Jv::Arr(a) => a.iter().any(|d| d.get("deviceId").is_some_and(|x| x.is_str(&device_id))),
                    _ => return Err(type_error("devices.some is not a function")),
                };
                if found {
                    return Ok(json!(contact));
                }
            }
            Value::Null
        }
        Query::All => {
            let mut out = Vec::new();
            for (contact, entry) in rosters(&io).entries() {
                let mut o = JsObject::new();
                o.set("knownDeviceId", Jv::s(&contact));
                set_some(&mut o, "devices", prop(&entry, "devices")?);
                out.push(Jv::Obj(o));
            }
            json!(Jv::Arr(out).text())
        }
        // TS `legacyRosterAnchors`: lists that carried a proof the old way (an
        // `attested` list, no attestation) — they must be asked again.
        Query::Legacy => {
            let mut out = Vec::new();
            for (contact, entry) in rosters(&io).entries() {
                if contact.is_empty() || truthy(entry.get("attestation")) {
                    continue;
                }
                if !matches!(entry.get("attested"), Some(Jv::Arr(a)) if !a.is_empty()) {
                    continue;
                }
                let len = match entry.get("devices") {
                    Some(Jv::Arr(a)) => a.len(),
                    Some(Jv::Str(s)) => s.len(),
                    _ => 0,
                };
                if len > 0 {
                    out.push(Value::String(contact));
                }
            }
            Value::Array(out)
        }
        Query::Gate { contact, msg } => json!(gate(&io, &contact, &msg)),
        Query::Stale { contact, updated_at } => json!(newer_or_same(rosters(&io).get(&contact), Some(&updated_at))),
        Query::Kept { device, with_profiles } => kept(&device, with_profiles, io.now).map_or(Value::Null, |e| json!(e.text())),
        Query::Stored => {
            let mut out = Vec::new();
            for (contact, entry) in rosters(&io).entries() {
                let Some(att) = entry.get("attestation").filter(|a| a.truthy()) else { continue };
                let mut msg = JsObject::new();
                set_some(&mut msg, "devices", entry.get("devices"));
                set_some(&mut msg, "updatedAt", entry.get("updatedAt"));
                set_some(&mut msg, "rosterAttestation", att.get("sig"));
                set_some(&mut msg, "accountKeyJwk", att.get("accountKeyJwk"));
                if let Some(l) = att.get("lineage").filter(|l| l.truthy()) {
                    msg.set("accountKeyLineage", l.clone());
                }
                let known = ids_of(entry.get("devices"))?;
                out.push(json!({ "contact": contact, "msg": Jv::Obj(msg).text(), "known": Jv::Arr(known).text(), "sig": att.get("sig").map_or(Value::Null, Jv::to_value) }));
            }
            Value::Array(out)
        }
        Query::StoredSig { contact } => member(member(rosters(&io).get(&contact), "attestation"), "sig").map_or(Value::Null, Jv::to_value),
        Query::Recheck { contact, ids, known, sig } => {
            // The list changed while the check ran: its result is not this list's.
            let now = member(member(rosters(&io).get(&contact), "attestation"), "sig").cloned().unwrap_or(Jv::Null);
            if !now.strict_eq(&sig) {
                Value::Null
            } else {
                let known = match &known {
                    Jv::Arr(a) => a.clone(),
                    _ => Vec::new(),
                };
                json!(intersect(&ids, &known))
            }
        }
        Query::Added { contact, before, ids } => json!(ids.iter().filter(|id| !before.contains(id) && **id != contact).collect::<Vec<_>>()),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let mut io = Io { cx, now: cx.clock.now(), wrote: false };
    let out = match a {
        Action::WriteSig { updated_at, signature } => {
            let mut o = JsObject::new();
            o.set("updatedAt", Jv::s(&updated_at));
            o.set("signature", Jv::s(&signature));
            io.put(&keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_SIG, &Jv::Obj(o).text());
            Value::Null
        }
        // TS `setPeerDeviceName` (941 step C): the cleaned name with a fresh stamp.
        Action::SetPeerName { device_id, name } => {
            let clean = clean_text(Some(&Jv::s(&name)), MAX_NAME_LEN);
            if device_id.is_empty() || clean.is_empty() {
                Value::Null
            } else {
                let mut store = io.names();
                let mut e = JsObject::new();
                e.set("deviceId", Jv::s(&device_id));
                e.set("name", Jv::Str(clean));
                e.set("profileAt", Jv::s(&iso(io.now)));
                let e = Jv::Obj(e);
                store.set(&device_id, e.clone());
                io.put(&keys::AREGOLAND_PEER_DEVICE_NAMES, &store.text());
                json!(e.text())
            }
        }
        // TS `dropPeerDeviceNameIfOlder`: the device's own newer name wins.
        Action::DropPeerName { device_id, other } => {
            let Some(mine) = peer_name(&io, &device_id) else { return Ok((json!(false), false)) };
            let theirs = other.filter(|o| !o.is_empty()).and_then(|o| parse_iso(&o));
            match (theirs, parse_time(mine.get("profileAt"))) {
                (Some(t), Some(m)) if t > m => {
                    let mut store = io.names();
                    store.remove(&device_id);
                    io.put(&keys::AREGOLAND_PEER_DEVICE_NAMES, &store.text());
                    json!(true)
                }
                _ => json!(false),
            }
        }
        Action::ForgetPeerNames { ids } => {
            let mut store = io.names();
            let mut changed = false;
            for id in &ids {
                if store.contains(id) {
                    store.remove(id);
                    changed = true;
                }
            }
            if changed {
                io.put(&keys::AREGOLAND_PEER_DEVICE_NAMES, &store.text());
            }
            Value::Null
        }
        Action::Upgrade { contact, msg, attested, before } => upgrade(&mut io, &contact, &msg, &attested, &before)?.map_or(Value::Null, |ids| arr_strs(&ids).to_value()),
        Action::Save { contact, msg, kept, attested } => save(&mut io, &contact, &msg, kept, &attested)?.map_or(Value::Null, |ids| arr_strs(&ids).to_value()),
        Action::Remove { contact } => {
            let mut store = rosters_to_save(&io);
            if store.contains(&contact) {
                store.remove(&contact);
                io.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, &store.text());
                json!(true)
            } else {
                json!(false)
            }
        }
        Action::DropProfiles { contacts } => {
            let mut store = rosters_to_save(&io);
            let mut changed = false;
            for contact in &contacts {
                let Some(Jv::Obj(mut entry)) = store.get(contact).cloned() else { continue };
                let Some(Jv::Arr(devices)) = entry.get("devices").cloned() else { continue };
                let mut dropped = false;
                let devices = devices
                    .into_iter()
                    .map(|d| match d {
                        Jv::Obj(mut o) => {
                            for k in PROFILE_MEMBERS {
                                dropped |= o.remove(k).is_some();
                            }
                            Jv::Obj(o)
                        }
                        other => other,
                    })
                    .collect();
                if dropped {
                    entry.set("devices", Jv::Arr(devices));
                    store.set(contact, Jv::Obj(entry));
                    changed = true;
                }
            }
            if changed {
                io.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, &store.text());
            }
            json!(changed)
        }
    };
    Ok((out, io.wrote))
}
