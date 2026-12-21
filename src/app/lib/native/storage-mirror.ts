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
 *   * Voll-Abgleich beim Start (verzögert, 8 s nach Init): jeder lebende
 *     Schlüssel, dessen Spiegel-Datei fehlt oder dessen Wert sich seit dem
 *     Spiegeln geändert hat, wird dirty (erster Lauf füllt so den ganzen
 *     Spiegel), und Spiegel-Dateien ohne lebenden Schlüssel werden weggeräumt —
 *     auch die Klartext-Dateien eines Spiegels von vor dem Tresor.
 *   * 6437: Was der Spiegel hält, weiß die Spiegel-Liste ({@link LEDGER_FILE}):
 *     je Schlüssel eine Prüfsumme des gespiegelten Werts. Bis 6437 schrieb der
 *     Start-Abgleich JEDEN Schlüssel neu, bei jedem Seitenstart (kind: 151
 *     Schriften, 18,6 s angehalten in 300 s). Die Liste auf der Platte sagt nie
 *     mehr, als stimmt: ein Schlüssel verlässt sie, BEVOR seine Datei neu
 *     geschrieben wird, und kommt erst mit der nächsten Liste nach der Schrift
 *     zurück. Fehlt sie oder ist sie unlesbar, schreibt der Abgleich alles —
 *     wie vorher.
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
  appStorageGet,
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
/**
 * 6437: the mirror's list of what it holds — per stored name, a checksum of the
 * value its file carries. Outside `kv/` (the restore and the sweep read only
 * that folder). Holds stored names (sealed names are opaque) and checksums of
 * the sealed values — no content.
 */
export const LEDGER_FILE = 'kvledger/v1';
/** 6437: the start sweep reads this many values, then lets the page breathe. */
const SWEEP_SLICE = 40;

let installed = false;
let silenced = false;
const dirty = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushRunning: Promise<void> | null = null;

/**
 * 6437: what each mirror file holds, as far as this page knows for sure: the
 * checksum of the value last written there. A name leaves BEFORE its file is
 * written again and comes back only once the write went through — so whatever
 * is in here is true for the disk.
 */
const mirrored = new Map<string, string>();
/** 6437: the names the list on disk carries right now (a part of {@link mirrored}). */
let onDisk = new Set<string>();
/** 6437: {@link mirrored} knows more than the list on disk. */
let ledgerStale = false;
/** 6437: the list on disk read in — every write waits for it (it may name what is about to change). */
let ledgerReady: Promise<void> = Promise.resolve();

/**
 * 6437d: what the mirror did since this page started — read by the scenario
 * `connection.native-store` and sent as its figures (green runs carry them too).
 */
export interface MirrorStartStats {
  /** Names the list on disk carried when this page read it (-1 = not read yet, 0 = none or unreadable). */
  ledgerAtLoad: number;
  /** The start sweep has finished. */
  sweepDone: boolean;
  /** Live keys the sweep looked at. */
  sweepLive: number;
  /** Keys the sweep found missing or changed and wrote. */
  sweepWritten: number;
  /** Times the list went to disk in this page. */
  ledgerWrites: number;
  /** 6437g: of those, the writes that took a name off the list before its file changed. */
  ledgerAhead: number;
  /** 6437j: of those, the writes that put back names quiet for 5 min. */
  ledgerQuiet: number;
  /** 6437m: names this page keeps off the quiet put-back (taken off twice). */
  restless: number;
  /** Names the list on disk carries now. */
  ledgerNow: number;
  /** 6437p: minutes since the mirror started in this page — so pages of different age compare. */
  pageMin: number;
  /** 6437p: page time held by list writes, ms (the harm, not the count). */
  ledgerHeldMs: number;
  /** 6437p: page time held by the start sweep's file writes, ms. */
  sweepHeldMs: number;
}
const startStats: MirrorStartStats = { ledgerAtLoad: -1, sweepDone: false, sweepLive: 0, sweepWritten: 0, ledgerWrites: 0, ledgerAhead: 0, ledgerQuiet: 0, restless: 0, ledgerNow: 0, pageMin: 0, ledgerHeldMs: 0, sweepHeldMs: 0 };
/** 6437p: when the mirror started in this page. */
let mirrorStartedAt = 0;
/** 6437p: names the start sweep marked, until their write went through. */
const sweepMarked = new Set<string>();
export function mirrorStartStats(): MirrorStartStats {
  let restless = 0;
  for (const key of takenOff.keys()) if (isRestless(key)) restless += 1;
  const pageMin = mirrorStartedAt ? Math.round((Date.now() - mirrorStartedAt) / 60_000) : 0;
  return {
    ...startStats,
    restless,
    ledgerNow: onDisk.size,
    pageMin,
    ledgerHeldMs: Math.round(startStats.ledgerHeldMs),
    sweepHeldMs: Math.round(startStats.sweepHeldMs),
  };
}

