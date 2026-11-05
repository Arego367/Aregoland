//! A room task's attachment record (4013d, card 6 6.141 part 6d; the record
//! rules of `room-task-attachments.ts`, card 6 6.34).
//!
//! An attachment record arrives inside a task from any member, so it is
//! checked whole before it is kept: an id of 1–128 units of `A–Z a–z 0–9 _ -`;
//! a storage key of exactly `room-task-attachments/<this house>/<id shape>`
//! (another house's key, a fourth part, `..` or an empty part are refused); a
//! type from the whitelist (JPEG, PNG, HEIC, HEIF, WebP, GIF, PDF — exactly,
//! no case or parameter variants); a positive finite size; a key of at most 64
//! and an iv of at most 32 units, both present. The optional fields never
//! refuse a record: a provider over 64 units and a folder id off its shape are
//! dropped, a file name over 255, an uploader over 256 and a time over 64
//! units become empty; any other field does not travel on. A cleaned record
//! checked again is the same record.
//!
//! The type a decrypted file may carry on this device is the record's only
//! when whitelisted, else `application/octet-stream` — a sender-chosen
//! `image/svg+xml` or `text/html` never renders in the app's origin; an image
//! or a PDF is judged by that safe type. The house of a storage key is its
//! second part under the prefix, `""` otherwise. Encrypting, uploading and
//! fetching need the browser and stay on the web.

use super::js;
use super::roles::{Run, S};
use super::sync::members::dot;
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::type_err;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 6] = [
    "sanitizeIncomingRoomTaskAttachment", "isAcceptedMimeType", "safeAttachmentMimeType", "isImageAttachment", "isPdfAttachment", "spaceIdFromStorageKey",
];

/// The storage prefix (`ATTACHMENT_STORAGE_PREFIX`, `space-attachment-transfer.ts`).
pub const STORAGE_PREFIX: &str = "room-task-attachments";
pub const ACCEPTED_MIME_TYPES: [&str; 7] = ["image/jpeg", "image/png", "image/heic", "image/heif", "image/webp", "image/gif", "application/pdf"];
const OCTET: &str = "application/octet-stream";

/// `/^[A-Za-z0-9_-]{1,128}$/` (the id and the folder id).
fn id_shape(t: &[u16]) -> bool {
    !t.is_empty() && t.len() <= 128 && t.iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_alphanumeric() || u == b'_' as u16 || u == b'-' as u16))
}

/// `str(v, max)`: a text of at most `max` units, else `""`.
fn text(v: Option<&Jv>, max: usize) -> U16 {
    match v {
        Some(Jv::Str(t)) if t.len() <= max => t.clone(),
        _ => Vec::new(),
    }
}

/// `isAcceptedMimeType(mime)`.
fn accepted(mime: Option<&Jv>) -> bool {
    matches!(mime, Some(Jv::Str(t)) if ACCEPTED_MIME_TYPES.iter().any(|m| u16s(m) == *t))
}

/// `safeAttachmentMimeType(mime)`.
fn safe(mime: Option<&Jv>) -> U16 {
    if accepted(mime) { mime.and_then(Jv::as_str).unwrap_or_default().to_vec() } else { u16s(OCTET) }
}

/// `sanitizeIncomingRoomTaskAttachment(raw, spaceId)`: the clean record, or `None`.
pub(super) fn sanitize(raw: Option<&Jv>, space: Option<&Jv>) -> Option<Jv> {
    let r = raw.filter(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_)))?;
    let f = |k: &str| r.get(k);
    let id = text(f("id"), 128);
    let s3 = text(f("s3Key"), 512);
    let mime = text(f("mimeType"), 128);
    let key = text(f("keyB64"), 64);
    let iv = text(f("ivB64"), 32);
    let size = match f("size") {
        Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => *n,
        _ => 0.0,
    };
    if !id_shape(&id) || key.is_empty() || iv.is_empty() || size == 0.0 {
        return None;
    }
    if !accepted(Some(&Jv::Str(mime.clone()))) {
        return None;
    }
    let parts: Vec<&[u16]> = s3.split(|&u| u == b'/' as u16).collect();
    let house = match space {
        Some(Jv::Str(t)) if !t.is_empty() => t,
        _ => return None,
    };
    if parts.len() != 3 || parts[0] != u16s(STORAGE_PREFIX).as_slice() || parts[1] != house.as_slice() || !id_shape(parts[2]) {
        return None;
    }
    let provider = text(f("provider"), 64);
    let folder = match f("folderId") {
        Some(Jv::Str(t)) if id_shape(t) => Some(Jv::Str(t.clone())),
        _ => None,
    };
    let mut o = Lit::new();
    o.set("id", Some(Jv::Str(id)))
        .set("s3Key", Some(Jv::Str(s3)))
        .set("provider", (!provider.is_empty()).then_some(Jv::Str(provider)))
        .set("folderId", folder)
        .set("fileName", Some(Jv::Str(text(f("fileName"), 255))))
        .set("mimeType", Some(Jv::Str(mime)))
        .set("size", Some(Jv::Num(size)))
        .set("keyB64", Some(Jv::Str(key)))
        .set("ivB64", Some(Jv::Str(iv)))
        .set("uploadedBy", Some(Jv::Str(text(f("uploadedBy"), 256))))
        .set("uploadedAt", Some(Jv::Str(text(f("uploadedAt"), 64))));
    Some(o.done())
}

/// `spaceIdFromStorageKey(s3Key)`: the house of a storage key, `""` otherwise.
fn house_of(key: Option<&Jv>) -> S<Jv> {
    let Some(Jv::Str(t)) = key else { return Err(type_err().into()) };
    let parts: Vec<&[u16]> = t.split(|&u| u == b'/' as u16).collect();
    Ok(Jv::Str(if parts.len() >= 3 && parts[0] == u16s(STORAGE_PREFIX).as_slice() { parts[1].to_vec() } else { Vec::new() }))
}

/// `safeAttachmentMimeType(attachment.mimeType)` — a missing attachment throws.
fn safe_of(attachment: Option<&Jv>) -> S<U16> {
    Ok(safe(dot(attachment, "mimeType")?.as_ref()))
}

pub(super) fn run(_r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    match op {
        "sanitizeIncomingRoomTaskAttachment" => {
            let (raw, sp) = (a("raw")?, a("spaceId")?);
            Ok(sanitize(raw.as_ref(), sp.as_ref()))
        }
        "isAcceptedMimeType" => Ok(Some(Jv::Bool(accepted(a("mime")?.as_ref())))),
        "safeAttachmentMimeType" => Ok(Some(Jv::Str(safe(a("mime")?.as_ref())))),
        "isImageAttachment" => Ok(Some(Jv::Bool(safe_of(a("attachment")?.as_ref())?.starts_with(&u16s("image/"))))),
        "isPdfAttachment" => Ok(Some(Jv::Bool(safe_of(a("attachment")?.as_ref())? == u16s("application/pdf")))),
        "spaceIdFromStorageKey" => Ok(Some(house_of(a("s3Key")?.as_ref())?)),
        _ => Err(super::unknown("roles", op).into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_id_shape_is_ascii_only() {
        for (t, ok) in [("a", true), ("A-_9", true), ("", false), ("a b", false), ("ä", false), ("a/b", false)] {
            assert_eq!(id_shape(&u16s(t)), ok, "{t}");
        }
        assert!(id_shape(&u16s(&"a".repeat(128))) && !id_shape(&u16s(&"a".repeat(129))));
    }
}
