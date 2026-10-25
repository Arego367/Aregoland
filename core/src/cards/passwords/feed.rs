//! The vault feed to the vault devices (card 13 13.8, 597am; web
//! `src/app/lib/passwords/vault-feed.ts`, `vault-device-api.ts`,
//! `vault-pairing.ts`) — what a full device gives a browser extension, what it
//! takes from one, and what it believes about one:
//!
//! * the snapshot: the whole vault minus the notes — the entries without
//!   their `note`, the own filters with only their password entries (cards and
//!   tickets stay on the phone), the built-in filters taken out of the menu,
//!   and the passkeys the extension signs in with. Built here from the stores;
//!   the web seals it (`vault-material.ts`, WebCrypto, shared with the
//!   extension; its sealed format is `crate::formats::vault`).
//! * the gate: the only frame a vault device may send is `want`; everything
//!   else from it is dropped — read-only by construction.
//! * the declarations: which vault devices the account has, as the server's
//!   `/identity/list` declares them (a device without an id is no device, a
//!   key that is no object is no key — then it gets nothing), and what an
//!   extension declares about itself in its pairing code (its label, shown,
//!   never trusted; the browser it names). The calls, their signatures and
//!   the key check of the code stay the web's.

use serde_json::{json, Value};

use super::{entries, filters, passkeys, rows};
use crate::formats::vault::VaultFrame;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// What the extension's label may be long, in UTF-16 units.
pub const LABEL_MAX: usize = 60;

#[derive(Debug, Clone)]
pub enum FeedQuery {
    /// The snapshot `{v: 1, at, items, filters, hiddenFilters, passkeys}` (text).
    Snapshot { at: f64 },
    /// `acceptFromVaultDevice(raw)`.
    Accept { frame: String },
    /// The vault devices out of `/identity/list`'s answer.
    Devices { answer: Option<String> },
    /// An extension's label out of its pairing code's bytes (hex).
    Label { bytes: String },
    /// `vaultDeviceBrowser(label)`.
    Browser { label: Option<String> },
}

