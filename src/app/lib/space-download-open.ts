/**
 * Aregoland — einen gebundenen Eintrag öffnen (Card 6.95, Aufgabe 1081b).
 *
 * Der EINE Weg zum Klartext eines gebundenen Download-Eintrags. Es gibt keinen
 * zweiten, und das ist der Sinn: ein offener Eintrag darf als Datei aus der App
 * heraus (`saveToDisk`, frei weitergebbar), ein gebundener nie. Hier entsteht
 * sein Klartext ausschließlich im Arbeitsspeicher, als kurzlebige Objekt-Adresse
 * für ein `<img>`/`<video>`/`<audio>` in unserer eigenen Oberfläche.
 *
 * DER ABLAUF, wenn jemand einen gebundenen Eintrag öffnet:
 *  1. **Gesperrt?** Steht die App-Sperre gerade davor, gibt es nichts. Wer das
 *     Gerät in der Hand hält, kommt so an den Inhalt nicht heran (**S16**).
 *  2. **Berechtigung.** Der Eintrags-Schlüssel wird aus der vom Haus
 *     unterschriebenen Berechtigung ausgepackt — gewrappt auf den KONTO-Schlüssel
 *     (`loadMyDownloadKey`). Ohne sie ist hier Schluss; der Blob auf dem Gerät
 *     nützt dann niemandem.
 *  3. **Bytes.** Erst die gebundene Ablage (`space-download-vault.ts`), sonst der
 *     Speicher des Hauses — und was von dort kommt, bleibt danach liegen, damit
 *     es beim nächsten Mal ohne Brücke geht.
 *  4. **Aufmachen** im Arbeitsspeicher, mit Gegenrechnung des SHA-256.
 *  5. **Objekt-Adresse** heraus, in einem Register vermerkt.
 *
 * IN STÜCKEN (1215a): Ein großer Eintrag liegt weder im Haus noch auf dem Gerät
 * am Stück. Dann läuft Schritt 3 und 4 Stück für Stück — holen, aufmachen,
 * prüfen, weg damit — und der Hash über das Ganze läuft dabei mit. Im
 * Arbeitsspeicher liegt nie mehr als ein Stück; der Klartext sammelt sich als
 * Blob, den der Browser selbst verwaltet.
 *
 * EINE REIHENFOLGE ÄNDERT SICH DABEI: am Stück wird erst geprüft und dann
 * abgelegt („was nicht aufgeht, soll gar nicht erst liegen bleiben"). In Stücken
 * geht das nicht — dafür müsste alles gleichzeitig da sein, also genau das, was
 * hier fallen soll. Stattdessen wird Stück für Stück abgelegt, und stimmt am
 * Ende der Hash nicht, wird das Abgelegte wieder weggeräumt. Bis dahin gilt es
 * als „angefangen" und damit als nicht vorhanden.
 *
 * UND WIEDER ZU: jede ausgegebene Adresse wird zurückgenommen, wenn der Aufrufer
 * loslässt (`release()`) — und ohne sein Zutun, sobald die App zugeht
 * (`APP_LOCK_STATE_EVENT`). Sonst hinge der Klartext weiter im Speicher und
 * hinter dem Sperr-Schirm an einer Adresse, die jede Stelle der App laden kann.
 *
 * WAS WIR HIER NICHT VERSPRECHEN (**S7**): dass sich der Inhalt nicht kopieren
 * lässt. Wer sein eigenes Gerät auseinandernimmt, kommt an den Konto-Schlüssel
 * und damit an alles — bei offenem Quellcode (**R9**) steht sogar nachlesbar,
 * wo. Was hier aufhört, ist das beiläufige Weitergeben. Dieselbe Ehrlichkeit wie
 * bei S9 und S16, und kein Wort darüber hinaus.
 */
import { APP_LOCK_STATE_EVENT, isAppLockedNow } from '@/app/auth/app-lock';
import { loadMyDownloadKey, requestDownloadEntitlements } from '@/app/lib/space-download-entitlements';
import {
  fetchSpaceDownloadCipher,
  fetchSpaceDownloadChunk,
  readSpaceDownloadChunk,
  decryptSpaceDownloadBytes,
  downloadChunkPlan,
  type SpaceIndexDownloadRecord,
} from '@/app/lib/space-downloads';
import {
  getVaultCipher, getVaultEntryInfo, getVaultChunk, listVaultChunkIndexes,
  putVaultEntry, beginVaultChunks, putVaultChunk, finishVaultChunks,
  dropVaultChunk, dropVaultEntry, markVaultEntryPending,
  wasKeptOnDevice, VaultFullError,
} from '@/app/lib/space-download-vault';
import { ensureStoragePersisted } from '@/app/lib/storage-persist';
import { openSha256Stream } from '@/app/lib/sha256-stream';
import { storedSizeFor } from '@/app/lib/space-download-chunks';
import {
  streamingAvailable, openStreamUrl, releaseAllStreams,
} from '@/app/lib/space-download-stream';
import type { FolderKey } from '@/app/lib/space-cloud-folder-key';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

