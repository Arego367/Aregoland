//! Card 8, Discover (`Doku/8 Discover Module.md`), in the core (N2, 3642u),
//! moved from `src/app/lib/discover-categories.ts` and the gate line of
//! `DiscoverScreen.tsx`. The web's file is an adapter over this since; its
//! comments keep the reasons, this file keeps the rules.
//!
//! The card is almost all interface: six fixed categories, shown as a plain
//! list, and ONE stored choice per device — which categories show and in which
//! order (8.8/8.11, 385j). Nothing of it leaves the device; the card sends
//! nothing. That choice and its rules are all there is to move:
//!
//! * the categories and their default order ([`DEFAULT_ORDER`]);
//! * cleaning a stored list ([`parse`]): unknown and repeated ids drop out,
//!   categories that came after the save are appended at the end, visible;
//! * the stored key `aregoland.discover.categories.v1.<deviceId>` — load,
//!   save, reset; without an identity the default stands and nothing is
//!   written;
//! * „is this the default?" (the reset button shows only when it is not);
//! * the screen's gate: below `tile:discover` (FSK 18) the screen renders
//!   nothing (catalogue rule 1: no lock, no „ab 18", no trace).
//!
//! Inputs from other cards, handed in by the adapter: the device id (card 2,
//! the identity) and whether card 0's age gate blocks the screen
//! (`{"fsk":{"q":"screenBlocked","screen":"discover"}}`). The age rule itself
//! is card 0's; this card only takes its answer.
//!
//! What stays on the web: the look of a category (name key, icon, palette
//! tone — presentation), the event `aregoland-discover-categories-changed`
//! (fired when an action answers `true`), the React state and hooks, the
//! tile-reachable hook and its leave effect (card 0's).
//!
//! Across the border: `{"categories": {"op": "save", …}}`,
//! `{"categories": {"q": "load", …}}`. The part's questions and actions are
//! read by hand ([`Members`]): a derived internally tagged enum costs far
//! more WebAssembly than these few variants are worth.
//!
//! Lists a caller built cross as JSON text (`prefs`): the web's strings are
//! UTF-16 and a value may hold half a surrogate pair, which serde_json does
//! not take; [`Jv`] reads and writes it as JavaScript does, so the stored
//! bytes are the web's.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::jsv::jv::Jv;
use crate::doors::{families, LocalKey};
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

/// The categories in their default order (385: Politik new, last).
pub const DEFAULT_ORDER: [&str; 6] = ["dating", "friends", "travel", "events", "networking", "politik"];

/// The rule a list entry of `null` refuses with — JavaScript threw a
/// TypeError there (destructuring `null`, reading `null.visible`); the adapter
/// throws that.
pub const ENTRY_NULL: &str = "discover-entry-null";

/// The rule a `prefs` that is no list refuses with (`prefs.map` is not a
/// function: a TypeError on the web).
pub const PREFS_NOT_A_LIST: &str = "discover-prefs-not-a-list";

/// Card 8's module. It holds nothing while the app runs: everything is the
/// stored choice.
#[derive(Debug, Default)]
pub struct Discover;

