//! The guardian relations card 4 owns, moved into the core from
//! `guardian-anchors(-read).ts`, `guardian-grant-ledger.ts`,
//! `guardian-notify-tier.ts` and `guardian-children.ts` (3882z):
//!
//! * the witnessed guardian anchors `aregoland_guardian_anchors` (4.78/4.105,
//!   834) — a PERMISSION, read past the shelf: an anchor the store refused
//!   unlocks nothing (1409z); grows only, removed only for a link that never
//!   came about (2943 D14);
//! * the replay ledger `aregoland_guardian_grant_ledger` (4.9, 835): per
//!   subject the newest guardian stand taken; an older one is a replay, the
//!   same one passes again (the receipt repeats), an unreadable time proves
//!   nothing, no ledger written means no admission (1409m);
//! * the notify tier (4.38/4.68, 873s/3023): from a child level of 12 nothing
//!   goes to the guardians, below a wake; the stricter of the stored and the
//!   server-confirmed level counts (2943 D8);
//! * the guardian's children cache `aregoland_linked_children` and child
//!   profiles `aregoland_child_profiles` (4.9, 1158f/368i): the server list
//!   merged with every name kept that the server no longer sends (448bd,
//!   1042a, never the device id, 1101a), across all devices of a child
//!   (1347a); profiles written and merged last-write-wins; names re-applied;
//!   one entry per child PERSON (941); the name a guardian gave (3329as).
//!
//! What stays on the web: the anchors' and profiles' distributor pots and the
//! change events; the alias memory of a child's devices (card 11, asked for
//! per call: `aliases`), the shared profiles (handed in), the two levels of
//! the tier (card 0's core, handed in), the language file's placeholder for a
//! nameless child.

use serde_json::{json, Value};

use super::js;
use crate::doors::keys;
use crate::formats::account::is_device_id;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// `SELF_DETERMINATION_FSK` (card 0, `child-lock.ts`): from 12 a child decides itself.
pub const SELF_DETERMINATION_FSK: f64 = 12.0;

#[derive(Debug, Clone)]
pub enum FamilyAction {
    AddAnchor { id: String, now: f64 },
    RevokeAnchor { id: String, guardian: bool },
    /// An own device's anchor from the pot `guardian_anchor`, with its own time (4476el).
    TakeAnchor { entry: String },
    Admit { subject: String, ts: String },
    /// `writeChildProfileEntry(id, patch)` — the patch as JSON text with its `Object.keys`.
    WriteProfile { id: String, patch: String, keys: Option<Vec<String>>, now: f64 },
    MergeProfile { id: String, entry: String },
    RemoveProfile { id: String },
    /// `reapplyChildProfilesToCache` — aliases per child (JSON text).
    ReapplyProfiles { aliases: String },
    /// `reapplyChildOwnNamesToCache`.
    ReapplyOwn { aliases: String, shared: String, me: Option<String> },
    /// `saveLinkedChildrenFromServer(raw)`.
    SaveServer { raw: String, aliases: String, shared: String, me: Option<String> },
    RemoveChild { id: String },
}

#[derive(Debug, Clone)]
pub enum FamilyQuery {
    Anchors {},
    Anchored { id: String },
    Subject { kind: String, id: String },
    Tier { local: Option<f64>, server: Option<f64> },
    Children {},
    Profiles {},
    /// `getChildProfile(id, hint)` — the aliases as card 11 answered them.
    Profile { id: String, aliases: String },
    Persons {},
    IsMine { id: String },
    SelfDetermined { id: String },
    /// `ownChildGivenName(deviceId)` — aliases per child without hint.
    GivenName { id: String, aliases: String },
    /// `getChildDisplayName(id)` without the placeholder.
    DisplayName { id: String },
    /// `childOwnName(id, hint)`.
    OwnName { id: String, aliases: String, shared: String, al_id: Option<String>, me: Option<String> },
}

fn obj(pairs: &[(&str, Option<Jv>)]) -> Jv {
    let mut o = js::Lit::new();
    for (k, v) in pairs {
        o.set(k, v.clone());
    }
    js::lit_jv(&o)
}

/// `a > b` of two JavaScript values (texts compare, else as numbers).
fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x > y,
        _ => js::number(a) > js::number(b),
    }
}