// 4015f: what opening decides runs on the core (`core/src/cards/house/
// download_open.rs`, card 6 6.141 part 8f, start module) — how a content is
// shown, the gate, the way, what this device carries on the blob way, the
// chunk reader's start, when the whole hash is due and what is told. The
// IndexedDB, the network, the AES, the hashing and the object addresses stay
// here.

/** `navigator.deviceMemory` as JSON carries it (`Infinity` has no JSON; the largest number reaches the same wall). */
function deviceMemory(): number | undefined {
  const nav = typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { deviceMemory?: number });
  const gib = nav?.deviceMemory;
  return gib === Infinity ? Number.MAX_VALUE : gib;
}

/**
 * Wie ein gebundener Inhalt in der App gezeigt werden kann.
 *
 * `'none'` heißt: gar nicht — und dann sagen wir das, statt ein leeres Fenster
 * zu zeigen (**S7**). Es heißt ausdrücklich NICHT „dann eben an eine andere App
 * weiterreichen": das wäre der Weg aus dem Schutz heraus (**S16**).
 *
 * Zwei Sonderfälle, die nicht dort landen, wo man sie erwartet:
 *  - **SVG** ist kein Bild-Fall. Eine Objekt-Adresse ist gleich-herkünftig, und
 *    ein SVG darf Skripte tragen — in einem `<img>` liefe fremder Code in
 *    unserer App. Es ist Text, also wird es als Text gezeigt.
 *  - **PDF** ist kein Text-Fall und auch kein eigener: den eingebauten
 *    Betrachter des Systems anzustoßen hieße, den Inhalt genau dorthin zu geben,
 *    wo er nie hinsoll.
 */
export type BoundViewerShape = 'image' | 'video' | 'audio' | 'text' | 'none';

export function viewerShapeFor(mimeType: string): BoundViewerShape {
  return houseRoles('viewerShapeFor', { mimeType: T(mimeType) });
}

/** Ein geöffneter gebundener Inhalt — gültig, bis `release()` läuft. */
export interface OpenBoundContent {
  /** Objekt-Adresse für das Anzeige-Element. Nach `release()` tot. */
  url: string;
  mimeType: string;
  fileName: string;
  /** Klartext-Größe in Bytes. */
  sizeBytes: number;
  /** Lag der Geheimtext schon auf diesem Gerät? (Nur zur Anzeige.) */
  fromDevice: boolean;
  /**
   * Kommt der Inhalt als STROM (Bereichs-Adresse, 1215b) statt als fertiger
   * Blob? Dann ist beim Öffnen noch nichts geholt, und `sizeBytes` ist die
   * Angabe aus dem Datensatz statt einer gemessenen Länge.
   */
  streamed?: boolean;
  /**
   * Der Inhalt lag auf diesem Gerät und wurde vom System weggeräumt — er wird
   * gerade neu geholt. Kein Fehler, aber eine Auskunft, die dem Menschen zusteht
   * (1215c, **P14**).
   */
  wasEvicted?: boolean;
  /** Adresse zurücknehmen. Mehrfach aufrufbar. */
  release(): void;
}

/**
 * Kein Weg zu den Bytes — keine Brücke online, kein Direkt-Adapter.
 *
 * `wasEvicted` (1215c) unterscheidet zwei Lagen, die sich für den Menschen sehr
 * verschieden anfühlen: „war nie hier" (dann fehlt eben eine Brücke) und „lag
 * hier und ist vom System weggeräumt worden". Das Zweite ist kein Fehler der
 * App, aber es ist eine Auskunft, die ihm zusteht (**P14**).
 */
export class BoundContentUnreachableError extends Error {
  constructor(public readonly wasEvicted = false) {
    super('space_download_unreachable');
    this.name = 'BoundContentUnreachableError';
  }
}

/**
 * Diese Datei ist zu groß, um sie auf DIESEM Weg zu zeigen (1215c).
 *
 * Es ist die eine harte Grenze, die nach dem Umbau übrig bleibt: ohne
 * Service Worker gibt es keinen Bereichs-Server, also muss der Inhalt als EIN
 * Blob zusammengesetzt werden — und ein Blob ab {@link BLOB_VIEW_MAX_BYTES} ist
 * nicht mehr lesbar, samt jedem Ausschnitt daraus (gemessen). Früher lief die
 * App in genau diese Wand und starb dabei ohne Fehler. Jetzt steht es VORHER da,
 * mit Grund und mit dem, was hilft.
 */
