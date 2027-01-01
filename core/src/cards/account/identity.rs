//! The stored identity of this device and its rules (card 2 „Identität",
//! 2.7.x „Geräte"), moved into the core from `src/app/auth/identity.ts`
//! (3642, card 2 part 2): the record `aregoland_identity` as it is read
//! (`loadIdentity`), built (`createIdentity`, the Android path, the link of
//! `addThisDeviceToEudi`) and edited (the guardian fields, the display name,
//! the identity half of `applyRecoverState`), the staged device link, the
//! main-device election with its cached choice, and the small own-device
//! records (AL-ID mirror, own device name, the EUDI anchor's local half).
//!
//! **Start module** (card 0.134.5): `loadIdentity` is read at boot and by the
//! first screen, synchronously, from about 150 files — this part is in the
//! start module, card 2's other parts in the cards module.
//!
//! What stays on the web: making keys (WebCrypto, the Android key store) and
//! signing with them, every request to the server, the page's events, the
//! child lock's session flag (card 0), the age level (card 0), the guardian
//! anchors (their own module; their ids come in), the platform's default
//! device name, and `normalizeAlId` (NFC and the Latin script need Unicode
//! tables the core does not carry).
//!
//! **Texts at the border.** The record carries the device's key pair (in the
//! software path the private JWK) — it is the platform's to sign with, so
//! `load` hands it back exactly as stored: as JSON TEXT, with JavaScript's
//! member order and every escape, as `JSON.stringify(loadIdentity())` gave
//! it. No other answer of this part carries any member of the record but the
//! ones it names (guardians, the device id); none carries a key.
//!
//! **JavaScript's rules kept.** The web read the record with `JSON.parse` and
//! wrote it with `JSON.stringify` after editing members in place — a member
//! that is there keeps its place, a new one goes last, an array identity
//! keeps named members beside its elements (they are lost when written), and
//! writing a member of `null` or of a primitive throws (modules are strict).
//! [`Rec`] is that object. `Date.parse` reads the forms the server writes
//! (`toISOString`); JavaScript's fallback parser reads more, which no server
//! of ours sends — those count as no time here (0).

use std::cell::Cell;
use std::cmp::Ordering;

use serde_json::{json, Value};

use crate::doors::{keys, LocalKey};
use crate::js::{iso, js_string, parse_iso, truthy, JsObject};
use crate::jsv::jv::{lossy, type_error, u16s, Jv};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

// ── the actions and questions ───────────────────────────────────────────────

/// How a new record is built (TS `createIdentity`, `createIdentityAndroidKeystore`,
/// the identity of `addThisDeviceToEudi`).
#[derive(Debug, Clone)]
pub struct Make {
    /// `"software"` (a JWK pair) or `"android"` (a key in the Android key store).
    pub kind: String,
    pub device_id: String,
    /// The typed name (`displayName.trim()`), or with `from_profile` the
    /// server profile's name of the account the device joins (961: a device
    /// id there is no name).
    pub name: Option<Value>,
    pub from_profile: bool,
    /// `JSON.stringify(publicKeyJwk)` — text, so the export's member order stays.
    pub public_jwk: String,
    pub private_jwk: Option<String>,
    pub keystore_alias: Option<String>,
    /// The native report as it came (`STRONGBOX`, `TEE`, …); stored lower case.
    pub security_level: Option<String>,
    /// `unlockedDeviceRequired`; absent = the shell did not report it.
    pub unlock_required: Option<Value>,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `loadIdentity` (it heals legacy records in place, so it is an action).
    Load,
    /// `createIdentity`: build, store; `{text, stored}`.
    Create(Make),
    /// `storeIdentityOrThrow(JSON.stringify(identity))` of a record this part made.
    Store { text: String },
    /// The staged link of `addThisDeviceToEudi` (2942c).
    Stage { hash: String, text: String, chain: Option<Value> },
    /// `readStagedLink` — a broken record is dropped.
    Staged,
    DropStaged,
    /// 589e: a new Android key's attestation chain (leaf → root, base64url
    /// DER), kept until the first `/eudi/register` answered 2xx (2942d);
    /// `true` = stored, an empty chain stores nothing (4476y).
    KeepChain { chain: Vec<String> },
    /// `readPendingAttestationChain`: the kept chain, or `null`; content that
    /// is no chain of texts is dropped (4476y).
    PendingChain,
    /// `dropPendingAttestation`: after a 2xx (4476y).
    DropChain,
    /// `discardStagedLink`: the copy goes; answers the Android key's alias to delete.
    DiscardStaged,
    SetConfirmed { value: bool },
    /// `named`: the server's last proven answer names this guardian, so its `guardian_confirmed` counts for it.
    SetKind { id: String, named: bool },
    RemoveGuardian { id: String },
    /// `applyRecoverState`, first half: the anchor and the child status.
    Recovered { hash: String, is_child: bool, guardian_ids: Vec<Value>, anchors: Vec<String> },
    /// `applyRecoverState`, the name: after the age level, as on the web.
    RecoveredName { profile_name: Option<Value>, identity_name: Option<Value> },
    SetName { name: Option<String> },
    ClearName,
    SaveAlId { value: Option<Value> },
    SetDeviceName { name: Option<String> },
    /// The link's way back: the name before it, or none.
    RestoreDeviceName { raw: Option<String> },
    /// `registerEudiHash`'s local half.
    Anchor { hash: String },
    /// `recordElectedMainDevice` over a registry answer.
    Record { devices: Vec<Value> },
    /// `resolveCloudDeviceMode` (reads the identity lazily, as the web did).
    CloudMode { device: Value },
    /// The own profile's `displayName` received from another own device
    /// (`own-profile-sync.ts`, 3906a); `true` = written.
    SyncName { name: Value },
    /// „Profildaten löschen" (`own-profile-sync.ts`): the name goes; `true` = it went.
    ClearSyncedName,
    /// The server's child state back into the record (`child-account-sync.ts`):
    /// only anchored guardians; `true` = written.
    RestoreChild { guardians: Vec<Value>, anchors: Vec<String> },
    /// The child status of a proven `auth_ok` (`is_child` present, 834/605b/441l):
    /// `{grandfather, lost}` — see [`server_child`].
    ServerChild { is_child: bool, guardians: Vec<Value>, anchors: Vec<String> },
    /// The demo child's guardians (`demo-data.ts`); `true` = stored.
    DemoGuardians { ids: Vec<Value> },
}

