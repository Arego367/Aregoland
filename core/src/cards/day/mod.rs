//! Card 5, Day („Alltag", `Doku/5 Day Module.md`), in the core — in the
//! cards module (card 0.134.5). Its first part is the OCCURRENCE MODEL: on
//! which days an appointment or a recurring task stands, how a series is
//! cut, what a span looks like per day. Three parts, all of them pure rules
//! (no store, no clock):
//!
//! * `rrule` — recurrence rules (`rrule.ts`): parse, build, the form check,
//!   trimming before an occurrence, the expansion, the next occurrence, the
//!   label's i18n keys;
//! * `series` — series editing (`rrule-split.ts`): part editing, sameRRule,
//!   occurrences before a date, anchors moved, the split and the trimmed
//!   series records;
//! * `span` — day spans (`event-span.ts`): minutes, local calendar days,
//!   the span of an occurrence, its day pieces, skipped days, display copies.
//!
//! Its second part (3897a) is the EVENT STORE AND THE DAY FRAME, with the
//! store: `events` (the own appointments and a received answer,
//! [`events`]; what a new one starts with, [`form_defaults`]), `labels`, `alt` (the counter-proposal inbox and whether a
//! proposal applies), `days` (the „Tage" view and the widget filter), `grid`
//! (the rolling days), `frame` (the cancelled appointment's entry, the
//! probe's count lines, the weekday summary) — [`frame`] — and `layout` (Settings → Alltag,
//! [`layout`]).
//!
//! Since 4024 part `rooms` ([`rooms`]): a room task with a due date as a
//! read-only entry of the own calendar, its colour and its ids (5.53, 6.34d).
//!
//! Since 4025 part `bookings` ([`bookings`]): the booking templates and
//! requests of card 6 6.12 with the moderator's decisions, and part `blocks`
//! ([`blocks`]): the time block on a day, the pause that follows its
//! appointment, the block types and the do-not-disturb of the running block
//! (5.10).
//!
//! Since 4098 part `invitations` ([`invitations`]): the received
//! appointment invitations, the calendar's send queue rules and the shield
//! (5.6, 5.32).
//!
//! Since 4026 part `absence` ([`absence`]): the absence state of a Haus of
//! card 6 6.11 — the store, a member's view, the founder's distribution and
//! its half of a report or a withdrawal.
//!
//! Since 4099 part `taskinvites` ([`task_invitations`]): the send queue of
//! invited tasks and lists, the contact rebuilders and the receivers of what
//! the other members send (5.41, 5.60) — questions only.
//!
//! Since 4100 part `sync` ([`sync`]): card 5 between the own devices (the
//! calendar and task pots' merge) and the shared appointments' resync after
//! a device loss (5.32, 5.38, 901c).
//!
//! Since 4027 part `birthdays` ([`birthdays`]): the birthdays' date rules,
//! the hand-entered ones, the contacts' and what the Alltag shows (5.11);
//! part `subs` ([`birthdays::subs`]): the one-time end of the in-app calendar
//! subscriptions (5.31); part `widget` ([`widget`]): the home screen widgets'
//! days and month grids (5.56).
//!
//! Since 4460b part `choices` ([`choices`]): an appointment's duration
//! choices — the built-in and own durations and how a duration is written
//! (5.4); and in part `invitations` the gate of an incoming invitation (5.6).
//! Since 4460c part `triggers`: the push triggers of shared tasks and lists
//! (5.41, 5.60) — the switches, the fire dialogue, what they show and the
//! Alltag wake notice's words (the rules: `crate::cards::app::push_triggers`).
//! Since 4460j part `alt` answers too which way a conflict's decline goes
//! (`declineWay`) and what a guardian's answer to a child's proposal files
//! (`proposalAnswer`) — [`answers`]. Since 4460au part `taskinvites` answers
//! too what a deleted shared task or list sends, an invite's recipient
//! groups, a list's peer proofs, a leave's end state and a received task's
//! nudge — [`task_messages`]. Since 4460av part `bookings` holds the booking
//! flow too (counter proposals settled, a cancelled booking's request, the
//! Gast's empty view, the views due after a member change, what a relay
//! message does) — [`booking_flow`].
//! Since 4460bg part `absence` answers too whom a pull and a member's report
//! or withdrawal go to, that „Krank" needs its consent, what an incoming
//! absence message does and the shown type with its label key —
//! [`absence_flow`].
//! Since 4460aw part `blocks` answers too the do-not-disturb at a local clock,
//! for a sender and over all three quiet sources, and a block type's label —
//! [`block_dnd`].
//! Since 4460bq part `reminders` answers too what the local runner's round
//! does and a fired reminder's words — [`reminder_tick`] — and its block
//! planner looks the days ahead itself.
//! Since 4460br it answers the sync's rules too — the immediate sync's gap,
//! the quiet deferrals, a server answer's next step, the empty plans and the
//! remembered stamp — [`reminder_sync`].
//! Since 4460ay part `tasks` answers too the shopping list's view by store
//! (the platform's collation handed in as places), whether a tick stands,
//! whom an announcement reaches, the profiles' tagged pots, the waiting
//! list's shape, what a send leaves and the move of the old waiting list —
//! [`shopping_flow`].
//!
//! Questions and actions alike: `{"<part>": {"q": "<name>", "args": "<JSON
//! text>"}}`. The arguments cross as ONE text and the answer is one text
//! `{"v": …}` (`src/app/lib/day-core.ts`): `undefined` is the marker
//! `{"\u0000u":1}`, a non-finite number `{"\u0000n":"NaN"}`, strings keep
//! lone surrogates and records their member order — what the web wrote is
//! what the core writes. Where the web code threw a `TypeError` on a broken
//! value, the core answers `format: TypeError: …` and the adapter throws a
//! TypeError.
//!
//! The questions are read by hand (`crate::jsv::wire`), not by serde's
//! derived tagged-enum readers (~100 KB of WebAssembly per part, 3642bi).

use serde::de::{Deserialize, Deserializer, Error as _};
use serde_json::{Map, Value};

use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

// The occurrence model's parts are inline modules at the end of this file
// (one file kept 3770's change within 40 files, Tasks.md 3170): `js`,
// `rrule`, `series`, `span`. The store parts of 3897a are files of their own.
pub mod absence;
pub mod absence_flow;
pub mod birthdays;
pub mod block_dnd;
pub mod block_list;
pub mod blocks;
pub mod booking_flow;
mod booking_devices;
pub mod choices;
pub mod bookings;
pub mod day_rows;
pub mod events;
pub mod form_defaults;
pub mod answers;
pub mod frame;
pub mod ics;
pub mod invitations;
pub mod layout;
pub mod past;
pub mod places;
pub mod members;
pub mod received;
pub mod reminder_sync;
pub mod relay_queue;
pub mod reminder_tick;
pub mod reminders;
pub mod rewards;
pub mod rooms;
pub mod shopping;
pub mod shopping_flow;
pub mod household;
pub mod store;
pub mod sync;
pub mod own_answer;
pub mod own_list;
pub mod own_task;
pub mod tasks;
pub mod task_editor;
pub mod task_group;
pub mod task_photos;
pub mod task_together;
pub mod task_invitations;
pub mod task_messages;
pub mod week_plan;
pub mod widget;
pub mod wire;

use js::{decode, mark, or_undef, R};

#[derive(Debug, Default)]
pub struct Day;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Part {
    Rrule,
    Series,
    Span,
    Events,
    Labels,
    Alt,
    Layout,
    Days,
    Grid,
    Frame,
    Tasks,
    Reminders,
    Ics,
    Wire,
    Rooms,
    Bookings,
    Blocks,
    Invitations,
    Absence,
    Taskinvites,
    Sync,
    Birthdays,
    Subs,
    Widget,
    Choices,
    Triggers,
    WeekPlan,
}

impl Part {
    fn of(name: &str) -> Option<Part> {
        Some(match name {
            "rrule" => Part::Rrule,
            "series" => Part::Series,
            "span" => Part::Span,
            "events" => Part::Events,
            "labels" => Part::Labels,
            "alt" => Part::Alt,
            "layout" => Part::Layout,
            "days" => Part::Days,
            "grid" => Part::Grid,
            "frame" => Part::Frame,
            "tasks" => Part::Tasks,
            "reminders" => Part::Reminders,
            "ics" => Part::Ics,
            "wire" => Part::Wire,
            "rooms" => Part::Rooms,
            "bookings" => Part::Bookings,
            "blocks" => Part::Blocks,
            "invitations" => Part::Invitations,
            "absence" => Part::Absence,
            "taskinvites" => Part::Taskinvites,
            "sync" => Part::Sync,
            "birthdays" => Part::Birthdays,
            "subs" => Part::Subs,
            "widget" => Part::Widget,
            "choices" => Part::Choices,
            "triggers" => Part::Triggers,
            "weekPlan" => Part::WeekPlan,
            _ => return None,
        })
    }

    fn name(self) -> &'static str {
        match self {
            Part::Rrule => "rrule",
            Part::Series => "series",
            Part::Span => "span",
            Part::Events => "events",
            Part::Labels => "labels",
            Part::Alt => "alt",
            Part::Layout => "layout",
            Part::Days => "days",
            Part::Grid => "grid",
            Part::Frame => "frame",
            Part::Tasks => "tasks",
            Part::Reminders => "reminders",
            Part::Ics => "ics",
            Part::Wire => "wire",
            Part::Rooms => "rooms",
            Part::Bookings => "bookings",
            Part::Blocks => "blocks",
            Part::Invitations => "invitations",
            Part::Absence => "absence",
            Part::Taskinvites => "taskinvites",
            Part::Sync => "sync",
            Part::Birthdays => "birthdays",
            Part::Subs => "subs",
            Part::Widget => "widget",
            Part::Choices => "choices",
            Part::Triggers => "triggers",
            Part::WeekPlan => "weekPlan",
        }
    }
}

/// One question: its part, its name and its arguments (an object).
#[derive(Debug, Clone)]
pub struct DayQuery {
    pub part: Part,
    pub q: String,
    pub args: Jv,
}

/// One action (3897a): the same shape as a question — part, name, arguments.
#[derive(Debug, Clone)]
pub struct DayAction {
    pub part: Part,
    pub q: String,
    pub args: Jv,
}

/// `{"<part>": {"q": name, "args": text}}` of a question (`what` =
/// „question") or an action.
fn read_call(v: Value, what: &str) -> Result<(Part, String, Jv), String> {
    let Value::Object(m) = v else { return Err(format!("day {what}: expected an object")) };
    let mut it = m.into_iter();
    let (Some((part, body)), None) = (it.next(), it.next()) else { return Err(format!("day {what}: expected exactly one part")) };
    let Some(part) = Part::of(&part) else { return Err(format!("day {what}: unknown variant `{part}`")) };
    let tag: &'static str = if what == "action" { "day action" } else { "day question" };
    let (q, mut m) = Members::tagged(body, "q", tag)?;
    let text = m.string("args")?;
    m.done()?;
    let args = Jv::parse(&text).ok_or_else(|| format!("day {what}: `args` is no JSON"))?;
    if !args.is_obj() {
        return Err(format!("day {what}: `args` is no object"));
    }
    Ok((part, q, decode(args)))
}

impl<'de> Deserialize<'de> for DayAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (part, q, args) = read_call(Value::deserialize(d)?, "action").map_err(D::Error::custom)?;
        Ok(DayAction { part, q, args })
    }
}

impl<'de> Deserialize<'de> for DayQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (part, q, args) = read_call(Value::deserialize(d)?, "question").map_err(D::Error::custom)?;
        Ok(DayQuery { part, q, args })
    }
}

/// The named argument (`undefined` = None).
fn arg<'a>(args: &'a Jv, name: &str) -> Option<&'a Jv> {
    js::def(args.get(name))
}

fn strs(v: Vec<Jv>) -> Jv {
    Jv::Arr(v)
}

fn segs(v: Vec<span::Seg>) -> Jv {
    Jv::Arr(v.iter().map(span::Seg::to_jv).collect())
}

/// The answer text `{"v": …}`.
fn answer(v: Option<Jv>) -> Value {
    let mut o = JsObject::new();
    o.set("v", mark(&or_undef(v)));
    Value::String(Jv::Obj(o).text())
}

fn unknown(part: &str, q: &str) -> CoreError {
    CoreError::Format(format!("day {part} question: unknown variant `{q}`"))
}

fn rrule_q(q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "parse" => Some(rrule::parse(g("rrule"))?.map_or(Jv::Null, |p| p.to_jv())),
        "build" => Some(Jv::Str(rrule::build(g("opts"))?)),
        "editable" => Some(Jv::Bool(rrule::editable(g("rrule"))?)),
        "truncate" => rrule::truncate(g("rrule"), g("instanceDate"), g("startDate"))?,
        "expand" => Some(strs(rrule::expand(g("startDate"), g("rrule"), g("rangeStart"), g("rangeEnd"), g("exdates"))?)),
        "next" => Some(rrule::next_after(g("startDate"), g("rrule"), g("afterDate"))?.unwrap_or(Jv::Null)),
        "label" => Some(Jv::Arr(rrule::label(g("rrule"))?)),
        other => return Err(unknown("rrule", other)),
    })
}

fn series_q(q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "part" => series::part(g("rrule"), g("key"))?.map(Jv::Str),
        "withPart" => Some(Jv::Str(series::with_part(g("rrule"), g("key"), g("value"))?)),
        "same" => Some(Jv::Bool(series::same_rule(g("a"), g("b"))?)),
        "before" => Some(Jv::Num(series::before(g("start"), g("rrule"), g("date"))?)),
        "hasOccurrences" => Some(Jv::Bool(series::has_occurrences(g("ev"))?)),
        "split" => Some(series::split_at(g("master"), g("instanceDate"), g("edited"), g("newId"))?),
        "truncate" => Some(series::truncate(g("master"), g("instanceDate"))?),
        "occurrenceStart" => series::occurrence_start(g("ev"), g("pieceDate"))?,
        "dragged" => Some(frame::dragged(g("ev"), g("pieceDate"), g("pieceStartTime"), g("toDate"), g("startMin"))?),
        "moved" => Some(frame::moved(g("ev"), g("instanceDate"), g("date"), g("startTime"), g("scope"))?),
        other => return Err(unknown("series", other)),
    })
}

fn span_q(q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "toMinutes" => Some(Jv::Num(span::to_minutes(g("time"))?)),
        "fromMinutes" => Some(Jv::Str(span::from_minutes(g("min")))),
        "shift" => Some(Jv::Str(span::shift_date(g("date"), g("offset"))?)),
        "between" => Some(Jv::Num(span::days_between(g("from"), g("to"))?)),
        "durationMinutes" => span::duration_minutes(g("duration"), g("customMinutes")),
        "durationFrom" => Some(span::duration_from(g("mins"))),
        "hasSpan" => Some(Jv::Bool(span::has_span(g("ev"))?)),
        "resolve" => Some(span::resolve(g("ev"), g("instanceDate"))?.to_jv()),
        "segments" => Some(segs(span::segments(g("ev"), g("instanceDate"))?)),
        "expand" => Some(segs(span::expand_segments(g("ev"), g("rangeStart"), g("rangeEnd"))?)),
        "skipped" => Some(strs(span::skipped(g("ev"))?)),
        "shiftSkip" => span::shift_skip(g("skipDays"), js::to_num(g("delta")))?,
        "occurrenceSkip" => span::occurrence_skip(g("master"), g("instanceDate"), g("newDate"))?,
        "withMoved" => Some(span::with_moved(g("before"), g("after"))?),
        "starts" => Some(strs(span::instance_starts(g("ev"), g("rangeStart"), g("rangeEnd"))?)),
        "dates" => Some(strs(span::dates_in_range(g("ev"), g("rangeStart"), g("rangeEnd"))?)),
        "occursOn" => Some(Jv::Bool(span::occurs_on(g("ev"), g("date"))?)),
        "displayOne" => Some(span::display_patch(g("ev"), g("seg"))?.unwrap_or(Jv::Null)),
        "display" => Some(Jv::Arr(span::display(g("ev"), g("rangeStart"), g("rangeEnd"))?)),
        other => return Err(unknown("span", other)),
    })
}

fn list(v: Vec<Jv>) -> Jv {
    Jv::Arr(v)
}

