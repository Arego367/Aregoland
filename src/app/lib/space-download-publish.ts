/**
 * Aregoland — die freigegebenen Dateien auf die öffentliche Seite bringen
 * (Card 6.94, Schritt D).
 *
 * PROBLEM: Der Download-Bereich lebt P2P — sein Index liegt auf den Geräten der
 * Mitglieder und gleicht sich über die Haus-Sync ab. Die öffentliche Seite
 * `aregoland.eu/<kürzel>` ist eine Seite im offenen Web: dort sitzt ein Browser
 * ohne Konto, ohne Schlüssel und ohne P2P. Er kann den Index nicht lesen.
 *
 * LÖSUNG — dieselbe wie beim Kalender (6.67): der GRÜNDER pusht den Ausschnitt,
 * den er selbst öffentlich gestellt hat, an den Server, signiert und als
 * Voll-Ersatz (`POST /spaces/:id/downloads-broadcast`). Was er nicht mehr
 * schickt, ist von der Seite genommen. KEIN neues Verfahren, kein neuer
 * Berechtigungs-Begriff — Zeile für Zeile das Muster von
 * `broadcastSpaceCalendar`.
 *
 * WAS DABEI ÜBER DEN SERVER GEHT — und was nicht:
 *  - **Metadaten**: Titel, Beschreibung, Fassung, Datei-Name, Größe, SHA-256,
 *    das Siegel des Hauses und, wenn es eine gibt, die öffentliche Adresse der
 *    Datei. Das ist genau das, was der Gründer bewusst für alle sichtbar
 *    gemacht hat — die gewollt-öffentliche Ausnahme aus **S2**, dieselbe wie
 *    beim öffentlichen Termin.
 *  - **KEINE Bytes.** Die Datei liegt im Speicher des HAUSES und wird von dort
 *    geladen. Ein Server-Durchreichen wäre nicht nur ein Regelbruch, es wäre
 *    genau die Kosten-Multiplikation, gegen die S2 geschrieben ist.
 *  - **Nie ein gebundener Eintrag.** Er wäre draußen an kein Konto gebunden;
 *    das Empfangs-Gate lässt ihn gar nicht erst öffentlich werden, und hier
 *    wird zusätzlich gefiltert (zwei Riegel, weil dieser hier der letzte vor
 *    dem offenen Web ist).
 *
 * DIE ÖFFENTLICHE ADRESSE ist keine Erfindung von uns: sie wird aus dem
 * Speicher-Geheimnis abgeleitet, das ohnehin nur auf den Brücken-Geräten liegt
 * ({@link derivePublicDownloadUrl}). Ob das Objekt dort wirklich offen lesbar
 * ist, entscheidet der Gründer in SEINEM Speicher — wir behaupten es nicht,
 * wir verlinken nur (**S7**). Kommt keine Adresse heraus, steht der Eintrag
 * trotzdem auf der Seite, und daneben steht ehrlich, dass er nur in der App zu
 * laden ist.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { signalingBaseUrl } from "@/app/lib/signal/base-url";
import {
  getSpaceAttachmentFolder,
} from "@/app/lib/space-attachment-transfer";
import {
  getSpaceFolderProviderFullConfig,
} from "@/app/lib/space-cloud-folder-secret-sync";
import {
  publicSpaceDownloads,
  downloadSealIsValid,
  type SpaceIndexDownloadRecord,
} from "@/app/lib/space-downloads";

/** Eine Zeile, wie sie auf der öffentlichen Seite ankommt. */
export interface PublicDownloadWire {
  entry_id: string;
  title: string;
  description: string | null;
  version: string | null;
  file_name: string;
  size_bytes: number;
  content_hash: string;
  /** Adresse im Speicher des HAUSES, oder `null` (dann nur in der App). */
  public_url: string | null;
  /** Das Siegel des Hauses als JSON — selbst-tragend prüfbar. */
  seal_json: string | null;
}

/**
 * Die öffentliche Adresse einer Download-Datei im Speicher des Hauses —
 * abgeleitet, nicht eingetippt. Nur ein Brücken-Gerät kommt hier zu einem
 * Ergebnis: allein dort liegt die Anbieter-Konfiguration (Endpunkt, Eimer).
 *
 * `null` heißt „hier nicht ableitbar" — kein Fehler, sondern der Normalfall auf
 * jedem Gerät, das keine Brücke ist, und bei jedem Anbieter ohne feste
 * Objekt-Adresse.
 *
 * Wir prüfen die Adresse NICHT nach: ein Abruf von uns aus scheitert an den
 * Herkunfts-Regeln des Browsers, auch wenn das Objekt offen lesbar ist. Ein
 * solcher Test lieferte also falsche Nein-Antworten — und ein falsches Nein
 * wäre schlimmer als gar keine Prüfung.
 *
 * GILT NUR FÜR EINEN EINTRAG AM STÜCK. Wer gestückelt abgelegt ist, hat kein
 * einzelnes Objekt — der Aufrufer fragt hier gar nicht erst (siehe `toWire`).
 */
export function derivePublicDownloadUrl(spaceId: string, storageKey: string): string | null {
  const folder = getSpaceAttachmentFolder(spaceId);
  if (!folder || !storageKey) return null;
  for (const p of folder.providers) {
    const cfg = getSpaceFolderProviderFullConfig(spaceId, folder.folderId, p.position);
    if (!cfg) continue;
    const url = objectUrlFromConfig(p.provider, cfg, storageKey);
    if (url) return url;
  }
  return null;
}

