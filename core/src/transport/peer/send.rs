//! The native line's send box (card 0 App Module.md 0.135, „Sending over the
//! line"; cover 6147, part 6147j) — the web's `sendPlain` with
//! `encryptForConn`/`encryptForRelay` and `armDeliveryAck`
//! (`p2p-manager.ts`), sans-IO, for every native app.
//!
//! **One table for both** (Vision rule 146): a plain send way runs the checks
//! of its row in card 0 part `sendtable` (`row`), in their order —
//! `block` (a peer I blocked gets nothing), `items` (nothing to say, nothing
//! goes), `haveAsk` (only to a peer that announced it understands the
//! have-ask), `closed` (content waits for the proven line: on a pair room,
//! a line not on Olm holds it), and the line steps (`line`, `nest`): without
//! a ready line (channel open, with a line key or Olm) a `line` row goes
//! nowhere and a `nest` row is HELD in this box until the line stands (the
//! hand-off to the peer's Nest is part 6147l). The streamed 1:1 file
//! (`sendFile`, 6147ez): `refused` drops a send the receiver refused for
//! good ([`SendBox::refuse`], 2943 I MED 4), `nestFrames` HOLDS it without a
//! ready line (`Held("nestFrames")`, the frames to the Nest are 6147fb); its
//! head goes as the packet, each further chunk is sealed under the row's tag
//! ([`seal_more`]) and its receipt timer is armed once the chunks went
//! ([`SendBox::arm_file`]). The group ways (`ownNest`) are not here yet.
//!
//! **The seal** is the web's: on Olm towards a peer that announced the
//! compact wire, the packed plaintext (`pack_plaintext_checked`, the proof on
//! the whole) as an Olm message in the binary frame `0x10`/`0x11`; else the
//! old text — `{t:"olm",type,body}` around `{_st, _sp}` on Olm, the line key's
//! `{t,ct}` without it.
//!
//! **The receipt** (448ag): a way whose row arms it (`after` `ack`, asked
//! `arm` with the id and the room) waits that long for the peer's `msg_ack`
//! ([`SendBox::acked`]). One that does not come in time counts the open
//! channel as dead, as the web does: the packet goes back into the box and
//! goes again when the line stands anew (a converged or rebuilt line,
//! [`SendBox::flush`]); the caller hears which ids are late
//! ([`SendBox::late`]) to set their sign back and wake the peer. The box is
//! memory only: what has to outlive the app waits in the core's delivery
//! queue (0.134.8), which hands it here again.

use std::collections::VecDeque;

use serde_json::{json, Value};

use crate::cards::app::send_table;

/// What is held for one line at most; a further packet is refused, never an older one dropped.
pub const HELD_MAX: usize = 500;
/// How many sends refused for good one box remembers (the oldest goes first).
pub const REFUSED_MAX: usize = 200;

/// One plain packet: its send way (a row of `sendtable`), the message id
/// that arms the receipt, the text that goes and, for the `items` check, how
/// many things it says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Packet {
    pub way: String,
    pub msg_id: Option<String>,
    pub body: String,
    pub items: Option<u32>,
}

/// What goes on the channel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Wire {
    /// The compact frame (`encode_frame`, Olm type `0x10`/`0x11`).
    Binary(Vec<u8>),
    /// The old text frame.
    Text(String),
}

/// What became of a send.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sent {
    /// Sealed: put it on the channel. `arm_ms` — how long its receipt is waited for.
    Went { wire: Wire, arm_ms: Option<u64> },
    /// Waits in the box for the line (`why`: the step that held it).
    Held { why: String },
    /// Goes nowhere (`why`: the step that refused it, or the seal that failed).
    Dropped { why: String },
}

/// What the platform knows about the line at this moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Facts {
    /// The data channel is open.
    pub channel_open: bool,
    /// I blocked the peer (card 4 `blocked` `has`).
    pub blocked: bool,
}

