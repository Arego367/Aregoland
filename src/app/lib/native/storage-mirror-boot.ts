/**
 * Boot-Rückholung des localStorage aus dem nativen Spiegel (Speicher-Umbau).
 *
 * Läuft als ALLERERSTES beim App-Start (src/main.tsx), noch BEVOR der eigentliche
 * App-Code lädt — denn der liest localStorage schon beim Modul-Import, und
 * App.tsx erzeugt ohne `aregoland_identity` still ein NEUES Konto. Wäre die
 * Rückholung später dran, wäre der alte Stand in dem Moment schon überbaut.
 *
 * Ablauf: Nur in der Tauri-Hülle, und nur wenn `aregoland_identity` im
 * localStorage FEHLT (leer/geräumt). Dann alle Spiegel-Dateien (`kv/…`, Datei-
 * name = base64url des Schlüssels) über die app_storage-Commands lesen und —
 * NUR wenn der Spiegel eine Identität enthält und ALLE Dateien lesbar waren —
 * komplett in den localStorage zurückspielen (ganz oder gar nicht; ein halber
 * Stand wäre schlimmer als ein leerer). Ein bewusst geleertes Konto holt nichts
 * zurück: wipeLocalAccount() räumt den Spiegel VOR dem Reload (storage-mirror.ts).
 *
 * Scheitert die Rückholung mit Fehler, wird `window.__aregolandRestoreFailed`
 * gesetzt — der Spiegel (storage-mirror.ts) pausiert dann sein Voll-Abgleichen
 * für diese Sitzung, damit die frisch erzeugte Ersatz-Identität den alten
 * Spiegel-Stand nicht überschreibt; der nächste Start versucht es erneut.
 *
 * Bewusst abhängigkeits-arm (kein i18n, keine Bridge-Module): alles, was hier
 * importiert würde, liefe VOR der Rückholung und läse den leeren Speicher.
 */

const IDENTITY_KEY = "aregoland_identity";
const MIRROR_PREFIX = "kv";
/** Lese-Stück — muss ≤ APP_STORE_MAX_READ der Rust-Seite bleiben. */
const CHUNK_BYTES = 256 * 1024;

declare global {
  interface Window {
    __aregolandRestoreFailed?: boolean;
  }
}

function base64UrlToKey(file: string): string | null {
  try {
    const b64 = file.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null; // fremde/kaputte Datei — überspringen
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function restoreLocalStorageIfWiped(): Promise<void> {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  if (!(w.__TAURI_INTERNALS__ ?? w.__TAURI__)) return; // Browser/PWA: nichts zu tun
  try {
    if (localStorage.getItem(IDENTITY_KEY) !== null) return; // Bestand da → normaler Boot
  } catch {
    return; // localStorage gesperrt — hier ist nichts zu retten
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const files = await invoke<string[]>("app_storage_list", { prefix: MIRROR_PREFIX });
    const real = files.filter((f) => !f.endsWith(".part"));
    if (real.length === 0) return; // kein Spiegel (Erstinstallation oder bewusst geräumt)

    // Erst ALLES lesen und entschlüsseln der Namen — geschrieben wird unten in
    // einem Rutsch, und nur wenn die Identität dabei ist.
    const entries: Array<[string, string]> = [];
    let hasIdentity = false;
    const decoder = new TextDecoder();
    for (const file of real) {
      const name = file.startsWith(`${MIRROR_PREFIX}/`) ? file.slice(MIRROR_PREFIX.length + 1) : null;
      const key = name ? base64UrlToKey(name) : null;
      if (!key) continue; // kein Spiegel-Eintrag (unbekannte Datei) — ignorieren
      const size = await invoke<number | null>("app_storage_stat", { storageKey: file });
      if (size === null || size === undefined) continue; // zwischendurch weg
      const buf = new Uint8Array(size);
      let off = 0;
      while (off < size) {
        const b64 = await invoke<string | null>("app_storage_read", {
          storageKey: file,
          offset: off,
          maxLen: Math.min(CHUNK_BYTES, size - off),
        });
        if (b64 === null || b64 === undefined) break;
        const chunk = base64ToBytes(b64);
        if (chunk.length === 0) break;
        buf.set(chunk, off);
        off += chunk.length;
      }
      if (off !== size) throw new Error(`mirror_read_short: ${file}`);
      entries.push([key, decoder.decode(buf)]);
      if (key === IDENTITY_KEY) hasIdentity = true;
    }

    // Ohne Identität im Spiegel gibt es kein Konto zurückzuholen — dann lieber
    // gar nichts anfassen (könnte ein angebrochener Erst-Spiegel sein).
    if (!hasIdentity) return;

    // Identität zuerst schreiben — sollte mitten im Zurückspielen doch etwas
    // schiefgehen, ist der Konto-Anker schon da (alles andere heilt der Sync).
    entries.sort(([a], [b]) => (a === IDENTITY_KEY ? -1 : b === IDENTITY_KEY ? 1 : 0));
    for (const [key, value] of entries) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Quota beim Zurückspielen — Identität zuerst wäre schöner, aber der
        // Spiegel ist ≤ dem, was vorher im selben Topf lag; praktisch kein Fall.
      }
    }
  } catch {
    // Rückholung gescheitert (IPC/Lese-Fehler): Spiegel diese Sitzung nicht
    // anfassen, damit der alte Stand für den nächsten Versuch erhalten bleibt.
    window.__aregolandRestoreFailed = true;
  }
}
