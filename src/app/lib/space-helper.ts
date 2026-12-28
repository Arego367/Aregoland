/**
 * Aregoland — Netzwerk-Helfer (Aufgabe 50, Card 2.4.22)
 *
 * Opportunistischer Helfer-Geräte-Code-Pfad. Aktiviert ein Gründer/Admin den
 * Toggle „Netzwerk-Helfer" für ein Haus, öffnet dieses Gerät eine eigene,
 * dauerhafte Signaling-Verbindung, authentifiziert sich als Mitglied (`auth`)
 * und meldet sich per `helper_sub` als Helfer für das Haus an. Der Server reiht
 * das Gerät in die Reihenfolge Knoten → Helfer → Inbox-Relay ein und liefert
 * ihm Kopien des Raum-Verkehrs (Chat/Meta + Call-Signaling) — der Helfer hält
 * sie als Replay-Puffer für andere Mitglieder vor. Bild/Ton bleibt P2P (Mesh),
 * der Helfer sieht nur Ciphertext (Card 6.25).
 *
 * Anders als ein Knoten (eigene Identitäts-Schicht, dedizierter Daemon) ist ein
 * Helfer ein normales Mitglieder-Gerät. Die Founder/Admin-Gate sitzt im UI
 * (Toggle nur dort sichtbar); serverseitig wird die Kontrolle über die
 * Aregoland-ID per ECDSA-Signatur geprüft. 2957 B2: and the server admits only
 * founder devices plus the founder-published helper list (`computeHelperAcl`).
 *
 * 2945: Einen Replay-Puffer hält das Gerät NICHT mehr. Der In-Memory-Ring, der
 * hier stand, wurde nur beschrieben und nie gelesen — seit 379a spielt der
 * Server beim Helfer-Sub nichts mehr ab, und kein Pfad gab die Kopien je an ein
 * Mitglied weiter. Fremde Ciphertexte im Speicher zu halten, die niemand
 * braucht, ist kein Puffer, sondern Ballast.
 *
 * Sub-Toggle „Mobile Daten nutzen": Default aus. Ist das Gerät im Mobilfunknetz
 * und der Sub-Toggle aus, ruht der Helfer (Datenvolumen-Schutz).
 */
import type { UserIdentity } from '@/app/auth/identity';
import { getSigningKey } from '@/app/auth/identity';
import { signData } from '@/app/auth/crypto';
import { loadFsk } from '@/app/auth/fsk';
import { signalingWsUrl } from '@/app/lib/server-base';
import { watchLine } from '@/app/lib/line-beat';
import { isOnCellular } from '@/app/lib/network-type';
import { localKey } from "@/app/lib/local-store";
import { houseAct, houseAsk, houseRights, houseRoles, houseText } from "@/app/lib/core/house-core";
import { type SpaceMember } from '@/app/lib/spaces-domain';

const STORAGE_KEY = localKey("aregoland_network_helper", {
  stays: "device",
  why: "Ob DIESES Gerät als Netzwerk-Helfer eine eigene Verbindung hält.",
});
// The store door's declaration of the record the core reads and writes.
void STORAGE_KEY;
const HELPER_CHANGED_EVENT = 'aregoland-helper-changed';
// 2941h: Eine abgelehnte Helfer-Anmeldung (`helper_sub_error`) wird erneut
// versucht — mit wachsendem Abstand, damit ein dauerhaftes Nein den Server nicht
// im Takt anfragt. 5202f: the delays (reconnect, the backoff from its start)
// are the core's (`helperTiming`, `helperRetry`), asked when needed, never at load.
const helperTiming = () => houseRoles<{ reconnectMs: number; retryMinMs: number }>('helperTiming', {});

export interface HelperConfig {
  enabled: boolean;
  mobileData: boolean;
}

// ── Persistenz ──────────────────────────────────────────────────────────────
// 3901b: der Datensatz `aregoland_network_helper` läuft im Kern
// (`core/src/cards/house/helper.rs`, Start-Modul); hier bleiben die eigene
// Verbindung, die Mobilfunk-Erkennung und das Änderungs-Ereignis.