export class ContentTooLargeError extends Error {
  constructor(
    public readonly sizeBytes: number,
    public readonly limitBytes: number,
  ) {
    super('space_download_too_large');
    this.name = 'ContentTooLargeError';
  }
}

/**
 * Die gemessene Grenze eines Blobs: ab hier lässt er sich nicht mehr lesen —
 * auch ein 8-MB-Ausschnitt daraus nicht (`NotReadableError`). Keine Zahl von
 * uns, sondern eine feste Grenze des Browsers; ein größeres Gerät hebt sie
 * nicht auf. Sie ist aber nur die ZWEITE Wand.
 */
export const BLOB_VIEW_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * Die ERSTE Wand, und die eigentliche: der Blob-Weg braucht die Datei am Stück
 * im Speicher. Gemessen (Gegenprobe 1215d, in einer 2-GB-Schranke): 1536 MB →
 * Spitze 1848 MB, geht; 1664 MB → 1978 MB, geht; **1792 MB → die Anzeige-Einheit
 * ist weg, ohne Fehler**. Die Spitze liegt also rund 300 MB über der Dateigröße,
 * und wo die Schranke steht, hängt am GERÄT — nicht an einer Zahl von uns.
 * Genau daran ist die feste 2-GiB-Warnung vorbeigelaufen: zwischen ~1,7 GB und
 * 2 GiB starb die App weiter still.
 */
// const BLOB_PEAK_OVERHEAD_BYTES = 300 MiB — on the core since 4015f.

/**
 * Wie viel vom Geräte-Speicher der Anzeige-Einheit überhaupt zusteht. Der
 * Browser sagt es uns nicht; die Hälfte ist die vorsichtige Annahme, die zur
 * Messung passt (ein Gerät mit 4 GB gibt der Anzeige rund 2 GB — dort ging
 * 1664 MB und starb 1792 MB, und diese Rechnung sagt 1748 MB).
 */
// const RENDERER_MEMORY_SHARE = 0.5 — on the core since 4015f.

/**
 * Sagt das Gerät gar nicht, wie viel Speicher es hat (Firefox, Safari), gilt
 * diese vorsichtige Grenze. Lieber eine ehrliche Absage mit Ausweg als ein
 * stiller Tod — genau das ist der Sinn der ganzen Sache (**P14**).
 */
// const BLOB_VIEW_UNKNOWN_MAX_BYTES = 1 GiB — on the core since 4015f.

/**
 * Was DIESES Gerät auf dem Blob-Weg noch anzeigen kann. Fragt den Speicher des
 * Geräts (`navigator.deviceMemory`, gerundete GB — genau die Browser, die den
 * Weg überhaupt noch nehmen, melden ihn) und rechnet den gemessenen Aufschlag
 * heraus. Die feste Browser-Wand bleibt die Obergrenze.
 *
 * Exportiert, damit die Oberfläche dieselbe Zahl nennen kann, gegen die geprüft
 * wurde — eine Meldung mit einer anderen Zahl wäre schlimmer als keine.
 */
export function blobViewLimitBytes(): number {
  return houseRoles('blobViewLimitBytes', { deviceMemory: T(deviceMemory()) });
}

/** Warum ein Inhalt nicht auf dem Gerät bleiben konnte (1215c). */
export interface StoreIssue {
  spaceId: string;
  entryId: string;
  /** `limit` = selbst gesetztes Limit, `device` = was der Browser hergibt, `error` = Speicher zickt. */
  reason: 'limit' | 'device' | 'error';
  /** Die Obergrenze, an der es scheitert (bei `error` unbekannt). */
  capacityBytes?: number;
}

/**
 * Feuert, wenn ein Inhalt gezeigt werden konnte, aber NICHT auf dem Gerät
 * bleiben durfte. Vorher wurde das still verschluckt: der Inhalt erschien, das
 * Abzeichen „Auf diesem Gerät" blieb einfach aus, und niemand sagte warum —
 * ein „geht nicht" ohne Grund (**P14**).
 */
export const DOWNLOAD_STORE_ISSUE_EVENT = 'aregoland-space-download-store-issue';

