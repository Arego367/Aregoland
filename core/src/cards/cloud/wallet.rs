//! The provider wallet of the user cloud (548g, 2949h; TS
//! `src/app/lib/cloud-provider-api.ts`): the central provider accounts
//! (NextCloud, own S3, WebDAV) a person sets up once and points folder chains
//! at. The non-secret config is a `providerAccountRef` record of the index
//! (id `account:<uuid>`), the secret a record of the secret store
//! (`secrets.rs`); both travel only between the own devices.
//!
//! The wallet answers which accounts there are, in which folders each is used
//! (a chain position `<folderId>:<pos>` names it in `config.account_id`) and
//! how many bytes those folders and their sub-folders hold; it builds the
//! records for create, edit, the last test and the quota, and removes both
//! records. Google Drive accounts (`config.pkce`) are not the wallet's
//! (`cloud-oauth-pkce.ts`). The connection test itself is the web's network
//! work; the core stamps its result.

use crate::jsv::jv::{lossy, type_error, u16s, Jv};
use crate::jsv::text::trim;
use crate::transport::sync::json::{iso, parse_iso};
use crate::viewmodel::{Context, CoreError};

use super::index::Pots;
use super::provider_url::{ensure_scheme, nextcloud_root, url_field, url_problem, Parts};
use super::secrets::{strip, Secrets};

const ACCOUNT_PREFIX: &str = "account:";
const ACCOUNT_PROVIDERS: [&str; 3] = ["nextcloud", "custom-s3", "webdav"];
const KIND: &str = "providerAccountRef";

/// `x.startsWith(prefix)` on a value that must be a text.
fn starts_with(id: Option<&Jv>, prefix: &str) -> Result<bool, CoreError> {
    match id {
        Some(Jv::Str(s)) => Ok(s.starts_with(&u16s(prefix))),
        Some(_) => Err(type_error("id.startsWith is not a function")),
        None => Err(type_error("Cannot read properties of undefined (reading 'startsWith')")),
    }
}

/// `isCredWalletRecord`: a wallet account that is no PKCE account.
pub fn is_cred(rec: &Jv) -> Result<bool, CoreError> {
    if !starts_with(rec.prop("id")?, ACCOUNT_PREFIX)? {
        return Ok(false);
    }
    if rec.prop("config")?.and_then(|c| c.get("pkce")).is_some_and(Jv::truthy) {
        return Ok(false);
    }
    Ok(rec.prop("provider")?.is_some_and(|p| ACCOUNT_PROVIDERS.iter().any(|a| p.is_str(a))))
}

/// A text id as a key (other ids never meet the folder ids, which are texts).
fn text(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

/// `accountFolderUsage`: account id → the chain owners naming it, in order.
fn folder_usage(chain: &[Jv]) -> Result<Vec<(String, Vec<String>)>, CoreError> {
    let mut by_account: Vec<(String, Vec<String>)> = Vec::new();
    for r in chain {
        let id = r.prop("id")?;
        if starts_with(id, ACCOUNT_PREFIX)? {
            continue;
        }
        let Some(Jv::Str(id)) = id else { unreachable!("starts_with checked a text") };
        let Some(colon) = id.iter().rposition(|&u| u == u16::from(b':')) else { continue };
        if colon == 0 {
            continue;
        }
        let folder = lossy(&id[..colon]);
        let Some(Jv::Str(acc)) = r.prop("config")?.and_then(|c| c.get("account_id")) else { continue };
        let acc = lossy(acc);
        match by_account.iter_mut().find(|(a, _)| *a == acc) {
            Some((_, owners)) => {
                if !owners.contains(&folder) {
                    owners.push(folder);
                }
            }
            None => by_account.push((acc, vec![folder])),
        }
    }
    Ok(by_account)
}

/// `expandWithDescendants`: the roots and every folder below them.
fn with_descendants(roots: &[String], folders: &[Jv]) -> Result<Vec<String>, CoreError> {
    let mut children: Vec<(String, Vec<String>)> = Vec::new();
    for f in folders {
        let parent = f.prop("parentFolderId")?;
        if !parent.is_some_and(Jv::truthy) {
            continue;
        }
        let (Some(p), Some(id)) = (text(parent), text(f.prop("id")?)) else { continue };
        match children.iter_mut().find(|(k, _)| *k == p) {
            Some((_, list)) => list.push(id),
            None => children.push((p, vec![id])),
        }
    }
    let mut out: Vec<String> = roots.to_vec();
    let mut stack: Vec<String> = roots.to_vec();
    while let Some(cur) = stack.pop() {
        if let Some((_, kids)) = children.iter().find(|(k, _)| *k == cur) {
            for child in kids {
                if !out.contains(child) {
                    out.push(child.clone());
                    stack.push(child.clone());
                }
            }
        }
    }
    Ok(out)
}

/// `usedBytesForFolders`: the sizes of the files (not deleted) in them.
fn used_bytes(folders: &[String], files: &[Jv]) -> Result<f64, CoreError> {
    let mut sum = 0.0;
    for f in files {
        if f.prop("deletedAt")?.is_some_and(Jv::truthy) {
            continue;
        }
        if text(f.prop("folderId")?).is_some_and(|id| folders.contains(&id)) {
            if let Some(Jv::Num(n)) = f.prop("sizeBytes")? {
                sum += n;
            }
        }
    }
    Ok(sum)
}

/// `new Date(v).toISOString()`.
fn date_iso(v: &Jv) -> Result<String, CoreError> {
    let range = || CoreError::Format("RangeError: Invalid time value".into());
    let ms = match v {
        Jv::Num(n) => *n,
        Jv::Bool(b) => f64::from(u8::from(*b)),
        Jv::Str(s) => parse_iso(&lossy(s)).map(|m| m as f64).ok_or_else(range)?,
        _ => return Err(range()),
    };
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(range());
    }
    Ok(iso(ms.trunc() as i64))
}

