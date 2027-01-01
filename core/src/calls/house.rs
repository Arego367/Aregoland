//! The house call's state machine (N2 step "P2P and calls", fifth part;
//! card 0.134.6; TS `src/app/lib/space-call-machine.ts`, driven by
//! `src/app/lib/space-call-manager.ts`). Sans-IO like the 1:1 call's machine:
//! fed events — the person's, the server's frames, the line opening, closing
//! or timing out, the reconnect deadline, the platform's own steps finishing
//! (keys out, offers made, the SFU connected or not, a move done) — it
//! answers with commands. It never touches a socket, a peer connection, the
//! SFU, a worker or a stream.
//!
//! ```text
//! idle → joining → active → leaving → idle
//! media: mesh ↔ sfu (a pure function of the server's roster, 529), the SFU
//! lost mid-call (3278), its move to the house's next server (3510ex)
//! ```
//!
//! Events, commands and the view cross as JSON in the shapes of
//! `space-call-machine.ts`, written and read with the core's own JSON (`Jv`).

use crate::js::{js_string, JsObject};
use crate::jsv::jv::{lossy, Jv};

/// Default threshold above which (with an SFU node) the call goes over the SFU.
pub const DEFAULT_SFU_THRESHOLD: f64 = 6.0;
/// 3278: how many the mesh carries — the server's cap without an SFU.
pub const MESH_PARTICIPANT_CAP: usize = 8;
/// Backoff of the signaling reconnect in a running call; the last value repeats.
pub const RECONNECT_DELAYS_MS: [i64; 6] = [500, 1000, 2000, 4000, 8000, 15000];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Idle,
    Joining,
    Active,
    Leaving,
}

impl State {
    pub fn name(self) -> &'static str {
        match self {
            State::Idle => "idle",
            State::Joining => "joining",
            State::Active => "active",
            State::Leaving => "leaving",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Mesh,
    Sfu,
}

impl Mode {
    pub fn name(self) -> &'static str {
        match self {
            Mode::Mesh => "mesh",
            Mode::Sfu => "sfu",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Join { space_id: String, device_id: String, media_type: String, e2ee: bool },
    JoinFailed,
    LineTimeout { second_line: bool, join_pending: bool },
    LineClosed { join_pending: bool },
    AuthError,
    ReconnectTimer,
    Frame(Jv),
    RosterKeysOut(Jv),
    RosterDone(Jv),
    SfuConnected,
    SfuFailed,
    SfuSwitchEnd,
    MeshKeysOut,
    MeshDone { ok: bool },
    SfuLost,
    MoveResult { ok: bool, same: bool },
    Leave,
    Destroy,
}

/// The commands as JSON values in the shapes of `SpaceCallCommand`.
pub type Command = Jv;

/// What the call's screens and the platform's guards read.
#[derive(Debug, Clone, PartialEq)]
pub struct View {
    pub state: State,
    pub mode: Mode,
    pub space_id: Option<String>,
    pub my_device_id: Option<String>,
    pub media_type: String,
    pub e2ee: bool,
    pub participant_ids: Vec<String>,
    pub moderator_ids: Vec<String>,
    pub moderator_id: Option<String>,
    pub is_moderator: bool,
    pub guest_ids: Vec<String>,
    pub sfu_available: bool,
    pub sfu_threshold: f64,
    pub sfu_url: Option<String>,
    pub sfu_lost: bool,
    pub mesh_owed: bool,
    pub sfu_stranded: bool,
    pub transitioning: bool,
    pub moving: bool,
    pub reconnecting: bool,
    pub reconnect_attempt: u32,
    pub shutting_down: bool,
}

#[derive(Debug, Clone)]
pub struct HouseCallMachine {
    state: State,
    mode: Mode,
    space_id: Option<String>,
    my_device_id: Option<String>,
    media_type: String,
    e2ee: bool,
    participants: Vec<String>,
    moderator_ids: Vec<String>,
    moderator_id: Option<String>,
    guest_ids: Vec<String>,
    sfu_available: bool,
    sfu_threshold: f64,
    sfu_url: Option<String>,
    sfu_lost: bool,
    mesh_owed: bool,
    sfu_stranded: bool,
    transitioning: bool,
    moving: bool,
    reconnecting: bool,
    reconnect_attempt: u32,
    reconnect_armed: bool,
    shutting_down: bool,
    /// The peers the switch back to the mesh offers to (taken when it started).
    mesh_others: Vec<String>,
}

// ── Small JSON helpers ───────────────────────────────────────────────────────

fn cmd(c: &str) -> JsObject<Jv> {
    let mut o = Jv::obj();
    o.set("c", Jv::s(c));
    o
}

fn done(o: JsObject<Jv>, out: &mut Vec<Command>) {
    out.push(Jv::Obj(o));
}

fn strs(ids: &[String]) -> Jv {
    Jv::Arr(ids.iter().map(|s| Jv::s(s)).collect())
}

fn opt_strs(ids: Option<&[String]>) -> Jv {
    ids.map_or(Jv::Null, strs)
}

fn opt_s(v: Option<&str>) -> Jv {
    v.map_or(Jv::Null, Jv::s)
}

/// `String(x)` for a JSON value.
fn js_str(v: &Jv) -> String {
    js_string(&v.to_value())
}

fn str_of(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(u)) => Some(lossy(u)),
        _ => None,
    }
}

