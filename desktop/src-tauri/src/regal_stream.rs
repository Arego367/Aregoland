// Regal-Strom in der Hülle — Bereichs-Server ohne Service Worker (Aufgabe 1215p).
//
// WARUM ES DAS GIBT: Ein gebundener Regal-Inhalt liegt in Stücken (Card
// 6.94/6.95). Im Web beantwortet unser Service Worker die Bereichs-Anfragen
// eines Abspielers, und der Klartext läuft im Fluss durch — nie liegt mehr als
// eine Handvoll Stücke im Speicher. In der eingebetteten Hülle gibt es keinen
// Service Worker (`main-app.tsx`, Weg A): dort blieb nur der Weg über EINEN
// fertigen Blob. Gemessen (Gegenprobe 1215d) stirbt die Anzeige-Einheit auf
// diesem Weg zwischen rund 1,7 GB und 2 GiB weiterhin STILL, und der Browser
// lagert einen großen Klartext-Blob von sich aus in Dateien aus — genau das,
// was **S16** nicht will. Beides fällt weg, sobald es keinen Blob mehr gibt.
//
// WIE: Die Hülle meldet ein eigenes Protokoll an (`regal:`). Fragt der
// Abspieler `regal://localhost/<Kennung>` mit einem `Range`-Kopf, kommt die
// Anfrage hier an — und wird NICHT hier beantwortet, sondern an die Seite
// weitergereicht (Ereignis `regal-ask`). Die Seite hält den Eintrags-Schlüssel,
// macht die zwei Stücke auf, in denen die gefragten Bytes liegen, und schickt
// sie zurück (`regal_answer`). Erst dann geht die Antwort an den Abspieler.
//
// DIESE DATEI WEISS ALSO NICHTS: kein Schlüssel, kein Stück, kein Eintrag. Sie
// ist eine Leitung — dieselbe Aufteilung wie beim Service Worker, nur nativ.
// Der Klartext entsteht in der Seite und endet dort (**S16**); ist die Seite zu
// oder die Kennung zurückgenommen, gibt es nichts.
//
// EHRLICHE GRENZE: Eine Antwort geht als GANZES heraus (der Responder von Tauri
// kann keinen Strom). Darum wird jede Antwort begrenzt — der Kopf nennt die
// volle Spanne, geliefert wird ein Häppchen, und der Abspieler fragt das nächste
// nach. Genau so macht es der Service Worker auch.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Emitter, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::b64;

/// Name des eigenen Protokolls. Die Seite baut daraus die Adresse
/// (`convertFileSrc(<Kennung>, 'regal')`), damit Windows/Android
/// (`http://regal.localhost/…`) und Linux/macOS (`regal://localhost/…`)
/// dieselbe Verabredung haben.
pub const SCHEME: &str = "regal";

/// So lange wartet die Hülle auf die Antwort der Seite. Danach ist die Seite
/// offenbar zu oder beschäftigt — dann eine ehrliche Fehlantwort statt einer
/// Anfrage, die für immer offen steht.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(20);

struct Pending {
    responder: UriSchemeResponder,
    since: Instant,
}

fn pending() -> &'static Mutex<HashMap<u64, Pending>> {
    static PENDING: OnceLock<Mutex<HashMap<u64, Pending>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_id() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

/// Was die Seite gefragt wird. `range` ist der rohe `Range`-Kopf (oder nichts) —
/// gelesen und begrenzt wird er in der Seite, dort liegt die ganze Rechnung.
#[derive(Clone, Serialize)]
struct RegalAsk {
    id: u64,
    token: String,
    range: Option<String>,
}

fn plain_response(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(Vec::new())
        .expect("statische Antwort ist immer baubar")
}

/// Räumt Anfragen weg, auf die niemand geantwortet hat. Einmal je Sekunde; die
/// Karte ist im Normalfall leer oder hat einen Eintrag.
fn start_sweeper() {
    static STARTED: OnceLock<()> = OnceLock::new();
    STARTED.get_or_init(|| {
        std::thread::spawn(|| loop {
            std::thread::sleep(Duration::from_secs(1));
            let expired: Vec<u64> = {
                let map = match pending().lock() {
                    Ok(map) => map,
                    Err(_) => continue,
                };
                map.iter()
                    .filter(|(_, p)| p.since.elapsed() > ANSWER_TIMEOUT)
                    .map(|(id, _)| *id)
                    .collect()
            };
            for id in expired {
                if let Some(p) = take_pending(id) {
                    p.responder
                        .respond(plain_response(StatusCode::SERVICE_UNAVAILABLE));
                }
            }
        });
    });
}

