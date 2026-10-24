//! The own daily questions (card 12.7; from `lib/diary.ts`):
//! `aregoland_diary_settings` = `{questionsEnabled, questions: [{id, text}],
//! updatedAt}`.
//!
//! A voluntary offer: up to [`MAX_QUESTIONS`] questions of the person's own,
//! shown when writing; the default is OFF, nobody has to answer anything. The
//! cap keeps the diary light.
//!
//! A change that lies nowhere (not even on the store's shelf) is not
//! announced: the screen keeps showing what really lies there. A change the
//! store refused but the shelf caught IS there for every read — it is shown,
//! and the storage notice says it is not yet stored for good. The value
//! syncs between own devices; one from an own device is taken as it comes,
//! without sending it back (the sync engine guards the echo).

use serde_json::{json, Value};

use super::entries::js_trim;
use super::place;
use super::wire::{Members, Read};
use crate::jsv::jv::{u16s, Jv};
use crate::doors::keys;
use crate::js::iso;
use crate::viewmodel::{Context, CoreError};

/// Deliberately capped — the diary stays light (`MAX_DIARY_QUESTIONS`).
pub const MAX_QUESTIONS: usize = 5;

#[derive(Debug, Clone)]
pub enum QuestionsAction {
    /// `setDiaryQuestionsEnabled(on)`.
    Enabled { on: Value },
    /// `addDiaryQuestion(text)`; `id` is the web's `randomId("dq")`, drawn
    /// only when the text is not empty and fewer than five questions stand.
    Add { text: String, id: Option<String> },
    /// `updateDiaryQuestion(id, text)`.
    Update { id: Value, text: String },
    /// `removeDiaryQuestion(id)`.
    Remove { id: Value },
    /// `applyIncomingDiarySettings(value)` — the value as JSON text.
    Incoming { value: Option<String> },
}

#[derive(Debug, Clone)]
pub enum QuestionsQuery {
    /// `loadDiarySettings()` as JSON text.
    Load,
}

impl QuestionsAction {
    pub(super) fn read(op: &str, mut m: Members) -> Read<QuestionsAction> {
        let a = match op {
            "enabled" => QuestionsAction::Enabled { on: m.need("on")? },
            "add" => QuestionsAction::Add { text: m.string("text")?, id: m.maybe_string("id")? },
            "update" => QuestionsAction::Update { id: m.need("id")?, text: m.string("text")? },
            "remove" => QuestionsAction::Remove { id: m.need("id")? },
            "incoming" => QuestionsAction::Incoming { value: m.maybe_string("value")? },
            _ => return m.unknown(),
        };
        m.done()?;
        Ok(a)
    }
}

impl QuestionsQuery {
    pub(super) fn read(q: &str, m: Members) -> Read<QuestionsQuery> {
        let a = match q {
            "load" => QuestionsQuery::Load,
            _ => return m.unknown(),
        };
        m.done()?;
        Ok(a)
    }
}

/// A question as the settings keep it: an object with a string `id` and a
/// string `text` (any other members ride along).
fn is_question(q: &Jv) -> bool {
    matches!(q, Jv::Obj(o) if matches!(o.get("id"), Some(Jv::Str(_))) && matches!(o.get("text"), Some(Jv::Str(_))))
}

fn settings(enabled: bool, questions: Vec<Jv>, updated_at: Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("questionsEnabled", Jv::Bool(enabled));
    o.set("questions", Jv::Arr(questions));
    o.set("updatedAt", updated_at);
    Jv::Obj(o)
}

fn questions_of(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.iter().filter(|q| is_question(q)).take(MAX_QUESTIONS).cloned().collect(),
        _ => Vec::new(),
    }
}

