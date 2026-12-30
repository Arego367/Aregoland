//! What goes into the data export's `daten.json` (DSGVO Art. 15/20; card 0,
//! cover 4457 piece 4a), moved into the core from `src/app/lib/gdpr-export.ts`:
//!
//! * the key table — which keys of the device belong to which category, the
//!   chat histories by prefix;
//! * collecting a part from what the web read for it: JSON as JSON, anything
//!   else as its text, a prefix key in the order the store lists it, the
//!   moments with their recipient lists filled in again (1490bi);
//! * the omissions (1726) — the identity and the cloud providers cut down to
//!   their allowed fields, the EUDI anchor left out with its sentence, each
//!   named only where its key lies on this device — and every private key
//!   anywhere dropped (286), also from the server part and the moment archive;
//! * the server part's verdict: taken, or which gap it leaves.
//!
//! **Cards module** (card 0.134.5): the export runs when the person asks for it.
//!
//! What stays on the web: reading the keys of a part (the active profile or a
//! sleeping one under its snapshot prefix), the date and app version, signing,
//! the network, the moment archive's IndexedDB, the archive around the file.

use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::CoreError;

/// `EXPORT_KEYS` — category, keys, prefix.
pub const TABLE: &[(&str, &[&str], Option<&str>)] = &[
    ("profil", &["aregoland_identity", "aregoland_al_id", "aregoland_profile", "aregoland_child_profiles", "aregoland_child_alias_memory"], None),
    ("kontakte", &["aregoland_contacts", "aregoland_contact_status", "aregoland_blocked", "aregoland_blocked_labels", "aregoland_contact_categories", "aregoland_contact_categories_at"], None),
    ("kalender", &["aregoland_calendar_events", "aregoland_calendar_time_blocks", "aregoland_calendar_labels", "aregoland_calendar_birthdays", "aregoland_calendar_days_config", "aregoland_calendar_layers", "aregoland_calendar_event_defaults"], None),
    ("spaces", &["aregoland_spaces", "aregoland_spaces_order", "aregoland_deleted_spaces", "aregoland_space_deaths", "aregoland_space_appearance", "aregoland_space_custom_emojis", "aregoland_space_image_refs", "aregoland_space_chats", "aregoland_space_versions"], None),
    ("chats", &["aregoland_chats"], Some("aregoland_msg_")),
    ("beitritte", &["aregoland_pending_join_requests", "aregoland_child_space_join_wish", "aregoland_held_join_responses"], None),
    ("verwalter_verlauf", &["aregoland_child_guardian_audit", "aregoland_guardian_audit_detail"], None),
    ("einstellungen", &["aregoland_tabs", "aregoland_language", "aregoland_dark_mode", "aregoland_start_screen", "aregoland_notifications", "aregoland_privacy_visibility", "aregoland_fsk", "aregoland_child_settings"], None),
    ("aufgaben", &["aregoland_tasks", "aregoland_task_lists", "aregoland_reward_config", "aregoland_past", "aregoland_points_systems", "aregoland_points_entries", "aregoland_points_redemptions"], None),
    ("tagebuch", &["aregoland_diary_entries", "aregoland_diary_settings"], None),
    ("tresor", &["aregoland_passwords", "aregoland_vault_cards", "aregoland_vault_filters", "aregoland_vault_filter_menu", "aregoland_vault_passkeys"], None),
    ("kochen", &["aregoland_recipes", "aregoland_cooking_settings"], None),
    ("kreis", &["aregoland_moments"], None),
    ("taschengeld", &["aregoland_pocket_money_config", "aregoland_pocket_money_ledger", "aregoland_pocket_money_requests"], None),
    ("wolke", &["aregoland_cloud_index_folders", "aregoland_cloud_index_files", "aregoland_cloud_index_versions", "aregoland_cloud_index_tags", "aregoland_cloud_index_settings", "aregoland_cloud_index_providers"], None),
    ("welt", &["aregoland_world_filters", "aregoland_world_lists", "aregoland_world_seen", "aregoland_world_settings"], None),
];
pub const IDENTITY_EXPORT_ALLOWLIST: &[&str] = &["deviceId", "displayName", "publicKeyJwk", "credentialId", "keystoreAlias", "hardwareSecurityLevel", "hardwareUnlockRequired", "createdAt", "keyMaterial", "keyType", "isMainDevice", "is_child", "accountType", "guardians"];
pub const PROVIDER_EXPORT_ALLOWLIST: &[&str] = &["id", "provider", "label", "quotaBytes", "lastTestAt", "lastTestOk", "createdAt", "updatedAt"];
/// `GDPR_EXPORT_OMISSIONS` — key, scope, keep fields, the sentence for people.
pub const OMISSIONS: &[(&str, &str, Option<&[&str]>, &str)] = &[
    ("aregoland_eudi_hash", "key", None, "Dein Konto-Anker steht nicht in diesem Archiv. Er schließt an anderer Stelle etwas auf, und eine Datei wie diese geht durch fremde Hände: über deinen Download-Ordner, deine Mail, deine Cloud. Deshalb bleibt sein Wert auf deinem Gerät. Was er ist, wozu es ihn gibt und wie lange er bleibt, steht trotzdem in deiner Auskunft — bei den Konto-Daten vom Server (Kategorie „server_konto\" in daten.json). Verloren geht dir nichts: du brauchst ihn aus dieser Datei nicht, er kommt von selbst wieder, wenn du dein Konto auf ein Gerät zurückholst."),
    ("aregoland_identity", "field", Some(IDENTITY_EXPORT_ALLOWLIST), "Deine Konto-Identität steht in der Auskunft, aber ohne deinen privaten Schlüssel. Er darf dein Gerät nicht verlassen — das ist die Zusage, auf der die ganze Verschlüsselung steht. Ohne ihn kann niemand deine Nachrichten mitlesen, auch wir nicht. Dein Konto holst du dir über „Vorhandenes Konto hinzufügen\" oder aus deiner Sicherung auf ein neues Gerät, nicht aus dieser Datei."),
    ("aregoland_cloud_index_providers", "field", Some(PROVIDER_EXPORT_ALLOWLIST), "Deine angebundenen Cloud-Konten stehen in der Auskunft — welcher Anbieter, wie du sie genannt hast, wie groß sie sind. Die Zugangsdaten dazu stehen NICHT darin: das sind lebende Schlüssel zu deiner Cloud, und jeder, der diese Datei in die Hand bekäme, käme damit an all deine Dateien dort. Sie bleiben auf deinem Gerät."),
];

