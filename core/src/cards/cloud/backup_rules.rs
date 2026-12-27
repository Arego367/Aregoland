//! The backup engine's rules, part 1 (3835ai; TS `cloud-backup-scope.ts`,
//! `cloud-backup-status.ts`; card 10 10.39).
//!
//! **The scope** (what this device backs up and loads): chosen per TILE and
//! per device (`aregoland_cloud_backup_scope`, never synced); the engine works
//! on CATEGORIES, whose ids stand in the visible cloud paths and never change —
//! a tile bundles 1..n of them. `backup`/`load` are the direction, `photos`/
//! `voice` the content of the media categories. An old per-category choice is
//! moved over once, in doubt towards backing up (a tile is on when any of its
//! categories was). The Kreis photo switch counts only once the person set it
//! (`photosChosen`); before, the media always went along.
//!
//! **The status** (how this device's runs went, 1772): the last complete run,
//! the trouble since runs stopped arriving completely (how many, why), and
//! when the person was last told. A run that did not start or only waits for
//! Wi-Fi changes nothing; the person is told after three runs and an hour, at
//! most once a day. The store I/O stays with the caller (it can be a test's);
//! these are pure functions over the stored text.

use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::Context;

/// One tile: its id, its categories, its default and its media switches.
pub struct Tile {
    pub id: &'static str,
    pub categories: &'static [&'static str],
    /// backup, load, photos, voice
    pub default: [bool; 4],
    pub has_photos: bool,
    pub has_voice: bool,
    pub photos_need_choice: bool,
}

const fn t(id: &'static str, categories: &'static [&'static str], default: [bool; 4], has_photos: bool, has_voice: bool, photos_need_choice: bool) -> Tile {
    Tile { id, categories, default, has_photos, has_voice, photos_need_choice }
}

/// The tiles in the start screen's order (`CLOUD_BACKUP_TILES`). The identity
/// is no tile: it always goes along.
pub const TILES: [Tile; 10] = [
    t("account", &["profile", "settings"], [true, true, false, false], false, false, false),
    t("menschen", &["people", "chats", "chatMedia"], [true, true, false, false], true, true, false),
    t("calendar", &["calendar", "tasks"], [true, true, false, false], false, false, false),
    t("kreis", &["kreis"], [true, true, true, false], true, false, true),
    t("diary", &["diary"], [true, true, true, true], true, true, false),
    t("community", &["spaces", "spaceChats", "spaceChatMedia"], [true, true, false, false], true, true, false),
    t("world", &["world"], [true, true, false, false], false, false, false),
    t("money", &["pocketMoney"], [true, true, false, false], false, false, false),
    t("cloud", &["cloudFiles"], [true, true, false, false], false, false, false),
    t("passwords", &["passwords"], [true, true, false, false], false, false, false),
];

/// The categories that carry only media — the tile's media switches apply.
const MEDIA: [&str; 4] = ["chatMedia", "spaceChatMedia", "diary", "kreis"];
const FLAGS: [&str; 4] = ["backup", "load", "photos", "voice"];

/// The tile of a category.
pub fn tile_of(category: &str) -> Option<&'static Tile> {
    TILES.iter().find(|t| t.categories.contains(&category))
}

fn flags(v: [bool; 4]) -> Jv {
    let mut o = Jv::obj();
    for (k, b) in FLAGS.iter().zip(v) {
        o.set(k, Jv::Bool(b));
    }
    Jv::Obj(o)
}

fn defaults() -> Jv {
    let mut o = Jv::obj();
    for tile in &TILES {
        o.set(tile.id, flags(tile.default));
    }
    Jv::Obj(o)
}

fn bool_of(v: Option<&Jv>) -> Option<bool> {
    match v {
        Some(Jv::Bool(b)) => Some(*b),
        _ => None,
    }
}

/// `parsed[id]?.[dir]` as a boolean, if it is one.
fn was(parsed: &Jv, id: &str, dir: &str) -> Option<bool> {
    bool_of(parsed.get(id).and_then(|e| e.get(dir)))
}

