/**
 * Sync-Engine — EIN gemeinsamer Daten-Verteiler für den Geräte-Abgleich.
 *
 * Ersetzt die früheren ~18 pro-Datenart-Sync-Module (calendar-sync, tasks-sync,
 * world-sync, …), die alle dasselbe Muster kopierten (LWW-Merge + Lösch-Notizen +
 * Voll-Schnappschuss + eigener Wire-Typ). Eine Datenart meldet sich jetzt mit
 * EINEM Registrierungs-Eintrag an und wird automatisch auf allen eigenen Geräten
 * gespiegelt — kein neuer Sync-Code pro Feature.
 *
 * Architektur (Schicht ÜBER dem Transport):
 *  - Transport bleibt `device-sync.ts` (WebRTC-Mesh, E2E-Umschläge aus dem
 *    Konto-Geheimnis, persistente Outbox, Weckruf). Die Engine spricht darüber
 *    nur noch DREI Wire-Ereignisse: `sync_change` (eine Änderung),
 *    `sync_state_request` („was kam seit X?") und `sync_state` (Antwort:
 *    Delta oder Voll-Stand).
 *  - Töpfe (`pot`): jede Datenart ist ein benannter Topf mit Einträgen
 *    {id, updatedAt}. Merge = Last-Write-Wins über `updatedAt` (Zukunfts-Klemme
 *    in device-sync-clock.ts), Löschungen über die zentralen Lösch-Notizen
 *    (device-sync-tombstones.ts) — beides verwaltet die Engine zentral, kein
 *    Topf dupliziert diese Mechanik mehr.
 *  - Änderungs-Historie: jedes Gerät führt lokal pro Topf-Eintrag fest, WANN es
 *    die letzte Änderung übernommen hat (lokale, monotone Sequenz ≈ Zeitstempel)
 *    und von welchem GERÄTE-NAMEN sie stammt (menschen-lesbar, bewusst der Name
 *    statt der technischen ID — Aras' Modell; fürs Routing/Dedupe bleibt die
 *    Transport-Ebene bei der Geräte-ID). Beim Wiedersehen fragt ein Gerät „was
 *    kam seit Sequenz X?" und bekommt nur das Delta; nur ein frisches Gerät
 *    (oder eines hinter dem Historien-Horizont) bekommt den Voll-Stand.
 *  - Sonderfälle als Haken: `afterApply` (z.B. Kalender-Erinnerungen nach dem
 *    Abgleich neu stellen), `accept` (z.B. Selbst-Zertifizierung der
 *    Geräte-Liste), `volatileItem` (nur live senden, nicht in die Outbox).
 *  - Externe Live-Daten (Wetter-VORHERSAGE u.ä.) bleiben draußen — jedes Gerät
 *    holt sie selbst frisch. Gespiegelt werden nur eigene DATEN.
 *
 * Werte (Singletons wie das eigene Profil oder eine kleine Einstellung) laufen
 * über `registerSyncedValue` — intern derselbe Topf-Mechanismus mit fester ID.
 *
 * EIN TOPF IST KEIN ROHER TEXT (1662). Ein Feature, das etwas speichert, was
 * einem Menschen gehört, kann die Frage „reist das auf meine anderen Geräte,
 * oder bleibt es hier?" nicht mehr offen lassen: `syncUpsert` nimmt nur eine
 * {@link SyncPot}-Marke an, und die gibt es allein über {@link definePot}.
 * `syncUpsert("task", item)` übersetzt gar nicht erst — vorher war das ein
 * stiller No-op, der die Daten auf dem Gerät liegen ließ, ohne dass irgendetwas
 * es sagte. Drei Netze zu drei Zeitpunkten: der Übersetzer beim Schreiben, das
 * Deploy-Gate beim Ausliefern (ein Smoke, der fing, was ein Typ nicht verlangen
 * kann: dass eine Marke auch ANGEMELDET wird — im Schnitt 2870a69d gelöscht), und
 * {@link missingPot} zur Laufzeit für alles, was durch beide durchkommt.
 */