/// The questions of the store parts (3897a).
fn store_q(cx: &Context, part: Part, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    let none = || Err(unknown(part.name(), q));
    if part == Part::Tasks {
        return tasks::query(cx, q, a);
    }
    if part == Part::Reminders {
        return reminders::query(cx, q, a);
    }
    if part == Part::Ics {
        return ics::query(q, a);
    }
    if part == Part::Wire {
        return wire::query(q, a);
    }
    if part == Part::Taskinvites {
        return task_invitations::query(cx, q, a);
    }
    if part == Part::Rooms {
        return rooms::query(q, a);
    }
    if part == Part::Bookings {
        return bookings::query(cx, q, a);
    }
    if part == Part::Blocks {
        return blocks::query(cx, q, a);
    }
    if part == Part::Invitations {
        return invitations::query(cx, q, a);
    }
    if part == Part::Absence {
        return absence::query(cx, q, a);
    }
    if part == Part::Birthdays {
        return birthdays::query(cx, q, a);
    }
    if part == Part::Subs {
        return birthdays::subs::query(cx, q);
    }
    if part == Part::Widget {
        return widget::query(cx, q, a);
    }
    if part == Part::Choices {
        return choices::query(cx, q, a);
    }
    if part == Part::WeekPlan {
        return week_plan::query(q, a);
    }
    if part == Part::Triggers {
        return crate::cards::app::push_triggers::day_query(q, a);
    }
    if part == Part::Sync {
        return sync::call(cx, q, a);
    }
    Ok(match (part, q) {
        (Part::Events, "load") => Some(list(events::load(cx))),
        (Part::Events, "formDefaults") => Some(form_defaults::load(cx)),
        (Part::Events, "strict") => Some(events::strict(cx).map_or(Jv::Null, list)),
        (Part::Events, "upsertPlan") => Some(events::upsert_plan(cx, a)?),
        (Part::Events, "deletePlan") => Some(events::delete_plan(cx, a)?),
        (Part::Events, "duplicate") => Some(events::duplicate(a)?),
        (Part::Events, "skipState") => Some(events::skip_state(a)?),
        (Part::Events, "skipDayPlan") => Some(events::skip_day_plan(cx, a)?),
        (Part::Events, "inMyCalendar") => Some(Jv::Bool(events::in_my_calendar(g("ev"))?)),
        (Part::Labels, "load") => Some(list(frame::labels_load(cx))),
        (Part::Alt, "load") => Some(list(frame::alt_load(cx))),
        (Part::Alt, "applyState") => Some(frame::alt_apply_state(g("events"), g("prop"), g("proven"))?),
        (Part::Alt, "applied") => Some(frame::alt_applied(g("ev"), g("prop"))?),
        (Part::Alt, "target") => Some(frame::conflict_target(g("a"), g("b"), g("kind"), g("me"))?),
        (Part::Alt, "dismissals") => Some(list(frame::dismissals(cx))),
        (Part::Alt, "declineWay") => Some(answers::decline_way(g("ev"), g("me"))?),
        (Part::Alt, "proposalAnswer") => Some(answers::proposal_answer(cx, g("outbox"), g("res"), g("peer"), g("proven"))?),
        (Part::Layout, "load") => Some(layout::load(cx)),
        (Part::Layout, "normalize") => Some(layout::normalize(cx, g("raw"))),
        (Part::Layout, "birthdays") => Some(layout::birthdays(cx)),
        (Part::Layout, "atOnce") => Some(places::at_once(cx)),
        (Part::Layout, "houseStage") => Some(places::house_stage(cx, g("house"))),
        (Part::Layout, "cards") => Some(layout::cards(cx, js::truthy(g("children")))),
        (Part::Layout, "cookingShops") => Some(layout::cooking_shops(cx, g("layout"))?),
        (Part::Days, "config") => Some(frame::days_config(cx)),
        (Part::Days, "widgetFilter") => Some(frame::widget_filter(cx)),
        (Part::Grid, "rolling") => Some(list(frame::rolling(g("anchor"), g("count"), g("days"), false))),
        (Part::Grid, "rollingBefore") => Some(list(frame::rolling(g("anchor"), g("count"), g("days"), true))),
        (Part::Grid, "count") => Some(Jv::Num(frame::rolling_count(g("count")))),
        (Part::Grid, "days") => Some(list(frame::rolling_days(g("days")).into_iter().map(Jv::Num).collect())),
        (Part::Frame, "housePosts") => Some(frame::house_posts(g("spaces"))),
        (Part::Frame, "houseLayers") => Some(sync::layers_for(g("houses"), g("layers"))?.map_or(Jv::Null, Jv::Arr)),
        (Part::Frame, "houseRecords") => Some(list(frame::house_records(g("posts"), g("layers"))?)),
        (Part::Frame, "conflicts") => Some(list(frame::conflicts(g("sources"), g("from"), g("days"), g("dismissed"))?)),
        (Part::Frame, "search") => Some(list(frame::search(g("events"), g("query"), g("from"), g("to"), g("labels"), g("people"))?)),
        (Part::Frame, "dayMap") => Some(frame::day_map(g("sources"), g("rangeStart"), g("rangeEnd"))?),
        (Part::Frame, "storage") => frame::storage(cx),
        (Part::Frame, "storageKeys") => Some(list(frame::storage_keys())),
        (Part::Frame, "withdrawn") => Some(list(frame::withdrawn(g("echoes"))?)),
        (Part::Frame, "withdrawnId") => frame::withdrawn_id(g("id"))?,
        (Part::Frame, "shownCalendar") => Some(Jv::s(&frame::shown_calendar(Some(a))?)),
        (Part::Frame, "shownTasks") => Some(Jv::s(&frame::shown_tasks(Some(a))?)),
        (Part::Frame, "weekdays") => Some(frame::weekdays(g("selected"), g("shortNames"), g("everyDay"))?),
        _ => return none(),
    })
}

/// The actions of the store parts (3897a).
fn store_a(cx: &Context, part: Part, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    if part == Part::Tasks {
        return tasks::act(cx, q, a);
    }
    if part == Part::Bookings {
        return bookings::act(cx, q, a);
    }
    if part == Part::Blocks {
        return blocks::act(cx, q, a);
    }
    if part == Part::Invitations {
        return invitations::act(cx, q, a);
    }
    if part == Part::Absence {
        return absence::act(cx, q, a);
    }
    if part == Part::Birthdays {
        return birthdays::act(cx, q, a);
    }
    if part == Part::Choices {
        return choices::act(cx, q, a);
    }
    if part == Part::Subs {
        return birthdays::subs::act(cx, q);
    }
    if part == Part::Sync {
        return sync::call(cx, q, a);
    }
    Ok(match (part, q) {
        (Part::Events, "save") => {
            events::save(cx, g("events"))?;
            None
        }
        (Part::Events, "takeIn") => Some(events::take_in(cx, g("events"))?),
        (Part::Events, "saveFormDefaults") => Some(form_defaults::save(cx, a)?),
        (Part::Events, "rsvp") => Some(events::rsvp(cx, g("eventId"), g("status"), g("proven"))?),
        (Part::Frame, "room") => Some(Jv::Bool(cx.store.need_room())),
        (Part::Labels, "save") => {
            frame::labels_save(cx, g("labels"))?;
            None
        }
        (Part::Labels, "remove") => Some(frame::labels_remove(cx, g("id"))?),
        (Part::Alt, "save") => {
            frame::alt_save(cx, g("items"))?;
            None
        }
        (Part::Alt, "add") => Some(frame::alt_add(cx, g("entry"))?),
        (Part::Alt, "dismiss") => Some(frame::dismiss(cx, g("key"))?),
        (Part::Alt, "resolve") => Some(Jv::Bool(frame::alt_resolve(cx, g("id"))?)),
        (Part::Layout, "save") => Some(layout::save(cx, g("value"))),
        (Part::WeekPlan, "handle") => Some(week_plan::handle(cx, g("day"), g("today"))?),
        (Part::Layout, "birthdays") => Some(layout::birthdays_set(cx, g("set").unwrap_or(&Jv::Null))),
        (Part::Layout, "atOnce") => Some(places::set_at_once(cx, g("n"))),
        (Part::Layout, "placesTake") => Some(places::take(cx, g("value"))),
        (Part::Layout, "houseStage") => Some(places::set_house_stage(cx, g("house"), g("stage"))),
        (Part::Layout, "setCard") => Some(layout::set_card(cx, g("key"), g("state"))),
        (Part::Layout, "placeCard") => Some(layout::place_card(cx, g("key"), g("to"), js::truthy(g("children")))),
        (Part::Layout, "cooking") => Some(layout::cooking_set(cx, g("set").unwrap_or(&Jv::Null))),
        (Part::Days, "set") => Some(frame::days_set(cx, g("set").unwrap_or(&Jv::Null))?),
        (Part::Days, "saveWidgetFilter") => {
            frame::widget_save(cx, g("value"))?;
            None
        }
        _ => return Err(unknown(part.name(), q)),
    })
}

impl ViewModel for Day {
    const CARD: Card = Card::Day;
    /// Everything of this part comes through its questions; the read model
    /// is empty.
    type Read = Map<String, Value>;
    type Action = DayAction;
    type Query = DayQuery;
    type Done = Value;

    fn read(&self, _cx: &Context) -> Result<Map<String, Value>, CoreError> {
        Ok(Map::new())
    }

    fn query(&self, cx: &Context, q: DayQuery) -> Result<Value, CoreError> {
        let v = match q.part {
            Part::Rrule => rrule_q(&q.q, &q.args)?,
            Part::Series => series_q(&q.q, &q.args)?,
            Part::Span => span_q(&q.q, &q.args)?,
            part => store_q(cx, part, &q.q, &q.args)?,
        };
        Ok(answer(v))
    }

    fn act(&mut self, cx: &Context, a: DayAction) -> Result<Value, CoreError> {
        // The tasks tell their own writes (`Session::commit_told`): the day's read settles weeks each time and mostly writes nothing.
        let told = a.part == Part::Tasks;
        let before = cx.store.refusals();
        let by_itself = a.part == Part::Tasks && tasks::answers_refusal(&a.q);
        let v = match a.part {
            Part::Rrule | Part::Series | Part::Span => return Err(unknown(a.part.name(), &a.q)),
            part => store_a(cx, part, &a.q, &a.args)?,
        };
        // The contract (`ViewModel::act`): a change the module wrote is told.
        // Missing until 3997: the native bindings heard nothing for card 5.
        if !told {
            cx.changes.changed(Card::Day);
        }
        // A write the store refused is no success (4477aeq): the form stays open, nothing goes out, a packet gets no receipt.
        if by_itself { Ok(answer(v)) } else { cx.kept(before, answer(v)) }
    }
}


pub mod js {
    //! JavaScript's value and date rules as card 5's occurrence code meets them
    //! (`rrule.ts`, `rrule-split.ts`, `event-span.ts` and calendar-grid's local
    //! dates). The web code works on whatever a stored or synced record holds, so
    //! the core gives the same answer for the same value: `String(x)` in a
    //! template, `Number(x)`, `<` between a string and anything, `Math.max`
    //! with NaN, `Math.round`, and the Date arithmetic of `setUTCFullYear` /
    //! `setFullYear` / `setDate` (ECMA-262 MakeDay/TimeClip) in f64.
    //!
    //! `undefined` crosses the border as the marker object `{"\u0000u":1}`
    //! (`src/app/lib/day-core.ts`) and stays that object inside a record — so a
    //! member holding `undefined` keeps its place and is written back as the
    //! marker. [`get`] reads a marker as `undefined`.

    use crate::js::JsObject;
    use crate::jsv::jv::{code_points, lossy, type_error, u16s, Jv, U16};
    use crate::jsv::text::{js_space, trim};
    use crate::viewmodel::CoreError;

    pub const UNDEF_KEY: &str = "\u{0}u";
    pub const NUM_KEY: &str = "\u{0}n";

    pub type R<T> = Result<T, CoreError>;

    /// The marker of `undefined`.
    pub fn undef() -> Jv {
        let mut o = JsObject::new();
        o.set(UNDEF_KEY, Jv::Num(1.0));
        Jv::Obj(o)
    }

    pub fn is_undef(v: &Jv) -> bool {
        matches!(v, Jv::Obj(o) if o.len() == 1 && o.contains(UNDEF_KEY))
    }

    /// `Some(v)` unless `v` is the marker.
    pub fn def(v: Option<&Jv>) -> Option<&Jv> {
        v.filter(|x| !is_undef(x))
    }

    /// `undefined` (None) as the marker, for a record member or an answer.
    pub fn or_undef(v: Option<Jv>) -> Jv {
        v.unwrap_or_else(undef)
    }

