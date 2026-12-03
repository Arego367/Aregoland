//! „Mahlzeiten teilen" (0.1.106), the receiver's side, moved from
//! `src/app/lib/meal-suggestions.ts` (3642aa). Settings › Kochen ›
//! Mahlzeiten › „Mit Familie teilen" sends my meals with their times to Kreis
//! groups and contacts. Each receiver gets them as a suggestion for their
//! time blocks in Alltag — „Vorschlag von <Name>" — and decides for
//! themselves: „Übernehmen" lays one block „Essen" per meal, every day;
//! „Lassen" puts the card away.
//!
//! One package per suggestion (`meal_suggestion_post`, row
//! `meal-suggestion`), device to device over the pair rooms, never via the
//! server. The sender keeps nothing of it but the outbox entry; the receiver
//! keeps the suggestion and its decision in `aregoland_meal_suggestions`,
//! which travel to the receiver's own devices (pot `meal_suggestion`), so a
//! card answered on the phone is gone on the computer too. A newer suggestion
//! of the same person replaces the older one.
//!
//! What stays on the web: sending (the outbox event, the recipients from
//! the delivery index, the pending queue per line — the delivery stays where
//! it is), who may send (`isMealSuggestionSenderKnown`: contacts and groups),
//! the sync registration, the events, the id of a new suggestion (`rid()`),
//! and the time-block store itself (Alltag's; the adapter persists the plan
//! [`plan`] computes).
//!
//! **What the web answers.** Whether two device ids are one account
//! (`isSenderAccountProven`, card 4's rule over the contact book) and what
//! `Date.parse` makes of a stamp that is not in the form `toISOString`
//! writes: an action that needs one answers `{need: [...]}` — each entry a
//! `key`, the function `fn` (`accountProven`, `dateParse`) and its `args` as
//! JSON text (`null` = `undefined`) — and the adapter asks again with
//! `answers: {key: bool | number | null}`. The core asks exactly what the web
//! code evaluated, so nothing is asked that the code would not have asked.
//! Whether a stamp is acceptable or newer is the group areas' rule, read
//! here from the core (`cards::circle::stamp`, 2950c; 4928d — until then the
//! web answered it from `area-stamp.ts`).

use serde_json::{json, Value};

use super::jsx::{self, Lit};
use super::settings::is_time;
use crate::jsv::jv::{u16s, Jv};
use crate::doors::keys;
use crate::js::{iso, JsObject};
use crate::viewmodel::{Context, CoreError};

/// The receiver keeps at most this many suggestions (the newest).
const CAP: usize = 50;
/// A suggestion carries at most this many meals.
const MEALS_MAX: usize = 12;
const NAME_MAX: usize = 60;
const ID_MAX: usize = 128;
const BLOCK_PREFIX: &str = "shared-meal-";
/// How far ahead a stamp may lie: the group areas' tolerance
/// (`cards::circle::stamp::FUTURE_TOLERANCE_MS`, five minutes; a test
/// there holds both equal).
pub const STAMP_FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum SuggestionsAction {
    /// `applyReceivedMealSuggestion(incoming, sender)` (`op: "received"`,
    /// from a contact or co-member; the line proved the sender) and
    /// `applySyncedMealSuggestion(incoming)` (`op: "synced"`, from one of MY
    /// devices).
    /// `incoming` as JSON text, `None` = `undefined`. Answers `{need}` or
    /// `{ok, event, placed}` — `placed`: the stored suggestion the web mirrors
    /// to my other devices after a received one.
    Merge { received: bool, incoming: Option<String>, sender: Option<String>, answers: Vec<(String, Value)> },
    /// `decideMealSuggestion(id, decision)` after the web laid the blocks of a
    /// taken one: answers `{ok, record}`.
    Decide { id: Option<String>, decision: Option<String> },
}

