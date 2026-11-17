//! The one door a guardian's setting passes on the child device (card 2.5.8,
//! 3642o guardian side part 1c, 3900g), moved into the core from
//! `src/app/lib/guardian-setting-admission.ts` (1301i/1855/1979f/2943 D4: the
//! fields it needs, one of my guardians, confirmed by the server, the format,
//! the value signature over the sealed value and the level beside it, the
//! frozen head of a newer format naming this device, the replay ledger per
//! category), with the strings a guardian signs for it from
//! `src/app/lib/guardian-grant-signing.ts` (the setting, its head, the level
//! field — the rest of that file is part 2's) and the switch values of
//! `src/app/lib/child-switches-send.ts`.
//!
//! **Start module** (card 0.134.5), beside `guardianLock` and
//! `guardianApply`: the inbox listener checks a guardian's package from its
//! start.
//!
//! What stays on the web: the guardian's key, resolved asynchronously from
//! the contact list, the learnt keys or the frame's self-certifying key
//! (`resolveGuardianPublicKey`), and the two facts read from other parts —
//! one of my guardians or his proven device (`isMyGuardianDevice`), confirmed
//! by the server. The signatures are checked on the core's verifier (the
//! software form and the WebAuthn hull `WA1:`), the ledger is card 4's
//! (`family::admit`), written only after the signature held.

use serde_json::{json, Value};

use crate::formats::account::{public_from_jwk, verify_any_identity_signature};
use crate::js::{js_num, js_string};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The setting package's format (`GUARDIAN_SETTING_FORMAT`, 1979f). Whoever
/// raises it puts `format` into [`setting_signed_data`] the same day (1979ai).
pub const GUARDIAN_SETTING_FORMAT: f64 = 1.0;

/// TS `guardianSettingSignedData` (1855): the value and the level are inside;
/// the same string as `signaling-server/server.js`.
pub fn setting_signed_data(child_id: &str, kategorie: &str, timestamp: &str, fsk_level: &str, payload: &str) -> String {
    format!("{child_id}guardian_setting{kategorie}|{timestamp}|{fsk_level}|{payload}")
}

/// TS `guardianSettingHeadSignedData` (1979f, FROZEN): one head per sending,
/// over all target devices sorted by UTF-16 units.
pub fn head_signed_data(devices: &[String], format: f64, kategorie: &str, timestamp: &str) -> String {
    let mut sorted: Vec<Vec<u16>> = devices.iter().map(|d| d.encode_utf16().collect()).collect();
    sorted.sort();
    let joined: Vec<u16> = sorted.join(&(b',' as u16));
    format!("guardian_setting_head|{}|{kategorie}|{timestamp}|{}", js_num(format), String::from_utf16_lossy(&joined))
}

/// TS `guardianSettingFskField`: absent or `null` is empty, anything else its `String()`.
pub fn fsk_field(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        Some(v) => js_string(v),
    }
}

/// TS `childSwitchesSignedValues` (986): an absent switch is `-`.
pub fn switch_values(values: &Value) -> String {
    let flag = |k: &str| match values.get(k) {
        None => "-".to_string(),
        Some(v) => if crate::js::truthy(Some(v)) { "1" } else { "0" }.to_string(),
    };
    let num = |k: &str| values.get(k).map_or_else(|| "-".to_string(), js_string);
    format!("nickname_self_edit={}|calls_enabled={}|max_call_participants={}", flag("nickname_self_edit"), flag("calls_enabled"), num("max_call_participants"))
}

/// One package's fields as the frame carried them.
#[derive(Debug, Clone)]
pub struct Package {
    child_device_id: String,
    kategorie: String,
    guardian_id: String,
    signature: String,
    timestamp: String,
    payload: String,
    fsk_level: Option<Value>,
    format: Option<Value>,
    head_signature: Option<Value>,
    head_devices: Option<Value>,
    /// `isMyGuardianDevice(guardianId)`.
    my_guardian: bool,
    /// `isVerwalterConfirmedByServer()`.
    confirmed: bool,
}

impl Package {
    fn from_members(m: &mut Members) -> Result<Package, String> {
        Ok(Package {
            child_device_id: m.string("childDeviceId")?,
            kategorie: m.string("kategorie")?,
            guardian_id: m.string("guardianId")?,
            signature: m.string("signature")?,
            timestamp: m.string("timestamp")?,
            payload: m.string("payloadEncrypted")?,
            fsk_level: m.opt_value("fskLevel")?,
            format: m.opt_value("format")?,
            head_signature: m.opt_value("headSignature")?,
            head_devices: m.opt_value("headDevices")?,
            my_guardian: m.bool("myGuardian")?,
            confirmed: m.bool("confirmed")?,
        })
    }
}