/** What a failed store tells (the core names the reason; a full store its bound). */
function storeIssueOf(entry: SpaceIndexDownloadRecord, err: unknown): StoreIssue {
  const full = err instanceof VaultFullError;
  return houseRoles('openStoreIssue', {
    spaceId: T(entry.spaceId), entryId: T(entry.id), full: T(full),
    reason: T(full ? err.reason : undefined), capacityBytes: T(full ? err.capacityBytes : undefined),
  });
}

function reportStoreIssue(issue: StoreIssue): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent<StoreIssue>(DOWNLOAD_STORE_ISSUE_EVENT, { detail: issue }));
  } catch { /* SSR/Tests */ }
}

/** Keine (gültige) Berechtigung des Hauses auf mein Konto. */
export class NoEntitlementError extends Error {
  constructor() {
    super('space_download_no_entry_key');
    this.name = 'NoEntitlementError';
  }
}

/** Die App ist gerade zu — erst entsperren (**S16**). */
export class AppLockedError extends Error {
  constructor() {
    super('space_download_app_locked');
    this.name = 'AppLockedError';
  }
}

// ── Register der offenen Adressen ───────────────────────────────────────────

const liveUrls = new Set<string>();
let lockWatcherWired = false;

function revoke(url: string): void {
  if (!liveUrls.delete(url)) return;
  try { URL.revokeObjectURL(url); } catch { /* schon weg */ }
}

/**
 * Alles Offene fallen lassen. Läuft beim Zugehen der App und steht dem Aufrufer
 * offen (Abmelden, Profil-Wechsel, Konto-Wipe).
 */
export function releaseAllOpenBoundContent(): void {
  for (const url of Array.from(liveUrls)) revoke(url);
  // Ein Strom hängt nicht an einer Objekt-Adresse, sondern an einer Kennung im
  // Register — er muss eigens zurückgenommen werden, sonst beantwortete der
  // Service Worker sie hinter dem Sperr-Schirm weiter (**S16**).
  releaseAllStreams();
}

function wireLockWatcher(): void {
  if (lockWatcherWired || typeof window === 'undefined') return;
  lockWatcherWired = true;
  window.addEventListener(APP_LOCK_STATE_EVENT, () => {
    if (isAppLockedNow()) releaseAllOpenBoundContent();
  });
}

// ── Öffnen ──────────────────────────────────────────────────────────────────

/**
 * Einen gebundenen Eintrag zum Ansehen aufmachen.
 *
 * Wirft statt still zu scheitern — der Aufrufer sagt dem Menschen, woran es
 * liegt (gesperrt / keine Berechtigung / nicht erreichbar / falsche Bytes),
 * statt ein leeres Fenster zu zeigen.
 */
export async function openBoundDownload(
  entry: SpaceIndexDownloadRecord,
): Promise<OpenBoundContent> {
  const gate = houseRoles<'not_bound' | 'locked' | null>('openGate', { access: T(entry.access), locked: T(isAppLockedNow()) });
  if (gate === 'not_bound') throw new Error('space_download_not_bound');
  wireLockWatcher();
  if (gate === 'locked') throw new AppLockedError();

  // Zuerst die Berechtigung: ohne sie holen wir gar nichts erst herunter. Sie
  // muss auf die Schlüssel-Generation lauten, die der Datensatz nennt — eine
  // ältere (die Datei wurde mit neuem Schlüssel ersetzt) zählt nicht. Dann
  // fragen wir die aktuelle nach, statt mit dem alten Schlüssel die heile
  // Ablage für „falsche Bytes" zu halten und wegzuwerfen.
  const entryKey = await loadMyDownloadKey(entry.spaceId, entry.id, entry.entryKeyId);
  const plan = downloadChunkPlan(entry);
  const route = houseRoles<'no_entitlement' | 'stream' | 'blob'>('openRoute', {
    hasKey: T(!!entryKey), planned: T(!!plan), streaming: T(!!entryKey && !!plan && streamingAvailable()),
  });
  if (route === 'no_entitlement' || !entryKey) {
    void requestDownloadEntitlements(entry.spaceId).catch(() => {});
    throw new NoEntitlementError();
  }

  // DER STROM-WEG (1215b): Ein gestückelter Eintrag geht als Bereichs-Adresse
  // heraus, sobald es hier einen Service Worker gibt. Dann wird VORHER nichts
  // geholt — der Abspieler fragt die Bytes an, die er gerade braucht, und ein
  // Sprung an Minute 40 holt genau die zwei Stücke, die dort liegen.
  if (route === 'stream' && plan) {
    const streamed = await openChunkedStream(entry, entryKey, plan);
    if (streamed) return streamed;
  }

  // AB HIER IST ES DER BLOB-WEG — und was DIESES Gerät darauf nicht trägt, wird
  // VORHER gesagt (1215c/1215n, **P14**). Die Prüfung steht bewusst hier und
  // nicht oben: ob es einen Strom gibt, weiß man erst, wenn er versucht wurde;
  // eine Prüfung davor ließe genau den Fall durch, in dem der Strom scheitert.
  // Früher lief die App hier in die Wand und starb ohne Fehler — kein `catch`
  // griff, niemand konnte etwas erklären.
  const fits = houseRoles<{ limitBytes: number; tooLarge: boolean }>('openBlobFits', { sizeBytes: T(entry.sizeBytes), deviceMemory: T(deviceMemory()) });
  if (fits.tooLarge) {
    throw new ContentTooLargeError(entry.sizeBytes, fits.limitBytes);
  }

  const { blob, fromDevice, wasEvicted } = plan
    ? await gatherChunked(entry, entryKey, plan)
    : await gatherWhole(entry, entryKey);

  const url = URL.createObjectURL(blob);
  liveUrls.add(url);
  // Zwischen der Prüfung oben und hier liegt ein Download: bei einer großen
  // Datei kann die Auto-Sperre genau dazwischen zugegangen sein. Das Fallenlassen
  // hätte diese Adresse dann noch nicht gekannt — sie stünde hinter dem
  // Sperr-Schirm offen. Darum eintragen, dann noch einmal nachsehen.
  if (isAppLockedNow()) { revoke(url); throw new AppLockedError(); }

  return {
    url,
    mimeType: houseRoles<string>('openMime', { mimeType: T(entry.mimeType) }),
    fileName: entry.fileName,
    sizeBytes: blob.size,
    fromDevice,
    wasEvicted,
    release: () => revoke(url),
  };
}