import {
  getDeviceSync,
  setStateRequestBuilder,
  type DeviceSyncEvent,
  type SyncStateEvent,
} from "@/app/lib/device-sync";
import {
  mergeTombstones,
  tombstonesChangedByCore,
} from "@/app/lib/device-sync-tombstones";
import { clampFutureMs } from "@/app/lib/device-sync-clock";
import { actCard, CoreCard, queryCard } from "@/app/lib/core/app-core";
import { largeWritesSettled } from "@/app/lib/vault/local-vault";
import { localWriteFailure, localWriteRejections, readLocal, readLocalList, writeLocal, localKey, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import { getOwnDeviceName } from "@/app/auth/identity";
import { hiddenItemMatcher } from "@/app/lib/identities/hidden-identities";
import { announceMark, ownIsNewer, potKeepsOwn, seenUsable } from "@/app/lib/sync-pot-rules";
import { logDiag } from "@/app/lib/diagnostics";
import {
  completeRestore,
  isRestoreQuestionOpen,
  noteRestoreOffer,
  type RestoreFilter,
} from "@/app/lib/restore-choice";
import { travellingTombstones } from "@/app/lib/sync-tombstone-travel";
import { changeGate, stateRequest } from "@/app/lib/sync-reconnect-gates";
import { diagErrorText } from "@/app/lib/diag-error";

// ── Registrierung ─────────────────────────────────────────────────────────────

/**
 * Ein Topf-BEZEICHNER — und den gibt es nur durch eine Deklaration (1662b).
 *
 * Bis hierher war ein Topf ein roher Text: `syncUpsert("task", item)` übersetzte
 * anstandslos, egal ob es den Topf gab. Wer die Anmeldung vergaß, sah seine
 * Funktion auf dem eigenen Gerät tadellos laufen — die Daten verließen es nur
 * nie, und gesagt hat es niemand (Befund 1641ae, Schritt 1662a).
 *
 * Zur Laufzeit ist das seit 1662a laut (der Gate-Smoke dazu fiel im Schnitt
 * 2870a69d). Das fängt den Fehler NACHDEM er
 * geschrieben ist. Hier kann er gar nicht mehr geschrieben werden: `syncUpsert`
 * nimmt keinen Text mehr an, sondern nur diese Marke, und eine Marke entsteht
 * allein über {@link definePot}. Ein Feature muss die Frage „reist das auf
 * meine anderen Geräte, oder bleibt es hier?" also BEANTWORTEN, statt sie
 * beantworten zu können — sonst übersetzt es nicht (**S12**: Schutz wird
 * unmöglich gemacht, nicht verboten).
 *
 * Die Marke IST der Text (`definePot<T>("task")` ist zur Laufzeit `"task"`) —
 * darum nimmt jede Stelle, die einen Topf-NAMEN will, sie unverändert an: die
 * Lösch-Notizen (`markTombstone`/`isResurrection`), die Nest-Filter, die
 * Wiederherstell-Wahl. Gesperrt ist nur die Gegenrichtung, und genau die ist
 * der Fehler: aus einem beliebigen Text wird keine Marke.
 *
 * Der Typ-Parameter bindet zusätzlich die DATENART an den Topf. `syncUpsert`
 * eines Kalender-Eintrags in den Aufgaben-Topf ist damit ebenfalls ein
 * Übersetzungsfehler — vorher war das Feld schlicht `unknown`.
 */
declare const potBrand: unique symbol;
export type SyncPot<T> = string & { readonly [potBrand]: T };

/** Dasselbe für einen Einzel-Wert-Topf ({@link registerSyncedValue}). */
declare const valuePotBrand: unique symbol;
export type SyncValuePot = string & { readonly [valuePotBrand]: true };

/**
 * Einen Topf-Bezeichner deklarieren — der einzige Weg zu einer {@link SyncPot}.
 *
 * Deklarieren ist noch nicht anmelden: das Verhalten (lesen/schreiben/LWW)
 * kommt mit {@link registerSyncPot}. Wer deklariert und nie anmeldet, wird vom
 * Deploy-Gate rot gemacht — der Übersetzer kann eine Anmeldung, die erst zur
 * LAUFZEIT in `init*Sync()` geschieht, nicht verlangen. Das ist die eine Naht,
 * die hier bleibt, und sie ist gemessen abgedeckt statt verschwiegen (**P14**).
 */
export function definePot<T>(name: string): SyncPot<T> {
  return name as SyncPot<T>;
}

/** Wie {@link definePot}, für einen Einzel-Wert-Topf. */
export function defineValuePot(name: string): SyncValuePot {
  return name as SyncValuePot;
}


/**
 * Ein Topf (eine Datenart) am Verteiler. Die Engine übernimmt zentral: LWW über
 * `updatedAtOf`, Lösch-Notizen, Historie, Voll-/Delta-Antworten, UI-Events.
 * Der Topf liefert nur die Speicher-Anbindung (lesen/schreiben) und optionale
 * Haken für seine Sonderfälle.
 */
export interface SyncPotSpec<T = unknown> {
  /** Stabiler Topf-Bezeichner (Wire + Lösch-Notizen-Pot), aus {@link definePot}. */
  pot: SyncPot<T>;
  idOf(item: T): string;
  /** ISO-Zeitstempel der letzten ECHTEN Änderung; ''/fehlend zählt als Epoche. */
  updatedAtOf(item: T): string;
  /**
   * LWW-Schreiben OHNE Re-Broadcast. True, wenn der Eintrag übernommen wurde.
   * `ctx.live` unterscheidet eine Live-Einzeländerung (true) vom Voll-/Delta-
   * Backfill (false) — z.B. bumpt der Chat-Spiegel die Vorschau nur live.
   */
  applyUpsert(item: T, ctx: SyncApplyContext): boolean | Promise<boolean>;
  /** Lokales Entfernen OHNE Re-Broadcast. True, wenn etwas wegfiel. */
  applyRemove(id: string): boolean;
  /** Aktueller Voll-Stand (für Antworten/Sicherung); darf deckeln/filtern. */
  readState(): T[];
  /**
   * 7137: a removed entry of this pot never comes back — a removal is not
   * weighed against the entry's stamp (the pot need not be read for it).
   */
  removalFinal?: boolean;
  /**
   * 7137: after a full state's deletion notes were merged: take out what they
   * cover, and say which ids went. For a pot whose `readState()` is only a
   * part of what lies here (the chat mirror's newest 50 per room).
   */
  pruneNoted?(): string[];
  /** Prüf-Haken: false → Fern-Eintrag verwerfen (z.B. Selbst-Zertifizierung). */
  accept?(item: T, fromDeviceId: string): boolean | Promise<boolean>;
  /** Nach-Abgleich-Haken: NUR für wirklich übernommene Fern-Änderungen. */
  afterApply?(applied: T[], removedIds: string[]): void;
  /**
   * Ein Geschwistergerät hat gerade seinen Voll-/Delta-Stand ABGEHOLT — der
   * Haken läuft direkt nach der Antwort (1461, `11 Circle Module.md` 11.37).
   *
   * Für Töpfe, deren Stand die großen Bytes NICHT tragen kann: `readState()`
   * wird synchron gebaut, ein Medien-Speicher antwortet asynchron. Was dort
   * fehlt, muss live hinterher — und live erreicht nur, wer online ist. Genau
   * das weiß man hier: wer eben gefragt hat, ist da. Ein anderer verlässlicher
   * Zeitpunkt existiert nicht (`afterApply` läuft nur, wenn wirklich etwas
   * Neues hereinkam, ein Treffen ohne Neuigkeiten löst ihn nie aus).
   *
   * Der Haken darf die Antwort nicht aufhalten und nichts an ihr ändern: sie
   * ist zu diesem Zeitpunkt schon draußen.
   */
  afterStateSent?(peerId: string): void;
  /** True → diese Änderung nur live senden, nicht in die Outbox (große Bytes). */
  volatileItem?(item: T): boolean;
}

/** Kontext einer eingehenden Änderung: Live-Einzeländerung oder Backfill-Stand. */
export interface SyncApplyContext {
  live: boolean;
}

/** Ein synchronisierter Einzel-Wert (Singleton) — z.B. eigenes Profil, Einstellung. */
export interface SyncedValueSpec {
  /** Stabiler Topf-Bezeichner, aus {@link defineValuePot}. */
  pot: SyncValuePot;
  /** Aktueller Wert (JSON-serialisierbar) oder null, wenn nicht gesetzt. */
  read(): unknown;
  /**
   * Wert lokal übernehmen — OHNE erneut zu broadcasten (Schleifen-Schutz).
   * May return `false` = not stored on this device (store full/blocked): the
   * engine then neither stamps nor acknowledges it, and the value comes again
   * with the next sync. `true`/no return = taken.
   */
  apply(value: unknown): boolean | void;
  /**
   * localStorage-Schlüssel des LWW-Änderungs-Stempels (echter ÄNDERUNGS-Zeitpunkt,
   * nie der Abgleich-Zeitpunkt). Default: `aregoland_sync_at_<pot>`. Bestehende
   * Stempel-Schlüssel (eigenes Profil, Einstellungen) bleiben so erhalten.
   */
  atKey?: LocalKey;
  /** DOM-Events, die eine lokale Änderung anzeigen → lösen einen Broadcast aus. */
  changeEvents?: string[];
  /** 'lww' (Standard) oder 'oldest' (ältester `createdAt` gewinnt, Konto-Schlüssel). */
  merge?: "lww" | "oldest";
  /** Für merge:'oldest' — createdAt (ISO) aus dem Wert lesen. */
  createdAtOf?(value: unknown): string;
  /** Haken nach übernommenem Fern-Wert. */
  afterApply?(value: unknown): void;
  /**
   * Prüf-Haken VOR dem Merge (2941cq): `false` = entschieden nicht übernommen,
   * gleich welcher Stempel. Für Werte, die nur unter einer Bedingung ersetzt
   * werden dürfen (`account_proof_fp`).
   */
  accept?(value: unknown): boolean | Promise<boolean>;
}

const pots = new Map<string, SyncPotSpec<any>>();
const values = new Map<string, SyncedValueSpec>();

/**
 * Nest-Sende-Filter auf Topf-Ebene (Aufgabe 577a): true → dieser Topf bleibt
 * LOKAL und wird weder in Zustands-Antworten (Voll/Delta) ausgeliefert noch als
 * Einzel-Änderung gesendet (Letzteres setzt die Nest-Schicht zusätzlich als
 * `nestEmitGate` am Transport). Gesetzt von `nest-placement-sync.ts`
 * (`only-this` hält Menschen/Alltag lokal).
 */
let potEmitSuppressed: ((pot: string) => boolean) | null = null;

export function setPotEmitFilter(filter: (pot: string) => boolean): void {
  potEmitSuppressed = filter;
}

function isPotSuppressed(pot: string): boolean {
  if (!potEmitSuppressed) return false;
  try { return potEmitSuppressed(pot); } catch { return false; }
}

/**
 * 3301 (H5b): the ITEM-level counterpart — an entry that stays on this device
 * whatever pot it lies in. A hidden identity's tagged data (its conversations,
 * its call log rows, its Häuser) never travel to the person's other devices by
 * themselves (2.7.4, CEO 3301ag). The identities layer knows what is hidden
 * (`identities/hidden-identities.ts`); the engine asks it ONCE per send or
 * answer and gets a matcher over an entry's id and content — or `null` while
 * nothing is hidden (then nothing is checked at all).
 *
 * Applied at every exit to the person's devices: a live change, a resend, a
 * removal, the full and the delta answer, and the Nest hub's export. The change
 * is still written into the history: when the identity is shown again, its
 * entries are announced afresh (`announcePotItemsWhere`).
 *
 * Asked directly, not set at boot: a forgotten wiring would send what hidden
 * keeps. Which deletion notes then travel is the core's (5985v,
 * `sync-tombstone-travel.ts`).
 */
/** The matcher for one send/answer, or null when every entry may travel. */
function homeMatcher(): ((pot: string, id: string, item?: unknown) => boolean) | null {
  let m: ((text: string) => boolean) | null;
  try { m = hiddenItemMatcher(); } catch { return null; }
  if (!m) return null;
  const match = m;
  // 4928an: an id as its text — a pot may hand a number (the contacts do), and
  // the matcher reads text; before, a number made it throw and the whole state failed.
  return (_pot, id, item) => match(String(id)) || (item !== undefined && match(serialize(item)));
}

/**
 * Geht der Inhalt dieses Topfs von DIESEM Gerät an die eigenen weiteren Geräte?
 *
 * ZWEI GRÜNDE, AUS DENEN ER ES NICHT TUT, und beide sind still: Der Topf ist
 * hier gar nicht angemeldet — dann kehrt {@link syncUpsert} oben um, und die
 * Änderung reist nie (das ist die Sorte Ausfall, die Card 0.56 gezählt hat).
 * Oder die Nest-Wahl dieses Geräts drückt ihn (`only-this`, „Bleibt nur auf
 * diesem Gerät") — dann ist es kein Ausfall, sondern der ausdrückliche Wille
 * des Menschen, und er gilt genauso.
 *
 * GEFRAGT WIRD DAS VON DER QUITTUNG (1818): ein Absender hört beim ersten Beleg
 * auf zu senden und überlässt die übrigen Geräte des Empfängers dessen eigenem
 * Abgleich — er darf das aber nur, wenn dieser Abgleich für diesen Topf
 * überhaupt stattfindet. Die Antwort kann nur DIESES Gerät geben; von außen
 * sieht man sie nicht. Sie steht hier und nicht bei der Nest-Schicht, weil beide
 * Gründe hier zusammenlaufen — eine Antwort, die nur den zweiten kennte, wäre
 * für die Hälfte der Fälle falsch (**A20**).
 */
export function potTravels<T>(pot: SyncPot<T>): boolean {
  return pots.has(pot) && !isPotSuppressed(pot);
}

export function registerSyncPot<T>(spec: SyncPotSpec<T>): void {
  pots.set(spec.pot, spec as SyncPotSpec<any>);
}

export function registerSyncedValue(spec: SyncedValueSpec): void {
  values.set(spec.pot, spec);
  if (engineWired) wireValueSpec(spec);
}

/**
 * Bequem-Helfer für den Standard-Fall: die Datenart liegt als JSON-Array unter
 * EINEM localStorage-Schlüssel, Einträge tragen `id` + `updatedAt`. Deckt den
 * Großteil der Töpfe ab — eine neue Kachel registriert sich mit dieser einen
 * Zeile und wird automatisch überall gespiegelt.
 */
export function registerJsonArrayPot<T extends Record<string, any>>(cfg: {
  pot: SyncPot<T>;
  /** Der Speicher-Schlüssel des Topfes — deklariert mit `travels: "pot"` (1685). */
  storageKey: LocalKey;
  idOf?: (item: T) => string;
  updatedAtOf?: (item: T) => string;
  /** DOM-Event(e) nach jeder übernommenen Fern-Änderung (UI-Refresh). */
  changeEvents?: string[];
  accept?: (item: T, fromDeviceId: string) => boolean | Promise<boolean>;
  afterApply?: (applied: T[], removedIds: string[]) => void;
}): void {
  const idOf = cfg.idOf ?? ((item: T) => String(item.id ?? ""));
  const updatedAtOf = cfg.updatedAtOf ?? ((item: T) => String(item.updatedAt ?? ""));
  // Lesen über `readLocal`: sieht auch den Stand, den der Speicher gerade
  // abgelehnt hat (Nachhol-Brett, 1445). Was nicht abgelegt werden konnte,
  // verschwindet damit nicht schon vor den Augen des Nutzers — es bleibt diese
  // Sitzung über da und wird weiter versucht (**P16**).
  const read = (): T[] => readLocalList<T>(cfg.storageKey);
  // Ehrlich schreiben: `false` heißt, der Bestand liegt NICHT so, wie der
  // Aufrufer gleich behaupten würde. Der Rückgabewert wandert bis in
  // `applyUpsert`/`applyRemove` durch — ein nicht geschriebener Fern-Eintrag
  // darf weder als übernommen quittiert noch in die Historie geschrieben
  // werden (sonst hält dieses Gerät ihn für vorhanden und verteilt ihn weiter).
  const write = (items: T[]): boolean => writeLocal(cfg.storageKey, JSON.stringify(items));
  const notify = (): void => {
    if (typeof window === "undefined") return;
    for (const name of cfg.changeEvents ?? []) {
      try { window.dispatchEvent(new Event(name)); } catch { /* noop */ }
    }
  };
  registerSyncPot<T>({
    pot: cfg.pot,
    idOf,
    updatedAtOf,
    applyUpsert(item) {
      const id = idOf(item);
      if (!id) return false;
      const all = read();
      const idx = all.findIndex((x) => idOf(x) === id);
      if (idx >= 0) {
        // 5985g: newer wins, a tie keeps what is here — the core's (`potKeepsOwn`).
        if (potKeepsOwn(tsMs(updatedAtOf(all[idx])), tsMs(updatedAtOf(item)))) {
          // 2912x: an entry without a stamp on both sides can never take a
          // remote edit — say so instead of declining silently.
          if (!updatedAtOf(item)) logDiag("sync", "declined: no updatedAt", `pot=${cfg.pot} id=${id}`);
          return false;
        }
        all[idx] = item;
      } else {
        all.push(item);
      }
      if (!write(all)) return false; // Speicher voll → nichts übernommen
      notify();
      return true;
    },
    applyRemove(id) {
      const all = read();
      const next = all.filter((x) => idOf(x) !== id);
      if (next.length === all.length) return false;
      if (!write(next)) return false; // Eintrag liegt weiterhin da
      notify();
      return true;
    },
    readState: read,
    accept: cfg.accept,
    afterApply: cfg.afterApply,
  });
}

// ── Änderungs-Historie (Delta-Grundlage) ─────────────────────────────────────
//
// 4928c: the history's rules live in the core's account card (part `sync`,
// start module, over the sync engine's own `transport/sync/history.rs`):
// the rows (newest change per entry, its sequence, the sender's change time
// clamped, the writer's name, a deletion's time), the cap of 4,000 rows cut
// to 3,000 with the horizon behind them, the condensed change times of the
// dropped rows (1708ao), changedAt (1708z), the write-behind of 3660 with the
// wiped-store forget, and the watermarks per sibling. What stays here: the
// two-second timer and the page events that flush it.

const HISTORY_KEY = localKey("aregoland_sync_history_v1", {
  stays: "transport",
  why: "Änderungs-Historie und Horizont als Grundlage für Deltas an die Geschwister-Geräte.",
});
/** Merker „bis zu welcher Sequenz habe ich von Peer X schon alles" (pro Geräte-ID). */
const PEER_SEQ_KEY = localKey("aregoland_sync_peer_seq", {
  stays: "transport",
  why: "Zeiger je Geschwister-Gerät, bis wohin schon alles abgeholt ist.",
});
const CONDENSED_KEY = localKey("aregoland_sync_history_condensed", {
  stays: "transport",
  why: "Änderungs-Zeitpunkte der Einträge, deren Historien-Zeile weggeräumt wurde — damit Altes beim Neuverbinden alt bleibt.",
});
// Read and written by the core; the doors are answered here.
void HISTORY_KEY;
/** The history's door key, for a reader that only looks (the test-device scenario `connection.sync-history`). */
export { HISTORY_KEY as SYNC_HISTORY_KEY };
void PEER_SEQ_KEY;
void CONDENSED_KEY;

function historyAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

function historyAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { sync: action });
}

