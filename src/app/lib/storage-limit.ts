/**
 * Speicher-Limit (Aufgabe 851, Stufe 1) — geräte-lokale Obergrenze, wie viel
 * Platz die App auf DIESEM Gerät höchstens belegen darf, plus die Warn- und
 * Nicht-doppeln-Politik, die daraus folgt.
 *
 * Warum geräte-lokal: Wie viel Platz frei ist, hängt am Gerät (Handy vs. PC).
 * Darum ein Schlüssel, der NICHT über den Geräte-Abgleich wandert; jedes Gerät
 * trägt sein eigenes Limit. Default: KEIN Limit (`null`) — ohne Wahl ändert sich
 * nichts am bisherigen Verhalten.
 *
 * 2941h: EIN Schlüssel je Gerät (`aregoland.storage.limit.v1`), nicht mehr je
 * Identität (`….v1.<deviceId>`). Die Geräte-ID ist die des aktiven PROFILS: mit
 * zwei Profilen (2.7) galt ein Limit nur im Profil, in dem es gesetzt war,
 * obwohl beide denselben Speicher belegen — und nach einer Wiederherstellung
 * (neue Geräte-ID) war es weg. Der alte Schlüssel des aktiven Profils wird noch
 * gelesen, solange der neue fehlt.
 *
 * Wirkung (Stufe 1, bewusst klein): Nähert sich der belegte Origin-Speicher
 * dem Limit, schreibt die App neue GROSSE Medien nicht mehr ein ZWEITES Mal
 * lokal — konkret den redundanten Wolke-Datei-Cache (`cloud-file-cache.ts`).
 * Das ist gefahrlos: dieser Cache hält nur Kopien von Dateien, die ohnehin
 * schon in der eigenen Cloud liegen — die eine echte Kopie geht nie verloren
 * (eiserne Regel). KEIN automatisches Auslagern bereits vorhandener Daten ins
 * Nest — das ist Stufe 2 (851d), hier bewusst nicht vorgebaut.
 *
 * Belegte/zugeteilte Bytes kommen aus `storage-persist.ts`
 * (`navigator.storage.estimate()`) — dieselbe Quelle wie die Speicher-Anzeige
 * in den Technischen Infos.
 */
import { loadIdentity } from "@/app/auth/identity";
import { getStoragePersistState, refreshStorageEstimate } from "@/app/lib/storage-persist";
import { localWriteFailure, measureLocalStore, readLocal, writeLocal, localKey, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import { showAppToast } from "@/app/lib/app-toast";
import i18n from "@/i18n/i18n";
import { appLocale } from "@/app/lib/clock-format";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import { keyStoreFull, storageToast } from "@/app/lib/storage-transfer-rules";

const KEY_PREFIX = "aregoland.storage.limit.v1.";
export const STORAGE_LIMIT_CHANGED_EVENT = "aregoland-storage-limit-changed";

/*
 * 4933h: the rules are the core's (card App part `storagelimit`,
 * `core/src/cards/app/storage_limit.rs`, card 0 0.134.8): how the stored
 * limit reads back and is written, the pressure (near from 90 % of the
 * limit), when a second copy is left out (from 1 MB, at 90 %), when the
 * device itself is tight (a full key store, 90 % of the quota), whether a
 * file can lie here at all, the groups of the key store, how often the
 * estimate, the warning and the notice come, and a size for people; since
 * 5988e also which refusal makes the key store full and the toasts' texts
 * and durations (`storage-transfer-rules.ts`).
 * Numbers cross as `String(n)`. The device's store, the estimate, the last
 * times, the toasts and the change event stay here.
 */
function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { storagelimit: { q, a: JSON.stringify(a) } });
}

/** A number as it crosses: `String(n)`, none as `null`. */
function num(n: number | null): string | null {
  return n === null ? null : String(n);
}

/** `null` = kein Limit (Unbegrenzt, Default). */
export type StorageLimit = number | null;

