//! Where the bytes of a file of the own Wolke are fetched, for the native
//! apps (7282c; card 10 10.2, 10.4): the web's `loadCloudFileBlob` up to its
//! request, with `buildFolderDirectAdapterByProvider` and the adapters' GET.
//!
//! * The file's record names its provider, never its place in the chain. The
//!   chain stands at a top folder; a folder moved below another one later
//!   keeps its own (2949aa). So the folder is asked first, then each one
//!   above it, and the first entry of that provider whose account is whole on
//!   this device is taken.
//! * An entry points at an account of the wallet (`account_id`), or carries
//!   its config itself. What is secret of it lies in `secrets.rs`; an account
//!   whose secret has not come over yet does not count.
//! * The answer is one signed request. Nothing secret leaves the core but
//!   what the storage itself has to be told (WebDAV's Basic line).
//! * A WebDAV password never goes over plain http out of the home network
//!   (2949aa).
//!
//! A file in the folder on the own PC is asked for over the line between the
//! own devices (`desktop_relay.rs`, 7282s). Google Drive (7282u) has no
//! request here yet: such a file has no reachable place on this device.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

use super::desktop_relay;
use super::index::{js_string, Pots};
use super::index_rules as ir;
use super::provider_url::{url_problem, Parts};
use super::secrets::{slot_id, Secrets};
use super::storage;

const ACCOUNT: &str = "providerAccountRef";

fn text(r: &Jv, k: &str) -> Option<String> {
    match r.get(k) {
        Some(Jv::Str(s)) => Some(lossy(s)).filter(|s| !s.is_empty()),
        _ => None,
    }
}

/// An http(s) address as `new URL` splits it. A host with other than ASCII
/// letters is not read (the platform would write it as punycode).
pub fn split_url(url: &str) -> Option<Parts> {
    let url = ir::js_trim(url);
    let (scheme, rest) = url.split_once("://")?;
    let protocol = match scheme.to_ascii_lowercase().as_str() {
        "https" => "https:",
        "http" => "http:",
        _ => return None,
    };
    let cut = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(cut);
    let host = authority.rsplit_once('@').map_or(authority, |(_, h)| h).to_ascii_lowercase();
    // The port stands behind the last colon, but not inside an IPv6 address.
    let (hostname, port) = match host.rfind(':') {
        Some(i) if !host[i..].contains(']') => (&host[..i], &host[i + 1..]),
        _ => (host.as_str(), ""),
    };
    if hostname.is_empty() || !host.is_ascii() || host.contains(char::is_whitespace) || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let own = if protocol == "https:" { "443" } else { "80" };
    let path = &tail[..tail.find(['?', '#']).unwrap_or(tail.len())];
    Some(Parts {
        protocol: protocol.into(),
        host: if port.is_empty() || port == own { hostname.to_string() } else { format!("{hostname}:{port}") },
        hostname: hostname.to_string(),
        pathname: if path.is_empty() { "/".into() } else { path.to_string() },
    })
}

/// `isWebUrl`: only http(s) addresses open as bookmarks (366o).
fn is_web(url: &str) -> bool {
    let t = ir::js_trim(url).to_ascii_lowercase();
    t.starts_with("http://") || t.starts_with("https://")
}

/// The GET of one object at a provider whose config is whole; `None` = not from here.
fn get(provider: &str, config: &Jv, key: &str, now: i64) -> Option<Value> {
    let of = |k: &str| text(config, k).unwrap_or_default();
    match provider {
        "s3" | "custom-s3" => {
            let parts = split_url(of("endpoint").trim_end_matches('/'))?;
            let cfg = storage::read_s3_config(config, Some(&parts)).ok()?;
            let s = storage::sign_s3(&cfg, &parts, "GET", key, None, storage::EMPTY_SHA256, now);
            Some(json!({ "url": s.url, "headers": { "Authorization": s.authorization, "x-amz-content-sha256": s.content_sha256, "x-amz-date": s.amz_date } }))
        }
        "webdav" | "nextcloud" => {
            let (url, user) = (of("url"), of("username"));
            let parts = split_url(&url)?;
            if url_problem(provider, Some(&url), Some(&parts)).is_some() {
                return None;
            }
            let base = if provider == "nextcloud" { storage::nextcloud_dav(&url, &user) } else { url };
            let (base, auth) = storage::webdav(&base, &user, &of("password")).ok()?;
            Some(json!({ "url": storage::webdav_url(&base, key), "headers": { "Authorization": auth } }))
        }
        _ => None,
    }
}

/// `{...base, ...secret}`.
fn joined(base: Option<&Jv>, secret: Option<Jv>) -> Jv {
    let mut out = base.map(Jv::spread).unwrap_or_else(Jv::obj);
    if let Some(s) = secret {
        for (k, v) in s.spread().iter() {
            out.set(k, v.clone());
        }
    }
    Jv::Obj(out)
}

