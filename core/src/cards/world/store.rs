//! The world's own data (card 7 7.16–7.20, 7.23, 7.24), moved into the core
//! from `src/app/lib/world-storage.ts` (3642t): the person's filters, lists,
//! seen marks and world settings, each in one pot of the store.
//!
//! * **Last write wins** by `updatedAt` per record; a record without one
//!   counts as the epoch and gives way to the synced state of the other
//!   devices. The entries of a list are the exception: they merge entry by
//!   entry ([`merge_items`]), only the rest of a list goes by last write wins.
//! * **Shape check at the door** (`normalize*`): every record that is saved
//!   or read is put into shape — missing lists become empty, unknown enum
//!   values fall back, names and keywords are cut, a record without an id is
//!   refused. Only the person's own devices send, but one malformed record
//!   would otherwise blank the whole world screen at the first `.length`.
//! * **Deletion notes** (pots `world_filter` / `world_list` / `world_seen`,
//!   the sync engine's book `transport::sync::tombstones`): a save that is not
//!   newer than its note is a revival and refused; a removal sets the note
//!   first. Settings are one object without deletion.
//! * **Honest writes** (1409g): a write the store refused answers „not
//!   taken" (`false` / `null`), so nothing is sent to the other devices for
//!   it; the deletion note is cleared only after the record really lies there.
//!
//! The web fires the window events each answer names (`events`), in order.

use std::sync::Arc;

use crate::doors::keys;
use crate::doors::LocalKey;
use crate::js::{iso, JsObject};
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::store::Store;
use crate::transport::sync::tombstones::Tombstones;
use crate::viewmodel::{Context, CoreError};

use super::rec::{self, assign, get, has_in, is_date, list_text, rec_jv, rec_of, rec_text, slice, strict_eq, ts, Rec};

pub const POT_FILTER: &str = "world_filter";
pub const POT_LIST: &str = "world_list";
pub const POT_SEEN: &str = "world_seen";

pub const EV_FILTERS: &str = "aregoland-world-filters-changed";
pub const EV_LISTS: &str = "aregoland-world-lists-changed";
pub const EV_SEEN: &str = "aregoland-world-seen-changed";
pub const EV_SETTINGS: &str = "aregoland-world-settings-changed";

const FOR_LATER_ID: &str = "world-list-for-later";
const MY_HOUSES_ID: &str = "world-list-my-houses";
const EPOCH: &str = "1970-01-01T00:00:00.000Z";

/// The limits of what travels through the sync. The editors keep them while
/// typing (`maxLength`); here they hold for every record, also one that comes
/// from another device.
pub const WORLD_NAME_MAX: usize = 60;
pub const WORLD_KEYWORD_MAX: usize = 40;
pub const WORLD_KEYWORDS_MAX: usize = 30;
/// Broadcasters / categories / shows / list entries per record.
const WORLD_IDS_MAX: usize = 500;

const SORT_MODES: &[&str] = &["newest", "oldest", "shortest", "longest"];
const CONTENT_TYPES: &[&str] = &["video", "audio", "text", "mixed"];
const DISPLAY_MODES: &[&str] = &["cards", "rows", "grid", "list"];
const FSK_OVERRIDES: &[f64] = &[0.0, 6.0, 12.0, 16.0, 18.0];
const BUILTINS: &[&str] = &["forLater", "myHouses"];

const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// How long a „removed" note of a list entry stays — as long as the deletion
/// notes of the sync engine (180 days).
const ITEM_REMOVAL_RETENTION_MS: f64 = 180.0 * DAY_MS;
/// How long a seen mark stays. The marks name posts of a feed that moves on;
/// without an end the pot would grow with every post long out of offer.
/// EVERY device applies the same limit — also when accepting — or one device
/// would play the cleared marks back to the other at the next sync.
const SEEN_RETENTION_MS: f64 = 180.0 * DAY_MS;

// ── card 0's palette, handed in (rule 4) ────────────────────────────────────

/// Card 0's icon palette (0.1.42), as the adapter hands it in: the tone
/// names, the fallback tone, and the tone of each old gradient string the
/// stored records still carry (`toPaletteTone`). The core does not decide a
/// tone itself.
#[derive(Debug, Clone, Default)]
pub struct Palette {
    pub tones: Vec<String>,
    pub fallback: String,
    pub legacy: Vec<(String, String)>,
}

impl Palette {
    /// `isPaletteTone(v)`.
    fn is_tone(&self, v: Option<&Jv>) -> bool {
        v.and_then(Jv::as_str).is_some_and(|s| self.tones.iter().any(|t| u16s(t) == s))
    }

    /// The tone for an old record: its gradient string's, else the fallback.
    /// `None` when the gradient is a string the adapter did not hand in.
    fn tone_of(&self, gradient: Option<&Jv>) -> Option<String> {
        match gradient.and_then(Jv::as_str) {
            Some(g) => {
                let g = lossy(g);
                self.legacy.iter().find(|(k, _)| *k == g).map(|(_, t)| t.clone())
            }
            None => Some(self.fallback.clone()),
        }
    }
}

/// An action's outcome: its answer and the window events to fire, in order.
pub struct Outcome {
    pub events: Vec<&'static str>,
}

impl Outcome {
    fn new() -> Outcome {
        Outcome { events: Vec::new() }
    }
}

// ── shape check at the door ─────────────────────────────────────────────────

fn str_or(v: Option<&Jv>, fallback: &str, max: usize) -> Jv {
    match v.and_then(Jv::as_str) {
        Some(s) => Jv::Str(slice(s, max)),
        None => Jv::s(fallback),
    }
}