/** 6437: checksum of a stored value (cyrb53 over its UTF-16 units, with its length). */
export function mirrorChecksum(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${value.length.toString(36)}.${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
}

async function loadLedger(): Promise<void> {
  startStats.ledgerAtLoad = 0;
  try {
    const bytes = await appStorageGet(LEDGER_FILE);
    if (!bytes) return;
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { v?: number; keys?: Record<string, unknown> };
    if (parsed.v !== 1 || !parsed.keys || typeof parsed.keys !== 'object') return;
    for (const [key, sum] of Object.entries(parsed.keys)) {
      if (typeof sum === 'string') mirrored.set(key, sum);
    }
    onDisk = new Set(mirrored.keys());
    startStats.ledgerAtLoad = onDisk.size;
  } catch {
    // Unreadable: the sweep writes everything, as before 6437.
    mirrored.clear();
    onDisk = new Set();
  }
}

/**
 * 6437: put the list on disk. It carries only what {@link mirrored} knows and
 * nothing about to change (dirty or waiting): those would leave it again at
 * their next write. `false` when the disk refused — then the list there is the
 * old one, or none.
 */
/**
 * 6437j: which names a list write carries. `all`: everything known (after the
 * sweep, when the page is hidden or closes). `take`: a write ahead of a change —
 * only names already on disk, it never adds one. `quiet`: what is on disk plus
 * the names not written for {@link LEDGER_QUIET_MS} — a key the page keeps
 * changing stays off (it would cost one more write ahead at its next change),
 * a key written once comes back while the page lives.
 */
type LedgerMode = 'all' | 'take' | 'quiet';
/** 6437j: a name written this long ago without a change since goes back on the list. */
const LEDGER_QUIET_MS = 5 * 60_000;
/** 6437j: when each name was last written into the mirror in this page. */
const writtenAt = new Map<string, number>();
let quietTimer: ReturnType<typeof setTimeout> | null = null;
/** 6437p: at most one put-back of quiet names this often. */
const LEDGER_QUIET_GAP_MS = 15 * 60_000;
let lastQuietAt = 0;

/**
 * 6437m: how often a name was taken off the disk list ahead of a write in this
 * page. A name taken off {@link RESTLESS_TAKES} times changes every few
 * minutes: putting it back when quiet only buys one more list write at its
 * next change (6437k: 62–101 list writes per page life, about half each way).
 * It stays off until the page is hidden or closes, or — 6675 — until it was
 * quiet for {@link RESTLESS_QUIET_MS}.
 */
const takenOff = new Map<string, number>();
const RESTLESS_TAKES = 2;

function isRestless(key: string): boolean {
  return (takenOff.get(key) ?? 0) >= RESTLESS_TAKES;
}

/**
 * 6675: a restless name goes back too, once quiet for this long. Until 6675 it
 * stayed off for the page's whole life: on test devices whose pages lived a
 * day (no build switch 18.–21.12), ~380 of ~580 names had changed twice by
 * then, and a start after a kill found a list of ~195 and rewrote ~360 keys.
 * Now what is missing at a kill is bounded by the last hour's changes, not by
 * the page's age; a restless name costs at most one more write ahead per hour.
 */
const RESTLESS_QUIET_MS = 60 * 60_000;

function quietAfterMs(key: string): number {
  return isRestless(key) ? RESTLESS_QUIET_MS : LEDGER_QUIET_MS;
}

function isQuiet(key: string, now: number): boolean {
  return now - (writtenAt.get(key) ?? 0) >= quietAfterMs(key);
}

async function writeLedger(mode: LedgerMode = 'all'): Promise<boolean> {
  const keys: Record<string, string> = {};
  const names = new Set<string>();
  const now = Date.now();
  for (const [key, sum] of mirrored) {
    if (dirty.has(key) || slowWaiting.has(key)) continue;
    if (!onDisk.has(key)) {
      // 6437g: a write ahead of a change only takes names off.
      if (mode === 'take') continue;
      if (mode === 'quiet' && !isQuiet(key, now)) continue;
    }
    keys[key] = sum;
    names.add(key);
  }
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, keys }));
  const held = storeHeldMs();
  try {
    await appStoragePut(LEDGER_FILE, bytes);
  } catch {
    // The old list may still lie there and name what is about to change: away with it.
    try {
      await appStorageDelete(LEDGER_FILE);
      onDisk = new Set();
    } catch {
      return false;
    }
    return true;
  } finally {
    const heldMs = storeHeldMs() - held;
    startStats.ledgerHeldMs += heldMs;
    noteMirrorWrite('(Spiegel-Liste)', bytes.length, heldMs);
  }
  onDisk = names;
  if (mode === 'all') ledgerStale = false;
  startStats.ledgerWrites += 1;
  return true;
}