/** Objekt-Adresse je Anbieter. Nur `https`, sonst wäre es kein Link fürs Web. */
function objectUrlFromConfig(
  provider: string,
  cfg: Record<string, unknown>,
  storageKey: string,
): string | null {
  const seg = storageKey.split('/').map(encodeURIComponent).join('/');
  try {
    if (provider === 'custom-s3') {
      const endpoint = String(cfg.endpoint ?? '').replace(/\/+$/, '');
      const bucket = String(cfg.bucket ?? '');
      if (!endpoint || !bucket) return null;
      const origin = new URL(endpoint).origin;
      if (!origin.startsWith('https://')) return null;
      return `${origin}/${encodeURIComponent(bucket)}/${seg}`;
    }
    if (provider === 'webdav') {
      const base = String(cfg.url ?? '').replace(/\/+$/, '');
      if (!base) return null;
      const url = new URL(base);
      if (!url.origin.startsWith('https://')) return null;
      // Zugangsdaten in der Adresse (`https://user:pass@…`) oder ein Anhang
      // (`?token=…`, `#…`) gingen sonst wörtlich auf die öffentliche Seite. Dann
      // gibt es keinen Link — der Eintrag steht trotzdem da, nur „in der App".
      if (url.username || url.password || url.search || url.hash) return null;
      return `${base}/${seg}`;
    }
  } catch {
    return null;
  }
  // Anbieter ohne feste Objekt-Adresse (OneDrive, Google Drive): dort führt der
  // Weg über deren eigene Freigabe-Links — die kann nur der Besitzer erzeugen.
  return null;
}

/** Bin ich ein Gerät des Gründers dieses Hauses? Nur er darf pushen (3510ab: von jedem seiner Geräte). */
function amFounder(spaceId: string, identity: UserIdentity | null): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  return isFounderDevice(space, identity);
}

/** Aus einem Eintrag die Wire-Zeile bauen. */
function toWire(entry: SpaceIndexDownloadRecord): PublicDownloadWire {
  return {
    entry_id: entry.id,
    title: entry.title,
    description: entry.description || null,
    version: entry.version || null,
    file_name: entry.fileName,
    size_bytes: entry.sizeBytes,
    content_hash: entry.contentHash,
    // Ein GESTÜCKELTER Eintrag hat kein einzelnes Objekt, auf das ein Link
    // zeigen könnte (1215a) — dann steht auf der Seite ehrlich, dass er nur in
    // der App zu laden ist, statt eines Links, der ins Leere führt. Genau
    // deshalb bleibt ein offener Eintrag am Stück, solange er es kann.
    public_url: entry.chunkBytes
      ? null
      : derivePublicDownloadUrl(entry.spaceId, entry.storageKey),
    seal_json: entry.seal ? JSON.stringify(entry.seal) : null,
  };
}

/**
 * 3400 — the public download entries as they go out, built once for both ways
 * out: our server (until 3400v) and the house's node (space-site-node.ts).
 * Only open, listed entries whose seal holds.
 */
export async function publicDownloadsWire(spaceId: string): Promise<PublicDownloadWire[]> {
  const listed = publicSpaceDownloads(spaceId).filter((e) => e.access === 'open' && e.publicListed);
  const entries: SpaceIndexDownloadRecord[] = [];
  for (const e of listed) {
    if (await downloadSealIsValid(e)) entries.push(e);
  }
  return entries.map(toWire);
}

/**
 * Den aktuellen Stand der öffentlich gestellten Dateien an den Server pushen.
 * Voll-Ersatz. `false`, wenn ich nicht der Gründer bin, nicht unterschreiben
 * kann oder der Server ablehnt — der Aufrufer ruft fire-and-forget, der nächste
 * Anlass schickt es erneut.
 *
 * Der Filter läuft ZWEIMAL: `publicSpaceDownloads` nimmt nur freigegebene,
 * offene, gesiegelte Einträge, und darunter fällt hier noch einmal alles weg,
 * was nicht `access === 'open'` ist. Das ist der letzte Riegel vor dem offenen
 * Web — er kostet eine Zeile und schließt aus, dass ein künftiger Umbau am
 * Leser-Filter still einen gebundenen Eintrag hinausträgt.
 *
 * Dazu wird jedes Siegel VOLL geprüft (`downloadSealIsValid`): draußen steht
 * „vom Haus gesiegelt", und das darf nur stehen, wo die Krypto es trägt. Ein
 * Eintrag, dessen Siegel nicht besteht, geht nicht hinaus.
 */
export async function broadcastPublicDownloads(spaceId: string): Promise<boolean> {
  const identity = hausIdentity(spaceId);
  if (!identity || !amFounder(spaceId, identity)) return false;
  const base = signalingBaseUrl();
  if (!base) return false;
  const downloadsJson = JSON.stringify(await publicDownloadsWire(spaceId));
  // 3400u: the house's page lies on its node — the files' list goes there too.
  void import("@/app/lib/space-site-node").then((m) => m.publishSiteToNodes(spaceId)).catch(() => {});
  const timestamp = Date.now();
  const canonical = `downloads-broadcast|${spaceId}|${identity.deviceId}|${timestamp}|${downloadsJson}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return false;
  }
  try {
    const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/downloads-broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        downloads_json: downloadsJson,
        sender_id: identity.deviceId,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