/// The folder and every one above it, nearest first (`folderChainIdsLocal`).
fn up(cx: &Context, folder: &str) -> Result<Vec<String>, CoreError> {
    let tree = ir::tree(cx)?;
    let mut ids = vec![folder.to_string()];
    let mut at = tree.parent(folder).map(str::to_string);
    while let Some(id) = at {
        at = tree.parent(&id).map(str::to_string);
        ids.push(id);
    }
    Ok(ids)
}

/// The request for an object of `folder` at `provider`, or none this device can make.
pub fn request(cx: &Context, folder: &str, provider: &str, key: &str, now: i64) -> Result<Option<Value>, CoreError> {
    let pots = Pots::new(cx);
    let refs = pots.records(ACCOUNT, "filter")?;
    let secrets = Secrets::new(cx);
    for fid in up(cx, folder)? {
        let prefix = format!("{fid}:");
        for r in &refs {
            let id = js_string(r.get("id"));
            let Some(position) = id.strip_prefix(&prefix).and_then(|p| p.parse::<u32>().ok()) else { continue };
            if text(r, "provider").as_deref() != Some(provider) {
                continue;
            }
            let own = r.get("config").filter(|c| c.is_obj());
            let config = match own.and_then(|c| text(c, "account_id")) {
                Some(account) => {
                    let Some(acc) = pots.record(ACCOUNT, Some(&Jv::s(&account)))? else { continue };
                    if text(&acc, "provider").is_some_and(|p| p != provider) {
                        continue;
                    }
                    joined(acc.get("config").filter(|c| c.is_obj()), secrets.secrets_of(&account)?.flatten())
                }
                None => joined(own, secrets.secrets_of(&slot_id(&Jv::s(&fid), &Jv::Num(f64::from(position))))?.flatten()),
            };
            if let Some(found) = get(provider, &config, key, now) {
                return Ok(Some(found));
            }
        }
    }
    Ok(None)
}

/// The file's record, unless it lies in the trash.
fn live(cx: &Context, file: &str) -> Result<Option<Jv>, CoreError> {
    Ok(Pots::new(cx).record("file", Some(&Jv::s(file)))?.filter(|r| text(r, "deletedAt").is_none()))
}

/// What a press on a file leads to:
///
/// ```text
/// {"way": "gone"}                                  the file is not there any more
/// {"way": "link", "url"}  |  {"way": "badLink"}    a bookmark (10.1)
/// {"way": "get", "url", "headers", "name", "mime", "house"}
/// {"way": "pc", "folder", "key", "piece", "name", "mime", "house"}   on the own PC
/// {"way": "none", "house"}                         no place this device reaches
/// ```
///
/// `house`: a copy out of a house, sealed to this device and not with the
/// account's key (548l).
pub fn way(cx: &Context, file: &str, now: i64) -> Result<Value, CoreError> {
    let Some(r) = live(cx, file)? else { return Ok(json!({ "way": "gone" })) };
    if let Some(url) = text(&r, "externalUrl") {
        return Ok(if is_web(&url) { json!({ "way": "link", "url": ir::js_trim(&url) }) } else { json!({ "way": "badLink" }) });
    }
    let house = text(&r, "sourceSpaceId").is_some();
    let (folder, provider, key) = (text(&r, "folderId"), text(&r, "storageProvider"), text(&r, "storageKey"));
    let found = match (folder, provider, key) {
        // The PC that holds the folder answers for itself; a copy out of a house has only the direct way (548l).
        (Some(f), Some(p), Some(k)) if p == desktop_relay::PROVIDER && !house => {
            Some(json!({ "way": "pc", "folder": f, "key": k, "piece": desktop_relay::CHUNK_SIZE as u64 }))
        }
        (Some(f), Some(p), Some(k)) => request(cx, &f, &p, &k, now)?.map(|mut r| {
            r["way"] = json!("get");
            r
        }),
        _ => None,
    };
    let Some(mut out) = found else { return Ok(json!({ "way": "none", "house": house })) };
    out["name"] = json!(text(&r, "name").unwrap_or_default());
    out["mime"] = json!(text(&r, "mimeType").unwrap_or_else(|| "application/octet-stream".into()));
    out["house"] = json!(house);
    Ok(out)
}

/// The small preview beside a file (851): `{"way": "get", "url", "headers"}`,
/// or `{"way": "none"}` when it has none or its place is out of reach. It is
/// sealed with the account's key, also beside a copy out of a house.
pub fn preview(cx: &Context, file: &str, now: i64) -> Result<Value, CoreError> {
    let none = json!({ "way": "none" });
    let Some(r) = live(cx, file)? else { return Ok(none) };
    let (Some(folder), Some(provider), Some(key)) = (text(&r, "folderId"), text(&r, "previewProvider"), text(&r, "previewStorageKey")) else {
        return Ok(none);
    };
    let Some(mut out) = request(cx, &folder, &provider, &key, now)? else { return Ok(none) };
    out["way"] = json!("get");
    Ok(out)
}

/// Those of `files` that are not there any more, or lie in the trash.
pub fn gone(cx: &Context, files: &[String]) -> Result<Vec<String>, CoreError> {
    let mut out = Vec::new();
    for f in files {
        if live(cx, f)?.is_none() {
            out.push(f.clone());
        }
    }
    Ok(out)
}
