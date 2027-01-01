//! The app's own lines to its houses' nodes, for the native apps (4478cz;
//! card 6 6.73 „The app's house line", 6.23 „Native"). The web's
//! `house-line.ts`, `house-sync-line.ts`, `house-line-left.ts`,
//! `node-sender-keys.ts` (the node list and its addresses) and
//! `node-grant-adopt.ts`; no rule is decided here, each is card 6's by its name.
//!
//! * [`HouseNodeLines`] holds the lines: one thread for all, each a
//!   [`HouseMachine`] with its own socket. The app reads what they say with
//!   [`HouseNodeLines::next_events`].
//! * [`AppCore::house_lines_follow`] says which house dials which address, reads
//!   the server's node list where one is missing, keeps the addresses the node
//!   key signed and takes the founder's grant from the list (5530y).
//! * The one way (4478gs, 5530ac): the house's sync, channel keys, the ask for
//!   its state and the 1:1 messages to its node go on its line and nowhere else
//!   ([`HouseNodeLines::carry`]); our server sees none of it. Without an open
//!   line the caller hears that nothing went, and repeats it itself.
//!
//! What it keeps: the lines, the list's cache and the last minute's times in memory;
//! the addresses and the way to a cleared house in their own stores.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{json, Map, Value};
use tokio::sync::mpsc;

use crate::doors::{families, LocalKey};
use crate::ffi::{AppCore, CoreFault, RequestSigner};
use crate::ffi_house::{bad, items, Host, Said};
use crate::ffi_house_version::meta_room;
use crate::ffi_house_line::{forget_other, host, last, note, part, text, truthy, HouseSide};
use crate::ffi_session::{identity_of, ServerSession};
use crate::jsv::jv::Jv;
use crate::transport::house::{HouseMachine, Note, State, MAX_FRAME};
use crate::transport::line::{Prover, SharedProver};
use crate::transport::net::{now_ms, LineJob, Net};
use crate::transport::{LineCommand, LineEvent, LineMachine, Millis};
use crate::viewmodel::Card;

/// `HOUSE_LINE_SEND_WAIT_MS`: a send waits this long for a line that is not open yet …
const SEND_WAIT: Duration = Duration::from_secs(6);
/// … and after a wait in vain the next ones say at once that there is none, this long (`HOUSE_LINE_NO_WAIT_MS`).
const NO_WAIT_MS: Millis = 30_000;
/// `HOUSE_LINE_PACE_BYTES`: more than this unsent, and the sender waits until it has left.
const PACE_BYTES: usize = 1024 * 1024;
const PACE_TICK: Duration = Duration::from_millis(50);
/// What the node drops without a word when it is larger: an envelope or an Olm body (`SYNC_MAX`, `TO_NODE_MAX`), a key (`KEY_MAX`).
const SYNC_MAX: usize = 1_048_576;
const KEY_MAX: usize = 8_192;
/// `PER_MIN`: the node takes 600 frames a minute.
const PER_MIN: usize = 580;
/// `HOUSE_LINE_ASK_EVERY_MS`: a house without a known address asks the node list again after this …
const ASK_EVERY_MS: f64 = 10.0 * 60_000.0;
/// … a house that names no node after this (`HOUSE_LINE_NODELESS_ASK_MS`) …
const NODELESS_ASK_MS: f64 = 30.0 * 60_000.0;
/// … a house that waits for its server after this, while the app is on the screen (`HOUSE_LINE_CLOSED_ASK_MS`) …
const CLOSED_ASK_MS: f64 = 2.0 * 60_000.0;
/// … and an unread list after this (`HOUSE_LINE_UNREAD_AGAIN_MS`).
const UNREAD_AGAIN_MS: f64 = 30_000.0;
/// `LEFT_LINE_DAYS`: longest a cleared house's line is kept.
const DAY_MS: f64 = 24.0 * 60.0 * 60_000.0;
const LEFT_LINE_DAYS: f64 = 30.0;
const LEFT_LINES: &str = "aregoland_left_house_lines";
const TICK: Duration = Duration::from_secs(1);
/// The most events kept for a reader that does not read; past that the oldest go.
const EVENTS_MAX: usize = 1_024;

/// Where a house's line goes.
#[derive(Clone, PartialEq)]
struct Want {
    node: String,
    url: String,
    /// The house is cleared here; only its death or a leave still waits (5530w).
    left: bool,
    /// Its members and grants as they stand: a refused line knocks anew when they changed.
    mark: u64,
}

struct Line {
    want: Want,
    /// Dropping it ends the line.
    jobs: mpsc::UnboundedSender<LineJob<Told>>,
    state: State,
    /// Which line of this house it is: a late word of an ended one counts no more.
    run: u64,
    /// Refused for good as it looks: nothing to wait for.
    shut_out: bool,
    max_frame: usize,
    /// Bytes handed over that have not left yet.
    unsent: Arc<AtomicUsize>,
}

#[derive(Default)]
struct Inner {
    lines: HashMap<String, Line>,
    events: VecDeque<String>,
    /// When a send last waited in vain for a house's line.
    vain: HashMap<String, Millis>,
    /// The last minute's frames per kind and house.
    rates: HashMap<(&'static str, String), VecDeque<Millis>>,
    runs: u64,
    stopped: bool,
}

type Shared = Arc<(Mutex<Inner>, Condvar)>;

fn lock(s: &Shared) -> MutexGuard<'_, Inner> {
    s.0.lock().unwrap_or_else(|p| p.into_inner())
}

