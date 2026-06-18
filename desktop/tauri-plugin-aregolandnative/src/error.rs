use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// Allgemeiner Fehler (hält das Enum auf allen Plattformen bewohnt — auf
    /// Desktop gibt es die mobile-only PluginInvoke-Variante nicht).
    #[error("{0}")]
    #[allow(dead_code)]
    Other(String),
    /// Fehler aus dem Aufruf des nativen Mobil-Plugins (Android/iOS).
    #[cfg(mobile)]
    #[error(transparent)]
    PluginInvoke(#[from] tauri::plugin::mobile::PluginInvokeError),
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