/// A list of ids from a frame: its strings, in order, each once.
fn ids_of(v: Option<&Jv>) -> Option<Vec<String>> {
    let Some(Jv::Arr(items)) = v else { return None };
    let mut out: Vec<String> = Vec::new();
    for item in items {
        if let Jv::Str(u) = item {
            let s = lossy(u);
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    Some(out)
}

/// `new Set(xs.map(String))` in order.
fn string_set(items: &[Jv]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in items {
        let s = js_str(item);
        if !out.contains(&s) {
            out.push(s);
        }
    }
    out
}

fn ty(v: &Jv) -> Option<String> {
    str_of(v.get("type"))
}

impl Default for HouseCallMachine {
    fn default() -> Self {
        Self::new()
    }
}

impl HouseCallMachine {
    pub fn new() -> HouseCallMachine {
        HouseCallMachine {
            state: State::Idle,
            mode: Mode::Mesh,
            space_id: None,
            my_device_id: None,
            media_type: "audio".into(),
            e2ee: false,
            participants: Vec::new(),
            moderator_ids: Vec::new(),
            moderator_id: None,
            guest_ids: Vec::new(),
            sfu_available: false,
            sfu_threshold: DEFAULT_SFU_THRESHOLD,
            sfu_url: None,
            sfu_lost: false,
            mesh_owed: false,
            sfu_stranded: false,
            transitioning: false,
            moving: false,
            reconnecting: false,
            reconnect_attempt: 0,
            reconnect_armed: false,
            shutting_down: false,
            mesh_others: Vec::new(),
        }
    }

    pub fn read(&self) -> View {
        View {
            state: self.state,
            mode: self.mode,
            space_id: self.space_id.clone(),
            my_device_id: self.my_device_id.clone(),
            media_type: self.media_type.clone(),
            e2ee: self.e2ee,
            participant_ids: self.participants.clone(),
            moderator_ids: self.moderator_ids.clone(),
            moderator_id: self.moderator_id.clone(),
            is_moderator: self.is_moderator(),
            guest_ids: self.guest_ids.clone(),
            sfu_available: self.sfu_available,
            sfu_threshold: self.sfu_threshold,
            sfu_url: self.sfu_url.clone(),
            sfu_lost: self.sfu_lost,
            mesh_owed: self.mesh_owed,
            sfu_stranded: self.sfu_stranded,
            transitioning: self.transitioning,
            moving: self.moving,
            reconnecting: self.reconnecting,
            reconnect_attempt: self.reconnect_attempt,
            shutting_down: self.shutting_down,
        }
    }

    pub fn act(&mut self, ev: Event) -> Vec<Command> {
        let mut out = Vec::new();
        match ev {
            Event::Join { space_id, device_id, media_type, e2ee } => self.join(space_id, device_id, media_type, e2ee, &mut out),
            Event::JoinFailed => {
                let mut o = cmd("error");
                let mut e = Jv::obj();
                e.set("code", Jv::s("join_failed"));
                o.set("error", Jv::Obj(e));
                done(o, &mut out);
                self.cleanup(&mut out);
            }
            Event::LineTimeout { second_line, join_pending } => {
                if self.shutting_down {
                } else if self.state == State::Joining && join_pending {
                    if !second_line {
                        self.open_line(true, false, &mut out);
                    } else {
                        self.reject_join("timeout", &mut out);
                    }
                } else if self.state == State::Active {
                    self.schedule_reconnect(&mut out);
                }
            }
            Event::LineClosed { join_pending } => {
                if self.shutting_down {
                } else if self.state == State::Joining && join_pending {
                    // 3687: closed before the server seated us — the join fails.
                    self.reject_join("closed", &mut out);
                } else if self.state == State::Active {
                    // The mesh runs on without the server; reconnect and re-join.
                    self.schedule_reconnect(&mut out);
                }
            }
            Event::AuthError => {
                self.reject_join("auth", &mut out);
                let mut o = cmd("error");
                let mut e = Jv::obj();
                e.set("code", Jv::s("auth_failed"));
                o.set("error", Jv::Obj(e));
                done(o, &mut out);
                self.cleanup(&mut out);
            }
            Event::ReconnectTimer => {
                if self.reconnect_armed {
                    self.reconnect_armed = false;
                    if !self.shutting_down && self.state == State::Active {
                        self.open_line(false, true, &mut out);
                    }
                }
            }
            Event::Frame(frame) => self.frame(frame, &mut out),
            Event::RosterKeysOut(frame) => self.roster_keys_out(&frame, &mut out),
            Event::RosterDone(frame) => self.roster_done(&frame, &mut out),
            Event::SfuConnected => {
                // The call ended while the token was fetched or the SFU connected.
                if self.state != State::Active || self.shutting_down {
                    done(cmd("sfuAbandon"), &mut out);
                } else {
                    self.mode = Mode::Sfu;
                    self.mesh_owed = false;
                    self.sfu_stranded = false;
                    done(cmd("sfuTakeover"), &mut out);
                }
            }
            Event::SfuFailed => {
                if self.mode == Mode::Sfu {
                    self.mode = Mode::Mesh;
                }
                // 3278: above the threshold nobody builds the mesh to the newcomers — reconcile does.
                if self.state == State::Active && !self.shutting_down {
                    self.mark_sfu_lost();
                    if !self.mesh_carries() {
                        // 5530ok: a try out of the stranded call had taken the card away.
                        self.sfu_stranded = false;
                        self.set_stranded(true, &mut out);
                        self.participants_out(&mut out);
                    }
                }
            }
            Event::SfuSwitchEnd => {
                self.transitioning = false;
                self.reconcile(&mut out);
            }
            Event::MeshKeysOut => {
                let ids: Vec<String> = self.mesh_others.iter().filter(|id| self.initiates_to(id)).cloned().collect();
                let mut o = cmd("meshOffers");
                o.set("ids", strs(&ids));
                done(o, &mut out);
            }
            Event::MeshDone { ok } => {
                if ok {
                    self.participants_out(&mut out);
                }
                self.transitioning = false;
                self.reconcile(&mut out);
            }
            Event::SfuLost => self.move_or_mesh(&mut out),
            Event::MoveResult { ok, same } => {
                if !ok && same && self.state == State::Active && !self.shutting_down {
                    self.mark_sfu_lost();
                    self.reconcile(&mut out);
                }
                self.moving = false;
            }
            Event::Leave => self.leave(&mut out),
            Event::Destroy => {
                if self.state != State::Idle {
                    self.leave(&mut out);
                }
            }
        }
        out
    }

    // ── Joining ─────────────────────────────────────────────────────────────

    fn join(&mut self, space_id: String, device_id: String, media_type: String, e2ee: bool, out: &mut Vec<Command>) {
        if self.state != State::Idle {
            done(cmd("joinIgnored"), out);
            return;
        }
        self.space_id = Some(space_id);
        self.my_device_id = Some(device_id);
        self.media_type = media_type;
        self.e2ee = e2ee;
        self.shutting_down = false;
        self.reconnecting = false;
        self.reconnect_attempt = 0;
        self.set_state(State::Joining, out);
        done(cmd("prepareJoin"), out);
    }

    fn open_line(&self, second: bool, reconnect: bool, out: &mut Vec<Command>) {
        let mut o = cmd("openLine");
        o.set("second", Jv::Bool(second));
        o.set("reconnect", Jv::Bool(reconnect));
        done(o, out);
    }

    fn reject_join(&self, why: &str, out: &mut Vec<Command>) {
        let mut o = cmd("rejectJoin");
        o.set("why", Jv::s(why));
        done(o, out);
    }

    fn reconnecting_out(&self, on: bool, out: &mut Vec<Command>) {
        let mut o = cmd("reconnecting");
        o.set("on", Jv::Bool(on));
        done(o, out);
    }

    fn schedule_reconnect(&mut self, out: &mut Vec<Command>) {
        if self.shutting_down || self.reconnect_armed {
            return;
        }
        if !self.reconnecting {
            self.reconnecting = true;
            self.reconnecting_out(true, out);
        }
        let delay = RECONNECT_DELAYS_MS[(self.reconnect_attempt as usize).min(RECONNECT_DELAYS_MS.len() - 1)];
        self.reconnect_attempt += 1;
        self.reconnect_armed = true;
        let mut o = cmd("arm");
        o.set("timer", Jv::s("reconnect"));
        o.set("ms", Jv::Num(delay as f64));
        done(o, out);
    }

    // ── Server frames ───────────────────────────────────────────────────────

    fn frame(&mut self, frame: Jv, out: &mut Vec<Command>) {
        // Without a call there is no line, and no frame belongs to anything.
        if self.state == State::Idle {
            return;
        }
        let msg = if frame.is_obj() { frame.clone() } else { Jv::Obj(Jv::obj()) };
        let kind = ty(&msg).unwrap_or_default();
        match kind.as_str() {
            "space_call_joined" => self.joined(&msg, out),
            "space_call_participant_joined" => {
                let Some(id) = str_of(msg.get("deviceId")) else { return };
                if Some(&id) != self.my_device_id.as_ref() && !self.participants.contains(&id) {
                    self.participants.push(id.clone());
                }
                self.apply_guests(&msg, out);
                let distribute = (self.e2ee && Some(&id) != self.my_device_id.as_ref()).then(|| vec![id]);
                self.roster_keys(frame, distribute.as_deref(), None, out);
            }
            "space_call_participant_left" => {
                let Some(id) = str_of(msg.get("deviceId")) else { return };
                self.participants.retain(|p| *p != id);
                self.apply_guests(&msg, out);
                let mut o = cmd("peerGone");
                o.set("id", Jv::s(&id));
                done(o, out);
                // Forward secrecy: every device rotates its own call sender key.
                let rotate = self.e2ee.then(|| self.others());
                self.roster_keys(frame, None, rotate.as_deref(), out);
            }
            "space_call_sdp" | "space_call_ice" => {
                let mut o = cmd(if kind == "space_call_sdp" { "sdp" } else { "ice" });
                o.set("frame", frame);
                done(o, out);
            }
            "space_call_kicked" => {
                done(cmd("kicked"), out);
                self.cleanup(out);
            }
            // 2956: the last member left — a guest's call ends with the house's.
            "space_call_ended" => self.cleanup(out),
            "space_call_guest_admitted" | "space_call_guest_refused" => {
                let mut o = cmd("admission");
                o.set("requestId", Jv::s(&str_of(msg.get("requestId")).unwrap_or_default()));
                let mut r = Jv::obj();
                if kind == "space_call_guest_admitted" {
                    let ids = match msg.get("deviceIds") {
                        Some(Jv::Arr(a)) => a.iter().map(js_str).collect::<Vec<_>>(),
                        _ => Vec::new(),
                    };
                    r.set("admitted", strs(&ids));
                } else {
                    // 4703: the server names no reason but `not_possible` any more
                    // (the guardian call switch behind `calls_disabled` is gone).
                    r.set("refused", Jv::s("not_possible"));
                }
                o.set("result", Jv::Obj(r));
                done(o, out);
            }
            "space_call_muted_by_moderator" => {
                let mut o = cmd("muted");
                let track = match msg.get("track") {
                    None | Some(Jv::Null) => Jv::s("audio"),
                    Some(t) => t.clone(),
                };
                o.set("track", track);
                done(o, out);
            }
            "space_call_sfu_token" => {
                let mut o = cmd("sfuToken");
                let request_id = match msg.get("requestId") {
                    None | Some(Jv::Null) => String::new(),
                    Some(v) => js_str(v),
                };
                o.set("requestId", Jv::s(&request_id));
                match (msg.get("error"), str_of(msg.get("url")), str_of(msg.get("token"))) {
                    (Some(e), _, _) if e.truthy() => o.set("error", Jv::s(&js_str(e))),
                    (_, Some(url), Some(token)) => {
                        o.set("url", Jv::s(&url));
                        o.set("token", Jv::s(&token));
                    }
                    _ => o.set("error", Jv::s("SFU-Token unvollstaendig")),
                }
                done(o, out);
            }
            "space_call_sfu_moved" => {
                // 3510ex: the call's server went — the server pinned the next one.
                if self.mode == Mode::Sfu {
                    self.move_or_mesh(out);
                }
            }
            "space_call_error" => {
                let mut e = Jv::obj();
                let code = match msg.get("error") {
                    None | Some(Jv::Null) => "unknown".to_string(),
                    Some(v) => js_str(v),
                };
                e.set("code", Jv::s(&code));
                if let Some(x) = str_of(msg.get("expires_at")) {
                    e.set("expiresAt", Jv::s(&x));
                }
                if let Some(x) = str_of(msg.get("reason")) {
                    e.set("reason", Jv::s(&x));
                }
                if let Some(Jv::Num(n)) = msg.get("cap") {
                    e.set("cap", Jv::Num(*n));
                }
                let mut o = cmd("error");
                o.set("error", Jv::Obj(e));
                done(o, out);
                self.cleanup(out);
            }
            // 556: everything about the call's questions goes to its own module.
            k if k.starts_with("space_call_qa_") => {
                let mut o = cmd("questions");
                o.set("frame", frame);
                done(o, out);
            }
            _ => {}
        }
    }

    fn roster_keys(&self, frame: Jv, distribute: Option<&[String]>, rotate: Option<&[String]>, out: &mut Vec<Command>) {
        let mut o = cmd("rosterKeys");
        o.set("frame", frame);
        o.set("distribute", opt_strs(distribute));
        o.set("rotate", opt_strs(rotate));
        done(o, out);
    }

    fn joined(&mut self, msg: &Jv, out: &mut Vec<Command>) {
        let participants = ids_of(msg.get("participants")).unwrap_or_default();
        self.apply_moderators(msg, out);
        // 2956: before the keys go out — the bridge sends a guest's key its own way.
        self.apply_guests(msg, out);
        // 6512: a re-join after the call's server line closed — whoever left while
        // the line was down sent a leave this side never got (kind2, WebKitGTK:
        // the mesh line to a caller who hung up stayed „connected", the caller
        // stood in the call 75 s on). The server's roster is the truth: who is
        // no longer in it is gone, as with a leave.
        let gone: Vec<String> = if self.state == State::Active {
            self.participants
                .iter()
                .filter(|p| Some(*p) != self.my_device_id.as_ref() && !participants.contains(p))
                .cloned()
                .collect()
        } else {
            Vec::new()
        };
        for id in &gone {
            let mut o = cmd("peerGone");
            o.set("id", Jv::s(id));
            o.set("why", Jv::s("nicht mehr im Raum beim Wiederbeitritt"));
            done(o, out);
        }
        self.participants = participants.clone();
        // 3278: an SFU lost mid-call stays lost for this call — while the line held.
        // 5530ok: a call that stood without picture and sound when the line came back
        // tries the node's SFU again. It has no mesh to lose (above the cap nobody
        // builds one), and the node that was away is why its SFU was.
        if self.reconnecting && self.sfu_stranded && msg.get("sfuAvailable").is_some_and(Jv::truthy) {
            self.sfu_lost = false;
        }
        self.sfu_available = !self.sfu_lost && msg.get("sfuAvailable").is_some_and(Jv::truthy);
        self.sfu_threshold = match msg.get("sfuThreshold") {
            Some(Jv::Num(n)) => *n,
            _ => DEFAULT_SFU_THRESHOLD,
        };
        self.sfu_url = str_of(msg.get("sfuUrl"));
        self.set_state(State::Active, out);
        done(cmd("questionsSync"), out);
        if self.reconnecting {
            self.reconnecting = false;
            self.reconnect_attempt = 0;
            self.reconnecting_out(false, out);
        }
        let others: Vec<String> = participants.into_iter().filter(|p| Some(p) != self.my_device_id.as_ref()).collect();
        // 6512: forward secrecy as on a leave — the rotation goes to all others.
        // The frame carries the mark so the roster step pushes the rotated key on.
        if self.e2ee && !gone.is_empty() && !others.is_empty() {
            let mut frame = msg.clone();
            if let Jv::Obj(o) = &mut frame {
                o.set("rotatedAfterGone", Jv::Bool(true));
            }
            self.roster_keys(frame, None, Some(&others), out);
            return;
        }
        let distribute = (self.e2ee && !others.is_empty()).then_some(others);
        self.roster_keys(msg.clone(), distribute.as_deref(), None, out);
    }

    /// 3851k: only a running call takes a roster step — one that finishes after
    /// the call ended would offer a mesh to the peers of a call that is gone.
    fn roster_keys_out(&mut self, frame: &Jv, out: &mut Vec<Command>) {
        if self.state != State::Active {
            return;
        }
        match ty(frame).as_deref() {
            Some("space_call_joined") => {
                let others: Vec<String> = ids_of(frame.get("participants"))
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|p| Some(p) != self.my_device_id.as_ref())
                    .collect();
                if self.mode == Mode::Mesh && !self.desired_sfu() && !self.sfu_stranded {
                    // 3278: after an SFU loss only up to the cap — reconcile fetches the rest.
                    if !self.mesh_carries() {
                        self.mesh_owed = true;
                    } else {
                        let ids: Vec<String> = others.into_iter().filter(|id| self.initiates_to(id)).collect();
                        let mut o = cmd("meshOffers");
                        o.set("ids", strs(&ids));
                        done(o, out);
                    }
                } else if self.mode == Mode::Sfu {
                    done(cmd("refreshSfuKeys"), out);
                }
                // 6512: the own key rotated for peers gone at a re-join — pushed as after a leave.
                if self.e2ee && self.mode == Mode::Mesh && frame.get("rotatedAfterGone").is_some_and(Jv::truthy) {
                    done(cmd("refreshMeshKeys"), out);
                }
            }
            Some("space_call_participant_joined") => {
                let peer = str_of(frame.get("deviceId")).unwrap_or_default();
                let mine = Some(&peer) == self.my_device_id.as_ref();
                if self.mode == Mode::Mesh && !self.desired_sfu() && !self.sfu_stranded {
                    if !self.mesh_carries() {
                        self.mesh_owed = true;
                    } else if !mine && self.initiates_to(&peer) {
                        let mut o = cmd("meshOffers");
                        o.set("ids", strs(&[peer]));
                        done(o, out);
                    }
                } else if self.mode == Mode::Sfu && !mine {
                    done(cmd("refreshSfuKeys"), out);
                }
            }
            Some("space_call_participant_left") => {
                // The rotated own key, pushed explicitly (saving it fires no change event).
                if self.e2ee {
                    done(cmd(if self.mode == Mode::Sfu { "refreshSfuKeys" } else { "refreshMeshKeys" }), out);
                }
            }
            _ => {}
        }
    }

    fn roster_done(&mut self, frame: &Jv, out: &mut Vec<Command>) {
        if self.state != State::Active {
            return;
        }
        if matches!(ty(frame).as_deref(), Some("space_call_participant_joined" | "space_call_participant_left")) {
            self.apply_moderators(frame, out);
        }
        self.participants_out(out);
        self.reconcile(out);
    }

    fn apply_guests(&mut self, msg: &Jv, out: &mut Vec<Command>) {
        let Some(Jv::Arr(items)) = msg.get("guestIds") else { return };
        self.guest_ids = string_set(items);
        let mut o = cmd("guests");
        o.set("ids", strs(&self.guest_ids));
        done(o, out);
    }

    /// 202k: the set of moderators; an old server's single `moderatorId` is a set of one.
    fn apply_moderators(&mut self, msg: &Jv, out: &mut Vec<Command>) {
        let was = self.is_moderator();
        match (msg.get("moderatorIds"), msg.get("moderatorId")) {
            (Some(Jv::Arr(items)), _) => {
                self.moderator_ids = string_set(items);
                self.moderator_id = items.first().map(js_str);
            }
            (_, Some(single)) if *single != Jv::Null => {
                let id = js_str(single);
                self.moderator_id = Some(id.clone());
                self.moderator_ids = vec![id];
            }
            _ => {}
        }
        let mut o = cmd("moderators");
        o.set("ids", strs(&self.moderator_ids));
        done(o, out);
        // 556: a device that became (or stopped being) a moderator sees other questions.
        if was != self.is_moderator() && self.state == State::Active {
            done(cmd("questionsSync"), out);
        }
    }

    // ── Mesh and SFU (529, 3278, 3510ex) ────────────────────────────────────

    fn is_moderator(&self) -> bool {
        self.my_device_id.as_ref().is_some_and(|me| self.moderator_ids.contains(me))
    }

    fn others(&self) -> Vec<String> {
        self.participants.iter().filter(|p| Some(*p) != self.my_device_id.as_ref()).cloned().collect()
    }

    /// Exactly one side of a pair offers: the one with the smaller id (compared as JavaScript compares strings).
    fn initiates_to(&self, peer: &str) -> bool {
        self.my_device_id.as_deref().unwrap_or("").encode_utf16().lt(peer.encode_utf16())
    }

    /// 529: over the SFU only with an SFU node online and above the threshold.
    fn desired_sfu(&self) -> bool {
        self.sfu_available && (self.participants.len() as f64) > self.sfu_threshold
    }

    /// 3278: does the mesh carry the call? Without an SFU loss the threshold rules as before.
    fn mesh_carries(&self) -> bool {
        !self.sfu_lost || self.participants.len() <= MESH_PARTICIPANT_CAP
    }

    fn mark_sfu_lost(&mut self) {
        self.sfu_lost = true;
        self.sfu_available = false;
        self.mesh_owed = true;
    }

    fn set_stranded(&mut self, on: bool, out: &mut Vec<Command>) {
        if self.sfu_stranded == on {
            return;
        }
        self.sfu_stranded = on;
        self.stranded_out(on, out);
    }

    fn stranded_out(&self, on: bool, out: &mut Vec<Command>) {
        let mut o = cmd("stranded");
        o.set("on", Jv::Bool(on));
        done(o, out);
    }

    fn reconcile(&mut self, out: &mut Vec<Command>) {
        if self.state != State::Active || self.transitioning {
            return;
        }
        let want_sfu = self.desired_sfu();
        if want_sfu && self.mode == Mode::Mesh {
            self.switch_to_sfu(out);
        } else if !want_sfu && self.mode == Mode::Sfu {
            self.switch_to_mesh(out);
        } else if self.mesh_owed && self.participants.len() <= MESH_PARTICIPANT_CAP {
            self.switch_to_mesh(out);
        }
    }

    fn switch_to_sfu(&mut self, out: &mut Vec<Command>) {
        if self.mode == Mode::Sfu || self.transitioning || self.space_id.is_none() {
            return;
        }
        self.transitioning = true;
        // 5530ok: the card goes while the SFU is tried again; the flag stays until it
        // stands, so everybody in the call stays visible meanwhile.
        if self.sfu_stranded {
            self.stranded_out(false, out);
        }
        done(cmd("switchToSfu"), out);
    }

    fn switch_to_mesh(&mut self, out: &mut Vec<Command>) {
        if (self.mode == Mode::Mesh && !self.mesh_owed) || self.transitioning {
            return;
        }
        self.transitioning = true;
        let mut o = cmd("leaveSfu");
        o.set("wasSfu", Jv::Bool(self.mode == Mode::Sfu));
        done(o, out);
        self.mode = Mode::Mesh;
        if !self.mesh_carries() {
            self.set_stranded(true, out);
            self.participants_out(out);
            self.transitioning = false;
            self.reconcile(out);
            return;
        }
        self.mesh_owed = false;
        self.set_stranded(false, out);
        self.mesh_others = self.others();
        let mut o = cmd("meshKeys");
        o.set("distribute", if self.e2ee && !self.mesh_others.is_empty() { strs(&self.mesh_others) } else { Jv::Null });
        done(o, out);
    }

    fn move_or_mesh(&mut self, out: &mut Vec<Command>) {
        if self.moving || self.state != State::Active || self.shutting_down {
            return;
        }
        self.moving = true;
        done(cmd("moveSfu"), out);
    }

    // ── Leaving ─────────────────────────────────────────────────────────────

    fn leave(&mut self, out: &mut Vec<Command>) {
        if matches!(self.state, State::Idle | State::Leaving) {
            return;
        }
        self.set_state(State::Leaving, out);
        let mut o = cmd("sendLeave");
        o.set("spaceId", opt_s(self.space_id.as_deref()));
        done(o, out);
        self.cleanup(out);
    }

    fn cleanup(&mut self, out: &mut Vec<Command>) {
        self.shutting_down = true;
        if self.reconnect_armed {
            self.reconnect_armed = false;
            let mut o = cmd("clear");
            o.set("timer", Jv::s("reconnect"));
            done(o, out);
        }
        if self.reconnecting {
            self.reconnecting = false;
            self.reconnecting_out(false, out);
        }
        self.reconnect_attempt = 0;
        let mut o = cmd("teardown");
        o.set("mode", Jv::s(self.mode.name()));
        done(o, out);
        self.transitioning = false;
        self.moving = false;
        self.mode = Mode::Mesh;
        self.sfu_lost = false;
        self.mesh_owed = false;
        self.set_stranded(false, out);
        self.sfu_available = false;
        self.sfu_threshold = DEFAULT_SFU_THRESHOLD;
        self.sfu_url = None;
        self.participants.clear();
        self.mesh_others.clear();
        self.space_id = None;
        self.moderator_id = None;
        self.moderator_ids.clear();
        if !self.guest_ids.is_empty() {
            self.guest_ids.clear();
            let mut o = cmd("guests");
            o.set("ids", Jv::Arr(Vec::new()));
            done(o, out);
        }
        self.set_state(State::Idle, out);
        self.participants_out(out);
    }

    fn participants_out(&self, out: &mut Vec<Command>) {
        let mut o = cmd("participants");
        o.set("roster", if self.mode == Mode::Sfu || self.sfu_stranded { strs(&self.others()) } else { Jv::Null });
        done(o, out);
    }

    fn set_state(&mut self, s: State, out: &mut Vec<Command>) {
        if self.state == s {
            return;
        }
        self.state = s;
        let mut o = cmd("state");
        o.set("state", Jv::s(s.name()));
        done(o, out);
    }
}

// ── The JSON face ────────────────────────────────────────────────────────────

fn field<'a>(o: &'a JsObject<Jv>, k: &str) -> Result<&'a Jv, String> {
    o.get(k).ok_or_else(|| format!("missing {k}"))
}

