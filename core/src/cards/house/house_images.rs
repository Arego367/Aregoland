//! House cloud, slice g (card 6 6.141 part 8g, 4015g): the house's images and
//! the group image — the rules of `space-image-refs.ts`, `space-image-transfer.ts`
//! (3475) and `group-avatar.ts` (2950f/s).
//!
//! A house's icon and its custom-emoji bundle lie AES-GCM-encrypted in the
//! house's own storage; only a ref (storage key, provider, key, IV, size, mime,
//! folder) travels in the house sync. The AES, the bytes, the canvas, the
//! transport, the in-flight guard and the back-off map stay on the web; this
//! answers what the web decided:
//!
//! * **The ref store** (`aregoland_space_image_refs`, a JSON object per house):
//!   load, save, clear, as JavaScript reads and writes it — an unreadable text
//!   is `{}`, `null` throws, a primitive or an array keeps nothing; **the own
//!   keys** this device uploaded (at most 20) — only they may ever be deleted,
//!   a ref from another member's sync is sender-controlled.
//! * **The receive hardening** (`imgSanitize`, `imgSanitizeBundle`): a storage
//!   key of exactly `space-images|room-task-attachments/<house>/<uuid>`, key
//!   ≤ 64 and IV ≤ 32 characters, a size within the cap (1 MiB icon, 16 MiB
//!   bundle), a folder id of `[A-Za-z0-9_-]{1,128}`, a bundle's count; and
//!   **taking a sync's refs in** (changed only when a storage key changed; no
//!   icon in the sync = the icon ref goes).
//! * **The transfer's decisions**: the ref an upload makes, the entry after an
//!   upload or a drop and the old object to delete, whether to delete, forget
//!   or skip, what is due to load, a ref of the former platform bucket, the
//!   size cap on the bytes that came, what is taken (an icon `image/*` within
//!   the appearance bound), marked failed or superseded, the retry gap and the
//!   founder's re-upload.
//! * **The group image** (`data:image/{jpeg,png,webp};base64,…` up to 120 000
//!   characters, `""` = removal, never a URL) and **the group name** (trimmed,
//!   1–200 characters).

use super::js;
use super::roles::{tpl, Run, Stop, S};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 28] = [
    "imgRefsLoad", "imgRefsSave", "imgRefsClear", "imgOwnRemember", "imgOwnHas", "imgOwnForget", "imgKeyBelongs", "imgSanitize",
    "imgSanitizeBundle", "imgApplyIncoming", "imgStorageKey", "imgRef", "imgUploaded", "imgDropped", "imgDeletePlan", "imgDue",
    "imgFetchPlan", "imgTooBig", "imgTake", "imgMarkFailed", "imgRetryGap", "imgMigrateNeed", "groupAvatarAccept", "groupNameAccept",
    // 5201h: the load pass's backoff gate, its failure classes and its pass limit.
    "imgMayTry", "imgBackoff", "imgFailure", "imgPassAgain",
];
/// A load runs at most this many passes when its ref keeps changing under it.
pub const LOAD_PASSES: f64 = 4.0;

/// 1 MiB — a 256 px icon lies far below.
pub const MAX_ENCRYPTED_IMAGE_BYTES: f64 = 1_048_576.0;
/// 16 MiB — 200 generously sized emojis.
pub const MAX_ENCRYPTED_BUNDLE_BYTES: f64 = 16.0 * 1_048_576.0;
/// The house storage's name space for images.
pub const SPACE_IMAGE_STORAGE_PREFIX: &str = "space-images";
/// The own keys kept per house.
const OWN_KEYS_MAX: usize = 20;
/// The retry gap after a transient failure: 1 min, doubling, at most 1 h.
const RETRY_BASE_MS: f64 = 60_000.0;
const RETRY_MAX_MS: f64 = 3_600_000.0;
/// The group image: the longest data URL a member takes.
pub const GROUP_AVATAR_MAX_CHARS: usize = 120_000;
/// A received group name: wider than the 40 of the field.
const GROUP_NAME_WIRE_MAX: usize = 200;

fn bad(e: &str) -> Stop {
    Stop::Err(super::bad(e.into()))
}

fn f<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    jsx::get(v, k)
}

