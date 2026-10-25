//! The cloud index's rules (3835ah; TS `src/app/lib/cloud-api.ts`, card 10
//! 10.5, 10.16–10.18, 489a). They read the index pots (`index.rs`) and
//! decide; the writes, the provider deletes and the name collation (the
//! platform's `localeCompare`) stay on the web.
//!
//! * **The folder tree** (2949): moves travel P2P, so two devices can each
//!   pass their check and meet in a cycle. Every walk goes through
//!   [`effective_parents`], which breaks a cycle deterministically (its member
//!   with the smallest id becomes a top folder) — every device sees the same
//!   tree from the same records. A new folder and a move are checked against
//!   an unknown parent, a cycle and [`MAX_DEPTH`].
//! * **Files and the trash**: a folder's files (not trashed, a tag filter
//!   regardless of case, newest first), the trash, a restore whose folder is
//!   gone.
//! * **Tags** (1253): trimmed, compared regardless of case; setting a list is
//!   the difference of old and new.
//! * **Retention** (10.17, 2912w): the file's own rule before the default;
//!   `count` keeps the N newest old versions, `days` those archived less than
//!   X days ago.
//! * **Statistics** (489a): per type and per top folder; bookmarks and the
//!   trash do not count, archived versions add their bytes.
//! * **Settings**: defaults, the rate limits (positive whole bytes per
//!   second, else unlimited).
//! * **Byte deletes**: which (provider, key) pairs a delete may touch — only
//!   client-side providers, never a key another record still points at.

use std::cmp::Ordering;

use crate::jsv::jv::{lossy, Jv};
use crate::transport::sync::json::parse_iso;
use crate::viewmodel::{Context, CoreError};

use super::index::{js_string, Pots};

pub const MAX_DEPTH: usize = 32;
const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// The providers with a home-made byte path (`isClientSideProvider`).
const CLIENT_SIDE: [&str; 6] = ["s3", "custom-s3", "google-drive", "webdav", "nextcloud", "aregoland-desktop"];

