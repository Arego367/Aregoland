//! Card 5's received tasks and lists (N2, 3897r, part 2 third piece; card 5
//! 5.41, 5.60, 817b, 817g, 1967f, 2944 e5/e7/e8, 3005, 3005x, P16): what
//! other members send into the task store, on the tasks part's session.
//!
//! * A task invite (`applyReceivedInvite`): a task deleted here comes back only
//!   when the invite is younger than the deletion note AND carries my entry
//!   fresh — a re-invite that saw my leave; a kept private copy stays private
//!   against a late invite; on an approval task nobody but the creator's
//!   account brings a done or a report, and the duty is never stripped; on an
//!   established task only the creator's account says who is in and what it
//!   says, its creator stays; my entry is found account-wide; my ticks, my
//!   snooze and my done day stay mine.
//! * A withdrawal only from the creator's account on the line (1967f); keeping
//!   a withdrawn task makes it a private copy, deleting it leaves a deletion
//!   note; a leave takes every entry of the person out (P16).
//! * Lists: a withdrawal, keeping (the items private too) or deleting it with
//!   its items, the members (who left the list leaves its items, an unshared
//!   list makes them private), a list invite with its items — the title and
//!   the members of an established list only from the stored owner's account.
//!
//! What only the web holds comes in with the call: my device id and the own
//! devices (`own`), the deletion notes of the distributor (`tomb`, `tombs`;
//! the core answers `tombMark` / `tombClear` for the adapter to write); whether
//! a device is the line's person and `Date.parse` of a stamp are asked with
//! `{need}`. A call that throws writes nothing.

use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv, U16};
use crate::viewmodel::CoreError;

use super::js::{array_or_empty, def, get, iterate_or_empty, or_undef, same, same_value_zero, to_str, truthy, undef};
use super::tasks::{entries, is_invited, obj, position, set, spread_or_empty, Session};

type R<T> = Result<T, CoreError>;

/// `new Set(ids).has(id)` (SameValueZero).
fn has(ids: &[Jv], id: Option<&Jv>) -> bool {
    let id = or_undef(id.cloned());
    ids.iter().any(|o| same_value_zero(o, &id))
}

/// `[myDeviceId, ...ownDeviceIds()]`.
fn my_ids(me: Option<&Jv>, own: &[Jv]) -> Vec<Jv> {
    let mut v = vec![or_undef(me.cloned())];
    v.extend(own.iter().cloned());
    v
}

/// `v?.length` truthy — a non-empty array or string, a member `length` else.
fn has_length(v: Option<&Jv>) -> R<bool> {
    Ok(match def(v) {
        None | Some(Jv::Null) => false,
        Some(Jv::Arr(a)) => !a.is_empty(),
        Some(Jv::Str(s)) => !s.is_empty(),
        Some(x) => truthy(get(Some(x), "length")?),
    })
}

/// `arrivedAsOf(item)`: a non-empty string, else `undefined`.
fn arrived_as(item: Option<&Jv>) -> R<Option<Jv>> {
    match def(item) {
        None | Some(Jv::Null) => Ok(None),
        Some(x) => Ok(match get(Some(x), "arrivedAs")? {
            Some(Jv::Str(s)) if !s.is_empty() => Some(Jv::Str(s.clone())),
            _ => None,
        }),
    }
}

/// A JavaScript `Map` keyed by SameValueZero, in insertion order.
#[derive(Default)]
struct JsMap(Vec<(Jv, Jv)>);

impl JsMap {
    fn at(&self, k: &Jv) -> Option<usize> {
        self.0.iter().position(|(x, _)| same_value_zero(x, k))
    }
    fn get(&self, k: &Jv) -> Option<&Jv> {
        self.at(k).map(|i| &self.0[i].1)
    }
    fn set(&mut self, k: Jv, v: Jv) {
        match self.at(&k) {
            Some(i) => self.0[i].1 = v,
            None => self.0.push((k, v)),
        }
    }
}

const OCC_STATUSES: [&str; 3] = ["open", "done", "snoozed"];