fn text(v: Option<&Jv>) -> Option<&[u16]> {
    jsx::as_str(v)
}

fn kind_of(v: Option<&Jv>) -> S<&'static str> {
    match v {
        Some(Jv::Str(t)) if *t == u16s("icon") => Ok("icon"),
        Some(Jv::Str(t)) if *t == u16s("emoji") => Ok("emoji"),
        _ => Err(bad("house images: `kind` is icon or emoji")),
    }
}

// ── the ref store ───────────────────────────────────────────────────────────

/// `JSON.parse(readLocal(KEY) ?? '{}')`, `{}` where it throws.
fn read_all(raw: Option<&Jv>) -> Jv {
    let t = match raw {
        Some(Jv::Str(t)) => lossy(t),
        _ => "{}".into(),
    };
    Jv::parse(&t).unwrap_or_else(|| Jv::Obj(Default::default()))
}

/// `all[spaceId]` as JavaScript reads it: `null` throws.
fn member<'a>(all: &'a Jv, space: &str) -> S<Option<&'a Jv>> {
    match all {
        Jv::Null => Err(pjs::type_err().into()),
        other => Ok(f(Some(other), space)),
    }
}

/// `loadSpaceImageRefs`: `readRefs()[spaceId] ?? {}`.
fn load(all: &Jv, space: &str) -> S<Jv> {
    Ok(js::or(member(all, space)?, Jv::Obj(Default::default())))
}

fn save(all: &mut Jv, space: &str, entry: Jv) -> S<()> {
    js::assign(all, space, entry)?;
    Ok(())
}

fn written(all: &Jv) -> Jv {
    Jv::Str(u16s(&all.text()))
}

fn space_of(v: Option<&Jv>) -> String {
    lossy(&tpl(v))
}

/// `{...entry, k: v, …}` with `undefined` keeping its place.
fn with(entry: &Jv, set: &[(&str, Option<Jv>)]) -> Jv {
    let mut o = Lit::new();
    o.spread(Some(entry));
    for (k, v) in set {
        o.set(k, v.clone());
    }
    o.done()
}

/// `(entry.ownKeys ?? [])` as the list and the text JavaScript would call
/// `filter`/`includes` on; anything else throws.
enum Own<'a> {
    List(&'a [Jv]),
    Text(&'a [u16]),
}

fn own_of(entry: Option<&Jv>) -> S<Own<'_>> {
    match f(entry, "ownKeys") {
        None | Some(Jv::Null) => Ok(Own::List(&[])),
        Some(Jv::Arr(a)) => Ok(Own::List(a)),
        Some(Jv::Str(t)) => Ok(Own::Text(t)),
        _ => Err(pjs::type_err().into()),
    }
}

fn includes(own: &Own, key: &Jv) -> bool {
    match own {
        Own::List(a) => a.iter().any(|k| js::same(k, key)),
        Own::Text(t) => {
            let k = jsx::to_js_string(Some(key));
            k.is_empty() || t.windows(k.len()).any(|w| w == &k[..])
        }
    }
}

/// `own.filter((k) => k !== key)` — a text has no `filter`.
fn without(own: &Own, key: &Jv) -> S<Vec<Jv>> {
    match own {
        Own::List(a) => Ok(a.iter().filter(|k| !k.strict_eq(key)).cloned().collect()),
        Own::Text(_) => Err(pjs::type_err().into()),
    }
}

// ── the receive hardening ───────────────────────────────────────────────────

fn is_hex_lower(u: u16) -> bool {
    matches!(u, 0x30..=0x39 | 0x61..=0x66)
}

/// `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/`.
fn is_uuid(s: &[u16]) -> bool {
    let groups = [8, 4, 4, 4, 12];
    let parts: Vec<&[u16]> = s.split(|u| *u == u16::from(b'-')).collect();
    parts.len() == 5 && parts.iter().zip(groups).all(|(p, n)| p.len() == n && p.iter().all(|u| is_hex_lower(*u)))
}

/// `storageKeyBelongsToSpace(key, spaceId)`.
fn key_belongs(key: &[u16], space: &[u16]) -> bool {
    if space.is_empty() {
        return false;
    }
    let parts: Vec<&[u16]> = key.split(|u| *u == u16::from(b'/')).collect();
    parts.len() == 3
        && (parts[0] == u16s("space-images").as_slice() || parts[0] == u16s("room-task-attachments").as_slice())
        && parts[1] == space
        && is_uuid(parts[2])
}