/// `migrateLegacyScope`.
fn migrate(parsed: &Jv) -> Jv {
    let mut out = defaults();
    let Jv::Obj(o) = &mut out else { unreachable!("an object") };
    for tile in &TILES {
        let Some(Jv::Obj(e)) = o.get_mut(tile.id) else { continue };
        for dir in ["backup", "load"] {
            let votes: Vec<bool> = tile.categories.iter().filter_map(|c| was(parsed, c, dir)).collect();
            if !votes.is_empty() {
                e.set(dir, Jv::Bool(votes.iter().any(|v| *v)));
            }
        }
        if (tile.has_photos || tile.has_voice) && !tile.photos_need_choice {
            let media_on = if tile.id == "diary" {
                was(parsed, "diary", "backup").unwrap_or(true)
            } else {
                was(parsed, "chats", "backup").unwrap_or(false) || was(parsed, "chatMedia", "backup").unwrap_or(false)
            };
            e.set("photos", Jv::Bool(tile.has_photos && media_on));
            e.set("voice", Jv::Bool(tile.has_voice && media_on));
        }
    }
    out
}

/// `getCloudBackupScope`: the stored choice, with a refused write waiting on
/// the shelf (6916: past it, a tile switched off went on being backed up and
/// the next switch dropped it); defaults where it says nothing; an old
/// per-category choice is moved over and stored at once.
pub fn scope(cx: &Context) -> Jv {
    let base = defaults();
    let raw = match cx.store.get(&keys::AREGOLAND_CLOUD_BACKUP_SCOPE) {
        Ok(Some(b)) if !b.is_empty() => String::from_utf8_lossy(&b).into_owned(),
        _ => return base,
    };
    // Broken JSON, or a value `in` cannot look into (`null`, a number, a text): defaults.
    let parsed = match Jv::parse(&raw) {
        Some(p @ (Jv::Obj(_) | Jv::Arr(_))) => p,
        _ => return base,
    };
    if ["people", "chats", "profile"].iter().any(|k| parsed.get(k).is_some()) {
        let migrated = migrate(&parsed);
        // Stored at once, so the move does not run again on every read.
        let _ = cx.store.put(&keys::AREGOLAND_CLOUD_BACKUP_SCOPE, migrated.text().as_bytes());
        return migrated;
    }
    let mut out = base;
    let Jv::Obj(o) = &mut out else { unreachable!("an object") };
    for tile in &TILES {
        let stored = match parsed.get(tile.id) {
            Some(s @ (Jv::Obj(_) | Jv::Arr(_))) => s,
            _ => continue,
        };
        let [db, dl, dp, dv] = tile.default;
        let chosen = matches!(stored.get("photosChosen"), Some(Jv::Bool(true)));
        let mut e = Jv::obj();
        e.set("backup", Jv::Bool(bool_of(stored.get("backup")).unwrap_or(db)));
        e.set("load", Jv::Bool(bool_of(stored.get("load")).unwrap_or(dl)));
        e.set("photos", Jv::Bool(if tile.photos_need_choice && !chosen { dp } else { bool_of(stored.get("photos")).unwrap_or(dp) }));
        e.set("voice", Jv::Bool(bool_of(stored.get("voice")).unwrap_or(dv)));
        if tile.photos_need_choice && chosen {
            e.set("photosChosen", Jv::Bool(true));
        }
        o.set(tile.id, Jv::Obj(e));
    }
    out
}

