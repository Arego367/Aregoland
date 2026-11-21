//! The archive around the data export's `daten.json` (DSGVO Art. 15/20; card 0,
//! cover 4457 piece 4b), moved into the core from `src/app/lib/gdpr-export.ts`:
//!
//! * the media references the export follows — 1:1 and group histories, house
//!   chats (one media store for every part), moments and the diary's photos and
//!   voice notes (the active part only) — each medium once;
//! * the analysis: per kind how many and how big, read from the data URL
//!   without decoding it, the file ending from the type, else the original
//!   name, else „bin"; a reference without bytes is missing;
//! * which media go into the archive under which name, by the person's choice;
//! * the archive's texts for people: `fehlende-medien.txt`,
//!   `fehlende-daten.txt` (what each gap means and what to do), 
//!   `nicht-im-export.txt`, `auskunft.txt` from the server's block (wrapped,
//!   never reworded), the note for an unreadable media store;
//! * a further identity's folder name.
//!
//! What stays on the web: reading the keys and the media stores, decoding and
//! zipping the bytes, the date of a timestamp in the device's zone (handed in),
//! Unicode NFC (handed in normalized), the download.

use serde_json::{json, Value};

use crate::jsv::jv::{u16s, Jv, U16};
use crate::transport::sync::json::{civil_from_days, js_num, JsObject};
use crate::viewmodel::CoreError;

const MIME_EXT: &[(&str, &str)] = &[
    ("image/jpeg", "jpg"),
    ("image/jpg", "jpg"),
    ("image/png", "png"),
    ("image/gif", "gif"),
    ("image/webp", "webp"),
    ("image/heic", "heic"),
    ("image/heif", "heif"),
    ("image/bmp", "bmp"),
    ("image/svg+xml", "svg"),
    ("image/avif", "avif"),
    ("video/mp4", "mp4"),
    ("video/webm", "webm"),
    ("video/quicktime", "mov"),
    ("video/x-matroska", "mkv"),
    ("video/3gpp", "3gp"),
    ("video/mpeg", "mpeg"),
    ("audio/webm", "weba"),
    ("audio/ogg", "ogg"),
    ("audio/mpeg", "mp3"),
    ("audio/mp4", "m4a"),
    ("audio/aac", "aac"),
    ("audio/wav", "wav"),
    ("audio/x-wav", "wav"),
    ("audio/wave", "wav"),
    ("audio/flac", "flac"),
    ("application/pdf", "pdf"),
    ("application/zip", "zip"),
    ("text/plain", "txt"),
];

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("export archive: {what}"))
}

/// `String(v)` (for `undefined` the caller passes `None`).
fn js_string(v: &Jv) -> U16 {
    match v {
        Jv::Null => u16s("null"),
        Jv::Bool(b) => u16s(if *b { "true" } else { "false" }),
        Jv::Num(n) => u16s(&js_num(*n)),
        Jv::Str(s) => s.clone(),
        Jv::Arr(a) => {
            let mut out = Vec::new();
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(js_string(x));
                }
            }
            out
        }
        Jv::Obj(_) => u16s("[object Object]"),
    }
}

/// `String(v ?? "")`.
fn string_or_empty(v: Option<&Jv>) -> U16 {
    match v {
        None | Some(Jv::Null) => Vec::new(),
        Some(x) => js_string(x),
    }
}

/// A template literal's `${v}` (`undefined` → "undefined").
fn tpl(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(x) => String::from_utf16_lossy(&js_string(x)),
    }
}

