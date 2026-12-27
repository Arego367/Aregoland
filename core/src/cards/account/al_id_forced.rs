//! The forced AL-ID change as this device keeps it (card 2 2.1.19, 1094b/d,
//! 1099d, 1100m, 1153; 4458h), moved into the core from
//! `src/app/lib/al-id-forced-notice.ts`. The server repeats the notice at
//! every sign-in (account: proven `/whoami`) or heartbeat (house: `POST
//! /spaces`) until its 90 days run out; that it was shown and read is the
//! DEVICE's mark.
//!
//! * **The account's** (`aregoland_al_id_forced`): a notice needs a word and
//!   a time; kind `reserved`, else `blocked`; language, meaning, note only as
//!   non-empty texts; the AL-ID the account carries now. The same notice
//!   (same word, same time) keeps its seen mark — and once seen, no event; any
//!   other notice is new and unseen. Pending = stored, readable (a word and a
//!   time), not seen; dismissed = kept with `seen` (it would come back).
//! * **Each house's** (`aregoland_space_al_id_forced`, by `space_id`): the
//!   same, but `assigned` (we set the address, 1100m) comes without a word;
//!   the first unseen one is pending (one after the other); a closed house's
//!   notice goes — a name that is no own member of the store is nothing to
//!   forget, a prototype name is one (`in`), and the store is written again.
//!
//! Both stores are read with a refused write waiting on the shelf (6916): past
//! it, a notice noted or read on a full store was lost or came back. What
//! stays on the web: the events the dialogs hang on.

use serde_json::{json, Value};