fn iso_or(v: Option<&Jv>, fallback: &Jv) -> Jv {
    if is_date(v) {
        v.cloned().expect("a date is there")
    } else {
        fallback.clone()
    }
}

/// `strList`: strings only, not empty, each once (the check compares the
/// whole string with the cut ones already taken, as the web did), cut to
/// `max_len`, at most `max_items`.
fn str_list(v: Option<&Jv>, max_items: usize, max_len: usize) -> Vec<U16> {
    let Some(Jv::Arr(a)) = v else { return Vec::new() };
    let mut out: Vec<U16> = Vec::new();
    for x in a {
        let Jv::Str(s) = x else { continue };
        if s.is_empty() || out.iter().any(|o| o == s) {
            continue;
        }
        out.push(slice(s, max_len));
        if out.len() >= max_items {
            break;
        }
    }
    out
}

fn strs(list: Vec<U16>) -> Jv {
    Jv::Arr(list.into_iter().map(Jv::Str).collect())
}

fn one_of(v: Option<&Jv>, allowed: &[&str], fallback: &str) -> Jv {
    match v.and_then(Jv::as_str) {
        Some(s) if allowed.iter().any(|a| u16s(a) == s) => Jv::Str(s.to_vec()),
        _ => Jv::s(fallback),
    }
}

fn opt_one_of(v: Option<&Jv>, allowed: &[&str]) -> Option<Jv> {
    match v.and_then(Jv::as_str) {
        Some(s) if allowed.iter().any(|a| u16s(a) == s) => Some(Jv::Str(s.to_vec())),
        _ => None,
    }
}

fn content_types(v: Option<&Jv>) -> Jv {
    strs(str_list(v, WORLD_IDS_MAX, 200).into_iter().filter(|c| CONTENT_TYPES.iter().any(|t| u16s(t) == *c)).collect())
}

/// `stampMap`: an object of entry → ISO time; other members left out.
fn stamp_map(v: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Obj(o)) = v else { return None };
    let mut out = JsObject::new();
    for (k, at) in o.iter() {
        if !k.is_empty() && is_date(Some(at)) {
            assign(&mut out, k, at.clone());
        }
    }
    Some(Jv::Obj(out))
}

fn non_empty_id(r: &Rec, k: &str) -> bool {
    get(r, k).and_then(Jv::as_str).is_some_and(|s| !s.is_empty())
}

/// `normalizeFilter`: a filter record in clean shape — or `None` when it is
/// none. A record without its lists (another app version, a broken store)
/// would otherwise blank the whole world overview at the first `.length`.
pub fn normalize_filter(raw: Option<&Rec>) -> Option<Rec> {
    let raw = raw?;
    if !non_empty_id(raw, "id") {
        return None;
    }
    let created = iso_or(get(raw, "createdAt"), &Jv::s(EPOCH));
    let fsk = match get(raw, "fskOverride") {
        Some(Jv::Num(n)) if FSK_OVERRIDES.contains(n) => Some(Jv::Num(*n)),
        _ => None,
    };
    let hide_seen = match get(raw, "hideSeen") {
        Some(Jv::Bool(b)) => *b,
        _ => true,
    };
    let mut r = raw.clone();
    r.set("id", get(raw, "id").cloned());
    r.set("kind", Some(Jv::s("filter")));
    r.set("name", Some(str_or(get(raw, "name"), "", WORLD_NAME_MAX)));
    r.set("icon", Some(str_or(get(raw, "icon"), "Newspaper", 40)));
    r.set("tone", get(raw, "tone").cloned());
    r.set("source", Some(Jv::s("ard-zdf")));
    r.set("broadcasters", Some(strs(str_list(get(raw, "broadcasters"), WORLD_IDS_MAX, 200))));
    r.set("categories", Some(strs(str_list(get(raw, "categories"), WORLD_IDS_MAX, 200))));
    r.set("shows", Some(strs(str_list(get(raw, "shows"), WORLD_IDS_MAX, 200))));
    r.set("fskOverride", fsk);
    r.set("hideKeywords", Some(strs(str_list(get(raw, "hideKeywords"), WORLD_KEYWORDS_MAX, WORLD_KEYWORD_MAX))));
    r.set("hideSeen", Some(Jv::Bool(hide_seen)));
    r.set("sort", Some(one_of(get(raw, "sort"), SORT_MODES, "newest")));
    r.set("contentTypes", Some(content_types(get(raw, "contentTypes"))));
    r.set("displayMode", opt_one_of(get(raw, "displayMode"), DISPLAY_MODES));
    let updated = iso_or(get(raw, "updatedAt"), &created);
    r.set("createdAt", Some(created));
    r.set("updatedAt", Some(updated));
    Some(r)
}

/// As [`normalize_filter`], for a list record.
pub fn normalize_list(raw: Option<&Rec>) -> Option<Rec> {
    let raw = raw?;
    if !non_empty_id(raw, "id") {
        return None;
    }
    let created = iso_or(get(raw, "createdAt"), &Jv::s(EPOCH));
    let hide_seen = match get(raw, "hideSeen") {
        Some(Jv::Bool(b)) => *b,
        _ => false,
    };
    let mut r = raw.clone();
    r.set("id", get(raw, "id").cloned());
    r.set("kind", Some(Jv::s("list")));
    r.set("name", Some(str_or(get(raw, "name"), "", WORLD_NAME_MAX)));
    r.set("icon", Some(str_or(get(raw, "icon"), "Bookmark", 40)));
    r.set("tone", get(raw, "tone").cloned());
    r.set("builtin", opt_one_of(get(raw, "builtin"), BUILTINS));
    r.set("sort", Some(one_of(get(raw, "sort"), SORT_MODES, "newest")));
    r.set("contentTypes", Some(content_types(get(raw, "contentTypes"))));
    r.set("hideSeen", Some(Jv::Bool(hide_seen)));
    r.set("displayMode", opt_one_of(get(raw, "displayMode"), DISPLAY_MODES));
    r.set("itemIds", Some(strs(str_list(get(raw, "itemIds"), WORLD_IDS_MAX, 200))));
    r.set("itemAddedAt", stamp_map(get(raw, "itemAddedAt")));
    r.set("itemRemovedAt", stamp_map(get(raw, "itemRemovedAt")));
    let updated = iso_or(get(raw, "updatedAt"), &created);
    r.set("createdAt", Some(created));
    r.set("updatedAt", Some(updated));
    Some(r)
}