/// A line's machine and where its words go.
struct Told {
    machine: HouseMachine,
    space: String,
    run: u64,
    shared: Shared,
}

impl Told {
    fn tell(&mut self) {
        let notes = self.machine.take_notes();
        if notes.is_empty() {
            return;
        }
        let mut s = lock(&self.shared);
        let Some(line) = s.lines.get_mut(&self.space).filter(|l| l.run == self.run) else { return };
        let (node, left) = (line.want.node.clone(), line.want.left);
        line.state = self.machine.state();
        line.shut_out = self.machine.shut_out();
        line.max_frame = self.machine.max_frame();
        if line.state == State::Open {
            s.vain.remove(&self.space);
        }
        for n in notes {
            let mut e = json!({ "house": self.space, "node": node, "left": left });
            match n {
                Note::State(state, why) => {
                    e["event"] = json!("state");
                    e["state"] = json!(state.word());
                    e["why"] = json!(why);
                    e["without"] = json!(state == State::Open && self.machine.without_house());
                }
                Note::Moved if !left => e["event"] = json!("moved"),
                Note::NoMemberAnyMore if left => e["event"] = json!("gone"),
                Note::RefusedForGood { why, until } if !left => {
                    e["event"] = json!("refused");
                    e["why"] = json!(why);
                    e["until"] = json!(until);
                }
                Note::Frame(f) => match taken(&self.space, &node, f) {
                    Some(f) => {
                        e["event"] = json!("frame");
                        e["frame"] = f;
                    }
                    None => continue,
                },
                _ => continue,
            }
            if s.events.len() >= EVENTS_MAX {
                s.events.pop_front();
            }
            s.events.push_back(e.to_string());
        }
        self.shared.1.notify_all();
    }
}

impl LineMachine for Told {
    fn handle(&mut self, now: Millis, ev: LineEvent) -> Vec<LineCommand> {
        let out = self.machine.handle(now, ev);
        self.tell();
        out
    }

    fn tick(&mut self, now: Millis) -> Vec<LineCommand> {
        let out = self.machine.tick(now);
        self.tell();
        out
    }
}

/// `registerHouseSyncReceiver`'s frames; the house is the line's. Any other
/// kind has no receiver natively yet.
fn taken(space: &str, node: &str, f: Value) -> Option<Value> {
    // 4478gy: what the meta room says of the house's version names the house by its room.
    if f["room"] == json!(meta_room(space)) {
        let known = ["joined", "space-version-probe", "space-version-sync-request"];
        return f["type"].as_str().is_some_and(|t| known.contains(&t)).then_some(f);
    }
    if f["space_id"] != json!(space) {
        return None;
    }
    match f["type"].as_str()? {
        "space_sync_enc" if f["enc"].is_object() => {
            let mut out = json!({ "type": "space_sync_enc", "space_id": space, "enc": f["enc"] });
            for k in ["notice", "report"] {
                if f[k] == json!(true) {
                    out[k] = json!(true);
                }
            }
            Some(out)
        }
        "space_sync_request" if f["requester_id"].as_str().is_some_and(|r| !r.is_empty()) => {
            Some(json!({ "type": "space_sync_request", "space_id": space, "requester_id": f["requester_id"] }))
        }
        "space_sender_key_share" if f["payload"]["space_id"] == json!(space) => Some(json!({ "type": "space_sender_key_share", "payload": f["payload"] })),
        // `nodeFrameFromLine`: the node is the line's, never what the frame names.
        "node_olm_from" if f["olm_message"].is_object() && f["target_device_id"].is_string() => Some(json!({
            "type": "node_olm_from", "space_id": space, "node_id": node, "target_device_id": f["target_device_id"],
            "olm_message": { "type": f["olm_message"]["type"], "body": f["olm_message"]["body"] },
        })),
        _ => None,
    }
}

/// `new WebSocket(url)`: the door's base and path. Only a `wss` address is dialled.
fn door(url: &str) -> Option<(String, String)> {
    let rest = url.strip_prefix("wss://")?;
    let (host, path) = match rest.split_once('/') {
        Some((h, p)) => (h, format!("/{p}")),
        None => (rest, "/".to_string()),
    };
    (!host.is_empty()).then(|| (format!("https://{host}"), path))
}

/// A core request as a frame of the house's line.
struct Framed {
    space: String,
    /// Only to this node; the line may lead to another.
    node: Option<String>,
    frame: String,
    /// What the node measures, and the most it takes.
    size: usize,
    most: usize,
    /// Counted against the frames a minute under this name.
    rate: Option<&'static str>,
}

