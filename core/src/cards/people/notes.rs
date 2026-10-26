//! The own notes on a contact (card 4 4.22, 63b): `aregoland_contact_notes`,
//! device id → fields, moved into the core from `src/app/lib/contact-notes.ts`
//! (3882a).
//!
//! Only for the viewer: never shared with the contact, never sent, not
//! mirrored between the own devices — what the contact shares about itself
//! lies elsewhere (`shared-contact-profiles.ts`), so it stays clear at a
//! glance what comes from the contact and what is an own note. The nickname
//! is a display name (#70) and beats every other name source.
//!
//! A save merges the given fields into the stored ones: absent means „not
//! touched", an empty or blank text means „cleared" and removes the field; a
//! contact without fields drops out. The notes are read past the web's shelf
//! (`localStorage.getItem`, as the web did): a refused write is not read back.
//!
//! The stored value is read as JavaScript read it — `JSON.parse` of whatever
//! lies there; on a stored value that is no object the code throws where it
//! did ([`TYPE_ERROR`](super::js::TYPE_ERROR)): a member of `null`, a member
//! set on a primitive, `in` on a primitive.
//!
//! What stays on the web: the change event (its own, not the contacts' one —
//! the note field writes on every key press).

use serde_json::{json, Value};

use super::js::{self, index};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// The fields a note has, in the order a save walks them.
pub const NOTE_FIELDS: [&str; 6] = ["phone", "email", "address", "birthday", "note", "nickname"];

#[derive(Debug, Clone)]
pub enum NotesAction {
    /// `saveContactNote(id, fields)` — the fields as JSON text.
    Save { id: String, fields: String },
    /// `deleteContactNote(id)`.
    Delete { id: String },
}

#[derive(Debug, Clone)]
pub enum NotesQuery {
    /// `loadContactNotes()` (JSON text).
    Map {},
    /// `getContactNote(id)` (JSON text or `null`).
    Get { id: String },
}

/// `JSON.parse(localStorage.getItem(key) ?? '{}')`, `{}` where it throws.
fn load(cx: &Context) -> Jv {
    let raw = js::committed(cx, &keys::AREGOLAND_CONTACT_NOTES).unwrap_or_else(|| "{}".into());
    js::parse_stored(&raw).unwrap_or_else(|| Jv::Obj(crate::js::JsObject::new()))
}

fn array_index(k: &str) -> Option<usize> {
    if k.is_empty() || k.len() > 10 || !k.bytes().all(|b| b.is_ascii_digit()) || (k.len() > 1 && k.starts_with('0')) {
        return None;
    }
    k.parse::<u64>().ok().filter(|v| *v < u32::MAX as u64).map(|v| v as usize)
}

/// `all[id] = v` in strict code: an object takes it, an array takes an
/// index (holes read `null` in JSON) and keeps any other name out of its
/// JSON, a primitive throws.
fn set(all: &mut Jv, id: &str, v: Jv) -> Result<(), CoreError> {
    match all {
        Jv::Obj(o) => o.set(id, v),
        Jv::Arr(a) => {
            if let Some(i) = array_index(id) {
                if i >= a.len() {
                    a.resize(i + 1, Jv::Null);
                }
                a[i] = v;
            }
        }
        _ => return Err(js::type_err()),
    }
    Ok(())
}

/// `delete all[id]` in strict code: an object loses the member, an array's
/// index becomes a hole; a string's own index or an array's `length` cannot
/// go (throws); anything else is a no-op.
fn delete(all: &mut Jv, id: &str) -> Result<(), CoreError> {
    match all {
        Jv::Obj(o) => {
            o.remove(id);
        }
        Jv::Arr(a) => {
            if id == "length" {
                return Err(js::type_err());
            }
            if let Some(i) = array_index(id).filter(|i| *i < a.len()) {
                a[i] = Jv::Null;
            }
        }
        Jv::Str(s) => {
            if id == "length" || array_index(id).is_some_and(|i| i < s.len()) {
                return Err(js::type_err());
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn act(cx: &Context, a: NotesAction) -> Result<Value, CoreError> {
    match a {
        NotesAction::Save { id, fields } => {
            if id.is_empty() {
                return Ok(json!(false));
            }
            let fields = js::parse(&fields)?;
            let mut all = load(cx);
            let base = index(Some(&all), &id)?;
            let mut next = base.as_ref().map(Jv::spread).unwrap_or_default();
            for key in NOTE_FIELDS {
                let Some(val) = index(Some(&fields), key)? else { continue };
                // `val.trim()` — only a string has it.
                let trimmed = js::trim(js::as_str(Some(&val)).ok_or_else(js::type_err)?);
                if trimmed.is_empty() {
                    next.remove(key);
                } else {
                    next.set(key, Jv::Str(trimmed));
                }
            }
            if next.is_empty() {
                delete(&mut all, &id)?;
            } else {
                set(&mut all, &id, Jv::Obj(next))?;
            }
            js::write(cx, &keys::AREGOLAND_CONTACT_NOTES, &all.text());
            Ok(json!(true))
        }
        NotesAction::Delete { id } => {
            let mut all = load(cx);
            if !js::has_in(&all, &id)? {
                return Ok(json!(false));
            }
            delete(&mut all, &id)?;
            js::write(cx, &keys::AREGOLAND_CONTACT_NOTES, &all.text());
            Ok(json!(true))
        }
    }
}

pub fn query(cx: &Context, q: NotesQuery) -> Result<Value, CoreError> {
    Ok(match q {
        NotesQuery::Map {} => json!(load(cx).text()),
        NotesQuery::Get { id } => {
            if id.is_empty() {
                return Ok(Value::Null);
            }
            match index(Some(&load(cx)), &id)? {
                None | Some(Jv::Null) => Value::Null,
                Some(n) => json!(n.text()),
            }
        }
    })
}