/**
 * 6437g/j: the list knows more than the disk. It goes there whole when the
 * page is hidden or closes, and a name quiet for {@link LEDGER_QUIET_MS} goes
 * back while the page lives. 6437g had dropped the 10-min timer (a name put
 * back that the page kept changing cost a write ahead at each change: kind2
 * 114, freund 93 list writes in one page life) but then a page ended by a kill
 * or reload started with a short list: 58–174 keys rewritten at start.
 */
function scheduleLedger(key: string): void {
  ledgerStale = true;
  writtenAt.set(key, Date.now());
  armQuiet();
}

/** One timer: due when the oldest name off the disk list has been quiet long enough. */
function armQuiet(): void {
  if (quietTimer || silenced) return;
  let due = Infinity;
  for (const key of mirrored.keys()) {
    if (onDisk.has(key) || dirty.has(key) || slowWaiting.has(key)) continue;
    due = Math.min(due, (writtenAt.get(key) ?? 0) + quietAfterMs(key));
  }
  if (due === Infinity) return;
  // 6437p: put-backs at most every LEDGER_QUIET_GAP_MS — nearly every put-back
  // was followed by a write ahead of a change (6437n: ahead ≈ quiet, 127–140
  // list writes in a page life); one batch per gap halves that pairing.
  due = Math.max(due, lastQuietAt + LEDGER_QUIET_GAP_MS);
  quietTimer = setTimeout(() => {
    quietTimer = null;
    void persistQuiet();
  }, Math.max(1_000, due - Date.now()));
}

async function persistQuiet(): Promise<void> {
  if (silenced) return;
  while (flushRunning) await flushRunning.catch(() => undefined);
  if (silenced) return;
  const now = Date.now();
  let any = false;
  for (const key of mirrored.keys()) {
    if (!onDisk.has(key) && !dirty.has(key) && !slowWaiting.has(key) && isQuiet(key, now)) {
      any = true;
      break;
    }
  }
  if (any) {
    const run = (async () => {
      startStats.ledgerQuiet += 1;
      lastQuietAt = Date.now();
      await writeLedger('quiet');
    })();
    flushRunning = run;
    try {
      await run;
    } finally {
      flushRunning = null;
    }
  }
  armQuiet();
}

