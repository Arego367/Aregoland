/**
 * Öffentliche Space-Suche — API Client
 *
 * Kommuniziert mit dem Signaling-Server (POST/GET/DELETE /spaces).
 * Nginx proxied /spaces → 127.0.0.1:3001/spaces (wie /code).
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { getSessionToken } from '@/app/auth/session-token';
import { loadIdentity } from '@/app/auth/identity';
import { encryptSpaceSync } from '@/app/lib/space-sync-crypto';
import { encryptStringForRecipient, decryptStringFromSender } from '@/app/lib/cross-owner-crypto';

const BASE = (import.meta as any).env?.VITE_SIGNALING_HTTP_URL ?? '';

/**
 * 366u: Public-Key eines Ziels aus dem Verzeichnis holen — um den eigenen
 * Namen für das Ziel zu sealen (Beitrittsanfrage → Gründer; Antwort →
 * Anfragender). null, wenn das Ziel nicht im Verzeichnis steht (Kind/privates
 * Konto) — dann Klartext-Fallback, damit die Zustellung nicht still scheitert.
 * Gleiche Mechanik wie der Kontakt-Knüpf-Pfad (366x, contact-pairing.ts).
 */
async function fetchDirectoryPublicKey(aregolandId: string): Promise<JsonWebKey | null> {
  try {
    const res = await fetch(`${BASE}/directory/public-key?aregoland_id=${encodeURIComponent(aregolandId)}`);
    if (!res.ok) return null;
    const j = await res.json();
    return j && typeof j === 'object' && j.public_key_jwk ? (j.public_key_jwk as JsonWebKey) : null;
  } catch {
    return null;
  }
}

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface PublicSpace {
  space_id: string;
  name: string;
  beschreibung: string;
  sprache: string;
  tags: string[];
  mitgliederzahl: number;
  gruender_id: string;
  erstellt_am: string;
  letzte_aktivitaet: string;
  oeffentlich: boolean;
  // Aufgabe 193d (Audit 6.15): Pflicht-Altersfreigabe des Hauses. Der Server
  // liefert sie immer mit; fehlt sie (Alt-Eintrag vor dem Deploy), behandelt der
  // Client sie restriktiv als 18.
  fsk: 0 | 6 | 12 | 16 | 18;
  // Aufgabe 359: Öffentliche, vom Server vergebene, unveränderliche AL-H-ID des
  // Hauses (Häuser-Zähler, getrennt von Personen). Kann null sein für Häuser,
  // die seit dem Deploy nicht erneut registriert/geheartbeatet wurden.
  al_id?: string | null;
}

// Aufgabe 193b (Audit 6.15): Die gründer-seitigen Schreib-Endpoints am
// Signaling-Server (POST/DELETE /spaces, POST/DELETE caldav-token) verlangen
// jetzt einen Eigentümer-Nachweis — sonst konnte jeder anonym Räume anlegen,
// fremde Einträge überschreiben oder (über die im Listing sichtbare gruender_id)
// löschen, und das geheime CalDAV-Token war frei abrufbar. Der Aufrufer
// signiert eine kanonische Zeichenkette mit seinem privaten Schlüssel; der
// Server prüft sie via verifyIdentityOwnership (Verzeichnis-Schlüssel ODER
// selbst-zertifizierender Public-Key — deckt auch Kind-Gründer ab).
export interface SpaceOwnerAuth {
  signingKey: SigningKey;
  publicKeyJwk: JsonWebKey;
}

/** Space als öffentlich registrieren / Heartbeat senden */
export async function registerPublicSpace(data: {
  space_id: string;
  name: string;
  beschreibung: string;
  sprache: string;
  tags: string[];
  mitgliederzahl: number;
  gruender_id: string;
  // Aufgabe 193d (Audit 6.15): Pflicht-Altersfreigabe des Hauses (0/6/12/16/18).
  fsk: number;
}, auth: SpaceOwnerAuth): Promise<{ ok: boolean; al_id: string | null }> {
  try {
    const timestamp = Date.now();
    const canonical = `register-space|${data.space_id}|${data.gruender_id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ ...data, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return { ok: false, al_id: null };
    // Aufgabe 359: Server liefert die öffentliche AL-H-ID des Hauses zurück.
    let al_id: string | null = null;
    try { al_id = (await res.json())?.al_id ?? null; } catch { /* ignore */ }
    return { ok: true, al_id };
  } catch {
    return { ok: false, al_id: null };
  }
}

/** Space aus öffentlicher Liste entfernen */
export async function unregisterPublicSpace(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `delete-space|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}`, {
      method: 'DELETE',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Externer CalDAV-ICS-Feed (Aufgabe 1161) ─────────────────────────────────
// Drittanbieter-Kalender-Apps (Apple, Google, Thunderbird) können einen
// öffentlichen Raum als read-only iCalendar abonnieren. Der Toggle in den
// Raum-Settings ruft enableCaldavToken auf, „Neu generieren" denselben Endpoint
// (Server vergibt frischen Token, alte URL geht ins 401), Toggle-off ruft
// disableCaldavToken. Die URL zum Reinkopieren in die Drittanbieter-App baut
// das UI selbst (siehe buildCaldavFeedUrl).

/**
 * Externen ICS-Feed aktivieren (idempotent — wenn schon vorhanden, kommt der
 * bestehende Token zurück). Mit `regenerate: true` immer einen frischen Token
 * vergeben — die alte URL bekommt danach 401.
 */
export async function enableCaldavToken(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth, regenerate = false): Promise<string | null> {
  try {
    const timestamp = Date.now();
    const canonical = `caldav-enable|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, regenerate, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.caldav_token === 'string' ? data.caldav_token : null;
  } catch {
    return null;
  }
}

