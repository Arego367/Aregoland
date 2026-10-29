/**
 * Device-Sync — Lösch-Notizen (Tombstones) für reinen P2P-Abgleich (Aufgabe 370).
 *
 * Hintergrund: Seit der Server-Inbox-Puffer (`pending_device_sync`) raus ist,
 * lernt ein wieder-erreichbares Gerät gelöschte Einträge AUSSCHLIESSLICH über den
 * Schnappschuss-Austausch beim direkten Treffen. Ein reiner Zustands-Schnappschuss
 * ist aber additiv (Last-Write-Wins-Merge fügt nur hinzu) — er kann eine Löschung
 * nicht ausdrücken. Folge war der 257b-Bug: gelöschte Einträge tauchten nach
 * Reconnect wieder auf, weil das Gegen-Gerät seinen alten Stand zurückspielte.
 *
 * Lösung: pro gelöschtem Eintrag eine Lösch-Notiz `{ pot, id → deletedAt }`. Die
 * Notiz reist im Schnappschuss mit und wirkt als „Quittung": ein Eintrag, dessen
 * Zeitstempel NICHT jünger ist als seine Lösch-Notiz, bleibt gelöscht und wird
 * beim Merge weder angenommen noch lokal wiederbelebt.
 *
 * Speicher: ein einziger localStorage-Topf, nach „Pot" (Datentopf, z.B.
 * `cal_event`) und ID gegliedert. Notizen verfallen nach {@link RETENTION_MS} —
 * großzügig bemessen, damit jedes real genutzte Gerät bis dahin einmal abgeglichen
 * hat. Ein dauerhaft verlorenes Gerät entfernt der Nutzer manuell im Geräte-Screen
 * (bewusster Trade-off, siehe Aufgabe 370).
 */

import { clampFutureMs } from "@/app/lib/device-sync-clock";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const TOMBSTONES_KEY = localKey("aregoland_sync_tombstones", {
  stays: "transport",
  why: "Lösch-Notizen des Verteilers; sie reisen im Schnappschuss mit, dieser Speicher ist die Buchhaltung dieses Geräts.",
});

/** Notizen pro Eintrag: ID → Lösch-Zeitpunkt (Epoch ms). */
export type TombstoneSet = Record<string, number>;
/** Bündel über mehrere Töpfe hinweg, wie es im Schnappschuss reist: Pot → Set. */
export type TombstoneBundle = Record<string, TombstoneSet>;

/**
 * 180 days — longer than any plausible offline gap between active devices.
 *
 * `markTombstone` sweeps in the same call it writes. A test that passes a fixed
 * calendar date as the deletion time therefore turns red on its own once that
 * date is RETENTION_MS old — deletion times in tests hang on the run's clock
 * (`Date.now()`). A fixed `updatedAt` on entries without a tombstone does not
 * age and may stay.
 */
const RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

/**
 * 3606: pots whose notes are a receipt for a DELIVERY, not for a person's data.
 *
 * Every delivered message removes its order (`delivery-queue.ts`), and each
 * removal left a note of ~90 characters (`<target>|<receipt>`) for 180 days. A
 * device that sends a hundred messages an hour (the test devices, but also a
 * busy person) filled the whole key store with them in days — measured on the
 * elternteil iPhone: 1.18 of 2.62 million characters, and then nothing new
 * could be saved there, not even a house.
 *
 * What a lost note costs here: a sister device that was off for longer still
 * holds the order and delivers it once more. The recipient drops the duplicate
 * on its receipt identifier, the receipt removes the order again — bytes, not
 * a wrong state (the queue's own rule 2). So these pots keep their notes for
 * two weeks and at most the newest {@link DeliveryNotePolicy.maxCount}.
 */
interface DeliveryNotePolicy { maxAgeMs: number; maxCount: number }
const SHORT_LIVED_POTS: Readonly<Record<string, DeliveryNotePolicy>> = {
  delivery_order: { maxAgeMs: 14 * 24 * 60 * 60 * 1000, maxCount: 1500 },
  delivery_intro: { maxAgeMs: 14 * 24 * 60 * 60 * 1000, maxCount: 1500 },
};

/**
 * 3644: the notes as last parsed, with the stored text they came from. The
 * tombstone store is one key of up to a million characters, and every check
 * (`tombstonedAt`, `isResurrection`) parsed all of it — once per item in loops
 * over a whole pot (`pruneTombstonedLocals`, `announcePotChanges`, each merge
 * of a snapshot). On the elternteil iPhone that was the page's main thread
 * busy and its memory grown to ~0.7 GB until iOS ended it, every few minutes.
 * The check now parses only when the stored text changed; comparing it costs
 * a string compare. Writers change this same bundle ({@link readAll}).
 */
