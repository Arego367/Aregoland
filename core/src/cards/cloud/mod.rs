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
//! * `queue` — the Nest upload queue (`nest/nest-upload-queue.ts`): actions
//!   `{"queue": {"op": "enqueue" | "remove" | "dropTarget" | "peerTried" |
//!   "uploadId" | "outcome", …}}` answer `{"events": [names]}`; questions
//!   `{"queue": {"q": "items" | "waiting" | "full", …}}`.
//! * `capture` — the photo backup's switch, folder and waiting list
//!   (`photo-backup-manager.ts`) and the Nest auto-capture's switches and
//!   waiting list (`nest/nest-capture-settings.ts`, `nest-capture-manager.ts`):
//!   actions `{"capture": {"op": "backup" | "folder" | "park" | "noteFailed" |
//!   "clear" | "take" | "nestSwitch", …}}`, questions `{"capture": {"q":
//!   "backup" | "folder" | "nestSwitch" | "needsObserver", …}}`.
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

pub mod access;
pub mod backup_keys;
pub mod backup_sources;
pub mod backup_transfer;
pub mod backup_chunks;
pub mod restore_answer;
pub mod offload;
pub mod media_pressure;
pub mod holders;
pub mod transfer;
pub mod desktop_relay;
pub mod cross_owner;
pub mod cross_owner_outbox;
pub mod cross_owner_send;
pub mod cross_owner_receive;
pub mod house_index;
pub mod house_index_sync;
pub mod house_keys;
pub mod house_secrets;
pub mod house_relay;
pub mod house_relay_flow;
pub mod house_rights;
pub mod house_api;
pub mod house_api_flow;
pub mod house_crypto;
pub mod stream;
pub mod house_proofs;
pub mod backup_rules;
pub mod capture;
pub mod folder_mode;
pub mod index;
pub mod index_rules;
// Asked by the native apps only (7282b); the web puts its page together itself.
#[cfg(not(target_arch = "wasm32"))]
pub mod list_view;
// Asked by the native apps only (7282c), like the page above.
#[cfg(not(target_arch = "wasm32"))]
pub mod file_fetch;
pub mod nest_auth;
pub mod nest_carry;
pub mod nest_mail;
pub mod nest_line;
pub mod nest_mail_take;
pub mod nest_card;
pub mod nest_seal;
pub mod nest_transport;
pub mod nest_upload;
pub mod nest_auth_flow;
/// 6775: the own Nest found in the home network (asked through `nestAuthFlow`).
pub mod nest_home;
pub mod nest_recovery;
/// 5737b: the Nest invitation's rules (part `nestInvite`).
pub mod nest_invite;
pub mod nest_handover;
pub mod nest_pieces;
pub mod folder_sync;
pub mod nest_placements;
pub mod pkce;
pub mod provider_url;
pub mod relay_mailbox;
mod providers;
pub mod queue;
pub mod secrets;
pub mod storage;
pub mod wallet;

