/**
 * Aregoland — Tauri-Bridge (Aufgabe 1227a, Card 10.4 PC-Wolke).
 *
 * Schmale Brücke zwischen der Web-App und dem Tauri-Wrapper. Erkennt zur
 * Laufzeit, ob die App in Aregoland-Desktop läuft (Tauri 2 setzt
 * `window.__TAURI_INTERNALS__`), und stellt einen Storage-Adapter für den
 * `aregoland-desktop`-Cloud-Provider bereit: er schreibt und liest verschlüsselte
 * Wolke-Bytes direkt im lokalen Ordner, den der Nutzer beim Tauri-Erststart
 * gewählt hat.
 *
 * Im normalen Web-Browser ist `isTauri()` falsch und alle Operationen werfen
 * `tauri_only` — die übergeordnete Logik in `cloud-api.ts` springt dann zum
 * nächsten Chain-Kandidaten bzw. zeigt eine ehrliche „liegt auf deinem PC,
 * öffne Aregoland-Desktop"-Meldung.
 *
 * URL-Konvention: Der Server liefert `tauri-bridge:<storage_key>` als
 * `upload_url`/`download_url` für `aregoland-desktop`-Provider-Einträge. Hier
 * wird der Storage-Key wieder herausgepuhlt und auf den lokalen Pfad
 * `<root>/<storage_key>` gemappt (Rust-Seite saniert Slashes und blockt
 * Path-Traversal).
 *
 * Cross-Device (anderes Aregoland-Gerät → Tauri-PC) lebt in Aufgabe 1227c.
 * In 1227a deckt der Adapter nur den Single-Device-Pfad „mein PC ist meine
 * Wolke" ab — der Tauri-Wrapper selbst greift auf seine eigenen Dateien zu.
 */

export const TAURI_BRIDGE_URL_PREFIX = 'tauri-bridge:';

interface TauriCoreModule {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface TauriDialogModule {
  open: (opts: { directory?: boolean; multiple?: boolean; title?: string }) => Promise<string | string[] | null>;
}

let cachedCore: TauriCoreModule | null = null;
let cachedDialog: TauriDialogModule | null = null;

function tauriGlobal(): unknown {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  return w.__TAURI_INTERNALS__ ?? w.__TAURI__ ?? null;
}

/** True genau dann, wenn die Web-App in einem Tauri-Webview läuft. */
export function isTauri(): boolean {
  return tauriGlobal() !== null;
}

async function getCore(): Promise<TauriCoreModule> {
  if (cachedCore) return cachedCore;
  if (!isTauri()) throw new Error('tauri_only');
  // Dynamic import — Vite bündelt das Modul in einen separaten Chunk. Im
  // Browser-Kontext wird der Chunk nie geladen, weil die isTauri()-Schranke
  // den Pfad blockt; im Tauri-Webview wird er beim ersten Aufruf nachgeladen.
  const mod = await import('@tauri-apps/api/core');
  cachedCore = { invoke: mod.invoke as TauriCoreModule['invoke'] };
  return cachedCore;
}

async function getDialog(): Promise<TauriDialogModule> {
  if (cachedDialog) return cachedDialog;
  if (!isTauri()) throw new Error('tauri_only');
  const mod = await import('@tauri-apps/plugin-dialog');
  cachedDialog = { open: mod.open as TauriDialogModule['open'] };
  return cachedDialog;
}

/** Storage-Key aus einer `tauri-bridge:<key>`-URL extrahieren. */
export function parseBridgeUrl(url: string): string | null {
  if (!url.startsWith(TAURI_BRIDGE_URL_PREFIX)) return null;
  return url.slice(TAURI_BRIDGE_URL_PREFIX.length);
}

/** Wurzel-Ordner abrufen (null = noch nicht gewählt). */
export async function getRootFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  const core = await getCore();
  const path = await core.invoke<string | null>('desktop_get_root_folder');
  return path && path.length > 0 ? path : null;
}