use crate::cards::people::js;
use crate::doors::{keys, LocalKey};
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum Query {
    Pending,
    SpacePending,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// `noteForcedAlIdNotice(raw, alId)` — JSON text each.
    Note { raw: String, al_id: String },
    Dismiss,
    /// `noteForcedSpaceAlIdNotice(spaceId, spaceName, raw, alId)`.
    SpaceNote { space: String, name: String, raw: String, al_id: String },
    SpaceDismiss { space: String },
    SpaceForget { space: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, m) = Members::tagged(v, "q", "forced AL-ID question")?;
        let out = match q.as_str() {
            "pending" => Query::Pending,
            "spacePending" => Query::SpacePending,
            other => return Err(format!("forced AL-ID question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "forced AL-ID action")?;
        let out = match op.as_str() {
            "note" => Action::Note { raw: m.string("raw")?, al_id: m.string("alId")? },
            "dismiss" => Action::Dismiss,
            "spaceNote" => Action::SpaceNote { space: m.string("spaceId")?, name: m.string("spaceName")?, raw: m.string("raw")?, al_id: m.string("alId")? },
            "spaceDismiss" => Action::SpaceDismiss { space: m.string("spaceId")? },
            "spaceForget" => Action::SpaceForget { space: m.string("spaceId")? },
            other => return Err(format!("forced AL-ID action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn text(v: Option<&Jv>) -> Option<&Jv> {
    v.filter(|x| matches!(x, Jv::Str(s) if !s.is_empty()))
}

fn read(cx: &Context) -> Option<Jv> {
    let raw = js::read(cx, &keys::AREGOLAND_AL_ID_FORCED).filter(|r| !r.is_empty())?;
    let p = js::parse_stored(&raw)?;
    (p.truthy() && matches!(p.get("word"), Some(Jv::Str(_))) && matches!(p.get("at"), Some(Jv::Str(_)))).then_some(p)
}

fn read_spaces(cx: &Context) -> JsObject<Jv> {
    match js::read(cx, &keys::AREGOLAND_SPACE_AL_ID_FORCED).filter(|r| !r.is_empty()).as_deref().map(js::parse_stored) {
        Some(Some(Jv::Obj(o))) => o,
        _ => Jv::obj(),
    }
}

fn write(cx: &Context, key: &LocalKey, v: Jv) {
    js::write(cx, key, &v.text());
}

/// The notice as it is kept: the members in the order the web built them.
fn build(space: Option<(&str, Option<&Jv>)>, incoming: &Jv, assigned: bool, al_id: &Jv) -> JsObject<Jv> {
    let mut o: JsObject<Jv> = Jv::obj();
    if let Some((id, name)) = space {
        o.set("spaceId", Jv::s(id));
        if let Some(n) = name.filter(|n| n.truthy()) {
            o.set("spaceName", n.clone());
        }
        if let Some(w) = text(incoming.get("word")) {
            o.set("word", w.clone());
        }
    } else {
        o.set("word", incoming.get("word").cloned().unwrap_or(Jv::Null));
    }
    o.set("at", incoming.get("at").cloned().unwrap_or(Jv::Null));
    let kind = if assigned { "assigned" } else if incoming.get("kind").is_some_and(|k| k.is_str("reserved")) { "reserved" } else { "blocked" };
    o.set("kind", Jv::s(kind));
    for k in ["lang", "meaning", "note"] {
        if let Some(v) = text(incoming.get(k)) {
            o.set(k, v.clone());
        }
    }
    if al_id.truthy() {
        o.set("alId", al_id.clone());
    }
    o
}

/// `{...next, seen}` against the stored one: the same notice keeps its mark. `true` = send the event.
fn keep_seen(mut next: JsObject<Jv>, stored: Option<&Jv>) -> (Jv, bool) {
    let same = stored.is_some_and(|s| s.truthy() && js::same(s.get("word"), next.get("word")) && js::same(s.get("at"), next.get("at")));
    let seen = same && matches!(stored.and_then(|s| s.get("seen")), Some(Jv::Bool(true)));
    next.set("seen", Jv::Bool(seen));
    (Jv::Obj(next), !seen)
}

fn with_seen(stored: &Jv) -> Jv {
    let mut o = stored.spread();
    o.set("seen", Jv::Bool(true));
    Jv::Obj(o)
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Pending => json!(read(cx).filter(|s| !matches!(s.get("seen"), Some(Jv::Bool(true)))).unwrap_or(Jv::Null).text()),
        Query::SpacePending => {
            let all = read_spaces(cx);
            let first = all.iter().map(|(_, n)| n).find(|n| n.truthy() && !matches!(n.get("seen"), Some(Jv::Bool(true))) && matches!(n.get("at"), Some(Jv::Str(_))));
            json!(first.cloned().unwrap_or(Jv::Null).text())
        }
    })
}

/// `(answer, changed)`: every action may write the store.
pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok((act_inner(cx, a)?, true))
}

fn act_inner(cx: &Context, a: Action) -> Result<Value, CoreError> {
    Ok(match a {
        Action::Note { raw, al_id } => {
            let incoming = js::parse(&raw)?;
            if !incoming.truthy() || !matches!(incoming, Jv::Obj(_) | Jv::Arr(_)) || text(incoming.get("word")).is_none() || text(incoming.get("at")).is_none() {
                return Ok(json!({ "event": false }));
            }
            let next = build(None, &incoming, false, &js::parse(&al_id)?);
            let stored = read(cx);
            let (notice, event) = keep_seen(next, stored.as_ref());
            write(cx, &keys::AREGOLAND_AL_ID_FORCED, notice);
            json!({ "event": event })
        }
        Action::Dismiss => {
            if let Some(stored) = read(cx) {
                write(cx, &keys::AREGOLAND_AL_ID_FORCED, with_seen(&stored));
            }
            Value::Null
        }
        Action::SpaceNote { space, name, raw, al_id } => {
            let incoming = js::parse(&raw)?;
            if space.is_empty() || !incoming.truthy() || !matches!(incoming, Jv::Obj(_) | Jv::Arr(_)) || text(incoming.get("at")).is_none() {
                return Ok(json!({ "event": false }));
            }
            let assigned = incoming.get("kind").is_some_and(|k| k.is_str("assigned"));
            if !assigned && text(incoming.get("word")).is_none() {
                return Ok(json!({ "event": false }));
            }
            let name = js::parse(&name)?;
            let next = build(Some((&space, Some(&name))), &incoming, assigned, &js::parse(&al_id)?);
            let mut all = read_spaces(cx);
            let stored = all.get(&space).cloned();
            let (notice, event) = keep_seen(next, stored.as_ref());
            all.set(&space, notice);
            write(cx, &keys::AREGOLAND_SPACE_AL_ID_FORCED, Jv::Obj(all));
            json!({ "event": event })
        }
        Action::SpaceDismiss { space } => {
            let mut all = read_spaces(cx);
            if let Some(stored) = all.get(&space).filter(|s| s.truthy()).cloned() {
                all.set(&space, with_seen(&stored));
                write(cx, &keys::AREGOLAND_SPACE_AL_ID_FORCED, Jv::Obj(all));
            }
            Value::Null
        }
        Action::SpaceForget { space } => {
            if space.is_empty() {
                return Ok(Value::Null);
            }
            let all = read_spaces(cx);
            let mut whole = Jv::Obj(all);
            // `spaceId in alle`: a prototype name is in every object — nothing to delete, written again.
            if !js::has_in(&whole, &space)? {
                return Ok(Value::Null);
            }
            if let Jv::Obj(o) = &mut whole {
                o.remove(&space);
            }
            write(cx, &keys::AREGOLAND_SPACE_AL_ID_FORCED, whole);
            Value::Null
        }
    })
}
