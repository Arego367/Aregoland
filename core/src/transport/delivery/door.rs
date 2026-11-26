//! ONE delivery through the door, as a step machine. TS counterpart:
//! `deliver` / `deliverToTargets` of `src/app/lib/delivery-pipeline.ts`.
//!
//! The web passes a `DeliveryWire` of callbacks and awaits them; here the
//! machine hands out one [`DoorStep`] at a time and is fed the answer (and
//! the time) with [`Door::next`]. The policy is the row's; the driver only
//! does bytes and storage. The order of steps is the web's, exactly:
//!
//! ```text
//! 1. mirror               (row mirror.via = pot, the wire has one)      → ok | threw
//! 2. for EVERY target:    ensure (not for a hold candidate)
//!                         park(target, parkId)  (parkAt before-send)    → parked | false
//!                         note queued [+ note sent when sendHistory upfront]
//! 3. for each target (anchors first when the row holds):
//!                         send(target, ackId)                            → taken | not
//!                           taken: spacing record (ackId), note sent (on-send),
//!                                  unpark when it clears on own-send-ok  → ok | threw
//!                                  an anchor of a person with more devices: those are
//!                                  HELD (spread at-first-filed) → a [`Hold`] runs after
//!                           not taken: pending
//! 4. wake: the unreached (or all, row audience) up to capPerSend         → ok | threw
//! ```
//!
//! What clears a target's entry is decided ONCE per target
//! (`clearedByFor(kind, acknowledges(target))`, 1758h): `ack` → the entry goes
//! out and is parked with the receipt id, `own-send-ok` → no id, and the door
//! unparks it after a taken send. The door-id circle kinds park WITH an id
//! whatever the line said (2912x, `PARK_ALWAYS_WITH_ID`).

use super::resend::ResendSpacing;
use super::rule::{cleared_by_for, targets_for, waits_for_receipt, wake_for, Audience, ClearRule, DeliveryIndex, DeliveryRequest, Durability, Mirror, Row, SendHistory, Spread, TargetHow, TargetInfo, Wake, WakeInstruction};
use crate::doors::DeliveryKind;
use crate::transport::Millis;

/// `PARK_ALWAYS_WITH_ID` (2912x).
/// 4349: the chat signals run the same queue.
pub const PARK_ALWAYS_WITH_ID: &[DeliveryKind] = &[
    DeliveryKind::GroupArea,
    DeliveryKind::GroupMoment,
    DeliveryKind::GroupTimeline,
    DeliveryKind::MealSuggestion,
    DeliveryKind::GroupAreaSwitch,
    DeliveryKind::MessageEdit,
    DeliveryKind::MessageDelete,
    DeliveryKind::ChatClear,
    DeliveryKind::HistoryRestoreAsk,
    DeliveryKind::HistoryRestoreGrant,
    DeliveryKind::CalendarResync,
    DeliveryKind::Booking,
    DeliveryKind::Absence,
    DeliveryKind::RoomTask,
    DeliveryKind::RoomTaskRevoke,
    DeliveryKind::ShoppingList,
    DeliveryKind::PocketMoney,
    DeliveryKind::FamilyRound,
];

/// `DeliveryPhase`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Queued,
    Sent,
}

/// What the caller's wire can do (the optional members of `DeliveryWire`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WireHas {
    pub ensure: bool,
    pub park: bool,
    pub unpark: bool,
    pub await_spread: bool,
    pub note: bool,
    pub wake: bool,
    pub mirror: bool,
    /// 5309: the wire parks ALL targets in one call ([`DoorStep::ParkMany`]).
    pub park_many: bool,
}

impl WireHas {
    pub const ALL: WireHas = WireHas { ensure: true, park: true, unpark: true, await_spread: true, note: true, wake: true, mirror: true, park_many: false };
}

