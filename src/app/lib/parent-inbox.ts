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
 *    verschließt sie für jedes bekannte Verwalter-Gerät und schickt den Umschlag
 *    über die bereits authentifizierte Inbox-WebSocket zum Server; lokal wird
 *    nichts gepuffert.
 * 2. Server (`guardian_relay`-Handler) fächert den Umschlag via
 *    `pushToGuardianDevicesLive` an ALLE Verwalter-Geräte auf (372: reine
 *    Live-Zustellung + Weck-Ruf an offline Geräte, KEIN 24-h-Puffer — das
 *    Kind-Gerät wiederholt beim nächsten Versuch). Er kann ihn nicht öffnen.
 * 3. Verwalter-Gerät empfängt `child_guardian_relay`, öffnet den Umschlag
 *    (`openGuardianRelay`), prüft `isMyChild` und legt den Eintrag via
 *    `addPendingChildRequest` in die lokale Inbox.
 * 4. Verwalter-Inbox zeigt Anfrage in FamilyTab → Verwalter wählt Annehmen/Ablehnen.
 * 5. Annehmen: Kontakt landet als vom Verwalter genehmigt am Kind (markVerwalterApproved
 *    + signierter Push via /child-settings/approve-contact, 4.9/297).
 * 6. Ablehnen: Anfrage wird rein lokal verworfen, Absender erfährt nichts.
 *
 * 812: ALLE Kind→Verwalter-Meldungen dieser Datei laufen über denselben
 * verschlossenen Umschlag (`sendGuardianRelay`) — der Server sieht weder ihren
 * Inhalt noch, um welche der Meldungen es sich handelt.
 *
 * Fail-closed: ohne den signierten Verwalter-Freigabe-Pfad kommt nie ein Kontakt
 * beim Kind durch — der Bridge-Weg stellt nur die Sichtbarkeit beim Verwalter her.
 */

import { markVerwalterApproved, isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import { loadIdentity } from "@/app/auth/identity";
import { sealForGuardians } from "@/app/lib/guardian-relay-crypto";
import { enqueueGuardianRelay, flushGuardianRelayOutbox } from "@/app/lib/guardian-relay-outbox";
import { guardianNotifyTier } from "@/app/lib/guardian-notify-tier";

const INBOX_KEY = "aregoland_parent_inbox";

/** Längen-Grenzen der Bridge-Felder. Bis 812 kürzte der Server sie — er sieht sie jetzt nicht mehr. */
const MAX_ID_LEN = 64;
const MAX_NAME_LEN = 80;
const MAX_PROVIDER_LEN = 32;

function cap(value: unknown, max: number): string {
  return String(value ?? "").slice(0, max);
}

/**
 * 812 — Der gemeinsame Weg jeder Kind→Verwalter-Bridge. Die Nutzdaten werden für
 * jedes bekannte Verwalter-Gerät verschlossen und als EIN Wire-Typ
 * (`guardian_relay`) durch den Server gereicht: Er sieht nur gleich große,
 * verschlossene Umschläge — nicht mehr, WAS für eine Meldung es ist (Fremd-Anfrage,
 * Entscheidung, Kalender-Abo, Cloud-Dienst), und nichts von ihrem Inhalt. Die
 * Fall-Unterscheidung (`t`) liegt IM Umschlag.
 *
 * `child_id` steckt mit im Umschlag: Der Server setzt es außen aus der
 * authentifizierten Sitzung; der Verwalter vergleicht beide und verwirft bei
 * Abweichung. Das hält ein Geschwister-Kind ab, sich für ein anderes Kind
 * auszugeben — gegen den Server trägt es nicht (Begründung bei
 * `handleGuardianRelay` in `use-child-actions.ts`).
 *
 * Fail-closed: Es geht NIE Klartext raus. Zwei Zustell-Arten (Weg B, 812h):
 *
 *  - **Eigene Meldungen des Kindes** (Entscheidung, Kalender-Abo/-Wunsch,
 *    Cloud-Dienst) verfallen nicht, wenn sie gerade nicht raus können — sie WARTEN
 *    lokal in `guardian-relay-outbox.ts` und gehen raus, sobald Schlüssel und
 *    Verbindung da sind (eiserne Regel wörtlich: lokal halten, bei Gelegenheit
 *    senden, dann löschen). Diese Ereignisse passieren genau einmal; ginge die
 *    Meldung verloren, erführe der Verwalter es nie.
 *
 *  - **Die Fremd-Anfrage** (`stranger_request`) wartet bewusst NICHT lokal. 302:
 *    Der Fremde soll das gelockte Kind gerade nicht erreichen — dann darf sein Name
 *    und Text auch nicht auf dem Kind-Gerät liegen und auf Zustellung warten. Sie
 *    geht direkt, wenn möglich; sonst verfällt sie. Kein Verlust: ein hartnäckiger
 *    Fremder löst sie beim nächsten Versuch neu aus (natürlicher Wiederversuch, den
 *    die eigenen Meldungen nicht haben).
 */
function sendGuardianRelay(payload: Record<string, unknown>): void {
  // 873s (FSK-Treppe): Ab FSK 16 geht an die Verwalter GAR NICHTS mehr raus — es
  // entsteht dann auch kein Signal. Die einzelnen Auslöse-Stellen prüfen die Stufe
  // schon (154k/590a); dies ist der zentrale Rückhalt, damit eine neue Stelle die
  // Regel nicht versehentlich umgeht. Die Fremd-Anfrage ist ausgenommen: sie
  // entsteht nur für Kinder unter FSK 12 (dort entscheidet der Verwalter) und ist
  // eine Freigabe-Anfrage, keine Info-Meldung.
  if (payload.t !== "stranger_request" && guardianNotifyTier() === "none") return;
  if (payload.t === "stranger_request") {
    sendGuardianRelayImmediate(payload);
    return;
  }
  enqueueGuardianRelay(payload);
  void flushGuardianRelayOutbox();
}

/**
 * Direkt-Zustellung ohne lokales Warten (Weg B, 812h): für jedes bekannte
 * Verwalter-Gerät verschließen und einmal senden. Klappt es nicht (kein Schlüssel,
 * WS zu), verfällt die Meldung — kein Nachreichen, kein Fremd-Klartext, der lokal
 * wartet. Fällt-und-vergisst: das Verschließen ist asynchron, die Auslöse-Stelle
 * wartet bewusst nicht darauf.
 */
function sendGuardianRelayImmediate(payload: Record<string, unknown>): void {
  void (async () => {
    try {
      const identity = loadIdentity();
      if (!identity?.deviceId) return;
      const sealed = await sealForGuardians({ ...payload, child_id: identity.deviceId });
      if (!sealed.length) return;
      // WS erst NACH dem Verschließen holen — der Krypto-Schritt ist asynchron.
      const ws: WebSocket | null = (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: "guardian_relay", sealed }));
    } catch {
      /* Verschließen/Versand fehlgeschlagen — Meldung verfällt; fail-closed bleibt gewahrt */
    }
  })();
}