/// A member as a string, if it is one.
fn text(r: &Jv, k: &str) -> Option<String> {
    match r.get(k) {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

/// A member's JavaScript truthiness.
fn truthy(r: &Jv, k: &str) -> bool {
    r.get(k).is_some_and(Jv::truthy)
}

/// `Number(x) || 0` for a size.
fn num0(r: &Jv, k: &str) -> f64 {
    match r.get(k) {
        Some(Jv::Num(n)) if !n.is_nan() => *n,
        _ => 0.0,
    }
}

/// `Date.parse(x) || 0`.
fn date0(r: &Jv, k: &str) -> f64 {
    text(r, k).and_then(|s| parse_iso(&s)).map_or(0.0, |m| if m == 0 { 0.0 } else { m as f64 })
}

/// JavaScript's `<` on strings: UTF-16 code units.
fn js_lt(a: &str, b: &str) -> bool {
    a.encode_utf16().lt(b.encode_utf16())
}

/// `String.prototype.trim`'s white space (`\u{FEFF}` included).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
}

// ── the folder tree ─────────────────────────────────────────────────────────

/// Parents in the folders' order, every cycle broken.
pub struct Tree {
    order: Vec<String>,
    parent: Vec<Option<String>>,
}

impl Tree {
    /// `[id, parent]` in the folders' order (the web's `Map`).
    pub fn pairs(&self) -> Vec<(String, Option<String>)> {
        self.order.iter().cloned().zip(self.parent.iter().cloned()).collect()
    }
    fn idx(&self, id: &str) -> Option<usize> {
        self.order.iter().position(|x| x == id)
    }
    pub fn has(&self, id: &str) -> bool {
        self.idx(id).is_some()
    }
    pub fn parent(&self, id: &str) -> Option<&str> {
        self.idx(id).and_then(|i| self.parent[i].as_deref())
    }
}

/// `effectiveParents`.
pub fn effective_parents(folders: &[Jv]) -> Tree {
    let mut order: Vec<String> = Vec::new();
    let mut parent: Vec<Option<String>> = Vec::new();
    for f in folders {
        let id = js_string(f.get("id"));
        let p = match f.get("parentFolderId") {
            None | Some(Jv::Null) => None,
            v => Some(js_string(v)),
        };
        match order.iter().position(|x| *x == id) {
            Some(i) => parent[i] = p,
            None => {
                order.push(id);
                parent.push(p);
            }
        }
    }
    let n = order.len();
    let mut state = vec![0u8; n]; // 1 = on the current path, 2 = done
    for start in 0..n {
        if state[start] == 2 {
            continue;
        }
        let mut path: Vec<usize> = Vec::new();
        let mut cur = Some(start);
        while let Some(c) = cur {
            if state[c] == 2 {
                break;
            }
            if state[c] == 1 {
                let from = path.iter().position(|&x| x == c).unwrap_or(0);
                let root = path[from..].iter().copied().reduce(|a, b| if js_lt(&order[b], &order[a]) { b } else { a }).unwrap_or(c);
                parent[root] = None;
                break;
            }
            state[c] = 1;
            path.push(c);
            cur = parent[c].as_deref().and_then(|p| order.iter().position(|x| x == p));
        }
        for i in path {
            state[i] = 2;
        }
    }
    Tree { order, parent }
}

/// `folderDepth`: top level = 1, an unknown id 0.
pub fn depth(id: &str, t: &Tree) -> usize {
    let mut d = 0;
    let mut cur = Some(id.to_string());
    while let Some(c) = cur {
        if !t.has(&c) || d > t.order.len() {
            break;
        }
        d += 1;
        cur = t.parent(&c).map(str::to_string);
    }
    d
}

/// `folderSubtree`, in the order the web's Set grew.
pub fn subtree(id: &str, t: &Tree) -> Vec<String> {
    let mut out = vec![id.to_string()];
    let mut grew = true;
    while grew {
        grew = false;
        for (i, f) in t.order.iter().enumerate() {
            if let Some(p) = &t.parent[i] {
                if out.contains(p) && !out.contains(f) {
                    out.push(f.clone());
                    grew = true;
                }
            }
        }
    }
    out
}

/// `subtreeHeight`: levels below and including `id` (a leaf = 1).
pub fn height(id: &str, t: &Tree) -> usize {
    let mut h = 0;
    for f in subtree(id, t) {
        let mut levels = 1;
        let mut at = f.clone();
        let mut cur = t.parent(&f).map(str::to_string);
        while at != id {
            let Some(c) = cur else { break };
            levels += 1;
            cur = t.parent(&c).map(str::to_string);
            at = c;
        }
        h = h.max(levels);
    }
    h
}

/// `createFolder`'s check: `None` when the folder may be made.
pub fn check_create(t: &Tree, parent: Option<&str>) -> Option<&'static str> {
    let p = parent.filter(|p| !p.is_empty())?;
    if !t.has(p) {
        return Some("folder_not_found");
    }
    (depth(p, t) + 1 > MAX_DEPTH).then_some("max_depth_exceeded")
}

/// `moveFolder`'s check.
pub fn check_move(t: &Tree, folder: &str, new_parent: Option<&str>) -> Option<&'static str> {
    let p = new_parent.filter(|p| !p.is_empty())?;
    if !t.has(folder) || !t.has(p) {
        return Some("folder_not_found");
    }
    if subtree(folder, t).iter().any(|x| x == p) {
        return Some("move_cycle");
    }
    (depth(p, t) + height(folder, t) > MAX_DEPTH).then_some("max_depth_exceeded")
}