/** Wurzel-Ordner setzen (per System-Dialog) — Rückgabe der gewählte Pfad oder null. */
export async function pickRootFolder(): Promise<string | null> {
  if (!isTauri()) throw new Error('tauri_only');
  const dialog = await getDialog();
  const result = await dialog.open({
    directory: true,
    multiple: false,
    title: 'Wolke-Ordner wählen',
  });
  const picked = Array.isArray(result) ? result[0] : result;
  if (!picked) return null;
  const core = await getCore();
  await core.invoke<void>('desktop_set_root_folder', { path: picked });
  return picked;
}

// ── Byte-Weg zur Platte (Aufgabe 958e) ───────────────────────────────────────
//
// Der ursprüngliche Weg reichte die Bytes als JSON-Zahlen-Array über die
// IPC-Grenze. Gemessen: verschlüsselte Bytes werden dabei zu 3,6× so viel Text,
// das Zwischen-Array kostet nochmal 8 Byte je Datei-Byte — und ab etwa 110 MB
// bricht `Array.from` mit „Invalid array length" hart ab. Für Fotos reichte das,
// fürs Auslagern von Videos nicht.
//
// Jetzt: base64 (1,33× statt 3,6×, ein String statt Millionen Array-Elemente —
// dasselbe Muster wie der native HTTP-Client) und Stückelung, damit nie die ganze
// Datei am Stück im Speicher liegt.
//
// RÜCKFALL: Die Web-Seite kommt per OTA früher an als ein neuer Installer. Eine
// ältere Hülle kennt die Stück-Commands nicht und antwortet mit einem Fehler —
// dann nehmen wir den alten Weg. Er trägt kleine Dateien weiterhin.

/** Roh-Größe pro IPC-Stück. Groß genug für wenige Aufrufe, klein genug, dass
 *  Stück + base64-Text zusammen im Rahmen bleiben (~11 MB Text). */
const IPC_CHUNK_BYTES = 8 * 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  // In Blöcken, damit `String.fromCharCode` nicht am Argument-Limit scheitert.
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Kennt diese Hülle die Stück-Commands (958e) noch nicht? */
function isUnknownCommand(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not (a )?(found|allowed|registered)|unknown command|command .* not found|not allowed by ACL/i.test(msg);
}

/** Rohe Bytes in den lokalen Ordner schreiben (storage_key wird relativ zur
 *  Wurzel aufgelöst; Rust-Seite blockt Path-Traversal). */
export async function writeBytes(storageKey: string, bytes: Uint8Array): Promise<void> {
  if (!isTauri()) throw new Error('tauri_only');
  const core = await getCore();
  try {
    let offset = 0;
    do {
      const slice = bytes.subarray(offset, Math.min(offset + IPC_CHUNK_BYTES, bytes.length));
      await core.invoke<void>('desktop_write_chunk', {
        storageKey,
        dataB64: bytesToBase64(slice),
        append: offset > 0,
      });
      offset += IPC_CHUNK_BYTES;
    } while (offset < bytes.length);
    return;
  } catch (err) {
    if (!isUnknownCommand(err)) throw err;
    // Ältere Hülle: alter Weg (nur für kleine Dateien tragfähig).
  }
  await core.invoke<void>('desktop_write_file', {
    storageKey,
    bytes: Array.from(bytes),
  });
}

/** Blob in den lokalen Ordner schreiben. */
export async function writeBlob(storageKey: string, blob: Blob): Promise<void> {
  await writeBytes(storageKey, new Uint8Array(await blob.arrayBuffer()));
}

/** Rohe Bytes aus dem lokalen Ordner lesen. */
export async function readBytes(storageKey: string): Promise<Uint8Array> {
  if (!isTauri()) throw new Error('tauri_only');
  const core = await getCore();
  let size: number | null | undefined;
  try {
    size = await core.invoke<number | null>('desktop_stat_file', { storageKey });
  } catch (err) {
    if (!isUnknownCommand(err)) throw err;
    size = undefined; // ältere Hülle → alter Weg unten
  }
  if (size !== undefined) {
    // Fehlende Datei sieht hier aus wie beim alten Weg — der Adapter macht daraus 404.
    if (size === null) throw new Error('read: No such file or directory (os error 2)');
    const out = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const b64 = await core.invoke<string>('desktop_read_chunk', {
        storageKey, offset, len: IPC_CHUNK_BYTES,
      });
      const part = base64ToBytes(b64);
      if (part.length === 0) break; // Datei kürzer als gemeldet — nicht endlos drehen
      out.set(part.subarray(0, Math.min(part.length, size - offset)), offset);
      offset += part.length;
    }
    return offset === size ? out : out.subarray(0, offset);
  }
  // Ältere Hülle: alter Weg (nur für kleine Dateien tragfähig).
  const bytes = await core.invoke<number[]>('desktop_read_file', { storageKey });
  return new Uint8Array(bytes);
}

