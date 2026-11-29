//! Stundenplan je Gruppe (11.31), moved from `src/app/lib/group-timetable.ts`
//! (4003a): one plan per child, shared with the group. Meant for the
//! PARENTS, not the teachers — the house timetable (6.40–6.45, `timetable.ts`)
//! is never touched from here. Travels only P2P to the group's members (like
//! the Pinnwand, „Wer bringt was" and the polls), lies locally, never on the
//! server (S2) — no index, no copy.
//!
//! A plan carries its TIME GRID (when the lessons lie) and its LESSONS (what
//! is in which row), beside them a picture with its weekdays (end time and
//! what to bring) and the house it was last copied from. Merge: ONE packet
//! carries the whole plan; the receiver merges PER FIELD (name, settings,
//! picture, house link, removal — each with its own stamp), PER GRID ROW,
//! PER LESSON and PER WEEKDAY by LWW. Nothing is deleted hard, rows and
//! lessons are `removed`-marked — else a straggler from an outbox would
//! bring a struck lesson back. Who may change a plan its creator sets
//! (5017: only the creator, chosen members, or all); only its creator's
//! account may remove it (2950c), and no plan changes its group by its id.
//!
//! What lives here: the record `aregoland_group_timetable` (read through the
//! shelf, written whole with the cap of 60, removal marks first, 2950c), the
//! readers, the own writers (create, rename, settings, grid, lesson, picture,
//! weekday, the copy from a house, a lesson and a plan removed), the merge
//! with the creator rule, the receipt's questions (refused / waits for the
//! creator), the record half of a group's clean-up, move and of a plan's
//! local drop — and this device's two records that never travel: the packed
//! ticks `aregoland_timetable_packed` (bound to the day the web hands in,
//! dropped on the first read of another day) and the chosen week
//! `aregoland_timetable_week` (only „B" is stored), both cleared with the
//! plans they belong to.
//!
//! What stays on the web (`group-timetable.ts`): the events (also the ticks'
//! event, which fires on every write of the ticks, stored or not), the ids
//! (`crypto.getRandomValues`: the plan's and the default grid's ids before
//! the core runs, a new lesson's through the ask loop's `rid` — only when the
//! web code drew one), the device's day (`heutigerTag()`, local time), the
//! pure view helpers over a plan the screen already holds (`wirksameQuelle`,
//! `planSlots`, `lessonsForDay`, `bringForDay`, … — as the poll's tallies),
//! the value builders with their ids (`defaultTimetableSlots`,
//! `neueRasterZeile`), the distributor's pot with its stamp
//! (`timetableStamp`), the announce with its mirror and send event, the
//! pending queues per line, and who is a member of the group
//! (`isTimetableSenderMember`, group store + account proof).

use serde_json::{json, Value};

use super::area::{self, AreaStore};
use super::ask::{Ask, Run};
use super::stamp;
use crate::cards::cooking::jsx::{self, Lit};
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

/// The cap; trimmed first are removed plans (2950c).
const CAP: usize = 60;
/// What `incoming.name.slice(0, 200)` keeps.
const NAME_MAX: usize = 200;

// Bounds of a plan (4003c, CEO): what a reader takes from another device and
// what the own writers store, in UTF-16 units. A plan whose id, group id or
// creator is over-long, or that carries more rows or lessons than the caps,
// is refused whole; an over-long row, lesson or weekday is dropped, as is an
// over-long thing to bring. The own writers cut texts (a typed lesson is
// never lost) and refuse (`null`) only where a list would grow past its cap.
/// Ids: the plan, its group, its creator, rows, lessons, a row a lesson
/// lies in, the picture's attachment, the house of a house link.
const ID_MAX: usize = area::ID_MAX;
/// Subject, label, room, teacher, substitute teacher and room, house name,
/// picture name.
const TEXT_MAX: usize = 200;
/// A lesson's status note.
const NOTE_MAX: usize = 500;
/// Times: a row's from / to, a weekday's end.
const TIME_MAX: usize = 16;
/// A picture's MIME type (must start with `image/`).
const MIME_MAX: usize = 100;
/// Grid rows of a plan that are not removed.
const SLOTS_MAX: usize = 40;
/// Lessons of a plan that are not removed.
const LESSONS_MAX: usize = 400;
/// What a received plan may carry at all, removal marks included: four
/// times the live caps, so a plan used for years keeps travelling while a
/// flood of marks is still refused.
const SLOTS_RAW_MAX: usize = 4 * SLOTS_MAX;
const LESSONS_RAW_MAX: usize = 4 * LESSONS_MAX;
/// Things to bring per lesson or weekday, and the length of each.
const BRING_MAX: usize = 30;
const BRING_ITEM_MAX: usize = 100;
/// Subjects of a plan that are not removed (4123), and what a received plan
/// may carry at all.
const SUBJECTS_MAX: usize = 60;
const SUBJECTS_RAW_MAX: usize = 4 * SUBJECTS_MAX;
/// A subject's symbol: one emoji, with its joiners and variation marks.
const SYMBOL_MAX: usize = 16;
/// A subject's colour: one of the palette's eight tones (0.1.42) — or, since
/// 4316, a free colour `#RRGGBB` (upper case) from the colour row.
const TONES: [&str; 8] = ["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];
/// The Monday of a week anchor, `YYYY-MM-DD`.
const DAY_LEN: usize = 10;
// 4234 (Stundenplan Fassung 3): the times as a chain, free days, sick days,
// links. Bounds as above, in UTF-16 units.
/// A row's own minutes (a break's), the length of one lesson.
const MINUTES_MAX: f64 = 240.0;
/// A link's address.
const URL_MAX: usize = 2000;
/// Links at the plan that are not removed, and what a received plan may
/// carry at all; links at one subject.
const LINKS_MAX: usize = 20;
const LINKS_RAW_MAX: usize = 4 * LINKS_MAX;
const SUBJECT_LINKS_MAX: usize = 10;
/// Photos at one subject (5265: the school book, the workbook) — each a
/// reference `{ attachmentId, mime }`, the blob travels apart (11.20).
const SUBJECT_PHOTOS_MAX: usize = 6;
/// Own free days (holidays, single days) that are not removed, and raw.
const FREE_DAYS_MAX: usize = 100;
const FREE_DAYS_RAW_MAX: usize = 4 * FREE_DAYS_MAX;
/// Public holidays turned back into school days, kept per date.
const SCHOOL_DAYS_MAX: usize = 200;
/// School-holiday spans (5185) turned into school („Doch Schule") or free
/// again, kept per span by its first day.
const SCHOOL_BREAKS_MAX: usize = 100;
/// Sick days, kept per date — the newest dates stay.
const SICK_DAYS_MAX: usize = 60;
// 5017: who may change a plan. `editMode` „creator" (also when it is
// missing — every plan from before 5017), „chosen" (the creator and
// `editors`, device ids of the group's members) or „all"; `editUpdatedAt`
// its own LWW stamp. Only the creator's account sets it.
const EDIT_MODES: [&str; 3] = ["creator", "chosen", "all"];
/// Members named in `editors`.
const EDITORS_MAX: usize = 200;
/// The German states whose public holidays the device computes (4234);
/// `""` = none.
use super::holidays::STATES;

fn store() -> AreaStore {
    AreaStore { key: keys::AREGOLAND_GROUP_TIMETABLE, cap: CAP, mark_stamp: "deletedAt" }
}

const PACKED: LocalKey = keys::AREGOLAND_TIMETABLE_PACKED;
const WEEK: LocalKey = keys::AREGOLAND_TIMETABLE_WEEK;
/// The view per plan (4013g): `pictures` or `week`; the timeline is stored as nothing.
const VIEW: LocalKey = keys::AREGOLAND_TIMETABLE_VIEW;

#[derive(Debug, Clone)]
pub enum TimetableQuery {
    /// `readAll()` (JSON text) — the distributor's state and backfill.
    List,
    /// `GERMAN_STATES` (4460d, [`super::holidays`]).
    States,
    /// `easterSunday(year)`.
    Easter { year: Value },
    /// `publicHolidays(state, year)`.
    Holidays { state: Value, year: Value },
    /// `loadTimetablePlans(groupId)` (JSON text).
    Load { group_id: String },
    /// `timetablePlanCount(groupId)`.
    Count { group_id: String },
    /// `isTimetablePlanRefused(incoming, sender)`. `sender` (5017): a
    /// member who may not change the plan is refused too.
    Refused { incoming: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// `isTimetableStoreFull(incoming)` (4003c): a new plan meets a store
    /// whose visible plans fill the cap.
    Full { incoming: Option<String> },
    /// `timetablePlanWaitsForCreator(incoming, sender)`.
    Waits { incoming: Option<String>, sender: String, answers: Option<Value> },
    /// `chosenTimetableWeek(planId)`: `"A"`/`"B"` — own members only (4003c).
    Week { plan_id: String },
    /// `timetableView(planId)` (4013g).
    View { plan_id: String },
    /// `timetableEntriesFromText(text, today, taken)` (5186): the entries a
    /// school's PDF names — `super::timetable_text::found`. `taken` is JSON
    /// text of `[{ from, to, free }]`, what already stands in the plan.
    FromText { text: String, today: String, taken: Option<String> },
}

/// Values from the web marked „JSON text" are `JSON.stringify` of the
/// caller's value (`None` = `undefined`).
#[derive(Debug, Clone)]
pub enum TimetableAction {
    /// `createTimetablePlan` with the adapter's values: the plan's id (drawn
    /// first), `opts?.slots ?? defaultTimetableSlots()` (JSON text, drawn
    /// after), `opts?.alternating === true`, `me.deviceId` (JSON text).
    /// `weekAnchor` (4123, JSON text): which week the creation week is.
    /// `chain` (4234, JSON text): the head of the chain the grid was laid by.
    Create { group_id: String, name: String, device_id: Option<String>, alternating: bool, slots: Option<String>, week_anchor: Option<String>, chain: Option<String>, id: String, answers: Option<Value> },
    /// `renameTimetablePlan(planId, name)`.
    Rename { plan_id: String, name: String, answers: Option<Value> },
    /// `setTimetableSettings(planId, patch)` (patch JSON text).
    Settings { plan_id: String, patch: Option<String>, answers: Option<Value> },
    /// `setTimetableSlots(planId, slots, chain)` (slots JSON text; `chain`
    /// (4234, JSON text): `{ start, lessonMinutes }`, the head of the chain).
    Slots { plan_id: String, slots: Option<String>, chain: Option<String>, answers: Option<Value> },
    /// `setTimetableHolidays(planId, state)` (4234): whose public holidays.
    Holidays { plan_id: String, state: String, answers: Option<Value> },
    /// `setTimetableSchoolDay(planId, date, school)` (4234): a public holiday
    /// that is a school day after all (or free again).
    SchoolDay { plan_id: String, date: String, school: bool, answers: Option<Value> },
    /// `setTimetableSchoolBreak(planId, from, school)` (5185): a span of the
    /// state's school holidays, by its first day, that is school after all
    /// (or free again) — for the whole span.
    SchoolBreak { plan_id: String, from: String, school: bool, answers: Option<Value> },
    /// `setTimetableSick(planId, date, sick)` (4234).
    Sick { plan_id: String, date: String, sick: bool, answers: Option<Value> },
    /// `setTimetableFreeDay(planId, day)` (4234, JSON text): an own free day
    /// set, or `{ id, removed: true }`.
    FreeDay { plan_id: String, day: Option<String>, answers: Option<Value> },
    /// `setTimetableLink(planId, link)` (4234, JSON text): a link at the plan
    /// set, or `{ id, removed: true }`.
    Link { plan_id: String, link: Option<String>, answers: Option<Value> },
    /// `setTimetableSubject(planId, subject, renameFrom)` (4123; subject JSON
    /// text with the id the web drew, `renameFrom` the name it had).
    Subject { plan_id: String, subject: Option<String>, rename_from: Option<String>, answers: Option<Value> },
    /// `setTimetableLesson(planId, lesson, opts)` (lesson JSON text,
    /// `!!opts?.applyToSubject`). A new lesson's id is asked (`rid`, `tl`).
    Lesson { plan_id: String, lesson: Option<String>, apply_to_subject: bool, answers: Option<Value> },
    /// `setTimetableImage(planId, image)` (image JSON text).
    Image { plan_id: String, image: Option<String>, answers: Option<Value> },
    /// `setTimetableDay(planId, weekday, patch)` (both JSON text).
    Day { plan_id: String, weekday: Option<String>, patch: Option<String>, answers: Option<Value> },
    /// `applyTimetableFromSpace(planId, link, lessons)` (both JSON text).
    Space { plan_id: String, link: Option<String>, lessons: Option<String>, answers: Option<Value> },
    /// `removeTimetableLesson(planId, lessonId)`.
    RemoveLesson { plan_id: String, lesson_id: String, answers: Option<Value> },
    /// `removeTimetablePlan(planId)`.
    Remove { plan_id: String, answers: Option<Value> },
    /// `setTimetableEditors(planId, mode, editors)` (5017): who may change
    /// the plan — `mode` one of [`EDIT_MODES`], `editors` JSON text (device
    /// ids, kept only for „chosen").
    Editors { plan_id: String, mode: String, editors: Option<String>, answers: Option<Value> },
    /// `applyReceivedTimetablePlan(incoming, sender)` (`sender` set) and
    /// `applySyncedTimetablePlan(incoming)` (absent).
    Merge { incoming: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// The record half of `removeGroupTimetableLocal(groupId)`, with the
    /// ticks and chosen weeks of the plans that go (`day`: `heutigerTag()`).
    RemoveGroup { group_id: String, day: String, answers: Option<Value> },
    /// The record half of `moveGroupTimetableLocal(from, to)`.
    Move { from: String, to: String, answers: Option<Value> },
    /// `dropTimetablePlanLocal(id)` — a removal note from my own device (id
    /// JSON text).
    Drop { id: Option<String>, day: String, answers: Option<Value> },
    /// `packedToday(planId)` — an action: reading the ticks of another day
    /// drops them.
    Packed { plan_id: String, day: String },
    /// `setPacked(planId, item, packed)`.
    SetPacked { plan_id: String, item: String, packed: bool, day: String },
    /// `setChosenTimetableWeek(planId, week)`.
    SetWeek { plan_id: String, week: String },
    /// `setTimetableView(planId, view)` (4013g).
    SetView { plan_id: String, view: String },
    /// `forgetViews(ids)` (4013g).
    ForgetViews { ids: Vec<String> },
}

impl TimetableQuery {
    pub fn parse(v: Value) -> Result<TimetableQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "timetable question")?;
        let q = match q.as_str() {
            "list" => TimetableQuery::List,
            "states" => TimetableQuery::States,
            "easter" => TimetableQuery::Easter { year: m.value("year").unwrap_or(Value::Null) },
            "holidays" => TimetableQuery::Holidays { state: m.value("state").unwrap_or(Value::Null), year: m.value("year").unwrap_or(Value::Null) },
            "load" => TimetableQuery::Load { group_id: m.string("groupId")? },
            "count" => TimetableQuery::Count { group_id: m.string("groupId")? },
            "refused" => TimetableQuery::Refused { incoming: m.opt_string("incoming")?, sender: m.opt_string("sender")?, answers: m.value("answers") },
            "full" => TimetableQuery::Full { incoming: m.opt_string("incoming")? },
            "waits" => TimetableQuery::Waits { incoming: m.opt_string("incoming")?, sender: m.string("sender")?, answers: m.value("answers") },
            "week" => TimetableQuery::Week { plan_id: m.string("planId")? },
            "view" => TimetableQuery::View { plan_id: m.string("planId")? },
            "fromText" => TimetableQuery::FromText { text: m.string("text")?, today: m.string("today")?, taken: m.opt_string("taken")? },
            other => return Err(format!("timetable question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl TimetableAction {
    pub fn parse(v: Value) -> Result<TimetableAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "timetable action")?;
        let a = match op.as_str() {
            "create" => TimetableAction::Create {
                group_id: m.string("groupId")?,
                name: m.string("name")?,
                device_id: m.opt_string("deviceId")?,
                alternating: m.bool("alternating")?,
                slots: m.opt_string("slots")?,
                week_anchor: m.opt_string("weekAnchor")?,
                chain: m.opt_string("chain")?,
                id: m.string("id")?,
                answers: m.value("answers"),
            },
            "rename" => TimetableAction::Rename { plan_id: m.string("planId")?, name: m.string("name")?, answers: m.value("answers") },
            "settings" => TimetableAction::Settings { plan_id: m.string("planId")?, patch: m.opt_string("patch")?, answers: m.value("answers") },
            "slots" => TimetableAction::Slots { plan_id: m.string("planId")?, slots: m.opt_string("slots")?, chain: m.opt_string("chain")?, answers: m.value("answers") },
            "holidays" => TimetableAction::Holidays { plan_id: m.string("planId")?, state: m.string("state")?, answers: m.value("answers") },
            "schoolDay" => TimetableAction::SchoolDay { plan_id: m.string("planId")?, date: m.string("date")?, school: m.bool("school")?, answers: m.value("answers") },
            "schoolBreak" => TimetableAction::SchoolBreak { plan_id: m.string("planId")?, from: m.string("from")?, school: m.bool("school")?, answers: m.value("answers") },
            "sick" => TimetableAction::Sick { plan_id: m.string("planId")?, date: m.string("date")?, sick: m.bool("sick")?, answers: m.value("answers") },
            "freeDay" => TimetableAction::FreeDay { plan_id: m.string("planId")?, day: m.opt_string("day")?, answers: m.value("answers") },
            "link" => TimetableAction::Link { plan_id: m.string("planId")?, link: m.opt_string("link")?, answers: m.value("answers") },
            "subject" => TimetableAction::Subject {
                plan_id: m.string("planId")?,
                subject: m.opt_string("subject")?,
                rename_from: m.opt_string("renameFrom")?,
                answers: m.value("answers"),
            },
            "lesson" => TimetableAction::Lesson {
                plan_id: m.string("planId")?,
                lesson: m.opt_string("lesson")?,
                apply_to_subject: m.bool("applyToSubject")?,
                answers: m.value("answers"),
            },
            "image" => TimetableAction::Image { plan_id: m.string("planId")?, image: m.opt_string("image")?, answers: m.value("answers") },
            "day" => TimetableAction::Day { plan_id: m.string("planId")?, weekday: m.opt_string("weekday")?, patch: m.opt_string("patch")?, answers: m.value("answers") },
            "space" => TimetableAction::Space { plan_id: m.string("planId")?, link: m.opt_string("link")?, lessons: m.opt_string("lessons")?, answers: m.value("answers") },
            "removeLesson" => TimetableAction::RemoveLesson { plan_id: m.string("planId")?, lesson_id: m.string("lessonId")?, answers: m.value("answers") },
            "remove" => TimetableAction::Remove { plan_id: m.string("planId")?, answers: m.value("answers") },
            "editors" => TimetableAction::Editors { plan_id: m.string("planId")?, mode: m.string("mode")?, editors: m.opt_string("editors")?, answers: m.value("answers") },
            "merge" => TimetableAction::Merge { incoming: m.opt_string("incoming")?, sender: m.opt_string("sender")?, answers: m.value("answers") },
            "removeGroup" => TimetableAction::RemoveGroup { group_id: m.string("groupId")?, day: m.string("day")?, answers: m.value("answers") },
            "move" => TimetableAction::Move { from: m.string("from")?, to: m.string("to")?, answers: m.value("answers") },
            "drop" => TimetableAction::Drop { id: m.opt_string("id")?, day: m.string("day")?, answers: m.value("answers") },
            // These ask nothing; `answers` (the adapter's ask loop sends it) is taken and left.
            "packed" => TimetableAction::Packed { plan_id: m.string("planId")?, day: m.string("day")? },
            "setPacked" => TimetableAction::SetPacked { plan_id: m.string("planId")?, item: m.string("item")?, packed: m.bool("packed")?, day: m.string("day")? },
            "setWeek" => TimetableAction::SetWeek { plan_id: m.string("planId")?, week: m.string("week")? },
            "setView" => TimetableAction::SetView { plan_id: m.string("planId")?, view: m.string("view")? },
            "forgetViews" => TimetableAction::ForgetViews {
                ids: match m.value("ids") {
                    Some(Value::Array(a)) => a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
                    _ => return Err("timetable action: `ids` is no list of texts".into()),
                },
            },
            other => return Err(format!("timetable action: unknown variant `{other}`")),
        };
        if matches!(a, TimetableAction::Packed { .. } | TimetableAction::SetPacked { .. } | TimetableAction::SetWeek { .. } | TimetableAction::SetView { .. } | TimetableAction::ForgetViews { .. }) {
            let _ = m.value("answers");
        }
        m.done()?;
        Ok(a)
    }
}

fn now_of(cx: &Context) -> f64 {
    cx.clock.now() as f64
}

fn iso_now(now: f64) -> Jv {
    Jv::s(&crate::js::iso(now as i64))
}

// ── JavaScript the web code leaned on ───────────────────────────────────────

/// `x.<k>` of a member that must be an array (`slots`, `lessons`, a caller's
/// list): the array, else the `TypeError` of calling `filter` / `map` /
/// `find` on what is there.
fn arr<'a>(v: Option<&'a Jv>, k: &str) -> Result<&'a [Jv], CoreError> {
    match jsx::prop(v, k)? {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(jsx::type_err()),
    }
}

/// A value that must be an array (`lessons.filter`, `slots.map`).
fn list(v: Option<&Jv>) -> Result<&[Jv], CoreError> {
    match v {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(jsx::type_err()),
    }
}

fn nullish(v: Option<&Jv>) -> bool {
    matches!(v, None | Some(Jv::Null))
}

/// `a ?? b`.
fn or<'a>(a: Option<&'a Jv>, b: Option<&'a Jv>) -> Option<&'a Jv> {
    if nullish(a) { b } else { a }
}

/// `vonHerkunft(x, h)`: `(x.src ?? "own") === h` (throws on `null`).
fn origin_is(x: &Jv, h: &str) -> Result<bool, CoreError> {
    let src = jsx::prop(Some(x), "src")?;
    Ok(if nullish(src) { h == "own" } else { src.is_some_and(|s| s.is_str(h)) })
}

fn own(x: &Jv) -> Result<bool, CoreError> {
    origin_is(x, "own")
}

/// `v.trim()`: a string trimmed; anything else throws.
fn trim_req(v: Option<&Jv>) -> Result<Vec<u16>, CoreError> {
    match v {
        Some(Jv::Str(s)) => Ok(text::trim(s).to_vec()),
        _ => Err(jsx::type_err()),
    }
}

/// `v?.trim() || undefined`.
fn opt_trim(v: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    if nullish(v) {
        return Ok(None);
    }
    let t = trim_req(v)?;
    Ok((!t.is_empty()).then_some(Jv::Str(t)))
}

/// `(v ?? []).map((b) => b.trim()).filter(Boolean)` — each thing cut at
/// [`BRING_ITEM_MAX`], the list at [`BRING_MAX`] (4003c).
fn bring_list(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    if nullish(v) {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for b in list(v)? {
        let t = trim_req(Some(b))?;
        if !t.is_empty() && out.len() < BRING_MAX {
            out.push(area::cut(&t, BRING_ITEM_MAX));
        }
    }
    Ok(out)
}

/// A text the own writer stores, cut at `max` (4003c); anything else as it is.
fn cut_text(v: Option<Jv>, max: usize) -> Option<Jv> {
    match v {
        Some(Jv::Str(s)) => Some(area::cut(&s, max)),
        other => other,
    }
}

/// A string no longer than `max` units.
fn short(v: Option<&Jv>, max: usize) -> bool {
    matches!(v, Some(Jv::Str(s)) if s.len() <= max)
}

/// A text member that, when it is a string, is no longer than `max`.
fn fits(v: Option<&Jv>, max: usize) -> bool {
    !matches!(v, Some(Jv::Str(s)) if s.len() > max)
}

/// A picture's MIME type: a string of at most [`MIME_MAX`] units starting
/// with `image/`, else `image/jpeg` (4003c).
fn image_mime(v: Option<&Jv>) -> Jv {
    match v {
        Some(m @ Jv::Str(s)) if s.len() <= MIME_MAX && s.starts_with(&u16s("image/")) => m.clone(),
        _ => Jv::s("image/jpeg"),
    }
}

/// A picture's or house's name: trimmed, cut at [`TEXT_MAX`], `—` when empty.
fn shown_name(t: &[u16]) -> Jv {
    let t = text::trim(t);
    if t.is_empty() { Jv::s("—") } else { area::cut(t, TEXT_MAX) }
}

/// `Array.isArray(v) ? v.length : 0`.
fn arr_len(v: Option<&Jv>) -> usize {
    match v {
        Some(Jv::Arr(a)) => a.len(),
        _ => 0,
    }
}

/// The pieces of a list that are not removed (`!x?.removed`).
fn live(list: &[Jv]) -> usize {
    list.iter().filter(|x| !jsx::truthy(jsx::get(Some(x), "removed"))).count()
}

/// `live` of a member that is an array, `0` otherwise.
fn live_of(v: Option<&Jv>) -> usize {
    match v {
        Some(Jv::Arr(a)) => live(a),
        _ => 0,
    }
}

/// A received plan the bounds refuse whole (4003c): an over-long id, group
/// id or creator, more live grid rows or lessons than the caps, or more
/// pieces at all (marks included) than the raw caps. Sending it again
/// changes nothing.
fn out_of_bounds(inc: Option<&Jv>) -> bool {
    let f = |k: &str| jsx::get(inc, k);
    !fits(f("id"), ID_MAX)
        || !fits(f("groupId"), ID_MAX)
        || !fits(f("createdBy"), ID_MAX)
        || live_of(f("slots")) > SLOTS_MAX
        || live_of(f("lessons")) > LESSONS_MAX
        || arr_len(f("slots")) > SLOTS_RAW_MAX
        || arr_len(f("lessons")) > LESSONS_RAW_MAX
        || live_of(f("subjects")) > SUBJECTS_MAX
        || arr_len(f("subjects")) > SUBJECTS_RAW_MAX
        || live_of(f("freeDays")) > FREE_DAYS_MAX
        || arr_len(f("freeDays")) > FREE_DAYS_RAW_MAX
        || live_of(f("links")) > LINKS_MAX
        || arr_len(f("links")) > LINKS_RAW_MAX
        || arr_len(f("schoolDays")) > SCHOOL_DAYS_MAX
        || arr_len(f("schoolBreaks")) > SCHOOL_BREAKS_MAX
        || arr_len(f("sickDays")) > SICK_DAYS_MAX
}

/// The visible (not removed) plans fill the store: a NEW plan is not taken,
/// none of mine is pushed out for it (4003c).
fn full(list: &[Jv]) -> bool {
    list.iter().filter(|p| !area::marked(p)).count() >= CAP
}

/// `Number.isInteger(v)`.
fn is_integer(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Num(n)) if n.is_finite() && n.trunc() == *n)
}

