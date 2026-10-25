//! The provider secrets of the user cloud (524ax, 548g; TS
//! `src/app/lib/cloud-folder-secret-sync.ts`): the secret fields of a folder's
//! provider chain position (`<folderId>:<position>`) and of a wallet account
//! (`account:<uuid>`, position 0) — S3 `secretKey`, WebDAV and NextCloud
//! `password`. They travel only device to device (pot `cloud_folder_secret`,
//! end to end), never to the server.
//!
//! ```text
//! aregoland_cloud_folder_secrets = JSON [ { id, folderId, position, provider, secrets: {…}, updatedAt }, … ]
//! ```
//!
//! Last write wins on `updatedAt` (a missing stamp is the epoch); a deletion
//! note not older than the record keeps it out. Unlike the index, a save
//! does not ask whether the store took the list (the web code did not) — a
//! clone finding, kept. The non-secret rest of a config lives in the index
//! (`providerAccountRef`).
//!
//! The table of secret fields is the core's; the house cloud
//! (`space-cloud-folder-secret-sync.ts`) still reads its TypeScript copy until
//! its own cover, and `cloud-providers.json` holds the two equal.

use std::sync::Arc;

use crate::doors::keys;
use crate::jsv::jv::{type_error, Jv};
use crate::store::Store;
use crate::transport::sync::json::iso;
use crate::transport::sync::tombstones::Tombstones;
use crate::viewmodel::{Context, CoreError};

use super::index::{js_string, list, same, ts};

/// The deletion-note pot and the sync pot of the store.
pub const POT: &str = "cloud_folder_secret";
/// The window event the screens listen to.
pub const CHANGED: &str = "aregoland-cloud-folder-secrets-changed";

/// `FOLDER_PROVIDER_SECRET_FIELDS`: the only fields kept secret per provider.
pub fn secret_fields(provider: &str) -> Option<&'static [&'static str]> {
    match provider {
        "custom-s3" => Some(&["secretKey"]),
        "webdav" | "nextcloud" => Some(&["password"]),
        _ => None,
    }
}

/// `extractProviderSecrets`: only the filled secret fields, or none (an
/// empty field in the editor means „keep the stored one").
pub fn extract(provider: &str, config: Option<&Jv>) -> Option<Jv> {
    let fields = secret_fields(provider)?;
    let config = config.filter(|c| c.truthy() && matches!(c, Jv::Obj(_) | Jv::Arr(_)))?;
    let mut out = Jv::obj();
    for f in fields {
        match config.get(f) {
            None | Some(Jv::Null) => {}
            Some(Jv::Str(s)) if s.is_empty() => {}
            Some(v) => out.set(f, v.clone()),
        }
    }
    (!out.is_empty()).then_some(Jv::Obj(out))
}

/// `stripProviderSecretFields`: the config without its secret fields.
pub fn strip(provider: &str, config: &Jv) -> Jv {
    let own = config.spread();
    let Some(fields) = secret_fields(provider) else { return Jv::Obj(own) };
    let mut out = Jv::obj();
    for (k, v) in own.iter() {
        if !fields.contains(&k) {
            out.set(k, v.clone());
        }
    }
    Jv::Obj(out)
}

/// `folderProviderSecretId`.
pub fn slot_id(folder_id: &Jv, position: &Jv) -> String {
    format!("{}:{}", js_string(Some(folder_id)), js_string(Some(position)))
}

/// The store on one context.
pub struct Secrets<'a> {
    cx: &'a Context,
    notes: Tombstones,
    pub events: Vec<&'static str>,
}

