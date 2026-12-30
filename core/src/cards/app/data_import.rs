//! Playing a data export back (DSGVO Art. 20; card 0, cover 4457 piece 5),
//! moved into the core from `src/app/lib/gdpr-export.ts`:
//!
//! * which file reads as an export at all (a date, a list of categories, each
//!   with a name and data);
//! * per category which keys come back — texts as they are, everything else
//!   as JSON — the chat histories by their prefix; what stands in the file but
//!   never comes back, and why (the identity, the account anchor, the
//!   Aregoland ID, the age level, a guardian's settings, open wishes, held
//!   answers); what is skipped (unknown, nothing to restore, not an object);
//! * every exported key has an answer (restored or excluded);
//! * the media of an archive: which entries under `medien/` go back into the
//!   media store, under which id, kind, origin and type — from the message
//!   that carries the medium, else guessed from the file ending; folder
//!   entries skipped;
//! * what is still missing afterwards, per kind.
//!
//! What stays on the web: `JSON.parse` of the file, reading the zip, the
//! bytes and their data URL, the writes to the store and the media store, the
//! kind a message names (card 4's `chatMediaKindOf`, handed in).

use serde_json::{json, Value};

use crate::jsv::jv::{u16s, Jv, U16};
use crate::viewmodel::CoreError;

use super::data_export::TABLE;

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("data import: {what}"))
}

