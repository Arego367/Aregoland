/**
 * Community-Kalender — getrennte, anonyme Abo-Verbindung (Aufgabe 155j, Option B)
 *
 * Privacy-Härtung (Befund 155c/f/h, Aras-Entscheidung 155i): Die
 * `cal-sub:<token>`-Räume werden NICHT mehr über die angemeldete Haupt-WebSocket
 * (`use-inbox-listener.ts`) beigetreten, sondern über DIESE getrennte, NIE
 * angemeldete Verbindung. Damit hält der Server zur Laufzeit nie Nutzer-ID UND
 * Abo-Token an derselben Verbindung in der Hand:
 *   - die angemeldete Leitung sieht nie ein Abo-Token,
 *   - diese Leitung sendet nie `auth` und betritt nie `inbox:<NutzerID>`.
 * So lässt sich serverseitig nicht mehr verknüpfen, WER welche Kalender
 * abonniert — es bleibt nur die anonyme Anzahl aktiver Tokens pro Raum.
 *
 * Verbleibender, deutlich schwächerer Rest-Vektor: beide Verbindungen kommen von
 * derselben IP, eine Korrelation über IP/Timing bleibt theoretisch möglich (gilt
 * für jede Direktverbindung ohne Mixnet). Die starke Aussage gilt jetzt auf
 * Verbindungs-Ebene: keine einzelne Verbindung trägt Identität und Abo zugleich.
 *
 * Die Verbindung ist read-only: Sie sendet ausschließlich
 * `{type:'join', roomId:'cal-sub:<token>'}` (seit 2944c #20 auch das
 * Gegenstück `leave`, wenn ein Verwalter eine Freigabe zurücknimmt) und verarbeitet eingehende
 * `calendar_subscription_update`-Pings (refetch des betroffenen Feeds).
 */
import {
  loadSubscriptions,
  fetchSubscriptionFeed,
  refreshAllSubscriptions,
  isChildCalendarSubscribeBlocked,
} from "@/app/lib/calendar-subscriptions";
import { signalingWsUrl } from "@/app/lib/server-base";

// Auto-Reconnect mit Exponential-Backoff, gleiche Staffel wie der Inbox-Socket.
const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 15000, 60000] as const;

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let started = false;
let visibilityHandler: (() => void) | null = null;

function wsUrl(): string {
  return signalingWsUrl();
}

/**
 * Tritt allen bekannten Abo-Räumen bei. Kind unter FSK 12: nur den vom
 * Verwalter freigegebenen (`guardianApproved`, 154q). 2944c #20: vorher blieb
 * ein solches Kind JEDEM Raum fern — auch dem freigegebenen, dessen
 * Änderungen dann erst beim nächsten App-Start ankamen.
 */
function joinAllRooms(sock: WebSocket): void {
  if (sock.readyState !== WebSocket.OPEN) return;
  const onlyApproved = isChildCalendarSubscribeBlocked();
  for (const s of loadSubscriptions()) {
    if (!s?.subToken) continue;
    if (onlyApproved && !s.guardianApproved) continue;
    sock.send(JSON.stringify({ type: "join", roomId: `cal-sub:${s.subToken}` }));
  }
}

function handleMessage(e: MessageEvent): void {
  try {
    const msg = JSON.parse(e.data as string);
    // Server hat einen Snapshot-Update gepusht — betroffenen Feed neu ziehen.
    if (msg?.type === "calendar_subscription_update" && typeof msg.space_id === "string") {
      const subs = loadSubscriptions().filter((s) => s.spaceId === msg.space_id);
      for (const s of subs) fetchSubscriptionFeed(s).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

function scheduleReconnect(): void {
  if (!started || reconnectTimer !== null) return;
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(connect, delay);
}

function connect(): void {
  if (!started || typeof window === "undefined") return;
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  // Bestehende Verbindung sauber abklemmen — nie zwei Abo-Sockets parallel.
  if (ws) {
    const stale = ws;
    ws = null;
    try {
      stale.onopen = null;
      stale.onmessage = null;
      stale.onerror = null;
      stale.onclose = null;
    } catch {
      /* ignore */
    }
    try {
      stale.close();
    } catch {
      /* ignore */
    }
  }

  const sock = new WebSocket(wsUrl());
  ws = sock;
  // BEWUSST kein `auth`-Handshake und kein `inbox:`-Join — diese Verbindung
  // bleibt anonym, damit der Server sie keiner Identität zuordnen kann.
  sock.onopen = () => {
    reconnectAttempt = 0;
    joinAllRooms(sock);
    // Beim Connect alle Abos initial auffrischen — verpasste Updates nachholen.
    refreshAllSubscriptions().catch(() => {});
  };
  sock.onmessage = handleMessage;
  sock.onerror = () => {};
  sock.onclose = () => {
    // Reconnect nur planen, wenn DIESE Verbindung noch die aktive ist (ein
    // verwaister Alt-Socket darf keine Reconnect-Kaskade auslösen).
    if (ws === sock) {
      ws = null;
      scheduleReconnect();
    }
  };
}

function onVisibilityChange(): void {
  if (typeof document === "undefined") return;
  if (document.visibilityState !== "visible") return;
  if (ws && ws.readyState === WebSocket.OPEN) return;
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectAttempt = 0;
  connect();
}

/**
 * Startet die getrennte, anonyme Abo-Verbindung (idempotent). Beim Connect
 * werden alle bekannten Abo-Räume beigetreten und die Feeds aufgefrischt.
 */
export function ensureCalendarSubscriptionSocket(): void {
  if (typeof window === "undefined" || started) return;
  started = true;
  reconnectAttempt = 0;
  if (typeof document !== "undefined" && !visibilityHandler) {
    visibilityHandler = onVisibilityChange;
    document.addEventListener("visibilitychange", visibilityHandler);
  }
  connect();
}

/** Beendet die Abo-Verbindung (Logout / Kind fällt unter FSK 12). */
export function stopCalendarSubscriptionSocket(): void {
  started = false;
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (visibilityHandler && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
  if (ws) {
    const sock = ws;
    ws = null;
    try {
      sock.onclose = null;
    } catch {
      /* ignore */
    }
    try {
      sock.close();
    } catch {
      /* ignore */
    }
  }
  reconnectAttempt = 0;
}

/**
 * Live-Beitritt zu einem frischen Abo-Room direkt nach erfolgreichem Subscribe —
 * kein Reconnect nötig. Startet die Verbindung bei Bedarf. Steht sie noch nicht
 * offen, joint der `onopen`-Pfad ohnehin alle (inkl. des neuen) Räume.
 */
export function joinCalSubRoom(subToken: string): void {
  if (!subToken) return;
  ensureCalendarSubscriptionSocket();
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: "join", roomId: `cal-sub:${subToken}` }));
    } catch {
      /* ignore */
    }
  }
}

/**
 * 2944c #20: Einen Abo-Raum verlassen, ohne die Verbindung (und die übrigen
 * Räume) zu schließen — wenn ein Verwalter die Freigabe zurücknimmt. Ist die
 * Verbindung nicht offen, gibt es nichts zu verlassen: der nächste `onopen`
 * tritt nur den Räumen bei, die dann noch als Abo daliegen.
 */
export function leaveCalSubRoom(subToken: string): void {
  if (!subToken || !ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify({ type: "leave", roomId: `cal-sub:${subToken}` }));
  } catch {
    /* ignore */
  }
}
