//! Card 2, the profile merge (cover 4455 piece 5459, N2 3642o): the web
//! app's `identities/profile-merge-plan.ts` and `profile-merge.ts` before they
//! ran on the core (3301 H5, Aras 3217co: one app, one inbox).
//!
//! * **The key classes** (3301 H5): every key of a profile's put-away stand
//!   is exactly one of `identity`, `relation`, `setting`, `shared`, `own`,
//!   `union` — by name, by prefix, the sync engine's deletion notes union.
//! * **The structural union** (3301 H5): lists keyed by an id gain the
//!   stand's items (the newer one by its stamp wins on the same id, without
//!   stamps they merge inside), lists without an id gain what they lack, maps
//!   gain the stand's members, a plain value stays the page's and the
//!   conflict says the stand's differed. JavaScript's own rules are kept: the
//!   member order, `__proto__` and the members every object inherits.
//! * **Kept aside** (3301 H5): a value goes into the profile's kept map.
//! * **The plan of a stand** (3301 H5/H5a): the device the stand names (its
//!   identity, else the key store's), a separated profile without one or
//!   without its record waits; its Häuser to bind; the order (contacts, then
//!   the shared part, then the rest) and the way of every key — left (its
//!   class is not merged now), kept aside, converted as a relation or as a
//!   shared item, or unioned.
//! * **A relation converted** (3301 H5a): contacts with their categories,
//!   1:1 chat rows as the identity's conversations, the Kreis rows with the
//!   shared part or waiting, requests, declined requests, waiting contact
//!   jobs, the orders, ledger and asked-notes handed over, mutes, seen calls,
//!   notes and the call log re-keyed to the identity's conversation id, blocks
//!   unioned, the rest kept aside.
//! * **A shared item** (3301 H5c, rule A): its shopping list becomes its own
//!   list, the invitations it received learn the identity they came to.
//!
//! The web keeps the stores, the reads and writes, the registry's bindings,
//! the other modules' stores the conversions land in and the sync engine's
//! announcement. Values cross as JSON text and come back as the JSON text to
//! write.

use serde_json::{json, Value};

use crate::js::js_string;
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::transport::sync::json::{array_index, parse_iso, JsObject};
use crate::viewmodel::CoreError;