/// `Number.isInteger(v) && v >= lo && v <= hi`.
fn int_in(v: Option<&Jv>, lo: f64, hi: f64) -> bool {
    is_integer(v) && matches!(v, Some(Jv::Num(n)) if *n >= lo && *n <= hi)
}

/// `new Set(xs).has(x)` (SameValueZero; the values come from JSON, so `===`,
/// `undefined` matching `undefined`).
fn has(set: &[Option<Jv>], x: Option<&Jv>) -> bool {
    set.iter().any(|s| jsx::same(s.as_ref(), x))
}

/// A `Map` keyed by SameValueZero, in insertion order.
struct KeyMap(Vec<(Option<Jv>, Jv)>);

impl KeyMap {
    fn pos(&self, k: Option<&Jv>) -> Option<usize> {
        self.0.iter().position(|(x, _)| jsx::same(x.as_ref(), k))
    }
    fn get(&self, k: Option<&Jv>) -> Option<&Jv> {
        self.pos(k).map(|i| &self.0[i].1)
    }
    fn set(&mut self, k: Option<&Jv>, v: Jv) {
        match self.pos(k) {
            Some(i) => self.0[i].1 = v,
            None => self.0.push((k.cloned(), v)),
        }
    }
    fn values(self) -> Vec<Jv> {
        self.0.into_iter().map(|(_, v)| v).collect()
    }
}

/// The property key JavaScript makes of a value (`id in store`, `store[id]`).
fn key_of(v: Option<&Jv>) -> String {
    lossy(&jsx::to_js_string(v))
}

// ── Readers ─────────────────────────────────────────────────────────────────

/// `loadTimetablePlans(groupId)`: visible plans of a group (not removed),
/// oldest first.
fn load(list: &[Jv], group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let g = Jv::s(group_id);
    let mut out = Vec::new();
    for p in list {
        if area::in_group(p, &g)? && !jsx::truthy(jsx::get(Some(p), "deleted")) {
            out.push(p.clone());
        }
    }
    // `(a, b) => (a.createdAt < b.createdAt ? -1 : 1)`
    jsx::v8_sort(&mut out, &mut |a, b| jsx::lt(jsx::get(Some(a), "createdAt"), jsx::get(Some(b), "createdAt")));
    Ok(out)
}

/// `timetablePlanCount(groupId)`: the visible plans, for the area's signal.
fn count(list: &[Jv], group_id: &str) -> Result<usize, CoreError> {
    let g = Jv::s(group_id);
    let mut n = 0;
    for p in list {
        if area::in_group(p, &g)? && !jsx::truthy(jsx::get(Some(p), "deleted")) {
            n += 1;
        }
    }
    Ok(n)
}