fn normalize_seen(raw: Option<&Rec>) -> Option<Rec> {
    let raw = raw?;
    let id = get(raw, "itemId").and_then(Jv::as_str).filter(|s| !s.is_empty())?;
    let updated = iso_or(get(raw, "updatedAt"), &Jv::s(EPOCH));
    let mut r = Rec::new();
    r.set("itemId", Some(Jv::Str(slice(id, 200))));
    r.set("seenAt", Some(iso_or(get(raw, "seenAt"), &updated)));
    r.set("updatedAt", Some(updated));
    Some(r)
}

fn normalize_settings(raw: Option<&Rec>) -> Option<Rec> {
    let raw = raw?;
    let start = get(raw, "startEntityId").filter(|v| v.as_str().is_some_and(|s| !s.is_empty())).cloned();
    let mut r = Rec::new();
    r.set("displayMode", Some(one_of(get(raw, "displayMode"), DISPLAY_MODES, "cards")));
    r.set("startEntityId", start);
    r.set("updatedAt", Some(iso_or(get(raw, "updatedAt"), &Jv::s(EPOCH))));
    Some(r)
}

// ── defaults ────────────────────────────────────────────────────────────────

fn rec(members: Vec<(&str, Option<Jv>)>) -> Rec {
    let mut r = Rec::new();
    for (k, v) in members {
        r.set(k, v);
    }
    r
}

fn ids(list: &[&str]) -> Jv {
    Jv::Arr(list.iter().map(|s| Jv::s(s)).collect())
}

/// The default world settings: display form `cards` is the most natural way
/// in, it shows the preview pictures best.
pub fn default_settings() -> Rec {
    rec(vec![("displayMode", Some(Jv::s("cards"))), ("startEntityId", None), ("updatedAt", Some(Jv::s(EPOCH)))])
}

fn builtin_list(id: &str, icon: &str, tone: &str, builtin: &str) -> Rec {
    rec(vec![
        ("id", Some(Jv::s(id))),
        ("kind", Some(Jv::s("list"))),
        // The shown name comes from i18n (`world.forLater.title` / `world.myHouses.title`).
        ("name", Some(Jv::s(""))),
        ("icon", Some(Jv::s(icon))),
        ("tone", Some(Jv::s(tone))),
        ("builtin", Some(Jv::s(builtin))),
        ("sort", Some(Jv::s("newest"))),
        ("contentTypes", Some(Jv::Arr(Vec::new()))),
        ("hideSeen", Some(Jv::Bool(false))),
        ("itemIds", Some(Jv::Arr(Vec::new()))),
        ("createdAt", Some(Jv::s(EPOCH))),
        ("updatedAt", Some(Jv::s(EPOCH))),
    ])
}

/// The built-in For-later list, made once at the first read.
pub fn for_later_list() -> Rec {
    builtin_list(FOR_LATER_ID, "Bookmark", "green", "forLater")
}

/// The built-in My-Houses list: posts, news and activity of the houses the
/// person joined. Cannot be deleted or renamed, has no editor; its
/// `itemIds` stay empty — the content comes from the houses when opened.
pub fn my_houses_list() -> Rec {
    builtin_list(MY_HOUSES_ID, "Home", "cyan", "myHouses")
}

/// Three example filters at the first opening; the person may delete or
/// change them.
pub fn example_filters() -> Vec<Rec> {
    let ex = |id: &str, name: &str, icon: &str, tone: &str, broadcasters: &[&str], categories: &[&str], shows: &[&str]| {
        rec(vec![
            ("id", Some(Jv::s(id))),
            ("kind", Some(Jv::s("filter"))),
            ("name", Some(Jv::s(name))),
            ("icon", Some(Jv::s(icon))),
            ("tone", Some(Jv::s(tone))),
            ("source", Some(Jv::s("ard-zdf"))),
            ("broadcasters", Some(ids(broadcasters))),
            ("categories", Some(ids(categories))),
            ("shows", Some(ids(shows))),
            ("hideKeywords", Some(Jv::Arr(Vec::new()))),
            ("hideSeen", Some(Jv::Bool(true))),
            ("sort", Some(Jv::s("newest"))),
            ("contentTypes", Some(Jv::Arr(Vec::new()))),
            ("createdAt", Some(Jv::s(EPOCH))),
            ("updatedAt", Some(Jv::s(EPOCH))),
        ])
    };
    vec![
        ex("world-filter-example-tagesschau", "ARD Tagesschau", "Newspaper", "blue", &["das-erste"], &["news"], &["tagesschau"]),
        ex("world-filter-example-zdf-heute", "ZDF heute", "Newspaper", "amber", &["zdf"], &["news"], &["heute"]),
        ex("world-filter-example-talk", "Politische Talks", "MessageSquare", "violet", &[], &["politics"], &["markus-lanz", "maybrit-illner", "anne-will"]),
    ]
}

