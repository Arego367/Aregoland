//! The folder sync's rules (4225z/A, CEO 4225af; card 10 10.61; TS
//! `src/app/lib/nest/folder-sync.ts`). A folder on a device is mirrored into
//! the Nest. Reading and writing files, hashing, the network and the Nest's
//! held proof stay on the web and in the shells; the core decides from three
//! lists what happens:
//!
//! * `local` — what lies in the folder now: `{path, size, mtime, hash}`
//!   (`hash` may be null: not hashed yet),
//! * `nest` — what the Nest's folder list holds: `{path, hash, size, mtime}`,
//! * `state` — what this device last knew in step with the Nest:
//!   `{path, hash, size, mtime}`,
//!
//! plus the mode (`keep` = „Behalten", `nestOnly` = „Nur im Nest") and
//! `proved`: the fingerprints the Nest has just proved it holds (the HMAC
//! read-back of `GET /nest/held/<hash>`, 2949f).
//!
//! The CEO's rules (4225af), and the ones that follow from them:
//! * A local copy goes („Nur im Nest") ONLY for a file whose fingerprint the
//!   Nest has proved — never before, and never for a file that changed since
//!   (its hash must equal the Nest's entry). A failed or partial upload leaves
//!   no proof, so the file stays.
//! * Deletions mirror both ways only under `keep`. Under `nestOnly` a file
//!   missing here is no deletion (it is exactly what „Nur im Nest" means), and
//!   a file missing in the Nest deletes nothing here.
//! * Nothing is ever lost on a conflict (both sides changed since the last
//!   step): the Nest's version comes down beside the local one as
//!   „<Name> (Konflikt).<Endung>" and is listed in the Nest under that name;
//!   the local version goes up under its own name.
//! * A path is relative, `/`-separated, without empty, `.` or `..` segments
//!   and without control characters; anything else is left alone and named
//!   in `refused` (a Nest list cannot reach outside the folder).
//!
//! Questions: `{"folderSync": {"q": "needsHash", local, state}}` → the paths
//! whose content must be hashed (new, or size/mtime differ from `state`);
//! `{"folderSync": {"q": "plan", mode, local, nest, state, proved}}` →
//! `{upload, download, deleteLocal, deleteNest, dropLocal, alias, refused}`.
//!
//! The round's own rules (5200i, from `syncFolderOnce`): `proofCandidates`
//! (local, state, nest) → per local file of a „Nur im Nest" folder the
//! fingerprint to ask the Nest's proof for — its hash from this round, else
//! the agreed state's when size and mtime still fit, and only when the Nest
//! lists exactly that hash under the path; `agreedState` (after, now, local,
//! state, download, mode) → the new agreed state: an entry the Nest lists now
//! and that lies here with the hash this round knows for it (this round's
//! hash, else the old state's, a download's), with this device's size and
//! mtime; under „Nur im Nest" also an entry not here; `mimeOf` (path) → the
//! type an upload goes with, by the extension.

use std::collections::{BTreeMap, BTreeSet};

use crate::jsv::jv::Jv;

/// One file as one of the three lists names it.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub path: String,
    pub hash: Option<String>,
    pub size: f64,
    pub mtime: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Keep,
    NestOnly,
}

impl Mode {
    pub fn parse(s: &str) -> Option<Mode> {
        match s {
            "keep" => Some(Mode::Keep),
            "nestOnly" => Some(Mode::NestOnly),
            _ => None,
        }
    }
}

/// Is this a path inside the folder? Relative, `/`-separated, no empty, `.`
/// or `..` segment, no backslash, no control character, at most 1024 chars.
pub fn path_ok(p: &str) -> bool {
    if p.is_empty() || p.len() > 1024 || p.starts_with('/') || p.contains('\\') {
        return false;
    }
    if p.chars().any(|c| c.is_control()) {
        return false;
    }
    p.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != "..")
}

