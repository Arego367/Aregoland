//! The age level (FSK) of card 0 / card 2 section 2.5.1b, moved into the core
//! from `src/app/auth/fsk.ts`, `lib/fsk-catalog.ts`, `lib/tile-gate.ts`,
//! `lib/fsk-floor-seen.ts` and the level half of `lib/child-lock.ts` (3642bf).
//! The web's files are adapters over this since; their comments keep the
//! reasons, this file keeps the rules.
//!
//! **Hiding is courtesy, not protection** (catalogue rule 2): the server
//! decides for the mirrored features, the receiver where the server brokers
//! nothing; the client-only features are decided by nobody. Nothing here is a
//! lock — it is what a person sees.
//!
//! What stays on the web: the purge registry (callbacks of other modules,
//! run when an action answers `levelChanged`), the `aregoland-fsk-updated`
//! event (on `event`), the React hooks, and the network calls of
//! `fsk-actions.ts`, which act here once the server answered.
//!
//! The stored record keeps its form byte for byte — each writer its own member
//! order (`vectors/fsk.json`).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::doors::keys;
use crate::js::{self, as_js_number, js_str, member, num_of, or_nullish, truthy, JsObject};
use crate::viewmodel::{Context, CoreError};

// ── level sets (1140) ───────────────────────────────────────────────────────

/// The age levels a person chooses or proves, ascending (5022, Vision
/// 1B.2B.3C): 0 (no proof yet) and the five ages the EU wallet confirms. 14
/// and 21 open what 12 and 18 open until a feature is given to them; every
/// gate compares on the order, never on this list.
pub const FSK_LEVELS: [i64; 6] = [0, 12, 14, 16, 18, 21];
/// What a guardian may set for a child (2990): 0 and 6; 12 up the child sets.
/// 6 is no longer in the person's own choice (5022); what becomes of the
/// guardian's 6 waits on the ceo (5022), so it stays here unchanged.
pub const GUARDIAN_FSK_LEVELS: [i64; 2] = [0, 6];
/// Every level an account may carry: the chosen ones and the guardian's 6.
pub const ACCOUNT_FSK_LEVELS: [i64; 7] = [0, 6, 12, 14, 16, 18, 21];
/// The levels a house's set is made of (1140). Unchanged by 5022: a house's
/// set is signed by its founder (`space_fsk`), so its words stay; an account
/// of 14 or 21 is read against it as the level below ([`fsk_level_allowed`]).
pub const SPACE_FSK_LEVELS: [i64; 5] = [0, 6, 12, 16, 18];
/// The person's own choice (5685, ceo 5685b): the five ages only. 0 is the
/// start level and, with 6, the guardian's; `/fsk/self-set` refuses both.
pub const OWN_FSK_LEVELS: [i64; 5] = [12, 14, 16, 18, 21];
/// From this level the account decides for itself (987).
pub const SELF_DETERMINATION_FSK: i64 = 12;

/// The privacy statement's current version (`privacy-consent.ts`, 535h; cf.
/// `officialPrivacyDate`). Raising it re-asks nobody who finished the first
/// run (2941br) — do not raise it before a consent-only gate exists.
pub const PRIVACY_POLICY_VERSION: &str = "2026-10";

/// `hasPrivacyConsent`: the committed record (never the shelf) names this
/// version. Anything else — none, broken, another version — is no consent.
fn consent_given(cx: &Context) -> bool {
    let Some(raw) = text(cx.store.get_committed(&keys::AREGOLAND_PRIVACY_CONSENT).ok().flatten()) else { return false };
    matches!(serde_json::from_str::<Value>(&raw), Ok(Value::Object(o)) if o.get("version").and_then(Value::as_str) == Some(PRIVACY_POLICY_VERSION))
}
/// Ages the EU wallet confirms (3304i); since 5022 each is an FSK level of its own.
pub const PROVEN_AGES: [i64; 5] = [12, 14, 16, 18, 21];

/// A level the person may choose (`FSK_LEVELS`).
fn is_level(n: f64) -> bool {
    FSK_LEVELS.iter().any(|&l| l as f64 == n)
}

/// A level an account may carry (`ACCOUNT_FSK_LEVELS`) — what the server or a
/// guardian may have put there.
fn is_account_level(n: f64) -> bool {
    ACCOUNT_FSK_LEVELS.iter().any(|&l| l as f64 == n)
}

fn is_space_level(n: f64) -> bool {
    SPACE_FSK_LEVELS.iter().any(|&l| l as f64 == n)
}

/// An account level read against a house's set: the highest house level not
/// above it (14 → 12, 21 → 18); a number that is no account level → `None`.
pub fn space_level_for(level: f64) -> Option<i64> {
    if !is_account_level(level) {
        return None;
    }
    SPACE_FSK_LEVELS.iter().copied().filter(|&l| l as f64 <= level).last()
}

/// `normalizeFskLevels`: a number → that level and all above (when it is a
/// level); a list → the known levels JavaScript's `Number()` finds in it,
/// ascending, once; anything else, or nothing known → `None`. The server's
/// rule too (`signaling-server/server.js`), and the core's signer over it
/// (`transport::api`, 3642at).
pub fn normalize_fsk_levels(v: &Value) -> Option<Vec<i64>> {
    let set: Vec<i64> = match v {
        Value::Number(n) => {
            let n = n.as_f64()?;
            if !is_space_level(n) {
                return None;
            }
            fsk_levels_from_floor(n as i64)
        }
        Value::Array(items) => SPACE_FSK_LEVELS.iter().copied().filter(|&l| items.iter().any(|x| js::js_number(x) == l as f64)).collect(),
        _ => return None,
    };
    (!set.is_empty()).then_some(set)
}

