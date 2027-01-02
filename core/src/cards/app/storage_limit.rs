//! How full this device may get and what follows from it (4933h), moved into
//! the core from `src/app/lib/storage-limit.ts` (851, 940, 1445r, 870r,
//! 2941h). Asked as card App part `storagelimit`:
//!
//! * **the device's own limit** (851): the stored text read back
//!   (`limitOf`) — nothing stored and `unlimited` are no limit, so is
//!   anything that is no finite number above 0; the choice written
//!   (`rawOf`): no limit as `unlimited`, else the bytes rounded down;
//! * **the pressure** (`pressure`): with a limit above 0 and a known usage
//!   the share used, „near" from 90 % of the limit, „over" from 100 %;
//!   without either nothing is near or over;
//! * **not copying twice** (`skipCopy`): a new redundant local copy is left
//!   out only under a limit above 0, a known usage, for a file of at least
//!   1 MB that would bring the device to 90 % of the limit or past it;
//! * **the device itself tight** (940/1445r, `tight`): a key store that
//!   refused a write as full is tight whatever the estimate says; else the
//!   usage from 90 % of a known quota above 0;
//! * **can a file lie here at all** (870r, `fit`): a size that is no finite
//!   number above 0 says nothing; a size past the own limit is blocked by
//!   the limit, else one past a known quota above 0 by the device;
//! * **what the key store is spent on** (1445r, `groups`): each entry under
//!   the first group whose beginning it carries (longer beginnings first),
//!   the rest under „other"; the sums largest first, equal sums in the order
//!   their group was first met;
//! * **how often** (`refreshDue`, `warnDue`, `noticeDue`): the estimate is
//!   fetched again at most every 20 s, the „limit reached" warning comes at
//!   most every 10 minutes, the „space is tight" notice at most every 10
//!   minutes and at most three times after one start;
//! * **a full key store** (1445r, `full`, 5988e): only a write refused as
//!   full counts — a store that is closed (a private window) is not full;
//! * **the two toasts** (`toast`, 5988e): the „limit reached" warning stays
//!   8 s, the „space is tight" notice 10 s, and names only the way of making
//!   room oneself when the cloud sync is off;
//! * **a size for people** (`size`, 7348): the rounded number and its unit,
//!   apart, because the shell writes the number in the app language: 1024
//!   steps B/KB/MB/GB/TB, or with `decimal` 1000 steps B/kB/MB/GB/TB/PB (a
//!   provider's and a Nest's space); one decimal below 100 (whole bytes
//!   always), nothing, nonsense and below 0 as 0 B.
//!
//! Numbers cross as JavaScript's `String(n)` (`null` where the web has
//! none), read back with `Number(text)`. The device's store, the estimate,
//! the clock and the last times, the toasts and the change event stay on
//! the web.

