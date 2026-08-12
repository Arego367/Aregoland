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
import { loadMyDownloadKey } from '@/app/lib/space-download-entitlements';
import {
  fetchSpaceDownloadCipher,
  decryptSpaceDownloadBytes,
  type SpaceIndexDownloadRecord,
} from '@/app/lib/space-downloads';
import { getVaultCipher, putVaultEntry } from '@/app/lib/space-download-vault';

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
  const mime = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (mime === 'image/svg+xml') return 'text';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('text/')) return 'text';
  if (mime === 'application/json' || mime === 'application/xml') return 'text';
  return 'none';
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
  /** Adresse zurücknehmen. Mehrfach aufrufbar. */
  release(): void;
}

/** Kein Weg zu den Bytes — keine Brücke online, kein Direkt-Adapter. */
export class BoundContentUnreachableError extends Error {
  constructor() {
    super('space_download_unreachable');
    this.name = 'BoundContentUnreachableError';
  }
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
  if (entry.access !== 'bound') throw new Error('space_download_not_bound');
  wireLockWatcher();
  if (isAppLockedNow()) throw new AppLockedError();

  // Zuerst die Berechtigung: ohne sie holen wir gar nichts erst herunter.
  const entryKey = await loadMyDownloadKey(entry.spaceId, entry.id);
  if (!entryKey) throw new NoEntitlementError();

  // Die Ablage zählt nur, wenn sie zur AKTUELLEN Fassung passt — hat das Haus
  // die Datei ersetzt, steht dort Geheimtext einer alten Generation.
  let fromDevice = true;
  let stored = await getVaultCipher(entry.spaceId, entry.id, {
    keyId: entry.entryKeyId,
    contentHash: entry.contentHash,
  }).catch(() => null);

  if (!stored) {
    fromDevice = false;
    stored = await fetchSpaceDownloadCipher(entry);
    if (!stored) throw new BoundContentUnreachableError();
  }

  // Aufmachen (mit Hash-Gegenrechnung) BEVOR abgelegt wird: was nicht aufgeht
  // oder andere Bytes trägt, soll gar nicht erst auf dem Gerät liegen bleiben.
  const plain = await decryptSpaceDownloadBytes({ entry, stored, entryKey });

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
    }).catch(() => {});
  }

  const url = URL.createObjectURL(
    new Blob([plain], { type: entry.mimeType || 'application/octet-stream' }),
  );
  liveUrls.add(url);
  // Zwischen der Prüfung oben und hier liegt ein Download: bei einer großen
  // Datei kann die Auto-Sperre genau dazwischen zugegangen sein. Das Fallenlassen
  // hätte diese Adresse dann noch nicht gekannt — sie stünde hinter dem
  // Sperr-Schirm offen. Darum eintragen, dann noch einmal nachsehen.
  if (isAppLockedNow()) { revoke(url); throw new AppLockedError(); }

  return {
    url,
    mimeType: entry.mimeType || 'application/octet-stream',
    fileName: entry.fileName,
    sizeBytes: plain.byteLength,
    fromDevice,
    release: () => revoke(url),
  };
}