#[derive(Debug, Clone)]
pub enum Query {
    /// The record a link stages (`addThisDeviceToEudi`), not stored.
    Make(Make),
    Guardians,
    Confirmed,
    ConfirmedByServer,
    WasEver { id: String },
    AlId,
    DeviceName,
    DeviceNameRaw,
    EudiHash,
    Elect { devices: Vec<Value> },
    Order { devices: Vec<Value> },
    OrderCached,
    Elected,
    /// The child flag as stored (`localIsChildAccount`); `loose` = the house
    /// call's reading (`childMaxCallParticipants`: any truthy `is_child`).
    ChildFlag { loose: bool },
    /// The stored device id, read raw (no healing): the media holders, the
    /// media reduce consent, the room tasks, the child device aliases, the roster.
    DeviceIdRaw,
    /// The name a shared profile carries (`shared-contact-profiles.ts`, 711).
    ShareName,
    /// The stored `displayName` if it is text, else "" (`own-profile-sync.ts`).
    NameText,
    /// The header avatar's name from the record (`profile-avatar.ts`); with
    /// `named` the profile has a first name and the record's name is not read.
    AvatarName { named: bool },
}

fn make_from(m: &mut Members) -> Result<Make, String> {
    let out = Make {
        kind: m.string("kind")?,
        device_id: m.string("deviceId")?,
        name: m.value("name"),
        from_profile: m.value("fromProfile").is_some_and(|v| v == Value::Bool(true)),
        public_jwk: m.string("publicKeyJwk")?,
        private_jwk: m.opt_string("privateKeyJwk")?,
        keystore_alias: m.opt_string("keystoreAlias")?,
        security_level: m.opt_string("securityLevel")?,
        unlock_required: m.value("unlockRequired"),
    };
    if out.kind != "software" && out.kind != "android" {
        return Err(format!("identity: unknown kind `{}`", out.kind));
    }
    Ok(out)
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "identity action")?;
        let out = match op.as_str() {
            "load" => Action::Load,
            "create" => Action::Create(make_from(&mut m)?),
            "store" => Action::Store { text: m.string("text")? },
            "stage" => Action::Stage { hash: m.string("hash")?, text: m.string("text")?, chain: m.value("chain") },
            "staged" => Action::Staged,
            "dropStaged" => Action::DropStaged,
            "keepChain" => Action::KeepChain { chain: m.strings("chain")? },
            "pendingChain" => Action::PendingChain,
            "dropChain" => Action::DropChain,
            "discardStaged" => Action::DiscardStaged,
            "setConfirmed" => Action::SetConfirmed { value: m.bool("value")? },
            "setKind" => Action::SetKind { id: m.string("id")?, named: m.opt_value("named")?.and_then(|v| v.as_bool()).unwrap_or(false) },
            "removeGuardian" => Action::RemoveGuardian { id: m.string("id")? },
            "recovered" => Action::Recovered {
                hash: m.string("hash")?,
                is_child: m.bool("isChild")?,
                guardian_ids: m.list("guardianIds")?,
                anchors: m.strings("anchors")?,
            },
            "recoveredName" => Action::RecoveredName { profile_name: m.value("profileName"), identity_name: m.value("identityName") },
            "setName" => Action::SetName { name: m.opt_string("name")? },
            "clearName" => Action::ClearName,
            "saveAlId" => Action::SaveAlId { value: m.value("value") },
            "setDeviceName" => Action::SetDeviceName { name: m.opt_string("name")? },
            "restoreDeviceName" => Action::RestoreDeviceName { raw: m.opt_string("raw")? },
            "anchor" => Action::Anchor { hash: m.string("hash")? },
            "record" => Action::Record { devices: m.list("devices")? },
            "cloudMode" => Action::CloudMode { device: m.value("device").unwrap_or(Value::Null) },
            "syncName" => Action::SyncName { name: m.value("name").unwrap_or(Value::Null) },
            "clearSyncedName" => Action::ClearSyncedName,
            "restoreChild" => Action::RestoreChild { guardians: m.list("guardians")?, anchors: m.strings("anchors")? },
            "serverChild" => Action::ServerChild { is_child: m.bool("isChild")?, guardians: m.list("guardians")?, anchors: m.strings("anchors")? },
            "demoGuardians" => Action::DemoGuardians { ids: m.list("ids")? },
            other => return Err(format!("identity action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "identity question")?;
        let out = match q.as_str() {
            "make" => Query::Make(make_from(&mut m)?),
            "guardians" => Query::Guardians,
            "confirmed" => Query::Confirmed,
            "confirmedByServer" => Query::ConfirmedByServer,
            "wasEver" => Query::WasEver { id: m.string("id")? },
            "alId" => Query::AlId,
            "deviceName" => Query::DeviceName,
            "deviceNameRaw" => Query::DeviceNameRaw,
            "eudiHash" => Query::EudiHash,
            "elect" => Query::Elect { devices: m.list("devices")? },
            "order" => Query::Order { devices: m.list("devices")? },
            "orderCached" => Query::OrderCached,
            "elected" => Query::Elected,
            "childFlag" => Query::ChildFlag { loose: m.value("loose").is_some_and(|v| v == Value::Bool(true)) },
            "deviceIdRaw" => Query::DeviceIdRaw,
            "shareName" => Query::ShareName,
            "nameText" => Query::NameText,
            "avatarName" => Query::AvatarName { named: m.bool("named")? },
            other => return Err(format!("identity question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the store, as the web's door reads it ───────────────────────────────────

/// The store door of one action, remembering whether it wrote (the change
/// notice goes out only then — `load` is called from every render).
struct Io<'a> {
    cx: &'a Context,
    wrote: Cell<bool>,
}

impl Io<'_> {
    /// `readLocal(key)`: a refused write on the web's shelf counts.
    fn get(&self, key: &LocalKey) -> Option<String> {
        self.cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
    }

    /// `writeLocal(key, value)`: `false` when the store refused.
    fn put(&self, key: &LocalKey, value: &str) -> bool {
        self.wrote.set(true);
        self.cx.store.put(key, value.as_bytes()).is_ok()
    }

    /// `dropLocal(key)`.
    fn drop(&self, key: &LocalKey) {
        self.wrote.set(true);
        let _ = self.cx.store.remove(key);
    }
}

/// `readLocal(key)` and truthy: an empty string is no record.
fn some_text(v: Option<String>) -> Option<String> {
    v.filter(|s| !s.is_empty())
}

// ── the record as JavaScript holds it ───────────────────────────────────────

/// A parsed record that members can be written to: an object, or an array
/// (named members stay beside the elements and are lost when written).
enum Rec {
    Obj(JsObject<Jv>),
    Arr(Vec<Jv>, JsObject<Jv>),
}

impl Rec {
    /// What `readIdentityRecord` takes: `id && typeof id === 'object'`.
    fn of(v: Jv) -> Option<Rec> {
        match v {
            Jv::Obj(o) => Some(Rec::Obj(o)),
            Jv::Arr(a) => Some(Rec::Arr(a, JsObject::new())),
            _ => None,
        }
    }

    /// `stored.k = v` on whatever `JSON.parse` gave: `null` and primitives throw.
    fn assignable(v: Jv, k: &str) -> Result<Rec, CoreError> {
        match v {
            Jv::Null => Err(type_error(&format!("Cannot set properties of null (setting '{k}')"))),
            other => Rec::of(other).ok_or_else(|| type_error(&format!("Cannot create property '{k}' on a primitive"))),
        }
    }

    fn get(&self, k: &str) -> Option<&Jv> {
        match self {
            Rec::Obj(o) => o.get(k),
            Rec::Arr(_, named) => named.get(k),
        }
    }

    fn set(&mut self, k: &str, v: Jv) {
        match self {
            Rec::Obj(o) => o.set(k, v),
            Rec::Arr(_, named) => named.set(k, v),
        }
    }

    fn remove(&mut self, k: &str) {
        match self {
            Rec::Obj(o) => {
                o.remove(k);
            }
            Rec::Arr(_, named) => {
                named.remove(k);
            }
        }
    }

    fn text(self) -> String {
        match self {
            Rec::Obj(o) => Jv::Obj(o).text(),
            Rec::Arr(a, _) => Jv::Arr(a).text(),
        }
    }
}

/// `v.k` of a parsed value where `null.k` throws (`JSON.parse(raw ?? '{}').k`).
fn member<'a>(v: &'a Jv, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    v.prop(k)
}

fn is_arr(v: Option<&Jv>) -> Option<&Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Some(a),
        _ => None,
    }
}

/// `list.includes(s)` for a string `s`.
fn includes(list: &[Jv], s: &str) -> bool {
    list.iter().any(|x| x.is_str(s))
}

// ── the device id's shape ───────────────────────────────────────────────────

fn hex_run(s: &[u16]) -> bool {
    s.iter().all(|&u| u < 0x80 && (u as u8).is_ascii_hexdigit())
}

/// TS `isDeviceId` (device-id.ts, 376): 12 or 24 hex digits, or the old
/// `AC-xx…-xx…` groups of 2–4 hex digits — trimmed.
pub fn is_device_id(value: &[u16]) -> bool {
    let v = trim(value);
    if (v.len() == 12 || v.len() == 24) && hex_run(v) {
        return true;
    }
    let Some(rest) = v.strip_prefix(&u16s("AC-")[..]) else { return false };
    let groups: Vec<&[u16]> = rest.split(|&u| u == b'-' as u16).collect();
    groups.len() >= 2 && groups.iter().all(|g| (2..=4).contains(&g.len()) && hex_run(g))
}

/// `isDeviceId(v)` of a value the web holds as a string: anything else has
/// no `trim` and throws (a nullish one reads as "").
fn device_id_value(v: &Value) -> Result<bool, CoreError> {
    match v {
        Value::Null => Ok(false),
        Value::String(s) => Ok(is_device_id(&u16s(s))),
        _ => Err(type_error("value.trim is not a function")),
    }
}

// ── load ────────────────────────────────────────────────────────────────────

/// TS `loadIdentity`: the record as text, or `None` when there is none or
/// it does not read as an identity.
fn load(io: &Io) -> Option<String> {
    let raw = some_text(io.get(&keys::AREGOLAND_IDENTITY))?;
    let Jv::Obj(mut o) = Jv::parse(&raw)? else {
        // 2942: a blob without a device id is no identity — a stub, `"null"`,
        // a number; the boot holds it (quarantine) instead of running on it.
        return None;
    };
    // 376: old records carried the id as `aregolandId` — lifted once onto
    // `deviceId`, so linked devices do not lose their id.
    if !o.get("deviceId").is_some_and(Jv::truthy) {
        if let Some(Jv::Str(id)) = o.get("aregolandId").cloned() {
            o.set("deviceId", Jv::Str(id));
            o.remove("aregolandId");
            io.put(&keys::AREGOLAND_IDENTITY, &Jv::Obj(o.clone()).text());
        }
    }
    let device_id = match o.get("deviceId") {
        Some(Jv::Str(s)) if !s.is_empty() => s.clone(),
        _ => return None,
    };
    // 961: accounts made before it carry the device id as their name, and
    // sent it on from there; taken out once, then the condition never holds.
    if let Some(Jv::Str(name)) = o.get("displayName") {
        if is_device_id(name) {
            o.set("displayName", Jv::s(""));
            io.put(&keys::AREGOLAND_IDENTITY, &Jv::Obj(o.clone()).text());
        }
    }
    // 717: the main device is the election's choice, never a stored flag —
    // computed here for every reader (sender keys, MLS, houses); any old
    // stored value is replaced.
    let elected = io.get(&keys::AREGOLAND_ELECTED_MAIN_DEVICE);
    let main = match elected {
        None => true,
        Some(e) => u16s(&e) == device_id,
    };
    o.set("isMainDevice", Jv::Bool(main));
    Some(Jv::Obj(o).text())
}

/// `loadIdentity()?.deviceId`.
fn own_device_id(io: &Io) -> Option<String> {
    let text = load(io)?;
    match Jv::parse(&text)?.get("deviceId") {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

// ── building a record ───────────────────────────────────────────────────────

/// 961: an account without a typed name has the EMPTY name — never the
/// device id. It used to fall back to `deviceId`; the id then went into the
/// stored record, travelled as `senderName`/`authorName` over the line and
/// ended up in the receiver's screens (Forgejo #23/#59/#70/#98) — a
/// `senderName || senderDeviceId` fallback never triggers on such a value,
/// it sees a „name". The id never belongs in the UI (439k/711). Empty is the
/// honest form, „no name set": every display cascade knows it and falls back
/// to the readable AL-ID or „Unbekannt"; a placeholder text stored as a name
/// could not be told from a real one and would travel the same way.
fn chosen_name(m: &Make) -> Result<Jv, CoreError> {
    let raw = match &m.name {
        None | Some(Value::Null) => return Ok(Jv::s("")),
        Some(Value::String(s)) => u16s(s),
        Some(_) => return Err(type_error("displayName.trim is not a function")),
    };
    let t = trim(&raw).to_vec();
    if m.from_profile && (t.is_empty() || is_device_id(&t)) {
        // 961: a directory entry from before it may carry the device id as
        // „name" — the new device must not take it.
        return Ok(Jv::s(""));
    }
    Ok(Jv::Str(t))
}

fn jwk(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("identity: a JWK is no JSON".into()))
}

/// The record, in the member order each web writer used.
fn make(cx: &Context, m: &Make) -> Result<String, CoreError> {
    let mut o = JsObject::new();
    o.set("deviceId", Jv::s(&m.device_id));
    o.set("displayName", chosen_name(m)?);
    o.set("publicKeyJwk", jwk(&m.public_jwk)?);
    if m.kind == "software" {
        let private = m.private_jwk.as_deref().ok_or_else(|| CoreError::Format("identity: a software identity needs its private JWK".into()))?;
        o.set("privateKeyJwk", jwk(private)?);
    } else {
        let alias = m.keystore_alias.as_deref().ok_or_else(|| CoreError::Format("identity: an Android identity needs its key alias".into()))?;
        o.set("keystoreAlias", Jv::s(alias));
        let level = m.security_level.as_deref().ok_or_else(|| CoreError::Format("identity: an Android identity needs its security level".into()))?;
        o.set("hardwareSecurityLevel", Jv::s(&level.to_lowercase()));
        if let Some(u) = &m.unlock_required {
            o.set("hardwareUnlockRequired", Jv::from_value(u));
        }
    }
    o.set("createdAt", Jv::s(&iso(cx.clock.now())));
    let (material, key_type) = if m.kind == "software" { ("software", "jwk") } else { ("hardware-android", "android-keystore") };
    o.set("keyMaterial", Jv::s(material));
    o.set("keyType", Jv::s(key_type));
    Ok(Jv::Obj(o).text())
}

// ── the staged link ─────────────────────────────────────────────────────────

/// `readStagedLink`: `{hash, identity, attestationChain}` as text, or `None`
/// (a broken record is dropped).
fn staged(io: &Io) -> Option<(Jv, String)> {
    let raw = some_text(io.get(&keys::AREGOLAND_IDENTITY_LINK_STAGED))?;
    let parsed = Jv::parse(&raw);
    let identity = parsed.as_ref().and_then(|p| p.get("identity")).cloned();
    let hash = parsed.as_ref().and_then(|p| p.get("hash")).cloned();
    let usable = matches!(&identity, Some(id) if id.truthy()
        && matches!(id.get("deviceId"), Some(Jv::Str(_)))
        && id.get("publicKeyJwk").is_some_and(Jv::truthy))
        && matches!(hash, Some(Jv::Str(_)));
    if !usable {
        io.drop(&keys::AREGOLAND_IDENTITY_LINK_STAGED);
        return None;
    }
    let identity = identity.expect("checked");
    let chain = match parsed.as_ref().and_then(|p| p.get("attestationChain")) {
        Some(a @ Jv::Arr(_)) => a.clone(),
        _ => Jv::Null,
    };
    let mut o = JsObject::new();
    o.set("hash", hash.expect("checked"));
    o.set("identity", identity.clone());
    o.set("attestationChain", chain);
    Some((identity, Jv::Obj(o).text()))
}

// ── the pending attestation chain (589e, 2942d, 4476y) ───────────────────────

/// `readPendingAttestationChain`: a non-empty list of texts, else `None` —
/// and what is stored but no such list (broken JSON, an old WebAuthn
/// attestationObject the server never verified) is dropped: nothing worth
/// sending.
fn pending_chain(io: &Io) -> Option<Vec<String>> {
    let raw = some_text(io.get(&keys::AREGOLAND_PENDING_ATTESTATION))?;
    let chain: Option<Vec<String>> = match serde_json::from_str::<Value>(&raw) {
        Ok(Value::Array(a)) if !a.is_empty() => a.into_iter().map(|c| match c {
            Value::String(t) => Some(t),
            _ => None,
        }).collect(),
        _ => None,
    };
    if chain.is_none() {
        io.drop(&keys::AREGOLAND_PENDING_ATTESTATION);
    }
    chain
}

// ── the election ────────────────────────────────────────────────────────────

/// `Date.parse(v) || 0` for the server's stamps.
fn created(d: &Value) -> i64 {
    match d.get("createdAt") {
        Some(Value::String(s)) => parse_iso(s).unwrap_or(0),
        _ => 0,
    }
}

/// `a.deviceId < b.deviceId` — strings compare by UTF-16 units; anything
/// else compares as no order.
fn id_order(a: &Value, b: &Value) -> Ordering {
    match (a.get("deviceId"), b.get("deviceId")) {
        (Some(Value::String(x)), Some(Value::String(y))) => x.encode_utf16().cmp(y.encode_utf16()),
        _ => Ordering::Equal,
    }
}

fn candidate(d: &Value) -> bool {
    !truthy(d.get("isSeparated")) && !truthy(d.get("isStorageDevice"))
}

/// TS `electMainDeviceId` (717): the OLDEST person device that is neither
/// separated nor a storage device (the Nest) — createdAt ascending, the
/// device id breaking ties. Every device computes the same pure function
/// over the same registry list, so all choose the same without a server
/// marker. `None` = no candidate.
pub fn elect(devices: &[Value]) -> Value {
    let mut best: Option<&Value> = None;
    for d in devices {
        if !candidate(d) {
            continue;
        }
        let Some(b) = best else {
            best = Some(d);
            continue;
        };
        let (tb, td) = (created(b), created(d));
        if td < tb || (td == tb && id_order(d, b) == Ordering::Less) {
            best = Some(d);
        }
    }
    best.and_then(|b| b.get("deviceId")).filter(|v| !v.is_null()).cloned().unwrap_or(Value::Null)
}

/// TS `ownDeviceOrder` (3510z): the whole election order, oldest first —
/// when the first is away the next acts for a house (founder-acting.ts).
pub fn order(devices: &[Value]) -> Vec<Value> {
    let mut list: Vec<&Value> = devices.iter().filter(|d| candidate(d)).collect();
    list.sort_by(|a, b| created(a).cmp(&created(b)).then_with(|| id_order(a, b)));
    list.into_iter().map(|d| d.get("deviceId").cloned().unwrap_or(Value::Null)).collect()
}

/// `recordElectedMainDevice`: a fresh registry list → the choice and its
/// order cached; `true` when the choice changed (the page tells its screens).
fn record(io: &Io, devices: &[Value]) -> bool {
    // An unreachable registry keeps the cache.
    if devices.is_empty() {
        return false;
    }
    // 1174a: an answer without THIS device is no truth about its siblings —
    // an answer about a FOREIGN cluster would put a foreign device into the
    // cache that sender keys and the cloud mode hang on. The server cuts at
    // the caller since 1171; this is the second bolt (S12).
    let Some(me) = own_device_id(io) else { return false };
    let Some(own) = devices.iter().find(|d| d.get("deviceId").and_then(Value::as_str) == Some(me.as_str())) else { return false };
    // 1174d: the cluster question comes BEFORE the election. A separated
    // profile is its own cluster of one row (its own main device, 2.7.8);
    // every other device sees the non-separated ones — never across the
    // separation line, whatever the server sent.
    let separated = truthy(own.get("isSeparated"));
    let mine: Vec<Value> = devices.iter().filter(|d| !truthy(d.get("isSeparated"))).cloned().collect();
    let elected = if separated { Value::String(me.clone()) } else { elect(&mine) };
    // Only storage devices in the own cluster: nothing to choose, the cache stays.
    if elected.is_null() {
        return false;
    }
    let order_list = if separated { vec![Value::String(me)] } else { order(&mine) };
    io.put(&keys::AREGOLAND_OWN_DEVICE_ORDER, &Jv::Arr(order_list.iter().map(Jv::from_value).collect()).text());
    let text = js_string(&elected);
    if elected.is_string() && io.get(&keys::AREGOLAND_ELECTED_MAIN_DEVICE).as_deref() == Some(text.as_str()) {
        return false;
    }
    io.put(&keys::AREGOLAND_ELECTED_MAIN_DEVICE, &text);
    true
}

/// TS `resolveCloudDeviceMode` (1226a): an explicit choice wins; a storage
/// device (the Nest) always keeps; otherwise the elected main device keeps
/// and every other mirrors. The server does not know the election (it is the
/// client's), so this lifts the main device here.
fn cloud_mode(io: &Io, device: &Value) -> &'static str {
    match device.get("cloudDeviceMode").and_then(Value::as_str) {
        Some("storage") => return "storage",
        Some("mirror") => return "mirror",
        _ => {}
    }
    if truthy(device.get("isStorageDevice")) {
        return "storage";
    }
    let id = device.get("deviceId");
    let main = match io.get(&keys::AREGOLAND_ELECTED_MAIN_DEVICE) {
        // Never elected (a single-device account): this device is the main one.
        None => match (id, own_device_id(io)) {
            (None, None) => true,
            (Some(Value::String(a)), Some(b)) => *a == b,
            _ => false,
        },
        Some(e) => id.and_then(Value::as_str) == Some(e.as_str()),
    };
    if main { "storage" } else { "mirror" }
}

// ── the guardian fields ─────────────────────────────────────────────────────

/// `readIdentityRecord()`: `Err(())` where `JSON.parse` threw.
fn identity_record(io: &Io) -> Result<Option<Rec>, ()> {
    let Some(raw) = some_text(io.get(&keys::AREGOLAND_IDENTITY)) else { return Ok(None) };
    let v = Jv::parse(&raw).ok_or(())?;
    Ok(Rec::of(v))
}

/// `JSON.parse(readLocal(key) ?? '{}')`; `None` where it threw.
fn parsed_or_empty(io: &Io) -> Option<Jv> {
    match io.get(&keys::AREGOLAND_IDENTITY) {
        None => Some(Jv::Obj(JsObject::new())),
        Some(raw) => Jv::parse(&raw),
    }
}

/// TS `wasEverVerwalter` (1375h): a growth-only memory of who ever was a
/// guardian of this account — a note about the end of a link arrives the
/// moment its sender is none any more.
fn was_ever(io: &Io, id: &str) -> bool {
    if id.is_empty() {
        return false;
    }
    let Some(v) = parsed_or_empty(io) else { return false };
    let (Ok(seen), Ok(now)) = (member(&v, "guardians_seen"), member(&v, "guardians")) else { return false };
    is_arr(seen).is_some_and(|s| includes(s, id)) || is_arr(now).is_some_and(|g| includes(g, id))
}

/// TS `setKindStatus`: the account becomes a child account with this
/// guardian (two at most). Answers `stored`, `refused` (the store said no —
/// the web holds the child lock for the session anyway, P16), `unreadable`
/// (fail closed for the session too) or `none` (no identity: no stub is
/// written, 2942).
fn set_kind(io: &Io, id: &str, named: bool) -> &'static str {
    let mut rec = match identity_record(io) {
        Err(()) => return "unreadable",
        Ok(None) => return "none",
        Ok(Some(r)) => r,
    };
    rec.set("is_child", Jv::Bool(true));
    let mut guardians = is_arr(rec.get("guardians")).cloned().unwrap_or_default();
    if !includes(&guardians, id) && guardians.len() < 2 {
        guardians.push(Jv::s(id));
        // The stored `guardian_confirmed` answered for the account BEFORE this
        // guardian (an account that was no child got `false`): unknown until
        // the server says it again, or it hid the house tile of a child freshly
        // linked to a confirmed guardian. Named by that very answer and only
        // witnessed later (`named`, 4477apn), it holds: dropped, a second
        // device refused every setting of its guardian until the next sign-in.
        if !named {
            rec.remove("guardian_confirmed");
        }
    }
    rec.set("guardians", Jv::Arr(guardians));
    // 1375h: the memory is written here, the ONE place a guardianship begins.
    let mut seen = is_arr(rec.get("guardians_seen")).cloned().unwrap_or_default();
    if !id.is_empty() && !includes(&seen, id) {
        seen.push(Jv::s(id));
    }
    rec.set("guardians_seen", Jv::Arr(seen));
    if io.put(&keys::AREGOLAND_IDENTITY, &rec.text()) { "stored" } else { "refused" }
}