#[derive(Debug, Clone)]
pub enum Query {
    SignedData { child_id: String, kategorie: String, timestamp: String, fsk_level: String, payload: String },
    HeadData { devices: Vec<String>, format: f64, kategorie: String, timestamp: String },
    FskField { value: Option<Value> },
    SwitchValues { values: Value },
    /// The checks before the key is resolved; `null` = go on.
    Precheck { package: Package },
    /// The string a guardian signs for the child's switches (4456bt).
    SwitchesSigned { child: String, values: Value, timestamp: String },
    /// The body of `POST /child-settings` (`values` as JSON text, in the caller's order).
    SwitchesBody { child: String, parent: String, values: String, signature: String, timestamp: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// The whole door with the resolved key (`null` = none).
    Admit { package: Package, key: Value },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian admission question")?;
        let out = match q.as_str() {
            "signedData" => Query::SignedData {
                child_id: m.string("childId")?,
                kategorie: m.string("kategorie")?,
                timestamp: m.string("timestamp")?,
                fsk_level: m.string("fskLevel")?,
                payload: m.string("payloadEncrypted")?,
            },
            "headData" => Query::HeadData { devices: m.strings("devices")?, format: m.number("format")?, kategorie: m.string("kategorie")?, timestamp: m.string("timestamp")? },
            "fskField" => Query::FskField { value: m.opt_value("value")? },
            "switchValues" => Query::SwitchValues { values: m.required("values")? },
            "switchesSigned" => Query::SwitchesSigned { child: m.string("child")?, values: m.required("values")?, timestamp: m.string("timestamp")? },
            "switchesBody" => Query::SwitchesBody { child: m.string("child")?, parent: m.string("parent")?, values: m.string("values")?, signature: m.string("signature")?, timestamp: m.string("timestamp")? },
            "precheck" => Query::Precheck { package: Package::from_members(&mut m)? },
            other => return Err(format!("guardian admission question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian admission action")?;
        let out = match op.as_str() {
            "admit" => Action::Admit { package: Package::from_members(&mut m)?, key: m.required("key")? },
            other => return Err(format!("guardian admission action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn refused(reason: &str) -> Value {
    json!({ "ok": false, "reason": reason })
}

/// The checks that need no key, in the web's order: the fields, my guardian,
/// confirmed, the format (missing = 1). `Ok(format)` = go on.
fn precheck(p: &Package) -> Result<f64, &'static str> {
    if [&p.child_device_id, &p.kategorie, &p.guardian_id, &p.signature, &p.timestamp].iter().any(|s| s.is_empty()) {
        return Err("no-signature");
    }
    if !p.my_guardian {
        return Err("not-a-guardian");
    }
    // 2943 D4: an unconfirmed guardian decides nothing, signed or not.
    if !p.confirmed {
        return Err("guardian-not-confirmed");
    }
    match &p.format {
        None | Some(Value::Null) => Ok(1.0),
        Some(Value::Number(n)) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f >= 1.0 => Ok(f),
            _ => Err("bad-format"),
        },
        Some(_) => Err("bad-format"),
    }
}

fn verify(key: &Value, signature: &str, data: &str) -> bool {
    public_from_jwk(key).is_some_and(|k| verify_any_identity_signature(&k, signature, data))
}

/// TS `admitGuardianSetting` after the key was resolved.
fn admit(cx: &Context, p: &Package, key: &Value) -> Result<Value, CoreError> {
    let format = match precheck(p) {
        Ok(f) => f,
        Err(reason) => return Ok(refused(reason)),
    };
    if key.is_null() {
        return Ok(refused("no-key"));
    }
    let subject = format!("setting:{}", p.kategorie);
    if format > GUARDIAN_SETTING_FORMAT {
        // Newer than this app: only the frozen head, and it has to name THIS device.
        let devices: Vec<String> = match &p.head_devices {
            Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
            _ => Vec::new(),
        };
        let head = match &p.head_signature {
            Some(Value::String(s)) => s.as_str(),
            _ => "",
        };
        if head.is_empty() || !devices.contains(&p.child_device_id) {
            return Ok(refused("bad-signature"));
        }
        if !verify(key, head, &head_signed_data(&devices, format, &p.kategorie, &p.timestamp)) {
            return Ok(refused("bad-signature"));
        }
        // The same ledger: a newer setting of this category wins over an older
        // one, whichever of them this app can read.
        if !crate::cards::people::family::admit(cx, &subject, &p.timestamp)? {
            return Ok(refused("replay"));
        }
        return Ok(refused("newer-format"));
    }
    let data = setting_signed_data(&p.child_device_id, &p.kategorie, &p.timestamp, &fsk_field(p.fsk_level.as_ref()), &p.payload);
    if !verify(key, &p.signature, &data) {
        return Ok(refused("bad-signature"));
    }
    // Only now: a forged package must not poison the ledger with a huge time.
    if !crate::cards::people::family::admit(cx, &subject, &p.timestamp)? {
        return Ok(refused("replay"));
    }
    Ok(json!({ "ok": true, "reason": "ok" }))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::SignedData { child_id, kategorie, timestamp, fsk_level, payload } => json!(setting_signed_data(&child_id, &kategorie, &timestamp, &fsk_level, &payload)),
        Query::HeadData { devices, format, kategorie, timestamp } => json!(head_signed_data(&devices, format, &kategorie, &timestamp)),
        Query::FskField { value } => json!(fsk_field(value.as_ref())),
        Query::SwitchValues { values } => json!(switch_values(&values)),
        Query::SwitchesSigned { child, values, timestamp } => json!(format!("{child}child_settings{}{timestamp}", switch_values(&values))),
        Query::SwitchesBody { child, parent, values, signature, timestamp } => {
            let Some(values) = Jv::parse(&values) else { return Err(CoreError::Format("guardian admission: `values` is no JSON text".into())) };
            let mut o = Jv::obj();
            o.set("child_id", Jv::s(&child));
            o.set("parent_id", Jv::s(&parent));
            for (k, v) in values.spread().iter() {
                o.set(k, v.clone());
            }
            o.set("signature", Jv::s(&signature));
            o.set("timestamp", Jv::s(&timestamp));
            json!(Jv::Obj(o).text())
        }
        Query::Precheck { package } => match precheck(&package) {
            Ok(_) => Value::Null,
            Err(reason) => refused(reason),
        },
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    match a {
        Action::Admit { package, key } => Ok((admit(cx, &package, &key)?, false)),
    }
}