    /// `obj.k` — `undefined` and `null` throw (TypeError), a primitive has no
    /// member this code reads, a marker member is `undefined`.
    pub fn get<'a>(obj: Option<&'a Jv>, k: &str) -> R<Option<&'a Jv>> {
        match def(obj) {
            None => Err(type_error(&format!("Cannot read properties of undefined (reading '{k}')"))),
            Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{k}')"))),
            Some(Jv::Obj(o)) => Ok(def(o.get(k))),
            // Strings have `length` and index members; this code reads neither
            // through `get`.
            Some(_) => Ok(None),
        }
    }

    /// The marks of the border turned into values: `{"\u0000n":"NaN"}` → NaN.
    pub fn decode(v: Jv) -> Jv {
        match v {
            Jv::Arr(a) => Jv::Arr(a.into_iter().map(decode).collect()),
            Jv::Obj(o) => {
                if o.len() == 1 {
                    if let Some(Jv::Str(s)) = o.get(NUM_KEY) {
                        return Jv::Num(str_to_num(s));
                    }
                }
                let mut out = JsObject::new();
                for (k, x) in o.iter() {
                    out.set(k, decode(x.clone()));
                }
                Jv::Obj(out)
            }
            x => x,
        }
    }

    /// Non-finite numbers marked for the border (JSON has no word for them).
    pub fn mark(v: &Jv) -> Jv {
        match v {
            Jv::Num(n) if !n.is_finite() => {
                let mut o = JsObject::new();
                o.set(NUM_KEY, Jv::Str(u16s(&num_string(*n))));
                Jv::Obj(o)
            }
            Jv::Arr(a) => Jv::Arr(a.iter().map(mark).collect()),
            Jv::Obj(o) => {
                let mut out = JsObject::new();
                for (k, x) in o.iter() {
                    out.set(k, mark(x));
                }
                Jv::Obj(out)
            }
            x => x.clone(),
        }
    }

    // ── conversions ─────────────────────────────────────────────────────────────

    /// `String(n)` (Number::toString).
    pub fn num_string(n: f64) -> String {
        if n.is_nan() {
            "NaN".into()
        } else if n == f64::INFINITY {
            "Infinity".into()
        } else if n == f64::NEG_INFINITY {
            "-Infinity".into()
        } else {
            crate::js::js_num(n)
        }
    }

    /// `String(v)` (`undefined` = None).
    pub fn to_str(v: Option<&Jv>) -> U16 {
        match def(v) {
            None => u16s("undefined"),
            Some(Jv::Null) => u16s("null"),
            Some(Jv::Bool(b)) => u16s(if *b { "true" } else { "false" }),
            Some(Jv::Num(n)) => u16s(&num_string(*n)),
            Some(Jv::Str(s)) => s.clone(),
            Some(Jv::Arr(a)) => join(a, &u16s(",")),
            Some(Jv::Obj(_)) => u16s("[object Object]"),
        }
    }

    /// `arr.join(sep)`: `null` and `undefined` elements are empty.
    pub fn join(a: &[Jv], sep: &[u16]) -> U16 {
        let mut out = U16::new();
        for (i, x) in a.iter().enumerate() {
            if i > 0 {
                out.extend_from_slice(sep);
            }
            if !matches!(x, Jv::Null) && !is_undef(x) {
                out.extend(to_str(Some(x)));
            }
        }
        out
    }

    /// `Number(s)` for a string (StringToNumber).
    pub fn str_to_num(s: &[u16]) -> f64 {
        let t = trim(s);
        if t.is_empty() {
            return 0.0;
        }
        if t.iter().any(|&u| u >= 0x80) {
            return f64::NAN;
        }
        let t: String = t.iter().map(|&u| u as u8 as char).collect();
        let radix = |digits: &str, r: u32| -> f64 {
            if digits.is_empty() {
                return f64::NAN;
            }
            let mut acc = 0.0f64;
            for c in digits.chars() {
                match c.to_digit(r) {
                    Some(d) => acc = acc * r as f64 + d as f64,
                    None => return f64::NAN,
                }
            }
            acc
        };
        match t.get(..2) {
            Some("0x" | "0X") => return radix(&t[2..], 16),
            Some("0o" | "0O") => return radix(&t[2..], 8),
            Some("0b" | "0B") => return radix(&t[2..], 2),
            _ => {}
        }
        match t.as_str() {
            "Infinity" | "+Infinity" => return f64::INFINITY,
            "-Infinity" => return f64::NEG_INFINITY,
            _ => {}
        }
        // StrDecimalLiteral: sign, digits with one optional point, an exponent.
        let b = t.as_bytes();
        let mut i = 0;
        if matches!(b.first(), Some(b'+' | b'-')) {
            i = 1;
        }
        let mut digits = 0;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
            digits += 1;
        }
        if i < b.len() && b[i] == b'.' {
            i += 1;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
                digits += 1;
            }
        }
        if digits == 0 {
            return f64::NAN;
        }
        if i < b.len() && matches!(b[i], b'e' | b'E') {
            i += 1;
            if matches!(b.get(i), Some(b'+' | b'-')) {
                i += 1;
            }
            let start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            if i == start {
                return f64::NAN;
            }
        }
        if i != b.len() {
            return f64::NAN;
        }
        t.parse().unwrap_or(f64::NAN)
    }

    /// `Number(v)` (`undefined` = None).
    pub fn to_num(v: Option<&Jv>) -> f64 {
        match def(v) {
            None => f64::NAN,
            Some(Jv::Null) => 0.0,
            Some(Jv::Bool(b)) => *b as u8 as f64,
            Some(Jv::Num(n)) => *n,
            Some(Jv::Str(s)) => str_to_num(s),
            Some(x @ Jv::Arr(_)) => str_to_num(&to_str(Some(x))),
            Some(Jv::Obj(_)) => f64::NAN,
        }
    }

    /// Truthiness (`undefined` = None).
    pub fn truthy(v: Option<&Jv>) -> bool {
        def(v).is_some_and(Jv::truthy)
    }

    /// `parseInt(s, 10)`.
    pub fn parse_int(s: &[u16]) -> f64 {
        let mut i = 0;
        while i < s.len() && js_space(s[i]) {
            i += 1;
        }
        let mut neg = false;
        if i < s.len() && (s[i] == b'+' as u16 || s[i] == b'-' as u16) {
            neg = s[i] == b'-' as u16;
            i += 1;
        }
        let start = i;
        while i < s.len() && (b'0' as u16..=b'9' as u16).contains(&s[i]) {
            i += 1;
        }
        if i == start {
            return f64::NAN;
        }
        let digits: String = s[start..i].iter().map(|&u| u as u8 as char).collect();
        let n: f64 = digits.parse().unwrap_or(f64::NAN);
        if neg {
            -n
        } else {
            n
        }
    }

    // ── comparison ──────────────────────────────────────────────────────────────

    /// A value as `<` sees it (ToPrimitive): a string, or a number.
    enum Prim {
        S(U16),
        N(f64),
    }

    fn prim(v: Option<&Jv>) -> Prim {
        match def(v) {
            None => Prim::N(f64::NAN),
            Some(Jv::Str(s)) => Prim::S(s.clone()),
            Some(x @ (Jv::Arr(_) | Jv::Obj(_))) => Prim::S(to_str(Some(x))),
            Some(x) => Prim::N(to_num(Some(x))),
        }
    }

    /// `a < b`; `None` is JavaScript's „undefined" outcome (a NaN).
    fn less(a: Option<&Jv>, b: Option<&Jv>) -> Option<bool> {
        match (prim(a), prim(b)) {
            (Prim::S(x), Prim::S(y)) => Some(x < y),
            (x, y) => {
                let n = |p: Prim| match p {
                    Prim::N(n) => n,
                    Prim::S(s) => str_to_num(&s),
                };
                let (x, y) = (n(x), n(y));
                if x.is_nan() || y.is_nan() {
                    None
                } else {
                    Some(x < y)
                }
            }
        }
    }

    pub fn lt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
        less(a, b) == Some(true)
    }

    pub fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
        less(b, a) == Some(true)
    }

    pub fn le(a: Option<&Jv>, b: Option<&Jv>) -> bool {
        less(b, a) == Some(false)
    }

    pub fn ge(a: Option<&Jv>, b: Option<&Jv>) -> bool {
        less(a, b) == Some(false)
    }

    /// `a === b` (two parsed objects are never the same object).
    pub fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
        match (def(a), def(b)) {
            (None, None) => true,
            (Some(x), Some(y)) => x.strict_eq(y),
            _ => false,
        }
    }

    /// SameValueZero (Set membership): NaN equals NaN.
    pub fn same_value_zero(a: &Jv, b: &Jv) -> bool {
        match (a, b) {
            (Jv::Num(x), Jv::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
            _ if is_undef(a) || is_undef(b) => is_undef(a) && is_undef(b),
            _ => a.strict_eq(b),
        }
    }

    /// `[...new Set(items)]`.
    pub fn unique(items: Vec<Jv>) -> Vec<Jv> {
        let mut out: Vec<Jv> = Vec::new();
        for x in items {
            if !out.iter().any(|y| same_value_zero(y, &x)) {
                out.push(x);
            }
        }
        out
    }

    /// `[...v]` — an array's elements, a string's code points; anything else
    /// is not iterable (TypeError). `undefined` too.
    pub fn iterate(v: Option<&Jv>) -> R<Vec<Jv>> {
        match def(v) {
            None => Err(type_error("undefined is not iterable")),
            Some(x) => x.iterate(),
        }
    }

    /// `(v ?? [])` iterated.
    pub fn iterate_or_empty(v: Option<&Jv>) -> R<Vec<Jv>> {
        match def(v) {
            None | Some(Jv::Null) => Ok(Vec::new()),
            Some(x) => x.iterate(),
        }
    }

    /// `(v ?? []).filter(…)` / `.map(…)`: only an array has them.
    pub fn array_or_empty<'a>(v: Option<&'a Jv>, what: &str) -> R<std::borrow::Cow<'a, [Jv]>> {
        match def(v) {
            None | Some(Jv::Null) => Ok(std::borrow::Cow::Owned(Vec::new())),
            Some(Jv::Arr(a)) => Ok(std::borrow::Cow::Borrowed(a.as_slice())),
            Some(_) => Err(type_error(&format!("{what} is not a function"))),
        }
    }

    /// `arr.sort()` without a comparator: by `String(x)`, `undefined` last, stable.
    pub fn default_sort(mut a: Vec<Jv>) -> Vec<Jv> {
        a.sort_by(|x, y| match (is_undef(x), is_undef(y)) {
            (true, true) => std::cmp::Ordering::Equal,
            (true, false) => std::cmp::Ordering::Greater,
            (false, true) => std::cmp::Ordering::Less,
            _ => to_str(Some(x)).cmp(&to_str(Some(y))),
        });
        a
    }

    // ── strings ─────────────────────────────────────────────────────────────────

    /// The string a string method runs on; anything else has no such method.
    pub fn string<'a>(v: Option<&'a Jv>, method: &str) -> R<&'a [u16]> {
        match def(v) {
            Some(Jv::Str(s)) => Ok(s),
            None => Err(type_error(&format!("Cannot read properties of undefined (reading '{method}')"))),
            Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{method}')"))),
            Some(_) => Err(type_error(&format!("value.{method} is not a function"))),
        }
    }

    pub fn split(s: &[u16], sep: u16) -> Vec<U16> {
        s.split(|&u| u == sep).map(<[u16]>::to_vec).collect()
    }

    pub fn index_of(s: &[u16], c: u16) -> Option<usize> {
        s.iter().position(|&u| u == c)
    }

    pub fn eq_str(s: &[u16], lit: &str) -> bool {
        s.iter().copied().eq(lit.encode_utf16())
    }

    /// `s.toUpperCase()` (full case mapping; a lone surrogate stays as it is).
    pub fn upper(s: &[u16]) -> U16 {
        let mut out = U16::new();
        for cp in code_points(s) {
            match char::decode_utf16(cp.iter().copied()).next() {
                Some(Ok(c)) => {
                    for u in c.to_uppercase() {
                        let mut buf = [0u16; 2];
                        out.extend_from_slice(u.encode_utf16(&mut buf));
                    }
                }
                _ => out.extend_from_slice(&cp),
            }
        }
        out
    }

    /// `s.replace(/-/g, "")`.
    pub fn drop_dashes(s: &[u16]) -> U16 {
        s.iter().copied().filter(|&u| u != b'-' as u16).collect()
    }

    fn line_terminator(u: u16) -> bool {
        matches!(u, 0x0A | 0x0D | 0x2028 | 0x2029)
    }

    /// `s.replace(/T.*$/, "")` (`ignore_case`: `/T.*$/i`): from the first T
    /// whose rest holds no line terminator (`.` stops there and `$` is the end).
    pub fn cut_time(s: &[u16], ignore_case: bool) -> U16 {
        for i in 0..s.len() {
            let t = s[i] == b'T' as u16 || (ignore_case && s[i] == b't' as u16);
            if t && !s[i + 1..].iter().copied().any(line_terminator) {
                return s[..i].to_vec();
            }
        }
        s.to_vec()
    }

    /// `/^\d+$/`-like checks: every unit an ASCII digit, at least one.
    pub fn all_digits(s: &[u16]) -> bool {
        !s.is_empty() && s.iter().all(|&u| (b'0' as u16..=b'9' as u16).contains(&u))
    }

    /// `/^[+-]?\d+$/`.
    pub fn signed_digits(s: &[u16]) -> bool {
        match s.first() {
            Some(&u) if u == b'+' as u16 || u == b'-' as u16 => all_digits(&s[1..]),
            _ => all_digits(s),
        }
    }

    /// `s.padStart(n, "0")`.
    pub fn pad0(s: &str, n: usize) -> String {
        let len = s.encode_utf16().count();
        if len >= n {
            s.to_string()
        } else {
            format!("{}{s}", "0".repeat(n - len))
        }
    }

    pub fn text(s: &[u16]) -> String {
        lossy(s)
    }

    // ── numbers ─────────────────────────────────────────────────────────────────

    /// `Math.round`.
    pub fn round(x: f64) -> f64 {
        if !x.is_finite() {
            return x;
        }
        let f = x.floor();
        if x - f >= 0.5 {
            f + 1.0
        } else {
            f
        }
    }

    /// `Math.max(a, b)` (NaN wins).
    pub fn max(a: f64, b: f64) -> f64 {
        if a.is_nan() || b.is_nan() {
            f64::NAN
        } else {
            a.max(b)
        }
    }

    /// `Math.min(a, b)` (NaN wins).
    pub fn min(a: f64, b: f64) -> f64 {
        if a.is_nan() || b.is_nan() {
            f64::NAN
        } else {
            a.min(b)
        }
    }

    // ── dates ───────────────────────────────────────────────────────────────────

    pub const MS_PER_DAY: f64 = 86_400_000.0;

    /// ToIntegerOrInfinity.
    fn to_int(x: f64) -> f64 {
        if x.is_nan() {
            0.0
        } else {
            x.trunc()
        }
    }

    /// Days from 1970-01-01 to the first of month `m` (0..11) of year `y`.
    fn days_from_civil(y: f64, m: f64) -> f64 {
        // Howard Hinnant's algorithm on whole numbers (exact in f64 here).
        let (y, m) = (y as i64, m as i64 + 1);
        let y = if m <= 2 { y - 1 } else { y };
        let era = (if y >= 0 { y } else { y - 399 }) / 400;
        let yoe = y - era * 400;
        let mp = (m + 9) % 12;
        let doy = (153 * mp + 2) / 5;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        (era * 146_097 + doe - 719_468) as f64
    }

    /// The calendar date of a day number: (year, month 0..11, day 1..31).
    pub fn civil(z: f64) -> (f64, f64, f64) {
        let z = z as i64 + 719_468;
        let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
        (y as f64, (m - 1) as f64, d as f64)
    }

    /// ECMA-262 MakeDay (a day number; NaN when not finite).
    pub fn make_day(y: f64, m: f64, d: f64) -> f64 {
        if !y.is_finite() || !m.is_finite() || !d.is_finite() {
            return f64::NAN;
        }
        let (y, m, d) = (to_int(y), to_int(m), to_int(d));
        let ym = y + (m / 12.0).floor();
        // Far outside TimeClip's range: no date (engines give up there too).
        if ym.abs() > 1.0e6 {
            return f64::NAN;
        }
        let mn = m.rem_euclid(12.0);
        days_from_civil(ym, mn) + d - 1.0
    }

    /// A day number that a Date can hold (TimeClip of its midnight), else NaN.
    pub fn clip_day(day: f64) -> f64 {
        if !day.is_finite() || (day * MS_PER_DAY).abs() > 8.64e15 {
            f64::NAN
        } else {
            day
        }
    }
}

pub mod rrule {
    //! Recurrence rules (card 5 5.5; `rrule.ts`): a minimal RRULE parser and
    //! expander (RFC 5545 subset).
    //!
    //! Supported: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, COUNT, UNTIL,
    //! WKST, BYDAY (plain "MO" or with an ordinal "2TH"/"-1FR" for
    //! MONTHLY/YEARLY), BYMONTHDAY (also negative: -1 = last day), BYMONTH and
    //! BYSETPOS. Not supported (ignored when expanding, and the rule then counts
    //! as not editable in the form): BYYEARDAY, BYWEEKNO and the sub-daily parts
    //! — the calendar works in whole days. Exception dates (EXDATE) are the
    //! event's `exdates`.
    //!
    //! All day arithmetic runs on whole day numbers (UTC epoch days), never on
    //! local dates: no daylight-saving hour can shift a day, and years 0..99
    //! stay years 0..99. The arithmetic is JavaScript's (f64, the Date object's
    //! MakeDay/TimeClip), so a rule with an absurd INTERVAL or COUNT gives the
    //! same answer the web gave.

    use crate::js::JsObject;
    use crate::jsv::jv::{u16s, Jv, U16};
    use crate::jsv::text::trim;

    use super::js::{
        civil, clip_day, def, drop_dashes, eq_str, index_of, make_day, max, min, num_string, pad0, parse_int, signed_digits, split,
        string, to_str, truthy, upper, cut_time, R,
    };

    /// Runaway-loop backstop for expansion. Normal termination is rangeEnd /
    /// UNTIL / COUNT; this only guards against a pathological rule that never
    /// produces a date (e.g. BYMONTH=2;BYMONTHDAY=30) combined with a far
    /// rangeEnd.
    const STEP_SAFETY_CAP: f64 = 100_000.0;

    const KNOWN_PARTS: &[&str] = &["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTH", "BYMONTHDAY", "BYSETPOS", "WKST"];

    const WEEKDAYS: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

    /// The JS weekday (0 = Sunday) of a BYDAY code, as `BYDAY_TO_JS_DOW[code]`.
    fn dow_code(s: &[u16]) -> Option<f64> {
        WEEKDAYS.iter().position(|w| eq_str(s, w)).map(|i| i as f64)
    }

    #[derive(Debug, Clone, Copy, PartialEq)]
    pub enum Freq {
        Daily,
        Weekly,
        Monthly,
        Yearly,
    }

