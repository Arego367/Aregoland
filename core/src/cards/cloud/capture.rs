//! What this device keeps about its own pictures going out by themselves:
//! the photo backup into the cloud (`src/app/lib/photo-backup-manager.ts`,
//! 10.20 „Android native layer (photo backup)", 939) and the Nest's
//! auto-capture (`src/app/lib/nest/nest-capture-settings.ts` and the waiting
//! list of `nest-capture-manager.ts`, 577s, 939). Every value is per account
//! on the device (`<deviceId>`), never sent:
//!
//! ```text
//! aregoland.photoBackup.enabled.v1.<deviceId>     "1" = on; absent = off
//! aregoland.photoBackup.folderId.v1.<deviceId>    the „Aufnahmen" folder's id (a cache)
//! aregoland.photoBackup.retryQueue.v1.<deviceId>  JSON [item, …] waiting to upload, newest 500
//! aregoland.nestCapture.waitingQueue.v1.<deviceId> JSON [item, …] waiting for Wi-Fi, newest 500
//! aregoland.nestCapture.v1.<deviceId>.<area>      "1" on / "0" off; absent = the start value
//! ```
//!
//! Items are the native bridge's gallery items, kept as their JSON text.
//! The photo backup's rule: while it is off nothing waits — taking the list
//! empties it, and a failed upload is not noted (2949 J F4). The Nest's start
//! values: photos and videos on, documents off; only photos and videos come
//! from the gallery, so only they need its observer.
//!
//! These values are read with a refused write waiting on the shelf (6916):
//! past it, a full store lost the parked pictures at the next save, and an
//! area switched off went on being captured.

use crate::doors::families;
use crate::doors::LocalKey;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// The event the Nest cards and the capture manager hear on a switch change.
pub const NEST_SWITCH_CHANGED: &str = "aregoland-nest-capture-changed";

const LIST_CAP: usize = 500;

/// The two waiting lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum List {
    /// The photo backup's failed or parked uploads.
    Backup,
    /// The Nest capture's items waiting for Wi-Fi.
    Nest,
}

impl List {
    pub fn parse(s: &str) -> Option<List> {
        match s {
            "backup" => Some(List::Backup),
            "nest" => Some(List::Nest),
            _ => None,
        }
    }

    fn key(self, device_id: &str) -> LocalKey {
        match self {
            List::Backup => families::AREGOLAND_PHOTOBACKUP_RETRYQUEUE_V1_.key(device_id),
            List::Nest => families::AREGOLAND_NESTCAPTURE_WAITINGQUEUE_V1_.key(device_id),
        }
    }
}

fn stored(cx: &Context, key: &LocalKey) -> Option<Vec<u8>> {
    cx.store.get(key).ok().flatten()
}

// ── the photo backup's switch and folder ────────────────────────────────────

/// `isPhotoBackupEnabledPref`.
pub fn backup_on(cx: &Context, device_id: &str) -> bool {
    stored(cx, &families::AREGOLAND_PHOTOBACKUP_ENABLED_V1_.key(device_id)).is_some_and(|v| v == b"1")
}

/// `setPhotoBackupEnabledPref`: on = `"1"`, off = no value.
pub fn set_backup(cx: &Context, device_id: &str, on: bool) {
    let key = families::AREGOLAND_PHOTOBACKUP_ENABLED_V1_.key(device_id);
    let _ = if on { cx.store.put(&key, b"1") } else { cx.store.remove(&key) };
}

