//! What the task page writes at a task, for whom, and who has to hear of it
//! (card 5 5.39, 5.41, 5.45, 5.66; 4477sw) — moved from `CalendarScreen.tsx`
//! (a new task) and `DayView.tsx` (a stored one), so the web and the native
//! app act by one rule. „+ Eintrag" (`own_list.rs` `add_entry`) is the same
//! with nothing but a title and a list.
//!
//! [`Session::save_task`] answers `{state, task, to, removed, owner}`: `to` =
//! who gets the task as an invitation, `removed` = who had it and is out now
//! (they get the withdrawal, spoken by `owner`, the id its copies hold).
//! Never my own devices: they get the change over the account's sync (2944
//! e5). The caller adds who speaks, and sends.

use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{def, get, or_undef, same, truthy, undef};
use super::members::{has, locked, member_list, own_member_index};
use super::own_list::{joined, others, said, Own};
use super::task_editor::master_id;
use super::task_invitations::{view_only, viewer_ids};
use super::tasks::{obj, position, Answer, Session};

type R<T> = Result<T, CoreError>;

/// `patch` = the page's fields (`task_editor.rs` `FIELDS`); its members,
/// creator and viewers are decided here. `id` none = a new task under
/// `new_id`. `members` = `{deviceId, name}` without me, none = as stored;
/// `viewers` none = as stored, or on a new task its list's (4115t).
/// `takes_part` = I do it too (5.66), none = as it was, else as in the list.
pub struct TaskPage<'a> {
    pub id: Option<&'a Jv>,
    pub new_id: Option<&'a Jv>,
    pub patch: Option<&'a Jv>,
    pub viewers: Option<&'a Jv>,
    pub members: Option<&'a Jv>,
    pub takes_part: Option<bool>,
}

/// Who made the list and takes no part in it (5.66), when that is somebody
/// else: no row of its entries, but the list stands at theirs, so they get
/// each entry to look at (6894).
pub(super) fn list_setter(list: Option<&Jv>, own: &Own) -> R<Option<Jv>> {
    let by = get(list, "invitedBy")?;
    if !truthy(by) || own.is(by) {
        return Ok(None);
    }
    for m in member_list(get(list, "invitedMembers")?)? {
        if same(get(Some(&m), "deviceId")?, by) {
            return Ok(None);
        }
    }
    Ok(by.cloned())
}

fn row(id: Jv, name: Jv, now: &Jv) -> Jv {
    obj(vec![("deviceId", id), ("name", name), ("status", Jv::s("open")), ("updatedAt", now.clone())])
}

/// A list of ids that names somebody.
fn some_ids(v: Option<&Jv>) -> Option<&Jv> {
    v.filter(|v| matches!(v, Jv::Arr(a) if !a.is_empty()))
}