fn arr(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// The refs and the ids already seen.
struct Refs {
    list: Vec<Jv>,
    seen: Vec<Jv>,
}

impl Refs {
    fn push(&mut self, r: JsObject<Jv>) {
        let id = r.get("mediaId").cloned().unwrap_or(Jv::Null);
        if id.truthy() && !self.seen.iter().any(|s| s.strict_eq(&id)) {
            self.seen.push(id);
            self.list.push(Jv::Obj(r));
        }
    }
}

fn copy_member(o: &mut JsObject<Jv>, from: &Jv, k: &str) {
    if let Some(v) = from.get(k) {
        o.set(k, v.clone());
    }
}

/// A message's ref, as `collectChatMediaRefs` builds it.
fn chat_ref(m: &Jv, origin: &str, container: &str) -> JsObject<Jv> {
    let mut o = JsObject::new();
    copy_member(&mut o, m, "mediaId");
    o.set("origin", Jv::s(origin));
    o.set("container", Jv::s(container));
    for k in ["timestamp", "type", "fileMime", "fileName"] {
        copy_member(&mut o, m, k);
    }
    o
}

/// `Object.entries(v)` for a parsed value (`null` throws, as there).
fn entries(v: &Jv) -> Option<Vec<(String, Jv)>> {
    match v {
        Jv::Null => None,
        Jv::Obj(o) => Some(o.iter().map(|(k, x)| (k.to_string(), x.clone())).collect()),
        Jv::Arr(a) => Some(a.iter().enumerate().map(|(i, x)| (i.to_string(), x.clone())).collect()),
        Jv::Str(s) => Some(s.iter().enumerate().map(|(i, u)| (i.to_string(), Jv::Str(vec![*u]))).collect()),
        _ => Some(Vec::new()),
    }
}

/// `collectChatMediaRefs` over what the web read of each part.
fn chat_refs(i: &Jv) -> Result<Refs, CoreError> {
    let mut refs = Refs { list: Vec::new(), seen: Vec::new() };
    for src in arr(i.get("sources")) {
        for pair in arr(src.get("msgs")) {
            let Jv::Arr(kv) = pair else { continue };
            let (Some(Jv::Str(key)), raw) = (kv.first(), kv.get(1)) else { continue };
            let key = String::from_utf16_lossy(key);
            let Some(container) = key.strip_prefix("aregoland_msg_") else { continue };
            let text = match raw {
                Some(Jv::Str(t)) => String::from_utf16_lossy(t),
                _ => "[]".into(),
            };
            let Some(Jv::Arr(msgs)) = Jv::parse(&text) else { continue };
            for m in msgs {
                if m.get("mediaId").is_some_and(Jv::truthy) {
                    refs.push(chat_ref(&m, "direct", container));
                }
            }
        }
        if let Some(Jv::Str(raw)) = src.get("space") {
            if raw.is_empty() {
                continue;
            }
            let Some(all) = Jv::parse(&String::from_utf16_lossy(raw)) else { continue };
            let Some(es) = entries(&all) else { continue };
            for (container, msgs) in es {
                let Jv::Arr(msgs) = msgs else { continue };
                for m in msgs {
                    if m.get("mediaId").is_some_and(Jv::truthy) {
                        refs.push(chat_ref(&m, "space", &container));
                    }
                }
            }
        }
    }
    Ok(refs)
}

/// `collectOtherMediaRefs`: moments (warm feed and archive) and the diary.
fn other_refs(i: &Jv) -> Refs {
    let mut refs = Refs { list: Vec::new(), seen: arr(i.get("seen")) };
    let parsed = |k: &str| -> Option<Jv> {
        match i.get(k) {
            Some(Jv::Str(t)) => Jv::parse(&String::from_utf16_lossy(t)),
            Some(Jv::Null) | None => if k == "archived" { None } else { Jv::parse("[]") },
            _ => None,
        }
    };
    let from_moments = |list: Option<Jv>, refs: &mut Refs| {
        for m in arr(list.as_ref()) {
            if !matches!(m.get("mediaId"), Some(Jv::Str(_))) {
                continue;
            }
            let mut o = JsObject::new();
            copy_member(&mut o, &m, "mediaId");
            o.set("origin", Jv::s("moment"));
            o.set("container", Jv::Str(string_or_empty(m.get("id"))));
            if let Some(v) = m.get("createdAt") {
                o.set("timestamp", v.clone());
            }
            let kind = m.get("mediaKind");
            o.set("type", Jv::s(if kind.is_some_and(|k| k.is_str("video")) { "video" } else if kind.is_some_and(|k| k.is_str("audio")) { "audio" } else { "image" }));
            refs.push(o);
        }
    };
    from_moments(parsed("moments"), &mut refs);
    from_moments(parsed("archived"), &mut refs);
    if let Some(Jv::Arr(entries)) = parsed("diary") {
        for e in entries {
            for (list, ty) in [("photos", "image"), ("voices", "audio")] {
                for id in arr(e.get(list)) {
                    if !matches!(id, Jv::Str(_)) {
                        continue;
                    }
                    let mut o = JsObject::new();
                    o.set("mediaId", id);
                    o.set("origin", Jv::s("diary"));
                    o.set("container", Jv::Str(string_or_empty(e.get("id"))));
                    if let Some(v) = e.get("createdAt") {
                        o.set("timestamp", v.clone());
                    }
                    o.set("type", Jv::s(ty));
                    refs.push(o);
                }
            }
        }
    }
    refs
}

/// `base64DataUrlByteLength` from the URL's length, comma and last two units.
fn byte_length(length: f64, comma: f64, tail: &[u16]) -> f64 {
    let len = if comma >= 0.0 { length - (comma + 1.0) } else { length };
    if len <= 0.0 {
        return 0.0;
    }
    let tail = &tail[tail.len().saturating_sub(len.min(2.0) as usize)..];
    let eq = b'=' as u16;
    let pad = if tail.len() == 2 && tail[0] == eq && tail[1] == eq { 2.0 } else if tail.last() == Some(&eq) { 1.0 } else { 0.0 };
    (len * 3.0 / 4.0).floor() - pad
}

/// `mimeOfDataUrl`: `^data:([^;,]+)`, lower-cased.
fn mime_of(head: &[u16]) -> String {
    let h = String::from_utf16_lossy(head);
    let Some(rest) = h.strip_prefix("data:") else { return String::new() };
    let m: String = rest.chars().take_while(|c| *c != ';' && *c != ',').collect();
    m.to_lowercase()
}

/// `extForMedia`: by the type, else the original name, else the subtype, else „bin".
fn ext_for(head: &[u16], file_name: Option<&Jv>) -> String {
    let mime = mime_of(head);
    if let Some((_, e)) = MIME_EXT.iter().find(|(m, _)| *m == mime) {
        return e.to_string();
    }
    if let Some(Jv::Str(f)) = file_name.filter(|f| f.truthy()) {
        let dot = f.iter().rposition(|u| *u == b'.' as u16);
        if let Some(dot) = dot.filter(|d| *d > 0 && *d < f.len() - 1) {
            let ext: String = String::from_utf16_lossy(&f[dot + 1..]).to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).collect();
            if !ext.is_empty() {
                return ext.chars().take(8).collect();
            }
        }
    }
    if let Some(slash) = mime.find('/') {
        let sub: String = mime[slash + 1..].chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).collect();
        if !sub.is_empty() {
            return sub.chars().take(8).collect();
        }
    }
    "bin".into()
}