/// `{"q": …, "input": <JSON text>}` — read by hand.
#[derive(Debug, Clone)]
pub struct Query {
    q: String,
    input: Option<String>,
}

impl<'de> Deserialize<'de> for Query {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let v = Value::deserialize(d)?;
        let read = || -> Result<Query, String> {
            let (q, mut m) = Members::tagged(v, "q", "data export question")?;
            let input = m.opt_string("input")?;
            m.done()?;
            Ok(Query { q, input })
        };
        read().map_err(serde::de::Error::custom)
    }
}

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("data export: {what}"))
}

/// `JSON.parse(raw)`, else the raw text.
fn value_of(raw: &str) -> Jv {
    Jv::parse(raw).unwrap_or_else(|| Jv::s(raw))
}

fn pairs(v: Option<&Jv>) -> Result<Vec<(String, Option<String>)>, CoreError> {
    let mut out = Vec::new();
    for p in v.cloned().unwrap_or(Jv::Arr(Vec::new())).iterate()? {
        let Jv::Arr(kv) = p else { return Err(bad("a pair is no list")) };
        let k = kv.first().and_then(Jv::as_str).map(String::from_utf16_lossy).ok_or_else(|| bad("a pair without its key"))?;
        let val = match kv.get(1) {
            Some(Jv::Str(s)) => Some(String::from_utf16_lossy(s)),
            _ => None,
        };
        out.push((k, val));
    }
    Ok(out)
}

/// A JSON text value with its UTF-16 units intact (a lone surrogate included).
fn raw_of(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(Jv::Str(s)) => Some(Jv::Str(s.clone())),
        _ => None,
    }
}

/// `isPrivateJwk`.
fn private_jwk(v: &Jv) -> bool {
    match v {
        Jv::Obj(o) => matches!(o.get("kty"), Some(Jv::Str(_))) && ["d", "k", "p", "q"].iter().any(|k| o.contains(k)),
        _ => false,
    }
}

/// `stripPrivateJwksDeep` — no private key anywhere: not as a member, not as a list's element (4457u).
pub fn strip(v: &Jv) -> Jv {
    match v {
        // 4457u: a private key standing as a list's element goes too (before, only an
        // object's members were looked at, and such an element reached the export).
        Jv::Arr(a) => Jv::Arr(a.iter().filter(|x| !private_jwk(x)).map(strip).collect()),
        Jv::Obj(o) => {
            let mut out = JsObject::new();
            for (k, x) in o.iter() {
                if private_jwk(x) {
                    continue;
                }
                out.set(k, strip(x));
            }
            Jv::Obj(out)
        }
        other => other.clone(),
    }
}

