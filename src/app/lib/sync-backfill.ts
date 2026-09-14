/**
 * Bestand EINMALIG an die eigenen Geraete nachreichen.
 *
 * Der Verteiler (`sync-engine.ts`) kennt nur, was seit seiner Anmeldung
 * passiert ist: er baut seine Deltas aus der Aenderungs-Historie, und die
 * beginnt mit dem ersten `syncUpsert`. Was schon da liegt, wenn ein Topf neu
 * angemeldet wird, waere damit fuer immer unsichtbar — auf dem Zweitgeraet
 * bliebe der Bereich leer, und ein leerer Bereich sieht aus wie „da war halt
 * noch nichts" (1655).
 *
 * Der Lauf traegt den vorhandenen Bestand einmal in die Historie ein und bietet
 * ihn live an; was live nicht ankommt, holt das Zweitgeraet ueber sein naechstes
 * Delta. Muster und Begruendung aus `moments.ts`
 * (`backfillMomentsToOwnDevices`, 1461) — hier nur fuer mehrere Toepfe geteilt,
 * damit die sechs Kreis-Bereiche nicht sechs leicht verschiedene Fassungen
 * derselben Schleife bekommen (**A13**).
 */
import { writeLocal, localKeyFamily } from "@/app/lib/local-store";
import { syncUpsert, type SyncPot } from "@/app/lib/sync-engine";

const MARKER_PREFIX = "aregoland_sync_backfill_";

/** Voreinstellung: so viele Eintraege reicht ein Lauf hoechstens nach. */
export const SYNC_BACKFILL_CAP = 300;

/**
 * Den vorhandenen Bestand eines Topfes einmalig nachreichen.
 *
 * `items` ist eine FUNKTION und keine Liste: liegt der Merker schon, wird der
 * Bestand gar nicht erst gelesen — bei acht Toepfen in der Startkette ist das
 * der Unterschied zwischen acht Speicher-Durchgaengen und keinem (**P10**).
 *
 * Der Merker wird bewusst direkt am `localStorage` GELESEN, nicht ueber
 * `readLocal` (1409n): ein Merker, der nur auf dem Nachhol-Brett liegt, soll
 * hier NICHT als gesetzt gelten — dann laeuft der Lauf lieber noch einmal. Das
 * ist der harmlose Ausgang (der Verteiler entdoppelt ueber die Id); „erledigt"
 * zu vermerken, obwohl er es nicht ist, waere der schaedliche. GESCHRIEBEN wird
 * er ueber `writeLocal`, wie im Vorbild — klappt es nicht, laeuft der Lauf beim
 * naechsten Start noch einmal, und das ist genau der harmlose Ausgang.
 */
const markerKey = localKeyFamily(MARKER_PREFIX, {
  stays: "marker",
  why: "Einmal-Merker je Topf: der Bestand wurde schon an den Verteiler nachgereicht.",
});

export function syncBackfillOnce<T>(pot: SyncPot<T>, items: () => T[], cap = SYNC_BACKFILL_CAP): void {
  const key = markerKey(pot);
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    return;
  }
  for (const item of items().slice(0, cap)) syncUpsert(pot, item);
  // Klappt der Merker nicht, laeuft der Lauf beim naechsten Start noch einmal.
  writeLocal(key, new Date().toISOString());
}
