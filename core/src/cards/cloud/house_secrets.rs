//! The house cloud's provider secrets and its bridges (N2, 3835cs, card 10
//! 10.55) — part `houseSecrets`, from the web app's
//! `space-cloud-folder-secret-sync.ts`. Vectors: `house-secrets.json`.
//!
//! ```text
//! aregoland_space_cloud_folder_secrets = JSON [ { id: "<house>:<folder>:<position>", spaceId, folderId, position,
//!                                                 provider, secrets: {…}, config?: {…non-secret…}, updatedAt }, … ]
//! deletion notes in the sync engine's book, pot space_folder_secret
//! ```
//!
//! The secrets of a house folder's storage chain (S3 `secretKey`, WebDAV and
//! NextCloud `password` — the user cloud's table, `secrets.rs`) travel only
//! to the house's BRIDGES: the founder's devices and the delegates whose role
//! the founder still names and whose grant has not run out (the founder's
//! choice is part `houseKeys`' store). Last write wins on `updatedAt`; a
//! fresh choice of this device goes one millisecond after what lies here.
//! A secret that arrives is taken only from a founder device or a bridge, for
//! this device, with a readable record whose stamp is at most 5 minutes ahead
//! (else now). The wrap and unwrap are the cross-owner key part
//! (`crossOwner`); the house record (card 6) comes in as JSON and is read with
//! the roster's two readers, `memberHasDevice` and `memberRoleList`.

use super::house_keys::load_policy;
use super::index::{js_string as idx_string, ts};
use super::secrets::{extract, secret_fields};
use crate::cards::dashboard::{read_local, write_local};
use crate::cards::world::rec::js_string;
use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::store::Store;
use crate::transport::sync::json::{iso, parse_iso};
use crate::transport::sync::tombstones::Tombstones;
use crate::viewmodel::{Context, CoreError};

pub const POT: &str = "space_folder_secret";
pub const CHANGED: &str = "aregoland-space-cloud-folder-secrets-changed";
const MAX_TIME_SKEW_MS: f64 = 5.0 * 60.0 * 1000.0;
/// Providers that need no secret (the desktop slot).
const SECRETLESS: [&str; 1] = ["aregoland-desktop"];

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

fn text(v: Option<&Jv>) -> String {
    lossy(&js_string(v))
}

/// `${spaceId}:${folderId}:${position}`.
pub fn slot_id(space: &Jv, folder: &Jv, position: &Jv) -> String {
    format!("{}:{}:{}", text(Some(space)), text(Some(folder)), text(Some(position)))
}

/// `extractNonSecretConfig`: what is no secret and not empty; none if nothing is left.
pub fn non_secret(provider: &str, config: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Obj(c)) = config else { return None };
    let secret = secret_fields(provider).unwrap_or(&[]);
    let mut out = Jv::obj();
    for (k, v) in c.iter() {
        if secret.contains(&k) || matches!(v, Jv::Null) || v.is_str("") {
            continue;
        }
        out.set(k, v.clone());
    }
    (!out.is_empty()).then_some(Jv::Obj(out))
}

/// `spaceProviderIdentity`: which account a slot points at (no secret in it).
pub fn provider_identity(provider: &str, config: Option<&Jv>) -> String {
    let empty = Jv::Obj(Jv::obj());
    let c = match config {
        Some(c @ Jv::Obj(_)) => c,
        _ => &empty,
    };
    let s = |k: &str| match c.get(k) {
        None | Some(Jv::Null) => String::new(),
        v => text(v),
    };
    match provider {
        "custom-s3" => format!("custom-s3|{}|{}|{}|{}", s("endpoint"), s("region"), s("bucket"), s("accessKey")),
        "webdav" => format!("webdav|{}|{}", s("url"), s("username")),
        _ => {
            let mut keys: Vec<&str> = match c {
                Jv::Obj(o) => o.keys().collect(),
                _ => Vec::new(),
            };
            keys.sort_by(|a, b| crate::jsv::jv::u16s(a).cmp(&crate::jsv::jv::u16s(b)));
            format!("{provider}|{}", keys.iter().map(|k| format!("{k}={}", s(k))).collect::<Vec<_>>().join("&"))
        }
    }
}