const IDENTITY_KEYS: &[&str] = &[
    "aregoland_identity",
    "aregoland_eudi_hash",
    "aregoland_al_id",
    "aregoland_fsk",
    "aregoland_session_token",
    "aregoland_profile",
    "aregoland_profile_self_meta",
    "aregoland_profile_updated_at",
    "aregoland_profile_deleted_at",
    "aregoland_own_profile_sync_at",
    "aregoland_al_id_forced",
    "aregoland_space_al_id_forced",
    "aregoland_local_signal_bundle",
    "aregoland_mls_handshake_pool",
    "aregoland_mls_handshake_keypackage",
    "aregoland_device_seal_key",
    "aregoland_eudi_recovery_proof",
    "aregoland_eudi_recovery_source",
    "aregoland_eudi_recovery_deposited",
    "aregoland_identity_link_staged",
    "aregoland_identity_quarantine",
    "aregoland_elected_main_device",
    "aregoland_removed_devices",
    "aregoland_suspended_devices",
    "aregoland_own_device_name",
    "aregoland_own_device_profile",
    "aregoland_linked_children",
    "aregoland_unlock_secret",
    "aregoland_unlock_secret_at",
    "aregoland_nest_placements",
    "aregoland_nest_endpoints",
    "aregoland_nest_signed_origins",
    "aregoland_backup_cloud_access",
    "aregoland_backup_cloud_access_at",
    "aregoland_onboarding_done",
    "aregoland_privacy_consent",
    "aregoland_post_reset_notice",
    "aregoland_child_guardian_state",
    "aregoland_child_settings",
    "aregoland_guardian_locks",
    "aregoland_guardian_approved",
    "aregoland_mls_threshold",
    "aregoland_device_trusted",
    "aregoland_support_tickets",
];
const IDENTITY_PREFIXES: &[&str] = &[
    "aregoland_account_",
    "aregoland_device_",
    "aregoland_sync_",
    "aregoland_cloud_backup_",
    "aregoland_nest_",
    "aregoland_restore_",
    "aregoland_reminder_",
    "aregoland_app_lock",
    "aregoland_child_",
    "aregoland_guardian_",
    "aregoland_parent_",
    "aregoland_diag_",
    "aregoland_call_diag",
    "aregoland_storage",
    "aregoland.",
];
const UNION_EXCEPTIONS: &[&str] = &[
    "aregoland_sync_tombstones",
];
const RELATION_KEYS: &[&str] = &[
    "aregoland_contacts",
    "aregoland_blocked",
    "aregoland_blocked_labels",
    "aregoland_contact_categories",
    "aregoland_contact_categories_at",
    "aregoland_chats",
    "aregoland_contact_requests",
    "aregoland_contact_requests_declined",
    "aregoland_contact_outbox",
    "aregoland_delivery_queue",
    "aregoland_sending_ledger",
    "aregoland_pairing_offers",
    "aregoland_contact_status",
    "aregoland_contact_notes",
    "aregoland_muted_chats",
    "aregoland_call_log",
    "aregoland_calls_seen",
    "aregoland_call_grants",
];
const SETTING_KEYS: &[&str] = &[
    "aregoland_dark_mode",
    "aregoland_theme",
    "aregoland_theme_profiles",
    "aregoland_language",
    "aregoland_start_screen",
    "aregoland_notifications",
    "aregoland_notif_content",
    "aregoland_quiet_hours",
    "aregoland_push_triggers",
    "aregoland_header_appearance",
    "aregoland_background",
    "aregoland_menschen_tabs",
    "aregoland_menschen_active_tab",
    "aregoland_day_collapse_default",
    "aregoland_day_widget_filter",
    "aregoland_calendar_days_config",
    "aregoland_transfer_priority",
    "aregoland_transfer_rate",
    "aregoland_auto_upload_cellular",
    "aregoland_network_helper",
    "aregoland_desktop_auto_check",
    "aregoland_desktop_auto_install",
    "aregoland_battery_exemption_asked",
    "aregoland_last_spot",
    "aregoland_last_contact",
    "aregoland_last_contact_locked",
    "aregoland_last_notification_tid",
    "aregoland_contact_request_policy",
    "aregoland_contact_link_policy",
    "aregoland_unknown_policy",
    "aregoland_unknown_call_policy",
    "aregoland_privacy_visibility",
    "aregoland_allow_links",
    "aregoland_link_safety",
    "aregoland_day_layout",
    "aregoland_cooking_settings",
    "aregoland_security_lock",
    "aregoland_self_lock",
];
const SETTING_PREFIXES: &[&str] = &[
    "aregoland_app_setting_at_",
    "aregoland_dashboard_",
    "aregoland_weather_active",
];
const SHARED_KEYS: &[&str] = &[
    "aregoland_group_members",
    "aregoland_group_meta",
    "aregoland_group_guardian_admitted",
    "aregoland_group_area_config",
    "aregoland_group_timetable",
    "aregoland_group_settings",
    "aregoland_group_area_hidden",
    "aregoland_group_area_order",
    "aregoland_budget_config",
    "aregoland_budget_ledger",
    "aregoland_cost_expenses",
    "aregoland_cost_settlements",
    "aregoland_polls",
    "aregoland_moments",
    "aregoland_pinboard",
    "aregoland_bring_lists",
    "aregoland_food_offers",
    "aregoland_meal_plan",
    "aregoland_meal_suggestions",
    "aregoland_shopping_items",
    "aregoland_shopping_members",
    "aregoland_shopping_pantry",
    "aregoland_calendar_invitations",
    "aregoland_tasks",
    "aregoland_task_lists",
    "aregoland_reward_config",
    "aregoland_family_rewards",
    "aregoland_points_systems",
    "aregoland_points_entries",
    "aregoland_points_redemptions",
    "aregoland_family_round",
    "aregoland_pocket_money_config",
    "aregoland_pocket_money_ledger",
    "aregoland_pocket_money_requests",
    "aregoland_calendar_proposals_inbox",
    "aregoland_calendar_proposals_outbox",
    "aregoland_calendar_alt_proposals_inbox",
    "aregoland_booking_requests",
    "aregoland_booking_templates",
];
const OWN_KEYS: &[&str] = &[
    "aregoland_calendar_events",
    "aregoland_calendar_labels",
    "aregoland_calendar_layers",
    "aregoland_calendar_time_blocks",
    "aregoland_calendar_birthdays",
    "aregoland_calendar_block_types",
    "aregoland_calendar_conflict_dismissals",
    "aregoland_calendar_duration_presets",
    "aregoland_calendar_event_defaults",
    "aregoland_diary_entries",
    "aregoland_diary_media_wants",
    "aregoland_diary_settings",
    "aregoland_recipes",
    "aregoland_world_filters",
    "aregoland_world_lists",
    "aregoland_world_seen",
    "aregoland_world_settings",
    "aregoland_weather_locations",
    "aregoland_weather_removed",
    "aregoland_passwords",
    "aregoland_vault_cards",
    "aregoland_vault_filters",
    "aregoland_vault_filter_menu",
    "aregoland_vault_passkeys",
    "aregoland_reject_templates",
    "aregoland_cloud_index_files",
    "aregoland_cloud_index_folders",
    "aregoland_cloud_index_providers",
    "aregoland_cloud_index_replicas",
    "aregoland_cloud_index_settings",
    "aregoland_cloud_index_tags",
    "aregoland_cloud_index_versions",
    "aregoland_cloud_folder_secrets",
    "aregoland_media_holders",
    "aregoland_timetable_entries",
    "aregoland_timetable_packed",
    "aregoland_timetable_week",
];
const ID_FIELDS: &[&str] = &[
    "id",
    "deviceId",
    "spaceId",
    "roomId",
    "channelId",
    "groupId",
    "eventId",
    "taskId",
    "key",
    "msgId",
    "target",
];
/// The members every object inherits from `Object.prototype` besides
/// `__proto__`: read on an object that lacks them, they are functions.
const INHERITED: &[&str] = &[
    "constructor",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];
