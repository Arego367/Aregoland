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

const KEY_PREFIX = "aregoland.storage.limit.v1.";
const UNLIMITED = "unlimited";
export const STORAGE_LIMIT_CHANGED_EVENT = "aregoland-storage-limit-changed";

/** Ab diesem Anteil des Limits gilt der Speicher als „fast voll". */
export const STORAGE_NEAR_RATIO = 0.9;

/**
 * Ab diesem Anteil der vom Browser ZUGETEILTEN Menge gilt der Geräte-Speicher
 * selbst als voll — unabhängig davon, ob der Nutzer ein eigenes Limit gesetzt hat
 * (940). Ohne diese zweite Schwelle bliebe der häufigste Fall stumm: Standard ist
 * KEIN Limit, dann rechnet die ganze Limit-Mechanik oben gar nicht mit.
 */
export const DEVICE_QUOTA_NEAR_RATIO = 0.9;

/** Nur „große" Medien erfasst das Nicht-doppeln (kleine kosten nichts). */
export const LARGE_MEDIA_BYTES = 1024 * 1024; // 1 MB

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
    if (raw === null || raw === UNLIMITED) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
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
  const written = writeLocal(LIMIT_KEY, bytes === null ? UNLIMITED : String(Math.floor(bytes)));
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
  if (limitBytes === null || limitBytes <= 0 || usageBytes === null) {
    return { usageBytes, quotaBytes, limitBytes, ratio: null, near: false, over: false };
  }
  const ratio = usageBytes / limitBytes;
  return { usageBytes, quotaBytes, limitBytes, ratio, near: ratio >= STORAGE_NEAR_RATIO, over: ratio >= 1 };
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
  if (limitBytes === null || limitBytes <= 0) return false;
  if (usageBytes === null) return false;
  if (incomingBytes < LARGE_MEDIA_BYTES) return false;
  return (usageBytes + incomingBytes) / limitBytes >= STORAGE_NEAR_RATIO;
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
  if (isKeyStoreFull()) return true;
  if (usageBytes === null || quotaBytes === null || quotaBytes <= 0) return false;
  return usageBytes / quotaBytes >= DEVICE_QUOTA_NEAR_RATIO;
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
  return localWriteFailure() === "full";
}

/**
 * Wofür der Platz im Schlüssel-Speicher draufgeht — Anfang → Name für den
 * Menschen (1445r).
 *
 * **Warum eine Tabelle und keine feste Ansage.** Heute sind es die Momente, die
 * den Platz auffressen (Fotos und Videos liegen dort als Text; eigenes
 * Deckblatt 1461). Das darf die Anzeige aber nicht behaupten, sondern messen:
 * wer aufräumen soll, muss wissen, wo es bei IHM klemmt — nicht, wo es bei den
 * meisten klemmt.
 *
 * **Warum hier reine Zeichenketten stehen und nicht importierte Konstanten**
 * (anders als in `storage-watch-keys.ts`, wo genau das verboten ist): Dort
 * ließe ein umbenannter Schlüssel den Warn-Hinweis still verschwinden — der
 * Schaden wäre unsichtbar. Hier fällt ein umbenannter Schlüssel in „Sonstiges",
 * die Summe stimmt weiter, und die Anzeige bleibt wahr. Dafür bleibt diese
 * Datei frei von den ~26 Modulen, die das Register mitzieht — sie hängt an
 * jedem Medien-Schreibvorgang.
 *
 * Die Reihenfolge entscheidet: der ERSTE passende Anfang gewinnt. Längere,
 * genauere Anfänge stehen darum vor kürzeren.
 */
const STORAGE_USAGE_GROUPS: { prefix: string; labelKey: string }[] = [
  { prefix: "aregoland_moments", labelKey: "settings.storageLimit.groupMoments" },
  { prefix: "aregoland_chat", labelKey: "settings.storageLimit.groupChats" },
  { prefix: "aregoland_space_chat", labelKey: "settings.storageLimit.groupChats" },
  { prefix: "aregoland_diary", labelKey: "settings.storageLimit.groupDiary" },
  { prefix: "aregoland_passwords", labelKey: "settings.storageLimit.groupPasswords" },
  { prefix: "aregoland_vault_cards", labelKey: "settings.storageLimit.groupPasswords" },
  { prefix: "aregoland_vault_filter", labelKey: "settings.storageLimit.groupPasswords" },
  { prefix: "aregoland_vault_passkeys", labelKey: "settings.storageLimit.groupPasswords" },
  { prefix: "aregoland_calendar", labelKey: "settings.storageLimit.groupCalendar" },
  { prefix: "aregoland_contacts", labelKey: "settings.storageLimit.groupPeople" },
  { prefix: "aregoland_weather", labelKey: "settings.storageLimit.groupWeather" },
  { prefix: "aregoland_air_cache_", labelKey: "settings.storageLimit.groupWeather" },
  { prefix: "aregoland_marine_cache_", labelKey: "settings.storageLimit.groupWeather" },
  { prefix: "aregoland_climate_cache_", labelKey: "settings.storageLimit.groupWeather" },
  { prefix: "aregoland_pinboard", labelKey: "settings.storageLimit.groupSpaces" },
  { prefix: "aregoland_poll", labelKey: "settings.storageLimit.groupSpaces" },
  { prefix: "aregoland_shopping", labelKey: "settings.storageLimit.groupSpaces" },
  { prefix: "aregoland_budget", labelKey: "settings.storageLimit.groupSpaces" },
  { prefix: "aregoland_group_", labelKey: "settings.storageLimit.groupSpaces" },
  { prefix: "aregoland_attachment_", labelKey: "settings.storageLimit.groupSpaces" },
  { prefix: "aregoland_pending_guardian_deliveries", labelKey: "settings.storageLimit.groupFamily" },
  { prefix: "aregoland_child", labelKey: "settings.storageLimit.groupFamily" },
  { prefix: "aregoland_audit_", labelKey: "settings.storageLimit.groupFamily" },
  { prefix: "aregoland_theme", labelKey: "settings.storageLimit.groupAppearance" },
  { prefix: "aregoland_background", labelKey: "settings.storageLimit.groupAppearance" },
];