fn stat(count: f64, bytes: f64) -> Jv {
    let mut o = Jv::obj();
    o.set("count", Jv::Num(count));
    o.set("bytes", Jv::Num(bytes));
    Jv::Obj(o)
}

/// `analyzeGdprMedia` from what the web loaded for each ref.
fn analyze(i: &Jv) -> Result<Jv, CoreError> {
    let mut a = Jv::obj();
    if i.get("unavailable").is_some_and(Jv::truthy) {
        for k in ["photo", "voice", "file"] {
            a.set(k, stat(0.0, 0.0));
        }
        a.set("missing", Jv::Num(0.0));
        a.set("mediaUnavailable", Jv::Bool(true));
        a.set("present", Jv::Arr(Vec::new()));
        a.set("missingRefs", Jv::Arr(Vec::new()));
        return Ok(Jv::Obj(a));
    }
    let refs = arr(i.get("refs"));
    let results = arr(i.get("results"));
    let mut counts = [(0.0, 0.0); 3];
    let mut present = Vec::new();
    let mut missing = Vec::new();
    for (n, r) in refs.iter().enumerate() {
        let res = results.get(n).cloned().unwrap_or(Jv::Null);
        if matches!(res, Jv::Null) {
            missing.push(r.clone());
            continue;
        }
        let kind = res.get("kind").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
        let slot = match kind.as_str() {
            "photo" => 0,
            "voice" => 1,
            "file" => 2,
            _ => return Err(crate::jsv::jv::type_error("stat[media.kind] is undefined")),
        };
        let num = |k: &str| match res.get(k) {
            Some(Jv::Num(x)) => *x,
            _ => -1.0,
        };
        let tail = res.get("tail").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default();
        let head = res.get("head").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default();
        let size = byte_length(num("length"), num("comma"), &tail);
        let ext = ext_for(&head, r.get("fileName"));
        let mut p = Jv::obj();
        p.set("ref", r.clone());
        p.set("kind", Jv::s(&kind));
        p.set("ext", Jv::s(&ext));
        p.set("sizeBytes", Jv::Num(size));
        present.push(Jv::Obj(p));
        counts[slot].0 += 1.0;
        counts[slot].1 += size;
    }
    for (k, (c, b)) in ["photo", "voice", "file"].iter().zip(counts) {
        a.set(k, stat(c, b));
    }
    a.set("missing", Jv::Num(missing.len() as f64));
    a.set("mediaUnavailable", Jv::Bool(false));
    a.set("present", Jv::Arr(present));
    a.set("missingRefs", Jv::Arr(missing));
    Ok(Jv::Obj(a))
}