/// `findCarrySecret`: the record whose secret this slot keeps — the same
/// account first, else the same position, each only once and of the same provider.
fn find_carry<'a>(existing: &'a [Jv], consumed: &[String], provider: &str, non_secret_cfg: Option<&Jv>, position: &Jv) -> Option<&'a Jv> {
    let want = provider_identity(provider, non_secret_cfg);
    let free = |r: &Jv| !consumed.contains(&text(r.get("id"))) && is(r.get("provider"), provider);
    existing
        .iter()
        .find(|r| free(r) && provider_identity(provider, r.get("config")) == want)
        .or_else(|| existing.iter().find(|r| free(r) && r.get("position").is_some_and(|p| p.strict_eq(position))))
}

/// `planSpaceProviderChainSecrets`: the records to write (reordering
/// included), the ids to drop, the removals the bridges are told.
pub fn plan_chain(space: &Jv, folder: &Jv, existing: &[Jv], input: &[Jv], result: &[Jv], now_iso: &str) -> (Vec<Jv>, Vec<String>, Vec<Jv>) {
    let mut consumed: Vec<String> = Vec::new();
    let mut keep: Vec<String> = Vec::new();
    let mut save = Vec::new();
    for p in result {
        let pos = p.get("position").cloned().unwrap_or(Jv::Null);
        let provider = text(p.get("provider"));
        let id = slot_id(space, folder, &pos);
        let entry = match &pos {
            Jv::Num(n) if n.fract() == 0.0 && *n >= 0.0 && (*n as usize) < input.len() => input.get(*n as usize),
            _ => None,
        };
        let cfg = entry.and_then(|e| e.get("config"));
        let ns = non_secret(&provider, cfg);
        let fresh = extract(&provider, cfg);
        let carried = find_carry(existing, &consumed, &provider, ns.as_ref(), &pos);
        if let Some(m) = carried {
            consumed.push(text(m.get("id")));
        }
        let secrets = fresh
            .or_else(|| carried.and_then(|m| m.get("secrets").cloned()))
            .or_else(|| SECRETLESS.contains(&provider.as_str()).then(|| Jv::Obj(Jv::obj())));
        let Some(secrets) = secrets else { continue };
        keep.push(id.clone());
        let mut r = Jv::obj();
        r.set("id", Jv::s(&id));
        r.set("spaceId", space.clone());
        r.set("folderId", folder.clone());
        r.set("position", pos.clone());
        r.set("provider", Jv::s(&provider));
        r.set("secrets", secrets);
        if let Some(c) = ns.or_else(|| carried.and_then(|m| m.get("config").cloned())) {
            r.set("config", c);
        }
        r.set("updatedAt", Jv::s(now_iso));
        save.push(Jv::Obj(r));
    }
    let mut remove_ids = Vec::new();
    let mut removed = Vec::new();
    for r in existing {
        let id = text(r.get("id"));
        if keep.contains(&id) {
            continue;
        }
        remove_ids.push(id);
        let mut o = Jv::obj();
        o.set("folderId", r.get("folderId").cloned().unwrap_or(Jv::Null));
        o.set("position", r.get("position").cloned().unwrap_or(Jv::Null));
        removed.push(Jv::Obj(o));
    }
    (save, remove_ids, removed)
}

/// `clampToNowIso`: a stamp at most 5 minutes ahead, else now.
fn clamp_iso(ms: f64, now: f64) -> String {
    iso((if ms > now + MAX_TIME_SKEW_MS { now } else { ms }) as i64)
}

// ── the store ───────────────────────────────────────────────────────────────

pub struct Secrets<'a> {
    cx: &'a Context,
    notes: Tombstones,
    pub events: Vec<&'static str>,
}