fn is_hash(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Reads a list; entries with a bad path go to `refused`, broken shapes are dropped.
pub fn entries(v: Option<&Jv>, refused: &mut BTreeSet<String>) -> BTreeMap<String, Entry> {
    let mut out = BTreeMap::new();
    let Some(Jv::Arr(list)) = v else { return out };
    for item in list {
        let Some(path) = item.get("path").and_then(Jv::as_str).map(String::from_utf16_lossy) else { continue };
        if !path_ok(&path) {
            refused.insert(path);
            continue;
        }
        let hash = item
            .get("hash")
            .and_then(Jv::as_str)
            .map(String::from_utf16_lossy)
            .filter(|h| is_hash(h));
        let num = |k: &str| match item.get(k) {
            Some(Jv::Num(n)) if n.is_finite() && *n >= 0.0 => *n,
            _ => 0.0,
        };
        out.insert(path.clone(), Entry { path, hash, size: num("size"), mtime: num("mtime") });
    }
    out
}

/// The paths whose content must be hashed: new, or size/mtime differ from
/// `state`, and no hash given yet.
pub fn needs_hash(local: &BTreeMap<String, Entry>, state: &BTreeMap<String, Entry>) -> Vec<String> {
    local
        .values()
        .filter(|l| l.hash.is_none())
        .filter(|l| match state.get(&l.path) {
            Some(s) => s.hash.is_none() || s.size != l.size || s.mtime != l.mtime,
            None => true,
        })
        .map(|l| l.path.clone())
        .collect()
}

/// The local hash: given, else the state's when size and mtime still match.
fn local_hash(l: &Entry, state: Option<&Entry>) -> Option<String> {
    l.hash.clone().or_else(|| match state {
        Some(s) if s.size == l.size && s.mtime == l.mtime => s.hash.clone(),
        _ => None,
    })
}

/// „Bericht.pdf" → „Bericht (Konflikt).pdf"; „a/b" → „a/b (Konflikt)".
pub fn conflict_name(path: &str) -> String {
    let (dir, name) = match path.rfind('/') {
        Some(i) => (&path[..=i], &path[i + 1..]),
        None => ("", path),
    };
    match name.rfind('.') {
        Some(i) if i > 0 => format!("{dir}{} (Konflikt){}", &name[..i], &name[i..]),
        _ => format!("{dir}{name} (Konflikt)"),
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct Plan {
    /// Local content to bring into the Nest (and list there under `path`).
    pub upload: Vec<(String, String)>,
    /// Nest content to write here (`path` ← `hash`).
    pub download: Vec<(String, String)>,
    /// Files to delete here (they were deleted elsewhere; `keep` only).
    pub delete_local: Vec<String>,
    /// Entries to take out of the Nest's list (deleted here; `keep` only).
    pub delete_nest: Vec<String>,
    /// Local copies that may go: proved held, unchanged (`nestOnly` only).
    pub drop_local: Vec<String>,
    /// Entries to list in the Nest without an upload (a conflict's copy).
    pub alias: Vec<Entry>,
    /// Paths that were left alone because they point outside the folder.
    pub refused: Vec<String>,
}

pub fn plan(
    mode: Mode,
    local: &BTreeMap<String, Entry>,
    nest: &BTreeMap<String, Entry>,
    state: &BTreeMap<String, Entry>,
    proved: &BTreeSet<String>,
    refused: BTreeSet<String>,
) -> Plan {
    let mut p = Plan { refused: refused.into_iter().collect(), ..Plan::default() };
    let paths: BTreeSet<&String> = local.keys().chain(nest.keys()).chain(state.keys()).collect();
    for path in paths {
        let l = local.get(path);
        let n = nest.get(path);
        let s = state.get(path);
        let lh = l.and_then(|l| local_hash(l, s));
        let nh = n.and_then(|n| n.hash.clone());
        let sh = s.and_then(|s| s.hash.clone());
        match (l, n) {
            // Here and in the Nest.
            (Some(l), Some(n)) => {
                let Some(lh) = lh else { continue }; // not hashed yet: next round
                if Some(&lh) == nh.as_ref() {
                    // Same content. „Nur im Nest": the copy may go once proved.
                    if mode == Mode::NestOnly && proved.contains(&lh) {
                        p.drop_local.push(path.clone());
                    }
                    continue;
                }
                let local_changed = sh.as_ref() != Some(&lh);
                let nest_changed = sh.as_ref() != nh.as_ref();
                match (local_changed, nest_changed) {
                    (true, false) => p.upload.push((path.clone(), lh)),
                    (false, true) => {
                        if mode == Mode::Keep {
                            if let Some(nh) = nh {
                                p.download.push((path.clone(), nh));
                            }
                        }
                        // nestOnly: the local copy is older than the Nest's —
                        // it is not taken as new; it is not dropped either
                        // (its hash is not the Nest's). It stays as it is.
                    }
                    _ => {
                        // Both changed: nothing is lost.
                        if let Some(nh) = nh {
                            let alias = conflict_name(path);
                            if mode == Mode::Keep {
                                p.download.push((alias.clone(), nh.clone()));
                            }
                            p.alias.push(Entry { path: alias, hash: Some(nh), size: n.size, mtime: n.mtime });
                        }
                        p.upload.push((path.clone(), lh));
                        let _ = l;
                    }
                }
            }
            // Only here.
            (Some(_), None) => {
                let Some(lh) = lh else { continue };
                let was_synced = sh.is_some();
                if mode == Mode::Keep && was_synced && sh.as_ref() == Some(&lh) {
                    // Synced before, unchanged, and gone from the Nest: deleted
                    // on another device — mirror it.
                    p.delete_local.push(path.clone());
                } else {
                    // New here (or changed, or „Nur im Nest" where a Nest-side
                    // deletion deletes nothing): it goes up.
                    p.upload.push((path.clone(), lh));
                }
            }
            // Only in the Nest.
            (None, Some(n)) => {
                let Some(nh) = nh else { continue };
                match mode {
                    Mode::Keep => {
                        if sh.as_ref() == Some(&nh) {
                            // Synced before and deleted here: mirror it.
                            p.delete_nest.push(path.clone());
                        } else {
                            // New or changed in the Nest: it comes here.
                            p.download.push((path.clone(), nh));
                        }
                    }
                    // „Nur im Nest": missing here is the point, never a deletion.
                    Mode::NestOnly => {
                        let _ = n;
                    }
                }
            }
            // Only in the state: gone on both sides — nothing to do.
            (None, None) => {}
        }
    }
    p
}

fn pairs(v: &[(String, String)]) -> Jv {
    Jv::Arr(
        v.iter()
            .map(|(path, hash)| {
                let mut o = Jv::obj();
                o.set("path", Jv::s(path));
                o.set("hash", Jv::s(hash));
                Jv::Obj(o)
            })
            .collect(),
    )
}

fn strings(v: &[String]) -> Jv {
    Jv::Arr(v.iter().map(|s| Jv::s(s)).collect())
}

impl Plan {
    pub fn to_jv(&self) -> Jv {
        let mut o = Jv::obj();
        o.set("upload", pairs(&self.upload));
        o.set("download", pairs(&self.download));
        o.set("deleteLocal", strings(&self.delete_local));
        o.set("deleteNest", strings(&self.delete_nest));
        o.set("dropLocal", strings(&self.drop_local));
        o.set(
            "alias",
            Jv::Arr(
                self.alias
                    .iter()
                    .map(|e| {
                        let mut a = Jv::obj();
                        a.set("path", Jv::s(&e.path));
                        a.set("hash", e.hash.as_deref().map(Jv::s).unwrap_or(Jv::Null));
                        a.set("size", Jv::Num(e.size));
                        a.set("mtime", Jv::Num(e.mtime));
                        Jv::Obj(a)
                    })
                    .collect(),
            ),
        );
        o.set("refused", strings(&self.refused));
        Jv::Obj(o)
    }
}

fn arr(v: Option<&Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a.as_slice(),
        _ => &[],
    }
}

/// `new Map(list.map((e) => [e.path, e]))`: the last entry of a path wins.
fn by_path<'a>(list: &'a [Jv]) -> Vec<(&'a Jv, &'a Jv)> {
    let mut out: Vec<(&Jv, &Jv)> = Vec::new();
    for e in list {
        let p = e.get("path").unwrap_or(&Jv::Null);
        match out.iter_mut().find(|(k, _)| k.strict_eq(p)) {
            Some(slot) => slot.1 = e,
            None => out.push((p, e)),
        }
    }
    out
}

fn find<'a>(map: &'a [(&'a Jv, &'a Jv)], path: &Jv) -> Option<&'a Jv> {
    map.iter().find(|(k, _)| k.strict_eq(path)).map(|(_, v)| *v)
}

fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => x.strict_eq(y),
        (None, None) => true,
        _ => false,
    }
}

/// The fingerprints a „Nur im Nest" round asks the Nest's proof for, one per local file.
fn proof_candidates(input: &Jv) -> Jv {
    let nest = by_path(arr(input.get("nest")));
    let state = by_path(arr(input.get("state")));
    let mut out = Vec::new();
    for l in arr(input.get("local")) {
        let path = l.get("path").unwrap_or(&Jv::Null);
        let s = find(&state, path);
        let h = match l.get("hash") {
            Some(h) if !matches!(h, Jv::Null) => Some(h),
            _ => s.filter(|s| same(s.get("size"), l.get("size")) && same(s.get("mtime"), l.get("mtime"))).and_then(|s| s.get("hash")),
        };
        if let Some(h) = h.filter(|h| h.truthy()) {
            if find(&nest, path).and_then(|e| e.get("hash")).is_some_and(|n| n.strict_eq(h)) {
                out.push(h.clone());
            }
        }
    }
    Jv::Arr(out)
}

/// The new agreed state after a round.
fn agreed_state(input: &Jv) -> Jv {
    let mut hash_of: Vec<(Jv, Jv)> = Vec::new();
    let set = |p: &Jv, h: &Jv, keep_first: bool, map: &mut Vec<(Jv, Jv)>| match map.iter_mut().find(|(k, _)| k.strict_eq(p)) {
        Some(slot) => {
            if !keep_first {
                slot.1 = h.clone();
            }
        }
        None => map.push((p.clone(), h.clone())),
    };
    for l in arr(input.get("local")) {
        if let Some(h) = l.get("hash").filter(|h| h.truthy()) {
            set(l.get("path").unwrap_or(&Jv::Null), h, false, &mut hash_of);
        }
    }
    for st in arr(input.get("state")) {
        set(st.get("path").unwrap_or(&Jv::Null), st.get("hash").unwrap_or(&Jv::Null), true, &mut hash_of);
    }
    for d in arr(input.get("download")) {
        set(d.get("path").unwrap_or(&Jv::Null), d.get("hash").unwrap_or(&Jv::Null), false, &mut hash_of);
    }
    let here = by_path(arr(input.get("now")));
    let nest_only = input.get("mode").is_some_and(|m| m.is_str("nestOnly"));
    let mut next = Vec::new();
    for e in arr(input.get("after")) {
        let path = e.get("path").unwrap_or(&Jv::Null);
        let f = find(&here, path);
        let known = hash_of.iter().find(|(k, _)| k.strict_eq(path)).map(|(_, h)| h);
        match f {
            Some(f) if known.is_some_and(|h| e.get("hash").is_some_and(|x| x.strict_eq(h))) => {
                let mut o = Jv::obj();
                o.set("path", path.clone());
                o.set("hash", e.get("hash").cloned().unwrap_or(Jv::Null));
                o.set("size", f.get("size").cloned().unwrap_or(Jv::Null));
                o.set("mtime", f.get("mtime").cloned().unwrap_or(Jv::Null));
                next.push(Jv::Obj(o));
            }
            None if nest_only => next.push(e.clone()),
            _ => {}
        }
    }
    Jv::Arr(next)
}