/// `/^\d{4}-\d{2}-\d{2}$/`.
fn is_date_key(k: &str) -> bool {
    let b = k.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// `typeof v === 'object' && v !== null` (arrays too).
fn is_object(v: Option<&Jv>) -> bool {
    matches!(def(v), Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

/// `sanitizeOccurrenceMarks(raw)` (3005): the received per-occurrence marks
/// put to their form; a broken mark falls away, nothing whole left → `undefined`.
pub fn sanitize_marks(raw: Option<&Jv>) -> R<Option<Jv>> {
    let Some(Jv::Obj(_)) = def(raw) else { return Ok(None) };
    let mut out = JsObject::new();
    for (date, v) in entries(raw) {
        if !is_date_key(&date) || !matches!(def(Some(&v)), Some(Jv::Obj(_))) {
            continue;
        }
        let status = get(Some(&v), "status")?.cloned();
        if !OCC_STATUSES.iter().any(|s| status.as_ref().is_some_and(|x| x.is_str(s))) || !matches!(get(Some(&v), "updatedAt")?, Some(Jv::Str(_))) {
            continue;
        }
        let mut m = JsObject::new();
        set(&mut m, "status", status);
        set(&mut m, "updatedAt", get(Some(&v), "updatedAt")?.cloned());
        if let Some(Jv::Str(u)) = get(Some(&v), "snoozedUntil")? {
            m.set("snoozedUntil", Jv::Str(u.clone()));
        }
        out.set(&date, Jv::Obj(m));
    }
    Ok(if out.is_empty() { None } else { Some(Jv::Obj(out)) })
}

impl<'a> Session<'a> {
    /// `Date.parse(v)`.
    fn ms(&mut self, v: Option<&Jv>) -> f64 {
        let t = to_str(v);
        self.clock.parse(&t)
    }

    /// `v ? Date.parse(v) || 0 : 0`.
    fn ms_or0(&mut self, v: Option<&Jv>) -> f64 {
        if !truthy(v) {
            return 0.0;
        }
        let p = self.ms(v);
        if p.is_nan() || p == 0.0 { 0.0 } else { p }
    }

    /// `v ? Date.parse(v) : 0`.
    fn ms_if(&mut self, v: Option<&Jv>) -> f64 {
        if truthy(v) { self.ms(v) } else { 0.0 }
    }

    /// `mergePendingApprovals(a, b)` (11.24): per day, the newer report wins;
    /// a broken report from a peer is dropped (3005).
    fn merge_pending(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> R<Option<Jv>> {
        if !truthy(a) && !truthy(b) {
            return Ok(None);
        }
        let mut out = spread_or_empty(a);
        for (k, v) in entries(b) {
            if !truthy(Some(&v)) || !is_object(Some(&v)) || !matches!(get(Some(&v), "reportedAt")?, Some(Jv::Str(_))) {
                continue;
            }
            let prev = out.get(&k).cloned();
            let take = if !truthy(prev.as_ref()) || !is_object(prev.as_ref()) {
                true
            } else {
                let x = self.ms(get(Some(&v), "reportedAt")?);
                let y = self.ms(get(prev.as_ref(), "reportedAt")?);
                x > y
            };
            if take {
                out.set(&k, v);
            }
        }
        Ok(if out.is_empty() { None } else { Some(Jv::Obj(out)) })
    }

    /// `mergeApprovedDates(a, b)` (11.24): per day, the later confirmation wins.
    fn merge_approved(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> R<Option<Jv>> {
        if !truthy(a) && !truthy(b) {
            return Ok(None);
        }
        let mut out = spread_or_empty(a);
        for (k, v) in entries(b) {
            let prev = out.get(&k).cloned();
            let take = !truthy(prev.as_ref()) || {
                let x = self.ms(Some(&v));
                let y = self.ms(prev.as_ref());
                x > y
            };
            if take {
                out.set(&k, v);
            }
        }
        Ok(if out.is_empty() { None } else { Some(Jv::Obj(out)) })
    }

    /// `mergeOccurrenceMarks(a, b)` (`tasks-sync.ts`, 2944 e6): per key, the
    /// newer mark wins; a broken one neither breaks the merge nor wins.
    fn merge_marks(&mut self, a: Option<&Jv>, b: Option<&Jv>) -> R<Option<Jv>> {
        if !truthy(a) && !truthy(b) {
            return Ok(None);
        }
        let mut out = spread_or_empty(a);
        for (k, v) in entries(b) {
            if !truthy(Some(&v)) || !is_object(Some(&v)) {
                continue;
            }
            let prev = out.get(&k).cloned();
            let take = if !truthy(prev.as_ref()) || !is_object(prev.as_ref()) {
                true
            } else {
                let x = self.ms_or0(get(Some(&v), "updatedAt")?);
                let y = self.ms_or0(get(prev.as_ref(), "updatedAt")?);
                x > y
            };
            if take {
                out.set(&k, v);
            }
        }
        Ok(if out.is_empty() { None } else { Some(Jv::Obj(out)) })
    }

    fn tomb_clear(&mut self, pot: &str, id: Option<&Jv>) {
        self.effect("tombClear", vec![("pot", Jv::s(pot)), ("id", or_undef(id.cloned()))]);
    }

    /// `establishedTaskOwner(taskId, claimedOwner, myDeviceId)`.
    pub fn established_owner(&mut self, task_id: Option<&Jv>, claimed: Option<&Jv>, me: Option<&Jv>) -> R<Option<Jv>> {
        let all = self.load()?;
        Ok(match position(&all, task_id)? {
            Some(i) => match get(Some(&all[i]), "invitedBy")? {
                Some(Jv::Null) | None => me.cloned(),
                Some(x) => Some(x.clone()),
            },
            None => claimed.cloned(),
        })
    }

    /// `applyReceivedInvite(incoming, myDeviceId, myName, senderDeviceId,
    /// senderIsOwner)`; `tomb` is the task's deletion note here (0: none).
    /// The second value: the note was cleared.
    ///
    /// `viewer` (4115t): the packet came to me as a group member who may only
    /// look at it. Unless the task carries me as a member after all, I get no
    /// entry of my own (nothing of mine to tick or report) and the task keeps
    /// the mark `viewer`; invited again, the mark goes.
    pub fn received_invite(&mut self, incoming: Option<&Jv>, me: Option<&Jv>, name: Option<&Jv>, sender: Option<&Jv>, sio: bool, own: &[Jv], tomb: f64, viewer: bool) -> R<(Option<Jv>, bool)> {
        let inc_id = get(incoming, "id")?.cloned();
        let rec_ts = self.ms_or0(get(incoming, "updatedAt")?);
        // A task deleted here: a late invite never brings it back (resurrection).
        if tomb > 0.0 && tomb >= rec_ts {
            return Ok((None, false));
        }
        let ids = my_ids(me, own);
        if tomb > 0.0 {
            let mut mine = None;
            for m in array_or_empty(get(incoming, "invitedMembers")?, "(intermediate value).find")?.iter() {
                if has(&ids, get(Some(m), "deviceId")?) {
                    mine = Some(m.clone());
                    break;
                }
            }
            let my_ts = match &mine {
                Some(m) => self.ms_or0(get(Some(m), "updatedAt")?),
                None => 0.0,
            };
            if my_ts <= tomb {
                return Ok((None, false));
            }
            self.tomb_clear("task", inc_id.as_ref());
        }
        let cleared = tomb > 0.0;

        let mut all = self.load()?;
        let idx = position(&all, inc_id.as_ref())?;
        let stamp = self.now_iso();
        let existing = idx.map(|i| all[i].clone());
        let ex = existing.as_ref();

        // 817b: a kept private copy stays private against a late invite.
        let decoupled_ts = match ex {
            Some(e) => self.ms_or0(get(Some(e), "updatedAt")?),
            None => 0.0,
        };
        if let Some(e) = ex {
            if !truthy(get(Some(e), "invitedBy")?) && !has_length(get(Some(e), "invitedMembers")?)? && rec_ts <= decoupled_ts {
                return Ok((Some(e.clone()), cleared));
            }
        }

        let was_approval = match ex {
            Some(e) => truthy(get(Some(e), "requiresApproval")?),
            None => false,
        };
        let is_approval = was_approval || truthy(get(incoming, "requiresApproval")?);
        let guard = is_approval && !sio;

        let mut map = JsMap::default();
        if let Some(e) = ex {
            for m in iterate_or_empty(get(Some(e), "invitedMembers")?)? {
                map.set(or_undef(get(Some(&m), "deviceId")?.cloned()), m.clone());
            }
        }
        let foreign_relay = ex.is_some() && !sio;
        for m in iterate_or_empty(get(incoming, "invitedMembers")?)? {
            let dev = or_undef(get(Some(&m), "deviceId")?.cloned());
            let local = map.get(&dev).cloned();
            if foreign_relay && (!truthy(local.as_ref()) || !same(Some(&dev), sender)) {
                continue;
            }
            let base = if guard && (get(Some(&m), "status")?.is_some_and(|s| s.is_str("done")) || truthy(get(Some(&m), "pendingApproval")?)) {
                match &local {
                    Some(l) if !matches!(l, Jv::Null) && !super::js::is_undef(l) => l.clone(),
                    _ => obj(vec![
                        ("deviceId", dev.clone()),
                        ("name", or_undef(get(Some(&m), "name")?.cloned())),
                        ("status", Jv::s("open")),
                        ("updatedAt", or_undef(get(Some(&m), "updatedAt")?.cloned())),
                    ]),
                }
            } else {
                let newer = match &local {
                    None => true,
                    Some(l) => {
                        let x = self.ms(get(Some(&m), "updatedAt")?);
                        let y = self.ms(get(Some(l), "updatedAt")?);
                        x > y
                    }
                };
                if newer { m.clone() } else { local.clone().unwrap() }
            };
            let lp = match &local { Some(l) => get(Some(l), "pendingApprovals")?.cloned(), None => None };
            let la = match &local { Some(l) => get(Some(l), "approvedDates")?.cloned(), None => None };
            let lo = match &local { Some(l) => get(Some(l), "occurrences")?.cloned(), None => None };
            let pending = if guard { lp } else { self.merge_pending(lp.as_ref(), get(Some(&m), "pendingApprovals")?)? };
            let approved = if sio { self.merge_approved(la.as_ref(), get(Some(&m), "approvedDates")?)? } else { la };
            let occs = if guard { lo } else {
                let clean = sanitize_marks(get(Some(&m), "occurrences")?)?;
                self.merge_marks(lo.as_ref(), clean.as_ref())?
            };
            let mut entry = base.spread();
            set(&mut entry, "pendingApprovals", pending);
            set(&mut entry, "approvedDates", approved);
            if truthy(occs.as_ref()) {
                set(&mut entry, "occurrences", occs);
            } else {
                entry.remove("occurrences");
            }
            map.set(dev, Jv::Obj(entry));
        }
        // 2944 e8: an entry the creator's newer state no longer carries was taken out.
        if ex.is_some() && sio {
            if let Some(Jv::Arr(carried_list)) = get(incoming, "invitedMembers")? {
                let mut carried = Vec::new();
                for m in carried_list.clone() {
                    carried.push(or_undef(get(Some(&m), "deviceId")?.cloned()));
                }
                let inc_stamp = rec_ts;
                let mut keep = Vec::new();
                for (id, m) in std::mem::take(&mut map.0) {
                    if has(&carried, Some(&id)) || has(&ids, Some(&id)) {
                        keep.push((id, m));
                        continue;
                    }
                    let t = self.ms_or0(get(Some(&m), "updatedAt")?);
                    if t > inc_stamp {
                        keep.push((id, m));
                    }
                }
                map.0 = keep;
            }
        }
        // 4115t: only to look at — none of my entries stays (the owner may have
        // moved me from the invited to the viewers).
        let mut looks = viewer;
        if viewer {
            for m in iterate_or_empty(get(incoming, "invitedMembers")?)? {
                if has(&ids, get(Some(&m), "deviceId")?) {
                    looks = false;
                    break;
                }
            }
        }
        // 6894: an entry of a list I am in is mine to do — its author's device
        // may not know yet that I joined.
        if looks {
            let list_id = get(incoming, "listId")?;
            let lists = self.load_lists();
            if let Some(i) = if truthy(list_id) { position(&lists, list_id)? } else { None } {
                let by = get(Some(&lists[i]), "invitedBy")?;
                let mut inside = false;
                for m in iterate_or_empty(get(Some(&lists[i]), "invitedMembers")?)? {
                    inside = inside || has(&ids, get(Some(&m), "deviceId")?);
                }
                if inside && (!truthy(by) || has(&ids, by)) {
                    looks = false;
                }
            }
        }
        if looks {
            map.0.retain(|(id, _)| !has(&ids, Some(id)));
        }
        // 2944 e5: my entry account-wide.
        let me_v = or_undef(me.cloned());
        let mut own_key = if looks {
            None
        } else if map.at(&me_v).is_some() {
            Some(me_v.clone())
        } else {
            map.0.iter().map(|(k, _)| k.clone()).find(|k| has(&ids, Some(k)))
        };
        if !looks && !truthy(own_key.as_ref()) {
            own_key = Some(me_v.clone());
            map.set(me_v.clone(), obj(vec![("deviceId", me_v.clone()), ("name", or_undef(name.cloned())), ("status", Jv::s("open")), ("updatedAt", stamp.clone())]));
        }
        let members: Vec<Jv> = map.0.iter().map(|(_, m)| m.clone()).collect();
        let own_member = own_key.as_ref().and_then(|k| map.get(k)).cloned().unwrap_or_else(undef);
        let own_status = if looks { None } else { get(Some(&own_member), "status")?.cloned() };

        let ex_ts = match ex { Some(e) => self.ms_if(get(Some(e), "updatedAt")?), None => 0.0 };
        let in_ts = self.ms_if(get(incoming, "updatedAt")?);
        let content = match ex {
            Some(e) if foreign_relay || ex_ts >= in_ts => e.clone(),
            _ => or_undef(def(incoming).cloned()),
        };
        let invited_by = match ex {
            Some(e) if !sio => get(Some(e), "invitedBy")?.cloned(),
            _ => match get(incoming, "invitedBy")? {
                None | Some(Jv::Null) => sender.cloned(),
                Some(x) => Some(x.clone()),
            },
        };
        let requires = match ex {
            Some(e) if was_approval && !sio => get(Some(e), "requiresApproval")?.cloned(),
            _ => get(Some(&content), "requiresApproval")?.cloned(),
        };
        let recurring = truthy(get(Some(&content), "recurrence")?);
        let own_snoozed = if own_status.as_ref().is_some_and(|s| s.is_str("snoozed")) {
            match ex { Some(e) => get(Some(e), "snoozedUntil")?.cloned(), None => None }
        } else {
            None
        };
        let mut merged = content.spread();
        merged.set("invitedMembers", Jv::Arr(members));
        set(&mut merged, "invitedBy", invited_by);
        set(&mut merged, "requiresApproval", requires);
        // A viewer sees the task's own state (its owner's), having none.
        set(&mut merged, "status", if recurring || looks { get(Some(&content), "status")?.cloned() } else { own_status.clone() });
        set(&mut merged, "snoozedUntil", if recurring { get(Some(&content), "snoozedUntil")?.cloned() } else { own_snoozed });
        let completed_at = if recurring {
            get(Some(&content), "completedAt")?.cloned()
        } else if own_status.as_ref().is_some_and(|s| s.is_str("done")) {
            match ex.map(|e| get(Some(e), "completedAt")).transpose()?.flatten() {
                Some(x) if !matches!(x, Jv::Null) => Some(x.clone()),
                _ => get(Some(&content), "completedAt")?.cloned(),
            }
        } else {
            None
        };
        set(&mut merged, "completedAt", completed_at);
        for k in ["completedDates", "snoozedDates", "occStamps"] {
            let v = match ex { Some(e) => get(Some(e), k)?.cloned(), None => None };
            set(&mut merged, k, v);
        }
        let updated = match get(Some(&content), "updatedAt")? {
            None | Some(Jv::Null) => stamp,
            Some(x) => x.clone(),
        };
        merged.set("updatedAt", updated);
        // 3005x: the own identity the task arrived under, recorded on first receipt.
        let arrived = match ex { Some(e) => arrived_as(Some(e))?, None => me.cloned() };
        if truthy(arrived.as_ref()) {
            set(&mut merged, "arrivedAs", arrived);
        } else {
            merged.remove("arrivedAs");
        }
        // 7048: from which day a series stands is each person's own.
        match super::past::cut_of(ex) {
            Some(cut) => merged.set("pastCut", cut),
            None => {
                merged.remove("pastCut");
            }
        }
        merged.remove("viewer");
        if looks {
            merged.set("viewer", Jv::Bool(true));
        }
        // 6659l: „Eine Person reicht" — on, off, and what its people did.
        let now = self.now_iso();
        let merged = super::task_together::switched(ex, &Jv::Obj(merged), me, own, &now)?;
        match idx {
            Some(i) => all[i] = merged.clone(),
            None => all.push(merged.clone()),
        }
        self.save(&all);
        self.schedule(&merged);
        Ok((Some(merged), cleared))
    }

    /// `applyRemoteInviteRevoke(taskId, line, origin, deletedAtMs)` (817g,
    /// 1967f): only the stored creator's account on this line withdraws.
    pub fn invite_revoke(&mut self, task_id: Option<&Jv>, origin: Option<&Jv>, at: Option<&Jv>) -> R<bool> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(false) };
        let target = all[idx].clone();
        let by = get(Some(&target), "invitedBy")?.cloned();
        if !truthy(by.as_ref()) || !self.clock.proven(&to_str(by.as_ref())) {
            return Ok(false);
        }
        let rev = get(Some(&target), "revoked")?.cloned();
        if truthy(rev.as_ref()) && same(get(rev.as_ref(), "origin")?, origin) {
            return Ok(true);
        }
        let mut next = target.spread();
        next.set("revoked", obj(vec![("origin", or_undef(origin.cloned())), ("at", or_undef(at.cloned()))]));
        next.set("updatedAt", self.now_iso());
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        Ok(true)
    }

    /// `keepRevokedTask(taskId)`: a private, decoupled copy (817g).
    pub fn keep_revoked(&mut self, task_id: Option<&Jv>) -> R<()> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(()) };
        if !truthy(get(Some(&all[idx]), "revoked")?) {
            return Ok(());
        }
        let before = all[idx].clone();
        let mut next = before.spread();
        next.set("updatedAt", self.now_iso());
        for k in ["revoked", "invitedMembers", "invitedBy", "requiresApproval", "viewer"] {
            next.remove(k);
        }
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        // Private now — the approval photos of the shared task go (2944 e12).
        if truthy(get(Some(&before), "requiresApproval")?) || is_invited(Some(&before))? {
            self.effect("photos", vec![("id", or_undef(get(Some(&before), "id")?.cloned()))]);
        }
        Ok(())
    }

    /// `deleteRevokedTask(taskId)`: gone here, with a deletion note against a
    /// late invite; no message to the members.
    pub fn delete_revoked(&mut self, task_id: Option<&Jv>) -> R<()> {
        let all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(()) };
        if !truthy(get(Some(&all[idx]), "revoked")?) {
            return Ok(());
        }
        if truthy(task_id) {
            let now = Jv::Num(self.now_ms());
            self.effect("tombMark", vec![("pot", Jv::s("task")), ("id", or_undef(task_id.cloned())), ("at", now)]);
        }
        self.remove(task_id, false)
    }

    /// `applyRemoteInviteDecline(taskId, deviceId, updatedAt, line, tomb)`:
    /// the person left — every entry of hers goes, the freshest decides (P16).
    /// The answer names what held (5314), so the receipt can tell an end state
    /// from one a later attempt may change:
    /// - `applied`: her entries went now;
    /// - `already`: none of her entries stands (an earlier decline went, its
    ///   receipt was lost) — nothing to do, ever;
    /// - `stale`: an entry of hers is as fresh or fresher than the decline —
    ///   this decline never applies;
    /// - `gone`: the task is not here and its deletion note (`tomb`, ms) stands;
    /// - `absent`: the task is not here and no note says why — it may arrive.
    pub fn invite_decline(&mut self, task_id: Option<&Jv>, device: Option<&Jv>, updated_at: Option<&Jv>, me: Option<&Jv>, own: &[Jv], tomb: f64) -> R<&'static str> {
        let mut all = self.load()?;
        let Some(idx) = position(&all, task_id)? else { return Ok(if tomb > 0.0 { "gone" } else { "absent" }) };
        let master = all[idx].clone();
        let members: Vec<Jv> = match get(Some(&master), "invitedMembers")? {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Arr(a)) => a.clone(),
            Some(_) => return Err(type_error("members.forEach is not a function")),
        };
        let hits = self.answerers(&members, device)?;
        if hits.is_empty() {
            return Ok("already");
        }
        let mut newest = f64::NEG_INFINITY;
        for i in &hits {
            let t = self.ms(get(Some(&members[*i]), "updatedAt")?);
            newest = if t.is_nan() || newest.is_nan() { f64::NAN } else { newest.max(t) };
        }
        let given = self.ms(updated_at);
        if newest >= given {
            return Ok("stale");
        }
        let remaining: Vec<Jv> = members.iter().enumerate().filter(|(i, _)| !hits.contains(i)).map(|(_, m)| m.clone()).collect();
        let ids = my_ids(me, own);
        let mut shared = false;
        for m in &remaining {
            if !has(&ids, get(Some(m), "deviceId")?) {
                shared = true;
                break;
            }
        }
        let mut next = master.spread();
        next.set("invitedMembers", if shared { Jv::Arr(remaining) } else { undef() });
        next.set("invitedBy", if shared { or_undef(get(Some(&master), "invitedBy")?.cloned()) } else { undef() });
        next.set("updatedAt", self.now_iso());
        let next = Jv::Obj(next);
        all[idx] = next.clone();
        self.save(&all);
        self.upsert(&next, "update");
        Ok("applied")
    }

    /// `getTaskListOwner(listId)`.
    pub fn list_owner(&mut self, list_id: Option<&Jv>) -> R<Option<Jv>> {
        let lists = self.load_lists();
        Ok(match position(&lists, list_id)? {
            Some(i) => get(Some(&lists[i]), "invitedBy")?.cloned(),
            None => None,
        })
    }

    /// `applyRemoteListInviteRevoke(listId, origin, deletedAtMs)` (817b); the
    /// owner check is the caller's, against `getTaskListOwner`.
    pub fn list_invite_revoke(&mut self, list_id: Option<&Jv>, origin: Option<&Jv>, at: Option<&Jv>) -> R<bool> {
        let mut stored = self.load_lists();
        let Some(idx) = position(&stored, list_id)? else { return Ok(false) };
        let list = stored[idx].clone();
        if !truthy(get(Some(&list), "invitedBy")?) {
            return Ok(false);
        }
        let rev = get(Some(&list), "revoked")?.cloned();
        if truthy(rev.as_ref()) && same(get(rev.as_ref(), "origin")?, origin) {
            return Ok(true);
        }
        let mut next = list.spread();
        next.set("revoked", obj(vec![("origin", or_undef(origin.cloned())), ("at", or_undef(at.cloned()))]));
        next.set("updatedAt", self.now_iso());
        let next = Jv::Obj(next);
        stored[idx] = next.clone();
        self.save_lists(&stored);
        self.effect("listUpsert", vec![("list", next), ("mode", Jv::s("update"))]);
        Ok(true)
    }

    /// `keepRevokedList(listId)`: the list and its items become my own.
    pub fn keep_revoked_list(&mut self, list_id: Option<&Jv>) -> R<()> {
        let mut stored = self.load_lists();
        let Some(idx) = position(&stored, list_id)? else { return Ok(()) };
        if !truthy(get(Some(&stored[idx]), "revoked")?) {
            return Ok(());
        }
        let mut next = stored[idx].spread();
        next.set("updatedAt", self.now_iso());
        for k in ["revoked", "invitedMembers", "invitedBy", "viewer"] {
            next.remove(k);
        }
        let next = Jv::Obj(next);
        stored[idx] = next.clone();
        self.save_lists(&stored);
        self.effect("listUpsert", vec![("list", next), ("mode", Jv::s("update"))]);
        let mut tasks = self.load()?;
        let mut touched = Vec::new();
        for t in tasks.iter_mut() {
            if same(get(Some(t), "listId")?, list_id) && (truthy(get(Some(t), "invitedMembers")?) || truthy(get(Some(t), "invitedBy")?)) {
                let mut o = t.spread();
                o.remove("invitedMembers");
                o.remove("invitedBy");
                o.remove("viewer");
                o.set("updatedAt", self.now_iso());
                *t = Jv::Obj(o);
                touched.push(t.clone());
            }
        }
        if !touched.is_empty() {
            self.save(&tasks);
            for t in &touched {
                self.upsert(t, "update");
            }
        }
        Ok(())
    }

    /// `deleteRevokedList(listId)`: the list and its items gone here.
    pub fn delete_revoked_list(&mut self, list_id: Option<&Jv>) -> R<()> {
        let mut items = Vec::new();
        for t in self.load()? {
            if same(get(Some(&t), "listId")?, list_id) {
                items.push(t);
            }
        }
        for t in &items {
            let id = get(Some(t), "id")?.cloned();
            self.remove(id.as_ref(), false)?;
        }
        let stored = self.load_lists();
        let mut next = Vec::new();
        for l in &stored {
            if !same(get(Some(l), "id")?, list_id) {
                next.push(l.clone());
            }
        }
        if next.len() != stored.len() {
            self.save_lists(&next);
            self.effect("listRemove", vec![("id", or_undef(list_id.cloned()))]);
        }
        Ok(())
    }

    /// `setListMembers(listId, members)`: the list's members onto its items —
    /// who left the list leaves its items, an unshared list makes them private
    /// (2944 e8); the removed get a withdrawal (`listRevoke`).
    pub fn set_list_members(&mut self, list_id: Option<&Jv>, members: Option<&Jv>, me: Option<&Jv>, own: &[Jv]) -> R<Option<Jv>> {
        let mut stored = self.load_lists();
        let Some(idx) = position(&stored, list_id)? else { return Ok(None) };
        let prev: Vec<Jv> = array_or_empty(get(Some(&stored[idx]), "invitedMembers")?, "prevMembers.map")?.to_vec();
        let list_members: Vec<Jv> = match def(members) {
            Some(Jv::Arr(a)) => a.clone(),
            Some(Jv::Null) | None => return Err(type_error("Cannot read properties of undefined (reading 'length')")),
            Some(_) => return Err(type_error("members.map is not a function")),
        };
        let stamp = self.now_iso();
        let mut meta = stored[idx].spread();
        meta.set("invitedMembers", if list_members.is_empty() { undef() } else { Jv::Arr(list_members.clone()) });
        meta.set("updatedAt", stamp.clone());
        let meta = Jv::Obj(meta);
        stored[idx] = meta.clone();
        self.save_lists(&stored);
        self.effect("listUpsert", vec![("list", meta.clone()), ("mode", Jv::s("update"))]);

        let ids = my_ids(me, own);
        let mut new_ids = Vec::new();
        for m in &list_members {
            new_ids.push(or_undef(get(Some(m), "deviceId")?.cloned()));
        }
        let mut removed = Vec::new();
        for m in &prev {
            let d = get(Some(m), "deviceId")?.cloned();
            if truthy(d.as_ref()) && !has(&new_ids, d.as_ref()) && !has(&ids, d.as_ref()) {
                removed.push(or_undef(d));
            }
        }
        if !removed.is_empty() {
            self.effect("listRevoke", vec![("list", meta.clone()), ("origin", Jv::s("removed")), ("ids", Jv::Arr(removed.clone()))]);
        }
        let mut shared = false;
        for m in &list_members {
            if !has(&ids, get(Some(m), "deviceId")?) {
                shared = true;
                break;
            }
        }
        let mut list_members_mine = false;
        for id in &new_ids {
            list_members_mine = list_members_mine || has(&ids, Some(id));
        }
        let mut tasks = self.load()?;
        let mut mutated = false;
        for t in tasks.iter_mut() {
            if !same(get(Some(t), "listId")?, list_id) {
                continue;
            }
            let mut o = t.spread();
            let mut map = JsMap::default();
            let current = iterate_or_empty(o.get("invitedMembers"))?;
            for m in &current {
                let d = or_undef(get(Some(m), "deviceId")?.cloned());
                if has(&removed, Some(&d)) {
                    mutated = true;
                    o.set("updatedAt", stamp.clone());
                    continue;
                }
                map.set(d, m.clone());
            }
            if !shared {
                let mut foreign = false;
                for m in array_or_empty(o.get("invitedMembers"), "(intermediate value).some")?.iter() {
                    if !has(&ids, get(Some(m), "deviceId")?) {
                        foreign = true;
                        break;
                    }
                }
                if foreign {
                    o.remove("invitedMembers");
                    o.remove("invitedBy");
                    o.remove("requiresApproval");
                    o.remove("viewer");
                    o.set("updatedAt", stamp.clone());
                    mutated = true;
                }
                *t = Jv::Obj(o);
                continue;
            }
            for lm in &list_members {
                let d = or_undef(get(Some(lm), "deviceId")?.cloned());
                if map.at(&d).is_none() {
                    map.set(d.clone(), obj(vec![("deviceId", d), ("name", or_undef(get(Some(lm), "name")?.cloned())), ("status", Jv::s("open")), ("updatedAt", stamp.clone())]));
                }
            }
            let next_members: Vec<Jv> = map.0.iter().map(|(_, m)| m.clone()).collect();
            let had = match def(o.get("invitedMembers")) {
                None | Some(Jv::Null) => 0,
                Some(Jv::Arr(a)) => a.len(),
                Some(Jv::Str(s)) => s.len(),
                Some(_) => usize::MAX,
            };
            // I take part from now on: what I only looked at is mine to do too (6894).
            if list_members_mine {
                o.remove("viewer");
            }
            if next_members.len() != had || same(o.get("updatedAt"), Some(&stamp)) {
                o.set("invitedMembers", Jv::Arr(next_members));
                o.set("updatedAt", stamp.clone());
                mutated = true;
            }
            *t = Jv::Obj(o);
        }
        if mutated {
            self.save(&tasks);
            for t in &tasks {
                if same(get(Some(t), "listId")?, list_id) {
                    self.upsert(t, "update");
                }
            }
        }
        let mut out = meta.spread();
        let mut items = Vec::new();
        for t in &tasks {
            if same(get(Some(t), "listId")?, list_id) {
                items.push(t.clone());
            }
        }
        out.set("items", Jv::Arr(items));
        Ok(Some(Jv::Obj(out)))
    }

    /// `{...list, items: loadTasks().filter(t => t.listId === id)}`.
    fn with_items(&mut self, list: &Jv, id: Option<&Jv>) -> R<Jv> {
        let mut out = list.spread();
        let mut items = Vec::new();
        for t in self.load()? {
            if same(get(Some(&t), "listId")?, id) {
                items.push(t);
            }
        }
        out.set("items", Jv::Arr(items));
        Ok(Jv::Obj(out))
    }

    /// `applyReceivedListInvite(incoming, myDeviceId, myName, senderDeviceId,
    /// senderIsOwnerOf)`; the line's proof is asked per owner (`{need}`);
    /// `tomb` is the list's deletion note, `tombs` the items' by id.
    /// `viewer` (4115t): as at the task — no member row of mine, the list and
    /// the items that travel along are marked `viewer`.
    pub fn received_list_invite(&mut self, incoming: Option<&Jv>, me: Option<&Jv>, name: Option<&Jv>, sender: Option<&Jv>, own: &[Jv], tomb: f64, tombs: Option<&Jv>, viewer: bool) -> R<Option<Jv>> {
        let inc_id = get(incoming, "id")?.cloned();
        let inc_ts = self.ms_or0(get(incoming, "updatedAt")?);
        if tomb > 0.0 && tomb >= inc_ts {
            return Ok(None);
        }
        if tomb > 0.0 {
            self.tomb_clear("task_list", inc_id.as_ref());
        }
        let mut stored = self.load_lists();
        let idx = position(&stored, inc_id.as_ref())?;
        let mut members: Vec<Jv> = match get(incoming, "invitedMembers")? {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Arr(a)) => a.clone(),
            Some(_) => return Err(type_error("(intermediate value).slice(...).some is not a function")),
        };
        let ids = my_ids(me, own);
        let mut mine = false;
        for m in &members {
            if has(&ids, get(Some(m), "deviceId")?) {
                mine = true;
                break;
            }
        }
        let looks = viewer && !mine;
        if !mine && !looks {
            members.push(obj(vec![("deviceId", or_undef(me.cloned())), ("name", Jv::s("")), ("role", Jv::s("editor"))]));
        }
        let updated = match get(incoming, "updatedAt")? {
            None | Some(Jv::Null) => self.now_iso(),
            Some(x) => x.clone(),
        };
        let invited_by = match idx {
            Some(i) => get(Some(&stored[i]), "invitedBy")?.cloned(),
            None => sender.cloned(),
        };
        let mut meta = JsObject::new();
        set(&mut meta, "id", inc_id.clone());
        set(&mut meta, "title", get(incoming, "title")?.cloned());
        set(&mut meta, "createdAt", get(incoming, "createdAt")?.cloned());
        meta.set("updatedAt", updated);
        meta.set("invitedMembers", Jv::Arr(members));
        set(&mut meta, "invitedBy", invited_by);
        let arrived = match idx {
            Some(i) => arrived_as(Some(&stored[i]))?,
            None => me.cloned(),
        };
        if truthy(arrived.as_ref()) {
            set(&mut meta, "arrivedAs", arrived);
        }
        if looks {
            meta.set("viewer", Jv::Bool(true));
        }
        let meta = Jv::Obj(meta);
        // The items that travel along, each merged on its own (its author on the item).
        let mut item_tombs: Vec<(U16, f64)> = entries(tombs)
            .into_iter()
            .map(|(k, v)| (k.encode_utf16().collect(), match v { Jv::Num(n) if n.is_finite() => n, _ => 0.0 }))
            .collect();
        for item in iterate_or_empty(get(incoming, "items")?)? {
            if !same(get(Some(&item), "listId")?, inc_id.as_ref()) {
                continue;
            }
            let item_id = get(Some(&item), "id")?.cloned();
            let owner = self.established_owner(item_id.as_ref(), get(Some(&item), "invitedBy")?, me)?;
            let sio = truthy(owner.as_ref()) && self.clock.proven(&to_str(owner.as_ref()));
            let key = to_str(item_id.as_ref());
            let t = item_tombs.iter().find(|(k, _)| *k == key).map(|(_, v)| *v).unwrap_or(0.0);
            let (_, cleared) = self.received_invite(Some(&item), me, name, sender, sio, own, t, looks)?;
            if cleared {
                for (k, v) in item_tombs.iter_mut() {
                    if *k == key {
                        *v = 0.0;
                    }
                }
            }
        }
        match idx {
            None => stored.push(meta.clone()),
            Some(i) => {
                // The list's title and members are the owner's (2944 e7).
                let owner = match get(Some(&stored[i]), "invitedBy")? {
                    None | Some(Jv::Null) => or_undef(me.cloned()),
                    Some(x) => x.clone(),
                };
                let owner_ok = self.clock.proven(&to_str(Some(&owner)));
                let ex_ts = self.ms_if(get(Some(&stored[i]), "updatedAt")?);
                let in_ts = self.ms_if(get(Some(&meta), "updatedAt")?);
                if !owner_ok || ex_ts >= in_ts {
                    let list = stored[i].clone();
                    return Ok(Some(self.with_items(&list, inc_id.as_ref())?));
                }
                stored[i] = meta.clone();
            }
        }
        self.save_lists(&stored);
        Ok(Some(self.with_items(&meta, inc_id.as_ref())?))
    }
}