#[derive(Debug, Clone)]
pub enum SuggestionsQuery {
    /// The stored list (`readLocalList`, JSON text).
    List,
    /// `readAll().find((s) => s.id === id)`: JSON text or `null`.
    Get { id: Option<String> },
    /// `openMealSuggestions()`: not answered yet, newest first (JSON text).
    Open,
    /// `cleanMeals(v)` (JSON text).
    Clean { meals: Option<String> },
    /// `buildMealSuggestion(meals, me)` with the adapter's `rid()` as `id`
    /// and `me.deviceId` / `me.name` as JSON text: JSON text or `null`.
    Build { meals: Option<String>, id: String, device_id: Option<String>, name: Option<String> },
    /// `suggestionBlocksPlan(current, suggestion)` (JSON text in and out).
    Plan { current: Option<String>, suggestion: Option<String> },
    /// `mealSuggestionRecipients` (4460ci): the candidate ids (the picked
    /// groups' members, then the picked contacts), my own device ids and each
    /// candidate's devices from the delivery index (`of`, in the same order),
    /// all JSON text: `{devices, persons}` as JSON text.
    Recipients { ids: Option<String>, own: Option<String>, of: Option<String> },
    /// `isMealSuggestionSenderKnown(sender)` (4460ci): the contacts' device
    /// ids and the chats (`isGroup`, the members' device ids) as JSON text;
    /// `{need}` until every account proof it reads is answered, then `{known}`.
    SenderKnown { sender: Option<String>, contacts: Option<String>, chats: Option<String>, answers: Vec<(String, Value)> },
    /// `removeMealSuggestionPending(room, id)` (4460ci): the line's waiting
    /// suggestions without `id` as JSON text, `null` = nothing to write.
    PendingRest { items: Option<String>, id: Option<String> },
    /// The pot's last-write anchor (4460ci): `s?.decidedAt || s?.sentAt || ""` as JSON text.
    Anchor { suggestion: Option<String> },
}

/// Why a merge stopped before its end.
enum Halt {
    /// The web must answer what [`Oracle::need`] holds first.
    Need,
    Err(CoreError),
}

impl From<CoreError> for Halt {
    fn from(e: CoreError) -> Halt {
        Halt::Err(e)
    }
}

/// The answers of the web, and what is still missing.
struct Oracle {
    answers: Vec<(String, Value)>,
    need: Vec<Value>,
    /// The clock the stamp rule reads (`Date.now()` of the web's call).
    now: f64,
}

impl Oracle {
    /// The answer to `f(args)`, or `None` (and it is asked for).
    fn answer(&mut self, f: &str, args: &[Option<&Jv>]) -> Option<Value> {
        let texts: Vec<Value> = args.iter().map(|a| jsx::text_or_null(*a)).collect();
        let key = Value::Array(std::iter::once(Value::String(f.into())).chain(texts.iter().cloned()).collect()).to_string();
        if let Some((_, v)) = self.answers.iter().find(|(k, _)| *k == key) {
            return Some(v.clone());
        }
        if !self.need.iter().any(|n| n["key"] == key.as_str()) {
            self.need.push(json!({ "key": key, "fn": f, "args": texts }));
        }
        None
    }

    /// A yes/no rule of the web, or `None` (asked for).
    fn try_ask(&mut self, f: &str, args: &[Option<&Jv>]) -> Option<bool> {
        self.answer(f, args).map(|v| v.as_bool().unwrap_or(false))
    }

    /// `Date.parse(s)`: the form the app writes read here, any other asked.
    fn date_parse(&mut self, s: &[u16]) -> Result<Option<f64>, Halt> {
        if let Some(ms) = crate::js::iso_form_ms(s) {
            return Ok(Some(ms));
        }
        match self.answer("dateParse", &[Some(&Jv::Str(s.to_vec()))]) {
            None => Err(Halt::Need),
            Some(v) => Ok(v.as_f64()),
        }
    }

