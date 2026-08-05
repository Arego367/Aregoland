/**
 * Abschied beim Konto-Löschen — DIE eine Stelle.
 *
 * Aras (Deckblatt 903): „Das mit Selbst verabschieden ist eine gute Idee, nicht
 * nur am Haus, sondern auch allen Kontakten und egal was noch in Zukunft kommt,
 * die sollten dann auch benachrichtigt quasi, der ist weg, tschüss."
 *
 * Darum ist der Abschied **kein Aufruf pro Funktion**, sondern eine Liste von
 * Kanälen. Wer eine neue Sache baut, an der ein Konto hängt (eine Gruppe, ein
 * Abo, ein Kalender, was auch immer), trägt sie **hier unten** ein — und sonst
 * nirgends. Dann muss beim nächsten Mal niemand daran denken.
 *
 * WAS DIESE STELLE GARANTIERT:
 *
 * - **Reihenfolge egal, Fehler egal.** Alle Kanäle laufen gleichzeitig; einer,
 *   der wirft, hält die anderen nicht auf (`allSettled`). Ein Abschied ist
 *   Höflichkeit, kein Vertrag — er darf das Löschen nie verhindern.
 * - **Er blockiert nie ewig.** Nach {@link FAREWELL_TIMEOUT_MS} geht es weiter,
 *   egal was noch hängt. Ohne diese Kappung könnte ein einziger Kanal, dessen
 *   Netz-Aufruf nicht antwortet, das Löschen des eigenen Kontos unbegrenzt
 *   aufhalten — der Nutzer sähe eine Oberfläche, die nichts mehr tut.
 * - **Er läuft VOR dem lokalen Löschen.** Danach sind Kontakte und Häuser weg,
 *   und es gäbe nichts mehr, wovon man sich verabschieden könnte. Der Aufrufer
 *   muss also `await sayFarewell(...)` sagen, bevor er wischt.
 *
 * WAS ER NICHT KANN (bewusst): Er erreicht nur, wer gerade erreichbar ist.
 * Beim automatischen Aufräumen nach 180/365 Tagen läuft überhaupt kein Gerät
 * mehr, das tschüss sagen könnte. Dafür gibt es KEINEN Server-Puffer (eiserne
 * Regel: der Server speichert nichts). Die Lücke fängt das Lebenszeichen im
 * Haus ab (Card 6.81/6.82) — wer sich nicht verabschieden konnte, fällt
 * irgendwann als „seit Monaten nicht mehr hier" auf.
 */

import type { P2PManager } from '@/app/lib/p2p-manager';
import { broadcastAccountDeletion } from '@/app/hooks/use-profile-broadcast';
import { saySpaceFarewell } from '@/app/lib/space-farewell';

/** Obergrenze für den ganzen Abschied. Danach läuft das Löschen weiter. */
export const FAREWELL_TIMEOUT_MS = 6000;

export interface FarewellContext {
  myDeviceId: string;
  /** Für Kanäle, die über bestehende P2P-Leitungen sprechen. */
  manager: P2PManager;
}

export interface FarewellChannel {
  /** Kurzname, taucht im Bericht auf. */
  name: string;
  say: (ctx: FarewellContext) => Promise<void>;
}

export interface FarewellReport {
  /** Kanäle, die sauber durchgelaufen sind. */
  done: string[];
  /** Kanäle, die geworfen haben — das Löschen läuft trotzdem weiter. */
  failed: string[];
  /** True, wenn die Zeit abgelaufen ist, bevor alle fertig waren. */
  timedOut: boolean;
}

const channels: FarewellChannel[] = [];

/**
 * Einen Abschieds-Kanal anmelden. Doppelte Namen ersetzen den alten Eintrag —
 * so ist ein zweifach geladenes Modul kein doppelter Abschied.
 */
export function registerFarewellChannel(channel: FarewellChannel): void {
  const idx = channels.findIndex(c => c.name === channel.name);
  if (idx >= 0) channels[idx] = channel; else channels.push(channel);
}

/** Nur für Tests/Diagnose: die angemeldeten Kanäle in Anmelde-Reihenfolge. */
export function farewellChannelNames(): string[] {
  return channels.map(c => c.name);
}

/**
 * Verabschiedet sich bei allem, was angemeldet ist. Wirft nie — der Bericht
 * sagt, was geklappt hat.
 */
export async function sayFarewell(ctx: FarewellContext): Promise<FarewellReport> {
  const report: FarewellReport = { done: [], failed: [], timedOut: false };
  if (!ctx.myDeviceId || channels.length === 0) return report;

  const runs = channels.map(c =>
    Promise.resolve()
      .then(() => c.say(ctx))
      .then(() => { report.done.push(c.name); })
      .catch(() => { report.failed.push(c.name); }),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<'timeout'>(resolve => {
    timer = setTimeout(() => resolve('timeout'), FAREWELL_TIMEOUT_MS);
  });
  const outcome = await Promise.race([Promise.allSettled(runs).then(() => 'done' as const), cap]);
  if (timer) clearTimeout(timer);
  if (outcome === 'timeout') report.timedOut = true;
  return report;
}

// ── DIE Anmelde-Stelle. Neue Kanäle kommen HIER dazu, sonst nirgends. ────────

registerFarewellChannel({
  // Kontakte: läuft über den bestehenden `profile_share`-Lösch-Kanal
  // (`reason: 'account_deleted'`); der Empfänger merkt sich „Konto gelöscht"
  // und zeigt die Person fortan als „Gelöschtes Konto".
  name: 'contacts',
  say: ({ manager, myDeviceId }) => broadcastAccountDeletion(manager, myDeviceId),
});

registerFarewellChannel({
  // Häuser: der eigene Roster-Eintrag verschwindet samt Entfernungs-Tombstone,
  // der im Roster-Merge auch die erreicht, die gerade offline sind.
  name: 'spaces',
  say: ({ myDeviceId }) => saySpaceFarewell(myDeviceId),
});