/** One row newer than the asked sequence: `c` = when it was made, `d` = its deletion time. */
interface HistoryRow {
  pot: string;
  id: string;
  c: number;
  d: number | null;
  /** The writer's device name, as stored. */
  o?: string;
}

interface HistorySince {
  seq: number;
  start: number;
  /** `since` null or below the horizon: the full state answers. */
  full: boolean;
  rows: HistoryRow[];
}

/** The rows newer than `since` (as the request carried it). */
function historySince(since: unknown): HistorySince {
  if (since === undefined) return historyAsk<HistorySince>({ q: "historySince" });
  // JSON has no NaN or Infinity: those travel as their names (the core reads them as JavaScript's Number does).
  const carried = typeof since === "number" && !Number.isFinite(since) ? String(since) : since;
  return historyAsk<HistorySince>({ q: "historySince", since: carried });
}

/**
 * 3660: the history is written a moment later, once for everything that came
 * meanwhile — not once per change (the core keeps it in memory meanwhile;
 * every reader asks it there). The page going away writes at once.
 */
const HISTORY_SAVE_DELAY_MS = 2000;
let historySaveTimer: ReturnType<typeof setTimeout> | null = null;

/** Write a waiting history now (page going away; tests). */
export function flushSyncHistory(): void {
  if (historySaveTimer) { clearTimeout(historySaveTimer); historySaveTimer = null; }
  historyAct<null>({ op: "historyFlush" });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushSyncHistory);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushSyncHistory();
  });
}

/** The core said a history write now waits: arm the two-second timer (once). */
function armHistoryWrite(): void {
  if (historySaveTimer) return;
  historySaveTimer = setTimeout(flushSyncHistory, HISTORY_SAVE_DELAY_MS);
  (historySaveTimer as { unref?: () => void }).unref?.();
}

/**
 * 2757: the way back (0.1.72) — rows chosen after all are fetched again from
 * every sibling. Dropping the watermarks makes the next request to each
 * sibling „since never", now and at the next meeting with one that is not
 * reachable at this moment; the receiver lets in what the widened choice
 * allows and declines what is already here (LWW). Then ask the reachable ones
 * at once instead of waiting for the heal tick.
 */
export function fetchAgainAfterRestoreChoice(): void {
  // Dropping always succeeds — a full storage cannot leave the old watermarks in place.
  historyAct<null>({ op: "peerSeqDrop" });
  try { getDeviceSync().resumeAfterRestoreChoice(); } catch { /* sync not started yet */ }
}

// ── Schreibseite (lokale Änderungen) ──────────────────────────────────────────

function nowIso(): string {
  return new Date().toISOString();
}

function tsMs(iso?: string): number {
  return iso ? Date.parse(iso) || 0 : 0;
}

// ── Nicht angemeldeter Topf: laut statt still ────────────────────────────────

/** Schon gemeldete `<fn>|<pot>`-Paare — laut ja, Dauergeschrei nein. */
// 4928g: the write side's rules are the core's (card 4 part `sync`): the line
// for an unregistered pot (once per call and pot), what an upsert, a resend
// and a removal note, record and send, and a value pot's stamp. What stays
// here: the pots' callbacks (id, stamp, volatile, hidden match) and the send.

function missingPot(fn: string, pot: string): void {
  const line = historyAct<string | null>({ op: "missing", call: fn, pot: String(pot) });
  if (line) console.error(line);
}

interface UpsertPlan { send: boolean; notes?: boolean; arm?: boolean; updatedAt?: string; at?: number; ts?: string; vol?: boolean }

function announceUpsert<T>(spec: SyncPotSpec<T>, pot: string, item: T, resend: boolean): void {
  const id = spec.idOf(item);
  const plan = historyAct<UpsertPlan>({
    op: "upsert", pot, id: coreId(id), stamp: id ? spec.updatedAtOf(item) || "" : "",
    hidden: !!id && !!homeMatcher()?.(pot, id, item), vol: !!id && !resend && !!spec.volatileItem?.(item),
    origin: getOwnDeviceName(), resend,
  });
  if (plan.notes) tombstonesChangedByCore();
  if (plan.arm) armHistoryWrite();
  if (!plan.send) return;
  const event: DeviceSyncEvent = {
    type: "sync_change",
    pot,
    op: "upsert",
    id,
    item,
    updatedAt: plan.updatedAt!,
    at: plan.at!,
    origin: getOwnDeviceName(),
    ts: plan.ts!,
  };
  if (plan.vol) (event as { vol?: boolean }).vol = true;
  getDeviceSync().broadcast(event).catch(() => {});
}