/**
 * Den Eintrag als Bereichs-Adresse aufmachen. Nichts wird vorab geholt; was ein
 * Abspieler anfragt, wird Stück für Stück nachgezogen und dabei abgelegt.
 *
 * `null` heißt „geht hier nicht" (kein Service Worker mehr da) — dann nimmt der
 * Aufrufer den fertigen Blob.
 */
async function openChunkedStream(
  entry: SpaceIndexDownloadRecord,
  entryKey: FolderKey,
  plan: { chunkBytes: number; chunkCount: number },
): Promise<OpenBoundContent | null> {
  const reader = await makeChunkReader(entry, entryKey, plan, { autoVerify: true });
  const handle = await openStreamUrl({
    sizeBytes: entry.sizeBytes,
    chunkBytes: plan.chunkBytes,
    chunkCount: plan.chunkCount,
    mimeType: houseRoles<string>('openMime', { mimeType: T(entry.mimeType) }),
    readChunk: (index) => reader.readChunk(index),
  });
  if (!handle) return null;
  // Dieselbe Nachprüfung wie beim Blob: zwischen der Sperr-Frage oben und hier
  // liegt der Aufbau des Lesers, und die Auto-Sperre kann dazwischen zugehen.
  if (isAppLockedNow()) { handle.release(); throw new AppLockedError(); }
  return {
    url: handle.url,
    mimeType: houseRoles<string>('openMime', { mimeType: T(entry.mimeType) }),
    fileName: entry.fileName,
    sizeBytes: entry.sizeBytes,
    fromDevice: reader.hadEverything,
    streamed: true,
    wasEvicted: reader.wasEvicted,
    release: () => handle.release(),
  };
}

/**
 * Der Stück-Leser: „gib mir Stück i". Erst die Ablage, sonst der Speicher des
 * Hauses — und was von dort kommt, bleibt liegen. Jedes Stück wird dabei
 * geprüft (Nummer, Anzahl, Länge, Prüfsumme; beim gebundenen Eintrag deckt die
 * Verschlüsselung den Kopf mit).
 *
 * FORTSETZEN STATT VON VORN (1215b): Was ein abgebrochener Abruf schon abgelegt
 * hat, bleibt liegen und wird nicht noch einmal geholt — auch über einen
 * App-Neustart hinweg. Das ist derselbe Mechanismus, mit dem der Strom nur holt,
 * was gerade gebraucht wird.
 */