// ── the store ───────────────────────────────────────────────────────────────

/// One world action's view of the store: reads, honest writes, deletion
/// notes and the clock.
pub struct Pots<'a> {
    cx: &'a Context,
    palette: &'a Palette,
    notes: Tombstones,
    pub out: Outcome,
}

/// A record kind's door.
#[derive(Clone, Copy)]
enum Kind {
    Filter,
    List,
}

impl Kind {
    fn key(self) -> LocalKey {
        match self {
            Kind::Filter => keys::AREGOLAND_WORLD_FILTERS,
            Kind::List => keys::AREGOLAND_WORLD_LISTS,
        }
    }
    fn normalize(self, raw: Option<&Rec>) -> Option<Rec> {
        match self {
            Kind::Filter => normalize_filter(raw),
            Kind::List => normalize_list(raw),
        }
    }
}

/// A record of a parsed value, without caller keys.
fn rec_from(v: &Jv) -> Option<Rec> {
    rec_of(v, None)
}

fn stamp_after(prev: f64, now: i64) -> Jv {
    let at = if (now as f64) > prev { now as f64 } else { prev + 1.0 };
    Jv::s(&iso(at.trunc() as i64))
}

impl<'a> Pots<'a> {
    pub fn new(cx: &'a Context, palette: &'a Palette) -> Pots<'a> {
        let store: Arc<dyn Store> = cx.store.clone();
        Pots { cx, palette, notes: Tombstones::new(store), out: Outcome::new() }
    }

    fn now(&self) -> i64 {
        self.cx.clock.now()
    }

    fn event(&mut self, e: &'static str) {
        self.out.events.push(e);
    }

    /// `readLocal(key)` as text.
    fn text(&self, key: &LocalKey) -> Option<String> {
        self.cx.store.get(key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
    }

    /// `readLocalList(key)`: the parsed array, or empty.
    fn raw_list(&self, key: &LocalKey) -> Vec<Jv> {
        match self.text(key) {
            Some(t) if !t.is_empty() => match Jv::parse(&t) {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            },
            _ => Vec::new(),
        }
    }

    /// `writeLocal(key, text)`: `false` = it does NOT lie there so (1409g).
    fn write(&self, key: &LocalKey, text: &str) -> bool {
        self.cx.store.put(key, text.as_bytes()).is_ok()
    }

    // ── the deletion notes (the sync engine's book; failures as the web: ignored) ──

    fn mark(&self, pot: &str, id: &[u16], at: f64) {
        let _ = self.notes.mark(pot, &lossy(id), at, self.now());
    }
    fn clear(&self, pot: &str, id: &[u16]) {
        let _ = self.notes.clear(pot, &lossy(id));
    }
    fn revival(&self, pot: &str, id: &[u16], at: f64) -> bool {
        self.notes.is_resurrection(pot, &lossy(id), at)
    }
    pub fn noted_at(&self, pot: &str, id: &[u16]) -> f64 {
        self.notes.tombstoned_at(pot, &lossy(id))
    }

    // ── the legacy tone (0.1.42) ────────────────────────────────────────────

    /// The old gradient strings this action will need a tone for and the
    /// adapter did not hand in: the stored filters and lists, plus `extra`.
    pub fn missing_tones(&self, extra: &[Option<Rec>]) -> Vec<String> {
        let mut need: Vec<String> = Vec::new();
        let mut look = |r: &Rec| {
            if self.palette.is_tone(get(r, "tone")) {
                return;
            }
            if let Some(g) = get(r, "gradient").and_then(Jv::as_str) {
                let g = lossy(g);
                if self.palette.tone_of(Some(&Jv::s(&g))).is_none() && !need.contains(&g) {
                    need.push(g);
                }
            }
        };
        for kind in [Kind::Filter, Kind::List] {
            for v in self.raw_list(&kind.key()) {
                if let Some(r) = kind.normalize(rec_from(&v).as_ref()) {
                    look(&r);
                }
            }
        }
        for r in extra.iter().flatten() {
            look(r);
        }
        need
    }

    /// `withTone`: an old record without a palette tone gets the tone of its
    /// gradient pair and loses the dead field; `None` = it had one already.
    fn with_tone(&self, entry: &Rec) -> Option<Rec> {
        if self.palette.is_tone(get(entry, "tone")) {
            return None;
        }
        let mut rest = entry.clone();
        let gradient = rest.remove("gradient").flatten();
        let tone = self.palette.tone_of(gradient.as_ref()).unwrap_or_else(|| self.palette.fallback.clone());
        rest.set("tone", Some(Jv::s(&tone)));
        Some(rest)
    }

    fn toned(&self, r: Rec) -> Rec {
        self.with_tone(&r).unwrap_or(r)
    }

    /// `readToned`: reads a pot and fills in missing tones. When something was
    /// filled in, the pot is written back once — WITHOUT a change event and
    /// WITHOUT touching `updatedAt`: the migration is a read-side addition,
    /// it must not win precedence in the device sync nor start a reload (that
    /// would run in a circle through the event listeners).
    fn read_toned(&self, kind: Kind) -> Vec<Rec> {
        let all: Vec<Rec> = self.raw_list(&kind.key()).iter().filter_map(|v| kind.normalize(rec_from(v).as_ref())).collect();
        let mut changed = false;
        let migrated: Vec<Rec> = all
            .into_iter()
            .map(|r| match self.with_tone(&r) {
                Some(t) => {
                    changed = true;
                    t
                }
                None => r,
            })
            .collect();
        if changed {
            self.write(&kind.key(), &list_text(&migrated));
        }
        migrated
    }

    // ── filters ─────────────────────────────────────────────────────────────

    pub fn list_filters(&self) -> Vec<Rec> {
        self.read_toned(Kind::Filter)
    }

    /// `internalSaveFilter`: `true` when the local pot changed by this call.
    pub fn save_filter_in(&mut self, incoming: Option<&Rec>) -> bool {
        let Some(normalized) = normalize_filter(incoming) else { return false };
        let filter = self.toned(normalized);
        let id = get(&filter, "id").and_then(Jv::as_str).expect("normalized").to_vec();
        if self.revival(POT_FILTER, &id, ts(get(&filter, "updatedAt"))) {
            return false;
        }
        let mut all = self.list_filters();
        match all.iter().position(|f| strict_eq(get(f, "id"), &Jv::Str(id.clone()))) {
            Some(i) => {
                if ts(get(&all[i], "updatedAt")) >= ts(get(&filter, "updatedAt")) {
                    return false;
                }
                all[i] = filter;
            }
            None => all.push(filter),
        }
        // Store first, then clear the note and report „taken" (1409g):
        // otherwise this device books a state it does not have.
        if !self.write(&Kind::Filter.key(), &list_text(&all)) {
            return false;
        }
        self.clear(POT_FILTER, &id);
        self.event(EV_FILTERS);
        true
    }

    /// `internalRemoveFilter` (and `removeFilter`). The note stands first: if
    /// the record stays because the store refused, the next pass takes it.
    pub fn remove_filter_in(&mut self, id: &[u16], deleted_at: f64) -> Result<bool, CoreError> {
        self.remove_raw(POT_FILTER, &keys::AREGOLAND_WORLD_FILTERS, "id", id, deleted_at, EV_FILTERS)
    }

    /// The removal of filters and seen marks: on the RAW pot, as the web did
    /// (`safeRead`, no shape check) — a `null` member throws there.
    fn remove_raw(&mut self, pot: &str, key: &LocalKey, member: &str, id: &[u16], deleted_at: f64, ev: &'static str) -> Result<bool, CoreError> {
        self.mark(pot, id, deleted_at);
        let all = self.raw_list(key);
        let want = Jv::Str(id.to_vec());
        let mut kept = Vec::with_capacity(all.len());
        for v in &all {
            let m = v.prop(member).map_err(|_| CoreError::Refused(RECORD_NULL))?;
            if !strict_eq(m, &want) {
                kept.push(v.clone());
            }
        }
        if kept.len() == all.len() {
            return Ok(false);
        }
        if !self.write(key, &Jv::Arr(kept).text()) {
            return Ok(false);
        }
        self.event(ev);
        Ok(true)
    }

    // ── lists ───────────────────────────────────────────────────────────────

    /// `listLists`: both built-in lists are made when missing (lazily). Even
    /// when that write fails, THIS read has the full list: the built-in lists
    /// come again at the next read (1409g).
    pub fn list_lists(&self) -> Vec<Rec> {
        let all = self.read_toned(Kind::List);
        let has = |b: &str| all.iter().any(|l| strict_eq(get(l, "builtin"), &Jv::s(b)));
        let (for_later, my_houses) = (has("forLater"), has("myHouses"));
        if for_later && my_houses {
            return all;
        }
        let mut next = Vec::new();
        if !for_later {
            next.push(for_later_list());
        }
        if !my_houses {
            next.push(my_houses_list());
        }
        next.extend(all);
        self.write(&Kind::List.key(), &list_text(&next));
        next
    }

    pub fn for_later(&self) -> Rec {
        self.list_lists().into_iter().find(|l| strict_eq(get(l, "builtin"), &Jv::s("forLater"))).unwrap_or_else(for_later_list)
    }

    pub fn save_list_in(&mut self, incoming: Option<&Rec>) -> bool {
        let Some(normalized) = normalize_list(incoming) else { return false };
        let mut list = self.toned(normalized);
        let id = get(&list, "id").and_then(Jv::as_str).expect("normalized").to_vec();
        if self.revival(POT_LIST, &id, ts(get(&list, "updatedAt"))) {
            return false;
        }
        let mut all = self.list_lists();
        let idx = all.iter().position(|l| strict_eq(get(l, "id"), &Jv::Str(id.clone())));
        // A built-in list cannot be renamed — its name wins at every save.
        if let Some(i) = idx {
            if get(&all[i], "builtin").is_some_and(Jv::truthy) {
                list.set("builtin", all[i].get("builtin").cloned().flatten());
                list.set("name", all[i].get("name").cloned().flatten());
            }
        }
        match idx {
            Some(i) => {
                // The entries merge (merge_items), the rest of the list
                // (name, icon, sort …) goes by last write wins.
                let local = &all[i];
                let items = merge_items(local, &list, self.now() as f64);
                let newer = ts(get(&list, "updatedAt")) > ts(get(local, "updatedAt"));
                if !newer && same_items(local, &items) {
                    return false;
                }
                let mut next = if newer { list } else { local.clone() };
                items.put(&mut next);
                all[i] = next;
            }
            None => {
                let items = merge_items(&list, &list, self.now() as f64);
                items.put(&mut list);
                all.push(list);
            }
        }
        if !self.write(&Kind::List.key(), &list_text(&all)) {
            return false;
        }
        self.clear(POT_LIST, &id);
        self.event(EV_LISTS);
        true
    }

    pub fn remove_list_in(&mut self, id: &[u16], deleted_at: f64) -> bool {
        let all = self.list_lists();
        let want = Jv::Str(id.to_vec());
        let target = all.iter().position(|l| strict_eq(get(l, "id"), &want));
        // A built-in list cannot be deleted — and gets no deletion note either.
        if target.is_some_and(|i| get(&all[i], "builtin").is_some_and(Jv::truthy)) {
            return false;
        }
        self.mark(POT_LIST, id, deleted_at);
        if target.is_none() {
            return false;
        }
        let kept: Vec<Rec> = all.iter().filter(|l| !strict_eq(get(l, "id"), &want)).cloned().collect();
        if kept.len() == all.len() {
            return false;
        }
        if !self.write(&Kind::List.key(), &list_text(&kept)) {
            return false;
        }
        self.event(EV_LISTS);
        true
    }

    /// `addItemToList` (idempotent — no doubles): new `updatedAt` and entry
    /// stamp. Answers the new state to hand on to the other devices — `None`
    /// when the list does not exist or the store refused it (1409g), then
    /// nothing is sent; the list as it is when the entry is in it already.
    pub fn add_item(&mut self, list_id: &[u16], item_id: &[u16]) -> Option<Rec> {
        self.change_item(list_id, item_id, true)
    }

    /// The counterpart of [`Pots::add_item`].
    pub fn remove_item(&mut self, list_id: &[u16], item_id: &[u16]) -> Option<Rec> {
        self.change_item(list_id, item_id, false)
    }

    fn change_item(&mut self, list_id: &[u16], item_id: &[u16], add: bool) -> Option<Rec> {
        let mut all = self.list_lists();
        let idx = all.iter().position(|l| strict_eq(get(l, "id"), &Jv::Str(list_id.to_vec())))?;
        let target = all[idx].clone();
        let item = Jv::Str(item_id.to_vec());
        let present = matches!(get(&target, "itemIds"), Some(Jv::Arr(a)) if rec::includes(a, Some(&item)));
        if present == add {
            return Some(target);
        }
        let key = lossy(item_id);
        let (grow, shrink) = if add { ("itemAddedAt", "itemRemovedAt") } else { ("itemRemovedAt", "itemAddedAt") };
        let stamp_of = |m: &str| match get(&target, m) {
            Some(Jv::Obj(o)) => ts(o.get(&key)),
            _ => 0.0,
        };
        let now = stamp_after(ts(get(&target, "updatedAt")).max(stamp_of(shrink)), self.now());
        // `{ [itemId]: _gone, ...rest } = target.<shrink> ?? {}`
        let mut rest = match get(&target, shrink) {
            Some(Jv::Obj(o)) => o.clone(),
            _ => JsObject::new(),
        };
        rest.remove(&key);
        // `{ ...target.<grow>, [itemId]: now }` — a computed key is a plain member.
        let mut grown = match get(&target, grow) {
            Some(Jv::Obj(o)) => o.clone(),
            Some(other) => other.spread(),
            None => JsObject::new(),
        };
        grown.set(&key, now.clone());
        let old: Vec<Jv> = match get(&target, "itemIds") {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let item_ids = if add {
            std::iter::once(item.clone()).chain(old).collect()
        } else {
            old.into_iter().filter(|v| !v.strict_eq(&item)).collect()
        };
        // `{...target, itemIds, itemAddedAt, itemRemovedAt, updatedAt}`: the
        // literal names the added stamps before the removed ones.
        let (added, removed) = if add { (grown, rest) } else { (rest, grown) };
        let mut next = target;
        next.set("itemIds", Some(Jv::Arr(item_ids)));
        next.set("itemAddedAt", Some(Jv::Obj(added)));
        next.set("itemRemovedAt", Some(Jv::Obj(removed)));
        next.set("updatedAt", Some(now));
        all[idx] = next.clone();
        if !self.write(&Kind::List.key(), &list_text(&all)) {
            return None;
        }
        self.event(EV_LISTS);
        Some(next)
    }

    // ── seen ────────────────────────────────────────────────────────────────

    fn seen_expired(&self, r: &Rec) -> bool {
        ts(get(r, "updatedAt")) < self.now() as f64 - SEEN_RETENTION_MS
    }

    pub fn list_seen(&self) -> Vec<Rec> {
        self.raw_list(&keys::AREGOLAND_WORLD_SEEN)
            .iter()
            .filter_map(|v| normalize_seen(rec_from(v).as_ref()))
            .filter(|r| !self.seen_expired(r))
            .collect()
    }

    pub fn save_seen_in(&mut self, incoming: Option<&Rec>) -> bool {
        let Some(record) = normalize_seen(incoming) else { return false };
        if self.seen_expired(&record) {
            return false;
        }
        let id = get(&record, "itemId").and_then(Jv::as_str).expect("normalized").to_vec();
        if self.revival(POT_SEEN, &id, ts(get(&record, "updatedAt"))) {
            return false;
        }
        // Read through list_seen, so expired marks fall away at this write.
        let mut all = self.list_seen();
        match all.iter().position(|r| strict_eq(get(r, "itemId"), &Jv::Str(id.clone()))) {
            Some(i) => {
                if ts(get(&all[i], "updatedAt")) >= ts(get(&record, "updatedAt")) {
                    return false;
                }
                all[i] = record;
            }
            None => all.push(record),
        }
        if !self.write(&keys::AREGOLAND_WORLD_SEEN, &list_text(&all)) {
            return false;
        }
        self.clear(POT_SEEN, &id);
        self.event(EV_SEEN);
        true
    }

    pub fn remove_seen_in(&mut self, id: &[u16], deleted_at: f64) -> Result<bool, CoreError> {
        self.remove_raw(POT_SEEN, &keys::AREGOLAND_WORLD_SEEN, "itemId", id, deleted_at, EV_SEEN)
    }

    /// `markSeen`: answers the stored mark — THE SAME that goes to the other
    /// devices, not a second one with its own time. Its stamp lies above a
    /// fresh deletion note („unseen" in the same millisecond), or the
    /// revival check would refuse the own mark.
    pub fn mark_seen(&mut self, item_id: &[u16]) -> Option<Rec> {
        let now = stamp_after(self.noted_at(POT_SEEN, item_id), self.now());
        let record = rec(vec![("itemId", Some(Jv::Str(item_id.to_vec()))), ("seenAt", Some(now.clone())), ("updatedAt", Some(now))]);
        self.save_seen_in(Some(&record)).then_some(record)
    }

    // ── settings ────────────────────────────────────────────────────────────

    pub fn load_settings(&self) -> Rec {
        match self.text(&keys::AREGOLAND_WORLD_SETTINGS) {
            Some(t) if !t.is_empty() => match Jv::parse(&t) {
                Some(v) => normalize_settings(rec_from(&v).as_ref()).unwrap_or_else(default_settings),
                None => default_settings(),
            },
            _ => default_settings(),
        }
    }

    pub fn save_settings_in(&mut self, incoming: Option<&Rec>) -> bool {
        let Some(settings) = normalize_settings(incoming) else { return false };
        let current = self.load_settings();
        if ts(get(&current, "updatedAt")) >= ts(get(&settings, "updatedAt")) {
            return false;
        }
        if !self.write(&keys::AREGOLAND_WORLD_SETTINGS, &rec_text(&settings)) {
            return false; // not stored ⇒ not taken
        }
        self.event(EV_SETTINGS);
        true
    }

    // ── the UI's wrappers (with a stamp of their own) ───────────────────────
    //
    // They answer the stored state to hand on to the other devices — `None`
    // when the store did not take it (1409g), then nothing is sent. The stamp
    // lies strictly above the previous one, or a second save in the same
    // millisecond would fall away silently by `>=`.

    pub fn save_filter(&mut self, filter: &Rec) -> Option<Rec> {
        let prev = self.list_filters().into_iter().find(|f| eq_member(get(f, "id"), get(filter, "id")));
        let mut stamped = filter.clone();
        stamped.set("updatedAt", Some(stamp_after(ts(prev.as_ref().and_then(|p| get(p, "updatedAt"))), self.now())));
        self.save_filter_in(Some(&stamped)).then_some(stamped)
    }

    /// Stores what the list editor sets (name, icon, sort …). The entries are
    /// not the editor's: for an existing list the stored ones stay — a draft
    /// from before opening would otherwise take back what was added or
    /// removed meanwhile.
    pub fn save_list(&mut self, list: &Rec) -> Result<Option<Rec>, CoreError> {
        let prev = self.list_lists().into_iter().find(|l| eq_member(get(l, "id"), get(list, "id")));
        let updated = stamp_after(ts(prev.as_ref().and_then(|p| get(p, "updatedAt"))), self.now());
        let mut stamped = list.clone();
        match &prev {
            Some(p) => {
                stamped.set("itemIds", p.get("itemIds").cloned().flatten());
                stamped.set("itemAddedAt", p.get("itemAddedAt").cloned().flatten());
                stamped.set("itemRemovedAt", p.get("itemRemovedAt").cloned().flatten());
            }
            None => {
                // `Object.fromEntries(list.itemIds.map((id) => [id, updatedAt]))`
                let Some(Jv::Arr(item_ids)) = get(list, "itemIds") else { return Err(CoreError::Refused(RECORD_SHAPE)) };
                let mut added = JsObject::new();
                for id in item_ids {
                    added.set(&lossy(&rec::js_string(Some(id))), updated.clone());
                }
                stamped.set("itemAddedAt", Some(Jv::Obj(added)));
            }
        }
        stamped.set("updatedAt", Some(updated));
        if !self.save_list_in(Some(&stamped)) {
            return Ok(None);
        }
        Ok(self.list_lists().into_iter().find(|l| eq_member(get(l, "id"), get(list, "id"))))
    }

    /// `saveSettings(patch)`: `startEntityId` present with `undefined` is the
    /// reset to the default („Aus — zeige erst die Auswahl") and is kept —
    /// apart from a patch that does not name it.
    pub fn save_settings(&mut self, patch: &Rec) -> Option<Rec> {
        let current = self.load_settings();
        let updated = stamp_after(ts(get(&current, "updatedAt")), self.now());
        let display = match get(patch, "displayMode") {
            None | Some(Jv::Null) => current.get("displayMode").cloned().flatten(),
            Some(v) => Some(v.clone()),
        };
        let start = if patch.contains("startEntityId") { patch.get("startEntityId").cloned().flatten() } else { current.get("startEntityId").cloned().flatten() };
        let next = rec(vec![("displayMode", display), ("startEntityId", start), ("updatedAt", Some(updated))]);
        self.save_settings_in(Some(&next)).then_some(next)
    }

    // ── first run ───────────────────────────────────────────────────────────

    /// `ensureWorldSeeded`: at the first opening the three example filters
    /// and the built-in lists. Idempotent through the marker; a complete
    /// reset of the app runs it again.
    pub fn seed(&mut self) {
        if self.text(&keys::AREGOLAND_WORLD_SEEDED_V1).is_some_and(|t| !t.is_empty()) {
            return;
        }
        if self.list_filters().is_empty() {
            if !self.write(&Kind::Filter.key(), &list_text(&example_filters())) {
                return; // nothing made ⇒ no marker
            }
            self.event(EV_FILTERS);
        }
        // The For-later list comes lazily through list_lists.
        self.list_lists();
        // The marker LAST: if it does not go in, the seeding runs again at the
        // next start — idempotent and harmless. The other way round the
        // marker would stand without the example filters, which would never
        // come (1409g).
        self.write(&keys::AREGOLAND_WORLD_SEEDED_V1, "1");
    }
}

/// A broken record where the web threw a `TypeError` (`null.id`, a list
/// without `itemIds`); the adapter throws that.
pub const RECORD_NULL: &str = "world-record-null";
pub const RECORD_SHAPE: &str = "world-record-shape";

/// `a === b` for two members that may be `undefined`.
fn eq_member(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    }
}

