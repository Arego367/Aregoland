//! The rules around sending a support message, a follow-up, a close and a
//! report (2729, 2729bc, 3295n, 3303o, 3375bi), moved from
//! `src/app/lib/support-message.ts` and `report-send.ts` (3642bi): which
//! attachments may not go, what the server's answer means, the media names
//! inside a report's zip. The sending itself (`fetch`) stays on the web; it
//! asks here once the server answered.

use serde_json::{json, Value};

use super::canonical::trim;
use crate::jsv::jv::{lossy, Jv};
use crate::js::js_num;
use crate::viewmodel::CoreError;

/// The most characters the server takes — `SUPPORT_TEXT_MAX` in
/// signaling-server/support-intake.js.
pub const SUPPORT_TEXT_MAX: i64 = 4000;
/// What the window takes as attachments, mirrored from
/// signaling-server/support-attachment.js (the server decides by the bytes;
/// this only spares a person the upload of something that would be refused).
pub const SUPPORT_FILE_TYPES: [&str; 4] = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
pub const SUPPORT_FILE_MAX: f64 = 10.0 * 1024.0 * 1024.0;
pub const SUPPORT_FILES_SUM_MAX: f64 = 25.0 * 1024.0 * 1024.0;
pub const SUPPORT_FILES_MAX: usize = 10;

/// The reasons of the report window, as the server knows them (`REPORT_REASONS`).
pub const REPORT_REASONS: [&str; 6] = ["insult", "spam", "inappropriate", "threat", "mobbing", "other"];
/// The note's length — `REPORT_NOTE_MAX` in report-intake.js.
pub const REPORT_NOTE_MAX: i64 = 4000;
/// The media zip — `REPORT_MEDIA_MAX` in report-intake.js.
pub const REPORT_MEDIA_MAX: i64 = 80 * 1024 * 1024;

/// One attachment as the check sees it: its type and its size.
#[derive(Debug, Clone)]
pub struct FileInfo {
    /// `type`.
    pub kind: String,
    pub size: f64,
}

impl FileInfo {
    /// `{type, size}`, nothing else.
    pub fn read(v: Value) -> Result<FileInfo, String> {
        let mut m = crate::jsv::wire::Members::object(v, "attachment")?;
        let f = FileInfo { kind: m.string("type")?, size: m.number("size")? };
        m.done()?;
        Ok(f)
    }
}

/// `checkSupportFiles`: which attachments may not go — checked before
/// anything is read or sent.
pub fn check_files(files: &[FileInfo]) -> Option<&'static str> {
    if files.len() > SUPPORT_FILES_MAX {
        return Some("files-too-large");
    }
    // 2941i: an empty type is no refusal — some pickers (Android, older
    // WebViews) hand over a valid JPEG without one. The server types every
    // file by its bytes anyway.
    if files.iter().any(|f| !f.kind.is_empty() && !SUPPORT_FILE_TYPES.contains(&f.kind.as_str())) {
        return Some("file-type");
    }
    if files.iter().any(|f| f.size > SUPPORT_FILE_MAX) {
        return Some("file-too-large");
    }
    if files.iter().map(|f| f.size).sum::<f64>() > SUPPORT_FILES_SUM_MAX {
        return Some("files-too-large");
    }
    None
}

/// `typeof v === "number" && Number.isInteger(v) && v > 0`.
fn positive_integer(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && *n > 0.0 => Some(*n),
        _ => None,
    }
}

fn is_ticket_id(v: Option<&Jv>) -> bool {
    // /^[0-9a-f]{32}$/
    v.and_then(Jv::as_str).is_some_and(|s| s.len() == 32 && s.iter().all(|&u| matches!(u, 0x30..=0x39 | 0x61..=0x66)))
}

fn refused(reason: &str) -> Value {
    json!({ "ok": false, "reason": reason })
}