/// `keepOnly`.
fn keep_only(v: &Jv, keep: &[&str]) -> Jv {
    match v {
        Jv::Arr(a) => Jv::Arr(a.iter().map(|x| keep_only(x, keep)).collect()),
        Jv::Obj(o) => {
            let mut out = JsObject::new();
            for f in keep {
                if let Some(x) = o.get(f) {
                    out.set(f, x.clone());
                }
            }
            Jv::Obj(out)
        }
        other => other.clone(),
    }
}

/// `lists[ref]` of the recipient lists as JavaScript reads it.
fn list_at(lists: &Jv, r: &[u16]) -> Option<Jv> {
    let key = String::from_utf16_lossy(r);
    match lists {
        Jv::Obj(o) => o.get(&key).cloned(),
        Jv::Arr(a) => key.parse::<usize>().ok().filter(|i| i.to_string() == key).and_then(|i| a.get(i).cloned()),
        _ => None,
    }
}

/// The moments whole again: each entry's recipient list from the shared lists.
fn fill_moments(moments: &[Jv], lists_raw: Option<&Jv>) -> Jv {
    let lists = match lists_raw.and_then(Jv::as_str).map(String::from_utf16_lossy) {
        None => Jv::Obj(Jv::obj()),
        Some(t) => match Jv::parse(&t) {
            None | Some(Jv::Null) => Jv::Obj(Jv::obj()),
            Some(v) => v,
        },
    };
    Jv::Arr(
        moments
            .iter()
            .map(|m| {
                let Jv::Obj(o) = m else { return m.clone() };
                let Some(Jv::Str(r)) = o.get("recipientsRef") else { return m.clone() };
                let mut rest = JsObject::new();
                for (k, x) in o.iter() {
                    if k != "recipientsRef" {
                        rest.set(k, x.clone());
                    }
                }
                let list = list_at(&lists, r).filter(|l| matches!(l, Jv::Arr(_))).unwrap_or(Jv::Arr(Vec::new()));
                rest.set("recipients", list);
                Jv::Obj(rest)
            })
            .collect(),
    )
}

/// `collectGdprExport` over what the web read: `raws` = `[key, text|null]` for
/// every key `plan` names, `prefixed` = `[key, text]` of the part's keys under a
/// prefix, in the store's order.
fn collect(i: &Jv) -> Result<Jv, CoreError> {
    let raws = pairs(i.get("raws"))?;
    let raw_vals: Vec<Option<Jv>> = i.get("raws").cloned().unwrap_or(Jv::Arr(Vec::new())).iterate()?.iter().map(|p| match p {
        Jv::Arr(kv) => raw_of(kv.get(1)),
        _ => None,
    }).collect();
    let get = |key: &str| -> Option<Jv> { raws.iter().position(|(k, _)| k == key).and_then(|p| raw_vals[p].clone()) };
    let prefixed: Vec<Jv> = i.get("prefixed").cloned().unwrap_or(Jv::Arr(Vec::new())).iterate()?;
    let mut categories = Vec::new();
    for (category, keys, prefix) in TABLE {
        let mut data = JsObject::new();
        for k in *keys {
            if let Some(raw) = get(k) {
                data.set(k, value_of(&String::from_utf16_lossy(raw.as_str().unwrap())).clone_with_units(&raw));
            }
        }
        if let Some(p) = prefix {
            for kv in &prefixed {
                let Jv::Arr(kv) = kv else { continue };
                let (Some(Jv::Str(k)), Some(Jv::Str(v))) = (kv.first(), kv.get(1)) else { continue };
                let k = String::from_utf16_lossy(k);
                if k.starts_with(p) {
                    data.set(&k, value_of(&String::from_utf16_lossy(v)).clone_with_units(&Jv::Str(v.clone())));
                }
            }
        }
        if let Some(Jv::Arr(m)) = data.get("aregoland_moments").cloned() {
            data.set("aregoland_moments", fill_moments(&m, get("aregoland_moments_recipients").as_ref()));
        }
        for (key, _, keep, _) in OMISSIONS {
            if let (Some(keep), Some(v)) = (keep, data.get(key).cloned()) {
                data.set(key, keep_only(&v, keep));
            }
        }
        let mut cat = Jv::obj();
        cat.set("category", Jv::s(category));
        cat.set("data", strip(&Jv::Obj(data)));
        categories.push(Jv::Obj(cat));
    }
    let omissions: Vec<Jv> = OMISSIONS.iter().filter(|(key, ..)| get(key).is_some()).map(omission).collect();
    let mut r = Jv::obj();
    r.set("exportDate", i.get("exportDate").cloned().unwrap_or(Jv::Null));
    r.set("appVersion", i.get("appVersion").cloned().unwrap_or(Jv::Null));
    r.set("categories", Jv::Arr(categories));
    if !omissions.is_empty() {
        r.set("omissions", Jv::Arr(omissions));
    }
    Ok(Jv::Obj(r))
}