    impl Freq {
        fn name(self) -> &'static str {
            match self {
                Freq::Daily => "DAILY",
                Freq::Weekly => "WEEKLY",
                Freq::Monthly => "MONTHLY",
                Freq::Yearly => "YEARLY",
            }
        }
    }

    /// `ParsedRRule`.
    #[derive(Debug, Clone)]
    pub struct Parsed {
        pub freq: Freq,
        pub interval: f64,
        pub count: Option<f64>,
        /// YYYY-MM-DD.
        pub until: Option<U16>,
        pub byday: Option<Vec<U16>>,
        pub bymonth: Option<Vec<f64>>,
        pub bymonthday: Option<Vec<f64>>,
        pub bysetpos: Option<Vec<f64>>,
        /// Week start as JS weekday; Monday (1) when absent.
        pub wkst: Option<f64>,
        pub unsupported: Option<Vec<U16>>,
    }

    impl Parsed {
        /// The parsed rule as the web's object (its member order).
        pub fn to_jv(&self) -> Jv {
            let nums = |v: &[f64]| Jv::Arr(v.iter().map(|n| Jv::Num(*n)).collect());
            let strs = |v: &[U16]| Jv::Arr(v.iter().map(|s| Jv::Str(s.clone())).collect());
            let mut o = JsObject::new();
            o.set("freq", Jv::s(self.freq.name()));
            o.set("interval", Jv::Num(self.interval));
            if let Some(c) = self.count {
                o.set("count", Jv::Num(c));
            }
            if let Some(u) = &self.until {
                o.set("until", Jv::Str(u.clone()));
            }
            if let Some(b) = &self.byday {
                o.set("byday", strs(b));
            }
            if let Some(b) = &self.bymonth {
                o.set("bymonth", nums(b));
            }
            if let Some(b) = &self.bymonthday {
                o.set("bymonthday", nums(b));
            }
            if let Some(b) = &self.bysetpos {
                o.set("bysetpos", nums(b));
            }
            if let Some(w) = self.wkst {
                o.set("wkst", Jv::Num(w));
            }
            if let Some(u) = &self.unsupported {
                o.set("unsupported", strs(u));
            }
            Jv::Obj(o)
        }
    }

    // ── the rule's parts ────────────────────────────────────────────────────────

    /// Split an RRULE into its parts, order kept. A leading "RRULE:" is accepted.
    pub fn raw_parts(rrule: &[u16]) -> Vec<(U16, U16)> {
        let mut body = trim(rrule);
        if body.len() >= 6 && body[..6].iter().zip("RRULE:".bytes()).all(|(&u, b)| u < 0x80 && (u as u8).to_ascii_uppercase() == b) {
            body = &body[6..];
        }
        let mut out = Vec::new();
        for segment in split(body, b';' as u16) {
            let Some(eq) = index_of(&segment, b'=' as u16).filter(|&e| e > 0) else { continue };
            let key = upper(trim(&segment[..eq]));
            let val = trim(&segment[eq + 1..]).to_vec();
            if !key.is_empty() && !val.is_empty() {
                out.push((key, val));
            }
        }
        out
    }

    pub fn join_parts(parts: &[(U16, U16)]) -> U16 {
        let mut out = U16::new();
        for (i, (k, v)) in parts.iter().enumerate() {
            if i > 0 {
                out.push(b';' as u16);
            }
            out.extend_from_slice(k);
            out.push(b'=' as u16);
            out.extend_from_slice(v);
        }
        out
    }

    /// Is `k` an array index (JavaScript lists those first, ascending)?
    fn index_key(k: &[u16]) -> Option<u32> {
        if k.is_empty() || k.len() > 10 || !k.iter().all(|&u| (b'0' as u16..=b'9' as u16).contains(&u)) {
            return None;
        }
        if k.len() > 1 && k[0] == b'0' as u16 {
            return None;
        }
        let v: u64 = k.iter().fold(0u64, |a, &u| a * 10 + (u - b'0' as u16) as u64);
        (v < u32::MAX as u64).then_some(v as u32)
    }

    /// `parts[k] = v` on a plain object, in JavaScript's member order.
    fn put(map: &mut Vec<(U16, U16)>, k: U16, v: U16) {
        if let Some(slot) = map.iter_mut().find(|(n, _)| *n == k) {
            slot.1 = v;
            return;
        }
        let pos = match index_key(&k) {
            Some(i) => map.iter().position(|(n, _)| index_key(n).is_none_or(|j| j > i)).unwrap_or(map.len()),
            None => map.len(),
        };
        map.insert(pos, (k, v));
    }

    fn part<'a>(map: &'a [(U16, U16)], k: &str) -> Option<&'a U16> {
        map.iter().find(|(n, _)| eq_str(n, k)).map(|(_, v)| v)
    }

    fn parse_int_list(val: &[u16], lo: f64, hi: f64, allow_negative: bool) -> Option<Vec<f64>> {
        let mut out = Vec::new();
        for piece in split(val, b',' as u16) {
            let t = trim(&piece);
            if !signed_digits(t) {
                continue;
            }
            let n = parse_int(t);
            let abs = n.abs();
            if n == 0.0 || abs < lo || abs > hi {
                continue;
            }
            if n < 0.0 && !allow_negative {
                continue;
            }
            out.push(n);
        }
        if out.is_empty() {
            return None;
        }
        let mut seen: Vec<f64> = Vec::new();
        for n in out {
            if !seen.contains(&n) {
                seen.push(n);
            }
        }
        Some(seen)
    }

    fn normalize_until(val: &[u16]) -> U16 {
        // Accept both YYYYMMDD and YYYY-MM-DD.
        let cleaned = drop_dashes(&cut_time(val, true));
        if cleaned.len() == 8 {
            let mut out = cleaned[..4].to_vec();
            out.push(b'-' as u16);
            out.extend_from_slice(&cleaned[4..6]);
            out.push(b'-' as u16);
            out.extend_from_slice(&cleaned[6..8]);
            return out;
        }
        val.to_vec()
    }

    /// `parseRRule(rrule)` — `None` for a rule it cannot read; a value that is
    /// truthy but no string throws (the web called `.trim()` on it).
    pub fn parse(rrule: Option<&Jv>) -> R<Option<Parsed>> {
        if !truthy(rrule) {
            return Ok(None);
        }
        let s = string(rrule, "trim")?;
        let mut parts: Vec<(U16, U16)> = Vec::new();
        for (k, v) in raw_parts(s) {
            put(&mut parts, k, v);
        }
        let freq = match part(&parts, "FREQ").map(|f| upper(f)) {
            Some(f) if eq_str(&f, "DAILY") => Freq::Daily,
            Some(f) if eq_str(&f, "WEEKLY") => Freq::Weekly,
            Some(f) if eq_str(&f, "MONTHLY") => Freq::Monthly,
            Some(f) if eq_str(&f, "YEARLY") => Freq::Yearly,
            _ => return Ok(None),
        };
        let interval = part(&parts, "INTERVAL").map_or(1.0, |v| parse_int(v));
        let count = part(&parts, "COUNT").map(|v| parse_int(v));
        let mut out = Parsed {
            freq,
            interval: if interval.is_finite() && interval >= 1.0 { interval } else { 1.0 },
            count: count.filter(|c| c.is_finite() && *c >= 1.0),
            until: None,
            byday: None,
            bymonth: None,
            bymonthday: None,
            bysetpos: None,
            wkst: None,
            unsupported: None,
        };
        if let Some(v) = part(&parts, "UNTIL") {
            let until = normalize_until(v);
            if day_of_str(&until).is_some() {
                out.until = Some(until);
            }
        }
        if let Some(v) = part(&parts, "BYDAY") {
            let codes: Vec<U16> = split(v, b',' as u16).iter().map(|c| upper(trim(c))).filter(|c| !c.is_empty()).collect();
            if !codes.is_empty() {
                out.byday = Some(codes);
            }
        }
        if let Some(v) = part(&parts, "BYMONTH") {
            out.bymonth = parse_int_list(v, 1.0, 12.0, false);
        }
        if let Some(v) = part(&parts, "BYMONTHDAY") {
            out.bymonthday = parse_int_list(v, 1.0, 31.0, true);
        }
        if let Some(v) = part(&parts, "BYSETPOS") {
            out.bysetpos = parse_int_list(v, 1.0, 366.0, true);
        }
        if let Some(v) = part(&parts, "WKST") {
            out.wkst = dow_code(&upper(v));
        }
        let unsupported: Vec<U16> = parts.iter().filter(|(k, _)| !KNOWN_PARTS.iter().any(|n| eq_str(k, n))).map(|(k, _)| k.clone()).collect();
        if !unsupported.is_empty() {
            out.unsupported = Some(unsupported);
        }
        Ok(Some(out))
    }

    /// `buildRRule(opts)`.
    pub fn build(opts: Option<&Jv>) -> R<U16> {
        let freq = super::js::get(opts, "freq")?;
        let interval = super::js::get(opts, "interval")?;
        let count = super::js::get(opts, "count")?;
        let until = super::js::get(opts, "until")?;
        let byday = super::js::get(opts, "byday")?;
        let mut rule = u16s("FREQ=");
        rule.extend(to_str(freq));
        if truthy(interval) && super::js::gt(interval, Some(&Jv::Num(1.0))) {
            rule.extend(u16s(";INTERVAL="));
            rule.extend(to_str(interval));
        }
        if truthy(count) {
            rule.extend(u16s(";COUNT="));
            rule.extend(to_str(count));
        }
        if truthy(until) {
            let u = string(until, "replace")?;
            rule.extend(u16s(";UNTIL="));
            rule.extend(drop_dashes(u));
        }
        if truthy(byday) {
            let len = match def(byday) {
                Some(Jv::Arr(a)) => a.len() as f64,
                Some(Jv::Str(s)) => s.len() as f64,
                _ => f64::NAN,
            };
            if len > 0.0 {
                let Some(Jv::Arr(a)) = def(byday) else { return Err(crate::jsv::jv::type_error("opts.byday.join is not a function")) };
                rule.extend(u16s(";BYDAY="));
                rule.extend(super::js::join(a, &u16s(",")));
            }
        }
        Ok(rule)
    }

    /// `isRRuleEditableInForm(rrule)`: can the event form (FREQ / interval /
    /// weekdays for weekly / end after N or on a date) show this rule
    /// completely, so that saving the form gives back the same rule? False for
    /// everything the form cannot express — BYSETPOS, BYMONTHDAY, ordinal BYDAY,
    /// BYDAY on a daily rule, BYMONTH, a week start other than Monday, or parts
    /// the expander does not know. The form must then keep the rule as it is
    /// (read-only), or saving would silently change the series.
    pub fn editable(rrule: Option<&Jv>) -> R<bool> {
        if !truthy(rrule) {
            return Ok(true); // no rule — nothing to lose
        }
        let Some(parsed) = parse(rrule)? else { return Ok(false) };
        let s = string(rrule, "trim")?;
        for (key, val) in raw_parts(s) {
            if eq_str(&key, "WKST") {
                if !eq_str(&upper(&val), "MO") {
                    return Ok(false);
                }
                continue;
            }
            if !["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY"].iter().any(|n| eq_str(&key, n)) {
                return Ok(false);
            }
        }
        if parsed.count.is_some() && parsed.until.is_some() {
            return Ok(false);
        }
        if let Some(byday) = &parsed.byday {
            if parsed.freq != Freq::Weekly {
                return Ok(false);
            }
            if !byday.iter().all(|c| dow_code(c).is_some()) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// `truncateRRuleBefore(rrule, instanceDate, startDate)`: trim a recurring
    /// series so it ends strictly before `instanceDate`; every other rule part
    /// is kept as written.
    ///
    /// With `startDate` (the series start — always pass it): "" when no
    /// occurrence is left before the cut (the caller must then REMOVE the series
    /// instead of storing an invisible rule that still syncs); a COUNT series
    /// keeps COUNT, set to the occurrences before the cut (exdated ones
    /// included, as RFC 5545 counts them); an UNTIL series gets the earlier of
    /// its own UNTIL and the day before. Without `startDate` (legacy call) the
    /// rule gets UNTIL = day before and COUNT is dropped.
    ///
    /// The answer is the rule handed in, as it was, when nothing can be cut.
    pub fn truncate(rrule: Option<&Jv>, instance_date: Option<&Jv>, start_date: Option<&Jv>) -> R<Option<Jv>> {
        let keep = || def(rrule).cloned();
        let Some(parsed) = parse(rrule)? else { return Ok(keep()) };
        let Some(cut) = day_of(instance_date) else { return Ok(keep()) };
        let day_before = fmt_day(cut - 1.0);
        let s = string(rrule, "trim")?;
        let mut parts: Vec<(U16, U16)> = raw_parts(s).into_iter().filter(|(k, _)| !eq_str(k, "COUNT") && !eq_str(k, "UNTIL")).collect();
        if def(start_date).is_some() {
            let start = day_of(start_date);
            if start.is_none_or(|st| cut <= st) {
                return Ok(Some(Jv::Str(U16::new())));
            }
            let before = expand(start_date, rrule, start_date, Some(&Jv::Str(day_before.clone())), None)?;
            if before.is_empty() {
                return Ok(Some(Jv::Str(U16::new())));
            }
            if parsed.count.is_some() {
                parts.push((u16s("COUNT"), u16s(&num_string(before.len() as f64))));
                return Ok(Some(Jv::Str(join_parts(&parts))));
            }
        }
        let until = match &parsed.until {
            Some(u) if *u < day_before => u.clone(),
            _ => day_before,
        };
        parts.push((u16s("UNTIL"), drop_dashes(&until)));
        Ok(Some(Jv::Str(join_parts(&parts))))
    }

    // ── day numbers ─────────────────────────────────────────────────────────────

    /// Epoch day of a calendar date (month 0-based; overflow normalises), as
    /// `setUTCFullYear` on a Date computes it — NaN outside a Date's range.
    fn day_num(y: f64, m0: f64, d: f64) -> f64 {
        clip_day(make_day(y, m0, d))
    }

    /// (year, month 0..11, day) of an epoch day; NaN fields for none.
    fn ymd_of(n: f64) -> (f64, f64, f64) {
        let n = clip_day(n);
        if n.is_nan() {
            (f64::NAN, f64::NAN, f64::NAN)
        } else {
            civil(n)
        }
    }

    /// JS weekday (0 = Sunday) of an epoch day — 1970-01-01 was a Thursday.
    fn dow_of(n: f64) -> f64 {
        (((n + 4.0) % 7.0) + 7.0) % 7.0
    }

    fn days_in_month(y: f64, m0: f64) -> f64 {
        day_num(y, m0 + 1.0, 1.0) - day_num(y, m0, 1.0)
    }

    /// `/^(\d{1,6})-(\d{2})-(\d{2})$/` on a string: (y, m, d).
    fn date_fields(s: &[u16]) -> Option<(f64, f64, f64)> {
        let digits = |p: &[u16]| p.iter().all(|&u| (b'0' as u16..=b'9' as u16).contains(&u));
        let num = |p: &[u16]| p.iter().fold(0.0, |a, &u| a * 10.0 + (u - b'0' as u16) as f64);
        let n = s.len();
        if !(10..=14).contains(&n) {
            return None;
        }
        let ylen = n - 6;
        if s[ylen] != b'-' as u16 || s[ylen + 3] != b'-' as u16 {
            return None;
        }
        let (y, m, d) = (&s[..ylen], &s[ylen + 1..ylen + 3], &s[ylen + 4..]);
        (digits(y) && digits(m) && digits(d)).then(|| (num(y), num(m), num(d)))
    }

    fn day_of_str(s: &[u16]) -> Option<f64> {
        let (y, mo, d) = date_fields(s)?;
        if !(1.0..=12.0).contains(&mo) || d < 1.0 || d > days_in_month(y, mo - 1.0) {
            return None;
        }
        Some(day_num(y, mo - 1.0, d))
    }

    /// `dayOf(s)`: "YYYY-MM-DD" → epoch day; `None` for anything that is not a
    /// real date (the web read `s ?? ""` through `String`).
    pub fn day_of(s: Option<&Jv>) -> Option<f64> {
        match def(s) {
            None | Some(Jv::Null) => None,
            Some(x) => day_of_str(&to_str(Some(x))),
        }
    }

    /// "YYYY-MM-DD" of an epoch day (as `padStart` writes any year).
    pub fn fmt_day(n: f64) -> U16 {
        let (y, m0, d) = ymd_of(n);
        u16s(&format!("{}-{}-{}", pad0(&num_string(y), 4), pad0(&num_string(m0 + 1.0), 2), pad0(&num_string(d), 2)))
    }

    // ── the expander ────────────────────────────────────────────────────────────

    /// A parsed BYDAY entry: weekday plus optional ordinal ("2TH" → 4, 2).
    #[derive(Debug, Clone, Copy)]
    struct Byday {
        dow: f64,
        ordinal: Option<f64>,
    }

    /// One BYDAY code ("MO", "2TH", "-1FR"); `/^([+-]?\d{1,2})?(SU|…|SA)$/`.
    fn parse_byday(code: &[u16]) -> Option<Byday> {
        let c = upper(trim(code));
        if c.len() < 2 {
            return None;
        }
        let dow = dow_code(&c[c.len() - 2..])?;
        let head = &c[..c.len() - 2];
        if head.is_empty() {
            return Some(Byday { dow, ordinal: None });
        }
        let digits = match head[0] {
            u if u == b'+' as u16 || u == b'-' as u16 => &head[1..],
            _ => head,
        };
        if digits.is_empty() || digits.len() > 2 || !super::js::all_digits(digits) {
            return None;
        }
        let ordinal = parse_int(head);
        if ordinal == 0.0 {
            return None; // "0FR" is invalid per RFC
        }
        Some(Byday { dow, ordinal: Some(ordinal) })
    }

    /// All days in [first, last] falling on `e.dow`, or the ordinal-th of them.
    fn weekdays_in(first: f64, last: f64, e: Byday) -> Vec<f64> {
        let first_hit = first + ((e.dow - dow_of(first) + 7.0) % 7.0);
        match e.ordinal {
            None => {
                let mut out = Vec::new();
                let mut n = first_hit;
                while n <= last {
                    out.push(n);
                    n += 7.0;
                }
                out
            }
            Some(o) if o > 0.0 => {
                let n = first_hit + (o - 1.0) * 7.0;
                if n <= last {
                    vec![n]
                } else {
                    Vec::new()
                }
            }
            Some(o) => {
                let last_hit = last - ((dow_of(last) - e.dow + 7.0) % 7.0);
                let n = last_hit + (o + 1.0) * 7.0;
                if n >= first {
                    vec![n]
                } else {
                    Vec::new()
                }
            }
        }
    }

    /// Does `n` fall on `e`'s weekday (and its position in the month)?
    fn matches_byday_in_month(n: f64, e: Byday) -> bool {
        if dow_of(n) != e.dow {
            return false;
        }
        let Some(o) = e.ordinal else { return true };
        let (y, m0, d) = ymd_of(n);
        let dim = days_in_month(y, m0);
        let from_start = ((d - 1.0) / 7.0).floor() + 1.0;
        let from_end = -(((dim - d) / 7.0).floor() + 1.0);
        o == from_start || o == from_end
    }

    fn resolve_monthday(y: f64, m0: f64, md: f64) -> Option<f64> {
        let dim = days_in_month(y, m0);
        let d = if md > 0.0 { md } else { dim + md + 1.0 };
        (d >= 1.0 && d <= dim).then(|| day_num(y, m0, d))
    }

    struct Expander<'a> {
        r: &'a Parsed,
        start: f64,
        sy: f64,
        sm: f64,
        sd: f64,
        entries: Vec<Byday>,
        wkst: f64,
        week0: f64,
        dows: Vec<f64>,
    }

    impl Expander<'_> {
        fn new(r: &Parsed, start: f64) -> Expander<'_> {
            let (sy, sm, sd) = ymd_of(start);
            let entries: Vec<Byday> = r.byday.as_deref().unwrap_or(&[]).iter().filter_map(|c| parse_byday(c)).collect();
            let wkst = r.wkst.unwrap_or(1.0);
            let week0 = start - ((dow_of(start) - wkst + 7.0) % 7.0);
            let dows = if entries.is_empty() {
                vec![dow_of(start)]
            } else {
                let mut d: Vec<f64> = Vec::new();
                for e in &entries {
                    if !d.iter().any(|x| *x == e.dow) {
                        d.push(e.dow);
                    }
                }
                d
            };
            Expander { r, start, sy, sm, sd, entries, wkst, week0, dows }
        }

        fn has_byday(&self) -> bool {
            !self.entries.is_empty()
        }

        fn month_ok(&self, n: f64) -> bool {
            self.r.bymonth.as_ref().is_none_or(|b| b.contains(&(ymd_of(n).1 + 1.0)))
        }

        fn monthday_ok(&self, n: f64) -> bool {
            let Some(bmd) = &self.r.bymonthday else { return true };
            let (y, m0, _) = ymd_of(n);
            bmd.iter().any(|md| resolve_monthday(y, m0, *md) == Some(n))
        }

        /// BYDAY as a filter: ordinals count inside the month.
        fn byday_ok(&self, n: f64) -> bool {
            !self.has_byday() || self.entries.iter().any(|e| matches_byday_in_month(n, *e))
        }

        fn plain_byday_ok(&self, n: f64) -> bool {
            !self.has_byday() || self.entries.iter().any(|e| e.dow == dow_of(n))
        }

        /// Candidate days of one month for MONTHLY/YEARLY.
        fn month_days(&self, y: f64, m0: f64) -> Vec<f64> {
            if let Some(bmd) = &self.r.bymonthday {
                let mut out = Vec::new();
                for md in bmd {
                    if let Some(n) = resolve_monthday(y, m0, *md) {
                        if self.byday_ok(n) {
                            out.push(n);
                        }
                    }
                }
                return out;
            }
            if self.has_byday() {
                let first = day_num(y, m0, 1.0);
                let last = first + days_in_month(y, m0) - 1.0;
                return self.entries.iter().flat_map(|e| weekdays_in(first, last, *e)).collect();
            }
            if self.sd <= days_in_month(y, m0) {
                vec![day_num(y, m0, self.sd)]
            } else {
                Vec::new() // no such day → skip
            }
        }

        /// Unique, sorted, BYSETPOS applied.
        fn finish(&self, days: Vec<f64>) -> Vec<f64> {
            let mut set = dedup(days);
            sort_nums(&mut set);
            let Some(pos) = &self.r.bysetpos else { return set };
            if set.is_empty() {
                return set;
            }
            let mut picked = Vec::new();
            for p in pos {
                let idx = if *p > 0.0 { p - 1.0 } else { set.len() as f64 + p };
                if idx >= 0.0 && idx < set.len() as f64 {
                    picked.push(set[idx as usize]);
                }
            }
            let mut picked = dedup(picked);
            sort_nums(&mut picked);
            picked
        }

        fn ym(&self, p: f64) -> (f64, f64) {
            let total = self.sy * 12.0 + self.sm + self.r.interval * p;
            ((total / 12.0).floor(), ((total % 12.0) + 12.0) % 12.0)
        }

        fn period_start(&self, p: f64) -> f64 {
            let i = self.r.interval;
            match self.r.freq {
                Freq::Daily => self.start + i * p,
                Freq::Weekly => self.week0 + 7.0 * i * p,
                Freq::Monthly => {
                    let (y, m0) = self.ym(p);
                    day_num(y, m0, 1.0)
                }
                Freq::Yearly => day_num(self.sy + i * p, 0.0, 1.0),
            }
        }

        fn period_before(&self, day: f64) -> f64 {
            let i = self.r.interval;
            match self.r.freq {
                Freq::Daily => max(0.0, ((day - self.start) / i).floor() - 1.0),
                Freq::Weekly => max(0.0, ((day - self.week0) / (7.0 * i)).floor() - 1.0),
                Freq::Monthly => {
                    let (y, m0, _) = ymd_of(day);
                    max(0.0, ((y * 12.0 + m0 - (self.sy * 12.0 + self.sm)) / i).floor() - 1.0)
                }
                Freq::Yearly => max(0.0, ((ymd_of(day).0 - self.sy) / i).floor() - 1.0),
            }
        }

        fn candidates(&self, p: f64) -> Vec<f64> {
            let i = self.r.interval;
            match self.r.freq {
                Freq::Daily => {
                    let n = self.start + i * p;
                    let ok = self.month_ok(n) && self.monthday_ok(n) && self.plain_byday_ok(n);
                    self.finish(if ok { vec![n] } else { Vec::new() })
                }
                Freq::Weekly => {
                    let ws = self.week0 + 7.0 * i * p;
                    let days: Vec<f64> = self.dows.iter().map(|dow| ws + ((dow - self.wkst + 7.0) % 7.0)).filter(|n| self.month_ok(*n) && self.monthday_ok(*n)).collect();
                    self.finish(days)
                }
                Freq::Monthly => {
                    let (y, m0) = self.ym(p);
                    if self.r.bymonth.as_ref().is_some_and(|b| !b.contains(&(m0 + 1.0))) {
                        return Vec::new();
                    }
                    self.finish(self.month_days(y, m0))
                }
                Freq::Yearly => {
                    let y = self.sy + i * p;
                    if let Some(bm) = &self.r.bymonth {
                        return self.finish(bm.iter().flat_map(|m| self.month_days(y, m - 1.0)).collect());
                    }
                    if self.r.bymonthday.is_some() {
                        return self.finish((0..12).flat_map(|m0| self.month_days(y, m0 as f64)).collect());
                    }
                    if self.has_byday() {
                        // YEARLY + BYDAY without BYMONTH: anchored in the start
                        // month ("FREQ=YEARLY;BYDAY=2SU" from May = 2nd Sunday in
                        // May). Strict RFC 5545 would count the ordinal in the
                        // whole year; the files that carry this form mean the
                        // start month (kept from before).
                        return self.finish(self.month_days(y, self.sm));
                    }
                    // 29 Feb → leap years only.
                    self.finish(if self.sd <= days_in_month(y, self.sm) { vec![day_num(y, self.sm, self.sd)] } else { Vec::new() })
                }
            }
        }
    }

    /// `Array.from(new Set(days))` on numbers (SameValueZero).
    fn dedup(days: Vec<f64>) -> Vec<f64> {
        let mut out: Vec<f64> = Vec::new();
        for d in days {
            if !out.iter().any(|x| *x == d || (x.is_nan() && d.is_nan())) {
                out.push(d);
            }
        }
        out
    }

    /// `sort((a, b) => a - b)` — a NaN compares as equal (stable).
    fn sort_nums(v: &mut [f64]) {
        v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    }

    /// `expandRecurrence(startDate, rrule, rangeStart, rangeEnd, exdates)`: the
    /// occurrence dates within [rangeStart, rangeEnd], without the exdates.
    ///
    /// COUNT (when present) is the real series limit and is honoured from the
    /// series start (exdated occurrences count, as in RFC 5545). Without COUNT
    /// the expansion jumps straight to the range — a daily series that began
    /// years ago costs the same as a new one. Occurrences before `startDate`
    /// are never produced; `startDate` itself only counts when it matches the
    /// rule (no forced first occurrence). Per period (every INTERVAL-th day /
    /// week / month / year) the candidate set comes from BYMONTH / BYMONTHDAY /
    /// BYDAY (expanding or limiting as RFC 5545 §3.3.10 describes), then
    /// BYSETPOS picks from it; WEEKLY periods begin at WKST (default Monday);
    /// without BYxxx parts the start date's own day is used, and a day that
    /// does not exist in a month (31st, 29 Feb) is skipped.
    ///
    /// An rrule that cannot be parsed yields the start date alone — and only
    /// when it lies in the range and is not exdated.
    pub fn expand(start_date: Option<&Jv>, rrule: Option<&Jv>, range_start: Option<&Jv>, range_end: Option<&Jv>, exdates: Option<&Jv>) -> R<Vec<Jv>> {
        let (Some(start), Some(rs), Some(re)) = (day_of(start_date), day_of(range_start), day_of(range_end)) else { return Ok(Vec::new()) };
        let ex = super::js::iterate_or_empty(exdates)?;
        let has = |v: &Jv| ex.iter().any(|x| super::js::same_value_zero(x, v));

        let Some(parsed) = parse(rrule)? else {
            let sd = def(start_date).cloned().unwrap_or_else(super::js::undef);
            return Ok(if start >= rs && start <= re && !has(&sd) { vec![sd] } else { Vec::new() });
        };

        let until = parsed.until.as_deref().and_then(day_of_str);
        let last_day = match until {
            Some(u) => min(u, re),
            None => re,
        };
        if last_day < start || last_day < rs {
            return Ok(Vec::new());
        }

        let ex_ = Expander::new(&parsed, start);
        let mut results = Vec::new();
        let mut occurrences = 0.0;
        let p0 = if parsed.count.is_none() { ex_.period_before(max(rs, start)) } else { 0.0 };
        let mut p = p0;
        while p - p0 < STEP_SAFETY_CAP {
            if ex_.period_start(p) > last_day {
                break;
            }
            for n in ex_.candidates(p) {
                if n < start {
                    continue; // before the original start date
                }
                if n > last_day {
                    return Ok(results);
                }
                if parsed.count.is_some_and(|c| occurrences >= c) {
                    return Ok(results);
                }
                occurrences += 1.0;
                if n >= rs {
                    let ds = Jv::Str(fmt_day(n));
                    if !has(&ds) {
                        results.push(ds);
                    }
                }
            }
            if parsed.count.is_some_and(|c| occurrences >= c) {
                break;
            }
            p += 1.0;
        }
        Ok(results)
    }

    /// `nextOccurrenceAfter(startDate, rrule, afterDate)`: the next occurrence
    /// strictly after `afterDate`, `None` when the series is exhausted (UNTIL or
    /// COUNT reached, or nothing within a multi-year lookup window). A recurring
    /// room task advances its master to it on every completion (1172b).
    pub fn next_after(start_date: Option<&Jv>, rrule: Option<&Jv>, after_date: Option<&Jv>) -> R<Option<Jv>> {
        if parse(rrule)?.is_none() {
            return Ok(None);
        }
        let Some(after) = day_of(after_date) else { return Ok(None) };
        // A growing window — yearly with interval 1 needs ~366 days, unusual
        // intervals (INTERVAL=5 YEARLY) get the 4000-day pass.
        for span in [400.0, 4000.0] {
            let end = Jv::Str(fmt_day(after + span));
            for d in expand(start_date, rrule, after_date, Some(&end), None)? {
                if super::js::gt(Some(&d), after_date) {
                    return Ok(Some(d));
                }
            }
        }
        Ok(None)
    }

    /// `rruleLabel(rrule, t)`: the i18n keys (and their values) the label is
    /// made of, in the order the web asked `t` — the adapter joins
    /// `t(…)` with " · ". Empty for a rule it cannot read.
    pub fn label(rrule: Option<&Jv>) -> R<Vec<Jv>> {
        let Some(p) = parse(rrule)? else { return Ok(Vec::new()) };
        let n = |v: f64| {
            let mut o = JsObject::new();
            o.set("n", Jv::Num(v));
            Jv::Obj(o)
        };
        let (one, many) = match p.freq {
            Freq::Daily => ("calendar.recurDaily", "calendar.recurEveryNDays"),
            Freq::Weekly => ("calendar.recurWeekly", "calendar.recurEveryNWeeks"),
            Freq::Monthly => ("calendar.recurMonthly", "calendar.recurEveryNMonths"),
            Freq::Yearly => ("calendar.recurYearly", "calendar.recurEveryNYears"),
        };
        let mut out = vec![if p.interval == 1.0 { Jv::Arr(vec![Jv::s(one)]) } else { Jv::Arr(vec![Jv::s(many), n(p.interval)]) }];
        // The end: COUNT „endet nach Nx", UNTIL „endet am Datum".
        if let Some(c) = p.count {
            out.push(Jv::Arr(vec![Jv::s("calendar.recurEndAfterValue"), n(c)]));
        } else if let Some(u) = &p.until {
            let mut o = JsObject::new();
            o.set("date", Jv::Str(until_label(u)));
            out.push(Jv::Arr(vec![Jv::s("calendar.recurEndOnValue"), Jv::Obj(o)]));
        }
        Ok(out)
    }

    /// A YYYY-MM-DD UNTIL as DD.MM.YYYY.
    fn until_label(until: &[u16]) -> U16 {
        let parts = split(until, b'-' as u16);
        match parts.as_slice() {
            [y, m, d, ..] if !y.is_empty() && !m.is_empty() && !d.is_empty() => {
                let mut out = d.clone();
                out.push(b'.' as u16);
                out.extend_from_slice(m);
                out.push(b'.' as u16);
                out.extend_from_slice(y);
                out
            }
            _ => until.to_vec(),
        }
    }

    /// The weekday codes Sunday first (rrule-split's table).
    pub fn weekday_code(i: usize) -> &'static str {
        WEEKDAYS[i]
    }

    /// The JS weekday of a code, for rrule-split.
    pub fn code_dow(s: &[u16]) -> Option<usize> {
        dow_code(s).map(|d| d as usize)
    }
}