/// TS `removeVerwalter` (417k): the guardian goes; with none left the account
/// is no child account any more. `true` = that „no guardian left" was STORED
/// (only then the web ends the session's child flag).
fn remove_guardian(io: &Io, id: &str) -> bool {
    let Ok(Some(mut rec)) = identity_record(io) else { return false };
    let left: Vec<Jv> = is_arr(rec.get("guardians")).cloned().unwrap_or_default().into_iter().filter(|g| !g.is_str(id)).collect();
    let child = !left.is_empty();
    rec.set("guardians", Jv::Arr(left));
    rec.set("is_child", Jv::Bool(child));
    io.put(&keys::AREGOLAND_IDENTITY, &rec.text()) && !child
}

/// TS `setVerwalterConfirmed` (1346): mirrors the server's word from a
/// proven `auth_ok`; writes only on a real change (`true` — the page then
/// re-checks the house tile).
fn set_confirmed(io: &Io, value: bool) -> bool {
    // 2942: no identity, no write — no stub identity without keys.
    let Ok(Some(mut rec)) = identity_record(io) else { return false };
    if rec.get("guardian_confirmed") == Some(&Jv::Bool(value)) {
        return false;
    }
    rec.set("guardian_confirmed", Jv::Bool(value));
    io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
    true
}