/// The stamps an item is dated by, in this order.
const STAMPS: &[&str] = &["updatedAt", "changedAt", "at", "ts", "createdAt"];
/// Where a profile's own household list lies (`shopping-list.ts`, scope = identity).
const SHOPPING: &[(&str, &str)] = &[
    ("aregoland_shopping_items", "aregoland_shopping_items_id_"),
    ("aregoland_shopping_members", "aregoland_shopping_members_id_"),
    ("aregoland_shopping_pantry", "aregoland_shopping_pantry_id_"),
];

#[derive(Debug, Clone)]
pub enum Query {
    /// `classifyStandKey(key)`: the class.
    Classify { key: String },
    /// `unionValues(main, stand)`: `{raw, conflict}`.
    Union { main: Option<String>, stand: String },
    /// `keepAside`: the kept map with the value, as JSON text.
    Keep { kept: Option<String>, key: String, raw: String },
    /// `mergeStand`'s plan: null when the stand waits, else `{device, bind, steps}`.
    Plan { keys: Vec<String>, separated: bool, classes: Vec<String>, identity: Option<String>, keys_device: Value, known: bool, spaces: Option<String> },
    /// `convertRelation`: what to do with one relation key.
    Relation { key: String, raw: String, identity: String, device: String, categories: Option<String>, have: Vec<String>, shared: bool, now: String },
    /// `convertShared`: `{target, raw}` — the key to union into (null: the key itself) and the value.
    Shared { key: String, raw: String, identity: String, device: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "profile merge question")?;
        let out = match q.as_str() {
            "classify" => Query::Classify { key: m.string("key")? },
            "union" => Query::Union { main: m.opt_string("main")?, stand: m.string("stand")? },
            "keep" => Query::Keep { kept: m.opt_string("kept")?, key: m.string("key")?, raw: m.string("raw")? },
            "plan" => Query::Plan {
                keys: m.strings("keys")?,
                separated: m.bool("separated")?,
                classes: m.strings("classes")?,
                identity: m.opt_string("identity")?,
                keys_device: m.opt_value("keysDevice")?.unwrap_or(Value::Null),
                known: m.bool("known")?,
                spaces: m.opt_string("spaces")?,
            },
            "relation" => Query::Relation {
                key: m.string("key")?,
                raw: m.string("raw")?,
                identity: m.string("identity")?,
                device: m.string("device")?,
                categories: m.opt_string("categories")?,
                have: m.opt_strings("have")?.unwrap_or_default(),
                shared: m.bool("shared")?,
                now: m.string("now")?,
            },
            "shared" => Query::Shared { key: m.string("key")?, raw: m.string("raw")?, identity: m.string("identity")?, device: m.string("device")? },
            other => return Err(format!("profile merge question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── helpers ─────────────────────────────────────────────────────────────────

/// `parse(raw, fallback)`: the value, or the fallback when it does not read.
fn parse_or(raw: Option<&str>, fallback: Jv) -> Jv {
    raw.and_then(Jv::parse).unwrap_or(fallback)
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `String(v)` as UTF-16 units (`undefined` written out).
fn string_of(v: Option<&Jv>) -> U16 {
    match v {
        Some(Jv::Str(s)) => s.clone(),
        Some(v) => u16s(&js_string(&v.to_value())),
        None => u16s("undefined"),
    }
}

/// `String(v ?? '')`.
fn string_or_empty(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::Str(Vec::new()),
        v => Jv::Str(string_of(v)),
    }
}

/// `typeof v === 'number' ? v : 0`.
fn number_or_zero(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Num(n)) => Jv::Num(*n),
        _ => Jv::Num(0.0),
    }
}

/// `` `${a}@${b}` `` of two texts.
fn at_identity(a: &[u16], identity: &str) -> Jv {
    let mut s = a.to_vec();
    s.extend(u16s("@"));
    s.extend(u16s(identity));
    Jv::Str(s)
}

/// `for (const x of v)`: an array's elements, a string's code points; `null`
/// and everything else are not iterable.
fn each(v: &Jv) -> Result<Vec<Jv>, CoreError> {
    match v {
        Jv::Null => Err(type_error("object null is not iterable")),
        v => v.iterate(),
    }
}

// ── the key classes ─────────────────────────────────────────────────────────

/// `classifyStandKey(key)`.
pub fn classify(key: &str) -> &'static str {
    let named = |set: &[&str]| set.contains(&key);
    let prefixed = |set: &[&str]| set.iter().any(|p| key.starts_with(p));
    if named(UNION_EXCEPTIONS) {
        "union"
    } else if named(IDENTITY_KEYS) || prefixed(IDENTITY_PREFIXES) {
        "identity"
    } else if named(RELATION_KEYS) {
        "relation"
    } else if named(SETTING_KEYS) || prefixed(SETTING_PREFIXES) {
        "setting"
    } else if named(SHARED_KEYS) {
        "shared"
    } else if named(OWN_KEYS) {
        "own"
    } else {
        "union"
    }
}

// ── the structural union ────────────────────────────────────────────────────

/// The field an id-keyed list is keyed by — the first one every item carries.
fn id_field(items: &[&Jv]) -> Option<&'static str> {
    if items.is_empty() || !items.iter().all(|i| i.is_obj()) {
        return None;
    }
    ID_FIELDS.iter().copied().find(|f| items.iter().all(|i| matches!(i.get(f), Some(Jv::Str(s)) if !s.is_empty())))
}

