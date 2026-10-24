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

pub mod app_lock;
pub mod fsk;
pub mod diag;
pub mod notif;
pub mod settings;

#[derive(Debug, Default)]
pub struct App {
    pub fsk: fsk::Fsk,
    pub settings: settings::Settings,
    pub app_lock: app_lock::AppLock,
    pub diag: diag::Diag,
    pub notif: notif::Notif,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRead {
    pub fsk: fsk::FskRead,
    pub settings: settings::SettingsRead,
    pub app_lock: app_lock::AppLockRead,
    pub diag: diag::DiagRead,
    pub notif: notif::NotifRead,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum AppAction {
    Fsk(fsk::FskAction),
    Settings(settings::SettingsAction),
    AppLock(app_lock::AppLockAction),
    Diag(diag::DiagAction),
    Notif(notif::NotifAction),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum AppQuery {
    Fsk(fsk::FskQuery),
    Settings(settings::SettingsQuery),
    AppLock(app_lock::AppLockQuery),
    Diag(diag::DiagQuery),
    Notif(notif::NotifQuery),
}

impl ViewModel for App {
    const CARD: Card = Card::App;
    type Read = AppRead;
    type Action = AppAction;
    type Query = AppQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<AppRead, CoreError> {
        Ok(AppRead {
            fsk: self.fsk.read(cx),
            settings: self.settings.read(cx),
            app_lock: self.app_lock.read(cx),
            notif: self.notif.read(cx, &self.fsk),
            diag: self.diag.read(cx),
        })
    }

    fn query(&self, cx: &Context, q: AppQuery) -> Result<Value, CoreError> {
        match q {
            AppQuery::Fsk(q) => self.fsk.query(cx, q),
            AppQuery::Settings(q) => self.settings.query(cx, q),
            AppQuery::AppLock(q) => self.app_lock.query(cx, q),
            AppQuery::Notif(q) => self.notif.query(cx, &self.fsk, q),
            AppQuery::Diag(q) => self.diag.query(cx, q),
        }
    }

    fn act(&mut self, cx: &Context, action: AppAction) -> Result<Value, CoreError> {
        let done = match action {
            AppAction::Fsk(a) => serde_json::to_value(self.fsk.act(cx, a)?).map_err(|e| CoreError::Format(e.to_string()))?,
            AppAction::Settings(a) => self.settings.act(cx, a)?,
            AppAction::AppLock(a) => serde_json::to_value(self.app_lock.act(cx, a)?).map_err(|e| CoreError::Format(e.to_string()))?,
            AppAction::Notif(a) => self.notif.act(cx, a)?,
            AppAction::Diag(a) => self.diag.act(cx, a)?,
        };
        cx.changes.changed(Card::App);
        Ok(done)
    }
}