/// `getCachedFolderId`.
pub fn backup_folder(cx: &Context, device_id: &str) -> Option<String> {
    stored(cx, &families::AREGOLAND_PHOTOBACKUP_FOLDERID_V1_.key(device_id)).map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// `setCachedFolderId` (a refused write is fine: it is looked up again).
pub fn set_backup_folder(cx: &Context, device_id: &str, id: &str) {
    let _ = cx.store.put(&families::AREGOLAND_PHOTOBACKUP_FOLDERID_V1_.key(device_id), id.as_bytes());
}

// ── the waiting lists ───────────────────────────────────────────────────────

/// `loadRetryQueue` / `loadWaiting`: nothing, no JSON or no list = empty.
pub fn load(cx: &Context, list: List, device_id: &str) -> Vec<Jv> {
    match stored(cx, &list.key(device_id)) {
        Some(b) if !b.is_empty() => match Jv::parse(&String::from_utf8_lossy(&b)) {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

/// `saveRetryQueue` / `saveWaiting`: empty = no value; else the newest 500.
fn save(cx: &Context, list: List, device_id: &str, mut items: Vec<Jv>) {
    let key = list.key(device_id);
    if items.is_empty() {
        let _ = cx.store.remove(&key);
        return;
    }
    if items.len() > LIST_CAP {
        items.drain(..items.len() - LIST_CAP);
    }
    let _ = cx.store.put(&key, Jv::Arr(items).text().as_bytes());
}

/// `parkQueue`: these items wait behind the ones already waiting.
pub fn park(cx: &Context, list: List, device_id: &str, items: Vec<Jv>) {
    let mut all = load(cx, list, device_id);
    all.extend(items);
    save(cx, list, device_id, all);
}

/// One failed photo upload is noted — only while the backup is on.
pub fn note_failed(cx: &Context, device_id: &str, item: Jv) -> bool {
    if !backup_on(cx, device_id) {
        return false;
    }
    park(cx, List::Backup, device_id, vec![item]);
    true
}

/// `dropPendingWork`'s stored half: the list is emptied.
pub fn clear(cx: &Context, list: List, device_id: &str) {
    save(cx, list, device_id, Vec::new());
}

/// What `drainRetryQueue` / `drainWaiting` take back into the working queue:
/// the list, which is emptied. The photo backup switched off drops its list
/// instead (`off` — the caller drops its working queue too).
pub fn take(cx: &Context, list: List, device_id: &str) -> (Vec<Jv>, bool) {
    if list == List::Backup && !backup_on(cx, device_id) {
        clear(cx, list, device_id);
        return (Vec::new(), true);
    }
    let items = load(cx, list, device_id);
    if items.is_empty() {
        return (items, false);
    }
    clear(cx, list, device_id);
    (items, false)
}

// ── the Nest's auto-capture switches ────────────────────────────────────────

/// The start value of an area; `None` for an area the web's table did not
/// have (it answered `undefined`).
fn start_value(area: &str) -> Option<bool> {
    match area {
        "photos" | "videos" => Some(true),
        "documents" => Some(false),
        _ => None,
    }
}

fn switch_key(device_id: &str, area: &str) -> LocalKey {
    families::AREGOLAND_NESTCAPTURE_V1_.key(&format!("{device_id}.{area}"))
}

/// `isNestAutoCapture`: the choice made, else the start value.
pub fn nest_switch(cx: &Context, device_id: &str, area: &str) -> Option<bool> {
    match stored(cx, &switch_key(device_id, area)) {
        None => start_value(area),
        Some(v) => Some(v == b"1"),
    }
}

/// `setNestAutoCapture`: „off" is stored as `"0"`, so the start value holds
/// only while nothing was chosen.
pub fn set_nest_switch(cx: &Context, device_id: &str, area: &str, on: bool) {
    let _ = cx.store.put(&switch_key(device_id, area), if on { b"1" } else { b"0" });
}

/// `nestCaptureNeedsObserver`: photos or videos on.
pub fn needs_observer(cx: &Context, device_id: &str) -> bool {
    ["photos", "videos"].into_iter().any(|a| nest_switch(cx, device_id, a) == Some(true))
}

/// The items handed over as their JSON text: a list.
pub fn items_of(text: &str) -> Result<Vec<Jv>, CoreError> {
    match Jv::parse(text) {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(CoreError::Format("cloud capture: items are no JSON list".into())),
    }
}