/// TS `applyRecoverState`, the anchor and the child status (1628).
///
/// The two halves run apart on purpose: `is_child = true` LOCKS and stays
/// unconditional (the server may make an account a child, never free it,
/// R1); `guardians` UNLOCKS (roster peer, recipient of the child-safety
/// report) and a server's claim is not enough for that (S17) — only the
/// claimed guardians anchored on this device out of band are taken. An empty
/// intersection does not empty the list: only what the server could not give
/// anyway is taken.
fn recovered(io: &Io, hash: &str, is_child: bool, guardian_ids: &[Value], anchors: &[String]) -> Result<(), CoreError> {
    io.put(&keys::AREGOLAND_EUDI_HASH, hash);
    if !(is_child && !guardian_ids.is_empty()) {
        return Ok(());
    }
    let v = parsed_or_empty(io).ok_or_else(|| CoreError::Format("SyntaxError: the stored identity is no JSON".into()))?;
    let mut rec = Rec::assignable(v, "is_child")?;
    rec.set("is_child", Jv::Bool(true));
    // `isGuardianAnchored(g)`: a non-empty id among the anchors.
    let witnessed: Vec<Jv> = guardian_ids
        .iter()
        .filter(|g| g.as_str().is_some_and(|s| !s.is_empty() && anchors.iter().any(|a| a == s)))
        .map(Jv::from_value)
        .collect();
    if !witnessed.is_empty() {
        rec.set("guardians", Jv::Arr(witnessed));
    } else if is_arr(rec.get("guardians")).is_none() {
        rec.set("guardians", Jv::Arr(Vec::new()));
    }
    io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
    Ok(())
}