/// `GDPR_KEY_MAP` — which keys of a category come back.
pub const KEY_MAP: &[(&str, &[&str])] = &[
    ("profil", &["aregoland_profile", "aregoland_child_profiles", "aregoland_child_alias_memory"]),
    ("kontakte", &["aregoland_contacts", "aregoland_contact_status", "aregoland_blocked", "aregoland_blocked_labels", "aregoland_contact_categories", "aregoland_contact_categories_at"]),
    ("kalender", &["aregoland_calendar_events", "aregoland_calendar_time_blocks", "aregoland_calendar_labels", "aregoland_calendar_birthdays", "aregoland_calendar_days_config", "aregoland_calendar_layers", "aregoland_calendar_event_defaults"]),
    ("aufgaben", &["aregoland_tasks", "aregoland_task_lists", "aregoland_reward_config", "aregoland_past", "aregoland_points_systems", "aregoland_points_entries", "aregoland_points_redemptions"]),
    ("tagebuch", &["aregoland_diary_entries", "aregoland_diary_settings"]),
    ("tresor", &["aregoland_passwords", "aregoland_vault_cards", "aregoland_vault_filters", "aregoland_vault_filter_menu", "aregoland_vault_passkeys"]),
    ("kochen", &["aregoland_recipes", "aregoland_cooking_settings"]),
    ("kreis", &["aregoland_moments"]),
    ("taschengeld", &["aregoland_pocket_money_config", "aregoland_pocket_money_ledger", "aregoland_pocket_money_requests"]),
    ("wolke", &["aregoland_cloud_index_folders", "aregoland_cloud_index_files", "aregoland_cloud_index_versions", "aregoland_cloud_index_tags", "aregoland_cloud_index_settings", "aregoland_cloud_index_providers"]),
    ("welt", &["aregoland_world_filters", "aregoland_world_lists", "aregoland_world_seen", "aregoland_world_settings"]),
    ("spaces", &["aregoland_spaces", "aregoland_spaces_order", "aregoland_deleted_spaces", "aregoland_space_deaths", "aregoland_space_appearance", "aregoland_space_custom_emojis", "aregoland_space_image_refs", "aregoland_space_chats", "aregoland_space_versions"]),
    ("chats", &["aregoland_chats"]),
    ("einstellungen", &["aregoland_tabs", "aregoland_language", "aregoland_dark_mode", "aregoland_start_screen", "aregoland_notifications", "aregoland_privacy_visibility"]),
    ("verwalter_verlauf", &["aregoland_child_guardian_audit", "aregoland_guardian_audit_detail"]),
    ("beitritte", &["aregoland_pending_join_requests"]),
];
/// `GDPR_IMPORT_EXCLUDED` — what stands in the export but does not come back, and why.
pub const EXCLUDED: &[(&str, &str)] = &[
    ("aregoland_identity", "Deine Konto-Identität steht in der Auskunft, wird aber nicht zurückgespielt. Der Export lässt deinen privaten Schlüssel bewusst weg — er darf dein Gerät nicht verlassen. Zurückgeschrieben würde diese Hülle die echte Identität dieses Geräts überschreiben, und danach ließe sich dein Konto hier gar nicht mehr aufschließen. Dein Konto holst du dir stattdessen über „Vorhandenes Konto hinzufügen\" auf dieses Gerät oder aus deiner Cloud-Sicherung zurück."),
    ("aregoland_eudi_hash", "Dein Konto-Anker steht in der Auskunft, wird aber nicht zurückgespielt. Er ist die Marke, an der deine Geräte als EIN Konto zusammenfinden — aus einer Datei eingesetzt würde er die echte Marke dieses Geräts überschreiben, und danach fände es dein Konto nicht mehr. Er kommt von selbst wieder, wenn du dein Konto auf ein Gerät zurückholst."),
    ("aregoland_al_id", "Deine Aregoland-ID steht in der Auskunft, wird aber nicht zurückgespielt. Sie wird dir zugeteilt und liegt hier nur als Kopie; dein Gerät holt sie sich beim nächsten Kontakt zum Server von selbst wieder."),
    ("aregoland_fsk", "Deine Schutzstufe steht in der Auskunft, wird aber nicht zurückgespielt. Sie gehört zu deinem Konto, nicht zu dieser Datei — sonst könnte sie jeder ändern, der die Datei öffnet. Auf einem neuen Gerät ist sie nach dem Anmelden von selbst wieder da."),
    ("aregoland_child_settings", "Die Einstellungen, die deine Verwalter für dich gesetzt haben, stehen in der Auskunft, werden aber nicht zurückgespielt. Sie kommen von ihnen, nicht aus dieser Datei — dein Gerät bekommt sie von selbst wieder zugestellt."),
    ("aregoland_child_space_join_wish", "Deine offenen Bitten an deine Verwalter stehen in der Auskunft, werden aber nicht zurückgespielt. Eine Bitte sagt, wohin du GERADE willst — eine alte aus einer Sicherung würde das über ein Haus behaupten, an dem niemand mehr auf dich wartet. Frag dort einfach neu an."),
    ("aregoland_held_join_responses", "Zurückgehaltene Beitritts-Zusagen stehen in der Auskunft, werden aber nicht zurückgespielt. Sie warten auf die Zustimmung deines Verwalters und verfallen nach 30 Tagen; aus einer Datei wieder eingesetzt könnten sie dich in ein Haus bringen, das du so nie angefragt hast."),
];
const EXT_MIME: &[(&str, &str)] = &[
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("png", "image/png"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("heic", "image/heic"),
    ("heif", "image/heif"),
    ("bmp", "image/bmp"),
    ("svg", "image/svg+xml"),
    ("avif", "image/avif"),
    ("mp4", "video/mp4"),
    ("webm", "video/webm"),
    ("mov", "video/quicktime"),
    ("mkv", "video/x-matroska"),
    ("3gp", "video/3gpp"),
    ("mpeg", "video/mpeg"),
    ("weba", "audio/webm"),
    ("ogg", "audio/ogg"),
    ("mp3", "audio/mpeg"),
    ("m4a", "audio/mp4"),
    ("aac", "audio/aac"),
    ("wav", "audio/wav"),
    ("flac", "audio/flac"),
    ("pdf", "application/pdf"),
    ("zip", "application/zip"),
    ("txt", "text/plain"),
];

fn key_map(category: &Jv) -> Option<&'static [&'static str]> {
    let c = category.as_str()?;
    KEY_MAP.iter().find(|(n, _)| u16s(n) == c).map(|(_, k)| *k)
}

fn excluded(key: &str) -> Option<&'static str> {
    EXCLUDED.iter().find(|(k, _)| *k == key).map(|(_, r)| *r)
}

/// `validateGdprImport`: a date text, a list of categories, each an object
/// with `category` and `data`.
fn valid(d: &Jv) -> bool {
    let Jv::Obj(o) = d else { return false };
    if !matches!(o.get("exportDate"), Some(Jv::Str(_))) {
        return false;
    }
    let Some(Jv::Arr(cats)) = o.get("categories") else { return false };
    cats.iter().all(|c| matches!(c, Jv::Obj(c) if c.contains("category") && c.contains("data")))
}

/// What a key's value is written as: a text as it is, the rest as JSON.
fn stored(v: &Jv) -> Jv {
    match v {
        Jv::Str(_) => v.clone(),
        _ => Jv::Str(u16s(&v.text())),
    }
}

/// An object's members (`Object.entries`); an array's under their index.
fn entries(d: &Jv) -> Vec<(String, Jv)> {
    match d {
        Jv::Obj(_) | Jv::Arr(_) => d.spread().iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
        _ => Vec::new(),
    }
}

