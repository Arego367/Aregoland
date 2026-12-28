//! What a contact's correction, deletion or cleared chat does to the history
//! here, and which receipt it gets (card 4 4.49; 4349, 7137, 7140), moved into
//! the core from `src/app/lib/chat-signals-receive.ts` (3998h).
//!
//! * **1:1** — only a message the OTHER side wrote changes: a contact knows
//!   the ids of my messages to it and must not name one of them. A correction
//!   of a message that was deleted here is filed (nothing left to correct); of
//!   one never seen it waits at the sender. A deletion of a message that is not
//!   here is filed, and noted for the own devices.
//! * **In a group** — only the AUTHOR's message changes: every member writes
//!   there, „not mine" is not „theirs". The author is the member at the other
//!   end of the line, from this device or another proven one of that account. A
//!   correction of a message older than the group here ([`GROUP_CLOCK_SLACK_MS`]
//!   for two clocks), or in a group I removed, will never find its message: it
//!   is acknowledged and ends. A deletion of a message that is not here is noted
//!   for a member only: nobody else fills this account with notes.
//! * **The restore ask** — answered to the device that asks: the line's own, or
//!   a proven device of the same account, over that device's own pair room.
//!
//! The answer is a plan: `do` (`correct`, `delete`, `noteTheirs`,
//! `noteAuthor`, or nothing), the receipt `filed` with the name of its reason
//! `why`, for a write that fails [`NOT_STORED`]. On the web stay the write
//! itself, the reasons' sentences and the canonical room (card App `names`).
//!
//! **Facts.** What only the web can say (the person index, the group's record)
//! is asked for while the rule runs: `{"need": [[name, …arguments]]}`, and the
//! question comes again with `f` (`{"<the entry as JSON>": answer}`).

use serde_json::{json, Map, Value};

use super::fold::peer_of;
use super::history::with_list;
use super::js;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// Two clocks need not agree on when this device got the group.
pub const GROUP_CLOCK_SLACK_MS: f64 = 10.0 * 60_000.0;

/// The reasons, by name; the web holds the sentence.
const NO_MESSAGE: &str = "noMessage";
const NOT_THEIRS: &str = "notTheirs";
const NOT_AUTHOR: &str = "notAuthor";
const NEVER_HERE: &str = "neverHere";
const NOT_STORED: &str = "notStored";

/// What the web answered so far.
#[derive(Debug, Clone, Default)]
pub struct Facts(Map<String, Value>);

/// Why a rule stopped: the web must answer this first, or it broke.
pub enum Halt {
    Need(Value),
    Err(CoreError),
}

impl From<CoreError> for Halt {
    fn from(e: CoreError) -> Halt {
        Halt::Err(e)
    }
}

pub type Run<T> = Result<T, Halt>;

impl Facts {
    pub fn of(m: &mut Members) -> Result<Facts, String> {
        match m.value("f") {
            None | Some(Value::Null) => Ok(Facts::default()),
            Some(Value::Object(f)) => Ok(Facts(f)),
            Some(_) => Err("`f` is no object".into()),
        }
    }

    fn get(&self, name: &str, args: &[&str]) -> Run<&Value> {
        let entry = Value::Array(std::iter::once(name).chain(args.iter().copied()).map(|s| Value::String(s.into())).collect());
        self.0.get(&entry.to_string()).ok_or(Halt::Need(entry))
    }

    fn yes(&self, name: &str, args: &[&str]) -> Run<bool> {
        Ok(self.get(name, args)?.as_bool() == Some(true))
    }

    /// 7140: did `author` write it — from this device or another proven one of
    /// the same account?
    pub fn written_by(&self, sender: Option<&str>, author: &str) -> Run<bool> {
        match sender.filter(|s| !s.is_empty()) {
            None => Ok(false),
            Some(s) if s == author => Ok(true),
            Some(s) => self.yes("proven", &[s, author]),
        }
    }
}

/// `{"v": answer}`, or `{"need": [entry]}`.
pub fn answer(r: Run<Value>) -> Result<Value, CoreError> {
    match r {
        Ok(v) => Ok(json!({ "v": v })),
        Err(Halt::Need(entry)) => Ok(json!({ "need": [entry] })),
        Err(Halt::Err(e)) => Err(e),
    }
}

/// A message of the history as far as a rule asks for it.
pub struct Hit {
    theirs: bool,
    mine: bool,
    pub sender_device: Option<String>,
    text: Option<Jv>,
    edited: bool,
}

impl Hit {
    /// Not a message of mine (a line of the app has no side).
    pub fn not_mine(&self) -> bool {
        !self.mine
    }
}

/// The first message of this id in the stored history.
pub fn find(cx: &Context, room: &str, id: &Jv) -> Option<Hit> {
    with_list(cx, room, |list| {
        list.iter().find(|m| js::same(m.get("id"), Some(id))).map(|m| Hit {
            theirs: js::is_text(m.get("sender"), "them"),
            mine: js::is_text(m.get("sender"), "me"),
            sender_device: js::as_str(m.get("senderDeviceId")).map(lossy),
            text: m.get("text").cloned(),
            edited: js::truthy(m.get("isEdited")),
        })
    })
}

#[derive(Debug, Clone)]
pub enum Query {
    /// A correction on the 1:1 (`room`: the conversation).
    Edit { room: String, id: String, text: String },
    /// A deletion on the 1:1.
    Delete { room: String, id: String },
    /// A correction in a group, over the line of `me` with a member.
    GroupEdit { line: String, me: Option<String>, group: String, id: String, text: String },
    GroupDelete { line: String, me: Option<String>, group: String, id: String },
    /// Who asks for the history back, and over which room the answer goes.
    /// `from`: the device the ask names, when it names one.
    RestoreAsker { line: String, me: Option<String>, from: Option<String> },
    /// `writtenBy(sender, author)`.
    Written { sender: Option<String>, author: String },
}