pub fn query(cx: &Context, q: TimetableQuery) -> Result<Value, CoreError> {
    let s = store();
    match q {
        TimetableQuery::List => Ok(Value::String(Jv::Arr(s.read(cx)).text())),
        TimetableQuery::Load { group_id } => Ok(Value::String(Jv::Arr(load(&s.read(cx), &group_id)?).text())),
        TimetableQuery::Count { group_id } => Ok(json!(count(&s.read(cx), &group_id)?)),
        TimetableQuery::Refused { incoming, sender, answers } => {
            // `isTimetablePlanRefused` (2950c): a known id from another group;
            // a plan out of the bounds (4003c); a change from a member who may
            // not change the plan (5017). Sending it again changes nothing.
            let incoming = area::value(incoming)?;
            if jsx::truthy(incoming.as_ref()) && out_of_bounds(incoming.as_ref()) {
                return Ok(Value::Bool(true));
            }
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = (|| -> Run<Value> {
                let list = s.read(cx);
                let sender = sender.as_deref().filter(|x| !x.is_empty()).map(Jv::s);
                let Some(i) = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))? else {
                    // A new plan from a member it does not let change it — a
                    // removed one waits for its creator instead (2950x).
                    let removed = matches!(jsx::get(incoming.as_ref(), "deleted"), Some(Jv::Bool(true)));
                    return Ok(Value::Bool(match &sender {
                        Some(sender) if jsx::truthy(incoming.as_ref()) && !removed => !may_edit(&mut ask, incoming.as_ref(), sender),
                        _ => false,
                    }));
                };
                let local = &list[i];
                if !local.truthy() {
                    return Ok(Value::Bool(false));
                }
                let theirs = jsx::prop(incoming.as_ref(), "groupId")?;
                if !jsx::same(jsx::get(Some(local), "groupId"), theirs) {
                    return Ok(Value::Bool(true));
                }
                let Some(sender) = sender else { return Ok(Value::Bool(false)) };
                if may_edit(&mut ask, Some(local), &sender) {
                    return Ok(Value::Bool(false));
                }
                // The sender may hold a newer „who may change" than this
                // device (the creator's grant still on its way): not refused,
                // the merge takes it once the grant is here.
                let now = now_of(cx);
                let granted = stamp::newer(&mut ask, jsx::get(incoming.as_ref(), "editUpdatedAt"), jsx::get(Some(local), "editUpdatedAt"), now)
                    && may_edit(&mut ask, incoming.as_ref(), &sender);
                Ok(Value::Bool(!granted))
            })();
            ask.finish(r)
        }
        TimetableQuery::Full { incoming } => {
            let incoming = area::value(incoming)?;
            let list = s.read(cx);
            let known = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.is_some();
            Ok(Value::Bool(jsx::truthy(incoming.as_ref()) && !known && full(&list)))
        }
        TimetableQuery::Waits { incoming, sender, answers } => {
            // `timetablePlanWaitsForCreator` (2950x): a plan this device does
            // not hold yet that arrives already removed, from someone who is
            // not its creator — a member passing on the creator's removal
            // before the plan reached here. Not taken now, but NOT refused:
            // it places once the creator's plan is stored.
            let incoming = area::value(incoming)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = (|| -> Run<Value> {
                let list = s.read(cx);
                if area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.is_some() {
                    return Ok(Value::Bool(false));
                }
                if !matches!(jsx::get(incoming.as_ref(), "deleted"), Some(Jv::Bool(true))) {
                    return Ok(Value::Bool(false));
                }
                let by = match jsx::get(incoming.as_ref(), "createdBy") {
                    Some(c @ Jv::Str(_)) => c.clone(),
                    _ => Jv::s(""),
                };
                Ok(Value::Bool(!ask.same_account(Some(&by), Some(&Jv::s(&sender)))))
            })();
            ask.finish(r)
        }
        // Own members only (4003c): `constructor`, `__proto__`, … are plan ids like any other.
        TimetableQuery::Week { plan_id } => Ok(match read_weeks(cx).get(&plan_id) {
            Some(v) => v.to_value(),
            None => json!("A"),
        }),
        // A plain object (4013g): `Object.hasOwn`, the timeline without a choice.
        TimetableQuery::View { plan_id } => Ok(match read_views(cx).get(&plan_id) {
            Some(v) => v.to_value(),
            None => json!("timeline"),
        }),
        TimetableQuery::States => Ok(json!(super::holidays::STATES)),
        TimetableQuery::Easter { year } => Ok(super::holidays::easter_sunday(&year)),
        TimetableQuery::Holidays { state, year } => Ok(super::holidays::holidays(&state, &year)),
        TimetableQuery::FromText { text, today, taken } => {
            Ok(super::timetable_text::found(&text, &today, &super::timetable_text::taken_from(taken.as_deref())))
        }
    }
}

pub fn act(cx: &Context, a: TimetableAction) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let answers = match &a {
        TimetableAction::Create { answers, .. }
        | TimetableAction::Rename { answers, .. }
        | TimetableAction::Settings { answers, .. }
        | TimetableAction::Slots { answers, .. }
        | TimetableAction::Holidays { answers, .. }
        | TimetableAction::SchoolDay { answers, .. }
        | TimetableAction::SchoolBreak { answers, .. }
        | TimetableAction::Sick { answers, .. }
        | TimetableAction::FreeDay { answers, .. }
        | TimetableAction::Link { answers, .. }
        | TimetableAction::Lesson { answers, .. }
        | TimetableAction::Subject { answers, .. }
        | TimetableAction::Image { answers, .. }
        | TimetableAction::Day { answers, .. }
        | TimetableAction::Space { answers, .. }
        | TimetableAction::RemoveLesson { answers, .. }
        | TimetableAction::Remove { answers, .. }
        | TimetableAction::Editors { answers, .. }
        | TimetableAction::Merge { answers, .. }
        | TimetableAction::RemoveGroup { answers, .. }
        | TimetableAction::Move { answers, .. }
        | TimetableAction::Drop { answers, .. } => answers.clone(),
        TimetableAction::Packed { .. } | TimetableAction::SetPacked { .. } | TimetableAction::SetWeek { .. } | TimetableAction::SetView { .. } | TimetableAction::ForgetViews { .. } => None,
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let ask = &mut ask;
    let r = (|| -> Run<Value> {
        match a {
            TimetableAction::Create { group_id, name, device_id, alternating, slots, week_anchor, chain, id, .. } => {
                let anchor = sanitize_anchor(area::value(week_anchor)?.as_ref());
                let chain = area::value(chain)?;
                create(cx, ask, &group_id, &name, area::value(device_id)?, alternating, area::value(slots)?, anchor, chain, id, now)
            }
            TimetableAction::Rename { plan_id, name, .. } => {
                let trimmed = text::trim(&u16s(&name)).to_vec();
                if trimmed.is_empty() {
                    return Ok(Value::Null);
                }
                let trimmed = trimmed[..trimmed.len().min(NAME_MAX)].to_vec(); // 4003c
                mutate(cx, ask, &plan_id, now, |_, p| {
                    let mut o = Lit::new();
                    o.spread(Some(p));
                    o.set("name", Some(Jv::Str(trimmed)));
                    o.set("nameUpdatedAt", Some(iso_now(now)));
                    Ok(o.done())
                })
            }
            TimetableAction::Settings { plan_id, patch, .. } => {
                let patch = area::value(patch)?;
                mutate(cx, ask, &plan_id, now, |_, p| {
                    let source = jsx::prop(patch.as_ref(), "source")?;
                    let alternating = jsx::prop(patch.as_ref(), "alternating")?;
                    // 4123: which week this week is — kept unless the patch names one.
                    let anchor = sanitize_anchor(jsx::get(patch.as_ref(), "weekAnchor"));
                    let mut o = Lit::new();
                    o.spread(Some(p));
                    o.set("source", or(source, jsx::get(Some(p), "source")).cloned());
                    o.set("alternating", or(alternating, jsx::get(Some(p), "alternating")).cloned());
                    o.set("weekAnchor", anchor.or_else(|| jsx::get(Some(p), "weekAnchor").cloned()));
                    o.set("settingsUpdatedAt", Some(iso_now(now)));
                    Ok(o.done())
                })
            }
            TimetableAction::Slots { plan_id, slots, chain, .. } => {
                let slots = area::value(slots)?;
                let chain = area::value(chain)?;
                mutate_or(cx, ask, &plan_id, now, |_, p| {
                    let Some(next) = set_slots(p, slots.as_ref(), &iso_now(now))? else { return Ok(None) };
                    Ok(Some(set_chain(&next, chain.as_ref(), &iso_now(now))))
                })
            }
            TimetableAction::Holidays { plan_id, state, .. } => {
                let st = Jv::s(&state);
                if !(state.is_empty() || STATES.iter().any(|s| st.is_str(s))) {
                    return Ok(Value::Null);
                }
                mutate(cx, ask, &plan_id, now, |_, p| {
                    let mut o = Lit::new();
                    o.spread(Some(p));
                    o.set("holidayState", Some(st));
                    o.set("holidayStateUpdatedAt", Some(iso_now(now)));
                    Ok(o.done())
                })
            }
            TimetableAction::SchoolDay { plan_id, date, school, .. } => {
                day_mark(cx, ask, &plan_id, &date, "schoolDays", "date", "school", school, SCHOOL_DAYS_MAX, now)
            }
            TimetableAction::SchoolBreak { plan_id, from, school, .. } => {
                day_mark(cx, ask, &plan_id, &from, "schoolBreaks", "from", "school", school, SCHOOL_BREAKS_MAX, now)
            }
            TimetableAction::Sick { plan_id, date, sick, .. } => day_mark(cx, ask, &plan_id, &date, "sickDays", "date", "sick", sick, SICK_DAYS_MAX, now),
            TimetableAction::FreeDay { plan_id, day, .. } => {
                let day = area::value(day)?;
                let at = iso_now(now);
                let piece = if removal(day.as_ref()) { None } else {
                    match free_day(day.as_ref(), &at) { Some(d) => Some(d), None => return Ok(Value::Null) }
                };
                upsert_piece(cx, ask, &plan_id, "freeDays", day.as_ref(), piece, FREE_DAYS_MAX, FREE_DAYS_RAW_MAX, now)
            }
            TimetableAction::Link { plan_id, link, .. } => {
                let link = area::value(link)?;
                let at = iso_now(now);
                let piece = if removal(link.as_ref()) { None } else {
                    match plan_link(link.as_ref(), Some(&at)) { Some(d) => Some(d), None => return Ok(Value::Null) }
                };
                upsert_piece(cx, ask, &plan_id, "links", link.as_ref(), piece, LINKS_MAX, LINKS_RAW_MAX, now)
            }
            TimetableAction::Subject { plan_id, subject, rename_from, .. } => {
                set_subject(cx, ask, &plan_id, area::value(subject)?, rename_from, now)
            }
            TimetableAction::Lesson { plan_id, lesson, apply_to_subject, .. } => {
                set_lesson(cx, ask, &plan_id, area::value(lesson)?, apply_to_subject, now)
            }
            TimetableAction::Image { plan_id, image, .. } => {
                let image = area::value(image)?;
                mutate(cx, ask, &plan_id, now, |_, p| {
                    let img = if jsx::truthy(image.as_ref()) {
                        let i = image.as_ref();
                        let mut x = Lit::new();
                        x.set("attachmentId", jsx::get(i, "attachmentId").cloned());
                        // 4003c: the MIME type bounded, the name cut — as a reader takes them.
                        x.set("mime", Some(image_mime(jsx::get(i, "mime"))));
                        let name = trim_req(jsx::get(i, "name"))?;
                        x.set("name", Some(shown_name(&name)));
                        Some(x.done())
                    } else {
                        None
                    };
                    let mut o = Lit::new();
                    o.spread(Some(p));
                    o.set("image", img);
                    o.set("imageUpdatedAt", Some(iso_now(now)));
                    Ok(o.done())
                })
            }
            TimetableAction::Day { plan_id, weekday, patch, .. } => {
                let (weekday, patch) = (area::value(weekday)?, area::value(patch)?);
                if !int_in(weekday.as_ref(), 0.0, 4.0) {
                    return Ok(Value::Null);
                }
                let bring = bring_list(jsx::prop(patch.as_ref(), "bring")?)?;
                mutate(cx, ask, &plan_id, now, |_, p| {
                    let mut tag = Lit::new();
                    tag.set("weekday", weekday.clone());
                    tag.set("endTime", cut_text(opt_trim(jsx::get(patch.as_ref(), "endTime"))?, TIME_MAX));
                    tag.set("bring", (!bring.is_empty()).then(|| Jv::Arr(bring.clone())));
                    tag.set("updatedAt", Some(iso_now(now)));
                    // `(p.days ?? []).filter((d) => d.weekday !== weekday)`
                    let days = jsx::get(Some(p), "days");
                    let mut rest = Vec::new();
                    if !nullish(days) {
                        for d in list(days)? {
                            if !jsx::same(jsx::prop(Some(d), "weekday")?, weekday.as_ref()) {
                                rest.push(d.clone());
                            }
                        }
                    }
                    rest.push(tag.done());
                    let mut o = Lit::new();
                    o.spread(Some(p));
                    o.set("days", Some(Jv::Arr(rest)));
                    Ok(o.done())
                })
            }
            TimetableAction::Space { plan_id, link, lessons, .. } => from_space(cx, ask, &plan_id, area::value(link)?, area::value(lessons)?, now),
            TimetableAction::RemoveLesson { plan_id, lesson_id, .. } => {
                let lid = Jv::s(&lesson_id);
                mutate(cx, ask, &plan_id, now, |_, p| {
                    let mut lessons = Vec::new();
                    for l in arr(Some(p), "lessons")? {
                        if jsx::same(jsx::prop(Some(l), "id")?, Some(&lid)) && own(l)? {
                            let mut o = Lit::new();
                            o.spread(Some(l));
                            o.set("removed", Some(Jv::Bool(true)));
                            o.set("updatedAt", Some(iso_now(now)));
                            lessons.push(o.done());
                        } else {
                            lessons.push(l.clone());
                        }
                    }
                    let mut o = Lit::new();
                    o.spread(Some(p));
                    o.set("lessons", Some(Jv::Arr(lessons)));
                    Ok(o.done())
                })
            }
            TimetableAction::Remove { plan_id, .. } => mutate(cx, ask, &plan_id, now, |_, p| {
                let mut o = Lit::new();
                o.spread(Some(p));
                o.set("deleted", Some(Jv::Bool(true)));
                o.set("deletedAt", Some(iso_now(now)));
                Ok(o.done())
            }),
            TimetableAction::Editors { plan_id, mode, editors, .. } => {
                if !EDIT_MODES.contains(&mode.as_str()) {
                    return Ok(Value::Null);
                }
                let editors = area::value(editors)?;
                mutate(cx, ask, &plan_id, now, |_, p| {
                    let mut o = Lit::new();
                    o.spread(Some(p));
                    o.set("editMode", Some(Jv::s(&mode)));
                    o.set("editors", if mode == "chosen" { Some(sanitize_editors(editors.as_ref()).unwrap_or(Jv::Arr(Vec::new()))) } else { None });
                    o.set("editUpdatedAt", Some(iso_now(now)));
                    Ok(o.done())
                })
            }
            TimetableAction::Merge { incoming, sender, .. } => {
                let incoming = area::value(incoming)?;
                match sender {
                    Some(sender) => {
                        if sender.is_empty() {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        if !merge(cx, ask, incoming.as_ref(), Some(&Jv::s(&sender)), now)? {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        // A FOREIGN plan goes on to my other devices too — the
                        // merged state, not the packet: else the second device
                        // would lose my own lessons.
                        let list = store().read(cx);
                        let placed = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.map(|i| list[i].text());
                        Ok(json!({ "ok": true, "placed": placed }))
                    }
                    None => Ok(json!({ "ok": merge(cx, ask, incoming.as_ref(), None, now)?, "placed": Value::Null })),
                }
            }
            TimetableAction::RemoveGroup { group_id, day, .. } => remove_group(cx, ask, &group_id, &day, now),
            TimetableAction::Move { from, to, .. } => move_group(cx, ask, &from, &to, now),
            TimetableAction::Drop { id, day, .. } => {
                let id = area::value(id)?;
                let s = store();
                let all = s.read(cx);
                let mut rest = Vec::new();
                for p in &all {
                    if !jsx::same(jsx::prop(Some(p), "id")?, id.as_ref()) {
                        rest.push(p.clone());
                    }
                }
                if rest.len() == all.len() || !s.write(cx, ask, rest, now)? {
                    return Ok(json!({ "ok": false, "packed": false }));
                }
                let packed = remove_packed_for(cx, &[id], &day);
                Ok(json!({ "ok": true, "packed": packed }))
            }
            TimetableAction::Packed { plan_id, day } => Ok(match read_packed(cx, &day).get(&plan_id) {
                Some(v) => Value::String(v.text()),
                None => Value::String("[]".into()),
            }),
            TimetableAction::SetPacked { plan_id, item, packed, day } => Ok(Value::String(set_packed(cx, &plan_id, &item, packed, &day))),
            TimetableAction::SetWeek { plan_id, week } => Ok(Value::Bool(set_week(cx, &plan_id, &week))),
            TimetableAction::SetView { plan_id, view } => Ok(Value::Bool(set_view(cx, &plan_id, &view))),
            TimetableAction::ForgetViews { ids } => {
                forget_views(cx, &ids);
                Ok(Value::Null)
            }
        }
    })();
    std::mem::take(ask).finish(r)
}

// ── Writers ─────────────────────────────────────────────────────────────────

/// `createTimetablePlan` — the wire form for the fan-out, `null` when not
/// stored (above the cap nothing is pushed out silently, 2950c).
#[allow(clippy::too_many_arguments)]
fn create(cx: &Context, ask: &mut Ask, group_id: &str, name: &str, device_id: Option<Jv>, alternating: bool, slots: Option<Jv>, anchor: Option<Jv>, chain: Option<Jv>, id: String, now: f64) -> Run<Value> {
    let s = store();
    let at = iso_now(now);
    let name = text::trim(&u16s(name)).to_vec();
    let name = name[..name.len().min(NAME_MAX)].to_vec(); // 4003c
    let mut p = Lit::new();
    p.set("id", Some(Jv::s(&id)));
    p.set("groupId", Some(Jv::s(group_id)));
    p.set("name", Some(if name.is_empty() { Jv::s("—") } else { Jv::Str(name) }));
    p.set("nameUpdatedAt", Some(at.clone()));
    p.set("source", Some(Jv::s("own")));
    p.set("alternating", Some(Jv::Bool(alternating)));
    p.set("weekAnchor", anchor);
    p.set("settingsUpdatedAt", Some(at.clone()));
    p.set("slots", slots);
    p.set("lessons", Some(Jv::Arr(Vec::new())));
    p.set("createdBy", device_id);
    p.set("createdAt", Some(at.clone()));
    // 4234: the head of the chain, when the form laid the grid by one.
    let plan = set_chain(&p.done(), chain.as_ref(), &at);
    // 4379: a grid laid by the chain form comes unstamped (`updatedAt: ""`),
    // and a receiver drops a row without an acceptable stamp — no times, no
    // lessons. Such rows take the plan's createdAt (= now).
    let plan = stamp_bare_rows(ask, plan, now);
    let mut all = s.read(cx);
    if all.iter().filter(|p| !area::marked(p)).count() >= CAP {
        return Ok(Value::Null);
    }
    all.push(plan.clone());
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(plan.text()))
}

/// `mutatePlan(planId, fn)`: write, then the new plan (stored first, then
/// announced, 1409g); `null` when there is no such plan or it was not stored.
fn mutate(cx: &Context, ask: &mut Ask, plan_id: &str, now: f64, f: impl FnOnce(&mut Ask, &Jv) -> Run<Jv>) -> Run<Value> {
    mutate_or(cx, ask, plan_id, now, |ask, p| f(ask, p).map(Some))
}

/// [`mutate`] whose change may refuse (`None`: a list would grow past its
/// cap, 4003c) — nothing written, `null`.
fn mutate_or(cx: &Context, ask: &mut Ask, plan_id: &str, now: f64, f: impl FnOnce(&mut Ask, &Jv) -> Run<Option<Jv>>) -> Run<Value> {
    let s = store();
    let mut all = s.read(cx);
    let Some(i) = area::find_index(&all, Some(&Jv::s(plan_id)))? else { return Ok(Value::Null) };
    let Some(next) = f(ask, &all[i])? else { return Ok(Value::Null) };
    let next = stamp_bare_rows(ask, next, now);
    all[i] = next.clone();
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(next.text()))
}

