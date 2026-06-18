use serde::{Deserialize, Serialize};

/// Steckbrief der nativen Hülle — Gegenstück zur TS-`ShellInfo` in
/// src/app/lib/native/bridge.ts. Auf Android vom Kotlin-Plugin gefüllt, auf
/// Desktop nie erzeugt (Stub liefert None).
///
/// `rename_all = "camelCase"`: Kotlin resolved camelCase-Keys (applicationId,
/// versionCode …) und das Frontend erwartet sie ebenso camelCase.
///
/// versionCode ist NUMERISCH (i64) — version-sync.ts vergleicht ihn gegen den
/// Server-Wert `nativeLatest`; ein String würde dort falsch verglichen.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    pub platform: String,
    pub application_id: String,
    pub version_name: String,
    pub version_code: i64,
    pub fcm_available: bool,
    pub hardware_keystore: bool,
    pub root_detected: bool,
    pub cert_pinning: bool,
    pub play_integrity_available: bool,
}