/// `supportResultFromResponse`: the server's answer as a result. `rest` holds
/// what the answer's body said (`error`, `ticket`, `missing`, `issue`; a
/// member left out is `undefined`).
pub fn send_result(status: f64, rest: &Jv) -> Value {
    if (200.0..300.0).contains(&status) {
        let ticket = rest.get("ticket");
        return json!({
            "ok": true,
            "ticket": if is_ticket_id(ticket) { Value::String(lossy(ticket.and_then(Jv::as_str).unwrap_or_default())) } else { Value::Null },
            "filesMissing": positive_integer(rest.get("missing")).map(crate::jsv::jv::num_value).unwrap_or(json!(0)),
            "issue": positive_integer(rest.get("issue")).map(crate::jsv::jv::num_value).unwrap_or(Value::Null),
        });
    }
    let error = rest.get("error");
    let is = |e: &str| error.is_some_and(|x| x.is_str(e));
    if is("followup_unknown") || is("ticket_invalid") || is("issue_invalid") {
        return refused("followup-gone");
    }
    // A follow-up already waits (sent from another device of the same
    // person): it is on us to answer.
    if is("followup_waiting") {
        return refused("followup-waiting");
    }
    if is("attachment_type") {
        return refused("file-type");
    }
    if is("attachment_too_large") {
        return refused("file-too-large");
    }
    if is("attachments_too_large") || is("attachments_too_many") {
        return refused("files-too-large");
    }
    if is("attachment_broken") || is("attachment_empty") {
        return refused("file-broken");
    }
    // 3295 — the recording is cut to the server's limit before it goes; past
    // it is no case a person can resolve.
    if is("diagnostics_too_large") {
        return refused("unavailable");
    }
    if is("text_too_long") || status == 413.0 {
        return refused("too-long");
    }
    if status == 429.0 {
        return refused("rate-limited");
    }
    // 403 `no_al_id`: the proven session has no AL-ID yet — it comes with the
    // next login.
    if status == 401.0 || is("no_al_id") {
        return refused("no-session");
    }
    refused("unavailable")
}

/// `supportDoneResult`: a 404 `issue_gone` means nothing of the request
/// stands any more (its issue went after 90 days) — closed is what is left,
/// so that is no refusal; any other 404 is one (3384i).
pub fn done_result(status: f64, error: Option<&Jv>) -> Value {
    let is = |e: &str| error.is_some_and(|x| x.is_str(e));
    if (200.0..300.0).contains(&status) || (status == 404.0 && is("issue_gone")) {
        return json!({ "ok": true });
    }
    if status == 401.0 || is("no_al_id") {
        return refused("no-session");
    }
    if status == 429.0 {
        return refused("rate-limited");
    }
    refused("unavailable")
}

/// The file endings of the media types a report carries.
const EXT: [(&str, &str); 15] = [
    ("image/jpeg", "jpg"),
    ("image/png", "png"),
    ("image/webp", "webp"),
    ("image/gif", "gif"),
    ("image/heic", "heic"),
    ("video/mp4", "mp4"),
    ("video/quicktime", "mov"),
    ("video/webm", "webm"),
    ("audio/webm", "webm"),
    ("audio/ogg", "ogg"),
    ("audio/mp4", "m4a"),
    ("audio/aac", "aac"),
    ("audio/mpeg", "mp3"),
    ("audio/wav", "wav"),
    ("application/pdf", "pdf"),
];

