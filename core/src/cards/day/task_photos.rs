//! Which stored pictures belong to a task (card 5 5.39, 4477sr). A task
//! carries `photos: [{attachmentId, mime}]`, and a member's waiting report
//! its proof (5.60, 4477rc); the bytes lie on the device beside the profile. A device that deletes them by the task asks here:
//! [`Session::photos_of`] names what a task and its sub-tasks carry,
//! [`Session::loose_photos`] which ids no task carries any more.
//! [`Session::photo_senders`] says whose pictures a shared task takes in
//! (5.60, 4477vh): the line asks before it lays a buffer for one.

use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::js::{def, get, iterate_or_empty, or_undef, same, truthy};
use super::tasks::{entries, parse_occ, Session};

type R<T> = Result<T, CoreError>;

fn ids_on(task: &Jv) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for p in iterate_or_empty(get(Some(task), "photos")?)? {
        let id = get(Some(&p), "attachmentId")?;
        if truthy(id) {
            out.push(or_undef(id.cloned()));
        }
    }
    for m in iterate_or_empty(get(Some(task), "invitedMembers")?)? {
        let mut reports: Vec<Jv> = get(Some(&m), "pendingApproval")?.cloned().into_iter().collect();
        reports.extend(entries(get(Some(&m), "pendingApprovals")?).into_iter().map(|(_, r)| r));
        for r in reports.iter().filter(|r| matches!(r, Jv::Obj(_))) {
            out.extend(get(Some(r), "attachmentId")?.filter(|i| truthy(Some(i))).cloned());
        }
    }
    Ok(out)
}

impl Session<'_> {
    /// The pictures of the stored task `id` (an occurrence has its series')
    /// and of its sub-tasks: what goes with it when it is deleted.
    pub fn photos_of(&mut self, id: Option<&Jv>) -> R<Vec<Jv>> {
        let id = match parse_occ(id)? {
            Some((master, _)) => Jv::Str(master),
            None => or_undef(id.cloned()),
        };
        let mut out = Vec::new();
        if !truthy(def(Some(&id))) {
            return Ok(out);
        }
        for t in &self.load()? {
            if same(get(Some(t), "id")?, Some(&id)) || same(get(Some(t), "parentTaskId")?, Some(&id)) {
                out.extend(ids_on(t)?);
            }
        }
        Ok(out)
    }

    /// The device ids a picture for the stored task `id` may come from: its
    /// members and its creator. `None` when the task is not here.
    pub fn photo_senders(&mut self, id: Option<&Jv>) -> R<Option<Vec<Jv>>> {
        for t in &self.load()? {
            if !same(get(Some(t), "id")?, id) {
                continue;
            }
            let mut out = Vec::new();
            for m in iterate_or_empty(get(Some(t), "invitedMembers")?)? {
                out.extend(get(Some(&m), "deviceId")?.filter(|d| truthy(Some(d))).cloned());
            }
            out.extend(get(Some(t), "invitedBy")?.filter(|d| truthy(Some(d))).cloned());
            return Ok(Some(out));
        }
        Ok(None)
    }

    /// Those of `ids` that no stored task carries.
    pub fn loose_photos(&mut self, ids: Option<&Jv>) -> R<Vec<Jv>> {
        let mut held = Vec::new();
        for t in &self.load()? {
            held.extend(ids_on(t)?);
        }
        Ok(iterate_or_empty(ids)?.into_iter().filter(|id| !held.iter().any(|h| same(Some(h), Some(id)))).collect())
    }
}