/// TS `applyRecoverState`, the name: the server profile's name is taken when
/// there is none here yet. 961 — both sides are checked for a device id, not
/// only for emptiness: the handed-in identity may come from an unhealed old
/// record, and the server's value may be an old directory id.
fn recovered_name(io: &Io, profile: Option<&Value>, identity: Option<&Value>) -> Result<(), CoreError> {
    let Some(p) = profile.filter(|p| truthy(Some(p))) else { return Ok(()) };
    if device_id_value(p)? {
        return Ok(());
    }
    let none_here = match identity {
        Some(n) if truthy(Some(n)) => device_id_value(n)?,
        _ => true,
    };
    if !none_here {
        return Ok(());
    }
    let v = parsed_or_empty(io).ok_or_else(|| CoreError::Format("SyntaxError: the stored identity is no JSON".into()))?;
    let mut rec = Rec::assignable(v, "displayName")?;
    rec.set("displayName", Jv::from_value(p));
    io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
    Ok(())
}

// ── the display name ────────────────────────────────────────────────────────

/// The stored record for a member write: `None` where the web's `try`
/// swallowed the failure (nothing there, broken JSON, `null`, a primitive).
fn editable(io: &Io) -> Option<Rec> {
    let raw = some_text(io.get(&keys::AREGOLAND_IDENTITY))?;
    Rec::of(Jv::parse(&raw)?)
}