pub mod series {
    //! Splitting and moving a recurring series (card 5 5.5.1; `rrule-split.ts`)
    //! — "nur dieser", "dieser und alle folgenden", the drag of one occurrence.
    //!
    //! `rrule` knows the rule; this part knows the SERIES: the rule together
    //! with its start date and its `exdates`. Every change of scope carries all
    //! three, otherwise the result drifts (audit 2944b #5):
    //! * exdates after the cut belong to the new part — left on the old head
    //!   they were lost and deleted occurrences came back;
    //! * COUNT counts from the series start — the new part only gets what is
    //!   left instead of starting at the full number again;
    //! * "this and all following" on the FIRST occurrence leaves no head at all
    //!   — a head with UNTIL before its start was an invisible series that still
    //!   travelled to every device.
    //!
    //! Rules are edited part by part ([`with_part`]) so parts this code does
    //! not understand (BYMONTHDAY, BYSETPOS, WKST …) survive untouched. The
    //! records it builds keep the web's member order — `{...master, rrule, …}`
    //! — and members holding `undefined` keep their place.

    use crate::js::JsObject;
    use crate::jsv::jv::{u16s, Jv, U16};
    use crate::jsv::text::trim;

    use super::js::{
        all_digits, array_or_empty, cut_time, def, default_sort, drop_dashes, eq_str, ge, get, gt, index_of, lt, le, max, num_string,
        or_undef, signed_digits, split, str_to_num, string, to_str, truthy, undef, unique, upper, R,
    };
    use super::{rrule, span};

