//! Card 5 between the person's own devices and back after a device loss
//! (5.32, 5.38, 1079, 370, 901c, 2944 e9, 2944c #21, 3300n), moved from
//! `src/app/lib/calendar-sync.ts`, `calendar-resync.ts` and `tasks-sync.ts`
//! (cover 4100, card 5 part 6d).
//!
//! * **The calendar pots** (`cal_event`, `cal_block`, `cal_block_type`,
//!   `cal_birthday`, `cal_layer`, `cal_label`, `cal_invitation`): a received
//!   record merged into its store — last-writer-wins over `updatedAt`
//!   (`Date.parse` of the member's text, a missing or unreadable stamp
//!   losing, a tie keeping the stored one), a deletion note at least as young
//!   keeping it out (the block types have none: they hide by a `deleted`
//!   flag) and a newer record clearing the note (`tombClear`); a received
//!   removal; a layer's visibility and colour override, stamped and handed
//!   to the own devices; a layer for every house (`layersKeep`); an invitation's new answer as the record that
//!   travels; the stamp itself (`stamp` — the web keeps a twin, it is asked
//!   on every save of every store).
//! * **The resync of shared appointments** (901c): what a packet holds for
//!   one contact (`resyncBuild` — my appointments they are invited to, as
//!   `{ev, to}`: the wire form per recipient is the send path's own builder
//!   on the web; theirs I hold an invitation of, as the reduced record; from
//!   today, at most 200 each, no blocked or withdrawn one), how it is cut
//!   (`resyncChunk`, 25 per packet), what an incoming one may create
//!   (`resyncOwn`, `resyncInvites` — only new ids, no deleted one revived in
//!   either pot, only invitations the asked contact organises; the entries
//!   come through the wire part's check first), the order record (`order*`
//!   — noted, read within the restore window, cleared, pruned).
//! * **The task pots** (`task`, `task_list`): the store read with an
//!   unreadable text put aside (`taskStore`, `keepCorrupt`), a received task
//!   merged by its parts (`taskMerge`, `marksMerge`, `memberMerge`: per
//!   date over `occStamps`, per member entry, per cancel mark), a list by
//!   last-writer-wins, the removals.
//!
//! **What only the platform knows** is handed in or asked for. The deletion
//! notes live in the account card (`tomb`, `tombs`, handed in); the note a
//! removal leaves the adapter writes before it asks. Through `{need}` —
//! answered in `facts` — `Date.parse` of a text that is not the form
//! `toISOString` writes (`parses: [[text, ms|null]]`; the canonical form is
//! read here, it means one instant everywhere) and whether a device belongs
//! to a person's account (`provens: [[device, of, bool]]`, card 4's person
//! index). Lists, not objects: a text like `__proto__` is a member name an
//! object literal cannot hold. An action computes everything first and
//! writes nothing until every answer it needs is there.
//!
//! **What an answer holds:** `{ret, fx}` — the web function's return value
//! and, in order, what the web does around the store: `changed` (the store's
//! change event, by pot), `tombClear` (the note a newer record overtook),
//! `upsert` (a record handed to the own devices), `unreadable` (a task
//! store put aside, for the diagnostics).
//!
//! What stays on the web: the sync engine's pots and their registration, the
//! reminder plan after a received change, the deletion notes themselves, the
//! send of a resync packet and its wire form per recipient, the change
//! events, the stamp's twin.

use crate::doors::{families, keys, LocalKey};
use crate::js::{iso, JsObject};
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::viewmodel::{Context, CoreError};

use super::events;
use super::invitations;
use super::js::{def, get, lt, make_day, or_undef, same, same_value_zero, to_num, to_str, truthy, undef};
use super::store;
use super::tasks::{cancel_mark_applied, entries, index, obj, opt_index, spread_or_empty, Clock, Session};

type R<T> = Result<T, CoreError>;

/// At most this many appointments per direction of a resync.
pub const RESYNC_MAX_EVENTS: usize = 200;
/// Appointments per packet.
pub const CHUNK_MAX_EVENTS: usize = 25;

// ── the platform's answers ──────────────────────────────────────────────────

/// What the web answered (`facts`) and what is still to be asked.
#[derive(Default)]
pub struct Facts {
    parses: Vec<(U16, Option<f64>)>,
    provens: Vec<(U16, U16, bool)>,
    need_parses: Vec<U16>,
    need_provens: Vec<(U16, U16)>,
}

impl Facts {
    pub fn read(v: Option<&Jv>) -> Facts {
        let mut f = Facts::default();
        let list = |k: &str| match def(v).and_then(|o| o.get(k)) {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        for p in list("parses") {
            if let Jv::Arr(x) = p {
                if let (Some(Jv::Str(t)), Some(ms)) = (x.first(), x.get(1)) {
                    let ms = match ms {
                        Jv::Num(n) if n.is_finite() => Some(*n),
                        _ => None,
                    };
                    f.parses.push((t.clone(), ms));
                }
            }
        }
        for p in list("provens") {
            if let Jv::Arr(x) = p {
                if let (Some(Jv::Str(id)), Some(Jv::Str(of)), Some(b)) = (x.first(), x.get(1), x.get(2)) {
                    f.provens.push((id.clone(), of.clone(), matches!(b, Jv::Bool(true))));
                }
            }
        }
        f
    }

    pub fn asked(&self) -> bool {
        !self.need_parses.is_empty() || !self.need_provens.is_empty()
    }

    /// `{need: {parses, provens}}`.
    fn need(&self) -> Jv {
        let parses = self.need_parses.iter().map(|t| Jv::Str(t.clone())).collect();
        let provens = self.need_provens.iter().map(|(a, b)| Jv::Arr(vec![Jv::Str(a.clone()), Jv::Str(b.clone())])).collect();
        obj(vec![("need", obj(vec![("parses", Jv::Arr(parses)), ("provens", Jv::Arr(provens))]))])
    }

    /// `Date.parse(text)`; NaN until answered.
    pub fn parse(&mut self, t: &[u16]) -> f64 {
        if let Some(ms) = canonical(t) {
            return ms;
        }
        // `String(undefined)`, `String(null)` and every plain object's text
        // name no instant in any engine.
        if [&u16s("undefined")[..], &u16s("null")[..], &u16s("[object Object]")[..], &[][..]].contains(&t) {
            return f64::NAN;
        }
        match self.parses.iter().find(|(k, _)| k.as_slice() == t) {
            Some((_, v)) => v.unwrap_or(f64::NAN),
            None => {
                if !self.need_parses.iter().any(|x| x.as_slice() == t) {
                    self.need_parses.push(t.to_vec());
                }
                f64::NAN
            }
        }
    }

    /// `isSenderAccountProven(id, of)`; `false` until answered.
    fn proven(&mut self, id: &[u16], of: &[u16]) -> bool {
        match self.provens.iter().find(|(a, b, _)| a.as_slice() == id && b.as_slice() == of) {
            Some((_, _, v)) => *v,
            None => {
                if !self.need_provens.iter().any(|(a, b)| a.as_slice() == id && b.as_slice() == of) {
                    self.need_provens.push((id.to_vec(), of.to_vec()));
                }
                false
            }
        }
    }

    /// `ts(updatedAt)`: `updatedAt ? Date.parse(updatedAt) || 0 : 0`.
    pub fn ts(&mut self, v: Option<&Jv>) -> f64 {
        if !truthy(v) {
            return 0.0;
        }
        let n = self.parse(&to_str(v));
        if n.is_nan() {
            0.0
        } else {
            n
        }
    }

    /// `belongsToPeer(deviceId, peerId)`: the same device, or the line
    /// proves it the asked person's. A device id that is no text is nobody.
    fn belongs(&mut self, device: Option<&Jv>, peer: Option<&Jv>) -> bool {
        if !truthy(device) || !truthy(peer) {
            return false;
        }
        if same(device, peer) {
            return true;
        }
        match (def(device), def(peer)) {
            (Some(Jv::Str(d)), Some(Jv::Str(p))) => self.proven(d, p),
            _ => false,
        }
    }
}

/// The instant of a text in the form `toISOString` writes
/// (`YYYY-MM-DDTHH:MM:SS.sssZ`, years 0000–9999) — the one form whose
/// `Date.parse` the standard fixes; `None` for every other text.
fn canonical(t: &[u16]) -> Option<f64> {
    if t.len() != 24 || t.iter().any(|&c| c > 0x7f) {
        return None;
    }
    let s: String = t.iter().map(|&c| c as u8 as char).collect();
    let n = |a: usize, b: usize| -> Option<f64> { s.get(a..b).filter(|x| x.bytes().all(|c| c.is_ascii_digit())).and_then(|x| x.parse::<f64>().ok()) };
    let (y, mo, d, h, mi, se, ms) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?, n(20, 23)?);
    let day = make_day(y, mo - 1.0, d);
    if day.is_nan() {
        return None;
    }
    let at = day * 86_400_000.0 + h * 3_600_000.0 + mi * 60_000.0 + se * 1000.0 + ms;
    // Read back: a month 13, a 30 February or an hour 24 does not come out
    // as the same text — those go to the platform.
    (iso(at as i64) == s).then_some(at)
}

