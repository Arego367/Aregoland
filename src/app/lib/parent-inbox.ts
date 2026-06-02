/**
 * Verwalter-Inbox für fremde Anfragen an FSK 6/12 Kinder-Konten (Aufgabe 1021k).
 *
 * Storage-Modell:
 * - Auf dem Verwalter-Gerät: localStorage `aregoland_parent_inbox` enthält offene
 *   Anfragen für alle vom Verwalter betreuten Kinder.
 * - Auf dem Kind-Gerät: keine Inbox — fremde Anfragen werden nicht angezeigt,
 *   sondern direkt an die Verwalter-Geräte weitergeleitet (Bridge, 302).
 *
 * Workflow (302):
 * 1. Fremde Anfrage trifft am Kind-Gerät ein → `forwardStrangerRequestToGuardians`
 *    schickt sie über die bereits authentifizierte Inbox-WebSocket zum Server;
 *    lokal wird nichts gepuffert.
 * 2. Server (`stranger_request`-Handler) fächert sie via `pushToGuardianDevices`
 *    an ALLE Verwalter-Geräte auf (online WS + 24-h-Offline-Inbox).
 * 3. Verwalter-Gerät empfängt `child_stranger_request`, prüft `isMyChild` und legt
 *    den Eintrag via `addPendingChildRequest` in die lokale Inbox.
 * 4. Verwalter-Inbox zeigt Anfrage in FamilyTab → Verwalter wählt Annehmen/Ablehnen.
 * 5. Annehmen: Kontakt landet als vom Verwalter genehmigt am Kind (markVerwalterApproved
 *    + signierter Push via /child-settings/approve-contact, 4.9/297).
 * 6. Ablehnen: Anfrage wird rein lokal verworfen, Absender erfährt nichts.
 *
 * Fail-closed: ohne den signierten Verwalter-Freigabe-Pfad kommt nie ein Kontakt
 * beim Kind durch — der Bridge-Weg stellt nur die Sichtbarkeit beim Verwalter her.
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
 * Verwalter nimmt die Anfrage an: Kontakt wird als guardian-genehmigt markiert und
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

/**
 * 302 — Bridge (Kind-Seite): leitet eine fremde Kontaktanfrage an ein gelocktes
 * Kind über die bestehende, bereits authentifizierte Inbox-WebSocket an den
 * Server weiter, der sie an alle Verwalter-Geräte auffächert. Das Kind-Gerät
 * führt bewusst keine eigene Inbox — die Anfrage wird nach dem Weiterreichen
 * lokal verworfen (kein Sammeln von Fremd-Klartext im Kind-localStorage).
 *
 * Touch-frei: Die WS-Sitzung ist beim auth-Handshake bereits als Eigentümer
 * ausgewiesen, der Server liest `child_id` aus der Sitzung — keine zusätzliche
 * ECDSA-Signatur (und damit kein Passkey-Touch) pro Fremd-Anfrage nötig.
 *
 * Best-effort: Ist die WS gerade nicht offen, verfällt die Anfrage — fail-closed
 * bleibt gewahrt (der Fremde erreicht das Kind ohnehin nicht), und ein
 * hartnäckiger Absender löst die Weiterleitung beim nächsten Versuch erneut aus.
 */
export function forwardStrangerRequestToGuardians(req: {
  fromAregolandId: string;
  fromDisplayName: string;
  fromPublicKeyJwk?: JsonWebKey;
  kind: "message" | "call";
  preview?: string;
}): void {
  try {
    const ws: WebSocket | null = (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({
      type: "stranger_request",
      from_aregoland_id: req.fromAregolandId,
      from_display_name: req.fromDisplayName,
      from_public_key_jwk: req.fromPublicKeyJwk ?? null,
      kind: req.kind,
      preview: req.kind === "message" ? (req.preview ?? "") : undefined,
    }));
  } catch {
    /* WS-Versand fehlgeschlagen — Anfrage verfällt; fail-closed bleibt gewahrt */
  }
}

/** Entscheidung eines FSK-12-Kindes über eine eingehende Kontakt-Anfrage. */
export type ChildRequestDecision = "accepted" | "rejected" | "blocked";

/**
 * 343d — FSK-Treppe (FSK 12): Ein Kind ab FSK 12 entscheidet eine eingehende
 * Kontakt-Anfrage selbst (Ja/Nein/Blockieren). Damit der Verwalter trotzdem sieht,
 * was sein Kind entschieden hat, meldet das Kind-Gerät die Entscheidung über die
 * bereits authentifizierte Inbox-WebSocket an den Server. Der Server fächert sie via
 * pushToGuardianDevices an alle Verwalter-Geräte (online WS + Offline-Inbox) auf, wo
 * sie als reiner Hinweis (ohne Aktion) landet und eine Push-Benachrichtigung auslöst.
 *
 * Touch-frei wie die Stranger-Bridge: child_id liest der Server aus der Sitzung,
 * keine ECDSA-Signatur pro Entscheidung nötig. Best-effort — ist die WS gerade zu,
 * verfällt der Hinweis (die Entscheidung selbst steht lokal beim Kind bereits).
 */
export function notifyGuardiansOfChildDecision(d: {
  decision: ChildRequestDecision;
  fromAregolandId: string;
  fromDisplayName: string;
}): void {
  try {
    const ws: WebSocket | null = (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({
      type: "child_request_decision",
      decision: d.decision,
      from_aregoland_id: d.fromAregolandId,
      from_display_name: d.fromDisplayName,
    }));
  } catch {
    /* WS-Versand fehlgeschlagen — Hinweis verfällt; die Entscheidung steht lokal bereits */
  }
}

/** Ein Kind hat einen Raum-Kalender abonniert oder das Abo beendet. */
export type ChildCalendarSubscriptionAction = "subscribed" | "unsubscribed";

/**
 * 154l — FSK-Treppe (FSK 12): Ein Kind ab FSK 12 darf Raum-Kalender selbst
 * abonnieren; der Verwalter greift nicht ein, SIEHT es aber. Wie bei
 * notifyGuardiansOfChildDecision (343d) meldet das Kind-Gerät jedes
 * Abonnieren/Beenden über die bereits authentifizierte Inbox-WebSocket an den
 * Server. Der Server fächert den reinen Hinweis via pushToGuardianDevices an
 * alle Verwalter-Geräte (online WS + Offline-Inbox) auf, wo er als Log-Eintrag
 * (ohne Aktion) landet. Bei FSK 16+ wird diese Funktion bewusst NICHT gerufen —
 * der Verwalter merkt dann nichts (Aras-Regel aus 154k).
 *
 * Touch-frei: child_id liest der Server aus der Sitzung, keine ECDSA-Signatur
 * (kein Passkey-Touch) pro Hinweis. Best-effort — ist die WS gerade zu, verfällt
 * der Hinweis (das Abo selbst steht lokal beim Kind bereits).
 */
export function notifyGuardiansOfChildCalendarSubscription(d: {
  action: ChildCalendarSubscriptionAction;
  spaceId: string;
  spaceName: string;
}): void {
  try {
    const ws: WebSocket | null = (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({
      type: "child_calendar_subscription",
      action: d.action,
      space_id: d.spaceId,
      space_name: d.spaceName,
    }));
  } catch {
    /* WS-Versand fehlgeschlagen — Hinweis verfällt; das Abo steht lokal bereits */
  }
}