impl Session<'_> {
    /// [`list_setter`] of the list `task` stands in.
    pub(super) fn setter_of(&mut self, task: Option<&Jv>, own: &Own) -> R<Option<Jv>> {
        let id = get(task, "listId")?;
        if !truthy(id) {
            return Ok(None);
        }
        let lists = self.load_lists();
        match position(&lists, id)? {
            Some(i) => list_setter(Some(&lists[i]), own),
            None => Ok(None),
        }
    }

    /// What the task page saves. `gone` and `locked` (somebody else's
    /// content, 163b) write nothing.
    pub fn save_task(&mut self, p: &TaskPage, own: &Own) -> R<Answer> {
        let stored = if truthy(p.id) {
            let id = master_id(p.id)?;
            let all = self.load()?;
            let Some(i) = position(&all, Some(&id))? else { return Ok(said("gone")) };
            if locked(Some(&all[i]), own.me, own.ids)? {
                return Ok(said("locked"));
            }
            Some(all[i].clone())
        } else {
            None
        };
        let of = |k: &str| -> R<Option<Jv>> {
            Ok(match &stored {
                Some(t) => get(Some(t), k)?.cloned(),
                None => None,
            })
        };
        let mut patch = def(p.patch).map(Jv::spread).unwrap_or_default();

        // The people of the task's list are in it too. Not those of a list I
        // only look at, nor of one withdrawn and not decided yet (P8-6).
        let list_id = if patch.contains("listId") { def(patch.get("listId")).cloned() } else { of("listId")? };
        let mut list = None;
        if truthy(list_id.as_ref()) {
            let lists = self.load_lists();
            if let Some(i) = position(&lists, list_id.as_ref())? {
                if !view_only(Some(&lists[i])) && !truthy(get(Some(&lists[i]), "revoked")?) {
                    list = Some(lists[i].clone());
                }
            }
        }
        let of_list = match &list {
            Some(l) => member_list(get(Some(l), "invitedMembers")?)?,
            None => Vec::new(),
        };
        let had = member_list(of("invitedMembers")?.as_ref())?;
        let mut people = match def(p.members) {
            Some(m) => others(&member_list(Some(m))?, own)?,
            None => others(&had, own)?,
        };
        for (id, name) in others(&of_list, own)? {
            if !people.iter().any(|(o, _)| same(Some(o), Some(&id))) {
                people.push((id, name));
            }
        }

        let mine_in = |members: &[Jv]| -> R<bool> { Ok(own_member_index(members, own.me, own.ids)?.is_some()) };
        let takes_part = match p.takes_part {
            Some(t) => t,
            None if !had.is_empty() => mine_in(&had)?,
            None => of_list.is_empty() || mine_in(&of_list)?,
        };
        let setter = match &list {
            Some(l) => list_setter(Some(l), own)?,
            None => None,
        };
        let now = self.now_iso();
        let mut rows = Vec::new();
        // Alone in somebody's list my row says how far I am (6894).
        if !people.is_empty() || setter.is_some() {
            if takes_part {
                // My row keeps the id it stands under (2944 e5), everybody's what they answered.
                rows.push(match own_member_index(&had, own.me, own.ids)? {
                    Some(i) => had[i].clone(),
                    None => row(or_undef(own.me.cloned()), or_undef(own.name.cloned()), &now),
                });
            }
            for (id, name) in &people {
                let mut before = None;
                for m in &had {
                    if same(get(Some(m), "deviceId")?, Some(id)) {
                        before = Some(m.clone());
                        break;
                    }
                }
                rows.push(before.unwrap_or_else(|| row(id.clone(), name.clone(), &now)));
            }
        }

        // My turn stands under the id of my row, whichever of my devices saves
        // (4477vv): under another one nobody's done mark would ever answer it.
        if let (Some(turns), Some(i)) = (def(patch.get("turns")).cloned(), own_member_index(&rows, own.me, own.ids)?) {
            if let Some(Jv::Arr(order)) = def(get(Some(&turns), "order")?) {
                let mine = get(Some(&rows[i]), "deviceId")?.cloned();
                let order = order.iter().map(|id| if own.is(Some(id)) { or_undef(mine.clone()) } else { id.clone() }).collect();
                patch.set("turns", obj(vec![("order", Jv::Arr(order))]));
            }
        }

        // 4115t: who of the group sees it besides the members.
        let viewers = match def(p.viewers) {
            Some(v) => some_ids(Some(v)).cloned(),
            None if stored.is_some() => some_ids(of("viewers")?.as_ref()).cloned(),
            None if truthy(def(patch.get("groupId"))) => None,
            None => match &list {
                Some(l) => some_ids(get(Some(l), "viewers")?).cloned(),
                None => None,
            },
        };
        // The list's maker looks at its entries, whatever the page says of the
        // group; moved to another list, the entry leaves the first one's.
        let before = match (&stored, def(p.viewers)) {
            (Some(t), None) => self.setter_of(Some(t), own)?,
            _ => None,
        };
        let viewers = {
            let mut all = match viewers {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            all.retain(|v| before.is_none() || !same(Some(v), before.as_ref()));
            if let Some(s) = setter.filter(|s| !has(&all, Some(s))) {
                all.push(s);
            }
            if all.is_empty() { None } else { Some(Jv::Arr(all)) }
        };
        let owner = of("invitedBy")?.filter(|b| truthy(Some(b)));
        let shared = !rows.is_empty() || viewers.is_some();
        patch.set("invitedMembers", if rows.is_empty() { undef() } else { Jv::Arr(rows) });
        patch.set("viewers", or_undef(viewers));
        patch.set("invitedBy", if shared { or_undef(owner.clone().or_else(|| own.me.cloned())) } else { undef() });
        // A page without a group of its own leaves the stored one.
        if stored.is_some() && !truthy(def(patch.get("groupId"))) {
            patch.remove("groupId");
        }
        let patch = Jv::Obj(patch);

        let task = match &stored {
            Some(_) => {
                let done = self.change(p.id, Some(&patch), own.me, own.ids)?;
                match get(Some(&done), "task")?.cloned() {
                    Some(t) => t,
                    None => return Ok(said("gone")),
                }
            }
            None => match self.make(Some(&patch), p.new_id)? {
                Answer::Ret(Some(t)) => t,
                needs => return Ok(needs),
            },
        };
        let to = joined(&people, viewer_ids(Some(&task), own.me, own.ids));
        let mut removed = Vec::new();
        if owner.is_some() {
            // An unticked viewer hears of it as a member taken out does.
            let before = joined(&others(&had, own)?, viewer_ids(stored.as_ref(), own.me, own.ids));
            removed = before.into_iter().filter(|id| !has(&to, Some(id))).collect();
        }
        let mut out = JsObject::new();
        out.set("state", Jv::s("saved"));
        out.set("task", task);
        out.set("to", Jv::Arr(to));
        out.set("removed", Jv::Arr(removed));
        out.set("owner", or_undef(owner));
        Ok(Answer::Ret(Some(Jv::Obj(out))))
    }
}
