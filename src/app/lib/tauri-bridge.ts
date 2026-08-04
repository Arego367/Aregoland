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

/** Rohe Bytes in den lokalen Ordner schreiben (storage_key wird relativ zur
 *  Wurzel aufgelöst; Rust-Seite blockt Path-Traversal). */
export async function writeBytes(storageKey: string, bytes: Uint8Array): Promise<void> {
  if (!isTauri()) throw new Error('tauri_only');
  const core = await getCore();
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

// ── Aufgabe 1227c: Cross-Device-Relay (Tauri-Seite) ────────────────────────────
//
// Wenn die Tauri-App online ist, hängt sie eine WebSocket-Verbindung zum
// Aregoland-Signaling-Server (mit `client_type: 'aregoland-desktop'` im
// Auth-Handshake — siehe `App.tsx`). Der Server findet diese WS bei
// Bridge-Anfragen anderer Geräte und schickt `desktop_relay_*`-Nachrichten
// durch:
//
//   desktop_relay_upload_open   → wir antworten mit `desktop_relay_ack`,
//                                 sammeln dann eingehende `_chunk`-Frames
//                                 (base64) im Webview-RAM. Beim `last:true`
//                                 schreiben wir das gesammelte Blob lokal.
//   desktop_relay_upload_chunk  → an offene Upload-Anfrage anhängen.
//   desktop_relay_download_open → Datei lokal lesen, in `DESKTOP_CHUNK_SIZE`
//                                 großen base64-Frames zurück. Letzter Frame
//                                 trägt `last: true`.
//   desktop_relay_delete        → lokal löschen, `desktop_relay_done` zurück.
//
// Bewusst webview-side (nicht Rust-Seite): die Web-App hat ohnehin den WS
// offen, alle Crypto-Schichten lebten schon hier, und es gibt nichts auf
// Rust-Seite, was Bytes prozessieren müsste — `desktop_write_file` reicht.
// Größere Dateien (>250 MB) brauchen eine Streaming-Variante; vermerkt für
// 1227d.

const DESKTOP_RELAY_CHUNK_SIZE = 64 * 1024; // muss zum Server-Chunk passen

type RelayUploadState = { chunks: Uint8Array[]; storageKey: string; mimeType: string };
const pendingUploads = new Map<string, RelayUploadState>();

function sendOnWs(ws: WebSocket, payload: unknown): boolean {
  if (ws.readyState !== ws.OPEN) return false;
  try { ws.send(JSON.stringify(payload)); return true; } catch { return false; }
}

function decodeBase64Chunk(data: string): Uint8Array {
  const bin = atob(data);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

function encodeBase64Chunk(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function concatUint8(parts: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) { out.set(part, pos); pos += part.length; }
  return out;
}

async function handleUploadOpen(ws: WebSocket, msg: { request_id: string; storage_key: string; mime_type: string }) {
  pendingUploads.set(msg.request_id, {
    chunks: [], storageKey: msg.storage_key, mimeType: msg.mime_type,
  });
  sendOnWs(ws, { type: 'desktop_relay_ack', request_id: msg.request_id, ok: true });
}

async function handleUploadChunk(ws: WebSocket, msg: { request_id: string; data?: string; last?: boolean }) {
  const state = pendingUploads.get(msg.request_id);
  if (!state) {
    sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: false, error: 'no_open_upload' });
    return;
  }
  if (msg.data) {
    try { state.chunks.push(decodeBase64Chunk(msg.data)); }
    catch (err) {
      pendingUploads.delete(msg.request_id);
      sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: false, error: 'base64_decode' });
      console.error('[Tauri-Relay-1227c] base64 decode:', err);
      return;
    }
  }
  if (msg.last) {
    const total = state.chunks.reduce((acc, c) => acc + c.length, 0);
    const merged = concatUint8(state.chunks, total);
    pendingUploads.delete(msg.request_id);
    try {
      const blob = new Blob([merged as BlobPart], { type: state.mimeType });
      await writeBlob(state.storageKey, blob);
      sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: true, bytes_written: total });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: false, error: message });
    }
  }
}

async function handleDownloadOpen(ws: WebSocket, msg: { request_id: string; storage_key: string }) {
  try {
    const blob = await readBlob(msg.storage_key, 'application/octet-stream');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    sendOnWs(ws, { type: 'desktop_relay_ack', request_id: msg.request_id, ok: true, total_bytes: bytes.length });
    let seq = 0;
    if (bytes.length === 0) {
      sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: true, bytes_read: 0 });
      return;
    }
    for (let offset = 0; offset < bytes.length; offset += DESKTOP_RELAY_CHUNK_SIZE) {
      const end = Math.min(offset + DESKTOP_RELAY_CHUNK_SIZE, bytes.length);
      const slice = bytes.subarray(offset, end);
      const last = end >= bytes.length;
      sendOnWs(ws, {
        type: 'desktop_relay_chunk',
        request_id: msg.request_id,
        seq: seq++,
        data: encodeBase64Chunk(slice),
        ...(last ? { last: true } : {}),
      });
    }
    sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: true, bytes_read: bytes.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendOnWs(ws, { type: 'desktop_relay_ack', request_id: msg.request_id, ok: false, error: message });
  }
}

async function handleDelete(ws: WebSocket, msg: { request_id: string; storage_key: string }) {
  try {
    await deleteBlob(msg.storage_key);
    sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendOnWs(ws, { type: 'desktop_relay_done', request_id: msg.request_id, ok: false, error: message });
  }
}

/**
 * Im Tauri-Webview an die WS-Verbindung anhängen. Verarbeitet eingehende
 * `desktop_relay_*`-Nachrichten und antwortet mit `_ack` / `_chunk` / `_done`.
 * Außerhalb von Tauri ist es ein No-Op (das Browser-Gerät empfängt diese
 * Nachrichten ohnehin nicht — Server routet nur an WS-Sessions mit
 * `client_type: 'aregoland-desktop'`).
 */
export function installDesktopRelayHandler(ws: WebSocket): void {
  if (!isTauri()) return;
  ws.addEventListener('message', (ev) => {
    let msg: { type?: string; request_id?: string; storage_key?: string; mime_type?: string; data?: string; last?: boolean };
    try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
    if (!msg?.type) return;
    if (msg.type === 'desktop_relay_upload_open') {
      void handleUploadOpen(ws, { request_id: String(msg.request_id), storage_key: String(msg.storage_key), mime_type: String(msg.mime_type || 'application/octet-stream') });
    } else if (msg.type === 'desktop_relay_upload_chunk') {
      void handleUploadChunk(ws, { request_id: String(msg.request_id), data: msg.data, last: !!msg.last });
    } else if (msg.type === 'desktop_relay_download_open') {
      void handleDownloadOpen(ws, { request_id: String(msg.request_id), storage_key: String(msg.storage_key) });
    } else if (msg.type === 'desktop_relay_delete') {
      void handleDelete(ws, { request_id: String(msg.request_id), storage_key: String(msg.storage_key) });
    }
  });
}