impl<'a> Secrets<'a> {
    pub fn new(cx: &'a Context) -> Secrets<'a> {
        let store: Arc<dyn Store> = cx.store.clone();
        Secrets { cx, notes: Tombstones::new(store), events: Vec::new() }
    }

    /// `safeRead`: nothing or no JSON = an empty list; any other JSON value
    /// as it is (the list methods then throw as they did).
    pub fn read(&self) -> Jv {
        match self.cx.store.get(&keys::AREGOLAND_CLOUD_FOLDER_SECRETS).ok().flatten() {
            Some(b) if !b.is_empty() => Jv::parse(&String::from_utf8_lossy(&b)).unwrap_or(Jv::Arr(Vec::new())),
            _ => Jv::Arr(Vec::new()),
        }
    }

    fn write(&mut self, all: Vec<Jv>) {
        let _ = self.cx.store.put(&keys::AREGOLAND_CLOUD_FOLDER_SECRETS, Jv::Arr(all).text().as_bytes());
    }

    /// `internalSave`: true when the stored list changed (or would have —
    /// the write itself is not checked, as on the web).
    pub fn save(&mut self, record: &Jv) -> Result<bool, CoreError> {
        let id = record.prop("id")?;
        let key = js_string(id);
        let stamp = ts(record.prop("updatedAt")?);
        if self.notes.is_resurrection(POT, &key, stamp) {
            return Ok(false);
        }
        let mut all = list(self.read(), "findIndex")?;
        let mut at = None;
        for (i, r) in all.iter().enumerate() {
            if same(r.prop("id")?, id) {
                at = Some(i);
                break;
            }
        }
        match at {
            Some(i) => {
                if ts(all[i].prop("updatedAt")?) >= stamp {
                    return Ok(false);
                }
                all[i] = record.clone();
            }
            None => all.push(record.clone()),
        }
        let _ = self.notes.clear(POT, &key);
        self.write(all);
        self.events.push(CHANGED);
        Ok(true)
    }

    /// `internalRemove`: true when the record was there.
    pub fn remove(&mut self, id: &str) -> Result<bool, CoreError> {
        let all = list(self.read(), "filter")?;
        let before = all.len();
        let want = Jv::s(id);
        let mut kept = Vec::with_capacity(before);
        for r in all {
            if !same(r.prop("id")?, Some(&want)) {
                kept.push(r);
            }
        }
        if kept.len() == before {
            return Ok(false);
        }
        self.write(kept);
        self.events.push(CHANGED);
        Ok(true)
    }

    /// The secrets of the record with this id: `None` = no record,
    /// `Some(None)` = a record without `secrets` (the web's `undefined`).
    pub fn secrets_of(&self, id: &str) -> Result<Option<Option<Jv>>, CoreError> {
        let want = Jv::s(id);
        for r in list(self.read(), "find")? {
            if same(r.prop("id")?, Some(&want)) {
                return Ok(Some(r.prop("secrets")?.cloned()));
            }
        }
        Ok(None)
    }

    /// `setFolderProviderSecret` / `setWalletAccountSecret`: the record that
    /// was saved, for the sync engine — none when nothing secret was filled.
    pub fn set(&mut self, id: String, folder_id: Jv, position: Jv, provider: &str, config: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
        let Some(secrets) = extract(provider, config) else { return Ok(None) };
        let mut rec = Jv::obj();
        rec.set("id", Jv::s(&id));
        rec.set("folderId", folder_id);
        rec.set("position", position);
        rec.set("provider", Jv::s(provider));
        rec.set("secrets", secrets);
        rec.set("updatedAt", Jv::s(&iso(self.cx.clock.now())));
        let rec = Jv::Obj(rec);
        self.save(&rec)?;
        Ok(Some(rec))
    }

    /// `pruneFolderProviderSecrets`: the folder's slots not in `keep` go;
    /// answers the ids removed (each is handed to the sync engine).
    pub fn prune(&mut self, folder_id: &str, keep: &[String]) -> Result<Vec<String>, CoreError> {
        let prefix = format!("{folder_id}:");
        let mut gone = Vec::new();
        for rec in self.read().iterate()? {
            let id = match rec.prop("id")? {
                Some(Jv::Str(s)) => String::from_utf16_lossy(s),
                Some(_) => return Err(type_error("rec.id.startsWith is not a function")),
                None => return Err(type_error("Cannot read properties of undefined (reading 'startsWith')")),
            };
            if id.starts_with(&prefix) && !keep.contains(&id) {
                let slot = slot_id(rec.prop("folderId")?.unwrap_or(&Jv::s("undefined")), rec.prop("position")?.unwrap_or(&Jv::s("undefined")));
                self.remove(&slot)?;
                gone.push(slot);
            }
        }
        Ok(gone)
    }
}