/// What the card's screens show without asking: the categories in their
/// default order.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverRead {
    pub default_order: [&'static str; 6],
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum DiscoverAction {
    Categories(CategoriesAction),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum DiscoverQuery {
    Categories(CategoriesQuery),
}

/// `{"op": …}` of the categories part.
#[derive(Debug, Clone)]
pub enum CategoriesAction {
    /// `saveDiscoverCategoryPrefs(prefs)` — `prefs` as JSON text. Answers
    /// whether this device has an identity (and so a key): then the web fires
    /// the change event, also when the store refused the write.
    Save { device_id: Option<String>, prefs: String },
    /// `resetDiscoverCategoryPrefs()` — drops the key; answers as `Save`.
    Reset { device_id: Option<String> },
}

/// `{"q": …}` of the categories part.
#[derive(Debug, Clone)]
pub enum CategoriesQuery {
    /// `parseDiscoverCategoryPrefs(raw)`.
    Parse { raw: Option<String> },
    /// `loadDiscoverCategoryPrefs()` on the device `deviceId`.
    Load { device_id: Option<String> },
    /// `isDefaultDiscoverCategoryPrefs(prefs)` — `prefs` as JSON text.
    IsDefault { prefs: String },
    /// The screen: `null` when card 0's gate blocks it (render nothing), else
    /// the rows that show, in order — `prefs` as JSON text.
    Shown { prefs: String, screen_blocked: bool },
}

/// One object's members, read once each; [`Members::done`] refuses the rest —
/// the shape serde's `tag`/`deny_unknown_fields` would take (an `Option`
/// member absent or `null` is `None`).
struct Members {
    what: &'static str,
    m: serde_json::Map<String, Value>,
}

impl Members {
    fn tagged(v: Value, tag: &str, what: &'static str) -> Result<(String, Members), String> {
        let Value::Object(mut m) = v else { return Err(format!("{what}: expected an object")) };
        match m.remove(tag) {
            Some(Value::String(t)) => Ok((t, Members { what, m })),
            Some(_) => Err(format!("{what}: `{tag}` is no string")),
            None => Err(format!("{what}: missing field `{tag}`")),
        }
    }

    fn string(&mut self, k: &str) -> Result<String, String> {
        match self.m.remove(k) {
            Some(Value::String(s)) => Ok(s),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    fn opt_string(&mut self, k: &str) -> Result<Option<String>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
        }
    }

    fn boolean(&mut self, k: &str) -> Result<bool, String> {
        match self.m.remove(k) {
            Some(Value::Bool(b)) => Ok(b),
            Some(_) => Err(format!("{}: `{k}` is no boolean", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    fn done(self) -> Result<(), String> {
        match self.m.keys().next() {
            None => Ok(()),
            Some(k) => Err(format!("{}: unknown field `{k}`", self.what)),
        }
    }
}

impl CategoriesAction {
    fn read(v: Value) -> Result<CategoriesAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "discover categories action")?;
        let a = match op.as_str() {
            "save" => CategoriesAction::Save { device_id: m.opt_string("deviceId")?, prefs: m.string("prefs")? },
            "reset" => CategoriesAction::Reset { device_id: m.opt_string("deviceId")? },
            other => return Err(format!("discover categories action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl CategoriesQuery {
    fn read(v: Value) -> Result<CategoriesQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "discover categories query")?;
        let a = match q.as_str() {
            "parse" => CategoriesQuery::Parse { raw: m.opt_string("raw")? },
            "load" => CategoriesQuery::Load { device_id: m.opt_string("deviceId")? },
            "isDefault" => CategoriesQuery::IsDefault { prefs: m.string("prefs")? },
            "shown" => CategoriesQuery::Shown { prefs: m.string("prefs")?, screen_blocked: m.boolean("screenBlocked")? },
            other => return Err(format!("discover categories query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl<'de> Deserialize<'de> for CategoriesAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        CategoriesAction::read(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for CategoriesQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        CategoriesQuery::read(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}

// ── the rules ───────────────────────────────────────────────────────────────

/// One category choice: `{id, visible}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Pref {
    pub id: &'static str,
    pub visible: bool,
}

/// Every category, visible, in the default order.
pub fn default_prefs() -> Vec<Pref> {
    DEFAULT_ORDER.iter().map(|&id| Pref { id, visible: true }).collect()
}

/// `parseDiscoverCategoryPrefs`: the stored list, cleaned. Nothing stored, an
/// empty text, broken JSON or a non-list is the default. Of the entries only
/// objects count (an array has no `id`); an id that is no category or came
/// before drops out — the first entry of an id wins; `visible` is everything
/// but `false`. Categories missing from the save (added after it) are
/// appended at the end, visible.
pub fn parse(raw: Option<&str>) -> Vec<Pref> {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return default_prefs() };
    let Some(Jv::Arr(entries)) = Jv::parse(raw) else { return default_prefs() };
    let mut out: Vec<Pref> = Vec::new();
    for entry in &entries {
        let Jv::Obj(o) = entry else { continue };
        let Some(id) = o.get("id").and_then(|v| DEFAULT_ORDER.iter().copied().find(|c| v.is_str(c))) else { continue };
        if out.iter().any(|p| p.id == id) {
            continue;
        }
        out.push(Pref { id, visible: !matches!(o.get("visible"), Some(Jv::Bool(false))) });
    }
    for id in DEFAULT_ORDER {
        if !out.iter().any(|p| p.id == id) {
            out.push(Pref { id, visible: true });
        }
    }
    out
}

/// The device's key; none without an identity (an empty id is none, as
/// `!deviceId` is in JavaScript).
fn key(device_id: Option<&str>) -> Option<LocalKey> {
    device_id.filter(|d| !d.is_empty()).map(|d| families::AREGOLAND_DISCOVER_CATEGORIES_V1_.key(d))
}

/// `loadDiscoverCategoryPrefs`: read through the store's `get` — a refused
/// write waits on the web's shelf, and the device's own choice (no
/// permission) should show what the person just set.
pub fn load(cx: &Context, device_id: Option<&str>) -> Vec<Pref> {
    let Some(k) = key(device_id) else { return default_prefs() };
    let text = cx.store.get(&k).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned());
    parse(text.as_deref())
}

/// The caller's list as JavaScript holds it.
fn list(prefs: &str) -> Result<Vec<Jv>, CoreError> {
    match Jv::parse(prefs) {
        Some(Jv::Arr(a)) => Ok(a),
        Some(_) => Err(CoreError::Refused(PREFS_NOT_A_LIST)),
        None => Err(CoreError::Format(format!("discover: no JSON: {prefs}"))),
    }
}

/// `prefs.map(({ id, visible }) => ({ id, visible }))`, stringified: each
/// entry keeps exactly `id` then `visible`, as given (no cleaning on the way
/// in — reading cleans); a member that is not there stays out (`undefined`),
/// a primitive or an array gives `{}`, `null` throws.
fn stored_text(prefs: &str) -> Result<String, CoreError> {
    let mut out = Vec::new();
    for entry in list(prefs)? {
        let mut o = Jv::obj();
        match &entry {
            Jv::Null => return Err(CoreError::Refused(ENTRY_NULL)),
            Jv::Obj(src) => {
                for k in ["id", "visible"] {
                    if let Some(v) = src.get(k) {
                        o.set(k, v.clone());
                    }
                }
            }
            _ => {}
        }
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out).text())
}

/// `isDefaultDiscoverCategoryPrefs`: six entries, each visible (JavaScript's
/// truthiness) and in the default order. Checked entry by entry and stopped
/// at the first that is not — so a `null` behind a differing entry is never
/// read, one before it throws.
pub fn is_default(prefs: &str) -> Result<bool, CoreError> {
    let Ok(entries) = list(prefs) else { return Ok(false) };
    if entries.len() != DEFAULT_ORDER.len() {
        return Ok(false);
    }
    for (p, id) in entries.iter().zip(DEFAULT_ORDER) {
        let visible = p.prop("visible").map_err(|_| CoreError::Refused(ENTRY_NULL))?;
        if !(visible.is_some_and(Jv::truthy) && p.get("id").is_some_and(|v| v.is_str(id))) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The screen (2947d, 2942j): whoever mounts it, an account below
/// `tile:discover` sees nothing — `None`. Else the rows that show, in the
/// device's order (all off is allowed: the empty form).
pub fn shown(prefs: &str, screen_blocked: bool) -> Result<Option<Value>, CoreError> {
    if screen_blocked {
        return Ok(None);
    }
    let mut rows = Vec::new();
    for p in list(prefs)? {
        let visible = p.prop("visible").map_err(|_| CoreError::Refused(ENTRY_NULL))?;
        if visible.is_some_and(Jv::truthy) {
            rows.push(p.to_value());
        }
    }
    Ok(Some(Value::Array(rows)))
}

fn json(v: impl Serialize) -> Result<Value, CoreError> {
    serde_json::to_value(v).map_err(|e| CoreError::Format(e.to_string()))
}

impl ViewModel for Discover {
    const CARD: Card = Card::Discover;
    type Read = DiscoverRead;
    type Action = DiscoverAction;
    type Query = DiscoverQuery;
    type Done = bool;

    fn read(&self, _cx: &Context) -> Result<DiscoverRead, CoreError> {
        Ok(DiscoverRead { default_order: DEFAULT_ORDER })
    }

    fn query(&self, cx: &Context, q: DiscoverQuery) -> Result<Value, CoreError> {
        let DiscoverQuery::Categories(q) = q;
        match q {
            CategoriesQuery::Parse { raw } => json(parse(raw.as_deref())),
            CategoriesQuery::Load { device_id } => json(load(cx, device_id.as_deref())),
            CategoriesQuery::IsDefault { prefs } => json(is_default(&prefs)?),
            CategoriesQuery::Shown { prefs, screen_blocked } => json(shown(&prefs, screen_blocked)?),
        }
    }

    fn act(&mut self, cx: &Context, action: DiscoverAction) -> Result<bool, CoreError> {
        let DiscoverAction::Categories(a) = action;
        let wrote = match a {
            CategoriesAction::Save { device_id, prefs } => match key(device_id.as_deref()) {
                None => false,
                Some(k) => {
                    let text = stored_text(&prefs)?;
                    // The web's `writeLocal` answers a refusal with `false`
                    // and keeps the value on its shelf; the save went on to
                    // announce it all the same — so does this.
                    let _ = cx.store.put(&k, text.as_bytes());
                    true
                }
            },
            CategoriesAction::Reset { device_id } => match key(device_id.as_deref()) {
                None => false,
                Some(k) => {
                    cx.store.remove(&k)?;
                    true
                }
            },
        };
        if wrote {
            cx.changes.changed(Card::Discover);
        }
        Ok(wrote)
    }
}
