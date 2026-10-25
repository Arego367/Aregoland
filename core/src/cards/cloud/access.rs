//! The access to the person's own backup cloud (486k; TS
//! `src/app/lib/cloud-access-sync.ts`): the provider and its config (an S3
//! key, a WebDAV password) the backup transfer writes with, past the server.
//! One value per account, synced device to device as the value pot
//! `cloud_access` (last write wins on the engine's stamp in
//! `aregoland_backup_cloud_access_at`); the server never sees it.
//!
//! ```text
//! aregoland_backup_cloud_access = JSON { provider, config: {…}, label? }
//! ```
//!
//! [`known_to_removed`] (2949 E F2) answers whether a device removed since
//! may still know it: the value's last real change lies before the last
//! account-secret rotation (or has no stamp). The provider's key cannot be
//! taken back by the app — only replaced at the provider.

use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::transport::sync::json::parse_iso;
use crate::viewmodel::Context;

/// The window event the settings view listens to.
pub const CHANGED: &str = "aregoland-backup-cloud-access-updated";

/// `getBackupCloudAccess`: read with a refused write's shelf; anything that
/// is not `{provider: text, config: object}` is no access.
pub fn get(cx: &Context) -> Option<Jv> {
    let raw = cx.store.get(&keys::AREGOLAND_BACKUP_CLOUD_ACCESS).ok().flatten()?;
    if raw.is_empty() {
        return None;
    }
    let parsed = Jv::parse(&String::from_utf8_lossy(&raw))?;
    if !parsed.truthy() {
        return None;
    }
    let provider = match parsed.get("provider") {
        Some(p @ Jv::Str(_)) => p.clone(),
        _ => return None,
    };
    let config = match parsed.get("config") {
        Some(c @ (Jv::Obj(_) | Jv::Arr(_))) => c.clone(),
        _ => return None,
    };
    let mut out = Jv::obj();
    out.set("provider", provider);
    out.set("config", config);
    if let Some(l @ Jv::Str(_)) = parsed.get("label") {
        out.set("label", l.clone());
    }
    Some(Jv::Obj(out))
}

/// `setBackupCloudAccess`: stored, or nothing at all (no event, nothing to
/// send) — a value this device does not hold must not reach the others.
pub fn set(cx: &Context, access_text: &str) -> bool {
    cx.store.put(&keys::AREGOLAND_BACKUP_CLOUD_ACCESS, access_text.as_bytes()).is_ok()
}

/// `clearBackupCloudAccess`.
pub fn clear(cx: &Context) {
    let _ = cx.store.remove(&keys::AREGOLAND_BACKUP_CLOUD_ACCESS);
}

/// `applyAccess`: a value from an own device (`None` = it was removed there).
/// Answers whether the screens are to be told (a refused store is not).
pub fn apply(cx: &Context, value_text: Option<&str>) -> bool {
    match value_text {
        Some(t) => set(cx, t),
        None => cx.store.remove(&keys::AREGOLAND_BACKUP_CLOUD_ACCESS).is_ok(),
    }
}

/// `isBackupCloudAccessKnownToRemovedDevice`; `rotated_at` is the account
/// secret's last rotation (card 2), handed in by the caller.
pub fn known_to_removed(cx: &Context, rotated_at: Option<&str>) -> bool {
    if get(cx).is_none() {
        return false;
    }
    let Some(rotated) = rotated_at.and_then(parse_iso) else { return false };
    let changed = cx
        .store
        .get(&keys::AREGOLAND_BACKUP_CLOUD_ACCESS_AT)
        .ok()
        .flatten()
        .and_then(|b| parse_iso(&String::from_utf8_lossy(&b)));
    match changed {
        None => true,
        Some(c) => c < rotated,
    }
}
