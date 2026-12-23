//! Card 2, the profiles (cover 4455 piece 5460, N2 3642o): the web app's
//! `profiles.ts` before it ran on the core (1070c multi-profile, 1685 the
//! put-away stand, 2098l orphan stands, 2117 every move lands or goes back,
//! 2941e the own row copy, 2958iw the active entry follows its device, 3301
//! F1/F3/F5/F7/H2b/H5e/H5f the identities beside the page).
//!
//! * **The list as it is read**: a missing, broken or non-list text is no
//!   profile; an entry that is `null` makes the whole list unreadable; every
//!   entry loses the old field `aregolandId`, which fills a missing
//!   `deviceId` — and then the list is written back.
//! * **A profile's values**: the plain key when it is active, else its
//!   put-away stand `__p_<id>__<key>`; an AL-ID only when it is not blank.
//! * **The start**: a list syncs the registry; without one and without an
//!   identity there is none; else the legacy entry „Persönlich", or what the
//!   profile's own row copy says about itself (name, flags, time) when the
//!   copy is this profile's.
//! * **The registry follows a separated profile**: its record from its
//!   stand (its outward name, its picture, its AL-ID — a card set by hand
//!   rules —, its device added, the members carried as they are), put only
//!   when it changed; its keys adopted from its identity and anchor with its
//!   account secret and account key, or only what known keys lack.
//! * **The stands**: their ids by the first `__`, an orphan (a stand the list
//!   does not name) from its row copy or its identity's name, no profile
//!   where no identity lies.
//! * **A switch**: an unknown target refused, an orphan target listed first,
//!   the moves out of and into the active namespace (the device's own keys
//!   and the identity stores stay); the row copy stamped before.
//! * **Joined, created, followed, hidden, forgotten, deleted**: the entry and
//!   the stand of a profile joined from another own device, the entry and
//!   record of one created in place (its AL-ID from the server's answer), the
//!   active entry on its new device id with the record's devices, the hidden
//!   flag, the list without a profile, the stand keys to drop, whether a
//!   delete may go; the main identity put away, a profile's account secret.
//!
//! The web keeps the store's reads and writes, the moves themselves (every
//! copy must land before its source goes), the registry, the key store, the
//! server calls, the keys and signatures. Values cross as JSON text and come
//! back as the JSON text to write.

use serde_json::{json, Value};

use crate::jsv::jv::{type_error, u16s, Jv};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::CoreError;

const PROFILES_KEY: &str = "aregoland_profiles";
const ACTIVE_KEY: &str = "aregoland_active_profile_id";
const PREFIX: &str = "__p_";
const SELF_META_KEY: &str = "aregoland_profile_self_meta";
/// The device's own keys beside the ones other modules own (they come with the question).
const DEVICE_KEYS: &[&str] = &[
    PROFILES_KEY,
    ACTIVE_KEY,
    "aregoland_dark_mode",
    "aregoland_language",
    // 6785: its copy for the notices before the start.
    "aregoland_boot_language",
    // 2944d #5: the reminder plan's owner stays with the device.
    "aregoland_reminder_plan_owner",
    // 3301 (F3): a key pair waiting to be signed into an identity's cluster.
    "aregoland_identity_join_pending",
];