fn framed(route: &str, body: &str) -> Option<Framed> {
    let fields: Map<String, Value> = serde_json::from_str::<Vec<(String, Value)>>(body).ok()?.into_iter().collect();
    let space = fields.get("space_id").or_else(|| fields.get("payload")?.get("space_id"))?.as_str().filter(|s| !s.is_empty())?;
    let yes = |k: &str| fields.get(k) == Some(&Value::Bool(true));
    match route {
        // The house stands in the envelope.
        "space-sender-key-share" => {
            let target = fields.get("target_user_id")?.as_str().filter(|t| !t.is_empty())?;
            let frame = json!({ "type": "space_sender_key_share", "space_id": space, "target": target, "payload": fields.get("payload")? }).to_string();
            Some(Framed { space: space.into(), node: None, size: frame.len(), most: KEY_MAX, frame, rate: Some("key") })
        }
        // The asker is the line itself.
        "space-sync-request" => {
            let frame = json!({ "type": "space_sync_request", "space_id": space }).to_string();
            Some(Framed { space: space.into(), node: None, size: frame.len(), most: SYNC_MAX, frame, rate: None })
        }
        "space-sync" => {
            let target = fields.get("target_user_id")?.as_str().filter(|t| !t.is_empty())?;
            let enc = fields.get("enc").filter(|e| e.is_object())?;
            let mut frame = json!({ "type": "space_sync", "space_id": space, "target": target, "enc": enc });
            // `still` (6575): a repeat of something still waiting — the node wakes nobody for it.
            for k in ["notice", "report", "still"] {
                if yes(k) {
                    frame[k] = json!(true);
                }
            }
            let frame = frame.to_string();
            Some(Framed { space: space.into(), node: None, size: frame.len(), most: SYNC_MAX, frame, rate: Some("sync") })
        }
        "space-node-olm" => {
            let node = fields.get("node_id")?.as_str().filter(|n| !n.is_empty())?;
            let m = fields.get("olm_message").filter(|m| m["type"] == json!(0) || m["type"] == json!(1)).filter(|m| m["body"].is_string())?;
            let mut frame = json!({ "type": "node_olm", "space_id": space, "node_id": node, "olm_message": { "type": m["type"], "body": m["body"] } });
            for k in ["sender_public_key_jwk", "sender_bundle"] {
                if let Some(v) = fields.get(k).filter(|v| v.is_object()) {
                    frame[k] = v.clone();
                }
            }
            let size = m["body"].as_str().map_or(0, str::len);
            Some(Framed { space: space.into(), node: Some(node.into()), frame: frame.to_string(), size, most: SYNC_MAX, rate: None })
        }
        _ => None,
    }
}

/// The lines of this device to its houses' nodes. They stand from the first
/// [`AppCore::house_lines_follow`] until [`HouseNodeLines::stop`].
#[derive(uniffi::Object)]
pub struct HouseNodeLines {
    shared: Shared,
    prover: SharedProver,
    online: Arc<AtomicBool>,
    rt: tokio::runtime::Handle,
    /// Dropping it ends the thread.
    alive: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
}

impl HouseNodeLines {
    fn each(&self, mut job: impl FnMut(&str, &Line)) {
        for (space, line) in &lock(&self.shared).lines {
            job(space, line);
        }
    }

    fn end(&self, space: &str) {
        lock(&self.shared).lines.remove(space);
    }

    /// Dials what is wanted, ends what is not; a refused line whose house changed knocks at once.
    fn want(&self, wanted: HashMap<String, Want>) {
        let gone: Vec<String> = {
            let s = lock(&self.shared);
            if s.stopped {
                return;
            }
            s.lines.iter().filter(|(k, l)| wanted.get(*k).is_none_or(|w| w.url != l.want.url)).map(|(k, _)| k.clone()).collect()
        };
        gone.iter().for_each(|k| self.end(k));
        for (space, want) in wanted {
            let mut s = lock(&self.shared);
            if let Some(line) = s.lines.get_mut(&space) {
                let changed = line.want.mark != want.mark;
                line.want = want;
                if changed && line.state == State::Refused {
                    let _ = line.jobs.send(Box::new(|m: &mut Told, now| {
                        let out = m.machine.again(now);
                        m.tell();
                        out
                    }));
                }
                continue;
            }
            let Some((base, path)) = door(&want.url) else { continue };
            let Ok(net) = Net::new(&base) else { continue };
            s.runs += 1;
            let (jobs, inbox) = mpsc::unbounded_channel::<LineJob<Told>>();
            let mut told = Told { machine: HouseMachine::new(&space, self.prover.clone(), self.online.clone()), space: space.clone(), run: s.runs, shared: self.shared.clone() };
            let _ = jobs.send(Box::new(|m: &mut Told, now| {
                let out = m.machine.start(now);
                m.tell();
                out
            }));
            let run = s.runs;
            s.lines.insert(space, Line { want, jobs, state: State::Waiting, run, shut_out: false, max_frame: MAX_FRAME, unsent: Arc::default() });
            drop(s);
            self.rt.spawn(async move {
                let _ = net.run_line(&path, &mut told, inbox, TICK).await;
            });
        }
    }

