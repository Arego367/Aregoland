//! The restore question of a newly connected device (card 2 „Geräte“, card 0
//! 0.1.72; cover 4457 piece 1), moved into the core from
//! `src/app/lib/restore-choice.ts`:
//!
//! * the groups — which row of the question a pot belongs to (exact names,
//!   then prefixes, else `other`), the basics that always come;
//! * the phase `aregoland_restore_phase` (`none`/`pending`/`chosen`/`done`)
//!   and the choice `aregoland_restore_choice` with every writer: begun,
//!   chosen (the bound fixed at the moment of the choice, the phase last and
//!   only when choice and floor lie, 1409f), completed, widened on the way
//!   back (a row only ever widens; a fresh fetch stamp the web draws);
//! * what the choice holds back — the receiver's filter, the filter a state
//!   request carries (the widest bound for a sender on an older state), the
//!   rows of the place where the choice stands, the period in force, whether
//!   an answer ends the fetch (2780), the drop check both sides run;
//! * the floor `aregoland_restore_floor` for histories outside the device
//!   sync (house channels): „ab jetzt“ without chats, widened with chats,
//!   no floor stays none (2786f);
//! * the siblings' offers `aregoland_restore_offers` (newest per device, 12)
//!   and their summary per row (the most per pot, not a sum over devices).
//!
//! **Start module** (card 0.134.5): the sync engine asks the hold and the
//! drop check for every entry from the first state answer on.
//!
//! JavaScript's rules the web code leaned on stay: stored members in their
//! order (the answers that carry objects go as JSON text), `Date.parse` for
//! the forms the app writes, `new Date(ms).toISOString()` throwing past
//! ±8.64e15, the drop check on a filter of another shape (a text `unticked`
//! searched as text, a number compared after `Number()`, an `unticked` or a
//! per-row map that JavaScript cannot search throws).
//!
//! What stays on the web: drawing the fetch stamp (`crypto.randomUUID`), the
//! change event, the dialog and the place.

use serde_json::{json, Value};

use crate::doors::keys;
use crate::doors::LocalKey;
use crate::js::parse_iso;
use crate::jsv::jv::{lossy, type_error, u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::transport::sync::history::peer_seq_of;
use crate::transport::sync::json::{civil_from_days, JsObject};
use crate::viewmodel::{Context, CoreError};

const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// At most this many offers are kept (an account has few devices).
const MAX_OFFERS: usize = 12;

/// One row of the question: exact pot names, pot prefixes, and whether it
/// always comes (the basics — small, the device is broken without them).
pub struct Group {
    pub id: &'static str,
    pub pots: &'static [&'static str],
    pub prefixes: &'static [&'static str],
    pub always: bool,
}