/// The set closed upwards — the old single value „from v up".
pub fn fsk_levels_from_floor(level: i64) -> Vec<i64> {
    SPACE_FSK_LEVELS.iter().copied().filter(|&l| l >= level).collect()
}

/// The set's floor; an empty or broken set is the strictest, 18.
pub fn fsk_levels_floor(levels: Option<&[i64]>) -> i64 {
    levels.and_then(|l| l.first().copied()).unwrap_or(18)
}

/// May an account of `level` enter? Fail-closed on a broken set (S10). The
/// account's level is read as its house level (`space_level_for`, 5022).
pub fn fsk_level_allowed(levels: Option<&[i64]>, level: f64) -> bool {
    let Some(level) = space_level_for(level) else { return false };
    levels.is_some_and(|l| l.contains(&level))
}

// ── the catalogue (1057d) ───────────────────────────────────────────────────

/// Feature → lowest level. Mirrored entries must equal the server's
/// `FSK_REQUIRED`; the client-only ones ([`FSK_CLIENT_ONLY`]) have no server
/// side. All eleven tiles stand here — a missing tile would vanish below 18
/// (the default), on purpose (S10). The reasons stand at each entry; the
/// server's half is `FSK_REQUIRED` in `signaling-server/server.js` — whoever
/// changes a mirrored level changes BOTH (`tests/tile-gate.smoke.mjs`).
pub const FSK_REQUIRED: &[(&str, i64)] = &[
    // Tiles (start page) — CLIENT-ONLY (2942j, see fsk_client_only). ALL
    // ELEVEN stand here, the ones at 0 too: the default is 18, so a tile
    // missing here would vanish for everyone under 18. Intended (S10, „a
    // forgotten entry shows at once") — but only while the list is complete.
    // Whoever adds a tile adds it here.
    ("tile:menschen", 0),  // chat, calls, contacts — the child protection is built for exactly this
    ("tile:calendar", 0),  // Alltag: calendar, tasks, lists — Aras explicitly for children
    ("tile:kreis", 0),     // groups, with the children's area, pocket money, family reward
    ("tile:diary", 0),     // diary, local only
    ("tile:community", 0), // house — the tile is only the list, its content is rated
    ("tile:world", 0),     // world — content filtered by the own level
    ("tile:cloud", 0),     // cloud — own device/Nest harmless
    // 1354: from 18 to 0. The 18 rested on Art. 28 DSA, which does not bind
    // us (Art. 19, `Doku/Rules/Legal-Duties.md`) and aims at advertising and
    // pressure, not at a standing page with an IBAN. Aras, 1354g: „Das mit der
    // Spende für mich ist keine Aufforderung." 2948g: the donation inside has
    // no level of its own any more (formerly `money:donate`, 12). Aras: „es
    // soll keine Schranke geben, egal wer spenden will, soll es dürfen" — that
    // a child has no bank account is another matter, and no lock belongs
    // there. The whole money area stands at 0.
    ("tile:money", 0),
    ("tile:discover", 18), // dating, friendships, travel, events, networking
    ("tile:cooking", 0),   // cooking (0.1.106) — own recipes, children use it like adults
    ("tile:passwords", 0), // vault (597) — own passwords and 2FA codes, nothing foreign inside
    // People. 1349e: showing and redeeming are TWO functions each. The QR
    // carries a presence proof nobody can read out over the phone — that is
    // how the server tells „on the spot" from the passable short code, and
    // only so can scanning sit at 0 while typing stays at 16.
    ("contact:qr-show", 0),     // show the own QR on the screen (the picture only)
    ("contact:code-show", 12),  // also read out / share / download the same code
    ("contact:qr-scan", 0),     // scan a foreign code on the spot
    ("contact:code-redeem", 16), // redeem a foreign short code (typed, read out)
    // 2952jn (Aras 2952je): from 12, like every own contact decision — no EUDI bar.
    ("contact:accept-unknown", 12), // accept requests from non-contacts (e.g. through a recommendation)
    // House. 1714et: from 12 to 16, and the number comes from the subject, not
    // from a weighing of risks. Aras (08.09.2026): „Früher war es als
    // Familien-Ort gedacht, aber daraus wurde Kreis und das hier geblieben, was
    // mit Unternehmen usw. mehr zu tun hat. … Aber lassen wir es für FSK 16,
    // wenn die da sowas wie Content Creator werden wollen, das geht. Die dürfen
    // das." The former way down (1133j: 18 → 12) hung on the passable
    // invitation short code, which a house under 16 has not had since 1133i.
    // That mechanism stays whole — it hangs on the HOUSE's level, not on its
    // founder's age. The number here is the courtesy half; the server enforces
    // it (`FSK_REQUIRED`). Whoever changes it changes BOTH — and finds the
    // server's only when searching without quotes: there it reads
    // `'space:create'`, here `"space:create"` (the CEO's find, 1714fa).
    ("space:create", 16),  // found a house — also one never in the search; the founder renews his own, already anchored house at any level (2942bb)
    ("space:publish", 16), // publish a public house
    // 2702 (Aras 2702b): the house's Wünsche area — the tile carries „FSK 12",
    // below 12 it is not rendered at all. CLIENT-ONLY: the records travel in
    // the house sync like everything else in the house (6.92: display, not
    // protection).
    ("space-feature:wishes", 12),
    // My account.
    ("account:al-id-change", 12), // change the AL-ID
    // 3301 (F2): an own profile from 12, purpose-free (Aras 3217) — the server's gate.
    ("account:identity-create", 12),  // create an own profile (own identity)
    ("security:lock-escalation", 18), // day lock that only the unlock secret reopens (switching it on; 1011c)
];