impl FeedQuery {
    pub fn from_json(v: Value) -> Result<FeedQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "feed query")?;
        let q = match q.as_str() {
            "snapshot" => FeedQuery::Snapshot { at: m.number("at")? },
            "accept" => FeedQuery::Accept { frame: m.string("frame")? },
            "devices" => FeedQuery::Devices { answer: m.opt_string("answer")? },
            "label" => FeedQuery::Label { bytes: m.string("bytes")? },
            "browser" => FeedQuery::Browser { label: m.opt_string("label")? },
            other => return Err(format!("feed query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

/// `vaultItems`: an entry as the extension gets it — everything but the note.
fn item(e: &Jv) -> Jv {
    let mut o = e.spread();
    o.remove("note");
    Jv::Obj(o)
}

/// `snapshotFilters`: an own filter with only the picked password entries.
fn snapshot_filter(f: &Jv, entry_ids: &[Jv]) -> Jv {
    let ids = match f.get("entryIds") {
        Some(Jv::Arr(ids)) => ids.iter().filter(|id| entry_ids.iter().any(|e| e.strict_eq(id))).cloned().collect(),
        _ => Vec::new(),
    };
    let mut o = JsObject::new();
    o.set("id", f.get("id").cloned().unwrap_or(Jv::Null));
    o.set("name", f.get("name").cloned().unwrap_or(Jv::Null));
    o.set("entryIds", Jv::Arr(ids));
    Jv::Obj(o)
}

/// The snapshot the full device seals for its vault devices.
pub fn snapshot(cx: &Context, at: f64) -> Result<Jv, CoreError> {
    let all = entries::load(cx)?;
    let ids: Vec<Jv> = all.iter().filter_map(|e| e.get("id").cloned()).collect();
    let mut s = JsObject::new();
    s.set("v", Jv::Num(1.0));
    s.set("at", Jv::Num(at));
    s.set("items", Jv::Arr(all.iter().map(item).collect()));
    s.set("filters", Jv::Arr(filters::load(cx)?.iter().map(|f| snapshot_filter(f, &ids)).collect()));
    s.set("hiddenFilters", Jv::Arr(filters::load_menu(cx)?));
    s.set("passkeys", Jv::Arr(passkeys::load(cx)?));
    Ok(Jv::Obj(s))
}

/// One vault device as the device list holds it.
fn device(d: &Jv) -> Option<Jv> {
    let Jv::Obj(o) = d else { return None };
    let id @ Jv::Str(_) = o.get("device_id")? else { return None };
    let text_or = |k: &str, or: Jv| match o.get(k) {
        Some(v @ Jv::Str(_)) => v.clone(),
        _ => or,
    };
    let mut out = JsObject::new();
    out.set("deviceId", id.clone());
    out.set("deviceName", text_or("device_name", Jv::s("")));
    out.set(
        "publicKeyJwk",
        match o.get("public_key_jwk") {
            Some(k @ (Jv::Obj(_) | Jv::Arr(_))) => k.clone(),
            _ => Jv::Null,
        },
    );
    out.set("createdAt", text_or("created_at", Jv::s("")));
    out.set("lastSeenAt", text_or("last_seen_at", Jv::Null));
    Some(Jv::Obj(out))
}

/// `listVaultDevices` after the answer came: `None` when it is `null` (the
/// web's `data.vault_devices` throws there and the list reads as „no answer").
pub fn devices(answer: &Jv) -> Option<Vec<Jv>> {
    match answer {
        Jv::Null => None,
        Jv::Obj(o) => Some(match o.get("vault_devices") {
            Some(Jv::Arr(list)) => list.iter().filter_map(device).collect(),
            _ => Vec::new(),
        }),
        _ => Some(Vec::new()),
    }
}

/// The label of an extension's pairing code: `TextDecoder` (U+FFFD for broken
/// bytes, a leading BOM dropped), cut to 60 units, control characters out.
pub fn label(bytes: &[u8]) -> U16 {
    let b = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    let text = u16s(&String::from_utf8_lossy(b));
    text[..text.len().min(LABEL_MAX)].iter().copied().filter(|&u| u > 0x1F).collect()
}

/// `vaultDeviceBrowser`: the browser a label names (ASCII letters in any case).
pub fn browser(label: &[u16]) -> Option<&'static str> {
    let lower: Vec<u16> = label.iter().map(|&u| if (0x41..=0x5A).contains(&u) { u + 32 } else { u }).collect();
    let has = |w: &str| {
        let w = u16s(w);
        lower.windows(w.len()).any(|x| x == w.as_slice())
    };
    [("firefox", "Firefox"), ("edge", "Edge"), ("brave", "Brave"), ("chrome", "Chrome")].into_iter().find(|(w, _)| has(w)).map(|(_, name)| name)
}

fn unhex(s: &str) -> Result<Vec<u8>, CoreError> {
    let bad = || CoreError::Format("feed: the bytes are no hex".into());
    if s.len() % 2 != 0 {
        return Err(bad());
    }
    (0..s.len()).step_by(2).map(|i| s.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok()).ok_or_else(bad)).collect()
}

impl FeedQuery {
    pub fn answer(self, cx: &Context) -> Result<Value, CoreError> {
        Ok(match self {
            FeedQuery::Snapshot { at } => Value::String(snapshot(cx, at)?.text()),
            FeedQuery::Accept { frame } => json!(VaultFrame::accept_from_vault_device(&frame)),
            FeedQuery::Devices { answer } => {
                let answer = rows::value(&answer, "feed")?.unwrap_or(Jv::Null);
                match devices(&answer) {
                    Some(list) => json!({ "devices": Jv::Arr(list).text() }),
                    None => json!({ "devices": null }),
                }
            }
            FeedQuery::Label { bytes } => Value::String(Jv::Str(label(&unhex(&bytes)?)).text()),
            FeedQuery::Browser { label: l } => match rows::value(&l, "feed")? {
                Some(Jv::Str(s)) => json!(browser(&s)),
                _ => return Err(crate::jsv::jv::type_error("Cannot read properties of undefined (reading 'test')")),
            },
        })
    }
}
