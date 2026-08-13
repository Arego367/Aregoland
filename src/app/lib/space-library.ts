/**
 * Aregoland — die Bibliothek (Card 6.96, Aufgabe 1081c).
 *
 * Aras' Bild: „Lade ich meine App anderswo auf dem neuen Gerät, installiere ich
 * es dort." Was ein Konto laden darf, gehört dem **Konto** — nicht dem Gerät und
 * nicht dem einen Haus, in dem es zufällig angeboten wird. Dieses Modul stellt
 * genau das zusammen: alle gebundenen Inhalte, für die MEIN Konto eine
 * Berechtigung hält, über alle Häuser hinweg.
 *
 * ES WIRD NICHTS NEUES GESPEICHERT. Die Bibliothek ist eine Ansicht auf drei
 * Bestände, die es ohnehin gibt:
 *  - die gehaltenen Berechtigungen (`space-download-entitlements.ts`) — sie sind
 *    das Eigentums-Verzeichnis, unterschrieben vom Haus, gewrappt auf den
 *    Konto-Schlüssel;
 *  - die Angaben zum Eintrag aus dem Haus-Wolke-Index (`download`-Datensatz);
 *  - was davon auf DIESEM Gerät liegt (`space-download-vault.ts`).
 * Ein eigener Topf wäre eine vierte Wahrheit, die mit den anderen dreien
 * auseinanderlaufen kann.
 *
 * WARUM DIE BERECHTIGUNG DIE QUELLE IST und nicht der Index: der Index kommt als
 * Schnappschuss des ganzen Hauses und enthält auch Einträge, die mir nicht
 * gehören. Die Berechtigung ist die einzige Liste, die „mir" bedeutet — und sie
 * ist die, die einen Geräte-Wechsel übersteht.
 *
 * DIE GRENZE, DIE DRANBLEIBT (**S7**): „Neues Gerät, Bibliothek ist wieder da"
 * kann genau so viel wie die Konto-Übernahme. Der Konto-Schlüssel reist nur über
 * das eigene Altgerät oder die EUDI-Wiederherstellung; ohne ihn ist keine
 * Berechtigung zu öffnen, weil sie auf ihn gewrappt ist. Solange die
 * Berechtigungen noch nachrücken, ist die Bibliothek leer — und sagt das, statt
 * so zu tun, als wäre nichts da.
 */

import { loadSpaces } from "@/app/lib/spaces-domain";
import {
  listHeldEntitlements,
  requestDownloadEntitlements,
} from "@/app/lib/space-download-entitlements";
import {
  readSpaceRecord,
  requestSpaceCloudIndex,
  type SpaceIndexDownloadRecord,
} from "@/app/lib/space-cloud-index-sync";
import { listVaultEntries, vaultKey } from "@/app/lib/space-download-vault";

/** Ein Regal-Platz: ein Inhalt, den mein Konto öffnen darf. */
export interface LibraryItem {
  spaceId: string;
  /** Name des Hauses, oder leer, wenn es hier (noch) nicht bekannt ist. */
  spaceName: string;
  entryId: string;
  /**
   * Der Datensatz aus dem Haus-Wolke-Index — `null`, solange er hier noch nicht
   * angekommen ist. Dann ist von dem Inhalt nur bekannt, DASS er mir gehört.
   */
  entry: SpaceIndexDownloadRecord | null;
  /** Liegt der Geheimtext auf diesem Gerät? */
  onDevice: boolean;
  grantedAt: string;
  expiresAt: string | null;
  /** Die Berechtigung ist abgelaufen — sie öffnet nichts mehr. */
  expired: boolean;
}

function isExpired(expiresAt: string | null, now: number): boolean {
  if (!expiresAt) return false;            // unbefristet ist der Regelfall
  const until = Date.parse(expiresAt);
  return Number.isFinite(until) && until < now;
}

/**
 * Wie viele Berechtigungen mein Konto insgesamt hält — synchron, ohne die Ablage
 * zu befragen. Für den Einstieg in der Haus-Liste: er steht nur da, wenn es
 * etwas zu sehen gibt (**P13**).
 *
 * Abgelaufene zählen MIT. Sonst verschwände der Einstieg genau in dem Moment, in
 * dem jemand wissen will, warum sein Inhalt nicht mehr aufgeht — die Bibliothek
 * schreibt „abgelaufen" daran, statt die Zeile stillschweigend wegzunehmen
 * (**S6**).
 */
