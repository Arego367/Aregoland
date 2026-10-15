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
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { LocalSignalBundle } from "@/app/lib/signal/key-manager";
import { writeLocal, localKey } from "@/app/lib/local-store";

const KEY = localKey("aregoland_contact_requests", {
  travels: "sender",
  how: "Der Server stellt die Anfrage als Inbox-Umschlag jedem meiner Geräte zu.",
});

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

/**
 * 3301 (H4d): the id a request stands under in the one list — the peer for the
 * page, `<peer>@<identityId>` for a profile (the same id as that profile's
 * conversation, `chats.ts` `identityChatId`).
 */
export function contactRequestEntryId(req: Pick<IncomingContactRequest, "deviceId" | "identityId">): string {
  return req.identityId ? `${req.deviceId}@${req.identityId}` : req.deviceId;
}

function sameRequest(r: IncomingContactRequest, deviceId: string, identityId?: string): boolean {
  return r.deviceId === deviceId && (r.identityId ?? "") === (identityId ?? "");
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent("aregoland-contact-requests-changed"));
}

export function loadContactRequests(): IncomingContactRequest[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** By the peer (the page's request) or by its entry id (`<peer>@<identityId>`, a profile's). */
export function getContactRequest(deviceIdOrEntryId: string): IncomingContactRequest | undefined {
  const at = deviceIdOrEntryId.indexOf("@");
  const deviceId = at < 0 ? deviceIdOrEntryId : deviceIdOrEntryId.slice(0, at);
  const identityId = at < 0 ? undefined : deviceIdOrEntryId.slice(at + 1);
  return loadContactRequests().find((r) => sameRequest(r, deviceId, identityId));
}

/**
 * Speichert eine eingehende Anfrage. Mehrfach-Anfragen vom selben Absender
 * werden zusammengefasst (jüngste gewinnt) — kein Duplikat in der Liste.
 */
export function addContactRequest(req: IncomingContactRequest): void {
  const filtered = loadContactRequests().filter((r) => !sameRequest(r, req.deviceId, req.identityId));
  filtered.push(req);
  writeLocal(KEY, JSON.stringify(filtered));
  emitChanged();
}

export function removeContactRequest(deviceId: string, identityId?: string): void {
  const before = loadContactRequests();
  const after = before.filter((r) => !sameRequest(r, deviceId, identityId));
  if (after.length === before.length) return;
  writeLocal(KEY, JSON.stringify(after));
  emitChanged();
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

const DECLINED_KEY = localKey("aregoland_contact_requests_declined", {
  stays: "unserved",
  why: "Die Ablehnung einer Anfrage merkt sich nur dieses Gerät; auf den anderen schlägt sie wieder auf.",
});
/** So lange, wie der Absender eine unbeantwortete Anfrage höchstens hält. */
export const CONTACT_REQUEST_DECLINED_MS = 30 * 24 * 60 * 60 * 1000;

function loadDeclined(): Record<string, number> {
  try {
    const raw = localStorage.getItem(DECLINED_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Die Ablehnung einer Anfrage von `deviceId` merken. */
export function markContactRequestDeclined(deviceId: string, now = Date.now()): void {
  if (!deviceId) return;
  const map = loadDeclined();
  for (const [id, t] of Object.entries(map)) if (now - t > CONTACT_REQUEST_DECLINED_MS) delete map[id];
  map[deviceId] = now;
  writeLocal(DECLINED_KEY, JSON.stringify(map));
}

/** Wurde eine Anfrage von `deviceId` hier in den letzten 30 Tagen abgelehnt? */
export function isContactRequestDeclined(deviceId: string, now = Date.now()): boolean {
  const t = loadDeclined()[deviceId];
  return typeof t === "number" && now - t <= CONTACT_REQUEST_DECLINED_MS;
}
