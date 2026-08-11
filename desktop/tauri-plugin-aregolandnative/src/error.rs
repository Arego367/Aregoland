// Fehler-Typ des Plugins — von Hand geschrieben (Aufgabe 991d).
//
// Früher erzeugte das `thiserror`-Ableitungsmakro `Display`, `std::error::Error`
// und die `From`-Umwandlung. Das sind in Rust drei kurze Blöcke, die man auch
// direkt schreibt; das Makro spart nichts, was den Fremd-Baustein rechtfertigt
// (P2 — Eigenbau ist der Standard).
//
// Verhalten ist wortgleich zum vorherigen Ableitungsmakro:
//   Other(msg)        entsprach `#[error("{0}")]`      -> gibt die Meldung aus
//   PluginInvoke(err) entsprach `#[error(transparent)]` -> gibt die innere
//                     Meldung aus und reicht deren Ursache durch
//   PluginInvoke      entsprach `#[from]`               -> `?` wandelt selbst um

use serde::{Serialize, Serializer};
use std::fmt;

#[derive(Debug)]
pub enum Error {
    /// Allgemeiner Fehler (hält das Enum auf allen Plattformen bewohnt — auf
    /// Desktop gibt es die mobile-only PluginInvoke-Variante nicht).
    #[allow(dead_code)]
    Other(String),
    /// Fehler aus dem Aufruf des nativen Mobil-Plugins (Android/iOS).
    #[cfg(mobile)]
    PluginInvoke(tauri::plugin::mobile::PluginInvokeError),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Other(msg) => f.write_str(msg),
            #[cfg(mobile)]
            Error::PluginInvoke(err) => fmt::Display::fmt(err, f),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Error::Other(_) => None,
            // Wie `#[error(transparent)]`: die Variante ist nur ein Durchreicher,
            // die Ursache ist darum die Ursache des inneren Fehlers.
            #[cfg(mobile)]
            Error::PluginInvoke(err) => std::error::Error::source(err),
        }
    }
}

#[cfg(mobile)]
impl From<tauri::plugin::mobile::PluginInvokeError> for Error {
    fn from(err: tauri::plugin::mobile::PluginInvokeError) -> Self {
        Error::PluginInvoke(err)
    }
}

impl Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.to_string().as_ref())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
