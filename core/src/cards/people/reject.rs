//! „Mit Nachricht ablehnen" — the own decline templates (card 4, 448t;
//! 4458b), moved into the core from `src/app/lib/reject-templates.ts`.
//!
//! The person's own texts stay on this device (`aregoland_reject_templates`,
//! reach „unserved"); the decline itself goes as an ordinary chat message.
//! The rules kept here:
//!
//! * **Read raw from every shape:** a store that is no JSON or no list reads
//!   as none; an entry counts when it is truthy and its `text` is a string —
//!   kept with every member it had, in its order, the text cut to 200 units.
//! * **Bounded (2943 D14):** 200 units a text — at every writer, not only in
//!   the input field — and the newest 50 entries, so the store cannot be
//!   filled through this key.
//! * **Adding:** the text trimmed and cut; an empty one is no template. Its
//!   id is `tpl-<now>`.
//! * **Removing:** every entry of that id goes; the default template
//!   (`default`) is never removed. The rest is written back as read (so a
//!   removal also writes the 50 kept and the cut texts).
//!
//! What stays on the web: the default template's text (i18n, `call.rejectMsgDefault`)
//! and its place in front.

use serde_json::{json, Value};

use super::js;
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text;
use crate::viewmodel::{Context, CoreError};

/// 2943 D14: one template's length (UTF-16 units, `String.slice`).
pub const MAX_LEN: usize = 200;
/// How many own templates are kept.
pub const MAX_COUNT: usize = 50;

#[derive(Debug, Clone)]
pub enum RejectAction {
    /// `addRejectTemplate(text)` — `text` JSON text, `now` the clock.
    Add { text: String, now: f64 },
    /// `removeRejectTemplate(id)`.
    Remove { id: String },
}

#[derive(Debug, Clone)]
pub enum RejectQuery {
    /// `loadUserRejectTemplates()` — the list as JSON text.
    User {},
}

fn cut(s: &[u16]) -> Vec<u16> {
    s[..s.len().min(MAX_LEN)].to_vec()
}

/// The last `MAX_COUNT` entries (`slice(-50)`).
fn newest(mut list: Vec<Jv>) -> Vec<Jv> {
    if list.len() > MAX_COUNT {
        list.drain(..list.len() - MAX_COUNT);
    }
    list
}

/// What the store holds, read as `loadUserRejectTemplates` reads it.
pub fn user(cx: &Context) -> Vec<Jv> {
    let raw = js::read(cx, &keys::AREGOLAND_REJECT_TEMPLATES).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(all)) = js::parse_stored(&raw) else { return Vec::new() };
    let kept = all
        .into_iter()
        .filter_map(|t| {
            if !t.truthy() {
                return None;
            }
            let Some(Jv::Str(s)) = t.get("text") else { return None };
            let mut o = t.spread();
            o.set("text", Jv::Str(cut(s)));
            Some(Jv::Obj(o))
        })
        .collect();
    newest(kept)
}

fn store(cx: &Context, list: Vec<Jv>) {
    js::write(cx, &keys::AREGOLAND_REJECT_TEMPLATES, &Jv::Arr(list).text());
}

pub fn act(cx: &Context, a: RejectAction) -> Result<Value, CoreError> {
    match a {
        RejectAction::Add { text: t, now } => {
            let Jv::Str(s) = js::parse(&t)? else { return Err(CoreError::Format("reject: the text is no string".into())) };
            let trimmed = cut(text::trim(&s));
            if trimmed.is_empty() {
                return Ok(Value::Null);
            }
            let mut all = user(cx);
            let mut o = Jv::obj();
            o.set("id", Jv::s(&format!("tpl-{}", crate::js::js_num(now))));
            o.set("text", Jv::Str(trimmed));
            all.push(Jv::Obj(o));
            store(cx, newest(all));
        }
        RejectAction::Remove { id } => {
            if id == "default" {
                return Ok(Value::Null);
            }
            let me = Jv::Str(u16s(&id));
            let all = user(cx).into_iter().filter(|t| !t.get("id").is_some_and(|x| x.strict_eq(&me))).collect();
            store(cx, all);
        }
    }
    Ok(Value::Null)
}

pub fn query(cx: &Context, q: RejectQuery) -> Result<Value, CoreError> {
    match q {
        RejectQuery::User {} => Ok(json!(Jv::Arr(user(cx)).text())),
    }
}