/// A value as a template literal or `RegExp.exec` turns it into text, for
/// the primitives (`null`/`undefined` are left to the caller).
fn text_of(v: &Jv) -> Option<String> {
    match v {
        Jv::Str(s) => Some(lossy(s)),
        Jv::Num(n) => Some(js_num(*n)),
        Jv::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

/// `extOf(mime, name)`.
fn ext_of(mime: Option<&Jv>, name: Option<&Jv>) -> Result<String, CoreError> {
    // `(mime ?? "").split(";")[0].trim().toLowerCase()`
    let m = match mime {
        None | Some(Jv::Null) => String::new(),
        Some(Jv::Str(s)) => {
            let head: Vec<u16> = s.split(|&u| u == u16::from(b';')).next().unwrap_or_default().to_vec();
            lossy(trim(&head)).to_lowercase()
        }
        Some(_) => return Err(crate::jsv::jv::type_error("(mime ?? \"\").split is not a function")),
    };
    if let Some((_, e)) = EXT.iter().find(|(k, _)| *k == m) {
        return Ok(e.to_string());
    }
    // `/\.([A-Za-z0-9]{1,8})$/.exec(name ?? "")`
    let name = match name {
        None | Some(Jv::Null) => String::new(),
        Some(v) => text_of(v).unwrap_or_default(),
    };
    let tail: Vec<char> = name.chars().rev().take_while(char::is_ascii_alphanumeric).collect();
    let dot = name.len() > tail.len() && name.as_bytes()[name.len() - tail.len() - 1] == b'.';
    Ok(if dot && !tail.is_empty() {
        // The last up to 8 marks after a dot; more than 8 has no match.
        if tail.len() <= 8 {
            tail.iter().rev().collect::<String>().to_ascii_lowercase()
        } else {
            "bin".into()
        }
    } else {
        "bin".into()
    })
}

/// `reportMediaName(n, item)`: `medien/<n>.<ext>` — the type the item says,
/// else its blob's, else the file name's ending, else `bin`.
pub fn media_name(args: &Jv) -> Result<String, CoreError> {
    let n = match args.get("n") {
        None => "undefined".into(),
        Some(Jv::Null) => "null".into(),
        Some(v) => text_of(v).unwrap_or_default(),
    };
    // `item.mime || item.blob?.type`
    let mime = match args.get("mime") {
        Some(m) if m.truthy() => Some(m.clone()),
        _ => args.get("blobType").cloned(),
    };
    Ok(format!("medien/{n}.{}", ext_of(mime.as_ref(), args.get("fileName"))?))
}

/// The limits the web shows and checks against, as one table.
pub fn limits() -> Value {
    json!({
        "supportTextMax": SUPPORT_TEXT_MAX,
        "supportFileTypes": SUPPORT_FILE_TYPES,
        "supportFileMax": SUPPORT_FILE_MAX as i64,
        "supportFilesSumMax": SUPPORT_FILES_SUM_MAX as i64,
        "supportFilesMax": SUPPORT_FILES_MAX,
        "reportReasons": REPORT_REASONS,
        "reportNoteMax": REPORT_NOTE_MAX,
        "reportMediaMax": REPORT_MEDIA_MAX,
        "reportProofVersion": super::canonical::REPORT_PROOF_VERSION,
    })
}

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("report send: {what}"))
}

// ── 4457ae: a chat report's own rules, from `report-send.ts` ───────────────

/// `reportKindOf(msg)`: text, a call and a task marker read as text; a video
/// by its type; else the media kind the chat names (card 4's
/// `chatMediaKindOf`, handed in as `mediaKind`): voice, photo, else file.
pub fn report_kind(m: &Jv) -> &'static str {
    let ty = m.get("type");
    if ty.is_some_and(|t| t.is_str("text") || t.is_str("call") || t.is_str("task_discussion_marker")) {
        return "text";
    }
    if matches!(m.get("fileMime"), Some(Jv::Str(s)) if s.starts_with(&crate::jsv::jv::u16s("video/"))) {
        return "video";
    }
    match m.get("mediaKind") {
        Some(k) if k.is_str("voice") => "voice",
        Some(k) if k.is_str("photo") => "photo",
        _ => "file",
    }
}

/// `reportTimeOf(msg)`: `at` when it is a number, else the timestamp, else 0.
/// (`Date.parse` read for the forms the app writes, `parse_iso`.)
pub fn report_time(m: &Jv) -> f64 {
    if let Some(Jv::Num(n)) = m.get("at") {
        if n.is_finite() {
            return *n;
        }
    }
    match m.get("timestamp") {
        Some(Jv::Str(t)) => crate::js::parse_iso(&lossy(t)).map_or(0.0, |ms| ms as f64),
        _ => 0.0,
    }
}

fn member(m: &Jv, k: &str) -> Jv {
    m.get(k).cloned().unwrap_or(Jv::Null)
}

