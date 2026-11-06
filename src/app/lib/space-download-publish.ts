/**
 * Aregoland — die freigegebenen Dateien auf die öffentliche Seite bringen
 * (Card 6.94, Schritt D).
 *
 * PROBLEM: Der Download-Bereich lebt P2P — sein Index liegt auf den Geräten der
 * Mitglieder und gleicht sich über die Haus-Sync ab. Die öffentliche Seite
 * `aregoland.eu/<kürzel>` ist eine Seite im offenen Web: dort sitzt ein Browser
 * ohne Konto, ohne Schlüssel und ohne P2P. Er kann den Index nicht lesen.
 *
 * LÖSUNG: der GRÜNDER schickt den Ausschnitt, den er selbst öffentlich
 * gestellt hat, mit der ganzen Seite an den Knoten des Hauses
 * (`space-site-node.ts`, 6.73) — als Voll-Ersatz. Was er nicht mehr schickt,
 * ist von der Seite genommen. Bis 3400cy ging er an unseren Server
 * (`downloads-broadcast`); dort liegt nichts mehr.
 *
 * WAS DABEI HINAUSGEHT — und was nicht:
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
import type { UserIdentity } from "@/app/auth/identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { DOWNLOAD_RULES, type SpaceIndexDownloadRecord } from "@/app/lib/space-downloads";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";

// 4015d: the link, the row and the list run on the core
// (`core/src/cards/house/download_records.rs`, card 6 6.141 part 8d).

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
  /**
   * 3568x: when the entry last changed — the founder's release onto the page
   * sets it, so the page's big view shows „Geteilt am <date>“ from it
   * (PublicSpace.tsx). The node passes it on only as a parseable date.
   */
  updated_at: string;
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
  return houseRoles<string | null>('derivePublicDownloadUrl', { spaceId: T(spaceId), storageKey: T(storageKey) }, DOWNLOAD_RULES);
}


/** Bin ich ein Gerät des Gründers dieses Hauses? Nur er darf pushen (3510ab: von jedem seiner Geräte). */
function amFounder(spaceId: string, identity: UserIdentity | null): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  return isFounderDevice(space, identity);
}

/** Aus einem Eintrag die Wire-Zeile bauen. */
export function toWire(entry: SpaceIndexDownloadRecord): PublicDownloadWire {
  return houseRoles<PublicDownloadWire>('toWire', { entry: T(entry) }, DOWNLOAD_RULES);
}

/**
 * 3400 — the public download entries as they go out, built once for both ways
 * out: our server (until 3400v) and the house's node (space-site-node.ts).
 * Only open, listed entries whose seal holds.
 */
export async function publicDownloadsWire(spaceId: string): Promise<PublicDownloadWire[]> {
  return houseRolesAsync<PublicDownloadWire[]>('publicDownloadsWire', { spaceId: T(spaceId) }, DOWNLOAD_RULES);
}

/**
 * Den aktuellen Stand der öffentlich gestellten Dateien an den Knoten des
 * Hauses geben (seit 3400cy nur noch dorthin). `false`, wenn ich nicht der
 * Gründer bin oder kein Knoten ihn nahm — der Aufrufer ruft fire-and-forget,
 * der nächste Anlass schickt es erneut.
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
  // 3400cy: the list goes only to the house's node, with the whole page
  // (`publicDownloadsWire` above, the same filter and seal check) — our
  // server's copy (`downloads-broadcast`, `public_space_downloads`) is gone.
  const m = await import("@/app/lib/space-site-node");
  return (await m.publishSiteToNodes(spaceId)) > 0;
}
