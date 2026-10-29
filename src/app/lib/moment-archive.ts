/**
 * Momente-Archiv — der KALTE Bestand des Kreis-Feeds.
 *
 * Doku: `11 Circle Module.md` → 11.8 (Deckel) und 11.39 (dieses Archiv).
 *
 * WARUM ES DAS GIBT: Der Feed (`aregoland_moments`) hält die neuesten 200
 * Momente im Schlüssel-Speicher. Bis 1493 hat `writeMoments` alles darüber
 * hinaus ABGESCHNITTEN — der 201. Beitrag löschte den ältesten still und
 * endgültig, auch aus der eigenen Wolke (das Kategorie-Paket enthielt ja genau
 * die schon gedeckelte Liste). Das war eigenständiges Aufräumen, und genau das
 * hat Aras in 940 ausgeschlossen: „Wir dürfen gerne einen Hinweis geben, aber
 * nicht eigenständig aufräumen."
 *
 * Was aus dem Deckel fällt, wird jetzt hierher UMGEZOGEN statt weggeworfen. Der
 * Deckel bleibt bei 200: er ist kein Speicher-Limit, sondern der Schutz des
 * WARMEN Wegs — `KreisScreen` liest den ganzen Feed bei 21 verschiedenen
 * Ereignissen neu (gemessen 1490d: 200 Momente einer 100er-Gruppe = 14 ms je
 * Ereignis auf dem Server, ein Handy liegt 3–6× darüber). Dieser Weg fasst das
 * Archiv NIE an (**P10**).
 *
 * IndexedDB statt localStorage, aus demselben Grund wie bei den Medien
 * (`moment-media.ts`): der Schlüssel-Speicher hat ~5 MiB für die GANZE App, und
 * ein einzelner Feed-Eintrag kostet in einer 100er-Gruppe 7 200 Zeichen (fast
 * alles davon die mitgeführte Empfänger-Liste). Ein Archiv dort wäre derselbe
 * Verlust unter anderem Namen. Dieselbe Datenbank wie die Medien, damit es EINE
 * Verbindung, EINE Versions-Anhebung und EINEN „ein anderer Tab blockiert"-Weg
 * gibt.
 *
 * Eiserne Regel unverändert: nichts davon geht je an einen SERVER. Die EIGENE
 * Wolke des Nutzers ist kein Server in diesem Sinne — dorthin geht jeder
 * archivierte Moment als EIGENES Objekt ({@link momentArchiveBinarySource}),
 * angehängt an die bestehende Kategorie `kreis`. Das ist der zweite Teil der
 * Reparatur: das Kategorie-Paket liegt unter einem festen Pfad und wird bei
 * jedem Lauf überschrieben, ein Element-Objekt dagegen nie — und beim
 * Zurückholen wird es Stück für Stück VEREINIGT statt ersetzt.
 */

