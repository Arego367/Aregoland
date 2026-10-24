//! The start screen: which tile the app opens on (card 3 routing, card 2
//! 2.4.35), moved into the core from `App.tsx` (the boot decision),
//! `screen-chunks.ts` (`landingScreen`'s last source) and the settings page's
//! own choice, gathered in `src/app/lib/start-screen.ts` (3642q).
//!
//! What stays on the web: the tapped notification and the remembered spot
//! (card 0's `ui-restore`), which come before the stored choice; the gate
//! (card 0's `isTileReachable`), whose answers come in as `reachable`; the
//! guardian channel's write of the same key (`guardian-settings.ts`), and the
//! `aregoland-start-screen-changed` event.

use serde::Serialize;
use serde_json::{json, Value};

use crate::jsv::wire::Members;
use super::{committed, read_local, write_local};
use crate::doors::keys;
use crate::viewmodel::{Context, CoreError};

/// Old names of the stored start screen and the screen they mean now.
pub const ALIASES: [(&str, &str); 7] = [
    ("community", "spaces"),
    ("chatList", "menschen"),
    ("chats", "menschen"),
    ("people", "menschen"),
    ("contacts", "menschen"),
    ("calls", "menschen"),
    ("connect", "discover"),
];

/// The screens a stored start screen may open (the same list the guardian's
/// setting accepts, `START_SCREENS` in `guardian-settings.ts`).
pub const CHOICES: [&str; 7] = ["dashboard", "menschen", "calendar", "spaces", "discover", "world", "cloud"];

#[derive(Debug, Clone)]
pub enum StartAction {
    /// The start of the app: the stored choice under its current name (an old
    /// name is written back renamed), opened when it is a choice and the gate
    /// lets it through (`reachable`: the choices the gate answers yes for).
    Boot { reachable: Vec<String> },
    /// The person's own choice (settings page).
    Save { screen: String },
}

#[derive(Debug, Clone)]
pub enum StartQuery {
    /// What is stored, through the shelf (`readLocal`).
    Saved {},
    /// `landingScreen`'s last source: what the store holds, under its
    /// current name — `null` when nothing (or nothing readable) is there.
    Landing {},
    /// The choices.
    Choices {},
}

#[derive(Debug, Clone, Serialize)]
pub struct StartRead {
    pub saved: Option<String>,
}

impl StartAction {
    pub(super) fn read(v: Value) -> Result<StartAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "start action")?;
        let a = match op.as_str() {
            "boot" => StartAction::Boot { reachable: m.strings("reachable")? },
            "save" => StartAction::Save { screen: m.string("screen")? },
            other => return Err(format!("start action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl StartQuery {
    pub(super) fn read(v: Value) -> Result<StartQuery, String> {
        let (q, m) = Members::tagged(v, "q", "start query")?;
        let a = match q.as_str() {
            "saved" => StartQuery::Saved {},
            "landing" => StartQuery::Landing {},
            "choices" => StartQuery::Choices {},
            other => return Err(format!("start query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

/// `screenMap[saved] ?? saved` — an own name of the table only (finding
/// 3642q: the web's plain object also answered for `constructor` and the
/// other names every object inherits, and wrote a function's text back).
fn current_name(saved: &str) -> &str {
    ALIASES.iter().find(|(old, _)| *old == saved).map_or(saved, |(_, now)| now)
}

pub fn read(cx: &Context) -> StartRead {
    StartRead { saved: read_local(cx, &keys::AREGOLAND_START_SCREEN) }
}

pub fn query(cx: &Context, q: StartQuery) -> Result<Value, CoreError> {
    Ok(match q {
        StartQuery::Saved {} => json!(read_local(cx, &keys::AREGOLAND_START_SCREEN)),
        StartQuery::Landing {} => match committed(cx, &keys::AREGOLAND_START_SCREEN).filter(|s| !s.is_empty()) {
            Some(saved) => json!(current_name(&saved)),
            None => Value::Null,
        },
        StartQuery::Choices {} => json!(CHOICES),
    })
}

pub fn act(cx: &Context, a: StartAction) -> Value {
    match a {
        StartAction::Boot { reachable } => {
            let saved = read_local(cx, &keys::AREGOLAND_START_SCREEN);
            let mapped = saved.as_deref().map(current_name).map(str::to_string);
            if let Some(m) = mapped.as_deref().filter(|m| !m.is_empty()) {
                if Some(m) != saved.as_deref() {
                    let _ = write_local(cx, &keys::AREGOLAND_START_SCREEN, m);
                }
            }
            // 1057d: a stored start screen must not lead past the age level
            // (an account that set „Entdecken" and was lowered later, or a
            // value from another device): then the app starts on the start
            // page — without a message, as everywhere with FSK. 2942j: the same
            // gate as every other way onto a tile — FSK, the guardian's world
            // lever and the hidden house tile.
            match mapped.filter(|m| !m.is_empty()) {
                Some(m) if reachable.iter().any(|r| *r == m) && CHOICES.contains(&m.as_str()) => json!({ "screen": m, "chosen": true }),
                _ => json!({ "screen": "dashboard", "chosen": false }),
            }
        }
        StartAction::Save { screen } => json!(write_local(cx, &keys::AREGOLAND_START_SCREEN, &screen)),
    }
}