/// 4379: grid rows stored without an acceptable stamp (a plan created by the
/// chain form before 4379) get the plan's `createdAt` — older than any real
/// change, so another device's edit still wins — else now. A receiver drops
/// an unstamped row, so such a plan never showed its times or lessons; the
/// next own change heals it and sends it whole.
fn stamp_bare_rows(ask: &mut Ask, p: Jv, now: f64) -> Jv {
    let Some(Jv::Arr(rows)) = jsx::get(Some(&p), "slots") else { return p };
    // Only a row that is an object — a garbled entry stays as it is (the reader skips it).
    let bare: Vec<bool> = rows.iter().map(|r| matches!(r, Jv::Obj(_)) && !stamp::acceptable(ask, jsx::get(Some(r), "updatedAt"), now)).collect();
    if !bare.contains(&true) {
        return p;
    }
    let at = match jsx::get(Some(&p), "createdAt") {
        Some(c) if stamp::acceptable(ask, Some(c), now) => c.clone(),
        _ => iso_now(now),
    };
    let rows: Vec<Jv> = rows
        .iter()
        .zip(bare)
        .map(|(r, b)| {
            if !b {
                return r.clone();
            }
            let mut o = Lit::new();
            o.spread(Some(r));
            o.set("updatedAt", Some(at.clone()));
            o.done()
        })
        .collect();
    let mut o = Lit::new();
    o.spread(Some(&p));
    o.set("slots", Some(Jv::Arr(rows)));
    o.done()
}

/// `setTimetableSlots(planId, slots)`: the whole own grid replaced. Rows
/// copied from a house (`src: "space"`) are not the form's business; own
/// rows that went are MARKED, not removed; only what really changed gets a
/// new stamp (else opening and saving the form unchanged would overwrite
/// another's row); a `Map` by id, so no row lands twice. A row's label and
/// times are cut as a reader bounds them; more rows than [`SLOTS_MAX`]
/// (removal marks included) are not stored (`None`, 4003c).
fn set_slots(p: &Jv, slots: Option<&Jv>, at: &Jv) -> Result<Option<Jv>, CoreError> {
    let given = list(slots)?;
    let mut keep: Vec<Option<Jv>> = Vec::new();
    for s in given {
        keep.push(jsx::prop(Some(s), "id")?.cloned());
    }
    let given: Vec<Jv> = given
        .iter()
        .map(|s| match s {
            Jv::Obj(o) => {
                let mut o = o.clone();
                for (k, max) in [("label", TEXT_MAX), ("from", TIME_MAX), ("to", TIME_MAX)] {
                    if let Some(Jv::Str(t)) = o.get(k) {
                        if t.len() > max {
                            let c = area::cut(t, max);
                            o.set(k, c);
                        }
                    }
                }
                // 4234: a row's kind, own minutes and split days as a reader takes them.
                let x = Jv::Obj(o.clone());
                for (k, v) in [("kind", slot_kind(Some(&x))), ("minutes", slot_minutes(Some(&x))), ("splitDays", split_days(Some(&x)))] {
                    match v {
                        Some(v) => o.set(k, v),
                        None => {
                            o.remove(k);
                        }
                    }
                }
                Jv::Obj(o)
            }
            other => other.clone(),
        })
        .collect();
    let given = &given[..];
    let stored = arr(Some(p), "slots")?;
    let mut foreign = Vec::new();
    for s in stored {
        if !own(s)? {
            foreign.push(s.clone());
        }
    }
    let mut old = Vec::new();
    for s in stored {
        if own(s)? && !has(&keep, jsx::get(Some(s), "id")) {
            if jsx::truthy(jsx::get(Some(s), "removed")) {
                old.push(s.clone());
            } else {
                let mut o = Lit::new();
                o.spread(Some(s));
                o.set("removed", Some(Jv::Bool(true)));
                o.set("updatedAt", Some(at.clone()));
                old.push(o.done());
            }
        }
    }
    let mut new = Vec::new();
    for s in given {
        let sid = jsx::get(Some(s), "id");
        let mut before = None;
        for x in stored {
            if jsx::same(jsx::prop(Some(x), "id")?, sid) {
                before = Some(x);
                break;
            }
        }
        let g = |k: &str| jsx::get(Some(s), k);
        let same = before.is_some_and(|v| {
            let b = |k: &str| jsx::get(Some(v), k);
            jsx::same(b("label"), g("label"))
                && jsx::same(b("from"), g("from"))
                && jsx::same(b("to"), g("to"))
                && jsx::truthy(b("isBreak")) == jsx::truthy(g("isBreak"))
                && ["kind", "minutes", "splitDays"].iter().all(|k| b(k).map(Jv::text) == g(k).map(Jv::text))
                && !jsx::truthy(b("removed"))
        });
        if same {
            new.push(before.unwrap().clone());
        } else {
            let mut o = Lit::new();
            o.spread(Some(s));
            o.set("src", None);
            o.set("removed", None);
            o.set("updatedAt", Some(at.clone()));
            new.push(o.done());
        }
    }
    let mut joined = KeyMap(Vec::new());
    for s in foreign.into_iter().chain(old).chain(new) {
        let k = jsx::get(Some(&s), "id").cloned();
        joined.set(k.as_ref(), s);
    }
    let slots = joined.values();
    if live(&slots) > SLOTS_MAX || slots.len() > SLOTS_RAW_MAX {
        return Ok(None);
    }
    let mut o = Lit::new();
    o.spread(Some(p));
    o.set("slots", Some(Jv::Arr(slots)));
    Ok(Some(o.done()))
}

/// `setTimetableSubject(planId, subject, renameFrom)` (4123) — a subject
/// set, new or changed: its name, symbol, colour and what to bring every
/// time it is on. The OWN lessons of that subject (by its name; by
/// `renameFrom` when it was renamed) take the new name and the things to
/// bring, so a device from before 4123, which reads them off the lesson,
/// packs the same. A lesson that already says so keeps its stamp. A new
/// subject past the cap is not set (`null`).
fn set_subject(cx: &Context, ask: &mut Ask, plan_id: &str, subject: Option<Jv>, rename_from: Option<String>, now: f64) -> Run<Value> {
    let name = trim_req(jsx::prop(subject.as_ref(), "name")?)?;
    if name.is_empty() {
        return Ok(Value::Null);
    }
    let name = Jv::Str(name[..name.len().min(TEXT_MAX)].to_vec());
    let sf = |k: &str| jsx::get(subject.as_ref(), k);
    let Some(id @ Jv::Str(raw_id)) = sf("id") else { return Ok(Value::Null) };
    if raw_id.is_empty() || raw_id.len() > ID_MAX {
        return Ok(Value::Null);
    }
    let bring = bring_list(sf("bring"))?;
    let bring_v = (!bring.is_empty()).then(|| Jv::Arr(bring.clone()));
    let at = iso_now(now);
    let mut x = Lit::new();
    x.set("id", Some(id.clone()));
    x.set("name", Some(name.clone()));
    x.set("symbol", sf("symbol").filter(|v| short(Some(v), SYMBOL_MAX)).cloned());
    x.set("color", tone(sf("color")));
    x.set("bring", bring_v.clone());
    // 4234: the subject's links — shown at every lesson of it.
    x.set("links", subject_links(sf("links")));
    // 5265: the subject's photos — shown when a lesson of it is tapped.
    x.set("photos", subject_photos(sf("photos")));
    x.set("updatedAt", Some(at.clone()));
    let set = x.done();
    let old_name = match rename_from {
        Some(n) => Jv::Str(text::trim(&u16s(&n)).to_vec()),
        None => name.clone(),
    };
    mutate_or(cx, ask, plan_id, now, |_, p| {
        let held: Vec<Jv> = match jsx::get(Some(p), "subjects") {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let mut found = false;
        let mut subjects = Vec::with_capacity(held.len() + 1);
        for sj in held.iter() {
            if jsx::same(jsx::get(Some(sj), "id"), Some(&id)) {
                found = true;
                subjects.push(set.clone());
            } else {
                subjects.push(sj.clone());
            }
        }
        if !found {
            if live(&held) >= SUBJECTS_MAX || held.len() >= SUBJECTS_RAW_MAX {
                return Ok(None);
            }
            subjects.push(set.clone());
        }
        let mut lessons = Vec::new();
        for l in arr(Some(p), "lessons")? {
            let mine = !jsx::truthy(jsx::get(Some(l), "removed"))
                && own(l)?
                && jsx::same(jsx::get(Some(l), "subject"), Some(&old_name));
            let same = jsx::same(jsx::get(Some(l), "subject"), Some(&name))
                && jsx::get(Some(l), "bring").map(|b| b.text()) == bring_v.as_ref().map(|b| b.text());
            if mine && !same {
                let mut o = Lit::new();
                o.spread(Some(l));
                o.set("subject", Some(name.clone()));
                o.set("bring", bring_v.clone());
                o.set("updatedAt", Some(at.clone()));
                lessons.push(o.done());
            } else {
                lessons.push(l.clone());
            }
        }
        let mut o = Lit::new();
        o.spread(Some(p));
        o.set("subjects", Some(Jv::Arr(subjects)));
        o.set("lessons", Some(Jv::Arr(lessons)));
        Ok(Some(o.done()))
    })
}

/// One of the palette's tones (0.1.42) or a free colour `#RRGGBB` (4316,
/// upper-case hex as the colour row stores it), else none.
fn tone(v: Option<&Jv>) -> Option<Jv> {
    v.filter(|v| TONES.iter().any(|t| v.is_str(t)) || is_free_colour(v)).cloned()
}

/// `#` and six upper-case hex digits — the form `normalizeHex` stores.
fn is_free_colour(v: &Jv) -> bool {
    let Some(x) = v.as_str() else { return false };
    x.len() == 7
        && x[0] == u16::from(b'#')
        && x[1..].iter().all(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u) || (u16::from(b'A')..=u16::from(b'F')).contains(&u))
}

/// A week anchor (4123): `{ monday: "YYYY-MM-DD", week: "A" | "B" }` — the
/// week a plan's creator named as this week; from it the week switches by
/// itself every Monday. Anything else is none.
fn sanitize_anchor(raw: Option<&Jv>) -> Option<Jv> {
    let a = raw.filter(|a| matches!(a, Jv::Obj(_)))?;
    let f = |k: &str| jsx::get(Some(a), k);
    let monday = f("monday").filter(|m| matches!(m, Jv::Str(t) if t.len() == DAY_LEN && t.iter().enumerate().all(|(i, &u)| if i == 4 || i == 7 { u == u16::from(b'-') } else { (u16::from(b'0')..=u16::from(b'9')).contains(&u) })))?;
    let week = f("week").filter(|w| w.is_str("A") || w.is_str("B"))?;
    let mut x = Lit::new();
    x.set("monday", Some(monday.clone()));
    x.set("week", Some(week.clone()));
    Some(x.done())
}