export function countLibraryEntitlements(): number {
  let n = 0;
  for (const space of loadSpaces()) n += listHeldEntitlements(space.id).length;
  return n;
}

/**
 * Das Regal. Neueste Berechtigung zuerst; ein Inhalt, dessen Angaben noch nicht
 * hier sind, steht trotzdem drin (mit `entry: null`) — „ich weiß, dass mir etwas
 * gehört, aber noch nicht was" ist ein ehrlicher Zustand und erklärt die Lücke
 * nach einem Geräte-Wechsel.
 */
export async function listLibraryItems(opts?: { now?: number }): Promise<LibraryItem[]> {
  const now = opts?.now ?? Date.now();
  const spaces = loadSpaces();

  // EIN Lauf über die Ablage für alle Häuser — nicht einer je Eintrag.
  const onDevice = new Set<string>();
  try {
    for (const v of await listVaultEntries()) onDevice.add(vaultKey(v.spaceId, v.entryId));
  } catch {
    /* kein IndexedDB (SSR/Test) → nichts liegt hier, das ist die ehrliche Antwort */
  }

  const items: LibraryItem[] = [];
  for (const space of spaces) {
    for (const ent of listHeldEntitlements(space.id)) {
      const entry = readSpaceRecord<SpaceIndexDownloadRecord>('download', ent.entry_id) ?? null;
      items.push({
        spaceId: space.id,
        spaceName: space.name ?? '',
        entryId: ent.entry_id,
        // Ein Datensatz, der inzwischen auf `open` steht, gehört nicht ins Regal:
        // die Bibliothek ist die Sammlung der GEBUNDENEN Inhalte. Er wird dann
        // wie ein noch unbekannter behandelt, statt hier als offener aufzutauchen.
        entry: entry && entry.access === 'bound' ? entry : null,
        onDevice: onDevice.has(vaultKey(space.id, ent.entry_id)),
        grantedAt: ent.granted_at,
        expiresAt: ent.expires_at,
        expired: isExpired(ent.expires_at, now),
      });
    }
  }
  return items.sort((a, b) => (b.grantedAt ?? '').localeCompare(a.grantedAt ?? ''));
}

/**
 * Die Häuser nach dem Stand fragen — Berechtigungen und Angaben zu den Einträgen.
 * Fire-and-forget wie überall in der Haus-Sync: wer offline ist, antwortet beim
 * nächsten Mal.
 *
 * Das ist der Griff hinter „neues Gerät, Bibliothek ist wieder da": auf einem
 * frischen Gerät liegt nichts, und erst diese Anfrage holt die Berechtigungen
 * vom Gründer bzw. den Verwalter-Geräten zurück.
 */
export function refreshLibrary(): number {
  lastSweepAt = Date.now();
  let asked = 0;
  for (const space of loadSpaces()) {
    try { requestSpaceCloudIndex(space.id); } catch { /* offline */ }
    void requestDownloadEntitlements(space.id).catch(() => {});
    asked++;
  }
  return asked;
}

let lastSweepAt = 0;
/** Höchstens alle fünf Minuten — die Haus-Liste geht oft auf. */
const SWEEP_THROTTLE_MS = 5 * 60_000;

/**
 * Dasselbe, aber gedrosselt — für die HAUS-LISTE, die weit häufiger aufgeht als
 * das Regal.
 *
 * Ohne diesen Griff gäbe es ein Henne-und-Ei: der Weg ins Regal steht nur da,
 * wenn schon eine Berechtigung hier liegt — und die kommt erst, wenn jemand
 * danach fragt. Auf einem frischen Gerät bliebe die Bibliothek also unsichtbar,
 * bis der Mensch von sich aus in jedes Haus und dort in den Download-Bereich
 * geht. Genau das ist der Fall, den Aras beschreibt („anderswo auf dem neuen
 * Gerät"), also darf er nicht am Zufall hängen.
 *
 * **Gedrosselt statt einmal je Sitzung:** auf einem frischen Gerät ist der
 * Konto-Schlüssel oft noch gar nicht da (er kommt per Geräte-Abgleich nach), und
 * dann fällt die Anfrage still aus. Ein Einmal-Merker hätte den einen Versuch
 * genau dort verbrannt.
 *
 * Gibt zurück, ob dieser Aufruf wirklich gefragt hat (`false` = Drossel).
 */
export function refreshLibraryThrottled(): boolean {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_THROTTLE_MS) return false;
  refreshLibrary();
  return true;
}