/// `stampOf(v)`: the first stamp that reads (a number, or a text `Date.parse` reads).
fn stamp(v: &Jv) -> f64 {
    for f in STAMPS {
        match v.get(f) {
            Some(Jv::Num(n)) => return *n,
            Some(Jv::Str(s)) => {
                if let Some(t) = parse_iso(&String::from_utf16_lossy(s)) {
                    return t as f64;
                }
            }
            _ => {}
        }
    }
    f64::NAN
}

/// `mergeAny(main, stand)` for a main that is there: the value and whether a plain value differed.
fn merge_any(main: Option<&Jv>, stand: &Jv) -> (Jv, bool) {
    let main = match main {
        None | Some(Jv::Null) => return (stand.clone(), false),
        Some(m) => m,
    };
    if matches!(stand, Jv::Null) {
        return (main.clone(), false);
    }
    match (main, stand) {
        (Jv::Arr(m), Jv::Arr(s)) => {
            let all: Vec<&Jv> = m.iter().chain(s.iter()).collect();
            if let Some(field) = id_field(&all) {
                let mut out = m.clone();
                let mut conflict = false;
                for item in s {
                    let Some(i) = out.iter().position(|o| match (o.get(field), item.get(field)) {
                        (Some(a), Some(b)) => a.strict_eq(b),
                        _ => false,
                    }) else {
                        out.push(item.clone());
                        continue;
                    };
                    if out[i].text() == item.text() {
                        continue;
                    }
                    let (ts, tm) = (stamp(item), stamp(&out[i]));
                    if ts.is_finite() && tm.is_finite() {
                        if ts > tm {
                            out[i] = item.clone();
                        }
                        continue;
                    }
                    let (value, c) = merge_any(Some(&out[i]), item);
                    out[i] = value;
                    conflict = conflict || c;
                }
                return (Jv::Arr(out), conflict);
            }
            let seen: Vec<String> = m.iter().map(Jv::text).collect();
            let mut out = m.clone();
            out.extend(s.iter().filter(|x| !seen.contains(&x.text())).cloned());
            (Jv::Arr(out), false)
        }
        (Jv::Obj(m), Jv::Obj(s)) => merge_objects(m.clone(), s),
        _ => (main.clone(), main.text() != stand.text()),
    }
}