export function getHelperConfig(spaceId: string): HelperConfig {
  return JSON.parse(houseAsk<string>("helper", { q: "config", id: spaceId }));
}

export function setHelperEnabled(spaceId: string, enabled: boolean): void {
  houseAct("helper", { op: "setEnabled", id: spaceId, on: enabled });
  notifyHelperChanged(spaceId);
}

export function setHelperMobileData(spaceId: string, mobileData: boolean): void {
  houseAct("helper", { op: "setMobileData", id: spaceId, on: mobileData });
  notifyHelperChanged(spaceId);
}

export function listEnabledHelperSpaces(): string[] {
  return houseAsk<string[]>("helper", { q: "enabled" });
}

// ── Helper list (2957 B2) ────────────────────────────────────────────────────
// The server admits `helper_sub` only from founder devices and from the devices
// on this founder-published list; everyone else gets `not_space_helper`. The
// founder-main device publishes it with the channel ACLs (one signed
// `/space-channel-acl` push, SpacesScreen). Must be bit-identical to the server
// constant `HELPER_ACL_CHANNEL` (signaling-server/server.js).
export const HELPER_ACL_CHANNEL = '__helper__';

/**
 * Helper list = every device of every founder/admin member — the same set that
 * sees the helper toggle in HausSettingsTab. Devices, not member ids, so an
 * admin's second device can help too (like the channel ACLs since 1221).
 */
export function computeHelperAcl(
  members: Pick<SpaceMember, 'deviceId' | 'role' | 'roles' | 'memberDevices'>[],
): { channel_id: string; reader_ids: string[] } {
  // 4010a: on the core (`core/src/cards/house/rights.rs`).
  return houseRights('helperAcl', { members: houseText(members) });
}

// ── Mobilfunk-Erkennung ──────────────────────────────────────────────────────
// Liegt in `network-type.ts` — DIESELBE Erkennung nutzt das selbsttätige
// Hochladen in die eigene Wolke („Auch im Mobilfunk hochladen", Card 10.35).
// Beide Schalter sollen sich für den Nutzer wie eine Sache verhalten, also darf
// es dafür auch nur eine Antwort geben. Re-Export, damit bestehende Aufrufer
// weiter über `space-helper` an sie kommen.
export { isOnCellular };

/** Soll der Helfer für dieses Haus gerade aktiv vermitteln? */
export function shouldRelay(spaceId: string): boolean {
  // 5202f: switched on, and on mobile data only when allowed — the core's.
  return houseRoles<boolean>('helperShouldRelay', { config: houseText(getHelperConfig(spaceId)), cellular: houseText(isOnCellular()) });
}

export function listActiveHelperSpaces(): string[] {
  return listEnabledHelperSpaces().filter((id) => shouldRelay(id));
}

// ── Events ───────────────────────────────────────────────────────────────────

export function notifyHelperChanged(spaceId?: string): void {
  try {
    window.dispatchEvent(new CustomEvent(HELPER_CHANGED_EVENT, { detail: { spaceId } }));
  } catch { /* SSR/Test */ }
}

export function subscribeHelperChanged(cb: (spaceId?: string) => void): () => void {
  const handler = (e: Event) => cb((e as CustomEvent).detail?.spaceId);
  window.addEventListener(HELPER_CHANGED_EVENT, handler);
  return () => window.removeEventListener(HELPER_CHANGED_EVENT, handler);
}

// ── WS-Nachrichten ─────────────────────────────────────────────────────────

export async function buildHelperSubMessage(spaceId: string, identity: UserIdentity): Promise<string> {
  const timestamp = Date.now();
  // 5202f: the signed string and the message are the core's.
  const signature = await signData(
    getSigningKey(identity),
    houseRoles<string>('helperSubCanonical', { spaceId: houseText(spaceId), deviceId: houseText(identity.deviceId), timestamp: houseText(timestamp) }),
  );
  return houseRoles<string>('helperSubMessage', { spaceId: houseText(spaceId), timestamp: houseText(timestamp), signature: houseText(signature) });
}

