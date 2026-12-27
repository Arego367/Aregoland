//! The Menschen lists (card 4 4.1–4.6, 4.12), moved into the core from
//! `src/app/lib/menschen*.ts` (3882x):
//!
//! * the tabs `aregoland_menschen_tabs` and the open tab
//!   `aregoland_menschen_active_tab` (4.3, 1021g) — old shapes are repaired on
//!   reading (a kind that no longer exists falls away, 2943), the fixed tab
//!   „Aktivität" stands first; and the tab filter: a row that waits for MY
//!   answer shows in every tab (2943 K4), a saved house that is gone no longer
//!   filters (2943);
//! * the per-group list settings `aregoland_group_settings` (4.8, 1021t;
//!   moved with a group, 1414) — read with a refused write (6912);
//! * the per-house list settings `aregoland_room_floating` (4.6/4.7,
//!   1021h/1021i) with their notification mode: an old „all" without the mark
//!   of a choice reads as the default (873i);
//! * the stranger rules (4.12): messages `aregoland_unknown_policy` (1146b)
//!   and, since 4936o, calls `aregoland_unknown_call_policy` — two switches,
//!   each on its own; a calls rule never set carries the stored messages
//!   value over. Their default follows the request switch's (2943bv), and at
//!   a device's first sync „block" wins on either side (1685);
//! * who is an unknown sender — neither a direct contact nor a PROVEN further
//!   device of one (1650, never a claimed one), and none of my own (6838: a
//!   device of my account, a child linked to me, my guardian — none of them
//!   has to stand in the contact list), seen from a further own
//!   identity only that identity's contacts count (3301 H4e) — and the four
//!   gates over it (packets, requests, a stranger's call, an incoming call;
//!   550q, 2952jn).
//!
//! The list itself is in [`super::menschen_list`].
//!
//! What stays on the web: sorting the rows (`localeCompare`, the platform's
//! collation), a new tab's id (time and the platform's random), the change
//! events, the house rows and the hidden call buttons (card 6's house store
//! and FSK rule), the one-time move of the old request world (its keys were
//! never declared, the core reaches only declared keys), the further
//! identity's contact answer and card 2's self-unlock (asked for with `{need}`).

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

pub const DEFAULT_TAB_ID: &str = "default-activity";
/// `DEFAULT_SPACE_WAKE_PREF` (card 6, `spaces-domain.ts`).
pub const DEFAULT_WAKE: &str = "mentions";

#[derive(Debug, Clone)]
pub enum MenschenAction {
    /// `saveTabs(tabs)` — the JSON text as the web wrote it.
    SaveTabs { tabs: String },
    /// `saveActiveTabId(id)`.
    SaveActive { id: String },
    /// `setGroupSettings(id, patch)` — patch as JSON text.
    SetGroup { id: String, patch: String },
    /// `removeGroupSettings(id)`.
    RemoveGroup { id: String },
    /// `moveGroupSettings(from, to)`.
    MoveGroup { from: String, to: String },
    /// `setRoomFloatingSettings(id, patch)` — patch as JSON text.
    SetRoom { id: String, patch: String },
    /// `setUnknownPolicy(p)`.
    SetUnknown { value: String },
    /// `internalApplyUnknownPolicy(value)` — value as JSON text.
    ApplyUnknown { value: String },
    /// `setUnknownCallPolicy(p)` (4936o).
    SetUnknownCalls { value: String },
    /// `internalApplyUnknownCallPolicy(value)` — value as JSON text (4936o).
    ApplyUnknownCalls { value: String },
}