/// One thing the driver must do. Steps marked „answer" wait for [`Answer`];
/// the others are fire-and-forget (answer [`Answer::Done`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DoorStep {
    /// answer `Ok(true)` mirrored, `Ok(false)` threw.
    Mirror,
    Ensure { target: TargetInfo },
    /// answer `Ok(false)` = „nothing was parked here"; anything else parked.
    Park { target: TargetInfo, ack: Option<String> },
    /// 5309 (wire `park_many`): park every target at once, each with its id —
    /// a store holding all lines in one text is written once, not per line.
    /// Answer with [`Door::give_parked`] (one yes or no per target, in order), then `Done`.
    ParkMany { targets: Vec<(TargetInfo, Option<String>)> },
    Note { target: TargetInfo, phase: Phase },
    /// answer `Ok(true)` = the channel took the bytes (NOT: it arrived).
    Send { target: TargetInfo, ack: Option<String> },
    /// answer `Ok(false)` = threw.
    Unpark { target: TargetInfo, ack: Option<String> },
    /// answer `Ok(false)` = threw.
    Wake { target: TargetInfo, how: WakeInstruction },
    /// Hold only: answer `Ok(true)` = the anchor FILED it (1844).
    AwaitSpread { anchor: TargetInfo, ack: Option<String> },
    /// Report (4454af, answer `Done`): one target's sending is over — the line
    /// took it or not, whether its entry is still parked, and when the spacing
    /// lets it go again when the door recorded the send (`None`: no record).
    Sent { target: TargetInfo, ok: bool, parked: bool, due_in: Option<Millis> },
    /// Report (4454af, hold only, answer `Done`): a held device's end — the
    /// anchor filed it (unparked, `ok` none), or it was sent to afterwards.
    Released { target: TargetInfo, filed: bool, ok: Option<bool> },
    /// The delivery is over (for a hold: the hold is over).
    Finished,
    /// 4454af: draw a door id for this target now — where the web drew it,
    /// right before the park or send that first needs it (`kennungFuer`).
    /// Answer with [`Door::give_id`] / [`Hold::give_id`], then `Done`.
    Mint { target: TargetInfo },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Done,
    Ok(bool),
}

impl Answer {
    fn yes(self) -> bool {
        self != Answer::Ok(false)
    }
}

/// `DeliveryOutcome` (without the Ausweise and the hold promise: the holds are [`Door::take_holds`]).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Outcome {
    pub delivered: bool,
    pub targets: Vec<TargetInfo>,
    pub pending_device_ids: Vec<String>,
    pub parked_device_ids: Vec<String>,
    pub woken_device_ids: Vec<String>,
    pub held_device_ids: Vec<String>,
    pub mirrored: bool,
    /// How many were to be woken before the cap (the probe's `wakeAudience`, 4454af).
    pub wake_audience: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DoorError {
    /// `server-relay` does not go through this door (it throws in the web).
    ServerRelay(DeliveryKind),
}

/// `makeAckId`: `ob-<now base36>-<6 base36 chars>`.
pub fn make_ack_id(now: Millis) -> String {
    let r = crate::crypto::random::<8>().map(u64::from_le_bytes).unwrap_or(0);
    make_ack_id_with(now, r)
}

/// [`make_ack_id`] with the random part given.
pub fn make_ack_id_with(now: Millis, random: u64) -> String {
    let mut tail = String::new();
    let mut r = random;
    for _ in 0..6 {
        tail.push(char::from_digit((r % 36) as u32, 36).unwrap());
        r /= 36;
    }
    format!("ob-{}-{tail}", base36(now.max(0) as u64))
}

fn base36(mut v: u64) -> String {
    if v == 0 {
        return "0".into();
    }
    let mut d = Vec::new();
    while v > 0 {
        d.push(char::from_digit((v % 36) as u32, 36).unwrap());
        v /= 36;
    }
    d.iter().rev().collect()
}

/// What every part of one delivery shares.
#[derive(Clone)]
struct Ctx {
    kind: DeliveryKind,
    row: Row,
    targets: Vec<TargetInfo>,
    clear: Vec<Option<ClearRule>>,
    ids: Vec<String>,
    receipt_id: Option<String>,
    has: WireHas,
    history: Option<SendHistory>,
    how: Option<WakeInstruction>,
    cap: Option<u32>,
}