/**
 * An own entry is announced to the sibling devices only when it changed since
 * this device last announced it (5289e, battery).
 *
 * WHY. Two pots announced this device's own entry at EVERY start — the account
 * device entry (`account-devices.ts`) and the Nest placement
 * (`nest/nest-placement-sync.ts`) — even when nothing in it had changed. Each
 * announce is an outbox entry, and an outbox entry wakes every own sibling at
 * once and then drives the heal tick's knocks (30 s, 1 min, 2 min … 30 min,
 * `device-sync.ts`) until a sibling acknowledges it. A phone that a push brings
 * up from a killed process starts its WebView fresh, so every such start woke
 * the other devices, and the PC app's web part, which reloads on every update,
 * did the same to the phone: Support #307 (24.11.) shows the PC knocking the
 * phone on that curve all day, two `sync_change` (`account_device`,
 * `nest_placement`) at each of its starts. 3390 already dropped the second
 * announce within one run; this keeps the mark across starts.
 *
 * WHAT IS KEPT. Only a short fingerprint of the entry as last announced (FNV-1a
 * over its JSON) — no content. A changed entry (a new key, a new name, a new
 * placement) differs and goes out as before. A sibling that never got the
 * entry still gets it: the announce stays in the outbox until one sibling
 * acknowledges it, and every meeting's state answer (`readState`) carries the
 * own entry to the rest.
 */

const announcedKey = localKeyFamily("aregoland_announced_own_", {
  stays: "marker",
  why: "Fingerabdruck des zuletzt angekündigten eigenen Eintrags: unverändert geht er beim Start nicht noch einmal an die anderen Geräte.",
});

/**
 * Is `entry` (the own entry of `pot`, as JSON) new since the last announce of
 * this device? `true` marks it announced — the caller sends it then.
 */
export function shouldAnnounceOwn(pot: string, entry: string): boolean {
  const key = announcedKey(pot);
  // 5985g: the change mark and the decision are the core's (`announceMark`).
  const { send, mark } = announceMark(entry, readLocal(key));
  if (!send) return false;
  writeLocal(key, mark);
  return true;
}

export function syncUpsert<T>(pot: SyncPot<T>, item: T): void {
  const spec = pots.get(pot);
  if (!spec) return missingPot("syncUpsert", pot);
  announceUpsert(spec, pot, item, false);
}

/** The same again, no change: no note, no history row, the old change time — and volatile. */
export function syncResend<T>(pot: SyncPot<T>, item: T): void {
  const spec = pots.get(pot);
  if (!spec) return missingPot("syncResend", pot);
  announceUpsert(spec, pot, item, true);
}

export function syncRemove(pot: SyncPot<unknown>, id: string, deletedAtMs: number = Date.now()): void {
  if (!pots.get(pot)) return missingPot("syncRemove", pot);
  announceRemoves(pot, [id], deletedAtMs, false);
}

/**
 * 7137: `live: false` — noted and in the history (so the next delta and the
 * Nest carry them), but no packet per id: for many ids whose siblings already
 * hear of it by one removal (a cleared conversation).
 */
export function syncRemoveMany(pot: SyncPot<unknown>, ids: readonly string[], deletedAtMs: number = Date.now(), opts?: { live?: boolean }): void {
  if (!pots.get(pot)) return missingPot("syncRemoveMany", pot);
  announceRemoves(pot, ids, deletedAtMs, true, opts?.live === false);
}

function announceRemoves(pot: string, ids: readonly unknown[], deletedAtMs: number, many: boolean, quiet = false): void {
  const home = homeMatcher();
  const given = ids.map((id) => (id ? String(id) : ""));
  const plan = historyAct<{ sends: { id: string; updatedAt: string; ts: string }[]; notes: boolean; arm: boolean }>({
    op: "remove", pot, ids: given, many, origin: getOwnDeviceName(),
    // JSON has no NaN or Infinity: those travel as their names (the core removes nothing then).
    at: Number.isFinite(deletedAtMs) ? deletedAtMs : String(deletedAtMs),
    hidden: given.map((id) => quiet || (!!id && !!home?.(pot, id))),
  });
  if (plan.notes) tombstonesChangedByCore();
  if (plan.arm) armHistoryWrite();
  for (const s of plan.sends) {
    getDeviceSync()
      .broadcast({ type: "sync_change", pot, op: "remove", id: s.id, updatedAt: s.updatedAt, origin: getOwnDeviceName(), ts: s.ts })
      .catch(() => {});
  }
}

export function syncValueChanged(pot: SyncValuePot): void {
  const spec = values.get(pot);
  if (!spec) return missingPot("syncValueChanged", pot);
  const value = spec.read();
  // The stamp first, then the send (1409b, P16) — the core's.
  const plan = historyAct<{ send: boolean; updatedAt?: string }>({ op: "valueSend", pot, key: valueAtKey(spec), ser: serialize(value) });
  if (!plan.send) return;
  syncUpsert(pot as unknown as SyncPot<ValueItem>, { id: VALUE_ID, value, updatedAt: plan.updatedAt! });
}

export function snapshotPots(): Map<string, Map<string, string>> {
  const snap = new Map<string, Map<string, string>>();
  for (const [pot, spec] of values) {
    snap.set(pot, new Map([[VALUE_ID, serialize(spec.read())]]));
  }
  for (const [pot, spec] of pots) {
    if (values.has(pot)) continue;
    const items = new Map<string, string>();
    try {
      for (const item of spec.readState()) {
        const id = spec.idOf(item);
        if (id) items.set(id, serialize(item));
      }
    } catch { /* a pot that cannot read now counts as empty */ }
    snap.set(pot, items);
  }
  return snap;
}

/**
 * 3301 (H5d): announce what a bulk write changed since `before` — each new or
 * changed item as an ordinary change (history + send), so it travels to the
 * person's other devices like one made by hand, in the delta as well as live.
 *
 * A merged item the person had DELETED here (a tombstone not older than the
 * item) stays deleted: it is taken out again and not announced — a stand put
 * away before the deletion must not bring it back. A value pot goes through
 * {@link syncValueChanged} (its stamp and its echo guard).
 */
export function announcePotChanges(before: Map<string, Map<string, string>>): { announced: number; keptDeleted: number } {
  let announced = 0;
  let keptDeleted = 0;
  // What is announced is the core's (4928g, `announcePlan`); here the pots are read.
  const asked: { spec: SyncedValueSpec | SyncPotSpec<unknown>; items: unknown[] | null }[] = [];
  const plan: { pot: string; value: boolean; rows: [string | null, number, number][] }[] = [];
  const was = (map: Map<string, string> | undefined, id: string, ser: string): number => (!map?.has(id) ? 0 : map.get(id) === ser ? 2 : 1);
  for (const [pot, spec] of values) {
    asked.push({ spec, items: null });
    plan.push({ pot, value: true, rows: [[VALUE_ID, was(before.get(pot), VALUE_ID, serialize(spec.read())), 0]] });
  }
  for (const [pot, spec] of pots) {
    if (values.has(pot)) continue;
    const had = before.get(pot);
    let items: unknown[];
    try { items = spec.readState(); } catch { continue; }
    asked.push({ spec, items });
    plan.push({
      pot, value: false,
      rows: items.map((item) => {
        const id = spec.idOf(item);
        return [coreId(id), id ? was(had, id, serialize(item)) : 0, id ? tsMs(spec.updatedAtOf(item)) : 0];
      }),
    });
  }
  const verdicts = historyAsk<string[][]>({ q: "announcePlan", pots: plan });
  asked.forEach(({ spec, items }, p) => {
    verdicts[p].forEach((v, i) => {
      if (v === "value") { syncValueChanged((spec as SyncedValueSpec).pot); announced++; return; }
      const pot = spec as SyncPotSpec<unknown>;
      if (v === "keep") { if (pot.applyRemove(pot.idOf(items![i]))) keptDeleted++; return; }
      if (v === "send") { syncUpsert(plan[p].pot as SyncPot<unknown>, items![i]); announced++; }
    });
  });
  return { announced, keptDeleted };
}

export function announcePotItemsWhere(match: (text: string) => boolean): number {
  let announced = 0;
  for (const [pot, spec] of pots) {
    if (values.has(pot)) continue;
    let items: unknown[];
    try { items = spec.readState(); } catch { continue; }
    for (const item of items) {
      const id = spec.idOf(item);
      if (!id || !(match(id) || match(serialize(item)))) continue;
      syncUpsert(pot as SyncPot<unknown>, item);
      announced++;
    }
  }
  return announced;
}

// ── Wert-Töpfe (Singletons) — intern als Topf mit fester ID ──────────────────

const VALUE_ID = "v";

interface ValueItem {
  id: string;
  value: unknown;
  updatedAt: string;
}

/**
 * Der Stempel-Schlüssel, wenn ein Wert-Topf keinen eigenen mitbringt. Er reist
 * nicht selbst: der Wert reist, der Stempel ist die Buchhaltung dieses Geräts,
 * wann es ihn zuletzt geändert oder übernommen hat (1685).
 */
const defaultValueAtKey = localKeyFamily("aregoland_sync_at_", {
  stays: "transport",
  why: "Änderungs-Stempel eines Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers.",
});

function valueAtKey(spec: SyncedValueSpec): LocalKey {
  return spec.atKey ?? defaultValueAtKey(spec.pot);
}

/**
 * Der Aenderungs-Stempel des Wert-Topfs, als Zahl fuer den Kern.
 *
 * Ueber `readLocal`, nicht direkt am `localStorage` (1409b/1409n): sonst sieht
 * diese Stelle den Stempel nicht, den der Speicher gerade abgelehnt hat und der
 * auf dem Nachhol-Brett liegt. The core reads and writes the stamp itself
 * (through the same door); it gets the stamp's time from here because a
 * sibling's stamp may be any text `Date.parse` reads.
 */