/// `deleteFolder`: the folders that stay because a file in them kept its
/// bytes (each such file's folder and its ancestors inside the subtree).
pub fn kept_after(t: &Tree, sub: &[String], failed_folders: &[String]) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for f in failed_folders {
        let mut cur = Some(f.clone());
        while let Some(c) = cur {
            if !sub.contains(&c) || kept.contains(&c) {
                break;
            }
            cur = t.parent(&c).map(str::to_string);
            kept.push(c);
        }
    }
    kept
}

// ── files, trash, tags ──────────────────────────────────────────────────────

/// `readTagMap`: tags per file in the pot's order.
pub fn tag_map(pots: &Pots) -> Result<Vec<(String, Vec<String>)>, CoreError> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    for t in pots.records("fileTag", "forEach")? {
        let file = js_string(t.get("fileId"));
        let tag = js_string(t.get("tag"));
        match out.iter_mut().find(|(f, _)| *f == file) {
            Some((_, l)) => l.push(tag),
            None => out.push((file, vec![tag])),
        }
    }
    Ok(out)
}

/// `tagsForFile`: sorted as `Array.prototype.sort` sorts (UTF-16).
pub fn tags_for(pots: &Pots, file: &str) -> Result<Vec<String>, CoreError> {
    let mut out: Vec<String> = pots.records("fileTag", "filter")?.iter().filter(|t| js_string(t.get("fileId")) == file).map(|t| js_string(t.get("tag"))).collect();
    out.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(out)
}

/// `listFiles`: a folder's files, not trashed, a tag filter regardless of
/// case, newest first.
pub fn files(pots: &Pots, folder: &str, tag: Option<&str>) -> Result<Vec<Jv>, CoreError> {
    let tags = tag_map(pots)?;
    let want = js_trim(tag.unwrap_or("")).to_lowercase();
    let mut out: Vec<Jv> = pots
        .records("file", "filter")?
        .into_iter()
        .filter(|r| text(r, "folderId").as_deref() == Some(folder) && !truthy(r, "deletedAt"))
        .filter(|r| {
            want.is_empty() || {
                let id = js_string(r.get("id"));
                tags.iter().find(|(f, _)| *f == id).is_some_and(|(_, l)| l.iter().any(|t| t.to_lowercase() == want))
            }
        })
        .collect();
    let created = |r: &Jv| match r.get("createdAt") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    out.sort_by(|a, b| (created(b) - created(a)).partial_cmp(&0.0).unwrap_or(Ordering::Equal));
    Ok(out)
}

/// `listTrashFiles`.
pub fn trash(pots: &Pots) -> Result<Vec<Jv>, CoreError> {
    Ok(pots.records("file", "filter")?.into_iter().filter(|r| truthy(r, "deletedAt")).collect())
}

/// `restoreFile`'s check.
pub fn check_restore(pots: &Pots, file: &str) -> Result<Option<&'static str>, CoreError> {
    let Some(rec) = pots.record("file", Some(&Jv::s(file)))? else { return Ok(Some("file_not_found")) };
    let folder = rec.get("folderId").cloned().unwrap_or(Jv::Null);
    Ok(pots.record("folder", Some(&folder))?.is_none().then_some("folder_gone"))
}

/// `addFileTag` / `removeFileTag`: the trimmed tag, refused when empty.
pub fn tag_trimmed(tag: &str) -> Option<String> {
    let t = js_trim(tag);
    (!t.is_empty()).then(|| t.to_string())
}

/// `setFileTags`: (remove, add) — trimmed, compared regardless of case; the
/// last spelling of a key wins, the first place stays (a `Map`).
pub fn tag_diff(old: &[String], new: &[String]) -> (Vec<String>, Vec<String>) {
    let map = |l: &[String]| {
        let mut m: Vec<(String, String)> = Vec::new();
        for t in l {
            let key = js_trim(t).to_lowercase();
            let v = js_trim(t).to_string();
            match m.iter_mut().find(|(k, _)| *k == key) {
                Some(e) => e.1 = v,
                None => m.push((key, v)),
            }
        }
        m
    };
    let (o, n) = (map(old), map(new));
    let remove = o.iter().filter(|(k, _)| !n.iter().any(|(nk, _)| nk == k)).map(|(_, v)| v.clone()).collect();
    let add = n.iter().filter(|(k, _)| !o.iter().any(|(ok, _)| ok == k)).map(|(_, v)| v.clone()).collect();
    (remove, add)
}