async function makeChunkReader(
  entry: SpaceIndexDownloadRecord,
  entryKey: FolderKey,
  plan: { chunkBytes: number; chunkCount: number },
  opts: { autoVerify: boolean },
): Promise<{
  readChunk(index: number): Promise<Uint8Array>;
  hadEverything: boolean;
  /** Lag hier, ist vom System geräumt worden — wird gerade neu geholt. */
  wasEvicted: boolean;
}> {
  // ZUERST der Merker, vor allem anderen: gleich wird die Ablage womöglich neu
  // angefangen, und dabei fällt er weg. Danach ließe sich „lag hier und ist
  // weg" nicht mehr von „war nie hier" unterscheiden (1215c).
  const keptBefore = wasKeptOnDevice(entry.spaceId, entry.id);

  // Die Zusage „räum das nicht weg" hier noch einmal erbitten — an dieser Stelle
  // legt jemand bewusst einen Inhalt auf sein Gerät, und der Browser entscheidet
  // nach Engagement (1215c). Fire-and-forget, das Ansehen wartet nicht darauf.
  void ensureStoragePersisted().catch(() => {});

  // Die Ablage darf nur zählen, wenn sie zur AKTUELLEN Fassung gehört; sonst
  // wird sie hier verworfen und neu angefangen.
  let storing = await beginVaultChunks({
    spaceId: entry.spaceId,
    entryId: entry.id,
    chunkBytes: plan.chunkBytes,
    chunkCount: plan.chunkCount,
    cipherBytes: storedSizeFor(entry.sizeBytes, plan.chunkBytes),
    keyId: entry.entryKeyId ?? '',
    contentHash: entry.contentHash,
    fileName: entry.fileName,
    mimeType: entry.mimeType,
    sizeBytes: entry.sizeBytes,
  }).then(() => true).catch((err) => {
    // Kein Platz: das Ansehen läuft trotzdem — aber jetzt SAGT es das auch.
    reportStoreIssue(storeIssueOf(entry, err));
    return false;
  });

  // Gilt die Kopf-Zeile schon? Dann ist der Hash über das Ganze längst gerechnet
  // (`finishVaultChunks` setzt sie erst danach) — und ein zweiter Durchlauf sagt
  // nichts Neues. Gemessen kostete er 12,5 s je GB, bei JEDEM Öffnen (1215n).
  const alreadyVerified = !!(await getVaultEntryInfo(entry.spaceId, entry.id, {
    keyId: entry.entryKeyId,
    contentHash: entry.contentHash,
  }).catch(() => null));

  const have = await listVaultChunkIndexes(entry.spaceId, entry.id).catch(() => new Set<number>());
  // Nichts mehr da, aber es lag schon einmal hier → das System hat geräumt.
  // Das ist keine Vermutung, sondern der Merker aus der Ablage (1215c).
  // Fehlt ein Stück, ist der Eintrag NICHT vollständig hier — auch wenn die
  // Kopf-Zeile das behauptet (geräumtes Stück, halber Abbruch von früher). Dann
  // fällt das Abzeichen sofort weg, statt eine falsche Auskunft zu geben.
  const start = houseRoles<{ hadEverything: boolean; wasEvicted: boolean; markPending: boolean }>('openReader', {
    chunkCount: T(plan.chunkCount), have: T(have.size), keptBefore: T(keptBefore),
  });
  const { hadEverything, wasEvicted: evicted } = start;
  if (start.markPending) await markVaultEntryPending(entry.spaceId, entry.id).catch(() => {});
  let verifying = false;

  const maybeVerifyWhole = (): void => {
    // Schon geprüft heißt schon geprüft. Die Prüfsumme je Stück läuft beim Lesen
    // ohnehin mit; über das Ganze ist beim zweiten Mal nichts mehr zu sagen.
    if (!houseRoles<boolean>('openVerifyDue', {
      autoVerify: T(opts.autoVerify), verifying: T(verifying), alreadyVerified: T(alreadyVerified),
      have: T(have.size), chunkCount: T(plan.chunkCount),
    })) return;
    verifying = true;
    // Erst wenn ALLE Stücke hier liegen, lässt sich der Hash über das Ganze
    // rechnen — und erst dann darf „Auf diesem Gerät" dastehen. Im Hintergrund:
    // das Ansehen soll darauf nicht warten.
    void verifyWholeAndFinish(entry, entryKey, plan).catch(() => {});
  };
  if (hadEverything) maybeVerifyWhole();

  return {
    hadEverything,
    wasEvicted: evicted,
    async readChunk(index: number): Promise<Uint8Array> {
      let frame = await getVaultChunk(entry.spaceId, entry.id, index).catch(() => null);
      let fresh = !frame;
      if (frame) {
        // Was hier liegt, wird geprüft wie alles andere. Hält es nicht, ist es
        // Müll und nicht die Datei: Stück weg, aus dem Haus nachholen — statt
        // den ganzen Eintrag für unlesbar zu erklären.
        try {
          return await readSpaceDownloadChunk({
            entry, frame, index, count: plan.chunkCount, entryKey,
          });
        } catch {
          have.delete(index);
          await dropVaultChunk(entry.spaceId, entry.id, index).catch(() => {});
          frame = null;
          fresh = true;
        }
      }
      if (!frame) {
        frame = await fetchSpaceDownloadChunk(entry, index);
        if (!frame) throw new BoundContentUnreachableError(evicted);
      }
      const plain = await readSpaceDownloadChunk({
        entry, frame, index, count: plan.chunkCount, entryKey,
      });
      if (fresh && storing) {
        // Kein Platz oder ein zickiger Speicher hält das Ansehen NICHT auf — das
        // Stück ist ja schon hier. Es bleibt dann nur nichts liegen, und GENAU
        // DAS wird jetzt gesagt statt verschluckt (**P14**).
        const ok = await putVaultChunk(entry.spaceId, entry.id, index, frame)
          .then(() => true).catch(() => false);
        if (ok) { have.add(index); maybeVerifyWhole(); } else {
          storing = false;
          reportStoreIssue(storeIssueOf(entry, null));
        }
      }
      return plain;
    },
  };
}

