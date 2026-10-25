//! Card 10, the cloud (`Doku/10 Cloud Module.md`), in the core (N2, 3642) —
//! in the cards module (card 0.134.5): the web loads it after the first
//! paint and the cloud's screen waits for it.
//!
//! Parts moved so far:
//! * `index` — the user cloud's metadata index (`cloud-index-sync.ts`): the
//!   seven pots, last-write-wins with the deletion notes, the user writers'
//!   stamp. Actions `{"index": {"op": "save" | "saveStamped" | "remove", …}}`
//!   answer `{"ret": …, "events": [names]}` (the web fires the window events
//!   in that order; `saveStamped` adds `"stampedAt"`); questions
//!   `{"index": {"q": "records" | "record" | "stamp", …}}`.
//! * `folderMode` — a folder's view mode (`cloud-folder-mode.ts`, 10.6) and
//!   the bookmark mode of the open top folder (10.1): action
//!   `{"folderMode": {"op": "save", …}}`, questions `{"folderMode": {"q":
//!   "load" | "detect" | "resolve" | "topBookmark", …}}`.
//!
//! Still on the web (their own covers): the index's writers in `cloud-api.ts`,
//! providers, file crypto, backup, nest, streaming, photo backup, house cloud
//! (rest list in the step's report). The sealed formats of the cloud are in
//! `crate::formats::cloud`.
//!
//! Records cross as their JSON TEXT (member order and lone surrogates kept);
//! a value that may be `undefined` on the web is an absent member. The
//! readers are written by hand: serde's derived tagged-enum readers cost
//! ~100 KB of WebAssembly per part (3642bi).

use serde::de::{Deserialize, Deserializer, Error as _};
use serde_json::{json, Map, Value};

use crate::jsv::jv::Jv;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod folder_mode;
pub mod index;

#[derive(Debug, Default)]
pub struct Cloud;

