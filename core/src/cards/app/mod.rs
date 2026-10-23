//! Card 0, the app as a whole (`Doku/0 App Module.md`), in the core (N2,
//! 3642n). One view model with one part per area; each area moves in its own
//! step (3642bf FSK gates, 3642bg settings and profiles, 3642bh
//! notifications, 3642bi reports and support, 3642bj app lock, 3642bk
//! diagnostics, 3642bl the test-mode driver) and adds its part here.
//!
//! Across the border an action, a question and an answer name their part:
//! `{"fsk": {"op": "self", "level": 12}}`, `{"fsk": {"q": "has", "feature":
//! "tile:discover"}}`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod fsk;

#[derive(Debug, Default)]
pub struct App {
    pub fsk: fsk::Fsk,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRead {
    pub fsk: fsk::FskRead,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum AppAction {
    Fsk(fsk::FskAction),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum AppQuery {
    Fsk(fsk::FskQuery),
}

impl ViewModel for App {
    const CARD: Card = Card::App;
    type Read = AppRead;
    type Action = AppAction;
    type Query = AppQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<AppRead, CoreError> {
        Ok(AppRead { fsk: self.fsk.read(cx) })
    }

    fn query(&self, cx: &Context, q: AppQuery) -> Result<Value, CoreError> {
        match q {
            AppQuery::Fsk(q) => self.fsk.query(cx, q),
        }
    }

    fn act(&mut self, cx: &Context, action: AppAction) -> Result<Value, CoreError> {
        let done = match action {
            AppAction::Fsk(a) => serde_json::to_value(self.fsk.act(cx, a)?).map_err(|e| CoreError::Format(e.to_string()))?,
        };
        cx.changes.changed(Card::App);
        Ok(done)
    }
}