/// TS `setOwnDisplayName` (896): only the name in the identity; an empty one
/// changes nothing, so a real name never falls back.
fn set_name(io: &Io, name: Option<&str>) {
    let clean = trim(&u16s(name.unwrap_or(""))).to_vec();
    if clean.is_empty() {
        return;
    }
    let Some(mut rec) = editable(io) else { return };
    rec.set("displayName", Jv::Str(clean));
    io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
}

/// TS `clearOwnDisplayName` (2943, „Profildaten löschen").
fn clear_name(io: &Io) {
    let Some(mut rec) = editable(io) else { return };
    if rec.get("displayName").is_some_and(|n| n.is_str("")) {
        return;
    }
    rec.set("displayName", Jv::s(""));
    io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
}

// ── the readers and writers outside identity.ts (3906a) ─────────────────────
//
// Each one read the raw record with its own `JSON.parse` inside a `try`; the
// rules below keep what each read, including where it threw.

fn no_json() -> CoreError {
    CoreError::Format("SyntaxError: the stored identity is no JSON".into())
}

/// TS `localIsChildAccount` (child-lock.ts) and the house call's check
/// (`childMaxCallParticipants`): `is_child === true` — or, read loosely, any
/// truthy `is_child` — or `accountType === "child"`. Whatever threw is no child.
fn child_flag(io: &Io, loose: bool) -> bool {
    let Some(v) = parsed_or_empty(io) else { return false };
    let Ok(is_child) = member(&v, "is_child") else { return false };
    let child = if loose { is_child.is_some_and(Jv::truthy) } else { is_child == Some(&Jv::Bool(true)) };
    child || v.get("accountType").is_some_and(|t| t.is_str("child"))
}

/// [`child_flag`] for another part of card 2 (the guardian lock's call
/// limit, 3900a).
pub(super) fn child_flag_of(cx: &Context, loose: bool) -> bool {
    child_flag(&Io { cx, wrote: Cell::new(false) }, loose)
}

/// The raw own device id (`ownDeviceId` of the media holders and the media
/// reduce consent, `loadMyDeviceId` of the room tasks): a non-empty text
/// `deviceId`, no healing. The roster's and the aliases' readings ("" for
/// none, trimmed) are this answer on the web.
fn raw_device_id(io: &Io) -> Value {
    let Some(v) = some_text(io.get(&keys::AREGOLAND_IDENTITY)).and_then(|raw| Jv::parse(&raw)) else { return Value::Null };
    match v.get("deviceId") {
        Some(id @ Jv::Str(s)) if !s.is_empty() => id.to_value(),
        _ => Value::Null,
    }
}

/// `buildMyProfileShare`'s name (711, Forgejo #59): a text `displayName`
/// that is no device id — the raw id must never leave as a shared name — else "".
fn share_name(io: &Io) -> Value {
    let name = parsed_or_empty(io).and_then(|v| match member(&v, "displayName") {
        Ok(Some(n @ Jv::Str(s))) if !is_device_id(s) => Some(n.to_value()),
        _ => None,
    });
    name.unwrap_or_else(|| json!(""))
}

/// `loadOwnProfile`'s name: a text `displayName`, else "".
fn name_text(io: &Io) -> Value {
    let name = parsed_or_empty(io).and_then(|v| match member(&v, "displayName") {
        Ok(Some(n @ Jv::Str(_))) => Some(n.to_value()),
        _ => None,
    });
    name.unwrap_or_else(|| json!(""))
}

/// `loadAvatar`'s name from the record: a truthy name that is no device id
/// (448bd/961). A non-text name throws there (`isDeviceId` trims it), and so
/// does a broken record or `null` — the avatar then shows no initials.
fn avatar_name(io: &Io, named: bool) -> Result<Value, CoreError> {
    let v = parsed_or_empty(io).ok_or_else(no_json)?;
    if named {
        return Ok(Value::Null);
    }
    match member(&v, "displayName")? {
        Some(n) if n.truthy() => {
            let n = n.to_value();
            Ok(if device_id_value(&n)? { Value::Null } else { n })
        }
        _ => Ok(Value::Null),
    }
}

/// `applyProfile` (2941d): `{ ...id, displayName }` when the record is an
/// object (an array spreads into its indices) and the name differs. With no
/// record stored the web read `{}` and wrote `{"displayName":…}` — kept.
fn sync_name(io: &Io, name: &Value) -> bool {
    let Some(v) = parsed_or_empty(io) else { return false };
    if !matches!(v, Jv::Obj(_) | Jv::Arr(_)) {
        return false;
    }
    let name = Jv::from_value(name);
    if v.get("displayName").is_some_and(|d| d.strict_eq(&name)) {
        return false;
    }
    let mut o = v.spread();
    o.set("displayName", name);
    io.put(&keys::AREGOLAND_IDENTITY, &Jv::Obj(o).text());
    true
}

