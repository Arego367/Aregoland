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
 * Nicht-stören, Slot-Auswahl, Erinnerungen, .ics-Export).
 *
 * 4025: the rules run in the core (card 5 part 8, part `blocks`,
 * `core/src/cards/day/blocks.rs`); this file is the adapter. Where the rule
 * gives back the very block it got, the core answers its place and the
 * adapter hands back the same object — unchanged blocks keep their
 * reference, so the sync does not stamp and send them again.
 */
import type { TimeBlock, TimeBlockException } from "@/app/types";
import { askDay } from "@/app/lib/day-core";

/** Wochentage eines Blocks — inkl. Legacy-Einzeltag (`dayOfWeek`). */
export function blockDays(block: TimeBlock): number[] {
  return askDay("blocks", "days", { block });
}

/** Die Ausnahme, die `dateStr` (YYYY-MM-DD) abdeckt — oder `undefined`. */
export function exceptionOn(
  block: TimeBlock,
  dateStr: string,
): TimeBlockException | undefined {
  return askDay("blocks", "exceptionOn", { block, date: dateStr });
}

/**
 * Der Ersatz-Block einer Ausnahme, fertig ins Fenster des Originals gesetzt —
 * oder `null`, wenn die Ausnahme keinen (auflösbaren) Ersatz trägt: kein
 * Ersatz eingetragen, der eingetragene Block ist gelöscht, oder er zeigt auf
 * sich selbst. Die eigenen Ausnahmen des Ersatzes gelten hier nicht (keine
 * Ketten).
 */
export function substituteFor(
  block: TimeBlock,
  ex: TimeBlockException,
  allBlocks: TimeBlock[],
): TimeBlock | null {
  return askDay("blocks", "substitute", { block, ex, all: allBlocks });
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
  const r = askDay<TimeBlock | null | true>("blocks", "resolve", { block, date: dateStr, all: allBlocks });
  return r === true ? block : r;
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
  const r = askDay<(number | TimeBlock)[]>("blocks", "onDate", { all: allBlocks, date: dateStr, weekday: weekdayMonZero });
  return r.map((x) => (typeof x === "number" ? allBlocks[x] : x));
}

/**
 * Verweise auf einen gelöschten Block aus allen Ausnahmen entfernen: löscht
 * der Nutzer einen Block, verschwindet er im selben Zug aus jeder Ausnahme,
 * die ihn als Ersatz führt. Unveränderte Blöcke kommen unverändert (gleiche
 * Objekt-Referenz) zurück, damit der Sync sie nicht unnötig neu stempelt und
 * verteilt.
 */
export function stripSubstituteRefs(
  blocks: TimeBlock[],
  removedBlockId: string,
): TimeBlock[] {
  const r = askDay<(TimeBlock | null)[]>("blocks", "strip", { blocks, removed: removedBlockId });
  return r.map((b, i) => b ?? blocks[i]);
}