    /// `rrulePart(rrule, key)`: the raw value of one RRULE part (upper-case key).
    pub fn part(rule: Option<&Jv>, key: Option<&Jv>) -> R<Option<U16>> {
        let want = upper(string(key, "toUpperCase")?);
        for segment in split(string(rule, "split")?, b';' as u16) {
            let Some(eq) = index_of(&segment, b'=' as u16).filter(|&e| e > 0) else { continue };
            if upper(trim(&segment[..eq])) == want {
                return Ok(Some(trim(&segment[eq + 1..]).to_vec()));
            }
        }
        Ok(None)
    }

    fn part_of(rule: &[u16], key: &str) -> Option<U16> {
        part(Some(&Jv::Str(rule.to_vec())), Some(&Jv::s(key))).ok().flatten()
    }

    /// `withRRulePart(rrule, key, value)`: the rule with one part set (or removed
    /// with `undefined`); every other part stays as it was and where it was, a
    /// new part is appended.
    pub fn with_part(rule: Option<&Jv>, key: Option<&Jv>, value: Option<&Jv>) -> R<U16> {
        let want = upper(string(key, "toUpperCase")?);
        let value = def(value);
        let mut out: Vec<U16> = Vec::new();
        let mut done = false;
        let entry = |want: &U16, v: &Jv| {
            let mut e = want.clone();
            e.push(b'=' as u16);
            e.extend(to_str(Some(v)));
            e
        };
        for segment in split(string(rule, "split")?, b';' as u16) {
            if trim(&segment).is_empty() {
                continue;
            }
            let k = match index_of(&segment, b'=' as u16).filter(|&e| e > 0) {
                Some(eq) => upper(trim(&segment[..eq])),
                None => U16::new(),
            };
            if k == want {
                if let Some(v) = value {
                    if !done {
                        out.push(entry(&want, v));
                    }
                }
                done = true;
                continue;
            }
            out.push(segment);
        }
        if !done {
            if let Some(v) = value {
                out.push(entry(&want, v));
            }
        }
        Ok(out.join(&(b';' as u16)))
    }

    fn with_part_str(rule: &[u16], key: &str, value: U16) -> U16 {
        with_part(Some(&Jv::Str(rule.to_vec())), Some(&Jv::s(key)), Some(&Jv::Str(value))).expect("strings in, a string out")
    }

    /// `sameRRule(a, b)`: two rules mean the same (part order and case do not
    /// matter). The form rebuilds an imported rule in its own spelling —
    /// without `INTERVAL=1` and `WKST=MO` (the defaults), UNTIL as a bare date,
    /// BYDAY Monday-first — so those spellings count as equal; otherwise "this
    /// and all following" on an untouched imported rule took it as changed and
    /// restarted COUNT and dropped the exdates.
    pub fn same_rule(a: Option<&Jv>, b: Option<&Jv>) -> R<bool> {
        fn norm(r: Option<&Jv>) -> R<U16> {
            let s: U16 = match def(r) {
                None | Some(Jv::Null) => U16::new(),
                x => string(x, "trim")?.to_vec(),
            };
            let mut body = trim(&s);
            if body.len() >= 6 && body[..6].iter().zip("RRULE:".bytes()).all(|(&u, b)| u < 0x80 && (u as u8).to_ascii_uppercase() == b) {
                body = &body[6..];
            }
            let mut items: Vec<U16> = split(body, b';' as u16)
                .into_iter()
                .map(|seg| {
                    let Some(eq) = index_of(&seg, b'=' as u16).filter(|&e| e > 0) else { return upper(trim(&seg)) };
                    let key = upper(trim(&seg[..eq]));
                    let mut val = upper(trim(&seg[eq + 1..]));
                    if eq_str(&key, "INTERVAL") && interval_one(&val) {
                        return U16::new();
                    }
                    if eq_str(&key, "WKST") && eq_str(&val, "MO") {
                        return U16::new();
                    }
                    if eq_str(&key, "UNTIL") {
                        val = drop_dashes(&cut_time(&val, false));
                    }
                    if eq_str(&key, "BYDAY") {
                        let mut codes: Vec<U16> = split(&val, b',' as u16).iter().map(|c| trim(c).to_vec()).filter(|c| !c.is_empty()).collect();
                        codes.sort();
                        val = codes.join(&(b',' as u16));
                    }
                    let mut out = key;
                    out.push(b'=' as u16);
                    out.extend(val);
                    out
                })
                .filter(|x| !x.is_empty())
                .collect();
            items.sort();
            Ok(items.join(&(b';' as u16)))
        }
        Ok(norm(a)? == norm(b)?)
    }

    /// `/^\+?0*1$/`.
    fn interval_one(v: &[u16]) -> bool {
        let v = v.strip_prefix(&[b'+' as u16]).unwrap_or(v);
        let rest: Vec<u16> = v.iter().copied().skip_while(|&u| u == b'0' as u16).collect();
        rest == [b'1' as u16]
    }

    /// `occurrencesBefore(start, rrule, date)`: occurrences strictly before
    /// `date`, counted the way COUNT counts them — from the series start,
    /// exdates included (RFC 5545 removes EXDATE after COUNT is applied).
    pub fn before(start: Option<&Jv>, rule: Option<&Jv>, date: Option<&Jv>) -> R<f64> {
        if le(date, start) {
            return Ok(0.0);
        }
        let end = Jv::Str(span::shift_by(date, -1.0)?);
        Ok(rrule::expand(start, rule, start, Some(&end), None)?.len() as f64)
    }

    /// `seriesHasOccurrences(ev)`: does the series still have one visible
    /// occurrence? An open series (neither COUNT nor UNTIL) always has; a
    /// bounded one is expanded to its end.
    pub fn has_occurrences(ev: Option<&Jv>) -> R<bool> {
        let rule = get(ev, "rrule")?;
        if !truthy(rule) {
            return Ok(true);
        }
        let Some(parsed) = rrule::parse(rule)? else { return Ok(true) };
        if parsed.count.is_none() && parsed.until.is_none() {
            return Ok(true);
        }
        let end = Jv::Str(parsed.until.clone().unwrap_or_else(|| u16s("9999-12-31")));
        let date = get(ev, "date")?;
        if lt(Some(&end), date) {
            return Ok(false);
        }
        Ok(!rrule::expand(date, rule, date, Some(&end), get(ev, "exdates")?)?.is_empty())
    }

    fn local_fields(date: &[u16]) -> (f64, f64, f64) {
        let p = split(date, b'-' as u16);
        let n = |i: usize| p.get(i).map_or(f64::NAN, |x| str_to_num(x));
        (n(0), n(1), n(2))
    }

    /// rrule-split's `weekdayOf(date)` (NaN for a broken date).
    fn weekday_of(date: &[u16]) -> f64 {
        let (y, m, d) = local_fields(date);
        let day = super::js::clip_day(super::js::make_day(y, m - 1.0, d));
        if day.is_nan() {
            f64::NAN
        } else {
            (((day + 4.0) % 7.0) + 7.0) % 7.0
        }
    }

    /// rrule-split's `daysInMonthOf(date)` (`setFullYear(y, m, 0)`).
    fn days_in_month_of(date: &[u16]) -> f64 {
        let (y, m, _) = local_fields(date);
        let day = super::js::clip_day(super::js::make_day(y, m, 0.0));
        if day.is_nan() {
            f64::NAN
        } else {
            super::js::civil(day).2
        }
    }

    /// `WEEKDAY_CODES[i]` written into a template ("undefined" for none).
    fn code_at(i: f64) -> String {
        if i.is_finite() && i >= 0.0 && i < 7.0 && i.fract() == 0.0 {
            rrule::weekday_code(i as usize).to_string()
        } else {
            "undefined".to_string()
        }
    }

    /// `Number(s.slice(a, b))`.
    fn num_slice(s: &[u16], a: usize, b: usize) -> f64 {
        let a = a.min(s.len());
        let b = b.min(s.len()).max(a);
        str_to_num(&s[a..b])
    }

    /// `shiftRRuleAnchors(rrule, fromDate, toDate)`: the weekday /
    /// day-of-month anchors of a rule moved along with its start date. A series
    /// moved from Monday to Tuesday ("this and all following", or a drag) has to
    /// say TU, otherwise its new start is not one of its own occurrences.
    /// * BYDAY without ordinal ("MO,WE"): every weekday moves by the shift.
    /// * one BYDAY with ordinal ("2TH", "-1FR"): taken again from the new start
    ///   (its weekday and its week in the month; a last-of-month stays "last").
    ///   Several ordinal codes move their weekday and keep their ordinal.
    /// * one BYMONTHDAY: the new start's day (a negative one counts from the end).
    /// * one BYMONTH: the new start's month.
    ///
    /// UNTIL moves by the same number of days, so the series keeps its length.
    pub fn shift_anchors(rule_in: Option<&Jv>, from_date: Option<&Jv>, to_date: Option<&Jv>) -> R<Option<Jv>> {
        let delta = span::days_between(from_date, to_date)?;
        if delta == 0.0 {
            return Ok(def(rule_in).cloned());
        }
        let to = string(to_date, "slice")?.to_vec();
        let mut rule: U16 = string(rule_in, "split")?.to_vec();
        if let Some(byday) = part_of(&rule, "BYDAY").filter(|b| !b.is_empty()) {
            let codes: Vec<U16> = split(&byday, b',' as u16).iter().map(|c| upper(trim(c))).filter(|c| !c.is_empty()).collect();
            // /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/
            let parsed: Vec<Option<(Option<U16>, usize)>> = codes
                .iter()
                .map(|c| {
                    if c.len() < 2 {
                        return None;
                    }
                    let dow = rrule::code_dow(&c[c.len() - 2..])?;
                    let head = &c[..c.len() - 2];
                    if head.is_empty() {
                        return Some((None, dow));
                    }
                    signed_digits(head).then(|| (Some(head.to_vec()), dow))
                })
                .collect();
            if parsed.iter().all(Option::is_some) {
                let shift = ((delta % 7.0) + 7.0) % 7.0;
                let single = parsed.len() == 1;
                let moved: Vec<Jv> = parsed
                    .iter()
                    .map(|m| {
                        let (ordinal, dow) = m.clone().expect("checked");
                        if let (Some(ord), true) = (&ordinal, single) {
                            let day = num_slice(&to, 8, 10);
                            let wd = code_at(weekday_of(&to));
                            if str_to_num(ord) < 0.0 {
                                let from_end = ((days_in_month_of(&to) - day) / 7.0).floor() + 1.0;
                                return Jv::s(&format!("-{}{wd}", num_string(from_end)));
                            }
                            return Jv::s(&format!("{}{wd}", num_string(((day - 1.0) / 7.0).floor() + 1.0)));
                        }
                        let mut out = ordinal.unwrap_or_default();
                        out.extend(u16s(&code_at((dow as f64 + shift) % 7.0)));
                        Jv::Str(out)
                    })
                    .collect();
                // Plain codes stay in Monday-first order (as the form writes
                // them), without duplicates.
                let mut uniq: Vec<U16> = unique(moved).into_iter().map(|v| match v {
                    Jv::Str(s) => s,
                    _ => U16::new(),
                }).collect();
                if uniq.iter().all(|c| c.len() == 2) {
                    let monday_first = |c: &U16| -> f64 {
                        let i = rrule::code_dow(&c[c.len() - 2..]).map_or(-1.0, |d| d as f64);
                        (i + 6.0) % 7.0
                    };
                    uniq.sort_by(|a, b| monday_first(a).partial_cmp(&monday_first(b)).unwrap_or(std::cmp::Ordering::Equal));
                }
                rule = with_part_str(&rule, "BYDAY", uniq.join(&(b',' as u16)));
            }
        }
        if let Some(bmd) = part_of(&rule, "BYMONTHDAY").filter(|b| !b.is_empty()) {
            if signed_digits(trim(&bmd)) {
                let n = str_to_num(&bmd);
                let day = num_slice(&to, 8, 10);
                let value = if n < 0.0 { -(days_in_month_of(&to) - day + 1.0) } else { day };
                rule = with_part_str(&rule, "BYMONTHDAY", u16s(&num_string(value)));
            }
        }
        if let Some(bm) = part_of(&rule, "BYMONTH").filter(|b| !b.is_empty()) {
            if all_digits(trim(&bm)) {
                rule = with_part_str(&rule, "BYMONTH", u16s(&num_string(num_slice(&to, 5, 7))));
            }
        }
        if let Some(until) = until_date_of(&rule) {
            let moved = span::shift_by(Some(&Jv::Str(until)), delta)?;
            rule = with_part_str(&rule, "UNTIL", drop_dashes(&moved));
        }
        Ok(Some(Jv::Str(rule)))
    }

    fn until_date_of(rule: &[u16]) -> Option<U16> {
        let raw = part_of(rule, "UNTIL").filter(|r| !r.is_empty())?;
        let cleaned = drop_dashes(&cut_time(&raw, false));
        if cleaned.len() != 8 {
            return None;
        }
        let mut out = cleaned[..4].to_vec();
        out.push(b'-' as u16);
        out.extend_from_slice(&cleaned[4..6]);
        out.push(b'-' as u16);
        out.extend_from_slice(&cleaned[6..8]);
        Some(out)
    }