/// `/^[A-Za-z0-9_-]{1,128}$/`.
fn folder_ok(s: &[u16]) -> bool {
    (1..=128).contains(&s.len()) && s.iter().all(|u| matches!(*u, 0x30..=0x39 | 0x41..=0x5A | 0x61..=0x7A | 0x5F | 0x2D))
}

fn str_or_empty(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Str(t)) => Jv::Str(t.clone()),
        _ => Jv::Str(U16::new()),
    }
}

/// `sanitizeSpaceImageRef(raw, maxBytes, spaceId)`.
fn sanitize(raw: Option<&Jv>, max: f64, space: &[u16]) -> Option<Jv> {
    let r @ Some(Jv::Obj(_) | Jv::Arr(_)) = raw else { return None };
    let empty: &[u16] = &[];
    let key = text(f(r, "storageKey")).unwrap_or(empty);
    let k64 = text(f(r, "keyB64")).unwrap_or(empty);
    let iv = text(f(r, "ivB64")).unwrap_or(empty);
    let size = match f(r, "size") {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    };
    if key.is_empty() || key.len() > 512 || !key_belongs(key, space) {
        return None;
    }
    if k64.is_empty() || k64.len() > 64 || iv.is_empty() || iv.len() > 32 {
        return None;
    }
    if size <= 0.0 || size > max {
        return None;
    }
    let provider = match f(r, "provider") {
        Some(Jv::Str(t)) if !t.is_empty() => Some(Jv::Str(t.clone())),
        _ => None,
    };
    let folder = match f(r, "folderId") {
        Some(Jv::Str(t)) if folder_ok(t) => Some(Jv::Str(t.clone())),
        _ => None,
    };
    let mut o = Lit::new();
    o.set("storageKey", Some(Jv::Str(key.to_vec())))
        .set("provider", provider)
        .set("keyB64", Some(Jv::Str(k64.to_vec())))
        .set("ivB64", Some(Jv::Str(iv.to_vec())))
        .set("size", Some(Jv::Num(size)))
        .set("mime", Some(str_or_empty(f(r, "mime"))))
        .set("uploadedBy", Some(str_or_empty(f(r, "uploadedBy"))))
        .set("uploadedAt", Some(str_or_empty(f(r, "uploadedAt"))))
        .set("folderId", folder);
    Some(o.done())
}

/// `sanitizeEmojiBundleRef(raw, spaceId)`.
fn sanitize_bundle(raw: Option<&Jv>, space: &[u16]) -> Option<Jv> {
    let base = sanitize(raw, MAX_ENCRYPTED_BUNDLE_BYTES, space)?;
    // `Math.max(0, Math.floor(count))` — NaN stays NaN.
    let count = match f(raw, "count") {
        Some(Jv::Num(n)) => {
            let fl = n.floor();
            if fl.is_nan() { f64::NAN } else { fl.max(0.0) }
        }
        _ => 0.0,
    };
    Some(with(&base, &[("count", Some(Jv::Num(count)))]))
}

fn key_of(v: Option<&Jv>) -> Jv {
    // `x?.storageKey ?? ''`
    js::or(f(v, "storageKey"), Jv::Str(U16::new()))
}

// ── the group image and name ────────────────────────────────────────────────

/// `/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/`.
fn avatar_ok(s: &[u16]) -> bool {
    let s = lossy(s);
    let Some(rest) = ["data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,"].iter().find_map(|p| s.strip_prefix(p)) else {
        return false;
    };
    let body = rest.trim_end_matches('=');
    let pad = rest.len() - body.len();
    pad <= 2 && !body.is_empty() && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

fn avatar(raw: Option<&Jv>) -> Option<Jv> {
    match raw {
        Some(Jv::Str(t)) if t.is_empty() => Some(Jv::Str(U16::new())),
        Some(Jv::Str(t)) if t.len() <= GROUP_AVATAR_MAX_CHARS && avatar_ok(t) => Some(Jv::Str(t.clone())),
        _ => None,
    }
}

fn group_name(raw: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Str(t)) = raw else { return None };
    let name = jsx::trim(t);
    (!name.is_empty() && name.len() <= GROUP_NAME_WIRE_MAX).then(|| Jv::Str(name.to_vec()))
}

