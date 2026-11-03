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
    /// 658b: Handy-Modell (Hersteller + Modell), vom Kotlin-Plugin gefüllt. None
    /// auf Desktop/älterem Plugin ohne das Feld (serde default) — rein technisch,
    /// für die Diagnose bei gerätespezifischen Fehlern.
    #[serde(default)]
    pub device_model: Option<String>,
    pub fcm_available: bool,
    pub hardware_keystore: bool,
    /// 2952mm/3653d: this install's Keystore holds one world's keys only (the
    /// test app is an install of its own) — set by the plugin's `shell_info`
    /// command, not by Kotlin.
    #[serde(default)]
    pub keystore_world_scoped: bool,
    pub root_detected: bool,
    pub cert_pinning: bool,
    pub play_integrity_available: bool,
}

/// Ergebnis von `generate_hardware_key` (Aufgabe 497o). Gegenstück zur TS-
/// `NativeHardwareKeyResult` in src/app/lib/native/bridge.ts. Vom Kotlin-Plugin
/// gefüllt (AndroidKeyStore, ECDSA P-256), auf Desktop nie erzeugt.
///
/// `public_key_jwk` bleibt ein roher JSON-Wert ({ kty,crv,x,y }) — das Frontend
/// reicht ihn unverändert an die Aregoland-ID-Ableitung weiter. `attestation_chain`
/// ist die VOLLE X.509-Kette (Leaf → … → Google-Root), jedes Zertifikat als
/// base64url-DER — der Server prüft sie gegen den Google-Root (589e). Fehlt (None),
/// wenn der Hersteller keine Attestation-Chain liefert.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareKeyResult {
    pub public_key_jwk: serde_json::Value,
    pub attestation_chain: Option<Vec<String>>,
    pub security_level: String,
    /// Generated with `setUnlockedDeviceRequired(true)` (Android 9+). `None` when
    /// the Kotlin side predates the field — the frontend then claims nothing.
    #[serde(default)]
    pub unlocked_device_required: Option<bool>,
}

/// 597j: answer of `set_autofill_items` — `error` is empty when the copy lies,
/// `autofill_no_screen_lock` when the phone has no secure screen lock.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutofillStoreResult {
    pub stored: bool,
    #[serde(default)]
    pub error: String,
}

/// 597j: what the vault's settings card asks the phone (`autofill_status`).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutofillStatus {
    pub supported: bool,
    pub enabled: bool,
    pub screen_lock: bool,
    pub stored: bool,
}

/// 597cw: the passkeys Android's passkey provider made while the app was closed
/// (`take_new_passkeys`), a JSON list as `PasskeyVault.takeNew` writes it.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NewPasskeys {
    #[serde(default)]
    pub items_json: String,
}

/// 2949be: one blob of `mirror_seal` / `mirror_open`, standard Base64.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorBlob {
    pub data_b64: String,
}

/// Ergebnis von `sign_with_hardware_key` (Aufgabe 497o): raw IEEE-P1363-Signatur
/// (64 B r||s) als Standard-Base64 — drop-in zum bestehenden Software-Pfad.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignatureResult {
    pub signature_base64: String,
}

/// 650a: Anruf-Bereitschaft der Plattform-Berechtigungen (Gegenstück zur
/// TS-`CallReadiness` in src/app/lib/native/bridge.ts). `full_screen_intent`:
/// darf der Anruf-Full-Screen über dem Sperrbildschirm feuern (Android-14-
/// Sonderberechtigung). `post_notifications`: sind Benachrichtigungen überhaupt
/// erlaubt (Android 13+). Nur auf Mobil erzeugt; Desktop-Stub liefert beide true.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallReadiness {
    pub full_screen_intent: bool,
    pub post_notifications: bool,
}

/// Antwort von `battery_unrestricted` (956). `unrestricted: true` heißt: Der
/// Nutzer hat die App vom Akku-Sparen ausgenommen — Android legt sie dann
/// seltener und weniger hart schlafen, wartende Nachrichten gehen also eher
/// raus. Desktop-Stub liefert true (dort gibt es kein Akku-Sparen).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryState {
    pub unrestricted: bool,
}

/// Antwort von `set_reminders` (Aufgabe 907). `local: true` heißt: Die Hülle
/// stellt aus dem gespiegelten Plan ihre EIGENEN Wecker — die Erinnerung kommt
/// ohne Netz und ohne Server. Nur dann darf das Frontend die Zeitpunkt-Liste
/// beim Server fallen lassen. Der Desktop-Stub liefert `false` (dort weckt noch
/// nichts vom Betriebssystem), eine ältere Android-Hülle antwortet ohne das
/// Feld — beides bedeutet: Server-Weg beibehalten.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetRemindersResult {
    #[serde(default)]
    pub local: bool,
}