fn take_pending(id: u64) -> Option<Pending> {
    pending().lock().ok()?.remove(&id)
}

/// Der Protokoll-Weg. Läuft im Hülle-Prozess, sobald die Seite eine
/// `regal:`-Adresse lädt.
pub fn handle<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    start_sweeper();

    // Vorab-Frage des Browsers (CORS) — die Seite holt den Text über `fetch`
    // mit `Range`, und dafür fragt der Browser vorher nach.
    if request.method() == tauri::http::Method::OPTIONS {
        let resp = Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "range")
            .header(header::CACHE_CONTROL, "no-store")
            .body(Vec::new())
            .expect("statische Antwort ist immer baubar");
        responder.respond(resp);
        return;
    }

    // Die Kennung steht im Pfad: `/<Kennung>`. Nichts sonst — der Pfad trägt
    // weder Haus noch Eintrag noch Datei-Namen.
    let token = request
        .uri()
        .path()
        .trim_start_matches('/')
        .trim_end_matches('/')
        .to_string();
    if token.is_empty() || !token.chars().all(|c| c.is_ascii_alphanumeric()) {
        responder.respond(plain_response(StatusCode::NOT_FOUND));
        return;
    }

    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let id = next_id();
    {
        let mut map = match pending().lock() {
            Ok(map) => map,
            Err(_) => {
                responder.respond(plain_response(StatusCode::SERVICE_UNAVAILABLE));
                return;
            }
        };
        map.insert(
            id,
            Pending {
                responder,
                since: Instant::now(),
            },
        );
    }

    let ask = RegalAsk { id, token, range };
    if ctx.app_handle().emit("regal-ask", ask).is_err() {
        if let Some(p) = take_pending(id) {
            p.responder
                .respond(plain_response(StatusCode::SERVICE_UNAVAILABLE));
        }
    }
}

/// Die Antwort der Seite. `data_b64` sind die Bytes DIESER Spanne — bei
/// `status: 206` sagt der Kopf zusätzlich, welcher Ausschnitt aus welcher
/// Gesamtgröße das ist, damit der Abspieler springen und der Balken stimmen kann.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn regal_answer(
    id: u64,
    ok: bool,
    status: u16,
    mime_type: String,
    range_start: u64,
    range_end: u64,
    size_bytes: u64,
    data_b64: String,
) -> Result<(), String> {
    let pending = match take_pending(id) {
        Some(p) => p,
        // Schon abgelaufen oder doppelt beantwortet — nichts zu tun.
        None => return Ok(()),
    };

    if !ok {
        let code = StatusCode::from_u16(status).unwrap_or(StatusCode::NOT_FOUND);
        pending.responder.respond(plain_response(code));
        return Ok(());
    }

    let bytes = match b64::decode(&data_b64) {
        Ok(bytes) => bytes,
        Err(err) => {
            pending
                .responder
                .respond(plain_response(StatusCode::INTERNAL_SERVER_ERROR));
            return Err(format!("bad_base64: {err}"));
        }
    };

    let code = StatusCode::from_u16(status).unwrap_or(StatusCode::OK);
    let mut builder = Response::builder()
        .status(code)
        .header(
            header::CONTENT_TYPE,
            if mime_type.is_empty() {
                "application/octet-stream".to_string()
            } else {
                mime_type
            },
        )
        .header(header::ACCEPT_RANGES, "bytes")
        // Der Inhalt gehört zum Konto und lebt nur, solange die Seite offen ist
        // — er hat in keinem Zwischenspeicher etwas verloren (**S16**).
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "content-range, content-length");
    if code == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(
            header::CONTENT_RANGE,
            format!("bytes {range_start}-{range_end}/{size_bytes}"),
        );
    }
    match builder.body(bytes) {
        Ok(resp) => {
            pending.responder.respond(resp);
            Ok(())
        }
        Err(err) => {
            Err(format!("response_build: {err}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_unique() {
        let a = next_id();
        let b = next_id();
        assert_ne!(a, b);
    }

    #[test]
    fn answer_without_pending_is_harmless() {
        // Eine Antwort auf eine längst abgelaufene Anfrage darf nicht stören.
        assert!(regal_answer(u64::MAX, true, 206, "video/mp4".into(), 0, 1, 2, String::new()).is_ok());
    }
}