/// Features the server does not know (2942j): every tile, the day-lock
/// escalation and the house's Wünsche area. For them hiding is all there is.
pub fn fsk_client_only() -> Vec<&'static str> {
    let mut out: Vec<&str> = FSK_REQUIRED.iter().map(|(f, _)| *f).filter(|f| f.starts_with("tile:")).collect();
    out.extend(["security:lock-escalation", "space-feature:wishes"]);
    out.sort();
    out
}

/// The level a feature needs; unknown is 18 (S10 — no answer is a no).
pub fn required_level(feature: &str) -> i64 {
    FSK_REQUIRED.iter().find(|(f, _)| *f == feature).map(|(_, l)| *l).unwrap_or(18)
}

/// Screens that exist only behind an age tile (2947b).
const SCREEN_TILES: &[(&str, &str)] = &[("discover", "tile:discover"), ("money", "tile:money")];

/// Bedienung chapter number → the feature its module's tile carries (1057k).
const BEDIENUNG_MODUL_MERKMAL: &[(&str, &str)] = &[
    ("4", "tile:menschen"),
    ("5", "tile:calendar"),
    ("6", "tile:community"),
    ("7", "tile:world"),
    ("8", "tile:discover"),
    ("9", "tile:money"),
    ("10", "tile:cloud"),
    ("11", "tile:kreis"),
    ("12", "tile:diary"),
    ("13", "tile:passwords"),
    // 3642bf: the Kochen chapter had no row since the tile came (0.1.106) —
    // free by default; now it follows its tile like every other chapter.
    ("14", "tile:cooking"),
];

/// Screen id → the tile that leads there (2942j).
const SCREEN_TILE: &[(&str, &str)] = &[
    ("menschen", "menschen"),
    ("calendar", "calendar"),
    ("kreis", "kreis"),
    ("diary", "diary"),
    ("spaces", "community"),
    ("world", "world"),
    ("discover", "discover"),
    ("money", "money"),
    ("cloud", "cloud"),
    ("passwords", "passwords"),
    ("cooking", "cooking"),
];

pub fn tile_for_screen(screen: &str) -> Option<&'static str> {
    SCREEN_TILE.iter().find(|(s, _)| *s == screen).map(|(_, t)| *t)
}

/// Inputs of the tile gate that other cards and the platform own. They come
/// in with the question until their card runs in the core (card 0.134
/// „Rules of other cards").
#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TileInputs {
    /// The guardian switched the world off for a child under 12 (694; card 11).
    #[serde(default)]
    pub child_world_off: bool,
    /// The house tile leads nowhere for this account (1129b; card 6).
    #[serde(default)]
    pub spaces_tile_hidden: bool,
    /// The Apple app has no Geld tile (3375cj; the platform).
    #[serde(default)]
    pub apple_app: bool,
}

// ── the state ───────────────────────────────────────────────────────────────

/// What the owner-proven `/whoami` said last in this run (2943 D8). Runtime
/// only: after a restart there is no overtaken answer.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerAccount {
    pub level: Option<i64>,
    pub is_child: Option<bool>,
}

/// The FSK part of card 0's module: what lives only while the app runs.
#[derive(Debug, Default)]
pub struct Fsk {
    /// 1079: when a login answer last RAISED the level (ms; 0 = never).
    last_account_raise: i64,
    server: ServerAccount,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum FskAction {
    /// `initFsk`: level 0, not verified.
    Init {},
    /// `saveFsk` with a record the caller built (its JSON text, kept as is).
    Save { record: String },
    /// `applyAccountFsk` (auth_ok / account_fsk_synced / owner-proven whoami).
    #[serde(rename_all = "camelCase")]
    Account { level: Value, asked_at: Option<f64> },
    /// `applyGuardianFsk` (0 or 6 — `GUARDIAN_FSK_LEVELS`; the caller checks).
    Guardian { level: Value },
    /// `applySelfChosenFsk`.
    #[serde(rename = "self")]
    SelfChosen { level: Value },
    /// `applyWalletProvenFsk`.
    Wallet { level: Value },
    /// `applySyncedAccountFsk`.
    #[serde(rename_all = "camelCase")]
    Synced { level: Value, self_set: bool },
    /// `mirrorProvenAge`.
    ProvenAge { age: Value },
    /// `relockAfterGuardianLoss`.
    Relock {},
    /// `markOnboardingDone`.
    MarkOnboarding {},
    /// `recordPrivacyConsent` (535h, 4476an): `{version, acceptedAt}` of the
    /// current policy, on this device only; `ret` = stored.
    RecordConsent {},
    /// `noteServerAccountState` — only known fields change.
    #[serde(rename_all = "camelCase")]
    ServerAccount { level: Option<Value>, is_child: Option<Value> },
    /// `resetServerAccountState` (tests).
    ResetServerAccount {},
    /// `markFskFloorSeen`.
    #[serde(rename_all = "camelCase")]
    FloorMark { space: String, set_at: Option<Value> },
}

/// What a FSK action answers. `event`: the web fires `aregoland-fsk-updated`;
/// `levelChanged`: the level that counts moved, every registered purge runs.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FskDone {
    pub ret: Value,
    pub event: bool,
    pub level_changed: bool,
}