/// `clearOwnProfileLocally`'s name half: a real name (text, not empty, no
/// device id) becomes "". `true` = it went (the web then tells the page).
fn clear_synced_name(io: &Io) -> bool {
    let Some(Jv::Obj(mut o)) = io.get(&keys::AREGOLAND_IDENTITY).and_then(|raw| Jv::parse(&raw)) else { return false };
    match o.get("displayName") {
        Some(Jv::Str(n)) if !n.is_empty() && !is_device_id(n) => {}
        _ => return false,
    }
    o.set("displayName", Jv::s(""));
    io.put(&keys::AREGOLAND_IDENTITY, &Jv::Obj(o).text());
    true
}

/// `restoreChildState` (2943 D8): `is_child` from the server's word without
/// any anchor; the guardian LIST only with ids anchored here (834 — a
/// server's word makes nobody a guardian). Nothing written when nothing
/// changes; `true` = written.
fn restore_child(io: &Io, guardians: &[Value], anchors: &[String]) -> bool {
    let Some(raw) = some_text(io.get(&keys::AREGOLAND_IDENTITY)) else { return false };
    // `null.is_child` and a member set on a primitive threw.
    let Some(mut rec) = Jv::parse(&raw).and_then(Rec::of) else { return false };
    let anchored: Vec<&str> = guardians
        .iter()
        .filter_map(Value::as_str)
        .filter(|g| !g.is_empty() && anchors.iter().any(|a| a == g))
        .collect();
    let known: Vec<Jv> = is_arr(rec.get("guardians")).map(|g| g.iter().filter(|x| matches!(x, Jv::Str(_))).cloned().collect()).unwrap_or_default();
    if rec.get("is_child") == Some(&Jv::Bool(true)) && anchored.iter().all(|g| includes(&known, g)) {
        return false;
    }
    rec.set("is_child", Jv::Bool(true));
    if !anchored.is_empty() {
        rec.set("guardians", Jv::Arr(anchored.iter().map(|g| Jv::s(g)).collect()));
    }
    io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
    true
}

/// The child status a proven `auth_ok` names (the web's `use-inbox-listener.ts`
/// auth_ok branch, 287/834/605b/441l; the native app since 4478u). Only on a
/// real difference to the stored `is_child`:
///
/// * the server says no child: the guardians that stood are named back as
///   `grandfather` — the caller anchors them (834: a transient `false`, e.g. a
///   reconnect during a call, would otherwise lose them for good; a real
///   unlink stops the server's claim, so they stay out) — and the record
///   becomes no child (`is_child` false, no `accountType`, no guardians);
///   `lost` is true when it WAS a child before (605b: a freshly linked device
///   has no `is_child` yet, that is no loss) — the caller relocks (441l);
/// * the server says child: only the claimed guardians anchored on this device
///   out of band are taken (S17: the server is a messenger, not the
///   authority); none anchored leaves the record as it is.
fn server_child(io: &Io, is_child: bool, guardians: &[Value], anchors: &[String]) -> Value {
    let Ok(Some(mut rec)) = identity_record(io) else { return json!({ "grandfather": [], "lost": false }) };
    if rec.get("is_child") == Some(&Jv::Bool(is_child)) {
        return json!({ "grandfather": [], "lost": false });
    }
    if !is_child {
        let was = rec.get("is_child") == Some(&Jv::Bool(true));
        let grandfather: Vec<Value> = is_arr(rec.get("guardians"))
            .map(|g| g.iter().filter_map(|x| x.as_str().map(lossy)).filter(|x| !x.is_empty()).map(Value::from).collect())
            .unwrap_or_default();
        rec.set("is_child", Jv::Bool(false));
        rec.remove("accountType");
        rec.set("guardians", Jv::Arr(Vec::new()));
        io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
        return json!({ "grandfather": grandfather, "lost": was });
    }
    let anchored: Vec<Jv> = guardians
        .iter()
        .filter_map(Value::as_str)
        .filter(|g| !g.is_empty() && anchors.iter().any(|a| a == g))
        .map(Jv::s)
        .collect();
    if !anchored.is_empty() {
        rec.set("is_child", Jv::Bool(true));
        rec.set("guardians", Jv::Arr(anchored));
        io.put(&keys::AREGOLAND_IDENTITY, &rec.text());
    }
    json!({ "grandfather": [], "lost": false })
}

/// The demo's `writeDemoGuardians`: `gelesen.guardians = ids` — no `try`
/// there, so a broken record or `null` throws.
fn demo_guardians(io: &Io, ids: &[Value]) -> Result<bool, CoreError> {
    let v = parsed_or_empty(io).ok_or_else(no_json)?;
    let mut rec = Rec::assignable(v, "guardians")?;
    rec.set("guardians", Jv::Arr(ids.iter().map(Jv::from_value).collect()));
    Ok(io.put(&keys::AREGOLAND_IDENTITY, &rec.text()))
}

// ── the part ────────────────────────────────────────────────────────────────

