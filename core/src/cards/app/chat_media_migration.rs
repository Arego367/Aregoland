//! The migration of inline chat media (4933i, part 3 of `chat-media.ts`),
//! moved into the core from `migrateInlineChatMedia` in
//! `src/app/lib/chat-media.ts` (1445, 1685, 2943). Asked as card App part
//! `chatmediamigration`:
//!
//! * **whether it runs** (`due`): only while the marker is not set — no
//!   marker or an empty one;
//! * **which histories** (`history`, `pick`): every `aregoland_msg_*` key;
//!   of a history only the messages whose `fileData` is truthy move, a
//!   history that is no list or carries none is left alone;
//! * **laying the moved ones back** (`lay`, 2943): onto the CURRENT history,
//!   read again after the moves, by id — a message that landed in between
//!   stays, a message without a text id stays inline (it cannot be matched
//!   again), a medium the store refused leaves its message as it is; a later
//!   message with the same id wins as in the web's `Map`;
//! * **house chats** (`house`, `channel`): all channels under one key, each
//!   channel carrying a truthy `fileData` moves message by message, the key
//!   is written once when any channel moved;
//! * **when the run is complete** (`end`, 1445): a refused store, a refused
//!   history write or a broken history keeps the marker down, so the next
//!   start goes on where this one stopped.
//!
//! The bytes never cross: the web parses each history and sends one shape
//! per message — whether its `fileData` is truthy (`f`) and its id when that
//! is a text (`id`). Reading and writing the keys, the parse, the store and
//! the clock stay on the web.

use serde_json::{json, Map, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// The prefix of a 1:1 or group history key.
pub const HISTORY_PREFIX: &str = "aregoland_msg_";

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("chatmediamigration: {why}"))
}

/// One message of a history as the web sends it.
#[derive(Debug, Clone, PartialEq)]
pub struct Shape {
    /// `!!m?.fileData`.
    pub f: bool,
    /// `m.id` when `typeof m.id === "string"`.
    pub id: Option<String>,
}

/// A moved message: the id of the message it came from, and whether its
/// bytes stayed (`moved.fileData` truthy — the store refused).
#[derive(Debug, Clone, PartialEq)]
pub struct Moved {
    pub id: Option<String>,
    pub kept: bool,
}

/// `!readLocal(MIGRATION_KEY)`.
pub fn due(marker: Option<&str>) -> bool {
    marker.is_none_or(str::is_empty)
}

/// `key.startsWith("aregoland_msg_")`.
pub fn history(key: &str) -> bool {
    key.starts_with(HISTORY_PREFIX)
}

/// The indexes of the messages to move; empty when the history is no list
/// (`None`) or carries no truthy `fileData` — then it is left alone.
pub fn pick(msgs: Option<&[Shape]>) -> Vec<usize> {
    msgs.map(|m| m.iter().enumerate().filter(|(_, s)| s.f).map(|(i, _)| i).collect()).unwrap_or_default()
}

/// What `lay` answers.
#[derive(Debug, Clone, PartialEq)]
pub struct Lay {
    /// A medium was refused by the store — the run is not complete.
    pub refused: bool,
    /// `None`: the current history is no list, nothing is written. Else the
    /// pairs `(index in the current history, index in the moved list)`.
    pub write: Option<Vec<(usize, usize)>>,
}

/// Lays the moved messages onto the current history by id.
pub fn lay(moved: &[Moved], fresh: Option<&[Shape]>) -> Lay {
    let refused = moved.iter().any(|m| m.kept);
    // `movedById`: stored ones with a text id, a later one over an earlier.
    let mut by_id: std::collections::BTreeMap<&str, usize> = std::collections::BTreeMap::new();
    for (j, m) in moved.iter().enumerate() {
        if m.kept {
            continue;
        }
        if let Some(id) = &m.id {
            by_id.insert(id.as_str(), j);
        }
    }
    let write = fresh.map(|fresh| {
        fresh
            .iter()
            .enumerate()
            .filter(|(_, s)| s.f)
            .filter_map(|(i, s)| s.id.as_deref().and_then(|id| by_id.get(id)).map(|j| (i, *j)))
            .collect()
    });
    Lay { refused, write }
}

/// The house channels that move, in the order given; the key is written
/// when any did.
pub fn house(channels: &[(String, Option<Vec<Shape>>)]) -> Vec<String> {
    channels.iter().filter(|(_, m)| !pick(m.as_deref()).is_empty()).map(|(c, _)| c.clone()).collect()
}