/// `toAccount`: the record as the wallet screen shows it.
fn account(rec: &Jv, folder_refs: Jv, used: f64) -> Result<Jv, CoreError> {
    let mut a = Jv::obj();
    let put = |a: &mut crate::js::JsObject<Jv>, k: &str, v: Option<Jv>| {
        if let Some(v) = v {
            a.set(k, v);
        }
    };
    put(&mut a, "id", rec.prop("id")?.cloned());
    put(&mut a, "provider", rec.prop("provider")?.cloned());
    let label = rec.prop("label")?.filter(|l| l.truthy()).or(rec.prop("provider")?).cloned();
    put(&mut a, "label", label);
    let config = rec.prop("config")?.filter(|c| c.truthy()).map(Jv::spread).unwrap_or_default();
    a.set("config", Jv::Obj(config));
    a.set("folders", folder_refs);
    a.set("quota_bytes", rec.prop("quotaBytes")?.cloned().unwrap_or(Jv::Null));
    a.set("used_bytes", Jv::Num(used));
    let created = match rec.prop("createdAt")? {
        Some(c) if c.truthy() => Some(Jv::s(&date_iso(c)?)),
        _ => rec.prop("updatedAt")?.cloned(),
    };
    put(&mut a, "created_at", created);
    put(&mut a, "updated_at", rec.prop("updatedAt")?.cloned());
    a.set("last_test_at", rec.prop("lastTestAt")?.filter(|t| t.truthy()).cloned().unwrap_or_else(|| Jv::s("")));
    a.set("last_test_ok", Jv::Bool(rec.prop("lastTestOk")?.is_some_and(Jv::truthy)));
    Ok(Jv::Obj(a))
}

/// `quotaBytes > 0 ? Math.round(quotaBytes) : null`.
fn quota(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Num(n)) if *n > 0.0 => Jv::Num((n + 0.5).floor()),
        _ => Jv::Null,
    }
}

/// `{ ...rec, k1: v1, … }` then `updatedAt = now` (`stampUpdatedAt`); a
/// member set to `undefined` (`None`) is dropped as `JSON.stringify` drops it.
fn changed(rec: &Jv, members: Vec<(&str, Option<Jv>)>, now: &str) -> Jv {
    let mut out = rec.spread();
    for (k, v) in members {
        match v {
            Some(v) => out.set(k, v),
            None => {
                out.remove(k);
            }
        }
    }
    out.set("updatedAt", Jv::s(now));
    Jv::Obj(out)
}

/// What a wallet action changed: the records for the sync engine and the
/// window events in the order the web fired them.
#[derive(Default)]
pub struct Changed {
    pub index: Option<Jv>,
    pub secret: Option<Jv>,
    pub removed: Option<String>,
    pub events: Vec<&'static str>,
}

/// One wallet run over the index and the secret store.
pub struct Wallet<'a> {
    cx: &'a Context,
}