/// `setCloudBackupTile`: one tile's flags patched (a photo switch set on the
/// Kreis tile counts as chosen), stored; the whole choice answered.
pub fn set_tile(cx: &Context, id: &str, patch: &Jv) -> Jv {
    let mut s = scope(cx);
    if let Jv::Obj(o) = &mut s {
        let mut e = o.get(id).map(Jv::spread).unwrap_or_default();
        for (k, v) in patch.spread().iter() {
            e.set(k, v.clone());
        }
        let photos_set = patch.get("photos").is_some();
        if photos_set && TILES.iter().any(|t| t.id == id && t.photos_need_choice) {
            e.set("photosChosen", Jv::Bool(true));
        }
        o.set(id, Jv::Obj(e));
    }
    let _ = cx.store.put(&keys::AREGOLAND_CLOUD_BACKUP_SCOPE, s.text().as_bytes());
    s
}

fn flag(cx: &Context, category: &str, f: &str) -> bool {
    tile_of(category).is_some_and(|t| matches!(scope(cx).get(t.id).and_then(|e| e.get(f)), Some(Jv::Bool(true))))
}

/// `shouldBackupCategory`.
pub fn should_backup(cx: &Context, category: &str) -> bool {
    flag(cx, category, "backup")
}

/// `shouldLoadCategory`.
pub fn should_load(cx: &Context, category: &str) -> bool {
    flag(cx, category, "load")
}

/// `shouldSyncMediaKind`: a media category also asks its tile's content
/// switch; an element from before kinds existed (`None`) goes along.
pub fn should_sync_kind(cx: &Context, category: &str, kind: Option<&str>) -> bool {
    if !MEDIA.contains(&category) {
        return true;
    }
    let Some(kind) = kind else { return true };
    if tile_of(category).is_none() {
        return false;
    }
    match kind {
        "photo" => flag(cx, category, "photos"),
        "voice" => flag(cx, category, "voice"),
        _ => true,
    }
}

// ── the status ──────────────────────────────────────────────────────────────

pub const TROUBLE_RUNS_BEFORE_TELLING: f64 = 3.0;
pub const TROUBLE_AGE_BEFORE_TELLING_MS: f64 = 60.0 * 60.0 * 1000.0;
pub const TELL_AGAIN_AFTER_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

fn num(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

fn opt(n: Option<f64>) -> Jv {
    n.map_or(Jv::Null, Jv::Num)
}

fn empty() -> Jv {
    let mut o = Jv::obj();
    for k in ["lastCompleteAt", "trouble", "toldAt"] {
        o.set(k, Jv::Null);
    }
    Jv::Obj(o)
}

/// `parseTrouble`: all four numbers or none; unknown outcome/cause become
/// `partial`/`other`.
fn parse_trouble(v: Option<&Jv>) -> Jv {
    let Some(t @ (Jv::Obj(_) | Jv::Arr(_))) = v else { return Jv::Null };
    let (Some(since), Some(last_at), Some(runs), Some(failed)) = (num(t.get("since")), num(t.get("lastAt")), num(t.get("runs")), num(t.get("failedCount"))) else { return Jv::Null };
    let outcome = if t.get("outcome").is_some_and(|o| o.is_str("failed")) { "failed" } else { "partial" };
    let cause = ["unreachable", "denied", "clock"].into_iter().find(|c| t.get("cause").is_some_and(|x| x.is_str(c))).unwrap_or("other");
    let mut o = Jv::obj();
    o.set("since", Jv::Num(since));
    o.set("lastAt", Jv::Num(last_at));
    o.set("runs", Jv::Num(runs));
    o.set("failedCount", Jv::Num(failed));
    o.set("outcome", Jv::s(outcome));
    o.set("cause", Jv::s(cause));
    Jv::Obj(o)
}

/// `loadCloudBackupStatus` over the stored text.
pub fn parse_status(raw: Option<&str>) -> Jv {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return empty() };
    match Jv::parse(raw) {
        None | Some(Jv::Null) => empty(),
        Some(d) => {
            let mut o = Jv::obj();
            o.set("lastCompleteAt", opt(num(d.get("lastCompleteAt"))));
            o.set("trouble", parse_trouble(d.get("trouble")));
            o.set("toldAt", opt(num(d.get("toldAt"))));
            Jv::Obj(o)
        }
    }
}