    /// `(rec.k ?? [])` as a list (`.filter` / `.map` need an array).
    fn list<'a>(rec: Option<&'a Jv>, k: &str) -> R<Vec<Jv>> {
        Ok(array_or_empty(get(rec, k)?, &format!("{k}.filter"))?.into_owned())
    }

    /// The skipped days (`skipDays`) that stay with a head cut before
    /// `instanceDate`.
    fn head_skip_days(master: Option<&Jv>, inst: Option<&Jv>) -> R<Jv> {
        let days: Vec<Jv> = list(master, "skipDays")?.into_iter().filter(|d| lt(Some(d), inst)).collect();
        Ok(if days.is_empty() { undef() } else { Jv::Arr(days) })
    }

    fn record(of: Option<&Jv>) -> JsObject<Jv> {
        def(of).map(Jv::spread).unwrap_or_default()
    }

    /// `splitSeriesAt(master, instanceDate, edited, newId)` — "this and all
    /// following": cut `master` at the occurrence `instanceDate` and let
    /// `edited` (the values from the form or the drag; `edited.date` is the new
    /// start) carry on from there. `head` is the series up to the day before
    /// the cut (`null` when the cut is at or before the first occurrence — then
    /// nothing of the old series stays and the tail takes its place, with the
    /// old id); `tail` the series from the cut on. When `edited.rrule` is the
    /// master's rule unchanged the rule is continued: COUNT becomes what is
    /// left, the anchors move with the start. A rule changed in the form is
    /// taken as written.
    pub fn split_at(master: Option<&Jv>, inst: Option<&Jv>, edited: Option<&Jv>, new_id: Option<&Jv>) -> R<Jv> {
        let rule: Jv = match get(master, "rrule")? {
            None | Some(Jv::Null) => Jv::s(""),
            Some(r) => r.clone(),
        };
        let master_date = get(master, "date")?;
        let before_n = if rule.truthy() { before(master_date, Some(&rule), inst)? } else { 0.0 };
        let edited_rule = get(edited, "rrule")?;
        let continued = rule.truthy() && truthy(edited_rule) && same_rule(edited_rule, Some(&rule))?;

        let edited_date = get(edited, "date")?;
        let mut tail_rule: Option<Jv> = edited_rule.cloned();
        if continued {
            let mut r = rule.clone();
            let parsed = rrule::parse(Some(&r))?;
            if let Some(count) = parsed.and_then(|p| p.count) {
                r = Jv::Str(with_part(Some(&r), Some(&Jv::s("COUNT")), Some(&Jv::s(&num_string(max(1.0, count - before_n)))))?);
            }
            tail_rule = shift_anchors(Some(&r), inst, edited_date)?;
        }

        // Exdates after the cut go with the tail — moved with it, so the same
        // occurrences stay deleted. The cut occurrence itself is the edited one.
        let delta = span::days_between(inst, edited_date)?;
        let shift = |v: Vec<Jv>| -> R<Vec<Jv>> { v.iter().map(|d| span::shift_by(Some(d), delta).map(Jv::Str)).collect() };
        let tail_exdates = if continued { shift(list(master, "exdates")?.into_iter().filter(|d| gt(Some(d), inst)).collect())? } else { Vec::new() };
        let head_exdates: Vec<Jv> = list(master, "exdates")?.into_iter().filter(|d| lt(Some(d), inst)).collect();
        // Skipped days (`skipDays`, 3196) split the same way. With a changed
        // rule only those of the cut occurrence stay — the others belonged to
        // occurrences that no longer exist as they were.
        let tail_skip: Vec<Jv> = if continued {
            default_sort(shift(list(master, "skipDays")?.into_iter().filter(|d| ge(Some(d), inst)).collect())?)
        } else {
            match span::occurrence_skip(master, inst, edited_date)? {
                Some(Jv::Arr(a)) => a,
                Some(other) => vec![other],
                None => Vec::new(),
            }
        };

        let head = if before_n == 0.0 {
            Jv::Null
        } else {
            let mut h = record(master);
            h.set("rrule", or_undef(rrule::truncate(Some(&rule), inst, None)?));
            h.set("exdates", if head_exdates.is_empty() { undef() } else { Jv::Arr(head_exdates) });
            h.set("skipDays", head_skip_days(master, inst)?);
            Jv::Obj(h)
        };
        let mut tail = record(edited);
        let id = if matches!(head, Jv::Null) { get(master, "id")?.cloned() } else { def(new_id).cloned() };
        tail.set("id", or_undef(id));
        tail.set("rrule", or_undef(tail_rule));
        tail.set("exdates", if tail_exdates.is_empty() { undef() } else { Jv::Arr(default_sort(tail_exdates)) });
        tail.set("skipDays", if tail_skip.is_empty() { undef() } else { Jv::Arr(tail_skip) });
        let mut out = JsObject::new();
        out.set("head", head);
        out.set("tail", Jv::Obj(tail));
        Ok(Jv::Obj(out))
    }

    /// `truncateSeriesBefore(master, instanceDate)` — "this and all following"
    /// deleted: the head that stays, or `null` when the whole series goes (cut
    /// at the first occurrence, or nothing visible left).
    pub fn truncate(master: Option<&Jv>, inst: Option<&Jv>) -> R<Jv> {
        let rule: Jv = match get(master, "rrule")? {
            None | Some(Jv::Null) => Jv::s(""),
            Some(r) => r.clone(),
        };
        if !rule.truthy() || before(get(master, "date")?, Some(&rule), inst)? == 0.0 {
            return Ok(Jv::Null);
        }
        let head_exdates: Vec<Jv> = list(master, "exdates")?.into_iter().filter(|d| lt(Some(d), inst)).collect();
        let mut h = record(master);
        h.set("rrule", or_undef(rrule::truncate(Some(&rule), inst, None)?));
        h.set("exdates", if head_exdates.is_empty() { undef() } else { Jv::Arr(head_exdates) });
        h.set("skipDays", head_skip_days(master, inst)?);
        let head = Jv::Obj(h);
        Ok(if has_occurrences(Some(&head))? { head } else { Jv::Null })
    }

    /// `occurrenceStartOf(ev, pieceDate)`: the start of the occurrence a day
    /// piece belongs to (5.4.4). "Nur dieser" and the drag work on the
    /// OCCURRENCE, whose start is what `exdates` and the scope cut need — the
    /// tapped day can be its second or third day.
    pub fn occurrence_start(ev: Option<&Jv>, piece_date: Option<&Jv>) -> R<Option<Jv>> {
        for seg in span::expand_segments(ev, piece_date, piece_date)? {
            if super::js::same(seg.date.as_ref(), piece_date) {
                return Ok(match seg.instance_date {
                    None | Some(Jv::Null) => def(piece_date).cloned(),
                    x => x,
                });
            }
        }
        Ok(def(piece_date).cloned())
    }
}

pub mod span {
    //! Multi-day appointments (card 5 5.4.4, 5.25, 5.26; `event-span.ts`) — the
    //! span logic of an appointment and its pieces per calendar day.
    //!
    //! An appointment has a start date (`date`) and optionally an end date
    //! (`endDate`, the last day of the span, inclusive). Start time and duration
    //! describe a DAY WINDOW that holds on EVERY day of the span — not one bar
    //! from beginning to end: "training 3–5 August, 9–17" is three times 9–17
    //! with free nights. Three forms:
    //!
    //! * A — day window: startMin … endMin on every day of the span.
    //! * B — day window over midnight (20:00 + 10 h): first day from 20:00 to
    //!   midnight, next day 00:00–06:00 and again from 20:00 in the evening; the
    //!   last day of the span only runs out and does not start again.
    //! * C — continuous: one block from beginning to end, nights included
    //!   (`spanMode: 'continuous'`); all-day over several days (5.26) and the
    //!   .ics import — Google/Outlook always mean a span as continuous (5.19).
    //!
    //! An appointment without `endDate` is a single day as before (a read path,
    //! no migration write). The one derivation: a duration over 24 hours without
    //! `endDate` — the old .ics import stored multi-day appointments that way —
    //! is read as a continuous span instead of being cut at the end of the day.
    //! The recurrence (5.5) repeats the whole span.
    //!
    //! Dates here are LOCAL calendar days, computed as calendar-grid's
    //! `parseDate`/`toDateStr` do (a Date's local fields, `setFullYear`,
    //! `setDate`): whole calendar days, so the clock change never shifts one.

    use crate::js::JsObject;
    use crate::jsv::jv::{u16s, Jv, U16};

    use super::js::{
        array_or_empty, civil, clip_day, def, default_sort, ge, get, gt, iterate_or_empty, le, lt, make_day, max, min, num_string, or_undef,
        pad0, round, same, same_value_zero, split, str_to_num, string, to_num, to_str, truthy, unique, R,
    };
    use super::rrule;

    pub const MINUTES_PER_DAY: f64 = 1440.0;

    /// A safety net against broken data (a typo in the year, a foreign import):
    /// no limit people meet — the range expansion cuts to the visible window
    /// anyway; the cap only bites for callers that want every piece.
    pub const MAX_SPAN_DAYS: f64 = 3660.0;

    // ── local calendar days (calendar-grid) ─────────────────────────────────────

    /// `parseDate(s)` as a local day number (NaN for an invalid date); a value
    /// that is no string throws (the web called `.split` on it).
    pub fn parse_date(s: Option<&Jv>) -> R<f64> {
        let st = string(s, "split")?;
        let parts = split(st, b'-' as u16);
        let n = |i: usize| parts.get(i).map_or(f64::NAN, |p| str_to_num(p));
        let (y, m, d) = (n(0), n(1), n(2));
        if !y.is_finite() || !m.is_finite() || !d.is_finite() {
            return Ok(f64::NAN);
        }
        Ok(clip_day(make_day(y, m - 1.0, d)))
    }

    /// `toDateStr(d)` of a local day number ("0NaN-NaN-NaN" for an invalid one).
    pub fn date_str(day: f64) -> U16 {
        let (y, m0, d) = if day.is_nan() { (f64::NAN, f64::NAN, f64::NAN) } else { civil(day) };
        u16s(&format!("{}-{}-{}", pad0(&num_string(y), 4), pad0(&num_string(m0 + 1.0), 2), pad0(&num_string(d), 2)))
    }

    /// `shiftDate(date, offset)`: the date `offset` calendar days later.
    pub fn shift_date(date: Option<&Jv>, offset: Option<&Jv>) -> R<U16> {
        let day = parse_date(date)?;
        if day.is_nan() {
            return Ok(date_str(f64::NAN));
        }
        let (y, m0, d) = civil(day);
        // `d.getDate() + offset`: a string (or an object) makes it a text.
        let dt = match def(offset) {
            Some(o @ (Jv::Str(_) | Jv::Arr(_) | Jv::Obj(_))) => {
                let mut s = u16s(&num_string(d));
                s.extend(to_str(Some(o)));
                str_to_num(&s)
            }
            o => d + to_num(o),
        };
        Ok(date_str(clip_day(make_day(y, m0, dt))))
    }

    pub fn shift_by(date: Option<&Jv>, offset: f64) -> R<U16> {
        shift_date(date, Some(&Jv::Num(offset)))
    }

    /// `daysBetween(from, to)`: whole calendar days (0 when either is invalid).
    pub fn days_between(from: Option<&Jv>, to: Option<&Jv>) -> R<f64> {
        let a = parse_date(from)?;
        let b = parse_date(to)?;
        if a.is_nan() || b.is_nan() {
            return Ok(0.0);
        }
        Ok(round(b - a))
    }

    // ── minutes and durations ───────────────────────────────────────────────────

    /// `toMinutes(time)`: minutes of an HH:mm since 00:00; unreadable is 00:00.
    pub fn to_minutes(time: Option<&Jv>) -> R<f64> {
        if !truthy(time) {
            return Ok(0.0);
        }
        let parts = split(string(time, "split")?, b':' as u16);
        let h = str_to_num(&parts[0]);
        let m = parts.get(1).map_or(f64::NAN, |p| str_to_num(p));
        if !h.is_finite() {
            return Ok(0.0);
        }
        Ok(max(0.0, min(MINUTES_PER_DAY - 1.0, h * 60.0 + if m.is_finite() { m } else { 0.0 })))
    }

    /// `fromMinutes(min)`: HH:mm; 1440 is "24:00" (end of day).
    pub fn from_minutes(m: Option<&Jv>) -> U16 {
        let clamped = max(0.0, min(MINUTES_PER_DAY, round(to_num(m))));
        let h = (clamped / 60.0).floor();
        let mm = clamped % 60.0;
        u16s(&format!("{}:{}", pad0(&num_string(h), 2), pad0(&num_string(mm), 2)))
    }

    /// `durationMinutesOf(duration, customMinutes)`: all-day counts 0 here; an
    /// unknown duration is `undefined`.
    pub fn duration_minutes(duration: Option<&Jv>, custom: Option<&Jv>) -> Option<Jv> {
        let d = match def(duration) {
            Some(Jv::Str(s)) => String::from_utf16_lossy(s),
            _ => return None,
        };
        match d.as_str() {
            "15min" => Some(Jv::Num(15.0)),
            "30min" => Some(Jv::Num(30.0)),
            "1h" => Some(Jv::Num(60.0)),
            "2h" => Some(Jv::Num(120.0)),
            "allday" => Some(Jv::Num(0.0)),
            "custom" => Some(match def(custom) {
                None | Some(Jv::Null) => Jv::Num(60.0),
                Some(c) => c.clone(),
            }),
            _ => None,
        }
    }

    /// `durationFromMinutes(mins)`: the canonical values keep their name.
    pub fn duration_from(mins: Option<&Jv>) -> Jv {
        let mut o = JsObject::new();
        let named = match def(mins) {
            Some(Jv::Num(n)) if *n == 15.0 => Some("15min"),
            Some(Jv::Num(n)) if *n == 30.0 => Some("30min"),
            Some(Jv::Num(n)) if *n == 60.0 => Some("1h"),
            Some(Jv::Num(n)) if *n == 120.0 => Some("2h"),
            _ => None,
        };
        match named {
            Some(n) => o.set("duration", Jv::s(n)),
            None => {
                o.set("duration", Jv::s("custom"));
                o.set("customDurationMinutes", or_undef(def(mins).cloned()));
            }
        }
        Jv::Obj(o)
    }

    /// `hasSpan(ev)`: an end date after the start date.
    pub fn has_span(ev: Option<&Jv>) -> R<bool> {
        let end = get(ev, "endDate")?;
        Ok(truthy(end) && gt(end, get(ev, "date")?))
    }

    // ── the span of one occurrence ──────────────────────────────────────────────

    /// `ResolvedSpan`.
    #[derive(Debug, Clone)]
    pub struct Span {
        pub start_date: Option<Jv>,
        pub end_date: Option<Jv>,
        pub day_count: f64,
        pub start_min: f64,
        pub end_min: f64,
        pub overnight: bool,
        pub continuous: bool,
        pub all_day: bool,
    }

    impl Span {
        pub fn to_jv(&self) -> Jv {
            let mut o = JsObject::new();
            o.set("startDate", or_undef(self.start_date.clone()));
            o.set("endDate", or_undef(self.end_date.clone()));
            o.set("dayCount", Jv::Num(self.day_count));
            o.set("startMin", Jv::Num(self.start_min));
            o.set("endMin", Jv::Num(self.end_min));
            o.set("overnight", Jv::Bool(self.overnight));
            o.set("continuous", Jv::Bool(self.continuous));
            o.set("allDay", Jv::Bool(self.all_day));
            Jv::Obj(o)
        }
    }

    fn s(v: U16) -> Option<Jv> {
        Some(Jv::Str(v))
    }

    /// `resolveSpan(ev, instanceDate)`: the span of one occurrence;
    /// `instanceDate` is its start (from the expansion for a series) — the span
    /// moves with the occurrence, a recurrence repeats the whole span.
    pub fn resolve(ev: Option<&Jv>, instance_date: Option<&Jv>) -> R<Span> {
        let start_date: Option<Jv> = if truthy(instance_date) { def(instance_date).cloned() } else { get(ev, "date")?.cloned() };
        let all_day = same(get(ev, "duration")?, Some(&Jv::s("allday")));
        let start_min = if all_day { 0.0 } else { to_minutes(get(ev, "startTime")?)? };

        // The span moves with the occurrence: the distance start → end stays.
        let mut end_date = start_date.clone();
        let ev_end = get(ev, "endDate")?;
        if truthy(ev_end) && gt(ev_end, get(ev, "date")?) {
            let offset = min(days_between(get(ev, "date")?, ev_end)?, MAX_SPAN_DAYS - 1.0);
            end_date = s(shift_by(start_date.as_ref(), max(0.0, offset))?);
        }

        let continuous = all_day || same(get(ev, "spanMode")?, Some(&Jv::s("continuous")));
        let mut raw = if all_day {
            MINUTES_PER_DAY
        } else {
            max(0.0, to_num(duration_minutes(get(ev, "duration")?, get(ev, "customDurationMinutes")?).as_ref()))
        };

        if !has_span(ev)? && !all_day && raw > MINUTES_PER_DAY {
            // Stored data: the old .ics import kept a multi-day appointment as one
            // day of 56 hours. Read as a continuous span it is again what the
            // source calendar had.
            let total = start_min + raw;
            let extra = ((total - 1.0) / MINUTES_PER_DAY).floor();
            return Ok(Span {
                end_date: s(shift_by(start_date.as_ref(), extra)?),
                start_date,
                day_count: extra + 1.0,
                start_min,
                end_min: total - extra * MINUTES_PER_DAY,
                overnight: false,
                continuous: true,
                all_day: false,
            });
        }

        // A day window is at most 24 hours long — anything longer would be
        // ambiguous against the end date.
        raw = min(raw, MINUTES_PER_DAY);
        if raw <= 0.0 {
            raw = if all_day { MINUTES_PER_DAY } else { 60.0 };
        }

        let mut day_count = max(1.0, min(days_between(start_date.as_ref(), end_date.as_ref())? + 1.0, MAX_SPAN_DAYS));
        if day_count == 1.0 {
            end_date = start_date.clone();
        }

        let absolute_end = start_min + raw;
        let overnight = !continuous && absolute_end > MINUTES_PER_DAY;
        let mut end_min = if all_day {
            MINUTES_PER_DAY
        } else if absolute_end > MINUTES_PER_DAY {
            absolute_end - MINUTES_PER_DAY
        } else {
            absolute_end
        };

        // Continuous and over at midnight: the last day is not taken at all —
        // the span ends the evening before.
        if continuous && !all_day && end_min == 0.0 && day_count > 1.0 {
            day_count -= 1.0;
            end_date = s(shift_by(start_date.as_ref(), day_count - 1.0)?);
            end_min = MINUTES_PER_DAY;
        }
        Ok(Span { start_date, end_date, day_count, start_min, end_min, overnight, continuous, all_day })
    }