// ── versions and retention ──────────────────────────────────────────────────

/// `retentionForIndex`: `{mode, value, source}`.
pub fn retention(pots: &Pots, file: &Jv) -> Result<Jv, CoreError> {
    let mut o = Jv::obj();
    if truthy(file, "retentionMode") {
        o.set("mode", file.get("retentionMode").cloned().unwrap_or(Jv::Null));
        o.set("value", match file.get("retentionValue") {
            None | Some(Jv::Null) => Jv::Null,
            Some(v) => v.clone(),
        });
        o.set("source", Jv::s("file"));
        return Ok(Jv::Obj(o));
    }
    let settings = pots.record("settings", Some(&Jv::s("default")))?;
    let pick = |k: &str, d: Jv| match settings.as_ref().and_then(|s| s.get(k)) {
        None | Some(Jv::Null) => d,
        Some(v) => v.clone(),
    };
    o.set("mode", pick("defaultRetentionMode", Jv::s("all")));
    o.set("value", pick("defaultRetentionValue", Jv::Null));
    o.set("source", Jv::s("default"));
    Ok(Jv::Obj(o))
}

/// A file's old versions, newest archived first.
pub fn versions(pots: &Pots, file: &str) -> Result<Vec<Jv>, CoreError> {
    let mut v: Vec<Jv> = pots.records("fileVersion", "filter")?.into_iter().filter(|r| js_string(r.get("fileId")) == file).collect();
    v.sort_by(|a, b| (date0(b, "archivedAt") - date0(a, "archivedAt")).partial_cmp(&0.0).unwrap_or(Ordering::Equal));
    Ok(v)
}

/// `enforceFileRetention`: the old versions the rule removes.
pub fn doomed(pots: &Pots, file: &str, now: f64) -> Result<Vec<Jv>, CoreError> {
    let Some(rec) = pots.record("file", Some(&Jv::s(file)))? else { return Ok(Vec::new()) };
    let rule = retention(pots, &rec)?;
    let mode = rule.get("mode").map(|m| js_string(Some(m))).unwrap_or_default();
    let value = match rule.get("value") {
        Some(Jv::Num(n)) => *n,
        _ => return Ok(Vec::new()),
    };
    if mode == "all" || !value.is_finite() || value < 1.0 {
        return Ok(Vec::new());
    }
    let all = versions(pots, file)?;
    Ok(if mode == "count" {
        all.into_iter().skip(value.floor() as usize).collect()
    } else {
        all.into_iter()
            .filter(|v| text(v, "archivedAt").and_then(|s| parse_iso(&s)).is_some_and(|at| (at as f64) < now - value * DAY_MS))
            .collect()
    })
}

// ── statistics ──────────────────────────────────────────────────────────────

fn cat_of(mime: &str) -> &'static str {
    if mime.starts_with("image/") {
        "image"
    } else if mime.starts_with("video/") {
        "video"
    } else {
        "other"
    }
}

#[derive(Default, Clone)]
struct Bucket {
    files: f64,
    bytes: f64,
    cats: [(f64, f64); 3],
}

