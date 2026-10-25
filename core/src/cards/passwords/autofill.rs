//! The two small markers of the vault's autofill card (card 13 13.7, 597j;
//! web `src/app/lib/passwords/autofill-prefs.ts`). Both stay on THIS phone:
//! whether Chrome uses another fill service here (`aregoland_autofill_chrome_ticked`)
//! and the hint „Direkt in anderen Apps ausfüllen" tapped away
//! (`aregoland_autofill_hint_dismissed`). A marker is set when its value is
//! exactly `"1"`.

use serde_json::{json, Value};

use super::rows;
use crate::doors::{keys, LocalKey};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum AutofillAction {
    /// `setChromeAutofillTicked(on)`.
    SetChrome { on: bool },
    /// `dismissAutofillHint()`.
    DismissHint {},
}

#[derive(Debug, Clone)]
pub enum AutofillQuery {
    Chrome {},
    Hint {},
}

impl AutofillAction {
    pub fn from_json(v: Value) -> Result<AutofillAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "autofill action")?;
        let a = match op.as_str() {
            "setChrome" => AutofillAction::SetChrome { on: m.bool("on")? },
            "dismissHint" => AutofillAction::DismissHint {},
            other => return Err(format!("autofill action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl AutofillQuery {
    pub fn from_json(v: Value) -> Result<AutofillQuery, String> {
        let (q, m) = Members::tagged(v, "q", "autofill query")?;
        let q = match q.as_str() {
            "chrome" => AutofillQuery::Chrome {},
            "hint" => AutofillQuery::Hint {},
            other => return Err(format!("autofill query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

fn set(cx: &Context, key: &LocalKey) -> Result<bool, CoreError> {
    Ok(rows::raw(cx, key)?.as_deref() == Some("1"))
}

/// Runs a query.
pub fn query(cx: &Context, q: AutofillQuery) -> Result<Value, CoreError> {
    Ok(json!(match q {
        AutofillQuery::Chrome {} => set(cx, &keys::AREGOLAND_AUTOFILL_CHROME_TICKED)?,
        AutofillQuery::Hint {} => set(cx, &keys::AREGOLAND_AUTOFILL_HINT_DISMISSED)?,
    }))
}

/// Runs a writer: `{ok}` (the store took it); always a write.
pub fn act(cx: &Context, a: AutofillAction) -> Result<(Value, bool), CoreError> {
    let (key, value) = match a {
        AutofillAction::SetChrome { on } => (&keys::AREGOLAND_AUTOFILL_CHROME_TICKED, if on { "1" } else { "0" }),
        AutofillAction::DismissHint {} => (&keys::AREGOLAND_AUTOFILL_HINT_DISMISSED, "1"),
    };
    let ok = cx.store.put(key, value.as_bytes()).is_ok();
    Ok((json!({ "ok": ok }), true))
}