/// `a >= b` of two JavaScript values.
fn ge(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x >= y,
        _ => js::number(a) >= js::number(b),
    }
}

/// `x ?? ''`.
fn or_empty(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::s(""),
        Some(x) => x.clone(),
    }
}

/// `v?.trim()`: a text trimmed, nothing for `null`/`undefined`, anything else throws.
fn trimmed(v: Option<&Jv>) -> Result<Option<Vec<u16>>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Str(s)) => Ok(Some(js::trim(s))),
        Some(_) => Err(js::type_err()),
    }
}

/// `[a, b].filter(Boolean).join(' ').trim()`.
fn full_name(a: Option<&Jv>, b: Option<&Jv>) -> Vec<u16> {
    let parts: Vec<String> = [a, b].into_iter().flatten().filter(|v| v.truthy()).map(|v| js::key_of(Some(v))).collect();
    js::trim(&parts.join(" ").encode_utf16().collect::<Vec<u16>>())
}

/// A map handed in as JSON text: `{id: [aliases]}`.
fn alias_map(text: &str) -> Result<Jv, CoreError> {
    js::parse(text)
}

fn aliases_of(map: &Jv, id: &str) -> Vec<Jv> {
    match map.get(id) {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

// ── anchors ─────────────────────────────────────────────────────────────────

/// The anchors that count: a permission, so only what the store really holds.
fn anchors(cx: &Context) -> Vec<Jv> {
    anchor_list(js::committed(cx, &keys::AREGOLAND_GUARDIAN_ANCHORS))
}

/// The anchors a save builds on, with a refused write waiting on the shelf
/// (6912): built on the stored ones alone, an add would drop the shelved
/// anchor, and a revoke would miss it — it came into force once there was room.
fn anchors_to_save(cx: &Context) -> Vec<Jv> {
    anchor_list(js::read(cx, &keys::AREGOLAND_GUARDIAN_ANCHORS))
}

fn anchor_list(raw: Option<String>) -> Vec<Jv> {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return Vec::new() };
    match js::parse_stored(&raw) {
        Some(Jv::Arr(a)) => a.into_iter().filter(|x| x.truthy() && matches!(x.get("id"), Some(Jv::Str(_)))).collect(),
        _ => Vec::new(),
    }
}

fn anchored(cx: &Context, id: &str) -> bool {
    !id.is_empty() && anchors(cx).iter().any(|a| js::is_text(a.get("id"), id))
}

// ── the grant ledger ────────────────────────────────────────────────────────

/// The ledger: own members with a finite number; anything else is `{}`.
fn ledger(cx: &Context) -> Jv {
    ledger_of(js::committed(cx, &keys::AREGOLAND_GUARDIAN_GRANT_LEDGER))
}

/// The ledger a save builds on, with a refused write waiting on the shelf
/// (6916): else the next order drops the time of the one before.
fn ledger_to_save(cx: &Context) -> Jv {
    ledger_of(js::read(cx, &keys::AREGOLAND_GUARDIAN_GRANT_LEDGER))
}

fn ledger_of(raw: Option<String>) -> Jv {
    let mut out = crate::js::JsObject::new();
    if let Some(Jv::Obj(o)) = raw.filter(|r| !r.is_empty()).and_then(|r| js::parse_stored(&r)) {
        for (k, v) in o.iter() {
            if matches!(v, Jv::Num(n) if n.is_finite()) {
                out.set(k, v.clone());
            }
        }
    }
    Jv::Obj(out)
}

pub(crate) fn admit(cx: &Context, subject: &str, ts: &str) -> Result<bool, CoreError> {
    let Some(incoming) = js::date_ms(Some(&Jv::s(ts))).filter(|n| n.is_finite()) else { return Ok(false) };
    let mut book = ledger_to_save(cx);
    // An order older than one the full store refused is old all the same.
    if matches!(book.get(subject), Some(Jv::Num(s)) if incoming < *s) {
        return Ok(false);
    }
    // Only a stored time says „already admitted": the refused one is written again.
    let held = ledger(cx);
    let stored = held.get(subject).cloned();
    // A prototype's name answers a function: never older, never written.
    if stored.is_none() && js::has_in(&held, subject)? {
        return Ok(true);
    }
    if let Some(Jv::Num(s)) = &stored {
        if incoming < *s {
            return Ok(false);
        }
    }
    let newer = match &stored {
        None => true,
        Some(Jv::Num(s)) => incoming > *s,
        _ => false,
    };
    if newer {
        js::set_member(&mut book, subject, Jv::Num(incoming))?;
        if !js::write(cx, &keys::AREGOLAND_GUARDIAN_GRANT_LEDGER, &book.text()) {
            return Ok(false);
        }
    }
    Ok(true)
}

// ── children and profiles ───────────────────────────────────────────────────

/// `loadLinkedChildren()`: with a refused write, rows with a text id and name.
pub(crate) fn children(cx: &Context) -> Vec<Jv> {
    let Some(raw) = js::read(cx, &keys::AREGOLAND_LINKED_CHILDREN).filter(|r| !r.is_empty()) else { return Vec::new() };
    match js::parse_stored(&raw) {
        Some(Jv::Arr(a)) => a.into_iter().filter(|c| c.truthy() && matches!(c.get("childId"), Some(Jv::Str(_))) && matches!(c.get("displayName"), Some(Jv::Str(_)))).collect(),
        _ => Vec::new(),
    }
}

/// `loadChildProfiles()`: through the shelf; only an object is a map.
pub(crate) fn profiles(cx: &Context) -> Jv {
    match js::read(cx, &keys::AREGOLAND_CHILD_PROFILES).filter(|r| !r.is_empty()).and_then(|r| js::parse_stored(&r)) {
        Some(o @ Jv::Obj(_)) => o,
        _ => Jv::Obj(Default::default()),
    }
}

/// The write and its text — the adapter asks the shelf whether it holds it (`placeLocal`).
fn save_profiles(cx: &Context, map: &Jv) -> Value {
    let text = map.text();
    json!({ "stored": js::write(cx, &keys::AREGOLAND_CHILD_PROFILES, &text), "text": text })
}

fn profile_of(map: &Jv, id: &str, aliases: &[Jv]) -> Result<Option<Jv>, CoreError> {
    if let Some(d) = js::index(Some(map), id)?.filter(|v| v.truthy()) {
        return Ok(Some(d));
    }
    let mut best: Option<Jv> = None;
    for a in aliases {
        let Some(e) = js::index(Some(map), &js::key_of(Some(a)))?.filter(|v| v.truthy()) else { continue };
        let newer = match &best {
            None => true,
            Some(b) => gt(Some(&or_empty(e.get("updatedAt"))), Some(&or_empty(b.get("updatedAt")))),
        };
        if newer {
            best = Some(e);
        }
    }
    Ok(best)
}

/// `deriveProfileName(p)`: the nickname, else first and last name.
fn profile_name(p: &Jv) -> Result<Vec<u16>, CoreError> {
    let nick = trimmed(p.get("nickname"))?.filter(|n| !n.is_empty());
    Ok(js::trim(&nick.unwrap_or_else(|| full_name(p.get("firstName"), p.get("lastName")))))
}

fn contacts(cx: &Context, me: Option<&str>) -> Result<Vec<Jv>, CoreError> {
    let (list, heal) = super::contacts::list(cx, me);
    // `loadContacts()`: a stored device id as name is healed once, written as the web did.
    if heal {
        super::contacts::act(cx, super::contacts::ContactsAction::Heal {})?;
    }
    Ok(list)
}

/// `childOwnName(id, hint)`: the name the child gave itself, under any of its devices.
fn own_name(cx: &Context, aliases: &[Jv], shared: &Jv, al_id: Option<&Jv>, me: Option<&str>) -> Result<Vec<u16>, CoreError> {
    let list = contacts(cx, me)?;
    for id in aliases {
        let id = js::key_of(Some(id));
        let sp = match js::index(Some(shared), &id)? {
            None | Some(Jv::Null) => None,
            Some(v) => Some(v),
        };
        let member = |k: &str| sp.as_ref().and_then(|s| js::index(Some(s), k).ok().flatten());
        let contact = list.iter().find(|c| js::is_text(c.get("deviceId"), &id)).and_then(|c| c.get("displayName").cloned());
        for raw in [member("displayName"), member("nickname"), contact] {
            let name = trimmed(raw.as_ref())?.unwrap_or_default();
            // `name !== hint?.alId?.trim()` — read only when a name stands.
            if !name.is_empty() && !is_device_id(&lossy(&name)) && trimmed(al_id)?.as_ref() != Some(&name) {
                return Ok(name);
            }
        }
    }
    Ok(Vec::new())
}

fn write_children(cx: &Context, list: &[Jv]) {
    js::write(cx, &keys::AREGOLAND_LINKED_CHILDREN, &Jv::Arr(list.to_vec()).text());
}

/// `echterName(c)`: a name that is no fallback (not the device id, not the AL-ID).
fn real_name(c: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    let Some(c) = c else { return Ok(None) };
    let dn = c.get("displayName");
    if trimmed(dn)?.is_some_and(|t| !t.is_empty()) && !js::same(dn, c.get("childId")) && !js::same(dn, c.get("alId")) {
        return Ok(dn.cloned());
    }
    Ok(None)
}

/// `x ?? y ?? …` over members.
fn first_set(vals: &[Option<Jv>]) -> Option<Jv> {
    vals.iter().find(|v| !matches!(v, None | Some(Jv::Null))).cloned().flatten()
}

fn save_server(cx: &Context, raw: &Jv, aliases: &Jv, shared: &Jv, me: Option<&str>) -> Result<Value, CoreError> {
    let Jv::Arr(rows) = raw else {
        js::write(cx, &keys::AREGOLAND_LINKED_CHILDREN, "[]");
        return Ok(json!({ "cleaned": null }));
    };
    let previous = children(cx);
    let find = |id: &str| previous.iter().find(|c| js::is_text(c.get("childId"), id)).cloned();
    let map = profiles(cx);
    let mut cleaned = Vec::new();
    for r in rows {
        if !r.truthy() {
            continue;
        }
        let Some(Jv::Str(cid)) = r.get("child_id") else { continue };
        if cid.is_empty() {
            continue;
        }
        let child_id = lossy(cid);
        let al = aliases_of(aliases, &child_id);
        let prev = find(&child_id);
        let siblings: Vec<Jv> = al.iter().filter(|a| !js::is_text(Some(a), &child_id)).filter_map(|a| find(&js::key_of(Some(a)))).collect();
        // The server's own name: nickname, else first and last, else its display name.
        let server_name = {
            let nick = trimmed(r.get("nickname"))?.filter(|n| !n.is_empty());
            let full = full_name(r.get("firstName"), r.get("lastName"));
            match nick {
                Some(n) => n,
                None if !full.is_empty() => full,
                None => trimmed(r.get("displayName"))?.unwrap_or_default(),
            }
        };
        let profile = profile_of(&map, &child_id, &al)?;
        let profile_name = match &profile {
            Some(p) => profile_name(p)?,
            None => Vec::new(),
        };
        // `echterName(prev) || geschwister.map(echterName).find(Boolean)` — every sibling is read.
        let mut prev_real = real_name(prev.as_ref())?;
        if prev_real.is_none() {
            let names = siblings.iter().map(|s| real_name(Some(s))).collect::<Result<Vec<_>, _>>()?;
            prev_real = names.into_iter().flatten().find(|n| n.truthy());
        }
        let sibling_al = siblings.iter().filter_map(|s| s.get("alId").filter(|v| v.truthy()).cloned()).next();
        let own = own_name(cx, &al, shared, r.get("al_id"), me)?;
        let pick = |v: Option<Jv>| v.filter(|x| x.truthy());
        let name = [
            Some(Jv::Str(server_name)),
            Some(Jv::Str(profile_name)),
            Some(Jv::Str(own)),
            prev_real.clone(),
            r.get("al_id").cloned(),
            prev.as_ref().and_then(|p| p.get("alId").cloned()),
            sibling_al.clone(),
        ]
        .into_iter()
        .find_map(pick)
        .unwrap_or(Jv::s(""));
        let pf = |k: &str| profile.as_ref().and_then(|p| p.get(k).cloned());
        let pv = |k: &str| prev.as_ref().and_then(|p| p.get(k).cloned());
        cleaned.push(obj(&[
            ("childId", Some(Jv::Str(cid.clone()))),
            ("displayName", Some(name)),
            ("firstName", first_set(&[r.get("firstName").cloned(), pf("firstName"), pv("firstName")])),
            ("lastName", first_set(&[r.get("lastName").cloned(), pf("lastName"), pv("lastName")])),
            ("nickname", first_set(&[r.get("nickname").cloned(), pf("nickname"), pv("nickname")])),
            ("alId", Some(first_set(&[r.get("al_id").cloned(), pv("alId"), sibling_al.clone()]).unwrap_or(Jv::Null))),
            ("fsk_stufe", match r.get("fsk_stufe") {
                Some(n @ Jv::Num(_)) => Some(n.clone()),
                _ => pv("fsk_stufe"),
            }),
            ("groupId", Some(first_set(&[r.get("group_id").cloned(), pv("groupId")]).unwrap_or(Jv::Null))),
        ]));
    }
    write_children(cx, &cleaned);
    Ok(json!({ "cleaned": Jv::Arr(cleaned).text() }))
}

/// `firstFilled(rows, pick)`: the first trimmed, non-empty value.
fn first_filled(rows: &[&Jv], pick: impl Fn(&Jv) -> Option<Jv>) -> Result<Option<Jv>, CoreError> {
    for r in rows {
        if let Some(t) = trimmed(pick(r).as_ref())?.filter(|t| !t.is_empty()) {
            return Ok(Some(Jv::Str(t)));
        }
    }
    Ok(None)
}

/// `hasRealName(c)`.
fn has_real_name(c: &Jv) -> Result<bool, CoreError> {
    let Some(n) = trimmed(c.get("displayName"))?.filter(|n| !n.is_empty()) else { return Ok(false) };
    let al = trimmed(Some(&or_empty(c.get("alId"))))?.unwrap_or_default();
    Ok(!js::is_text(c.get("childId"), &lossy(&n)) && n != al)
}

/// `loadLinkedChildPersons()`: one entry per child, by its group.
pub(crate) fn persons(cx: &Context) -> Result<Jv, CoreError> {
    let rows = children(cx);
    let mut groups: Vec<(Jv, Vec<&Jv>)> = Vec::new();
    for c in &rows {
        if !js::truthy(c.get("childId")) {
            continue;
        }
        let key = match c.get("groupId") {
            None | Some(Jv::Null) => c.get("childId").cloned().unwrap_or(Jv::Null),
            Some(g) => g.clone(),
        };
        match groups.iter_mut().find(|(k, _)| k.strict_eq(&key)) {
            Some((_, l)) => l.push(c),
            None => groups.push((key, vec![c])),
        }
    }
    let mut out = Vec::new();
    for (gid, rows) in groups {
        let rep = rows.iter().find(|c| c.get("childId").is_some_and(|x| x.strict_eq(&gid))).copied().unwrap_or(rows[0]);
        let al_id = first_filled(&rows, |c| c.get("alId").cloned())?;
        let mut real = None;
        for r in &rows {
            if has_real_name(r)? {
                if let Some(t) = trimmed(r.get("displayName"))?.filter(|t| !t.is_empty()) {
                    real = Some(Jv::Str(t));
                    break;
                }
            }
        }
        let display = real.or_else(|| al_id.clone()).or_else(|| rep.get("displayName").cloned());
        let mut fsk = 0.0f64;
        for r in &rows {
            let v = match r.get("fsk_stufe") {
                None | Some(Jv::Null) => 0.0,
                v => js::number(v),
            };
            fsk = if v.is_nan() || fsk.is_nan() { f64::NAN } else { fsk.max(v) };
        }
        let mut ids = vec![rep.get("childId").cloned().unwrap_or(Jv::Null)];
        for r in &rows {
            if !js::same(r.get("childId"), rep.get("childId")) {
                ids.push(r.get("childId").cloned().unwrap_or(Jv::Null));
            }
        }
        let mut e = js::Lit::new();
        if let Jv::Obj(o) = rep {
            for (k, v) in o.iter() {
                e.set(k, Some(v.clone()));
            }
        }
        e.set("displayName", display);
        e.set("firstName", first_filled(&rows, |c| c.get("firstName").cloned())?);
        e.set("lastName", first_filled(&rows, |c| c.get("lastName").cloned())?);
        e.set("nickname", first_filled(&rows, |c| c.get("nickname").cloned())?);
        e.set("alId", Some(al_id.unwrap_or(Jv::Null)));
        e.set("fsk_stufe", Some(Jv::Num(fsk)));
        e.set("groupId", Some(gid));
        e.set("deviceIds", Some(Jv::Arr(ids)));
        out.push(js::lit_jv(&e));
    }
    Ok(Jv::Arr(out))
}

fn reapply_profiles(cx: &Context, aliases: &Jv) -> Result<bool, CoreError> {
    let mut list = children(cx);
    let map = profiles(cx);
    let mut changed = false;
    for c in list.iter_mut() {
        let id = js::key_of(c.get("childId"));
        let Some(p) = profile_of(&map, &id, &aliases_of(aliases, &id))? else { continue };
        let name = profile_name(&p)?;
        if name.is_empty() || js::is_text(c.get("displayName"), &lossy(&name)) {
            continue;
        }
        let Jv::Obj(o) = c else { continue };
        o.set("displayName", Jv::Str(name));
        for k in ["firstName", "lastName", "nickname"] {
            let v = match p.get(k) {
                None | Some(Jv::Null) => o.get(k).cloned(),
                Some(v) => Some(v.clone()),
            };
            match v {
                Some(v) => o.set(k, v),
                None => {}
            }
        }
        changed = true;
    }
    if changed {
        write_children(cx, &list);
    }
    Ok(changed)
}

fn reapply_own(cx: &Context, aliases: &Jv, shared: &Jv, me: Option<&str>) -> Result<bool, CoreError> {
    let mut list = children(cx);
    let mut changed = false;
    for c in list.iter_mut() {
        let current = trimmed(c.get("displayName"))?.unwrap_or_default();
        let cur = lossy(&current);
        if !current.is_empty() && !js::is_text(c.get("alId"), &cur) && !js::is_text(c.get("childId"), &cur) {
            continue;
        }
        let id = js::key_of(c.get("childId"));
        let own = own_name(cx, &aliases_of(aliases, &id), shared, c.get("alId"), me)?;
        if !own.is_empty() && own != current {
            if let Jv::Obj(o) = c {
                o.set("displayName", Jv::Str(own));
                changed = true;
            }
        }
    }
    if changed {
        write_children(cx, &list);
    }
    Ok(changed)
}

fn given_name(cx: &Context, id: &str, aliases: &Jv) -> Result<Value, CoreError> {
    if id.is_empty() {
        return Ok(Value::Null);
    }
    let rows = children(cx);
    let Some(c) = rows.iter().find(|x| {
        js::is_text(x.get("childId"), id) || aliases_of(aliases, &js::key_of(x.get("childId"))).iter().any(|a| js::is_text(Some(a), id))
    }) else {
        return Ok(Value::Null);
    };
    let n = trimmed(Some(&or_empty(c.get("displayName"))))?.unwrap_or_default();
    let t = lossy(&n);
    // 5285av: never a byte slice of a name — „Prüf-D" has „ü" across byte 3,
    // and the panic (abort) left the core borrowed: every later act threw.
    let al_prefix = t.get(..3).is_some_and(|p| p.eq_ignore_ascii_case("al-"));
    if n.is_empty() || js::is_text(c.get("alId"), &t) || js::is_text(c.get("childId"), &t) || is_device_id(&t) || al_prefix {
        return Ok(Value::Null);
    }
    Ok(json!(t))
}

pub fn act(cx: &Context, a: FamilyAction) -> Result<Value, CoreError> {
    Ok(match a {
        FamilyAction::AddAnchor { id, now } => {
            if id.is_empty() {
                return Ok(json!({ "ok": false }));
            }
            if anchored(cx, &id) {
                return Ok(json!({ "ok": true }));
            }
            let mut list = anchors_to_save(cx);
            list.retain(|a| !js::is_text(a.get("id"), &id));
            let entry = obj(&[("id", Some(Jv::s(&id))), ("updatedAt", Some(Jv::s(&crate::js::iso(now as i64))))]);
            list.push(entry.clone());
            if !js::write(cx, &keys::AREGOLAND_GUARDIAN_ANCHORS, &Jv::Arr(list).text()) {
                return Ok(json!({ "ok": false }));
            }
            json!({ "ok": true, "entry": entry.text() })
        }
        FamilyAction::RevokeAnchor { id, guardian } => {
            if id.is_empty() || guardian {
                return Ok(json!(false));
            }
            let list = anchors_to_save(cx);
            let rest: Vec<Jv> = list.iter().filter(|a| !js::is_text(a.get("id"), &id)).cloned().collect();
            if rest.len() == list.len() {
                return Ok(json!(false));
            }
            json!(js::write(cx, &keys::AREGOLAND_GUARDIAN_ANCHORS, &Jv::Arr(rest).text()))
        }
        FamilyAction::TakeAnchor { entry } => {
            let entry = js::parse(&entry)?;
            let Some(Jv::Str(_)) = entry.get("id").filter(|v| v.truthy()) else { return Ok(json!(false)) };
            let mut list = anchors_to_save(cx);
            let ms = |a: &Jv| js::date_ms(a.get("updatedAt")).filter(|n| n.is_finite()).unwrap_or(0.0);
            // Newer wins, a tie keeps what is here — as every pot of a list.
            match list.iter().position(|a| js::same(a.get("id"), entry.get("id"))) {
                Some(at) if ms(&list[at]) >= ms(&entry) => return Ok(json!(false)),
                Some(at) => list[at] = entry,
                None => list.push(entry),
            }
            json!(js::write(cx, &keys::AREGOLAND_GUARDIAN_ANCHORS, &Jv::Arr(list).text()))
        }
        FamilyAction::Admit { subject, ts } => json!(admit(cx, &subject, &ts)?),
        FamilyAction::WriteProfile { id, patch, keys, now } => {
            if id.is_empty() {
                return Ok(json!({ "merged": null }));
            }
            // `{...map[id], ...patch, updatedAt}` — a patch member set to `undefined` drops the stored one.
            let patch = js::lit_of(&patch, keys.as_deref())?;
            let mut map = profiles(cx);
            let mut merged = js::Lit::new();
            if let Some(v) = js::index(Some(&map), &id)? {
                for (k, x) in v.spread().iter() {
                    merged.set(k, Some(x.clone()));
                }
            }
            js::lit_spread(&mut merged, &patch);
            let ts = match js::lit_get(&patch, "updatedAt") {
                None | Some(Jv::Null) => Jv::s(&crate::js::iso(now as i64)),
                Some(v) => v.clone(),
            };
            merged.set("updatedAt", Some(ts));
            let merged = js::lit_jv(&merged);
            js::set_member(&mut map, &id, merged.clone())?;
            let mut out = save_profiles(cx, &map);
            out["merged"] = json!(merged.text());
            out
        }
        FamilyAction::MergeProfile { id, entry } => {
            let entry = js::parse(&entry)?;
            if id.is_empty() || !matches!(entry, Jv::Obj(_) | Jv::Arr(_)) {
                return Ok(json!({ "changed": false }));
            }
            let mut map = profiles(cx);
            let existing = js::index(Some(&map), &id)?.filter(|v| v.truthy());
            let incoming = or_empty(entry.get("updatedAt"));
            if let Some(e) = existing {
                let have = or_empty(e.get("updatedAt"));
                if ge(Some(&have), Some(&incoming)) {
                    return Ok(json!({ "changed": false }));
                }
            }
            js::set_member(&mut map, &id, entry)?;
            let mut out = save_profiles(cx, &map);
            out["changed"] = json!(true);
            out
        }
        FamilyAction::RemoveProfile { id } => {
            let mut map = profiles(cx);
            if !js::has_in(&map, &id)? {
                return Ok(json!({ "changed": false }));
            }
            js::delete_member(&mut map, &id)?;
            let mut out = save_profiles(cx, &map);
            out["changed"] = json!(true);
            out
        }
        FamilyAction::ReapplyProfiles { aliases } => json!(reapply_profiles(cx, &alias_map(&aliases)?)?),
        FamilyAction::ReapplyOwn { aliases, shared, me } => json!(reapply_own(cx, &alias_map(&aliases)?, &js::parse(&shared)?, me.as_deref())?),
        FamilyAction::SaveServer { raw, aliases, shared, me } => save_server(cx, &js::parse(&raw)?, &alias_map(&aliases)?, &js::parse(&shared)?, me.as_deref())?,
        FamilyAction::RemoveChild { id } => {
            if id.is_empty() {
                return Ok(Value::Null);
            }
            let next: Vec<Jv> = children(cx).into_iter().filter(|c| !js::is_text(c.get("childId"), &id)).collect();
            write_children(cx, &next);
            json!(Jv::Arr(next).text())
        }
    })
}

pub fn query(cx: &Context, q: FamilyQuery) -> Result<Value, CoreError> {
    Ok(match q {
        FamilyQuery::Anchors {} => json!(Jv::Arr(anchors(cx)).text()),
        FamilyQuery::Anchored { id } => json!(anchored(cx, &id)),
        FamilyQuery::Subject { kind, id } => match kind.as_str() {
            "contact" | "spacejoin" | "groupjoin" | "groupcreate" | "calinvite" | "setting" => json!(format!("{kind}:{id}")),
            _ => return Err(CoreError::Format(format!("family: no subject kind `{kind}`"))),
        },
        FamilyQuery::Tier { local, server } => {
            let known: Vec<f64> = [local, server].into_iter().flatten().collect();
            if known.is_empty() {
                return Ok(json!("wake"));
            }
            let level = known.iter().fold(f64::INFINITY, |m, v| if v.is_nan() || m.is_nan() { f64::NAN } else { m.min(*v) });
            json!(if level >= SELF_DETERMINATION_FSK { "none" } else { "wake" })
        }
        FamilyQuery::Children {} => json!(Jv::Arr(children(cx)).text()),
        FamilyQuery::Profiles {} => json!(profiles(cx).text()),
        FamilyQuery::Profile { id, aliases } => {
            let al = match js::parse(&aliases)? {
                Jv::Arr(a) => a,
                _ => Vec::new(),
            };
            match profile_of(&profiles(cx), &id, &al)? {
                None => Value::Null,
                Some(p) => json!(p.text()),
            }
        }
        FamilyQuery::Persons {} => json!(persons(cx)?.text()),
        FamilyQuery::IsMine { id } => json!(!id.is_empty() && children(cx).iter().any(|c| js::is_text(c.get("childId"), &id))),
        FamilyQuery::SelfDetermined { id } => {
            let rows = children(cx);
            let group = |c: &Jv| match c.get("groupId") {
                None | Some(Jv::Null) => c.get("childId").cloned(),
                g => g.cloned(),
            };
            let Some(row) = rows.iter().find(|c| js::is_text(c.get("childId"), &id)) else { return Ok(json!(false)) };
            let g = group(row);
            json!(rows.iter().any(|c| js::same(group(c).as_ref(), g.as_ref()) && {
                let lvl = match c.get("fsk_stufe") {
                    None | Some(Jv::Null) => 0.0,
                    v => js::number(v),
                };
                lvl >= SELF_DETERMINATION_FSK
            }))
        }
        FamilyQuery::GivenName { id, aliases } => given_name(cx, &id, &alias_map(&aliases)?)?,
        FamilyQuery::DisplayName { id } => {
            let c = children(cx).into_iter().find(|c| js::is_text(c.get("childId"), &id));
            match c.and_then(|c| [c.get("displayName").cloned(), c.get("alId").cloned()].into_iter().flatten().find(|v| v.truthy())) {
                None => Value::Null,
                Some(v) => json!(js::key_of(Some(&v))),
            }
        }
        FamilyQuery::OwnName { id: _, aliases, shared, al_id, me } => {
            let al = match js::parse(&aliases)? {
                Jv::Arr(a) => a,
                _ => Vec::new(),
            };
            let hint = al_id.map(|a| Jv::s(&a));
            json!(lossy(&own_name(cx, &al, &js::parse(&shared)?, hint.as_ref(), me.as_deref())?))
        }
    })
}