/// `reportItems(chosen)` without the bytes: sorted by time (stable), each
/// with `from` — the chosen message it came from, whose bytes the web adds.
fn report_items(i: &Jv) -> Result<Jv, CoreError> {
    let Some(Jv::Arr(chosen)) = i.get("chosen") else { return Err(bad("`chosen` is no list")) };
    let mut order: Vec<(usize, f64)> = chosen.iter().enumerate().map(|(n, c)| (n, report_time(c.get("msg").unwrap_or(&Jv::Null)))).collect();
    order.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
    let mut out = Vec::new();
    for (n, at) in order {
        let c = &chosen[n];
        let msg = c.get("msg").cloned().unwrap_or(Jv::Null);
        let kind = report_kind(&msg);
        let mine = msg.get("sender").is_some_and(|s| s.is_str("me"));
        let mut it = Jv::obj();
        it.set("from", Jv::Num(n as f64));
        it.set("mine", Jv::Bool(mine));
        it.set("name", if mine { Jv::s("") } else { member(c, "senderName") });
        it.set("deviceId", if mine { Jv::Null } else { member(c, "senderDeviceId") });
        it.set("at", Jv::Num(at));
        it.set("kind", Jv::s(kind));
        let text = if kind == "voice" {
            Jv::s("")
        } else {
            match msg.get("text") {
                Some(t) if t.truthy() => t.clone(),
                _ if kind == "file" => match msg.get("fileName") {
                    None | Some(Jv::Null) => Jv::s(""),
                    Some(f) => f.clone(),
                },
                _ => Jv::s(""),
            }
        };
        it.set("text", text);
        it.set("reported", Jv::Bool(c.get("reported").is_some_and(Jv::truthy)));
        if kind != "text" {
            if let Some(v) = msg.get("fileMime") {
                it.set("mime", v.clone());
            }
            if let Some(v) = msg.get("fileName") {
                it.set("fileName", v.clone());
            }
        }
        out.push(Jv::Obj(it));
    }
    Ok(Jv::Arr(out))
}

/// The note as it goes: `note.trim()`; too long past [`REPORT_NOTE_MAX`].
fn note_of(i: &Jv) -> (Jv, bool) {
    let n = match i.get("note") {
        Some(Jv::Str(s)) => trim(s).to_vec(),
        _ => Vec::new(),
    };
    let long = n.len() as i64 > REPORT_NOTE_MAX;
    (Jv::Str(n), long)
}

/// `{kind, name, deviceId?}` — the device only when there is one.
fn target_of(t: Option<&Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("kind", t.and_then(|t| t.get("kind")).cloned().unwrap_or(Jv::Null));
    o.set("name", t.and_then(|t| t.get("name")).cloned().unwrap_or(Jv::Null));
    if let Some(d) = t.and_then(|t| t.get("deviceId")).filter(|d| d.truthy()) {
        o.set("deviceId", d.clone());
    }
    Jv::Obj(o)
}

/// `version` and `platform`: the edition's version and the build's hash
/// joined by „+" (blanks left out); the system, „" for an edition without
/// one, „web" without an edition.
fn version_platform(i: &Jv) -> (Jv, Jv) {
    let ed = i.get("edition").filter(|e| !matches!(e, Jv::Null));
    let mut parts = Vec::new();
    for v in [ed.and_then(|e| e.get("version")), i.get("git")] {
        if let Some(v) = v.filter(|v| v.truthy()) {
            parts.push(match v {
                Jv::Str(s) => lossy(s),
                other => text_of(other).unwrap_or_default(),
            });
        }
    }
    let platform = match ed {
        None => Jv::s("web"),
        Some(e) => match e.get("system") {
            None | Some(Jv::Null) => Jv::s(""),
            Some(s) => s.clone(),
        },
    };
    (Jv::s(&parts.join("+")), platform)
}

/// The body around its media: `head` ends with `"media":`, `tail` follows the
/// media's JSON text — or `whole` without media.
fn body_parts(before: &[(&str, Jv)], media: bool, after: &[(&str, Jv)]) -> Value {
    let write = |out: &mut String, (k, v): &(&str, Jv), first: bool| {
        if !first {
            out.push(',');
        }
        crate::jsv::jv::write_str(&crate::jsv::jv::u16s(k), out);
        out.push(':');
        out.push_str(&v.text());
    };
    let mut head = String::from("{");
    for (n, m) in before.iter().enumerate() {
        write(&mut head, m, n == 0);
    }
    let mut tail = String::new();
    for m in after {
        write(&mut tail, m, false);
    }
    tail.push('}');
    if media {
        head.push_str(",\"media\":");
        json!({ "head": head, "tail": tail })
    } else {
        json!({ "whole": head + &tail })
    }
}