export function buildHelperUnsubMessage(spaceId: string): string {
  return houseRoles<string>('helperUnsubMessage', { spaceId: houseText(spaceId) });
}

// ── Verbindungs-Manager ──────────────────────────────────────────────────────
// Eigene, dauerhafte Signaling-Verbindung — getrennt vom Inbox-Listener und vom
// Call-Manager, damit der Helfer-Verkehr isoliert bleibt (analog Knoten-Daemon).

let conn: WebSocket | null = null;
let endWatch: (() => void) | null = null; // 7184: the liveness watch of `conn`
let currentIdentity: UserIdentity | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let stopped = true;
const subscribed = new Set<string>(); // Häuser, für die auf der aktuellen Verbindung helper_sub gesendet wurde
let subRetryTimer: ReturnType<typeof setTimeout> | null = null;
let authed = false; // `auth_ok` auf der aktuellen Verbindung gesehen
let subRetryDelay: number | null = null; // null: the backoff's start

function clearReconnect(): void {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
}

function clearSubRetry(): void {
  if (subRetryTimer) { clearTimeout(subRetryTimer); subRetryTimer = null; }
  subRetryDelay = null;
}

/** 2941h: Abgelehnte Anmeldungen nach einer Pause noch einmal senden. */
function scheduleSubRetry(): void {
  if (subRetryTimer || stopped) return;
  // 5202f: the backoff (doubling up to five minutes) is the core's.
  const step = houseRoles<{ wait: number; next: number }>('helperRetry', { delay: houseText(subRetryDelay ?? helperTiming().retryMinMs) });
  const delay = step.wait;
  subRetryDelay = step.next;
  subRetryTimer = setTimeout(() => {
    subRetryTimer = null;
    if (conn && authed && conn.readyState === WebSocket.OPEN) void syncSubs(conn);
  }, delay);
}

function closeConn(): void {
  clearReconnect();
  clearSubRetry();
  authed = false;
  subscribed.clear();
  endWatch?.();
  endWatch = null;
  if (conn) {
    try { conn.onopen = conn.onmessage = conn.onclose = conn.onerror = null; } catch { /* ignore */ }
    try { conn.close(); } catch { /* ignore */ }
    conn = null;
  }
}

// 1171e: Diese Anmeldung trägt bewusst KEINEN Eigentums-Nachweis — der Helfer
// reicht nur fremden Verkehr weiter und braucht keinen einzigen Pfad, der eine
// bewiesene Identität verlangt. Er bekommt darum auch keinen Session-Token und
// nimmt der Inbox-Verbindung desselben Geräts keinen weg (früher tat er genau
// das, siehe issueSessionToken im signaling-server). Wer hier je einen Nachweis
// nachrüstet: dann bitte auch den Token aus dem `auth_ok` ablegen.
function sendAuth(ws: WebSocket): void {
  if (!currentIdentity) return;
  const fsk = loadFsk();
  // 469: Online-Status entfernt — immer „versteckt". 5202f: the login's fields are the core's.
  ws.send(houseRoles<string>('helperAuthMessage', {
    identity: houseText({ deviceId: currentIdentity.deviceId, displayName: currentIdentity.displayName, publicKeyJwk: currentIdentity.publicKeyJwk }),
    fskLevel: houseText(fsk?.level ?? null),
  }));
}

async function syncSubs(ws: WebSocket): Promise<void> {
  if (ws.readyState !== WebSocket.OPEN) return;
  // 5202f: which houses to subscribe and which to drop is the core's.
  const active = listActiveHelperSpaces();
  const diff = (current: string[]) => houseRoles<{ add: string[]; remove: string[] }>('helperSubsDiff', { active: houseText(active), subscribed: houseText(current) });
  // Neue Abos senden
  for (const spaceId of diff([...subscribed]).add) {
    try {
      ws.send(await buildHelperSubMessage(spaceId, currentIdentity!));
      subscribed.add(spaceId);
    } catch { /* Signatur fehlgeschlagen — beim nächsten reconcile erneut */ }
  }
  // Entfernte Abos abmelden
  for (const spaceId of diff([...subscribed]).remove) {
    try { ws.send(buildHelperUnsubMessage(spaceId)); } catch { /* ignore */ }
    subscribed.delete(spaceId);
  }
}

