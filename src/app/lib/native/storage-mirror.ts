/**
 * Write-behind-Spiegel des localStorage in die app-private Datei-Ablage
 * (Speicher-Umbau; Gegenstück zur Boot-Rückholung in storage-mirror-boot.ts).
 *
 * Warum: Der gesamte App-Stand (Identität, Kontakte, Verläufe, Kalender) lebt
 * im localStorage der WebView — Browser-Kontingent, vom System bei Platznot
 * räumbar, und unser Server speichert nichts (eiserne Regel): geräumt wäre
 * verloren. Der Spiegel legt jede Änderung asynchron zusätzlich in die native
 * Ablage (Card 0.11) — app-privat, kein Kontingent, kein Räumen.
 *
 * Bauart:
 *   * Gespiegelt wird, was der Geräte-Tresor im Browser-Speicher ablegt — der
 *     Tresor-Kopf, die versiegelten Einträge und die wenigen offenen Schlüssel
 *     (`0 App Module.md` 0.88). Nie die entschlüsselte Sicht: der Spiegel hängt
 *     an `onVaultRawChange` statt an `Storage.prototype`, und ohne offenen
 *     Tresor schreibt er gar nichts. Sonst stünde auf der Platte der Klartext,
 *     den der Tresor aus dem Browser-Speicher gerade herausgenommen hat.
 *   * Geänderte Schlüssel sammeln sich in einem Dirty-Set; ein Debounce-Flush
 *     (1,5 s) schreibt sie NACHEINANDER in die Ablage (Datei `kv/<base64url
 *     des gespeicherten Namens>`). Ein versiegelter Eintrag liegt als seine
 *     Bytes dort, alles andere als UTF-8. Gelöschte Schlüssel löschen ihre
 *     Spiegel-Datei.
 *   * 4488: Schlüssel, die als `stays: "diagnostics"` deklariert sind (die
 *     Mitschnitte der Sonden), gehen je Schlüssel höchstens einmal je
 *     {@link SLOW_MIRROR_GAP_MS} in die Ablage; was wartet, geht, sobald die
 *     Seite verdeckt wird oder schließt. Jede Spiegel-Schrift ist auf Android
 *     ein IPC-Ruf, der die Seite anhält, bis die Datei geschrieben ist — die
 *     Ringe schrieben sich alle paar Sekunden neu (kind: 259 Rufe, 39,7 s
 *     blockiert in 300 s).
 *   * 4518: dieselbe Lücke gilt für jeden GROSSEN Wert (ab
 *     {@link BIG_MIRROR_CHARS} Zeichen, gemessen an der letzten Schrift),
 *     gleich welcher Art — die Änderungs-Historie des Geräte-Abgleichs
 *     (~380k), die Zustell-Warteschlange, Verläufe. Nach 4488 blieb kind zu
 *     91 % blockiert: 20 Rufe, 10,4 s, die Historie allein 2,3 M Zeichen in
 *     3 min. Ein großer Wert geht als Ganzes über die Grenze, egal wie wenig
 *     sich änderte; was im Spiegel fehlen kann, ist höchstens die letzte
 *     Minute — derselbe Preis wie bei den Mitschnitten, und nur, wenn der
 *     Browser-Speicher geräumt wird, BEVOR die Seite verdeckt oder geschlossen
 *     wurde.
 *   * Voll-Abgleich beim Start (verzögert, 8 s nach Init): ALLE aktuellen
 *     Schlüssel einmal als dirty markieren (erster Lauf füllt so den ganzen
 *     Spiegel) und Spiegel-Dateien ohne lebenden Schlüssel wegräumen — auch die
 *     Klartext-Dateien eines Spiegels von vor dem Tresor.
 *   * Nach gescheiterter Boot-Rückholung (`window.__aregolandRestoreFailed`)
 *     bleibt der Spiegel diese Sitzung STUMM. 2942: Seitdem startet die App
 *     dann gar nicht erst (main.tsx hält vor dem Tresor an); der Riegel hier
 *     bleibt als zweite Sicherung stehen, falls ein anderer Weg sie doch lädt.
 *   * {@link clearStorageMirror} räumt den Spiegel komplett und verstummt ihn —
 *     wipeLocalAccount() wartet darauf VOR seinem Reload, damit ein bewusst
 *     gelöschtes Konto nicht beim nächsten Start aus dem Spiegel aufersteht.
 *
 * Konsistenz: je Schlüssel atomar (app-storage.ts: .part → rename), über
 * mehrere Schlüssel hinweg so konsistent wie localStorage selbst (keine
 * Transaktionen — hatte der Bestand nie).
 */