/// A channel moved message by message: refused when any kept its bytes.
pub fn channel(moved: &[bool]) -> bool {
    moved.iter().any(|k| *k)
}

/// What keeps the marker down.
pub const NOTES: [&str; 3] = ["refused", "unwritten", "broken"];

/// `complete`: the marker is set only when nothing was noted.
pub fn end(notes: &[String]) -> Result<bool, CoreError> {
    if let Some(n) = notes.iter().find(|n| !NOTES.contains(&n.as_str())) {
        return Err(bad(format!("no note `{n}`")));
    }
    Ok(notes.is_empty())
}

fn object<'a>(v: &'a Value, what: &str) -> Result<&'a Map<String, Value>, CoreError> {
    v.as_object().ok_or_else(|| bad(format!("`{what}` is no object")))
}

fn list<'a>(a: &'a Map<String, Value>, k: &str) -> Result<&'a Vec<Value>, CoreError> {
    a.get(k).and_then(Value::as_array).ok_or_else(|| bad(format!("`{k}` is no list")))
}

fn text(a: &Map<String, Value>, k: &str) -> Result<String, CoreError> {
    a.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(format!("`{k}` is no text")))
}

fn flag(a: &Map<String, Value>, k: &str) -> Result<bool, CoreError> {
    a.get(k).and_then(Value::as_bool).ok_or_else(|| bad(format!("`{k}` is no flag")))
}

fn id(a: &Map<String, Value>) -> Result<Option<String>, CoreError> {
    match a.get("id") {
        Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        _ => Err(bad("`id` is neither text nor null".into())),
    }
}

/// `null` (no list) or `[{f, id}]`.
fn shapes(v: Option<&Value>, what: &str) -> Result<Option<Vec<Shape>>, CoreError> {
    match v {
        None => Err(bad(format!("`{what}` is missing"))),
        Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => a
            .iter()
            .map(|s| {
                let o = object(s, "message")?;
                if o.keys().any(|k| k != "f" && k != "id") {
                    return Err(bad("a message carries more than `f` and `id`".into()));
                }
                Ok(Shape { f: flag(o, "f")?, id: id(o)? })
            })
            .collect::<Result<Vec<_>, _>>()
            .map(Some),
        Some(_) => Err(bad(format!("`{what}` is neither a list nor null"))),
    }
}

/// `{"chatmediamigration": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "chatmediamigration question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    Ok(match q.as_str() {
        "due" => match a.get("marker") {
            Some(Value::Null) => json!(due(None)),
            Some(Value::String(s)) => json!(due(Some(s))),
            _ => return Err(bad("`marker` is neither text nor null".into())),
        },
        "history" => json!(history(&text(&a, "key")?)),
        "pick" => json!(pick(shapes(a.get("msgs"), "msgs")?.as_deref())),
        "lay" => {
            let moved = list(&a, "moved")?
                .iter()
                .map(|m| {
                    let o = object(m, "moved")?;
                    Ok(Moved { id: id(o)?, kept: flag(o, "kept")? })
                })
                .collect::<Result<Vec<_>, CoreError>>()?;
            let l = lay(&moved, shapes(a.get("fresh"), "fresh")?.as_deref());
            json!({ "refused": l.refused, "write": l.write.map(|w| w.into_iter().map(|(i, j)| json!([i, j])).collect::<Vec<_>>()) })
        }
        "house" => {
            let mut channels = Vec::new();
            for c in list(&a, "channels")? {
                let pair = c.as_array().filter(|p| p.len() == 2).ok_or_else(|| bad("a channel is no pair".into()))?;
                let name = pair[0].as_str().ok_or_else(|| bad("a channel name is no text".into()))?;
                channels.push((name.to_string(), shapes(Some(&pair[1]), "channel")?));
            }
            let moving = house(&channels);
            json!({ "move": moving, "write": !moving.is_empty() })
        }
        "channel" => {
            let kept = list(&a, "kept")?.iter().map(|k| k.as_bool().ok_or_else(|| bad("a kept flag is no flag".into()))).collect::<Result<Vec<_>, _>>()?;
            json!(channel(&kept))
        }
        "end" => {
            let notes = list(&a, "notes")?.iter().map(|n| n.as_str().map(str::to_string).ok_or_else(|| bad("a note is no text".into()))).collect::<Result<Vec<_>, _>>()?;
            json!(end(&notes)?)
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