const LIMIT_KEY = localKey("aregoland.storage.limit.v1", {
  stays: "device",
  why: "Wie viel Platz die App belegen darf, hängt am Gerät — für alle Profile darauf.",
});
// Vor 2941h: je Identität. Nur noch gelesen (Übernahme), nie geschrieben.
const legacyLimitKeyOf = localKeyFamily(KEY_PREFIX, {
  stays: "device",
  why: "Altes Limit je Profil-Identität; nur noch als Übernahme gelesen.",
});

function legacyLimitKey(): LocalKey | null {
  const deviceId = loadIdentity()?.deviceId;
  return deviceId ? legacyLimitKeyOf(deviceId) : null;
}

/** Gemerktes Limit dieses Geräts (`null` = unbegrenzt/Default/unbekannt). */
export function loadStorageLimit(): StorageLimit {
  try {
    // Ueber `readLocal` (1409n) — dieselbe Sicht, in die {@link saveStorageLimit}
    // schreibt: sonst meldete die Seite „kein Limit", waehrend das eben gesetzte
    // auf dem Nachhol-Brett liegt.
    let raw = readLocal(LIMIT_KEY);
    if (raw === null) {
      const legacy = legacyLimitKey();
      raw = legacy ? readLocal(legacy) : null;
    }
    const n = ask<string | null>("limitOf", { raw });
    return n === null ? null : Number(n);
  } catch {
    return null;
  }
}

/**
 * Limit setzen (`null` = unbegrenzt) und Änderungs-Event feuern. `false` heisst,
 * das Limit liegt NICHT (1409h).
 *
 * **Warum ausgerechnet hier der ehrliche Weg zaehlt.** Ein Speicher-Melder, der
 * selbst am vollen Speicher scheitert, versagt genau in dem Fall, fuer den es
 * ihn gibt: Der Mensch kommt auf diese Seite, WEIL nichts mehr hineingeht, setzt
 * ein Limit — und die Seite meldete Erfolg, waehrend nichts abgelegt wurde. Ein
 * Ja der App muss wahr sein (**P16**).
 *
 * Ueber `writeLocal` heisst zugleich: eine Ablehnung hier zaehlt im
 * Ablehnungs-Zaehler des Verteilers mit. Das ist anders als bei den
 * Hintergrund-Markern (`weather.ts`, `chat-media.ts`), die bewusst blind
 * bleiben — und es ist richtig so: hier steht ein Mensch davor und legt gerade
 * etwas ab. Genau der Fall, fuer den der Zaehler gedacht ist.
 */
export function saveStorageLimit(bytes: StorageLimit): boolean {
  const written = writeLocal(LIMIT_KEY, ask<string>("rawOf", { bytes: num(bytes) }));
  try {
    window.dispatchEvent(new CustomEvent(STORAGE_LIMIT_CHANGED_EVENT));
  } catch {
    /* kein window (Test/SSR) — egal. */
  }
  return written;
}

/** Auf Limit-Änderungen (auch aus einem anderen Tab/Screen) hören. */
export function subscribeStorageLimit(fn: () => void): () => void {
  window.addEventListener(STORAGE_LIMIT_CHANGED_EVENT, fn);
  return () => window.removeEventListener(STORAGE_LIMIT_CHANGED_EVENT, fn);
}

export interface StoragePressure {
  /** Belegte Origin-Bytes (`null` = unbekannt). */
  usageBytes: number | null;
  /** Vom Browser zugeteilte Quota (`null` = unbekannt). */
  quotaBytes: number | null;
  /** Gesetztes Limit (`null` = unbegrenzt). */
  limitBytes: number | null;
  /** Anteil belegt/Limit (`null` wenn unbegrenzt oder unbekannt). */
  ratio: number | null;
  /** Belegung ≥ Warn-Schwelle des Limits. */
  near: boolean;
  /** Belegung ≥ Limit. */
  over: boolean;
}

/** Reine Rechnung — testbar ohne Browser. */
export function pressureFrom(
  usageBytes: number | null,
  limitBytes: number | null,
  quotaBytes: number | null,
): StoragePressure {
  const p = ask<{ ratio: string | null; near: boolean; over: boolean }>("pressure", { usage: num(usageBytes), limit: num(limitBytes) });
  return { usageBytes, quotaBytes, limitBytes, ratio: p.ratio === null ? null : Number(p.ratio), near: p.near, over: p.over };
}