let parsed: { raw: string; bundle: TombstoneBundle } | null = null;

function storedText(): string | null {
  // `readLocal` statt `localStorage.getItem` (1445): eine Notiz, die der volle
  // Speicher nicht annahm, liegt auf dem Nachhol-Brett und gilt trotzdem —
  // sonst käme ein gelöschter Eintrag beim nächsten Abgleich zurück.
  return readLocal(TOMBSTONES_KEY);
}

function parse(raw: string | null): TombstoneBundle {
  try {
    return raw ? (JSON.parse(raw) as TombstoneBundle) : {};
  } catch {
    return {};
  }
}

/** The notes for reading — never to be changed by the caller. */
function readView(): Readonly<TombstoneBundle> {
  const raw = storedText() ?? "";
  if (parsed && parsed.raw === raw) return parsed.bundle;
  const bundle = parse(raw);
  parsed = { raw, bundle };
  return bundle;
}

/**
 * The notes for a caller that changes and writes them — the view itself, not
 * a copy (3796f). Each writer here writes back whatever it changed, and the
 * written bundle is the view from then on ({@link writeAll}); a copy cost a
 * parse of the whole store per note. kind and grosseltern parsed it 1240–1340
 * times (139–152 M characters) in a start minute, one per removed delivery
 * order, while removing them on a burst of receipts.
 */
function readAll(): TombstoneBundle {
  return readView() as TombstoneBundle;
}

/**
 * 1445: Der Rückgabewert bleibt hier bewusst ungenutzt — die Lösch-Notiz ist
 * nicht der einzige Beleg für eine Löschung. Scheitert sie am vollen Speicher,
 * trägt die Änderungs-Historie des Verteilers den Lösch-Vermerk
 * (`HistoryEntry.d` in `sync-engine.ts`), und die wird im selben Zug
 * geschrieben. Was hier fehlschlägt, ist also gedeckt.
 */
function writeAll(bundle: TombstoneBundle): void {
  const raw = JSON.stringify(bundle);
  writeLocal(TOMBSTONES_KEY, raw);
  // The written bundle is the view from now on; the next read compares texts.
  parsed = { raw, bundle };
}

/** Verfallene Notizen wegräumen. Mutiert das übergebene Bündel und meldet, ob etwas wegfiel. */
function gc(bundle: TombstoneBundle, nowMs: number): boolean {
  let changed = false;
  for (const pot of Object.keys(bundle)) {
    const set = bundle[pot];
    const policy = SHORT_LIVED_POTS[pot];
    const cutoff = nowMs - (policy?.maxAgeMs ?? RETENTION_MS);
    for (const id of Object.keys(set)) {
      if (set[id] < cutoff) {
        delete set[id];
        changed = true;
      }
    }
    if (policy) {
      const ids = Object.keys(set);
      if (ids.length > policy.maxCount) {
        ids.sort((a, b) => set[a] - set[b]);
        for (const id of ids.slice(0, ids.length - policy.maxCount)) delete set[id];
        changed = true;
      }
    }
    if (Object.keys(set).length === 0) {
      delete bundle[pot];
      changed = true;
    }
  }
  return changed;
}

/**
 * Hält einen Lösch-Zeitpunkt für `pot`/`id` fest (nur anheben, nie senken).
 * `deletedAtMs` defaultet auf jetzt — beim Verarbeiten eines fremden Remove-Events
 * den Event-Zeitstempel (`Date.parse(event.ts)`) übergeben, damit die Reihenfolge
 * über Geräte hinweg stimmt.
 */
export function markTombstone(pot: string, id: string, deletedAtMs: number = Date.now()): void {
  if (!id || !Number.isFinite(deletedAtMs)) return;
  const bundle = readAll();
  const set = (bundle[pot] ??= {});
  let changed = false;
  if (!(set[id] >= deletedAtMs)) { set[id] = deletedAtMs; changed = true; }
  // 3644: nothing new, nothing swept — no write (a write seals the whole store).
  if (gc(bundle, Date.now()) || changed) writeAll(bundle);
}

/**
 * 4030: {@link markTombstone} for many ids of one pot at once — one write of
 * the store for all of them. Every note rewrote the whole store (~190 k
 * characters on the freund PC), and a burst of receipts that cleared a few
 * hundred delivery orders wrote it 368 times in one minute (69.5 M).
 */
export function markTombstones(pot: string, ids: readonly string[], deletedAtMs: number = Date.now()): void {
  if (!Number.isFinite(deletedAtMs)) return;
  const bundle = readAll();
  let changed = false;
  for (const id of ids) {
    if (!id || bundle[pot]?.[id] >= deletedAtMs) continue;
    (bundle[pot] ??= {})[id] = deletedAtMs;
    changed = true;
  }
  if (gc(bundle, Date.now()) || changed) writeAll(bundle);
}