export interface PendingChildRequest {
  /** Eindeutige ID der Anfrage (Server-generiert oder lokal Random). */
  id: string;
  /** Aregoland-ID des Kindes für das die Anfrage gilt. */
  childId: string;
  /** Aregoland-ID des Anfragenden. */
  fromDeviceId: string;
  /** Anzeigename des Anfragenden (kann unverifiziert sein). */
  fromDisplayName: string;
  /** Public-Key des Anfragenden — wird beim Annehmen als Kontakt am Kind gespeichert. */
  fromPublicKeyJwk?: JsonWebKey;
  /** Art der Anfrage: Nachricht, Anruf oder Kontakt-Verbindung (437). */
  kind: "message" | "call" | "connect";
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
    (r) => !(r.childId === req.childId && r.fromDeviceId === req.fromDeviceId),
  );
  const entry: PendingChildRequest = {
    id,
    receivedAt,
    childId: req.childId,
    fromDeviceId: req.fromDeviceId,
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
  markVerwalterApproved(entry.fromDeviceId);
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
 * Server weiter, der sie an alle Verwalter-Geräte auffächert. Das Kind-Gerät zeigt
 * die Anfrage nicht an (keine sichtbare Inbox beim Kind).
 *
 * Touch-frei: Die WS-Sitzung ist beim auth-Handshake bereits als Eigentümer
 * ausgewiesen, der Server liest `child_id` aus der Sitzung — keine zusätzliche
 * ECDSA-Signatur (und damit kein Passkey-Touch) pro Fremd-Anfrage nötig.
 *
 * 812: Name des Fremden und Nachrichten-Vorschau sind für die Verwalter-Geräte
 * verschlossen (siehe {@link sendGuardianRelay}) — der Server reicht nur einen
 * Umschlag durch.
 *
 * 812h (Weg B): Die Fremd-Anfrage wartet bewusst NICHT lokal, wenn sie gerade nicht
 * raus kann — sie verfällt (`sendGuardianRelayImmediate`). 302 gilt damit
 * unverändert weiter: das Kind-Gerät sammelt keinen Fremd-Klartext, der auf
 * Zustellung wartet. Kein Verlust — ein hartnäckiger Fremder löst die Weiterleitung
 * beim nächsten Versuch neu aus. (Nur die EIGENEN Meldungen des Kindes warten lokal,
 * siehe `guardian-relay-outbox.ts`.)
 */
export function forwardStrangerRequestToGuardians(req: {
  fromDeviceId: string;
  fromDisplayName: string;
  fromPublicKeyJwk?: JsonWebKey;
  kind: "message" | "call" | "connect";
  preview?: string;
}): void {
  void sendGuardianRelay({
    t: "stranger_request",
    from_device_id: cap(req.fromDeviceId, MAX_ID_LEN),
    from_display_name: cap(req.fromDisplayName, MAX_NAME_LEN),
    from_public_key_jwk: req.fromPublicKeyJwk ?? null,
    kind: req.kind,
    preview: req.kind === "message" ? cap(req.preview, MAX_NAME_LEN) : undefined,
  });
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
 * keine ECDSA-Signatur pro Entscheidung nötig. 812: Name und Entscheidung sind für
 * die Verwalter-Geräte verschlossen. Best-effort — ist die WS gerade zu, verfällt
 * der Hinweis (die Entscheidung selbst steht lokal beim Kind bereits).
 */
export function notifyGuardiansOfChildDecision(d: {
  decision: ChildRequestDecision;
  fromDeviceId: string;
  fromDisplayName: string;
}): void {
  void sendGuardianRelay({
    t: "child_request_decision",
    decision: d.decision,
    from_device_id: cap(d.fromDeviceId, MAX_ID_LEN),
    from_display_name: cap(d.fromDisplayName, MAX_NAME_LEN),
  });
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
 * (kein Passkey-Touch) pro Hinweis. 812: Raum-ID und Raum-Name sind für die
 * Verwalter-Geräte verschlossen. Best-effort — ist die WS gerade zu, verfällt
 * der Hinweis (das Abo selbst steht lokal beim Kind bereits).
 */
export function notifyGuardiansOfChildCalendarSubscription(d: {
  action: ChildCalendarSubscriptionAction;
  spaceId: string;
  spaceName: string;
}): void {
  void sendGuardianRelay({
    t: "child_calendar_subscription",
    action: d.action,
    space_id: cap(d.spaceId, MAX_ID_LEN),
    space_name: cap(d.spaceName, MAX_NAME_LEN),
  });
}

/**
 * 590b — Ein Kind hat eine eigene externe Cloud (Google Drive, NextCloud,
 * eigenes S3/WebDAV) angebunden. Wie notifyGuardiansOfChildCalendarSubscription
 * (154l) meldet das Kind-Gerät den reinen Hinweis über die bereits
 * authentifizierte Inbox-WebSocket an den Server, der ihn via
 * pushToGuardianDevices an alle Verwalter-Geräte (online WS + Offline-Inbox)
 * auffächert, wo er als Log-Eintrag (ohne Aktion) landet.
 *
 * Gegated über notifyGuardiansIfChildCloudService — wird NUR bei FSK 0/6/12
 * gerufen, nie bei FSK 16+ (Aras-Regel aus 590a). Touch-frei: child_id liest der
 * Server aus der Sitzung, keine ECDSA-Signatur (kein Passkey-Touch) pro Hinweis.
 * 812: Anbieter und Bezeichnung sind für die Verwalter-Geräte verschlossen.
 * Best-effort — ist die WS gerade zu, verfällt der Hinweis (der Dienst steht
 * lokal beim Kind bereits).
 */
function notifyGuardiansOfChildCloudService(d: { provider: string; label: string }): void {
  void sendGuardianRelay({
    t: "child_cloud_service_added",
    provider: cap(d.provider, MAX_PROVIDER_LEN),
    label: cap(d.label, MAX_NAME_LEN),
  });
}

/**
 * 590b — Gegatete Auslöse-Stelle, von den Cloud-Anbindungs-Pfaden gerufen
 * (createWalletAccount, saveLocalPkceAccount). Meldet den Verwaltern nur dann,
 * wenn das aktuelle Konto ein Kind unter FSK 16 ist (FSK 0/6/12). Erwachsene und
 * FSK-16/18-Kinder lösen bewusst KEINEN Hinweis aus (Aras 590a). Reine
 * Sichtbarkeit, kein Gate — der Dienst wird in jedem Fall angebunden.
 */
export function notifyGuardiansIfChildCloudService(provider: string, label: string): void {
  if (isChildAccount() && loadFskLevel() < 16) {
    notifyGuardiansOfChildCloudService({ provider, label });
  }
}

// ── Kalender-Abo-Anfragen eines FSK-<12-Kindes (Aufgabe 154q) ────────────────

const CALENDAR_INBOX_KEY = "aregoland_parent_calendar_inbox";

/**
 * 154q — FSK-Treppe (FSK 0/6): Ein Kind unter FSK 12 darf einen fremden/
 * öffentlichen Raum-Kalender NICHT mehr selbst abonnieren, aber es darf den
 * Knopf drücken — daraus wird eine Anfrage an die Verwalter (Aras-Entscheidung
 * 154q, ersetzt den harten Block aus 154o). Diese Anfragen sammelt das
 * Verwalter-Gerät hier; der Verwalter genehmigt oder verwirft sie in FamilyTab.
 * Erst nach signierter Verwalter-Freigabe legt das Kind-Gerät das Abo an
 * (siehe `applyApprovedCalendarSubscription` in calendar-subscriptions.ts).
 */
export interface PendingChildCalendarRequest {
  /** Eindeutige ID der Anfrage. */
  id: string;
  /** Aregoland-ID des Kindes, das das Abo wünscht. */
  childId: string;
  /** Raum, dessen Kalender das Kind abonnieren möchte. */
  spaceId: string;
  /** Anzeigename des Raums (kann leer sein). */
  spaceName: string;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  requestedAt: number;
}

export function loadPendingChildCalendarRequests(): PendingChildCalendarRequest[] {
  try {
    const raw = localStorage.getItem(CALENDAR_INBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCalendarInbox(list: PendingChildCalendarRequest[]): void {
  localStorage.setItem(CALENDAR_INBOX_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-parent-calendar-inbox-updated"));
}

/** Fügt eine Kalender-Abo-Anfrage hinzu. Doppel-Anfragen (Kind + Raum) werden zusammengefasst. */
export function addPendingChildCalendarRequest(
  req: Omit<PendingChildCalendarRequest, "id" | "requestedAt"> & { id?: string; requestedAt?: number },
): PendingChildCalendarRequest {
  const list = loadPendingChildCalendarRequests();
  const id = req.id ?? `calreq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const requestedAt = req.requestedAt ?? Date.now();
  const filtered = list.filter(
    (r) => !(r.childId === req.childId && r.spaceId === req.spaceId),
  );
  const entry: PendingChildCalendarRequest = {
    id,
    requestedAt,
    childId: req.childId,
    spaceId: req.spaceId,
    spaceName: req.spaceName,
  };
  filtered.push(entry);
  saveCalendarInbox(filtered);
  return entry;
}

export function removePendingChildCalendarRequest(id: string): void {
  const list = loadPendingChildCalendarRequests().filter((r) => r.id !== id);
  saveCalendarInbox(list);
}

/**
 * 154q — Bridge (Kind-Seite): Ein FSK-<12-Kind möchte einen Raum-Kalender
 * abonnieren. Statt das Abo selbst anzulegen, schickt das Kind-Gerät eine
 * Anfrage über die bereits authentifizierte Inbox-WebSocket an den Server, der
 * sie via pushToGuardianDevices an alle Verwalter-Geräte auffächert. Touch-frei
 * wie die Stranger-Bridge: child_id liest der Server aus der Sitzung.
 *
 * 812: Raum-ID und Raum-Name sind für die Verwalter-Geräte verschlossen. Damit
 * greift auch die Kalender-Hälfte von 811 endlich — der Raum-Name, den der
 * Verwalter dort verschlüsselt zurückschickt, stammt aus genau dieser Anfrage;
 * bis 812 kannte der Server ihn längst aus dem Hinweg.
 *
 * Best-effort — ist die WS gerade zu, verfällt die Anfrage (kein Abo entsteht;
 * fail-closed).
 */
export function requestCalendarSubscriptionApproval(req: {
  spaceId: string;
  spaceName: string;
}): void {
  void sendGuardianRelay({
    t: "calendar_subscription_request",
    space_id: cap(req.spaceId, MAX_ID_LEN),
    space_name: cap(req.spaceName, MAX_NAME_LEN),
  });
}