use serde_json::{json, Map, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// The stored text of „no limit".
pub const UNLIMITED: &str = "unlimited";
/// From this share of the limit the storage counts as nearly full.
pub const STORAGE_NEAR_RATIO: f64 = 0.9;
/// From this share of the quota the device itself counts as full (940).
pub const DEVICE_QUOTA_NEAR_RATIO: f64 = 0.9;
/// Only media from this size on are kept from being copied twice (1 MB).
pub const LARGE_MEDIA_BYTES: f64 = 1024.0 * 1024.0;
/// The estimate is fetched again at most this often.
pub const ESTIMATE_THROTTLE_MS: f64 = 20_000.0;
/// The warning and the notice come at most this often.
pub const WARN_COOLDOWN_MS: f64 = 10.0 * 60.0 * 1000.0;
/// The notice comes at most this many times after one start.
pub const MAX_TIGHT_NOTICES_PER_SESSION: f64 = 3.0;

/// Beginning of a key → the name for people; the first match wins.
const GROUPS: &[(&str, &str)] = &[
    ("aregoland_moments", "settings.storageLimit.groupMoments"),
    ("aregoland_chat", "settings.storageLimit.groupChats"),
    ("aregoland_space_chat", "settings.storageLimit.groupChats"),
    ("aregoland_diary", "settings.storageLimit.groupDiary"),
    ("aregoland_passwords", "settings.storageLimit.groupPasswords"),
    ("aregoland_vault_cards", "settings.storageLimit.groupPasswords"),
    ("aregoland_vault_filter", "settings.storageLimit.groupPasswords"),
    ("aregoland_vault_passkeys", "settings.storageLimit.groupPasswords"),
    ("aregoland_calendar", "settings.storageLimit.groupCalendar"),
    ("aregoland_contacts", "settings.storageLimit.groupPeople"),
    ("aregoland_weather", "settings.storageLimit.groupWeather"),
    ("aregoland_air_cache_", "settings.storageLimit.groupWeather"),
    ("aregoland_marine_cache_", "settings.storageLimit.groupWeather"),
    ("aregoland_climate_cache_", "settings.storageLimit.groupWeather"),
    ("aregoland_pinboard", "settings.storageLimit.groupSpaces"),
    ("aregoland_poll", "settings.storageLimit.groupSpaces"),
    ("aregoland_shopping", "settings.storageLimit.groupSpaces"),
    ("aregoland_budget", "settings.storageLimit.groupSpaces"),
    ("aregoland_group_", "settings.storageLimit.groupSpaces"),
    ("aregoland_attachment_", "settings.storageLimit.groupSpaces"),
    ("aregoland_pending_guardian_deliveries", "settings.storageLimit.groupFamily"),
    ("aregoland_child", "settings.storageLimit.groupFamily"),
    ("aregoland_audit_", "settings.storageLimit.groupFamily"),
    ("aregoland_theme", "settings.storageLimit.groupAppearance"),
    ("aregoland_background", "settings.storageLimit.groupAppearance"),
];
/// Everything no group names.
const OTHER: &str = "settings.storageLimit.groupOther";

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("storagelimit: {why}"))
}

/// `Number(text)`.
fn number(text: &str) -> f64 {
    crate::js::js_number(&Value::String(text.to_string()))
}

/// `String(n)`.
fn text(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n == f64::INFINITY {
        "Infinity".into()
    } else if n == f64::NEG_INFINITY {
        "-Infinity".into()
    } else {
        crate::js::js_num(n)
    }
}

/// `Math.round(n)`: halves go up.
fn round(n: f64) -> f64 {
    let f = n.floor();
    if n - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `loadStorageLimit` on the stored text (`None`: nothing stored).
pub fn limit_of(raw: Option<&str>) -> Option<f64> {
    let raw = raw?;
    if raw == UNLIMITED {
        return None;
    }
    let n = number(raw);
    (n.is_finite() && n > 0.0).then_some(n)
}

/// `saveStorageLimit`'s stored text.
pub fn raw_of(bytes: Option<f64>) -> String {
    match bytes {
        None => UNLIMITED.into(),
        Some(b) => text(b.floor()),
    }
}

/// `pressureFrom`: the share used, near, over (`None` share: no limit or no usage).
pub fn pressure(usage: Option<f64>, limit: Option<f64>) -> (Option<f64>, bool, bool) {
    match (usage, limit) {
        (Some(usage), Some(limit)) if !(limit <= 0.0) => {
            let ratio = usage / limit;
            (Some(ratio), ratio >= STORAGE_NEAR_RATIO, ratio >= 1.0)
        }
        _ => (None, false, false),
    }
}

/// `shouldSkipCopyFor`.
pub fn skip_copy(incoming: f64, usage: Option<f64>, limit: Option<f64>) -> bool {
    let Some(limit) = limit else { return false };
    if limit <= 0.0 {
        return false;
    }
    let Some(usage) = usage else { return false };
    if incoming < LARGE_MEDIA_BYTES {
        return false;
    }
    (usage + incoming) / limit >= STORAGE_NEAR_RATIO
}

/// `isDeviceStorageTight`, with whether the key store refused a write as full.
pub fn tight(key_store_full: bool, usage: Option<f64>, quota: Option<f64>) -> bool {
    if key_store_full {
        return true;
    }
    match (usage, quota) {
        (Some(usage), Some(quota)) if !(quota <= 0.0) => usage / quota >= DEVICE_QUOTA_NEAR_RATIO,
        _ => false,
    }
}

/// `storageFitBlocker`: why a file of this size can never lie here.
pub fn fit(size: f64, limit: Option<f64>, quota: Option<f64>) -> Option<(&'static str, f64)> {
    if !size.is_finite() || size <= 0.0 {
        return None;
    }
    if let Some(limit) = limit {
        if size > limit {
            return Some(("limit", limit));
        }
    }
    if let Some(quota) = quota {
        if quota > 0.0 && size > quota {
            return Some(("device", quota));
        }
    }
    None
}

/// The group a key's room counts under.
pub fn group_of(key: &str) -> &'static str {
    GROUPS.iter().find(|(prefix, _)| key.starts_with(prefix)).map_or(OTHER, |(_, label)| label)
}