/**
 * Alle Stücke liegen hier — jetzt einmal den Hash über das GANZE rechnen und die
 * Kopf-Zeile gültig setzen. Erst danach steht „Auf diesem Gerät" da.
 *
 * Warum überhaupt: Die Prüfsumme je Stück sagt, dass jedes Stück heil ist. Dass
 * die Stücke ZUSAMMEN die versprochene Datei ergeben, sagt allein der SHA-256
 * aus Datensatz und Siegel — und der lässt sich erst rechnen, wenn nichts mehr
 * fehlt. Stimmt er nicht, geht alles weg.
 */
async function verifyWholeAndFinish(
  entry: SpaceIndexDownloadRecord,
  entryKey: FolderKey,
  plan: { chunkBytes: number; chunkCount: number },
): Promise<void> {
  const hash = await openSha256Stream();
  for (let i = 0; i < plan.chunkCount; i++) {
    const frame = await getVaultChunk(entry.spaceId, entry.id, i);
    if (!frame) return; // doch nicht vollständig — nichts behaupten
    const plain = await readSpaceDownloadChunk({
      entry, frame, index: i, count: plan.chunkCount, entryKey,
    });
    hash.update(plain);
  }
  const whole = houseRoles<{ finish: boolean; drop: boolean }>('openWhole', { hash: T(hash.digestHex()), contentHash: T(entry.contentHash), gather: T(false) });
  if (whole.drop) {
    await dropVaultEntry(entry.spaceId, entry.id).catch(() => {});
    return;
  }
  await finishVaultChunks(entry.spaceId, entry.id).catch(() => {});
}

/** Der Eintrag liegt am Stück — ein Objekt, ein Blob. Wie vor 1215. */
async function gatherWhole(
  entry: SpaceIndexDownloadRecord,
  entryKey: FolderKey,
): Promise<{ blob: Blob; fromDevice: boolean; wasEvicted: boolean }> {
  // Die Ablage zählt nur, wenn sie zur AKTUELLEN Fassung passt — hat das Haus
  // die Datei ersetzt, steht dort Geheimtext einer alten Generation.
  let fromDevice = true;
  let stored = await getVaultCipher(entry.spaceId, entry.id, {
    keyId: entry.entryKeyId,
    contentHash: entry.contentHash,
  }).catch(() => null);
  const { wasEvicted: evicted } = houseRoles<{ wasEvicted: boolean }>('openUnreachable', {
    stored: T(!!stored), kept: T(!stored && wasKeptOnDevice(entry.spaceId, entry.id)),
  });

  let plain: ArrayBuffer | null = null;
  if (stored) {
    try {
      plain = await decryptSpaceDownloadBytes({ entry, stored, entryKey });
    } catch {
      // Die Kopie auf dem Gerät geht nicht auf, obwohl Schlüssel-Generation und
      // Inhalt-Hash zum Datensatz passen: sie ist beschädigt. Weg damit und aus
      // dem Haus neu holen — sonst scheiterte jedes Öffnen an derselben Kopie
      // (5201i: the core's `openCachedFailed`).
      const then = houseRoles<{ drop: boolean; fetch: boolean }>('openCachedFailed', {});
      if (then.drop) await dropVaultEntry(entry.spaceId, entry.id).catch(() => {});
      if (then.fetch) stored = null;
    }
  }

  if (!stored) {
    fromDevice = false;
    void ensureStoragePersisted().catch(() => {});
    stored = await fetchSpaceDownloadCipher(entry);
    if (!stored) throw new BoundContentUnreachableError(evicted);
  }

  // Aufmachen (mit Hash-Gegenrechnung) BEVOR abgelegt wird: was nicht aufgeht
  // oder andere Bytes trägt, soll gar nicht erst auf dem Gerät liegen bleiben.
  if (!plain) plain = await decryptSpaceDownloadBytes({ entry, stored, entryKey });

  if (!fromDevice) {
    // Kein Platz (`VaultFullError`) oder ein zickiger Speicher hält das Ansehen
    // NICHT auf — die Bytes sind ja schon hier. Es bleibt dann nur nichts liegen,
    // und beim nächsten Mal wird wieder geholt.
    await putVaultEntry({
      spaceId: entry.spaceId,
      entryId: entry.id,
      cipher: stored,
      keyId: entry.entryKeyId ?? '',
      contentHash: entry.contentHash,
      fileName: entry.fileName,
      mimeType: entry.mimeType,
      sizeBytes: entry.sizeBytes,
    }).catch((err) => {
      reportStoreIssue(storeIssueOf(entry, err));
    });
  }

  return {
    blob: new Blob([plain], { type: houseRoles<string>('openMime', { mimeType: T(entry.mimeType) }) }),
    fromDevice,
    wasEvicted: evicted,
  };
}