/// What the line answers the box: whether it is ready and on Olm, what the
/// peer announced, and the seal itself.
pub trait Sealer {
    /// Has a line key or Olm.
    fn keyed(&self) -> bool;
    /// On the proven (Olm) line.
    fn proven(&self) -> bool;
    /// The peer announced the have-ask (1816).
    fn have_capable(&self) -> bool;
    /// `encryptForConn` under the wire tag (`None` = untagged), or `None` when it cannot seal.
    fn seal(&mut self, app_type: Option<&str>, text: &str, now: f64) -> Option<Wire>;
}

/// The app type a row's tag writes (`wireAppType`): an alias names its tag or none.
pub fn wire_app_type(tag: &str) -> Option<&str> {
    match tag {
        "untagged:message" | "untagged:group-message" => None,
        "file:group" | "file:house" | "file:resume" => Some("file"),
        t => Some(t),
    }
}

/// The send box of one line.
#[derive(Debug, Default)]
pub struct SendBox {
    room: String,
    held: VecDeque<Packet>,
    /// Sent and waiting for the receipt: the packet and its deadline.
    waiting: Vec<(Packet, f64)>,
    /// The message ids the receiver refused for good (`file_resume` with `refused`).
    refused: VecDeque<String>,
}

/// A further piece of a streamed send (a file's chunk) sealed under its row's
/// tag for pieces: the head's, or a tag of its own (an attachment's chunk, 4477vh).
pub fn seal_more(line: &mut dyn Sealer, way: &str, body: &str, now: f64) -> Option<Wire> {
    let row = send_table::query(&json!({ "q": "row", "way": way })).ok()?;
    let tag = row.get("pieces").and_then(Value::as_str)?;
    line.seal(wire_app_type(tag), body, now)
}

impl SendBox {
    pub fn new(room: &str) -> SendBox {
        SendBox { room: room.to_string(), ..Default::default() }
    }

    /// One packet: the row's checks, then sealed; or held, or refused.
    pub fn send(&mut self, line: &mut dyn Sealer, p: Packet, facts: Facts, now: f64) -> Sent {
        let row = match send_table::query(&json!({ "q": "row", "way": p.way })) {
            Ok(r) => r,
            Err(e) => return Sent::Dropped { why: e.to_string() },
        };
        let out = self.try_send(line, &p, &row, facts, now);
        match &out {
            Sent::Held { .. } if self.held.len() >= HELD_MAX => return Sent::Dropped { why: "the box is full".into() },
            Sent::Held { .. } => self.held.push_back(p),
            _ => {}
        }
        out
    }

    /// The line stands (anew): what waited goes, in its order; what still cannot stays.
    pub fn flush(&mut self, line: &mut dyn Sealer, facts: Facts, now: f64) -> Vec<(Packet, Sent)> {
        let waiting: Vec<Packet> = self.held.drain(..).collect();
        let mut out = Vec::new();
        for p in waiting {
            let row = match send_table::query(&json!({ "q": "row", "way": p.way })) {
                Ok(r) => r,
                Err(e) => {
                    out.push((p, Sent::Dropped { why: e.to_string() }));
                    continue;
                }
            };
            let s = self.try_send(line, &p, &row, facts, now);
            if matches!(s, Sent::Held { .. }) {
                self.held.push_back(p);
            } else {
                out.push((p, s));
            }
        }
        out
    }

    /// The peer's receipt for these ids: they no longer wait. Returns how many did.
    pub fn acked(&mut self, ids: &[String]) -> usize {
        let before = self.waiting.len();
        self.waiting.retain(|(p, _)| !p.msg_id.as_ref().is_some_and(|id| ids.contains(id)));
        before - self.waiting.len()
    }

    /// The ids whose receipt is late at [now]: back into the box, at its front, in their order.
    pub fn late(&mut self, now: f64) -> Vec<String> {
        let (late, keep): (Vec<_>, Vec<_>) = self.waiting.drain(..).partition(|(_, at)| *at <= now);
        self.waiting = keep;
        let mut ids = Vec::new();
        for (p, _) in late.into_iter().rev() {
            if let Some(id) = &p.msg_id {
                ids.insert(0, id.clone());
            }
            self.held.push_front(p);
        }
        ids
    }