/// Boolean-Ergebnis von `has_hardware_key`/`delete_hardware_key`. Das native
/// Mobil-Plugin kann nur ein Objekt auflösen (kein nackter bool), darum gewrappt.
/// Nur auf Mobil konstruiert (mobile.rs) — auf Desktop liefern die Stubs direkt
/// Ok(false), darum dort dead_code erlaubt.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoolResult {
    pub value: bool,
}

/// 4317: a plain text answer of the mobile plugin, wrapped for the same reason
/// as [`BoolResult`] (`media_access_mode`). Built on mobile only.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StringResult {
    pub value: String,
}

/// 3547: Antwort von `notification_permission_state` — `granted`, `default`
/// (noch nie gefragt) oder `denied` (abgelehnt bzw. in den Handy-Einstellungen aus).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotifPermissionState {
    pub state: String,
}

/// Ergebnis von `get_fcm_token` (Aufgabe 497p). Das native Mobil-Plugin kann nur
/// ein Objekt auflösen (kein nackter String), darum gewrappt; der Rust-Command
/// reicht nur das `token`-Feld als String ans Frontend weiter. Nur auf Mobil
/// konstruiert (mobile.rs) — auf Desktop liefert der Stub direkt Ok("").
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FcmTokenResult {
    pub token: String,
}

/// Result of `get_push_wake_key` (3407), wrapped for the same reason as
/// [`FcmTokenResult`]. Built on mobile only.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushWakeKeyResult {
    pub key: String,
}

/// Ergebnis von `read_media_item_bytes` (Foto-Sicherung, Aufgabe 497ap): die
/// Roh-Bytes der MediaStore-Aufnahme als Standard-Base64. Kann mehrere MB groß
/// sein — der GOTCHA-Grund, warum dieser Befehl async ist (Tauri-IPC). Nur auf
/// Mobil konstruiert (mobile.rs); auf Desktop liefert der Stub einen Fehler.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaBytesResult {
    pub base64: String,
}

/// Ergebnis von `read_media_item_range` (2916c): ein Ausschnitt als Base64 und
/// die Gesamtgröße der Aufnahme. Nur auf Mobil konstruiert.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaRangeResult {
    pub base64: String,
    pub size: u64,
}

/// Ergebnis von `get_location` (Deckblatt 1185, Support #108): ein UNGEFÄHRER
/// Standort aus Androids LocationManager. Bewusst nur ungefähr — Wetter und
/// Tagebuch brauchen die Stadt, nicht den Hauseingang (R6).
///
/// Die Koordinaten reichen wir unverändert an die WebView durch und sonst an
/// niemanden: sie gehen nie an unseren Server und stehen in keinem Log (S2/R7).
/// Nur auf Mobil konstruiert (mobile.rs); auf Desktop liefert der Stub einen
/// Fehler, dort holt der Browser-Weg den Standort selbst.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationFix {
    pub latitude: f64,
    pub longitude: f64,
    /// Genauigkeitsradius in Metern, falls das Gerät ihn mitliefert.
    #[serde(default)]
    pub accuracy_meters: Option<f64>,
    /// Alter des Fixes in Millisekunden (0 = frisch gemessen).
    #[serde(default)]
    pub age_ms: i64,
}

/// Answer of `reverse_geocode` (3526): the town of a coordinate from the
/// phone's own lookup; `None` when nothing was found.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceName {
    #[serde(default)]
    pub name: Option<String>,
}

// ── 4239: folder sync (Android, FolderHands.kt) ──────────────────────────────
//
// The answers the page reads are the PC shell's (desktop/src-tauri/src/
// folder_sync.rs); Kotlin wraps them in one object, the commands unwrap it.

/// One file below a picked folder: relative path (`/`), bytes, mtime in ms.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderFile {
    pub path: String,
    pub size: u64,
    pub mtime: u64,
}

/// A folder the picker gave: its root (the tree's URI) and its own name.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderPicked {
    pub root: String,
    pub name: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FolderRootsResult {
    #[serde(default)]
    pub roots: Vec<String>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FolderPickResult {
    /// Missing = the picker was cancelled.
    #[serde(default)]
    pub picked: Option<FolderPicked>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FolderListResult {
    #[serde(default)]
    pub files: Vec<FolderFile>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FolderTextResult {
    #[serde(default)]
    pub value: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FolderSpaceResult {
    /// Missing = not measured.
    #[serde(default)]
    pub value: Option<u64>,
}