/// `sanitizeSubjects(raw)` (4123) — a subject with an over-long id, name,
/// symbol or thing to bring is dropped or cut as the lessons' are; a colour
/// that is no palette tone is none. Not an array = none (no member then).
fn sanitize_subjects(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Option<Vec<Jv>> {
    let Some(Jv::Arr(items)) = raw else { return None };
    let mut out = Vec::new();
    for sj in items {
        let f = |k: &str| jsx::get(Some(sj), k);
        let ok = sj.truthy()
            && short(f("id"), ID_MAX)
            && matches!(f("name"), Some(Jv::Str(n)) if !n.is_empty() && n.len() <= TEXT_MAX)
            && fits(f("symbol"), SYMBOL_MAX)
            && stamp::acceptable(ask, f("updatedAt"), now);
        if !ok {
            continue;
        }
        let mut x = Lit::new();
        x.set("id", f("id").cloned());
        x.set("name", f("name").cloned());
        x.set("symbol", str_or_none(f("symbol")));
        x.set("color", tone(f("color")));
        x.set("bring", strings_or_none(f("bring")));
        x.set("links", subject_links(f("links")));
        x.set("photos", subject_photos(f("photos")));
        x.set("updatedAt", f("updatedAt").cloned());
        x.set("removed", matches!(f("removed"), Some(Jv::Bool(true))).then_some(Jv::Bool(true)));
        out.push(x.done());
    }
    Some(out)
}

/// `setTimetableLesson(planId, lesson, opts)` — a lesson set, new or
/// changed. Only OWN lessons: a copied one belongs to the house.
/// `applyToSubject`: room, teacher and the things to bring go to every own
/// lesson of the same subject (not day and row, those are each lesson's).
/// A new lesson's id is the web's (`rid("tl")`), asked only when the web
/// code drew one.
fn set_lesson(cx: &Context, ask: &mut Ask, plan_id: &str, lesson: Option<Jv>, apply_to_subject: bool, now: f64) -> Run<Value> {
    let subject = trim_req(jsx::prop(lesson.as_ref(), "subject")?)?;
    if subject.is_empty() {
        return Ok(Value::Null);
    }
    let subject = subject[..subject.len().min(TEXT_MAX)].to_vec(); // 4003c
    let lf = |k: &str| jsx::get(lesson.as_ref(), k);
    let bring = bring_list(lf("bring"))?;
    let at = iso_now(now);
    mutate_or(cx, ask, plan_id, now, |ask, p| {
        let lessons_in = arr(Some(p), "lessons")?;
        let lid = lf("id");
        let mut hit: Option<&Jv> = None;
        for l in lessons_in {
            let found = if jsx::truthy(lid) {
                jsx::same(jsx::prop(Some(l), "id")?, lid) && own(l)?
            } else {
                // `(l.week ?? null) === (lesson.week ?? null)`
                let week = |v: Option<&Jv>| or(v, Some(&Jv::Null)).cloned();
                !jsx::truthy(jsx::prop(Some(l), "removed")?)
                    && own(l)?
                    && jsx::same(jsx::get(Some(l), "weekday"), lf("weekday"))
                    && jsx::same(jsx::get(Some(l), "slotId"), lf("slotId"))
                    && jsx::same(week(jsx::get(Some(l), "week")).as_ref(), week(lf("week")).as_ref())
                    // 4234: the second half of a split double lesson is a cell of its own.
                    && is_second(jsx::get(Some(l), "part")) == is_second(lf("part"))
            };
            if found {
                hit = Some(l);
                break;
            }
        }
        if jsx::truthy(lid) && hit.is_none() {
            return Ok(Some(p.clone()));
        }
        // A new lesson past the cap is not set (4003c) — refused before its
        // id is drawn; the plan stays as it is.
        if hit.is_none() && (live(&lessons_in) >= LESSONS_MAX || lessons_in.len() >= LESSONS_RAW_MAX) {
            return Ok(None);
        }
        // `treffer?.id ?? rid("tl")`
        let id = match jsx::get(hit, "id") {
            Some(v) if !nullish(Some(v)) => v.clone(),
            _ => Jv::Str(ask.rid("tl").unwrap_or_default()),
        };
        let mut set = Lit::new();
        set.set("id", Some(id.clone()));
        set.set("weekday", lf("weekday").cloned());
        set.set("slotId", lf("slotId").cloned());
        set.set("week", if jsx::truthy(jsx::get(Some(p), "alternating")) { lf("week").cloned() } else { None });
        set.set("part", lesson_part(lf("part")));
        set.set("subject", Some(Jv::Str(subject.clone())));
        let room = cut_text(opt_trim(lf("room"))?, TEXT_MAX);
        set.set("room", room.clone());
        let teacher = cut_text(opt_trim(lf("teacher"))?, TEXT_MAX);
        set.set("teacher", teacher.clone());
        let bring_v = (!bring.is_empty()).then(|| Jv::Arr(bring.clone()));
        set.set("bring", bring_v.clone());
        set.set("updatedAt", Some(at.clone()));
        set.set("removed", None);
        let set = set.done();
        let mut lessons: Vec<Jv> = Vec::new();
        if hit.is_some() {
            for l in lessons_in {
                lessons.push(if jsx::same(jsx::prop(Some(l), "id")?, Some(&id)) { set.clone() } else { l.clone() });
            }
        } else {
            lessons.extend(lessons_in.iter().cloned());
            lessons.push(set);
        }
        if apply_to_subject {
            // `treffer?.subject ?? subject`
            let subj = Jv::Str(subject.clone());
            let old_subject = or(jsx::get(hit, "subject"), Some(&subj)).cloned();
            let mut out = Vec::with_capacity(lessons.len());
            for l in lessons {
                let sibling = !jsx::same(jsx::prop(Some(&l), "id")?, Some(&id))
                    && !jsx::truthy(jsx::get(Some(&l), "removed"))
                    && own(&l)?
                    && jsx::same(jsx::get(Some(&l), "subject"), old_subject.as_ref());
                if sibling {
                    let mut o = Lit::new();
                    o.spread(Some(&l));
                    o.set("subject", Some(subj.clone()));
                    o.set("room", room.clone());
                    o.set("teacher", teacher.clone());
                    o.set("bring", bring_v.clone());
                    o.set("updatedAt", Some(at.clone()));
                    out.push(o.done());
                } else {
                    out.push(l);
                }
            }
            lessons = out;
        }
        let mut o = Lit::new();
        o.spread(Some(p));
        o.set("lessons", Some(Jv::Arr(lessons)));
        Ok(Some(o.done()))
    })
}

/// `applyTimetableFromSpace(planId, link, lessons)` — the plan COPIED from a
/// house (not mirrored: the ones not in the house — grandma, the child
/// minder — are the reason for this area). Nothing changes at the house.
/// Teacher and room travel only when asked (R6); cancellations and
/// substitutions always. The ids are DERIVED from house and lesson, so a
/// second copy hits the same rows (LWW replaces them); what no longer comes
/// is `removed`-marked. The house counts Monday as 1, the plan as 0.
///
/// 4003c: a row keeps the start and end it was made of (a time with a `-`
/// in it no longer breaks the row apart; the id stays `start-end`); a house
/// lesson whose times are over-long or whose derived ids would be over-long
/// is left out, texts are cut as a reader bounds them, and a copy from an
/// over-long house id or one that would carry more rows or lessons than the
/// caps is not stored (`null`).
fn from_space(cx: &Context, ask: &mut Ask, plan_id: &str, link: Option<Jv>, lessons: Option<Jv>, now: f64) -> Run<Value> {
    // A house id a reader would not take is no link (4003c).
    if !fits(jsx::get(link.as_ref(), "spaceId"), ID_MAX) {
        return Ok(Value::Null);
    }
    let at = iso_now(now);
    let mut usable: Vec<&Jv> = Vec::new();
    for e in list(lessons.as_ref())? {
        let f = |k: &str| jsx::get(Some(e), k);
        let ok = e.truthy()
            && matches!(f("id"), Some(Jv::Str(_)))
            && matches!(f("subject"), Some(Jv::Str(s)) if !text::trim(s).is_empty())
            && int_in(f("weekday"), 1.0, 5.0)
            && short(f("startTime"), TIME_MAX)
            && short(f("endTime"), TIME_MAX);
        if ok {
            usable.push(e);
        }
    }
    // The derived ids must pass a reader's bound (4003c): `ttx-<house>-<id>`,
    // `tts-<house>-<start>-<end>`.
    if !usable.is_empty() {
        let house = jsx::to_js_string(jsx::prop(link.as_ref(), "spaceId")?).len();
        usable.retain(|e| {
            let f = |k: &str| jsx::as_str(jsx::get(Some(e), k)).map_or(0, |x| x.len());
            house + 5 + f("id") <= ID_MAX && house + 6 + f("startTime") + f("endTime") <= ID_MAX
        });
    }
    let span = |e: &Jv| -> Vec<u16> {
        let mut k = jsx::as_str(jsx::get(Some(e), "startTime")).unwrap_or_default().to_vec();
        k.push(b'-' as u16);
        k.extend_from_slice(jsx::as_str(jsx::get(Some(e), "endTime")).unwrap_or_default());
        k
    };
    // `new Set(keys)`, sorted — each key with the start and end of its first
    // lesson (4003c: not split back out of the key).
    let mut spans: Vec<(Vec<u16>, Jv, Jv)> = Vec::new();
    for e in &usable {
        let k = span(e);
        if !spans.iter().any(|(x, _, _)| *x == k) {
            let f = |n: &str| jsx::get(Some(e), n).cloned().unwrap_or(Jv::Null);
            spans.push((k, f("startTime"), f("endTime")));
        }
    }
    spans.sort_by(|a, b| a.0.cmp(&b.0));
    // `tts-${link.spaceId}-${key}` — read only once a row is made.
    let space_id = |link: Option<&Jv>| -> Result<Vec<u16>, CoreError> { Ok(jsx::to_js_string(jsx::prop(link, "spaceId")?)) };
    let prefixed = |p: &str, link: Option<&Jv>, rest: &[u16]| -> Result<Jv, CoreError> {
        let mut id = u16s(p);
        id.extend(space_id(link)?);
        id.push(b'-' as u16);
        id.extend_from_slice(rest);
        Ok(Jv::Str(id))
    };
    let mut new_slots = Vec::new();
    for (i, (key, from, to)) in spans.iter().enumerate() {
        let (from, to) = (Some(from.clone()), Some(to.clone()));
        let mut o = Lit::new();
        o.set("id", Some(prefixed("tts-", link.as_ref(), key)?));
        o.set("label", Some(Jv::s(&format!("{}. Stunde", i + 1))));
        o.set("from", from);
        o.set("to", to);
        o.set("src", Some(Jv::s("space")));
        o.set("updatedAt", Some(at.clone()));
        new_slots.push(o.done());
    }
    let mut new_lessons = Vec::new();
    for e in &usable {
        let f = |k: &str| jsx::get(Some(e), k);
        let details = jsx::truthy(jsx::get(link.as_ref(), "withDetails"));
        let mut o = Lit::new();
        o.set("id", Some(prefixed("ttx-", link.as_ref(), jsx::as_str(f("id")).unwrap_or_default())?));
        let wd = match f("weekday") {
            Some(Jv::Num(n)) => *n - 1.0,
            _ => f64::NAN,
        };
        o.set("weekday", Some(Jv::Num(wd)));
        o.set("slotId", Some(prefixed("tts-", link.as_ref(), &span(e))?));
        o.set("subject", Some(area::cut(&trim_req(f("subject"))?, TEXT_MAX)));
        o.set("room", if details { cut_text(opt_trim(f("room"))?, TEXT_MAX) } else { None });
        o.set("teacher", if details { cut_text(opt_trim(f("teacherName"))?, TEXT_MAX) } else { None });
        o.set("src", Some(Jv::s("space")));
        let status = f("status").filter(|s| s.is_str("cancelled") || s.is_str("substitution")).cloned();
        o.set("status", status);
        o.set("substituteTeacher", if details { cut_text(opt_trim(f("substituteTeacherName"))?, TEXT_MAX) } else { None });
        o.set("substituteRoom", if details { cut_text(opt_trim(f("substituteRoom"))?, TEXT_MAX) } else { None });
        o.set("statusNote", cut_text(opt_trim(f("statusNote"))?, NOTE_MAX));
        o.set("updatedAt", Some(at.clone()));
        new_lessons.push(o.done());
    }
    mutate_or(cx, ask, plan_id, now, |_, p| {
        let ps = arr(Some(p), "slots")?;
        let mut own_slots = Vec::new();
        for x in ps {
            if own(x)? {
                own_slots.push(x.clone());
            }
        }
        let pl = arr(Some(p), "lessons")?;
        let mut own_lessons = Vec::new();
        for x in pl {
            if own(x)? {
                own_lessons.push(x.clone());
            }
        }
        let coming_s: Vec<Option<Jv>> = new_slots.iter().map(|x| jsx::get(Some(x), "id").cloned()).collect();
        let coming_l: Vec<Option<Jv>> = new_lessons.iter().map(|x| jsx::get(Some(x), "id").cloned()).collect();
        let eq_or_empty = |a: Option<&Jv>, b: Option<&Jv>| jsx::same(or(a, Some(&Jv::s(""))), or(b, Some(&Jv::s(""))));
        let same_s = |a: &Jv, b: &Jv| {
            let (x, y) = (|k: &str| jsx::get(Some(a), k), |k: &str| jsx::get(Some(b), k));
            jsx::same(x("label"), y("label")) && jsx::same(x("from"), y("from")) && jsx::same(x("to"), y("to")) && !jsx::truthy(x("removed"))
        };
        let same_l = |a: &Jv, b: &Jv| {
            let (x, y) = (|k: &str| jsx::get(Some(a), k), |k: &str| jsx::get(Some(b), k));
            jsx::same(x("subject"), y("subject"))
                && jsx::same(x("weekday"), y("weekday"))
                && jsx::same(x("slotId"), y("slotId"))
                && ["room", "teacher", "status", "substituteTeacher", "substituteRoom", "statusNote"].iter().all(|k| eq_or_empty(x(k), y(k)))
                && !jsx::truthy(x("removed"))
        };
        let mark = |x: &Jv| -> Jv {
            if jsx::truthy(jsx::get(Some(x), "removed")) {
                return x.clone();
            }
            let mut o = Lit::new();
            o.spread(Some(x));
            o.set("removed", Some(Jv::Bool(true)));
            o.set("updatedAt", Some(at.clone()));
            o.done()
        };
        let mut slots = own_slots;
        for n in &new_slots {
            let mut before = None;
            for x in ps {
                if jsx::same(jsx::prop(Some(x), "id")?, jsx::get(Some(n), "id")) {
                    before = Some(x);
                    break;
                }
            }
            slots.push(match before {
                Some(v) if same_s(v, n) => v.clone(),
                _ => n.clone(),
            });
        }
        for x in ps {
            if !own(x)? && !has(&coming_s, jsx::get(Some(x), "id")) {
                slots.push(mark(x));
            }
        }
        let mut lessons = own_lessons;
        for n in &new_lessons {
            let mut before = None;
            for x in pl {
                if jsx::same(jsx::prop(Some(x), "id")?, jsx::get(Some(n), "id")) {
                    before = Some(x);
                    break;
                }
            }
            lessons.push(match before {
                Some(v) if same_l(v, n) => v.clone(),
                _ => n.clone(),
            });
        }
        for x in pl {
            if !own(x)? && !has(&coming_l, jsx::get(Some(x), "id")) {
                lessons.push(mark(x));
            }
        }
        let mut sl = Lit::new();
        sl.set("spaceId", jsx::prop(link.as_ref(), "spaceId")?.cloned());
        let name = trim_req(jsx::get(link.as_ref(), "spaceName"))?;
        sl.set("spaceName", Some(shown_name(&name)));
        sl.set("withDetails", Some(Jv::Bool(matches!(jsx::get(link.as_ref(), "withDetails"), Some(Jv::Bool(true))))));
        sl.set("updatedAt", Some(at.clone()));
        if live(&slots) > SLOTS_MAX || live(&lessons) > LESSONS_MAX || slots.len() > SLOTS_RAW_MAX || lessons.len() > LESSONS_RAW_MAX {
            return Ok(None);
        }
        let mut o = Lit::new();
        o.spread(Some(p));
        o.set("slots", Some(Jv::Arr(slots)));
        o.set("lessons", Some(Jv::Arr(lessons)));
        o.set("source", Some(Jv::s("space")));
        o.set("settingsUpdatedAt", Some(at.clone()));
        o.set("spaceLink", Some(sl.done()));
        Ok(Some(o.done()))
    })
}

// ── The chain, free days, sick days, links (4234) ──────────────────────────

/// `"YYYY-MM-DD"`.
fn is_day(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if t.len() == DAY_LEN && t.iter().enumerate().all(|(i, &u)| if i == 4 || i == 7 { u == u16::from(b'-') } else { (u16::from(b'0')..=u16::from(b'9')).contains(&u) }))
}

