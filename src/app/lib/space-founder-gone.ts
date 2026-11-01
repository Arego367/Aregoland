/**
 * Was passiert mit dem Haus, wenn sein Gründer weg ist?
 *
 * Das ist der REST dessen, was bis 1617 `space-heirs.ts` war. Aras hat das
 * Erbfolge-System am 03.09.2026 ersatzlos abbestellt (1617c): „nieder damit
 * komplett und ein Button Gründer Übertragung beantragen. Das wars dann. Keine
 * Automatisierung, keine Erbfolge, nichts der gleichen." Weg sind damit die
 * Erben-Reihenfolge, die Wer-darf-übernehmen-Wahl, die Inaktivitäts-Nachfolge
 * auf den Geräten und die server-getriebene Erben-Übergabe.
 *
 * Übrig bleibt die EINE Wahl, die der Gründer weiterhin trifft, und sie ist
 * bewusst nicht mitgestorben: `transfer` — das Haus bleibt nach dem Wegfall des
 * Gründer-Kontos die Frist über stehen und kann in dieser Zeit über einen
 * freigegebenen Antrag einen neuen Gründer bekommen; `dissolve` — das Haus geht
 * sofort mit dem Konto weg. Der Server entscheidet danach im Moment der
 * Konto-Löschung (`space_subscriptions.founder_gone_action`), er kennt die
 * P2P-Haus-Daten nicht.
 *
 * WARUM EIGENE DATEI und nicht in `spaces-domain.ts`: Der Wert reist im
 * Haus-Sync mit UND wird auf den Server gespiegelt; er hat zwei Leser auf zwei
 * Seiten. Eine eigene, kleine Datei hält die Normalisierung an EINER Stelle —
 * genau das war schon der Grund, aus dem `normalizeFounderGoneAction` vorher
 * nicht in der Oberfläche stand.
 *
 * 4011a: die Normalisierung läuft im Kern (`core/src/cards/house/founder_end.rs`,
 * Start-Modul); hier bleiben der Typ und die Frist-Konstante.
 */
import { houseRoles, houseText } from "@/app/lib/core/house-core";

/**
 * Was passiert, wenn der Gründer weg ist?
 *   `transfer` — das Haus bleibt stehen und kann übertragen werden.
 *   `dissolve` — das Haus geht mit dem Gründer weg.
 */
export type FounderGoneAction = "transfer" | "dissolve";

export const DEFAULT_FOUNDER_GONE_ACTION: FounderGoneAction = "transfer";

/**
 * Spiegel der Server-Frist (`FOUNDER_GONE_GRACE_DAYS` in
 * `signaling-server/server.js`). Der Server führt sie — hier steht sie NUR, um
 * sie in der Oberfläche zu benennen; nichts rechnet auf dem Gerät damit. Ändert
 * sich die Frist, gehören beide Stellen umgelegt (und die vier Stellen des
 * Fristen-Verbunds, siehe `Aregoland.md`).
 */
export const FOUNDER_GONE_GRACE_DAYS = 60;

/** Positiv-Liste statt Tabellen-Zugriff: ein unbekannter Wert fällt auf den Standard. */
export function normalizeFounderGoneAction(value: unknown): FounderGoneAction {
  return houseRoles<FounderGoneAction>("normalizeFounderGoneAction", { value: houseText(value) });
}