/// `{...main}` with every member of the stand merged in (`out[k] = …`).
fn merge_objects(mut out: JsObject<Jv>, stand: &JsObject<Jv>) -> (Jv, bool) {
    let mut conflict = false;
    for (k, v) in stand.iter() {
        if !out.contains(k) {
            if k == "__proto__" {
                // Read: `Object.prototype`; written: the prototype, never a member.
                conflict = conflict
                    || match v {
                        Jv::Null => false,
                        Jv::Obj(o) => merge_objects(JsObject::new(), o).1,
                        _ => true,
                    };
                continue;
            }
            if INHERITED.contains(&k) {
                // Read: a function, kept against anything but null — and a
                // function member is never written.
                conflict = conflict || !matches!(v, Jv::Null);
                continue;
            }
        }
        let (value, c) = merge_any(out.get(k), v);
        out.set(k, value);
        conflict = conflict || c;
    }
    (Jv::Obj(out), conflict)
}

/// `unionValues(mainRaw, standRaw)`: the text to write and the conflict.
pub fn union(main: Option<&str>, stand: &str) -> (String, bool) {
    let Some(main) = main else { return (stand.to_string(), false) };
    if main == stand {
        return (main.to_string(), false);
    }
    let (Some(m), Some(s)) = (Jv::parse(main), Jv::parse(stand)) else { return (main.to_string(), true) };
    let (value, conflict) = merge_any(Some(&m), &s);
    (value.text(), conflict)
}

// ── kept aside ──────────────────────────────────────────────────────────────

/// `keepAside`'s map: `kept[key] = raw` on the stored map (`{}` when it does not read).
fn keep(kept: Option<&str>, key: &str, raw: &str) -> Result<String, CoreError> {
    match parse_or(Some(kept.unwrap_or("{}")), Jv::Obj(JsObject::new())) {
        Jv::Null => Err(type_error(&format!("Cannot set properties of null (setting '{key}')"))),
        Jv::Obj(mut o) => {
            // `kept.__proto__ = text` sets no member unless the map has its own.
            if key != "__proto__" || o.contains(key) {
                o.set(key, Jv::s(raw));
            }
            Ok(Jv::Obj(o).text())
        }
        Jv::Arr(mut a) => {
            // A key that is an index lands in the list; any other is no element.
            if let Some(i) = array_index(key) {
                let i = i as usize;
                if a.len() <= i {
                    a.resize(i + 1, Jv::Null);
                }
                a[i] = Jv::s(raw);
            }
            Ok(Jv::Arr(a).text())
        }
        other => Err(type_error(&format!("Cannot create property '{key}' on {}", other.text()))),
    }
}

// ── the plan of a stand ─────────────────────────────────────────────────────

fn rank(key: &str) -> u8 {
    if key == "aregoland_contacts" {
        0
    } else if classify(key) == "shared" {
        1
    } else {
        2
    }
}

#[allow(clippy::too_many_arguments)]
fn plan(keys: &[String], separated: bool, classes: &[String], identity: Option<&str>, keys_device: &Value, known: bool, spaces: Option<&str>) -> Result<Value, CoreError> {
    let has = |c: &str| classes.iter().any(|x| x == c);
    // `parse(stand identity, {}).deviceId ?? keys' device ?? ''`.
    let named = match parse_or(identity, Jv::Obj(JsObject::new())) {
        Jv::Null => return Err(type_error("Cannot read properties of null (reading 'deviceId')")),
        v => v.get("deviceId").cloned(),
    };
    let device = match named {
        Some(d) if d != Jv::Null => d,
        _ => match keys_device {
            Value::Null => Jv::Str(Vec::new()),
            v => Jv::from_value(v),
        },
    };
    if separated && (!device.truthy() || !known) {
        return Ok(Value::Null);
    }
    let mut bind = Vec::new();
    if separated && spaces.is_some_and(|s| !s.is_empty()) && has("union") {
        for space in each(&parse_or(spaces, Jv::Arr(Vec::new())))? {
            if let (true, Some(Jv::Str(id))) = (space.truthy(), space.get("id")) {
                bind.push(Jv::Str(id.clone()));
            }
        }
    }
    let mut order: Vec<&String> = keys.iter().collect();
    order.sort_by_key(|k| rank(k));
    let steps: Vec<Value> = order
        .into_iter()
        .map(|key| {
            let cls = classify(key);
            let way = if !has(cls) {
                "left"
            } else if cls == "identity" || cls == "setting" {
                "keep"
            } else if cls == "relation" && separated {
                "relation"
            } else if cls == "shared" && separated {
                "shared"
            } else {
                "union"
            };
            json!({ "key": key, "way": way })
        })
        .collect();
    Ok(json!({ "device": device.text(), "bind": Jv::Arr(bind).text(), "steps": steps }))
}

