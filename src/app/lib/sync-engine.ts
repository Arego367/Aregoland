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
  markTombstone,
  markTombstones,
  clearTombstone,
  isResurrection,
  exportTombstones,
  mergeTombstones,
  tombstonedAt,
} from "@/app/lib/device-sync-tombstones";
import { clampFutureMs } from "@/app/lib/device-sync-clock";
import { dropLocal, localWriteFailure, localWriteRejections, readLocal, readLocalList, writeLocal, localKey, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import { getOwnDeviceName } from "@/app/auth/identity";
import { hiddenItemMatcher } from "@/app/lib/identities/hidden-identities";
import { logDiag } from "@/app/lib/diagnostics";
import {
  activeRestoreFilter,
  answerEndsFetch,
  completeRestore,
  getRestorePhase,
  filterDropsEntry,
  isRestoreQuestionOpen,
  noteRestoreOffer,
  requestRestoreFilter,
  restoreQuestionHolds,
  type RestoreFilter,
} from "@/app/lib/restore-choice";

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
/** Letzter selbst gesendeter/angewandter Wert pro Wert-Topf (Echo-/No-Op-Schutz). */
const lastValue = new Map<string, string>();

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
 * keeps.
 */
/** The deletion notes of `potNames` without those whose id stays here (3301 H5b). */
function travellingTombstones(potNames: string[], home: ReturnType<typeof homeMatcher>): ReturnType<typeof exportTombstones> {
  const all = exportTombstones(potNames);
  if (!home) return all;
  const out: ReturnType<typeof exportTombstones> = {};
  for (const [pot, set] of Object.entries(all)) {
    const kept = Object.fromEntries(Object.entries(set).filter(([id]) => !home(pot, id)));
    if (Object.keys(kept).length) out[pot] = kept;
  }
  return out;
}

/** The matcher for one send/answer, or null when every entry may travel. */
function homeMatcher(): ((pot: string, id: string, item?: unknown) => boolean) | null {
  let m: ((text: string) => boolean) | null;
  try { m = hiddenItemMatcher(); } catch { return null; }
  if (!m) return null;
  const match = m;
  return (_pot, id, item) => match(id) || (item !== undefined && match(serialize(item)));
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
        if (tsMs(updatedAtOf(all[idx])) >= tsMs(updatedAtOf(item))) {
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

const HISTORY_KEY = localKey("aregoland_sync_history_v1", {
  stays: "transport",
  why: "Änderungs-Historie und Horizont als Grundlage für Deltas an die Geschwister-Geräte.",
});
/** Merker „bis zu welcher Sequenz habe ich von Peer X schon alles" (pro Geräte-ID). */
const PEER_SEQ_KEY = localKey("aregoland_sync_peer_seq", {
  stays: "transport",
  why: "Zeiger je Geschwister-Gerät, bis wohin schon alles abgeholt ist.",
});
/** Deckel: mehr Einträge → älteste raus, Horizont rückt vor (Voll-Stand-Fallback). */
const HISTORY_CAP = 4000;
const HISTORY_PRUNE_TO = 3000;

interface HistoryEntry {
  /** Lokale, monotone Sequenz (≈ Übernahme-Zeitpunkt in ms). */
  s: number;
  /**
   * Wann die Änderung URSPRÜNGLICH gemacht wurde (Epoch ms, Uhr des Geräts, auf
   * dem sie entstand). Eigene Änderung: wie `s`. Übernommene: der Wert, den der
   * Absender mitschickte — eine alte Sache wird beim Weiterreichen nicht neu.
   *
   * Daran hängt „ist das neu?" für die Wahl beim Neuverbinden (1708z), und
   * darum steht es HIER und nicht in einem Feld des Topfs: `addedAt` wandert
   * beim Ändern nicht mit, `updatedAt` fehlt manchmal. Nur `recordHistory`
   * setzt es; kein Topf kann es füllen oder leer lassen. Fehlt es (Eintrag von
   * vor diesem Feld), gilt `s` als obere Grenze — siehe {@link changedAtOf}.
   */
  c?: number;
  /** GERÄTE-NAME des ursprünglichen Schreibers (menschen-lesbar, informativ). */
  o: string;
  /**
   * Nur bei einer LÖSCHUNG: der Lösch-Zeitpunkt (Epoch ms). Fehlt das Feld, war
   * die letzte Änderung ein Anlegen/Ändern.
   *
   * Warum das hier steht und nicht nur in den Lösch-Notizen: Der Delta-Export
   * schaut nach, ob der Eintrag noch im Bestand liegt. Fehlt er, gab es bisher
   * genau eine Lesart — „gelöscht" — und damit einen erfundenen Lösch-Zeitpunkt
   * (`Date.now()`). Ein Eintrag kann aber auch fehlen, OHNE gelöscht worden zu
   * sein: ein voller Speicher hat ihn nie angenommen, oder `readState()` deckelt
   * seinen Bestand. Dieses Feld hält die ABSICHT fest — und es überlebt auch,
   * wenn die Lösch-Notiz selbst am vollen Speicher scheitert (sie liegt im
   * localStorage, die Historie hier zusätzlich im Arbeitsspeicher).
   */
  d?: number;
}

interface HistoryState {
  /** Nächste zu vergebende Sequenz-Basis. */
  seq: number;
  /**
   * Horizont: Sequenzen ≤ start sind NICHT vollständig abgedeckt (vor Engine-
   * Einführung oder weggeräumt) — eine Anfrage darunter bekommt den Voll-Stand.
   */
  start: number;
  /**
   * Der Horizont bei der Entstehung dieser Historie — rückt NIE nach (1708ao).
   * Obere Grenze für den Änderungs-Zeitpunkt eines Eintrags, der nie eine Zeile
   * hatte (älter als die Historie). `start` taugt dafür nicht: es rückt beim
   * Aufräumen hinter die jüngsten Änderungen. Fehlt bei einer Historie von vor
   * diesem Feld; dann gilt ihr `start` beim ersten Laden.
   */
  base?: number;
  /** `${pot}\u0000${id}` (NUL-Trenner — kommt in keiner ID vor) → letzte Änderung (nur der NEUESTE Stand pro Eintrag). */
  entries: Record<string, HistoryEntry>;
}

let history: HistoryState | null = null;
/** The history came from the store or was written there (see {@link flushSyncHistory}). */
let historyStored = false;

function loadHistory(): HistoryState {
  if (history) return history;
  try {
    // Ueber `readLocal` (1409n): die Historie ist der Massstab dafuer, was dieses
    // Geraet schon kennt. Laege sie nur auf dem Nachhol-Brett, faenge dieselbe
    // Sitzung mit einem aelteren Horizont an als der, den sie eben geschrieben
    // hat — eine Sicht auf den Bestand, nicht zwei.
    const raw = readLocal(HISTORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as HistoryState) : null;
    if (parsed && typeof parsed.seq === "number" && typeof parsed.start === "number" && parsed.entries) {
      if (typeof parsed.base !== "number") parsed.base = parsed.start;
      history = parsed;
      historyStored = true;
      return history;
    }
  } catch { /* frisch starten */ }
  const now = Date.now();
  history = { seq: now, start: now, base: now, entries: {} };
  return history;
}

// ── Verdichtete Änderungs-Zeitpunkte (1708ao) ────────────────────────────────

/**
 * Was vom Änderungs-Zeitpunkt übrig bleibt, wenn die Historie eine Zeile
 * wegräumt. Ohne das meldete jeder Eintrag, dessen Zeile wegfiel, den
 * nachgerückten Horizont — und wer nach der Wahl genug ändert, schiebt den
 * hinter die Wahl: dann gilt Altes als neu (gemessen vom Tester, 1708ao).
 *
 * Schmal, weil es je bestehendem Eintrag einmal liegt: Schlüssel ist ein
 * 32-Bit-Hash von Topf+Kennung, Wert die STUNDE des Zeitpunkts, aufgerundet
 * (beides Basis 36). Aufrunden und bei einer Hash-Kollision das Größere behalten
 * lassen den Wert eine obere Grenze bleiben — er macht nie etwas älter.
 */
const CONDENSED_KEY = localKey("aregoland_sync_history_condensed", {
  stays: "transport",
  why: "Änderungs-Zeitpunkte der Einträge, deren Historien-Zeile weggeräumt wurde — damit Altes beim Neuverbinden alt bleibt.",
});
/** Deckel der verdichteten Ablage; was herausfällt, hebt `floor`. */
const CONDENSED_CAP = 20_000;
const HOUR_MS = 60 * 60 * 1000;

interface CondensedState {
  /** Hash → Stunde (aufgerundet), beides Basis 36. */
  at: Record<string, string>;
  /** Obere Grenze für alles, was aus `at` gefallen ist (Epoch ms). */
  floor: number;
}

let condensed: CondensedState | null = null;

function loadCondensed(): CondensedState {
  if (condensed) return condensed;
  try {
    const parsed = JSON.parse(readLocal(CONDENSED_KEY) ?? "null");
    if (parsed && typeof parsed === "object" && parsed.at && typeof parsed.floor === "number") {
      condensed = parsed as CondensedState;
      return condensed;
    }
  } catch { /* leer anfangen */ }
  condensed = { at: {}, floor: 0 };
  return condensed;
}

function saveCondensed(): void {
  if (condensed) writeLocal(CONDENSED_KEY, JSON.stringify(condensed));
}

/** FNV-1a, 32 Bit, Basis 36 — nur ein kurzer Schlüssel, keine Geheimhaltung. */
function condensedHash(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * 3660: the history is written a moment later, once for everything that came
 * meanwhile — not once per change. The page-load measuring of the test devices
 * named it: after every start the delivery queue's send runs recorded ~200
 * changes a minute (each attempt counter travels), and each wrote the whole
 * history anew — 90–150 million characters a minute, blocks of 3–9 s.
 *
 * Nothing is lost by waiting: the history in memory is the one every reader
 * here uses, and a change that leaves the device lies in the outbox (in
 * memory at once, in the store after the same short wait — 3718; the first
 * change into an empty outbox at once). A page that ends inside the
 * wait loses only the history rows of those seconds — the same case as a
 * refused write below. The page going away writes at once.
 */
const HISTORY_SAVE_DELAY_MS = 2000;
let historySaveTimer: ReturnType<typeof setTimeout> | null = null;

function saveHistory(): void {
  if (!history || historySaveTimer) return;
  historySaveTimer = setTimeout(flushSyncHistory, HISTORY_SAVE_DELAY_MS);
  (historySaveTimer as { unref?: () => void }).unref?.();
}

/** Write a waiting history now (page going away; tests). */
export function flushSyncHistory(): void {
  if (historySaveTimer) { clearTimeout(historySaveTimer); historySaveTimer = null; }
  if (!history) return;
  // The key is gone although it was there: the store was emptied under this
  // page (account wiped). Writing the old history back would hand it to the
  // next account — it is forgotten instead.
  if (historyStored && readLocal(HISTORY_KEY) === null) {
    history = null;
    historyStored = false;
    return;
  }
  // Scheitert das, bleibt die Historie für diese Sitzung im Arbeitsspeicher
  // gültig; nach einem Neustart fehlt der Horizont und der nächste Abgleich
  // fällt auf den Voll-Stand zurück — additiv, also ohne Datenverlust.
  if (writeLocal(HISTORY_KEY, JSON.stringify(history))) historyStored = true;
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushSyncHistory);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushSyncHistory();
  });
}

function nextSeq(h: HistoryState): number {
  h.seq = Math.max(h.seq + 1, Date.now());
  return h.seq;
}

function historyKey(pot: string, id: string): string {
  return `${pot}\u0000${id}`;
}

/**
 * Eine übernommene Änderung in der Historie festhalten (neuester Stand pro
 * Eintrag). `deletedAtMs` gesetzt = es war eine Löschung; sonst ein
 * Anlegen/Ändern (und ein früherer Lösch-Vermerk fällt damit weg).
 */
function recordHistory(pot: string, id: string, origin: string, deletedAtMs?: number, changedAtMs?: number): void {
  const h = loadHistory();
  const s = nextSeq(h);
  // Übernommen: der Zeitpunkt des Absenders, gegen falsch gehende Uhren geklemmt.
  // Eigene Änderung oder Absender ohne Angabe: jetzt — für die Übernahme eine
  // obere Grenze, und das ist die sichere Richtung (sie macht nichts alt).
  const c = changedAtMs != null && Number.isFinite(changedAtMs) ? Math.min(clampFutureMs(changedAtMs), s) : s;
  const rowKey = historyKey(pot, id);
  h.entries[rowKey] = deletedAtMs
    ? { s, o: origin, d: deletedAtMs, c }
    : { s, o: origin, c };
  const store = loadCondensed();
  let condensedChanged = false;
  // Die Zeile steht wieder — ihre verdichtete Spur ist überholt.
  const ownHash = condensedHash(rowKey);
  if (store.at[ownHash] !== undefined) { delete store.at[ownHash]; condensedChanged = true; }
  const keys = Object.keys(h.entries);
  if (keys.length > HISTORY_CAP) {
    const sorted = keys.sort((a, b) => h.entries[a].s - h.entries[b].s);
    const drop = sorted.slice(0, keys.length - HISTORY_PRUNE_TO);
    for (const k of drop) {
      const gone = h.entries[k];
      // Eine Löschung braucht keine Spur: den Eintrag gibt es nicht mehr.
      if (gone.d === undefined) {
        const hash = condensedHash(k);
        const hours = Math.ceil((gone.c ?? gone.s) / HOUR_MS);
        const prev = store.at[hash] !== undefined ? parseInt(store.at[hash], 36) : 0;
        store.at[hash] = Math.max(prev, hours).toString(36);
        condensedChanged = true;
      }
      delete h.entries[k];
    }
    h.start = h.entries[sorted[drop.length]]?.s ?? h.seq;
    const hashes = Object.keys(store.at);
    if (hashes.length > CONDENSED_CAP) {
      // Die ältesten Spuren fallen heraus; `floor` hält, was sie wussten.
      const byHour = hashes.sort((a, b) => parseInt(store.at[a], 36) - parseInt(store.at[b], 36));
      for (const hash of byHour.slice(0, hashes.length - CONDENSED_CAP)) {
        store.floor = Math.max(store.floor, parseInt(store.at[hash], 36) * HOUR_MS);
        delete store.at[hash];
      }
    }
  }
  if (condensedChanged) saveCondensed();
  saveHistory();
}

/**
 * Wann ein Eintrag zuletzt geändert wurde — so, wie der Abgleich es weiß, nicht
 * der Topf (1708z). `c` aus der Zeile; ohne `c` ihr `s`; ohne Zeile die
 * verdichtete Spur (1708ao); ohne Spur der größere von `base` und dem Boden der
 * Ablage. Alles außer dem ersten sind obere Grenzen („spätestens da"); für die
 * einzige Frage, die damit gestellt wird — „vor T?" —, genügt das: liegt die
 * Grenze vor T, ist der Eintrag sicher alt, sonst kommt er an.
 *
 * NICHT `start`: das rückt beim Aufräumen hinter die jüngsten Änderungen.
 */
function changedAtOf(pot: string, id: string): number {
  const h = loadHistory();
  const key = historyKey(pot, id);
  const entry = h.entries[key];
  if (entry) return entry.c ?? entry.s;
  const store = loadCondensed();
  const hours = store.at[condensedHash(key)];
  if (hours !== undefined) return parseInt(hours, 36) * HOUR_MS;
  return Math.max(h.base ?? h.start, store.floor);
}

function loadPeerSeq(): Record<string, number> {
  try {
    const parsed = JSON.parse(readLocal(PEER_SEQ_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function savePeerSeq(map: Record<string, number>): void {
  // Scheitert das, fragt dieses Gerät den Peer beim nächsten Treffen noch einmal
  // ab derselben Sequenz — es bekommt zu viel, nie zu wenig.
  writeLocal(PEER_SEQ_KEY, JSON.stringify(map));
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
  dropLocal(PEER_SEQ_KEY);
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
const reportedMissingPots = new Set<string>();

/**
 * Ein Schreibversuch auf einen Topf, den nie jemand angemeldet hat.
 *
 * Bis 1662a stand an den vier Sende-Stellen nur `if (!spec) return;`. Das ist
 * die stille Sorte Fehler: die Funktion läuft auf dem eigenen Gerät tadellos,
 * die Daten verlassen es nur nie. Gemessen (Befund 1641ae, echtes Modul,
 * derselbe Aufruf zweimal): Topf angemeldet → 1 Historie-Eintrag, Topf nicht
 * angemeldet → 0, dabei kein Fehler, kein Log, kein Wurf. Bemerkt wurde so
 * etwas erst, wenn ein Mensch meldet, dass ihm auf seinem Zweitgerät etwas
 * fehlt.
 *
 * BEWUSST KEIN WURF, und der Grund ist gemessen: die Töpfe melden sich alle
 * erst in ihrem `init*Sync()` an, und die ganze Kette hängt in `App.tsx` hinter
 * `startDeviceSync().then(…)`. Bis die durchgelaufen ist, ist JEDER Topf
 * unbekannt — und lehnt `start()` ab, schluckt das angehängte
 * `.catch(() => {})` den Fehler und es bleibt die ganze Sitzung so. Ein Wurf
 * träfe hier also nicht den vergessenen Topf, sondern einen echten Nutzer
 * mitten in seiner Eingabe. `guardian-anchors.ts` schreibt dieses Fenster für
 * seinen Anker sogar ausdrücklich hin.
 *
 * Hart wurde es darum eine Ebene früher, wo niemand zu Schaden kommt:
 * ein Smoke las die Quellen und wurde rot, sobald ein benutzter Topf nirgends
 * angemeldet war (im Schnitt 2870a69d gelöscht). Das ist der Zeitpunkt, an dem es
 * ein Mensch bemerken soll — beim Bauen. Hier bleibt die laute Meldung für
 * das, was eine Quelltext-Lesung nicht sieht.
 */
function missingPot(fn: string, pot: string): void {
  const seen = `${fn}|${pot}`;
  if (reportedMissingPots.has(seen)) return; // einmal je Paar, kein Dauergeschrei
  reportedMissingPots.add(seen);
  console.error(
    `[sync-engine] ${fn}("${pot}", …): Topf "${pot}" ist NICHT angemeldet — diese ` +
      `Änderung bleibt auf DIESEM Gerät und reist zu keinem anderen. Fehlt ein ` +
      `registerSyncPot/registerJsonArrayPot/registerSyncedValue für "${pot}", oder ` +
      `lief der Aufruf vor der Anmelde-Kette in App.tsx?`,
  );
}

/**
 * Eine lokal schon GESCHRIEBENE Änderung verteilen: Historie fortschreiben und
 * an die anderen Geräte senden (Outbox + Live). Der Aufrufer hat den Eintrag
 * bereits in seinem Speicher — die Engine schreibt ihn NICHT erneut.
 */
export function syncUpsert<T>(pot: SyncPot<T>, item: T): void {
  const spec = pots.get(pot);
  if (!spec) return missingPot("syncUpsert", pot);
  const id = spec.idOf(item);
  if (!id) return;
  // Legitimes Wieder-Anlegen überholt eine alte Lösch-Notiz.
  clearTombstone(pot, id);
  recordHistory(pot, id, getOwnDeviceName());
  // 3301 (H5b): a hidden identity's entry is kept here (the history has it).
  if (homeMatcher()?.(pot, id, item)) return;
  const updatedAt = spec.updatedAtOf(item) || nowIso();
  const event: DeviceSyncEvent = {
    type: "sync_change",
    pot,
    op: "upsert",
    id,
    item,
    updatedAt,
    at: changedAtOf(pot, id),
    origin: getOwnDeviceName(),
    ts: nowIso(),
  };
  if (spec.volatileItem?.(item)) (event as { vol?: boolean }).vol = true;
  getDeviceSync().broadcast(event).catch(() => {});
}

/**
 * Einen SCHON BEKANNTEN Stand noch einmal live anbieten — ohne Historie (1461).
 *
 * Der Unterschied zu {@link syncUpsert} ist der ganze Zweck: das hier ist keine
 * Änderung, sondern dasselbe noch einmal. Über `syncUpsert` bekäme der Eintrag
 * eine frische Sequenz-Nummer, das Geschwistergerät läse ihn beim nächsten Delta
 * als „neu" — und weil es dann seinerseits nachreicht, schöben sich zwei Geräte
 * denselben unveränderten Bestand für immer im Kreis zu.
 *
 * Wofür: Töpfe, deren Voll-/Delta-Stand die großen Bytes nicht tragen kann
 * (Momente-Medien). Der Eintrag ist drüben längst da; was fehlt, sind die Bytes.
 * Sie reisen darum als reines Live-Paket (`vol`), das die Outbox nicht puffert —
 * wer offline ist, bekommt sie beim nächsten Treffen, nicht als Altlast.
 *
 * Keine Lösch-Notiz wird dabei aufgehoben: ein Nachreichen darf einen
 * zurückgezogenen Eintrag nicht wiederbeleben.
 */
export function syncResend<T>(pot: SyncPot<T>, item: T): void {
  const spec = pots.get(pot);
  if (!spec) return missingPot("syncResend", pot);
  const id = spec.idOf(item);
  if (!id) return;
  if (homeMatcher()?.(pot, id, item)) return; // 3301 (H5b)
  const event: DeviceSyncEvent = {
    type: "sync_change",
    pot,
    op: "upsert",
    id,
    item,
    updatedAt: spec.updatedAtOf(item) || nowIso(),
    // Dasselbe noch einmal, keine Änderung: der Zeitpunkt bleibt der alte.
    at: changedAtOf(pot, id),
    origin: getOwnDeviceName(),
    ts: nowIso(),
  };
  (event as { vol?: boolean }).vol = true;
  getDeviceSync().broadcast(event).catch(() => {});
}

/**
 * Eine lokale Löschung verteilen. Hinterlässt AUCH lokal die Lösch-Notiz —
 * sonst belebt ein späterer Voll-Stand eines Dritt-Geräts den Eintrag wieder.
 */
export function syncRemove(pot: SyncPot<unknown>, id: string, deletedAtMs: number = Date.now()): void {
  const spec = pots.get(pot);
  if (!spec) return missingPot("syncRemove", pot);
  if (!id) return;
  markTombstone(pot, id, deletedAtMs);
  announceRemove(pot, id, deletedAtMs);
}

/**
 * 4030: {@link syncRemove} for many ids of one pot — the deletion notes go
 * into the store in ONE write ({@link markTombstones}); history and sending
 * are per id as before (the history is written later anyway, 3660).
 */
export function syncRemoveMany(pot: SyncPot<unknown>, ids: readonly string[], deletedAtMs: number = Date.now()): void {
  const spec = pots.get(pot);
  if (!spec) return missingPot("syncRemoveMany", pot);
  const real = ids.filter((id) => !!id);
  if (real.length === 0) return;
  markTombstones(pot, real, deletedAtMs);
  for (const id of real) announceRemove(pot, id, deletedAtMs);
}

function announceRemove(pot: SyncPot<unknown>, id: string, deletedAtMs: number): void {
  recordHistory(pot, id, getOwnDeviceName(), deletedAtMs);
  if (homeMatcher()?.(pot, id)) return; // 3301 (H5b): even the id would tell
  getDeviceSync()
    .broadcast({
      type: "sync_change",
      pot,
      op: "remove",
      id,
      updatedAt: new Date(deletedAtMs).toISOString(),
      origin: getOwnDeviceName(),
      ts: nowIso(),
    })
    .catch(() => {});
}

/** Einen Wert-Topf senden, wenn sich sein Wert seit dem letzten Senden änderte. */
export function syncValueChanged(pot: SyncValuePot): void {
  const spec = values.get(pot);
  if (!spec) return missingPot("syncValueChanged", pot);
  const value = spec.read();
  const ser = serialize(value);
  if (lastValue.get(pot) === ser) return;
  const updatedAt = nowIso();
  // Erst der Stempel, dann das Senden (1409b). Liegt er nicht, reiste der Wert
  // mit leerem `updatedAt` — und der AELTERE Stand des Geschwistergeraets
  // gewaenne den LWW-Vergleich. Bei `link_safety` und `unlock_secret` ist der
  // aeltere Stand der LOCKERERE; im Zweifel bleibt der sichere Zustand stehen,
  // nicht der freiere (**P16**).
  //
  // Geprueft wird ueber `readValueAt`, nicht ueber den Rueckgabewert allein: ein
  // Stempel, der auf dem Nachhol-Brett liegt, IST der Stand, den die App meint —
  // `readState` gibt genau diesen weiter, das Angebot bleibt also stimmig.
  setValueAt(spec, updatedAt);
  if (readValueAt(spec) !== updatedAt) return; // kein Stempel ⇒ kein Angebot
  // `lastValue` erst hier: sonst gaelte die Aenderung als gesendet, und derselbe
  // Wert kaeme nie wieder zum Senden, wenn spaeter wieder Platz ist.
  lastValue.set(pot, ser);
  syncUpsert(pot as unknown as SyncPot<ValueItem>, { id: VALUE_ID, value, updatedAt });
}

/**
 * 3301 (H5d): what every pot holds right now (`id` → serialized item), as the
 * "before" of a bulk write that did NOT go through the pots — a profile's
 * put-away stand merging into the one view (`identities/profile-merge.ts`).
 */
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
  for (const [pot, spec] of values) {
    if (before.get(pot)?.get(VALUE_ID) === serialize(spec.read())) continue;
    syncValueChanged(spec.pot);
    announced++;
  }
  for (const [pot, spec] of pots) {
    if (values.has(pot)) continue;
    const was = before.get(pot) ?? new Map<string, string>();
    let items: unknown[];
    try { items = spec.readState(); } catch { continue; }
    for (const item of items) {
      const id = spec.idOf(item);
      if (!id || was.get(id) === serialize(item)) continue;
      if (!was.has(id) && isResurrection(pot, id, tsMs(spec.updatedAtOf(item)))) {
        if (spec.applyRemove(id)) keptDeleted++;
        continue;
      }
      syncUpsert(pot as SyncPot<unknown>, item);
      announced++;
    }
  }
  return { announced, keptDeleted };
}

/**
 * 3301 (H5b): announce every entry that `match` names (by id or content) as a
 * fresh change — for entries that were kept home while their identity was
 * hidden and may travel now that it is shown again. Their old changes lie
 * behind every device's pointer; without a new history line they would only
 * reach the others at the next full exchange.
 */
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
 * Der Aenderungs-Stempel des Wert-Topfs.
 *
 * Ueber `readLocal`, nicht direkt am `localStorage` (1409b/1409n): sonst sieht
 * diese Stelle den Stempel nicht, den der Speicher gerade abgelehnt hat und der
 * auf dem Nachhol-Brett liegt — anders als die Listen-Toepfe, die seit 1445
 * ueber `readLocalList` lesen. Zwei Sichten auf denselben Schluessel waren genau
 * der gemessene Fall 2 aus 1409k.
 */
function readValueAt(spec: SyncedValueSpec): string {
  return readLocal(valueAtKey(spec)) ?? "";
}

/** Stempel ablegen — `false` heisst, er liegt NICHT (1409b). */
function setValueAt(spec: SyncedValueSpec, ts: string): boolean {
  return writeLocal(valueAtKey(spec), ts);
}

function serialize(value: unknown): string {
  try { return JSON.stringify(value ?? null); } catch { return "null"; }
}

/** Wert-Spec als Topf-Spec einhängen (LWW über den eigenen Änderungs-Stempel). */
function potSpecForValue(spec: SyncedValueSpec): SyncPotSpec<ValueItem> {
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
      if (!item || item.value === undefined) return false;
      if (spec.merge === "oldest") {
        // Konvergenz statt LWW: der ÄLTESTE Wert gewinnt (Konto-Schlüssel).
        const cur = spec.read();
        const curAt = cur == null ? Infinity : tsMs(spec.createdAtOf?.(cur) ?? "");
        const incAt = tsMs(spec.createdAtOf?.(item.value) ?? "");
        if (cur != null && curAt <= incAt) return false;
      } else {
        const cur = readValueAt(spec);
        if (cur && tsMs(cur) >= tsMs(item.updatedAt)) return false;
        // Kein eigener Stempel, aber ein eigener Wert — UND der Speicher weist
        // genau diesen Stempel-Schluessel gerade ab (1409b). Dann ist unser
        // Stand womoeglich der neuere, und wir koennen es nicht beweisen: ein
        // Fern-Wert wuerde ihn kampflos ueberschreiben. Kein Angebot, keine
        // Uebernahme — der Fern-Wert kommt beim naechsten Abgleich wieder
        // (`applyIncomingUpsert` schreibt ihn nicht in die Historie), und sobald
        // wieder Platz ist, entscheidet der Stempel-Vergleich wie immer.
        if (!cur && spec.read() != null && localWriteFailure(valueAtKey(spec))) {
          valueDeferrals += 1;
          return false;
        }
      }
      // lastValue VOR dem Anwenden setzen, damit das von apply() ausgelöste
      // Change-Event nicht sofort wieder zurück-broadcastet.
      const lastBefore = lastValue.get(spec.pot);
      lastValue.set(spec.pot, serialize(item.value));
      if (spec.apply(item.value) === false) {
        // Not stored: no stamp, no acknowledgement — "not yet", it comes again.
        if (lastBefore === undefined) lastValue.delete(spec.pot);
        else lastValue.set(spec.pot, lastBefore);
        valueDeferrals += 1;
        return false;
      }
      // A merging apply may have offered its merged result back during the
      // call (new, newer stamp) — keep that stamp instead of lowering it.
      if (tsMs(readValueAt(spec)) < tsMs(item.updatedAt || nowIso())) {
        setValueAt(spec, item.updatedAt || nowIso());
      }
      spec.afterApply?.(item.value);
      return true;
    },
    applyRemove: () => false, // Werte werden nicht gelöscht, nur überschrieben
    readState() {
      const value = spec.read();
      const at = readValueAt(spec);
      // Bewusst GELEERTER Wert (Stempel da, Wert weg) reist als null mit — sonst
      // behielte ein Alt-Gerät beim Voll-Abgleich seinen überholten Stand.
      if (value == null) return at ? [{ id: VALUE_ID, value: null, updatedAt: at }] : [];
      return [{ id: VALUE_ID, value, updatedAt: at }];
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
  lastValue.set(spec.pot, serialize(spec.read()));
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
function miss(why: MissWhy): "missed" {
  lastMissWhy = why;
  return "missed";
}

/** 3630f: the missed entries of one answer, by pot and reason — pot names only, no content. */
export function missedText(missedBy: ReadonlyMap<string, number>): string {
  return [...missedBy.entries()].map(([k, n]) => `${k} ${n}`).join(", ");
}

async function applyIncomingEntry(pot: string, item: unknown, fromDeviceId: string, origin: string, live: boolean, changedAtMs?: number): Promise<EntryOutcome> {
  const spec = pots.get(pot);
  if (!spec) return miss("unbekannter Topf"); // anderer App-Stand → nach dem Update gewollt
  const id = spec.idOf(item);
  if (!id) return "declined";
  if (isResurrection(pot, id, tsMs(spec.updatedAtOf(item)))) return "declined";
  if (spec.accept && !(await spec.accept(item, fromDeviceId))) return "declined";
  const rejectionsBefore = localWriteRejections();
  const deferralsBefore = valueDeferrals;
  const applied = await spec.applyUpsert(item, { live });
  if (localWriteRejections() !== rejectionsBefore) return miss("Speicher abgelehnt"); // liegt nicht wirklich da
  if (!applied) return valueDeferrals !== deferralsBefore ? miss("zurückgestellt") : "declined";
  clearTombstone(pot, id);
  recordHistory(pot, id, origin, undefined, changedAtMs);
  return "applied";
}

function applyIncomingRemove(pot: string, id: string, deletedAtMs: number, origin: string): boolean {
  return applyIncomingRemoval(pot, id, deletedAtMs, origin) === "applied";
}

function applyIncomingRemoval(pot: string, id: string, deletedAtMs: number, origin: string): EntryOutcome {
  if (!id) return "declined";
  const spec = pots.get(pot);
  if (!spec) return miss("unbekannter Topf");
  // 2912x: a remove older than the local entry's last edit loses — the same
  // rule the upsert side applies through `isResurrection`. Before, a late (or
  // replayed) remove deleted a newer edit made on this device.
  if (localEditIsNewer(spec, id, deletedAtMs)) return "declined";
  const rejectionsBefore = localWriteRejections();
  markTombstone(pot, id, deletedAtMs);
  const removed = spec.applyRemove(id);
  // Wie oben: „entfernt", während der Speicher ablehnte, heißt der Eintrag
  // liegt noch da — oder die Lösch-Notiz selbst liegt nicht.
  if (localWriteRejections() !== rejectionsBefore) return miss("Speicher abgelehnt");
  if (!removed) return "declined"; // war hier gar nicht (mehr) da
  recordHistory(pot, id, origin, deletedAtMs);
  return "applied";
}

/** 2912x: is the local entry `id` stamped later than a remove at `deletedAtMs`? */
function localEditIsNewer(spec: SyncPotSpec, id: string, deletedAtMs: number): boolean {
  let items: unknown[];
  try { items = spec.readState(); } catch { return false; }
  for (const item of items) {
    if (spec.idOf(item) !== id) continue;
    return tsMs(spec.updatedAtOf(item)) > deletedAtMs;
  }
  return false;
}

/**
 * Lokale Einträge entfernen, die eine (frisch übernommene) fremde Lösch-Notiz
 * verdeckt — Teil des Voll-Stand-Merges (früher `pruneTombstoned*` pro Domäne).
 */
function pruneTombstonedLocals(pot: string): string[] {
  const spec = pots.get(pot);
  if (!spec) return [];
  const removedIds: string[] = [];
  for (const item of spec.readState()) {
    const id = spec.idOf(item);
    if (id && isResurrection(pot, id, tsMs(spec.updatedAtOf(item)))) {
      if (spec.applyRemove(id)) removedIds.push(id);
    }
  }
  return removedIds;
}

// ── Voll-Stand / Delta bauen ──────────────────────────────────────────────────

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
  const potNames: string[] = [];
  const home = homeMatcher();
  for (const [pot, spec] of pots) {
    if (potFilter && !potFilter(pot)) continue;
    if (isPotSuppressed(pot)) continue; // Nest `only-this`: Bestand bleibt lokal
    potNames.push(pot);
    const items: unknown[] = [];
    for (const item of spec.readState()) {
      const id = spec.idOf(item);
      const at = id ? changedAtOf(pot, id) : undefined;
      if (restore && filterDropsEntry(restore, pot, at, "full")) continue;
      if (home?.(pot, id, item)) continue; // 3301 (H5b)
      items.push(item);
      if (id && at !== undefined) (changedAt[pot] ??= {})[id] = at;
    }
    if (items.length) state[pot] = items;
  }
  return {
    type: "sync_state",
    full: true,
    maxSeq: loadHistory().seq,
    pots: state,
    changedAt,
    tombstones: travellingTombstones(potNames, home),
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
  const offer: Record<string, { n: number; bytes: number; oldest?: string; newest?: string }> = {};
  for (const [pot, spec] of pots) {
    if (isPotSuppressed(pot)) continue;
    let items: unknown[];
    try { items = spec.readState(); } catch { continue; }
    if (!items.length) continue;
    let bytes = 0;
    let oldest = "";
    let newest = "";
    for (const item of items) {
      try { bytes += JSON.stringify(item)?.length ?? 0; } catch { /* nicht messbar */ }
      const at = spec.updatedAtOf(item);
      if (!at) continue;
      if (!oldest || at < oldest) oldest = at;
      if (!newest || at > newest) newest = at;
    }
    offer[pot] = { n: items.length, bytes, ...(oldest ? { oldest } : {}), ...(newest ? { newest } : {}) };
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

/**
 * Exportiert alle Änderungen seit Sequenz `since` als explizite Einträge —
 * die Push-Nutzlast der Nest-Brücke. `since` null oder vor dem Historien-
 * Horizont → Voll-Stand (alle Einträge aller Töpfe + alle Lösch-Notizen).
 * Nest-gedrückte Töpfe (`only-this`) bleiben draußen (setPotEmitFilter).
 */
/**
 * Frieren beim Öffnen: `readState()` ist je Topf teuer — der Chat-Spiegel etwa
 * lädt ALLE Verläufe — und stand PRO geändertem Eintrag in den Delta-Schleifen
 * (exportChangesSince/buildStateSince). Bei N Änderungen × großem Bestand
 * blockierte das den JS-Thread sekundenlang, genau im Aufwach-Moment (die Peers
 * fragen dann ihre Deltas an). Ein Index je Topf und Aufruf macht die Suche
 * O(1); bei doppelter id gewinnt wie beim früheren `find()` der ERSTE Treffer.
 */
/**
 * Beleg für eine LÖSCHUNG, oder null.
 *
 * Der Delta-Export findet einen Eintrag in der Historie, aber nicht mehr im
 * Bestand. Bis 1445 hieß das immer „gelöscht", und der Lösch-Zeitpunkt wurde
 * notfalls erfunden (`Date.now()`). Gemessen wurde daran ein Datenverlust auf
 * einem GESUNDEN Gerät: auf dem vollen Handy nahm der Speicher einen neuen
 * Tagebuch-Eintrag nicht an, die Oberfläche meldete trotzdem Erfolg — und das
 * Delta an das Tablet lautete `remove`, wo der Eintrag längst lag.
 *
 * Ein Eintrag kann aus mehreren Gründen fehlen, ohne gelöscht zu sein:
 *  - der Speicher hat ihn nie angenommen (voller localStorage),
 *  - `readState()` deckelt seinen Bestand (Chat-Spiegel u.a.),
 *  - er kam als Fern-Änderung herein und ließ sich nicht ablegen.
 *
 * Darum wird jetzt ein BELEG verlangt: eine Lösch-Notiz, oder ein
 * Lösch-Vermerk in der Historie. Ohne Beleg fehlt der Eintrag hier — gelöscht
 * ist er nicht, und niemandem sonst wird er weggenommen.
 */
function removalEvidence(pot: string, id: string, entry: HistoryEntry): number | null {
  const tomb = tombstonedAt(pot, id);
  if (tomb > 0) return tomb;
  return entry.d ?? null;
}

function makePotIndex(): (pot: string, spec: SyncPotSpec<any>, id: string) => unknown {
  const cache = new Map<string, Map<string, unknown>>();
  return (pot, spec, id) => {
    let idx = cache.get(pot);
    if (!idx) {
      idx = new Map();
      for (const item of spec.readState()) {
        const itemId = spec.idOf(item);
        if (!idx.has(itemId)) idx.set(itemId, item);
      }
      cache.set(pot, idx);
    }
    return idx.get(id);
  };
}

export function exportChangesSince(since: number | null): {
  maxSeq: number;
  full: boolean;
  changes: NestChangeEntry[];
} {
  const h = loadHistory();
  const changes: NestChangeEntry[] = [];
  const full = since === null || since < h.start;
  const home = homeMatcher();
  if (full) {
    for (const [pot, spec] of pots) {
      if (isPotSuppressed(pot)) continue;
      for (const item of spec.readState()) {
        const id = spec.idOf(item);
        if (!id) continue;
        if (home?.(pot, id, item)) continue; // 3301 (H5b)
        const entry = h.entries[historyKey(pot, id)];
        changes.push({ pot, id, op: "upsert", updatedAt: spec.updatedAtOf(item) || "", origin: entry?.o, item });
      }
      const tombs = travellingTombstones([pot], home)[pot] ?? {};
      for (const [id, at] of Object.entries(tombs)) {
        changes.push({ pot, id, op: "remove", updatedAt: new Date(at).toISOString(), deletedAt: at });
      }
    }
    return { maxSeq: h.seq, full: true, changes };
  }
  const itemFor = makePotIndex();
  for (const [key, entry] of Object.entries(h.entries)) {
    if (entry.s <= since) continue;
    const sep = key.indexOf("\u0000");
    if (sep < 0) continue;
    const pot = key.slice(0, sep);
    const id = key.slice(sep + 1);
    const spec = pots.get(pot);
    if (!spec || isPotSuppressed(pot)) continue;
    if (home?.(pot, id)) continue; // 3301 (H5b)
    const item = itemFor(pot, spec, id);
    if (home && item !== undefined && home(pot, id, item)) continue;
    if (item !== undefined) {
      changes.push({ pot, id, op: "upsert", updatedAt: spec.updatedAtOf(item) || "", origin: entry.o, item });
      continue;
    }
    const at = removalEvidence(pot, id, entry);
    if (at === null) continue; // fehlt hier, ist aber nicht gelöscht (1445)
    changes.push({ pot, id, op: "remove", updatedAt: new Date(at).toISOString(), deletedAt: at });
  }
  return { maxSeq: h.seq, full: false, changes };
}

/** Delta seit `since` — fällt auf den Voll-Stand zurück, wenn der Horizont fehlt. */
function buildStateSince(since: number | null, restore?: RestoreFilter | null): SyncStateEvent {
  const h = loadHistory();
  if (since === null || since < h.start) return buildFullState(undefined, restore);
  const state: Record<string, unknown[]> = {};
  const changedAt: Record<string, Record<string, number>> = {};
  const removes: Record<string, { id: string; at: number }[]> = {};
  const touchedPots = new Set<string>();
  const itemFor = makePotIndex();
  const home = homeMatcher();
  for (const [key, entry] of Object.entries(h.entries)) {
    if (entry.s <= since) continue;
    const sep = key.indexOf("\u0000");
    if (sep < 0) continue;
    const pot = key.slice(0, sep);
    const id = key.slice(sep + 1);
    const spec = pots.get(pot);
    if (!spec) continue;
    if (isPotSuppressed(pot)) continue; // Nest `only-this`: Bestand bleibt lokal
    if (home?.(pot, id)) continue; // 3301 (H5b)
    const item = itemFor(pot, spec, id);
    if (home && item !== undefined && home(pot, id, item)) continue;
    touchedPots.add(pot);
    if (item !== undefined) {
      (state[pot] ??= []).push(item);
      (changedAt[pot] ??= {})[id] = entry.c ?? entry.s;
      continue;
    }
    const at = removalEvidence(pot, id, entry);
    if (at === null) continue; // fehlt hier, ist aber nicht gelöscht (1445)
    (removes[pot] ??= []).push({ id, at });
  }
  return {
    type: "sync_state",
    full: false,
    maxSeq: h.seq,
    pots: state,
    changedAt,
    removes,
    tombstones: travellingTombstones([...touchedPots], home),
    ts: nowIso(),
  };
}

async function applyState(event: SyncStateEvent, fromDeviceId: string): Promise<void> {
  // 869: Die Wahl des Nutzers gilt auch dann, wenn das Geschwister-Gerät sie gar
  // nicht kennt (älterer Stand → schickt den vollen Bestand). Darum wird HIER
  // noch einmal mit demselben Filter aussortiert — auch nach der Rückholung,
  // für ein Geschwister, das erst jetzt zum ersten Mal auftaucht (1708). Die
  // Cloud-Rückholung und die Nest-Brücke sind ausdrückliche Nutzer-Aktionen und
  // bleiben ungefiltert.
  const fromDevice = fromDeviceId !== "cloud" && fromDeviceId !== "nest";
  const restore = fromDevice ? activeRestoreFilter() : null;
  // Wurde auch nur EIN gewollter Eintrag nicht übernommen (`missed`), gilt diese
  // Antwort nicht als abgeholt — siehe Merker unten.
  let missed = 0;
  // 3630f: which pot, and why — the line names them.
  const missedBy = new Map<string, number>();
  const noteMiss = (pot: string, why: MissWhy) => {
    missed += 1;
    const k = `${pot}: ${why}`;
    missedBy.set(k, (missedBy.get(k) ?? 0) + 1);
  };
  const rejectionsBefore = localWriteRejections();
  mergeTombstones(event.tombstones);
  if (localWriteRejections() !== rejectionsBefore) noteMiss("Lösch-Notizen", "Speicher abgelehnt");
  const senderName = typeof event.origin === "string" ? event.origin : "";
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
  // Der Zeitraum gilt nur für einen Voll-Stand (1708z); die Abwahl für beides.
  const kind = event.full ? "full" : "delta";
  for (const [pot, items] of Object.entries(event.pots ?? {})) {
    if (!Array.isArray(items)) continue;
    // Wann jeder Eintrag zuletzt geändert wurde, so wie der ABSENDER es weiß —
    // nie ein Feld des Topfs. Fehlt die Angabe (Absender auf altem Stand), hält
    // die Wahl nichts zurück.
    const changedAt = event.changedAt?.[pot] ?? {};
    const spec = pots.get(pot);
    if (!spec) {
      // Ein Topf, den dieses Gerät (noch) nicht kennt. Nichts davon liegt hier,
      // und nach einem Update wäre alles davon gewollt — außer, die Wahl hat
      // jeden einzelnen Eintrag darin schon entschieden.
      const decided = !!restore && Object.keys(changedAt).length === items.length &&
        Object.values(changedAt).every((at) => filterDropsEntry(restore, pot, at, kind));
      if (items.length && !decided) noteMiss(pot, "unbekannter Topf");
      continue;
    }
    for (const item of items) {
      await maybeYield();
      const id = spec.idOf(item);
      const at = id ? changedAt[id] : undefined;
      if (restore && filterDropsEntry(restore, pot, at, kind)) continue;
      const outcome = await applyIncomingEntry(pot, item, fromDeviceId, senderName, false, at);
      if (outcome === "applied") {
        (perPotApplied.get(pot) ?? perPotApplied.set(pot, []).get(pot)!).push(item);
      } else if (outcome === "missed") noteMiss(pot, lastMissWhy);
    }
  }
  for (const [pot, entries] of Object.entries(event.removes ?? {})) {
    if (!Array.isArray(entries)) continue;
    for (const e of entries) {
      await maybeYield();
      if (!e || typeof e.id !== "string") continue;
      const outcome = applyIncomingRemoval(pot, e.id, clampFutureMs(Number(e.at) || Date.now()), senderName);
      if (outcome === "applied") {
        (perPotRemoved.get(pot) ?? perPotRemoved.set(pot, []).get(pot)!).push(e.id);
      } else if (outcome === "missed") noteMiss(pot, lastMissWhy);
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
  // Merker fortschreiben: von diesem Peer haben wir jetzt alles bis maxSeq.
  // 'cloud' (Cloud-Restore) und 'nest' (Nest-Brücke, eigener Merker in
  // nest-sync-bridge.ts — anderer Sequenz-Zahlenraum) bleiben außen vor.
  //
  // 1708: NUR, wenn wirklich alles Gewollte hier liegt. Ein vom Nutzer
  // abgewählter, ein älterer oder ein abgewiesener Eintrag ist entschieden und
  // hält nichts an. Ein Eintrag aus einem unbekannten Topf oder einer, den der
  // Speicher abgelehnt hat, ist dagegen nicht angekommen — rückte der Merker über
  // ihn hinweg, fragte dieses Gerät nur noch „was kam seit X?", und er käme nie
  // wieder, nicht nach dem Update, nicht mit freiem Platz. Gemessen an zwei
  // Geräten (der Smoke dazu fiel im Schnitt 2870a69d).
  if (missed) {
    logDiag("sync", "state ← device unvollständig", `${missed} nicht übernommen (${missedText(missedBy)}), Merker bleibt`);
    return;
  }
  // 2780: an answer that was on its way before „Zurückholen“ neither ends the
  // fetch nor sets the watermark the way back dropped — the asked one is still coming.
  if (fromDevice && !answerEndsFetch(event.answers, event.full === true)) {
    logDiag("sync", "state ← device vor dem Holen", "Merker bleibt, Holen läuft weiter");
    return;
  }
  if (typeof event.maxSeq === "number" && fromDeviceId && fromDevice) {
    const map = loadPeerSeq();
    if (!(map[fromDeviceId] >= event.maxSeq)) {
      map[fromDeviceId] = event.maxSeq;
      savePeerSeq(map);
    }
  }
  // 869: Der Rückhol-Durchgang ist gelaufen — ab jetzt normaler Abgleich ohne
  // Filter. Bewusst bei JEDER ganz übernommenen Zustands-Antwort eines Geräts
  // (auch Delta): beim Neu-Koppeln eines Geräts, das den Peer schon kannte,
  // kommt nie ein Voll-Stand, und der Filter dürfte trotzdem nicht ewig
  // hängenbleiben. Eine unvollständige Antwort beendet ihn NICHT (1708) — sonst
  // käme der nächste, ungefilterte Stand mit allem, was der Nutzer abgewählt hat.
  if (fromDevice && getRestorePhase() === "chosen") completeRestore();
}

// ── Init: an den Transport hängen ─────────────────────────────────────────────

let engineWired = false;

/** 869: Wann wurde welchem Gerät zuletzt ein Angebot gebaut (Last-Bremse). */
const offerServedAt = new Map<string, number>();
const OFFER_SERVE_THROTTLE_MS = 10_000;

export function initSyncEngine(): void {
  if (engineWired) return;
  engineWired = true;
  const sync = getDeviceSync();

  // „Was kam seit X?" — der Transport fragt beim Peer-Treffen; die Engine liefert
  // den Merker-Stand für genau diesen Peer (null = noch nie abgeglichen → Voll-Stand).
  setStateRequestBuilder((peerId, forceFull) => {
    // 869: Solange die Neuverbinden-Abfrage offen ist, wird NICHTS angefordert —
    // der Nutzer soll erst wählen, was zurückkommen darf.
    if (isRestoreQuestionOpen()) return null;
    const restore = requestRestoreFilter();
    return {
      type: "sync_state_request",
      since: forceFull ? null : (loadPeerSeq()[peerId] ?? null),
      ...(restore ? { restore } : {}),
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
            catch (err) { logDiag("sync", "afterApply failed", `pot=${event.pot} ${String(err)}`); }
          }
        } else {
          // 1708: Die Abwahl beim Neuverbinden gilt auch für eine Einzel-Änderung.
          // Ein Geschwister, das erst jetzt auftaucht, reicht beim Treffen seine
          // noch nicht quittierten Änderungen nach — auch solche von vor der Wahl.
          // Gefragt wird `at`, der Zeitpunkt aus der Historie des Absenders; der
          // Zeitraum gilt hier nie (`kind: "change"`).
          const at = typeof event.at === "number" ? event.at : undefined;
          // Question still open: the sibling drains its whole outbox on the
          // first meeting — the answer decides, not the order of arrival.
          if (restoreQuestionHolds(event.pot)) {
            logDiag("sync", "change ← device zurückgehalten", `pot=${event.pot} Neuverbinden-Abfrage offen`);
            break;
          }
          if (filterDropsEntry(activeRestoreFilter(), event.pot, at, "change")) break;
          void applyIncomingUpsert(event.pot, event.item, fromDeviceId, origin, true, at).then((applied) => {
            if (!applied) return;
            logDiag("sync", "change ← device", `pot=${event.pot} op=upsert`);
            try { pots.get(event.pot)?.afterApply?.([event.item], []); }
            catch (err) { logDiag("sync", "afterApply failed", `pot=${event.pot} ${String(err)}`); }
          }).catch((err) => {
            // 2912x: a pot's accept/applyUpsert throwing (malformed item) is
            // logged instead of becoming an unhandled rejection.
            logDiag("sync", "change ← device failed", `pot=${event.pot} ${String(err)}`);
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
          logDiag("sync", "state ← device failed", String(err));
        });
        break;
      }
      case "sync_state_request": {
        const since = typeof event.since === "number" ? event.since : null;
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
        const now = Date.now();
        if (now - (offerServedAt.get(fromDeviceId) ?? 0) < OFFER_SERVE_THROTTLE_MS) break;
        offerServedAt.set(fromDeviceId, now);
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