impl Bucket {
    fn add(&mut self, cat: &str, size: f64, file: bool) {
        let i = ["image", "video", "other"].iter().position(|c| *c == cat).unwrap_or(2);
        if file {
            self.files += 1.0;
            self.cats[i].0 += 1.0;
        }
        self.bytes += size;
        self.cats[i].1 += size;
    }
    fn cats(&self) -> Jv {
        let mut o = Jv::obj();
        for (i, c) in ["image", "video", "other"].iter().enumerate() {
            let mut e = Jv::obj();
            e.set("files", Jv::Num(self.cats[i].0));
            e.set("bytes", Jv::Num(self.cats[i].1));
            o.set(c, Jv::Obj(e));
        }
        Jv::Obj(o)
    }
    /// `{files, bytes, categories}` in the TS literal's order.
    fn jv(&self, folder: Option<&str>) -> Jv {
        let mut o = Jv::obj();
        if let Some(f) = folder {
            o.set("folder_id", Jv::s(f));
        }
        o.set("files", Jv::Num(self.files));
        o.set("bytes", Jv::Num(self.bytes));
        o.set("categories", self.cats());
        Jv::Obj(o)
    }
}

/// `getCloudStats` (= `computeStatsFromIndex` over the files that count).
pub fn stats(pots: &Pots, owner: &str) -> Result<String, CoreError> {
    let files: Vec<Jv> = pots.records("file", "filter")?.into_iter().filter(|r| !truthy(r, "deletedAt") && !truthy(r, "externalUrl")).collect();
    let tree = effective_parents(&pots.records("folder", "filter")?);
    let top_of = |folder: &str| {
        let mut cur = folder.to_string();
        let mut safety = tree.order.len() + 1;
        while safety > 0 {
            safety -= 1;
            match tree.parent(&cur) {
                Some(p) => cur = p.to_string(),
                None => break,
            }
        }
        cur
    };
    let mut total = Bucket::default();
    let mut tops: Vec<(String, Bucket)> = Vec::new();
    let mime = |r: &Jv, k: &str| text(r, k).unwrap_or_default();
    for f in &files {
        let cat = cat_of(&mime(f, "mimeType"));
        let size = num0(f, "sizeBytes");
        total.add(cat, size, true);
        let top = top_of(&js_string(f.get("folderId")));
        match tops.iter_mut().find(|(t, _)| *t == top) {
            Some((_, b)) => b.add(cat, size, true),
            None => {
                let mut b = Bucket::default();
                b.add(cat, size, true);
                tops.push((top, b));
            }
        }
    }
    for v in pots.records("fileVersion", "forEach")? {
        let fid = js_string(v.get("fileId"));
        let Some(f) = files.iter().find(|f| js_string(f.get("id")) == fid) else { continue };
        // `v.mimeType || file.mimeType || ''`
        let vm = mime(&v, "mimeType");
        let m = if vm.is_empty() { mime(f, "mimeType") } else { vm };
        let cat = cat_of(&m);
        let size = num0(&v, "sizeBytes");
        total.add(cat, size, false);
        let top = top_of(&js_string(f.get("folderId")));
        if let Some((_, b)) = tops.iter_mut().find(|(t, _)| *t == top) {
            b.add(cat, size, false);
        }
    }
    tops.sort_by(|a, b| (b.1.bytes - a.1.bytes).partial_cmp(&0.0).unwrap_or(Ordering::Equal));
    let mut out = Jv::obj();
    out.set("owner", Jv::s(owner));
    out.set("total", total.jv(None));
    out.set("folders", Jv::Arr(tops.iter().map(|(id, b)| b.jv(Some(id))).collect()));
    Ok(Jv::Obj(out).text())
}

// ── settings ────────────────────────────────────────────────────────────────

/// `getCloudSettings` as JSON text.
pub fn settings(pots: &Pots) -> Result<String, CoreError> {
    let rec = pots.record("settings", Some(&Jv::s("default")))?;
    let mut o = Jv::obj();
    match rec {
        Some(r) => {
            let g = |k: &str| r.get(k).cloned().unwrap_or(Jv::Null);
            let n = |k: &str| match r.get(k) {
                None | Some(Jv::Null) => Jv::Null,
                Some(v) => v.clone(),
            };
            o.set("default_retention_mode", g("defaultRetentionMode"));
            o.set("default_retention_value", g("defaultRetentionValue"));
            o.set("upload_rate_limit_bps", n("uploadRateLimitBps"));
            o.set("download_rate_limit_bps", n("downloadRateLimitBps"));
        }
        None => {
            o.set("default_retention_mode", Jv::s("all"));
            o.set("default_retention_value", Jv::Null);
            o.set("upload_rate_limit_bps", Jv::Null);
            o.set("download_rate_limit_bps", Jv::Null);
        }
    }
    Ok(Jv::Obj(o).text())
}