#[derive(Debug, Clone)]
pub enum MenschenQuery {
    /// `loadTabs()`.
    Tabs {},
    /// `loadActiveTabId()`.
    Active {},
    /// `entryMatchesFilter(entry, filter, live)` — JSON texts, `live` a list or absent.
    Match { entry: String, filter: String, live: Option<String> },
    /// `getGroupSettings(id)`.
    Group { id: String },
    /// `getRoomFloatingSettings(id)`.
    Room { id: String },
    /// `loadUnknownPolicy()` — `self_`: card 0's „decides for itself".
    Unknown { self_: bool },
    /// `readUnknownPolicySetting()`.
    UnknownSetting {},
    /// `loadUnknownCallPolicy()` (4936o) — `self_` as for `Unknown`.
    UnknownCalls { self_: bool },
    /// `readUnknownCallPolicySetting()` — this device's own calls value only (4936o).
    UnknownCallsSetting {},
    /// `unknownSenderFrom` / `gateFrom`: `kind` = `unknown` or a gate.
    Gate { kind: String, id: String, me: Option<String>, input: GateIn },
}

/// What a gate takes from other cards; `None` = not handed in yet.
#[derive(Debug, Clone, Default)]
pub struct GateIn {
    /// The further identity's own contact answer (`null` on the wire = seen from the page).
    pub further: Option<bool>,
    pub can_self: Option<bool>,
    pub self_: bool,
    pub persons: Option<super::persons::FoldIn>,
    /// `dropRequest` only (6660w): the house the request names; `None` = it came
    /// by recommendation or link.
    pub house: Option<String>,
    /// `dropRequest` only (6937): the account stands at level 18; not handed in = no.
    pub adult: bool,
}

/// `k in v` where `v[k]` reads nothing own: a prototype's function (truthy, no members).
fn proto_hit(v: &Jv, k: &str) -> bool {
    matches!(v, Jv::Obj(_) | Jv::Arr(_)) && js::has_in(v, k).unwrap_or(false) && js::index(Some(v), k).ok().flatten().is_none()
}

fn obj(pairs: &[(&str, Jv)]) -> Jv {
    let mut o = crate::js::JsObject::new();
    for (k, v) in pairs {
        o.set(k, v.clone());
    }
    Jv::Obj(o)
}

// ── tabs ────────────────────────────────────────────────────────────────────

fn empty_filter() -> Jv {
    obj(&[("kinds", Jv::Arr(vec![])), ("categories", Jv::Arr(vec![])), ("roomIds", Jv::Arr(vec![]))])
}

fn default_tab() -> Jv {
    obj(&[("id", Jv::s(DEFAULT_TAB_ID)), ("label", Jv::s("")), ("isDefault", Jv::Bool(true)), ("filter", empty_filter()), ("sortMode", Jv::s("activity"))])
}

fn sort_mode(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Str(s)) if ["activity", "calls", "az", "za"].iter().any(|m| js::is_text(Some(&Jv::Str(s.clone())), m)) => Jv::Str(s.clone()),
        _ => Jv::s("activity"),
    }
}

/// `migrateTab(raw)`.
fn migrate_tab(raw: &Jv) -> Option<Jv> {
    if !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let id = match raw.get("id") {
        Some(Jv::Str(s)) if !s.is_empty() => Jv::Str(s.clone()),
        _ => return None,
    };
    let is_default = js::is_text(Some(&id), DEFAULT_TAB_ID) || matches!(raw.get("isDefault"), Some(Jv::Bool(true)));
    let f = match raw.get("filter") {
        None | Some(Jv::Null) => None,
        Some(f) => Some(f),
    };
    let list = |k: &str| match f.and_then(|f| f.get(k)) {
        Some(Jv::Arr(a)) => Some(a.clone()),
        _ => None,
    };
    let kinds = list("kinds").unwrap_or_default().into_iter().filter(|k| js::is_text(Some(k), "person") || js::is_text(Some(k), "room")).collect();
    Some(obj(&[
        ("id", id),
        ("label", match raw.get("label") {
            Some(Jv::Str(s)) => Jv::Str(s.clone()),
            _ => Jv::s(""),
        }),
        ("isDefault", Jv::Bool(is_default)),
        ("filter", obj(&[("kinds", Jv::Arr(kinds)), ("categories", Jv::Arr(list("categories").unwrap_or_default())), ("roomIds", Jv::Arr(list("roomIds").unwrap_or_default()))])),
        ("sortMode", sort_mode(raw.get("sortMode"))),
    ]))
}

