/**
 * Ungelesen-Markierung für Haus-Kanäle (873u).
 *
 * **Das Problem:** Der Haus-Chat hatte gar keine Ungelesen-Anzeige. Das Feld
 * `unreadCount` am Kanal wurde nur auf 0 gesetzt (beim Öffnen), nie erhöht — wer
 * ein Haus verließ und zurückkam, sah nicht, dass etwas gekommen war.
 *
 * **Warum nicht einfach mitzählen:** Die Chat-Verbindung eines Kanals besteht nur,
 * WÄHREND man ihn offen hat. Nachrichten fremder Kanäle erreichen das Gerät also
 * nie — man kann sie nicht zählen, solange man nicht hineinsieht.
 *
 * **Der Weg, der ohne Dauer-Verbindung funktioniert:** Beim Senden schreibt der
 * Absender `lastMessageTime` an den Kanal (siehe `sendSpaceChatMsg`), und dieser
 * Kanal-Stand reist über den normalen Haus-Abgleich zu allen Mitgliedern — auch
 * ohne Chat-Verbindung. Wir merken uns lokal, bis wann wir einen Kanal gelesen
 * haben, und vergleichen: ist die Zeit neuer, gibt es Neues. Beim Empfänger
 * steht sie als `heardAt` neben der Zeit des Beitrags, den er wirklich hat
 * (7197k): die Liste zeigt nur die zweite, und wer dort nicht mehr schreiben
 * darf, dessen angekündigter Beitrag kommt nie und macht keinen Punkt.
 *
 * Ergebnis ist bewusst ein PUNKT („da ist Neues"), keine Zahl: Wie VIELE
 * Nachrichten es sind, weiß das Gerät ehrlich nicht, solange es sie nicht geholt
 * hat. Eine erfundene Zahl wäre schlechter als ein klarer Punkt.
 *
 * Rein lokal (localStorage), kein Server, kein Netz.
 */

import { localKey } from "@/app/lib/local-store";
import { houseRoles, houseRolesAct, houseText } from "@/app/lib/core/house-core";
const READ_KEY = localKey("aregoland_space_chat_read", {
  stays: "device",
  why: "Bis wann DIESES Gerät einen Haus-Kanal gelesen hat.",
});

/**
 * 1646bg: Ein Kanal, von dem dieses Gerät WEISS, dass ihm Beiträge fehlen.
 *
 * **Warum der Punkt allein nicht reichte** (gemessen, 1641u): Er hängt an der
 * Kanal-Zeit, und die wird von einer einzigen Live-Nachricht eingeholt. Das
 * Gerät hatte dann 1..200 und 601, die Kanal-Zeit stand auf 601, die Lese-Marke
 * ebenfalls — und die App meldete Ruhe, während 400 Beiträge fehlten. Der Punkt
 * beantwortete „ist etwas NEUER als meine Marke?", und darauf war die Antwort
 * ehrlich nein. Die Frage war die falsche.
 *
 * **Die richtige Frage ist „habe ich hier alles gesehen?"** — und für die ist
 * eine Lücke in der Mitte genauso ein Nein wie etwas Neues obendrauf. Für den
 * Menschen ist beides dasselbe: da ist etwas, das er nicht gesehen hat.
 *
 * Der Merker steht NICHT auf einer Vermutung: er wird gesetzt, wenn ein Mitglied
 * es gesagt hat (`more` am Nachhol-Rahmen, `computeGapAnswer` in gossip.ts), und
 * fällt, wenn ein Mitglied das Gegenteil sagt. Ohne Auskunft bleibt er stehen,
 * wie er steht — eine Lücke, von der niemand mehr erzählt, ist nicht weg.
 *
 * Er überlebt den Neustart, weil die Lücke ihn auch überlebt.
 */
const GAP_KEY = localKey("aregoland_space_chat_gap", {
  stays: "device",
  why: "In welchem Haus-Kanal DIESES Gerät weiß, dass ihm Beiträge fehlen.",
});

void READ_KEY;
void GAP_KEY;

// 4014c (N2, 3642s): the marks, the gap marker and the question „is there
// something unseen?" run in the core (`core/src/cards/house/chat_unread.rs`,
// part `roles` of the start module): only forwards, a time at most ten
// minutes ahead (`MAX_FUTURE_SKEW_MS`), a known gap first, a channel never
// seen seeded rather than lit. `Date.parse` beyond ISO is answered here.
function ask<R>(op: string, args: Record<string, unknown>): R {
  return houseRoles<R>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));
}
function act(op: string, args: Record<string, unknown>): void {
  houseRolesAct<unknown>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));
}

/**
 * Kanal als gelesen markieren (beim Öffnen und beim Schließen). `upTo` ist die
 * Zeit der neuesten bekannten Nachricht; ohne Angabe „jetzt".
 *
 * Nur vorwärts: eine ältere Marke überschreibt eine neuere nicht (sonst käme ein
 * schon gelesener Kanal durch einen Nachzügler-Abgleich wieder als „neu" hoch).
 */
export function markChannelRead(channelId: string, upTo?: string): void {
  act("markChannelRead", { channelId, upTo });
}

/**
 * Hat dieser Kanal Neues seit dem letzten Lesen? Eine bekannte Lücke zuerst
 * (1646bg, **P16**), dann der mit-gesyncte `lastMessageTime` gegen die lokale
 * Lese-Marke. Ein noch nie geöffneter Kanal gilt NICHT automatisch als „neu"
 * (siehe `seedChannelRead`); eine Kanal-Zeit weit in der Zukunft sagt nichts.
 */
export function channelHasUnseen(channel: { id: string; lastMessageTime?: string }): boolean {
  return ask("channelHasUnseen", { channel });
}

/**
 * Erst-Markierung für Kanäle, die noch keine Lese-Marke haben (frischer Beitritt,
 * erstes Sehen eines Kanals). Damit leuchtet nicht der gesamte Bestand auf; erst
 * was DANACH kommt, gilt als neu.
 */
export function seedChannelRead(channels: readonly { id: string; lastMessageTime?: string }[]): void {
  act("seedChannelRead", { channels });
}

/** Wie viele Kanäle eines Hauses haben Neues? (für den Punkt am Haus) */
export function countUnseenChannels(
  channels: readonly { id: string; lastMessageTime?: string }[] | undefined,
): number {
  return ask("countUnseenChannels", { channels });
}

/**
 * Vermerken, ob diesem Gerät in einem Kanal Beiträge fehlen.
 *
 * Aufgerufen wird das NUR mit einer Auskunft, die wirklich kam — wer nichts
 * gehört hat, ruft gar nicht erst (**S10**: keine Antwort ist keine Aussage).
 */
export function noteChannelGap(channelId: string, hasGap: boolean): void {
  act("noteChannelGap", { channelId, hasGap });
}

/** Weiß dieses Gerät von fehlenden Beiträgen in diesem Kanal? */
export function channelHasGap(channelId: string): boolean {
  return ask("channelHasGap", { channelId });
}

/**
 * Lese-Marken und Lücken-Merker eines gelöschten Hauses/Kanals aufräumen — in
 * EINEM Aufruf (**S12**). Called by the purge (`space-purge.ts`: house leave
 * and channel delete).
 */
export function forgetChannelRead(channelIds: readonly string[]): void {
  act("forgetChannelRead", { channelIds });
}