import type { Moment } from "@/app/lib/moments";
import type { BinarySource } from "@/app/lib/cloud-backup-engine";
import { openMomentDb, ARCHIVE_STORE, momentMediaBinarySource } from "@/app/lib/moment-media";
import { whenCards } from "@/app/lib/core/app-core";
import { circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

/**
 * Namens-Vorsatz der Archiv-Elemente im Sicherungs-Motor.
 *
 * Die Kategorie `kreis` hat EINE Binär-Quelle, und dort hängen seit 1461 schon
 * die Medien. Beide teilen sich den Id-Raum, also muss er eindeutig geteilt
 * sein: Medien-Ids beginnen immer mit `mm-` ({@link newMomentMediaId}), ein
 * Archiv-Element trägt darum diesen Vorsatz. Der Moment behält innen seine
 * eigene Id — die Zuordnung bleibt lesbar, und ein Element kann nie als Medium
 * missverstanden werden.
 */
export const ARCHIVE_ITEM_PREFIX = "ma-";

/** Trägt dieses Sicherungs-Element einen archivierten Moment? */
export function isArchiveItemId(id: string): boolean {
  return id.startsWith(ARCHIVE_ITEM_PREFIX);
}

const itemId = (momentId: string): string => `${ARCHIVE_ITEM_PREFIX}${momentId}`;
const momentIdOf = (item: string): string => item.slice(ARCHIVE_ITEM_PREFIX.length);

/*
 * Card 11 (4000a): the cold copy's stamp and which backup item restores a
 * cold moment are rules of the core (`core/src/cards/circle/moment_keep.rs`,
 * cards module); the archive itself lies in IndexedDB and stays here — the
 * core has no door there, and IndexedDB takes it while the key store is full.
 */

/**
 * Ein Stempel, der GARANTIERT dasteht und GARANTIERT lesbar ist.
 *
 * Zwei Wege gehen sonst still schief, und beide enden in einer Sicherung, die
 * einen Moment nicht enthält, obwohl sie „ja" sagt (**P16**):
 *  • FEHLT er, steht der Eintrag in keinem `updatedAt`-Index und fehlt damit in
 *    `list()`. Der Motor läse daraus „der Nutzer hat das gelöscht" und räumte
 *    das Objekt aus der Wolke.
 *  • Ist er DA, aber kein Datum, wirft der Pfad-Bauer des Motors an genau diesem
 *    Element (`binary_item_bad_updatedAt`) — es geht nie hoch, während der Lauf
 *    daneben grün weiterläuft.
 *
 * Und das ist kein theoretischer Fall: `updatedAt` kommt bei einem empfangenen
 * Moment ungeprüft von der Gegenstelle (`momentFromWire` reicht das Feld durch).
 * Was von außen kommt, wird gelesen und nicht befolgt (**S13**) — hier ist die
 * Stelle, an der der Wert eine neue Bedeutung bekommt, also wird er hier
 * geprüft.
 *
 * Angefasst wird NUR, was unbrauchbar ist — einen lesbaren Stempel anzuheben
 * würde die LWW-Reihenfolge verfälschen. Und nur die KALTE Fassung: der warme
 * Feed behält, was er hat.
 */
function stamped(moment: Moment): Moment {
  const at = circleAsk<string | null>("momentKeep", {
    q: "archiveStamp", updatedAt: jsonOrNull(moment.updatedAt), createdAt: jsonOrNull(moment.createdAt),
  });
  return at === null ? moment : { ...moment, updatedAt: JSON.parse(at) as string };
}

/**
 * Momente in den kalten Bestand legen (idempotent — gleiche Id überschreibt
 * sich selbst, der Umzug darf beliebig oft laufen).
 *
 * WIRFT bei jedem Fehler, und das ist die ganze Sicherheit des Umzugs: der
 * Aufrufer nimmt einen Moment erst dann aus dem warmen Teil, wenn diese Zusage
 * hier gehalten hat. Ein stilles `catch` würde aus dem Umzug wieder eine
 * Löschung machen — genau der Fehler, den 1493 behebt.
 */
export async function archiveMoments(list: readonly Moment[]): Promise<void> {
  if (list.length === 0) return;
  const db = await openMomentDb();
  await whenCards();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE, "readwrite");
    const os = tx.objectStore(ARCHIVE_STORE);
    for (const m of list) os.put(stamped(m));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Einen archivierten Moment holen — oder `null`. */
export async function readArchivedMoment(id: string): Promise<Moment | null> {
  const db = await openMomentDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE, "readonly");
    const req = tx.objectStore(ARCHIVE_STORE).get(id);
    req.onsuccess = () => resolve((req.result as Moment) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** Liegt dieser Moment im kalten Bestand? Fragt ohne den Eintrag zu laden. */
export async function hasArchivedMoment(id: string): Promise<boolean> {
  const db = await openMomentDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE, "readonly");
    const req = tx.objectStore(ARCHIVE_STORE).getKey(id);
    req.onsuccess = () => resolve(req.result !== undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Ein archivierter Moment ohne seinen Inhalt — Id + „zuletzt geändert". */
export interface ArchivedMomentMeta {
  id: string;
  updatedAt: string;
}

/**
 * Zählt den kalten Bestand auf — NUR Id + Stempel, ohne einen einzigen Eintrag
 * zu laden (Schlüssel-Cursor über den `updatedAt`-Index). Das ist der
 * Unterschied zwischen ein paar Kilobyte und dem ganzen Bestand im Speicher;
 * der Sicherungs-Motor fragt bei JEDEM Lauf danach.
 */
export async function listArchivedMomentMeta(): Promise<ArchivedMomentMeta[]> {
  const db = await openMomentDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE, "readonly");
    const req = tx.objectStore(ARCHIVE_STORE).index("updatedAt").openKeyCursor();
    const out: ArchivedMomentMeta[] = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      out.push({ id: String(cur.primaryKey), updatedAt: String(cur.key) });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Jede Medien-Kennung, auf die ein archivierter Moment zeigt.
 *
 * Der Aufräum-Lauf der Medien (`sweepOrphanedMomentMedia`) wirft weg, worauf
 * kein Moment mehr zeigt — er MUSS den kalten Bestand mitlesen, sonst nähme er
 * den archivierten Momenten ihre Bilder nach 30 Tagen weg und der Umzug rettete
 * nur die Zeile ohne das Bild.
 *
 * Wieder ein reiner Schlüssel-Cursor: der `mediaId`-Index führt nur Einträge,
 * die überhaupt ein Medium haben, und liefert deren Kennung ohne den Eintrag.
 * WIRFT durch — eine geschluckte Fehlermeldung sähe für den Aufräum-Lauf aus
 * wie „das Archiv zeigt auf nichts".
 */
export async function archivedMomentMediaIds(): Promise<Set<string>> {
  const db = await openMomentDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE, "readonly");
    const req = tx.objectStore(ARCHIVE_STORE).index("mediaId").openKeyCursor();
    const out = new Set<string>();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      if (typeof cur.key === "string" && cur.key) out.add(cur.key);
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Den GANZEN kalten Bestand lesen. Bewusst nur für die seltenen, ausdrücklichen
 * Handlungen, die jeden Eintrag ansehen müssen — Gruppen-Austritt und
 * Gruppen-Umzug. Der warme Weg ruft das nie auf (**P10**).
 */
export async function readAllArchivedMoments(): Promise<Moment[]> {
  const db = await openMomentDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE, "readonly");
    const req = tx.objectStore(ARCHIVE_STORE).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as Moment[]) : []);
    req.onerror = () => reject(req.error);
  });
}