/// The rows in the order of the question (`RESTORE_GROUPS`). Every pot this
/// app version defines stands in a named row (build check `scripts/check-restore-groups.mjs`);
/// `other` catches the pots of a newer version.
pub const GROUPS: &[Group] = &[
    Group {
        id: "basics",
        always: true,
        pots: &[
            "account_device", "account_key", "own_profile", "guardian_anchor",
            // 1730t: a guardian's yes to a group — wiring of the account.
            "group_admission", "guardian_audit",
            // 1375h: the child's audit lives only on the devices.
            "child_guardian_audit", "child_profile",
            // 1403: which device ids a child ever had.
            "child_alias_memory",
            // 1707: what a guardian set at the child.
            "child_guardian_setting",
            // 4351a–e: what waits to go out to another person, so any own device sends it —
            // a child's reports, a guardian's packages, re-deliver marks, a link request,
            // contact requests and revokes, a founder's MLS welcomes.
            "guardian_relay_pending", "guardian_delivery_pending", "child_resend_pending", "child_link_pending",
            "contact_outbox", "contact_revoke_pending", "mls_welcome_pending",
            "child_visible_spaces", "call_grant",
            // 2958ly: which child requests were answered on a sister device.
            "child_request_answer", "cloud_access", "allow_links", "link_safety", "blocked", "nest_placement",
            // 4237t: the Nest's addresses.
            "nest_endpoints", "cloud_folder_secret", "space_folder_secret", "space_room_rights",
            "reward_config", "points_system", "points_entry", "points_redemption", "pocket_money_config", "group_areas", "world_settings", "world_filter", "diary_settings",
            // The account's security trail (S6).
            "unlock_secret",
            // 2941cq: the account's proof fingerprint.
            "account_proof_fp", "removed_device", "suspended_device",
            // 5356ah: a new recovery key waiting its 7 days, with its stop.
            "account_proof_pending",
            // The delivery itself, no data kind one chooses (1834, card 0.89).
            "delivery_order", "delivery_intro", "sending_ledger", "media_holder",
            // The guardian list a guardian needs to reach the co-guardian.
            "family_round",
            // 3505: the own identities and the houses — no data kind one chooses.
            "own_identities", "own_house",
            // 4350f/g: a parked house leave and a parked house file copy — any own device posts them.
            "space_leave_pending", "cross_owner_outbox",
            "house_site",
            // 7170: the maker's booking templates of a house, whole on each own device.
            "house_booking",
            // 7167: a house's tasks and their comments, on each own device — they come with the house.
            "house_task",
            // 7167: the ask for a task's photo and its bytes — live only, between devices that hold the task.
            "task_photo_ask", "task_photo",
            // 5737a/b: a Nest invite offered to me (shows on each own device, any answers
            // for all) and the owner's note of an offer made (any own device tells a real
            // answer from a made-up one) — like the Nest's placement above.
            "nest_invite", "nest_invite_sent",
            // 6660w: the own choice of contact requests for single houses — a protection,
            // like the switches it stands beside (`setting_…` below).
            "contact_request_house",
            // 5287 (Aras 5287ab): the person's contacts always come — every device of a
            // person shows the same people (Vision 1B.2A.3H.4A); only the history is chosen.
            // A stored choice or a sibling's filter that still names „people" holds nothing:
            // no pot maps to it any more.
            "contact", "contact_category", "identity_contact", "person_removed",
        ],
        prefixes: &["setting_"],
    },
    Group { id: "chats", always: false, pots: &["chat_message", "chat_read"], prefixes: &[] },
    Group { id: "calendar", always: false, pots: &[], prefixes: &["cal_"] },
    Group {
        id: "tasks",
        always: false,
        // 5938: the per-identity shopping pots (3301bx) beside the shared ones.
        pots: &["task", "task_list", "shopping_item", "shopping_member", "shopping_pantry", "shopping_item_identity", "shopping_member_identity", "shopping_pantry_identity", "meal_plan", "recipe", "meal_suggestion", "family_reward"],
        prefixes: &[],
    },
    Group { id: "diary", always: false, pots: &["diary_entry", "diary_media", "diary_media_want"], prefixes: &[] },
    // 597: the password vault, chosen on its own.
    Group { id: "passwords", always: false, pots: &["password_entry", "vault_card", "vault_filter", "setting_vault_filter_menu", "vault_passkey"], prefixes: &[] },
    Group { id: "money", always: false, pots: &["pocket_money_entry", "pocket_money_request"], prefixes: &[] },
    Group { id: "cloud", always: false, pots: &[], prefixes: &["cloudidx_", "spaceidx_"] },
    Group { id: "world", always: false, pots: &["world_list", "world_seen"], prefixes: &[] },
    Group {
        id: "circles",
        always: false,
        pots: &["group", "moment", "pinboard_entry", "poll", "cost_expense", "cost_settlement", "budget_config", "budget_entry", "timetable_plan", "bring_list", "food_offer"],
        prefixes: &[],
    },
    // The catch-all for pots THIS version does not know — chosen, not fetched quietly.
    Group { id: "other", always: false, pots: &[], prefixes: &[] },
];

/// TS `groupForPot`: the exact name first (any row), then the prefixes in row order.
pub fn group_for_pot(pot: &str) -> &'static str {
    for g in GROUPS {
        if g.pots.contains(&pot) {
            return g.id;
        }
    }
    for g in GROUPS {
        if g.prefixes.iter().any(|p| pot.starts_with(p)) {
            return g.id;
        }
    }
    "other"
}

fn always(group: &str) -> bool {
    GROUPS.iter().any(|g| g.always && g.id == group)
}

fn selectable() -> impl Iterator<Item = &'static str> {
    GROUPS.iter().filter(|g| !g.always).map(|g| g.id)
}