function valueAtMs(spec: SyncedValueSpec): number {
  return tsMs(readLocal(valueAtKey(spec)) ?? "");
}

function serialize(value: unknown): string {
  try { return JSON.stringify(value ?? null); } catch { return "null"; }
}

/** Wert-Spec als Topf-Spec einhängen (LWW über den eigenen Änderungs-Stempel; 4928g: the core decides). */
function potSpecForValue(spec: SyncedValueSpec): SyncPotSpec<ValueItem> {
  const key = valueAtKey(spec);
  return {
    // Die einzige erlaubte Umdeutung im Haus: ein Wert-Topf IST intern ein
    // gewöhnlicher Topf mit fester ID. Beide Marken sind derselbe Text — die
    // Trennung besteht nur, damit ein Aufrufer die beiden Anmelde-Wege nicht
    // verwechselt. Sie hier aufzulösen ist die Aufgabe dieser Funktion.
    pot: spec.pot as unknown as SyncPot<ValueItem>,
    idOf: () => VALUE_ID,
    updatedAtOf: (item) => item.updatedAt ?? "",
    ...(spec.accept ? { accept: (item: ValueItem) => spec.accept!(item?.value) } : {}),
    applyUpsert(item) {
      const has = !!item && item.value !== undefined;
      const oldest = spec.merge === "oldest";
      const cur = has ? spec.read() : null;
      const take = historyAct<{ take: boolean; deferred?: boolean }>({
        op: "valueTake", pot: spec.pot, key, has, oldest, cur: cur != null,
        curAt: oldest && cur != null ? tsMs(spec.createdAtOf?.(cur) ?? "") : 0,
        incAt: oldest && has ? tsMs(spec.createdAtOf?.(item.value) ?? "") : 0,
        stampMs: has && !oldest ? valueAtMs(spec) : 0,
        incTs: has ? tsMs(item.updatedAt) : 0,
        refused: has && !oldest && cur != null && !!localWriteFailure(key),
        ser: has ? serialize(item.value) : "",
      });
      if (!take.take) {
        if (take.deferred) valueDeferrals += 1;
        return false;
      }
      const ok = spec.apply(item.value) !== false;
      const done = historyAct<{ deferred: boolean }>({
        op: "valueTaken", pot: spec.pot, key, ok, stampMs: ok ? valueAtMs(spec) : 0,
        updatedAt: item.updatedAt || "", incTs: tsMs(item.updatedAt),
      });
      if (done.deferred) {
        valueDeferrals += 1;
        return false;
      }
      spec.afterApply?.(item.value);
      return true;
    },
    applyRemove: () => false, // Werte werden nicht gelöscht, nur überschrieben
    readState() {
      const value = spec.read();
      const at = historyAsk<string | null>({ q: "valueRow", key, empty: value == null });
      if (at === null) return [];
      return [{ id: VALUE_ID, value: value == null ? null : value, updatedAt: at }];
    },
  };
}

/**
 * Wie oft ein Wert-Topf eine Fern-Änderung zurückgestellt hat, weil sein Stempel
 * nicht liegt (siehe `applyUpsert` oben). Das ist kein „älter, darum nicht" —
 * der Wert kommt beim nächsten Abgleich wieder, und das darf der Merker nicht
 * vorwegnehmen ({@link applyIncomingEntry}).
 */
let valueDeferrals = 0;

/**
 * Ein Topf kann einen Fern-Eintrag JETZT nicht übernehmen, soll ihn aber
 * wiederbekommen — nicht „abgewiesen", sondern „noch nicht" (1730t). Er ruft
 * das und gibt `false` zurück; {@link applyIncomingEntry} zählt ihn dann als
 * `missed`, der Merker bleibt stehen, und der nächste Abgleich bringt den
 * Eintrag erneut. Derselbe Zähler wie beim Wert-Topf oben — es ist dieselbe
 * Aussage.
 *
 * Nur für einen Grund, der sich von selbst auflöst (ein Ja, das noch unterwegs
 * ist, eine Stufe, die das Gerät noch nicht gelernt hat). Ein Eintrag, der nie
 * passen wird, ist `false` ohne diesen Ruf — sonst fragte das Gerät ihn ewig neu.
 */
export function deferIncomingEntry(): void {
  valueDeferrals += 1;
}

function wireValueSpec(spec: SyncedValueSpec): void {
  if (!pots.has(spec.pot)) registerSyncPot(potSpecForValue(spec));
  // Aktuellen Stand als „zuletzt gesendet" merken, damit ein unbeteiligtes
  // Change-Event ohne echte Wert-Änderung nicht sendet.
  historyAct<null>({ op: "valueWire", pot: spec.pot, key: valueAtKey(spec), ser: serialize(spec.read()) });
  if (typeof window !== "undefined") {
    for (const name of spec.changeEvents ?? []) {
      window.addEventListener(name, () => syncValueChanged(spec.pot));
    }
  }
}

// ── Empfangsseite ─────────────────────────────────────────────────────────────

/**
 * „Übernommen" nur glauben, wenn dabei nichts am Speicher gescheitert ist
 * (1445).
 *
 * Ein Topf schreibt in seinen eigenen Speicher und meldet `true`. Ist der
 * Speicher voll, ging der Schreibvorgang ins Leere — und das `true` war eine
 * Behauptung: dieses Gerät verbuchte den Eintrag in seiner Historie, obwohl er
 * nirgends liegt. Gemessen wurde das am Tagebuch, wo
 * `applyIncomingDiaryEntry` genau so `true` meldete.
 *
 * Statt in ~45 Töpfen je einen Rückgabewert nachzuziehen (und beim nächsten
 * neuen Topf wieder daran zu denken — das wäre ein Schalter und kein Schutz,
 * **S12**), wird hier EINMAL gefragt: Wurde WÄHREND dieses Vorgangs irgendein
 * Schreibvorgang abgelehnt? Dann gilt er als nicht übernommen. Der Eintrag
 * kommt beim nächsten Abgleich wieder — die harmlose Richtung.
 */
async function applyIncomingUpsert(pot: string, item: unknown, fromDeviceId: string, origin: string, live: boolean, changedAtMs?: number): Promise<boolean> {
  return (await applyIncomingEntry(pot, item, fromDeviceId, origin, live, changedAtMs)) === "applied";
}

/**
 * Was aus einer Fern-Änderung geworden ist — die Unterscheidung, an der der
 * Merker hängt (1708).
 *
 * - `applied`: liegt jetzt hier.
 * - `declined`: ENTSCHIEDEN nicht übernommen — der eigene Stand ist neuer oder
 *   gleich, eine Lösch-Notiz verdeckt ihn, der Prüf-Haken weist ihn ab, er hat
 *   keine Kennung. Kommt derselbe Eintrag wieder, fällt dieselbe Entscheidung;
 *   darüber hinweg darf der Merker vorrücken.
 * - `missed`: NICHT angekommen, obwohl er gewollt war — dieses Gerät kennt den
 *   Topf nicht (anderer App-Stand) oder der Speicher hat abgelehnt. Nach einem
 *   Update oder mit freiem Platz würde er übernommen. Der Merker bleibt darum
 *   stehen, sonst fragte dieses Gerät nur noch „was kam seit X?", und der
 *   Eintrag käme nie wieder (**P16**).
 */
type EntryOutcome = "applied" | "declined" | "missed";

/**
 * 3630f: why the last `missed` was missed — read right after the outcome.
 * „2 nicht übernommen, Merker bleibt" twice in a row (#119, 22.10.) could not
 * say whether the two would ever come in: an unknown pot comes in after the
 * update, a refused write with free space, a deferral when its reason clears.
 */
type MissWhy = "unbekannter Topf" | "Speicher abgelehnt" | "zurückgestellt";
let lastMissWhy: MissWhy = "unbekannter Topf";

/**
 * 4928s: the order of the checks and what an answer means are the core's
 * (card 4 part `sync`, `transport/sync/incoming.rs`): the pots' callbacks
 * are asked here — their id, their stamp, their check, their write — and the
 * core decides. An applied entry's note is cleared (or marked) and its
 * history row recorded in the same core act.
 */
interface Verdict { go?: boolean; outcome?: EntryOutcome; why?: MissWhy | null; arm?: boolean }

function verdict(v: Verdict, notesChanged = false): EntryOutcome {
  if (notesChanged) tombstonesChangedByCore();
  if (v.arm) armHistoryWrite();
  if (v.outcome === "missed" && v.why) lastMissWhy = v.why;
  return v.outcome as EntryOutcome;
}

/** An id as the pot gave it, for the core: its text, `null` for none (the core reads truthiness from it). */
function coreId(id: unknown): string | null {
  return id ? String(id) : null;
}

async function applyIncomingEntry(pot: string, item: unknown, fromDeviceId: string, origin: string, live: boolean, changedAtMs?: number): Promise<EntryOutcome> {
  const spec = pots.get(pot);
  const id = spec ? spec.idOf(item) : null;
  const plan = historyAsk<Verdict>({ q: "entryPlan", pot, known: !!spec, id: coreId(id), ts: spec && id ? tsMs(spec.updatedAtOf(item)) : 0 });
  if (!plan.go || !spec) return verdict(plan);
  const accepted = !spec.accept || !!(await spec.accept(item, fromDeviceId));
  let applied = false;
  let rejected = false;
  let deferred = false;
  if (accepted) {
    const rejectionsBefore = localWriteRejections();
    const deferralsBefore = valueDeferrals;
    applied = !!(await spec.applyUpsert(item, { live }));
    // 7123: a chat text the pot wrote is on its way to the large home; a refusal there comes late.
    await largeWritesSettled();
    rejected = localWriteRejections() !== rejectionsBefore; // liegt nicht wirklich da
    deferred = valueDeferrals !== deferralsBefore;
  }
  const done = historyAct<Verdict>({
    op: "entryDone", pot, id: String(id), origin, accepted, rejected, applied, deferred,
    ...(changedAtMs === undefined ? {} : { changed: changedAtMs }),
  });
  return verdict(done, done.outcome === "applied");
}

