//! What this device fetches and uploads by itself (4933b), moved into the
//! core from `src/app/lib/auto-fetch-limit.ts` (870i/1490af) and
//! `src/app/lib/auto-upload-policy.ts` (939). Asked as card App part
//! `autopolicy`:
//!
//! * **the size up to which a file comes by itself** (870i): 200 MB unless
//!   the person chose otherwise (`defaultBytes`); the stored text read back
//!   (`limitOf`): nothing stored, anything unreadable, zero or negative is
//!   the default, `unlimited` is „never ask" (every size), `none` is „always
//!   ask" (no size); the choice written (`rawOf`): „never ask" as
//!   `unlimited`, zero and below as `none`, else the whole bytes; may a file
//!   of this size come unasked (`may`): never under „always ask", else when
//!   it is not larger than the value;
//! * **uploading by itself on mobile data** (939): off unless the stored text
//!   is exactly `true` (`uploadAllowed`, written by `uploadRaw`); what the
//!   app uploads by itself waits for Wi-Fi only on mobile data detected as
//!   such while the switch is off (`deferUpload`) — an unknown network
//!   uploads.
//!
//! Numbers cross as JavaScript's `String(n)` (`Infinity` is „never ask"),
//! read back with `Number(text)`. The device's store, its key and the
//! change events stay on the web.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// 1490af: up to here a file comes by itself (200 MB).
pub const AUTO_FETCH_DEFAULT_BYTES: f64 = 200.0 * 1024.0 * 1024.0;
/// The stored text of „never ask".
pub const NEVER_ASK: &str = "unlimited";
/// The stored text of „always ask".
pub const ALWAYS_ASK: &str = "none";

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("autopolicy: {why}"))
}

/// `Number(text)`.
fn number(text: &str) -> f64 {
    crate::js::js_number(&Value::String(text.to_string()))
}

/// `String(n)`.
fn text(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n == f64::INFINITY {
        "Infinity".into()
    } else if n == f64::NEG_INFINITY {
        "-Infinity".into()
    } else {
        crate::js::js_num(n)
    }
}

/// `loadAutoFetchLimit` on the stored text (`None`: nothing stored).
pub fn limit_of(raw: Option<&str>) -> f64 {
    match raw {
        None => AUTO_FETCH_DEFAULT_BYTES,
        Some(NEVER_ASK) => f64::INFINITY,
        Some(ALWAYS_ASK) => 0.0,
        Some(r) => {
            let n = number(r);
            if n.is_finite() && n > 0.0 {
                n
            } else {
                AUTO_FETCH_DEFAULT_BYTES
            }
        }
    }
}

/// `saveAutoFetchLimit`'s stored text.
pub fn raw_of(limit: f64) -> String {
    if limit == f64::INFINITY {
        NEVER_ASK.into()
    } else if limit <= 0.0 {
        ALWAYS_ASK.into()
    } else {
        text(limit.floor())
    }
}

/// `mayAutoFetch(size, limit)`.
pub fn may_auto_fetch(size: f64, limit: f64) -> bool {
    if limit <= 0.0 {
        return false;
    }
    size <= limit
}

/// `isCellularAutoUploadAllowed` on the stored text.
pub fn upload_allowed(raw: Option<&str>) -> bool {
    raw == Some("true")
}

/// `setCellularAutoUploadAllowed`'s stored text.
pub fn upload_raw(allowed: bool) -> &'static str {
    if allowed {
        "true"
    } else {
        "false"
    }
}

/// `shouldDeferAutoUpload`: detected mobile data and the switch off.
pub fn defer_upload(cellular: bool, allowed: bool) -> bool {
    cellular && !allowed
}

/// `{"autopolicy": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "autopolicy question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    let raw = |k: &str| -> Result<Option<String>, CoreError> {
        match a.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.clone())),
            Some(_) => Err(bad(format!("`{k}` is no text"))),
        }
    };
    let num = |k: &str| -> Result<f64, CoreError> {
        match a.get(k) {
            Some(Value::String(s)) => Ok(number(s)),
            _ => Err(bad(format!("`{k}` is no number text"))),
        }
    };
    let flag = |k: &str| -> Result<bool, CoreError> {
        match a.get(k) {
            Some(Value::Bool(b)) => Ok(*b),
            _ => Err(bad(format!("`{k}` is no flag"))),
        }
    };
    Ok(match q.as_str() {
        "defaultBytes" => json!(AUTO_FETCH_DEFAULT_BYTES as u64),
        "limitOf" => json!(text(limit_of(raw("raw")?.as_deref()))),
        "rawOf" => json!(raw_of(num("limit")?)),
        "may" => json!(may_auto_fetch(num("size")?, num("limit")?)),
        "uploadAllowed" => json!(upload_allowed(raw("raw")?.as_deref())),
        "uploadRaw" => json!(upload_raw(flag("allowed")?)),
        "deferUpload" => json!(defer_upload(flag("cellular")?, flag("allowed")?)),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