// ── merging the entries of a list ───────────────────────────────────────────

/// The merged entries of a list: `itemIds`, `itemAddedAt`, `itemRemovedAt`.
struct Items {
    ids: Vec<Jv>,
    added: JsObject<Jv>,
    removed: JsObject<Jv>,
}

impl Items {
    /// `{...list, ...items}`: the three members take their places' values.
    fn put(self, r: &mut Rec) {
        r.set("itemIds", Some(Jv::Arr(self.ids)));
        r.set("itemAddedAt", Some(Jv::Obj(self.added)));
        r.set("itemRemovedAt", Some(Jv::Obj(self.removed)));
    }
}

/// An insertion-ordered map (JavaScript's `Map`).
struct OrderedMap<K, V> {
    entries: Vec<(K, V)>,
}

impl<K: PartialEq, V: Copy> OrderedMap<K, V> {
    fn new() -> Self {
        OrderedMap { entries: Vec::new() }
    }
    fn get(&self, k: &K) -> Option<V> {
        self.entries.iter().find(|(x, _)| x == k).map(|(_, v)| *v)
    }
    fn set(&mut self, k: K, v: V) {
        match self.entries.iter_mut().find(|(x, _)| *x == k) {
            Some(slot) => slot.1 = v,
            None => self.entries.push((k, v)),
        }
    }
}