function applyIncomingRemove(pot: string, id: string, deletedAtMs: number, origin: string): boolean {
  return applyIncomingRemoval(pot, id, deletedAtMs, origin) === "applied";
}

/** A removal's time: the ms the caller read, or the wire's value as the core reads it at this moment (`clampFutureMs(Number(e.at) || Date.now())`). */
type RemovalAt = number | { rawAt: unknown };

function applyIncomingRemoval(pot: string, id: string, when: RemovalAt, origin: string): EntryOutcome {
  const spec = pots.get(pot);
  const rejectionsBefore = localWriteRejections();
  const at = typeof when === "number" ? { at: when } : when.rawAt === undefined ? {} : { rawAt: when.rawAt };
  const start = historyAct<Verdict & { at?: number }>({ op: "removalStart", pot, known: !!spec, id: coreId(id), ...at, ...(spec && id && !spec.removalFinal ? localStamp(spec, id) : {}) });
  if (!start.go || !spec) return verdict(start);
  const deletedAtMs = start.at!;
  tombstonesChangedByCore();
  const removed = !!spec.applyRemove(id);
  // „Entfernt", während der Speicher ablehnte, heißt der Eintrag liegt noch
  // da — oder die Lösch-Notiz selbst liegt nicht.
  const rejected = localWriteRejections() !== rejectionsBefore;
  return verdict(historyAct<Verdict>({ op: "removalDone", pot, id: String(id), origin, at: deletedAtMs, rejected, removed }));
}

/** 2912x: the local entry's stamp, for the core's „a removal older than the local edit loses". */
function localStamp(spec: SyncPotSpec, id: string): { localTs?: number } {
  let items: unknown[];
  try { items = spec.readState(); } catch { return {}; }
  for (const item of items) {
    if (spec.idOf(item) !== id) continue;
    return { localTs: tsMs(spec.updatedAtOf(item)) };
  }
  return {};
}

/**
 * Lokale Einträge entfernen, die eine (frisch übernommene) fremde Lösch-Notiz
 * verdeckt — Teil des Voll-Stand-Merges (früher `pruneTombstoned*` pro Domäne).
 * Which ones the core says (the notes are its).
 */
function pruneTombstonedLocals(pot: string): string[] {
  const spec = pots.get(pot);
  if (!spec) return [];
  if (spec.pruneNoted) return spec.pruneNoted();
  const all = spec.readState();
  const ids = all.map((item) => spec.idOf(item));
  const covered = historyAsk<number[]>({
    q: "pruneIds", pot,
    items: all.map((item, i) => [coreId(ids[i]) ?? "", ids[i] ? tsMs(spec.updatedAtOf(item)) : 0]),
  });
  const removedIds: string[] = [];
  for (const i of covered) {
    if (spec.applyRemove(ids[i])) removedIds.push(ids[i]);
  }
  return removedIds;
}

// ── Voll-Stand / Delta bauen ──────────────────────────────────────────────────

/**
 * 4928e: which entries go to the siblings and the Nest is the core's (card 4
 * part `sync`): the full state, the delta since a sequence (the history's
 * rows with their pot's entry, a removal only with evidence — 1445), the
 * Nest's export, the reconnect offer. The platform reads its pots (their
 * order, ids, stamps, sizes), asks the identities layer which entries stay on
 * this device (3301 H5b) and the Nest which pots it holds back, and keeps the
 * objects; the core answers positions.
 */
type Home = ReturnType<typeof homeMatcher>;

interface PotRead { pot: string; items: unknown[]; ids: string[] }

/** The pots a state may carry, in their order: not filtered out by the caller, not held back by the Nest. */
function readPots(potFilter?: (pot: string) => boolean): PotRead[] {
  const out: PotRead[] = [];
  for (const [pot, spec] of pots) {
    if (potFilter && !potFilter(pot)) continue;
    if (isPotSuppressed(pot)) continue; // Nest `only-this`: Bestand bleibt lokal
    const items = spec.readState();
    out.push({ pot, items, ids: items.map((item) => spec.idOf(item)) });
  }
  return out;
}

/** Per entry: does it stay on this device (a hidden identity's, by id or content)? */
function homeFlags(p: PotRead, home: Home): boolean[] {
  return p.items.map((item, i) => !!home?.(p.pot, p.ids[i], item));
}

interface FullPick { keep: number[]; changedAt: [string, number][]; origins?: (string | null)[] }

function fullPlan(list: PotRead[], home: Home, opts: { restore?: RestoreFilter | null; needId: boolean; origins: boolean }): { maxSeq: number; pots: FullPick[] } {
  return historyAsk({
    q: "fullPlan",
    ...(opts.restore ? { restore: JSON.stringify(opts.restore) } : {}),
    needId: opts.needId,
    origins: opts.origins,
    pots: list.map((p) => ({ pot: p.pot, ids: p.ids.map(coreId), home: homeFlags(p, home) })),
  });
}

/**
 * Voll-Stand über alle (oder gefilterte) Töpfe — auch Basis der Cloud-Sicherung.
 * `restore` (869) ist die Wahl des Frischlings beim Neuverbinden: abgewählte
 * Gruppen bleiben ganz draußen, zu alte Einträge fallen weg.
 */
export function buildFullState(
  potFilter?: (pot: string) => boolean,
  restore?: RestoreFilter | null,
): SyncStateEvent {
  const state: Record<string, unknown[]> = {};
  const changedAt: Record<string, Record<string, number>> = {};
  const home = homeMatcher();
  const list = readPots(potFilter);
  const plan = fullPlan(list, home, { restore, needId: false, origins: false });
  list.forEach((p, k) => {
    const pick = plan.pots[k];
    if (pick.keep.length) state[p.pot] = pick.keep.map((i) => p.items[i]);
    for (const [id, at] of pick.changedAt) (changedAt[p.pot] ??= {})[id] = at;
  });
  return {
    type: "sync_state",
    full: true,
    maxSeq: plan.maxSeq,
    pots: state,
    changedAt,
    tombstones: travellingTombstones(list.map((p) => p.pot), home),
    ts: nowIso(),
  };
}

/**
 * 869: Das Angebot dieses Geräts — je Topf Anzahl, ungefähre Bytes und die
 * Zeitspanne. NUR Mengen, keine Inhalte und keine IDs: der Frischling zeigt
 * damit „welche Geräte, welche Daten, wie viel", bevor irgendetwas fließt.
 * Nest-gedrückte Töpfe (`only-this`) bleiben draußen — was nicht gesendet
 * würde, darf auch nicht angeboten werden.
 */
export function buildRestoreOffer(): Record<string, { n: number; bytes: number; oldest?: string; newest?: string }> {
  const read: { pot: string; sizes: number[]; ats: string[] }[] = [];
  for (const [pot, spec] of pots) {
    if (isPotSuppressed(pot)) continue;
    let items: unknown[];
    try { items = spec.readState(); } catch { continue; }
    read.push({
      pot,
      sizes: items.map((item) => { try { return JSON.stringify(item)?.length ?? 0; } catch { return 0; /* nicht messbar */ } }),
      ats: items.map((item) => spec.updatedAtOf(item) || ""),
    });
  }
  const offer: Record<string, { n: number; bytes: number; oldest?: string; newest?: string }> = {};
  for (const [pot, entry] of historyAsk<[string, { n: number; bytes: number; oldest?: string; newest?: string }][]>({ q: "restoreOffer", pots: read })) {
    // The members in the order the offer has always had (n, bytes, oldest, newest).
    offer[pot] = { n: entry.n, bytes: entry.bytes, ...(entry.oldest ? { oldest: entry.oldest } : {}), ...(entry.newest ? { newest: entry.newest } : {}) };
  }
  return offer;
}

/**
 * Eine explizite Einzel-Änderung fürs Nest (717 Welle D). Anders als der
 * P2P-Zustand (`sync_state`, rohe Topf-Arrays) trägt jeder Eintrag `id` und
 * `updatedAt` AUSSEN — der Nest-Daemon kennt die Topf-Inhalte nicht
 * (keine Domänen-Logik) und merged rein über (pot, id, updatedAt).
 */
export interface NestChangeEntry {
  pot: string;
  id: string;
  op: "upsert" | "remove";
  updatedAt: string;
  /** GERÄTE-NAME des Schreibers (Anzeige/Historie). */
  origin?: string;
  item?: unknown;
  /** Nur bei op:'remove' — Lösch-Zeitpunkt (Epoch ms). */
  deletedAt?: number;
}

interface DeltaPick { row: number; pot: string; id: string; o?: string; item?: number; c?: number; at?: number }