// ── the answer ──────────────────────────────────────────────────────────────

struct Call<'a> {
    s: Session<'a>,
    f: Facts,
    /// Writes outside the overlay (the invitations store), after the overlay's.
    after: Vec<Later>,
}

enum Later {
    SaveInvitations(Jv),
    AddInvitation(Jv, bool),
}

impl<'a> Call<'a> {
    fn effect(&mut self, kind: &str, members: Vec<(&str, Jv)>) {
        self.s.effect(kind, members);
    }

    fn changed(&mut self, pot: &str) {
        self.effect("changed", vec![("pot", Jv::s(pot))]);
    }

    fn upsert(&mut self, pot: &str, rec: Jv) {
        self.effect("upsert", vec![("pot", Jv::s(pot)), ("rec", rec)]);
    }
}

fn arg<'a>(a: &'a Jv, n: &str) -> Option<&'a Jv> {
    def(a.get(n))
}

/// A question or an action of part `sync`: `{need}`, or `{ret, fx}`.
pub fn call(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let mut c = Call { s: Session::new(cx, Clock::default()), f: Facts::read(arg(a, "facts")), after: Vec::new() };
    let ret = run(&mut c, q, a)?;
    if c.f.asked() {
        return Ok(Some(c.f.need()));
    }
    c.s.commit();
    for later in std::mem::take(&mut c.after) {
        match later {
            Later::SaveInvitations(list) => invitations::save(cx, &list)?,
            Later::AddInvitation(inv, tombstoned) => {
                let done = invitations::add(cx, Some(&inv), tombstoned)?;
                if done.get("saved").is_some_and(|x| matches!(x, Jv::Bool(true))) {
                    c.changed("cal_invitation");
                    c.upsert("cal_invitation", or_undef(done.get("record").cloned()));
                }
            }
        }
    }
    Ok(Some(obj(vec![("ret", or_undef(ret)), ("fx", Jv::Arr(c.s.fx.clone()))])))
}

fn run(c: &mut Call, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "stamp" => Some(stamped(c.s.cx, g("obj"))),
        "save" => Some(Jv::Bool(save(c, g("pot"), g("rec"), to_num(g("tomb")))?)),
        "remove" => Some(Jv::Bool(remove(c, g("pot"), g("id"))?)),
        "invStatus" => {
            inv_status(c, g("eventId"), g("status"), g("updatedAt"))?;
            None
        }
        "layerVisible" => {
            layer(c, g("spaceId"), Layer::Visible)?;
            None
        }
        "layerColor" => {
            layer(c, g("spaceId"), Layer::Color(g("override").cloned()))?;
            None
        }
        "layersKeep" => Some(Jv::Bool(layers_keep(c)?)),
        "resyncBuild" => Some(resync_build(c, g("peerId"), g("myDeviceId"), g("today"))?),
        "resyncChunk" => Some(resync_chunk(g("packet"))?),
        "resyncOwn" => Some(Jv::Num(resync_own(c, g("items"), g("tombs"), g("peerId"), g("peerName"), g("myDeviceId"))? as f64)),
        "resyncInvites" => Some(Jv::Num(resync_invites(c, g("invites"), g("tombs"), g("peerId"))? as f64)),
        "orderNote" => {
            order_note(c.s.cx, g("roomId"), g("requestId"));
            None
        }
        "orderLoad" => Some(order_load(c.s.cx, g("roomId"), to_num(g("ttl"))).unwrap_or(Jv::Null)),
        "orderClear" => {
            order_clear(c.s.cx, g("roomId"));
            None
        }
        "orderPrune" => {
            order_prune(c.s.cx, to_num(g("ttl")));
            None
        }
        "taskStore" => Some(Jv::Arr(match g("key") {
            Some(k) if k.is_str("aregoland_tasks") => task_store(c, Store::Tasks),
            Some(k) if k.is_str("aregoland_task_lists") => task_store(c, Store::Lists),
            _ => Vec::new(),
        })),
        "keepCorrupt" => {
            if let (Some(k), Some(Jv::Str(raw))) = (g("key"), g("raw")) {
                let raw = String::from_utf16_lossy(raw);
                if k.is_str("aregoland_tasks") {
                    keep_corrupt(c, Store::Tasks, &raw);
                } else if k.is_str("aregoland_task_lists") {
                    keep_corrupt(c, Store::Lists, &raw);
                }
            }
            None
        }
        "taskMerge" => Some(merge_task(&mut c.f, g("local"), g("incoming"))?),
        "marksMerge" => merge_marks(&mut c.f, g("a"), g("b"))?,
        "memberMerge" => Some(merge_member(&mut c.f, g("x"), g("y"))?),
        "taskSave" => Some(Jv::Bool(task_save(c, g("rec"), to_num(g("tomb")))?)),
        "listSave" => Some(Jv::Bool(list_save(c, g("rec"), to_num(g("tomb")))?)),
        "taskRemove" => Some(Jv::Bool(store_remove(c, Store::Tasks, g("id"))?)),
        "listRemove" => Some(Jv::Bool(store_remove(c, Store::Lists, g("id"))?)),
        other => return Err(CoreError::Format(format!("day sync question: unknown variant `{other}`"))),
    })
}