impl<'a> Wallet<'a> {
    pub fn new(cx: &'a Context) -> Wallet<'a> {
        Wallet { cx }
    }

    fn now(&self) -> String {
        iso(self.cx.clock.now())
    }

    fn record(&self, id: &str) -> Result<Option<Jv>, CoreError> {
        Pots::new(self.cx).record(KIND, Some(&Jv::s(id)))
    }

    /// `hasProviderAccounts`.
    pub fn any(&self) -> Result<bool, CoreError> {
        for r in Pots::new(self.cx).records(KIND, "some")? {
            if is_cred(&r)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `listProviderAccounts`.
    pub fn list(&self, owner: &Jv) -> Result<Jv, CoreError> {
        let pots = Pots::new(self.cx);
        let refs = pots.records(KIND, "filter")?;
        let mut wallet = Vec::new();
        for r in &refs {
            if is_cred(r)? {
                wallet.push(r.clone());
            }
        }
        let usage = folder_usage(&pots.records(KIND, "map")?)?;
        let folders = pots.records("folder", "map")?;
        let files = pots.records("file", "map")?;
        let mut names: Vec<(String, Jv)> = Vec::new();
        for f in &folders {
            let id = f.prop("id")?;
            let name = f.prop("name")?.cloned();
            if let Some(id) = text(id) {
                match names.iter_mut().find(|(k, _)| *k == id) {
                    Some((_, n)) => *n = name.unwrap_or(Jv::Null),
                    None => names.push((id, name.unwrap_or(Jv::Null))),
                }
            }
        }
        let mut accounts = Vec::new();
        for rec in &wallet {
            let id = text(rec.prop("id")?).unwrap_or_default();
            let owners = usage.iter().find(|(a, _)| *a == id).map(|(_, o)| o.clone()).unwrap_or_default();
            let refs: Vec<Jv> = owners
                .iter()
                .map(|fid| {
                    let mut r = Jv::obj();
                    r.set("folder_id", Jv::s(fid));
                    let name = names.iter().find(|(k, _)| k == fid).map(|(_, n)| n.clone()).filter(Jv::truthy).unwrap_or_else(|| Jv::s(""));
                    r.set("name", name);
                    Jv::Obj(r)
                })
                .collect();
            let scope = with_descendants(&owners, &folders)?;
            accounts.push(account(rec, Jv::Arr(refs), used_bytes(&scope, &files)?)?);
        }
        let providers = || Jv::Arr(ACCOUNT_PROVIDERS.iter().map(|p| Jv::s(p)).collect());
        let mut out = Jv::obj();
        out.set("owner", owner.clone());
        out.set("accounts", Jv::Arr(accounts));
        out.set("known_providers", providers());
        out.set("accepted_providers", providers());
        out.set("account_based_providers", providers());
        Ok(Jv::Obj(out))
    }

    /// `getWalletAccountForEdit`: the full config (non-secret part + secret).
    pub fn for_edit(&self, id: &str) -> Result<Option<Jv>, CoreError> {
        let Some(rec) = self.record(id)? else { return Ok(None) };
        if !is_cred(&rec)? {
            return Ok(None);
        }
        let mut config = rec.prop("config")?.filter(|c| c.truthy()).map(Jv::spread).unwrap_or_default();
        if let Some(Some(s)) = Secrets::new(self.cx).secrets_of(id)? {
            if !matches!(s, Jv::Null) {
                for (k, v) in s.spread().iter() {
                    config.set(k, v.clone());
                }
            }
        }
        let mut out = Jv::obj();
        if let Some(p) = rec.prop("provider")? {
            out.set("provider", p.clone());
        }
        out.set("label", rec.prop("label")?.filter(|l| l.truthy()).cloned().unwrap_or_else(|| Jv::s("")));
        out.set("config", Jv::Obj(config));
        out.set("quotaBytes", rec.prop("quotaBytes")?.cloned().unwrap_or(Jv::Null));
        Ok(Some(Jv::Obj(out)))
    }

    /// The config as the wallet stores and checks it: NextCloud's root URL
    /// and trimmed user name, the others' URL field with a scheme.
    fn normalized(&self, provider: &str, config: &Jv) -> Jv {
        let mut c = config.spread();
        if provider == "nextcloud" {
            // The URL's root is cut in `with_root`, with the platform's parse.
            if let Some(Jv::Str(u)) = c.get("username") {
                let t = trim(u).to_vec();
                c.set("username", Jv::Str(t));
            }
        } else {
            let field = if provider == "custom-s3" { "endpoint" } else { "url" };
            if let Some(Jv::Str(u)) = c.get(field) {
                let s = ensure_scheme(&lossy(u));
                c.set(field, Jv::s(&s));
            }
        }
        Jv::Obj(c)
    }

    /// The URL check of a normalized config; `parts` are the platform's parse
    /// of the URL field with its scheme.
    fn url_check(&self, provider: &str, config: &Jv, parts: Option<&Parts>) -> Option<&'static str> {
        let field = url_field(provider)?;
        let value = match config.get(field) {
            Some(Jv::Str(s)) => Some(lossy(s)),
            _ => None,
        };
        url_problem(provider, value.as_deref(), parts)
    }

    /// NextCloud's root with the platform's parse (the adapter hands it in).
    fn with_root(&self, provider: &str, config: Jv, parts: Option<&Parts>) -> Jv {
        if provider != "nextcloud" {
            return config;
        }
        let Jv::Obj(mut c) = config else { return config };
        if let Some(Jv::Str(u)) = c.get("url") {
            // `parts` are the parse of the typed URL with its scheme; the host
            // is the parser's (lower case, default port dropped).
            let root = nextcloud_root(&lossy(u), parts);
            c.set("url", Jv::s(&root));
        }
        Jv::Obj(c)
    }

    /// The URL check of a new account before its id is drawn (the web drew
    /// the random id only for an account that passed).
    pub fn create_problem(&self, provider: &str, config: &Jv, parts: Option<&Parts>) -> Option<&'static str> {
        let full = self.with_root(provider, self.normalized(provider, config), parts);
        self.url_check(provider, &full, parts)
    }

    /// `createNextcloudAccount` / `createCredProviderAccount` /
    /// `createWalletAccount`: `Err(problem)` for a refused URL.
    pub fn create(&self, uuid: &str, provider: &str, label: &Jv, config: &Jv, quota_bytes: Option<&Jv>, parts: Option<&Parts>) -> Result<Result<(Jv, Changed), &'static str>, CoreError> {
        let full = self.with_root(provider, self.normalized(provider, config), parts);
        if let Some(p) = self.url_check(provider, &full, parts) {
            return Ok(Err(p));
        }
        let label = if provider == "nextcloud" && !label.truthy() { Jv::s("NextCloud") } else { label.clone() };
        let id = format!("{ACCOUNT_PREFIX}{uuid}");
        let now = self.now();
        let mut rec = Jv::obj();
        rec.set("id", Jv::s(&id));
        rec.set("updatedAt", Jv::s(&now));
        rec.set("provider", Jv::s(provider));
        rec.set("label", label);
        rec.set("config", strip(provider, &full));
        rec.set("quotaBytes", quota_bytes.filter(|q| !matches!(q, Jv::Null)).cloned().unwrap_or(Jv::Null));
        rec.set("lastTestAt", Jv::s(""));
        rec.set("lastTestOk", Jv::Bool(false));
        rec.set("createdAt", Jv::Num(self.cx.clock.now() as f64));
        let rec = Jv::Obj(rec);
        let mut done = Changed::default();
        let mut pots = Pots::new(self.cx);
        pots.save(KIND, &rec)?;
        done.events.extend(pots.events);
        let mut secrets = Secrets::new(self.cx);
        done.secret = secrets.set(id.clone(), Jv::s(&id), Jv::Num(0.0), provider, Some(&full))?;
        done.events.extend(secrets.events);
        let acc = account(&rec, Jv::Arr(Vec::new()), 0.0)?;
        done.index = Some(rec);
        Ok(Ok((acc, done)))
    }

