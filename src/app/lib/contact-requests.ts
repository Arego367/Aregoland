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

const KEY = "aregoland_contact_requests";

export interface IncomingContactRequest {
  /** Aregoland-ID des Anfragenden. */
  aregolandId: string;
  /** Anzeigename des Anfragenden (aus dem Share-Payload). */
  displayName: string;
  /** Public-Key des Anfragenden — beim Annehmen als Kontakt gespeichert. */
  publicKeyJwk: JsonWebKey;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  receivedAt: number;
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

export function getContactRequest(aregolandId: string): IncomingContactRequest | undefined {
  return loadContactRequests().find((r) => r.aregolandId === aregolandId);
}

export function hasContactRequest(aregolandId: string): boolean {
  return loadContactRequests().some((r) => r.aregolandId === aregolandId);
}

/**
 * Speichert eine eingehende Anfrage. Mehrfach-Anfragen vom selben Absender
 * werden zusammengefasst (jüngste gewinnt) — kein Duplikat in der Liste.
 */
export function addContactRequest(req: IncomingContactRequest): void {
  const filtered = loadContactRequests().filter((r) => r.aregolandId !== req.aregolandId);
  filtered.push(req);
  localStorage.setItem(KEY, JSON.stringify(filtered));
  emitChanged();
}

export function removeContactRequest(aregolandId: string): void {
  const before = loadContactRequests();
  const after = before.filter((r) => r.aregolandId !== aregolandId);
  if (after.length === before.length) return;
  localStorage.setItem(KEY, JSON.stringify(after));
  emitChanged();
}

export function clearAllContactRequests(): void {
  localStorage.removeItem(KEY);
  emitChanged();
}