// ── small JavaScript rules ──────────────────────────────────────────────────

/// `obj[k] = v` on an object literal: `__proto__` is no member it can get
/// (the assignment sets the prototype, or nothing).
fn put(o: &mut JsObject<Jv>, k: &str, v: Jv) {
    if k == "__proto__" && !o.contains(k) {
        return;
    }
    o.set(k, v);
}

/// `{...obj, updatedAt: now}`.
fn stamped(cx: &Context, o: Option<&Jv>) -> Jv {
    let mut out = spread_or_empty(o);
    out.set("updatedAt", Jv::s(&iso(cx.clock.now())));
    Jv::Obj(out)
}

/// The list a store's text holds, as `findIndex`/`filter` meet it.
fn as_list(v: Jv, method: &str) -> R<Vec<Jv>> {
    match v {
        Jv::Arr(a) => Ok(a),
        Jv::Null => Err(type_error(&format!("Cannot read properties of null (reading '{method}')"))),
        _ => Err(type_error(&format!("all.{method} is not a function"))),
    }
}

/// `safeRead(key)` of `calendar-sync.ts`: `raw ? JSON.parse(raw) : []`,
/// `[]` where the parse throws.
fn safe_read(s: &Session, key: &LocalKey) -> Jv {
    match s.read(key) {
        Some(t) if !t.is_empty() => Jv::parse(&t).unwrap_or(Jv::Arr(Vec::new())),
        _ => Jv::Arr(Vec::new()),
    }
}