// ── a relation converted ────────────────────────────────────────────────────

/// `categories[deviceId]` of the stand's category map.
fn category_of(cats: &Jv, device_id: &[u16]) -> Result<Option<Jv>, CoreError> {
    let key = String::from_utf16_lossy(device_id);
    Ok(match cats {
        Jv::Null => return Err(type_error(&format!("Cannot read properties of null (reading '{key}')"))),
        Jv::Obj(o) => o.get(&key).cloned(),
        Jv::Arr(a) => array_index(&key).and_then(|i| a.get(i as usize)).cloned(),
        Jv::Str(s) => array_index(&key).and_then(|i| s.get(i as usize)).map(|u| Jv::Str(vec![*u])),
        _ => None,
    })
}

fn contacts(raw: &str, identity: &str, categories: Option<&str>, now: &str) -> Result<Jv, CoreError> {
    let cats = parse_or(categories, Jv::Obj(JsObject::new()));
    let mut out = Vec::new();
    for c in each(&parse_or(Some(raw), Jv::Arr(Vec::new())))? {
        let Some(Jv::Str(device_id)) = c.get("deviceId") else { continue };
        if !c.truthy() || !truthy(c.get("publicKeyJwk")) {
            continue;
        }
        let cat = category_of(&cats, device_id)?;
        let mut rec = Jv::obj();
        rec.set("identityId", Jv::s(identity));
        rec.set("deviceId", Jv::Str(device_id.clone()));
        rec.set("displayName", string_or_empty(c.get("displayName")));
        rec.set("publicKeyJwk", c.get("publicKeyJwk").cloned().unwrap_or(Jv::Null));
        rec.set(
            "addedAt",
            match c.get("addedAt") {
                None | Some(Jv::Null) => Jv::s(now),
                v => Jv::Str(string_of(v)),
            },
        );
        for f in ["alId", "accountKeyJwk", "accountKeyCert"] {
            if truthy(c.get(f)) {
                rec.set(f, c.get(f).cloned().unwrap_or(Jv::Null));
            }
        }
        if let Some(Jv::Arr(list)) = cat {
            rec.set("categories", Jv::Arr(list.into_iter().filter(|x| matches!(x, Jv::Str(_))).collect()));
        }
        out.push(Jv::Obj(rec));
    }
    Ok(Jv::Arr(out))
}

/// `[a, b].sort().join(':')` of two texts.
fn pair(a: &[u16], b: &[u16]) -> Jv {
    let (x, y) = if b < a { (b, a) } else { (a, b) };
    let mut s = x.to_vec();
    s.push(b':' as u16);
    s.extend_from_slice(y);
    Jv::Str(s)
}

fn contains(hay: &[u16], needle: &[u16]) -> bool {
    needle.is_empty() || hay.windows(needle.len()).any(|w| w == needle)
}

/// A chat row as `savePersistedChat` is handed it.
fn chat_row(row: &Jv, id: Jv, peer: Option<Jv>, identity: &str, group: bool, room: Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("id", id);
    if let Some(p) = peer {
        o.set("peerId", p);
    }
    o.set("identityId", Jv::s(identity));
    o.set("name", string_or_empty(row.get("name")));
    o.set("avatarUrl", string_or_empty(row.get("avatarUrl")));
    o.set("isGroup", Jv::Bool(group));
    o.set("lastMessage", string_or_empty(row.get("lastMessage")));
    o.set("time", string_or_empty(row.get("time")));
    o.set("sortKey", number_or_zero(row.get("sortKey")));
    o.set("unreadCount", number_or_zero(row.get("unreadCount")));
    o.set("roomId", room);
    Jv::Obj(o)
}