/// `mergeListItems`: the entries of two states of the same list.
///
/// A list is ONE record; as a whole under last write wins, a device that
/// added something offline would lose its entry silently to the newer state
/// of the other. So per entry the later of „added" (`itemAddedAt`) and
/// „removed" (`itemRemovedAt`) counts; a tie counts as removed (like the
/// deletion notes). A state without stamps (older app version) counts its
/// `updatedAt` as the time of its entries.
fn merge_items(a: &Rec, b: &Rec, now: f64) -> Items {
    let mut added: OrderedMap<U16, f64> = OrderedMap::new();
    let mut removed: OrderedMap<U16, f64> = OrderedMap::new();
    let mut order: Vec<U16> = Vec::new();
    for side in [a, b] {
        let fallback = ts(get(side, "updatedAt"));
        let stamps = match get(side, "itemAddedAt") {
            Some(Jv::Obj(o)) => Some(o),
            _ => None,
        };
        if let Some(Jv::Arr(item_ids)) = get(side, "itemIds") {
            for id in item_ids {
                let Jv::Str(id) = id else { continue };
                let stamp = stamps.map(|o| ts(o.get(&lossy(id)))).unwrap_or(0.0);
                let at = if stamp != 0.0 { stamp } else { fallback };
                if added.get(id).is_none() {
                    order.push(id.clone());
                }
                let prev = added.get(id).unwrap_or(0.0);
                added.set(id.clone(), prev.max(at));
            }
        }
        if let Some(Jv::Obj(o)) = get(side, "itemRemovedAt") {
            for (id, at) in o.iter() {
                let id = u16s(id);
                let prev = removed.get(&id).unwrap_or(0.0);
                removed.set(id, prev.max(ts(Some(at))));
            }
        }
    }
    let cutoff = now - ITEM_REMOVAL_RETENTION_MS;
    let mut item_added = JsObject::new();
    let mut item_removed = JsObject::new();
    let mut present: Vec<U16> = Vec::new();
    for id in &order {
        let at = added.get(id).unwrap_or(0.0);
        if at > removed.get(id).unwrap_or(0.0) {
            present.push(id.clone());
            assign(&mut item_added, &lossy(id), Jv::s(&iso(at as i64)));
        }
    }
    for (id, at) in &removed.entries {
        if *at >= cutoff && !has_in(&item_added, &lossy(id)) {
            assign(&mut item_removed, &lossy(id), Jv::s(&iso(*at as i64)));
        }
    }
    // Newest first — as add_item puts it in front. Same time: as found.
    let rank = |id: &U16| order.iter().position(|x| x == id).unwrap_or(0);
    present.sort_by(|x, y| {
        let (ax, ay) = (added.get(x).unwrap_or(0.0), added.get(y).unwrap_or(0.0));
        ay.partial_cmp(&ax).unwrap_or(std::cmp::Ordering::Equal).then(rank(x).cmp(&rank(y)))
    });
    Items { ids: present.into_iter().map(Jv::Str).collect(), added: item_added, removed: item_removed }
}

fn same_stamps(a: Option<&Jv>, b: &JsObject<Jv>) -> bool {
    let empty = JsObject::new();
    let a = match a {
        Some(Jv::Obj(o)) => o,
        _ => &empty,
    };
    a.len() == b.len() && a.iter().all(|(k, v)| b.get(k).is_some_and(|w| v.strict_eq(w)))
}

fn same_items(a: &Rec, b: &Items) -> bool {
    let ids = get(a, "itemIds").map(Jv::text).unwrap_or_default();
    ids == Jv::Arr(b.ids.clone()).text() && same_stamps(get(a, "itemAddedAt"), &b.added) && same_stamps(get(a, "itemRemovedAt"), &b.removed)
}

/// The records of a list as one value (a stamp map's or a list's).
pub fn rec_value(r: &Rec) -> Jv {
    rec_jv(r)
}