#[derive(Debug, Clone)]
pub enum IndexOp {
    /// `internalSaveRecord`.
    Save { kind: String, record: String },
    /// `saveAndBroadcastRecord` (the core's half: stamp + save).
    SaveStamped { kind: String, record: String, keys: Option<Vec<String>> },
    /// `internalRemoveRecord` (also the core's half of `removeAndBroadcastRecord`).
    Remove { kind: String, id: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum FolderModeOp {
    Save { folder_id: Option<Jv>, mode: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum CloudAction {
    Index(IndexOp),
    FolderMode(FolderModeOp),
}

#[derive(Debug, Clone)]
pub enum IndexQ {
    Records { kind: String },
    Record { kind: String, id: Option<Jv> },
    Stamp,
}

#[derive(Debug, Clone)]
pub enum FolderModeQ {
    Load { folder_id: Option<Jv> },
    Detect { mimes: Vec<Jv> },
    Resolve { folder_id: Option<Jv>, mimes: Vec<Jv> },
    TopBookmark { tops: Vec<Jv>, top_id: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum CloudQuery {
    Index(IndexQ),
    FolderMode(FolderModeQ),
}

// ── reading the JSON by hand ────────────────────────────────────────────────

/// One object's members, each read once; [`Obj::done`] refuses the rest.
struct Obj {
    what: &'static str,
    m: Map<String, Value>,
}

impl Obj {
    /// `{"<tag>": "<name>", …}` → (name, the other members).
    fn tagged(v: Value, tag: &str, what: &'static str) -> Result<(String, Obj), String> {
        let Value::Object(mut m) = v else { return Err(format!("{what}: expected an object")) };
        match m.remove(tag) {
            Some(Value::String(t)) => Ok((t, Obj { what, m })),
            Some(_) => Err(format!("{what}: `{tag}` is no string")),
            None => Err(format!("{what}: missing field `{tag}`")),
        }
    }

    fn string(&mut self, k: &str) -> Result<String, String> {
        match self.m.remove(k) {
            Some(Value::String(s)) => Ok(s),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    /// A JavaScript value that may be `undefined` (absent).
    fn value(&mut self, k: &str) -> Option<Jv> {
        self.m.remove(k).map(|v| Jv::from_value(&v))
    }

    fn list(&mut self, k: &str) -> Result<Vec<Jv>, String> {
        match self.m.remove(k) {
            Some(Value::Array(a)) => Ok(a.iter().map(Jv::from_value).collect()),
            Some(_) => Err(format!("{}: `{k}` is no list", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    fn keys(&mut self, k: &str) -> Result<Option<Vec<String>>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Array(a)) => a.into_iter().map(|v| match v {
                Value::String(s) => Ok(s),
                _ => Err(format!("{}: `{k}` holds a non-string", self.what)),
            }).collect::<Result<Vec<_>, _>>().map(Some),
            Some(_) => Err(format!("{}: `{k}` is no list", self.what)),
        }
    }

    fn done(self) -> Result<(), String> {
        match self.m.keys().next() {
            None => Ok(()),
            Some(k) => Err(format!("{}: unknown field `{k}`", self.what)),
        }
    }
}

/// `{"<part>": {…}}` — exactly one member.
fn one_part(v: Value, what: &'static str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    if m.len() != 1 {
        return Err(format!("{what}: one part expected"));
    }
    Ok(m.into_iter().next().expect("one member"))
}

fn index_op(v: Value) -> Result<IndexOp, String> {
    let (op, mut m) = Obj::tagged(v, "op", "cloud index action")?;
    let op = match op.as_str() {
        "save" => IndexOp::Save { kind: m.string("kind")?, record: m.string("record")? },
        "saveStamped" => IndexOp::SaveStamped { kind: m.string("kind")?, record: m.string("record")?, keys: m.keys("keys")? },
        "remove" => IndexOp::Remove { kind: m.string("kind")?, id: m.value("id") },
        other => return Err(format!("cloud index action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(op)
}

fn folder_mode_op(v: Value) -> Result<FolderModeOp, String> {
    let (op, mut m) = Obj::tagged(v, "op", "cloud folderMode action")?;
    let op = match op.as_str() {
        "save" => FolderModeOp::Save { folder_id: m.value("folderId"), mode: m.value("mode") },
        other => return Err(format!("cloud folderMode action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(op)
}

fn index_q(v: Value) -> Result<IndexQ, String> {
    let (q, mut m) = Obj::tagged(v, "q", "cloud index question")?;
    let q = match q.as_str() {
        "records" => IndexQ::Records { kind: m.string("kind")? },
        "record" => IndexQ::Record { kind: m.string("kind")?, id: m.value("id") },
        "stamp" => IndexQ::Stamp,
        other => return Err(format!("cloud index question: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(q)
}

fn folder_mode_q(v: Value) -> Result<FolderModeQ, String> {
    let (q, mut m) = Obj::tagged(v, "q", "cloud folderMode question")?;
    let q = match q.as_str() {
        "load" => FolderModeQ::Load { folder_id: m.value("folderId") },
        "detect" => FolderModeQ::Detect { mimes: m.list("mimes")? },
        "resolve" => FolderModeQ::Resolve { folder_id: m.value("folderId"), mimes: m.list("mimes")? },
        "topBookmark" => FolderModeQ::TopBookmark { tops: m.list("tops")?, top_id: m.value("topId") },
        other => return Err(format!("cloud folderMode question: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(q)
}

impl<'de> Deserialize<'de> for CloudAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (part, v) = one_part(Value::deserialize(d)?, "cloud action").map_err(D::Error::custom)?;
        match part.as_str() {
            "index" => index_op(v).map(CloudAction::Index),
            "folderMode" => folder_mode_op(v).map(CloudAction::FolderMode),
            other => Err(format!("cloud action: unknown variant `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for CloudQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (part, v) = one_part(Value::deserialize(d)?, "cloud question").map_err(D::Error::custom)?;
        match part.as_str() {
            "index" => index_q(v).map(CloudQuery::Index),
            "folderMode" => folder_mode_q(v).map(CloudQuery::FolderMode),
            other => Err(format!("cloud question: unknown variant `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

// ── the view model ──────────────────────────────────────────────────────────

/// A record's JSON text as the web handed it over.
fn record_of(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("cloud: a record is no JSON".into()))
}

impl ViewModel for Cloud {
    const CARD: Card = Card::Cloud;
    /// Everything of the cloud comes through its questions and actions.
    type Read = Map<String, Value>;
    type Action = CloudAction;
    type Query = CloudQuery;
    type Done = Value;

    fn read(&self, _cx: &Context) -> Result<Map<String, Value>, CoreError> {
        Ok(Map::new())
    }

    fn query(&self, cx: &Context, q: CloudQuery) -> Result<Value, CoreError> {
        Ok(match q {
            CloudQuery::Index(q) => {
                let pots = index::Pots::new(cx);
                match q {
                    IndexQ::Records { kind } => Value::String(pots.records_text(&kind)?),
                    IndexQ::Record { kind, id } => pots.record(&kind, id.as_ref())?.map(|r| Value::String(r.text())).unwrap_or(Value::Null),
                    IndexQ::Stamp => Value::String(pots.now_iso()),
                }
            }
            CloudQuery::FolderMode(q) => match q {
                FolderModeQ::Load { folder_id } => folder_mode::load(cx, folder_id.as_ref()).map(Value::from).unwrap_or(Value::Null),
                FolderModeQ::Detect { mimes } => Value::from(folder_mode::detect(&mimes)?),
                FolderModeQ::Resolve { folder_id, mimes } => Value::from(folder_mode::resolve(cx, folder_id.as_ref(), &mimes)?),
                FolderModeQ::TopBookmark { tops, top_id } => Value::Bool(folder_mode::top_bookmark(&tops, top_id.as_ref())?),
            },
        })
    }

    fn act(&mut self, cx: &Context, action: CloudAction) -> Result<Value, CoreError> {
        match action {
            CloudAction::Index(op) => {
                let mut pots = index::Pots::new(cx);
                let done = match op {
                    IndexOp::Save { kind, record } => {
                        let ret = pots.save(&kind, &record_of(&record)?)?;
                        json!({ "ret": ret, "events": pots.events })
                    }
                    IndexOp::SaveStamped { kind, record, keys } => {
                        let (ret, stamped_at) = pots.save_stamped(&kind, &record_of(&record)?, keys.as_deref())?;
                        json!({ "ret": ret, "stampedAt": stamped_at, "events": pots.events })
                    }
                    IndexOp::Remove { kind, id } => {
                        let ret = pots.remove(&kind, id.as_ref())?;
                        json!({ "ret": ret, "events": pots.events })
                    }
                };
                if !pots.events.is_empty() {
                    cx.changes.changed(Card::Cloud);
                }
                Ok(done)
            }
            CloudAction::FolderMode(FolderModeOp::Save { folder_id, mode }) => {
                folder_mode::save(cx, folder_id.as_ref(), mode.as_ref());
                cx.changes.changed(Card::Cloud);
                Ok(Value::Null)
            }
        }
    }
}