/// `loadTabs()`: the fixed tab first, then the own tabs in stored order.
fn tabs(cx: &Context) -> Jv {
    let Some(raw) = js::read(cx, &keys::AREGOLAND_MENSCHEN_TABS).filter(|r| !r.is_empty()) else { return Jv::Arr(vec![default_tab()]) };
    let Some(Jv::Arr(stored)) = js::parse_stored(&raw) else { return Jv::Arr(vec![default_tab()]) };
    let mut list: Vec<Jv> = stored.iter().filter_map(migrate_tab).collect();
    let is_def = |t: &Jv| js::is_text(t.get("id"), DEFAULT_TAB_ID);
    if !list.iter().any(|t| is_def(t) && matches!(t.get("isDefault"), Some(Jv::Bool(true)))) {
        list.insert(0, default_tab());
    }
    let def = list.iter().find(|t| is_def(t)).cloned().unwrap_or_else(default_tab);
    let mut out = vec![def];
    out.extend(list.into_iter().filter(|t| !is_def(t)));
    Jv::Arr(out)
}

/// `entryMatchesFilter(entry, filter, live)`.
fn matches_filter(entry: &Jv, filter: &Jv, live: Option<&[Jv]>) -> Result<bool, CoreError> {
    for k in ["contactRequest", "contactShare", "pendingShare", "guardianBitte"] {
        if js::truthy(prop(Some(entry), k)?) {
            return Ok(true);
        }
    }
    let len = |v: Option<&Jv>| js::number(js::index(v, "length").ok().flatten().as_ref());
    let kinds = prop(Some(filter), "kinds")?;
    if len(kinds) > 0.0 && !js::includes(kinds.ok_or_else(js::type_err)?, prop(Some(entry), "kind")?)? {
        return Ok(false);
    }
    let kind = prop(Some(entry), "kind")?;
    let cats = prop(Some(filter), "categories")?;
    if js::is_text(kind, "person") && len(cats) > 0.0 {
        let own = match prop(Some(entry), "categories")? {
            None | Some(Jv::Null) => Jv::Arr(vec![]),
            Some(v) => v.clone(),
        };
        let Some(Jv::Arr(wanted)) = cats else { return Err(js::type_err()) };
        let mut any = false;
        for c in wanted {
            if js::includes(&own, Some(c))? {
                any = true;
                break;
            }
        }
        if !any {
            return Ok(false);
        }
    }
    if js::is_text(kind, "room") {
        let Some(Jv::Arr(ids)) = prop(Some(filter), "roomIds")? else { return Err(js::type_err()) };
        let ids: Vec<Jv> = match live {
            Some(l) => ids.iter().filter(|i| l.iter().any(|x| x.strict_eq(i))).cloned().collect(),
            None => ids.clone(),
        };
        if !ids.is_empty() && !js::includes(&Jv::Arr(ids), prop(Some(entry), "id")?)? {
            return Ok(false);
        }
    }
    Ok(true)
}

// ── group settings ──────────────────────────────────────────────────────────

/// `loadAll()`: through the shelf; broken text is `{}`, a stored `null` stays.
fn groups(cx: &Context) -> Jv {
    match js::read(cx, &keys::AREGOLAND_GROUP_SETTINGS).filter(|r| !r.is_empty()) {
        None => obj(&[]),
        Some(raw) => js::parse_stored(&raw).unwrap_or_else(|| obj(&[])),
    }
}

fn group_of(stored: Option<&Jv>, proto: bool) -> Jv {
    let hide = match stored {
        Some(s) if s.truthy() => js::truthy(s.get("hideCallButtons")),
        _ if proto => false,
        _ => false,
    };
    obj(&[("hideCallButtons", Jv::Bool(hide))])
}

fn write_groups(cx: &Context, all: &Jv) {
    js::write(cx, &keys::AREGOLAND_GROUP_SETTINGS, &all.text());
}

// ── room settings ───────────────────────────────────────────────────────────

