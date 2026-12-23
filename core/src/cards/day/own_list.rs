//! What a person writes at a list and who has to hear of it (card 5 5.39,
//! 5.41, 5.46, 5.66; 4477vg) — moved from `DayView.tsx` and
//! `CalendarScreen.tsx`, so the web and the native app act by one rule.
//!
//! * [`Session::save_page`]: the list page, a new list or a stored one — its
//!   title, its people, its group and who of the group may look at it.
//! * [`Session::add_entry`]: „+ Eintrag" and a task made for a list from the
//!   task page — the entry goes to the people of its list.
//!
//! Both answer `{state, to}` with the `list` or the `task` as it stands now:
//! `to` = who gets it as an invitation, never my own devices (they get the
//! change over the account's sync, 2944 e5). Who was taken out is named by the
//! effect `listRevoke`. The caller adds who speaks, and sends.

use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{def, get, or_undef, same, truthy, undef};
use super::members::{has, locked, member_list};
use super::task_invitations::{view_only, viewer_ids};
use super::tasks::{obj, position, Answer, Session};

type R<T> = Result<T, CoreError>;

/// Who acts: this device, the name others may read, every id of the person.
pub struct Own<'a> {
    pub me: Option<&'a Jv>,
    pub name: Option<&'a Jv>,
    pub ids: &'a [Jv],
}

impl Own<'_> {
    fn is(&self, id: Option<&Jv>) -> bool {
        same(id, self.me) || has(self.ids, id)
    }
}

/// The page's fields. `id` none = a new list under `new_id`. `viewers` none =
/// they stay as stored. `members` = `{deviceId, name}` without me; I am in
/// a shared list unless `alone` (5.66).
pub struct Page<'a> {
    pub id: Option<&'a Jv>,
    pub new_id: Option<&'a Jv>,
    pub title: Option<&'a Jv>,
    pub group: Option<&'a Jv>,
    pub viewers: Option<&'a Jv>,
    pub members: Option<&'a Jv>,
    pub alone: bool,
}

fn said(state: &str) -> Answer {
    Answer::Ret(Some(obj(vec![("state", Jv::s(state)), ("to", Jv::Arr(Vec::new()))])))
}

/// The people of `members` who are not me, each once: `(id, name)`.
fn others(members: &[Jv], own: &Own) -> R<Vec<(Jv, Jv)>> {
    let mut out: Vec<(Jv, Jv)> = Vec::new();
    for m in members {
        let id = get(Some(m), "deviceId")?;
        if !truthy(id) || own.is(id) || out.iter().any(|(o, _)| same(Some(o), id)) {
            continue;
        }
        out.push((or_undef(id.cloned()), or_undef(get(Some(m), "name")?.cloned())));
    }
    Ok(out)
}

/// `ids`, then each of `more` that is not among them.
fn joined(people: &[(Jv, Jv)], more: Vec<Jv>) -> Vec<Jv> {
    let mut to: Vec<Jv> = people.iter().map(|(id, _)| id.clone()).collect();
    for v in more {
        if !has(&to, Some(&v)) {
            to.push(v);
        }
    }
    to
}