/** Externen ICS-Feed deaktivieren — bestehende URL geht danach ins 404. */
export async function disableCaldavToken(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `caldav-disable|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
      method: 'DELETE',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Volle ICS-URL für eine Drittanbieter-App. Origin = aktueller Browser-Host. */
export function buildCaldavFeedUrl(spaceId: string, token: string): string {
  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : '';
  return `${origin}/spaces/${encodeURIComponent(spaceId)}/calendar.ics?token=${encodeURIComponent(token)}`;
}

/** Öffentliche Spaces suchen */
export async function searchPublicSpaces(params?: {
  sprache?: string;
  sort?: 'name' | 'mitglieder' | 'neueste' | 'aktivitaet';
  tag?: string;
  q?: string;
  // Aufgabe 193d (Audit 6.15): Alters-Obergrenze — der Server liefert nur Räume
  // mit fsk <= maxFsk. Der Client setzt sie auf min(Konto-FSK, gewählter Filter).
  maxFsk?: number;
}): Promise<PublicSpace[]> {
  try {
    const url = new URL(`${BASE}/spaces`, window.location.origin);
    if (params?.sprache) url.searchParams.set('sprache', params.sprache);
    if (params?.sort) url.searchParams.set('sort', params.sort);
    if (params?.tag) url.searchParams.set('tag', params.tag);
    if (params?.q) url.searchParams.set('q', params.q);
    if (params?.maxFsk !== undefined) url.searchParams.set('max_fsk', String(params.maxFsk));

    const res = await fetch(url.toString());
    if (!res.ok) return [];
    const data = await res.json();
    return data.spaces ?? [];
  } catch {
    return [];
  }
}

// ── Aufgabe 1209: Erben-Übergabe nach Hard-Delete des Gründer-Kontos ────────
// Server hält pro Raum eine Zeile in `space_founder_deleted`, wenn der
// Gründer hart gelöscht wurde. 60-Tage-Frist, 14-Tage-Pro-Erbe-Fenster.
// Welcher User der aktuelle Erbe ist, entscheiden die Clients lokal anhand
// von heirOrder (6.26) + Admin-Fallback (siehe lib/space-heirs.ts).

export interface FounderDeletionState {
  space_id: string;
  old_founder_id: string;
  founder_deleted_at: string;
  grace_ends_at: string;
  current_heir_index: number;
  current_heir_window_ends_at: string;
  status: 'awaiting_heir' | 'heir_accepted' | 'expired';
  reason?: string;
}

/**
 * Status pro Space abfragen (Reconnect-Sync — fängt verpasste WS-Pushes ab).
 * `spaceIds` leer → leeres Ergebnis (247b: kein ungefilterter Dump aller
 * Räume in Übergabe — verhinderte Enumeration der old_founder_id).
 */
export async function fetchFounderDeletionStatus(spaceIds: string[]): Promise<Record<string, FounderDeletionState>> {
  try {
    const url = `${BASE}/spaces/founder-deletion-status${spaceIds.length
      ? `?space_ids=${encodeURIComponent(spaceIds.join(','))}`
      : ''}`;
    const res = await fetch(url);
    if (!res.ok) return {};
    const data = await res.json();
    return (data?.deletions ?? {}) as Record<string, FounderDeletionState>;
  } catch {
    return {};
  }
}

// Aufgabe 247b (Audit 6.72): Heir-Accept/Decline verlangen jetzt einen Besitz-
// Nachweis der aregoland_id (kanonische Zeichenkette + ECDSA-Signatur, wie bei
// auto-renew/pay). Sonst kann jeder, der die space_id kennt, eine fremde ID zum
// Gründer schwenken oder per Decline-Spam die Erbfolge leeren.

/** Heir bestätigt die Übernahme — Server schwenkt gruender_id. */
export async function acceptHeir(spaceId: string, aregolandId: string, auth: SpaceOwnerAuth): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `space-heir-accept|${spaceId}|${aregolandId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/heir-accept`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ aregoland_id: aregolandId, signature, timestamp, public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Heir lehnt ab — Server stuft current_heir_index hoch. */
export async function declineHeir(spaceId: string, aregolandId: string, auth: SpaceOwnerAuth): Promise<{ ok: boolean; currentHeirIndex?: number; currentHeirWindowEndsAt?: string }> {
  try {
    const timestamp = Date.now();
    const canonical = `space-heir-decline|${spaceId}|${aregolandId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/heir-decline`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ aregoland_id: aregolandId, signature, timestamp, public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    return {
      ok: true,
      currentHeirIndex: data?.current_heir_index,
      currentHeirWindowEndsAt: data?.current_heir_window_ends_at,
    };
  } catch {
    return { ok: false };
  }
}

/** Alle einzigartigen Tags aus öffentlichen Spaces abrufen */
export async function fetchPublicTags(): Promise<string[]> {
  try {
    const res = await fetch(`${BASE}/spaces/tags`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.tags ?? [];
  } catch {
    return [];
  }
}

// ── Stiller Heartbeat (alle 3 Tage) ──────────────────────────────────────────

const HEARTBEAT_KEY = 'aregoland_space_heartbeats'; // { [spaceId]: lastHeartbeat ISO }
const HEARTBEAT_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000; // 3 Tage

interface HeartbeatMap { [spaceId: string]: string }

function loadHeartbeats(): HeartbeatMap {
  try { return JSON.parse(localStorage.getItem(HEARTBEAT_KEY) ?? '{}'); } catch { return {}; }
}

function saveHeartbeats(map: HeartbeatMap) {
  localStorage.setItem(HEARTBEAT_KEY, JSON.stringify(map));
}

/** Prüft ob ein Heartbeat fällig ist und sendet ihn ggf. */
export async function maybeHeartbeat(data: {
  space_id: string;
  name: string;
  beschreibung: string;
  sprache: string;
  tags: string[];
  mitgliederzahl: number;
  gruender_id: string;
  // Aufgabe 193d (Audit 6.15): Pflicht-Altersfreigabe — wird beim 3-Tage-
  // Heartbeat mit-aktualisiert, damit eine geänderte FSK im Listing nachzieht.
  fsk: number;
}, auth: SpaceOwnerAuth): Promise<string | null> {
  const map = loadHeartbeats();
  const last = map[data.space_id];
  if (last && Date.now() - new Date(last).getTime() < HEARTBEAT_INTERVAL_MS) return null;

  const { ok, al_id } = await registerPublicSpace(data, auth);
  if (ok) {
    map[data.space_id] = new Date().toISOString();
    saveHeartbeats(map);
  }
  // Aufgabe 359: AL-H-ID zurückgeben, damit der Aufrufer sie lokal halten kann.
  return ok ? al_id : null;
}

// ── Beitrittsanfragen ────────────────────────────────────────────────────────

export interface JoinRequest {
  id: number;
  user_id: string;
  user_name: string;
  space_id: string;
  gruender_id: string;
  status: string;
  erstellt_am: string;
  // 366u: verschlüsselter Namens-Blob (`enc:pw1:`). Bei neuen Anfragen liegt der
  // Name hier statt in `user_name`; `fetchJoinRequests` entsiegelt ihn in
  // `user_name` zurück, sodass der Aufrufer ihn wie gewohnt liest.
  sealed?: string | null;
}

/**
 * Beitrittsanfrage senden.
 *
 * 366u (Grundsatz „Server nur Ciphertext"): Der eigene Anzeige-Name (`user_name`)
 * reiste früher im Klartext durch den Server und lag dort persistent in
 * `join_requests`. Jetzt wird er für den Gründer verschlüsselt (`enc:pw1:`/ECIES,
 * derselbe Pfad wie der Kontakt-Knüpf-Umbau 366x) — der Server sieht nur
 * Ciphertext, `user_name` reist leer mit. Empfänger-Pubkey kommt aus dem
 * Verzeichnis; steht der Gründer nicht drin (z.B. privates Konto), fällt der
 * Aufruf auf den Klartext-Weg zurück, damit die Anfrage nicht still scheitert.
 */
export async function sendJoinRequest(data: {
  user_id: string;
  user_name: string;
  space_id: string;
  gruender_id: string;
}): Promise<boolean> {
  try {
    let body: string;
    const founderPubkey = await fetchDirectoryPublicKey(data.gruender_id);
    if (founderPubkey) {
      try {
        const sealed = await encryptStringForRecipient(
          data.gruender_id, founderPubkey, JSON.stringify({ displayName: data.user_name }),
        );
        // Server-sichtbar nur ohne Namen: der Gründer entsiegelt `sealed`.
        body = JSON.stringify({ ...data, user_name: '', sealed });
      } catch {
        body = JSON.stringify(data); // Verschlüsselung fehlgeschlagen → Klartext
      }
    } else {
      body = JSON.stringify(data); // Gründer nicht im Verzeichnis → Klartext
    }
    const res = await fetch(`${BASE}/join-request`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body,
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ausstehende Anfragen für einen Gründer abrufen.
 *
 * Aufgabe 185e: Eigentümer-Nachweis. Der Server gibt die offenen Anfragen (inkl.
 * Nutzer-ID + Anzeigename der Anfragenden) nur noch gegen eine Signatur des
 * Gründers heraus — sonst läse jeder, der die Gründer-ID kennt, mit. Signatur
 * über `join-requests|<gruenderId>|<ts>`, mitgeschickt als Query-Parameter
 * (sig, ts, pubkey).
 */
export async function fetchJoinRequests(
  gruenderId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  privateKeyJwk?: JsonWebKey,
): Promise<JoinRequest[]> {
  try {
    const ts = Date.now();
    const canonical = `join-requests|${gruenderId}|${ts}`;
    const sig = await signData(signingKey, canonical);
    const params = new URLSearchParams({
      sig,
      ts: String(ts),
      pubkey: JSON.stringify(publicKeyJwk),
    });
    const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(gruenderId)}?${params}`);
    if (!res.ok) return [];
    const data = await res.json();
    const requests: JoinRequest[] = data.requests ?? [];
    // 366u: verschlüsselte Namen entsiegeln — der Gründer ist der Empfänger.
    // Alt-Anfragen ohne `sealed` tragen den Namen weiter im `user_name`-Klartext.
    if (privateKeyJwk) {
      for (const r of requests) {
        if (typeof r.sealed === 'string' && r.sealed) {
          try {
            const json = await decryptStringFromSender(privateKeyJwk, gruenderId, r.sealed);
            const parsed = JSON.parse(json) as { displayName?: unknown };
            if (typeof parsed.displayName === 'string' && parsed.displayName) r.user_name = parsed.displayName;
          } catch { /* Blob unlesbar → user_name-Klartext behalten */ }
        }
      }
    }
    return requests;
  } catch {
    return [];
  }
}

