//! What the Kreis area stores share (card 11 part 2; `pinboard.ts`,
//! `bring-list.ts`): one local list per area under one key, read through
//! the web's shelf of refused writes (`readLocalList`), written whole with a
//! cap, and the way JavaScript evaluates the lookups the web code runs on
//! it — a `null` in a stored list makes `e.id` throw, a number or a string
//! has no members.

use super::ask::{Ask, Run};
use super::stamp;
use crate::cards::cooking::jsx;
use crate::doors::LocalKey;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// Removal marks this old have done their job and go (2950c): 60 days.
pub const TOMBSTONE_KEEP_MS: f64 = 60.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// Limits of a record on the wire (2950c).
pub const ID_MAX: usize = 128;
pub const NAME_MAX: usize = 200;
/// How many members an item's `audience` may name — the cap of a moment's
/// recipient list (`moment_receipt.rs`).
pub const AUDIENCE_MAX: usize = 500;
/// `isWireId`'s length bound (`attachment_head.rs`, a start-module part).
const WIRE_ID_MAX: usize = 200;

/// One area store: its key, its cap, and the stamp its removal marks carry.
pub struct AreaStore {
    pub key: LocalKey,
    pub cap: usize,
    /// `updatedAt` (Pinnwand) or `deletedAt` (Wer bringt was).
    pub mark_stamp: &'static str,
}

impl AreaStore {
    /// `readLocalList(KEY)`: the stored array, `[]` for anything else.
    pub fn read(&self, cx: &Context) -> Vec<Jv> {
        jsx::read_list(cx, &self.key)
    }

    /// `trimToCap` (2950c): old removal marks go, then the other marks
    /// (oldest first), only then the oldest records.
    pub fn trim(&self, ask: &mut Ask, list: Vec<Jv>, now: f64) -> Vec<Jv> {
        let cutoff = now - TOMBSTONE_KEEP_MS;
        let mut rest: Vec<Jv> = Vec::with_capacity(list.len());
        for e in list {
            // `e?.deleted && areaStampMs(e.<stamp>) < cutoff`
            if marked(&e) && stamp::ms(ask, jsx::get(Some(&e), self.mark_stamp), now) < cutoff {
                continue;
            }
            rest.push(e);
        }
        if rest.len() <= self.cap {
            return rest;
        }
        // The marks, sorted by their stamp (`(a, b) => ms(a) - ms(b)`).
        let marks: Vec<usize> = (0..rest.len()).filter(|&i| marked(&rest[i])).collect();
        let at: Vec<f64> = marks.iter().map(|&i| stamp::ms(ask, jsx::get(Some(&rest[i]), self.mark_stamp), now)).collect();
        let mut order: Vec<Jv> = (0..marks.len()).map(|k| Jv::Num(k as f64)).collect();
        let key = |v: &Jv| match v {
            Jv::Num(k) => at[*k as usize],
            _ => unreachable!(),
        };
        jsx::v8_sort(&mut order, &mut |a, b| key(a) - key(b) < 0.0);
        let over = rest.len() - self.cap;
        let mut drop = vec![false; rest.len()];
        for v in order.iter().take(over) {
            if let Jv::Num(k) = v {
                drop[marks[*k as usize]] = true;
            }
        }
        let kept: Vec<Jv> = rest.into_iter().zip(drop).filter(|(_, d)| !d).map(|(e, _)| e).collect();
        let skip = kept.len().saturating_sub(self.cap);
        kept.into_iter().skip(skip).collect()
    }

    /// `writeAll`: `true` = it lies there (stored, or on the shelf).
    pub fn write(&self, cx: &Context, ask: &mut Ask, list: Vec<Jv>, now: f64) -> Run<bool> {
        let trimmed = self.trim(ask, list, now);
        ask.check()?;
        Ok(jsx::place(cx, &self.key, &Jv::Arr(trimmed).text()))
    }
}

/// `e?.deleted` is truthy.
pub fn marked(e: &Jv) -> bool {
    jsx::truthy(jsx::get(Some(e), "deleted"))
}

/// `list.findIndex((e) => e.id === id)` — a `null` before the match throws.
pub fn find_index(list: &[Jv], id: Option<&Jv>) -> Result<Option<usize>, CoreError> {
    for (i, e) in list.iter().enumerate() {
        if jsx::same(jsx::prop(Some(e), "id")?, id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `e.groupId === groupId` (throws on `null`).
pub fn in_group(e: &Jv, group_id: &Jv) -> Result<bool, CoreError> {
    Ok(jsx::same(jsx::prop(Some(e), "groupId")?, Some(group_id)))
}

/// `typeof v === "string" && v.length <= max`, non-empty.
pub fn id_ok(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty() && s.len() <= ID_MAX)
}

/// `s.slice(0, max)` on UTF-16 units.
pub fn cut(s: &[u16], max: usize) -> Jv {
    Jv::Str(s[..s.len().min(max)].to_vec())
}

/// A JSON text the web handed over (`null` = `undefined`).
pub fn value(t: Option<String>) -> Result<Option<Jv>, CoreError> {
    jsx::parse_opt(t.as_deref())
}

/// The `audience` of a Kreis item (4115t, Aras 4115m: Pinnwand, Abstimmung,
/// „Wer bringt was", Essen): the group members ticked in „… zuweisen", the
/// only ones it travels to. `Ok(None)` = not given — the whole group, as
/// before. `Ok(Some(list))` = 1 to [`AUDIENCE_MAX`] distinct wire ids, as
/// given. `Err(())` = anything else (`null`, an empty list, a member that is
/// no wire id, a doubled one, too many): the packet is refused, never read as
/// „everyone".
pub fn audience(v: Option<&Jv>) -> Result<Option<Jv>, ()> {
    let Some(v) = v else { return Ok(None) };
    let Jv::Arr(a) = v else { return Err(()) };
    if a.is_empty() || a.len() > AUDIENCE_MAX {
        return Err(());
    }
    for (i, x) in a.iter().enumerate() {
        if !is_wire_id(x) || a[..i].iter().any(|y| y.strict_eq(x)) {
            return Err(());
        }
    }
    Ok(Some(v.clone()))
}

/// `isWireId`: 1–200 units, none a control character.
fn is_wire_id(v: &Jv) -> bool {
    matches!(v, Jv::Str(s) if !s.is_empty() && s.len() <= WIRE_ID_MAX && s.iter().all(|&u| u > 0x1f && u != 0x7f))
}

/// The audience an item keeps on a merge: the one stored first (4115t). A
/// later state — from a member or from my own device — can neither widen
/// nor narrow it, nor add one to an item that went to the whole group.
pub fn kept_audience(local: &Jv) -> Option<Jv> {
    jsx::get(Some(local), "audience").cloned()
}