    /// When the next receipt is due (ms epoch), if one waits.
    pub fn next_late(&self) -> Option<f64> {
        self.waiting.iter().map(|(_, at)| *at).reduce(f64::min)
    }

    /// 2943 (I MED 4): the receiver refused this send for good — a later try is dropped, never sent again.
    pub fn refuse(&mut self, id: &str) {
        if self.refused.iter().any(|r| r == id) {
            return;
        }
        if self.refused.len() >= REFUSED_MAX {
            self.refused.pop_front();
        }
        self.refused.push_back(id.to_string());
        self.held.retain(|p| p.msg_id.as_deref() != Some(id));
        self.waiting.retain(|(p, _)| p.msg_id.as_deref() != Some(id));
    }

    /// 5984s (802, 879): a streamed send's receipt timer, once its chunks
    /// went — as the row says (`arm` with `delivery`: the peer receipts
    /// files, `rest`: chunks were left to send). Returns the wait.
    pub fn arm_file(&mut self, p: Packet, delivery: bool, rest: bool, now: f64) -> Option<u64> {
        let q = json!({ "q": "arm", "way": p.way, "id": p.msg_id.is_some(), "room": self.room, "delivery": delivery, "rest": rest });
        let ms = send_table::query(&q).ok().and_then(|v| v.as_u64())?;
        let id = p.msg_id.clone();
        self.waiting.retain(|(w, _)| w.msg_id != id);
        self.waiting.push((p, now + ms as f64));
        Some(ms)
    }

    /// How many packets wait for the line.
    pub fn held(&self) -> usize {
        self.held.len()
    }

    fn try_send(&mut self, line: &mut dyn Sealer, p: &Packet, row: &Value, facts: Facts, now: f64) -> Sent {
        let steps: Vec<&str> = row.get("steps").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let ready = facts.channel_open && (line.keyed() || line.proven());
        let pair = self.room.contains(':');
        for step in steps {
            match step {
                "block" if facts.blocked => return Sent::Dropped { why: "blocked".into() },
                "items" if p.items == Some(0) => return Sent::Dropped { why: "nothing to say".into() },
                "haveAsk" if !line.have_capable() => return Sent::Dropped { why: "peer has no have-ask".into() },
                "closed" if pair && !(ready && line.proven()) => return Sent::Held { why: "closed".into() },
                "line" if !ready => return Sent::Dropped { why: "no line".into() },
                "nest" if !ready => return Sent::Held { why: "nest".into() },
                "refused" if p.msg_id.as_ref().is_some_and(|id| self.refused.contains(id)) => return Sent::Dropped { why: "refused".into() },
                "nestFrames" if !ready => return Sent::Held { why: "nestFrames".into() },
                "ownNest" => return Sent::Dropped { why: format!("`{}` is not a plain way on the native line", p.way) },
                _ => {}
            }
        }
        let tag = row.get("tag").and_then(Value::as_str).unwrap_or("");
        let Some(wire) = line.seal(wire_app_type(tag), &p.body, now) else {
            return Sent::Dropped { why: "seal failed".into() };
        };
        let mut arm_ms = None;
        if row.get("after").and_then(Value::as_str) == Some("ack") {
            let q = json!({ "q": "arm", "way": p.way, "id": p.msg_id.is_some(), "room": self.room });
            arm_ms = send_table::query(&q).ok().and_then(|v| v.as_u64());
        }
        if let Some(ms) = arm_ms {
            // 1758: one sending, one target, one timer — a resend of the same id replaces the old one.
            let id = p.msg_id.clone();
            self.waiting.retain(|(w, _)| w.msg_id != id);
            self.waiting.push((p.clone(), now + ms as f64));
        }
        Sent::Went { wire, arm_ms }
    }
}
