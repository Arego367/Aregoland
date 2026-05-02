/**
 * Verwalter-Inbox für fremde Anfragen an FSK 6/12 Kinder-Konten (Aufgabe 1021k).
 *
 * Storage-Modell:
 * - Auf dem Verwalter-Gerät: localStorage `aregoland_parent_inbox` enthält offene
 *   Anfragen für alle vom Verwalter betreuten Kinder.
 * - Auf dem Kind-Gerät: keine Inbox — fremde Anfragen werden nicht angezeigt,
 *   sondern beim WS-Eintreffen direkt an den Verwalter weitergeleitet.
 *
 * Workflow:
 * 1. Fremde Anfrage trifft am Kind-Gerät ein → wird via WS an Verwalter weitergereicht
 *    UND lokal verworfen (siehe Sub 1021m für die Plumb-Logik).
 * 2. Verwalter-Inbox zeigt Anfrage in FamilyTab → Verwalter wählt Annehmen/Ablehnen.
 * 3. Annehmen: Kontakt landet als vom Verwalter genehmigt am Kind (markVerwalterApproved
 *    + Push via /child-settings/approve-contact in Sub 1021m).
 * 4. Ablehnen: Anfrage wird verworfen, Absender erfährt nichts.
 */

import { markVerwalterApproved } from "@/app/lib/child-lock";

const INBOX_KEY = "aregoland_parent_inbox";

export interface PendingChildRequest {
  /** Eindeutige ID der Anfrage (Server-generiert oder lokal Random). */
  id: string;
  /** Aregoland-ID des Kindes für das die Anfrage gilt. */
  childId: string;
  /** Aregoland-ID des Anfragenden. */
  fromAregolandId: string;
  /** Anzeigename des Anfragenden (kann unverifiziert sein). */
  fromDisplayName: string;
  /** Public-Key des Anfragenden — wird beim Annehmen als Kontakt am Kind gespeichert. */
  fromPublicKeyJwk?: JsonWebKey;
  /** Art der Anfrage: Nachricht oder Anruf. */
  kind: "message" | "call";
  /** Bei kind="message": kurzer Vorschau-Text (optional). */
  preview?: string;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  receivedAt: number;
}

export function loadPendingChildRequests(): PendingChildRequest[] {
  try {
    const raw = localStorage.getItem(INBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadPendingChildRequestsForChild(childId: string): PendingChildRequest[] {
  return loadPendingChildRequests().filter((r) => r.childId === childId);
}

function saveInbox(list: PendingChildRequest[]): void {
  localStorage.setItem(INBOX_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-parent-inbox-updated"));
}

/** Fügt eine neue Anfrage zur Inbox hinzu. Doppel-Anfragen vom selben Sender für dasselbe Kind werden zusammengefasst (jüngste gewinnt). */
export function addPendingChildRequest(
  req: Omit<PendingChildRequest, "id" | "receivedAt"> & { id?: string; receivedAt?: number },
): PendingChildRequest {
  const list = loadPendingChildRequests();
  const id = req.id ?? `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const receivedAt = req.receivedAt ?? Date.now();
  const filtered = list.filter(
    (r) => !(r.childId === req.childId && r.fromAregolandId === req.fromAregolandId),
  );
  const entry: PendingChildRequest = {
    id,
    receivedAt,
    childId: req.childId,
    fromAregolandId: req.fromAregolandId,
    fromDisplayName: req.fromDisplayName,
    fromPublicKeyJwk: req.fromPublicKeyJwk,
    kind: req.kind,
    preview: req.preview,
  };
  filtered.push(entry);
  saveInbox(filtered);
  return entry;
}

export function removePendingChildRequest(id: string): void {
  const list = loadPendingChildRequests().filter((r) => r.id !== id);
  saveInbox(list);
}

/**
 * Verwalter nimmt die Anfrage an: Kontakt wird als verwalter-genehmigt markiert und
 * Anfrage aus Inbox entfernt. Server-Push an das Kind-Gerät übernimmt Sub 1021m
 * (hier nur lokale Buchhaltung).
 */
export function acceptPendingChildRequest(id: string): PendingChildRequest | null {
  const list = loadPendingChildRequests();
  const entry = list.find((r) => r.id === id);
  if (!entry) return null;
  markVerwalterApproved(entry.fromAregolandId);
  removePendingChildRequest(id);
  return entry;
}

/** Verwalter lehnt die Anfrage ab: Anfrage verworfen, sonst keine Aktion. */
export function rejectPendingChildRequest(id: string): PendingChildRequest | null {
  const list = loadPendingChildRequests();
  const entry = list.find((r) => r.id === id);
  if (!entry) return null;
  removePendingChildRequest(id);
  return entry;
}