/**
 * Anfrage genehmigen oder ablehnen.
 *
 * Aufgabe 185e: Eigentümer-Nachweis. Der Server akzeptiert die Antwort nur, wenn
 * der Absender beweist, dass er der Gründer (`gruender_id`) ist — sonst ließen
 * sich gefälschte Annahmen (Phishing-Platzhalter-Räume) oder Ablehnungen
 * einschleusen. Signatur über
 * `join-respond|<gruender_id>|<user_id>|<space_id>|<action>|<ts>`.
 */
export async function respondJoinRequest(data: {
  user_id: string;
  space_id: string;
  gruender_id: string;
  action: 'approve' | 'reject';
  space_name?: string;
  space_template?: string;
  space_description?: string;
  gruender_name?: string;
}, auth: {
  signingKey: SigningKey;
  publicKeyJwk: JsonWebKey;
}): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `join-respond|${data.gruender_id}|${data.user_id}|${data.space_id}|${data.action}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);

    // 366u: Haus-Name, Beschreibung und Gründer-Name reisen verschlüsselt zum
    // Anfragenden (`enc:pw1:`/ECIES). Empfänger-Pubkey aus dem Verzeichnis; steht
    // der Anfragende nicht drin, Klartext-Fallback (Antwort darf nicht still
    // scheitern). Daten-Minimierung: bei öffentlichen Häusern sind diese Namen
    // ohnehin schon öffentlich — die Verschlüsselung schützt v.a. private Häuser.
    // Beim ABLEHNEN gibt es keine Namen zu schützen (nur action), darum nur beim
    // Annehmen sealen.
    let payload: Record<string, unknown> = { ...data, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk };
    if (data.action === 'approve') {
      const requesterPubkey = await fetchDirectoryPublicKey(data.user_id);
      if (requesterPubkey) {
        try {
          const sealed = await encryptStringForRecipient(
            data.user_id, requesterPubkey,
            JSON.stringify({
              space_name: data.space_name ?? '',
              space_description: data.space_description ?? '',
              gruender_name: data.gruender_name ?? '',
            }),
          );
          // Server-sichtbar ohne Namen: der Anfragende entsiegelt `sealed`.
          payload = { ...payload, space_name: '', space_description: '', gruender_name: '', sealed };
        } catch { /* Verschlüsselung fehlgeschlagen → Klartext-Fallback */ }
      }
    }

    const res = await fetch(`${BASE}/join-request/respond`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Lokale Beitrittsanfragen-Speicherung ─────────────────────────────────────

const PENDING_REQUESTS_KEY = 'aregoland_pending_join_requests';

export interface PendingJoinRequest {
  space_id: string;
  space_name: string;
  gruender_id: string;
  sent_at: string;
}

export function loadPendingRequests(): PendingJoinRequest[] {
  try { return JSON.parse(localStorage.getItem(PENDING_REQUESTS_KEY) ?? '[]'); } catch { return []; }
}

export function savePendingRequest(req: PendingJoinRequest) {
  const list = loadPendingRequests().filter(r => r.space_id !== req.space_id);
  list.push(req);
  localStorage.setItem(PENDING_REQUESTS_KEY, JSON.stringify(list));
}

export function removePendingRequest(spaceId: string) {
  const list = loadPendingRequests().filter(r => r.space_id !== spaceId);
  localStorage.setItem(PENDING_REQUESTS_KEY, JSON.stringify(list));
}

// ── Space Sync ──────────────────────────────────────────────────────────────

export type { SpaceVersionMeta } from './gossip';

// Aufgabe 1170a: Häkchen-Liste pro Raum. Der Gründer wählt bei Raum-Erstellung
// welche Features sichtbar sind; nachträglich änderbar durch Founder/Admin.
// 10 togglebare Features — Default für neue Räume kommt aus der Vorlage,
// bestehende Räume bekommen via Migration alle Features an.
export interface SpaceFeatures {
  channels: boolean;
  rooms: boolean;
  tasks: boolean;
  events: boolean;
  news: boolean;
  timetable: boolean;
  absence: boolean;
  customRoles: boolean;
  fsk: boolean;
  publicVisibility: boolean;
}

// Aufgabe 1171b: Melde-System. Pro Raum eine Inbox von Meldungen — Mitglied
// meldet eine Chat-Nachricht oder ein Mitgliedsprofil an eine gewählte Rolle.
// Routing: Meldung geht an alle Mitglieder mit `targetRoleId`. Der „seen"-
// Zustand ist lokal pro Empfänger (jeder verwaltet seine eigene Inbox), nicht
// synchronisiert. `channelId` ist nur bei type==='message' gesetzt und wird
// für den Deep-Link-Sprung in den Channel gebraucht.
export interface SpaceReport {
  id: string;
  spaceId: string;
  type: 'message' | 'member';
  targetId: string;
  channelId?: string;
  // 238b: Bei anonymer Meldung (`reporterAnonymous`) wird `reporterId` NICHT
  // gesetzt — die echte Aregoland-ID des Melders darf den Melder-Vorgang nicht
  // verlassen. Darum optional statt Pflichtfeld.
  reporterId?: string;
  reporterAnonymous: boolean;
  targetRoleId: string;
  note?: string;
  createdAt: string;
  preview?: string;
}

export interface SpaceSyncPayload {
  space_id: string;
  name: string;
  description: string;
  template: string;
  color: string;
  founderId: string;
  // 4.11/366c: `is_child` reist seit der E2E-Verschlüsselung des Voll-Syncs (366c)
  // NICHT mehr im Payload — der Server sieht nur Ciphertext und kann es nicht mehr
  // per FSK-Lookup anreichern. Stattdessen holt der EMPFÄNGER das Flag nach dem
  // Entschlüsseln über `enrichSpaceIsChild` (signierter `/is-child/lookup`).
  // Bleibt im Typ optional für Abwärtskompat mit Alt-Klartext-Syncs.
  // 187i: `roles` = Multi-Role-Liste (Aufgabe 187). Optional für Abwärtskompat —
  // Alt-Clients schicken nur `role`, der Empfänger leitet `roles` daraus ab.
  members: { aregolandId: string; displayName: string; role: string; roles?: string[]; joinedAt?: string; is_child?: boolean }[];
  channels: unknown[];
  customRoles: unknown[];
  // Aufgabe 213b: News-/Ankündigungs-/Event-Posts eines Raums (`space.posts`).
  // Vorher fehlte dieses Feld komplett — Posts wurden nie zwischen Mitgliedern
  // verteilt (jedes Mitglied sah nur selbst erstellte). Merge beim Empfänger:
  // Union per `post.id` mit Vereinigung der Sammel-Felder (upvotes, comments,
  // rsvp), siehe `mergeSpacePosts` in `spaces-domain.ts`.
  posts?: import('./spaces-domain').SpacePost[];
  tags: string[];
  visibility: string;
  // Aufgabe 1195b: `parentRoomId` optional — verschachtelte Raum-Hierarchie.
  // null/undef = direkt unterm Haus, sonst ID eines Geschwister-Raums im
  // selben Space (kein Cross-Space-Parent).
  // Aufgabe 1196b: `orgVisibility` optional — Sichtbarkeit im Organigramm-Tab
  // (6.70). Fehlend = 'house_members' (Default, Migration für Alt-Datensätze).
  // 1210: `'all'` aus der frühen Welle ist entfernt; Alt-Datensätze mit diesem
  // Wert werden beim Lesen (`effectiveOrgVisibility`) auf `'house_members'`
  // abgebildet. Wire-Form akzeptiert den Legacy-String weiterhin defensiv.
  // Aufgabe 187j: `visibleRoles` optional — Raum-Sichtbarkeit über Rolle. Wer
  // eine gelistete Rolle trägt, sieht den Raum (zusätzlich zu `memberIds`).
  // Fehlend = nur Personen-Maske (Bestandsräume, kein Verhaltenswechsel).
  rooms?: { id: string; spaceId: string; name: string; creatorId?: string; moderatorId?: string; memberIds: string[]; channels: unknown[]; createdAt: string; parentRoomId?: string; orgVisibility?: 'all' | 'house_members' | 'room_members' | 'none'; visibleRoles?: string[] }[];
  appearance?: { icon?: { type: string; value: string }; banner?: { type: string; value: string } };
  versionMeta?: import('./gossip').SpaceVersionMeta;
  // Aufgabe 1168 Sub c: Raum-Abo. Wire-Form spiegelt das Space-Datenmodell —
  // damit auch Mitglieder beim Sync den aktuellen Status sehen (Sperr-Overlay).
  paidUntil?: string | null;
  autoRenew?: boolean;
  payStatus?: 'trial' | 'active' | 'grace' | 'suspended' | 'deleted_pending';
  // Aufgabe 1170a: Feature-Häkchen, LWW über versionMeta wie andere Space-Felder.
  features?: SpaceFeatures;
  // 213g: Master-Schalter „Reagieren auf Rollen beschränken" mit-syncen (LWW
  // über versionMeta). Fehlend = false (jeder darf reagieren, heutiges Verhalten).
  restrictReactions?: boolean;
  // 1258d: FSK-Stufe des Raums wird mit-synchronisiert, damit Mitglieder den
  // tatsächlichen Wert sehen — sonst greift bei ihnen der Bestands-Default 18.
  // Senkung über den Antrags-/Reviewer-Pfad propagiert so an alle Mitglieder.
  fsk?: 0 | 6 | 12 | 16 | 18;
  // Aufgabe 1173a: Admin-/Erben-Modell mit manueller Succession.
  // `founderLastSeen` wird vom aktuellen Gründer bei jedem Sync mitgeschickt
  // und ist der Inaktivitäts-Counter für den Auto-Transfer.
  // `heirOrder` ist die geordnete Liste der Admin-aregolandIds, in der Reihenfolge,
  // in der sie nach Inaktivität die Gründerschaft erben (Pos 0 = erster Erbe).
  // `inactivitySuccessionDays` ist die Schwelle in Tagen (Default 90).
  founderLastSeen?: string;
  heirOrder?: string[];
  inactivitySuccessionDays?: number;
  // Aufgabe 1171b: Melde-Inbox des Raums. Sync wie andere Space-Felder
  // (LWW über versionMeta). Lokaler „seen"-Status pro Empfänger bleibt im
  // localStorage — wird nicht mitgesendet.
  reports?: SpaceReport[];
  // Aufgabe 1172a: Custom-Emojis pro Raum (Vereinslogo, Klassenmaskottchen).
  // Werden über die normale Space-Sync-Payload an Mitglieder verteilt — die
  // Bild-Daten sind Base64-DataURLs nach client-seitigem Resize auf 128px.
  customEmojis?: {
    id: string;
    shortcode: string;
    imageData: string;
    mime: string;
    createdAt: string;
    createdBy?: string;
  }[];
  // Aufgabe 1177: Aufgaben-Vorlagen pro Raum — wiederverwendbare Sets, die
  // beim Anwenden N RoomTasks in einem Schwung erzeugen. Sync per Voll-
  // Ersetzung über die `versionMeta`-LWW wie `customEmojis`.
  taskTemplates?: import('@/app/types').RoomTaskTemplate[];
  // Aufgabe 214b: Stundenplan-Einträge eines Hauses (6.40). Vorher fehlte das
  // Feld komplett — Einträge blieben lokal auf dem Gerät der Lehrkraft, kein
  // Mitglied sah den Stundenplan. Voll-Ersetzung beim Empfänger über
  // `replaceTimetableForSpace` (LWW über `versionMeta` wie `taskTemplates`).
  timetableEntries?: import('@/app/types').TimetableEntry[];
  // Aufgabe 218c: Ferien/Schließtage (6.44) eines Hauses mitschicken. Vorher
  // lagen sie nur im localStorage des Moderators — Eltern/Kinder sahen das
  // „Schulfrei"-Banner nie und bekamen an echten Ferientagen fälschlich den
  // normalen Stundenplan. Voll-Ersetzung beim Empfänger über
  // `replaceHolidaysForSpace` (LWW über `versionMeta` wie `timetableEntries`).
  schoolHolidays?: import('@/app/types').SchoolHoliday[];
  // Aufgabe 218c: Kind-Konfigs (OGS/Hort/Bus, 6.43/6.45) eines Hauses. Vorher
  // nur lokal — auf Eltern-Zweitgeräten unsichtbar. Voll-Ersetzung über
  // `replaceConfigsForSpace`.
  childScheduleConfigs?: import('@/app/types').ChildScheduleConfig[];
}

// 1176: Soft-Block kann ein Sync verweigern — diese Detail-Info bleibt erhalten,
// damit Aufrufer dem Nutzer eine Inline-Meldung „gesperrt bis [Datum]" zeigen
// können, statt eines technischen Fehlers. Ältere Aufrufer dürfen weiterhin
// nur `ok` lesen.
export interface SpaceSyncResult {
  ok: boolean;
  softBlock?: {
    scope: string;
    scope_target: string;
    expires_at: string;
    reason: string;
  };
}

export async function sendSpaceSync(targetUserId: string, payload: SpaceSyncPayload): Promise<SpaceSyncResult> {
  try {
    // 240e (Audit 6.65 B4): Identität über den `x-session-token` ausweisen
    // (beim signierten WS-Auth ausgestellt). Der frühere `x-aregoland-id`-Header
    // war frei fälschbar und konnte weggelassen werden, um die Soft-Block-/Bann-
    // Durchsetzung zu umgehen — der Server verlangt jetzt den Token (fail-closed).
    const headers: Record<string, string> = { ...JSON_HEADERS };
    const token = getSessionToken();
    if (token) headers['x-session-token'] = token;

    // 366c: Hausstand E2E verschlüsseln (analog Buchungs-/Abwesenheits-Relay).
    // Der Server bekommt nur den opaken `enc`-Envelope + `space_id` (Routing und
    // Sperr-/Bann-/Soft-Block-Enforcement) zu sehen, nie den Klartext-Payload.
    const myId = loadIdentity()?.aregolandId ?? '';
    const enc = myId ? await encryptSpaceSync(myId, targetUserId, payload) : null;
    if (!enc) {
      // Keine libsignal-Session zum Ziel aufbaubar (kein Pre-Key-Bundle) — Sync
      // überspringen statt im Klartext zu senden (Grundsatz 366). Der nächste
      // space_sync_request beim Haus-Öffnen holt nach.
      return { ok: false };
    }
    const res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ target_user_id: targetUserId, space_id: payload.space_id, enc }),
    });
    if (res.ok) return { ok: true };
    if (res.status === 403) {
      try {
        const data = await res.json();
        if (data?.error === 'soft_blocked') {
          return {
            ok: false,
            softBlock: {
              scope: String(data.scope ?? ''),
              scope_target: String(data.scope_target ?? ''),
              expires_at: String(data.expires_at ?? ''),
              reason: String(data.reason ?? ''),
            },
          };
        }
      } catch { /* JSON-Parse fehlgeschlagen → generischer ok=false */ }
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

// ── Booking-Relay (Aufgabe 190b/226g, Modul 6.12) ──────────────────────────
// Moderator-autoritatives Buchungs-Sync (Variante C) über den Server-Relay.
// 226g: `payload` ist ein opaker `BookingRelayEnvelope` (libsignal-Ciphertext,
// siehe booking-relay-crypto.ts) — der eigentliche `BookingRelayMessage`-Inhalt
// (inkl. der Frei-Text-Anfragen) ist E2E-verschlüsselt. Der Server hängt
// `type: 'booking_relay'` davor und stellt den Envelope an `target_user_id` zu
// (372: reine Live-Zustellung → verknüpfte Geräte, KEIN Server-Puffer; bei
// offline Empfänger ein Weck-Ruf, Catch-up via request_sync beim Haus-Öffnen);
// er sieht nur Ciphertext, nie den Klartext.
// Verschlüsselt wird im Aufrufer (`relayBooking` in booking-sync.ts) vor dem
// Post; die Privatsphäre-Sicht-Filterung passiert ebenfalls sender-seitig.
export async function postBookingRelay(
  targetUserId: string,
  payload: import('@/app/lib/booking-relay-crypto').BookingRelayEnvelope,
): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/booking-relay`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ target_user_id: targetUserId, message: payload }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Absence-Relay (Aufgabe 189f/365a, Modul 6.11) ───────────────────────────
// Gründer-autoritatives Abwesenheits-Sync über den Server-Relay.
// 365a: `payload` ist ein opaker `AbsenceRelayEnvelope` (libsignal-Ciphertext,
// siehe absence-relay-crypto.ts) — der eigentliche `AbsenceRelayMessage`-Inhalt
// (inkl. der Freitexte `label`/`note`) ist E2E-verschlüsselt. Der Server hängt
// `type: 'absence_relay'` davor und stellt den Envelope an `target_user_id` zu
// (372: reine Live-Zustellung → verknüpfte Geräte, KEIN Server-Puffer; bei
// offline Empfänger ein Weck-Ruf, Catch-up via request_sync beim Haus-Öffnen);
// er sieht nur Ciphertext, nie den Klartext. Verschlüsselt wird im Aufrufer (`relayAbsence` in
// absence-sync.ts) vor dem Post; die Rollen-Sicht-Filterung passiert ebenfalls
// sender-seitig (Gründer) vor dem Versand pro Empfänger.
export async function sendAbsenceRelay(
  targetUserId: string,
  payload: import('@/app/lib/absence-relay-crypto').AbsenceRelayEnvelope,
): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/absence-relay`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ target_user_id: targetUserId, message: payload }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function requestSpaceSync(founderId: string, requesterId: string, spaceId: string): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/space-sync-request`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        founder_id: founderId,
        requester_id: requesterId,
        space_id: spaceId,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Raum-Abo (1168 Sub c) ──────────────────────────────────────────────────