/**
 * Reine Entscheidung: soll eine NEUE redundante Lokal-Kopie dieser Größe
 * unterbleiben? Nur bei gesetztem Limit, nur für große Medien, und nur wenn die
 * Kopie das Gerät ans/übers Limit brächte. Ohne Limit oder ohne bekannten
 * Belegungs-Wert: immer `false` (bisheriges Verhalten, es ändert sich nichts).
 */
export function shouldSkipCopyFor(
  incomingBytes: number,
  usageBytes: number | null,
  limitBytes: number | null,
): boolean {
  return ask<boolean>("skipCopy", { incoming: String(incomingBytes), usage: num(usageBytes), limit: num(limitBytes) });
}

/**
 * Reine Rechnung (940): Ist der GERÄTE-Speicher selbst eng — also die Belegung
 * nahe der vom Browser zugeteilten Menge? Zählt unabhängig vom selbst gesetzten
 * Limit. Unbekannte oder unsinnige Werte ⇒ `false` (nichts behaupten, was wir
 * nicht wissen).
 */
export function isDeviceStorageTight(usageBytes: number | null, quotaBytes: number | null): boolean {
  // 1445r: Der Schlüssel-Speicher zuerst — er hat seinen EIGENEN Deckel, den
  // `estimate()` nie sieht. Ist er voll, ist der Platz eng, egal was die
  // Schätzung unten sagt. Und das ist nichts Geratenes: es steht fest, weil ein
  // Schreibvorgang WIRKLICH abgelehnt wurde.
  return ask<boolean>("tight", { full: isKeyStoreFull(), usage: num(usageBytes), quota: num(quotaBytes) });
}

/**
 * Ist der Schlüssel-Speicher voll? (1445r)
 *
 * **Gemessen, nicht gerechnet.** Wie viel dort hineinpasst, sagt kein Browser
 * an — eine Schwelle wie „90 % von X" bräuchte ein geratenes X (**A17**). Was
 * die App dagegen sicher weiß: ob gerade ein Schreibvorgang abgelehnt wurde.
 * Genau das ist die Frage, auf die es ankommt, und sie ist ohne Raten zu
 * beantworten.
 *
 * `blocked` (privates Fenster) zählt hier NICHT als voll: dort ist nichts
 * voll, dort ist alles zu — Aufräumen hilft nicht, und die Nicht-doppeln-
 * Politik hätte nichts, woran sie etwas änderte.
 */
export function isKeyStoreFull(): boolean {
  return keyStoreFull(localWriteFailure());
}

/*
 * Wofür der Platz im Schlüssel-Speicher draufgeht (1445r): die Tabelle
 * Anfang → Name für den Menschen steht seit 4933h im Kern (Teil
 * `storagelimit`, Frage `groups`). Reine Zeichenketten statt importierter
 * Schlüssel-Konstanten, der erste passende Anfang gewinnt, der Rest fällt in
 * „Sonstiges" — so bleibt die Summe wahr, auch wenn ein Schlüssel umbenannt
 * wird, und diese Datei frei vom Schlüssel-Register.
 */

/** Eine Zeile der Aufschlüsselung: wofür der Platz draufgeht. */
export interface KeyStoreGroup {
  /** i18n-Schlüssel des Namens. */
  labelKey: string;
  chars: number;
}

/**
 * Der Schlüssel-Speicher, aufgeschlüsselt (1445r) — was liegt da, und wofür.
 *
 * Nur die Gruppen, die wirklich etwas belegen, absteigend. Wer aufräumen soll,
 * muss wissen, wo es bei IHM klemmt; darum wird gezählt statt behauptet.
 */
export function measureKeyStore(): { chars: number; groups: KeyStoreGroup[]; full: boolean } {
  const { chars, entries } = measureLocalStore();
  const groups = ask<KeyStoreGroup[]>("groups", { entries: entries.map((e) => [e.key, String(e.chars)]) });
  return { chars, groups, full: isKeyStoreFull() };
}