/** Blob aus dem lokalen Ordner lesen. */
export async function readBlob(storageKey: string, mimeType: string): Promise<Blob> {
  const bytes = await readBytes(storageKey);
  return new Blob([bytes as BlobPart], { type: mimeType });
}

/** Datei im lokalen Ordner löschen (idempotent: 404 ist ok). */
export async function deleteBlob(storageKey: string): Promise<void> {
  if (!isTauri()) return;
  const core = await getCore();
  await core.invoke<void>('desktop_delete_file', { storageKey });
}

/**
 * Beim App-Start einmalig prüfen: läuft die App in Tauri und ist noch kein
 * Wurzel-Ordner gesetzt → den Erst-Start-Dialog öffnen. Der CloudScreen
 * konsumiert die Promise und blendet, solange sie offen ist, einen Setup-
 * Hinweis ein.
 */
export async function ensureRootFolderOnStart(): Promise<string | null> {
  if (!isTauri()) return null;
  const existing = await getRootFolder();
  if (existing) return existing;
  return await pickRootFolder();
}

// ── 1301o: Der Cross-Device-Relay auf der Tauri-Seite ist AUSGEBAUT ───────────
//
// Hier stand `installDesktopRelayHandler` — ein ZWEITER `message`-Zuhörer am
// Inbox-Socket (`ws.addEventListener`), der vier `desktop_relay_*`-Rahmen
// ausführte: Datei schreiben, Datei lesen, Datei löschen im lokalen
// Wolke-Ordner. Einziges Gate war `isTauri()`: keine Anmeldung, keine
// Signatur, kein Absender. Wer die Geräte-Kennung eines Desktop-Geräts kannte,
// schrieb und löschte damit über den offenen Relay Dateien auf einem fremden
// Rechner (Befund 1301h, Position 2).
//
// Er lief ausdrücklich AN `handleMessage` VORBEI und damit am Riegel aus 1301a
// (`inbox-sender-proof.ts`) — ein zweiter Zuhörer an derselben Leitung ist eine
// zweite Tür, und die kann der Riegel bauartbedingt nicht schließen.
//
// AUSGEBAUT STATT VERRIEGELT, weil es gar keinen Sender mehr gab (**S12**): der
// server-seitige Auslöser ist mit 958c weggefallen (`desktop_relay` kommt in
// `signaling-server/server.js` 0-mal vor), und im ganzen `src/` gab es keinen
// einzigen Absender dieser vier Rahmen. Ein ausgebauter Zweig braucht keinen
// Riegel.
//
// ACHTUNG BEIM NACHMESSEN, sonst hält man den toten Weg für lebendig: in
// `desktop-cloud-relay.ts` stehen `desktop_relay_upload_failed` und
// Geschwister — das sind FEHLERTEXTE (`new Error(...)`), keine Rahmen-Typen.
// Eine Suche nach `desktop_relay` trifft sie als Präfix und sieht wie ein
// Sender aus. Der LEBENDE Weg heißt `desktop_cloud_relay` (`op: upload /
// download / delete`, `desktop-cloud-relay.ts`) und läuft über den
// Geräte-Kanal, der seinen Absender als `fromDeviceId` kennt.
//
// Was BLEIBT: `writeBlob`, `readBytes`, `readBlob`, `deleteBlob` oben — der
// lebende Weg benutzt sie. Weg sind nur die Rahmen-Verarbeitung und ihre
// Helfer (`sendOnWs`, die base64-Stücke, `pendingUploads`).