fn text(o: &JsObject<Jv>, k: &str) -> Result<String, String> {
    match field(o, k)? {
        Jv::Str(u) => Ok(lossy(u)),
        _ => Err(format!("{k} is no string")),
    }
}

fn flag(o: &JsObject<Jv>, k: &str) -> Result<bool, String> {
    match field(o, k)? {
        Jv::Bool(b) => Ok(*b),
        _ => Err(format!("{k} is no boolean")),
    }
}

/// A frame member: absent counts as `undefined` (no object), as JavaScript reads it.
fn frame_of(o: &JsObject<Jv>) -> Jv {
    o.get("frame").cloned().unwrap_or(Jv::Null)
}

impl Event {
    /// An event from its JSON text (`SpaceCallEvent`). An event of no known shape is refused.
    pub fn from_json(text_in: &str) -> Result<Event, String> {
        let v = Jv::parse(text_in).ok_or("event is no JSON")?;
        let Jv::Obj(o) = &v else { return Err("not an object".into()) };
        Ok(match text(o, "e")?.as_str() {
            "join" => {
                let media_type = text(o, "mediaType")?;
                if media_type != "audio" && media_type != "video" {
                    return Err(format!("mediaType {media_type}"));
                }
                Event::Join { space_id: text(o, "spaceId")?, device_id: text(o, "deviceId")?, media_type, e2ee: flag(o, "e2ee")? }
            }
            "joinFailed" => Event::JoinFailed,
            "lineTimeout" => Event::LineTimeout { second_line: flag(o, "secondLine")?, join_pending: flag(o, "joinPending")? },
            "lineClosed" => Event::LineClosed { join_pending: flag(o, "joinPending")? },
            "authError" => Event::AuthError,
            "reconnectTimer" => Event::ReconnectTimer,
            "frame" => Event::Frame(frame_of(o)),
            "rosterKeysOut" => Event::RosterKeysOut(frame_of(o)),
            "rosterDone" => Event::RosterDone(frame_of(o)),
            "sfuConnected" => Event::SfuConnected,
            "sfuFailed" => Event::SfuFailed,
            "sfuSwitchEnd" => Event::SfuSwitchEnd,
            "meshKeysOut" => Event::MeshKeysOut,
            "meshDone" => Event::MeshDone { ok: flag(o, "ok")? },
            "sfuLost" => Event::SfuLost,
            "moveResult" => Event::MoveResult { ok: flag(o, "ok")?, same: flag(o, "same")? },
            "leave" => Event::Leave,
            "destroy" => Event::Destroy,
            e => return Err(format!("event {e}")),
        })
    }
}