    /// `whenHouseLine(spaceId)`: is the house's line open — or does it open within [`SEND_WAIT`]? Blocking.
    pub(crate) fn when_open(&self, space: &str) -> bool {
        let until = std::time::Instant::now() + SEND_WAIT;
        let mut s = lock(&self.shared);
        loop {
            let line = s.lines.get(space);
            if line.is_some_and(|l| l.state == State::Open) {
                return true;
            }
            let vain = s.vain.get(space).is_some_and(|at| (now_ms() - at).abs() < NO_WAIT_MS);
            if space.is_empty() || s.stopped || vain || line.is_some_and(|l| l.shut_out) || !self.online.load(Ordering::Relaxed) {
                return false;
            }
            let left = until.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                s.vain.insert(space.into(), now_ms());
                return false;
            }
            s = self.shared.1.wait_timeout(s, left).unwrap_or_else(|p| p.into_inner()).0;
        }
    }

    /// `lineLeadsTo(spaceId, nodeId)`. Blocking.
    pub(crate) fn leads_to(&self, space: &str, node: &str) -> bool {
        self.when_open(space) && lock(&self.shared).lines.get(space).is_some_and(|l| l.state == State::Open && l.want.node == node)
    }

    /// `sendPacedOnHouseLine`: waits for a line on its way, and until all but [`PACE_BYTES`] has left. False: no
    /// line, or it ended before. Blocking.
    pub(crate) fn send_paced(&self, space: &str, node: Option<&str>, frame: String) -> bool {
        if !self.when_open(space) {
            return false;
        }
        let Some((run, unsent)) = lock(&self.shared).lines.get(space).map(|l| (l.run, l.unsent.clone())) else { return false };
        if !self.send(space, node, frame) {
            return false;
        }
        while unsent.load(Ordering::Relaxed) > PACE_BYTES {
            if !lock(&self.shared).lines.get(space).is_some_and(|l| l.run == run && l.state == State::Open) {
                return false;
            }
            std::thread::sleep(PACE_TICK);
        }
        true
    }

    /// `withinRate`: the node drops what goes over its frames a minute without a word; here the caller hears it.
    fn within_rate(&self, kind: &'static str, space: &str) -> bool {
        let now = now_ms();
        let mut s = lock(&self.shared);
        let times = s.rates.entry((kind, space.into())).or_default();
        times.retain(|t| *t > now - 60_000);
        let ok = times.len() < PER_MIN;
        if ok {
            times.push_back(now);
        }
        ok
    }

    /// `houseLineFetch`, `sendKeyShareOnHouseLine`, `sendOlmToNode`: a core request never leaves as one — its
    /// content goes on the house's line, and the caller reads the answer a server would give. `None` = no line. Blocking.
    pub(crate) fn carry(&self, route: &str, body: &str) -> Option<(u16, String)> {
        let f = framed(route, body)?;
        let status = if f.size > f.most {
            413
        } else if f.rate.is_some_and(|kind| !self.within_rate(kind, &f.space)) {
            429
        } else {
            self.send_paced(&f.space, f.node.as_deref(), f.frame).then_some(200)?
        };
        Some((status, json!({ "ok": status == 200 }).to_string()))
    }

    pub(crate) fn send(&self, space: &str, node: Option<&str>, frame: String) -> bool {
        let s = lock(&self.shared);
        let Some(line) = s.lines.get(space).filter(|l| l.state == State::Open && node.is_none_or(|n| l.want.node == n)) else { return false };
        // Sent all the same it would end the line, and everything else on it.
        if frame.len() > line.max_frame {
            return false;
        }
        let (size, unsent) = (frame.len(), line.unsent.clone());
        unsent.fetch_add(size, Ordering::Relaxed);
        // The line takes its next job only when what the one before asked for has left.
        let went = line.jobs.send(Box::new(move |m: &mut Told, _| m.machine.send(frame))).is_ok();
        let _ = line.jobs.send(Box::new(move |_: &mut Told, _| {
            unsent.fetch_sub(size, Ordering::Relaxed);
            Vec::new()
        }));
        went
    }
}