fn trimmed(s: &str) -> String {
    lossy(trim(&u16s(s)))
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let io = Io { cx, wrote: Cell::new(false) };
    let out = match a {
        Action::Load => json!(load(&io)),
        Action::Create(m) => {
            let text = make(cx, &m)?;
            let stored = io.put(&keys::AREGOLAND_IDENTITY, &text);
            json!({ "text": text, "stored": stored })
        }
        Action::Store { text } => json!(io.put(&keys::AREGOLAND_IDENTITY, &text)),
        Action::Stage { hash, text, chain } => {
            let mut o = JsObject::new();
            o.set("hash", Jv::s(&hash));
            o.set("identity", Jv::parse(&text).ok_or_else(|| CoreError::Format("identity: the staged identity is no JSON".into()))?);
            if let Some(c) = chain {
                o.set("attestationChain", Jv::from_value(&c));
            }
            json!(io.put(&keys::AREGOLAND_IDENTITY_LINK_STAGED, &Jv::Obj(o).text()))
        }
        Action::Staged => json!(staged(&io).map(|(_, t)| t)),
        Action::DropStaged => {
            io.drop(&keys::AREGOLAND_IDENTITY_LINK_STAGED);
            Value::Null
        }
        Action::KeepChain { chain } => {
            if chain.is_empty() {
                json!(false)
            } else {
                json!(io.put(&keys::AREGOLAND_PENDING_ATTESTATION, &Value::from(chain).to_string()))
            }
        }
        Action::PendingChain => json!(pending_chain(&io)),
        Action::DropChain => {
            io.drop(&keys::AREGOLAND_PENDING_ATTESTATION);
            Value::Null
        }
        Action::DiscardStaged => {
            let s = staged(&io);
            io.drop(&keys::AREGOLAND_IDENTITY_LINK_STAGED);
            match s {
                Some((id, _)) if id.get("keyType").is_some_and(|k| k.is_str("android-keystore")) => {
                    id.get("keystoreAlias").filter(|a| a.truthy()).map(Jv::to_value).unwrap_or(Value::Null)
                }
                _ => Value::Null,
            }
        }
        Action::SetConfirmed { value } => json!(set_confirmed(&io, value)),
        Action::SetKind { id, named } => json!(set_kind(&io, &id, named)),
        Action::RemoveGuardian { id } => json!(remove_guardian(&io, &id)),
        Action::ServerChild { is_child, guardians, anchors } => server_child(&io, is_child, &guardians, &anchors),
        Action::Recovered { hash, is_child, guardian_ids, anchors } => {
            recovered(&io, &hash, is_child, &guardian_ids, &anchors)?;
            Value::Null
        }
        Action::RecoveredName { profile_name, identity_name } => {
            recovered_name(&io, profile_name.as_ref(), identity_name.as_ref())?;
            Value::Null
        }
        Action::SetName { name } => {
            set_name(&io, name.as_deref());
            Value::Null
        }
        Action::ClearName => {
            clear_name(&io);
            Value::Null
        }
        // TS `saveAlId` (359): mirrors the server's AL-ID; nothing for an
        // empty one or an unchanged one. `true` = written (the page tells).
        Action::SaveAlId { value } => match value {
            Some(Value::String(s)) if !trimmed(&s).is_empty() => {
                if io.get(&keys::AREGOLAND_AL_ID).as_deref() == Some(s.as_str()) {
                    json!(false)
                } else {
                    io.put(&keys::AREGOLAND_AL_ID, &s);
                    json!(true)
                }
            }
            _ => json!(false),
        },
        // TS `setOwnDeviceName`: set when linking or renaming in the list.
        Action::SetDeviceName { name } => {
            let clean = trimmed(name.as_deref().unwrap_or(""));
            if !clean.is_empty() {
                io.put(&keys::AREGOLAND_OWN_DEVICE_NAME, &clean);
            }
            Value::Null
        }
        // 2943: a failed link gives the name before it back.
        Action::RestoreDeviceName { raw } => {
            match raw.filter(|r| !r.is_empty()) {
                Some(r) => {
                    io.put(&keys::AREGOLAND_OWN_DEVICE_NAME, &r);
                }
                None => io.drop(&keys::AREGOLAND_OWN_DEVICE_NAME),
            }
            Value::Null
        }
        Action::Anchor { hash } => {
            let normalized = trimmed(&hash);
            if normalized.is_empty() {
                Value::Null
            } else {
                let stored = io.put(&keys::AREGOLAND_EUDI_HASH, &normalized);
                json!({ "hash": normalized, "stored": stored })
            }
        }
        Action::Record { devices } => json!(record(&io, &devices)),
        Action::CloudMode { device } => json!(cloud_mode(&io, &device)),
        Action::SyncName { name } => json!(sync_name(&io, &name)),
        Action::ClearSyncedName => json!(clear_synced_name(&io)),
        Action::RestoreChild { guardians, anchors } => json!(restore_child(&io, &guardians, &anchors)),
        Action::DemoGuardians { ids } => json!(demo_guardians(&io, &ids)?),
    };
    Ok((out, io.wrote.get()))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    // A question never writes: the web's readers here do not.
    let io = Io { cx, wrote: Cell::new(false) };
    Ok(match q {
        Query::Make(m) => json!(make(cx, &m)?),
        // TS `getVerwalter`: the guardian ids as stored (text).
        Query::Guardians => {
            let list = match identity_record(&io) {
                Ok(Some(rec)) => is_arr(rec.get("guardians")).cloned().unwrap_or_default(),
                _ => Vec::new(),
            };
            json!(Jv::Arr(list).text())
        }
        // TS `hasConfirmedVerwalter` (1346): a missing field reads „yes" — the
        // value only steers the DISPLAY, the server holds the bolt; only an
        // explicit `false` from a proven `auth_ok` closes.
        Query::Confirmed => json!(match parsed_or_empty(&io) {
            None => true,
            Some(v) => !matches!(member(&v, "guardian_confirmed"), Ok(Some(Jv::Bool(false)))),
        }),
        // TS `isVerwalterConfirmedByServer` (1730u): read strictly — where the
        // value IS the bolt (groups, no server behind), a missing field is a
        // no (S10).
        Query::ConfirmedByServer => json!(parsed_or_empty(&io).is_some_and(|v| matches!(member(&v, "guardian_confirmed"), Ok(Some(Jv::Bool(true)))))),
        Query::WasEver { id } => json!(was_ever(&io, &id)),
        // TS `loadAlId`.
        Query::AlId => json!(io.get(&keys::AREGOLAND_AL_ID).filter(|v| !trimmed(v).is_empty())),
        // TS `getOwnDeviceName`'s stored half; `null` → the platform's default.
        Query::DeviceName => json!(io.get(&keys::AREGOLAND_OWN_DEVICE_NAME).map(|s| trimmed(&s)).filter(|s| !s.is_empty())),
        Query::DeviceNameRaw => json!(io.get(&keys::AREGOLAND_OWN_DEVICE_NAME)),
        Query::EudiHash => json!(io.get(&keys::AREGOLAND_EUDI_HASH)),
        Query::Elect { devices } => elect(&devices),
        Query::Order { devices } => Value::Array(order(&devices)),
        // TS `getOwnDeviceOrder`: the cached order, strings only.
        Query::OrderCached => {
            let raw = io.get(&keys::AREGOLAND_OWN_DEVICE_ORDER).unwrap_or_else(|| "[]".into());
            match Jv::parse(&raw) {
                Some(Jv::Arr(a)) => Value::Array(a.iter().filter(|x| matches!(x, Jv::Str(_))).map(Jv::to_value).collect()),
                _ => json!([]),
            }
        }
        // TS `getElectedMainDeviceId`: `null` = never computed (a single device).
        Query::Elected => json!(io.get(&keys::AREGOLAND_ELECTED_MAIN_DEVICE)),
        Query::ChildFlag { loose } => json!(child_flag(&io, loose)),
        Query::DeviceIdRaw => raw_device_id(&io),
        Query::ShareName => share_name(&io),
        Query::NameText => name_text(&io),
        Query::AvatarName { named } => avatar_name(&io, named)?,
    })
}

/// TS `setOwnDeviceName`: the trimmed name, an empty one changes nothing.
/// Shared with the roster part (a renamed own device carries its name here).
/// `true` = written.
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub(super) fn store_device_name(cx: &Context, name: &str) -> bool {
    let clean = trimmed(name);
    if clean.is_empty() {
        return false;
    }
    let _ = cx.store.put(&keys::AREGOLAND_OWN_DEVICE_NAME, clean.as_bytes());
    true
}
