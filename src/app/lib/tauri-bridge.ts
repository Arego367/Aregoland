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

/** Wahr genau dann, wenn ein Wurzel-Ordner gesetzt ist. */
export async function hasRootFolder(): Promise<boolean> {
  if (!isTauri()) return false;
  const path = await getRootFolder();
  return path !== null;
}

/** Blob in den lokalen Ordner schreiben (storage_key wird relativ zur Wurzel
 *  aufgelöst; Rust-Seite blockt Path-Traversal). */
export async function writeBlob(storageKey: string, blob: Blob): Promise<void> {
  if (!isTauri()) throw new Error('tauri_only');
  const core = await getCore();
  const buf = new Uint8Array(await blob.arrayBuffer());
  await core.invoke<void>('desktop_write_file', {
    storageKey,
    bytes: Array.from(buf),
  });
}

/** Blob aus dem lokalen Ordner lesen. */
export async function readBlob(storageKey: string, mimeType: string): Promise<Blob> {
  if (!isTauri()) throw new Error('tauri_only');
  const core = await getCore();
  const bytes = await core.invoke<number[]>('desktop_read_file', { storageKey });
  return new Blob([new Uint8Array(bytes)], { type: mimeType });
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