/** Lösch-Zeitpunkt für `pot`/`id` (Epoch ms), oder 0 wenn keine Notiz vorliegt. */
export function tombstonedAt(pot: string, id: string): number {
  const set = readView()[pot];
  return set?.[id] ?? 0;
}

/**
 * True, wenn ein Eintrag mit Zeitstempel `recordTsMs` durch eine Lösch-Notiz
 * verdeckt ist (Notiz nicht älter als der Eintrag) — dann ist ein Annehmen eine
 * unzulässige Wiederbelebung. Gleichstand → Löschung gewinnt (Lösch-Bias).
 */
export function isResurrection(pot: string, id: string, recordTsMs: number): boolean {
  const at = tombstonedAt(pot, id);
  return at > 0 && at >= recordTsMs;
}

/**
 * Löscht eine Lösch-Notiz, weil ein nachweislich JÜNGERER Eintrag sie überholt hat
 * (legitimes Wieder-Anlegen). Hält den Notiz-Topf klein und verhindert, dass ein
 * neuer Stand später fälschlich als Wiederbelebung abgewiesen wird.
 */
export function clearTombstone(pot: string, id: string): void {
  const bundle = readAll();
  const set = bundle[pot];
  if (set && id in set) {
    delete set[id];
    if (Object.keys(set).length === 0) delete bundle[pot];
    writeAll(bundle);
  }
}

/** Lösch-Notizen der genannten Töpfe für den Schnappschuss bündeln (leere Töpfe weggelassen). */
export function exportTombstones(pots: string[]): TombstoneBundle {
  const all = readView();
  const out: TombstoneBundle = {};
  for (const pot of pots) {
    const set = all[pot];
    if (set && Object.keys(set).length > 0) out[pot] = { ...set };
  }
  return out;
}

/**
 * Fremde Lösch-Notizen aus einem Schnappschuss übernehmen (jeweils auf den
 * jüngeren Zeitpunkt anheben). Meldet pro Topf die IDs, deren Notiz neu oder
 * angehoben wurde — der Aufrufer prüft damit, welche lokalen Einträge jetzt zu
 * entfernen sind.
 *
 * `allowedPots` grenzt die Übernahme auf die eigenen Töpfe des Aufrufers ein —
 * das Gegenstück zu {@link exportTombstones} auf der Sende-Seite. Notizen für
 * jeden anderen Topf werden verworfen (944a): ein Schnappschuss aus EINER
 * Domäne (z.B. der Haus-Wolke-Index) darf sonst in einer FREMDEN Domäne
 * (Kalender, Aufgaben) löschen lassen, weil das Bündel nach Topf gegliedert ist
 * und der Absender die Topf-Namen selbst schreibt. Die erlaubte Liste gehört
 * darum fest in den Code des Aufrufers, nie ins Paket.
 *
 * Ohne Angabe wird jeder Topf übernommen. Das ist NUR für den Abgleich zwischen
 * den EIGENEN Geräten eines Nutzers zulässig (`sync-engine`), wo alle Töpfe
 * demselben Nutzer gehören — nie für eine Domäne, in der fremde Absender
 * schicken.
 */
export function mergeTombstones(
  incoming: TombstoneBundle | undefined,
  allowedPots?: readonly string[],
): TombstoneBundle {
  if (!incoming || typeof incoming !== "object") return {};
  const allowed = allowedPots ? new Set(allowedPots) : null;
  const bundle = readAll();
  const effective: TombstoneBundle = {};
  for (const [pot, set] of Object.entries(incoming)) {
    if (allowed && !allowed.has(pot)) continue;   // fremder Bereich → verworfen
    if (!set || typeof set !== "object") continue;
    const local = (bundle[pot] ??= {});
    for (const [id, atRaw] of Object.entries(set)) {
      const raw = Number(atRaw);
      if (!Number.isFinite(raw)) continue;
      // 710e: Lösch-Notizen reisen als reine Epoch-Zahlen (nicht als `ts`-String,
      // den die zentrale Klemme in device-sync.ts fasst). Ein weit-in-der-Zukunft-
      // Tombstone würde sonst dauerhaft jede legitime Wiederanlage als „Resurrection"
      // unterdrücken → hier ebenfalls auf die Empfangszeit klemmen.
      const at = clampFutureMs(raw);
      if (!(local[id] >= at)) {
        local[id] = at;
        (effective[pot] ??= {})[id] = at;
      }
    }
  }
  // 3644: a snapshot that brought nothing new writes nothing.
  if (gc(bundle, Date.now()) || Object.keys(effective).length > 0) writeAll(bundle);
  return effective;
}