impl<'a> Secrets<'a> {
    pub fn new(cx: &'a Context) -> Secrets<'a> {
        let store: std::sync::Arc<dyn Store> = cx.store.clone();
        Secrets { cx, notes: Tombstones::new(store), events: Vec::new() }
    }

    /// `readLocalList`.
    pub fn all(&self) -> Vec<Jv> {
        let t = read_local(self.cx, &keys::AREGOLAND_SPACE_CLOUD_FOLDER_SECRETS).unwrap_or_default();
        match Jv::parse(&t) {
            Some(Jv::Arr(a)) if !t.is_empty() => a,
            _ => Vec::new(),
        }
    }

    fn write(&self, list: &[Jv]) -> bool {
        write_local(self.cx, &keys::AREGOLAND_SPACE_CLOUD_FOLDER_SECRETS, &Jv::Arr(list.to_vec()).text())
    }

    fn find(&self, id: &str) -> Option<Jv> {
        self.all().into_iter().find(|r| is(r.get("id"), id))
    }

    /// `internalSave`: last write wins; a note covers; a refused write takes nothing.
    pub fn save(&mut self, record: &Jv) -> bool {
        let id = idx_string(record.get("id"));
        if self.notes.is_resurrection(POT, &id, ts(record.get("updatedAt"))) {
            return false;
        }
        let mut all = self.all();
        match all.iter().position(|r| r.get("id").is_some_and(|x| record.get("id").is_some_and(|y| x.strict_eq(y)))) {
            Some(i) => {
                if ts(all[i].get("updatedAt")) >= ts(record.get("updatedAt")) {
                    return false;
                }
                all[i] = record.clone();
            }
            None => all.push(record.clone()),
        }
        if !self.write(&all) {
            return false;
        }
        let _ = self.notes.clear(POT, &id);
        self.events.push(CHANGED);
        true
    }

    /// `internalRemove`: the note always; the record if it lies here.
    pub fn remove(&mut self, id: &str, at: f64) -> bool {
        let _ = self.notes.mark(POT, id, at, self.cx.clock.now());
        let all = self.all();
        let kept: Vec<Jv> = all.iter().filter(|r| !is(r.get("id"), id)).cloned().collect();
        if kept.len() == all.len() || !self.write(&kept) {
            return false;
        }
        self.events.push(CHANGED);
        true
    }

    /// `saveLocalIntent`: this device's fresh choice lands one millisecond
    /// after what lies here, and lifts the note.
    pub fn save_intent(&mut self, record: &mut Jv) -> bool {
        let id = text(record.get("id"));
        if let Some(e) = self.find(&id) {
            let had = ts(e.get("updatedAt"));
            if had >= ts(record.get("updatedAt")) {
                if let Jv::Obj(o) = record {
                    o.set("updatedAt", Jv::s(&iso((had + 1.0) as i64)));
                }
            }
        }
        let _ = self.notes.clear(POT, &id);
        self.save(record)
    }

    /// `setSpaceFolderProviderSecret`: none without a secret to keep.
    pub fn set(&mut self, space: &str, folder: &str, position: &Jv, provider: &str, config: Option<&Jv>) -> Option<Jv> {
        let secrets = extract(provider, config)?;
        let mut r = Jv::obj();
        r.set("id", Jv::s(&slot_id(&Jv::s(space), &Jv::s(folder), position)));
        r.set("spaceId", Jv::s(space));
        r.set("folderId", Jv::s(folder));
        r.set("position", position.clone());
        r.set("provider", Jv::s(provider));
        r.set("secrets", secrets);
        if let Some(c) = non_secret(provider, config) {
            r.set("config", c);
        }
        r.set("updatedAt", Jv::s(&iso(self.cx.clock.now())));
        let mut rec = Jv::Obj(r);
        self.save_intent(&mut rec).then_some(rec)
    }

    /// `pruneSpaceFolderProviderSecrets`: the folder's slots not kept go.
    pub fn prune(&mut self, space: &str, folder: &str, keep: &[String]) {
        let prefix = format!("{space}:{folder}:");
        for r in self.all() {
            let id = text(r.get("id"));
            if id.starts_with(&prefix) && !keep.contains(&id) {
                self.remove(&id, self.cx.clock.now() as f64);
            }
        }
    }

    /// The secrets of a slot (`getSpaceFolderProviderSecret`).
    pub fn secret(&self, id: &str) -> Option<Jv> {
        self.find(id).and_then(|r| r.get("secrets").cloned())
    }

    /// `{...config, ...secrets}` of a slot (`getSpaceFolderProviderFullConfig`).
    pub fn full_config(&self, id: &str) -> Option<Jv> {
        let r = self.find(id)?;
        let mut o = match r.get("config") {
            Some(c @ Jv::Obj(_)) => c.spread(),
            _ => Jv::obj(),
        };
        if let Some(Jv::Obj(s)) = r.get("secrets") {
            for (k, v) in s.iter() {
                o.set(k, v.clone());
            }
        }
        Some(Jv::Obj(o))
    }

    /// `captureSpaceProviderChainSecretsLocal`: the plan, laid down.
    pub fn capture(&mut self, space: &str, folder: &str, input: &[Jv], result: &[Jv]) -> (Vec<Jv>, Vec<Jv>, Vec<String>) {
        let prefix = format!("{space}:{folder}:");
        let existing: Vec<Jv> = self.all().into_iter().filter(|r| text(r.get("id")).starts_with(&prefix)).collect();
        let (save, remove_ids, removed) = plan_chain(&Jv::s(space), &Jv::s(folder), &existing, input, result, &iso(self.cx.clock.now()));
        let (mut stored, mut not_stored) = (Vec::new(), Vec::new());
        for mut r in save {
            if self.save_intent(&mut r) {
                stored.push(r);
            } else {
                not_stored.push(text(r.get("id")));
            }
        }
        for id in remove_ids {
            self.remove(&id, self.cx.clock.now() as f64);
        }
        (stored, removed, not_stored)
    }
}

// ── the bridges ─────────────────────────────────────────────────────────────

/// `memberHasDevice` (card 6): the member's own device or one of its further devices.
pub(super) fn member_has(m: &Jv, device: &str) -> bool {
    if device.is_empty() {
        return false;
    }
    is(m.get("deviceId"), device)
        || matches!(m.get("memberDevices").and_then(|d| d.get("devices")), Some(Jv::Arr(a)) if a.iter().any(|d| is(d.get("deviceId"), device)))
}

/// `memberRoleList` (card 6): `roles` when given, else `[role]`.
pub(super) fn member_roles(m: &Jv) -> Vec<String> {
    match m.get("roles") {
        Some(Jv::Arr(a)) if !a.is_empty() => a.iter().map(|r| text(Some(r))).collect(),
        _ => match m.get("role") {
            Some(r) if r.truthy() => vec![text(Some(r))],
            _ => Vec::new(),
        },
    }
}

fn members(space: &Jv) -> Vec<Jv> {
    match space.get("members") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// `isFounderDevice`: the founder's own device or one of its further devices.
pub fn founder_device(space: &Jv, device: &str) -> bool {
    let Some(founder) = space.get("founderId").filter(|f| f.truthy()).map(|f| text(Some(f))) else { return false };
    if device.is_empty() {
        return false;
    }
    if founder == device {
        return true;
    }
    members(space).iter().find(|m| member_has(m, &founder)).is_some_and(|m| member_has(m, device))
}

/// `isCurrentBridgeDelegate`: the grant went to it, it is a member, and its role is still named.
fn current_delegate(space: &Jv, policy: &Jv, device: &str) -> bool {
    let issued = matches!(policy.get("issuedDeviceIds"), Some(Jv::Arr(a)) if a.iter().any(|d| d.is_str(device)));
    if !issued {
        return false;
    }
    let Some(m) = members(space).into_iter().find(|m| member_has(m, device)) else { return false };
    let roles = member_roles(&m);
    matches!(policy.get("roles"), Some(Jv::Arr(a)) if a.iter().any(|r| roles.contains(&text(Some(r)))))
}

fn policy_live(policy: &Jv, now: f64) -> bool {
    matches!(policy.get("expiresAt"), Some(Jv::Num(e)) if *e > now)
}

/// `listBridgeDeviceIds`: the founder, then the current delegates (never the server).
pub fn bridges(space: Option<&Jv>, policy: Option<&Jv>, now: f64) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |id: String| {
        if !out.contains(&id) {
            out.push(id);
        }
    };
    if let Some(f) = space.and_then(|s| s.get("founderId")).filter(|f| f.truthy()) {
        add(text(Some(f)));
    }
    if let (Some(s), Some(p)) = (space, policy) {
        if policy_live(p, now) {
            if let Some(Jv::Arr(issued)) = p.get("issuedDeviceIds") {
                for d in issued {
                    let d = text(Some(d));
                    if !d.is_empty() && current_delegate(s, p, &d) {
                        add(d);
                    }
                }
            }
        }
    }
    out.retain(|d| d != "aregoland");
    out
}

/// `isEligibleBridgeRequester`: asked of a founder device by a current delegate.
pub fn eligible(space: Option<&Jv>, policy: Option<&Jv>, requester: &str, me: &str, now: f64) -> bool {
    if requester.is_empty() || requester == "aregoland" || requester == me {
        return false;
    }
    let Some(s) = space.filter(|s| s.get("founderId").is_some_and(Jv::truthy)) else { return false };
    if !founder_device(s, me) {
        return false;
    }
    let Some(p) = policy else { return false };
    policy_live(p, now) && current_delegate(s, p, requester)
}

/// `maySendSecrets`: a founder device or a bridge.
pub fn may_send(space: Option<&Jv>, policy: Option<&Jv>, sender: &str, now: f64) -> bool {
    let Some(s) = space else { return false };
    if sender.is_empty() {
        return false;
    }
    founder_device(s, sender) || bridges(Some(s), policy, now).iter().any(|b| b == sender)
}

/// The stale delegates of `revokeStaleBridges` (asked on a founder device).
pub fn stale(space: Option<&Jv>, policy: Option<&Jv>, me: &str) -> Vec<String> {
    let (Some(s), Some(p)) = (space, policy) else { return Vec::new() };
    if !founder_device(s, me) {
        return Vec::new();
    }
    match p.get("issuedDeviceIds") {
        Some(Jv::Arr(a)) => a.iter().map(|d| text(Some(d))).filter(|d| !d.is_empty() && !current_delegate(s, p, d)).collect(),
        _ => Vec::new(),
    }
}

// ── an arriving message ─────────────────────────────────────────────────────

/// What an arriving secret message is.
pub enum Verdict {
    Drop,
    Request,
    Remove { id: String, at: f64 },
    Upsert { id: String },
}

/// `applyIncomingSpaceFolderProviderSecret` up to the unwrap.
pub fn verdict(message: Option<&Jv>, envelope_space: &str, sender: &str, me: &str, is_member: bool, may_send: bool, now: f64) -> Verdict {
    let Some(m) = message.filter(|m| m.truthy()) else { return Verdict::Drop };
    if !m.get("space_id").is_some_and(Jv::truthy) || envelope_space.is_empty() || !is(m.get("space_id"), envelope_space) {
        return Verdict::Drop;
    }
    if sender.is_empty() || sender == me || !is_member {
        return Verdict::Drop;
    }
    if is(m.get("op"), "request") {
        return Verdict::Request;
    }
    if !is(m.get("recipient_device_id"), me) {
        return Verdict::Drop;
    }
    let Some(folder) = m.get("folder_id").filter(|f| matches!(f, Jv::Str(s) if !s.is_empty())) else { return Verdict::Drop };
    let Some(pos @ Jv::Num(p)) = m.get("position") else { return Verdict::Drop };
    if p.fract() != 0.0 || !p.is_finite() || *p < 0.0 || !may_send {
        return Verdict::Drop;
    }
    let id = slot_id(&Jv::s(envelope_space), folder, pos);
    if is(m.get("op"), "remove") {
        let at = match m.get("set_at") {
            None => None,
            v => parse_iso(&text(v)),
        };
        let at = at.map(|ms| parse_iso(&clamp_iso(ms as f64, now)).unwrap_or(0) as f64).unwrap_or(now);
        return Verdict::Remove { id, at };
    }
    if !matches!(m.get("wrapped_blob"), Some(Jv::Str(s)) if !s.is_empty()) {
        return Verdict::Drop;
    }
    Verdict::Upsert { id }
}

/// The record an unwrapped secret becomes: provider, secrets (an object),
/// config (none or an object), a readable stamp clamped to now.
pub fn record_from_wire(raw: Option<&Jv>, space: &str, folder: &Jv, position: &Jv, now: f64) -> Option<Jv> {
    let r = raw.filter(|r| r.is_obj())?;
    let provider = r.get("provider").filter(|p| matches!(p, Jv::Str(s) if !s.is_empty()))?;
    let secrets = r.get("secrets").filter(|s| s.is_obj())?;
    let config = match r.get("config") {
        None => None,
        Some(c @ Jv::Obj(_)) => Some(c),
        Some(_) => return None,
    };
    let updated = match r.get("updatedAt") {
        Some(Jv::Str(s)) => parse_iso(&lossy(s))? as f64,
        _ => return None,
    };
    let mut o = Jv::obj();
    o.set("id", Jv::s(&slot_id(&Jv::s(space), folder, position)));
    o.set("spaceId", Jv::s(space));
    o.set("folderId", folder.clone());
    o.set("position", position.clone());
    o.set("provider", provider.clone());
    o.set("secrets", secrets.clone());
    if let Some(c) = config {
        o.set("config", c.clone());
    }
    o.set("updatedAt", Jv::s(&clamp_iso(updated, now)));
    Some(Jv::Obj(o))
}

/// Who a distribution goes to: each once, never the sender or the server.
pub fn recipients(ids: &[String], set_by: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        if !id.is_empty() && id != set_by && id != "aregoland" && !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

// ── the part's questions and actions (`{ houseSecrets: … }`) ────────────────

use super::Obj;
use serde_json::{json, Value};

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseSecrets: `{k}` is no JSON"))),
    }
}