fn out(o: Option<Jv>) -> Jv {
    o.unwrap_or(Jv::Null)
}

fn obj(members: &[(&str, Option<Jv>)]) -> Jv {
    let mut o = Lit::new();
    for (k, v) in members {
        o.set(k, v.clone());
    }
    o.done()
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "imgRefsLoad" => {
            let (raw, s) = (a("raw")?, a("spaceId")?);
            load(&read_all(raw.as_ref()), &space_of(s.as_ref()))?
        }
        "imgRefsSave" => {
            let (raw, s, e) = (a("raw")?, a("spaceId")?, a("entry")?);
            let mut all = read_all(raw.as_ref());
            save(&mut all, &space_of(s.as_ref()), e.unwrap_or(Jv::Null))?;
            written(&all)
        }
        "imgRefsClear" => {
            let (raw, s) = (a("raw")?, a("spaceId")?);
            let mut all = read_all(raw.as_ref());
            // `delete all[spaceId]` — on `null` it throws.
            if matches!(all, Jv::Null) {
                return Err(pjs::type_err().into());
            }
            js::delete(&mut all, &space_of(s.as_ref()))?;
            written(&all)
        }
        "imgOwnRemember" => {
            let (raw, s, k) = (a("raw")?, a("spaceId")?, a("storageKey")?);
            let space = space_of(s.as_ref());
            let key = k.unwrap_or(Jv::Null);
            let mut all = read_all(raw.as_ref());
            let entry = load(&all, &space)?;
            let mut own = without(&own_of(Some(&entry))?, &key)?;
            own.push(key);
            let from = own.len().saturating_sub(OWN_KEYS_MAX);
            let next = with(&entry, &[("ownKeys", Some(Jv::Arr(own[from..].to_vec())))]);
            save(&mut all, &space, next)?;
            written(&all)
        }
        "imgOwnHas" => {
            let (raw, s, k) = (a("raw")?, a("spaceId")?, a("storageKey")?);
            let all = read_all(raw.as_ref());
            let entry = load(&all, &space_of(s.as_ref()))?;
            Jv::Bool(includes(&own_of(Some(&entry))?, &k.unwrap_or(Jv::Null)))
        }
        "imgOwnForget" => {
            let (raw, s, k) = (a("raw")?, a("spaceId")?, a("storageKey")?);
            let space = space_of(s.as_ref());
            let key = k.unwrap_or(Jv::Null);
            let mut all = read_all(raw.as_ref());
            let entry = member(&all, &space)?.cloned();
            let own = f(entry.as_ref(), "ownKeys");
            if !jsx::truthy(entry.as_ref()) || !jsx::truthy(own) || !includes(&own_of(entry.as_ref())?, &key) {
                return Ok(Some(Jv::Null));
            }
            let next = with(entry.as_ref().unwrap(), &[("ownKeys", Some(Jv::Arr(without(&own_of(entry.as_ref())?, &key)?)))]);
            save(&mut all, &space, next)?;
            written(&all)
        }
        "imgKeyBelongs" => {
            let (k, s) = (a("key")?, a("spaceId")?);
            let key = text(k.as_ref()).ok_or_else(|| Stop::Err(pjs::type_err()))?;
            Jv::Bool(key_belongs(key, &tpl(s.as_ref())))
        }
        "imgSanitize" => {
            let (raw, max, s) = (a("raw")?, a("maxBytes")?, a("spaceId")?);
            out(sanitize(raw.as_ref(), pjs::number(max.as_ref()), &tpl(s.as_ref())))
        }
        "imgSanitizeBundle" => {
            let (raw, s) = (a("raw")?, a("spaceId")?);
            out(sanitize_bundle(raw.as_ref(), &tpl(s.as_ref())))
        }
        // `applyIncomingImageRefs`: `{changed}` and, when it changed, the text to write.
        "imgApplyIncoming" => {
            let (raw, s, inc) = (a("raw")?, a("spaceId")?, a("incoming")?);
            let space = space_of(s.as_ref());
            let mut all = read_all(raw.as_ref());
            let entry = load(&all, &space)?;
            let icon = sanitize(f(inc.as_ref(), "icon"), MAX_ENCRYPTED_IMAGE_BYTES, &tpl(s.as_ref()));
            let bundle = sanitize_bundle(f(inc.as_ref(), "emojiBundle"), &tpl(s.as_ref()));
            let changed = !js::same(&key_of(icon.as_ref()), &key_of(f(Some(&entry), "icon")))
                || !js::same(&key_of(bundle.as_ref()), &key_of(f(Some(&entry), "emojiBundle")));
            if !changed {
                obj(&[("changed", Some(Jv::Bool(false)))])
            } else {
                save(&mut all, &space, with(&entry, &[("icon", icon), ("emojiBundle", bundle)]))?;
                obj(&[("changed", Some(Jv::Bool(true))), ("text", Some(written(&all)))])
            }
        }
        // `${SPACE_IMAGE_STORAGE_PREFIX}/${spaceId}/${imageId}`
        "imgStorageKey" => {
            let (s, id) = (a("spaceId")?, a("imageId")?);
            let mut k = u16s(SPACE_IMAGE_STORAGE_PREFIX);
            k.push(u16::from(b'/'));
            k.extend(tpl(s.as_ref()));
            k.push(u16::from(b'/'));
            k.extend(tpl(id.as_ref()));
            Jv::Str(k)
        }
        // The ref an upload makes (`uploadEncryptedBlob`'s answer).
        "imgRef" => {
            let (d, k, iv, size, mime, by) = (a("direct")?, a("keyB64")?, a("ivB64")?, a("size")?, a("mime")?, a("uploadedBy")?);
            let d = d.as_ref();
            obj(&[
                ("storageKey", f(d, "storageKey").cloned()),
                ("provider", f(d, "provider").cloned()),
                ("folderId", f(d, "folderId").cloned()),
                ("keyB64", k),
                ("ivB64", iv),
                ("size", size),
                ("mime", mime),
                ("uploadedBy", by),
                ("uploadedAt", Some(super::sync::ask::iso_of(r.at))),
            ])
        }
        // After an upload: the entry with the new ref and its loaded mark; the
        // old ref to delete when it is another object.
        "imgUploaded" => {
            let (raw, s, k, rf, count) = (a("raw")?, a("spaceId")?, a("kind")?, a("ref")?, a("count")?);
            let space = space_of(s.as_ref());
            let kind = kind_of(k.as_ref())?;
            let rf = rf.unwrap_or(Jv::Null);
            let mut all = read_all(raw.as_ref());
            let entry = load(&all, &space)?;
            let (slot, mark, put) = match kind {
                "icon" => ("icon", "iconLoadedKey", rf.clone()),
                _ => ("emojiBundle", "emojiLoadedKey", with(&rf, &[("count", count)])),
            };
            let old = f(Some(&entry), slot).cloned();
            save(&mut all, &space, with(&entry, &[(slot, Some(put.clone())), (mark, f(Some(&rf), "storageKey").cloned())]))?;
            let gone = old.filter(|o| jsx::truthy(Some(o)) && !jsx::same(f(Some(o), "storageKey"), f(Some(&rf), "storageKey")));
            obj(&[("text", Some(written(&all))), ("ref", Some(put)), ("old", gone)])
        }
        // A drop: `null` when there is nothing; else the entry without it and the old ref.
        "imgDropped" => {
            let (raw, s, k) = (a("raw")?, a("spaceId")?, a("kind")?);
            let space = space_of(s.as_ref());
            let (slot, mark) = if kind_of(k.as_ref())? == "icon" { ("icon", "iconLoadedKey") } else { ("emojiBundle", "emojiLoadedKey") };
            let mut all = read_all(raw.as_ref());
            let entry = load(&all, &space)?;
            let Some(old) = f(Some(&entry), slot).filter(|o| o.truthy()).cloned() else { return Ok(Some(Jv::Null)) };
            save(&mut all, &space, with(&entry, &[(slot, None), (mark, None)]))?;
            obj(&[("text", Some(written(&all))), ("old", Some(old))])
        }
        // `deleteSpaceImage`: only an own key; an old platform ref has nothing to delete.
        "imgDeletePlan" => {
            let (raw, s, rf) = (a("raw")?, a("spaceId")?, a("ref")?);
            let all = read_all(raw.as_ref());
            let entry = load(&all, &space_of(s.as_ref()))?;
            let key = f(rf.as_ref(), "storageKey").cloned().unwrap_or(Jv::Null);
            Jv::s(if !includes(&own_of(Some(&entry))?, &key) {
                "skip"
            } else if jsx::truthy(f(rf.as_ref(), "provider")) {
                "delete"
            } else {
                "forget"
            })
        }
        // What is due to load: the current ref, unless loaded or failed for good.
        "imgDue" => {
            let (raw, s, k) = (a("raw")?, a("spaceId")?, a("kind")?);
            let (slot, loaded, failed) = if kind_of(k.as_ref())? == "icon" { ("icon", "iconLoadedKey", "iconFailedKey") } else { ("emojiBundle", "emojiLoadedKey", "emojiFailedKey") };
            let all = read_all(raw.as_ref());
            let entry = load(&all, &space_of(s.as_ref()))?;
            let cur = f(Some(&entry), slot);
            let key = f(cur, "storageKey");
            if jsx::truthy(cur) && !jsx::same(f(Some(&entry), loaded), key) && !jsx::same(f(Some(&entry), failed), key) {
                cur.cloned().unwrap()
            } else {
                Jv::Null
            }
        }
        // A ref without provider lay in the former platform bucket: gone for good.
        "imgFetchPlan" => Jv::s(if jsx::truthy(f(a("ref")?.as_ref(), "provider")) { "fetch" } else { "gone" }),
        // The bytes that came against the hard cap (a ref may declare a small size).
        "imgTooBig" => {
            let (size, k) = (a("size")?, a("kind")?);
            let cap = if kind_of(k.as_ref())? == "icon" { MAX_ENCRYPTED_IMAGE_BYTES } else { MAX_ENCRYPTED_BUNDLE_BYTES };
            Jv::Bool(jsx::gt(size.as_ref(), Some(&Jv::Num(cap))))
        }
        // A loaded state: superseded meanwhile, taken (with its mark) or rejected for good.
        "imgTake" => {
            let (raw, s, k, key, mime, len) = (a("raw")?, a("spaceId")?, a("kind")?, a("storageKey")?, a("mime")?, a("dataUrlLength")?);
            let space = space_of(s.as_ref());
            let kind = kind_of(k.as_ref())?;
            let mut all = read_all(raw.as_ref());
            let latest = load(&all, &space)?;
            let slot = if kind == "icon" { "icon" } else { "emojiBundle" };
            if !jsx::same(f(f(Some(&latest), slot), "storageKey"), key.as_ref()) {
                return Ok(Some(obj(&[("result", Some(Jv::s("superseded")))])));
            }
            let take = kind == "emoji"
                || (text(mime.as_ref()).is_some_and(|m| m.starts_with(&u16s("image/"))) && pjs::number(len.as_ref()) <= super::look::IMAGE_MAX_CHARS as f64);
            let (result, mark) = match (kind, take) {
                ("icon", true) => ("taken", "iconLoadedKey"),
                ("icon", false) => ("rejected", "iconFailedKey"),
                _ => ("taken", "emojiLoadedKey"),
            };
            save(&mut all, &space, with(&latest, &[(mark, key)]))?;
            obj(&[("result", Some(Jv::s(result))), ("text", Some(written(&all)))])
        }
        // `markFailed`: only while it is still the current ref.
        "imgMarkFailed" => {
            let (raw, s, k, key) = (a("raw")?, a("spaceId")?, a("kind")?, a("storageKey")?);
            let space = space_of(s.as_ref());
            let (slot, mark) = if kind_of(k.as_ref())? == "icon" { ("icon", "iconFailedKey") } else { ("emojiBundle", "emojiFailedKey") };
            let mut all = read_all(raw.as_ref());
            let latest = load(&all, &space)?;
            if !jsx::same(f(f(Some(&latest), slot), "storageKey"), key.as_ref()) {
                Jv::Null
            } else {
                save(&mut all, &space, with(&latest, &[(mark, key)]))?;
                written(&all)
            }
        }
        "imgRetryGap" => {
            let n = pjs::number(a("failures")?.as_ref());
            Jv::Num(RETRY_MAX_MS.min(RETRY_BASE_MS * 2f64.powf(n - 1.0)))
        }
        // A storage key in its backoff waits until its time.
        "imgMayTry" => {
            let (nb, now) = (a("notBefore")?, a("now")?);
            Jv::Bool(match nb {
                None | Some(Jv::Null) => true,
                b => !(pjs::number(now.as_ref()) < pjs::number(b.as_ref())),
            })
        }
        // A transient failure: one more, the next try after the growing gap.
        "imgBackoff" => {
            let (prev, now) = (a("failures")?, a("now")?);
            let n = match prev {
                None | Some(Jv::Null) => 0.0,
                p => pjs::number(p.as_ref()),
            } + 1.0;
            let gap = RETRY_MAX_MS.min(RETRY_BASE_MS * 2f64.powf(n - 1.0));
            obj(&[("failures", Some(Jv::Num(n))), ("notBefore", Some(Jv::Num(pjs::number(now.as_ref()) + gap)))])
        }
        // Rejected content does not change on the next download: marked for good;
        // nothing loaded (no bridge) and any other error wait in the backoff.
        "imgFailure" => {
            let kind = a("kind")?;
            Jv::Str(u16s(if kind.as_ref().is_some_and(|k| k.is_str("permanent")) { "markFailed" } else { "backoff" }))
        }
        // Another pass while the ref was superseded or a call came meanwhile — bounded.
        "imgPassAgain" => {
            let (pass, sup, again) = (a("pass")?, a("superseded")?, a("rerun")?);
            Jv::Bool((jsx::truthy(sup.as_ref()) || jsx::truthy(again.as_ref())) && pjs::number(pass.as_ref()) + 1.0 < LOAD_PASSES)
        }
        // The founder's re-upload: an image or emojis without a loadable ref.
        "imgMigrateNeed" => {
            let (raw, s, img, count) = (a("raw")?, a("spaceId")?, a("iconIsImage")?, a("emojiCount")?);
            let all = read_all(raw.as_ref());
            let refs = load(&all, &space_of(s.as_ref()))?;
            let icon = jsx::truthy(img.as_ref()) && !jsx::truthy(f(f(Some(&refs), "icon"), "provider"));
            let bundle = pjs::number(count.as_ref()) > 0.0 && !jsx::truthy(f(f(Some(&refs), "emojiBundle"), "provider"));
            obj(&[("icon", Some(Jv::Bool(icon))), ("bundle", Some(Jv::Bool(bundle)))])
        }
        "groupAvatarAccept" => out(avatar(a("raw")?.as_ref())),
        "groupNameAccept" => out(group_name(a("raw")?.as_ref())),
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_belongs_only_in_its_shape() {
        let s = u16s("s1");
        assert!(key_belongs(&u16s("space-images/s1/0a1b2c3d-0000-4000-8000-00000000000f"), &s));
        assert!(!key_belongs(&u16s("space-images/s1/0A1B2C3D-0000-4000-8000-00000000000F"), &s));
        assert!(!key_belongs(&u16s("space-images/s1/../0a1b2c3d-0000-4000-8000-00000000000f"), &s));
        assert!(!key_belongs(&u16s("space-images/s1/0a1b2c3d-0000-4000-8000-00000000000f"), &[]));
    }

    #[test]
    fn the_group_image_is_a_small_inline_picture_only() {
        assert!(avatar_ok(&u16s("data:image/png;base64,AAAA==")));
        assert!(!avatar_ok(&u16s("data:image/png;base64,AAAA===")));
        assert!(!avatar_ok(&u16s("data:image/png;base64,")));
        assert!(!avatar_ok(&u16s("https://x/y.png")));
        assert_eq!(avatar(Some(&Jv::s(""))).map(|v| v.text()), Some("\"\"".into()));
    }

    #[test]
    fn the_retry_gap_doubles_up_to_an_hour() {
        let gap = |n: f64| RETRY_MAX_MS.min(RETRY_BASE_MS * 2f64.powf(n - 1.0));
        assert_eq!(gap(1.0), 60_000.0);
        assert_eq!(gap(3.0), 240_000.0);
        assert_eq!(gap(40.0), RETRY_MAX_MS);
    }
}