impl FskDone {
    fn quiet(ret: Value) -> FskDone {
        FskDone { ret, event: false, level_changed: false }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "q", rename_all = "camelCase", deny_unknown_fields)]
pub enum FskQuery {
    /// `loadFsk`.
    Load {},
    /// `localFskLevel`.
    LocalLevel {},
    /// `loadFskLevel`: the stricter of the record and the last server answer.
    Level {},
    /// `isAccountUnverified` (441i): the hard wall before any social action.
    Unverified {},
    /// `isEudiVerifiedAge` (550l/550q): verified AND by the wallet.
    EudiAge {},
    /// `isChildSelfDetermined` (987): from 12 no guardian setting applies.
    SelfDetermined {},
    ProvenAge {},
    OnboardingDone {},
    /// `hasPrivacyConsent` (535h, 4476an): a stored consent to THIS policy version.
    Consent {},
    ServerAccount {},
    RaisedSince { since: f64 },
    /// `isStaleGuardianFsk(current, …)` — the caller's record (`null` is none).
    #[serde(rename_all = "camelCase")]
    Stale { current: Value, order_level: Value, order_ts: Value },
    /// `isGuardianFskLocked(current)` — the caller's record (`null` is none).
    Locked { current: Value },
    /// `normalizeFskLevels`.
    Levels { value: Value },
    /// `fskLevelsFloor(levels)`: the first member as it stands, else 18.
    LevelsFloor { levels: Value },
    LevelsFromFloor { level: i64 },
    /// `fskLevelAllowed(levels, level)`: `levels.includes(level)`.
    LevelAllowed { levels: Value, level: Value },
    /// `hasFskFor`.
    Has { feature: String },
    /// `isScreenFskBlocked`.
    ScreenBlocked { screen: String },
    /// `mayReadBedienung`.
    MayReadBedienung { file: String },
    /// The catalogue as tables: `required` (`FSK_REQUIRED`), `clientOnly`,
    /// `bedienung` (chapter number → feature), `screenTiles` (screen → feature).
    Catalogue {},
    TileForScreen { screen: String },
    TileShown { id: String, inputs: TileInputs },
    TileReachable { screen: String, inputs: TileInputs },
    /// `fskFloorSeen`.
    #[serde(rename_all = "camelCase")]
    FloorSeen { space: String, set_at: Option<Value> },
}

/// Everything the FSK part shows.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FskRead {
    pub record: Option<Value>,
    pub level: Value,
    pub local_level: Option<Value>,
    pub proven_age: i64,
    pub onboarding_done: bool,
    pub server: ServerAccount,
}

// ── reading the store ───────────────────────────────────────────────────────

fn text(b: Option<Vec<u8>>) -> Option<String> {
    b.and_then(|b| String::from_utf8(b).ok())
}