/** Momente restlos aus dem kalten Bestand nehmen. */
export async function deleteArchivedMoments(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openMomentDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE, "readwrite");
    const os = tx.objectStore(ARCHIVE_STORE);
    for (const id of ids) os.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// ── Sicherung in die eigene Wolke ────────────────────────────────────────────

/**
 * Die Binär-Quelle des kalten Bestands. Sie hängt an derselben Kategorie
 * `kreis` wie der Feed und die Medien (zusammengeführt in
 * `cloud-backup-sources.ts`) — der Nutzer sieht weiter EINE Zeile „Kreis", und
 * die Sicherung sagt erst „ja", wenn wirklich alles drin ist (**P16**).
 *
 * WARUM ELEMENT-OBJEKTE und nicht ein zweiter Kategorie-Schlüssel: Ein
 * Kategorie-Paket liegt unter einem festen Pfad, wird bei jedem Lauf
 * überschrieben und beim Zurückholen ERSETZT — genau die Mechanik, an der der
 * gedeckelte Moment bis 1493 auch in der Wolke verlorenging. Ein Element-Objekt
 * trägt Id und Stempel im Pfad, wird nie überschrieben und beim Zurückholen
 * einzeln zurückgeschrieben, also VEREINIGT. Nebenbei ist der Lauf damit von
 * Natur aus inkrementell: was schon oben liegt, geht nicht noch einmal hoch.
 *
 * `kind: 'file'`: Der kalte Bestand ist kein Medium. Ein `photo` hinge am
 * Schalter „Fotos & Videos" der Kachel und wäre für den, der ihn ausmacht,
 * still weg. `file` hat keinen eigenen Schalter und hängt an der Kachel selbst
 * — dieselbe Zusage wie für den warmen Feed.
 */
