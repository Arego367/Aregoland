//! What a backup takes and what a restore may write back (3835ay; TS
//! `src/app/lib/cloud-backup-engine.ts`; card 10 10.41).
//!
//! * **The sources**: per category the local keys (and prefixes, e.g. a
//!   chat's `aregoland_msg_<room>`) its package carries; the account anchors
//!   (identity, EUDI hash, AL-ID) go into every backup as the `account`
//!   package. The account secret is never in a backup (662).
//! * **The allow-list** (1629a): a restore writes back only what this device
//!   itself backs up — `backed_up` is that set, the one door the GDPR export
//!   guard reads too. Never, whatever the package says: the account secret,
//!   the contact device rosters (1606), the age level (2949s). The account
//!   anchors only from the `account` package, and only into an empty place
//!   (2941j). Keys outside the `aregoland` space are passed over.
//! * **The local manifest** (486t): what this device last laid into its
//!   cloud, from its upload state — the answer to another own device's „what
//!   is new?".
//!
//! The store stays the caller's (an engine, a test): the core names what to
//! read and decides per key what happens; the web reads and writes.

use crate::jsv::jv::{lossy, Jv};

use super::backup_keys::parse_package_key;

pub const ACCOUNT_CONTENT_TYPE: &str = "account";
pub const ACCOUNT_KEYS: [&str; 3] = ["aregoland_identity", "aregoland_eudi_hash", "aregoland_al_id"];

/// Never written back from a package, even should one of them land in a
/// source by mistake: the account secret (662: it leaves the device only over
/// the E2E pairing; replaced, all sync and backup would be readable after),
/// the contact device rosters (1606: their `attested` is a proof nobody
/// recomputed; the roster comes back attested at the next meeting), the age
/// level (2949s: a mirror of the server, set only by it).
const NEVER: [&str; 3] = ["aregoland_account_secret", "aregoland_contact_device_rosters", "aregoland_fsk"];

/// One category's source: its keys and prefixes.
pub struct Source {
    pub category: &'static str,
    pub keys: &'static [&'static str],
    pub prefixes: Option<&'static [&'static str]>,
}

const fn s(category: &'static str, keys: &'static [&'static str]) -> Source {
    Source { category, keys, prefixes: None }
}

/// `CATEGORY_SOURCES`, in its order.
///
/// * `spaces` carries the open join requests (1211): since 1157 the only proof
///   this device asked itself; without it a founder's yes is dropped.
/// * `settings` carries the child-device alias memory (1347h).
/// * `cloudFiles` is the INDEX only: the file bytes already lie at the user's
///   provider, and without the index they are worthless blobs. The replicas
///   (which device holds which file now) are left out: on a restored device
///   its own entries would be wrong.
/// * `kreis` carries the recipient lists the feed entries point at (1490bi).
/// * `tasks` carries the points (Vision#124): how they count with the closed
///   weeks, the systems, the entries, my redemptions.
/// * `pocketMoney` leaves out the outbox `aregoland_pocket_money_pending_*`: it
///   belongs to the sending path; a restored device would send it again.
/// * The old chat backgrounds `aregoland_chatbg_` are out (no one writes them).
/// * `chats` is text only (`aregoland_msg_<room>`); the media come through
///   `chatMedia`. House chats are `spaceChats` (tile „Haus"); old packages
///   still carry them under `chats` — both write the same key.
/// * The two media categories have no local keys: their bytes come through the
///   binary sources.
pub const SOURCES: [Source; 16] = [
    s("profile", &["aregoland_profile"]),
    s("people", &["aregoland_contacts", "aregoland_contact_categories", "aregoland_contact_categories_at", "aregoland_contact_status", "aregoland_blocked", "aregoland_blocked_labels"]),
    s("calendar", &["aregoland_calendar_events", "aregoland_calendar_time_blocks", "aregoland_calendar_labels", "aregoland_calendar_birthdays", "aregoland_calendar_days_config", "aregoland_calendar_layers", "aregoland_calendar_event_defaults"]),
    s("tasks", &["aregoland_tasks", "aregoland_task_lists", "aregoland_reward_config", "aregoland_past", "aregoland_points_systems", "aregoland_points_entries", "aregoland_points_redemptions"]),
    s("spaces", &["aregoland_spaces", "aregoland_spaces_order", "aregoland_space_appearance", "aregoland_space_custom_emojis", "aregoland_space_image_refs", "aregoland_deleted_spaces", "aregoland_space_deaths", "aregoland_space_versions", "aregoland_pending_join_requests"]),
    s("world", &["aregoland_world_filters", "aregoland_world_lists", "aregoland_world_seen", "aregoland_world_settings"]),
    s("settings", &["aregoland_language", "aregoland_dark_mode", "aregoland_start_screen", "aregoland_tabs", "aregoland_notifications", "aregoland_privacy_visibility", "aregoland_child_profiles", "aregoland_child_settings", "aregoland_child_alias_memory"]),
    s("cloudFiles", &["aregoland_cloud_index_folders", "aregoland_cloud_index_files", "aregoland_cloud_index_versions", "aregoland_cloud_index_tags", "aregoland_cloud_index_settings", "aregoland_cloud_index_providers"]),
    s("kreis", &["aregoland_moments", "aregoland_moments_recipients", "aregoland_moments_labels"]),
    s("diary", &["aregoland_diary_entries", "aregoland_diary_settings"]),
    s("passwords", &["aregoland_passwords", "aregoland_vault_cards", "aregoland_vault_filters", "aregoland_vault_filter_menu", "aregoland_vault_passkeys"]),
    s("pocketMoney", &["aregoland_pocket_money_config", "aregoland_pocket_money_ledger", "aregoland_pocket_money_requests"]),
    Source { category: "chats", keys: &["aregoland_chats"], prefixes: Some(&["aregoland_msg_"]) },
    s("spaceChats", &["aregoland_space_chats"]),
    s("chatMedia", &[]),
    s("spaceChatMedia", &[]),
];

/// A category's (or the account's) source as `{keys, prefixes?}`.
pub fn source_of(category: &str) -> Option<Jv> {
    let strs = |l: &[&str]| Jv::Arr(l.iter().map(|k| Jv::s(k)).collect());
    let mut o = Jv::obj();
    if category == ACCOUNT_CONTENT_TYPE {
        o.set("keys", strs(&ACCOUNT_KEYS));
        return Some(Jv::Obj(o));
    }
    let src = SOURCES.iter().find(|s| s.category == category)?;
    o.set("keys", strs(src.keys));
    if let Some(p) = src.prefixes {
        o.set("prefixes", strs(p));
    }
    Some(Jv::Obj(o))
}

/// `backedUpStorageKeys`: the account anchors and every category's keys
/// (once each, in order), and the prefixes.
pub fn backed_up() -> (Vec<&'static str>, Vec<&'static str>) {
    let mut keys: Vec<&'static str> = ACCOUNT_KEYS.to_vec();
    let mut prefixes = Vec::new();
    for src in &SOURCES {
        for k in src.keys {
            if !keys.contains(k) {
                keys.push(k);
            }
        }
        prefixes.extend(src.prefixes.unwrap_or(&[]));
    }
    (keys, prefixes)
}

/// `isRestorableBackupKey`: true exactly when this device would put the key
/// into a package itself (1629a: an allow-list, derived from the sources, not
/// a list of forbidden names — a new key is restorable in the same move that
/// backs it up). The union of all categories, not each its own: the attacker
/// chooses the path, and the category stands in the path.
pub fn restorable(key: &str) -> bool {
    let (keys, prefixes) = backed_up();
    keys.contains(&key) || prefixes.iter().any(|p| key.starts_with(p))
}

/// `collectCategory`'s names to read, in order: the source's keys, then the
/// store's keys under one of its prefixes (the caller reads them and keeps
/// the present ones; a name twice is read once).
pub fn collect_names(keys: &[String], prefixes: &[String], store_keys: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for k in keys.iter().chain(store_keys.iter().filter(|k| prefixes.iter().any(|p| k.starts_with(p.as_str())))) {
        if !out.contains(k) {
            out.push(k.clone());
        }
    }
    out
}

/// What `applyCategory` does with one key of a package.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Apply {
    /// Outside the `aregoland` space: passed over, not counted.
    Skip,
    /// Refused here (never-key, an anchor outside `account`, not backed up).
    Drop,
    /// An account anchor: written only into an empty place.
    IfEmpty,
    Write,
}