/// What `postReport` sends: the checks, the media's names and dates in the
/// zip, how many have no bytes, the body and its timeout.
fn post_plan(i: &Jv) -> Result<Value, CoreError> {
    let (note, long) = note_of(i);
    if long {
        return Ok(json!({ "refuse": "too-long" }));
    }
    let now = match i.get("now") {
        Some(Jv::Num(n)) => *n,
        _ => return Err(bad("`now` is no number")),
    };
    let Some(Jv::Arr(items)) = i.get("items") else { return Err(bad("`items` is no list")) };
    let (mut total, mut missing) = (0.0, 0);
    let mut entries = Vec::new();
    let mut messages = Vec::new();
    for (n, it) in items.iter().enumerate() {
        let mut file = None;
        if !it.get("kind").is_some_and(|k| k.is_str("text")) {
            match it.get("size") {
                Some(Jv::Num(size)) => {
                    total += size;
                    if total > REPORT_MEDIA_MAX as f64 {
                        return Ok(json!({ "refuse": "too-large" }));
                    }
                    let mut args = Jv::obj();
                    args.set("n", Jv::Num((entries.len() + 1) as f64));
                    for k in ["mime", "fileName", "blobType"] {
                        if let Some(v) = it.get(k) {
                            args.set(k, v.clone());
                        }
                    }
                    let name = media_name(&Jv::Obj(args))?;
                    let at = it.get("at").filter(|a| a.truthy()).and_then(|a| if let Jv::Num(x) = a { Some(*x) } else { None }).unwrap_or(now);
                    entries.push(json!({ "index": n, "name": name, "date": at }));
                    file = Some(name);
                }
                _ => missing += 1,
            }
        }
        let mut m = Jv::obj();
        for k in ["mine", "name", "deviceId", "at", "kind", "text"] {
            if let Some(v) = it.get(k) {
                m.set(k, v.clone());
            }
        }
        if let Some(f) = file {
            m.set("file", Jv::s(&f));
        }
        if let Some(v) = it.get("reported") {
            m.set("reported", v.clone());
        }
        messages.push(Jv::Obj(m));
    }
    let page = i.get("page").filter(|p| !matches!(p, Jv::Null));
    let extra = page.and_then(|p| p.get("extraReasons"));
    let reasons = match (i.get("reasons"), extra) {
        (Some(Jv::Arr(r)), Some(Jv::Arr(x))) if !x.is_empty() => Jv::Arr(r.iter().chain(x.iter()).cloned().collect()),
        (r, _) => r.cloned().unwrap_or(Jv::Null),
    };
    let mut before: Vec<(&str, Jv)> = vec![("target", target_of(i.get("target"))), ("reasons", reasons), ("note", note), ("messages", Jv::Arr(messages))];
    if let Some(part) = page.and_then(|p| p.get("part")).filter(|p| p.truthy()) {
        before.push(("page", part.clone()));
    }
    let house = page.and_then(|p| p.get("house")).filter(|h| !matches!(h, Jv::Null));
    if let Some(h) = house.filter(|h| h.get("space_id").is_some_and(Jv::truthy) || h.get("al_h_id").is_some_and(Jv::truthy)) {
        before.push(("house", h.clone()));
    }
    if matches!(extra, Some(Jv::Arr(x)) if x.iter().any(|r| r.is_str("copyright"))) {
        let p = page.unwrap();
        before.push(("name", match p.get("name") {
            None | Some(Jv::Null) => Jv::s(""),
            Some(n) => n.clone(),
        }));
        before.push(("good_faith", Jv::Bool(matches!(p.get("goodFaith"), Some(Jv::Bool(true))))));
    }
    let mut after: Vec<(&str, Jv)> = Vec::new();
    if let Some(proof) = i.get("proof").filter(|p| p.truthy()) {
        after.push(("proof", proof.clone()));
    }
    let (version, platform) = version_platform(i);
    after.push(("version", version));
    after.push(("platform", platform));
    after.push(("locale", member(i, "locale")));
    let mut body = body_parts(&before, !entries.is_empty(), &after);
    body["entries"] = Value::Array(entries.clone());
    body["mediaMissing"] = json!(missing);
    body["timeoutMs"] = json!(if entries.is_empty() { 30_000 } else { 400_000 });
    Ok(body)
}