#[uniffi::export]
impl HouseNodeLines {
    /// Holds no line yet. The device's key as for [`ServerSession::start`]; it signs
    /// once per four minutes at most, whatever the number of lines.
    #[uniffi::constructor]
    pub fn start(device_id: String, public_jwk: String, signer: Box<dyn RequestSigner>) -> Result<Arc<HouseNodeLines>, CoreFault> {
        let identity = identity_of(&device_id, &public_jwk, Arc::from(signer))?;
        let prover = Prover::new(Box::new(identity)).map_err(|e| bad(format!("no session key: {e:?}")))?.shared();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| bad(format!("no runtime: {e}")))?;
        let handle = rt.handle().clone();
        let (alive, ended) = tokio::sync::oneshot::channel::<()>();
        std::thread::Builder::new()
            .name("aregoland-houses".into())
            .spawn(move || {
                let _ = rt.block_on(ended);
            })
            .map_err(|e| bad(format!("no thread: {e}")))?;
        Ok(Arc::new(HouseNodeLines { shared: Shared::default(), prover, online: Arc::new(AtomicBool::new(true)), rt: handle, alive: Mutex::new(Some(alive)) }))
    }

    /// What the lines said (JSON texts, oldest first), waiting up to `timeout_ms`
    /// for the first; empty when the time ran out or the lines were stopped.
    /// Each: `{house, node, left, event, …}` with `event`
    ///
    /// * `state` — `state`, `why` (`open` after every login; `without`: the node holds no house yet);
    /// * `frame` — `frame`, one of the house's kinds;
    /// * `moved` — the node stays out of reach: follow with `moved`;
    /// * `gone` — the node of a cleared house no longer knows this device: follow with `gone`;
    /// * `refused` — the node holds the house and keeps refusing this person (`why`, `until`):
    ///   hand it to [`AppCore::house_line_said`], as every `state`.
    ///
    /// Blocking: off the main thread.
    pub fn next_events(&self, timeout_ms: u64) -> Vec<String> {
        let until = std::time::Instant::now() + Duration::from_millis(timeout_ms);
        let mut s = lock(&self.shared);
        loop {
            if !s.events.is_empty() {
                return s.events.drain(..).collect();
            }
            let left = until.saturating_duration_since(std::time::Instant::now());
            if s.stopped || left.is_zero() {
                return Vec::new();
            }
            s = self.shared.1.wait_timeout(s, left).unwrap_or_else(|p| p.into_inner()).0;
        }
    }

    /// The device has a network or none: nothing is counted as the node's trouble without one.
    pub fn network(&self, there: bool) {
        self.online.store(there, Ordering::Relaxed);
    }

    /// The network came back, the app came to the front, a wake came: a waiting
    /// line dials now, an open one is asked whether it still lives.
    pub fn wake(&self) {
        self.each(|_, line| {
            let _ = line.jobs.send(Box::new(|m: &mut Told, now| {
                let out = m.machine.wake(now);
                m.tell();
                out
            }));
        });
    }

    /// `knockAgain(spaceId)`: the house took me in (again) — a refused line knocks now and starts its waits anew.
    pub fn knock(&self, space_id: String) {
        if let Some(line) = lock(&self.shared).lines.get(&space_id) {
            let _ = line.jobs.send(Box::new(|m: &mut Told, now| {
                let out = m.machine.again(now);
                m.tell();
                out
            }));
        }
    }

    /// `houseLineOpen(spaceId)`.
    pub fn is_open(&self, space_id: String) -> bool {
        lock(&self.shared).lines.get(&space_id).is_some_and(|l| l.state == State::Open)
    }

    /// Ends every line for good.
    pub fn stop(&self) {
        let mut s = lock(&self.shared);
        s.stopped = true;
        s.lines.clear();
        s.events.clear();
        self.shared.1.notify_all();
        drop(s);
        self.alive.lock().unwrap_or_else(|p| p.into_inner()).take();
    }
}

impl Drop for HouseNodeLines {
    fn drop(&mut self) {
        self.stop();
    }
}

/// The server's node list per house: when it was read, its rows as JSON text.
static LISTS: Mutex<Option<HashMap<String, (f64, String)>>> = Mutex::new(None);

fn listed(space: &str) -> Option<(f64, String)> {
    LISTS.lock().unwrap_or_else(|p| p.into_inner()).as_ref()?.get(space).cloned()
}

/// Is the server's node list of this house in memory?
pub(crate) fn has_list(space: &str) -> bool {
    listed(space).is_some()
}