/** 6437: the list to disk now, if it knows more than the disk — in line with the writes. */
async function persistLedger(): Promise<void> {
  if (silenced || !ledgerStale) return;
  while (flushRunning) await flushRunning.catch(() => undefined);
  if (silenced || !ledgerStale) return;
  const run = (async () => {
    await writeLedger();
  })();
  flushRunning = run;
  try {
    await run;
  } finally {
    flushRunning = null;
  }
}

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
  await ledgerReady;
  // Läufe serialisieren — ein zweiter Flush wartet auf den ersten.
  while (flushRunning) await flushRunning.catch(() => undefined);
  if (silenced || dirty.size === 0) return;
  let work = [...dirty];
  dirty.clear();
  const run = (async () => {
    // 6437: what is written now leaves the list first — on disk too, before
    // its file changes, so the list never names a value the mirror lost.
    let leaving = false;
    for (const key of work) {
      mirrored.delete(key);
      if (onDisk.has(key)) {
        leaving = true;
        takenOff.set(key, (takenOff.get(key) ?? 0) + 1);
      }
    }
    if (leaving) startStats.ledgerAhead += 1;
    if (leaving && !(await writeLedger('take'))) {
      // The disk keeps a list naming these: their files stay as they are, next time.
      const named = work.filter((key) => onDisk.has(key));
      for (const key of named) dirty.add(key);
      work = work.filter((key) => !onDisk.has(key));
      scheduleFlush();
    }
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
          if (bytes) {
            await appStoragePut(keyToFile(key), bytes);
            mirrored.set(key, mirrorChecksum(value));
            scheduleLedger(key);
          }
          size = bytes?.length ?? 0;
        }
        // Writes run one after another, so the held time since `held` is this key's
        // (another caller of the store inside the wait would be booked here too).
        // 6437: a name the page never told this session comes from the start sweep.
        const heldMs = storeHeldMs() - held;
        if (sweepMarked.delete(key)) startStats.sweepHeldMs += heldMs;
        noteMirrorWrite(pageNames.get(key) ?? '(Start-Abgleich)', size, heldMs);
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

/**
 * Voll-Abgleich: was im Spiegel fehlt oder sich seit dem Spiegeln geändert hat,
 * dirty markieren; Spiegel-Leichen wegräumen. 6437: was die Spiegel-Liste mit
 * derselben Prüfsumme kennt und als Datei da liegt, bleibt liegen.
 */
async function fullSweep(): Promise<void> {
  if (silenced) return;
  try {
    await ledgerReady;
    const files = await appStorageList(MIRROR_PREFIX);
    const present = new Set<string>();
    for (const file of files) {
      const key = fileToKey(file);
      if (key !== null) present.add(key);
    }
    // A name the list knows whose file is gone: the list is wrong there.
    for (const key of [...mirrored.keys()]) {
      if (!present.has(key)) mirrored.delete(key);
    }
    const live = new Set<string>();
    let n = 0;
    for (const key of vaultRawKeys()) {
      if (silenced) return;
      live.add(key);
      if (dirty.has(key) || slowWaiting.has(key)) continue;
      const known = mirrored.get(key);
      const value = known === undefined ? null : vaultRawGet(key);
      if (known === undefined || value === null || mirrorChecksum(value) !== known) {
        dirty.add(key);
        sweepMarked.add(key);
        startStats.sweepWritten += 1;
      }
      startStats.sweepLive += 1;
      if (++n % SWEEP_SLICE === 0) await new Promise((r) => setTimeout(r, 0));
    }
    for (const file of files) {
      const key = fileToKey(file);
      if (key !== null && !live.has(key)) {
        try {
          await appStorageDelete(file);
          mirrored.delete(key);
        } catch {
          /* nächster Sweep räumt nach */
        }
      }
    }
    for (const key of [...mirrored.keys()]) {
      if (!live.has(key) && !present.has(key)) mirrored.delete(key);
    }
    ledgerStale = true;
    await flush();
    // The next page start reads this list: on disk now, not in ten minutes.
    await persistLedger();
    startStats.sweepDone = true;
  } catch {
    // Sweep ist Heilung, kein Muss — der nächste Start versucht es wieder.
  }
}

/** Everything that waits — slow keys included — goes now. */
function flushSlowNow(): void {
  if (silenced) return;
  releaseSlow(true);
  if (dirty.size === 0) {
    void persistLedger();
    return;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  void flush().then(() => persistLedger());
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

  mirrorStartedAt = Date.now();
  // 6437: before anything is written, the list on disk is known.
  ledgerReady = loadLedger();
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
  if (quietTimer) {
    clearTimeout(quietTimer);
    quietTimer = null;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  // Einen noch laufenden Flush zu Ende warten, damit er nicht hinter dem
  // Räumen wieder Dateien anlegt.
  if (flushRunning) await flushRunning.catch(() => undefined);
  mirrored.clear();
  onDisk = new Set();
  ledgerStale = false;
  // 6437: the list goes with the mirror (it names nothing a restore reads).
  await clearMirrorFiles(LEDGER_FILE.split('/')[0]);
  return clearMirrorFiles(MIRROR_PREFIX);
}