    /// `updateWalletAccount`: label, config and secret replaced, the last test
    /// reset (the new data is untested). `quota_bytes` `None` = keep.
    pub fn update(&self, owner: &Jv, id: &str, label: &Jv, config: &Jv, quota_bytes: Option<&Jv>, parts: Option<&Parts>) -> Result<Result<(Jv, Changed), &'static str>, CoreError> {
        let Some(rec) = self.record(id)? else { return Ok(Err("account_not_found")) };
        if !is_cred(&rec)? {
            return Ok(Err("account_not_found"));
        }
        let provider = text(rec.prop("provider")?).unwrap_or_default();
        let full = self.with_root(&provider, self.normalized(&provider, config), parts);
        if let Some(p) = self.url_check(&provider, &full, parts) {
            return Ok(Err(p));
        }
        let q = match quota_bytes {
            None => rec.prop("quotaBytes")?.cloned().filter(|q| !matches!(q, Jv::Null)),
            Some(q) => Some(q.clone()),
        };
        let label = if label.truthy() { Some(label.clone()) } else { rec.prop("label")?.cloned() };
        let next = changed(
            &rec,
            vec![
                ("label", label),
                ("config", Some(strip(&provider, &full))),
                ("quotaBytes", Some(quota(q.as_ref()))),
                ("lastTestAt", Some(Jv::s(""))),
                ("lastTestOk", Some(Jv::Bool(false))),
            ],
            &self.now(),
        );
        let mut done = Changed::default();
        let mut pots = Pots::new(self.cx);
        pots.save(KIND, &next)?;
        done.events.extend(pots.events);
        let mut secrets = Secrets::new(self.cx);
        done.secret = secrets.set(id.to_string(), Jv::s(id), Jv::Num(0.0), &provider, Some(&full))?;
        done.events.extend(secrets.events);
        let listed = self.list(owner)?;
        let found = match listed.get("accounts") {
            Some(Jv::Arr(a)) => a.iter().find(|x| x.get("id").is_some_and(|i| i.is_str(id))).cloned(),
            _ => None,
        };
        let acc = match found {
            Some(a) => a,
            None => account(&next, Jv::Arr(Vec::new()), 0.0)?,
        };
        done.index = Some(next);
        Ok(Ok((acc, done)))
    }

    /// The start of `testProviderAccount`: the record as read now, the full
    /// config the test writes with, and the test's time.
    pub fn test_start(&self, id: &str) -> Result<(Option<Jv>, Jv, String), CoreError> {
        let at = self.now();
        let Some(rec) = self.record(id)? else { return Ok((None, Jv::Obj(Jv::obj()), at)) };
        let mut config = rec.prop("config")?.filter(|c| c.truthy()).map(Jv::spread).unwrap_or_default();
        if let Some(Some(s)) = Secrets::new(self.cx).secrets_of(id)? {
            if !matches!(s, Jv::Null) {
                for (k, v) in s.spread().iter() {
                    config.set(k, v.clone());
                }
            }
        }
        Ok((Some(rec), Jv::Obj(config), at))
    }

    /// The end of `testProviderAccount`: the record as read at the start, with
    /// the result.
    pub fn tested(&self, rec: &Jv, at: &str, ok: bool) -> Result<Changed, CoreError> {
        let next = changed(rec, vec![("lastTestAt", Some(Jv::s(at))), ("lastTestOk", Some(Jv::Bool(ok)))], &self.now());
        let mut pots = Pots::new(self.cx);
        pots.save(KIND, &next)?;
        Ok(Changed { index: Some(next), events: pots.events, ..Changed::default() })
    }

    /// `updateProviderQuota`: `None` = no such account.
    pub fn set_quota(&self, id: &str, quota_bytes: Option<&Jv>) -> Result<Option<(Jv, Changed)>, CoreError> {
        let Some(rec) = self.record(id)? else { return Ok(None) };
        let q = quota(quota_bytes);
        let next = changed(&rec, vec![("quotaBytes", Some(q.clone()))], &self.now());
        let mut pots = Pots::new(self.cx);
        pots.save(KIND, &next)?;
        Ok(Some((q, Changed { index: Some(next), events: pots.events, ..Changed::default() })))
    }

    /// `deleteProviderAccount`: the index record and the secret go.
    pub fn delete(&self, id: &str) -> Result<Changed, CoreError> {
        let mut pots = Pots::new(self.cx);
        pots.remove(KIND, Some(&Jv::s(id)))?;
        let mut done = Changed { removed: Some(id.to_string()), events: pots.events, ..Changed::default() };
        let mut secrets = Secrets::new(self.cx);
        secrets.remove(id)?;
        done.events.extend(secrets.events);
        Ok(done)
    }
}

/// The URL parts the adapter hands over (`{protocol, host, hostname,
/// pathname}`), or none where `new URL` threw.
pub fn parts_of(v: Option<&Jv>) -> Option<Parts> {
    let v = v?;
    let s = |k: &str| v.get(k).and_then(Jv::as_str).map(lossy).unwrap_or_default();
    if !v.is_obj() {
        return None;
    }
    Some(Parts { protocol: s("protocol"), host: s("host"), hostname: s("hostname"), pathname: s("pathname") })
}