/// A number as `JSON.stringify` writes it, as a value.
fn num_value(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.007_199_254_740_992e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// The stored record, read past the shelf (`storedFsk`): what the store did
/// not take opens nothing. Unreadable or empty is `null` — the strictest.
fn stored(cx: &Context) -> Option<Value> {
    let raw = text(cx.store.get_committed(&keys::AREGOLAND_FSK).ok().flatten())?;
    if raw.is_empty() {
        return None;
    }
    js::parse(&raw)
}

/// `stored?.level ?? 0` as `saveFsk` compares it.
fn counted(v: &Option<Value>) -> Value {
    or_nullish(member(v.as_ref(), "level"), json!(0))
}

impl Fsk {
    pub fn load(&self, cx: &Context) -> Option<Value> {
        stored(cx)
    }

    /// `localFskLevel`: the stored record's level when it is a number.
    pub fn local_level(&self, cx: &Context) -> Option<f64> {
        let raw = text(cx.store.get_committed(&keys::AREGOLAND_FSK).ok().flatten()).unwrap_or_else(|| "{}".into());
        as_js_number(member(js::parse(&raw).as_ref(), "level"))
    }

    /// `loadFskLevel`: never above the last server-confirmed level (D8).
    pub fn level(&self, cx: &Context) -> f64 {
        let local = self.local_level(cx).unwrap_or(0.0);
        match self.server.level {
            None => local,
            Some(s) => local.min(s as f64),
        }
    }

    /// The record as `JSON.parse(getItem(key) ?? "{}")` reads it, past the shelf.
    fn record_or_empty(&self, cx: &Context) -> Option<Value> {
        js::parse(&text(cx.store.get_committed(&keys::AREGOLAND_FSK).ok().flatten()).unwrap_or_else(|| "{}".into()))
    }

    /// `isAccountUnverified`: the server holding the account on 0 is
    /// unverified whatever is stored (D8); an unreadable record too.
    pub fn unverified(&self, cx: &Context) -> bool {
        if self.server.level == Some(0) {
            return true;
        }
        member(self.record_or_empty(cx).as_ref(), "verified") != Some(&json!(true))
    }

    /// `isEudiVerifiedAge`: never a self-chosen or guardian-set level.
    pub fn eudi_age(&self, cx: &Context) -> bool {
        let rec = self.record_or_empty(cx);
        member(rec.as_ref(), "verified") == Some(&json!(true)) && member(rec.as_ref(), "method") == Some(&json!("eudi"))
    }

    pub fn has(&self, cx: &Context, feature: &str) -> bool {
        self.level(cx) >= required_level(feature) as f64
    }

    pub fn screen_blocked(&self, cx: &Context, screen: &str) -> bool {
        SCREEN_TILES.iter().find(|(s, _)| *s == screen).is_some_and(|(_, t)| !self.has(cx, t))
    }

    pub fn may_read_bedienung(&self, cx: &Context, file: &str) -> bool {
        // /^(\d+)\s/
        let digits: String = file.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() || !file[digits.len()..].starts_with(char::is_whitespace) {
            return true;
        }
        match BEDIENUNG_MODUL_MERKMAL.iter().find(|(n, _)| *n == digits) {
            Some((_, feature)) => self.has(cx, feature),
            None => true,
        }
    }

    pub fn tile_shown(&self, cx: &Context, id: &str, inputs: TileInputs) -> bool {
        if !self.has(cx, &format!("tile:{id}")) {
            return false;
        }
        !((id == "world" && inputs.child_world_off) || (id == "community" && inputs.spaces_tile_hidden) || (id == "money" && inputs.apple_app))
    }

    pub fn tile_reachable(&self, cx: &Context, screen: &str, inputs: TileInputs) -> bool {
        tile_for_screen(screen).is_none_or(|t| self.tile_shown(cx, t, inputs))
    }

    fn proven_age(&self, cx: &Context) -> i64 {
        // Number(readLocal(key) ?? 0) — through the shelf, like the web.
        let v = text(cx.store.get(&keys::AREGOLAND_PROVEN_AGE).ok().flatten()).map(Value::String).unwrap_or(json!(0));
        let n = js::js_number(&v);
        PROVEN_AGES.iter().copied().find(|&a| a as f64 == n).unwrap_or(0)
    }

    fn onboarding_done(&self, cx: &Context) -> bool {
        text(cx.store.get_committed(&keys::AREGOLAND_ONBOARDING_DONE).ok().flatten()).as_deref() == Some("1")
    }

    fn floor_map(&self, cx: &Context) -> JsObject<Value> {
        let raw = text(cx.store.get(&keys::AREGOLAND_FSK_FLOOR_SEEN).ok().flatten()).unwrap_or_else(|| "{}".into());
        let mut out = JsObject::new();
        // JSON.parse(…) as a record; anything that is not an object has no
        // own members to spread.
        if let Some(members) = js::js_members(&raw) {
            for k in members.keys().map(str::to_string).collect::<Vec<_>>() {
                if let Some(v) = members.get(&k).and_then(|t| js::parse(t)) {
                    out.set(&k, v);
                }
            }
        }
        out
    }

    pub fn read(&self, cx: &Context) -> FskRead {
        FskRead {
            record: self.load(cx),
            level: num_value(self.level(cx)),
            local_level: self.local_level(cx).map(num_value),
            proven_age: self.proven_age(cx),
            onboarding_done: self.onboarding_done(cx),
            server: self.server.clone(),
        }
    }

    pub fn query(&self, cx: &Context, q: FskQuery) -> Result<Value, CoreError> {
        Ok(match q {
            FskQuery::Load {} => self.load(cx).unwrap_or(Value::Null),
            FskQuery::LocalLevel {} => self.local_level(cx).map(num_value).unwrap_or(Value::Null),
            FskQuery::Level {} => num_value(self.level(cx)),
            FskQuery::Unverified {} => json!(self.unverified(cx)),
            FskQuery::EudiAge {} => json!(self.eudi_age(cx)),
            FskQuery::SelfDetermined {} => json!(self.level(cx) >= SELF_DETERMINATION_FSK as f64),
            FskQuery::ProvenAge {} => json!(self.proven_age(cx)),
            FskQuery::OnboardingDone {} => json!(self.onboarding_done(cx)),
            FskQuery::Consent {} => json!(consent_given(cx)),
            FskQuery::ServerAccount {} => serde_json::to_value(&self.server).map_err(|e| CoreError::Format(e.to_string()))?,
            FskQuery::RaisedSince { since } => json!(self.last_account_raise as f64 > since),
            FskQuery::Stale { current, order_level, order_ts } => json!(is_stale_guardian_fsk(Some(&current), &order_level, &order_ts)),
            FskQuery::Locked { current } => json!(is_guardian_fsk_locked(Some(&current))),
            FskQuery::Levels { value } => normalize_fsk_levels(&value).map(Value::from).unwrap_or(Value::Null),
            FskQuery::LevelsFloor { levels } => match levels.as_array().and_then(|l| l.first()) {
                Some(first) => first.clone(),
                None => json!(18),
            },
            FskQuery::LevelsFromFloor { level } => json!(fsk_levels_from_floor(level)),
            // Array.prototype.includes: SameValueZero, so a number equals a
            // number of the same value and nothing else. 5022: an account
            // level reads as its house level first (14 → 12, 21 → 18).
            FskQuery::LevelAllowed { levels, level } => {
                let level = match level.as_f64().and_then(space_level_for) {
                    Some(l) => json!(l),
                    None => level,
                };
                json!(levels.as_array().is_some_and(|l| l.iter().any(|x| match (x.as_f64(), level.as_f64()) {
                    (Some(a), Some(b)) => a == b,
                    _ => !x.is_number() && *x == level,
                })))
            }
            FskQuery::Has { feature } => json!(self.has(cx, &feature)),
            FskQuery::ScreenBlocked { screen } => json!(self.screen_blocked(cx, &screen)),
            FskQuery::MayReadBedienung { file } => json!(self.may_read_bedienung(cx, &file)),
            FskQuery::Catalogue {} => json!({
                "required": FSK_REQUIRED.iter().map(|(f, l)| (f.to_string(), json!(l))).collect::<serde_json::Map<_, _>>(),
                "clientOnly": fsk_client_only(),
                "bedienung": BEDIENUNG_MODUL_MERKMAL.iter().map(|(n, f)| (n.to_string(), json!(f))).collect::<serde_json::Map<_, _>>(),
                "screenTiles": SCREEN_TILES.iter().map(|(s, f)| (s.to_string(), json!(f))).collect::<serde_json::Map<_, _>>(),
            }),
            FskQuery::TileForScreen { screen } => tile_for_screen(&screen).map(Value::from).unwrap_or(Value::Null),
            FskQuery::TileShown { id, inputs } => json!(self.tile_shown(cx, &id, inputs)),
            FskQuery::TileReachable { screen, inputs } => json!(self.tile_reachable(cx, &screen, inputs)),
            FskQuery::FloorSeen { space, set_at } => {
                let map = self.floor_map(cx);
                // `map[space] === setAt`; an absent setAt is `undefined`.
                json!(match set_at {
                    Some(at) => map.get(&space).is_some_and(|s| strict_eq(s, &at)),
                    None => map.get(&space).is_none(),
                })
            }
        })
    }

    // ── writing ─────────────────────────────────────────────────────────────

    /// `saveFsk`: writes, and says whether the record really landed. The
    /// level compared is the one that COUNTS — no record is the strictest.
    fn save(&self, cx: &Context, record: &str, next: &Value) -> FskDone {
        let before = counted(&stored(cx));
        let written = self.write_record(cx, record, next);
        let after = counted(&stored(cx));
        FskDone { ret: json!(written), event: true, level_changed: !strict_eq(&before, &after) }
    }

    /// `writeFskRecord`: on a full store the LOOSER record must never stay
    /// (P16, P1). Removing makes room — take the looser one away first, then
    /// write the stricter; if that fails too, no record is the safe state.
    fn write_record(&self, cx: &Context, record: &str, next: &Value) -> bool {
        if cx.store.put(&keys::AREGOLAND_FSK, record.as_bytes()).is_ok() {
            return true;
        }
        if !is_stricter_fsk(next, stored(cx).as_ref()) {
            return false;
        }
        let _ = cx.store.remove(&keys::AREGOLAND_FSK);
        cx.store.put(&keys::AREGOLAND_FSK, record.as_bytes()).is_ok()
    }

    fn now_iso(cx: &Context) -> String {
        js::iso(cx.clock.now())
    }

    pub fn act(&mut self, cx: &Context, action: FskAction) -> Result<FskDone, CoreError> {
        Ok(match action {
            FskAction::Init {} => {
                let rec = Record::new().level(json!(0)).verified(false).verified_at(Value::Null).method(Value::Null);
                let _ = cx.store.put(&keys::AREGOLAND_FSK, rec.text().as_bytes());
                FskDone::quiet(rec.value())
            }
            FskAction::Save { record } => {
                let next = js::parse(&record).ok_or_else(|| CoreError::Format("fsk save: record is no JSON".into()))?;
                self.save(cx, &record, &next)
            }
            FskAction::Account { level, asked_at } => self.apply_account(cx, &level, asked_at),
            FskAction::Guardian { level } => {
                let up = num_of(Some(&level)).is_some_and(|l| l > 0.0);
                let current = self.load(cx);
                let rec = Record::new()
                    .verified(up)
                    .verified_at(if up { or_nullish(member(current.as_ref(), "verifiedAt"), json!(Self::now_iso(cx))) } else { Value::Null })
                    .method(if up { json!("parent") } else { Value::Null })
                    .level(level)
                    .eudi_hash(or_nullish(member(current.as_ref(), "eudiHash"), Value::Null));
                let mut done = self.save(cx, &rec.text(), &rec.value());
                done.ret = rec.value();
                done
            }
            FskAction::SelfChosen { level } => self.apply_self(cx, &level),
            FskAction::Wallet { level } => {
                let n = as_js_number(Some(&level));
                let Some(n) = n.filter(|&n| PROVEN_AGES.iter().any(|&a| a as f64 == n)) else {
                    return Ok(FskDone::quiet(json!(false)));
                };
                let current = self.load(cx);
                if truthy(current.as_ref()) && num_of(member(current.as_ref(), "level")).is_some_and(|c| c > n) {
                    return Ok(FskDone::quiet(json!(false)));
                }
                let rec = Record::new()
                    .level(num_value(n))
                    .verified(true)
                    .verified_at(json!(Self::now_iso(cx)))
                    .method(json!("eudi"))
                    .eudi_hash(or_nullish(member(current.as_ref(), "eudiHash"), Value::Null));
                let done = self.save(cx, &rec.text(), &rec.value());
                self.last_account_raise = cx.clock.now();
                done
            }
            FskAction::Synced { level, self_set } => {
                if !self_set {
                    self.apply_account(cx, &level, None)
                } else if strict_eq(&or_undefined(member(self.load(cx).as_ref(), "level")), &level) {
                    FskDone::quiet(json!(false))
                } else {
                    self.apply_self(cx, &level)
                }
            }
            FskAction::ProvenAge { age } => {
                let Some(n) = as_js_number(Some(&age)).filter(|&n| n == 0.0 || PROVEN_AGES.iter().any(|&a| a as f64 == n)) else {
                    return Ok(FskDone::quiet(json!(false)));
                };
                if self.proven_age(cx) as f64 == n {
                    return Ok(FskDone::quiet(json!(false)));
                }
                let ok = if n == 0.0 {
                    let _ = cx.store.remove(&keys::AREGOLAND_PROVEN_AGE);
                    true
                } else {
                    cx.store.put(&keys::AREGOLAND_PROVEN_AGE, js::js_num(n).as_bytes()).is_ok()
                };
                FskDone { ret: json!(ok), event: true, level_changed: false }
            }
            FskAction::Relock {} => {
                let current = self.load(cx);
                if !truthy(current.as_ref()) {
                    return Ok(FskDone::quiet(json!(false)));
                }
                let c = current.as_ref();
                let eudi_anchor = || truthy(member(c, "eudiHash")) || truthy(text(cx.store.get(&keys::AREGOLAND_EUDI_HASH).ok().flatten()).map(Value::String).as_ref());
                if member(c, "method") == Some(&json!("eudi")) && eudi_anchor() {
                    return Ok(FskDone::quiet(json!(false)));
                }
                if is_guardian_fsk_locked(c) {
                    return Ok(FskDone::quiet(json!(false)));
                }
                if !truthy(member(c, "verified")) && member(c, "level").is_some_and(|l| strict_eq(l, &json!(0))) {
                    return Ok(FskDone::quiet(json!(false)));
                }
                let rec = Record::new().level(json!(0)).verified(false).verified_at(Value::Null).method(Value::Null);
                let mut done = self.save(cx, &rec.text(), &rec.value());
                // Reported is whether the relock HOLDS, not whether the record fit.
                done.ret = json!(true);
                done
            }
            FskAction::MarkOnboarding {} => {
                let _ = cx.store.put(&keys::AREGOLAND_ONBOARDING_DONE, b"1");
                FskDone::quiet(Value::Null)
            }
            FskAction::RecordConsent {} => {
                // The web's member order: version, then acceptedAt (`json!` would sort them).
                let text = format!("{{\"version\":{},\"acceptedAt\":{}}}", json!(PRIVACY_POLICY_VERSION), json!(Self::now_iso(cx)));
                FskDone::quiet(json!(cx.store.put(&keys::AREGOLAND_PRIVACY_CONSENT, text.as_bytes()).is_ok()))
            }
            FskAction::ServerAccount { level, is_child } => {
                if let Some(l) = level.as_ref().and_then(|l| as_js_number(Some(l))).filter(|&l| is_account_level(l)) {
                    self.server.level = Some(l as i64);
                }
                if let Some(Value::Bool(b)) = is_child {
                    self.server.is_child = Some(b);
                }
                FskDone::quiet(Value::Null)
            }
            FskAction::ResetServerAccount {} => {
                self.server = ServerAccount::default();
                FskDone::quiet(Value::Null)
            }
            FskAction::FloorMark { space, set_at } => {
                let mut map = self.floor_map(cx);
                match set_at {
                    Some(at) => map.set(&space, at),
                    // `{…, [space]: undefined}` — JSON.stringify leaves it out.
                    None => {
                        map.remove(&space);
                    }
                }
                let body = map.keys().map(|k| format!("{}:{}", js_str(k), map.get(k).map(js_json).unwrap_or_default())).collect::<Vec<_>>().join(",");
                let _ = cx.store.put(&keys::AREGOLAND_FSK_FLOOR_SEEN, format!("{{{body}}}").as_bytes());
                FskDone::quiet(Value::Null)
            }
        })
    }

    /// `applyAccountFsk`: raises only — except an owner-proven answer asked
    /// AFTER this device's login (`askedAt`), which is adopted both ways
    /// unless a login answer raised the level since (1079, D8).
    fn apply_account(&mut self, cx: &Context, level: &Value, asked_at: Option<f64>) -> FskDone {
        let n = as_js_number(Some(level));
        if let (Some(asked), Some(n)) = (asked_at, n.filter(|&n| is_account_level(n))) {
            let current = self.load(cx);
            if truthy(current.as_ref()) && num_of(member(current.as_ref(), "level")).is_some_and(|c| c > n) && (self.last_account_raise as f64) <= asked {
                return self.lower_to_server(cx, n, current.as_ref());
            }
        }
        let Some(n) = n.filter(|&n| n > 0.0 && is_account_level(n)) else {
            return FskDone::quiet(json!(false));
        };
        let current = self.load(cx);
        if truthy(current.as_ref()) && num_of(member(current.as_ref(), "level")).is_some_and(|c| c >= n) {
            return FskDone::quiet(json!(false));
        }
        let rec = Record::new()
            .level(num_value(n))
            .verified(true)
            .verified_at(json!(Self::now_iso(cx)))
            .method(or_nullish(member(current.as_ref(), "method"), json!("eudi")))
            .eudi_hash(or_nullish(member(current.as_ref(), "eudiHash"), Value::Null));
        let mut done = self.save(cx, &rec.text(), &rec.value());
        self.last_account_raise = cx.clock.now();
        done.ret = json!(true);
        done
    }

    /// `lowerToServerFsk`: mirror the server's lower level; the origin stays,
    /// on 0 there is none.
    fn lower_to_server(&self, cx: &Context, level: f64, current: Option<&Value>) -> FskDone {
        let rec = Record::new()
            .level(num_value(level))
            .verified(level > 0.0)
            .verified_at(or_nullish(member(current, "verifiedAt"), Value::Null))
            .method(if level > 0.0 { or_nullish(member(current, "method"), json!("account")) } else { Value::Null })
            .eudi_hash(or_nullish(member(current, "eudiHash"), Value::Null));
        self.save(cx, &rec.text(), &rec.value())
    }

    /// `applySelfChosenFsk`: a self-statement, up and down (1714).
    fn apply_self(&self, cx: &Context, level: &Value) -> FskDone {
        let Some(n) = as_js_number(Some(level)).filter(|&n| is_level(n)) else {
            return FskDone::quiet(json!(false));
        };
        let current = self.load(cx);
        if truthy(current.as_ref())
            && member(current.as_ref(), "level").is_some_and(|l| strict_eq(l, level))
            && member(current.as_ref(), "method") == Some(&json!("self"))
        {
            return FskDone::quiet(json!(false));
        }
        let rec = Record::new()
            .level(num_value(n))
            .verified(n > 0.0)
            .verified_at(if n > 0.0 { json!(Self::now_iso(cx)) } else { Value::Null })
            .method(if n > 0.0 { json!("self") } else { Value::Null })
            .eudi_hash(or_nullish(member(current.as_ref(), "eudiHash"), Value::Null));
        self.save(cx, &rec.text(), &rec.value())
    }
}

/// `isStaleGuardianFsk` (694): an order that would LOWER the level and was
/// set before the current state's time is stale. Without a time on either
/// side it never is.
pub fn is_stale_guardian_fsk(current: Option<&Value>, order_level: &Value, order_ts: &Value) -> bool {
    if !truthy(current) || !truthy(Some(order_ts)) {
        return false;
    }
    // `orderLevel >= current.level` — false when either side is NaN.
    if let (Some(order), Some(c)) = (num_of(Some(order_level)), num_of(member(current, "level"))) {
        if order >= c {
            return false;
        }
    }
    let Some(Value::String(state_ts)) = member(current, "verifiedAt").filter(|v| truthy(Some(v))) else {
        return false;
    };
    let (Some(order_ms), Some(state_ms)) = (order_ts.as_str().and_then(js::parse_iso), js::parse_iso(state_ts)) else {
        return false;
    };
    order_ms < state_ms
}

/// `isGuardianFskLocked`: from 12 no guardian order takes effect (694).
pub fn is_guardian_fsk_locked(current: Option<&Value>) -> bool {
    num_of(Some(&or_nullish(member(current, "level"), json!(0)))).is_some_and(|l| l >= 12.0)
}

/// `isStricterFsk`: is `next` tighter than `current`? Without `current`
/// nothing looser stands there.
fn is_stricter_fsk(next: &Value, current: Option<&Value>) -> bool {
    if !truthy(current) {
        return false;
    }
    let lvl = |v: Option<&Value>| num_of(Some(&or_nullish(member(v, "level"), json!(0))));
    if let (Some(n), Some(c)) = (lvl(Some(next)), lvl(current)) {
        if n < c {
            return true;
        }
    }
    member(current, "verified") == Some(&json!(true)) && member(Some(next), "verified") != Some(&json!(true))
}

/// JavaScript `===` between two JSON values (objects and arrays by identity,
/// which two parsed values never share).
fn strict_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Object(_), _) | (Value::Array(_), _) => false,
        _ => a == b,
    }
}