/// `getUpload/DownloadRateLimitBytesPerSec`: a positive number, else 0.
pub fn rate(pots: &Pots, member: &str) -> Result<f64, CoreError> {
    let rec = pots.record("settings", Some(&Jv::s("default")))?;
    Ok(match rec.as_ref().and_then(|r| r.get(member)) {
        Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => *n,
        _ => 0.0,
    })
}

/// A rate as stored: whole positive bytes per second, else none (unlimited).
pub fn normalize_rate(bps: Option<f64>) -> Option<f64> {
    bps.filter(|b| b.is_finite() && *b > 0.0).map(f64::floor)
}

// ── byte deletes ────────────────────────────────────────────────────────────

/// `storageKeyInUse`.
fn key_in_use(pots: &Pots, key: &str, ignore_files: &[String], ignore_versions: &[String]) -> Result<bool, CoreError> {
    for f in pots.records("file", "forEach")? {
        if ignore_files.contains(&js_string(f.get("id"))) {
            continue;
        }
        if text(&f, "storageKey").as_deref() == Some(key) || text(&f, "previewStorageKey").as_deref() == Some(key) {
            return Ok(true);
        }
    }
    for v in pots.records("fileVersion", "forEach")? {
        if ignore_versions.contains(&js_string(v.get("id"))) || ignore_files.contains(&js_string(v.get("fileId"))) {
            continue;
        }
        if text(&v, "storageKey").as_deref() == Some(key) || text(&v, "previewStorageKey").as_deref() == Some(key) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `groupKeysByProvider`: per client-side provider the keys a delete may
/// touch, in the order met.
pub fn byte_groups(pots: &Pots, pairs: &[(Option<String>, Option<String>)], ignore_files: &[String], ignore_versions: &[String]) -> Result<Vec<(String, Vec<String>)>, CoreError> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    for (p, k) in pairs {
        let (Some(p), Some(k)) = (p.as_ref().filter(|s| !s.is_empty()), k.as_ref().filter(|s| !s.is_empty())) else { continue };
        if !CLIENT_SIDE.contains(&p.as_str()) || key_in_use(pots, k, ignore_files, ignore_versions)? {
            continue;
        }
        match out.iter_mut().find(|(q, _)| q == p) {
            Some((_, l)) => {
                if !l.contains(k) {
                    l.push(k.clone());
                }
            }
            None => out.push((p.clone(), vec![k.clone()])),
        }
    }
    Ok(out)
}

/// The tree of the stored folders.
pub fn tree(cx: &Context) -> Result<Tree, CoreError> {
    Ok(effective_parents(&Pots::new(cx).records("folder", "filter")?))
}

/// `listFolders`' selection: the folders under `parent` (effective), each
/// with its effective parent — sorted by name on the web.
pub fn children(cx: &Context, parent: Option<&str>) -> Result<Vec<Jv>, CoreError> {
    let all = Pots::new(cx).records("folder", "filter")?;
    let t = effective_parents(&all);
    Ok(all
        .into_iter()
        .filter_map(|r| {
            let id = js_string(r.get("id"));
            let p = t.parent(&id).map(str::to_string);
            (p.as_deref() == parent).then(|| {
                let mut o = r.spread();
                o.set("parentFolderId", p.map_or(Jv::Null, |x| Jv::s(&x)));
                Jv::Obj(o)
            })
        })
        .collect())
}
