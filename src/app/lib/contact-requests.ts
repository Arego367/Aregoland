/**
 * Eingehende Kontakt-Anfragen (Aufgabe 343a).
 *
 * Lebenszyklus: Ein anderer Nutzer löst eine Kontakt-Anfrage gegenüber dem
 * eigenen Konto aus (Einstiegspunkte „Einfügen"/„Teilen" → 343b). Der Server
 * liefert sie als Inbox-Envelope `{ type: 'contact_request', payload }` aus;
 * der Empfänger speichert sie hier lokal und zeigt sie in der Menschen-Liste
 * als chat-artigen Eintrag „Kontakt-Anfrage". Beim Antippen entscheidet der
 * Empfänger Ja / Nein / Blockieren:
 *  - Ja        → beidseitige Verbindung wie nach einem QR-Scan (Sym-Pairing
 *                zurück an den Absender, 4.17), Anfrage wird entfernt.
 *  - Nein      → Anfrage rein lokal verworfen.
 *  - Blockieren → Absender in die Blocklist (4.12), Anfrage verworfen.
 *
 * Bewusst getrennt von der Verwalter-Inbox (`parent-inbox.ts`): die hier
 * gespeicherten Anfragen sind die EIGENEN eingehenden Anfragen eines (nicht
 * gelockten) Kontos. Anfragen an gelockte Kind-Konten laufen weiterhin über die
 * Verwalter-Bridge (302) bzw. die FSK-Treppe (343d), nicht über diesen Speicher.
 *
 * Rein lokal, pro Gerät — kein device-sync, kein P2P. Storage-Key überlebt
 * Reload; `localStorage.clear()` beim Konto-Zurücksetzen räumt ihn mit.
 *
 * 3882b: the store, the declined marks and their rules run in the core (card
 * 4, `core/src/cards/people/requests.rs`); this file is the adapter. The
 * change event stays here.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { LocalSignalBundle } from "@/app/lib/signal/key-manager";
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

const KEY = localKey("aregoland_contact_requests", {
  travels: "sender",
  how: "Der Server stellt die Anfrage als Inbox-Umschlag jedem meiner Geräte zu.",
});
export { KEY as CONTACT_REQUESTS_KEY };

export interface IncomingContactRequest {
  /** Geräte-ID des Anfragenden (intern, Routing/Krypto). */
  deviceId: string;
  /**
   * Öffentliche AL-ID des Anfragenden (Format „AL-…"), falls im Pairing-Payload
   * enthalten. Anzeige-Kennung — wird im Anfrage-Dialog statt der Geräte-ID gezeigt.
   */
  alId?: string;
  /** Anzeigename des Anfragenden (aus dem Share-Payload). */
  displayName: ShareableName;
  /** Public-Key des Anfragenden — beim Annehmen als Kontakt gespeichert. */
  publicKeyJwk: JsonWebKey;
  /**
   * 454k: das signierte Signal-Bundle des Anfragenden (aus dem Anfrage-Payload),
   * falls mitgereist. Beim ANNEHMEN wird es gegen die Arego-ID geprüft und im
   * peer-bundle-store abgelegt (`learnPairedSignalBundle`), sodass die geprüfte
   * Signal-Linie steht, sobald der Kontakt gegenseitig ist. Rein lokal gehalten
   * (kein device-sync), wie der Rest der Anfrage.
   */
  signalBundle?: LocalSignalBundle;
  /**
   * 635 (Schicht 2): öffentlicher Konto-Schlüssel des Anfragenden (aus dem
   * Anfrage-Payload). Beim ANNEHMEN wird der Kontakt per Trust-on-first-use daran
   * gebunden (stabiler Identitäts-Anker). Optional.
   */
  accountKeyJwk?: JsonWebKey;
  /**
   * 1559: die Beglaubigung zu {@link accountKeyJwk} aus dem Anfrage-Payload.
   * Sie muss mit aufgehoben werden, weil erst das ANNEHMEN bindet — geprüft wird
   * dort (`provenAccountAnchor`), und ohne Beleg gäbe es dann nichts mehr zu
   * prüfen. Hier liegt sie nur, ungeprüft wie der Rest der Anfrage.
   */
  accountKeyCert?: string;
  /**
   * 1559: die zweite Hälfte des Nachweises (Konto-Schlüssel über die Kennung).
   * Ohne sie geht die Kette beim Annehmen nicht auf — beide Felder müssen
   * mitreisen, sonst verliert ausgerechnet der EHRLICHE Anfrage-Weg seinen
   * Anker, und zwar still.
   */
  accountKeySignature?: string;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  receivedAt: number;
  /**
   * 3301 (H4d): the request asks a FURTHER own identity (a profile in a Haus),
   * not the page. Accepting answers as that identity and files the contact
   * under it. Absent = the page.
   */
  identityId?: string;
}