#[derive(Debug, Default)]
pub struct Cloud {
    /// What the page remembers about its Nests (`nest_auth.rs`).
    nest: nest_auth::Session,
}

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
pub enum QueueOp {
    /// `enqueueNestUpload` (the item as its JSON text).
    Enqueue { item: String, urls: Vec<String> },
    Remove { hash: String },
    DropTarget { hash: String, url: String },
    PeerTried { hash: String, url: String, sent: bool },
    UploadId { hash: String, url: String, id: Option<Jv> },
    /// `kind` ok | full | rejected | interrupted; `info` (full) as JSON text.
    Outcome { hash: String, url: String, kind: String, info: Option<String>, upload_id: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum CaptureOp {
    Backup { device_id: String, on: bool },
    Folder { device_id: String, id: String },
    /// `items` as their JSON text.
    Park { list: String, device_id: String, items: String },
    NoteFailed { device_id: String, item: String },
    Clear { list: String, device_id: String },
    Take { list: String, device_id: String },
    NestSwitch { device_id: String, area: String, on: bool },
}

#[derive(Debug, Clone)]
pub enum CloudAction {
    Index(IndexOp),
    FolderMode(FolderModeOp),
    Queue(QueueOp),
    Capture(CaptureOp),
    /// `url` | `secrets` | `access` | `wallet` | `pkce` (`providers.rs` reads the body).
    Providers(&'static str, Value),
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
pub enum QueueQ {
    Items,
    Waiting { url: String },
    Full,
}

#[derive(Debug, Clone)]
pub enum CaptureQ {
    Backup { device_id: String },
    Folder { device_id: String },
    NestSwitch { device_id: String, area: String },
    NeedsObserver { device_id: String },
}

#[derive(Debug, Clone)]
pub enum CloudQuery {
    Index(IndexQ),
    FolderMode(FolderModeQ),
    Queue(QueueQ),
    Capture(CaptureQ),
    Providers(&'static str, Value),
}

// ── reading the JSON by hand ────────────────────────────────────────────────

/// One object's members, each read once; [`Obj::done`] refuses the rest.
pub(super) struct Obj {
    what: &'static str,
    m: Map<String, Value>,
}

impl Obj {
    /// `{"<tag>": "<name>", …}` → (name, the other members).
    pub(super) fn tagged(v: Value, tag: &str, what: &'static str) -> Result<(String, Obj), String> {
        let Value::Object(mut m) = v else { return Err(format!("{what}: expected an object")) };
        match m.remove(tag) {
            Some(Value::String(t)) => Ok((t, Obj { what, m })),
            Some(_) => Err(format!("{what}: `{tag}` is no string")),
            None => Err(format!("{what}: missing field `{tag}`")),
        }
    }

    pub(super) fn string(&mut self, k: &str) -> Result<String, String> {
        match self.m.remove(k) {
            Some(Value::String(s)) => Ok(s),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    /// A JavaScript value that may be `undefined` (absent).
    pub(super) fn value(&mut self, k: &str) -> Option<Jv> {
        self.m.remove(k).map(|v| Jv::from_value(&v))
    }

    pub(super) fn list(&mut self, k: &str) -> Result<Vec<Jv>, String> {
        match self.m.remove(k) {
            Some(Value::Array(a)) => Ok(a.iter().map(Jv::from_value).collect()),
            Some(_) => Err(format!("{}: `{k}` is no list", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    pub(super) fn keys(&mut self, k: &str) -> Result<Option<Vec<String>>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Array(a)) => a.into_iter().map(|v| match v {
                Value::String(s) => Ok(s),
                _ => Err(format!("{}: `{k}` holds a non-string", self.what)),
            }).collect::<Result<Vec<_>, _>>().map(Some),
            Some(_) => Err(format!("{}: `{k}` is no list", self.what)),
        }
    }

    pub(super) fn bool(&mut self, k: &str) -> Result<bool, String> {
        match self.m.remove(k) {
            Some(Value::Bool(b)) => Ok(b),
            Some(_) => Err(format!("{}: `{k}` is no boolean", self.what)),
            None => Err(format!("{}: missing field `{k}`", self.what)),
        }
    }

    pub(super) fn opt_string(&mut self, k: &str) -> Result<Option<String>, String> {
        match self.m.remove(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            Some(_) => Err(format!("{}: `{k}` is no string", self.what)),
        }
    }

    pub(super) fn strings(&mut self, k: &str) -> Result<Vec<String>, String> {
        self.keys(k)?.ok_or_else(|| format!("{}: missing field `{k}`", self.what))
    }

    pub(super) fn done(self) -> Result<(), String> {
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

fn queue_op(v: Value) -> Result<QueueOp, String> {
    let (op, mut m) = Obj::tagged(v, "op", "cloud queue action")?;
    let op = match op.as_str() {
        "enqueue" => QueueOp::Enqueue { item: m.string("item")?, urls: m.strings("urls")? },
        "remove" => QueueOp::Remove { hash: m.string("hash")? },
        "dropTarget" => QueueOp::DropTarget { hash: m.string("hash")?, url: m.string("url")? },
        "peerTried" => QueueOp::PeerTried { hash: m.string("hash")?, url: m.string("url")?, sent: m.bool("sent")? },
        "uploadId" => QueueOp::UploadId { hash: m.string("hash")?, url: m.string("url")?, id: m.value("id") },
        "outcome" => QueueOp::Outcome {
            hash: m.string("hash")?,
            url: m.string("url")?,
            kind: m.string("kind")?,
            info: m.opt_string("info")?,
            upload_id: m.value("uploadId"),
        },
        other => return Err(format!("cloud queue action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(op)
}

fn capture_op(v: Value) -> Result<CaptureOp, String> {
    let (op, mut m) = Obj::tagged(v, "op", "cloud capture action")?;
    let op = match op.as_str() {
        "backup" => CaptureOp::Backup { device_id: m.string("deviceId")?, on: m.bool("on")? },
        "folder" => CaptureOp::Folder { device_id: m.string("deviceId")?, id: m.string("id")? },
        "park" => CaptureOp::Park { list: m.string("list")?, device_id: m.string("deviceId")?, items: m.string("items")? },
        "noteFailed" => CaptureOp::NoteFailed { device_id: m.string("deviceId")?, item: m.string("item")? },
        "clear" => CaptureOp::Clear { list: m.string("list")?, device_id: m.string("deviceId")? },
        "take" => CaptureOp::Take { list: m.string("list")?, device_id: m.string("deviceId")? },
        "nestSwitch" => CaptureOp::NestSwitch { device_id: m.string("deviceId")?, area: m.string("area")?, on: m.bool("on")? },
        other => return Err(format!("cloud capture action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(op)
}

fn queue_q(v: Value) -> Result<QueueQ, String> {
    let (q, mut m) = Obj::tagged(v, "q", "cloud queue question")?;
    let q = match q.as_str() {
        "items" => QueueQ::Items,
        "waiting" => QueueQ::Waiting { url: m.string("url")? },
        "full" => QueueQ::Full,
        other => return Err(format!("cloud queue question: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(q)
}

fn capture_q(v: Value) -> Result<CaptureQ, String> {
    let (q, mut m) = Obj::tagged(v, "q", "cloud capture question")?;
    let q = match q.as_str() {
        "backup" => CaptureQ::Backup { device_id: m.string("deviceId")? },
        "folder" => CaptureQ::Folder { device_id: m.string("deviceId")? },
        "nestSwitch" => CaptureQ::NestSwitch { device_id: m.string("deviceId")?, area: m.string("area")? },
        "needsObserver" => CaptureQ::NeedsObserver { device_id: m.string("deviceId")? },
        other => return Err(format!("cloud capture question: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(q)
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
            "queue" => queue_op(v).map(CloudAction::Queue),
            "capture" => capture_op(v).map(CloudAction::Capture),
            p @ ("url" | "secrets" | "access" | "wallet" | "pkce" | "storage" | "nestAuth" | "nestPieces" | "nestPlacements" | "folderSync" | "indexRules" | "backupRules" | "backupKeys" | "backupSources" | "backupTransfer" | "backupChunks" | "restoreAnswer" | "offload" | "holders" | "transfer" | "desktopRelay" | "crossOwner" | "crossOwnerOutbox" | "houseProofs" | "houseIndex" | "houseKeys" | "houseSecrets" | "houseRelay" | "houseApi" | "houseCrypto" | "streamRules" | "nestCarry" | "nestMail" | "nestLine" | "nestMailTake" | "nestCard" | "nestSeal" | "nestTransport" | "nestUpload" | "nestAuthFlow" | "nestRecovery" | "nestHandover" | "nestInvite" | "relayMailbox") => Ok(CloudAction::Providers(providers::part(p), v)),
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
            "queue" => queue_q(v).map(CloudQuery::Queue),
            "capture" => capture_q(v).map(CloudQuery::Capture),
            p @ ("url" | "secrets" | "access" | "wallet" | "pkce" | "storage" | "nestAuth" | "nestPieces" | "nestPlacements" | "folderSync" | "indexRules" | "backupRules" | "backupKeys" | "backupSources" | "backupTransfer" | "backupChunks" | "restoreAnswer" | "offload" | "holders" | "transfer" | "desktopRelay" | "crossOwner" | "crossOwnerOutbox" | "houseProofs" | "houseIndex" | "houseKeys" | "houseSecrets" | "houseRelay" | "houseApi" | "houseCrypto" | "streamRules" | "nestCarry" | "nestMail" | "nestLine" | "nestMailTake" | "nestCard" | "nestSeal" | "nestTransport" | "nestUpload" | "nestAuthFlow" | "nestRecovery" | "nestHandover" | "nestInvite" | "relayMailbox") => Ok(CloudQuery::Providers(providers::part(p), v)),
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
            CloudQuery::Queue(q) => {
                let queue = queue::Queue::new(cx);
                match q {
                    QueueQ::Items => Value::String(Jv::Arr(queue.load()).text()),
                    QueueQ::Waiting { url } => Value::from(queue.waiting(&url)),
                    QueueQ::Full => Value::String(queue.full_reports()?.text()),
                }
            }
            CloudQuery::Capture(q) => match q {
                CaptureQ::Backup { device_id } => Value::Bool(capture::backup_on(cx, &device_id)),
                CaptureQ::Folder { device_id } => capture::backup_folder(cx, &device_id).map(Value::String).unwrap_or(Value::Null),
                CaptureQ::NestSwitch { device_id, area } => capture::nest_switch(cx, &device_id, &area).map(Value::Bool).unwrap_or(Value::Null),
                CaptureQ::NeedsObserver { device_id } => Value::Bool(capture::needs_observer(cx, &device_id)),
            },
            CloudQuery::Providers("nestAuth", v) => providers::nest_auth_q(cx, &self.nest, v)?,
            CloudQuery::Providers(part, v) => providers::query(cx, part, v)?,
        })
    }

    fn act(&mut self, cx: &Context, action: CloudAction) -> Result<Value, CoreError> {
        match action {
            CloudAction::Index(op) => {
                let mut pots = index::Pots::new(cx);
                let done = match op {
                    IndexOp::Save { kind, record } => {
                        let ret = pots.save(&kind, &record_of(&record)?)?;
                        json!({ "ret": ret, "events": pots.events, "refused": pots.refused })
                    }
                    IndexOp::SaveStamped { kind, record, keys } => {
                        let (ret, stamped_at) = pots.save_stamped(&kind, &record_of(&record)?, keys.as_deref())?;
                        json!({ "ret": ret, "stampedAt": stamped_at, "events": pots.events })
                    }
                    IndexOp::Remove { kind, id } => {
                        let ret = pots.remove(&kind, id.as_ref())?;
                        json!({ "ret": ret, "events": pots.events, "refused": pots.refused })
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
            CloudAction::Queue(op) => {
                let mut q = queue::Queue::new(cx);
                match op {
                    QueueOp::Enqueue { item, urls } => q.enqueue(&record_of(&item)?, &urls)?,
                    QueueOp::Remove { hash } => q.remove(&hash)?,
                    QueueOp::DropTarget { hash, url } => q.drop_target(&hash, &url)?,
                    QueueOp::PeerTried { hash, url, sent } => q.peer_tried(&hash, &url, sent)?,
                    QueueOp::UploadId { hash, url, id } => q.upload_id(&hash, &url, id)?,
                    QueueOp::Outcome { hash, url, kind, info, upload_id } => {
                        let outcome = match kind.as_str() {
                            "ok" => queue::Outcome::Ok,
                            "full" => queue::Outcome::Full(record_of(info.as_deref().unwrap_or("{}"))?),
                            "rejected" => queue::Outcome::Rejected,
                            "interrupted" => queue::Outcome::Other(upload_id),
                            other => return Err(CoreError::Format(format!("cloud queue: unknown outcome `{other}`"))),
                        };
                        q.outcome(&hash, &url, outcome)?
                    }
                }
                if !q.events.is_empty() {
                    cx.changes.changed(Card::Cloud);
                }
                Ok(json!({ "events": q.events }))
            }
            CloudAction::Capture(op) => {
                let list = |s: &str| capture::List::parse(s).ok_or_else(|| CoreError::Format(format!("cloud capture: unknown list `{s}`")));
                let done = match op {
                    CaptureOp::Backup { device_id, on } => {
                        capture::set_backup(cx, &device_id, on);
                        Value::Null
                    }
                    CaptureOp::Folder { device_id, id } => {
                        capture::set_backup_folder(cx, &device_id, &id);
                        Value::Null
                    }
                    CaptureOp::Park { list: l, device_id, items } => {
                        capture::park(cx, list(&l)?, &device_id, capture::items_of(&items)?);
                        Value::Null
                    }
                    CaptureOp::NoteFailed { device_id, item } => Value::Bool(capture::note_failed(cx, &device_id, record_of(&item)?)),
                    CaptureOp::Clear { list: l, device_id } => {
                        capture::clear(cx, list(&l)?, &device_id);
                        Value::Null
                    }
                    CaptureOp::Take { list: l, device_id } => {
                        let (items, off) = capture::take(cx, list(&l)?, &device_id);
                        json!({ "items": Jv::Arr(items).text(), "off": off })
                    }
                    CaptureOp::NestSwitch { device_id, area, on } => {
                        capture::set_nest_switch(cx, &device_id, &area, on);
                        json!({ "events": [capture::NEST_SWITCH_CHANGED] })
                    }
                };
                cx.changes.changed(Card::Cloud);
                Ok(done)
            }
            CloudAction::Providers("nestAuth", v) => providers::nest_auth_act(cx, &mut self.nest, v),
            CloudAction::Providers(part, v) => {
                let done = providers::act(cx, part, v)?;
                cx.changes.changed(Card::Cloud);
                Ok(done)
            }
        }
    }
}