const MSG_PREFIX: &str = "aregoland_msg_";

/// `importGdprExport`: the writes (`[key, text]`, in order) and the answer.
fn plan(d: &Jv) -> Result<Jv, CoreError> {
    let Some(Jv::Arr(cats)) = d.get("categories") else { return Err(bad("`categories` is no list")) };
    let mut writes = Vec::new();
    let (mut restored_c, mut skipped_c, mut excl) = (Vec::new(), Vec::new(), Vec::new());
    let mut restored_keys = 0.0;
    for cat in cats {
        let name = cat.prop("category")?.cloned().unwrap_or(Jv::Null);
        let data = cat.get("data").cloned().unwrap_or(Jv::Null);
        if !matches!(data, Jv::Obj(_) | Jv::Arr(_)) {
            skipped_c.push(name);
            continue;
        }
        let members = entries(&data);
        for (k, _) in &members {
            if let Some(r) = excluded(k) {
                let mut o = Jv::obj();
                o.set("key", Jv::s(k));
                o.set("reason", Jv::s(r));
                excl.push(Jv::Obj(o));
            }
        }
        let mut restored = false;
        if let (Some(keys), Jv::Obj(o)) = (key_map(&name), &data) {
            for k in keys {
                match o.get(k) {
                    None | Some(Jv::Null) => {}
                    Some(v) => {
                        writes.push(Jv::Arr(vec![Jv::s(k), stored(v)]));
                        restored_keys += 1.0;
                        restored = true;
                    }
                }
            }
        }
        if name.is_str("chats") {
            for (k, v) in &members {
                if k.starts_with(MSG_PREFIX) && !matches!(v, Jv::Null) {
                    writes.push(Jv::Arr(vec![Jv::s(k), stored(v)]));
                    restored_keys += 1.0;
                    restored = true;
                }
            }
        }
        if restored { restored_c.push(name) } else { skipped_c.push(name) }
    }
    let mut result = Jv::obj();
    result.set("restoredCategories", Jv::Arr(restored_c));
    result.set("restoredKeys", Jv::Num(restored_keys));
    result.set("skippedCategories", Jv::Arr(skipped_c));
    result.set("excludedKeys", Jv::Arr(excl));
    let mut out = Jv::obj();
    out.set("writes", Jv::Arr(writes));
    out.set("result", Jv::Obj(result));
    Ok(Jv::Obj(out))
}

/// The media the exported messages carry, each id once (the first message
/// wins): its origin — a 1:1 or group history is `direct`, a house chat
/// `space` — and the `type`/`fileMime` the message names.
fn refs(d: &Jv) -> Jv {
    let mut out: Vec<Jv> = Vec::new();
    let mut take = |msgs: &Jv, origin: &str| {
        let Jv::Arr(msgs) = msgs else { return };
        for m in msgs {
            let Some(Jv::Str(id)) = m.get("mediaId") else { continue };
            if out.iter().any(|r| r.get("mediaId").and_then(Jv::as_str) == Some(id.as_slice())) {
                continue;
            }
            let mut r = Jv::obj();
            r.set("mediaId", Jv::Str(id.clone()));
            r.set("origin", Jv::s(origin));
            if let Some(t @ Jv::Str(_)) = m.get("type") {
                r.set("type", t.clone());
            }
            if let Some(t @ Jv::Str(_)) = m.get("fileMime") {
                r.set("fileMime", t.clone());
            }
            out.push(Jv::Obj(r));
        }
    };
    if let Some(Jv::Arr(cats)) = d.get("categories") {
        for cat in cats {
            let name = cat.get("category").cloned().unwrap_or(Jv::Null);
            let data = cat.get("data").cloned().unwrap_or(Jv::Null);
            if !matches!(data, Jv::Obj(_) | Jv::Arr(_)) {
                continue;
            }
            if name.is_str("spaces") {
                if let Some(sc @ (Jv::Obj(_) | Jv::Arr(_))) = data.get("aregoland_space_chats") {
                    for (_, msgs) in entries(sc) {
                        take(&msgs, "space");
                    }
                }
            }
            if name.is_str("chats") {
                for (k, v) in entries(&data) {
                    if k.starts_with(MSG_PREFIX) {
                        take(&v, "direct");
                    }
                }
            }
        }
    }
    Jv::Arr(out)
}

fn ext_mime(ext: &[u16]) -> Option<&'static str> {
    let low = String::from_utf16_lossy(ext).to_lowercase();
    EXT_MIME.iter().find(|(e, _)| *e == low).map(|(_, m)| *m)
}