/// `"HH:MM"` within a day.
fn is_hhmm(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(t)) = v else { return false };
    if t.len() != 5 || t[2] != u16::from(b':') {
        return false;
    }
    let d = |i: usize| t[i].checked_sub(u16::from(b'0')).filter(|n| *n <= 9);
    match (d(0), d(1), d(3), d(4)) {
        (Some(a), Some(b), Some(c), Some(e)) => a * 10 + b < 24 && c * 10 + e < 60,
        _ => false,
    }
}

/// A row's kind: `lesson`, `double` or `break`; anything else none.
fn slot_kind(s: Option<&Jv>) -> Option<Jv> {
    jsx::get(s, "kind").filter(|k| k.is_str("lesson") || k.is_str("double") || k.is_str("break")).cloned()
}

/// A row's own minutes (a break's; an old row that fits no chain keeps
/// its length here): a whole number 1..=240.
fn slot_minutes(s: Option<&Jv>) -> Option<Jv> {
    jsx::get(s, "minutes").filter(|m| int_in(Some(m), 1.0, MINUTES_MAX)).cloned()
}

/// The weekdays a double lesson is two single lessons: 0..=4, each once,
/// in order; none when empty or garbled.
fn split_days(s: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Arr(a)) = jsx::get(s, "splitDays") else { return None };
    let mut days: Vec<i64> = Vec::new();
    for d in a {
        if !int_in(Some(d), 0.0, 4.0) {
            return None;
        }
        if let Jv::Num(n) = d {
            let n = *n as i64;
            if !days.contains(&n) {
                days.push(n);
            }
        }
    }
    days.sort_unstable();
    (!days.is_empty()).then(|| Jv::Arr(days.into_iter().map(|n| Jv::Num(n as f64)).collect()))
}

/// The second half of a split double lesson (`part: 2`); anything else is
/// the lesson itself.
fn is_second(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Num(n)) if *n == 2.0)
}

fn lesson_part(v: Option<&Jv>) -> Option<Jv> {
    is_second(v).then_some(Jv::Num(2.0))
}

/// The head of the chain set by the form: `{ start, lessonMinutes }` —
/// a new stamp only when it changed; garbled or absent = the plan as it is.
fn set_chain(p: &Jv, chain: Option<&Jv>, at: &Jv) -> Jv {
    let start = jsx::get(chain, "start");
    let len = jsx::get(chain, "lessonMinutes");
    if !is_hhmm(start) || !int_in(len, 1.0, MINUTES_MAX) {
        return p.clone();
    }
    let same = jsx::same(jsx::get(Some(p), "chainStart"), start) && jsx::same(jsx::get(Some(p), "lessonMinutes"), len);
    if same {
        return p.clone();
    }
    let mut o = Lit::new();
    o.spread(Some(p));
    o.set("chainStart", start.cloned());
    o.set("lessonMinutes", len.cloned());
    o.set("chainUpdatedAt", Some(at.clone()));
    o.done()
}

/// `{ id, removed: true }` — a piece taken away.
fn removal(v: Option<&Jv>) -> bool {
    matches!(jsx::get(v, "removed"), Some(Jv::Bool(true)))
}

/// A link's name and address: a name of at most [`TEXT_MAX`] (trimmed, not
/// empty), an `http(s)://` address of at most [`URL_MAX`].
fn link_parts(v: Option<&Jv>) -> Option<(Jv, Jv)> {
    let Some(Jv::Str(name)) = jsx::get(v, "name") else { return None };
    let name = text::trim(name);
    let Some(url @ Jv::Str(u)) = jsx::get(v, "url") else { return None };
    let web = u.starts_with(&u16s("https://")) || u.starts_with(&u16s("http://"));
    if name.is_empty() || name.len() > TEXT_MAX || u.len() > URL_MAX || !web {
        return None;
    }
    Some((Jv::Str(name.to_vec()), url.clone()))
}

/// A link at the plan (`at` = its stamp; `None` = the one it carries).
fn plan_link(v: Option<&Jv>, at: Option<&Jv>) -> Option<Jv> {
    let id = jsx::get(v, "id").filter(|i| matches!(i, Jv::Str(t) if !t.is_empty() && t.len() <= ID_MAX))?;
    let (name, url) = link_parts(v)?;
    let mut x = Lit::new();
    x.set("id", Some(id.clone()));
    x.set("name", Some(name));
    x.set("url", Some(url));
    x.set("updatedAt", at.or_else(|| jsx::get(v, "updatedAt")).cloned());
    Some(x.done())
}

/// A subject's links: `{ id, name, url }`, the first [`SUBJECT_LINKS_MAX`]
/// that hold; none when there are none.
fn subject_links(v: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Arr(a)) = v else { return None };
    let mut out = Vec::new();
    for l in a {
        if out.len() >= SUBJECT_LINKS_MAX {
            break;
        }
        let Some(id) = jsx::get(Some(l), "id").filter(|i| matches!(i, Jv::Str(t) if !t.is_empty() && t.len() <= ID_MAX)) else { continue };
        let Some((name, url)) = link_parts(Some(l)) else { continue };
        let mut x = Lit::new();
        x.set("id", Some(id.clone()));
        x.set("name", Some(name));
        x.set("url", Some(url));
        out.push(x.done());
    }
    (!out.is_empty()).then_some(Jv::Arr(out))
}

/// A subject's photos (5265): `{ attachmentId, mime }` — an attachment id
/// that is empty or over-long is no photo, the MIME type an image type as
/// the plan's picture's — the first [`SUBJECT_PHOTOS_MAX`], each id once;
/// none when there are none.
fn subject_photos(v: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Arr(a)) = v else { return None };
    let mut out: Vec<Jv> = Vec::new();
    for ph in a {
        if out.len() >= SUBJECT_PHOTOS_MAX {
            break;
        }
        let Some(id) = jsx::get(Some(ph), "attachmentId").filter(|i| matches!(i, Jv::Str(t) if !t.is_empty() && t.len() <= ID_MAX)) else { continue };
        if out.iter().any(|o| jsx::same(jsx::get(Some(o), "attachmentId"), Some(id))) {
            continue;
        }
        let mut x = Lit::new();
        x.set("attachmentId", Some(id.clone()));
        x.set("mime", Some(image_mime(jsx::get(Some(ph), "mime"))));
        out.push(x.done());
    }
    (!out.is_empty()).then_some(Jv::Arr(out))
}

/// An own entry of „Ferien und Termine": holidays (a span), a Termin that
/// is school-free (`holiday`, the kind from before 5184) or a Termin with
/// school (`event`, 5184 — only shown, the day keeps its lessons), a name,
/// from and to (`to` not before `from`). A device from before 5184 knows no
/// `event` and drops it here, so it never shows it as a free day.
fn free_day(v: Option<&Jv>, at: &Jv) -> Option<Jv> {
    let f = |k: &str| jsx::get(v, k);
    let id = f("id").filter(|i| matches!(i, Jv::Str(t) if !t.is_empty() && t.len() <= ID_MAX))?;
    let kind = f("kind").filter(|k| k.is_str("holidays") || k.is_str("holiday") || k.is_str("event"))?;
    let Some(Jv::Str(name)) = f("name") else { return None };
    let name = text::trim(name);
    if name.is_empty() || !is_day(f("from")) || !is_day(f("to")) || jsx::lt(f("to"), f("from")) {
        return None;
    }
    let mut x = Lit::new();
    x.set("id", Some(id.clone()));
    x.set("kind", Some(kind.clone()));
    x.set("name", Some(area::cut(name, TEXT_MAX)));
    x.set("from", f("from").cloned());
    x.set("to", f("to").cloned());
    x.set("updatedAt", Some(at.clone()));
    Some(x.done())
}