/// `measureKeyStore`'s sums: largest first, equal ones in first-met order.
pub fn groups(entries: &[(String, f64)]) -> Vec<(&'static str, f64)> {
    let mut sums: Vec<(&'static str, f64)> = Vec::new();
    for (key, chars) in entries {
        let label = group_of(key);
        match sums.iter_mut().find(|(l, _)| *l == label) {
            Some((_, sum)) => *sum += chars,
            None => sums.push((label, 0.0 + chars)),
        }
    }
    // `Array.prototype.sort` is stable; a comparison that is NaN counts as equal.
    sums.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    sums
}

/// `maybeRefreshStorageEstimate`: is it time to fetch the estimate again?
pub fn refresh_due(now: f64, last: f64) -> bool {
    !(now - last < ESTIMATE_THROTTLE_MS)
}

/// `warnStorageLimitReached`: may the warning come now?
pub fn warn_due(now: f64, last: f64) -> bool {
    !(now - last < WARN_COOLDOWN_MS)
}

/// `noticeCleanupNotAllowed`: may the notice come now?
pub fn notice_due(now: f64, last: f64, count: f64) -> bool {
    if count >= MAX_TIGHT_NOTICES_PER_SESSION {
        return false;
    }
    !(last != 0.0 && now - last < WARN_COOLDOWN_MS)
}

/// How long the „limit reached" warning stays.
pub const WARN_TOAST_MS: f64 = 8_000.0;
/// How long the „space is tight" notice stays.
pub const NOTICE_TOAST_MS: f64 = 10_000.0;

/// `isKeyStoreFull`: does the local store's last refusal say it is full?
pub fn key_store_full(failure: Option<&str>) -> bool {
    failure == Some("full")
}

/// The toast's text key and how long it stays: `warn` or `notice`.
pub fn toast(which: &str, cloud_off: bool) -> Option<(&'static str, f64)> {
    Some(match which {
        "warn" => ("settings.storageLimit.warnToast", WARN_TOAST_MS),
        "notice" if cloud_off => ("settings.storageLimit.tightNoCloudToast", NOTICE_TOAST_MS),
        "notice" => ("settings.storageLimit.tightNoConsentToast", NOTICE_TOAST_MS),
        _ => return None,
    })
}

/// A size for people: the rounded number and its unit. The shell writes the
/// number in the app language (Vision, rule 188).
pub fn size_parts(bytes: f64, decimal: bool) -> (f64, &'static str) {
    if !bytes.is_finite() || bytes <= 0.0 {
        return (0.0, "B");
    }
    let (step, units): (f64, &[&'static str]) =
        if decimal { (1000.0, &["B", "kB", "MB", "GB", "TB", "PB"]) } else { (1024.0, &["B", "KB", "MB", "GB", "TB"]) };
    let mut n = bytes;
    let mut i = 0;
    while n >= step && i < units.len() - 1 {
        n /= step;
        i += 1;
    }
    (if n >= 100.0 || i == 0 { round(n) } else { round(n * 10.0) / 10.0 }, units[i])
}

/// The size as one text with a point, for the native cloud list only.
pub fn format_bytes(bytes: f64) -> String {
    let (n, unit) = size_parts(bytes, false);
    format!("{} {unit}", text(n))
}

/// A count as JSON writes it: whole numbers without a fraction.
fn count(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

/// `{"storagelimit": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "storagelimit question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    let raw = |k: &str| -> Result<Option<String>, CoreError> {
        match a.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.clone())),
            Some(_) => Err(bad(format!("`{k}` is no text"))),
        }
    };
    let num = |k: &str| -> Result<f64, CoreError> {
        match a.get(k) {
            Some(Value::String(s)) => Ok(number(s)),
            _ => Err(bad(format!("`{k}` is no number text"))),
        }
    };
    let opt = |k: &str| -> Result<Option<f64>, CoreError> {
        match a.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(number(s))),
            Some(_) => Err(bad(format!("`{k}` is no number text"))),
        }
    };
    let flag = |k: &str| -> Result<bool, CoreError> {
        match a.get(k) {
            Some(Value::Bool(b)) => Ok(*b),
            _ => Err(bad(format!("`{k}` is no flag"))),
        }
    };
    Ok(match q.as_str() {
        "limitOf" => json!(limit_of(raw("raw")?.as_deref()).map(text)),
        "rawOf" => json!(raw_of(opt("bytes")?)),
        "pressure" => {
            let (ratio, near, over) = pressure(opt("usage")?, opt("limit")?);
            json!({ "ratio": ratio.map(text), "near": near, "over": over })
        }
        "skipCopy" => json!(skip_copy(num("incoming")?, opt("usage")?, opt("limit")?)),
        "tight" => json!(tight(flag("full")?, opt("usage")?, opt("quota")?)),
        "fit" => match fit(num("size")?, opt("limit")?, opt("quota")?) {
            None => Value::Null,
            Some((reason, capacity)) => json!({ "reason": reason, "capacityBytes": text(capacity) }),
        },
        "groups" => {
            let Some(Value::Array(list)) = a.get("entries") else { return Err(bad("`entries` is no list".into())) };
            let mut entries = Vec::with_capacity(list.len());
            for e in list {
                match e.as_array().map(Vec::as_slice) {
                    Some([Value::String(key), Value::String(chars)]) => entries.push((key.clone(), number(chars))),
                    _ => return Err(bad("an entry is no [key, chars text]".into())),
                }
            }
            Value::Array(
                groups(&entries)
                    .into_iter()
                    .map(|(label, chars)| {
                        let mut o = Map::new();
                        o.insert("labelKey".into(), json!(label));
                        o.insert("chars".into(), count(chars));
                        Value::Object(o)
                    })
                    .collect(),
            )
        }
        "refreshDue" => json!(refresh_due(num("now")?, num("last")?)),
        "warnDue" => json!(warn_due(num("now")?, num("last")?)),
        "noticeDue" => json!(notice_due(num("now")?, num("last")?, num("count")?)),
        "size" => {
            let (n, unit) = size_parts(num("bytes")?, a.get("decimal") == Some(&Value::Bool(true)));
            json!({ "n": count(n), "unit": unit })
        }
        "full" => json!(key_store_full(raw("failure")?.as_deref())),
        "toast" => {
            let which = raw("which")?.unwrap_or_default();
            let Some((key, ms)) = toast(&which, flag("cloudOff")?) else { return Err(bad(format!("no toast `{which}`"))) };
            json!({ "text": key, "durationMs": text(ms) })
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