/** The delta's choice: the rows newer than `since`, matched with what the pots hold (or `full`). */
function deltaPlan(since: unknown, home: Home): { seq: number; full: boolean; picks: DeltaPick[]; touched: string[]; read: Map<string, PotRead> } {
  const h = historySince(since);
  const read = new Map<string, PotRead>();
  if (h.full) return { seq: h.seq, full: true, picks: [], touched: [], read };
  const rowHome: boolean[] = [];
  for (const row of h.rows) {
    const spec = pots.get(row.pot);
    const counts = !!spec && !isPotSuppressed(row.pot);
    rowHome.push(counts && !!home?.(row.pot, row.id));
    if (counts && !read.has(row.pot)) {
      const items = spec!.readState();
      read.set(row.pot, { pot: row.pot, items, ids: items.map((item) => spec!.idOf(item)) });
    }
  }
  const potsIn: Record<string, { ids: (string | null)[]; home: boolean[] }> = {};
  for (const [pot, p] of read) {
    potsIn[pot] = { ids: p.ids.map((id) => (typeof id === "string" ? id : null)), home: homeFlags(p, home) };
  }
  const carried = typeof since === "number" && !Number.isFinite(since) ? String(since) : since;
  const plan = historyAsk<{ seq: number; full: boolean; picks: DeltaPick[]; touched: string[] }>({
    q: "deltaPlan", pots: potsIn, rowHome, ...(since === undefined ? {} : { since: carried }),
  });
  return { ...plan, read };
}

export function exportChangesSince(since: number | null): {
  maxSeq: number;
  full: boolean;
  changes: NestChangeEntry[];
} {
  const changes: NestChangeEntry[] = [];
  const home = homeMatcher();
  const delta = deltaPlan(since, home);
  if (delta.full) {
    const list = readPots();
    const plan = fullPlan(list, home, { needId: true, origins: true });
    list.forEach((p, k) => {
      const spec = pots.get(p.pot)!;
      const pick = plan.pots[k];
      pick.keep.forEach((i, n) => {
        const item = p.items[i];
        changes.push({ pot: p.pot, id: p.ids[i], op: "upsert", updatedAt: spec.updatedAtOf(item) || "", origin: pick.origins?.[n] ?? undefined, item });
      });
      const tombs = travellingTombstones([p.pot], home)[p.pot] ?? {};
      for (const [id, at] of Object.entries(tombs)) {
        changes.push({ pot: p.pot, id, op: "remove", updatedAt: new Date(at).toISOString(), deletedAt: at });
      }
    });
    return { maxSeq: plan.maxSeq, full: true, changes };
  }
  for (const pick of delta.picks) {
    const { pot, id } = pick;
    if (pick.item !== undefined) {
      const item = delta.read.get(pot)!.items[pick.item];
      changes.push({ pot, id, op: "upsert", updatedAt: pots.get(pot)!.updatedAtOf(item) || "", origin: pick.o, item });
      continue;
    }
    changes.push({ pot, id, op: "remove", updatedAt: new Date(pick.at!).toISOString(), deletedAt: pick.at });
  }
  return { maxSeq: delta.seq, full: false, changes };
}

/**
 * 5706: this device's own copies that are strictly newer than what a Nest at
 * a child's place handed back (`seen`: pot, id and the exact sealed stamp).
 * There one hour is a tie and the later arrival wins; a device that holds the
 * newer copy pushes it again. Only strictly newer — the same stamp never loops.
 */
export function newerOwnCopies(seen: readonly { pot: string; id: string; at: number }[]): NestChangeEntry[] {
  const out: NestChangeEntry[] = [];
  const home = homeMatcher();
  const byPot = new Map<string, { id: string; at: number }[]>();
  for (const s of seen) if (seenUsable(s.at)) (byPot.get(s.pot) ?? byPot.set(s.pot, []).get(s.pot)!).push(s);
  for (const [pot, list] of byPot) {
    const spec = pots.get(pot);
    if (!spec || isPotSuppressed(pot)) continue;
    const own = new Map<string, unknown>();
    for (const item of spec.readState()) {
      const id = spec.idOf(item);
      if (id !== undefined && id !== null) own.set(String(id), item);
    }
    for (const { id, at } of list) {
      const item = own.get(id);
      if (item === undefined || home?.(pot, id, item)) continue;
      const stamp = spec.updatedAtOf(item) || "";
      if (!ownIsNewer(Date.parse(stamp), at)) continue;
      out.push({ pot, id, op: "upsert", updatedAt: stamp, origin: getOwnDeviceName(), item });
    }
  }
  return out;
}

/**
 * 6943h: what each own device last asked for. A device asks „what came since
 * X" with the mark it reached when it had taken everything of mine up to X in,
 * so X proves which of my deletions it knows. In memory: after a page start a
 * device counts as unproven until it asks again (at the next meeting).
 */
const askedSince = new Map<string, number | null>();

/** The name {@link entriesNotTakenBy} gives an entry. */
export const entryName = (pot: string, id: string): string => `${pot}\n${id}`;

/**
 * 6943h: the entries changed or deleted here that one of these own devices has
 * not provably taken. `nests`: how far each Nest was pushed (null = never).
 * `null`: a device never asked, or its mark lies below the history — then
 * nothing is proven for it. Reads only.
 */
export function entriesNotTakenBy(devices: readonly string[], nests: readonly (number | null)[] = []): Set<string> | null {
  const marks = [...devices.map((d) => askedSince.get(d) ?? null), ...nests];
  if (!marks.length) return new Set();
  const known = marks.filter((m): m is number => typeof m === "number" && Number.isFinite(m));
  if (known.length < marks.length) return null;
  const h = historySince(Math.min(...known));
  return h.full ? null : new Set(h.rows.map((r) => entryName(r.pot, r.id)));
}

/** Delta seit `since` — fällt auf den Voll-Stand zurück, wenn der Horizont fehlt. */
export function buildStateSince(since: number | null, restore?: RestoreFilter | null): SyncStateEvent {
  const home = homeMatcher();
  const delta = deltaPlan(since, home);
  if (delta.full) return buildFullState(undefined, restore);
  const state: Record<string, unknown[]> = {};
  const changedAt: Record<string, Record<string, number>> = {};
  const removes: Record<string, { id: string; at: number }[]> = {};
  for (const pick of delta.picks) {
    const { pot, id } = pick;
    if (pick.item !== undefined) {
      (state[pot] ??= []).push(delta.read.get(pot)!.items[pick.item]);
      (changedAt[pot] ??= {})[id] = pick.c!;
      continue;
    }
    (removes[pot] ??= []).push({ id, at: pick.at! });
  }
  return {
    type: "sync_state",
    full: false,
    maxSeq: delta.seq,
    pots: state,
    changedAt,
    removes,
    tombstones: travellingTombstones(delta.touched, home),
    ts: nowIso(),
  };
}

async function applyState(event: SyncStateEvent, fromDeviceId: string): Promise<void> {
  // 4928f: what an answer means is the core's (card 4 part `sync`): whether it
  // comes from a sibling (the cloud restore and the Nest bridge are the
  // person's own acts and stay unfiltered), which entries the reconnect choice
  // holds back (869 — also from a sibling that does not know the choice, and
  // also after the way back, 1708), when an unknown pot counts as missed, and
  // afterwards the diagnostics line, the watermark (1708, 2780) and the end of
  // the way back. Here: the pots are asked, one entry after another.
  const rejectionsBefore = localWriteRejections();
  mergeTombstones(event.tombstones);
  const notesRefused = localWriteRejections() !== rejectionsBefore;
  const senderName = typeof event.origin === "string" ? event.origin : "";
  const misses: [string, MissWhy][] = [];
  const perPotApplied = new Map<string, unknown[]>();
  const perPotRemoved = new Map<string, string[]>();
  // Frieren beim Öffnen: eine lange Voll-/Delta-Antwort lief als EINE
  // ununterbrochene await-Kette durch — der Chat-Spiegel parst+schreibt dabei
  // je Nachricht den ganzen Raum-Verlauf, sekundenlang keine Eingabe-
  // Verarbeitung, Android zeigt „schließen oder warten". Alle 25 Einträge
  // einmal echt an die Event-Loop abgeben (Macro-Task), damit Eingaben und
  // Paints dazwischenkommen. Interleaving mit Live-Ereignissen ist dadurch
  // nicht neu — die `await`s der Upsert-Handler gaben den Thread schon her.
  let processed = 0;
  const maybeYield = async () => {
    processed += 1;
    if (processed % 25 === 0) await new Promise((r) => setTimeout(r, 0));
  };
  const entries = Object.entries(event.pots ?? {}).filter(([, items]) => Array.isArray(items)) as [string, unknown[]][];
  const plan = historyAsk<{ device: boolean; pots: ({ missed: boolean } | { items: { drop: boolean; at: unknown }[] })[] }>({
    q: "statePlan",
    from: fromDeviceId,
    full: !!event.full,
    pots: entries.map(([pot, items]) => {
      const spec = pots.get(pot);
      const changedAt = event.changedAt?.[pot] ?? {};
      return spec
        ? { pot, known: true, ids: items.map((item) => coreId(spec.idOf(item))), changedAt }
        : { pot, known: false, n: items.length, changedAt };
    }),
  });
  for (let k = 0; k < entries.length; k++) {
    const [pot, items] = entries[k];
    const p = plan.pots[k];
    const spec = pots.get(pot);
    if (!spec || !("items" in p)) {
      if ("missed" in p && p.missed) misses.push([pot, "unbekannter Topf"]);
      continue;
    }
    for (let i = 0; i < items.length; i++) {
      await maybeYield();
      const item = items[i];
      if (p.items[i].drop) continue;
      const at = p.items[i].at;
      const outcome = await applyIncomingEntry(pot, item, fromDeviceId, senderName, false, at === null ? undefined : (at as number));
      if (outcome === "applied") {
        (perPotApplied.get(pot) ?? perPotApplied.set(pot, []).get(pot)!).push(item);
      } else if (outcome === "missed") misses.push([pot, lastMissWhy]);
    }
  }
  for (const [pot, list] of Object.entries(event.removes ?? {})) {
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      await maybeYield();
      if (!e || typeof e.id !== "string") continue;
      const outcome = applyIncomingRemoval(pot, e.id, { rawAt: e.at }, senderName);
      if (outcome === "applied") {
        (perPotRemoved.get(pot) ?? perPotRemoved.set(pot, []).get(pot)!).push(e.id);
      } else if (outcome === "missed") misses.push([pot, lastMissWhy]);
    }
  }
  // Voll-Stand: mitgereiste Lösch-Notizen können LOKALE Einträge verdecken.
  if (event.full) {
    for (const pot of pots.keys()) {
      const pruned = pruneTombstonedLocals(pot);
      if (pruned.length) {
        const cur = perPotRemoved.get(pot) ?? [];
        perPotRemoved.set(pot, [...cur, ...pruned]);
      }
    }
  }
  for (const [pot, spec] of pots) {
    const applied = perPotApplied.get(pot) ?? [];
    const removed = perPotRemoved.get(pot) ?? [];
    if ((applied.length || removed.length) && spec.afterApply) {
      try { spec.afterApply(applied, removed); } catch { /* Haken kippt den Merge nicht */ }
    }
  }
  const end = historyAct<{ ev?: string; detail?: string; complete: boolean }>({
    op: "stateEnd",
    from: fromDeviceId,
    full: event.full === true,
    notesRefused,
    misses,
    ...(event.answers === undefined ? {} : { answers: event.answers }),
    ...(event.maxSeq === undefined ? {} : { maxSeq: event.maxSeq }),
  });
  if (end.ev) logDiag("sync", end.ev, end.detail);
  if (end.complete) completeRestore();
}