/// `undefined` as a value no JSON value is `===` to.
fn or_undefined(v: Option<&Value>) -> Value {
    v.cloned().unwrap_or_else(|| json!({}))
}

fn js_json(v: &Value) -> String {
    match v {
        Value::Number(n) => n.as_f64().map(js::js_num).unwrap_or_else(|| n.to_string()),
        other => serde_json::to_string(other).unwrap_or_default(),
    }
}

/// One record as a writer builds it: its members in the writer's order.
struct Record(Vec<(&'static str, Value)>);

impl Record {
    fn new() -> Record {
        Record(Vec::new())
    }
    fn put(mut self, k: &'static str, v: Value) -> Record {
        self.0.push((k, v));
        self
    }
    fn level(self, v: Value) -> Record {
        self.put("level", v)
    }
    fn verified(self, v: bool) -> Record {
        self.put("verified", json!(v))
    }
    fn verified_at(self, v: Value) -> Record {
        self.put("verifiedAt", v)
    }
    fn method(self, v: Value) -> Record {
        self.put("method", v)
    }
    fn eudi_hash(self, v: Value) -> Record {
        self.put("eudiHash", v)
    }
    fn text(&self) -> String {
        let body = self.0.iter().map(|(k, v)| format!("{}:{}", js_str(k), js_json(v))).collect::<Vec<_>>().join(",");
        format!("{{{body}}}")
    }
    fn value(&self) -> Value {
        Value::Object(self.0.iter().map(|(k, v)| (k.to_string(), v.clone())).collect())
    }
}