/// The type an upload goes with, by its extension (lower case).
fn mime_of(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "heic" => "image/heic",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        _ => "application/octet-stream",
    }
}

/// The question as the card hears it.
pub fn query(q: &str, input: &Jv) -> Result<Jv, String> {
    let mut refused = BTreeSet::new();
    match q {
        "needsHash" => {
            let local = entries(input.get("local"), &mut refused);
            let state = entries(input.get("state"), &mut refused);
            Ok(strings(&needs_hash(&local, &state)))
        }
        "plan" => {
            let mode = input
                .get("mode")
                .and_then(Jv::as_str)
                .map(String::from_utf16_lossy)
                .and_then(|m| Mode::parse(&m))
                .ok_or_else(|| "folderSync plan: mode must be keep or nestOnly".to_string())?;
            let local = entries(input.get("local"), &mut refused);
            let nest = entries(input.get("nest"), &mut refused);
            let state = entries(input.get("state"), &mut refused);
            let proved: BTreeSet<String> = match input.get("proved") {
                Some(Jv::Arr(a)) => a
                    .iter()
                    .filter_map(Jv::as_str)
                    .map(String::from_utf16_lossy)
                    .filter(|h| is_hash(h))
                    .collect(),
                _ => BTreeSet::new(),
            };
            Ok(plan(mode, &local, &nest, &state, &proved, refused).to_jv())
        }
        "proofCandidates" => Ok(proof_candidates(input)),
        "agreedState" => Ok(agreed_state(input)),
        "mimeOf" => Ok(Jv::s(mime_of(&input.get("path").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default()))),
        other => Err(format!("folderSync: unknown question `{other}`")),
    }
}