/// `loadAllFloating()`: through the shelf; broken text and `null` are `{}`.
pub(super) fn rooms(cx: &Context) -> Jv {
    match js::read(cx, &keys::AREGOLAND_ROOM_FLOATING).filter(|r| !r.is_empty()).and_then(|r| js::parse_stored(&r)) {
        None | Some(Jv::Null) => obj(&[]),
        Some(v) => v,
    }
}

/// `normalizeSpaceWakePref(value)` (card 6): an unknown value is the default, never „all".
fn wake(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Str(_)) if ["all", "mentions", "muted"].iter().any(|m| js::is_text(v, m)) => v.unwrap().clone(),
        _ => Jv::s(DEFAULT_WAKE),
    }
}

fn default_room() -> Jv {
    obj(&[("showInMenschen", Jv::Bool(false)), ("notifications", Jv::s(DEFAULT_WAKE)), ("hideCallButtons", Jv::Bool(false))])
}

/// `getRoomFloatingSettings(id)` over the stored map.
pub(super) fn room_of(all: &Jv, id: &str) -> Result<Jv, CoreError> {
    let stored = js::index(Some(all), id)?;
    let proto = proto_hit(all, id);
    let Some(stored) = stored.filter(|s| s.truthy()) else {
        if !proto {
            return Ok(default_room());
        }
        // A prototype's function: truthy, with no members.
        return Ok(obj(&[("showInMenschen", Jv::Bool(false)), ("notifications", Jv::s(DEFAULT_WAKE)), ("hideCallButtons", Jv::Bool(false)), ("modeChosen", Jv::Bool(false))]));
    };
    let member = |k: &str| js::index(Some(&stored), k).ok().flatten();
    let mode = wake(member("notifications").as_ref());
    let chosen = js::truthy(member("modeChosen").as_ref());
    let effective = if js::is_text(Some(&mode), "all") && !chosen { Jv::s(DEFAULT_WAKE) } else { mode };
    Ok(obj(&[
        ("showInMenschen", Jv::Bool(js::truthy(member("showInMenschen").as_ref()))),
        ("notifications", effective),
        ("hideCallButtons", Jv::Bool(js::truthy(member("hideCallButtons").as_ref()))),
        ("modeChosen", Jv::Bool(chosen)),
    ]))
}

/// `a ?? b` over parsed members.
fn either(a: Option<Jv>, b: impl FnOnce() -> Option<Jv>) -> Option<Jv> {
    match a {
        None | Some(Jv::Null) => b(),
        v => v,
    }
}

// ── the stranger rule ───────────────────────────────────────────────────────

fn unknown_setting(cx: &Context) -> Option<&'static str> {
    match js::read(cx, &keys::AREGOLAND_UNKNOWN_POLICY).as_deref() {
        Some("block") => Some("block"),
        Some("allow") => Some("allow"),
        _ => None,
    }
}

fn unknown_policy(cx: &Context, self_: bool) -> Result<String, CoreError> {
    if let Some(s) = unknown_setting(cx) {
        return Ok(s.into());
    }
    stranger_default(cx, self_)
}

fn stranger_default(cx: &Context, self_: bool) -> Result<String, CoreError> {
    let d = super::policy::query(cx, super::policy::PolicyQuery::Default { self_ })?;
    Ok(d.as_str().unwrap_or("allow").to_string())
}

/// 4936o: the calls rule as stored on this device — its own key only.
fn unknown_call_own(cx: &Context) -> Option<&'static str> {
    match js::read(cx, &keys::AREGOLAND_UNKNOWN_CALL_POLICY).as_deref() {
        Some("block") => Some("block"),
        Some("allow") => Some("allow"),
        _ => None,
    }
}

/// The calls rule in force: its own value, else the stored messages value
/// (until 4936o one rule held both — what a person chose carries over).
fn unknown_call_setting(cx: &Context) -> Option<&'static str> {
    unknown_call_own(cx).or_else(|| unknown_setting(cx))
}

fn unknown_call_policy(cx: &Context, self_: bool) -> Result<String, CoreError> {
    if let Some(s) = unknown_call_setting(cx) {
        return Ok(s.into());
    }
    stranger_default(cx, self_)
}