/**
 * Der Eintrag liegt in Stücken, und es gibt keinen Service Worker (eingebettete
 * Hülle) — dann wird alles geholt und zu EINEM Blob zusammengesetzt. Das trägt
 * bis knapp 2 GB; darüber gäbe es den Blob nicht mehr, und das sagt der Aufrufer
 * dann auch so (**S7**).
 *
 * Geholt wird trotzdem Stück für Stück: im Arbeitsspeicher liegt nie mehr als
 * eines, der Klartext sammelt sich als Blob, den der Browser selbst verwaltet.
 * Was schon abgelegt war, wird nicht noch einmal geholt (Fortsetzen).
 */
async function gatherChunked(
  entry: SpaceIndexDownloadRecord,
  entryKey: FolderKey,
  plan: { chunkBytes: number; chunkCount: number },
): Promise<{ blob: Blob; fromDevice: boolean; wasEvicted: boolean }> {
  // `autoVerify: false` — dieser Weg rechnet den Hash über das Ganze ohnehin
  // gleich mit, während er liest; ein zweiter Durchlauf wäre dieselbe Arbeit
  // noch einmal.
  const reader = await makeChunkReader(entry, entryKey, plan, { autoVerify: false });
  const parts: Blob[] = [];
  const hash = await openSha256Stream();
  try {
    for (let i = 0; i < plan.chunkCount; i++) {
      const plain = await reader.readChunk(i);
      hash.update(plain);
      // Sofort in einen Blob: der Browser hält ihn selbst, statt dass sich der
      // Klartext Stück für Stück im Arbeitsspeicher stapelt.
      parts.push(new Blob([plain as BlobPart]));
    }
  } catch (err) {
    // FALSCHE Bytes werfen alles weg — eine halbe oder untergeschobene Datei soll
    // nicht als „Auf diesem Gerät" stehen bleiben. Ein ABBRUCH dagegen (keine
    // Brücke online, Netz weg) lässt liegen, was schon da ist: genau daraus
    // besteht das Weitermachen. Der Eintrag gilt ohnehin erst als abgelegt, wenn
    // die Kopf-Zeile gültig wird.
    if (houseRoles<boolean>('openGatherFailed', { unreachable: T(err instanceof BoundContentUnreachableError) })) {
      await dropVaultEntry(entry.spaceId, entry.id).catch(() => {});
    }
    throw err;
  }

  // Der Anker bleibt der Hash über das GANZE. Die Prüfsumme je Stück sagt nur,
  // dass jedes Stück heil ist — nicht, dass sie zusammen die versprochene Datei
  // ergeben.
  const whole = houseRoles<{ finish: boolean; drop: boolean; error: string | null }>('openWhole', { hash: T(hash.digestHex()), contentHash: T(entry.contentHash), gather: T(true) });
  if (whole.drop) {
    await dropVaultEntry(entry.spaceId, entry.id).catch(() => {});
    throw new Error(whole.error ?? 'space_download_hash_mismatch');
  }
  await finishVaultChunks(entry.spaceId, entry.id).catch(() => {});

  return {
    blob: new Blob(parts, { type: houseRoles<string>('openMime', { mimeType: T(entry.mimeType) }) }),
    fromDevice: reader.hadEverything,
    wasEvicted: reader.wasEvicted,
  };
}
