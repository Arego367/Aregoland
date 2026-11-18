/**
 * Suche über alle Menschen-Daten — Personen, Gruppen, Räume, Nachrichten, Anrufe (Aufgabe 1021s).
 *
 * 4458d: the search runs in the core (card 4, part `search`,
 * `core/src/cards/people/search.rs`, start module): names, the chat and house
 * messages, the call log, the proven person fold, the block list and the
 * order. This file hands in what other cards and the platform know: the
 * entries the list shows, the proven index's inputs, which chats and calls
 * belong to a hidden identity (card 2), the call log as `calls.ts` validates
 * it, and each call's date and time as the list prints them.
 */

import { formatClock, formatDate } from "@/app/lib/clock-format";
import type { MenschenEntry } from "@/app/lib/menschen";
import { loadPersistedChats } from "@/app/lib/chats";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { loadCallLog, type CallLogEntry } from "@/app/lib/calls";
import { foldWire, gatherPersonInputs } from "@/app/lib/person-identity";
import { peopleAsk } from "@/app/lib/core/people-core";

export interface MessageHit {
  /** ID des Eintrags zu dem die Nachricht gehört (Person/Gruppe/Raum). */
  entryId: string;
  /** Anzeigename des Chats/Raums für den Treffer. */
  chatName: string;
  /** Avatar-URL (falls vorhanden) für den Treffer. */
  chatAvatar: string;
  /** Bei Räumen: zugehörige Channel-ID (für Navigation). */
  channelId?: string;
  /** Direkt-Chat: zugehöriger roomId für deepLink. */
  roomId?: string;
  /** Gefundene Nachricht. */
  messageId: string;
  /** Voller Text der Nachricht. */
  text: string;
  /** Sender (für Direktchats: 'me' | 'them'; für Räume: Autor-Name). */
  sender: string;
  /** Zeitstempel als Date.now()-Millis. */
  timestamp: number;
  /** Nachrichtentyp. */
  kind: "direct" | "group" | "room";
}

export interface CallHit {
  call: CallLogEntry;
}

export interface SearchResults {
  people: MenschenEntry[];
  rooms: MenschenEntry[];
  messages: MessageHit[];
  calls: CallHit[];
}

/**
 * Suche über die übergebenen Menschen-Einträge sowie alle persistierten
 * Nachrichten und Anrufe. Die Einträge werden vom Aufrufer bestimmt — so
 * respektiert die Suche automatisch jeden vorgelagerten Filter (z.B. Reiter).
 */
export function searchMenschen(query: string, visibleEntries: MenschenEntry[]): SearchResults {
  const chats = loadPersistedChats();
  const hiddenChats: number[] = [];
  const throwChats: number[] = [];
  if (Array.isArray(chats)) {
    chats.forEach((c, i) => {
      // 3301 (H5b): a hidden identity's conversation is not searched either.
      try { if (isHiddenConversation(c)) hiddenChats.push(i); } catch { throwChats.push(i); }
    });
  }
  const calls = loadCallLog();
  const r = peopleAsk<{ people: number[]; rooms: number[]; messages: string; calls: number[] }>("search", {
    q: "run",
    query: JSON.stringify(query),
    entries: JSON.stringify(visibleEntries.map((e) => ({ id: e.id, kind: e.kind, name: e.name }))),
    ...foldWire(gatherPersonInputs()),
    hiddenChats,
    throwChats,
    calls: JSON.stringify(calls),
    hiddenCalls: calls.map((c) => isHiddenConversation({ id: c.contactId })),
    when: calls.map((c) => callWhen(c)),
  });
  return {
    people: r.people.map((i) => visibleEntries[i]),
    rooms: r.rooms.map((i) => visibleEntries[i]),
    messages: JSON.parse(r.messages) as MessageHit[],
    calls: r.calls.map((i) => ({ call: calls[i] })),
  };
}

/** Datum und Uhrzeit eines Anrufs, formatiert wie in der Liste. */
function callWhen(c: CallLogEntry): string {
  const d = new Date(c.timestamp);
  return `${formatDate(d, { day: "2-digit", month: "2-digit", year: "numeric" })} ${formatClock(d)}`;
}

export function totalHits(r: SearchResults): number {
  return r.people.length + r.rooms.length + r.messages.length + r.calls.length;
}