fn s(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn list(v: Option<Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

fn texts(v: Vec<Jv>) -> Value {
    Value::String(Jv::Arr(v).text())
}

fn house(m: &mut Obj) -> Result<Option<Jv>, CoreError> {
    Ok(jv(m, "space")?.filter(|s| s.is_obj()))
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let now = cx.clock.now() as f64;
    let st = Secrets::new(cx);
    Ok(match q {
        "slotId" => {
            let (a, b, c) = (jv(m, "spaceId")?.unwrap_or(Jv::Null), jv(m, "folderId")?.unwrap_or(Jv::Null), jv(m, "position")?.unwrap_or(Jv::Null));
            Value::String(slot_id(&a, &b, &c))
        }
        "nonSecret" => {
            let p = s(m, "provider")?;
            non_secret(&p, jv(m, "config")?.as_ref()).map(|c| Value::String(c.text())).unwrap_or(Value::Null)
        }
        "identity" => {
            let p = s(m, "provider")?;
            Value::String(provider_identity(&p, jv(m, "config")?.as_ref()))
        }
        "plan" => {
            let (space, folder) = (jv(m, "spaceId")?.unwrap_or(Jv::Null), jv(m, "folderId")?.unwrap_or(Jv::Null));
            let (existing, input, result) = (list(jv(m, "existing")?), list(jv(m, "input")?), list(jv(m, "result")?));
            let (save, remove_ids, removed) = plan_chain(&space, &folder, &existing, &input, &result, &s(m, "nowIso")?);
            let mut o = Jv::obj();
            o.set("save", Jv::Arr(save));
            o.set("removeIds", Jv::Arr(remove_ids.iter().map(|i| Jv::s(i)).collect()));
            o.set("removed", Jv::Arr(removed));
            Value::String(Jv::Obj(o).text())
        }
        "all" => texts(st.all()),
        "secret" => st.secret(&s(m, "id")?).map(|v| Value::String(v.text())).unwrap_or(Value::Null),
        "fullConfig" => st.full_config(&s(m, "id")?).map(|v| Value::String(v.text())).unwrap_or(Value::Null),
        "bridges" => {
            let space = house(m)?;
            let policy = load_policy(cx, &s(m, "spaceId")?);
            json!(bridges(space.as_ref(), policy.as_ref(), now))
        }
        "founderDevice" => {
            let space = house(m)?;
            let device = s(m, "deviceId")?;
            Value::Bool(space.as_ref().is_some_and(|sp| founder_device(sp, &device)))
        }
        "eligible" => {
            let space = house(m)?;
            let policy = load_policy(cx, &s(m, "spaceId")?);
            let (req, me) = (s(m, "requester")?, s(m, "me")?);
            let at = match m.value("now") {
                Some(Jv::Num(n)) => n,
                _ => now,
            };
            Value::Bool(eligible(space.as_ref(), policy.as_ref(), &req, &me, at))
        }
        "stale" => {
            let space = house(m)?;
            let policy = load_policy(cx, &s(m, "spaceId")?);
            json!(stale(space.as_ref(), policy.as_ref(), &s(m, "me")?))
        }
        "recipients" => {
            let ids = m.strings("ids").map_err(bad)?;
            json!(recipients(&ids, &s(m, "setBy")?))
        }
        "verdict" => {
            let message = jv(m, "message")?;
            let space = house(m)?;
            let (env_space, sender, me) = (s(m, "envelopeSpaceId")?, s(m, "sender")?, s(m, "me")?);
            let member = matches!(m.value("senderIsMember"), Some(Jv::Bool(true)));
            let policy = load_policy(cx, &env_space);
            let may = may_send(space.as_ref(), policy.as_ref(), &sender, now);
            match verdict(message.as_ref(), &env_space, &sender, &me, member, may, now) {
                Verdict::Drop => json!({ "action": "drop" }),
                Verdict::Request => json!({ "action": "request" }),
                Verdict::Remove { id, at } => json!({ "action": "remove", "id": id, "at": crate::jsv::jv::num_value(at) }),
                Verdict::Upsert { id } => json!({ "action": "upsert", "id": id }),
            }
        }
        "fromWire" => {
            let raw = jv(m, "raw")?;
            let (space, folder, position) = (s(m, "spaceId")?, jv(m, "folderId")?.unwrap_or(Jv::Null), jv(m, "position")?.unwrap_or(Jv::Null));
            record_from_wire(raw.as_ref(), &space, &folder, &position, now).map(|r| Value::String(r.text())).unwrap_or(Value::Null)
        }
        // 5201f: the key and rights rules around the parts.
        other => match super::house_rights::query(cx, other, m)? {
            Some(v) => v,
            None => return Err(bad(format!("cloud houseSecrets question: unknown variant `{other}`"))),
        },
    })
}

pub(super) fn act(cx: &Context, op: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let mut st = Secrets::new(cx);
    let now = cx.clock.now() as f64;
    let out = match op {
        "save" => Value::Bool(st.save(&jv(m, "record")?.unwrap_or(Jv::Null))),
        "remove" => {
            let id = s(m, "id")?;
            let at = match m.value("at") {
                Some(Jv::Num(n)) => n,
                _ => now,
            };
            Value::Bool(st.remove(&id, at))
        }
        "set" => {
            let (space, folder, provider) = (s(m, "spaceId")?, s(m, "folderId")?, s(m, "provider")?);
            let position = jv(m, "position")?.unwrap_or(Jv::Null);
            let config = jv(m, "config")?;
            st.set(&space, &folder, &position, &provider, config.as_ref()).map(|r| Value::String(r.text())).unwrap_or(Value::Null)
        }
        "prune" => {
            let (space, folder) = (s(m, "spaceId")?, s(m, "folderId")?);
            st.prune(&space, &folder, &m.strings("keep").map_err(bad)?);
            Value::Null
        }
        "capture" => {
            let (space, folder) = (s(m, "spaceId")?, s(m, "folderId")?);
            let (input, result) = (list(jv(m, "input")?), list(jv(m, "result")?));
            let (stored, removed, not_stored) = st.capture(&space, &folder, &input, &result);
            let mut o = Jv::obj();
            o.set("stored", Jv::Arr(stored));
            o.set("removed", Jv::Arr(removed));
            o.set("notStored", Jv::Arr(not_stored.iter().map(|i| Jv::s(i)).collect()));
            Value::String(Jv::Obj(o).text())
        }
        other => return Err(bad(format!("cloud houseSecrets action: unknown variant `{other}`"))),
    };
    Ok(json!({ "out": out, "events": st.events }))
}