    /// `isAcceptableAreaStamp(iso)` (`cards::circle::stamp::acceptable`):
    /// a non-empty text whose date is valid and at most five minutes ahead.
    fn stamp_ok(&mut self, v: Option<&Jv>) -> Result<bool, Halt> {
        Ok(self.stamp_at(v)?.is_some())
    }

    /// `areaStampMs`'s reading: the stamp's time, `None` when it is no
    /// acceptable stamp (which counts as the oldest, 0).
    fn stamp_at(&mut self, v: Option<&Jv>) -> Result<Option<f64>, Halt> {
        let Some(Jv::Str(s)) = v else { return Ok(None) };
        if s.is_empty() {
            return Ok(None);
        }
        let tol = STAMP_FUTURE_TOLERANCE_MS;
        Ok(self.date_parse(s)?.filter(|ms| ms.is_finite() && *ms <= self.now + tol))
    }

    /// `isAreaStampNewer(a, b)`: `a` acceptable and strictly later than `b`.
    fn stamp_newer(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> Result<bool, Halt> {
        let Some(at) = self.stamp_at(a)? else { return Ok(false) };
        Ok(at > self.stamp_at(b)?.unwrap_or(0.0))
    }

    /// `sameAccount(a, b)`: both set and equal, or proven one account.
    fn same_account(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> Option<bool> {
        if !jsx::truthy(a) || !jsx::truthy(b) {
            return Some(false);
        }
        if jsx::same(a, b) {
            return Some(true);
        }
        self.try_ask("accountProven", &[a, b])
    }
}

fn read_all(cx: &Context) -> Vec<Jv> {
    jsx::read_list(cx, &keys::AREGOLAND_MEAL_SUGGESTIONS)
}

/// `writeAll`: sorted by `sentAt` (oldest first), the newest [`CAP`] kept;
/// `true` = it lies there (stored, or on the shelf). The comparator reads
/// `sentAt` of a `null` entry and throws — on every list of two or more,
/// since the sort compares each element at least once.
fn write_all(cx: &Context, list: Vec<Jv>) -> Result<bool, CoreError> {
    if list.len() >= 2 && list.iter().any(|s| matches!(s, Jv::Null)) {
        return Err(jsx::type_err());
    }
    let mut sorted = list;
    // `(a, b) => (a.sentAt < b.sentAt ? -1 : 1)`
    jsx::v8_sort(&mut sorted, &mut |a, b| jsx::lt(jsx::get(Some(a), "sentAt"), jsx::get(Some(b), "sentAt")));
    let keep = sorted.len().saturating_sub(CAP);
    let text = Jv::Arr(sorted.split_off(keep)).text();
    Ok(jsx::place(cx, &keys::AREGOLAND_MEAL_SUGGESTIONS, &text))
}

/// `list.findIndex((s) => s.id === id)` — a `null` before the match throws.
fn find_index(list: &[Jv], id: Option<&Jv>) -> Result<Option<usize>, CoreError> {
    for (i, s) in list.iter().enumerate() {
        if jsx::same(jsx::prop(Some(s), "id")?, id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `cleanMeals(v)`: the meals as they travel — named, with a time span; the
/// rest is left out, at most [`MEALS_MAX`].
pub fn clean_meals(v: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Arr(items)) = v else { return Vec::new() };
    let mut out = Vec::new();
    for m in items {
        if !matches!(m, Jv::Obj(_) | Jv::Arr(_)) {
            continue;
        }
        let name = match jsx::get(Some(m), "name") {
            Some(Jv::Str(n)) => {
                let t = jsx::trim(n);
                t[..t.len().min(NAME_MAX)].to_vec()
            }
            _ => Vec::new(),
        };
        let time = |k: &str| match jsx::get(Some(m), k) {
            Some(Jv::Str(t)) => t.clone(),
            _ => Vec::new(),
        };
        let (from, to) = (time("from"), time("to"));
        if name.is_empty() || !is_time(&from) || !is_time(&to) || from >= to {
            continue;
        }
        let mut o = JsObject::new();
        o.set("name", Jv::Str(name));
        o.set("from", Jv::Str(from));
        o.set("to", Jv::Str(to));
        out.push(Jv::Obj(o));
        if out.len() >= MEALS_MAX {
            break;
        }
    }
    out
}

/// What a merge did: `ok` (the web code's `true`), `event` (a change was
/// stored: the web fires `aregoland-meal-suggestions-changed`).
struct Merged {
    ok: bool,
    event: bool,
}

/// The pure merge, from a sender (`sender` given) or from my own device. A
/// suggestion only from its author; its content never changes; the decision
/// is last-write-wins and only from my own devices. A newer suggestion of the
/// same person replaces their older ones.
fn merge(cx: &Context, incoming: Option<&Jv>, sender: Option<&Jv>, o: &mut Oracle) -> Result<Merged, Halt> {
    let no = Merged { ok: false, event: false };
    let yes = Merged { ok: true, event: false };
    if !jsx::truthy(incoming) {
        return Ok(no);
    }
    let field = |k: &str| jsx::get(incoming, k);
    let id = field("id");
    if !jsx::as_str(id).is_some_and(|t| !t.is_empty() && t.len() <= ID_MAX) {
        return Ok(no);
    }
    let from = field("fromDeviceId");
    if !jsx::as_str(from).is_some_and(|t| !t.is_empty()) {
        return Ok(no);
    }
    if !o.stamp_ok(field("sentAt"))? {
        return Ok(no);
    }
    let from_sender = sender.is_some();
    if from_sender && !o.same_account(from, sender).ok_or(Halt::Need)? {
        return Ok(no);
    }
    let meals = clean_meals(field("meals"));
    if meals.is_empty() {
        return Ok(no);
    }
    let mut all = read_all(cx);
    if let Some(idx) = find_index(&all, id)? {
        if from_sender {
            return Ok(yes);
        }
        let local = all[idx].clone();
        if !jsx::truthy(field("decision")) || !o.stamp_newer(field("decidedAt"), jsx::get(Some(&local), "decidedAt"))? {
            return Ok(yes);
        }
        let mut next = Lit::new();
        next.spread(Some(&local));
        next.set("decision", Some(Jv::s(if field("decision").is_some_and(|d| d.is_str("taken")) { "taken" } else { "left" })));
        next.set("decidedAt", field("decidedAt").cloned());
        all[idx] = next.done();
        if !write_all(cx, all)? {
            return Ok(no);
        }
        return Ok(Merged { ok: true, event: true });
    }
    let sent_at = field("sentAt").cloned();
    let mut clean = Lit::new();
    clean.set("id", id.cloned()).set("fromDeviceId", from.cloned());
    if let Some(Jv::Str(n)) = field("fromName") {
        // `wireName(fromName.slice(0, 60))` — cut, not trimmed.
        clean.set("fromName", Some(Jv::Str(n[..n.len().min(NAME_MAX)].to_vec())));
    }
    clean.set("meals", Some(Jv::Arr(meals))).set("sentAt", sent_at.clone());
    let decision = field("decision");
    if !from_sender && decision.is_some_and(|d| d.is_str("taken") || d.is_str("left")) && o.stamp_ok(field("decidedAt"))? {
        clean.set("decision", decision.cloned()).set("decidedAt", field("decidedAt").cloned());
    }
    // `sameAccount(s.fromDeviceId, clean.fromDeviceId)` is the first test of
    // both filters below, for every entry: asked for all at once.
    let mut same = Vec::with_capacity(all.len());
    for s in &all {
        same.push(o.same_account(jsx::get(Some(s), "fromDeviceId"), from));
    }
    if same.iter().any(Option::is_none) {
        return Err(Halt::Need);
    }
    let same: Vec<bool> = same.into_iter().map(|x| x.unwrap_or(false)).collect();
    let open = |s: &Jv| !jsx::truthy(jsx::get(Some(s), "decision"));
    fn sent(s: &Jv) -> Option<&Jv> {
        jsx::get(Some(s), "sentAt")
    }
    // An older one of the same person stays answered as it was; an open older one gives way.
    let older: Vec<bool> = all.iter().zip(&same).map(|(s, &m)| m && jsx::lt(sent(s), sent_at.as_ref()) && open(s)).collect();
    let newer_open = all.iter().zip(&same).any(|(s, &m)| m && jsx::gt(sent(s), sent_at.as_ref()) && open(s));
    let mut next: Vec<Jv> = all.into_iter().zip(older).filter(|(_, old)| !old).map(|(s, _)| s).collect();
    let undecided = !jsx::truthy(clean.0.get("decision").and_then(Option::as_ref));
    if newer_open && undecided {
        clean.set("decision", Some(Jv::s("left"))).set("decidedAt", sent_at);
    }
    next.push(clean.done());
    if !write_all(cx, next)? {
        return Ok(no);
    }
    Ok(Merged { ok: true, event: true })
}

/// `suggestionBlocksPlan(current, suggestion)`: the blocks a taken suggestion
/// lays — one per meal, every day; per sender one set (a later suggestion of
/// the same person replaces its blocks), and a meal I already have as a block
/// exactly is not laid twice.
pub fn plan(current: Option<&Jv>, suggestion: Option<&Jv>) -> Result<Jv, CoreError> {
    let mut prefix = u16s(BLOCK_PREFIX);
    prefix.extend(jsx::to_js_string(jsx::prop(suggestion, "fromDeviceId")?));
    prefix.push(b'-' as u16);
    let Some(Jv::Arr(current)) = current else { return Err(jsx::type_err()) };
    let mut own = Vec::new();
    for b in current {
        let id = jsx::as_str(jsx::prop(Some(b), "id")?).ok_or_else(jsx::type_err)?;
        if !id.starts_with(&prefix) {
            own.push(b.clone());
        }
    }
    let Some(Jv::Arr(meals)) = jsx::get(suggestion, "meals") else { return Err(jsx::type_err()) };
    let mut added = Vec::new();
    for m in meals {
        let mut same = false;
        for b in &own {
            if jsx::same(jsx::get(Some(b), "name"), jsx::prop(Some(m), "name")?)
                && jsx::same(jsx::get(Some(b), "startTime"), jsx::get(Some(m), "from"))
                && jsx::same(jsx::get(Some(b), "endTime"), jsx::get(Some(m), "to"))
            {
                same = true;
                break;
            }
        }
        if same {
            continue;
        }
        let mut id = prefix.clone();
        id.extend(u16s(&added.len().to_string()));
        let mut block = Lit::new();
        block
            .set("id", Some(Jv::Str(id)))
            .set("name", jsx::prop(Some(m), "name")?.cloned())
            .set("daysOfWeek", Some(Jv::Arr((0..7).map(|d| Jv::Num(d as f64)).collect())))
            .set("startTime", jsx::get(Some(m), "from").cloned())
            .set("endTime", jsx::get(Some(m), "to").cloned())
            .set("isInterruptible", Some(Jv::Bool(true)))
            .set("priority", Some(Jv::Num(0.0)))
            .set("blockType", Some(Jv::s("meal")));
        added.push(block.done());
    }
    own.extend(added);
    Ok(Jv::Arr(own))
}

pub fn act(cx: &Context, a: SuggestionsAction) -> Result<Value, CoreError> {
    match a {
        SuggestionsAction::Merge { received, incoming, sender, answers } => {
            let incoming = jsx::parse_opt(incoming.as_deref())?;
            let sender = jsx::parse_opt(sender.as_deref())?;
            // From a contact: `if (!senderDeviceId) return false`.
            if received && !jsx::truthy(sender.as_ref()) {
                return Ok(json!({ "ok": false, "event": false, "placed": null }));
            }
            let mut o = Oracle { answers, need: Vec::new(), now: cx.clock.now() as f64 };
            let merged = match merge(cx, incoming.as_ref(), if received { sender.as_ref() } else { None }, &mut o) {
                Ok(m) => m,
                Err(Halt::Need) => return Ok(json!({ "need": o.need })),
                Err(Halt::Err(e)) => return Err(e),
            };
            // My other devices get it through the distributor too — one that
            // was off when it came.
            let placed = if received && merged.ok {
                let all = read_all(cx);
                find_index(&all, jsx::get(incoming.as_ref(), "id"))?.map(|i| all[i].text())
            } else {
                None
            };
            Ok(json!({ "ok": merged.ok, "event": merged.event, "placed": placed }))
        }
        SuggestionsAction::Decide { id, decision } => {
            let id = jsx::parse_opt(id.as_deref())?;
            let decision = jsx::parse_opt(decision.as_deref())?;
            let mut all = read_all(cx);
            let Some(idx) = find_index(&all, id.as_ref())? else { return Ok(json!({ "ok": false, "record": null })) };
            let mut next = Lit::new();
            next.spread(Some(&all[idx]));
            next.set("decision", decision).set("decidedAt", Some(Jv::s(&iso(cx.clock.now()))));
            let record = next.done();
            all[idx] = record.clone();
            if !write_all(cx, all)? {
                return Ok(json!({ "ok": false, "record": null }));
            }
            Ok(json!({ "ok": true, "record": record.text() }))
        }
    }
}

pub fn query(cx: &Context, q: SuggestionsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        SuggestionsQuery::List => Value::String(Jv::Arr(read_all(cx)).text()),
        SuggestionsQuery::Get { id } => {
            let id = jsx::parse_opt(id.as_deref())?;
            let all = read_all(cx);
            match find_index(&all, id.as_ref())? {
                Some(i) => Value::String(all[i].text()),
                None => Value::Null,
            }
        }
        SuggestionsQuery::Open => Value::String(Jv::Arr(open(cx)?).text()),
        SuggestionsQuery::Clean { meals } => Value::String(Jv::Arr(clean_meals(jsx::parse_opt(meals.as_deref())?.as_ref())).text()),
        SuggestionsQuery::Build { meals, id, device_id, name } => {
            let clean = clean_meals(jsx::parse_opt(meals.as_deref())?.as_ref());
            if clean.is_empty() {
                return Ok(Value::Null);
            }
            let mut s = Lit::new();
            s.set("id", Some(Jv::s(&id)))
                .set("fromDeviceId", jsx::parse_opt(device_id.as_deref())?)
                .set("fromName", jsx::parse_opt(name.as_deref())?)
                .set("meals", Some(Jv::Arr(clean)))
                .set("sentAt", Some(Jv::s(&iso(cx.clock.now()))));
            Value::String(s.done().text())
        }
        SuggestionsQuery::Plan { current, suggestion } => {
            Value::String(plan(jsx::parse_opt(current.as_deref())?.as_ref(), jsx::parse_opt(suggestion.as_deref())?.as_ref())?.text())
        }
        SuggestionsQuery::Recipients { ids, own, of } => {
            let p = |t: Option<String>| jsx::parse_opt(t.as_deref());
            recipients(p(ids)?.as_ref(), p(own)?.as_ref(), p(of)?.as_ref())?
        }
        SuggestionsQuery::SenderKnown { sender, contacts, chats, answers } => {
            let p = |t: Option<String>| jsx::parse_opt(t.as_deref());
            sender_known(p(sender)?.as_ref(), p(contacts)?.as_ref(), p(chats)?.as_ref(), answers)?
        }
        SuggestionsQuery::PendingRest { items, id } => {
            let items = jsx::parse_opt(items.as_deref())?;
            let id = jsx::parse_opt(id.as_deref())?;
            let all = list_of(items.as_ref())?;
            let mut rest = Vec::new();
            for s in &all {
                if !jsx::same(jsx::prop(Some(s), "id")?, id.as_ref()) {
                    rest.push(s.clone());
                }
            }
            if rest.len() == all.len() { Value::Null } else { Value::String(Jv::Arr(rest).text()) }
        }
        SuggestionsQuery::Anchor { suggestion } => {
            let s = jsx::parse_opt(suggestion.as_deref())?;
            let s = match &s {
                None | Some(Jv::Null) => None,
                x => x.as_ref(),
            };
            let at = [jsx::get(s, "decidedAt"), jsx::get(s, "sentAt")].into_iter().flatten().find(|v| v.truthy()).cloned();
            Value::String(at.unwrap_or_else(|| Jv::s("")).text())
        }
    })
}

/// An array's elements (`.filter`/`.some` throw on anything else).
fn list_of(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        _ => Err(jsx::type_err()),
    }
}

/// `mealSuggestionRecipients`: every device of every candidate, never mine;
/// a person is the sorted set of their devices, counted once.
fn recipients(ids: Option<&Jv>, own: Option<&Jv>, of: Option<&Jv>) -> Result<Value, CoreError> {
    let own = list_of(own)?;
    let of = list_of(of)?;
    let mine = |x: &Jv| own.iter().any(|o| o.strict_eq(x));
    let mut devices: Vec<Jv> = Vec::new();
    let mut people: Vec<Vec<u16>> = Vec::new();
    for (i, id) in list_of(ids)?.iter().enumerate() {
        if !id.truthy() || mine(id) {
            continue;
        }
        let all: Vec<Jv> = list_of(of.get(i))?.into_iter().filter(|d| !mine(d)).collect();
        if all.is_empty() {
            continue;
        }
        let mut names: Vec<Vec<u16>> = all.iter().map(|d| jsx::to_js_string(Some(d))).collect();
        names.sort();
        let person = names.join(&[b',' as u16][..]);
        if !people.contains(&person) {
            people.push(person);
        }
        for d in all {
            if !devices.iter().any(|x| x.strict_eq(&d)) {
                devices.push(d);
            }
        }
    }
    let mut o = JsObject::new();
    o.set("devices", Jv::Arr(devices));
    o.set("persons", Jv::Num(people.len() as f64));
    Ok(Value::String(Jv::Obj(o).text()))
}

/// `isMealSuggestionSenderKnown`: a contact, or a member of a group chat, of
/// one account with the sender. Every proof it reads is asked in one round.
fn sender_known(sender: Option<&Jv>, contacts: Option<&Jv>, chats: Option<&Jv>, answers: Vec<(String, Value)>) -> Result<Value, CoreError> {
    if !jsx::truthy(sender) {
        return Ok(json!({ "known": false }));
    }
    let mut o = Oracle { answers, need: Vec::new(), now: 0.0 };
    let mut candidates = list_of(contacts)?;
    for chat in list_of(chats)? {
        if jsx::truthy(jsx::prop(Some(&chat), "isGroup")?) {
            candidates.extend(list_of(jsx::prop(Some(&chat), "members")?)?);
        }
    }
    let mut asked = false;
    for c in &candidates {
        match o.same_account(Some(c), sender) {
            Some(true) => return Ok(json!({ "known": true })),
            Some(false) => {}
            None => asked = true,
        }
    }
    Ok(if asked { json!({ "need": o.need }) } else { json!({ "known": false }) })
}

/// `openMealSuggestions()`: the cards not answered yet, newest first.
pub fn open(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for s in read_all(cx) {
        if !jsx::truthy(jsx::prop(Some(&s), "decision")?) {
            out.push(s);
        }
    }
    // `(a, b) => (a.sentAt < b.sentAt ? 1 : -1)`: `a` sorts first unless it is older.
    jsx::v8_sort(&mut out, &mut |a, b| !jsx::lt(jsx::get(Some(a), "sentAt"), jsx::get(Some(b), "sentAt")));
    Ok(out)
}