/// `loadDiarySettings()`: what lies there (the shelf included), in the one
/// shape; the default (off, none) for nothing or anything broken.
pub fn load(cx: &Context) -> Jv {
    let default = || settings(false, Vec::new(), Jv::s(""));
    let raw = match super::stored_text(cx, &keys::AREGOLAND_DIARY_SETTINGS) {
        Ok(Some(t)) => Jv::parse(&t),
        Ok(None) => Some(Jv::Null),
        Err(_) => None,
    };
    match raw {
        Some(raw @ (Jv::Obj(_) | Jv::Arr(_))) => settings(
            matches!(raw.get("questionsEnabled"), Some(Jv::Bool(true))),
            questions_of(raw.get("questions")),
            match raw.get("updatedAt") {
                Some(u @ Jv::Str(_)) => u.clone(),
                _ => Jv::s(""),
            },
        ),
        _ => default(),
    }
}

/// `mutateSettings`: change, stamp, place. `false` = the change lies nowhere.
fn mutate(cx: &Context, change: impl FnOnce(&mut Vec<Jv>, &mut Jv)) -> bool {
    let Jv::Obj(mut s) = load(cx) else { unreachable!("load gives an object") };
    let mut questions = match s.remove("questions") {
        Some(Jv::Arr(q)) => q,
        _ => Vec::new(),
    };
    let mut enabled = s.remove("questionsEnabled").unwrap_or(Jv::Bool(false));
    change(&mut questions, &mut enabled);
    let mut out = Jv::obj();
    out.set("questionsEnabled", enabled);
    out.set("questions", Jv::Arr(questions));
    out.set("updatedAt", Jv::s(&iso(cx.clock.now())));
    place(cx, &keys::AREGOLAND_DIARY_SETTINGS, &Jv::Obj(out).text())
}

fn id_is(q: &Jv, id: &Jv) -> bool {
    q.get("id").is_some_and(|x| x.strict_eq(id))
}

pub(super) fn act(cx: &Context, a: QuestionsAction) -> Result<Value, CoreError> {
    Ok(match a {
        // Voluntary — the default is OFF, nobody must answer questions.
        QuestionsAction::Enabled { on } => json!(mutate(cx, |_, enabled| *enabled = Jv::from_value(&on))),
        QuestionsAction::Add { text, id } => {
            let clean = js_trim(&u16s(&text)).to_vec();
            if clean.is_empty() {
                return Ok(json!(false));
            }
            json!(mutate(cx, |questions, _| {
                if questions.len() >= MAX_QUESTIONS {
                    return;
                }
                let mut q = Jv::obj();
                q.set("id", Jv::s(id.as_deref().unwrap_or_default()));
                q.set("text", Jv::Str(clean));
                questions.push(Jv::Obj(q));
            }))
        }
        QuestionsAction::Update { id, text } => {
            let clean = js_trim(&u16s(&text)).to_vec();
            if clean.is_empty() {
                return Ok(json!(false));
            }
            let id = Jv::from_value(&id);
            json!(mutate(cx, |questions, _| {
                if let Some(Jv::Obj(q)) = questions.iter_mut().find(|q| id_is(q, &id)) {
                    q.set("text", Jv::Str(clean));
                }
            }))
        }
        QuestionsAction::Remove { id } => {
            let id = Jv::from_value(&id);
            json!(mutate(cx, |questions, _| questions.retain(|q| !id_is(q, &id))))
        }
        QuestionsAction::Incoming { value } => {
            let Some(v @ (Jv::Obj(_) | Jv::Arr(_))) = value.as_deref().and_then(Jv::parse) else { return Ok(json!(false)) };
            let out = settings(
                matches!(v.get("questionsEnabled"), Some(Jv::Bool(true))),
                questions_of(v.get("questions")),
                match v.get("updatedAt") {
                    Some(u @ Jv::Str(_)) => u.clone(),
                    _ => Jv::s(&iso(cx.clock.now())),
                },
            );
            // Lies nowhere ⇒ not announced; the engine counts the refused
            // write and keeps the value for the next round.
            json!(place(cx, &keys::AREGOLAND_DIARY_SETTINGS, &out.text()))
        }
    })
}

pub(super) fn query(cx: &Context, q: QuestionsQuery) -> Result<Value, CoreError> {
    match q {
        QuestionsQuery::Load => Ok(json!(load(cx).text())),
    }
}
