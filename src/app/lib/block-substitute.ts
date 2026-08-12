/**
 * Ersatz-Block einer Zeitblock-Unterbrechung (5.10.3).
 *
 * Eine Ausnahme („Urlaub / Auszeit") ließ den Zeitblock an ihren Tagen einfach
 * ausfallen — im Tagesraster blieb ein Loch. Mit einem Ersatz-Block steht an
 * diesen Tagen ein ANDERER Block im Fenster des Originals: Name, Farbe, Typ,
 * „Unterbrechbar", Nicht-stören und Erinnerungen kommen vom Ersatz, Wochentage
 * und Uhrzeiten vom Original. Sonst wäre es kein Ersatz, sondern ein zweiter
 * Block — und den kann der Nutzer ohnehin schon anlegen.
 *
 * Hier liegt die EINE Auflösung, die alle Verbraucher benutzen (Tagesraster,
 * Nicht-stören, Slot-Auswahl, Erinnerungen, .ics-Export). Sie ist rein
 * rechnerisch: kein Speicher-Zugriff, kein Browser.
 */
import type { TimeBlock, TimeBlockException } from "@/app/types";

/** Wochentage eines Blocks — inkl. Legacy-Einzeltag (`dayOfWeek`). */
export function blockDays(block: TimeBlock): number[] {
  return block.daysOfWeek ?? (block.dayOfWeek !== undefined ? [block.dayOfWeek] : []);
}

/** Die Ausnahme, die `dateStr` (YYYY-MM-DD) abdeckt — oder `undefined`. */
export function exceptionOn(
  block: TimeBlock,
  dateStr: string,
): TimeBlockException | undefined {
  return block.exceptions?.find((ex) => dateStr >= ex.startDate && dateStr <= ex.endDate);
}

/**
 * Der Ersatz-Block einer Ausnahme, fertig ins Fenster des Originals gesetzt —
 * oder `null`, wenn die Ausnahme keinen (auflösbaren) Ersatz trägt.
 *
 * `null` heißt immer: Loch, genau wie vor 1064. Das deckt drei Fälle ab —
 * kein Ersatz eingetragen, der eingetragene Block ist inzwischen gelöscht
 * (etwa vom anderen Gerät weggesynct), oder er zeigt auf sich selbst.
 */
export function substituteFor(
  block: TimeBlock,
  ex: TimeBlockException,
  allBlocks: TimeBlock[],
): TimeBlock | null {
  const subId = ex.substituteBlockId;
  if (!subId || subId === block.id) return null;
  const sub = allBlocks.find((b) => b.id === subId);
  if (!sub) return null;
  return {
    ...sub,
    // Fenster + Platz in der Rangfolge bleiben beim Original.
    daysOfWeek: block.daysOfWeek,
    dayOfWeek: block.dayOfWeek,
    startTime: block.startTime,
    endTime: block.endTime,
    priority: block.priority,
    // Die eigenen Ausnahmen des Ersatzes gelten hier nicht: ein Ersatz wird
    // nicht selbst wieder ersetzt (keine Ketten), und ein Ersatz, der an
    // diesem Tag zufällig pausiert, würde das Fenster erneut leeren.
    exceptions: undefined,
  };
}

/**
 * Der Block, der an `dateStr` im Fenster von `block` gilt.
 * - keine Ausnahme an diesem Tag → der Block selbst
 * - Ausnahme mit Ersatz          → der Ersatz-Block im Fenster des Originals
 * - Ausnahme ohne Ersatz         → `null` (Loch, wie bisher)
 *
 * Der Wochentag wird NICHT geprüft — das machen die Aufrufer (bzw.
 * `blocksOnDate`), weil sie ihn ohnehin schon berechnet haben.
 */
export function resolveBlockOnDate(
  block: TimeBlock,
  dateStr: string,
  allBlocks: TimeBlock[],
): TimeBlock | null {
  const ex = exceptionOn(block, dateStr);
  if (!ex) return block;
  return substituteFor(block, ex, allBlocks);
}

/**
 * Alle Blöcke, die an einem Tag gelten — Wochentag-Filter plus Ausnahmen und
 * Ersatz. `weekdayMonZero`: 0=Montag … 6=Sonntag (App-Schema, nicht JS).
 */
export function blocksOnDate(
  allBlocks: TimeBlock[],
  dateStr: string,
  weekdayMonZero: number,
): TimeBlock[] {
  const out: TimeBlock[] = [];
  for (const block of allBlocks) {
    if (!blockDays(block).includes(weekdayMonZero)) continue;
    const effective = resolveBlockOnDate(block, dateStr, allBlocks);
    if (effective) out.push(effective);
  }
  return out;
}

/**
 * Verweise auf einen gelöschten Block aus allen Ausnahmen entfernen.
 *
 * Die Anzeige verträgt einen toten Verweis (sie fällt auf „Loch" zurück, siehe
 * `substituteFor`) — aber die Daten sollen nicht vergammeln: löscht der Nutzer
 * einen Block, verschwindet er im selben Zug aus jeder Ausnahme, die ihn als
 * Ersatz führt. Unveränderte Blöcke kommen unverändert (gleiche Objekt-Referenz)
 * zurück, damit der Sync sie nicht unnötig neu stempelt und verteilt.
 */
export function stripSubstituteRefs(
  blocks: TimeBlock[],
  removedBlockId: string,
): TimeBlock[] {
  return blocks.map((b) => {
    if (!b.exceptions?.some((ex) => ex.substituteBlockId === removedBlockId)) return b;
    return {
      ...b,
      exceptions: b.exceptions.map((ex) =>
        ex.substituteBlockId === removedBlockId ? { ...ex, substituteBlockId: undefined } : ex,
      ),
    };
  });
}