fn chats(raw: &str, identity: &str, device: &Jv, have: &[String], shared: bool) -> Result<Value, CoreError> {
    let dev = string_of(Some(device));
    let have: Vec<U16> = have.iter().map(|h| u16s(h)).collect();
    let mut saves = Vec::new();
    let mut groups = Vec::new();
    for row in each(&parse_or(Some(raw), Jv::Arr(Vec::new())))? {
        let Some(Jv::Str(peer)) = row.get("id") else { continue };
        if !row.truthy() {
            continue;
        }
        if truthy(row.get("isGroup")) {
            groups.push(row.clone());
            continue;
        }
        let chat_id = at_identity(peer, identity);
        if have.iter().any(|h| Some(h.as_slice()) == chat_id.as_str()) {
            continue;
        }
        let room = match row.get("roomId") {
            Some(Jv::Str(r)) if contains(r, &dev) => Jv::Str(r.clone()),
            _ => pair(&dev, peer),
        };
        saves.push(chat_row(&row, chat_id, Some(Jv::Str(peer.clone())), identity, false, room));
    }
    if !groups.is_empty() && shared {
        for row in &groups {
            let id = string_of(row.get("id"));
            if have.contains(&id) {
                continue;
            }
            let room = match row.get("roomId") {
                Some(Jv::Str(r)) => Jv::Str(r.clone()),
                _ => Jv::Str(id.clone()),
            };
            saves.push(chat_row(row, Jv::Str(id), None, identity, true, room));
        }
        return Ok(json!({ "do": "chats", "saves": Jv::Arr(saves).text(), "wait": null, "done": true }));
    }
    let wait = (!groups.is_empty()).then(|| Jv::Arr(groups.clone()).text());
    Ok(json!({ "do": "chats", "saves": Jv::Arr(saves).text(), "wait": wait, "done": groups.is_empty() }))
}

/// The items of a list that name `field`, each with `tag` set to the identity.
fn tagged_items(raw: &str, field: &str, tag: &str, identity: &str) -> Result<String, CoreError> {
    let mut out = Vec::new();
    for item in each(&parse_or(Some(raw), Jv::Arr(Vec::new())))? {
        if item.truthy() && matches!(item.get(field), Some(Jv::Str(_))) {
            let mut o = item.spread();
            o.set(tag, Jv::s(identity));
            out.push(Jv::Obj(o));
        }
    }
    Ok(Jv::Arr(out).text())
}

/// `Object.entries(v)` of a parsed value.
fn entries(v: &Jv) -> Result<Vec<(U16, Jv)>, CoreError> {
    Ok(match v {
        Jv::Null => return Err(type_error("Cannot convert undefined or null to object")),
        Jv::Obj(o) => o.iter().map(|(k, v)| (u16s(k), v.clone())).collect(),
        Jv::Arr(a) => a.iter().enumerate().map(|(i, v)| (u16s(&i.to_string()), v.clone())).collect(),
        Jv::Str(s) => s.iter().enumerate().map(|(i, u)| (u16s(&i.to_string()), Jv::Str(vec![*u]))).collect(),
        _ => Vec::new(),
    })
}

fn declined(raw: &str, identity: &str) -> Result<String, CoreError> {
    let marks: Vec<Jv> = entries(&parse_or(Some(raw), Jv::Obj(JsObject::new())))?
        .into_iter()
        .filter(|(_, at)| matches!(at, Jv::Num(_)))
        .map(|(peer, at)| Jv::Arr(vec![at_identity(&peer, identity), at]))
        .collect();
    Ok(Jv::Arr(marks).text())
}

/// `rekeyToIdentity(raw, identity, field?)`: null when the value is no list or map.
fn rekey(raw: &str, identity: &str, field: Option<&str>) -> Option<String> {
    match parse_or(Some(raw), Jv::Null) {
        Jv::Arr(a) => Some(
            Jv::Arr(
                a.into_iter()
                    .map(|item| match (field, &item) {
                        (Some(f), Jv::Obj(o)) => match o.get(f) {
                            Some(Jv::Str(s)) => {
                                let mut o = o.clone();
                                o.set(f, at_identity(s, identity));
                                Jv::Obj(o)
                            }
                            _ => item.clone(),
                        },
                        (None, Jv::Str(s)) => at_identity(s, identity),
                        _ => item.clone(),
                    })
                    .collect(),
            )
            .text(),
        ),
        Jv::Obj(o) => {
            let mut out = Jv::obj();
            for (k, v) in o.iter() {
                let Jv::Str(key) = at_identity(&u16s(k), identity) else { unreachable!() };
                out.set(&String::from_utf16_lossy(&key), v.clone());
            }
            Some(Jv::Obj(out).text())
        }
        _ => None,
    }
}