function handleFrame(raw: string): void {
  let msg: { type?: string; space_id?: string; spaceId?: string; room?: string };
  try { msg = JSON.parse(raw); } catch { return; }
  const type = msg.type ?? '';
  // 2941h: Erst NACH der Anmeldung abonnieren. Vorher lief `syncSubs` direkt im
  // `onopen` — prüft der Server das `auth` noch, kommt `helper_sub` vor der
  // Sitzung an und wird mit `not_authenticated` abgewiesen.
  if (type === 'auth_ok') {
    authed = true;
    if (conn && conn.readyState === WebSocket.OPEN) void syncSubs(conn);
    return;
  }
  if (type === 'helper_sub_ok') { subRetryDelay = null; return; }
  // 2941h: Ein Nein gilt nicht als Abo. Bis hierher stand das Haus nach dem
  // Senden als abonniert da, und kein `syncSubs` schickte es je wieder — der
  // Helfer lief still ohne Haus. Ohne `space_id` (nicht angemeldet) gilt es
  // für alle.
  if (type === 'helper_sub_error') {
    const sp = String(msg.space_id ?? '');
    if (sp) subscribed.delete(sp); else subscribed.clear();
    scheduleSubRetry();
    return;
  }
  // 2945: the passed-on house copies are not kept — the in-memory ring that
  // stood here was written and never read (since 379a the server replays
  // nothing on helper_sub, and no path handed the copies to a member).
}

function connect(): void {
  if (stopped || !currentIdentity) return;
  if (listActiveHelperSpaces().length === 0) return;
  let ws: WebSocket;
  try { ws = new WebSocket(signalingWsUrl()); }
  catch { scheduleReconnect(); return; }
  conn = ws;
  ws.onopen = () => {
    sendAuth(ws);
    // Abonniert wird auf `auth_ok` (handleFrame, 2941h).
  };
  ws.onmessage = (ev) => handleFrame(typeof ev.data === 'string' ? ev.data : '');
  ws.onerror = () => { /* onclose übernimmt den Reconnect */ };
  ws.onclose = () => {
    if (conn === ws) { conn = null; endWatch?.(); endWatch = null; }
    authed = false;
    clearSubRetry();
    subscribed.clear();
    scheduleReconnect();
  };
  // 7184: this line stands for as long as the app runs and rebuilt only on
  // `close` — one that died while reading open left the houses without a helper.
  endWatch = watchLine({
    socket: ws,
    name: 'helper',
    onDead: () => {
      if (conn !== ws) return;
      closeConn();
      scheduleReconnect();
    },
  });
}

function scheduleReconnect(): void {
  if (stopped) return;
  if (listActiveHelperSpaces().length === 0) return;
  clearReconnect();
  reconnectTimer = setTimeout(connect, helperTiming().reconnectMs);
}

/** Idempotenter Abgleich: verbinden/abmelden je nach aktiven Helfer-Häusern. */
export function reconcileHelperRelay(): void {
  if (stopped || !currentIdentity) { closeConn(); return; }
  const active = listActiveHelperSpaces();
  if (active.length === 0) { closeConn(); return; }
  if (!conn) { connect(); return; }
  if (conn.readyState === WebSocket.OPEN) { if (authed) void syncSubs(conn); return; }
  // CONNECTING/noch kein auth_ok → syncSubs läuft auf `auth_ok`; CLOSING/CLOSED → onclose reconnectet.
}

export function startHelperRelay(identity: UserIdentity): void {
  currentIdentity = identity;
  stopped = false;
  reconcileHelperRelay();
}

export function stopHelperRelay(): void {
  stopped = true;
  currentIdentity = null;
  closeConn();
}