impl Ctx {
    /// The target's id is not drawn yet (a door started with ids given has them all).
    fn unminted(&self, i: usize) -> bool {
        self.ids[i].is_empty()
    }
    fn ack(&self, i: usize) -> Option<String> {
        (self.clear[i] == Some(ClearRule::Ack)).then(|| self.ids[i].clone())
    }
    fn park_id(&self, i: usize) -> Option<String> {
        if PARK_ALWAYS_WITH_ID.contains(&self.kind) && waits_for_receipt(self.kind) {
            Some(self.ids[i].clone())
        } else {
            self.ack(i)
        }
    }
    fn t(&self, i: usize) -> TargetInfo {
        self.targets[i].clone()
    }
}

/// `versorge`: send ONE target, book it, unpark an own-send-ok entry.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Provide {
    Send,
    AwaitSend(Millis),
    AfterSend { ok: bool, due: Option<Millis> },
    AwaitUnpark { due: Option<Millis> },
    Report { ok: bool, due: Option<Millis> },
    Over { ok: bool },
}

impl Provide {
    /// One step of providing target `i`; `None` when it is over (read `Over`).
    fn step(
        &mut self,
        c: &Ctx,
        i: usize,
        answer: Answer,
        now: Millis,
        spacing: &mut ResendSpacing,
        pending: &mut Vec<String>,
        parked: &mut Vec<String>,
    ) -> Option<DoorStep> {
        loop {
            match *self {
                Provide::Send => {
                    if c.clear[i] == Some(ClearRule::Ack) && c.unminted(i) {
                        return Some(DoorStep::Mint { target: c.t(i) });
                    }
                    *self = Provide::AwaitSend(now);
                    return Some(DoorStep::Send { target: c.t(i), ack: c.ack(i) });
                }
                Provide::AwaitSend(started) => {
                    let ok = answer == Answer::Ok(true);
                    let id = &c.targets[i].device_id;
                    if ok {
                        let mut due = None;
                        let receipt = c.receipt_id.clone().or(c.ack(i));
                        if c.ack(i).is_some() {
                            spacing.note_send(c.kind, &c.targets[i].room_id, receipt.as_deref(), started, 0);
                            // The listeners hear only of a record (`noteDoorSend` answers null without a receipt).
                            if receipt.as_deref().is_some_and(|r| !r.is_empty()) {
                                due = Some((started + super::resend::resend_spacing_ms(0.0) - now).max(0));
                            }
                        }
                        *self = Provide::AfterSend { ok, due };
                        if c.history == Some(SendHistory::OnSend) && c.has.note {
                            return Some(DoorStep::Note { target: c.t(i), phase: Phase::Sent });
                        }
                    } else {
                        pending.push(id.clone());
                        *self = Provide::Report { ok, due: None };
                    }
                }
                Provide::AfterSend { ok, due } => {
                    let id = &c.targets[i].device_id;
                    if parked.contains(id) && c.clear[i] == Some(ClearRule::OwnSendOk) && c.has.unpark {
                        *self = Provide::AwaitUnpark { due };
                        return Some(DoorStep::Unpark { target: c.t(i), ack: c.park_id(i) });
                    }
                    if parked.contains(id) && c.clear[i] == Some(ClearRule::OwnSendOk) {
                        // `await wire.unpark?.()` without an unpark: undefined, no throw.
                        parked.retain(|d| d != id);
                    }
                    *self = Provide::Report { ok, due };
                }
                Provide::AwaitUnpark { due } => {
                    if answer.yes() {
                        let id = c.targets[i].device_id.clone();
                        if let Some(p) = parked.iter().position(|d| *d == id) {
                            parked.remove(p);
                        }
                    }
                    *self = Provide::Report { ok: true, due };
                }
                Provide::Report { ok, due } => {
                    *self = Provide::Over { ok };
                    let target = c.t(i);
                    let parked_now = parked.contains(&target.device_id);
                    return Some(DoorStep::Sent { target, ok, parked: parked_now, due_in: due });
                }
                Provide::Over { .. } => return None,
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Stage {
    Start,
    AwaitMirror,
    Prepare { i: usize, sub: u8 },
    /// 5309: the one [`DoorStep::ParkMany`] was handed out.
    AwaitParkMany,
    /// 5309: the notes of every target, after the parks of [`DoorStep::ParkMany`].
    Notes { i: usize, sub: u8 },
    Send { j: usize },
    Providing { j: usize },
    Wake { k: usize },
    AwaitWake { k: usize },
    Done,
}

/// One delivery.
pub struct Door {
    c: Ctx,
    stage: Stage,
    provide: Provide,
    order: Vec<usize>,
    groups: Option<Vec<(usize, Vec<usize>)>>,
    candidates: Vec<bool>,
    parked_before: Vec<bool>,
    held: Vec<bool>,
    wake_list: Vec<usize>,
    out: Outcome,
    holds: Vec<Hold>,
    /// The target a [`DoorStep::Mint`] asked an id for.
    asked: Option<usize>,
    /// 5309: the answer to [`DoorStep::ParkMany`], per target.
    parked_given: Option<Vec<bool>>,
}

impl Door {
    /// `deliver(kind, req, wire)`. `acknowledges(target)` is read once per
    /// target; `index` is the proven-only recipient index (targets and, for a
    /// row that holds, which devices are one person).
    pub fn start(
        kind: DeliveryKind,
        req: &DeliveryRequest,
        receipt_id: Option<&str>,
        revoke: bool,
        has: WireHas,
        acknowledges: &dyn Fn(&TargetInfo) -> bool,
        index: &dyn DeliveryIndex,
        now: Millis,
    ) -> Result<Door, DoorError> {
        Self::start_with(kind, req, receipt_id, revoke, has, acknowledges, index, now, &mut || make_ack_id(now))
    }

    /// [`Door::start`] with the ack ids given (tests).
    #[allow(clippy::too_many_arguments)]
    pub fn start_with(
        kind: DeliveryKind,
        req: &DeliveryRequest,
        receipt_id: Option<&str>,
        revoke: bool,
        has: WireHas,
        acknowledges: &dyn Fn(&TargetInfo) -> bool,
        index: &dyn DeliveryIndex,
        _now: Millis,
        mint: &mut dyn FnMut() -> String,
    ) -> Result<Door, DoorError> {
        if Row::of(kind).targets == TargetHow::ServerRelay {
            return Err(DoorError::ServerRelay(kind));
        }
        let targets = targets_for(kind, req, index);
        Self::start_given(kind, targets, &|a, b| index.same_account(a, b), receipt_id, revoke, has, acknowledges, mint)
    }

    /// One delivery to targets the platform resolved (4454af: the web's
    /// `deliveryTargetsFor` until its fan-out is the core's too, 4454ag);
    /// `same_account` says which of them are one person (card 4's answer).
    #[allow(clippy::too_many_arguments)]
    pub fn start_given(
        kind: DeliveryKind,
        targets: Vec<TargetInfo>,
        same_account: &dyn Fn(&str, &str) -> bool,
        receipt_id: Option<&str>,
        revoke: bool,
        has: WireHas,
        acknowledges: &dyn Fn(&TargetInfo) -> bool,
        mint: &mut dyn FnMut() -> String,
    ) -> Result<Door, DoorError> {
        let row = Row::of(kind);
        if row.targets == TargetHow::ServerRelay {
            return Err(DoorError::ServerRelay(kind));
        }
        let clear: Vec<Option<ClearRule>> = targets.iter().map(|t| cleared_by_for(kind, acknowledges(t))).collect();
        let ids: Vec<String> = targets.iter().map(|_| mint()).collect();
        let history = match row.durability {
            Durability::BeforeSend { send_history: SendHistory::None, .. } | Durability::None => None,
            Durability::BeforeSend { send_history, .. } => Some(send_history),
        };
        let cap = match row.wake {
            Wake::Wakeup { cap_per_send, .. } => cap_per_send,
            _ => None,
        };
        let holds = row.spread == Spread::AtFirstFiled && has.await_spread && has.unpark;
        let groups = holds.then(|| {
            let mut given = vec![false; targets.len()];
            let mut out = Vec::new();
            for (a, anchor) in targets.iter().enumerate() {
                if !anchor.is_anchor {
                    continue;
                }
                let g: Vec<usize> = (0..targets.len())
                    .filter(|&t| !targets[t].is_anchor && !given[t] && same_account(&anchor.device_id, &targets[t].device_id))
                    .collect();
                for &t in &g {
                    given[t] = true;
                }
                out.push((a, g));
            }
            out
        });
        let mut candidates = vec![false; targets.len()];
        if let Some(g) = &groups {
            for (_, list) in g {
                for &t in list {
                    candidates[t] = true;
                }
            }
        }
        let order: Vec<usize> = match &groups {
            Some(g) => {
                let is_key = |t: usize| g.iter().any(|(a, _)| *a == t);
                (0..targets.len()).filter(|&t| is_key(t)).chain((0..targets.len()).filter(|&t| !is_key(t))).collect()
            }
            None => (0..targets.len()).collect(),
        };
        let n = targets.len();
        let c = Ctx { kind, row, targets: targets.clone(), clear, ids, receipt_id: receipt_id.map(str::to_string), has, history, how: wake_for(kind, revoke), cap };
        Ok(Door {
            c,
            stage: Stage::Start,
            provide: Provide::Over { ok: false },
            order,
            groups,
            candidates,
            parked_before: vec![false; n],
            held: vec![false; n],
            wake_list: Vec::new(),
            out: Outcome { targets, ..Outcome::default() },
            holds: Vec::new(),
            asked: None,
            parked_given: None,
        })
    }

    /// Hand in the door id the platform drew for the target of the last
    /// [`DoorStep::Mint`] (4454af); then [`Door::next`] goes on.
    pub fn give_id(&mut self, id: &str) -> bool {
        match self.asked.take() {
            Some(i) => {
                self.c.ids[i] = id.to_string();
                true
            }
            None => false,
        }
    }

    /// 5309: the answer to [`DoorStep::ParkMany`] — one yes (parked) or no per
    /// target, in the order it named them; then [`Door::next`] goes on.
    pub fn give_parked(&mut self, parked: Vec<bool>) -> bool {
        if self.stage != Stage::AwaitParkMany || self.parked_given.is_some() {
            return false;
        }
        self.parked_given = Some(parked);
        true
    }

    /// The outcome so far (complete once [`DoorStep::Finished`] came).
    pub fn outcome(&self) -> &Outcome {
        &self.out
    }

    /// The holds this delivery started — each runs on after the outcome.
    pub fn take_holds(&mut self) -> Vec<Hold> {
        std::mem::take(&mut self.holds)
    }

    /// The next step; `answer` answers the previous one (`Answer::Done` for the first).
    pub fn next(&mut self, answer: Answer, now: Millis, spacing: &mut ResendSpacing) -> DoorStep {
        let mut answer = answer;
        loop {
            match self.stage {
                Stage::Start => {
                    if matches!(self.c.row.mirror, Mirror::Pot { .. }) && self.c.has.mirror {
                        self.stage = Stage::AwaitMirror;
                        return DoorStep::Mirror;
                    }
                    self.stage = Stage::Prepare { i: 0, sub: 0 };
                }
                Stage::AwaitMirror => {
                    self.out.mirrored = answer.yes();
                    answer = Answer::Done;
                    self.stage = Stage::Prepare { i: 0, sub: 0 };
                }
                Stage::Prepare { i, sub } => {
                    let parks = matches!(self.c.row.durability, Durability::BeforeSend { .. });
                    let many = parks && self.c.has.park_many;
                    if i >= self.c.targets.len() {
                        if many && !self.c.targets.is_empty() {
                            self.stage = Stage::AwaitParkMany;
                            return DoorStep::ParkMany { targets: (0..self.c.targets.len()).map(|t| (self.c.t(t), self.c.park_id(t))).collect() };
                        }
                        self.stage = Stage::Send { j: 0 };
                        continue;
                    }
                    match sub {
                        0 => {
                            self.stage = Stage::Prepare { i, sub: 1 };
                            if !self.candidates[i] && self.c.has.ensure {
                                return DoorStep::Ensure { target: self.c.t(i) };
                            }
                        }
                        1 => {
                            if !parks {
                                self.stage = Stage::Prepare { i: i + 1, sub: 0 };
                                continue;
                            }
                            self.parked_before[i] = true;
                            if self.c.has.park || many {
                                let needs_id = (PARK_ALWAYS_WITH_ID.contains(&self.c.kind) && waits_for_receipt(self.c.kind)) || self.c.clear[i] == Some(ClearRule::Ack);
                                if needs_id && self.c.unminted(i) {
                                    self.asked = Some(i);
                                    return DoorStep::Mint { target: self.c.t(i) };
                                }
                                if many {
                                    // Parked with the others at the end; the notes follow the parks.
                                    self.stage = Stage::Prepare { i: i + 1, sub: 0 };
                                    continue;
                                }
                                self.stage = Stage::Prepare { i, sub: 2 };
                                return DoorStep::Park { target: self.c.t(i), ack: self.c.park_id(i) };
                            }
                            self.stage = Stage::Prepare { i, sub: 3 };
                        }
                        2 => {
                            if answer.yes() {
                                self.out.parked_device_ids.push(self.c.targets[i].device_id.clone());
                            }
                            answer = Answer::Done;
                            self.stage = Stage::Prepare { i, sub: 3 };
                        }
                        3 => {
                            self.stage = Stage::Prepare { i, sub: 4 };
                            if self.c.history.is_some() && self.c.has.note {
                                return DoorStep::Note { target: self.c.t(i), phase: Phase::Queued };
                            }
                        }
                        _ => {
                            self.stage = Stage::Prepare { i: i + 1, sub: 0 };
                            if self.c.history == Some(SendHistory::Upfront) && self.c.has.note {
                                return DoorStep::Note { target: self.c.t(i), phase: Phase::Sent };
                            }
                        }
                    }
                }
                Stage::AwaitParkMany => {
                    // Without a list (a driver that answered one yes or no): that answer for every target.
                    let given = self.parked_given.take().unwrap_or_else(|| vec![answer.yes(); self.c.targets.len()]);
                    for (t, yes) in self.c.targets.iter().zip(given.iter().chain(std::iter::repeat(&false))) {
                        if *yes {
                            self.out.parked_device_ids.push(t.device_id.clone());
                        }
                    }
                    answer = Answer::Done;
                    self.stage = Stage::Notes { i: 0, sub: 3 };
                }
                Stage::Notes { i, sub } => {
                    if i >= self.c.targets.len() {
                        self.stage = Stage::Send { j: 0 };
                        continue;
                    }
                    if sub == 3 {
                        self.stage = Stage::Notes { i, sub: 4 };
                        if self.c.history.is_some() && self.c.has.note {
                            return DoorStep::Note { target: self.c.t(i), phase: Phase::Queued };
                        }
                    } else {
                        self.stage = Stage::Notes { i: i + 1, sub: 3 };
                        if self.c.history == Some(SendHistory::Upfront) && self.c.has.note {
                            return DoorStep::Note { target: self.c.t(i), phase: Phase::Sent };
                        }
                    }
                }
                Stage::Send { j } => {
                    if j >= self.order.len() {
                        self.enter_wake();
                        continue;
                    }
                    let t = self.order[j];
                    if self.held[t] {
                        self.stage = Stage::Send { j: j + 1 };
                        continue;
                    }
                    self.provide = Provide::Send;
                    self.stage = Stage::Providing { j };
                    answer = Answer::Done;
                }
                Stage::Providing { j } => {
                    let t = self.order[j];
                    let (pending, parked) = (&mut self.out.pending_device_ids, &mut self.out.parked_device_ids);
                    if let Some(step) = self.provide.step(&self.c, t, answer, now, spacing, pending, parked) {
                        if matches!(step, DoorStep::Mint { .. }) {
                            self.asked = Some(t);
                        }
                        return step;
                    }
                    answer = Answer::Done;
                    let Provide::Over { ok } = self.provide else { unreachable!() };
                    if ok {
                        self.out.delivered = true;
                        let group = self.groups.as_ref().and_then(|g| g.iter().find(|(a, _)| *a == t)).map(|(_, l)| l.clone()).unwrap_or_default();
                        if !group.is_empty() {
                            for &h in &group {
                                self.held[h] = true;
                                self.out.held_device_ids.push(self.c.targets[h].device_id.clone());
                            }
                            self.holds.push(Hold::new(self.c.clone(), t, group, &self.parked_before));
                        }
                    }
                    self.stage = Stage::Send { j: j + 1 };
                }
                Stage::Wake { k } => {
                    let Some(&t) = self.wake_list.get(k) else {
                        self.stage = Stage::Done;
                        continue;
                    };
                    self.stage = Stage::AwaitWake { k };
                    return DoorStep::Wake { target: self.c.t(t), how: self.c.how.expect("wake list only with an instruction") };
                }
                Stage::AwaitWake { k } => {
                    if answer.yes() {
                        self.out.woken_device_ids.push(self.c.targets[self.wake_list[k]].device_id.clone());
                    }
                    answer = Answer::Done;
                    self.stage = Stage::Wake { k: k + 1 };
                }
                Stage::Done => return DoorStep::Finished,
            }
        }
    }

    fn enter_wake(&mut self) {
        self.wake_list = Vec::new();
        if self.c.how.is_some() && self.c.has.wake {
            let audience: Vec<usize> = match self.c.row.wake {
                Wake::None => vec![],
                Wake::Wakeup { audience: Audience::All, .. } | Wake::CallPush { audience: Audience::All } | Wake::CallPushWakeup { audience: Audience::All, .. } => {
                    (0..self.c.targets.len()).collect()
                }
                _ => (0..self.c.targets.len()).filter(|&t| self.out.pending_device_ids.contains(&self.c.targets[t].device_id)).collect(),
            };
            self.out.wake_audience = audience.len();
            self.wake_list = match self.c.cap {
                Some(cap) => audience.into_iter().take(cap as usize).collect(),
                None => audience,
            };
        }
        self.stage = Stage::Wake { k: 0 };
    }
}

/// What a hold came to.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HoldOutcome {
    /// The anchor filed it: the held devices were unparked.
    pub filed: bool,
    /// Without proof, these were sent to afterwards and not taken.
    pub pending_device_ids: Vec<String>,
    pub woken_device_ids: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum HStage {
    Start,
    AwaitSpread,
    Unpark { g: usize },
    AwaitUnpark { g: usize },
    Ensure { g: usize },
    Providing { g: usize },
    Released { g: usize },
    Wake { k: usize },
    AwaitWake { k: usize },
    Done,
}

/// The end of a hold (`loeseHaltAuf`) — beside the sender, never in its way (1818d).
pub struct Hold {
    c: Ctx,
    anchor: usize,
    group: Vec<usize>,
    stage: HStage,
    provide: Provide,
    parked: Vec<String>,
    wake_list: Vec<usize>,
    out: HoldOutcome,
    asked: Option<usize>,
}

impl Hold {
    fn new(c: Ctx, anchor: usize, group: Vec<usize>, parked_before: &[bool]) -> Hold {
        // `nachParked`: every group member the first pass PARKED AT — also one whose park said false.
        let parked = group.iter().filter(|&&t| parked_before[t]).map(|&t| c.targets[t].device_id.clone()).collect();
        Hold { c, anchor, group, stage: HStage::Start, provide: Provide::Over { ok: false }, parked, wake_list: vec![], out: HoldOutcome::default(), asked: None }
    }

    /// [`Door::give_id`] for a hold.
    pub fn give_id(&mut self, id: &str) -> bool {
        match self.asked.take() {
            Some(i) => {
                self.c.ids[i] = id.to_string();
                true
            }
            None => false,
        }
    }

    pub fn anchor(&self) -> &TargetInfo {
        &self.c.targets[self.anchor]
    }

    pub fn held(&self) -> Vec<TargetInfo> {
        self.group.iter().map(|&t| self.c.t(t)).collect()
    }

    pub fn outcome(&self) -> &HoldOutcome {
        &self.out
    }

    pub fn next(&mut self, answer: Answer, now: Millis, spacing: &mut ResendSpacing) -> DoorStep {
        let mut answer = answer;
        loop {
            match self.stage {
                HStage::Start => {
                    self.stage = HStage::AwaitSpread;
                    return DoorStep::AwaitSpread { anchor: self.c.t(self.anchor), ack: self.c.ack(self.anchor) };
                }
                HStage::AwaitSpread => {
                    let filed = answer == Answer::Ok(true);
                    self.out.filed = filed;
                    answer = Answer::Done;
                    self.stage = if filed { HStage::Unpark { g: 0 } } else { HStage::Ensure { g: 0 } };
                }
                HStage::Unpark { g } => {
                    let Some(&t) = self.group.get(g) else {
                        self.stage = HStage::Done;
                        continue;
                    };
                    self.stage = HStage::AwaitUnpark { g };
                    return DoorStep::Unpark { target: self.c.t(t), ack: self.c.park_id(t) };
                }
                HStage::AwaitUnpark { g } => {
                    // A throwing unpark rejects the hold: the rest stays parked (the queue carries it).
                    if !answer.yes() {
                        self.stage = HStage::Done;
                        answer = Answer::Done;
                        continue;
                    }
                    self.stage = HStage::Unpark { g: g + 1 };
                    return DoorStep::Released { target: self.c.t(self.group[g]), filed: true, ok: None };
                }
                HStage::Ensure { g } => {
                    let Some(&t) = self.group.get(g) else {
                        self.enter_wake();
                        continue;
                    };
                    self.provide = Provide::Send;
                    self.stage = HStage::Providing { g };
                    answer = Answer::Done;
                    if self.c.has.ensure {
                        return DoorStep::Ensure { target: self.c.t(t) };
                    }
                }
                HStage::Providing { g } => {
                    let t = self.group[g];
                    if let Some(step) = self.provide.step(&self.c, t, answer, now, spacing, &mut self.out.pending_device_ids, &mut self.parked) {
                        if matches!(step, DoorStep::Mint { .. }) {
                            self.asked = Some(t);
                        }
                        return step;
                    }
                    answer = Answer::Done;
                    self.stage = HStage::Released { g };
                }
                HStage::Released { g } => {
                    let Provide::Over { ok } = self.provide else { unreachable!() };
                    self.stage = HStage::Ensure { g: g + 1 };
                    return DoorStep::Released { target: self.c.t(self.group[g]), filed: false, ok: Some(ok) };
                }
                HStage::Wake { k } => {
                    let Some(&t) = self.wake_list.get(k) else {
                        self.stage = HStage::Done;
                        continue;
                    };
                    self.stage = HStage::AwaitWake { k };
                    return DoorStep::Wake { target: self.c.t(t), how: self.c.how.expect("wake list only with an instruction") };
                }
                HStage::AwaitWake { k } => {
                    if answer.yes() {
                        self.out.woken_device_ids.push(self.c.targets[self.wake_list[k]].device_id.clone());
                    }
                    answer = Answer::Done;
                    self.stage = HStage::Wake { k: k + 1 };
                }
                HStage::Done => return DoorStep::Finished,
            }
        }
    }

    fn enter_wake(&mut self) {
        self.wake_list = Vec::new();
        if self.c.how.is_some() && self.c.has.wake && !matches!(self.c.row.wake, Wake::None) {
            let all = matches!(
                self.c.row.wake,
                Wake::Wakeup { audience: Audience::All, .. } | Wake::CallPush { audience: Audience::All } | Wake::CallPushWakeup { audience: Audience::All, .. }
            );
            let audience: Vec<usize> = if all {
                self.group.clone()
            } else {
                self.group.iter().copied().filter(|&t| self.out.pending_device_ids.contains(&self.c.targets[t].device_id)).collect()
            };
            self.wake_list = match self.c.cap {
                Some(cap) => audience.into_iter().take(cap as usize).collect(),
                None => audience,
            };
        }
        self.stage = HStage::Wake { k: 0 };
    }
}
