/**
 * Wie jeder Kreis-Bereich auf meine EIGENEN Geraete kommt — die Tabelle, an der
 * kein neuer Bereich vorbeikommt (1655).
 *
 * ## Der Befund, aus dem diese Datei entstand
 *
 * Sechs der zehn Bereiche hatten am Daten-Verteiler GAR KEINEN Topf: Pinnwand,
 * Kosten, Budget, Abstimmung, Wer-bringt-was, Stundenplan. Was ich dort anlegte,
 * lag auf meinem zweiten Geraet nie — nicht spaet, nicht gedeckelt, sondern nie.
 * Aras in seinen Worten (1641v): „Zwischen meinen eigenen Geraeten laeuft es
 * eben nicht."
 *
 * Der SCHALTER reiste die ganze Zeit (`group_areas`), nur der INHALT nicht. Auf
 * dem zweiten Geraet stand der Bereich also da und war leer — und ein leerer
 * Bereich sieht aus wie „da war halt noch nichts". Genau daran ist es jahrelang
 * niemandem aufgefallen.
 *
 * ## Warum eine Tabelle und keine Liste von Aufrufen
 *
 * Eine Startkette, in die jedes Feature seinen Aufruf schreibt, geht so aus:
 * sechs fehlende Zeilen, und nichts zeigt es an (Card 0.56 warnt genau davor).
 * Der Riegel dagegen ist der TYP, nicht die Sorgfalt: `Record<GroupAreaKey, …>`
 * verlangt fuer JEDEN Bereich einen Eintrag. Wer einen siebten Bereich in
 * {@link GroupAreaKey} eintraegt, bekommt hier einen UEBERSETZUNGSFEHLER, bis er
 * die Frage beantwortet hat — er kann sie nicht mehr uebersehen (**S12**:
 * Schutz wird unmoeglich gemacht, nicht verboten).
 *
 * Dass die Tabelle nicht bloss Zierrat ist, haengt an einem zweiten Punkt: sie
 * IST die Startkette. `App.tsx` ruft {@link initGroupAreaContentSync}, nicht die
 * einzelnen `init*Sync()` der Bereiche. Wer einen Eintrag herausnimmt, nimmt
 * damit die Anmeldung selbst heraus, und der Bereich reist nicht mehr — es gibt
 * keinen zweiten Weg, der das stillschweigend auffinge.
 *
 * ## Was die Tabelle NICHT leistet (P14, ehrliche Restflaeche)
 *
 * Sie verlangt einen EINTRAG, keine richtige Anmeldung: wer hier eine Funktion
 * hinschreibt, die nichts anmeldet, kommt durch. Die zweite Haelfte misst
 * `tests/group-area-sync.smoke.mjs` — dort geht durch jeden Bereich echter
 * Inhalt und muss im Voll-Stand ankommen, den dieses Geraet hinausgibt.
 * Die dritte Lage (1662a) — ein Topf, der BENUTZT und nirgends ANGEMELDET
 * wird — deckte ein Smoke ab, den der Schnitt 2870a69d gelöscht hat.
 */
import type { GroupAreaKey } from "@/app/lib/group-areas";
import { initCalendarSync } from "@/app/lib/calendar-sync";
import { initTasksSync } from "@/app/lib/tasks-sync";
import { initMomentSync } from "@/app/lib/moments";
import { initPinboardSync } from "@/app/lib/pinboard";
import { initPollSync } from "@/app/lib/poll";
import { initBringListSync } from "@/app/lib/bring-list";
import { initFoodOfferSync } from "@/app/lib/food-offers";
import { initTimetableSync } from "@/app/lib/group-timetable";
import { initCostSync } from "@/app/lib/cost-split";
import { initGroupBudgetSync } from "@/app/lib/group-budget";
import { initGroupPointsSync } from "@/app/lib/group-points";

/**
 * Je Bereich die Anmeldung, ueber die sein INHALT auf meine anderen Geraete
 * kommt. Doppelte Nennungen sind richtig und kein Versehen: Aufgaben und Listen
 * liegen im selben Strang (`tasks-sync.ts`, Toepfe `task` und `task_list`), und
 * alle `init*Sync()` sind gegen Mehrfach-Aufruf abgesichert.
 *
 * Der SCHALTER-Stand ist absichtlich NICHT hier: welche Bereiche eine Gruppe
 * anbietet, ist eine Eigenschaft der Gruppe und reist laengst als eigener Topf
 * (`group_areas`, `initGroupAreasSync`). Diese Tabelle handelt vom Inhalt.
 */
export const GROUP_AREA_CONTENT_SYNC: Record<GroupAreaKey, () => void> = {
  events: initCalendarSync,
  tasks: initTasksSync,
  points: initGroupPointsSync,
  lists: initTasksSync,
  moments: initMomentSync,
  pinboard: initPinboardSync,
  costs: initCostSync,
  budget: initGroupBudgetSync,
  polls: initPollSync,
  bring: initBringListSync,
  food: initFoodOfferSync,
  timetable: initTimetableSync,
};

/** Alle Bereichs-Toepfe am Daten-Verteiler anmelden (App-Startkette). */
export function initGroupAreaContentSync(): void {
  for (const init of Object.values(GROUP_AREA_CONTENT_SYNC)) init();
}