/// A question with the facts answered so far. Message ids and texts cross as
/// JSON text (they come from the wire and may hold a lone surrogate).
pub fn query_of(q: &str, m: &mut Members) -> Result<(Query, Facts), String> {
    let query = match q {
        "edit" => Query::Edit { room: m.string("room")?, id: m.string("id")?, text: m.string("text")? },
        "delete" => Query::Delete { room: m.string("room")?, id: m.string("id")? },
        "groupEdit" => Query::GroupEdit { line: m.string("line")?, me: m.opt_string("me")?, group: m.string("group")?, id: m.string("id")?, text: m.string("text")? },
        "groupDelete" => Query::GroupDelete { line: m.string("line")?, me: m.opt_string("me")?, group: m.string("group")?, id: m.string("id")? },
        "restoreAsker" => Query::RestoreAsker { line: m.string("line")?, me: m.opt_string("me")?, from: m.opt_string("from")? },
        "written" => Query::Written { sender: m.opt_string("sender")?, author: m.string("author")? },
        other => return Err(format!("people query: unknown variant `signals.{other}`")),
    };
    Ok((query, Facts::of(m)?))
}

fn filed() -> Value {
    json!({ "filed": "yes" })
}

fn never(why: &str) -> Value {
    json!({ "filed": "never", "why": why })
}

fn not_yet(why: &str) -> Value {
    json!({ "filed": "not-yet", "why": why })
}

/// The web writes the history; `why` is the reason when that fails.
fn write(act: &str) -> Value {
    json!({ "do": act, "filed": "yes", "why": NOT_STORED })
}

/// The same text again (a resend whose receipt was lost) stands as it is.
fn stands(hit: &Hit, text: &Jv) -> bool {
    hit.edited && js::same(hit.text.as_ref(), Some(text))
}

/// The id is the moment it was sent; was that before this device had the group?
fn older_than_group(id: &Jv, since: Option<f64>) -> bool {
    let id = js::as_str(Some(id)).map(lossy).unwrap_or_default();
    id.len() == 13
        && id.bytes().all(|b| b.is_ascii_digit())
        && id.parse::<f64>().ok().zip(since).is_some_and(|(sent, since)| sent < since - GROUP_CLOCK_SLACK_MS)
}

fn run(cx: &Context, q: Query, f: &Facts) -> Run<Value> {
    Ok(match q {
        Query::Edit { room, id, text } => {
            let (id, text) = (js::parse(&id)?, js::parse(&text)?);
            match find(cx, &room, &id) {
                None if f.yes("deleted", &[])? => filed(),
                None => not_yet(NO_MESSAGE),
                Some(hit) if !hit.theirs => never(NOT_THEIRS),
                Some(hit) if stands(&hit, &text) => filed(),
                Some(_) => write("correct"),
            }
        }
        Query::Delete { room, id } => match find(cx, &room, &js::parse(&id)?) {
            // Another own device or the Nest may hold it: they hear of it.
            None => json!({ "do": "noteTheirs", "filed": "yes" }),
            Some(hit) if !hit.theirs => never(NOT_THEIRS),
            Some(_) => write("delete"),
        },
        Query::GroupEdit { line, me, group, id, text } => {
            let Some(author) = peer_of(&line, me.as_deref()).filter(|a| !a.is_empty()) else { return Ok(never(NOT_AUTHOR)) };
            let (id, text) = (js::parse(&id)?, js::parse(&text)?);
            match find(cx, &group, &id) {
                None if f.yes("deleted", &[&author])? => filed(),
                None if f.yes("groupRemoved", &[])? || older_than_group(&id, f.get("groupSince", &[])?.as_f64()) => never(NEVER_HERE),
                None => not_yet(NO_MESSAGE),
                Some(hit) if !hit.theirs || !f.written_by(hit.sender_device.as_deref(), &author)? => never(NOT_AUTHOR),
                Some(hit) if stands(&hit, &text) => filed(),
                Some(_) => write("correct"),
            }
        }
        Query::GroupDelete { line, me, group, id } => {
            let Some(author) = peer_of(&line, me.as_deref()).filter(|a| !a.is_empty()) else { return Ok(never(NOT_AUTHOR)) };
            match find(cx, &group, &js::parse(&id)?) {
                None => {
                    let members = f.get("members", &[])?.as_array().cloned().unwrap_or_default();
                    for m in &members {
                        if f.written_by(m.as_str(), &author)? {
                            return Ok(json!({ "do": "noteAuthor", "author": author, "filed": "yes" }));
                        }
                    }
                    filed()
                }
                Some(hit) if !hit.theirs || !f.written_by(hit.sender_device.as_deref(), &author)? => never(NOT_AUTHOR),
                Some(_) => write("delete"),
            }
        }
        Query::RestoreAsker { line, me, from } => {
            let (Some(peer), Some(me)) = (peer_of(&line, me.as_deref()).filter(|p| !p.is_empty()), me) else { return Ok(Value::Null) };
            let asker = from.filter(|a| !a.is_empty()).unwrap_or_else(|| peer.clone());
            if asker == peer {
                json!({ "asker": asker, "roomId": line })
            } else if f.yes("proven", &[&asker, &peer])? {
                json!({ "asker": asker, "roomId": super::link::room(&me, &asker) })
            } else {
                Value::Null
            }
        }
        Query::Written { sender, author } => json!(f.written_by(sender.as_deref(), &author)?),
    })
}

pub fn query(cx: &Context, q: Query, f: &Facts) -> Result<Value, CoreError> {
    answer(run(cx, q, f))
}