/// A piece of a list by id set (`piece`) or marked removed (`None`, the id
/// from `raw`); a new piece past the caps is not set (`null`).
#[allow(clippy::too_many_arguments)]
fn upsert_piece(cx: &Context, ask: &mut Ask, plan_id: &str, key: &str, raw: Option<&Jv>, piece: Option<Jv>, live_max: usize, raw_max: usize, now: f64) -> Run<Value> {
    let Some(id) = jsx::get(raw, "id").filter(|i| matches!(i, Jv::Str(t) if !t.is_empty() && t.len() <= ID_MAX)).cloned() else {
        return Ok(Value::Null);
    };
    let at = iso_now(now);
    mutate_or(cx, ask, plan_id, now, |_, p| {
        let held: Vec<Jv> = match jsx::get(Some(p), key) {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let mut found = false;
        let mut out = Vec::with_capacity(held.len() + 1);
        for x in held.iter() {
            if jsx::same(jsx::get(Some(x), "id"), Some(&id)) {
                found = true;
                out.push(match &piece {
                    Some(n) => n.clone(),
                    None => {
                        let mut o = Lit::new();
                        o.spread(Some(x));
                        o.set("removed", Some(Jv::Bool(true)));
                        o.set("updatedAt", Some(at.clone()));
                        o.done()
                    }
                });
            } else {
                out.push(x.clone());
            }
        }
        if !found {
            let Some(n) = &piece else { return Ok(Some(p.clone())) };
            if live(&held) >= live_max || held.len() >= raw_max {
                return Ok(None);
            }
            out.push(n.clone());
        }
        let mut o = Lit::new();
        o.spread(Some(p));
        o.set(key, Some(Jv::Arr(out)));
        Ok(Some(o.done()))
    })
}

/// A mark per date (`schoolDays` / `sickDays`, by `date`; `schoolBreaks`,
/// by `from`, 5185): set for `date`, the newest `max` dates kept.
#[allow(clippy::too_many_arguments)]
fn day_mark(cx: &Context, ask: &mut Ask, plan_id: &str, date: &str, key: &str, by: &str, flag: &str, on: bool, max: usize, now: f64) -> Run<Value> {
    let d = Jv::s(date);
    if !is_day(Some(&d)) {
        return Ok(Value::Null);
    }
    let at = iso_now(now);
    mutate(cx, ask, plan_id, now, |_, p| {
        let mut out: Vec<Jv> = match jsx::get(Some(p), key) {
            Some(Jv::Arr(a)) => a.iter().filter(|x| !jsx::same(jsx::get(Some(x), by), Some(&d))).cloned().collect(),
            _ => Vec::new(),
        };
        let mut x = Lit::new();
        x.set(by, Some(d.clone()));
        x.set(flag, Some(Jv::Bool(on)));
        x.set("updatedAt", Some(at.clone()));
        out.push(x.done());
        // The newest dates stay.
        out.sort_by_key(|a| lossy(&jsx::to_js_string(jsx::get(Some(a), by))));
        if out.len() > max {
            out.drain(..out.len() - max);
        }
        let mut o = Lit::new();
        o.spread(Some(p));
        o.set(key, Some(Jv::Arr(out)));
        Ok(o.done())
    })
}

/// `sanitizeFreeDays(raw)` (4234): a free day that does not hold is dropped.
fn sanitize_free_days(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Option<Vec<Jv>> {
    let Some(Jv::Arr(items)) = raw else { return None };
    let mut out = Vec::new();
    for d in items {
        let at = jsx::get(Some(d), "updatedAt");
        if !stamp::acceptable(ask, at, now) {
            continue;
        }
        let Some(at) = at.cloned() else { continue };
        let Some(x) = free_day(Some(d), &at) else { continue };
        let x = if removal(Some(d)) {
            let mut o = Lit::new();
            o.spread(Some(&x));
            o.set("removed", Some(Jv::Bool(true)));
            o.done()
        } else {
            x
        };
        out.push(x);
    }
    Some(out)
}

/// `sanitizeDayMarks(raw, by, flag)` (4234): one mark per date (`by`), the first wins.
fn sanitize_day_marks(ask: &mut Ask, raw: Option<&Jv>, by: &str, flag: &str, now: f64) -> Option<Vec<Jv>> {
    let Some(Jv::Arr(items)) = raw else { return None };
    let mut out: Vec<Jv> = Vec::new();
    for d in items {
        let f = |k: &str| jsx::get(Some(d), k);
        let ok = is_day(f(by))
            && matches!(f(flag), Some(Jv::Bool(_)))
            && stamp::acceptable(ask, f("updatedAt"), now)
            && !out.iter().any(|x| jsx::same(jsx::get(Some(x), by), f(by)));
        if !ok {
            continue;
        }
        let mut x = Lit::new();
        x.set(by, f(by).cloned());
        x.set(flag, f(flag).cloned());
        x.set("updatedAt", f("updatedAt").cloned());
        out.push(x.done());
    }
    Some(out)
}

/// `sanitizeLinks(raw)` (4234): a link that does not hold is dropped.
fn sanitize_links(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Option<Vec<Jv>> {
    let Some(Jv::Arr(items)) = raw else { return None };
    let mut out = Vec::new();
    for l in items {
        if !stamp::acceptable(ask, jsx::get(Some(l), "updatedAt"), now) {
            continue;
        }
        let Some(x) = plan_link(Some(l), None) else { continue };
        let x = if removal(Some(l)) {
            let mut o = Lit::new();
            o.spread(Some(&x));
            o.set("removed", Some(Jv::Bool(true)));
            o.done()
        } else {
            x
        };
        out.push(x);
    }
    Some(out)
}

// ── Receiving ───────────────────────────────────────────────────────────────

/// `sanitizeSlots(raw)` — a row with an over-long id, label or time is
/// dropped (4003c).
fn sanitize_slots(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Vec<Jv> {
    let Some(Jv::Arr(items)) = raw else { return Vec::new() };
    let mut out = Vec::new();
    for s in items {
        let f = |k: &str| jsx::get(Some(s), k);
        let ok = s.truthy()
            && short(f("id"), ID_MAX)
            && short(f("label"), TEXT_MAX)
            && short(f("from"), TIME_MAX)
            && short(f("to"), TIME_MAX)
            && stamp::acceptable(ask, f("updatedAt"), now);
        if !ok {
            continue;
        }
        let mut x = Lit::new();
        for k in ["id", "label", "from", "to"] {
            x.set(k, f(k).cloned());
        }
        x.set("isBreak", matches!(f("isBreak"), Some(Jv::Bool(true))).then_some(Jv::Bool(true)));
        x.set("kind", slot_kind(Some(s)));
        x.set("minutes", slot_minutes(Some(s)));
        x.set("splitDays", split_days(Some(s)));
        x.set("src", f("src").is_some_and(|v| v.is_str("space")).then(|| Jv::s("space")));
        x.set("updatedAt", f("updatedAt").cloned());
        x.set("removed", matches!(f("removed"), Some(Jv::Bool(true))).then_some(Jv::Bool(true)));
        out.push(x.done());
    }
    out
}

/// A string member, or `undefined`.
fn str_or_none(v: Option<&Jv>) -> Option<Jv> {
    v.filter(|v| matches!(v, Jv::Str(_))).cloned()
}

/// `Array.isArray(v) ? v.filter((b) => typeof b === "string") : undefined` —
/// an over-long thing to bring dropped, the first [`BRING_MAX`] kept (4003c).
fn strings_or_none(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(Jv::Arr(a)) => Some(Jv::Arr(a.iter().filter(|b| short(Some(b), BRING_ITEM_MAX)).take(BRING_MAX).cloned().collect())),
        _ => None,
    }
}

/// `sanitizeLessons(raw)` — a lesson with an over-long id, row, subject,
/// room, teacher, substitute or status note is dropped (4003c).
fn sanitize_lessons(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Vec<Jv> {
    let Some(Jv::Arr(items)) = raw else { return Vec::new() };
    let mut out = Vec::new();
    for l in items {
        let f = |k: &str| jsx::get(Some(l), k);
        let ok = l.truthy()
            && short(f("id"), ID_MAX)
            && short(f("slotId"), ID_MAX)
            && short(f("subject"), TEXT_MAX)
            && ["room", "teacher", "substituteTeacher", "substituteRoom"].iter().all(|k| fits(f(k), TEXT_MAX))
            && fits(f("statusNote"), NOTE_MAX)
            && stamp::acceptable(ask, f("updatedAt"), now)
            && int_in(f("weekday"), 0.0, 4.0);
        if !ok {
            continue;
        }
        let mut x = Lit::new();
        x.set("id", f("id").cloned());
        x.set("weekday", f("weekday").cloned());
        x.set("slotId", f("slotId").cloned());
        x.set("week", f("week").filter(|w| w.is_str("A") || w.is_str("B")).cloned());
        x.set("part", lesson_part(f("part")));
        x.set("subject", f("subject").cloned());
        x.set("room", str_or_none(f("room")));
        x.set("teacher", str_or_none(f("teacher")));
        x.set("bring", strings_or_none(f("bring")));
        x.set("src", f("src").is_some_and(|v| v.is_str("space")).then(|| Jv::s("space")));
        x.set("status", f("status").filter(|s| s.is_str("cancelled") || s.is_str("substitution")).cloned());
        x.set("substituteTeacher", str_or_none(f("substituteTeacher")));
        x.set("substituteRoom", str_or_none(f("substituteRoom")));
        x.set("statusNote", str_or_none(f("statusNote")));
        x.set("updatedAt", f("updatedAt").cloned());
        x.set("removed", matches!(f("removed"), Some(Jv::Bool(true))).then_some(Jv::Bool(true)));
        out.push(x.done());
    }
    out
}

/// `sanitizeDays(raw)`: one entry per weekday, the first wins; a weekday
/// with an over-long end time is dropped (4003c).
fn sanitize_days(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Vec<Jv> {
    let Some(Jv::Arr(items)) = raw else { return Vec::new() };
    let mut out: Vec<Jv> = Vec::new();
    for d in items {
        let f = |k: &str| jsx::get(Some(d), k);
        let ok = d.truthy()
            && int_in(f("weekday"), 0.0, 4.0)
            && fits(f("endTime"), TIME_MAX)
            && stamp::acceptable(ask, f("updatedAt"), now)
            && !out.iter().any(|x| jsx::same(jsx::get(Some(x), "weekday"), f("weekday")));
        if !ok {
            continue;
        }
        let mut x = Lit::new();
        x.set("weekday", f("weekday").cloned());
        x.set("endTime", str_or_none(f("endTime")));
        x.set("bring", strings_or_none(f("bring")));
        x.set("updatedAt", f("updatedAt").cloned());
        out.push(x.done());
    }
    out
}

/// `sanitizeImage(raw)` — an over-long attachment id is no picture; the
/// MIME type bounded and an image type, the name trimmed and cut (4003c).
fn sanitize_image(raw: Option<&Jv>) -> Option<Jv> {
    let i = raw.filter(|i| i.truthy())?;
    let f = |k: &str| jsx::get(Some(i), k);
    let Some(id @ Jv::Str(s)) = f("attachmentId") else { return None };
    if s.is_empty() || s.len() > ID_MAX {
        return None;
    }
    let mut x = Lit::new();
    x.set("attachmentId", Some(id.clone()));
    x.set("mime", Some(image_mime(f("mime"))));
    x.set("name", Some(match f("name") {
        Some(Jv::Str(t)) => shown_name(t),
        _ => Jv::s("—"),
    }));
    Some(x.done())
}

/// `sanitizeSpaceLink(raw)`.
fn sanitize_space_link(ask: &mut Ask, raw: Option<&Jv>, now: f64) -> Option<Jv> {
    let l = raw.filter(|l| l.truthy())?;
    let f = |k: &str| jsx::get(Some(l), k);
    let Some(id @ Jv::Str(s)) = f("spaceId") else { return None };
    // 4003c: an over-long house id is no link; the name cut.
    if s.is_empty() || s.len() > ID_MAX || !stamp::acceptable(ask, f("updatedAt"), now) {
        return None;
    }
    let mut x = Lit::new();
    x.set("spaceId", Some(id.clone()));
    x.set("spaceName", Some(match f("spaceName") {
        Some(n @ Jv::Str(t)) if !text::trim(t).is_empty() => if t.len() > TEXT_MAX { area::cut(t, TEXT_MAX) } else { n.clone() },
        _ => Jv::s("—"),
    }));
    x.set("withDetails", Some(Jv::Bool(matches!(f("withDetails"), Some(Jv::Bool(true))))));
    x.set("updatedAt", f("updatedAt").cloned());
    Some(x.done())
}

/// `editors` as stored (5017): the device ids that are strings, not empty
/// and not over-long, each once, the first [`EDITORS_MAX`]; `None` when it
/// is no list.
fn sanitize_editors(raw: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Arr(xs)) = raw else { return None };
    let mut out: Vec<Jv> = Vec::new();
    for x in xs {
        if short(Some(x), ID_MAX) && x.truthy() && !out.iter().any(|y| y.strict_eq(x)) {
            out.push(x.clone());
        }
        if out.len() == EDITORS_MAX {
            break;
        }
    }
    Some(Jv::Arr(out))
}

/// May `sender` change `plan` (5017)? Its creator's account always; with
/// „all" every member (the caller binds the sender to the group); with
/// „chosen" the accounts in `editors`. A plan without `editMode` — every
/// plan from before 5017 — only its creator.
fn may_edit(ask: &mut Ask, plan: Option<&Jv>, sender: &Jv) -> bool {
    if ask.same_account(jsx::get(plan, "createdBy"), Some(sender)) {
        return true;
    }
    match jsx::get(plan, "editMode") {
        Some(m) if m.is_str("all") => true,
        Some(m) if m.is_str("chosen") => match jsx::get(plan, "editors") {
            Some(Jv::Arr(xs)) => xs.iter().any(|e| ask.same_account(Some(e), Some(sender))),
            _ => false,
        },
        _ => false,
    }
}

/// The pure MERGE — each field with its own stamp (name, settings, picture,
/// house link, removal) and a union by id for grid rows, lessons and
/// weekdays (each piece LWW over its `updatedAt`). One for both ways in
/// (1655): a „newest stamp wins" over the whole plan would throw away a
/// lesson entered on one device only.
///
/// `sender` (2950c) is the proven sender when the state comes from a MEMBER
/// (`None` = from my own device through the distributor). The members keep
/// the plan together; REMOVING it only its creator's account may — a new
/// plan that arrives removed too — and no plan changes its group by its id.
/// For every way: stamps valid and not too far ahead.
///
/// 4003c: a plan out of the bounds is refused whole ([`out_of_bounds`]); a
/// NEW plan is not taken while the visible plans fill the cap (none of mine
/// is pushed out for it), nor without a stamp of its own to stand on (its
/// `createdAt`, else the earliest of its name and settings stamps — never
/// this device's clock); my own device naming another group for a known
/// plan is refused like a member.
fn merge(cx: &Context, ask: &mut Ask, raw: Option<&Jv>, sender: Option<&Jv>, now: f64) -> Run<bool> {
    let s = store();
    let inc = match raw {
        Some(x) if x.truthy() => x,
        _ => return Ok(false),
    };
    let f = |k: &str| jsx::get(Some(inc), k);
    let (Some(id @ Jv::Str(_)), Some(group @ Jv::Str(_))) = (f("id"), f("groupId")) else { return Ok(false) };
    if out_of_bounds(Some(inc)) {
        return Ok(false);
    }
    let stamp_or_empty = |ask: &mut Ask, k: &str| if stamp::acceptable(ask, f(k), now) { f(k).cloned() } else { Some(Jv::s("")) };
    let mut clean = Lit::new();
    clean.set("id", Some(id.clone()));
    clean.set("groupId", Some(group.clone()));
    clean.set("name", Some(match f("name") {
        Some(Jv::Str(n)) => area::cut(n, NAME_MAX),
        _ => Jv::s("—"),
    }));
    clean.set("nameUpdatedAt", stamp_or_empty(ask, "nameUpdatedAt"));
    let source = f("source").filter(|v| v.is_str("image") || v.is_str("space") || v.is_str("own")).cloned().unwrap_or_else(|| Jv::s("own"));
    clean.set("source", Some(source));
    clean.set("alternating", Some(Jv::Bool(matches!(f("alternating"), Some(Jv::Bool(true))))));
    clean.set("weekAnchor", sanitize_anchor(f("weekAnchor")));
    clean.set("settingsUpdatedAt", stamp_or_empty(ask, "settingsUpdatedAt"));
    clean.set("slots", Some(Jv::Arr(sanitize_slots(ask, f("slots"), now))));
    clean.set("lessons", Some(Jv::Arr(sanitize_lessons(ask, f("lessons"), now))));
    clean.set("subjects", sanitize_subjects(ask, f("subjects"), now).map(Jv::Arr));
    clean.set("image", sanitize_image(f("image")));
    clean.set("imageUpdatedAt", if stamp::acceptable(ask, f("imageUpdatedAt"), now) { f("imageUpdatedAt").cloned() } else { None });
    clean.set("days", Some(Jv::Arr(sanitize_days(ask, f("days"), now))));
    clean.set("spaceLink", sanitize_space_link(ask, f("spaceLink"), now));
    // 4234: the head of the chain, whose public holidays, free, school and
    // sick days, the plan's links.
    let chain_ok = stamp::acceptable(ask, f("chainUpdatedAt"), now);
    clean.set("chainStart", if chain_ok { f("chainStart").filter(|v| is_hhmm(Some(v))).cloned() } else { None });
    clean.set("lessonMinutes", if chain_ok { f("lessonMinutes").filter(|v| int_in(Some(v), 1.0, MINUTES_MAX)).cloned() } else { None });
    clean.set("chainUpdatedAt", if chain_ok { f("chainUpdatedAt").cloned() } else { None });
    let state_ok = stamp::acceptable(ask, f("holidayStateUpdatedAt"), now)
        && f("holidayState").is_some_and(|v| v.is_str("") || STATES.iter().any(|s| v.is_str(s)));
    clean.set("holidayState", if state_ok { f("holidayState").cloned() } else { None });
    clean.set("holidayStateUpdatedAt", if state_ok { f("holidayStateUpdatedAt").cloned() } else { None });
    clean.set("freeDays", sanitize_free_days(ask, f("freeDays"), now).map(Jv::Arr));
    clean.set("schoolDays", sanitize_day_marks(ask, f("schoolDays"), "date", "school", now).map(Jv::Arr));
    clean.set("schoolBreaks", sanitize_day_marks(ask, f("schoolBreaks"), "from", "school", now).map(Jv::Arr));
    clean.set("sickDays", sanitize_day_marks(ask, f("sickDays"), "date", "sick", now).map(Jv::Arr));
    clean.set("links", sanitize_links(ask, f("links"), now).map(Jv::Arr));
    // 5017: who may change it — taken only whole, with an acceptable stamp.
    let edit_ok = stamp::acceptable(ask, f("editUpdatedAt"), now) && f("editMode").is_some_and(|v| EDIT_MODES.iter().any(|m| v.is_str(m)));
    clean.set("editMode", if edit_ok { f("editMode").cloned() } else { None });
    clean.set("editors", if edit_ok && f("editMode").is_some_and(|v| v.is_str("chosen")) { Some(sanitize_editors(f("editors")).unwrap_or(Jv::Arr(Vec::new()))) } else { None });
    clean.set("editUpdatedAt", if edit_ok { f("editUpdatedAt").cloned() } else { None });
    clean.set("createdBy", Some(match f("createdBy") {
        Some(c @ Jv::Str(_)) => c.clone(),
        _ => Jv::s(""),
    }));
    // No receiver clock (4003c): the plan's own createdAt, else the earliest
    // acceptable of its name and settings stamps, else none (a new plan
    // without one is not taken).
    let created = if stamp::acceptable(ask, f("createdAt"), now) {
        f("createdAt").cloned()
    } else {
        let mut best: Option<(f64, Jv)> = None;
        for k in ["nameUpdatedAt", "settingsUpdatedAt"] {
            if stamp::acceptable(ask, f(k), now) {
                let at = stamp::ms(ask, f(k), now);
                if best.as_ref().is_none_or(|(b, _)| at < *b) {
                    best = f(k).cloned().map(|v| (at, v));
                }
            }
        }
        best.map(|(_, v)| v)
    };
    clean.set("createdAt", created);
    let deleted_ok = matches!(f("deleted"), Some(Jv::Bool(true))) && stamp::acceptable(ask, f("deletedAt"), now);
    clean.set("deleted", deleted_ok.then_some(Jv::Bool(true)));
    clean.set("deletedAt", if deleted_ok { f("deletedAt").cloned() } else { None });
    let cl = clean.done();
    let cf = |k: &str| jsx::get(Some(&cl), k);
    let mut all = s.read(cx);
    let Some(idx) = area::find_index(&all, cf("id"))? else {
        // A NEW plan may come from any member (it is kept together) — as
        // removed only from its creator.
        if let Some(sender) = sender {
            if jsx::truthy(cf("deleted")) && !ask.same_account(cf("createdBy"), Some(sender)) {
                return Ok(false);
            }
            // 5017: nor from a member the plan does not let change it.
            if !may_edit(ask, Some(&cl), sender) {
                return Ok(false);
            }
        }
        if cf("createdAt").is_none() || full(&all) {
            return Ok(false);
        }
        all.push(cl.clone());
        return s.write(cx, ask, all, now); // not stored ⇒ not taken
    };
    let local = all[idx].clone();
    let lf = |k: &str| jsx::get(Some(&local), k);
    // No plan changes its group by its id — from my own device neither (4003c).
    if !jsx::same(lf("groupId"), cf("groupId")) {
        return Ok(false);
    }
    // 5017: a change from a member this device's plan does not let change
    // it is not taken at all.
    if let Some(sender) = sender {
        if !may_edit(ask, Some(&local), sender) {
            return Ok(false);
        }
    }
    let name_newer = stamp::newer(ask, cf("nameUpdatedAt"), lf("nameUpdatedAt"), now);
    let settings_newer = stamp::newer(ask, cf("settingsUpdatedAt"), lf("settingsUpdatedAt"), now);
    // Removal only from the creator's account (2950c).
    let may_remove = match sender {
        None => true,
        Some(sender) => ask.same_account(lf("createdBy"), Some(sender)),
    };
    let del_newer = may_remove && stamp::newer(ask, cf("deletedAt"), lf("deletedAt"), now);
    // Who may change it: only from the creator's account, too (5017).
    let edit_newer = may_remove && stamp::newer(ask, cf("editUpdatedAt"), lf("editUpdatedAt"), now);
    // The picture has its own stamp: a picture TAKEN AWAY is `undefined` and
    // would have nothing else to win against the old one with.
    let image_newer = stamp::newer(ask, cf("imageUpdatedAt"), lf("imageUpdatedAt"), now);
    let house_newer = stamp::newer(ask, jsx::get(cf("spaceLink"), "updatedAt"), jsx::get(lf("spaceLink"), "updatedAt"), now);
    // Rows and lessons: union by id, each piece LWW over updatedAt.
    let union = |ask: &mut Ask, local: Option<&Jv>, clean: Option<&Jv>, key: &str| -> Run<Vec<Jv>> {
        let mut m = KeyMap(Vec::new());
        // A stored list that is no array reads as empty (4003c) — no string
        // walked character by character.
        let local: Vec<Jv> = match local {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        for x in local {
            let k = jsx::prop(Some(&x), key)?.cloned();
            m.set(k.as_ref(), x);
        }
        if let Some(Jv::Arr(xs)) = clean {
            for x in xs {
                let k = jsx::get(Some(x), key);
                let cur = m.get(k);
                if !jsx::truthy(cur) || stamp::newer(ask, jsx::get(Some(x), "updatedAt"), jsx::get(cur, "updatedAt"), now) {
                    m.set(k, x.clone());
                }
            }
        }
        Ok(m.values())
    };
    let slots = union(ask, lf("slots"), cf("slots"), "id")?;
    let lessons = union(ask, lf("lessons"), cf("lessons"), "id")?;
    // The weekdays of a picture plan: each its own stamp.
    let days = union(ask, lf("days"), cf("days"), "weekday")?;
    // The subjects (4123): union by id like the rows — only where one side
    // has them, so a plan from before 4123 stays as it was.
    let subjects = if lf("subjects").is_some() || cf("subjects").is_some() {
        Some(Jv::Arr(union(ask, lf("subjects"), cf("subjects"), "id")?))
    } else {
        None
    };
    // 4234: only where one side has them, so a plan from before stays as it was.
    let mut unions: Vec<(&str, Option<Jv>)> = Vec::new();
    for (k, by) in [("freeDays", "id"), ("schoolDays", "date"), ("schoolBreaks", "from"), ("sickDays", "date"), ("links", "id")] {
        let u = if lf(k).is_some() || cf(k).is_some() { Some(Jv::Arr(union(ask, lf(k), cf(k), by)?)) } else { None };
        unions.push((k, u));
    }
    let chain_newer = stamp::newer(ask, cf("chainUpdatedAt"), lf("chainUpdatedAt"), now);
    let state_newer = stamp::newer(ask, cf("holidayStateUpdatedAt"), lf("holidayStateUpdatedAt"), now);
    let pick = |newer: bool, k: &str| if newer { cf(k).cloned() } else { lf(k).cloned() };
    let mut o = Lit::new();
    o.spread(Some(&local));
    o.set("name", pick(name_newer, "name"));
    o.set("nameUpdatedAt", pick(name_newer, "nameUpdatedAt"));
    o.set("source", pick(settings_newer, "source"));
    o.set("alternating", pick(settings_newer, "alternating"));
    o.set("weekAnchor", pick(settings_newer, "weekAnchor"));
    o.set("settingsUpdatedAt", pick(settings_newer, "settingsUpdatedAt"));
    o.set("deleted", pick(del_newer, "deleted"));
    o.set("deletedAt", pick(del_newer, "deletedAt"));
    for k in ["editMode", "editors", "editUpdatedAt"] {
        o.set(k, pick(edit_newer, k));
    }
    o.set("image", pick(image_newer, "image"));
    o.set("imageUpdatedAt", pick(image_newer, "imageUpdatedAt"));
    o.set("spaceLink", pick(house_newer, "spaceLink"));
    o.set("slots", Some(Jv::Arr(slots)));
    o.set("lessons", Some(Jv::Arr(lessons)));
    o.set("days", Some(Jv::Arr(days)));
    o.set("subjects", subjects);
    for k in ["chainStart", "lessonMinutes", "chainUpdatedAt"] {
        o.set(k, pick(chain_newer, k));
    }
    for k in ["holidayState", "holidayStateUpdatedAt"] {
        o.set(k, pick(state_newer, k));
    }
    for (k, u) in unions {
        o.set(k, u);
    }
    all[idx] = o.done();
    s.write(cx, ask, all, now)
}

/// The record half of `removeGroupTimetableLocal(groupId)` — hard, without
/// a fan-out and without a `deleted` mark: the clean-up at my own leaving
/// (11.26). The ticks and chosen weeks of the plans that go go first (R6);
/// `gone`: the plans that went (`[]` when nothing was stored — then they
/// still stand, no removal note); `packed`: the ticks were written (their
/// event).
fn remove_group(cx: &Context, ask: &mut Ask, group_id: &str, day: &str, now: f64) -> Run<Value> {
    let s = store();
    let all = s.read(cx);
    let g = Jv::s(group_id);
    let mut gone = Vec::new();
    let mut rest = Vec::new();
    for p in &all {
        if area::in_group(p, &g)? {
            gone.push(p.clone());
        }
    }
    for p in &all {
        if !area::in_group(p, &g)? {
            rest.push(p.clone());
        }
    }
    // The trim may ask the web (a stamp's `Date.parse`): asked before the
    // ticks are touched, so a run that stops for an answer leaves no trace.
    let changed = rest.len() != all.len();
    let trimmed = if changed { Some(s.trim(ask, rest, now)) } else { None };
    ask.check()?;
    let ids: Vec<Option<Jv>> = gone.iter().map(|p| jsx::get(Some(p), "id").cloned()).collect();
    let packed = remove_packed_for(cx, &ids, day);
    let stored = match trimmed {
        Some(t) => jsx::place(cx, &s.key, &Jv::Arr(t).text()),
        None => false,
    };
    if !stored {
        gone.clear();
    }
    Ok(json!({ "gone": Jv::Arr(gone).text(), "packed": packed }))
}

/// The record half of `moveGroupTimetableLocal(from, to)` (1414): the same
/// plans under the new id. `moved`: every plan of `to` afterwards, for the
/// mirror to my other devices.
fn move_group(cx: &Context, ask: &mut Ask, from: &str, to: &str, now: f64) -> Run<Value> {
    let zero = || Ok(json!({ "n": 0, "moved": "[]" }));
    if from.is_empty() || to.is_empty() || from == to {
        return zero();
    }
    let s = store();
    let (f, t) = (Jv::s(from), Jv::s(to));
    let mut n = 0;
    let next: Vec<Jv> = s
        .read(cx)
        .into_iter()
        .map(|p| {
            if jsx::same(jsx::get(Some(&p), "groupId"), Some(&f)) {
                n += 1;
                let mut o = Lit::new();
                o.spread(Some(&p));
                o.set("groupId", Some(t.clone()));
                o.done()
            } else {
                p
            }
        })
        .collect();
    if n == 0 {
        return zero();
    }
    let moved: Vec<Jv> = next.iter().filter(|p| jsx::same(jsx::get(Some(p), "groupId"), Some(&t))).cloned().collect();
    if !s.write(cx, ask, next, now)? {
        return zero(); // not stored ⇒ not moved (2950c)
    }
    Ok(json!({ "n": n, "moved": Jv::Arr(moved).text() }))
}

// ── This device's records: the packed ticks, the chosen week ────────────────

/// `JSON.parse(readLocal(key) ?? "null")`: `None` when it throws.
fn parsed(cx: &Context, key: &LocalKey) -> Option<Jv> {
    match jsx::read(cx, key) {
        None => Some(Jv::Null),
        Some(t) => Jv::parse(&t),
    }
}

/// `Object.entries(v)` of an object or an array.
fn entries(v: &Jv) -> Vec<(String, Jv)> {
    match v {
        Jv::Obj(o) => o.iter().map(|(k, x)| (k.to_string(), x.clone())).collect(),
        Jv::Arr(a) => a.iter().enumerate().map(|(i, x)| (i.to_string(), x.clone())).collect(),
        _ => Vec::new(),
    }
}

/// `obj[k] = v` on an object without a prototype (4003c): every plan id,
/// `__proto__` and `constructor` too, is an own member like any other.
fn assign(o: &mut JsObject<Jv>, k: &str, v: Jv) {
    o.set(k, v);
}

/// `readPacked()`: today's ticks per plan. The ticks of another day are not
/// read but dropped — also from the disk (2950c). Broken = empty.
fn read_packed(cx: &Context, day: &str) -> JsObject<Jv> {
    let mut items = JsObject::new();
    let Some(raw) = parsed(cx, &PACKED) else { return items };
    if !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
        return items;
    }
    let today = raw.get("tag").is_some_and(|t| t.is_str(day));
    if !today {
        let _ = cx.store.remove(&PACKED);
        return items;
    }
    let Some(stored @ (Jv::Obj(_) | Jv::Arr(_))) = raw.get("items") else { return items };
    for (k, v) in entries(stored) {
        if let Jv::Arr(a) = v {
            assign(&mut items, &k, Jv::Arr(a.into_iter().filter(|x| matches!(x, Jv::Str(_))).collect()));
        }
    }
    items
}

/// `writePacked(store)`: `true` = it lies there (no ticks: the key goes).
fn write_packed(cx: &Context, day: &str, items: JsObject<Jv>) -> bool {
    if items.is_empty() {
        let _ = cx.store.remove(&PACKED);
        return true;
    }
    let mut o = JsObject::new();
    o.set("tag", Jv::s(day));
    o.set("items", Jv::Obj(items));
    jsx::write(cx, &PACKED, &Jv::Obj(o).text())
}

/// `setPacked(planId, item, packed)`: an item ticked for today or the tick
/// taken away; the list as it lies afterwards (the old one when it was not
/// stored, 1409g).
fn set_packed(cx: &Context, plan_id: &str, item: &str, packed: bool, day: &str) -> String {
    let mut items = read_packed(cx, day);
    // Own members only (4003c): the stored lists are arrays (`read_packed`).
    let cur: Vec<Jv> = match items.get(plan_id) {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let it = Jv::s(item);
    let next: Vec<Jv> = if packed {
        if cur.iter().any(|x| x.strict_eq(&it)) { cur.clone() } else { cur.iter().cloned().chain(std::iter::once(it)).collect() }
    } else {
        cur.iter().filter(|x| !x.strict_eq(&it)).cloned().collect()
    };
    if next.is_empty() {
        items.remove(plan_id);
    } else {
        items.set(plan_id, Jv::Arr(next.clone()));
    }
    let kept = if write_packed(cx, day, items) { next } else { cur };
    Jv::Arr(kept).text()
}

/// `readChosenWeeks()`: only „B" is kept; broken = week A everywhere.
fn read_weeks(cx: &Context) -> JsObject<Jv> {
    let mut out = JsObject::new();
    let Some(raw @ (Jv::Obj(_) | Jv::Arr(_))) = parsed(cx, &WEEK) else { return out };
    for (k, v) in entries(&raw) {
        if v.is_str("B") {
            assign(&mut out, &k, Jv::s("B"));
        }
    }
    out
}

fn write_weeks(cx: &Context, weeks: JsObject<Jv>) -> bool {
    if weeks.is_empty() {
        let _ = cx.store.remove(&WEEK);
        return true;
    }
    jsx::write(cx, &WEEK, &Jv::Obj(weeks).text())
}

/// `readViews()` (4013g): an object's `pictures` and `week`, into a PLAIN
/// object — `__proto__` sets nothing there, every other name is an own
/// member; anything but an object reads as none.
fn read_views(cx: &Context) -> JsObject<Jv> {
    let mut out = JsObject::new();
    if let Some(Jv::Obj(o)) = parsed(cx, &VIEW) {
        for (k, v) in o.iter() {
            if k != "__proto__" && (v.is_str("pictures") || v.is_str("week")) {
                out.set(k, v.clone());
            }
        }
    }
    out
}

/// `setTimetableView(planId, view)`: the timeline drops the entry; the
/// whole map is written (`false` = not stored).
fn set_view(cx: &Context, plan_id: &str, view: &str) -> bool {
    let mut all = read_views(cx);
    if view == "timeline" {
        all.remove(plan_id);
    } else if plan_id != "__proto__" {
        all.set(plan_id, Jv::s(view));
    }
    jsx::write(cx, &VIEW, &Jv::Obj(all).text())
}

/// `forgetViews(ids)` (R6): the views of plans that went; written only when one went.
fn forget_views(cx: &Context, ids: &[String]) {
    let mut all = read_views(cx);
    let mut changed = false;
    for id in ids {
        if all.remove(id).is_some() {
            changed = true;
        }
    }
    if changed {
        jsx::write(cx, &VIEW, &Jv::Obj(all).text());
    }
}

/// `setChosenTimetableWeek(planId, week)`: `false` = not stored.
fn set_week(cx: &Context, plan_id: &str, week: &str) -> bool {
    let mut weeks = read_weeks(cx);
    // `(store[planId] ?? "A") === week`, own members only (4003c).
    let cur_is = match weeks.get(plan_id) {
        Some(v) => v.is_str(week),
        None => week == "A",
    };
    if cur_is {
        return true;
    }
    if week == "B" {
        assign(&mut weeks, plan_id, Jv::s("B"));
    } else {
        weeks.remove(plan_id);
    }
    write_weeks(cx, weeks)
}

/// `removePackedForPlans(planIds)` with `forgetChosenWeeks` (R6): the ticks
/// and chosen weeks of plans that went. `true` = the ticks were written
/// (their event fires).
fn remove_packed_for(cx: &Context, ids: &[Option<Jv>], day: &str) -> bool {
    if ids.is_empty() {
        return false;
    }
    let keys: Vec<String> = ids.iter().map(|id| key_of(id.as_ref())).collect();
    // `Object.hasOwn(store, id)` (4003c).
    let held = |o: &JsObject<Jv>, k: &str| o.contains(k);
    let mut weeks = read_weeks(cx);
    let mut changed = false;
    for k in &keys {
        if held(&weeks, k) {
            weeks.remove(k);
            changed = true;
        }
    }
    if changed {
        write_weeks(cx, weeks);
    }
    let mut items = read_packed(cx, day);
    let mut changed = false;
    for k in &keys {
        if held(&items, k) {
            items.remove(k);
            changed = true;
        }
    }
    changed && {
        write_packed(cx, day, items);
        true
    }
}