fn omission(o: &(&str, &str, Option<&[&str]>, &str)) -> Jv {
    let (key, scope, keep, reason) = o;
    let mut j = Jv::obj();
    j.set("key", Jv::s(key));
    j.set("scope", Jv::s(scope));
    if let Some(k) = keep {
        j.set("keepFields", Jv::Arr(k.iter().map(|x| Jv::s(x)).collect()));
    }
    j.set("reason", Jv::s(reason));
    Jv::Obj(j)
}

trait Units {
    fn clone_with_units(self, raw: &Jv) -> Jv;
}

impl Units for Jv {
    /// A value that is the raw text itself keeps the raw's UTF-16 units.
    fn clone_with_units(self, raw: &Jv) -> Jv {
        match (&self, raw) {
            (Jv::Str(_), Jv::Str(r)) if Jv::parse(&String::from_utf16_lossy(r)).is_none() => Jv::Str(r.clone()),
            _ => self,
        }
    }
}

/// The server part's verdict: `null` when taken, else the gap.
fn server_gap(i: &Jv) -> Value {
    let category = "server_konto";
    let status = i.get("status").map(Jv::to_value);
    match i.get("stage").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() {
        Some("signFailed") => json!({ "category": category, "reason": "signature_failed" }),
        Some("thrown") => json!({ "category": category, "reason": "unreachable" }),
        Some("answered") => {
            let ok = matches!(i.get("ok"), Some(Jv::Bool(true)));
            let has = matches!(i.get("hasExport"), Some(Jv::Bool(true)));
            if ok && has { Value::Null } else { json!({ "category": category, "reason": "server_error", "status": status }) }
        }
        _ => Value::Null,
    }
}

// ── 4457ah: the full export's assembly, from `gdpr-export.ts` ───────────

/// The moment archive could not be read: said in its category, never left out.
pub const ARCHIVE_UNREADABLE: &str = "Das Momente-Archiv auf diesem Gerät war beim Export nicht lesbar.";

fn category(name: &str, data: Jv) -> Jv {
    let mut c = Jv::obj();
    c.set("category", Jv::s(name));
    c.set("data", data);
    Jv::Obj(c)
}

/// The server part's category and gap onto an export: the data (private
/// keys cut) as `server_konto`, the gap as the export's `gaps`.
fn add_server(o: &mut JsObject<Jv>, server: Option<&Jv>) -> Result<(), CoreError> {
    let Some(server) = server.filter(|s| !matches!(s, Jv::Null)) else { return Ok(()) };
    if let Some(d) = server.get("data").filter(|d| d.truthy()) {
        match o.get_mut("categories") {
            Some(Jv::Arr(c)) => c.push(category("server_konto", strip(d))),
            _ => return Err(bad("the export has no `categories` list")),
        }
    }
    if let Some(g) = server.get("gap").filter(|g| !matches!(g, Jv::Null)) {
        o.set("gaps", Jv::Arr(vec![g.clone()]));
    }
    Ok(())
}

/// `collectGdprExportFull`'s assembly: onto the collected part, the moment
/// archive (`{list}` → `kreis_archiv` when not empty, `{unreadable}` → the
/// note; absent for a part that is not the active one), then the server part
/// (absent without an identity).
fn full(i: &Jv) -> Result<Jv, CoreError> {
    let Some(Jv::Obj(mut o)) = i.get("base").cloned() else { return Err(bad("`base` is no export")) };
    if let Some(a) = i.get("archive").filter(|a| !matches!(a, Jv::Null)) {
        let add = if a.get("unreadable").is_some_and(Jv::truthy) {
            let mut note = Jv::obj();
            note.set("nicht_lesbar", Jv::s(ARCHIVE_UNREADABLE));
            Some(Jv::Obj(note))
        } else {
            match a.get("list") {
                Some(Jv::Arr(l)) if !l.is_empty() => Some(strip(&Jv::Arr(l.clone()))),
                _ => None,
            }
        };
        if let Some(data) = add {
            match o.get_mut("categories") {
                Some(Jv::Arr(c)) => c.push(category("kreis_archiv", data)),
                _ => return Err(bad("the export has no `categories` list")),
            }
        }
    }
    add_server(&mut o, i.get("server"))?;
    Ok(Jv::Obj(o))
}