/// Which present media go in, and under which name.
fn archive_plan(i: &Jv) -> Value {
    let sel = i.get("selection").cloned().unwrap_or(Jv::Null);
    let photos = sel.get("photos").is_some_and(Jv::truthy);
    let voice = sel.get("voice").is_some_and(Jv::truthy);
    let mut out = Vec::new();
    for (n, m) in arr(i.get("present")).iter().enumerate() {
        let kind = m.get("kind");
        if kind.is_some_and(|k| k.is_str("photo")) && !photos {
            continue;
        }
        if kind.is_some_and(|k| k.is_str("voice")) && !voice {
            continue;
        }
        let id = tpl(m.get("ref").and_then(|r| r.get("mediaId")));
        out.push(json!({ "index": n, "path": format!("medien/{id}.{}", tpl(m.get("ext"))) }));
    }
    Value::Array(out)
}

/// `formatMediaTimestamp` from the web's reading of the timestamp: its time
/// (`null`: not a date) and the device's zone offset then (minutes, as `getTimezoneOffset`).
fn format_when(ts: Option<&Jv>, when: Option<&Jv>) -> String {
    if !ts.is_some_and(Jv::truthy) {
        return "unbekanntes Datum".into();
    }
    let ms = when.and_then(|w| w.get("ms")).and_then(|m| if let Jv::Num(x) = m { Some(*x) } else { None });
    let Some(ms) = ms else { return tpl(ts) };
    let off = when.and_then(|w| w.get("offset")).and_then(|m| if let Jv::Num(x) = m { Some(*x) } else { None }).unwrap_or(0.0);
    let local = (ms - off * 60_000.0).floor() as i64;
    let days = local.div_euclid(86_400_000);
    let rest = local.rem_euclid(86_400_000);
    let (y, mo, d) = civil_from_days(days);
    format!("{d:02}.{mo:02}.{y} {:02}:{:02}", rest / 3_600_000, rest / 60_000 % 60)
}

fn missing_text(i: &Jv) -> String {
    let refs = arr(i.get("refs"));
    let kinds = arr(i.get("kinds"));
    let whens = arr(i.get("whens"));
    let mut lines = Vec::new();
    for (n, r) in refs.iter().enumerate() {
        let wo = match r.get("origin").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() {
            Some("space") => "Haus-Chat",
            Some("moment") => "Kreis-Moment",
            Some("diary") => "Tagebuch",
            _ => "Direktnachricht",
        };
        let label = match kinds.get(n).and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() {
            Some("photo") => "Foto oder Video".to_string(),
            Some("voice") => "Sprachnachricht".to_string(),
            _ => match r.get("fileName").filter(|f| f.truthy()) {
                Some(f) => format!("Datei „{}\"", tpl(Some(f))),
                None => "Datei".to_string(),
            },
        };
        lines.push(format!(
            "- {label} vom {} ({wo}) — Verweis {}: Inhalt konnte nicht beigelegt werden (nicht mehr abrufbar).",
            format_when(r.get("timestamp"), whens.get(n)),
            tpl(r.get("mediaId"))
        ));
    }
    let mut out = vec![
        "Fehlende Medien".to_string(),
        "===============".into(),
        "".into(),
        "Zu den folgenden Nachrichten gehörte ein Foto, ein Video oder eine".into(),
        "Sprachnachricht, deren Inhalt auf diesem Gerät nicht mehr abrufbar war".into(),
        "(gelöscht, verdrängt oder beschädigt). Der Verweis steht weiterhin in deinen".into(),
        "Daten (daten.json) — die Datei selbst konnte nicht beigelegt werden. Damit".into(),
        "steht schwarz auf weiß, was fehlt; nichts wurde stillschweigend weggelassen.".into(),
        "".into(),
        format!("Anzahl: {}", refs.len()),
        "".into(),
    ];
    out.extend(lines);
    out.push("".into());
    out.join("\n")
}