impl Session<'_> {
    /// What the list page saves. `gone` and `locked` (somebody else's
    /// content, 163b) write nothing.
    pub fn save_page(&mut self, p: &Page, own: &Own) -> R<Answer> {
        let stored = self.load_lists();
        let before = if truthy(p.id) {
            let Some(i) = position(&stored, p.id)? else { return Ok(said("gone")) };
            if locked(Some(&stored[i]), own.me, own.ids)? {
                return Ok(said("locked"));
            }
            Some(stored[i].clone())
        } else {
            None
        };
        let people = others(&member_list(p.members)?, own)?;

        let mut patch = vec![("title", or_undef(p.title.cloned()))];
        // 4115t: the group it was made in, and who of it may look at it.
        if let Some(g) = p.group.filter(|g| truthy(Some(g))) {
            patch.push(("groupId", g.clone()));
        }
        if let Some(v) = def(p.viewers) {
            patch.push(("viewers", if matches!(v, Jv::Arr(a) if !a.is_empty()) { v.clone() } else { undef() }));
        }
        let more = patch.len() > 1;
        let patch = obj(patch);
        let (id, mut list) = match &before {
            Some(_) => (or_undef(p.id.cloned()), self.update_list(p.id, Some(&patch))?),
            None => {
                let made = match self.add_list(Some(&obj(vec![("title", or_undef(p.title.cloned()))])), p.new_id)? {
                    Answer::Ret(l) => l,
                    needs => return Ok(needs),
                };
                let id = or_undef(p.new_id.cloned());
                let list = if more { self.update_list(Some(&id), Some(&patch))? } else { made };
                (id, list)
            }
        };

        // Who looks at it from now on: the viewers who are not invited.
        let mut shape = list.as_ref().map(Jv::spread).unwrap_or_default();
        shape.set("invitedMembers", Jv::Arr(people.iter().map(|(id, _)| obj(vec![("deviceId", id.clone())])).collect()));
        let to = joined(&people, viewer_ids(Some(&Jv::Obj(shape)), own.me, own.ids));

        let mut had = Vec::new();
        if let Some(b) = &before {
            had = member_list(get(Some(b), "invitedMembers")?)?;
            // An unticked viewer hears of it as a member taken out does.
            let gone: Vec<Jv> = viewer_ids(Some(b), own.me, own.ids).into_iter().filter(|v| !has(&to, Some(v))).collect();
            if !gone.is_empty() {
                self.effect("listRevoke", vec![("list", b.clone()), ("origin", Jv::s("removed")), ("ids", Jv::Arr(gone))]);
            }
        }
        if !people.is_empty() || !had.is_empty() {
            let row = |id: Jv, name: Jv| obj(vec![("deviceId", id), ("name", name), ("role", Jv::s("editor"))]);
            let mut rows = Vec::new();
            // Without a member the list keeps no row of mine either.
            if !people.is_empty() && !p.alone {
                // My row keeps the id it stands under (2944 e5).
                let mut mine = None;
                for m in &had {
                    let id = get(Some(m), "deviceId")?;
                    if own.is(id) {
                        mine = id.cloned();
                        break;
                    }
                }
                rows.push(row(mine.unwrap_or_else(|| or_undef(own.me.cloned())), or_undef(own.name.cloned())));
            }
            rows.extend(people.into_iter().map(|(id, name)| row(id, name)));
            list = self.set_list_members(Some(&id), Some(&Jv::Arr(rows)), own.me, own.ids)?;
        }
        Ok(Answer::Ret(Some(obj(vec![("state", Jv::s("saved")), ("list", or_undef(list)), ("to", Jv::Arr(to))]))))
    }

    /// A new entry of the list `list_id`: it takes the list's people, group
    /// and viewers; who left the list itself is not in it (5.66). Nothing on
    /// a list that is `gone`, that I only look at (`viewer`, 4115t) or that is
    /// `withdrawn` and not decided yet (P8-6).
    pub fn add_entry(&mut self, list_id: Option<&Jv>, title: Option<&Jv>, new_id: Option<&Jv>, own: &Own) -> R<Answer> {
        let lists = self.load_lists();
        let Some(i) = position(&lists, list_id)? else { return Ok(said("gone")) };
        let list = Some(&lists[i]);
        if view_only(list) {
            return Ok(said("viewer"));
        }
        if truthy(get(list, "revoked")?) {
            return Ok(said("withdrawn"));
        }
        let members = member_list(get(list, "invitedMembers")?)?;
        let people = others(&members, own)?;
        let mut patch = vec![("title", or_undef(title.cloned())), ("listId", or_undef(list_id.cloned()))];
        let viewers = get(list, "viewers")?.filter(|v| matches!(v, Jv::Arr(a) if !a.is_empty()));
        if !people.is_empty() {
            let now = self.now_iso();
            let row = |id: Jv, name: Jv| obj(vec![("deviceId", id), ("name", name), ("status", Jv::s("open")), ("updatedAt", now.clone())]);
            let mut rows = Vec::new();
            for m in &members {
                if own.is(get(Some(m), "deviceId")?) {
                    rows.push(row(or_undef(own.me.cloned()), or_undef(own.name.cloned())));
                    break;
                }
            }
            rows.extend(people.iter().map(|(id, name)| row(id.clone(), name.clone())));
            patch.push(("invitedMembers", Jv::Arr(rows)));
        }
        if !people.is_empty() || viewers.is_some() {
            patch.push(("invitedBy", or_undef(own.me.cloned())));
        }
        if let Some(v) = viewers {
            patch.push(("viewers", v.clone()));
        }
        let task = match self.make(Some(&obj(patch)), new_id)? {
            Answer::Ret(Some(t)) => t,
            needs => return Ok(needs),
        };
        let to = joined(&people, viewer_ids(Some(&task), own.me, own.ids));
        Ok(Answer::Ret(Some(obj(vec![("state", Jv::s("saved")), ("task", task), ("to", Jv::Arr(to))]))))
    }
}