// Server hält pro Raum eine eigene Pay-Status-Zeile (`space_subscriptions`).
// Der Gründer-Client ruft `initSpaceSubscription` einmal bei Raum-Erstellung
// auf — Server legt 7-Tage-Trial an. Top-Up läuft über `paySpaceSubscription`,
// Toggle über `setSpaceAutoRenew`. Lese-Endpoint ist `fetchSpaceSubscription`.

export interface SpaceSubscriptionState {
  space_id: string;
  gruender_id: string;
  paid_until: string | null;
  auto_renew: boolean;
  pay_status: 'trial' | 'active' | 'grace' | 'suspended' | 'deleted_pending';
}

// Aufgabe 338a (Audit 6.59): Die Schreib-Endpoints des Raum-Abos (init, pay,
// auto-renew) verlangen jetzt einen Gründer-Nachweis (gleiche Mechanik wie
// 193b, siehe SpaceOwnerAuth) — sonst konnte ein Mitglied, das die gruender_id
// aus dem Space-Sync kennt, fremde Abo-Daten setzen, und init/pay legten für
// einen unbekannten Raum implizit eine Zeile mit frei wählbarer gruender_id an
// (Owner-Squatting). Lesen (fetchSpaceSubscription) bleibt ohne Nachweis.

/** Legt eine Subscription-Zeile an (idempotent — bestehender Stand wird gelesen). */
export async function initSpaceSubscription(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<SpaceSubscriptionState | null> {
  try {
    const timestamp = Date.now();
    const canonical = `space-sub-init|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Aktuelle Pay-Daten eines Raums lesen (für Mitglieder + Gründer). */
export async function fetchSpaceSubscription(spaceId: string): Promise<SpaceSubscriptionState | null> {
  try {
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Top-Up: 1 € auf das Raum-Abo. Gibt den neuen Stand zurück. */
export async function paySpaceSubscription(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<SpaceSubscriptionState | null> {
  try {
    const timestamp = Date.now();
    const canonical = `space-pay|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/pay`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Regler an/aus für das Raum-Abo. */
export async function setSpaceAutoRenew(spaceId: string, gruenderId: string, autoRenew: boolean, auth: SpaceOwnerAuth): Promise<SpaceSubscriptionState | null> {
  try {
    const timestamp = Date.now();
    const canonical = `space-autorenew|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/auto-renew`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, auto_renew: autoRenew, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// ── 182k (Weg C, Teil 1): Server-seitige Kanal-Zustell-Trennung ──────────────
// Der Gründer veröffentlicht pro beschränktem Kanal die Lese-Allowlist; der
// Server gated damit WS-Join + Sender-Key-Relay. Keine Rolle → keine Daten.

export interface ChannelAclEntry {
  channel_id: string;
  reader_ids: string[];
}

// Deterministischer Hash der Allowlist — bindet den Inhalt an die Gründer-
// Signatur. Normalisierung MUSS bit-identisch zur Server-Seite sein
// (`canonicalAclsHash` in signaling-server/server.js): pro Kanal aufsteigend
// sortierte reader_ids, Kanäle nach channel_id sortiert.
async function canonicalAclsHashHex(acls: ChannelAclEntry[]): Promise<string> {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Lese-Allowlist je beschränktem Kanal veröffentlichen (nur Gründer). `version`
 *  ist ein monoton steigender Zeitstempel — der Server verwirft ältere. */
export async function publishSpaceChannelAcl(
  spaceId: string,
  gruenderId: string,
  acls: ChannelAclEntry[],
  version: number,
  auth: SpaceOwnerAuth,
): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const aclsHash = await canonicalAclsHashHex(acls);
    const canonical = `space-channel-acl|${spaceId}|${gruenderId}|${version}|${aclsHash}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-channel-acl`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        space_id: spaceId,
        gruender_id: gruenderId,
        version,
        timestamp,
        acls,
        signature,
        gruender_public_key_jwk: auth.publicKeyJwk,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── FSK-Freischaltung ───────────────────────────────────────────────────────

// Aufgabe 199d (Audit 6.22): Einlösen und Heartbeat der FSK-Freischaltung
// verlangen jetzt einen Gründer-Nachweis — sonst konnte jeder, der eine space_id
// kennt, eine fremde FSK-Freischaltung beliebig am Leben halten und damit den
// Auto-Cleanup nach 30 Tagen aushebeln. Der Gründer signiert eine kanonische
// Zeichenkette; der Server bindet die gruender_id beim Einlösen und prüft sie
// beim Heartbeat (gleiche Mechanik wie register-space, siehe SpaceOwnerAuth).

/** Freischaltcode einlösen — gibt FSK-Stufe zurück oder null */
export async function redeemFskCode(spaceId: string, code: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<{ fsk_stufe: number } | null> {
  try {
    const timestamp = Date.now();
    const canonical = `fsk-redeem|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/fsk/redeem`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ space_id: spaceId, code, gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** FSK-Heartbeat senden (Client prüft alle 7 Tage; Server-Ablauffrist sind 30 Tage). */
export async function sendFskHeartbeat(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `fsk-heartbeat|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/fsk/heartbeat`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ space_id: spaceId, gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const FSK_HEARTBEAT_KEY = 'aregoland_fsk_heartbeats';
const FSK_HEARTBEAT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // alle 7 Tage prüfen

/** Prüft ob ein FSK-Heartbeat fällig ist und sendet ihn ggf. */
export async function maybeFskHeartbeat(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<void> {
  const map: Record<string, string> = (() => {
    try { return JSON.parse(localStorage.getItem(FSK_HEARTBEAT_KEY) ?? '{}'); } catch { return {}; }
  })();
  const last = map[spaceId];
  if (last && Date.now() - new Date(last).getTime() < FSK_HEARTBEAT_INTERVAL_MS) return;
  const ok = await sendFskHeartbeat(spaceId, gruenderId, auth);
  if (ok) {
    map[spaceId] = new Date().toISOString();
    localStorage.setItem(FSK_HEARTBEAT_KEY, JSON.stringify(map));
  }
}

// ── Öffentliche URL — Antrag-Flow (Aufgabe 1178a) ──────────────────────────

export type UrlSlugReason = 'invalid_format' | 'reserved' | 'taken';

export interface SpaceUrlRequest {
  id: number;
  slug_wish: string;
  forgejo_issue_number: number | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  updated_at: string;
  html_url: string | null;
  // Aufgabe 1178b: Reject-Grund (vom Admin-Reject-Body) — wird im Settings-Tab
  // als Sub-Hinweis unter „Antrag abgelehnt" angezeigt.
  rejection_reason?: string | null;
}

/** Aufgabe 1178b: aktiver Slug für einen Raum, falls Admin schon freigeschaltet hat. */
export interface SpaceUrlActive {
  active: boolean;
  slug?: string;
  granted_at?: string;
  url?: string;
}

export async function fetchSpaceUrlActive(spaceId: string): Promise<SpaceUrlActive> {
  try {
    const res = await fetch(`${BASE}/space-url-active/${encodeURIComponent(spaceId)}`);
    if (!res.ok) return { active: false };
    return await res.json();
  } catch {
    return { active: false };
  }
}

/** Prüft, ob ein Slug für die öffentliche URL noch verfügbar ist. */
export async function checkUrlSlugAvailable(slug: string): Promise<{ available: boolean; reason?: UrlSlugReason }> {
  try {
    const res = await fetch(`${BASE}/space-url-slug-available?slug=${encodeURIComponent(slug)}`);
    if (!res.ok) return { available: false, reason: 'invalid_format' };
    return await res.json();
  } catch {
    return { available: false, reason: 'invalid_format' };
  }
}

/** Lädt den aktuellen URL-Antrag-Status für einen Raum (oder null). */
export async function fetchSpaceUrlRequest(spaceId: string): Promise<SpaceUrlRequest | null> {
  try {
    const res = await fetch(`${BASE}/space-url-request?space_id=${encodeURIComponent(spaceId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.request ?? null;
  } catch {
    return null;
  }
}

/** Reicht einen URL-Antrag ein. Server legt parallel ein Forgejo-Issue an. */
export async function submitSpaceUrlRequest(data: {
  space_id: string;
  gruender_id: string;
  slug_wish: string;
  impressum_name: string;
  impressum_address: string;
  impressum_contact: string;
  anmerkung?: string;
  version?: string;
  platform?: string;
}): Promise<{ ok: true; request_id: number; issue_number: number | null; html_url: string | null } | { ok: false; error: string; reason?: UrlSlugReason }> {
  try {
    const res = await fetch(`${BASE}/space-url-request`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(data),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json.error || `http_${res.status}`, reason: json.reason };
    }
    return { ok: true, request_id: json.request_id, issue_number: json.issue_number ?? null, html_url: json.html_url ?? null };
  } catch (e: any) {
    return { ok: false, error: 'network_error' };
  }
}

/**
 * 4.11: Bulk-Lookup für den is_child-Backfill. Liefert pro angefragter
 * aregolandId ein `true` (FSK 6/12 oder Verwalter eingetragen) oder `false`.
 * Bei Netzwerkfehlern leeres Map — Caller behandelt das wie „keine Treffer"
 * und versucht es bei nächstem App-Start erneut (Marker noch nicht gesetzt).
 *
 * Aufgabe 298: Der Aufrufer muss sich ausweisen — x-aregoland-id-Header +
 * ECDSA-Signatur über `is-child-lookup|<callerId>|<timestamp>`. Sonst gibt der
 * Server keinen Kind-Status mehr heraus (anonymes Massen-Abfragen ist zu).
 */
export async function lookupIsChild(
  callerId: string,
  signingKey: SigningKey,
  aregolandIds: string[],
): Promise<Record<string, boolean>> {
  if (!callerId || !Array.isArray(aregolandIds) || aregolandIds.length === 0) return {};
  try {
    const timestamp = Date.now();
    const canonical = `is-child-lookup|${callerId}|${timestamp}`;
    const signature = await signData(signingKey, canonical);
    const res = await fetch(`${BASE}/is-child/lookup`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': callerId },
      body: JSON.stringify({ aregolandIds, signature, timestamp }),
    });
    if (!res.ok) return {};
    const data = await res.json();
    if (data && typeof data === 'object') return data as Record<string, boolean>;
    return {};
  } catch {
    return {};
  }
}

/**
 * 366c: Empfänger-seitige `is_child`-Anreicherung nach einem E2E-Voll-Sync.
 * Seit der Hausstand verschlüsselt über `/space-sync` reist, kann der Server die
 * Mitglieder nicht mehr mit dem FSK-abgeleiteten `is_child`-Flag versehen (er
 * sieht nur Ciphertext). Stattdessen fragt der EMPFÄNGER die ihm ohnehin bekannten
 * Mitglieder-IDs des Hauses über den signierten `/is-child/lookup` ab und patcht
 * das Flag lokal — gleiche Quelle (FSK 6/12 ODER eingetragener Verwalter) wie der
 * frühere Server-Lookup, nur ID-Liste statt Klartext-Payload. Spiegelt den
 * einmaligen Backfill (App.tsx, 4.11), läuft aber pro Sync (neue Mitglieder).
 *
 * Liest/schreibt `aregoland_spaces` frisch (der Sync-Apply lief evtl. dazwischen).
 * Gibt `true` zurück, wenn mindestens ein Flag gesetzt wurde — der Aufrufer feuert
 * dann `notifySpacesChanged`. Fehlertolerant: bei Netz-/Datenfehler `false`.
 */
export async function enrichSpaceIsChild(
  spaceId: string,
  callerId: string,
  signingKey: SigningKey,
): Promise<boolean> {
  try {
    if (!spaceId || !callerId) return false;
    const raw = localStorage.getItem('aregoland_spaces');
    if (!raw) return false;
    const probe: any[] = JSON.parse(raw);
    const sp = Array.isArray(probe) ? probe.find((s) => s?.id === spaceId) : undefined;
    if (!sp || !Array.isArray(sp.members)) return false;
    const missing = sp.members
      .filter((m: any) => m && typeof m.aregolandId === 'string' && typeof m.is_child !== 'boolean')
      .map((m: any) => m.aregolandId as string);
    if (missing.length === 0) return false;
    const result = await lookupIsChild(callerId, signingKey, Array.from(new Set(missing)));
    if (!result || Object.keys(result).length === 0) return false;
    // Frisch nachladen — der Sync-Apply kann zwischenzeitlich geschrieben haben.
    const raw2 = localStorage.getItem('aregoland_spaces');
    const spaces2: any[] = raw2 ? JSON.parse(raw2) : probe;
    const sp2 = Array.isArray(spaces2) ? spaces2.find((s) => s?.id === spaceId) : undefined;
    if (!sp2 || !Array.isArray(sp2.members)) return false;
    let changed = false;
    for (const m of sp2.members) {
      if (
        m && typeof m.aregolandId === 'string' && typeof m.is_child !== 'boolean'
        && Object.prototype.hasOwnProperty.call(result, m.aregolandId)
      ) {
        m.is_child = !!result[m.aregolandId];
        changed = true;
      }
    }
    if (changed) localStorage.setItem('aregoland_spaces', JSON.stringify(spaces2));
    return changed;
  } catch {
    return false;
  }
}