fn find(all: &[Jv], id_key: &str, id: Option<&Jv>) -> R<Option<usize>> {
    for (i, x) in all.iter().enumerate() {
        if same(get(Some(x), id_key)?, id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

fn keep_others(all: &[Jv], id_key: &str, id: Option<&Jv>) -> R<Vec<Jv>> {
    let mut out = Vec::with_capacity(all.len());
    for x in all {
        if !same(get(Some(x), id_key)?, id) {
            out.push(x.clone());
        }
    }
    Ok(out)
}

fn write_list(s: &mut Session, key: &LocalKey, list: Vec<Jv>) {
    s.write(key, store::stringify(&Jv::Arr(list)).unwrap_or_default());
}

// ── the calendar pots ───────────────────────────────────────────────────────

/// A calendar pot: its store, the member that names a record, whether a
/// deletion note guards it.
struct Pot {
    name: &'static str,
    key: Option<LocalKey>,
    id: &'static str,
    notes: bool,
}

fn pot_of(p: Option<&Jv>) -> R<Pot> {
    let Some(Jv::Str(s)) = p else { return Err(CoreError::Format("day sync: `pot` is no pot".into())) };
    let pot = |name, key: &LocalKey, id, notes| Pot { name, key: Some(key.clone()), id, notes };
    Ok(match String::from_utf16_lossy(s).as_str() {
        "cal_event" => pot("cal_event", &keys::AREGOLAND_CALENDAR_EVENTS, "id", true),
        "cal_block" => pot("cal_block", &keys::AREGOLAND_CALENDAR_TIME_BLOCKS, "id", true),
        "cal_block_type" => pot("cal_block_type", &keys::AREGOLAND_CALENDAR_BLOCK_TYPES, "id", false),
        "cal_birthday" => pot("cal_birthday", &keys::AREGOLAND_CALENDAR_BIRTHDAYS, "id", true),
        "cal_layer" => pot("cal_layer", &keys::AREGOLAND_CALENDAR_LAYERS, "spaceId", true),
        "cal_label" => pot("cal_label", &keys::AREGOLAND_CALENDAR_LABELS, "id", true),
        "cal_invitation" => Pot { name: "cal_invitation", key: None, id: "eventId", notes: true },
        _ => return Err(CoreError::Format("day sync: `pot` is no pot".into())),
    })
}

/// `internalSave<Pot>(rec)`: `true` when the store took it.
fn save(c: &mut Call, pot: Option<&Jv>, rec: Option<&Jv>, tomb: f64) -> R<bool> {
    let pot = pot_of(pot)?;
    let id = get(rec, pot.id)?.cloned();
    let at = c.f.ts(get(rec, "updatedAt")?);
    if pot.notes && tomb > 0.0 && tomb >= at {
        return Ok(false);
    }
    let rec = rec.cloned().unwrap_or_else(undef);
    let mut all = match &pot.key {
        Some(k) => as_list(safe_read(&c.s, k), "findIndex")?,
        None => invitations::load(c.s.cx),
    };
    match find(&all, pot.id, id.as_ref())? {
        Some(i) => {
            let stored = c.f.ts(get(Some(&all[i]), "updatedAt")?);
            if stored >= at {
                return Ok(false);
            }
            all[i] = super::past::later_cut(rec, Some(&all[i]));
        }
        None => all.push(rec),
    }
    if c.f.asked() {
        return Ok(false);
    }
    if pot.notes {
        c.effect("tombClear", vec![("pot", Jv::s(pot.name)), ("id", or_undef(id))]);
    }
    match &pot.key {
        Some(k) => {
            write_list(&mut c.s, k, all);
            c.changed(pot.name);
        }
        None => {
            c.after.push(Later::SaveInvitations(Jv::Arr(all)));
            c.changed(pot.name);
        }
    }
    Ok(true)
}

/// `internalRemove<Pot>(id)` after the adapter left the deletion note.
fn remove(c: &mut Call, pot: Option<&Jv>, id: Option<&Jv>) -> R<bool> {
    let pot = pot_of(pot)?;
    if pot.name == "cal_block_type" {
        // Upsert-only: hiding is the `deleted` flag.
        return Ok(false);
    }
    let all = match &pot.key {
        Some(k) => as_list(safe_read(&c.s, k), "filter")?,
        None => invitations::load(c.s.cx),
    };
    let kept = keep_others(&all, pot.id, id)?;
    if kept.len() == all.len() {
        return Ok(false);
    }
    match &pot.key {
        Some(k) => write_list(&mut c.s, k, kept),
        None => c.after.push(Later::SaveInvitations(Jv::Arr(kept))),
    }
    c.changed(pot.name);
    Ok(true)
}

/// `broadcastInvitationStatus`: the answer travels as the whole record.
fn inv_status(c: &mut Call, event_id: Option<&Jv>, status: Option<&Jv>, updated_at: Option<&Jv>) -> R<()> {
    let all = invitations::load(c.s.cx);
    if let Some(i) = find(&all, "eventId", event_id)? {
        let mut o = all[i].spread();
        o.set("myStatus", or_undef(status.cloned()));
        o.set("updatedAt", or_undef(updated_at.cloned()));
        c.upsert("cal_invitation", Jv::Obj(o));
    }
    Ok(())
}

enum Layer {
    Visible,
    Color(Option<Jv>),
}

/// `toggleLayerVisibility` / `setLayerColorOverride`.
fn layer(c: &mut Call, space_id: Option<&Jv>, what: Layer) -> R<()> {
    let key = &keys::AREGOLAND_CALENDAR_LAYERS;
    let mut all = as_list(safe_read(&c.s, key), "findIndex")?;
    let Some(i) = find(&all, "spaceId", space_id)? else { return Ok(()) };
    let mut copy = all[i].spread();
    match what {
        Layer::Visible => {
            let shown = truthy(get(Some(&all[i]), "visible")?);
            copy.set("visible", Jv::Bool(!shown));
        }
        Layer::Color(None) => {
            copy.remove("colorOverride");
        }
        Layer::Color(Some(v)) => copy.set("colorOverride", v),
    }
    let updated = stamped(c.s.cx, Some(&Jv::Obj(copy)));
    all[i] = updated.clone();
    write_list(&mut c.s, key, all);
    c.changed("cal_layer");
    c.upsert("cal_layer", updated);
    Ok(())
}

/// Every stored house has its layer ([`layers_for`]); whether something was
/// written. It is no change of the person's, so the own devices are told
/// nothing. Houses that cannot be read are no reason to drop a choice.
fn layers_keep(c: &mut Call) -> R<bool> {
    let houses = match c.s.read(&keys::AREGOLAND_SPACES).filter(|t| !t.is_empty()) {
        None => Jv::Arr(Vec::new()),
        Some(t) => Jv::parse(&t).unwrap_or(Jv::Null),
    };
    let key = &keys::AREGOLAND_CALENDAR_LAYERS;
    let had = safe_read(&c.s, key);
    let Some(next) = layers_for(Some(&houses), Some(&had))? else { return Ok(false) };
    write_list(&mut c.s, key, next);
    c.changed("cal_layer");
    Ok(true)
}

/// `syncLayers` (`CalendarScreen.tsx`, 4477ahi): the layers of `houses` in
/// their order, `None` where `had` stands already (or `houses` is no list).
/// A known one keeps what the person chose (`visible`, `colorOverride`) and
/// its stamp, only the house's name and colour follow; a new one starts
/// hidden; one without a house goes. Always against all houses: what a
/// guardian hides (5.30) is left out when shown, never here.
pub fn layers_for(houses: Option<&Jv>, had: Option<&Jv>) -> R<Option<Vec<Jv>>> {
    let Some(Jv::Arr(houses)) = def(houses) else { return Ok(None) };
    let had: &[Jv] = match def(had) {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    };
    let blue = Jv::s("blue");
    let mut next = Vec::with_capacity(houses.len());
    for h in houses.iter().filter(|h| matches!(h, Jv::Obj(_))) {
        let id = get(Some(h), "id")?;
        // The last of one id wins, as in the web's `Map`.
        let known = had.iter().rev().find(|l| matches!(l, Jv::Obj(_)) && same(l.get("spaceId"), id));
        let color = get(Some(h), "color")?.filter(|v| !matches!(v, Jv::Null)).unwrap_or(&blue);
        let hidden = Jv::Bool(false);
        let mut members = vec![("spaceId", id), ("spaceName", get(Some(h), "name")?), ("color", Some(color))];
        match known {
            Some(l) => members.extend(["colorOverride", "visible", "updatedAt"].map(|k| (k, l.get(k)))),
            None => members.push(("visible", Some(&hidden))),
        }
        let mut o = JsObject::new();
        for (k, v) in members {
            if let Some(v) = def(v) {
                o.set(k, v.clone());
            }
        }
        next.push(Jv::Obj(o));
    }
    const SAID: [&str; 5] = ["spaceId", "spaceName", "color", "colorOverride", "visible"];
    let stands = had.len() == next.len() && had.iter().zip(&next).all(|(a, b)| SAID.iter().all(|k| same(a.get(k), b.get(k))));
    Ok((!stands).then_some(next))
}

// ── the resync ──────────────────────────────────────────────────────────────

/// `v?.length` truthy (a list, a text, anything with a `length`).
fn has_length(v: Option<&Jv>) -> bool {
    match def(v) {
        Some(Jv::Arr(a)) => !a.is_empty(),
        Some(Jv::Str(s)) => !s.is_empty(),
        Some(Jv::Obj(o)) => truthy(o.get("length")),
        _ => false,
    }
}

/// `!x?.id || !x.date || x.date < today` — not a shared appointment ahead.
fn behind(x: &Jv, id_key: &str, today: Option<&Jv>) -> R<bool> {
    if matches!(x, Jv::Null) || super::js::is_undef(x) {
        return Ok(true);
    }
    let date = get(Some(x), "date")?;
    Ok(!truthy(get(Some(x), id_key)?) || !truthy(date) || lt(date, today))
}

/// `buildCalendarResync`: `{invites: [{ev, to}], own}`.
fn resync_build(c: &mut Call, peer: Option<&Jv>, me: Option<&Jv>, today: Option<&Jv>) -> R<Jv> {
    let mut invites = Vec::new();
    for ev in events::load(c.s.cx) {
        if behind(&ev, "id", today)? {
            continue;
        }
        let organizer = match get(Some(&ev), "organizerDeviceId")? {
            None | Some(Jv::Null) => me.cloned(),
            Some(x) => Some(x.clone()),
        };
        if !c.f.belongs(organizer.as_ref(), me) {
            continue;
        }
        let mut to = None;
        match get(Some(&ev), "invitees")? {
            None | Some(Jv::Null) => {}
            Some(Jv::Arr(list)) => {
                for i in list {
                    let d = get(Some(i), "deviceId")?;
                    if c.f.belongs(d, peer) {
                        to = Some(or_undef(d.cloned()));
                        break;
                    }
                }
            }
            Some(_) => return Err(type_error("ev.invitees?.find is not a function")),
        }
        let Some(to) = to else { continue };
        invites.push(obj(vec![("ev", ev), ("to", to)]));
        if invites.len() >= RESYNC_MAX_EVENTS {
            break;
        }
    }
    let mut own = Vec::new();
    for inv in invitations::load(c.s.cx) {
        if behind(&inv, "eventId", today)? {
            continue;
        }
        if !c.f.belongs(get(Some(&inv), "organizerDeviceId")?, peer) {
            continue;
        }
        if truthy(get(Some(&inv), "blocked")?) || truthy(get(Some(&inv), "revoked")?) {
            continue;
        }
        let m = |k: &str| or_undef(get(Some(&inv), k).ok().flatten().cloned());
        let mut o = JsObject::new();
        for k in ["eventId", "title", "date", "startTime", "duration"] {
            o.set(k, m(k));
        }
        for k in ["note", "address"] {
            if truthy(get(Some(&inv), k)?) {
                o.set(k, m(k));
            }
        }
        o.set("myStatus", m("myStatus"));
        if truthy(get(Some(&inv), "rrule")?) {
            o.set("rrule", m("rrule"));
        }
        for k in ["exdates", "skipDays"] {
            if has_length(get(Some(&inv), k)?) {
                o.set(k, m(k));
            }
        }
        for k in ["endDate", "spanMode", "customDurationMinutes"] {
            if truthy(get(Some(&inv), k)?) {
                o.set(k, m(k));
            }
        }
        own.push(Jv::Obj(o));
        if own.len() >= RESYNC_MAX_EVENTS {
            break;
        }
    }
    Ok(obj(vec![("invites", Jv::Arr(invites)), ("own", Jv::Arr(own))]))
}

/// `chunkCalendarResync`: 25 per packet, the invitations first.
fn resync_chunk(packet: Option<&Jv>) -> R<Jv> {
    let side = |k: &str| -> R<Vec<Jv>> {
        match get(packet, k)? {
            Some(Jv::Arr(a)) => Ok(a.clone()),
            None => Err(type_error("Cannot read properties of undefined (reading 'length')")),
            Some(_) => Err(type_error(&format!("packet.{k}.slice is not a function"))),
        }
    };
    let (invites, own) = (side("invites")?, side("own")?);
    let mut packets = Vec::new();
    for part in invites.chunks(CHUNK_MAX_EVENTS) {
        packets.push(obj(vec![("invites", Jv::Arr(part.to_vec())), ("own", Jv::Arr(Vec::new()))]));
    }
    for part in own.chunks(CHUNK_MAX_EVENTS) {
        packets.push(obj(vec![("invites", Jv::Arr(Vec::new())), ("own", Jv::Arr(part.to_vec()))]));
    }
    Ok(Jv::Arr(packets))
}

/// The entries the wire part let through (`null` for a refused one), capped.
fn entries_of(v: Option<&Jv>) -> Vec<Jv> {
    match def(v) {
        Some(Jv::Arr(a)) => a.iter().take(RESYNC_MAX_EVENTS).cloned().collect(),
        _ => Vec::new(),
    }
}

/// The deletion note handed in for entry `i` (`[event pot, invitation pot]`
/// or one number); any note keeps the entry out.
fn noted(tombs: Option<&Jv>, i: usize) -> bool {
    let Some(Jv::Arr(t)) = def(tombs) else { return false };
    match t.get(i) {
        Some(Jv::Arr(pair)) => pair.iter().any(|x| to_num(Some(x)) > 0.0),
        Some(x) => to_num(Some(x)) > 0.0,
        None => false,
    }
}

fn status_of(v: Option<&Jv>) -> Jv {
    match def(v) {
        Some(x) if x.is_str("accepted") || x.is_str("declined") || x.is_str("maybe") => x.clone(),
        _ => Jv::s("pending"),
    }
}

/// The optional members a resync copies when they are set.
const WINDOW: [&str; 6] = ["rrule", "exdates", "skipDays", "endDate", "spanMode", "customDurationMinutes"];

/// `applyResyncOwnEvents`: the own appointments a contact gave back, only
/// new ids and none a deletion note names. The count created.
fn resync_own(c: &mut Call, items: Option<&Jv>, tombs: Option<&Jv>, peer: Option<&Jv>, peer_name: Option<&Jv>, me: Option<&Jv>) -> R<usize> {
    let items = entries_of(items);
    if items.is_empty() {
        return Ok(0);
    }
    let all = events::load(c.s.cx);
    let mut known: Vec<Jv> = all.iter().map(|e| or_undef(e.get("id").cloned())).collect();
    let now = Jv::s(&iso(c.s.cx.clock.now()));
    let mut created = Vec::new();
    for (i, item) in items.iter().enumerate() {
        if !item.truthy() || super::js::is_undef(item) {
            continue;
        }
        let id = or_undef(get(Some(item), "eventId")?.cloned());
        if known.iter().any(|k| same_value_zero(k, &id)) {
            continue;
        }
        if noted(tombs, i) {
            continue;
        }
        known.push(id.clone());
        let m = |k: &str| or_undef(get(Some(item), k).ok().flatten().cloned());
        let mut invitee = JsObject::new();
        invitee.set("deviceId", or_undef(peer.cloned()));
        invitee.set("displayName", or_undef(peer_name.cloned()));
        invitee.set("status", status_of(get(Some(item), "myStatus")?));
        let mut ev = JsObject::new();
        ev.set("id", id);
        for k in ["title", "date", "startTime", "duration"] {
            ev.set(k, m(k));
        }
        ev.set("reminder", Jv::s("none"));
        ev.set("color", Jv::s("blue"));
        ev.set("organizerDeviceId", or_undef(me.cloned()));
        ev.set("invitees", Jv::Arr(vec![Jv::Obj(invitee)]));
        ev.set("updatedAt", now.clone());
        for k in ["note", "address"].into_iter().chain(WINDOW) {
            if truthy(get(Some(item), k)?) {
                ev.set(k, m(k));
            }
        }
        created.push(Jv::Obj(ev));
    }
    if created.is_empty() {
        return Ok(0);
    }
    let n = created.len();
    let mut next = all;
    next.extend(created.iter().cloned());
    events::save(c.s.cx, Some(&Jv::Arr(next)))?;
    for ev in created {
        c.upsert("cal_event", ev);
    }
    Ok(n)
}

/// `applyResyncInvites`: the contact's own appointments as invitations,
/// only new ids, only those the asked contact organises. The count added.
fn resync_invites(c: &mut Call, invites: Option<&Jv>, tombs: Option<&Jv>, peer: Option<&Jv>) -> R<usize> {
    let list = entries_of(invites);
    if list.is_empty() {
        return Ok(0);
    }
    let mut before: Vec<Jv> = invitations::load(c.s.cx).iter().map(|i| or_undef(i.get("eventId").cloned())).collect();
    let mut added = 0;
    for (i, inv) in list.iter().enumerate() {
        if !inv.truthy() || super::js::is_undef(inv) {
            continue;
        }
        if !c.f.belongs(get(Some(inv), "organizerDeviceId")?, peer) {
            continue;
        }
        let id = or_undef(get(Some(inv), "eventId")?.cloned());
        if before.iter().any(|k| same_value_zero(k, &id)) {
            continue;
        }
        let m = |k: &str| or_undef(get(Some(inv), k).ok().flatten().cloned());
        let mut o = JsObject::new();
        for k in ["eventId", "title", "date", "startTime", "duration", "organizerDeviceId", "organizerName", "note", "address", "blocked"] {
            o.set(k, m(k));
        }
        for k in WINDOW {
            if truthy(get(Some(inv), k)?) {
                o.set(k, m(k));
            }
        }
        c.after.push(Later::AddInvitation(Jv::Obj(o), noted(tombs, i)));
        before.push(id);
        added += 1;
    }
    Ok(added)
}

// ── the resync order ────────────────────────────────────────────────────────

fn order_key(room: Option<&Jv>) -> LocalKey {
    families::AREGOLAND_CALENDAR_RESYNC_GRANT_.key(&String::from_utf16_lossy(&to_str(room)))
}

/// `noteCalendarResync`: the newest request wins.
fn order_note(cx: &Context, room: Option<&Jv>, request: Option<&Jv>) {
    if !truthy(room) || !truthy(request) {
        return;
    }
    let rec = obj(vec![("requestId", or_undef(request.cloned())), ("createdAt", Jv::Num(cx.clock.now() as f64))]);
    if let Some(text) = store::stringify(&rec) {
        store::write(cx, &order_key(room), &text);
    }
}

/// `loadCalendarResync`: the open order, or `None`; an expired one goes.
fn order_load(cx: &Context, room: Option<&Jv>, ttl: f64) -> Option<Jv> {
    let order = store::read(cx, &order_key(room)).filter(|t| !t.is_empty()).and_then(|t| Jv::parse(&t))?;
    let Jv::Obj(o) = &order else { return None };
    if !matches!(def(o.get("requestId")), Some(Jv::Str(_))) {
        return None;
    }
    if cx.clock.now() as f64 - to_num(def(o.get("createdAt"))) > ttl {
        order_clear(cx, room);
        return None;
    }
    Some(order)
}

fn order_clear(cx: &Context, room: Option<&Jv>) {
    let _ = cx.store.remove(&order_key(room));
}

/// `pruneCalendarResync`: every order read once (reading clears the expired).
fn order_prune(cx: &Context, ttl: f64) {
    let family = &families::AREGOLAND_CALENDAR_RESYNC_GRANT_;
    for key in cx.store.members(family).unwrap_or_default() {
        let room = Jv::s(&key.name()[family.prefix().len()..]);
        order_load(cx, Some(&room), ttl);
    }
}

// ── the task pots ───────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq)]
enum Store {
    Tasks,
    Lists,
}

impl Store {
    fn key(self) -> LocalKey {
        match self {
            Store::Tasks => keys::AREGOLAND_TASKS,
            Store::Lists => keys::AREGOLAND_TASK_LISTS,
        }
    }

    fn aside(self) -> LocalKey {
        match self {
            Store::Tasks => keys::AREGOLAND_TASKS_CORRUPT,
            Store::Lists => keys::AREGOLAND_TASK_LISTS_CORRUPT,
        }
    }

    fn pot(self) -> &'static str {
        match self {
            Store::Tasks => "task",
            Store::Lists => "task_list",
        }
    }
}

/// `keepCorruptTaskStore(key, raw)`: once per different text.
fn keep_corrupt(c: &mut Call, st: Store, raw: &str) {
    if c.s.read(&st.aside()).as_deref() == Some(raw) {
        return;
    }
    c.s.write(&st.aside(), raw.to_string());
    let chars = raw.encode_utf16().count() as f64;
    c.effect("unreadable", vec![("key", Jv::s(st.key().name())), ("chars", Jv::Num(chars))]);
}

/// `readTaskStore(key)`: a list, or `[]` with an unreadable text put aside.
fn task_store(c: &mut Call, st: Store) -> Vec<Jv> {
    let raw = match c.s.read(&st.key()) {
        Some(t) if !t.is_empty() => t,
        _ => return Vec::new(),
    };
    if let Some(Jv::Arr(a)) = Jv::parse(&raw) {
        return a;
    }
    keep_corrupt(c, st, &raw);
    Vec::new()
}

/// `internalSaveTask`: merged by parts with the stored replica.
fn task_save(c: &mut Call, rec: Option<&Jv>, tomb: f64) -> R<bool> {
    let id = get(rec, "id")?.cloned();
    let at = c.f.ts(get(rec, "updatedAt")?);
    if tomb > 0.0 && tomb >= at {
        return Ok(false);
    }
    let rec = rec.cloned().unwrap_or_else(undef);
    let mut all = task_store(c, Store::Tasks);
    match find(&all, "id", id.as_ref())? {
        Some(i) => {
            let merged = merge_task(&mut c.f, Some(&all[i]), Some(&rec))?;
            if same_json(&merged, &all[i]) {
                return Ok(false);
            }
            all[i] = merged;
        }
        None => all.push(rec),
    }
    write_list(&mut c.s, &Store::Tasks.key(), all);
    c.changed("task");
    Ok(true)
}

/// `internalSaveTaskList`: last-writer-wins.
fn list_save(c: &mut Call, rec: Option<&Jv>, tomb: f64) -> R<bool> {
    let id = get(rec, "id")?.cloned();
    let at = c.f.ts(get(rec, "updatedAt")?);
    if tomb > 0.0 && tomb >= at {
        return Ok(false);
    }
    let rec = rec.cloned().unwrap_or_else(undef);
    let mut all = task_store(c, Store::Lists);
    match find(&all, "id", id.as_ref())? {
        Some(i) => {
            if c.f.ts(get(Some(&all[i]), "updatedAt")?) >= at {
                return Ok(false);
            }
            all[i] = rec;
        }
        None => all.push(rec),
    }
    write_list(&mut c.s, &Store::Lists.key(), all);
    c.changed("task_list");
    Ok(true)
}

/// `internalRemoveTask` / `internalRemoveTaskList`.
fn store_remove(c: &mut Call, st: Store, id: Option<&Jv>) -> R<bool> {
    let all = task_store(c, st);
    let kept = keep_others(&all, "id", id)?;
    if kept.len() == all.len() {
        return Ok(false);
    }
    write_list(&mut c.s, &st.key(), kept);
    c.changed(st.pot());
    Ok(true)
}

/// `sameJson(a, b)`: member order and `undefined` members do not count.
fn same_json(a: &Jv, b: &Jv) -> bool {
    fn norm(v: &Jv) -> Jv {
        match v {
            Jv::Arr(a) => Jv::Arr(a.iter().map(norm).collect()),
            Jv::Obj(o) if !super::js::is_undef(v) => {
                let mut ks: Vec<(&str, &Jv)> = o.iter().filter(|(_, x)| !super::js::is_undef(x)).collect();
                ks.sort_by(|x, y| x.0.encode_utf16().cmp(y.0.encode_utf16()));
                Jv::Arr(ks.into_iter().map(|(k, x)| Jv::Arr(vec![Jv::s(k), norm(x)])).collect())
            }
            x => x.clone(),
        }
    }
    store::stringify(&norm(a)) == store::stringify(&norm(b))
}

// ── the replica merge (2944 e9) ─────────────────────────────────────────────

/// `normCompleted(cd)`: a list of dates counted, an object as it is, else `{}`.
fn norm_completed(cd: Option<&Jv>) -> Jv {
    match def(cd) {
        Some(Jv::Arr(list)) => {
            let mut map = JsObject::new();
            for d in list {
                if let Jv::Str(s) = d {
                    let k = String::from_utf16_lossy(s);
                    let cur = def(map.get(&k)).cloned().filter(|x| !matches!(x, Jv::Null)).unwrap_or(Jv::Num(0.0));
                    put(&mut map, &k, super::tasks::js_add(Some(&cur), Some(&Jv::Num(1.0))));
                }
            }
            Jv::Obj(map)
        }
        Some(x @ Jv::Obj(_)) => x.clone(),
        _ => Jv::Obj(JsObject::new()),
    }
}

/// `occTime(t, date)`: when this replica last changed the date's state.
fn occ_time(f: &mut Facts, t: &Jv, date: &str) -> R<f64> {
    let stamps = get(Some(t), "occStamps")?;
    if !truthy(stamps) {
        let done = index(Some(&norm_completed(get(Some(t), "completedDates")?)), date)?;
        let carries = super::js::gt(Some(&done.filter(|x| !matches!(x, Jv::Null)).unwrap_or(Jv::Num(0.0))), Some(&Jv::Num(0.0)))
            || truthy(opt_index(get(Some(t), "snoozedDates")?, date)?.as_ref());
        return Ok(if carries { f.ts(get(Some(t), "updatedAt")?) } else { 0.0 });
    }
    Ok(f.ts(index(stamps, date)?.as_ref()))
}

/// `v ?? {}`.
fn or_empty(v: Option<&Jv>) -> Jv {
    match def(v) {
        None | Some(Jv::Null) => Jv::Obj(JsObject::new()),
        Some(x) => x.clone(),
    }
}

/// `Object.keys` of each truthy map, once each, in order.
fn keys_of(maps: &[Option<&Jv>]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for m in maps {
        if !truthy(*m) {
            continue;
        }
        for (k, _) in entries(*m) {
            if !out.contains(&k) {
                out.push(k);
            }
        }
    }
    out
}

/// `mergeTaskReplicas(local, incoming)`.
fn merge_task(f: &mut Facts, local: Option<&Jv>, incoming: Option<&Jv>) -> R<Jv> {
    let incoming_newer = f.ts(get(incoming, "updatedAt")?) > f.ts(get(local, "updatedAt")?);
    let (newer, older) = if incoming_newer { (incoming, local) } else { (local, incoming) };
    let newer = newer.cloned().unwrap_or_else(undef);
    let older = older.cloned().unwrap_or_else(undef);
    let mut out = super::past::later_cut(newer.clone(), Some(&older)).spread();

    // The per-date state.
    let nc = norm_completed(get(Some(&newer), "completedDates")?);
    let oc = norm_completed(get(Some(&older), "completedDates")?);
    let ns = or_empty(get(Some(&newer), "snoozedDates")?);
    let os = or_empty(get(Some(&older), "snoozedDates")?);
    let nx = or_empty(get(Some(&newer), "cancelledDates")?);
    let ox = or_empty(get(Some(&older), "cancelledDates")?);
    let n_st = get(Some(&newer), "occStamps")?.cloned();
    let o_st = get(Some(&older), "occStamps")?.cloned();
    let (mut completed, mut snoozed, mut cancelled, mut stamps) = (JsObject::new(), JsObject::new(), JsObject::new(), JsObject::new());
    for date in keys_of(&[Some(&nc), Some(&oc), Some(&ns), Some(&os), Some(&nx), Some(&ox), n_st.as_ref(), o_st.as_ref()]) {
        let from_older = occ_time(f, &older, &date)? > occ_time(f, &newer, &date)?;
        let (cm, sm, xm) = if from_older { (&oc, &os, &ox) } else { (&nc, &ns, &nx) };
        let cv = index(Some(cm), &date)?;
        let sv = index(Some(sm), &date)?;
        let xv = index(Some(xm), &date)?;
        if truthy(cv.as_ref()) && super::js::gt(cv.as_ref(), Some(&Jv::Num(0.0))) {
            put(&mut completed, &date, cv.unwrap());
        }
        if truthy(sv.as_ref()) {
            put(&mut snoozed, &date, sv.unwrap());
        }
        if let Some(x @ Jv::Str(s)) = &xv {
            if !s.is_empty() {
                put(&mut cancelled, &date, x.clone());
            }
        }
        let a = opt_index(n_st.as_ref(), &date)?;
        let b = opt_index(o_st.as_ref(), &date)?;
        let stamp = if truthy(a.as_ref()) && truthy(b.as_ref()) {
            if f.ts(a.as_ref()) >= f.ts(b.as_ref()) {
                a
            } else {
                b
            }
        } else {
            match a {
                None | Some(Jv::Null) => b,
                x => x,
            }
        };
        if truthy(stamp.as_ref()) {
            put(&mut stamps, &date, stamp.unwrap());
        }
    }
    let has_stamps = truthy(n_st.as_ref()) || truthy(o_st.as_ref());
    let mut place = |k: &str, m: JsObject<Jv>, keep: bool| {
        if keep && m.len() > 0 {
            out.set(k, Jv::Obj(m));
        } else {
            out.remove(k);
        }
    };
    place("completedDates", completed, true);
    place("snoozedDates", snoozed, true);
    place("cancelledDates", cancelled, true);
    place("occStamps", stamps, has_stamps);

    // The members.
    let newer_ts = f.ts(get(Some(&newer), "updatedAt")?);
    if let Some(members) = merge_member_lists(f, get(Some(&newer), "invitedMembers")?, get(Some(&older), "invitedMembers")?, newer_ts)? {
        if truthy(Some(&members)) {
            out.set("invitedMembers", members);
        }
    }

    // 3300n: the cancel marks, and the fields that follow them.
    if let Some(marks) = merge_cancel_marks(f, get(Some(&newer), "cancelMarks")?, get(Some(&older), "cancelMarks")?) {
        out.set("cancelMarks", Jv::Obj(marks.clone()));
        let mut derived = Jv::Obj(out);
        for (k, mark) in marks.iter() {
            derived = cancel_mark_applied(&derived, k, Some(mark))?;
        }
        return super::task_together::settled(&derived);
    }
    // 6659l: a foreign done comes without a newer master stamp — the merged
    // people say whether the task is finished.
    super::task_together::settled(&Jv::Obj(out))
}

/// `mergeMemberLists(newer, older, newerTaskTs)`; `None` = `undefined`.
fn merge_member_lists(f: &mut Facts, newer: Option<&Jv>, older: Option<&Jv>, newer_ts: f64) -> R<Option<Jv>> {
    // `if (!newer || newer.length === 0) return newer;` — then `newer.map`.
    let newer = match def(newer) {
        None => return Ok(None),
        Some(x) if !x.truthy() => return Ok(Some(x.clone())),
        Some(Jv::Arr(a)) if a.is_empty() => return Ok(Some(Jv::Arr(Vec::new()))),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(type_error("newer.map is not a function")),
    };
    let older: Vec<Jv> = match def(older) {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(type_error("(older ?? []).map is not a function")),
    };
    // `new Map(older.map(m => [m.deviceId, m]))`: the last entry of an id wins.
    let mut by_id: Vec<(Jv, Jv)> = Vec::new();
    for o in &older {
        let id = or_undef(get(Some(o), "deviceId")?.cloned());
        match by_id.iter_mut().find(|(k, _)| same_value_zero(k, &id)) {
            Some(slot) => slot.1 = o.clone(),
            None => by_id.push((id, o.clone())),
        }
    }
    let mut out = Vec::with_capacity(newer.len());
    let mut have = Vec::new();
    for m in &newer {
        let id = or_undef(get(Some(m), "deviceId")?.cloned());
        match by_id.iter().find(|(k, _)| same_value_zero(k, &id)) {
            Some((_, o)) => {
                let o = o.clone();
                out.push(merge_member(f, Some(m), Some(&o))?);
            }
            None => out.push(m.clone()),
        }
        have.push(id);
    }
    for o in &older {
        let id = or_undef(get(Some(o), "deviceId")?.cloned());
        if have.iter().any(|k| same_value_zero(k, &id)) {
            continue;
        }
        if f.ts(get(Some(o), "updatedAt")?) > newer_ts {
            out.push(o.clone());
        }
    }
    Ok(Some(Jv::Arr(out)))
}

/// `mergeMemberReplicas(x, y)`: one member entry's two replicas.
fn merge_member(f: &mut Facts, x: Option<&Jv>, y: Option<&Jv>) -> R<Jv> {
    let y_newer = f.ts(get(y, "updatedAt")?) > f.ts(get(x, "updatedAt")?);
    let (base, other) = if y_newer { (y, x) } else { (x, y) };
    let base = base.cloned().unwrap_or_else(undef);
    let other = other.cloned().unwrap_or_else(undef);
    let mut approved = spread_or_empty(get(Some(&base), "approvedDates")?);
    for (k, v) in entries(Some(&or_empty(get(Some(&other), "approvedDates")?))) {
        let cur = def(approved.get(&k)).cloned();
        if !truthy(cur.as_ref()) || f.ts(Some(&v)) > f.ts(cur.as_ref()) {
            put(&mut approved, &k, v);
        }
    }
    let mut pending = spread_or_empty(get(Some(&base), "pendingApprovals")?);
    let base_ts = f.ts(get(Some(&base), "updatedAt")?);
    for (k, v) in entries(Some(&or_empty(get(Some(&other), "pendingApprovals")?))) {
        let reported = f.ts(get(Some(&v), "reportedAt")?);
        match def(pending.get(&k)).cloned() {
            Some(cur) if cur.truthy() => {
                if reported > f.ts(get(Some(&cur), "reportedAt")?) {
                    put(&mut pending, &k, v);
                }
            }
            _ => {
                if reported > base_ts {
                    put(&mut pending, &k, v);
                }
            }
        }
    }
    let pending_keys: Vec<String> = pending.iter().map(|(k, _)| k.to_string()).collect();
    for k in pending_keys {
        let ap = def(approved.get(&k)).cloned();
        if truthy(ap.as_ref()) {
            let rep = pending.get(&k).cloned();
            if f.ts(ap.as_ref()) >= f.ts(get(rep.as_ref(), "reportedAt")?) {
                pending.remove(&k);
            }
        }
    }
    let occurrences = merge_marks(f, get(Some(&base), "occurrences")?, get(Some(&other), "occurrences")?)?;
    let mut out = base.spread();
    if pending.len() > 0 {
        out.set("pendingApprovals", Jv::Obj(pending));
    } else {
        out.remove("pendingApprovals");
    }
    if approved.len() > 0 {
        out.set("approvedDates", Jv::Obj(approved));
    } else {
        out.remove("approvedDates");
    }
    match occurrences {
        Some(o) => out.set("occurrences", o),
        None => {
            out.remove("occurrences");
        }
    }
    Ok(Jv::Obj(out))
}

/// `typeof v === "object"` of a value that is not `null`.
fn is_object(v: Option<&Jv>) -> bool {
    matches!(def(v), Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

/// `mergeOccurrenceMarks(a, b)`: per key, the later `updatedAt` wins.
fn merge_marks(f: &mut Facts, a: Option<&Jv>, b: Option<&Jv>) -> R<Option<Jv>> {
    if !truthy(a) && !truthy(b) {
        return Ok(None);
    }
    let mut out = spread_or_empty(a);
    for (k, v) in entries(Some(&or_empty(b))) {
        if !v.truthy() || !is_object(Some(&v)) {
            continue;
        }
        let prev = def(out.get(&k)).cloned();
        if !truthy(prev.as_ref()) || !is_object(prev.as_ref()) || f.ts(get(Some(&v), "updatedAt")?) > f.ts(get(prev.as_ref(), "updatedAt")?) {
            put(&mut out, &k, v);
        }
    }
    Ok(if out.len() > 0 { Some(Jv::Obj(out)) } else { None })
}

/// `mergeCancelMarks(a, b)`: per key the later `at`; a mark without a
/// readable `at` never wins.
fn merge_cancel_marks(f: &mut Facts, a: Option<&Jv>, b: Option<&Jv>) -> Option<JsObject<Jv>> {
    if !truthy(a) && !truthy(b) {
        return None;
    }
    let mut out: JsObject<Jv> = JsObject::new();
    for src in [a, b] {
        for (k, v) in entries(Some(&or_empty(src))) {
            if !v.truthy() || !is_object(Some(&v)) {
                continue;
            }
            let at = f.parse(&to_str(v.get("at")));
            if !at.is_finite() {
                continue;
            }
            let prev = out.get(&k).cloned();
            let wins = match &prev {
                None => true,
                Some(p) => at > f.parse(&to_str(p.get("at"))),
            };
            if wins {
                put(&mut out, &k, v);
            }
        }
    }
    if out.len() > 0 {
        Some(out)
    } else {
        None
    }
}