export function momentArchiveBinarySource(): BinarySource {
  return {
    // Wirft bei Datenbank-Fehlern durch (Vertrag des Motors): eine still leere
    // Liste läse er als „alles gelöscht" und räumte die Sicherung weg.
    list: async () => (await listArchivedMomentMeta())
      .map((m) => ({ id: itemId(m.id), updatedAt: m.updatedAt, kind: "file" as const })),
    read: async (id) => {
      const moment = await readArchivedMoment(momentIdOf(id));
      // `null` statt einer leeren Hülle — sonst überschriebe die Hülle beim
      // Zurückholen womöglich den echten Eintrag (Muster wie bei den Medien).
      return moment ? new Blob([JSON.stringify(moment)]) : null;
    },
    has: (id) => hasArchivedMoment(momentIdOf(id)),
    write: async (item, blob) => {
      const parsed: unknown = JSON.parse(await blob.text());
      // Der Pfad ist die Wahrheit, nicht der Inhalt: die Id kommt aus dem
      // Element-Namen, damit ein Paket sich nicht unter einer fremden Kennung
      // ablegen kann. Was nicht dazu passt, wird verworfen statt geraten.
      await whenCards();
      if (!circleRead<boolean>("momentKeep", { q: "archiveRestore", itemId: item.id, parsed: jsonOrNull(parsed) })) return;
      await archiveMoments([parsed as Moment]);
    },
  };
}

/**
 * Die EINE Binär-Quelle der Kategorie `kreis` — Medien UND kalter Bestand.
 *
 * Der Sicherungs-Motor hält je Kategorie genau eine Quelle, an „Kreis" hängen
 * aber zwei Sachen: die Medien der Momente (1461) und seit 1493 der kalte
 * Bestand. Beide müssen an DERSELBEN Zeile des Nutzers hängen. Eine eigene
 * Kategorie fürs Archiv hätte eine zweite Zeile im Sicherungs-Umfang erzeugt,
 * die man einzeln hätte ausschalten können — und dann wäre der Feed gesichert
 * und seine älteren Momente still nicht (**P16**).
 *
 * Aufgeteilt wird nach dem Namen des Elements, nicht geraten: beide Id-Räume
 * sind per Konstruktion getrennt (Medien beginnen mit `mm-`, Archiv-Elemente mit
 * `ma-`).
 *
 * `list()` WIRFT, sobald eine der beiden Seiten wirft — nie die halbe Liste
 * liefern. Der Motor läse die fehlende Hälfte als „vom Nutzer gelöscht" und
 * räumte sie aus der Wolke; aus einer Datenbank-Störung würde echter Verlust
 * (Vertrag von `BinarySource`). `Promise.all` hält genau das ein.
 */
export function kreisBinarySource(): BinarySource {
  const media = momentMediaBinarySource();
  const archive = momentArchiveBinarySource();
  const pick = (id: string): BinarySource => (isArchiveItemId(id) ? archive : media);
  return {
    list: async () => {
      const [mediaItems, archiveItems] = await Promise.all([media.list(), archive.list()]);
      return [...mediaItems, ...archiveItems];
    },
    read: (id) => pick(id).read(id),
    has: (id) => pick(id).has(id),
    write: (item, blob) => pick(item.id).write(item, blob),
  };
}