fn gap_reason(gap: &Jv) -> String {
    match gap.get("reason").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() {
        Some("signature_failed") => "Das Bestätigen mit Fingerabdruck, Gesicht oder Geräte-Schlüssel hat nicht geklappt (abgebrochen oder zu lange gewartet). Starte den Export noch einmal und bestätige, wenn dein Gerät danach fragt.".into(),
        Some("unreachable") => "Der Server war nicht erreichbar. Prüfe deine Verbindung und starte den Export später noch einmal.".into(),
        Some("server_error") => {
            let code = match gap.get("status").filter(|s| s.truthy()) {
                Some(s) => format!(" (Code {})", tpl(Some(s))),
                None => String::new(),
            };
            format!("Der Server hat mit einem Fehler geantwortet{code}. Starte den Export später noch einmal. Bleibt es dabei, melde dich über Hilfe & Support.")
        }
        Some("not_on_this_device") => "Dieses Profil ist auf diesem Gerät noch nicht eingerichtet, darum kann dieses Gerät seine Angaben beim Server nicht abfragen. Starte den Export auf einem Gerät, auf dem du das Profil schon benutzt.".into(),
        _ => "undefined".into(),
    }
}

fn gap_text(i: &Jv) -> String {
    let gaps = arr(i.get("gaps"));
    let mut lines = Vec::new();
    for g in &gaps {
        let cat = tpl(g.get("category"));
        let label = if cat == "server_konto" { "Deine Konto-Daten vom Server".to_string() } else { cat.clone() };
        lines.push(format!("- {label} ({cat})"));
        lines.push(format!("  {}", gap_reason(g)));
        lines.push(String::new());
    }
    let mut out: Vec<String> = [
        "Fehlende Daten", "==============", "",
        "Zu deinem Export gehören auch Angaben, die auf dem Server liegen. Die",
        "folgenden konnten diesmal nicht geholt werden — sie fehlen also in",
        "daten.json. Damit steht schwarz auf weiß, was fehlt; nichts wurde",
        "stillschweigend weggelassen.", "",
    ].iter().map(|s| s.to_string()).collect();
    out.push(format!("Anzahl: {}", gaps.len()));
    out.push(String::new());
    out.extend(lines);
    out.push("Fehlten zusätzlich Fotos, Videos oder Sprachnachrichten, steht das in".into());
    out.push("fehlende-medien.txt.".into());
    out.push(String::new());
    out.join("\n")
}

fn omission_text(i: &Jv) -> String {
    let oms = arr(i.get("omissions"));
    let mut lines = Vec::new();
    for o in &oms {
        let art = if o.get("scope").is_some_and(|s| s.is_str("key")) { "gar nicht im Archiv" } else { "im Archiv, aber ohne einzelne Angaben" };
        lines.push(format!("- {} — {art}", tpl(o.get("key"))));
        lines.push(format!("  {}", tpl(o.get("reason"))));
        lines.push(String::new());
    }
    let mut out: Vec<String> = [
        "Nicht im Export", "===============", "",
        "Das Folgende steht bewusst nicht (oder nicht vollständig) in diesem Archiv.",
        "Kein Fehler — zu jedem Punkt steht der Grund dabei. Es steht hier, damit du",
        "weißt, was in dieser Datei NICHT steht; nichts wurde stillschweigend",
        "weggelassen.", "",
        "Anders als bei fehlenden Daten hilft ein zweiter Versuch hier nicht — die",
        "Entscheidung fällt jedes Mal gleich aus.", "",
    ].iter().map(|s| s.to_string()).collect();
    out.push(format!("Anzahl: {}", oms.len()));
    out.push(String::new());
    out.extend(lines);
    out.push("Ging beim Export zusätzlich etwas schief, steht das in fehlende-daten.txt".into());
    out.push("und fehlende-medien.txt.".into());
    out.push(String::new());
    out.join("\n")
}

fn unavailable_text() -> String {
    [
        "Chat-Medien nicht lesbar", "========================", "",
        "Deine Fotos, Videos und Sprachnachrichten liegen in einem eigenen Speicher",
        "auf diesem Gerät. Dieser Speicher war beim Export nicht lesbar, darum konnten",
        "die Medien nicht beigelegt werden. Die Verweise stehen weiterhin in deinen",
        "Daten (daten.json). Versuche den Export später noch einmal.", "",
    ].join("\n")
}