/// What `postReportAmend` sends: the note checked, the body.
fn amend_plan(i: &Jv) -> Value {
    let (note, long) = note_of(i);
    if long {
        return json!({ "refuse": "too-long" });
    }
    let messages: Vec<Jv> = match i.get("messages") {
        Some(Jv::Arr(ms)) => ms.iter().map(|m| {
            let mut o = Jv::obj();
            for k in ["mine", "name", "deviceId", "at", "kind", "text", "reported"] {
                if let Some(v) = m.get(k) {
                    o.set(k, v.clone());
                }
            }
            Jv::Obj(o)
        }).collect(),
        _ => Vec::new(),
    };
    let mut before: Vec<(&str, Jv)> = vec![("ticket", member(i, "ticket")), ("target", target_of(i.get("target"))), ("reasons", member(i, "reasons")), ("note", note), ("messages", Jv::Arr(messages))];
    if let Some(proof) = i.get("proof").filter(|p| p.truthy()) {
        before.push(("proof", proof.clone()));
    }
    let (version, platform) = version_platform(i);
    before.push(("version", version));
    before.push(("platform", platform));
    before.push(("locale", member(i, "locale")));
    body_parts(&before, false, &[])
}

/// What a server's answer means before the shared reading (`send_result`):
/// a report too large (413, `attachments_too_large`), a change to an unknown
/// ticket (404).
fn answer(i: &Jv) -> Value {
    let status = match i.get("status") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    let amend = i.get("amend").is_some_and(Jv::truthy);
    if amend {
        if i.get("ok").is_some_and(Jv::truthy) {
            return json!("ok");
        }
        return if status == 404.0 { json!("unknown") } else { Value::Null };
    }
    if status == 413.0 || i.get("error").is_some_and(|e| e.is_str("attachments_too_large")) { json!("too-large") } else { Value::Null }
}

// ── 4457ai: the support window's own checks, from `support-message.ts` / `support-tickets.ts`

/// A support text past [`SUPPORT_TEXT_MAX`] once trimmed is refused before it goes.
fn support_text_too_long(i: &Jv) -> bool {
    match i.get("text") {
        Some(Jv::Str(s)) => trim(s).len() as i64 > SUPPORT_TEXT_MAX,
        _ => false,
    }
}

/// A request's title: its first line that is not blank (else the whole
/// text), trimmed, cut to 120 units; `null` when it was asked elsewhere.
fn ticket_title(i: &Jv) -> Jv {
    let Some(Jv::Str(text)) = i.get("text") else { return Jv::Null };
    let first = text.split(|u| *u == 0x0A).find(|l| !trim(l).is_empty()).unwrap_or(text.as_slice());
    let t = trim(first);
    Jv::Str(t[..t.len().min(120)].to_vec())
}

/// The chat report's sending rules, one question each.
pub fn send_query(op: &str, input: &str) -> Result<Value, CoreError> {
    let i = Jv::parse(input).ok_or_else(|| bad("`input` is no JSON text"))?;
    Ok(match op {
        "kind" => json!(report_kind(&i)),
        "time" => crate::jsv::jv::num_value(report_time(&i)),
        "items" => Value::String(report_items(&i)?.text()),
        "post" => post_plan(&i)?,
        "amend" => amend_plan(&i),
        "answer" => answer(&i),
        "supportText" => json!(support_text_too_long(&i)),
        "edition" => {
            let (version, platform) = version_platform(&i);
            Value::String({
                let mut o = Jv::obj();
                o.set("version", version);
                o.set("platform", platform);
                Jv::Obj(o).text()
            })
        }
        "ticketTitle" => Value::String(ticket_title(&i).text()),
        other => return Err(bad(&format!("unknown send question `{other}`"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endings() {
        let name = |m: Option<&str>, f: &str| ext_of(m.map(Jv::s).as_ref(), Some(&Jv::s(f))).unwrap();
        assert_eq!(name(Some(" IMAGE/PNG; x"), ""), "png");
        assert_eq!(name(None, "a.tar.GZ"), "gz");
        assert_eq!(name(None, "x.toolongext"), "bin");
        assert_eq!(name(None, "x.12345678"), "12345678");
        assert_eq!(name(None, "ohne"), "bin");
        assert_eq!(name(None, "name.ä1"), "bin");
        assert_eq!(name(None, ".x"), "x");
    }
}