    // ── day pieces ──────────────────────────────────────────────────────────────

    /// `DaySegment`: one piece of an appointment on exactly one calendar day.
    #[derive(Debug, Clone)]
    pub struct Seg {
        pub date: Option<Jv>,
        pub instance_date: Option<Jv>,
        pub start_min: f64,
        pub end_min: f64,
        pub all_day: bool,
        pub starts_here: bool,
        pub ends_here: bool,
    }

    impl Seg {
        pub fn to_jv(&self) -> Jv {
            let mut o = JsObject::new();
            o.set("date", or_undef(self.date.clone()));
            o.set("instanceDate", or_undef(self.instance_date.clone()));
            o.set("startMin", Jv::Num(self.start_min));
            o.set("endMin", Jv::Num(self.end_min));
            o.set("allDay", Jv::Bool(self.all_day));
            o.set("startsHere", Jv::Bool(self.starts_here));
            o.set("endsHere", Jv::Bool(self.ends_here));
            Jv::Obj(o)
        }
    }

    /// The pieces' order: by day, then by start minute (a stable sort).
    fn sort_segs(v: &mut [Seg]) {
        v.sort_by(|a, b| {
            use std::cmp::Ordering;
            if same(a.date.as_ref(), b.date.as_ref()) {
                let d = a.start_min - b.start_min;
                if d < 0.0 {
                    Ordering::Less
                } else if d > 0.0 {
                    Ordering::Greater
                } else {
                    Ordering::Equal
                }
            } else if lt(a.date.as_ref(), b.date.as_ref()) {
                Ordering::Less
            } else {
                Ordering::Greater
            }
        });
    }

    /// `eventSegments(ev, instanceDate)`: every day piece of ONE occurrence, in
    /// order. Skipped days are deliberately not filtered here — the range
    /// expansion does, so a caller can see the whole shape of the span.
    pub fn segments(ev: Option<&Jv>, instance_date: Option<&Jv>) -> R<Vec<Seg>> {
        let span = resolve(ev, instance_date)?;
        let mut out: Vec<Seg> = Vec::new();
        let mut push = |date: Option<Jv>, start_min: f64, end_min: f64, starts_here: bool, ends_here: bool| {
            if end_min <= start_min {
                return;
            }
            out.push(Seg { date, instance_date: span.start_date.clone(), start_min, end_min, all_day: span.all_day, starts_here, ends_here });
        };
        let sd = span.start_date.as_ref();

        // C — continuous: one block over the span, nights included.
        if span.continuous {
            if span.day_count == 1.0 && span.end_min <= span.start_min && !span.all_day {
                // One day, over on the next (22:00–02:00 from an import).
                push(span.start_date.clone(), span.start_min, MINUTES_PER_DAY, true, false);
                push(s(shift_by(sd, 1.0)?), 0.0, span.end_min, false, true);
                return Ok(out);
            }
            if span.day_count == 1.0 {
                push(span.start_date.clone(), span.start_min, if span.all_day { MINUTES_PER_DAY } else { span.end_min }, true, true);
                return Ok(out);
            }
            // The cap holds here too (3642, attack_day): the stored-data path
            // above takes its day count from the duration alone, uncapped — a
            // record with `customDurationMinutes` Infinity (or 1e15) made the web
            // code loop until the page died. Below the cap nothing changes.
            let days = min(span.day_count, MAX_SPAN_DAYS);
            let mut i = 0.0;
            while i < days {
                let first = i == 0.0;
                let last = i == span.day_count - 1.0;
                push(s(shift_by(sd, i)?), if first { span.start_min } else { 0.0 }, if last { span.end_min } else { MINUTES_PER_DAY }, first, last);
                i += 1.0;
            }
            return Ok(out);
        }

        // B — a day window over midnight. A window starts on every day of the
        // span except the last: that one only runs out (CEO/Aras, step C). A
        // one-day span has exactly one window — the night shift, running out on
        // the day after the span.
        if span.overnight {
            let window_days = if span.day_count == 1.0 { 1.0 } else { span.day_count - 1.0 };
            let mut i = 0.0;
            while i < window_days {
                let date = shift_by(sd, i)?;
                let next = shift_by(Some(&Jv::Str(date.clone())), 1.0)?;
                push(s(date), span.start_min, MINUTES_PER_DAY, true, false);
                push(s(next), 0.0, span.end_min, false, true);
                i += 1.0;
            }
            sort_segs(&mut out);
            return Ok(out);
        }

        // A — the day window on every day of the span.
        let mut i = 0.0;
        while i < span.day_count {
            push(s(shift_by(sd, i)?), span.start_min, span.end_min, true, true);
            i += 1.0;
        }
        Ok(out)
    }

    /// `skippedDaySet(ev)`: the days no piece shows on — the skipped days
    /// (`skipDays`) and, stored from before 3196, the `exdates`. In order, once.
    pub fn skipped(ev: Option<&Jv>) -> R<Vec<Jv>> {
        let mut all = iterate_or_empty(get(ev, "exdates")?)?;
        all.extend(iterate_or_empty(get(ev, "skipDays")?)?);
        Ok(unique(all))
    }

    /// `expandEventSegments(ev, rangeStart, rangeEnd)`: every day piece in the
    /// range — recurrence (5.5) and span together, skipped days taken out.
    /// Two pots, two meanings (audit P7-2): `exdates` takes out a whole
    /// OCCURRENCE, `skipDays` only one DAY of a span — when the first day is
    /// skipped the others stay (5.25). The day filter reads both: before 3196
    /// skipped days lay in `exdates`.
    pub fn expand_segments(ev: Option<&Jv>, range_start: Option<&Jv>, range_end: Option<&Jv>) -> R<Vec<Seg>> {
        let ex = skipped(ev)?;
        let mut out = Vec::new();
        for inst in instance_starts(ev, range_start, range_end)? {
            for seg in segments(ev, Some(&inst))? {
                if lt(seg.date.as_ref(), range_start) || gt(seg.date.as_ref(), range_end) {
                    continue;
                }
                let d = or_undef(seg.date.clone());
                if ex.iter().any(|x| same_value_zero(x, &d)) {
                    continue;
                }
                out.push(seg);
            }
        }
        sort_segs(&mut out);
        Ok(out)
    }

    /// `shiftSkipDays(skipDays, delta)` (audit P7-12): skipped days hang on their
    /// day of the span, not on the calendar date — "training 3rd–7th, the 4th
    /// is off" moved to 4th–8th means the 5th is off.
    pub fn shift_skip(skip_days: Option<&Jv>, delta: f64) -> R<Option<Jv>> {
        let len = match def(skip_days) {
            Some(Jv::Arr(a)) => Some(a.len()),
            Some(Jv::Str(s)) => Some(s.len()),
            _ => None,
        };
        if !truthy(skip_days) || len == Some(0) {
            return Ok(None);
        }
        if delta == 0.0 {
            return Ok(def(skip_days).cloned());
        }
        let days = array_or_empty(skip_days, "skipDays.map")?;
        Ok(Some(Jv::Arr(days.iter().map(|d| shift_by(Some(d), delta).map(Jv::Str)).collect::<R<Vec<_>>>()?)))
    }

    /// `sortedUnique(days)`.
    fn sorted_unique(days: Vec<Jv>) -> Option<Jv> {
        (!days.is_empty()).then(|| Jv::Arr(default_sort(unique(days))))
    }

    fn in_span(d: &Jv, span: &Span) -> bool {
        ge(Some(d), span.start_date.as_ref()) && le(Some(d), span.end_date.as_ref())
    }

    /// `occurrenceSkipDays(master, instanceDate, newDate)`: the skipped days of
    /// ONE occurrence, moved to `newDate` — for an occurrence that lives on as
    /// its own appointment ("nur dieser"). `exdates` inside the span after its
    /// first day are from before 3196 and count as skipped days.
    pub fn occurrence_skip(master: Option<&Jv>, instance_date: Option<&Jv>, new_date: Option<&Jv>) -> R<Option<Jv>> {
        let span = resolve(master, instance_date)?;
        if span.day_count <= 1.0 {
            return Ok(None);
        }
        let mut days: Vec<Jv> = array_or_empty(get(master, "skipDays")?, "skipDays.filter")?.iter().filter(|d| in_span(d, &span)).cloned().collect();
        days.extend(array_or_empty(get(master, "exdates")?, "exdates.filter")?.iter().filter(|d| gt(Some(d), span.start_date.as_ref()) && in_span(d, &span)).cloned());
        let su = sorted_unique(days);
        shift_skip(su.as_ref(), days_between(instance_date, new_date)?)
    }

    /// `withMovedSkipDays(before, after)` (audit P7-12): `after` (an appointment
    /// after moving or editing `before`) with its skipped days in the right
    /// place — they move as far as the start. A single appointment turns
    /// `exdates` from before 3196 into `skipDays` and keeps only the days still
    /// in the span. The `exdates` of a series (whole occurrences) the caller
    /// sets itself.
    pub fn with_moved(before: Option<&Jv>, after: Option<&Jv>) -> R<Jv> {
        let before_rrule = truthy(get(before, "rrule")?);
        let legacy = if before_rrule { Vec::new() } else { iterate_or_empty(get(before, "exdates")?)? };
        let mut all = iterate_or_empty(get(before, "skipDays")?)?;
        all.extend(legacy);
        let su = sorted_unique(all);
        let delta = days_between(get(before, "date")?, get(after, "date")?)?;
        let shifted = match shift_skip(su.as_ref(), delta)? {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        };
        let mut out = def(after).map(Jv::spread).unwrap_or_default();
        if truthy(get(after, "rrule")?) {
            // A single appointment that becomes a series: its old `exdates` were
            // days, not occurrences.
            if !before_rrule {
                out.set("exdates", super::js::undef());
            }
            out.set("skipDays", if shifted.is_empty() { super::js::undef() } else { Jv::Arr(shifted) });
            return Ok(Jv::Obj(out));
        }
        let span = resolve(after, None)?;
        let moved: Vec<Jv> = if span.day_count > 1.0 { shifted.into_iter().filter(|d| in_span(d, &span)).collect() } else { Vec::new() };
        out.set("exdates", super::js::undef());
        out.set("skipDays", if moved.is_empty() { super::js::undef() } else { Jv::Arr(moved) });
        Ok(Jv::Obj(out))
    }

    /// `instanceStartsInRange(ev, rangeStart, rangeEnd)`: the start dates of
    /// every occurrence reaching into the range. A span that began before
    /// `rangeStart` counts — else a running multi-day appointment would drop out
    /// of the view once its first day is behind the window.
    pub fn instance_starts(ev: Option<&Jv>, range_start: Option<&Jv>, range_end: Option<&Jv>) -> R<Vec<Jv>> {
        let span = resolve(ev, None)?;
        // Look back = the length of the span; an overnight piece reaches one
        // day further.
        let look_back = span.day_count - 1.0 + if span.overnight { 1.0 } else { 0.0 };
        let padded = Jv::Str(shift_by(range_start, -look_back)?);
        let date = get(ev, "date")?;
        let rule = get(ev, "rrule")?;
        if !truthy(rule) {
            return Ok(if ge(date, Some(&padded)) && le(date, range_end) { vec![or_undef(date.cloned())] } else { Vec::new() });
        }
        let starts = rrule::expand(date, rule, Some(&padded), range_end, get(ev, "exdates")?)?;
        if super::past::cut_of(ev).is_none() {
            return Ok(starts);
        }
        // 7048: the times that were deleted by age — the rule itself keeps
        // them, so a count and the exceptions stay right.
        let mut standing = Vec::with_capacity(starts.len());
        for d in starts {
            if super::past::stands(ev, Some(&Jv::Str(shift_by(Some(&d), look_back)?))) {
                standing.push(d);
            }
        }
        Ok(standing)
    }

    /// `eventDatesInRange(ev, rangeStart, rangeEnd)`: the calendar days the
    /// appointment shows on in the range — once per day.
    pub fn dates_in_range(ev: Option<&Jv>, range_start: Option<&Jv>, range_end: Option<&Jv>) -> R<Vec<Jv>> {
        let mut out: Vec<Jv> = Vec::new();
        for seg in expand_segments(ev, range_start, range_end)? {
            let d = or_undef(seg.date);
            if !out.iter().any(|x| same_value_zero(x, &d)) {
                out.push(d);
            }
        }
        Ok(out)
    }

    /// `occursOn(ev, date)`.
    pub fn occurs_on(ev: Option<&Jv>, date: Option<&Jv>) -> R<bool> {
        Ok(!expand_segments(ev, date, date)?.is_empty())
    }

    // ── display copies ──────────────────────────────────────────────────────────

    /// What `segmentToDisplayEvent(ev, seg)` changes: `None` when the stored
    /// appointment already describes the piece (single day, no overrun — the
    /// web then hands back the appointment itself, object identity included),
    /// `{allDay: true}` for an all-day piece (date and segment put on), else
    /// the clock and the duration members of the display copy. The `id` stays
    /// the real appointment's: tapping, editing and deleting always hit the
    /// whole span.
    pub fn display_patch(ev: Option<&Jv>, seg: Option<&Jv>) -> R<Option<Jv>> {
        let date = get(seg, "date")?;
        if truthy(get(seg, "allDay")?) {
            let unchanged = same(date, get(ev, "date")?) && truthy(get(seg, "startsHere")?) && truthy(get(seg, "endsHere")?);
            if unchanged {
                return Ok(None);
            }
            let mut o = JsObject::new();
            o.set("allDay", Jv::Bool(true));
            return Ok(Some(Jv::Obj(o)));
        }
        let start = get(seg, "startMin")?;
        let mins = to_num(get(seg, "endMin")?) - to_num(start);
        let unchanged = same(date, get(ev, "date")?)
            && truthy(get(seg, "startsHere")?)
            && truthy(get(seg, "endsHere")?)
            && same(Some(&Jv::Num(to_minutes(get(ev, "startTime")?)?)), start)
            && same(duration_minutes(get(ev, "duration")?, get(ev, "customDurationMinutes")?).as_ref(), Some(&Jv::Num(mins)));
        if unchanged {
            return Ok(None);
        }
        let mut o = JsObject::new();
        o.set("startTime", Jv::Str(from_minutes(start)));
        o.set("dur", duration_from(Some(&Jv::Num(mins))));
        Ok(Some(Jv::Obj(o)))
    }

    /// Every piece of the range with its display change (`expandEventDisplay`).
    pub fn display(ev: Option<&Jv>, range_start: Option<&Jv>, range_end: Option<&Jv>) -> R<Vec<Jv>> {
        let mut out = Vec::new();
        for seg in expand_segments(ev, range_start, range_end)? {
            let sj = seg.to_jv();
            let patch = display_patch(ev, Some(&sj))?;
            out.push(Jv::Arr(vec![sj, patch.unwrap_or(Jv::Null)]));
        }
        Ok(out)
    }
}