/// `renderAuskunft`: the server's Art. 15 block, wrapped — `None` without one.
fn auskunft(i: &Jv) -> Option<String> {
    let cats = arr(i.get("categories"));
    let server = cats.iter().find(|c| c.get("category").is_some_and(|x| x.is_str("server_konto")))?.get("data")?.clone();
    let a = server.get("auskunft").cloned()?;
    if !a.truthy() || !matches!(a, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let mut z: Vec<String> = vec!["Auskunft nach Art. 15 DSGVO".into(), "=========================".into(), "".into()];
    let mut absatz = |titel: &str, wert: Option<&Jv>| {
        let Some(w) = wert.filter(|w| !matches!(w, Jv::Null)) else { return };
        z.push(titel.to_string());
        z.push("-".repeat(titel.encode_utf16().count()));
        match w {
            Jv::Arr(list) => {
                for e in list {
                    match e {
                        Jv::Str(s) => z.push(format!("- {}", String::from_utf16_lossy(s))),
                        Jv::Obj(_) | Jv::Arr(_) => {
                            let anzahl = match e.get("zeilen") {
                                Some(Jv::Num(n)) => format!(" ({})", js_num(*n)),
                                _ => String::new(),
                            };
                            z.push(format!("- {}{anzahl}: {}", String::from_utf16_lossy(&string_or_empty(e.get("gruppe"))), String::from_utf16_lossy(&string_or_empty(e.get("beschreibung")))));
                        }
                        _ => {}
                    }
                }
            }
            other => z.push(String::from_utf16_lossy(&js_string(other))),
        }
        z.push(String::new());
    };
    for (t, k) in [
        ("Worum es geht", "was_das_ist"), ("Verantwortlicher", "verantwortlicher"), ("Zwecke der Verarbeitung", "zwecke"),
        ("Kategorien der Daten (in Klammern: wie viele Zeilen)", "kategorien"), ("Kategorien ohne Werte", "kategorien_ohne_werte"),
        ("Empfänger", "empfaenger"), ("Speicherdauer", "speicherdauer"), ("Deine Rechte", "deine_rechte"),
        ("Beschwerderecht", "beschwerderecht"), ("Herkunft der Daten", "herkunft"), ("Automatisierte Entscheidungen", "automatisierte_entscheidungen"),
    ] {
        absatz(t, a.get(k));
    }
    z.push("Die Daten selbst stehen in daten.json, deine Medien im Ordner medien/.".into());
    Some(z.join("\n"))
}

/// Combining marks the JavaScript class `\p{L}` leaves out but Rust's
/// `is_alphabetic` counts (the common blocks).
fn combining(c: char) -> bool {
    matches!(c as u32, 0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F)
}

/// `partFolderName` over a name the web normalized (NFC).
fn folder_name(index: f64, name: &[u16]) -> Jv {
    let s = String::from_utf16_lossy(name);
    let mut out = String::new();
    let mut run = false;
    for c in s.chars() {
        let keep = (c.is_alphabetic() && !combining(c)) || c.is_numeric() || c == '_' || c == '-';
        if keep {
            out.push(c);
            run = false;
        } else if !run {
            out.push('-');
            run = true;
        }
    }
    let trimmed = out.trim_matches('-');
    let units: Vec<u16> = trimmed.encode_utf16().collect();
    let safe = &units[..units.len().min(24)];
    let mut f = u16s(&format!("profil-{}", js_num(index)));
    if !safe.is_empty() {
        f.push(b'-' as u16);
        f.extend_from_slice(safe);
    }
    f.push(b'/' as u16);
    Jv::Str(f)
}

/// The archive's questions (`archive*` of part `dataExport`).
pub fn query(q: &str, i: &Jv) -> Result<Value, CoreError> {
    Ok(match q {
        "archiveChatRefs" => Value::String(Jv::Arr(chat_refs(i)?.list).text()),
        "archiveOtherRefs" => Value::String(Jv::Arr(other_refs(i).list).text()),
        "archiveAnalyze" => Value::String(analyze(i)?.text()),
        "archivePlan" => archive_plan(i),
        "archiveMissingText" => json!(missing_text(i)),
        "archiveGapText" => json!(gap_text(i)),
        "archiveOmissionText" => json!(omission_text(i)),
        "archiveUnavailableText" => json!(unavailable_text()),
        "archiveAuskunft" => auskunft(i).map_or(Value::Null, Value::String),
        "archiveFolder" => {
            let idx = match i.get("index") {
                Some(Jv::Num(n)) => *n,
                _ => return Err(bad("`index` is no number")),
            };
            Value::String(folder_name(idx, i.get("name").and_then(Jv::as_str).unwrap_or(&[])).text())
        }
        other => return Err(bad(&format!("unknown question `{other}`"))),
    })
}