/** Sammel-Zeile für alles, was in keine Gruppe fällt. */
const STORAGE_USAGE_OTHER_LABEL = "settings.storageLimit.groupOther";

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
  const sums = new Map<string, number>();
  for (const entry of entries) {
    const hit = STORAGE_USAGE_GROUPS.find((g) => entry.key.startsWith(g.prefix));
    const label = hit?.labelKey ?? STORAGE_USAGE_OTHER_LABEL;
    sums.set(label, (sums.get(label) ?? 0) + entry.chars);
  }
  const groups = [...sums]
    .map(([labelKey, groupChars]) => ({ labelKey, chars: groupChars }))
    .sort((a, b) => b.chars - a.chars);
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
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return null;
  const limit = loadStorageLimit();
  if (limit !== null && sizeBytes > limit) return { reason: "limit", capacityBytes: limit };
  const { quotaBytes } = getStoragePersistState();
  if (quotaBytes !== null && quotaBytes > 0 && sizeBytes > quotaBytes) {
    return { reason: "device", capacityBytes: quotaBytes };
  }
  return null;
}

let lastEstimateAt = 0;
const ESTIMATE_THROTTLE_MS = 20_000;

/**
 * Zieht die Belegungs-Schätzung höchstens alle 20 s neu (fire-and-forget) —
 * damit die Limit-Entscheidung nach ein paar Schreib-Vorgängen aktuell bleibt,
 * ohne jeden Medien-Schreib einen `estimate()`-Roundtrip zu kosten.
 */
export function maybeRefreshStorageEstimate(): void {
  const now = Date.now();
  if (now - lastEstimateAt < ESTIMATE_THROTTLE_MS) return;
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
const WARN_COOLDOWN_MS = 10 * 60 * 1000;

/**
 * Kurze Warnung, dass der Speicher am Limit ist und neue große Medien nicht
 * mehr doppelt lokal abgelegt werden. Höchstens alle 10 Minuten, damit ein
 * Schwung Downloads nicht den Bildschirm flutet.
 */
export function warnStorageLimitReached(): void {
  const now = Date.now();
  if (now - lastWarnAt < WARN_COOLDOWN_MS) return;
  lastWarnAt = now;
  try {
    // Ein Ausfall im Hintergrund: hier hat gerade niemand einen Knopf gedrückt,
    // die Datei wurde beim Ablegen übersprungen. Als Toast ist das erlaubt —
    // aber nur, weil er AN SEINE STELLE führt (`0 App Module.md` 0.1.20): in die
    // Speicher-Einstellung, wo Stand, Grenze und der Ausweg dauerhaft stehen.
    // Dasselbe Muster wie beim Abgleich-Ausfall der Geräte.
    showAppToast({
      type: "warning",
      text: i18n.t("settings.storageLimit.warnToast"),
      durationMs: 8000,
      onClick: () => window.dispatchEvent(new Event("aregoland-open-storage")),
    });
  } catch {
    /* Toast/i18n nicht bereit — Warnung ist best effort. */
  }
}

// ── Hinweis statt Aufräumen (940) ────────────────────────────────────────────

let lastTightNoticeAt = 0;
let tightNoticeCount = 0;
/**
 * Wie oft der Hinweis nach EINEM App-Start höchstens kommt. Die 10-Minuten-Drossel
 * allein genügt hier nicht: Der Sicherungs-Lauf tickt alle 5 Minuten, ein
 * dauerhaft volles Gerät bekäme also alle 10 Minuten denselben Toast — genau das
 * „Dauer-Nörgeln", das nicht sein soll. Nach dem dritten Mal ist die Botschaft
 * angekommen; wer die App neu startet und immer noch eng ist, wird wieder erinnert.
 */
const MAX_TIGHT_NOTICES_PER_SESSION = 3;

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
  if (tightNoticeCount >= MAX_TIGHT_NOTICES_PER_SESSION) return;
  const now = Date.now();
  if (lastTightNoticeAt !== 0 && now - lastTightNoticeAt < WARN_COOLDOWN_MS) return;
  lastTightNoticeAt = now;
  tightNoticeCount++;
  try {
    showAppToast({
      type: "warning",
      text: i18n.t(opts.cloudOff ? "settings.storageLimit.tightNoCloudToast" : "settings.storageLimit.tightNoConsentToast"),
      durationMs: 10000,
      onClick: () => window.dispatchEvent(new Event("aregoland-open-storage")),
    });
  } catch {
    /* Toast/i18n nicht bereit — Hinweis ist best effort. */
  }
}

/** Menschlich lesbare Byte-Größe (1024er-Basis, B/KB/MB/GB/TB). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  const rounded = n >= 100 || i === 0 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${rounded} ${units[i]}`;
}