/// What the rules read of a house: its id, founder and grants (`grantHouse`).
pub(crate) fn grant_house(h: &Jv) -> Jv {
    let mut o = Jv::obj();
    for k in ["id", "founderId", "nodeGrants"] {
        if let Some(v) = h.get(k) {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

fn word(v: Option<&Jv>) -> Option<String> {
    match v.map(Jv::to_value) {
        Some(Value::String(s)) if !s.is_empty() => Some(s),
        _ => None,
    }
}

/// A line kept as `{nodeId, url}`.
fn line_of(l: &Jv) -> Option<(String, String)> {
    Some((word(l.get("nodeId"))?, word(l.get("url"))?))
}

/// When a house last asked the node list, and which nodes read it then: other ones since, and it asks
/// at once (5530iz). `again`: the list could not be read.
#[derive(Clone)]
struct Asked {
    at: f64,
    readers: String,
    again: Option<f64>,
}

static ASKED: Mutex<Option<HashMap<String, Asked>>> = Mutex::new(None);

fn asked<T>(job: impl FnOnce(&mut HashMap<String, Asked>) -> T) -> T {
    job(ASKED.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new))
}

/// When a line that does not get through last asked for a newer node.
const MOVED: &str = "moved|";

fn moved_key(space: &str) -> String {
    format!("{MOVED}{space}")
}

fn moved_free(space: &str) {
    forget_other(MOVED, |id| id != space);
}

/// The house's line stands: its next trouble asks the node list at once again.
pub(crate) fn line_opened(space: &str) {
    moved_free(space);
}

#[derive(PartialEq)]
pub(crate) enum Listed {
    Unread,
    Nothing,
    Adopted,
}

impl Host<'_> {
    /// One rule of `roles`, its answer as it crossed (the members keep their order).
    pub(crate) fn crossed(&mut self, op: &str, args: &[(&str, Value)]) -> Result<Option<Jv>, CoreFault> {
        self.crossing(op, args, false)
    }

    /// [`Self::crossed`] for a rule that writes.
    pub(crate) fn crossed_act(&mut self, op: &str, args: &[(&str, Value)]) -> Result<Option<Jv>, CoreFault> {
        self.crossing(op, args, true)
    }

    fn crossing(&mut self, op: &str, args: &[(&str, Value)], act: bool) -> Result<Option<Jv>, CoreFault> {
        self.answers.clear();
        let mut m: Map<String, Value> = args.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
        m.insert("clock".into(), json!(self.now().to_string()));
        match self.rule("roles", op, &m, act)? {
            Said::Done(v) => Ok(v.as_str().and_then(Jv::parse)),
            Said::Platform => Err(bad(format!("`roles.{op}` has nobody to ask"))),
        }
    }

    pub(crate) fn readers(&mut self, house: &Jv) -> Result<Vec<String>, CoreFault> {
        let list = self.roles("houseNodeReaders", &[("space", part(Some(&grant_house(house))))])?;
        Ok(list.as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect())
    }

    /// `houseLinesOf(spaceId)`.
    fn lines_of(&self, space: &str) -> Result<Vec<Jv>, CoreFault> {
        let raw = self.core.store().get(&families::AREGOLAND_HOUSE_LINES_.key(space))?.and_then(|b| String::from_utf8(b).ok());
        Ok(raw.map(|t| items(&Value::String(t))).unwrap_or_default())
    }

    /// The first kept address of a node that reads the house now.
    fn line_to(&self, space: &str, readers: &[String]) -> Result<Option<(String, String)>, CoreFault> {
        if readers.is_empty() {
            return Ok(None);
        }
        Ok(self.lines_of(space)?.iter().filter_map(line_of).find(|(node, _)| readers.contains(node)))
    }

    /// `keepHouseLines(spaceId, nodes)`.
    fn keep_lines(&mut self, space: &str, nodes: &str) -> Result<(), CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(()) };
        let readers = self.readers(&house)?;
        let held = self.lines_of(space)?;
        let rows = items(&json!(nodes));
        let named = |id: &str| rows.iter().any(|n| word(n.get("id")).as_deref() == Some(id));
        let mut lines = match self.crossed("verifyNodeHouseLines", &[("space", part(Some(&grant_house(&house)))), ("nodes", json!(nodes))])? {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        };
        // 5530w: a list that no longer names a node the house still reads through does not take its address.
        lines.extend(held.iter().filter(|l| line_of(l).is_some_and(|(id, _)| readers.contains(&id) && !named(&id))).cloned());
        if lines.iter().map(Jv::text).eq(held.iter().map(Jv::text)) {
            return Ok(());
        }
        let key = families::AREGOLAND_HOUSE_LINES_.key(space);
        Ok(if lines.is_empty() { self.core.store().remove(&key)? } else { self.core.store().put(&key, Jv::Arr(lines).text().as_bytes())? })
    }

    /// `nodeListFor(spaceId, me, fresh)`: the server's list as JSON text, `None` unread.
    pub(crate) fn node_list(&mut self, space: &str, fresh: bool, session: &ServerSession) -> Result<Option<String>, CoreFault> {
        let now = self.now() as f64;
        if let Some((at, nodes)) = listed(space) {
            if self.roles("nodeListCacheHolds", &[("at", json!(at.to_string())), ("now", json!(now.to_string())), ("fresh", json!(fresh.to_string()))])? == json!(true) {
                self.keep_lines(space, &nodes)?;
                return Ok(Some(nodes));
            }
        }
        let who = self.side("identity", json!([]))?;
        if !who["publicKeyJwk"].is_object() {
            return Ok(None);
        }
        let answer = session.call("list-nodes".into(), Vec::new(), json!([["space_id", space]]).to_string(), "[]".into(), Some(who["publicKeyJwk"].to_string()), None);
        let Some(body) = answer.ok().filter(|a| a.status == 200).map(|a| a.body) else { return Ok(None) };
        let Some(nodes @ Jv::Arr(_)) = self.crossed("nodeListAnswer", &[("data", json!(body))])? else { return Ok(None) };
        let nodes = nodes.text();
        LISTS.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new).insert(space.into(), (now, nodes.clone()));
        self.note_node_list(space, &nodes)?;
        self.keep_lines(space, &nodes)?;
        Ok(Some(nodes))
    }

    /// `adoptListedGrants(spaceId, fresh)`: the founder's grant out of the node list, never on the server's word.
    pub(crate) fn adopt(&mut self, space: &str, fresh: bool, session: &ServerSession) -> Result<Listed, CoreFault> {
        let me = self.me()?;
        let Some(house) = self.house(&json!(space))? else { return Ok(Listed::Nothing) };
        let Some(founder) = word(house.get("founderId")) else { return Ok(Listed::Nothing) };
        if self.dead(&text(&json!(space)))? {
            return Ok(Listed::Nothing);
        }
        if !truthy(&me) {
            return Ok(Listed::Unread);
        }
        // The founder's own devices sign the grants, they adopt none; the list says all the same whether the house has a server (5530dz).
        if me == json!(founder) {
            return Ok(if self.node_list(space, fresh, session)?.is_some() { Listed::Nothing } else { Listed::Unread });
        }
        let Some(nodes) = self.node_list(space, fresh, session)? else { return Ok(Listed::Unread) };
        let incoming: Vec<Jv> = items(&json!(nodes))
            .iter()
            .filter(|n| n.get("status").is_some_and(|s| s.is_str("active")))
            .filter_map(|n| n.get("grant").filter(|g| g.truthy()).cloned())
            .collect();
        if incoming.is_empty() {
            return Ok(Listed::Nothing);
        }
        let mut args = Jv::obj();
        args.set("spaceId", Jv::s(space));
        args.set("founderId", Jv::s(&founder));
        args.set("local", house.get("nodeGrants").cloned().unwrap_or(Jv::Arr(Vec::new())));
        args.set("incoming", Jv::Arr(incoming));
        let Some(Jv::Arr(accepted)) = self.crossed("verifyIncomingNodeGrants", &[("args", json!(Jv::Obj(args).text()))])? else { return Ok(Listed::Nothing) };
        if accepted.is_empty() {
            return Ok(Listed::Nothing);
        }
        // Read again: a house state may have come while the server answered, or another founder.
        let mut all = items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?);
        let id = Jv::s(space);
        let Some(i) = all.iter().position(|h| h.get("id") == Some(&id)) else { return Ok(Listed::Nothing) };
        if word(all[i].get("founderId")).as_deref() != Some(founder.as_str()) {
            return Ok(Listed::Nothing);
        }
        let local = part(all[i].get("nodeGrants"));
        let mut asked = vec![("accepted", json!(Jv::Arr(accepted).text())), ("spaceId", text(&json!(space)))];
        if !local.is_null() {
            asked.push(("local", local));
        }
        let Some(grants) = self.crossed("combineNodeGrants", &asked)? else { return Ok(Listed::Nothing) };
        let Jv::Obj(o) = &mut all[i] else { return Ok(Listed::Nothing) };
        o.set("nodeGrants", grants);
        if self.tell(Card::House, "store", json!({ "op": "save", "spaces": Jv::Arr(all).text() }))? != json!(true) {
            return Ok(Listed::Nothing);
        }
        self.keep_lines(space, &nodes)?;
        Ok(Listed::Adopted)
    }

    fn left_lines(&self) -> Result<crate::js::JsObject<Jv>, CoreFault> {
        Ok(match self.stored(LEFT_LINES)?.as_deref().and_then(Jv::parse) {
            Some(Jv::Obj(o)) => o,
            _ => Jv::obj(),
        })
    }

    fn write_left(&self, all: crate::js::JsObject<Jv>) -> Result<(), CoreFault> {
        let Some(key) = LocalKey::known(LEFT_LINES) else { return Ok(()) };
        let empty = all.iter().next().is_none();
        Ok(if empty { self.core.store().remove(&key)? } else { self.core.store().put(&key, Jv::Obj(all).text().as_bytes())? })
    }

    /// `keepLineOfLeftHouse(space)`: called while the house's state and addresses still stand.
    pub(crate) fn keep_left_line(&mut self, space: &str, house: &Jv) -> Result<(), CoreFault> {
        let readers = self.readers(house)?;
        let (Some((node, url)), Value::String(me)) = (self.line_to(space, &readers)?, self.me()?) else { return Ok(()) };
        let mut all = self.left_lines()?;
        let mut l = Jv::obj();
        l.set("nodeId", Jv::s(&node));
        l.set("url", Jv::s(&url));
        l.set("deviceId", Jv::s(&me));
        l.set("at", Jv::Num(self.now() as f64));
        all.set(space, Jv::Obj(l));
        self.write_left(all)
    }

    /// `leftHouseLines()`: cleared houses this device still has something to tell; the notes that ran out go.
    fn left_wanted(&mut self, here: &HashSet<String>, out: &mut HashMap<String, Want>) -> Result<(), CoreFault> {
        let all = self.left_lines()?;
        let (now, me) = (self.now() as f64, self.me()?);
        let (mut keep, mut dropped) = (Jv::obj(), false);
        for (id, l) in all.iter() {
            let id = id.to_string();
            let (Some((node, url)), Some(Jv::Num(at))) = (line_of(l), l.get("at")) else { continue };
            let age = now - at;
            let is_here = here.contains(&id);
            let waits = !is_here && age < LEFT_LINE_DAYS * DAY_MS && self.waits_for(&id)?;
            if !waits && (is_here || age >= DAY_MS) {
                dropped = true;
                continue;
            }
            if waits && word(l.get("deviceId")).map(Value::String).as_ref() == Some(&me) && !out.contains_key(&id) {
                out.insert(id.clone(), Want { node, url, left: true, mark: 0 });
            }
            keep.set(&id, l.clone());
        }
        if dropped {
            self.write_left(keep)?;
        }
        Ok(())
    }

    fn waits_for(&mut self, space: &str) -> Result<bool, CoreFault> {
        let id = text(&json!(space));
        if self.roles("getDeathPending", &[("spaceId", id.clone())])?.as_array().is_some_and(|a| !a.is_empty()) {
            return Ok(true);
        }
        Ok(truthy(&self.roles("pendingLeaveOf", &[("spaceId", id)])?))
    }

    fn houses(&self) -> Result<Vec<(String, Jv)>, CoreFault> {
        let list = items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?);
        Ok(list.into_iter().filter_map(|h| Some((word(h.get("id"))?, h))).collect())
    }

    /// `wantedHouseLines` with the cleared houses' lines.
    fn wanted(&mut self) -> Result<HashMap<String, Want>, CoreFault> {
        let mut out = HashMap::new();
        let houses = self.houses()?;
        for (id, house) in &houses {
            let readers = self.readers(house)?;
            if let Some((node, url)) = self.line_to(id, &readers)? {
                use std::hash::{Hash, Hasher};
                let mut h = std::collections::hash_map::DefaultHasher::new();
                for k in ["founderId", "members", "nodeGrants"] {
                    house.get(k).map(Jv::text).hash(&mut h);
                }
                out.insert(id.clone(), Want { node, url, left: false, mark: h.finish() });
            }
        }
        self.left_wanted(&houses.into_iter().map(|(id, _)| id).collect(), &mut out)?;
        Ok(out)
    }

    /// `takeListedNode`: the grant out of the list; one that could not be read is asked again shortly.
    fn take_listed(&mut self, space: &str, fresh: bool, session: &ServerSession) -> Result<(), CoreFault> {
        if self.adopt(space, fresh, session)? == Listed::Unread {
            let at = self.now() as f64;
            asked(|m| m.insert(space.into(), Asked { at, readers: String::new(), again: Some(at + UNREAD_AGAIN_MS) }));
            moved_free(space);
        }
        Ok(())
    }

    /// `reconcileHouseLines`. The answer: the milliseconds until a list that could not be read is asked again,
    /// and until a house that waits for its server looks for one again.
    fn follow(&mut self, lines: &HouseNodeLines, session: &ServerSession, why: &str, space: Option<&str>) -> Result<(Option<f64>, Option<f64>), CoreFault> {
        let now = self.now() as f64;
        if let ("gone", Some(id)) = (why, space) {
            // `endLeaveByRefusal`: the node holds the house and no longer knows this device — the leave was applied.
            let args = [("spaceId", text(&json!(id)))];
            if truthy(&self.roles("pendingLeaveOf", &args)?) {
                self.roles_act("dropPendingLeave", &args)?;
            }
        }
        lines.want(self.wanted()?);
        match (why, space) {
            // The question of a line that does not get through has a time of its own (5530iz).
            ("moved", Some(id)) if last(&moved_key(id)).is_none_or(|at| now - at >= ASK_EVERY_MS) => {
                note(&moved_key(id), now);
                self.take_listed(id, true, session)?;
            }
            ("listed", Some(id)) => self.take_listed(id, true, session)?,
            _ => {}
        }
        let houses = self.houses()?;
        // Left and joined again: asked anew.
        forget_other(MOVED, |id| houses.iter().any(|(h, _)| h == id));
        asked(|m| m.retain(|id, _| houses.iter().any(|(h, _)| h == id)));
        let shut = self.without_server()?;
        let (mut again, mut waits) = (None::<f64>, None::<f64>);
        let sooner = |held: &mut Option<f64>, ms: f64| *held = Some(held.map_or(ms, |h| h.min(ms)).max(0.0));
        for (id, house) in houses {
            let readers = self.readers(&house)?;
            // It waits for its server: the kept list is the old one, and so is an address it still has.
            let closed = shut.contains(&id);
            if !closed && self.line_to(&id, &readers)?.is_some() {
                continue;
            }
            let mut names = readers.clone();
            names.sort();
            let names = names.join(",");
            let before = asked(|m| m.get(&id).cloned());
            // Its nodes changed since the last question, or that one was not answered: read fresh, never the kept list.
            let changed = before.as_ref().is_some_and(|b| b.again.is_some() || b.readers != names);
            let every = if closed { CLOSED_ASK_MS } else if readers.is_empty() { NODELESS_ASK_MS } else { ASK_EVERY_MS };
            let due = before.as_ref().is_none_or(|b| match b.again {
                Some(at) => now >= at,
                None => changed || now - b.at >= every,
            });
            if due {
                asked(|m| m.insert(id.clone(), Asked { at: now, readers: names, again: None }));
                if closed || readers.is_empty() {
                    self.take_listed(&id, closed || changed, session)?;
                } else {
                    // Kept addresses of a gone node: the cached list is the old one too.
                    let fresh = changed || !self.lines_of(&id)?.is_empty();
                    self.node_list(&id, fresh, session)?;
                    if self.line_to(&id, &readers)?.is_none() {
                        self.take_listed(&id, false, session)?;
                    }
                }
            }
            let Some(b) = asked(|m| m.get(&id).cloned()) else { continue };
            match b.again {
                Some(at) => sooner(&mut again, at - now),
                None if closed => sooner(&mut waits, b.at + CLOSED_ASK_MS - now),
                None => {}
            }
        }
        lines.want(self.wanted()?);
        Ok((again, waits))
    }
}

#[uniffi::export]
impl AppCore {
    /// Brings `lines` to what this device's houses want now, and reads the node list
    /// where a house has no address of its node. `why`: `look` (start, a house
    /// changed, the network, the front), an event's word with its house (`moved`,
    /// `gone`), or `listed` (our server says a node of the house came or went). The
    /// answer is `{"again": ms | null, "waits": ms | null}`: call again after that
    /// time, after `waits` only while the app is on the screen. Blocking: off the main thread, one call after the other.
    pub fn house_lines_follow(&self, lines: Arc<HouseNodeLines>, session: Arc<ServerSession>, why: String, space_id: Option<String>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let (again, waits) = host(self, None, side.as_ref()).follow(&lines, session.as_ref(), &why, space_id.as_deref())?;
        Ok(json!({ "again": again, "waits": waits }).to_string())
    }
}