// ── The wire ────────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub enum Query {
    /// The table: rows, the basics, the selectable rows.
    Table,
    /// TS `groupForPot` for each pot.
    GroupFor { pots: Vec<String> },
    /// TS `getRestorePhase`.
    Phase,
    /// TS `isRestoreQuestionOpen`.
    Open,
    /// TS `isRestoreFetchPending`.
    FetchPending,
    /// TS `restoreQuestionHolds`.
    Holds { pot: String },
    /// TS `loadRestoreChoice` (JSON text or null).
    Choice,
    /// Whether a choice is in force (`chosen`/`done` with a readable choice) — the
    /// web draws the fetch stamp of a widening only then.
    InForce,
    /// TS `answerEndsFetch`; `answers` missing = a sender that cannot echo.
    EndsFetch { answers: Option<Value>, full: bool },
    /// TS `activeRestoreFilter` (JSON text or null).
    Active,
    /// TS `requestRestoreFilter` (JSON text or null).
    Request,
    /// TS `heldBackRows` (JSON text; an unreadable period as null).
    Rows,
    /// TS `heldBackGroupIds`.
    RowIds,
    /// TS `restorePeriodInForce`.
    Period,
    /// TS `restoreHistoryFloor`.
    Floor,
    /// TS `listRestoreOffers` (JSON text).
    Offers,
    /// TS `summarizeOffers` over `offers` (JSON text) — JSON text.
    Summary { offers: String, unnamed: String },
    /// TS `filterDropsEntry`; `filter` as JSON text, `at` null for none/NaN.
    Drops { filter: String, pot: String, at: Option<f64>, kind: String },
    /// 5985w, the sync engine's state request to `peer` when they meet:
    /// `null` while the question is open (nothing is asked before the person
    /// chose); else `{since, restore}` — `since` the peer's watermark, `null`
    /// when a full state is forced; `restore` the request filter as JSON text
    /// or `null`.
    StateRequest { peer: String, force_full: bool },
    /// 5985w, a sibling's single change of `pot` changed at `at` (its
    /// history's stamp; none: `null`): `hold` while the open question holds
    /// the pot, `drop` when the choice in force drops it, else `take`.
    ChangeGate { pot: String, at: Option<f64> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `beginRestoreChoice`.
    Begin,
    /// TS `saveRestoreChoice`.
    Save { groups: Vec<String>, days: Option<f64>, now: f64 },
    /// TS `completeRestore`.
    Complete,
    /// TS `widenRestoreChoice` with the stamp the web drew.
    Widen { groups: Vec<String>, days: Option<f64>, now: f64, ask: String },
    /// TS `noteRestoreOffer` (`offer` as JSON text).
    NoteOffer { offer: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "restore question")?;
        let out = match q.as_str() {
            "table" => Query::Table,
            "groupFor" => Query::GroupFor { pots: m.strings("pots")? },
            "phase" => Query::Phase,
            "open" => Query::Open,
            "fetchPending" => Query::FetchPending,
            "holds" => Query::Holds { pot: m.string("pot")? },
            "choice" => Query::Choice,
            "inForce" => Query::InForce,
            "endsFetch" => Query::EndsFetch { answers: m.opt_value("answers")?, full: m.bool("full")? },
            "active" => Query::Active,
            "request" => Query::Request,
            "rows" => Query::Rows,
            "rowIds" => Query::RowIds,
            "period" => Query::Period,
            "floor" => Query::Floor,
            "offers" => Query::Offers,
            "summary" => Query::Summary { offers: m.string("offers")?, unnamed: m.string("unnamed")? },
            "drops" => Query::Drops { filter: m.string("filter")?, pot: m.string("pot")?, at: m.opt_number("at")?, kind: m.string("kind")? },
            "stateRequest" => Query::StateRequest { peer: m.string("peer")?, force_full: m.bool("forceFull")? },
            "changeGate" => Query::ChangeGate { pot: m.string("pot")?, at: m.opt_number("at")? },
            other => return Err(format!("restore question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "restore action")?;
        let out = match op.as_str() {
            "begin" => Action::Begin,
            "save" => Action::Save { groups: m.strings("groups")?, days: m.opt_number("days")?, now: m.number("now")? },
            "complete" => Action::Complete,
            "widen" => Action::Widen { groups: m.strings("groups")?, days: m.opt_number("days")?, now: m.number("now")?, ask: m.string("ask")? },
            "noteOffer" => Action::NoteOffer { offer: m.string("offer")? },
            other => return Err(format!("restore action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── The store ───────────────────────────────────────────────────────────────

/// Through the shelf of refused writes (`readLocal`, 1409n).
fn read(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `false` = the value does NOT lie there (1409f).
fn write(cx: &Context, key: &LocalKey, text: &str) -> bool {
    cx.store.put(key, text.as_bytes()).is_ok()
}

/// Removing always works — deleting makes room.
fn drop(cx: &Context, key: &LocalKey) {
    let _ = cx.store.remove(key);
}

/// `new Date(ms).toISOString()`, a `RangeError` where JavaScript throws
/// (beyond ±8.64e15 ms); years outside 0..=9999 in the expanded form.
fn js_iso(ms: f64) -> Result<String, CoreError> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(CoreError::Format("RangeError: Invalid time value".into()));
    }
    let ms = ms.trunc() as i64;
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    let year = if (0..=9999).contains(&y) { format!("{y:04}") } else { format!("{}{:06}", if y < 0 { '-' } else { '+' }, y.abs()) };
    Ok(format!("{year}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000))
}

fn date_parse(s: &[u16]) -> f64 {
    parse_iso(&lossy(s)).map_or(f64::NAN, |m| m as f64)
}

// ── Phase and choice ────────────────────────────────────────────────────────

fn phase(cx: &Context) -> &'static str {
    match read(cx, &keys::AREGOLAND_RESTORE_PHASE).as_deref() {
        Some("pending") => "pending",
        Some("chosen") => "chosen",
        Some("done") => "done",
        _ => "none",
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Period {
    days: Option<f64>,
    min: Option<f64>,
}

#[derive(Debug, Clone)]
struct Choice {
    groups: Vec<U16>,
    days: Option<f64>,
    min: Option<f64>,
    decided_at: U16,
    widened: Option<JsObject<Period>>,
    fetching: Option<Vec<U16>>,
    fetch_ask: Option<U16>,
}

fn num(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

fn strings(v: &[Jv]) -> Vec<U16> {
    v.iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect()
}

/// `Object.entries` of a parsed value that is an object or an array.
fn entries(v: &Jv) -> Vec<(String, Jv)> {
    match v {
        Jv::Obj(o) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
        Jv::Arr(a) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        Jv::Str(s) => s.iter().enumerate().map(|(i, u)| (i.to_string(), Jv::Str(vec![*u]))).collect(),
        _ => Vec::new(),
    }
}

/// TS `loadRestoreChoice`.
fn load_choice(cx: &Context) -> Option<Choice> {
    let text = read(cx, &keys::AREGOLAND_RESTORE_CHOICE).unwrap_or_else(|| "null".into());
    let parsed = Jv::parse(&text)?;
    if !parsed.truthy() {
        return None;
    }
    let Some(Jv::Arr(groups)) = parsed.get("groups") else { return None };
    let widened = parsed.get("widened").filter(|w| w.truthy() && matches!(w, Jv::Obj(_) | Jv::Arr(_))).map(|w| {
        let mut out = JsObject::new();
        for (group, value) in entries(w) {
            if !value.truthy() || !matches!(value, Jv::Obj(_) | Jv::Arr(_)) {
                continue;
            }
            out.set(&group, Period { days: num(value.get("days")), min: num(value.get("minUpdatedAtMs")) });
        }
        out
    });
    Some(Choice {
        groups: strings(groups),
        days: num(parsed.get("days")),
        min: num(parsed.get("minUpdatedAtMs")),
        decided_at: parsed.get("decidedAt").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default(),
        widened,
        fetching: match parsed.get("fetching") {
            Some(Jv::Arr(a)) => Some(strings(a)),
            _ => None,
        },
        fetch_ask: parsed.get("fetchAsk").and_then(Jv::as_str).map(<[u16]>::to_vec),
    })
}

fn opt_num(n: Option<f64>) -> Jv {
    n.map_or(Jv::Null, Jv::Num)
}

fn period_jv(p: &Period) -> Jv {
    let mut o = Jv::obj();
    o.set("days", opt_num(p.days));
    o.set("minUpdatedAtMs", opt_num(p.min));
    Jv::Obj(o)
}

fn str_list(v: &[U16]) -> Jv {
    Jv::Arr(v.iter().map(|s| Jv::Str(s.clone())).collect())
}

/// The choice as `JSON.stringify` writes it (members in the order the web builds them).
fn choice_jv(c: &Choice) -> Jv {
    let mut o = Jv::obj();
    o.set("groups", str_list(&c.groups));
    o.set("days", opt_num(c.days));
    o.set("minUpdatedAtMs", opt_num(c.min));
    o.set("decidedAt", Jv::Str(c.decided_at.clone()));
    if let Some(w) = &c.widened {
        let mut wo = Jv::obj();
        for (g, p) in w.iter() {
            wo.set(g, period_jv(p));
        }
        o.set("widened", Jv::Obj(wo));
    }
    if let Some(f) = &c.fetching {
        o.set("fetching", str_list(f));
    }
    if let Some(a) = &c.fetch_ask {
        o.set("fetchAsk", Jv::Str(a.clone()));
    }
    Jv::Obj(o)
}

fn has(list: &[U16], s: &str) -> bool {
    let s = u16s(s);
    list.contains(&s)
}

/// The choice, while it is in force (`chosen` or `done`).
fn in_force(cx: &Context) -> Option<Choice> {
    matches!(phase(cx), "chosen" | "done").then(|| load_choice(cx)).flatten()
}

fn widened_of<'a>(c: &'a Choice, group: &str) -> Option<&'a Period> {
    c.widened.as_ref().and_then(|w| w.get(group))
}

/// TS `filterOf` — `None` when nothing is held back.
fn filter_of(c: &Choice) -> Option<Jv> {
    let kept = |g: &str| always(g) || has(&c.groups, g);
    let unticked: Vec<&str> = GROUPS.iter().map(|g| g.id).filter(|g| !kept(g)).collect();
    let decided = date_parse(&c.decided_at);
    let mut f = Jv::obj();
    let mut has_unticked = false;
    if !unticked.is_empty() && decided.is_finite() {
        f.set("unticked", Jv::Arr(unticked.iter().map(|g| Jv::s(g)).collect()));
        f.set("untickedBeforeMs", Jv::Num(decided));
        has_unticked = true;
    }
    // The period in force speaks only for ticked rows the way back has not widened.
    let own_period = selectable().any(|g| kept(g) && widened_of(c, g).is_none());
    let mut any_period = false;
    if let (Some(min), true) = (c.min, own_period) {
        f.set("minChangedAtMs", Jv::Num(min));
        any_period = true;
    }
    if let Some(w) = c.widened.as_ref().filter(|w| w.iter().next().is_some()) {
        let mut by = Jv::obj();
        for (g, p) in w.iter() {
            by.set(g, opt_num(p.min));
            any_period |= p.min.is_some();
        }
        f.set("minChangedAtByGroup", Jv::Obj(by));
    }
    (has_unticked || any_period).then_some(Jv::Obj(f))
}

enum Hold {
    Whole,
    /// The period in days; NaN where the web's arithmetic made it so.
    Older(f64),
}

/// JavaScript's `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

fn hold_of(c: &Choice, group: &str) -> Option<Hold> {
    if always(group) {
        return None;
    }
    if !has(&c.groups, group) {
        return date_parse(&c.decided_at).is_finite().then_some(Hold::Whole);
    }
    let own = Period { days: c.days, min: c.min };
    let period = widened_of(c, group).unwrap_or(&own);
    let min = period.min?;
    // A choice from before `days` was stored names the age its bound amounted to.
    let days = period.days.unwrap_or_else(|| {
        let d = js_round((date_parse(&c.decided_at) - min) / DAY_MS);
        if d.is_nan() { f64::NAN } else { d.max(1.0) }
    });
    Some(Hold::Older(days))
}

fn rows(cx: &Context) -> Jv {
    let Some(c) = in_force(cx) else { return Jv::Arr(Vec::new()) };
    let fetching = c.fetching.clone().unwrap_or_default();
    let mut out = Vec::new();
    for id in selectable() {
        let mut row = Jv::obj();
        row.set("id", Jv::s(id));
        if has(&fetching, id) {
            row.set("state", Jv::s("fetching"));
        } else {
            match hold_of(&c, id) {
                None => continue,
                Some(Hold::Whole) => row.set("state", Jv::s("whole")),
                Some(Hold::Older(days)) => {
                    row.set("state", Jv::s("older"));
                    row.set("days", Jv::Num(days));
                }
            }
        }
        out.push(Jv::Obj(row));
    }
    Jv::Arr(out)
}

fn floor(cx: &Context) -> Option<String> {
    read(cx, &keys::AREGOLAND_RESTORE_FLOOR).filter(|raw| !raw.is_empty() && !date_parse(&u16s(raw)).is_nan())
}

/// TS `requestRestoreFilter`.
fn request(cx: &Context) -> Option<Jv> {
    if phase(cx) != "chosen" {
        return None;
    }
    let ask = load_choice(cx).and_then(|c| c.fetch_ask).filter(|a| !a.is_empty());
    let own = in_force(cx).and_then(|c| filter_of(&c));
    let filter = match ask {
        Some(a) => {
            let mut o = match own {
                Some(Jv::Obj(o)) => o,
                _ => Jv::obj(),
            };
            o.set("ask", Jv::Str(a));
            Jv::Obj(o)
        }
        None => own?,
    };
    let Some(Jv::Obj(by)) = filter.get("minChangedAtByGroup") else { return Some(filter) };
    // A sender on an older state reads only `minChangedAtMs` — it carries the widest bound.
    let mut bounds = vec![num(filter.get("minChangedAtMs"))];
    bounds.extend(by.iter().map(|(_, b)| num(Some(b))));
    let widest = if bounds.iter().any(Option::is_none) { None } else { Some(bounds.iter().flatten().fold(f64::INFINITY, |a, b| a.min(*b))) };
    let Jv::Obj(mut o) = filter else { unreachable!() };
    match widest {
        Some(w) => o.set("minChangedAtMs", Jv::Num(w)),
        // `undefined`: `JSON.stringify` leaves the member out, and so does this.
        None => {
            if o.contains("minChangedAtMs") {
                let kept: Vec<(String, Jv)> = o.iter().filter(|(k, _)| *k != "minChangedAtMs").map(|(k, v)| (k.to_string(), v.clone())).collect();
                o = JsObject::new();
                for (k, v) in kept {
                    o.set(&k, v);
                }
            }
        }
    }
    Some(Jv::Obj(o))
}

// ── The drop check ──────────────────────────────────────────────────────────

/// JavaScript's `Number(v)` for a parsed value.
fn to_number(v: &Jv) -> f64 {
    crate::js::js_number(&v.to_value())
}

/// `a < b` for a number `a` and any value `b` (JavaScript's coercion).
fn less(a: f64, b: &Jv) -> bool {
    a < to_number(b)
}

/// TS `filterDropsEntry`.
pub(crate) fn drops(filter: &Jv, pot: &str, at: Option<f64>, kind: &str) -> Result<bool, CoreError> {
    let Some(at) = at.filter(|a| a.is_finite()) else { return Ok(false) };
    if !filter.truthy() {
        return Ok(false);
    }
    let group = group_for_pot(pot);
    if always(group) {
        return Ok(false);
    }
    let unticked = match filter.get("unticked") {
        None | Some(Jv::Null) => false,
        Some(Jv::Arr(a)) => a.iter().any(|x| x.is_str(group)),
        Some(Jv::Str(s)) => {
            let g = u16s(group);
            s.windows(g.len()).any(|w| w == g.as_slice())
        }
        Some(_) => return Err(type_error("filter.unticked?.includes is not a function")),
    };
    if unticked {
        if let Some(before) = filter.get("untickedBeforeMs").filter(|b| !matches!(b, Jv::Null)) {
            if less(at, before) {
                return Ok(true);
            }
        }
    }
    if kind != "full" {
        return Ok(false);
    }
    let by = filter.get("minChangedAtByGroup");
    let bound = match by {
        Some(b) if b.truthy() => match b {
            Jv::Obj(o) => o.get(group).or(filter.get("minChangedAtMs")),
            // An array holds no row name (only indices and `length`).
            Jv::Arr(_) => filter.get("minChangedAtMs"),
            _ => return Err(type_error(&format!("Cannot use 'in' operator to search for '{group}'"))),
        },
        _ => filter.get("minChangedAtMs"),
    };
    Ok(matches!(bound, Some(b) if !matches!(b, Jv::Null) && less(at, b)))
}

// ── The offers ──────────────────────────────────────────────────────────────

fn offers(cx: &Context) -> Vec<Jv> {
    let text = read(cx, &keys::AREGOLAND_RESTORE_OFFERS).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(all)) = Jv::parse(&text) else { return Vec::new() };
    all.into_iter()
        .filter(|o| o.truthy() && matches!(o.get("deviceId"), Some(Jv::Str(_))) && o.get("pots").is_some_and(|p| p.truthy() && matches!(p, Jv::Obj(_) | Jv::Arr(_))))
        .collect()
}

/// `a < b` for two values as JavaScript compares them (texts by code units).
fn js_lt(a: &Jv, b: &Jv) -> bool {
    match (a, b) {
        (Jv::Str(x), Jv::Str(y)) => x < y,
        _ => to_number(a) < to_number(b),
    }
}

/// TS `summarizeOffers`.
fn summary(list: &Jv, unnamed: &[u16]) -> Result<Jv, CoreError> {
    let offers = list.iterate()?;
    let pots_of = |o: &Jv| -> Result<Vec<(String, Jv)>, CoreError> {
        match o.prop("pots")? {
            None | Some(Jv::Null) => Err(type_error("Cannot convert undefined or null to object")),
            Some(p) => Ok(entries(p)),
        }
    };
    // The most per pot, in the order the pots first came.
    let mut max: Vec<(String, f64, f64)> = Vec::new();
    for o in &offers {
        for (pot, stat) in pots_of(o)? {
            if !stat.truthy() {
                continue;
            }
            let Some(Jv::Num(n)) = stat.get("n") else { continue };
            let bytes = stat.get("bytes").map_or(f64::NAN, to_number);
            let bytes = if bytes.is_nan() || bytes == 0.0 { 0.0 } else { bytes };
            match max.iter_mut().find(|(p, _, _)| *p == pot) {
                Some(cur) => {
                    if *n > cur.1 {
                        cur.1 = *n;
                        cur.2 = bytes;
                    }
                }
                None => max.push((pot, *n, bytes)),
            }
        }
    }
    struct Sum {
        items: f64,
        bytes: f64,
        devices: Vec<U16>,
        oldest: Option<Jv>,
    }
    let mut per: Vec<(&'static str, Sum)> = Vec::new();
    for (pot, n, bytes) in &max {
        let id = group_for_pot(pot);
        match per.iter_mut().find(|(g, _)| *g == id) {
            Some((_, s)) => {
                s.items += n;
                s.bytes += bytes;
            }
            None => per.push((id, Sum { items: 0.0 + n, bytes: 0.0 + bytes, devices: Vec::new(), oldest: None })),
        }
    }
    for o in &offers {
        let name: U16 = match o.prop("deviceName")? {
            None | Some(Jv::Null) => unnamed.to_vec(),
            Some(Jv::Str(s)) => {
                let t = trim(s);
                if t.is_empty() { unnamed.to_vec() } else { t.to_vec() }
            }
            Some(_) => return Err(type_error("offer.deviceName?.trim is not a function")),
        };
        if name.is_empty() {
            continue;
        }
        for (pot, stat) in pots_of(o)? {
            if !stat.truthy() || !stat.get("n").is_some_and(Jv::truthy) {
                continue;
            }
            let Some((_, s)) = per.iter_mut().find(|(g, _)| *g == group_for_pot(&pot)) else { continue };
            if !s.devices.contains(&name) {
                s.devices.push(name.clone());
            }
            if let Some(old) = stat.get("oldest").filter(|x| x.truthy()) {
                if s.oldest.as_ref().is_none_or(|cur| !cur.truthy() || js_lt(old, cur)) {
                    s.oldest = Some(old.clone());
                }
            }
        }
    }
    let mut out = Vec::new();
    for g in GROUPS {
        let mut row = Jv::obj();
        row.set("id", Jv::s(g.id));
        match per.iter().find(|(id, _)| *id == g.id) {
            Some((_, s)) => {
                row.set("items", Jv::Num(s.items));
                row.set("bytes", Jv::Num(s.bytes));
                row.set("devices", str_list(&s.devices));
                if let Some(o) = &s.oldest {
                    row.set("oldest", o.clone());
                }
            }
            None => {
                row.set("items", Jv::Num(0.0));
                row.set("bytes", Jv::Num(0.0));
                row.set("devices", Jv::Arr(Vec::new()));
            }
        }
        out.push(Jv::Obj(row));
    }
    Ok(Jv::Arr(out))
}

// ── The faces ───────────────────────────────────────────────────────────────

fn text_or_null(v: Option<Jv>) -> Value {
    v.map_or(Value::Null, |j| Value::String(j.text()))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Table => {
            let rows: Vec<Value> = GROUPS
                .iter()
                .map(|g| {
                    let mut o = serde_json::Map::new();
                    o.insert("id".into(), json!(g.id));
                    o.insert("always".into(), json!(g.always));
                    o.insert("pots".into(), json!(g.pots));
                    o.insert("prefixes".into(), json!(g.prefixes));
                    Value::Object(o)
                })
                .collect();
            json!({ "groups": rows })
        }
        Query::GroupFor { pots } => json!(pots.iter().map(|p| group_for_pot(p)).collect::<Vec<_>>()),
        Query::Phase => json!(phase(cx)),
        Query::Open => json!(phase(cx) == "pending"),
        Query::FetchPending => json!(phase(cx) == "chosen" && load_choice(cx).and_then(|c| c.fetch_ask).is_some_and(|a| !a.is_empty())),
        Query::Holds { pot } => json!(phase(cx) == "pending" && !always(group_for_pot(&pot))),
        Query::Choice => text_or_null(load_choice(cx).map(|c| choice_jv(&c))),
        Query::InForce => json!(in_force(cx).is_some()),
        Query::EndsFetch { answers, full } => {
            let ask = in_force(cx).and_then(|c| c.fetch_ask).filter(|a| !a.is_empty());
            json!(match (ask, answers) {
                (None, _) => true,
                (Some(_), None) => full,
                (Some(a), Some(Value::String(s))) => u16s(&s) == a,
                (Some(_), Some(_)) => false,
            })
        }
        Query::Active => text_or_null(in_force(cx).and_then(|c| filter_of(&c))),
        Query::Request => text_or_null(request(cx)),
        Query::Rows => Value::String(rows(cx).text()),
        Query::RowIds => {
            let ids: Vec<&str> = in_force(cx).map_or(Vec::new(), |c| selectable().filter(|g| hold_of(&c, g).is_some()).collect());
            json!(ids)
        }
        Query::Period => in_force(cx).and_then(|c| c.days).map_or(Value::Null, |d| json!(d)),
        Query::Floor => floor(cx).map_or(Value::Null, Value::String),
        Query::Offers => Value::String(Jv::Arr(offers(cx)).text()),
        Query::Summary { offers, unnamed } => {
            let list = Jv::parse(&offers).ok_or_else(|| CoreError::Format("restore: `offers` is no JSON text".into()))?;
            Value::String(summary(&list, &u16s(&unnamed))?.text())
        }
        Query::Drops { filter, pot, at, kind } => {
            let filter = Jv::parse(&filter).ok_or_else(|| CoreError::Format("restore: `filter` is no JSON text".into()))?;
            json!(drops(&filter, &pot, at, &kind)?)
        }
        Query::StateRequest { peer, force_full } => {
            if phase(cx) == "pending" {
                Value::Null
            } else {
                let since = if force_full { Value::Null } else { peer_seq_of(cx.store.as_ref(), &peer).to_value() };
                json!({ "since": since, "restore": text_or_null(request(cx)) })
            }
        }
        Query::ChangeGate { pot, at } => json!(change_gate(cx, &pot, at)?),
    })
}

/// 5985w: what the open question and the choice in force say about a
/// sibling's single change (1708 — also a change from before the choice that
/// a sibling's outbox hands over late; the period never speaks, `change`).
fn change_gate(cx: &Context, pot: &str, at: Option<f64>) -> Result<&'static str, CoreError> {
    if phase(cx) == "pending" && !always(group_for_pot(pot)) {
        return Ok("hold");
    }
    if let Some(filter) = in_force(cx).and_then(|c| filter_of(&c)) {
        if drops(&filter, pot, at, "change")? {
            return Ok("drop");
        }
    }
    Ok("take")
}

/// The answer and whether the web announces a change (`RESTORE_CHANGED_EVENT`).
fn done(ret: Value, announce: bool) -> Value {
    json!({ "ret": ret, "announce": announce })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let (phase_key, choice_key, floor_key, offers_key) =
        (&keys::AREGOLAND_RESTORE_PHASE, &keys::AREGOLAND_RESTORE_CHOICE, &keys::AREGOLAND_RESTORE_FLOOR, &keys::AREGOLAND_RESTORE_OFFERS);
    let out = match a {
        Action::Begin => {
            write(cx, phase_key, "pending");
            drop(cx, choice_key);
            drop(cx, offers_key);
            done(Value::Null, true)
        }
        Action::Save { groups, days, now } => {
            let min = days.map(|d| now - d * DAY_MS);
            let mut uniq: Vec<U16> = Vec::new();
            for g in &groups {
                let g = u16s(g);
                if !uniq.contains(&g) {
                    uniq.push(g);
                }
            }
            let choice = Choice { groups: uniq, days, min, decided_at: u16s(&js_iso(now)?), widened: None, fetching: None, fetch_ask: None };
            if !write(cx, choice_key, &choice_jv(&choice).text()) {
                return Ok((done(json!(false), true), true));
            }
            // Without chats „ab jetzt“ — whoever unticks chats wants no old history.
            let floor_ms = if has(&choice.groups, "chats") { min } else { Some(now) };
            let floored = match floor_ms {
                None => {
                    drop(cx, floor_key);
                    true
                }
                Some(ms) => write(cx, floor_key, &js_iso(ms)?),
            };
            if !floored {
                return Ok((done(json!(false), true), true));
            }
            done(json!(write(cx, phase_key, "chosen")), true)
        }
        Action::Complete => {
            if phase(cx) == "none" {
                return Ok((done(Value::Null, false), false));
            }
            if let Some(mut c) = load_choice(cx) {
                if c.fetching.as_ref().is_some_and(|f| !f.is_empty()) || c.fetch_ask.as_ref().is_some_and(|a| !a.is_empty()) {
                    c.fetching = None;
                    c.fetch_ask = None;
                    write(cx, choice_key, &choice_jv(&c).text());
                }
            }
            write(cx, phase_key, "done");
            drop(cx, offers_key);
            done(Value::Null, true)
        }
        Action::Widen { groups, days, now, ask } => {
            let Some(c) = in_force(cx) else { return Ok((done(json!(false), false), false)) };
            let bound = days.map(|d| now - d * DAY_MS);
            let mut ticked = Vec::new();
            for g in &c.groups {
                if !ticked.contains(g) {
                    ticked.push(g.clone());
                }
            }
            let mut widened = c.widened.clone().unwrap_or_default();
            let mut fetching = Vec::new();
            for g in c.fetching.iter().flatten() {
                if !fetching.contains(g) {
                    fetching.push(g.clone());
                }
            }
            for group in &groups {
                let Some(hold) = hold_of(&c, group) else { continue };
                let next = match hold {
                    Hold::Whole => Period { days, min: bound },
                    Hold::Older(_) => {
                        let cur = widened_of(&c, group).cloned().unwrap_or(Period { days: c.days, min: c.min });
                        let wider = match bound {
                            None => true,
                            Some(b) => cur.min.is_some_and(|m| b < m),
                        };
                        if wider { Period { days, min: bound } } else { cur }
                    }
                };
                widened.set(group, next);
                let g = u16s(group);
                if !ticked.contains(&g) {
                    ticked.push(g.clone());
                }
                if !fetching.contains(&g) {
                    fetching.push(g);
                }
            }
            let next = Choice { groups: ticked.clone(), widened: Some(widened.clone()), fetching: Some(fetching), fetch_ask: Some(u16s(&ask)), ..c };
            if !write(cx, choice_key, &choice_jv(&next).text()) {
                return Ok((done(json!(false), true), true));
            }
            // Chats fetched again: the floor widens with them, never narrows; no floor stays none.
            if groups.iter().any(|g| g == "chats") && has(&ticked, "chats") {
                let chats = widened.get("chats").and_then(|p| p.min);
                let next_floor = match (chats, floor(cx)) {
                    (Some(b), Some(cur)) => Some(b.min(date_parse(&u16s(&cur)))),
                    _ => None,
                };
                match next_floor {
                    None => drop(cx, floor_key),
                    Some(ms) => {
                        write(cx, floor_key, &js_iso(ms)?);
                    }
                }
            }
            done(json!(write(cx, phase_key, "chosen")), true)
        }
        Action::NoteOffer { offer } => {
            let offer = Jv::parse(&offer).ok_or_else(|| CoreError::Format("restore: `offer` is no JSON text".into()))?;
            let id = offer.get("deviceId").cloned().unwrap_or(Jv::Null);
            if !id.truthy() {
                return Ok((done(Value::Null, false), false));
            }
            let mut list: Vec<Jv> = offers(cx).into_iter().filter(|o| !o.get("deviceId").is_some_and(|d| d.strict_eq(&id))).collect();
            list.push(offer);
            let from = list.len().saturating_sub(MAX_OFFERS);
            write(cx, offers_key, &Jv::Arr(list[from..].to_vec()).text());
            done(Value::Null, true)
        }
    };
    Ok((out, true))
}