// Declared here for the door list (card 0.78); the core names the key itself.
void KEY;

/**
 * 3301 (H4d): the id a request stands under in the one list — the peer for the
 * page, `<peer>@<identityId>` for a profile (the same id as that profile's
 * conversation, `chats.ts` `identityChatId`).
 */
export function contactRequestEntryId(req: Pick<IncomingContactRequest, "deviceId" | "identityId">): string {
  const t = peopleAsk<string | null>("requests", { q: "entryId", req: JSON.stringify(req) });
  return (t === null ? undefined : JSON.parse(t)) as string;
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent("aregoland-contact-requests-changed"));
}

export function loadContactRequests(): IncomingContactRequest[] {
  return JSON.parse(peopleAsk<string>("requests", { q: "list" })) as IncomingContactRequest[];
}

/** By the peer (the page's request) or by its entry id (`<peer>@<identityId>`, a profile's). */
export function getContactRequest(deviceIdOrEntryId: string): IncomingContactRequest | undefined {
  const t = peopleAsk<string | null>("requests", { q: "get", id: deviceIdOrEntryId });
  return t === null ? undefined : (JSON.parse(t) as IncomingContactRequest);
}

/**
 * Speichert eine eingehende Anfrage. Mehrfach-Anfragen vom selben Absender
 * werden zusammengefasst (jüngste gewinnt) — kein Duplikat in der Liste.
 */
export function addContactRequest(req: IncomingContactRequest): void {
  peopleAct("requests", { op: "add", req: JSON.stringify(req) });
  emitChanged();
}

export function removeContactRequest(deviceId: string, identityId?: string): void {
  if (peopleAct<boolean>("requests", { op: "remove", id: deviceId, identityId })) emitChanged();
}

/** 7091: the core's `settle` — requests of a person already held, and a second one of the same person, go (`contact-request-person.ts`). */
export function settleContactRequests(kin: Record<string, unknown>): string[] {
  const gone = peopleAct<string[]>("requests", { op: "settle", ...kin });
  if (gone.length) emitChanged();
  return gone;
}

// ── 1377f: abgelehnte Anfragen merken ──────────────────────────────────────
//
// Ohne Grund für das Paar sagt der Server einem Absender nicht, ob seine
// Anfrage ankam; die App des Absenders hält sie darum bis zu 30 Tage und
// schickt sie einmal am Tag wieder. Abgelehnt wird rein lokal — der Absender
// erfährt davon nichts, und das soll so bleiben (P9). Damit eine abgelehnte
// Anfrage nicht jeden Tag neu aufschlägt, merkt sich DIESES Gerät die
// Ablehnung und übergeht dieselbe Anfrage still, solange der Absender sie
// noch schicken kann. Rein lokal, nichts geht hinaus (S2).

export const DECLINED_KEY = localKey("aregoland_contact_requests_declined", {
  stays: "unserved",
  why: "Die Ablehnung einer Anfrage merkt sich nur dieses Gerät; auf den anderen schlägt sie wieder auf.",
});
/** So lange, wie der Absender eine unbeantwortete Anfrage höchstens hält — 4458af: the core's figure (`requests.rs`), never a copy here. */
export function contactRequestsTables(): { declinedMs: number } {
  return { declinedMs: peopleAsk<{ declinedMs: number }>("small", { q: "tables" }).declinedMs };
}

// Declared here for the door list (card 0.78); the core names the key itself.
void DECLINED_KEY;

/** Die Ablehnung einer Anfrage von `deviceId` merken. 7091: `accountKey` — the
 *  sender's proven account key; then the same request from the person's other device stays away too. */
export function markContactRequestDeclined(deviceId: string, now = Date.now(), accountKey: JsonWebKey | null = null): void {
  peopleAct("requests", { op: "decline", id: deviceId, now, ...(accountKey ? { key: JSON.stringify(accountKey) } : {}) });
}

/** Wurde eine Anfrage von `deviceId` hier in den letzten 30 Tagen abgelehnt? */
export function isContactRequestDeclined(deviceId: string, now = Date.now(), accountKey: JsonWebKey | null = null): boolean {
  return peopleAsk<boolean>("requests", { q: "declined", id: deviceId, now, ...(accountKey ? { key: JSON.stringify(accountKey) } : {}) });
}