// ── Init: an den Transport hängen ─────────────────────────────────────────────

let engineWired = false;


export function initSyncEngine(): void {
  if (engineWired) return;
  engineWired = true;
  const sync = getDeviceSync();

  // „Was kam seit X?" — der Transport fragt beim Peer-Treffen; die Engine liefert
  // den Merker-Stand für genau diesen Peer (null = noch nie abgeglichen → Voll-Stand).
  setStateRequestBuilder((peerId, forceFull) => {
    // 869: Solange die Neuverbinden-Abfrage offen ist, wird NICHTS angefordert —
    // der Nutzer soll erst wählen, was zurückkommen darf (5985w: the core's).
    const ask = stateRequest(peerId, forceFull);
    if (!ask) return null;
    return {
      type: "sync_state_request",
      since: ask.since as number | null,
      ...(ask.restore ? { restore: ask.restore } : {}),
      ts: nowIso(),
    };
  });

  sync.onEvent((event: DeviceSyncEvent, fromDeviceId: string) => {
    switch (event.type) {
      case "sync_change": {
        const origin = typeof event.origin === "string" ? event.origin : "";
        if (event.op === "remove") {
          const at = clampFutureMs(tsMs(event.updatedAt) || tsMs(event.ts) || Date.now());
          const removed = applyIncomingRemove(event.pot, event.id, at, origin);
          if (removed) {
            logDiag("sync", "change ← device", `pot=${event.pot} op=remove`);
            // 2912x: guarded like the batch path — a throwing hook does not
            // undo the merge and is not an unhandled error.
            try { pots.get(event.pot)?.afterApply?.([], [event.id]); }
            catch (err) { logDiag("sync", "afterApply failed", `pot=${event.pot} ${diagErrorText(err)}`); }
          }
        } else {
          // 1708: Die Abwahl beim Neuverbinden gilt auch für eine Einzel-Änderung.
          // Ein Geschwister, das erst jetzt auftaucht, reicht beim Treffen seine
          // noch nicht quittierten Änderungen nach — auch solche von vor der Wahl.
          // Gefragt wird `at`, der Zeitpunkt aus der Historie des Absenders; der
          // Zeitraum gilt hier nie (`kind: "change"`).
          const at = typeof event.at === "number" ? event.at : undefined;
          // Question still open: the sibling drains its whole outbox on the
          // first meeting — the answer decides, not the order of arrival
          // (5985w: both gates are the core's).
          const gate = changeGate(event.pot, at);
          if (gate === "hold") {
            logDiag("sync", "change ← device zurückgehalten", `pot=${event.pot} Neuverbinden-Abfrage offen`);
            break;
          }
          if (gate === "drop") break;
          void applyIncomingUpsert(event.pot, event.item, fromDeviceId, origin, true, at).then((applied) => {
            if (!applied) return;
            logDiag("sync", "change ← device", `pot=${event.pot} op=upsert`);
            try { pots.get(event.pot)?.afterApply?.([event.item], []); }
            catch (err) { logDiag("sync", "afterApply failed", `pot=${event.pot} ${diagErrorText(err)}`); }
          }).catch((err) => {
            // 2912x: a pot's accept/applyUpsert throwing (malformed item) is
            // logged instead of becoming an unhandled rejection.
            logDiag("sync", "change ← device failed", `pot=${event.pot} ${diagErrorText(err)}`);
          });
        }
        break;
      }
      case "sync_state": {
        // 869: Frage noch offen (frisch verbundenes Gerät) → nichts übernehmen.
        // Der Transport fragt dann zwar gar nicht erst, aber ein Geschwister auf
        // altem Stand kann von sich aus antworten; die Wahl des Nutzers steht
        // über allem, was hereinkommt.
        if (isRestoreQuestionOpen() && fromDeviceId !== "cloud" && fromDeviceId !== "nest") {
          logDiag("sync", "state ← device verworfen", "Neuverbinden-Abfrage offen");
          break;
        }
        logDiag("sync", "state ← device", `${event.full ? "voll" : "delta"} pots=${Object.keys(event.pots ?? {}).length}`);
        void applyState(event, fromDeviceId).catch((err) => {
          // 2912x: the watermark stays (nothing advanced), the error is visible.
          logDiag("sync", "state ← device failed", diagErrorText(err));
        });
        break;
      }
      case "sync_state_request": {
        const since = typeof event.since === "number" ? event.since : null;
        askedSince.set(fromDeviceId, since);
        const reply = buildStateSince(since, event.restore ?? null);
        reply.origin = getOwnDeviceName();
        // 2780: which fetch this answers — `null` says „asked without a stamp“.
        reply.answers = typeof event.restore?.ask === "string" ? event.restore.ask : null;
        logDiag("sync", "state → device", `${reply.full ? "voll" : "delta"} seit=${since ?? "nie"}`);
        // Gezielte Antwort NUR an den Frager — ein Delta ist relativ zu SEINEM Stand.
        sync.sendEventTo(fromDeviceId, reply);
        // Und danach: wer einen Topf hat, dessen Stand die großen Bytes nicht
        // tragen kann, schickt sie jetzt hinterher (1461). Der Frager ist in
        // diesem Augenblick nachweislich online — der einzige Zeitpunkt, an dem
        // ein Live-Paket sicher jemanden erreicht.
        for (const spec of pots.values()) {
          if (!spec.afterStateSent) continue;
          try { spec.afterStateSent(fromDeviceId); } catch { /* Haken kippt die Antwort nicht */ }
        }
        break;
      }
      // ── 869: Neuverbinden-Abfrage — Mengen-Auskunft, keine Inhalte ─────────
      case "restore_offer_request": {
        // Die Auskunft kostet einen Durchlauf über ALLE Töpfe (der Chat-Spiegel
        // liest dabei jeden Verlauf). Ein Geschwister auf altem/kaputtem Stand
        // darf das nicht im Sekundentakt auslösen — der Frager drosselt zwar
        // selbst, aber verlassen kann sich der Antwortende darauf nicht.
        // 869: one offer per sibling in ten seconds — the core keeps when it was served (4928f).
        if (!historyAct<boolean>({ op: "offerServe", from: fromDeviceId })) break;
        const offer = buildRestoreOffer();
        logDiag("sync", "angebot → device", `${Object.keys(offer).length} Töpfe`);
        sync.sendEventTo(fromDeviceId, {
          type: "restore_offer",
          device: getOwnDeviceName(),
          pots: offer,
          ts: nowIso(),
        });
        break;
      }
      case "restore_offer": {
        if (!isRestoreQuestionOpen()) break; // ungefragtes Angebot → ignorieren
        logDiag("sync", "angebot ← device", `${Object.keys(event.pots ?? {}).length} Töpfe`);
        noteRestoreOffer({
          deviceId: fromDeviceId,
          deviceName: typeof event.device === "string" ? event.device : "",
          pots: event.pots ?? {},
          at: Date.now(),
        });
        break;
      }
    }
  });

  for (const spec of values.values()) wireValueSpec(spec);
}

/**
 * Cloud-Wiederherstellung: einen (voll oder teilweise) Zustand in dieselbe
 * Merge-Pipeline speisen wie den P2P-Empfang. `injectEvent` in device-sync.ts
 * reicht Ereignisse an alle Handler — die Engine ist einer davon; dieser direkte
 * Einstieg existiert für Aufrufer, die das Ereignis schon in der Hand haben.
 */
export function applySyncState(event: SyncStateEvent, from = "cloud"): Promise<void> {
  return applyState(event, from);
}