/** Aktueller Druck aus dem gemerkten Schätz-Stand + Limit. */
export function computeStoragePressure(): StoragePressure {
  const { usageBytes, quotaBytes } = getStoragePersistState();
  return pressureFrom(usageBytes, loadStorageLimit(), quotaBytes);
}

/**
 * 870r: Warum eine Datei nicht auf dieses Gerät passt — `null` heißt: sie passt
 * (oder es lässt sich nichts Belastbares sagen).
 */
export type StorageFitBlocker = {
  /** `limit` = das selbst gesetzte Limit, `device` = was der Browser der App gibt. */
  reason: "limit" | "device";
  /** Die Obergrenze, an der sie scheitert. */
  capacityBytes: number;
};

/**
 * Kann eine Datei dieser Größe hier ÜBERHAUPT liegen?
 *
 * Gefragt wird nach dem Unmöglichen, nicht nach dem Engen: nur wenn die Datei
 * für sich allein größer ist als die Obergrenze, kann kein Aufräumen der Welt
 * sie unterbringen. Ist es bloß gerade voll, ist das die normale Platznot — dafür
 * gibt es den Druck-Lauf, und die Datei kommt an, sobald er Platz gemacht hat.
 *
 * Der Unterschied ist wichtig, weil an ihm eine Abwägung hängt: für eine Datei,
 * die ankommen KANN, darf die App Platz schaffen (mit Erlaubnis notfalls bis
 * hin zum Verkleinern behaltener Fotos). Für eine, die nie ankommen kann, wäre
 * jedes geopferte Original reiner Verlust — deshalb wird so eine Übertragung
 * gar nicht erst begonnen.
 *
 * Zwei Obergrenzen, in dieser Reihenfolge: das selbst gesetzte Limit (der Nutzer
 * hat es gesetzt, damit es gilt) und die vom Browser zugeteilte Menge. Ist
 * weder das eine gesetzt noch die andere bekannt, wird nichts behauptet.
 */
export function storageFitBlocker(sizeBytes: number): StorageFitBlocker | null {
  const blocker = ask<{ reason: StorageFitBlocker["reason"]; capacityBytes: string } | null>("fit", {
    size: String(sizeBytes),
    limit: num(loadStorageLimit()),
    quota: num(getStoragePersistState().quotaBytes),
  });
  return blocker === null ? null : { reason: blocker.reason, capacityBytes: Number(blocker.capacityBytes) };
}

let lastEstimateAt = 0;

/**
 * Zieht die Belegungs-Schätzung höchstens alle 20 s neu (fire-and-forget) —
 * damit die Limit-Entscheidung nach ein paar Schreib-Vorgängen aktuell bleibt,
 * ohne jeden Medien-Schreib einen `estimate()`-Roundtrip zu kosten.
 */
export function maybeRefreshStorageEstimate(): void {
  const now = Date.now();
  if (!ask<boolean>("refreshDue", { now: String(now), last: String(lastEstimateAt) })) return;
  lastEstimateAt = now;
  void refreshStorageEstimate();
}

/**
 * Entscheidungs-Haken für den Medien-Schreibpfad (`putCachedFile`): soll die
 * redundante Zweitkopie dieser Größe wegen des Speicher-Limits unterbleiben?
 * Stößt nebenbei eine (gedrosselte) Auffrischung der Schätzung an.
 */
export function shouldSkipRedundantLocalCopy(incomingBytes: number): boolean {
  maybeRefreshStorageEstimate();
  const { usageBytes } = getStoragePersistState();
  return shouldSkipCopyFor(incomingBytes, usageBytes, loadStorageLimit());
}

/** Wird von `putCachedFile` geworfen, wenn wegen des Limits nicht gedoppelt wird. */
export class StorageLimitSkip extends Error {
  constructor() {
    super("storage_limit_skip");
    this.name = "StorageLimitSkip";
  }
}

let lastWarnAt = 0;