/// `/backup_transfer_s3_[a-z]+_(401|403)\b/`.
fn denied(e: &str) -> bool {
    const P: &str = "backup_transfer_s3_";
    e.match_indices(P).any(|(i, _)| {
        let rest = &e[i + P.len()..];
        let letters = rest.bytes().take_while(u8::is_ascii_lowercase).count();
        if letters == 0 {
            return false;
        }
        let after = &rest[letters..];
        ["_401", "_403"].iter().any(|code| after.starts_with(code) && after[code.len()..].bytes().next().is_none_or(|c| !(c.is_ascii_alphanumeric() || c == b'_')))
    })
}

/// `classifyBackupErrors`: the cause the person can act on first.
pub fn classify(errors: &[String]) -> &'static str {
    if errors.iter().any(|e| e.contains("backup_transfer_network")) {
        "unreachable"
    } else if errors.iter().any(|e| denied(e) && e.contains("RequestTimeTooSkewed")) {
        "clock"
    } else if errors.iter().any(|e| denied(e)) {
        "denied"
    } else {
        "other"
    }
}

/// A run as `recordCloudBackupRun` sees it.
pub enum Run {
    /// The run threw (its message).
    Thrown(String),
    Done { ran: bool, errors: Vec<String>, saved: f64, deferred: f64 },
}

/// `recordCloudBackupRun`: the new status and whether it is stored (a run
/// that did not start or only waits stores nothing and answers the old one).
pub fn record(before_raw: Option<&str>, run: &Run, now: f64) -> (Jv, bool) {
    let before = parse_status(before_raw);
    let (errors, saved) = match run {
        Run::Thrown(m) => (vec![m.clone()], 0.0),
        Run::Done { ran, errors, saved, deferred } => {
            if !ran {
                return (before, false);
            }
            if errors.is_empty() {
                if *deferred > 0.0 {
                    return (before, false);
                }
                let mut o = Jv::obj();
                o.set("lastCompleteAt", Jv::Num(now));
                o.set("trouble", Jv::Null);
                o.set("toldAt", Jv::Null);
                return (Jv::Obj(o), true);
            }
            (errors.clone(), *saved)
        }
    };
    let prev = before.get("trouble").filter(|t| !matches!(t, Jv::Null));
    let mut tr = Jv::obj();
    tr.set("since", Jv::Num(prev.and_then(|p| num(p.get("since"))).unwrap_or(now)));
    tr.set("runs", Jv::Num(prev.and_then(|p| num(p.get("runs"))).unwrap_or(0.0) + 1.0));
    tr.set("lastAt", Jv::Num(now));
    tr.set("outcome", Jv::s(if saved > 0.0 { "partial" } else { "failed" }));
    tr.set("failedCount", Jv::Num(errors.len() as f64));
    tr.set("cause", Jv::s(classify(&errors)));
    let mut next = before.spread();
    next.set("trouble", Jv::Obj(tr));
    (Jv::Obj(next), true)
}

/// `shouldTellCloudBackupTrouble`.
pub fn should_tell(status: &Jv, now: f64) -> bool {
    let Some(t) = status.get("trouble").filter(|t| !matches!(t, Jv::Null)) else { return false };
    let (runs, since) = (num(t.get("runs")).unwrap_or(0.0), num(t.get("since")).unwrap_or(f64::NAN));
    if runs < TROUBLE_RUNS_BEFORE_TELLING || !(now - since >= TROUBLE_AGE_BEFORE_TELLING_MS) {
        return false;
    }
    match num(status.get("toldAt")) {
        None => true,
        Some(told) => now - told >= TELL_AGAIN_AFTER_MS,
    }
}

/// `markCloudBackupTroubleTold`: the stored status with `toldAt`.
pub fn told(before_raw: Option<&str>, now: f64) -> Jv {
    let mut s = parse_status(before_raw).spread();
    s.set("toldAt", Jv::Num(now));
    Jv::Obj(s)
}