#[derive(Debug, Clone)]
pub enum Query {
    /// `listProfiles`: `{list, write}` — the entries, and the text to write back (`null`: none).
    List { raw: Option<String> },
    /// The store key of a profile's value (active: the plain key).
    At { id: Value, active: Option<String>, key: String },
    /// `getProfileAlId`'s value: `null` when blank.
    AlId { raw: Option<String> },
    /// `ensureProfilesInitialized`: `{do: list|none|legacy, meta?}`.
    Ensure { list: String, current: Option<String>, own: Option<String>, now: String },
    /// `syncIdentityRegistry` for one profile: `{put, order, keys}`.
    Adopt { meta: String, record: Option<String>, keys: Option<String>, al_id: Option<String>, identity: Option<String>, profile: Option<String>, eudi: Option<String>, secret: Option<String>, account_key: Option<String> },
    /// `listProfileStandIds`.
    StandIds { keys: Vec<String> },
    /// `listOrphanProfileSnapshots`: the entries of the stands the list does not name.
    Orphans { list: String, stands: Vec<Value>, now: String },
    /// The moves out of (`out`) or into (`in`) the active namespace: `[[from, to]]`.
    Moves { dir: String, id: String, keys: Vec<String>, owned: Vec<String>, prefixes: Vec<String> },
    /// `switchProfile`: `{unknown}` or `{list, move}`.
    Switch { list: String, active: Option<String>, target: String, identity: Option<String>, own: Option<String>, now: String },
    /// The entry of a profile as text (`stampSelfMeta`), `null` when unlisted.
    SelfMeta { list: String, id: String },
    /// `placeJoinedProfile`: `null` (refused) or `{meta, writes, list}`.
    Join { list: String, active: Option<String>, p: String, now: String },
    /// The list with one more entry.
    Append { list: String, meta: String },
    /// `createSeparatedProfile`'s entry and record: `{meta, record}`.
    Created { name: String, id: String, body: Option<String>, now: String },
    /// `followActiveProfileDevice`: `null` or `{list, meta, deviceIds}`.
    Follow { list: String, active: Option<String>, previous: String, next: String, record: Option<String> },
    /// Where a profile's row copy goes: `{active}` or `{check, key}`.
    Mirror { meta: String, active: Option<String> },
    /// `setProfileHidden`'s list: `{list, meta}` (both `null` when unlisted).
    Hidden { list: String, id: String, hidden: bool },
    /// The list without a profile.
    Without { list: String, id: String },
    /// `forgetProfileHere`: `null` (nothing goes) or the stand's keys to drop.
    Forget { keys: Vec<String>, id: String, active: Option<String> },
    /// `deleteProfile`: `{do: none|active|go, deviceId, separated}`.
    Delete { list: String, active: Option<String>, id: String },
    /// `putAwayMainIdentity`: the store key of the main identity's put-away identity, or `null`.
    Main { list: String, active: Option<String> },
    /// `putAwayMainIdentity`'s identity: the text, or `null` when it is none.
    MainIdentity { raw: Option<String> },
    /// `ensureProfileAccountSecret`: `null`, `{give}` or `{make}`.
    Secret { id: String, active: Option<String>, identity: Option<String>, have: Option<String> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "profiles question")?;
        let out = match q.as_str() {
            "list" => Query::List { raw: m.opt_string("raw")? },
            "at" => Query::At { id: m.required("id")?, active: m.opt_string("active")?, key: m.string("key")? },
            "alId" => Query::AlId { raw: m.opt_string("raw")? },
            "ensure" => Query::Ensure { list: m.string("list")?, current: m.opt_string("current")?, own: m.opt_string("own")?, now: m.string("now")? },
            "adopt" => Query::Adopt {
                meta: m.string("meta")?,
                record: m.opt_string("record")?,
                keys: m.opt_string("keys")?,
                al_id: m.opt_string("alId")?,
                identity: m.opt_string("identity")?,
                profile: m.opt_string("profile")?,
                eudi: m.opt_string("eudi")?,
                secret: m.opt_string("secret")?,
                account_key: m.opt_string("accountKey")?,
            },
            "standIds" => Query::StandIds { keys: m.strings("keys")? },
            "orphans" => Query::Orphans { list: m.string("list")?, stands: m.list("stands")?, now: m.string("now")? },
            "moves" => Query::Moves { dir: m.string("dir")?, id: m.string("id")?, keys: m.strings("keys")?, owned: m.strings("owned")?, prefixes: m.strings("prefixes")? },
            "switch" => Query::Switch { list: m.string("list")?, active: m.opt_string("active")?, target: m.string("target")?, identity: m.opt_string("identity")?, own: m.opt_string("own")?, now: m.string("now")? },
            "self" => Query::SelfMeta { list: m.string("list")?, id: m.string("id")? },
            "join" => Query::Join { list: m.string("list")?, active: m.opt_string("active")?, p: m.string("p")?, now: m.string("now")? },
            "append" => Query::Append { list: m.string("list")?, meta: m.string("meta")? },
            "created" => Query::Created { name: m.string("name")?, id: m.string("id")?, body: m.opt_string("body")?, now: m.string("now")? },
            "follow" => Query::Follow { list: m.string("list")?, active: m.opt_string("active")?, previous: m.string("previous")?, next: m.string("next")?, record: m.opt_string("record")? },
            "mirror" => Query::Mirror { meta: m.string("meta")?, active: m.opt_string("active")? },
            "hidden" => Query::Hidden { list: m.string("list")?, id: m.string("id")?, hidden: m.bool("hidden")? },
            "without" => Query::Without { list: m.string("list")?, id: m.string("id")? },
            "forget" => Query::Forget { keys: m.strings("keys")?, id: m.string("id")?, active: m.opt_string("active")? },
            "delete" => Query::Delete { list: m.string("list")?, active: m.opt_string("active")?, id: m.string("id")? },
            "main" => Query::Main { list: m.string("list")?, active: m.opt_string("active")? },
            "mainIdentity" => Query::MainIdentity { raw: m.opt_string("raw")? },
            "secret" => Query::Secret { id: m.string("id")?, active: m.opt_string("active")?, identity: m.opt_string("identity")?, have: m.opt_string("have")? },
            other => return Err(format!("profiles question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── helpers ─────────────────────────────────────────────────────────────────

/// `try { JSON.parse(raw ?? "null") } catch {}`: `None` where it threw.
fn parse_null(raw: Option<&str>) -> Option<Jv> {
    match raw {
        None => Some(Jv::Null),
        Some(t) => Jv::parse(t),
    }
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `a ?? b` of a member: `undefined` and `null` give way.
fn or_else(v: Option<&Jv>, b: Jv) -> Jv {
    match v {
        None | Some(Jv::Null) => b,
        Some(v) => v.clone(),
    }
}

/// `p.id === id` of an entry.
fn is_id(p: &Jv, id: &str) -> bool {
    p.get("id").is_some_and(|v| v.is_str(id))
}

/// `profileSnapshotPrefix(id)`.
fn stand_prefix(id: &str) -> String {
    format!("{PREFIX}{id}__")
}

/// `String(v)` of an id that is a JSON value.
fn id_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        v => crate::js::js_string(v),
    }
}

/// The normalized list the adapter hands back (written by this part).
fn entries(list: &str) -> Result<Vec<Jv>, CoreError> {
    match Jv::parse(list) {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(CoreError::Format("profiles: the list is no JSON list".into())),
    }
}

fn entry(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("profiles: the entry is no JSON".into()))
}

/// An object literal whose members may be `undefined`: its text and `Object.keys`.
struct Literal(Vec<(&'static str, Option<Jv>)>);

impl Literal {
    fn text(&self) -> String {
        let mut o = JsObject::new();
        for (k, v) in &self.0 {
            if let Some(v) = v {
                o.set(k, v.clone());
            }
        }
        Jv::Obj(o).text()
    }

    fn order(&self) -> Vec<&'static str> {
        self.0.iter().map(|(k, _)| *k).collect()
    }
}

// ── the list as it is read ──────────────────────────────────────────────────

/// `listProfiles`: the normalized entries, and whether the old field moved.
fn list(raw: Option<&str>) -> (Vec<Jv>, bool) {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return (Vec::new(), false) };
    let Some(Jv::Arr(parsed)) = Jv::parse(raw) else { return (Vec::new(), false) };
    let mut migrated = false;
    let mut out = Vec::with_capacity(parsed.len());
    for item in &parsed {
        // `({ aregolandId, ...p })`: destructuring `null` throws — and the catch gives no list.
        if *item == Jv::Null {
            return (Vec::new(), false);
        }
        let mut p = item.spread();
        let old = match item {
            Jv::Obj(_) => p.remove("aregolandId"),
            _ => None,
        };
        if !truthy(p.get("deviceId")) && truthy(old.as_ref()) {
            migrated = true;
            p.set("deviceId", old.expect("truthy"));
        }
        out.push(Jv::Obj(p));
    }
    (out, migrated)
}

// ── the own row copy (2941e) ────────────────────────────────────────────────

#[derive(Default)]
struct SelfMeta {
    name: Option<Jv>,
    separated: bool,
    hidden: bool,
    created_at: Option<Jv>,
}

/// `readSelfMeta(raw, id)`: only a copy of exactly this profile counts.
fn self_meta(raw: Option<&str>, id: &str) -> Option<SelfMeta> {
    let m = Jv::parse(raw.filter(|r| !r.is_empty())?)?;
    if !matches!(m, Jv::Obj(_)) || !is_id(&m, id) {
        return None;
    }
    Some(SelfMeta {
        name: match m.get("name") {
            Some(Jv::Str(s)) if !trim(s).is_empty() => Some(Jv::Str(s.clone())),
            _ => None,
        },
        separated: m.get("isSeparated") == Some(&Jv::Bool(true)),
        hidden: m.get("isHidden") == Some(&Jv::Bool(true)),
        created_at: m.get("createdAt").filter(|v| matches!(v, Jv::Str(_))).cloned(),
    })
}

/// The entry a profile has from what it knows about itself.
fn meta_of(id: &str, own: Option<SelfMeta>, fallback_name: Jv, now: &str) -> Jv {
    let own = own.unwrap_or_default();
    let mut o = JsObject::new();
    o.set("id", Jv::s(id));
    o.set("name", own.name.unwrap_or(fallback_name));
    o.set("deviceId", Jv::s(id));
    o.set("isSeparated", Jv::Bool(own.separated));
    o.set("isHidden", Jv::Bool(own.hidden));
    o.set("createdAt", own.created_at.unwrap_or_else(|| Jv::s(now)));
    Jv::Obj(o)
}

fn ensure(list: &str, current: Option<&str>, own: Option<&str>, now: &str) -> Result<Value, CoreError> {
    if !entries(list)?.is_empty() {
        return Ok(json!({ "do": "list" }));
    }
    let Some(current) = current.filter(|c| !c.is_empty()) else { return Ok(json!({ "do": "none" })) };
    let own = self_meta(own, current);
    let has_name = own.as_ref().is_some_and(|o| o.name.is_some());
    let meta = meta_of(current, own, if has_name { Jv::Null } else { Jv::s("Persönlich") }, now);
    Ok(json!({ "do": "legacy", "meta": meta.text() }))
}

// ── the registry follows a separated profile (3301 F1/F3/H2b) ───────────────

/// `identityRecordOf(meta, before)`.
fn record_of(meta: &Jv, before: Option<&Jv>, al_id: Option<&str>, identity: Option<&str>, profile: Option<&str>) -> Option<Literal> {
    if !truthy(meta.get("isSeparated")) {
        return None;
    }
    let b = |k: &str| before.and_then(|r| r.get(k));
    let mut nickname = or_else(b("nickname"), Jv::s(""));
    let mut avatar = or_else(b("avatar"), Jv::Null);
    // 3301 (U1c): a card the person set rules — a stand never puts its name or picture back.
    let card_set = truthy(b("cardAt"));
    if !card_set {
        if let Some(own) = parse_null(identity) {
            if let Some(Jv::Str(s)) = own.get("displayName") {
                let name = trim(s).to_vec();
                if !name.is_empty() && !meta.get("deviceId").is_some_and(|d| *d == Jv::Str(name.clone())) {
                    nickname = Jv::Str(name);
                }
            }
        }
        if let Some(p) = parse_null(profile) {
            if matches!(p, Jv::Obj(_) | Jv::Arr(_)) {
                avatar = match p.get("avatarBase64") {
                    Some(Jv::Str(s)) if !s.is_empty() => Jv::Str(s.clone()),
                    _ => Jv::Null,
                };
            }
        }
    }
    let device = meta.get("deviceId");
    let known = match (b("deviceIds"), device) {
        (Some(Jv::Arr(ids)), Some(d)) => ids.iter().any(|x| x.strict_eq(d) || matches!((x, d), (Jv::Num(a), Jv::Num(c)) if a.is_nan() && c.is_nan())),
        _ => false,
    };
    let device_ids = if known {
        b("deviceIds").cloned().expect("known")
    } else {
        let mut ids = match b("deviceIds") {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        ids.push(device.cloned().unwrap_or(Jv::Null));
        Jv::Arr(ids)
    };
    let created = match b("createdAt") {
        Some(c) if c.truthy() => Some(c.clone()),
        _ => meta.get("createdAt").cloned(),
    };
    let optional = |k: &'static str| truthy(b(k)).then(|| (k, b(k).cloned()));
    let mut members: Vec<(&'static str, Option<Jv>)> = vec![
        ("id", meta.get("id").cloned()),
        ("deviceIds", Some(device_ids)),
        ("alId", Some(al_id.map(Jv::s).unwrap_or_else(|| or_else(b("alId"), Jv::Null)))),
        ("nickname", Some(nickname)),
        ("avatar", Some(avatar)),
        ("createdAt", created),
        ("hidden", meta.get("isHidden").cloned()),
        ("updatedAt", Some(or_else(b("updatedAt"), Jv::s("")))),
        // 3301 (H5e): carried as it is — else the record was stamped anew at every start.
        ("leftAt", Some(or_else(b("leftAt"), Jv::Null))),
    ];
    members.extend(["cardAt", "fields", "leftPlace", "keptAt"].into_iter().filter_map(optional));
    Some(Literal(members))
}

/// `profileAccountKeyOf`: the account key in a stand, if it is a usable one.
fn account_key_of(raw: Option<&str>) -> Option<Jv> {
    let rec = parse_null(raw)?;
    let (Some(public), Some(private), Some(Jv::Str(_))) = (rec.get("publicKeyJwk"), rec.get("privateKeyJwk"), rec.get("createdAt")) else { return None };
    if !public.truthy() || !private.truthy() || !matches!(private.get("d"), Some(Jv::Str(_))) {
        return None;
    }
    let mut o = JsObject::new();
    o.set("publicKeyJwk", public.clone());
    o.set("privateKeyJwk", private.clone());
    o.set("createdAt", rec.get("createdAt").cloned().expect("checked"));
    Some(Jv::Obj(o))
}

/// `adoptIdentityKeys`: the keys to write, or `None`.
fn keys_of(meta: &Jv, before: Option<&Jv>, identity: Option<&str>, eudi: Option<&str>, secret: Option<&str>, account_key: Option<&str>) -> Option<String> {
    if !truthy(meta.get("isSeparated")) {
        return None;
    }
    let own = parse_null(identity).unwrap_or(Jv::Null);
    let secret = secret.filter(|s| !s.is_empty());
    let account_key = account_key_of(account_key);
    if let Some(before) = before {
        let mut out = before.spread();
        let mut changed = false;
        if !truthy(before.get("accountSecret")) {
            if let Some(s) = secret {
                out.set("accountSecret", Jv::s(s));
                changed = true;
            }
        }
        if !truthy(before.get("accountKey")) {
            if let Some(k) = &account_key {
                out.set("accountKey", k.clone());
                out.set("accountKeyCert", Jv::Null);
                changed = true;
            }
        }
        return changed.then(|| Jv::Obj(out).text());
    }
    let eudi = eudi.filter(|e| !e.is_empty())?;
    if !own.truthy() || !matches!(own.get("deviceId"), Some(Jv::Str(_))) || !truthy(own.get("publicKeyJwk")) || !truthy(own.get("privateKeyJwk")) {
        return None;
    }
    let lit = Literal(vec![
        ("identityId", meta.get("id").cloned()),
        ("deviceId", own.get("deviceId").cloned()),
        ("publicKeyJwk", own.get("publicKeyJwk").cloned()),
        ("privateKeyJwk", own.get("privateKeyJwk").cloned()),
        ("eudiHash", Some(Jv::s(eudi))),
        ("profileRoot", meta.get("id").cloned()),
        ("accountSecret", Some(secret.map(Jv::s).unwrap_or(Jv::Null))),
        ("accountKey", account_key),
    ]);
    Some(lit.text())
}

#[allow(clippy::too_many_arguments)]
fn adopt(meta: &str, record: Option<&str>, keys: Option<&str>, al_id: Option<&str>, identity: Option<&str>, profile: Option<&str>, eudi: Option<&str>, secret: Option<&str>, account_key: Option<&str>) -> Result<Value, CoreError> {
    let meta = entry(meta)?;
    let before = record.map(entry).transpose()?;
    let rec = record_of(&meta, before.as_ref(), al_id, identity, profile);
    // Put only when it differs from the stored record.
    let was = before.as_ref().map_or_else(|| "null".to_string(), Jv::text);
    let (put, order) = match rec {
        Some(r) if r.text() != was => (Value::String(r.text()), json!(r.order())),
        _ => (Value::Null, Value::Null),
    };
    let keys_before = keys.map(entry).transpose()?;
    let keys = keys_of(&meta, keys_before.as_ref(), identity, eudi, secret, account_key);
    Ok(json!({ "put": put, "order": order, "keys": keys }))
}

// ── the stands (1685, 2098l) ────────────────────────────────────────────────

/// `snapshotIds`: every id a stand lies under, by the first `__` after the prefix.
fn stand_ids(keys: &[String]) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for k in keys {
        let Some(rest) = k.strip_prefix(PREFIX) else { continue };
        if let Some(cut) = rest.find("__").filter(|c| *c > 0) {
            let id = &rest[..cut];
            if !ids.iter().any(|x| x == id) {
                ids.push(id.to_string());
            }
        }
    }
    ids
}

/// `orphanMetaFor(id)`: `None` where no identity lies in the stand.
fn orphan_meta(id: &str, identity: Option<&str>, own: Option<&str>, now: &str) -> Result<Option<Jv>, CoreError> {
    let Some(raw) = identity.filter(|r| !r.is_empty()) else { return Ok(None) };
    let name = match Jv::parse(raw) {
        Some(Jv::Null) | None => Jv::s(""),
        Some(v) => or_else(v.get("displayName"), Jv::s("")),
    };
    let own = self_meta(own, id);
    let fallback = if own.as_ref().is_some_and(|o| o.name.is_some()) {
        Jv::Null
    } else {
        match &name {
            Jv::Str(s) if !trim(s).is_empty() => Jv::Str(trim(s).to_vec()),
            Jv::Str(_) => Jv::s("Gefundenes Profil"),
            _ => return Err(type_error("name.trim is not a function")),
        }
    };
    Ok(Some(meta_of(id, own, fallback, now)))
}

fn orphans(list: &str, stands: &[Value], now: &str) -> Result<String, CoreError> {
    let listed = entries(list)?;
    let mut out = Vec::new();
    for s in stands {
        let id = s.get("id").and_then(Value::as_str).ok_or_else(|| CoreError::Format("profiles: a stand without id".into()))?;
        if listed.iter().any(|p| is_id(p, id)) {
            continue;
        }
        if let Some(m) = orphan_meta(id, s.get("identity").and_then(Value::as_str), s.get("own").and_then(Value::as_str), now)? {
            out.push(m);
        }
    }
    Ok(Jv::Arr(out).text())
}

/// `isProfileScopedKey`: an `aregoland_*` key of the profile's namespace.
fn scoped(key: &str, owned: &[String], prefixes: &[String]) -> bool {
    key.starts_with("aregoland_")
        && !DEVICE_KEYS.contains(&key)
        && !owned.iter().any(|o| o == key)
        // 3301 (F3/H2): the identity stores belong to the device.
        && !prefixes.iter().any(|p| key.starts_with(p.as_str()))
}

fn moves(dir: &str, id: &str, keys: &[String], owned: &[String], prefixes: &[String]) -> Result<Value, CoreError> {
    let prefix = stand_prefix(id);
    let out: Vec<Value> = match dir {
        "out" => keys.iter().filter(|k| scoped(k, owned, prefixes)).map(|k| json!([k, format!("{prefix}{k}")])).collect(),
        "in" => keys.iter().filter_map(|k| k.strip_prefix(prefix.as_str()).map(|rest| json!([k, rest]))).collect(),
        other => return Err(CoreError::Format(format!("profiles: no move direction `{other}`"))),
    };
    Ok(Value::Array(out))
}

// ── a switch (2098l, 2117) ──────────────────────────────────────────────────

fn switch(list: &str, active: Option<&str>, target: &str, identity: Option<&str>, own: Option<&str>, now: &str) -> Result<Value, CoreError> {
    let mut profiles = entries(list)?;
    let mut write = Value::Null;
    if !profiles.iter().any(|p| is_id(p, target)) {
        // 2098l: a stand on this device is a put-away profile, not an unknown one.
        let Some(orphan) = orphan_meta(target, identity, own, now)? else { return Ok(json!({ "unknown": true })) };
        profiles.push(orphan);
        write = Value::String(Jv::Arr(profiles).text());
    }
    let moving = active.is_some_and(|a| !a.is_empty() && a != target);
    Ok(json!({ "unknown": false, "list": write, "move": moving }))
}

fn find<'a>(profiles: &'a [Jv], id: &str) -> Option<(usize, &'a Jv)> {
    profiles.iter().enumerate().find(|(_, p)| is_id(p, id))
}

// ── joined, created (3301 F3/H5f) ───────────────────────────────────────────

fn join(list: &str, active: Option<&str>, p: &str, now: &str) -> Result<Value, CoreError> {
    let mut profiles = entries(list)?;
    let p = entry(p)?;
    let id = p.get("identityId").and_then(Jv::as_str).map(crate::jsv::jv::lossy).ok_or_else(|| CoreError::Format("profiles: a joined profile without id".into()))?;
    if find(&profiles, &id).is_some() || active == Some(id.as_str()) {
        return Ok(Value::Null);
    }
    let nickname = p.get("nickname").filter(|n| n.truthy()).cloned();
    let device = p.get("deviceId").cloned().unwrap_or(Jv::Null);
    let mut meta = JsObject::new();
    meta.set("id", Jv::s(&id));
    meta.set("name", nickname.clone().unwrap_or_else(|| Jv::s("Profil")));
    meta.set("deviceId", device.clone());
    meta.set("isSeparated", Jv::Bool(true));
    meta.set("isHidden", Jv::Bool(p.get("hidden") == Some(&Jv::Bool(true))));
    meta.set("createdAt", p.get("createdAt").filter(|c| c.truthy()).cloned().unwrap_or_else(|| Jv::s(now)));
    let meta = Jv::Obj(meta);
    let identity = Literal(vec![
        ("deviceId", Some(device.clone())),
        ("displayName", Some(nickname.unwrap_or(device))),
        ("publicKeyJwk", p.get("publicKeyJwk").cloned()),
        ("privateKeyJwk", p.get("privateKeyJwk").cloned()),
        ("createdAt", Some(Jv::s(now))),
        ("keyMaterial", Some(Jv::s("software"))),
        ("keyType", Some(Jv::s("jwk"))),
    ]);
    let text_of = |k: &str| match p.get(k) {
        Some(Jv::Str(s)) => Value::String(crate::jsv::jv::lossy(s)),
        Some(v) => Value::String(crate::js::js_string(&v.to_value())),
        None => Value::String("undefined".into()),
    };
    let writes = json!([
        ["aregoland_identity", identity.text()],
        ["aregoland_eudi_hash", text_of("eudiHash")],
        ["aregoland_account_secret", text_of("accountSecret")],
        [SELF_META_KEY, meta.text()],
        ["aregoland_device_sync_needs_initial", "1"],
    ]);
    profiles.push(meta.clone());
    Ok(json!({ "meta": meta.text(), "writes": writes, "list": Jv::Arr(profiles).text() }))
}

fn append(list: &str, meta: &str) -> Result<String, CoreError> {
    let mut profiles = entries(list)?;
    profiles.push(entry(meta)?);
    Ok(Jv::Arr(profiles).text())
}

fn created(name: &str, id: &str, body: Option<&str>, now: &str) -> Value {
    let trimmed = trim(&u16s(name)).to_vec();
    let name = if trimmed.is_empty() { u16s("Neues Profil") } else { trimmed };
    // The server's AL-ID when its answer carries a non-blank one.
    let al_id = match body.and_then(Jv::parse).as_ref().and_then(|b| b.get("al_id")) {
        Some(Jv::Str(s)) if !trim(s).is_empty() => Jv::Str(s.clone()),
        _ => Jv::Null,
    };
    let mut meta = JsObject::new();
    meta.set("id", Jv::s(id));
    meta.set("name", Jv::Str(name.clone()));
    meta.set("deviceId", Jv::s(id));
    meta.set("isSeparated", Jv::Bool(true));
    meta.set("isHidden", Jv::Bool(false));
    meta.set("createdAt", Jv::s(now));
    let mut record = JsObject::new();
    record.set("id", Jv::s(id));
    record.set("deviceIds", Jv::Arr(vec![Jv::s(id)]));
    record.set("alId", al_id);
    record.set("nickname", Jv::Str(name));
    record.set("avatar", Jv::Null);
    record.set("createdAt", Jv::s(now));
    record.set("hidden", Jv::Bool(false));
    json!({ "meta": Jv::Obj(meta).text(), "record": Jv::Obj(record).text() })
}

// ── followed, hidden, forgotten, deleted ────────────────────────────────────

fn follow(list: &str, active: Option<&str>, previous: &str, next: &str, record: Option<&str>) -> Result<Value, CoreError> {
    if previous.is_empty() || next.is_empty() || previous == next {
        return Ok(Value::Null);
    }
    let mut profiles = entries(list)?;
    let Some(active) = active else { return Ok(Value::Null) };
    let Some(i) = profiles.iter().position(|p| is_id(p, active) && p.get("deviceId").is_some_and(|d| d.is_str(previous))) else { return Ok(Value::Null) };
    let mut own = profiles[i].spread();
    own.set("deviceId", Jv::s(next));
    let meta = Jv::Obj(own);
    profiles[i] = meta.clone();
    // 3301: the identity now stands under the new id, not the dead one.
    let device_ids = match record.map(entry).transpose()? {
        Some(r) => {
            let mut ids: Vec<Jv> = match r.get("deviceIds") {
                Some(Jv::Arr(a)) => a.iter().filter(|d| !d.is_str(previous) && !d.is_str(next)).cloned().collect(),
                _ => return Err(type_error("record.deviceIds.filter is not a function")),
            };
            ids.push(Jv::s(next));
            Value::String(Jv::Arr(ids).text())
        }
        None => Value::Null,
    };
    Ok(json!({ "list": Jv::Arr(profiles).text(), "meta": meta.text(), "deviceIds": device_ids }))
}

/// `mirrorMetaIntoSnapshot`: the active namespace, or the stand when one lies there.
fn mirror(meta: &str, active: Option<&str>) -> Result<Value, CoreError> {
    let meta = entry(meta)?;
    let id = match meta.get("id") {
        Some(Jv::Str(s)) => crate::jsv::jv::lossy(s),
        Some(v) => crate::js::js_string(&v.to_value()),
        None => "undefined".into(),
    };
    if meta.get("id").is_some_and(|v| active.is_some_and(|a| v.is_str(a))) {
        return Ok(json!({ "active": true }));
    }
    let prefix = stand_prefix(&id);
    Ok(json!({ "active": false, "check": format!("{prefix}aregoland_identity"), "key": format!("{prefix}{SELF_META_KEY}") }))
}

fn hidden(list: &str, id: &str, hidden: bool) -> Result<Value, CoreError> {
    let mut profiles = entries(list)?;
    let Some((i, _)) = find(&profiles, id) else { return Ok(json!({ "list": null, "meta": null })) };
    let mut p = profiles[i].spread();
    p.set("isHidden", Jv::Bool(hidden));
    profiles[i] = Jv::Obj(p);
    Ok(json!({ "list": Jv::Arr(profiles.clone()).text(), "meta": profiles[i].text() }))
}

fn without(list: &str, id: &str) -> Result<String, CoreError> {
    let profiles: Vec<Jv> = entries(list)?.into_iter().filter(|p| !is_id(p, id)).collect();
    Ok(Jv::Arr(profiles).text())
}

fn forget(keys: &[String], id: &str, active: Option<&str>) -> Value {
    if id.is_empty() || active == Some(id) {
        return Value::Null;
    }
    let prefix = stand_prefix(id);
    json!(keys.iter().filter(|k| k.starts_with(&prefix)).collect::<Vec<_>>())
}

fn delete(list: &str, active: Option<&str>, id: &str) -> Result<Value, CoreError> {
    let profiles = entries(list)?;
    let Some((_, target)) = find(&profiles, id) else { return Ok(json!({ "do": "none" })) };
    if active == Some(id) {
        return Ok(json!({ "do": "active" }));
    }
    Ok(json!({ "do": "go", "deviceId": target.get("deviceId").map(Jv::to_value), "separated": truthy(target.get("isSeparated")) }))
}

fn main_key(list: &str, active: Option<&str>) -> Result<Value, CoreError> {
    let profiles = entries(list)?;
    let Some(main) = profiles.iter().find(|p| !truthy(p.get("isSeparated"))) else { return Ok(Value::Null) };
    if main.get("id").is_some_and(|v| active.is_some_and(|a| v.is_str(a))) {
        return Ok(Value::Null);
    }
    let id = match main.get("id") {
        Some(Jv::Str(s)) => crate::jsv::jv::lossy(s),
        Some(v) => crate::js::js_string(&v.to_value()),
        None => "undefined".into(),
    };
    Ok(json!(format!("{}aregoland_identity", stand_prefix(&id))))
}

fn main_identity(raw: Option<&str>) -> Value {
    match parse_null(raw) {
        Some(v) if v.truthy() && matches!(v.get("deviceId"), Some(Jv::Str(_))) && truthy(v.get("publicKeyJwk")) => json!(v.text()),
        _ => Value::Null,
    }
}

fn secret(id: &str, active: Option<&str>, identity: Option<&str>, have: Option<&str>) -> Value {
    if id.is_empty() || active == Some(id) || identity.is_none() {
        return Value::Null;
    }
    match have.filter(|h| !h.is_empty()) {
        Some(h) => json!({ "give": h }),
        None => json!({ "make": true }),
    }
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::List { raw } => {
            let (l, migrated) = list(raw.as_deref());
            let text = Jv::Arr(l).text();
            json!({ "list": text, "write": migrated.then_some(&text) })
        }
        Query::At { id, active, key } => {
            let id = id_text(&id);
            json!(if active.as_deref() == Some(id.as_str()) { key } else { format!("{}{key}", stand_prefix(&id)) })
        }
        Query::AlId { raw } => match raw {
            Some(v) if !trim(&u16s(&v)).is_empty() => json!(v),
            _ => Value::Null,
        },
        Query::Ensure { list, current, own, now } => ensure(&list, current.as_deref(), own.as_deref(), &now)?,
        Query::Adopt { meta, record, keys, al_id, identity, profile, eudi, secret, account_key } => {
            adopt(&meta, record.as_deref(), keys.as_deref(), al_id.as_deref(), identity.as_deref(), profile.as_deref(), eudi.as_deref(), secret.as_deref(), account_key.as_deref())?
        }
        Query::StandIds { keys } => json!(stand_ids(&keys)),
        Query::Orphans { list, stands, now } => json!(orphans(&list, &stands, &now)?),
        Query::Moves { dir, id, keys, owned, prefixes } => moves(&dir, &id, &keys, &owned, &prefixes)?,
        Query::Switch { list, active, target, identity, own, now } => switch(&list, active.as_deref(), &target, identity.as_deref(), own.as_deref(), &now)?,
        Query::SelfMeta { list, id } => {
            let profiles = entries(&list)?;
            find(&profiles, &id).map_or(Value::Null, |(_, p)| json!(p.text()))
        }
        Query::Join { list, active, p, now } => join(&list, active.as_deref(), &p, &now)?,
        Query::Append { list, meta } => json!(append(&list, &meta)?),
        Query::Created { name, id, body, now } => created(&name, &id, body.as_deref(), &now),
        Query::Follow { list, active, previous, next, record } => follow(&list, active.as_deref(), &previous, &next, record.as_deref())?,
        Query::Mirror { meta, active } => mirror(&meta, active.as_deref())?,
        Query::Hidden { list, id, hidden: h } => hidden(&list, &id, h)?,
        Query::Without { list, id } => json!(without(&list, &id)?),
        Query::Forget { keys, id, active } => forget(&keys, &id, active.as_deref()),
        Query::Delete { list, active, id } => delete(&list, active.as_deref(), &id)?,
        Query::Main { list, active } => main_key(&list, active.as_deref())?,
        Query::MainIdentity { raw } => main_identity(raw.as_deref()),
        Query::Secret { id, active, identity, have } => secret(&id, active.as_deref(), identity.as_deref(), have.as_deref()),
    })
}