import {
  appStorageDelete,
  appStorageList,
  appStoragePut,
  isAppStorageAvailable,
} from './app-storage';
import { clearMirrorFiles } from './idb-mirror';
import {
  VAULT_ENTRY_PREFIX,
  isVaultOpen,
  onVaultRawChange,
  vaultRawGet,
  vaultRawKeys,
} from '../vault/local-vault';
import { denseToBytes } from '../vault/dense';
import { localKeyReach } from '../local-store';
import { noteMirrorWrite, storeHeldMs } from './store-call-stats';

export const MIRROR_PREFIX = 'kv';
const FLUSH_DEBOUNCE_MS = 1_500;
const FULL_SWEEP_DELAY_MS = 8_000;

let installed = false;
let silenced = false;
const dirty = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushRunning: Promise<void> | null = null;

/**
 * 4488: a diagnostics key goes into the native store at most this often (per
 * key). The diagnostics rings are rewritten every few seconds while a probe
 * records; the mirror is the rescue for a cleared browser store, and a minute
 * of measurements is what such a rescue may lose.
 */
export const SLOW_MIRROR_GAP_MS = 60_000;
/**
 * 4518: a value this long (characters of the STORED form — a sealed entry
 * holds about half as many characters as its plaintext has bytes, so ~30 KB
 * of plaintext) takes the same gap as a diagnostics key. Below it lie the bulk
 * of the keys (contacts, settings, marks) — they keep going after the quiet 1.5 s.
 */
export const BIG_MIRROR_CHARS = 16_000;
/** Stored names known to belong to a diagnostics key (by the name the page used). */
const diagKeys = new Set<string>();
/** Stored names whose last mirrored value was big ({@link BIG_MIRROR_CHARS}). */
const bigKeys = new Set<string>();
const isSlow = (key: string): boolean => diagKeys.has(key) || bigKeys.has(key);
/** 4518: the page name of a stored name, as the vault last told it — the page-load measure names the key by it. */
const pageNames = new Map<string, string>();
/** When each slow key was last written into the native store. */
const slowWrittenAt = new Map<string, number>();
/** Slow keys that changed inside their gap and wait for their turn. */
const slowWaiting = new Set<string>();
let slowTimer: ReturnType<typeof setTimeout> | null = null;

function isDiagnosticsName(name: string): boolean {
  const reach = localKeyReach(name);
  return reach !== null && 'stays' in reach && reach.stays === 'diagnostics';
}

/** The earliest moment a waiting slow key is due; arms one timer for it. */
function armSlowTimer(): void {
  if (slowTimer) clearTimeout(slowTimer);
  slowTimer = null;
  if (slowWaiting.size === 0) return;
  let due = Infinity;
  for (const key of slowWaiting) due = Math.min(due, (slowWrittenAt.get(key) ?? 0) + SLOW_MIRROR_GAP_MS);
  slowTimer = setTimeout(() => {
    slowTimer = null;
    releaseSlow(false);
  }, Math.max(0, due - Date.now()));
}

/** Move the slow keys whose gap is over (or all of them) into the dirty set. */
function releaseSlow(all: boolean): void {
  const now = Date.now();
  let moved = false;
  for (const key of [...slowWaiting]) {
    if (all || (slowWrittenAt.get(key) ?? 0) + SLOW_MIRROR_GAP_MS <= now) {
      slowWaiting.delete(key);
      dirty.add(key);
      moved = true;
    }
  }
  armSlowTimer();
  if (moved && !all) scheduleFlush();
}