/// A pot value from another own device, by the first-sync rule (1685): at a
/// device's first sync „block" wins on either side, afterwards the last set.
fn apply_rule(value: &str, synced: bool, local: Option<&'static str>) -> Result<Option<&'static str>, CoreError> {
    let value = match js::parse(value)? {
        Jv::Str(s) if js::is_text(Some(&Jv::Str(s.clone())), "allow") => "allow",
        Jv::Str(s) if js::is_text(Some(&Jv::Str(s.clone())), "block") => "block",
        _ => return Ok(None),
    };
    let next = if synced || local != Some("block") { value } else { "block" };
    Ok(if Some(next) == local { None } else { Some(next) })
}

/// The switch that answers for a request: the house's (its own choice, else the
/// one for all houses), or the one for recommendation and link.
fn request_policy(cx: &Context, house: Option<&str>, self_: bool, adult: bool) -> Result<String, CoreError> {
    use super::policy::{query, PolicyQuery, Which};
    let p = match house {
        Some(space) => query(cx, PolicyQuery::House { space: space.into(), self_ })?.get("value").cloned().unwrap_or(Value::Null),
        None => query(cx, PolicyQuery::Load { which: Which::Link, self_, adult })?,
    };
    Ok(p.as_str().unwrap_or("block").to_string())
}

// ── who is unknown, the gates ───────────────────────────────────────────────

/// A gate's answer, or what it still needs (`persons`, `canSelf`).
enum Gate {
    Is(bool),
    Need(&'static str),
}

/// 6838: a sender that is mine without being a contact — another device of my
/// account, a child linked to me, or my guardian. Until 6838 only the contact
/// list was asked: with strangers blocked (the default from 12) my own second
/// device was a stranger, or a mere co-member of our house, and what it sent
/// over the pair line (pocket money) was dropped without a receipt or a word.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "test-module")))]
fn is_mine(cx: &Context, id: &str) -> Result<bool, CoreError> {
    use crate::cards::account::{child_aliases, identity};
    if child_aliases::own_account_ids(cx).iter().any(|d| d == id) || super::family::children(cx).iter().any(|c| c.get("childId").is_some_and(|x| x.is_str(id))) {
        return Ok(true);
    }
    let guardians = identity::query(cx, identity::Query::Guardians)?;
    Ok(match guardians.as_str().and_then(Jv::parse) {
        Some(Jv::Arr(list)) => list.iter().any(|g| g.is_str(id)),
        _ => false,
    })
}

/// The test module registers no card and holds no account list: it never answers this gate.
#[cfg(all(target_arch = "wasm32", feature = "test-module"))]
fn is_mine(_cx: &Context, _id: &str) -> Result<bool, CoreError> {
    Ok(false)
}

fn unknown_sender(cx: &Context, id: &str, me: Option<&str>, i: &GateIn) -> Result<Gate, CoreError> {
    if id.is_empty() {
        return Ok(Gate::Is(true));
    }
    if let Some(known) = i.further {
        return Ok(Gate::Is(!known));
    }
    let (contacts, heal) = super::contacts::list(cx, me);
    // `loadContacts()`: a stored device id as name is healed once, written as the web did.
    if heal {
        super::contacts::act(cx, super::contacts::ContactsAction::Heal {})?;
    }
    let ids: Vec<String> = contacts.iter().filter_map(|c| match c.get("deviceId") {
        Some(Jv::Str(s)) => Some(crate::jsv::jv::lossy(s)),
        _ => None,
    }).collect();
    if ids.iter().any(|c| c == id) || is_mine(cx, id)? {
        return Ok(Gate::Is(false));
    }
    let Some(input) = &i.persons else { return Ok(Gate::Need("persons")) };
    let super::persons::Folded::Index(ix) = super::persons::fold(cx, true, input)? else { unreachable!("the proven mode needs no heads") };
    let person = |x: &str| ix.persons.iter().find(|(_, m)| m.iter().any(|d| d == x)).map(|(p, _)| p.clone()).unwrap_or_else(|| x.to_string());
    let theirs = person(id);
    Ok(Gate::Is(!ids.iter().any(|c| !c.is_empty() && (c == id || person(c) == theirs))))
}

fn gate(cx: &Context, kind: &str, id: &str, me: Option<&str>, i: &GateIn) -> Result<Gate, CoreError> {
    let stranger_calls = |cx: &Context| -> Result<Gate, CoreError> {
        let Some(can) = i.can_self else { return Ok(Gate::Need("canSelf")) };
        // 4936o: the calls switch of its own — no longer the request switch
        // (2952jn); the self-unlock (EUDI 16 + the launch lever, 550q) stays.
        Ok(Gate::Is(can && unknown_call_policy(cx, i.self_)? == "allow"))
    };
    match kind {
        "unknown" => unknown_sender(cx, id, me, i),
        "dropUnknown" => {
            if unknown_policy(cx, i.self_)? != "block" {
                return Ok(Gate::Is(false));
            }
            unknown_sender(cx, id, me, i)
        }
        "dropRequest" => {
            if request_policy(cx, i.house.as_deref(), i.self_, i.adult)? != "block" {
                return Ok(Gate::Is(false));
            }
            unknown_sender(cx, id, me, &GateIn { further: None, ..i.clone() })
        }
        "strangerCalls" => stranger_calls(cx),
        "dropIncoming" => {
            if id.is_empty() {
                return Ok(Gate::Is(true));
            }
            let blocked = super::blocked::query(cx, super::blocked::BlockedQuery::Has { id: id.to_string() })?;
            if blocked == json!(true) {
                return Ok(Gate::Is(true));
            }
            match unknown_sender(cx, id, me, i)? {
                Gate::Is(false) => Ok(Gate::Is(false)),
                Gate::Is(true) => match stranger_calls(cx)? {
                    Gate::Is(b) => Ok(Gate::Is(!b)),
                    need => Ok(need),
                },
                need => Ok(need),
            }
        }
        _ => Err(CoreError::Format(format!("menschen: no gate `{kind}`"))),
    }
}

pub fn act(cx: &Context, a: MenschenAction) -> Result<Value, CoreError> {
    Ok(match a {
        MenschenAction::SaveTabs { tabs } => json!(js::write(cx, &keys::AREGOLAND_MENSCHEN_TABS, &tabs)),
        MenschenAction::SaveActive { id } => json!(js::write(cx, &keys::AREGOLAND_MENSCHEN_ACTIVE_TAB, &id)),
        MenschenAction::SetGroup { id, patch } => {
            let patch = js::parse(&patch)?;
            let mut all = groups(cx);
            let current = js::index(Some(&all), &id)?;
            let hide = either(patch.get("hideCallButtons").cloned(), || match &current {
                None | Some(Jv::Null) => None,
                Some(c) => js::index(Some(c), "hideCallButtons").ok().flatten(),
            })
            .unwrap_or(Jv::Bool(false));
            let next = obj(&[("hideCallButtons", hide)]);
            js::set_member(&mut all, &id, next.clone())?;
            write_groups(cx, &all);
            json!(next.text())
        }
        MenschenAction::RemoveGroup { id } => {
            let mut all = groups(cx);
            if js::has_in(&all, &id)? {
                js::delete_member(&mut all, &id)?;
                write_groups(cx, &all);
            }
            Value::Null
        }
        MenschenAction::MoveGroup { from, to } => {
            if from.is_empty() || to.is_empty() || from == to {
                return Ok(json!(false));
            }
            let mut all = groups(cx);
            if !js::has_in(&all, &from)? {
                return Ok(json!(false));
            }
            // A prototype's function has no JSON: the new name stays out of the text.
            if let Some(v) = js::index(Some(&all), &from)? {
                js::set_member(&mut all, &to, v)?;
            }
            js::delete_member(&mut all, &from)?;
            write_groups(cx, &all);
            json!(true)
        }
        MenschenAction::SetRoom { id, patch } => {
            let patch = js::parse(&patch)?;
            let mut all = rooms(cx);
            let stored = js::index(Some(&all), &id)?;
            let current = if stored.as_ref().is_some_and(Jv::truthy) || proto_hit(&all, &id) { room_of(&all, &id)? } else { default_room() };
            let p = |k: &str| patch.get(k).cloned();
            let c = |k: &str| current.get(k).cloned();
            let next = obj(&[
                ("showInMenschen", either(p("showInMenschen"), || c("showInMenschen")).unwrap_or(Jv::Bool(false))),
                ("notifications", wake(either(p("notifications"), || c("notifications")).as_ref())),
                ("hideCallButtons", either(p("hideCallButtons"), || c("hideCallButtons")).unwrap_or(Jv::Bool(false))),
                ("modeChosen", Jv::Bool(patch.get("notifications").is_some() || js::truthy(current.get("modeChosen")))),
            ]);
            js::set_member(&mut all, &id, next.clone())?;
            js::write(cx, &keys::AREGOLAND_ROOM_FLOATING, &all.text());
            json!(next.text())
        }
        MenschenAction::SetUnknown { value } => {
            js::write(cx, &keys::AREGOLAND_UNKNOWN_POLICY, &value);
            Value::Null
        }
        MenschenAction::ApplyUnknown { value } => {
            let synced = js::read(cx, &keys::AREGOLAND_APP_SETTING_AT_UNKNOWN_POLICY).is_some_and(|r| !r.is_empty());
            let Some(next) = apply_rule(&value, synced, unknown_setting(cx))? else { return Ok(json!({ "set": false })) };
            js::write(cx, &keys::AREGOLAND_UNKNOWN_POLICY, next);
            json!({ "set": true })
        }
        MenschenAction::SetUnknownCalls { value } => {
            js::write(cx, &keys::AREGOLAND_UNKNOWN_CALL_POLICY, &value);
            Value::Null
        }
        MenschenAction::ApplyUnknownCalls { value } => {
            let synced = js::read(cx, &keys::AREGOLAND_APP_SETTING_AT_UNKNOWN_CALL_POLICY).is_some_and(|r| !r.is_empty());
            // The value in force here counts for the first sync, the carried-over one included.
            let Some(next) = apply_rule(&value, synced, unknown_call_setting(cx))? else { return Ok(json!({ "set": false })) };
            js::write(cx, &keys::AREGOLAND_UNKNOWN_CALL_POLICY, next);
            json!({ "set": true })
        }
    })
}

pub fn query(cx: &Context, q: MenschenQuery) -> Result<Value, CoreError> {
    Ok(match q {
        MenschenQuery::Tabs {} => json!(tabs(cx).text()),
        MenschenQuery::Active {} => json!(js::read(cx, &keys::AREGOLAND_MENSCHEN_ACTIVE_TAB).unwrap_or_else(|| DEFAULT_TAB_ID.into())),
        MenschenQuery::Match { entry, filter, live } => {
            let live = match live {
                None => None,
                Some(t) => match js::parse(&t)? {
                    Jv::Arr(a) => Some(a),
                    _ => return Err(CoreError::Format("menschen: live rooms are no list".into())),
                },
            };
            json!(matches_filter(&js::parse(&entry)?, &js::parse(&filter)?, live.as_deref())?)
        }
        MenschenQuery::Group { id } => {
            let all = groups(cx);
            let stored = js::index(Some(&all), &id)?;
            json!(group_of(stored.as_ref(), proto_hit(&all, &id)).text())
        }
        MenschenQuery::Room { id } => json!(room_of(&rooms(cx), &id)?.text()),
        MenschenQuery::Unknown { self_ } => json!(unknown_policy(cx, self_)?),
        MenschenQuery::UnknownSetting {} => json!(unknown_setting(cx)),
        MenschenQuery::UnknownCalls { self_ } => json!(unknown_call_policy(cx, self_)?),
        MenschenQuery::UnknownCallsSetting {} => json!(unknown_call_own(cx)),
        MenschenQuery::Gate { kind, id, me, input } => match gate(cx, &kind, &id, me.as_deref(), &input)? {
            Gate::Is(b) => json!(b),
            Gate::Need(what) => json!({ "need": what }),
        },
    })
}