/// Which further profiles get a part: not a hidden one, not the active one.
fn identity_chosen(i: &Jv) -> Vec<usize> {
    let active = i.get("active");
    match i.get("records") {
        Some(Jv::Arr(rs)) => rs.iter().enumerate().filter(|(_, r)| !r.get("hidden").is_some_and(Jv::truthy) && !(r.get("id").is_some() && r.get("id") == active)).map(|(n, _)| n).collect(),
        _ => Vec::new(),
    }
}

/// A further profile's export: its record with its places (`orte`, from
/// the bindings that name it), private keys cut; then its server part — or,
/// without its keys on this device, the gap `not_on_this_device`.
fn identity_part(i: &Jv) -> Result<Jv, CoreError> {
    let record = i.get("record").cloned().unwrap_or(Jv::Null);
    let mut data = record.spread();
    let places: Vec<Jv> = match i.get("bindings") {
        Some(Jv::Arr(bs)) => bs.iter().filter(|b| b.get("identityId").is_some() && b.get("identityId") == record.get("id")).map(|b| {
            let mut o = Jv::obj();
            o.set("kind", b.get("kind").cloned().unwrap_or(Jv::Null));
            o.set("ref", b.get("ref").cloned().unwrap_or(Jv::Null));
            Jv::Obj(o)
        }).collect(),
        _ => Vec::new(),
    };
    data.set("orte", Jv::Arr(places));
    let mut o = Jv::obj();
    o.set("exportDate", i.get("exportDate").cloned().unwrap_or(Jv::Null));
    o.set("appVersion", i.get("appVersion").cloned().unwrap_or(Jv::Null));
    o.set("categories", Jv::Arr(vec![category("profil", strip(&Jv::Obj(data)))]));
    let server = match i.get("server") {
        Some(s) if !matches!(s, Jv::Null) => s.clone(),
        _ => {
            let mut gap = Jv::obj();
            gap.set("category", Jv::s("server_konto"));
            gap.set("reason", Jv::s("not_on_this_device"));
            let mut s = Jv::obj();
            s.set("data", Jv::Null);
            s.set("gap", Jv::Obj(gap));
            Jv::Obj(s)
        }
    };
    add_server(&mut o, Some(&server))?;
    Ok(Jv::Obj(o))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    let input = q.input.as_deref().map(|t| Jv::parse(t).ok_or_else(|| bad("`input` is no JSON text"))).transpose()?;
    let i = input.unwrap_or(Jv::Null);
    Ok(match q.q.as_str() {
        "plan" => {
            let mut keys: Vec<&str> = TABLE.iter().flat_map(|(_, k, _)| k.iter().copied()).collect();
            keys.push("aregoland_moments_recipients");
            for (k, ..) in OMISSIONS {
                if !keys.contains(k) {
                    keys.push(k);
                }
            }
            let prefixes: Vec<&str> = TABLE.iter().filter_map(|(_, _, p)| *p).collect();
            json!({ "keys": keys, "prefixes": prefixes })
        }
        "table" => json!({
            "categories": TABLE.iter().map(|(c, k, p)| match p { Some(p) => json!({ "category": c, "keys": k, "prefix": p }), None => json!({ "category": c, "keys": k }) }).collect::<Vec<_>>(),
            "omissions": Value::String(Jv::Arr(OMISSIONS.iter().map(omission).collect()).text()),
        }),
        "collect" => Value::String(collect(&i)?.text()),
        "strip" => Value::String(strip(&i.get("value").cloned().unwrap_or(Jv::Null)).text()),
        "serverGap" => server_gap(&i),
        "full" => Value::String(full(&i)?.text()),
        "identityChosen" => json!(identity_chosen(&i)),
        "identityPart" => Value::String(identity_part(&i)?.text()),
        q if q.starts_with("archive") => super::export_archive::query(q, &i)?,
        q if q.starts_with("import") => super::data_import::query(q, &i)?,
        other => return Err(bad(&format!("unknown question `{other}`"))),
    })
}
