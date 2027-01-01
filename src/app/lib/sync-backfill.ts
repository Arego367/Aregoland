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
import { localKeyFamily } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard } from "@/app/lib/core/app-core";
import { syncUpsert, type SyncPot } from "@/app/lib/sync-engine";

const MARKER_PREFIX = "aregoland_sync_backfill_";

/**
 * Den vorhandenen Bestand eines Topfes einmalig nachreichen.
 *
 * `items` ist eine FUNKTION und keine Liste: liegt der Merker schon, wird der
 * Bestand gar nicht erst gelesen — bei acht Toepfen in der Startkette ist das
 * der Unterschied zwischen acht Speicher-Durchgaengen und keinem (**P10**).
 *
 * 4928h: whether it runs, how many entries go and the marker are the core's
 * (card 4 part `sync`): the marker counts only as the store holds it — one
 * that lies only on the shelf does not (1409n), the run goes again, which is
 * the harmless outcome (the engine dedupes by id); a refused marker write
 * means the run goes again next start.
 */
// The marker's family, declared here for the store's reach list; the core writes it.
void localKeyFamily(MARKER_PREFIX, {
  stays: "marker",
  why: "Einmal-Merker je Topf: der Bestand wurde schon an den Verteiler nachgereicht.",
});

// 4476hw: pots a build without a row for them passed over (the native app); the
// core writes it (card 2 part `sync` `pass`), the web has a row for every pot.
void localKeyFamily("aregoland_sync_passed_", {
  stays: "marker",
  why: "Entries of this pot came from an own device before this build could keep them; once it can, the full state is asked for again.",
});

export function syncBackfillOnce<T>(pot: SyncPot<T>, items: () => T[], cap?: number): void {
  if (!actCard<boolean>(CoreCard.Account, { sync: { op: "backfillStart", pot: String(pot) } })) return;
  const all = items();
  const take = queryCard<number>(CoreCard.Account, {
    sync: { q: "backfillTake", len: all.length, ...(cap === undefined ? {} : { cap: Number.isFinite(cap) ? cap : String(cap) }) },
  });
  for (const item of all.slice(0, take)) syncUpsert(pot, item);
  actCard<null>(CoreCard.Account, { sync: { op: "backfillDone", pot: String(pot) } });
}
