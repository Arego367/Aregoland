/**
 * Die Speicher-Schlüssel des Kalenders — und sonst nichts.
 *
 * **Warum eine eigene Datei.** Die Schlüssel standen bis 1685q in
 * `calendar-sync.ts`, bei den Töpfen, die sie tragen. Das las sich richtig und
 * war eine Falle: `calendar-events-store.ts` liest einen davon zur LADE-Zeit
 * (`export const CALENDAR_EVENTS_KEY = CAL_EVENTS_KEY;`), und die beiden liegen
 * in einem Import-Kreis —
 * `calendar-sync` → `calendar-invitations` → `calendar-events-store` → zurück.
 * Stieg etwas über `calendar-sync` ein, war die Bindung beim Auslesen noch nicht
 * angelegt: `ReferenceError: Cannot access 'CAL_EVENTS_KEY' before
 * initialization`. So fiel `tests/group-area-sync.smoke.mjs` aus, ein Lauf des
 * Deploy-Gates.
 *
 * **Und darum reichte es nicht, die Schlüssel in den Speicher zu verschieben.**
 * Jeder Ort INNERHALB des Kreises heilt nur eine Einstiegs-Richtung und bricht
 * die andere — wer zuerst geladen wird, entscheidet dann, ob es geht. Eine Datei,
 * die selbst NICHTS aus dem Kreis holt, kann in keiner Reihenfolge zu spät
 * fertig sein. Das ist die ganze Bauform: der einzige Import hier ist die
 * Speicher-Tür, und der soll es bleiben.
 *
 * Die Reichweite steht weiterhin an jedem Schlüssel (1685) — die Frage „reist
 * das auf meine anderen Geräte?" beantwortet er hier genauso wie vorher.
 */

import { localKey } from "@/app/lib/local-store";

/** Exportiert auch für `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau über diesen Schlüssel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberfläche — ein umbenannter
 *  Schlüssel liesse den Hinweis sonst still verschwinden. */
export const CAL_EVENTS_KEY = localKey("aregoland_calendar_events", { travels: "pot", pot: "cal_event" });
export const TIME_BLOCKS_KEY = localKey("aregoland_calendar_time_blocks", { travels: "pot", pot: "cal_block" });
export const BIRTHDAYS_KEY = localKey("aregoland_calendar_birthdays", { travels: "pot", pot: "cal_birthday" });
export const LAYERS_KEY = localKey("aregoland_calendar_layers", { travels: "pot", pot: "cal_layer" });
export const LABELS_KEY = localKey("aregoland_calendar_labels", { travels: "pot", pot: "cal_label" });