/**
 * 2949 (J F12): app-storage refuses names over 512 characters
 * (`app_storage_bad_key`). A key whose file name would be longer can never be
 * mirrored — it used to go back into the dirty set on every flush and fail again
 * forever. Such keys are left out (once, with a note in the console); they keep
 * living in the browser store like before the mirror existed.
 */
const MAX_MIRROR_FILE_LEN = 512;
const unmirrorable = new Set<string>();

export function isMirrorableKey(key: string): boolean {
  return keyToFile(key).length <= MAX_MIRROR_FILE_LEN;
}

export function keyToFile(key: string): string {
  const bytes = new TextEncoder().encode(key);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const b64url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_');
  return `${MIRROR_PREFIX}/${b64url}`;
}

function fileToKey(file: string): string | null {
  if (!file.startsWith(`${MIRROR_PREFIX}/`)) return null;
  try {
    const b64 = file
      .slice(MIRROR_PREFIX.length + 1)
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The file content for a stored value: a sealed entry as its bytes (the
 * 15-bit text would take 3 UTF-8 bytes per character on disk), anything else as
 * UTF-8. `null` when a sealed value is not in the vault's encoding — then it is
 * not mirrored rather than mirrored wrongly.
 */
export function storedValueToFile(rawKey: string, value: string): Uint8Array | null {
  if (rawKey.startsWith(VAULT_ENTRY_PREFIX)) return denseToBytes(value);
  return new TextEncoder().encode(value);
}

function markDirty(key: string, name?: string): void {
  if (silenced) return;
  if (name !== undefined) {
    pageNames.set(key, name);
    if (isDiagnosticsName(name)) diagKeys.add(key);
    else diagKeys.delete(key);
  }
  if (isSlow(key) && !dirty.has(key)) {
    const last = slowWrittenAt.get(key);
    if (last !== undefined && Date.now() - last < SLOW_MIRROR_GAP_MS) {
      if (!slowWaiting.has(key)) {
        slowWaiting.add(key);
        armSlowTimer();
      }
      return;
    }
  }
  dirty.add(key);
  scheduleFlush();
}

function scheduleFlush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush();
  }, FLUSH_DEBOUNCE_MS);
}

async function flush(): Promise<void> {
  // Läufe serialisieren — ein zweiter Flush wartet auf den ersten.
  while (flushRunning) await flushRunning.catch(() => undefined);
  if (silenced || dirty.size === 0) return;
  const work = [...dirty];
  dirty.clear();
  const run = (async () => {
    for (const key of work) {
      if (silenced) return;
      if (!isMirrorableKey(key)) {
        if (!unmirrorable.has(key)) {
          unmirrorable.add(key);
          console.warn('[storage-mirror] key too long for the native store, not mirrored', key.length);
        }
        continue;
      }
      try {
        const value = vaultRawGet(key);
        // 4518: the size of what goes now decides the lane of the next change.
        if (value !== null && value.length >= BIG_MIRROR_CHARS) bigKeys.add(key);
        else bigKeys.delete(key);
        if (isSlow(key)) {
          slowWrittenAt.set(key, Date.now());
          slowWaiting.delete(key);
        }
        const held = storeHeldMs();
        let size = 0;
        if (value === null) {
          await appStorageDelete(keyToFile(key));
        } else {
          const bytes = storedValueToFile(key, value);
          if (bytes) await appStoragePut(keyToFile(key), bytes);
          size = bytes?.length ?? 0;
        }
        // Writes run one after another, so the held time since `held` is this key's
        // (another caller of the store inside the wait would be booked here too).
        noteMirrorWrite(pageNames.get(key) ?? key.slice(0, 24), size, storeHeldMs() - held);
      } catch {
        // Einzel-Fehler (IPC-Ruckler): Schlüssel zurücklegen, nächster Anlass
        // versucht es erneut. Kein Lärm — der localStorage-Stand ist ja da.
        dirty.add(key);
      }
    }
  })();
  flushRunning = run;
  try {
    await run;
  } finally {
    flushRunning = null;
  }
}