/// The commands as JSON text, in their order.
pub fn commands_json(cmds: &[Command]) -> String {
    Jv::Arr(cmds.to_vec()).text()
}

impl View {
    pub fn json(&self) -> String {
        let mut o = Jv::obj();
        o.set("state", Jv::s(self.state.name()));
        o.set("mode", Jv::s(self.mode.name()));
        o.set("spaceId", opt_s(self.space_id.as_deref()));
        o.set("myDeviceId", opt_s(self.my_device_id.as_deref()));
        o.set("mediaType", Jv::s(&self.media_type));
        o.set("e2ee", Jv::Bool(self.e2ee));
        o.set("participantIds", strs(&self.participant_ids));
        o.set("moderatorIds", strs(&self.moderator_ids));
        o.set("moderatorId", opt_s(self.moderator_id.as_deref()));
        o.set("isModerator", Jv::Bool(self.is_moderator));
        o.set("guestIds", strs(&self.guest_ids));
        o.set("sfuAvailable", Jv::Bool(self.sfu_available));
        o.set("sfuThreshold", if self.sfu_threshold.is_finite() { Jv::Num(self.sfu_threshold) } else { Jv::Null });
        o.set("sfuUrl", opt_s(self.sfu_url.as_deref()));
        o.set("sfuLost", Jv::Bool(self.sfu_lost));
        o.set("meshOwed", Jv::Bool(self.mesh_owed));
        o.set("sfuStranded", Jv::Bool(self.sfu_stranded));
        o.set("transitioning", Jv::Bool(self.transitioning));
        o.set("moving", Jv::Bool(self.moving));
        o.set("reconnecting", Jv::Bool(self.reconnecting));
        o.set("reconnectAttempt", Jv::Num(self.reconnect_attempt as f64));
        o.set("shuttingDown", Jv::Bool(self.shutting_down));
        Jv::Obj(o).text()
    }
}