fn rekeyed(raw: &str, identity: &str, field: Option<&str>) -> Value {
    match rekey(raw, identity, field) {
        Some(t) => json!({ "do": "union", "raw": t }),
        None => json!({ "do": "keep" }),
    }
}

#[allow(clippy::too_many_arguments)]
fn relation(key: &str, raw: &str, identity: &str, device: &Jv, categories: Option<&str>, have: &[String], shared: bool, now: &str) -> Result<Value, CoreError> {
    Ok(match key {
        "aregoland_contacts" => json!({ "do": "contacts", "contacts": contacts(raw, identity, categories, now)?.text() }),
        "aregoland_blocked" | "aregoland_blocked_labels" => json!({ "do": "union", "raw": raw }),
        "aregoland_chats" => chats(raw, identity, device, have, shared)?,
        "aregoland_contact_requests" => json!({ "do": "requests", "items": tagged_items(raw, "deviceId", "identityId", identity)? }),
        "aregoland_contact_requests_declined" => json!({ "do": "declined", "marks": declined(raw, identity)? }),
        "aregoland_contact_outbox" => json!({ "do": "outbox", "items": tagged_items(raw, "targetDeviceId", "fromIdentityId", identity)? }),
        "aregoland_delivery_queue" => json!({ "do": "orders", "value": parse_or(Some(raw), Jv::Arr(Vec::new())).text() }),
        "aregoland_sending_ledger" => json!({ "do": "ledger", "value": parse_or(Some(raw), Jv::Null).text() }),
        "aregoland_pairing_offers" => json!({ "do": "asked", "value": parse_or(Some(raw), Jv::Null).text() }),
        "aregoland_muted_chats" | "aregoland_calls_seen" | "aregoland_contact_notes" => rekeyed(raw, identity, None),
        "aregoland_call_log" => rekeyed(raw, identity, Some("contactId")),
        // Categories ride with the contacts, a contact is mutual by being one,
        // grants and anything unknown are kept aside.
        _ => json!({ "do": "keep" }),
    })
}

// ── a shared item ───────────────────────────────────────────────────────────

fn shared(key: &str, raw: &str, identity: &str, device: &Jv) -> Result<Value, CoreError> {
    if let Some((_, prefix)) = SHOPPING.iter().find(|(k, _)| *k == key) {
        return Ok(json!({ "target": format!("{prefix}{identity}"), "raw": raw }));
    }
    if key == "aregoland_calendar_invitations" {
        let Jv::Arr(list) = parse_or(Some(raw), Jv::Arr(Vec::new())) else {
            return Err(type_error("list.map is not a function"));
        };
        let tagged: Vec<Jv> = list
            .into_iter()
            .map(|inv| match &inv {
                Jv::Obj(_) | Jv::Arr(_) if !truthy(inv.get("toDeviceId")) => {
                    let mut o = inv.spread();
                    o.set("toDeviceId", device.clone());
                    Jv::Obj(o)
                }
                _ => inv,
            })
            .collect();
        return Ok(json!({ "target": null, "raw": Jv::Arr(tagged).text() }));
    }
    Ok(json!({ "target": null, "raw": raw }))
}

fn device_of(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("profile merge: the device is no JSON".into()))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Classify { key } => json!(classify(&key)),
        Query::Union { main, stand } => {
            let (raw, conflict) = union(main.as_deref(), &stand);
            json!({ "raw": raw, "conflict": conflict })
        }
        Query::Keep { kept, key, raw } => json!(keep(kept.as_deref(), &key, &raw)?),
        Query::Plan { keys, separated, classes, identity, keys_device, known, spaces } => plan(&keys, separated, &classes, identity.as_deref(), &keys_device, known, spaces.as_deref())?,
        Query::Relation { key, raw, identity, device, categories, have, shared: with_shared, now } => {
            relation(&key, &raw, &identity, &device_of(&device)?, categories.as_deref(), &have, with_shared, &now)?
        }
        Query::Shared { key, raw, identity, device } => shared(&key, &raw, &identity, &device_of(&device)?)?,
    })
}