/** Voll-Abgleich: alles Lebende dirty markieren, Spiegel-Leichen wegräumen. */
async function fullSweep(): Promise<void> {
  if (silenced) return;
  try {
    const live = new Set<string>();
    for (const key of vaultRawKeys()) {
      live.add(key);
      dirty.add(key);
    }
    const mirrored = await appStorageList(MIRROR_PREFIX);
    for (const file of mirrored) {
      const key = fileToKey(file);
      if (key !== null && !live.has(key)) {
        try {
          await appStorageDelete(file);
        } catch {
          /* nächster Sweep räumt nach */
        }
      }
    }
    await flush();
  } catch {
    // Sweep ist Heilung, kein Muss — der nächste Start versucht es wieder.
  }
}

/** Everything that waits — slow keys included — goes now. */
function flushSlowNow(): void {
  if (silenced) return;
  releaseSlow(true);
  if (dirty.size === 0) return;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  void flush();
}

/**
 * Spiegel scharf schalten — einmal früh im Boot (main-app.tsx), nur in der
 * Hülle. Im Browser/PWA No-Op (dort gibt es keine native Ablage). Ohne offenen
 * Tresor bleibt er aus: dann gibt es nichts Versiegeltes zu spiegeln, und
 * Klartext gehört nicht auf die Platte.
 */
export function initStorageMirror(): void {
  if (installed || !isAppStorageAvailable()) return;
  if (typeof window === 'undefined') return;
  if (!isVaultOpen()) return;
  installed = true;
  if (window.__aregolandRestoreFailed) {
    // Boot-Rückholung gescheitert → Spiegel-Stand ist wertvoller als alles,
    // was diese Sitzung schreibt. Stumm bleiben, nächster Start versucht es neu.
    // 2942: main.tsx starts no app after a failed restore; this is the backstop.
    silenced = true;
    return;
  }

  onVaultRawChange(markDirty);
  // 4488: the diagnostics keys still waiting go when the page leaves the
  // screen or closes — the app may not come back before the store is cleared.
  const leaving = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
    flushSlowNow();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', leaving);
  window.addEventListener('pagehide', flushSlowNow);

  // Erst-Befüllung + Drift-Heilung, bewusst NACH dem Boot-Trubel.
  setTimeout(() => void fullSweep(), FULL_SWEEP_DELAY_MS);
}

/**
 * Spiegel vollständig räumen und für diese Sitzung verstummen — von
 * wipeLocalAccount() AWAITED vor dem Reload gerufen. Ohne das stünde das
 * bewusst gelöschte Konto beim nächsten Start wieder da (Boot-Rückholung).
 * Im Browser/PWA No-Op.
 *
 * 2949 (J F5): `true` nur, wenn danach wirklich keine Spiegel-Datei mehr liegt
 * (nachgelistet). Bis 2949 wurde jedes Scheitern geschluckt — und die
 * Boot-Rückholung des nächsten Starts spielte genau diese Reste als Konto zurück.
 * Wer löscht, muss `false` sehen und darf dann nicht so tun, als sei das Konto weg.
 */
export async function clearStorageMirror(): Promise<boolean> {
  if (!isAppStorageAvailable()) return true;
  silenced = true;
  dirty.clear();
  slowWaiting.clear();
  if (slowTimer) {
    clearTimeout(slowTimer);
    slowTimer = null;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  // Einen noch laufenden Flush zu Ende warten, damit er nicht hinter dem
  // Räumen wieder Dateien anlegt.
  if (flushRunning) await flushRunning.catch(() => undefined);
  return clearMirrorFiles(MIRROR_PREFIX);
}