/**
 * Kurze Warnung, dass der Speicher am Limit ist und neue große Medien nicht
 * mehr doppelt lokal abgelegt werden. Höchstens alle 10 Minuten, damit ein
 * Schwung Downloads nicht den Bildschirm flutet.
 */
export function warnStorageLimitReached(): void {
  const now = Date.now();
  if (!ask<boolean>("warnDue", { now: String(now), last: String(lastWarnAt) })) return;
  lastWarnAt = now;
  try {
    // Ein Ausfall im Hintergrund: hier hat gerade niemand einen Knopf gedrückt,
    // die Datei wurde beim Ablegen übersprungen. Als Toast ist das erlaubt —
    // aber nur, weil er AN SEINE STELLE führt (`0 App Module.md` 0.1.20): in die
    // Speicher-Einstellung, wo Stand, Grenze und der Ausweg dauerhaft stehen.
    // Dasselbe Muster wie beim Abgleich-Ausfall der Geräte.
    const toast = storageToast("warn");
    showAppToast({
      type: "warning",
      text: i18n.t(toast.text),
      durationMs: toast.durationMs,
      onClick: () => window.dispatchEvent(new Event("aregoland-open-storage")),
    });
  } catch {
    /* Toast/i18n nicht bereit — Warnung ist best effort. */
  }
}

// ── Hinweis statt Aufräumen (940) ────────────────────────────────────────────

let lastTightNoticeAt = 0;
/*
 * Wie oft der Hinweis nach EINEM App-Start höchstens kommt, sagt der Kern
 * (`noticeDue`: dreimal, und höchstens alle 10 Minuten). Die 10-Minuten-Drossel
 * allein genügt nicht: Der Sicherungs-Lauf tickt alle 5 Minuten, ein dauerhaft
 * volles Gerät bekäme sonst alle 10 Minuten denselben Toast — genau das
 * „Dauer-Nörgeln", das nicht sein soll.
 */
let tightNoticeCount = 0;

/**
 * Kurzer Hinweis, dass der Platz eng wird und die App von sich aus NICHTS
 * wegräumt (940, Aras: „Wir dürfen gerne einen Hinweis geben, aber nicht
 * eigenständig aufräumen"). Nennt beide Wege: selbst Platz schaffen oder die
 * Erlaubnis geben. Kein Dialog, nichts blockiert.
 *
 * 2941h: `cloudOff` — ohne eingeschalteten Cloud-Abgleich hülfe die Erlaubnis
 * nicht (sie reduziert nur, was sicher in der eigenen Cloud liegt). Dann nennt
 * der Hinweis nur den einen Weg, der bleibt.
 */
export function noticeCleanupNotAllowed(opts: { cloudOff?: boolean } = {}): void {
  const now = Date.now();
  if (!ask<boolean>("noticeDue", { now: String(now), last: String(lastTightNoticeAt), count: String(tightNoticeCount) })) return;
  lastTightNoticeAt = now;
  tightNoticeCount++;
  try {
    const toast = storageToast("notice", opts.cloudOff);
    showAppToast({
      type: "warning",
      text: i18n.t(toast.text),
      durationMs: toast.durationMs,
      onClick: () => window.dispatchEvent(new Event("aregoland-open-storage")),
    });
  } catch {
    /* Toast/i18n nicht bereit — Hinweis ist best effort. */
  }
}

/** Number and unit are the core's; the number is written in the language (7348). */
function sizeText(bytes: number, decimal: boolean, locale: string): string {
  const { n, unit } = ask<{ n: number; unit: string }>("size", { bytes: String(bytes), decimal });
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1, useGrouping: false }).format(n)} ${unit}`;
}

/** A file or storage size for people in the app language, 1024 steps („1,5 MB"). */
export function formatBytes(bytes: number, locale: string = appLocale()): string {
  return sizeText(bytes, false, locale);
}

/** The space of a provider or a Nest, 1000 steps like its limit field („1,5 TB"). */
export function formatStorage(bytes: number): string {
  return sizeText(bytes, true, appLocale());
}