impl Apply {
    pub fn name(self) -> &'static str {
        match self {
            Apply::Skip => "skip",
            Apply::Drop => "drop",
            Apply::IfEmpty => "ifEmpty",
            Apply::Write => "write",
        }
    }
}

/// `applyCategory`'s decision for `key`.
pub fn apply(key: &str, allow_account_keys: bool) -> Apply {
    if !key.starts_with("aregoland") {
        return Apply::Skip;
    }
    let anchor = ACCOUNT_KEYS.contains(&key);
    if NEVER.contains(&key) || (anchor && !allow_account_keys) || !restorable(key) {
        return Apply::Drop;
    }
    if anchor { Apply::IfEmpty } else { Apply::Write }
}

/// `getLocalBackupManifest` from the stored upload state (`None` = nothing
/// stored); `Err` where the web threw (a stored `null`, a non-text path).
pub fn manifest(raw: Option<&str>, fallback_device: Option<&str>) -> Result<Jv, &'static str> {
    // `raw ? JSON.parse(raw) : {}`, a broken text is `{}` too.
    let state = match raw.filter(|r| !r.is_empty()) {
        None => Jv::Obj(Jv::obj()),
        Some(r) => Jv::parse(r).unwrap_or(Jv::Obj(Jv::obj())),
    };
    let entries: Vec<(String, Jv)> = match state {
        Jv::Null => return Err("TypeError: Cannot convert undefined or null to object"),
        Jv::Obj(o) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
        Jv::Arr(a) => a.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        Jv::Str(s) => s.iter().enumerate().map(|(i, u)| (i.to_string(), Jv::Str(vec![*u]))).collect(),
        _ => Vec::new(),
    };
    let mut out = Vec::new();
    for (category, entry) in entries {
        let key = match entry.get("storageKey") {
            Some(k) if k.truthy() => k,
            _ => continue,
        };
        let Jv::Str(key) = key else { return Err("TypeError: storageKey.slice is not a function") };
        let key = lossy(key);
        let device = parse_package_key(&key).and_then(|p| p.get("deviceId").cloned()).unwrap_or_else(|| Jv::s(fallback_device.unwrap_or("")));
        let mut m = Jv::obj();
        m.set("storageKey", Jv::s(&key));
        m.set("category", Jv::s(&category));
        m.set("deviceId", device);
        // `changeTs: undefined` leaves the member out, as JSON.stringify does.
        if let Some(at) = entry.get("changeTs") {
            m.set("updatedAt", at.clone());
        }
        m.set("sizeBytes", Jv::Num(0.0));
        out.push(Jv::Obj(m));
    }
    Ok(Jv::Arr(out))
}