/// `kindFromExt`: the kind of a medium from its ending alone.
fn kind_from_ext(ext: &[u16]) -> &'static str {
    let mime = ext_mime(ext).unwrap_or("");
    if mime.starts_with("image/") || mime.starts_with("video/") {
        "photo"
    } else if mime.starts_with("audio/") {
        "voice"
    } else {
        "file"
    }
}

/// Which archive entries go back into the media store: per entry under
/// `medien/` (not a folder) its index, id, kind, origin and type. Kind,
/// origin and type from the message that carries it (`refs`, with the kind
/// handed in); an orphan medium is guessed from its ending and taken as
/// `direct`.
fn media_plan(i: &Jv) -> Result<Jv, CoreError> {
    let Some(Jv::Arr(names)) = i.get("names") else { return Err(bad("`names` is no list")) };
    let refs: Vec<Jv> = match i.get("refs") {
        Some(Jv::Arr(r)) => r.clone(),
        _ => Vec::new(),
    };
    let prefix = u16s("medien/");
    let mut out = Vec::new();
    for (n, name) in names.iter().enumerate() {
        let Some(name) = name.as_str() else { continue };
        if !name.starts_with(&prefix) {
            continue;
        }
        let rest = &name[prefix.len()..];
        if rest.is_empty() || rest.last() == Some(&(b'/' as u16)) {
            continue;
        }
        let dot = rest.iter().rposition(|u| *u == b'.' as u16).filter(|d| *d > 0);
        let (id, ext): (U16, U16) = match dot {
            Some(d) => (rest[..d].to_vec(), rest[d + 1..].to_vec()),
            None => (rest.to_vec(), Vec::new()),
        };
        let r = refs.iter().find(|r| r.get("mediaId").and_then(Jv::as_str) == Some(id.as_slice()));
        let kind = r.and_then(|r| r.get("kind")).cloned().unwrap_or_else(|| Jv::s(kind_from_ext(&ext)));
        let origin = r.and_then(|r| r.get("origin")).cloned().unwrap_or_else(|| Jv::s("direct"));
        let mime = match r.and_then(|r| r.get("fileMime")) {
            Some(m @ Jv::Str(_)) => m.clone(),
            _ => Jv::s(ext_mime(&ext).unwrap_or("application/octet-stream")),
        };
        let mut o = Jv::obj();
        o.set("index", Jv::Num(n as f64));
        o.set("mediaId", Jv::Str(id));
        o.set("kind", kind);
        o.set("origin", origin);
        o.set("mime", mime);
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out))
}

/// What is still missing after the import: per ref without bytes its kind.
fn missing(i: &Jv) -> Value {
    let (mut photos, mut voice, mut files) = (0, 0, 0);
    if let (Some(Jv::Arr(kinds)), Some(Jv::Arr(present))) = (i.get("kinds"), i.get("present")) {
        for (n, k) in kinds.iter().enumerate() {
            if present.get(n).is_some_and(|p| matches!(p, Jv::Bool(true))) {
                continue;
            }
            if k.is_str("photo") {
                photos += 1;
            } else if k.is_str("voice") {
                voice += 1;
            } else {
                files += 1;
            }
        }
    }
    json!({ "photos": photos, "voice": voice, "files": files })
}

/// Exported keys with no answer: neither restored nor excluded. The server
/// part is no category of the table — it is skipped as a whole.
fn unhandled() -> Vec<&'static str> {
    TABLE.iter().flat_map(|(_, k, _)| k.iter().copied()).filter(|k| !KEY_MAP.iter().any(|(_, ks)| ks.contains(k)) && excluded(k).is_none()).collect()
}

pub fn query(q: &str, i: &Jv) -> Result<Value, CoreError> {
    let data = || i.get("data").cloned().unwrap_or(Jv::Null);
    Ok(match q {
        "importValid" => json!(valid(&data())),
        "importPlan" => Value::String(plan(&data())?.text()),
        "importRefs" => Value::String(refs(&data()).text()),
        "importMediaPlan" => Value::String(media_plan(i)?.text()),
        "importMissing" => missing(i),
        "importUnhandled" => json!(unhandled()),
        "importExcluded" => {
            let mut o = Jv::obj();
            for (k, r) in EXCLUDED {
                o.set(k, Jv::s(r));
            }
            Value::String(Jv::Obj(o).text())
        }
        other => return Err(bad(&format!("unknown question `{other}`"))),
    })
}
