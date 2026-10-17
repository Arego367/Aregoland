/**
 * Öffentliche Space-Suche — API Client
 *
 * Kommuniziert mit dem Signaling-Server (POST/GET/DELETE /spaces).
 * Nginx proxied /spaces → 127.0.0.1:3001/spaces (wie /code).
 */

import { hausIdentity, hausSessionToken } from '@/app/lib/identities/haus-identity';
import { proofHeaders } from '@/app/lib/proof-headers';
import type { ShareableName } from "@/app/lib/shareable-name";
import { signData, type SigningKey } from '@/app/auth/crypto';
import { normalizeFskLevels, type FskLevel } from '@/app/auth/fsk';
import { getSessionToken } from '@/app/auth/session-token';
import { spaceBanNoticeFrom, type SpaceBanNotice } from '@/app/lib/space-bans';
import { loadAlId } from '@/app/auth/identity';
import { encryptSpaceSync } from '@/app/lib/space-sync-crypto';
import { encryptStringForRecipient, decryptStringFromSender } from '@/app/lib/cross-owner-crypto';
import { getLearnedIdentityKey, learnIdentityKeyFromPresence, learnSealCert } from '@/app/lib/learned-identity-keys';
import { getOwnSealCert } from '@/app/lib/device-seal-key';
import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { logDiag } from '@/app/lib/diagnostics';
// 1097: Der Toten-Merker. Nur der Merker — der Transport der Todesnachricht liegt
// in `space-death-sync.ts` und importiert seinerseits dieses Modul; `space-death.ts`
// selbst importiert nichts von hier, darum entsteht kein Import-Ring.
import { isSpaceDead } from '@/app/lib/space-death';
// 1291: Das eigene Pre-Key-Bündel reist mit der Beitritts-Anfrage und mit der
// Antwort darauf — ohne es haben zwei reine Haus-Mitglieder keinen Erstkontakt.
import { ownBundleOffer } from '@/app/lib/space-bundle-exchange';
import { loadLocalSignalBundle } from '@/app/lib/signal/local-bundle-mirror';
import { noteForcedSpaceAlIdNotice } from '@/app/lib/al-id-forced-notice';
import { noteSpaceAnchorFailure, clearSpaceAnchorFailure, type SpaceAnchorFailureReason } from '@/app/lib/space-anchor-failure';
import { writeLocal, placeLocal, readLocal, localKey } from "@/app/lib/local-store";
import { SPACES_KEY } from "@/app/lib/spaces-domain";
import { notifySpacesChanged } from "@/app/lib/spaces-events";

const BASE = (import.meta as any).env?.VITE_SIGNALING_HTTP_URL ?? '';

/**
 * 1273 Schritt D: Kopfzeilen mit dem Nachweis, WER hier fragt.
 *
 * Die Lese-Wege am Haus antworteten auf eine blanke Haus-Kennung. Seit 1273
 * verlangen sie den `x-session-token` (beim signierten WS-Login ausgestellt) und
 * geben nur noch dem etwas, der zum Haus gehört. Ohne Token bleibt die Anfrage
 * unverändert erlaubt — sie bekommt dann eben nichts; ein Abbruch hier wäre nur
 * eine zweite Stelle, die dasselbe entscheidet.
 */
function spaceReadHeaders(spaceId?: string): Record<string, string> {
  // 3301 (H1): a Haus read goes out as the identity that Haus knows me as.
  const token = spaceId ? hausSessionToken(spaceId) : getSessionToken();
  return token ? { 'x-session-token': token } : {};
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
  // 1140: Die ganze Stufen-MENGE des Hauses; `fsk` ist ihre Untergrenze. Fehlend
  // (Alt-Server) → der Client leitet die geschlossene Menge aus `fsk` ab.
  fsk_levels?: FskLevel[];
  // Aufgabe 359: Öffentliche, vom Server vergebene, unveränderliche AL-H-ID des
  // Hauses (Häuser-Zähler, getrennt von Personen). Kann null sein für Häuser,
  // die seit dem Deploy nicht erneut registriert/geheartbeatet wurden.
  al_id?: string | null;
  // Aufgabe 415: Beitritts-Anforderung des Hauses, damit der Anfragende VOR dem
  // Beitritt sieht, welche Angabe der Gründer verlangt. Fehlend (Alt-Eintrag vor
  // dem Deploy) → der Client behandelt es als 'displayName' (heutiges Verhalten).
  join_identity?: import('./spaces-domain').JoinIdentityRequirement;
  // 3299: set only when this house bans the asking person (over all his
  // profiles) — the row then shows the notice instead of „Beitreten".
  ban?: { banned_until: string | null; objection_contact: string | null };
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
  //
  // 1140: Der Client schickt hier bewusst KEINE Stufen-Menge (`fsk_levels`).
  // Er hat keine eigene — sie kommt vom Server, und sie zurückzumelden hieße
  // nur, einen eventuell veralteten Stand gegen die frische Freigabe zu halten.
  // Der Server nimmt das Feld an (für den Tag, an dem der Gründer im Antrag eine
  // Teilmenge wählt, Deckblatt 1156), und ohne es gilt schlicht die Freigabe.
  fsk: number;
  // Aufgabe 415: Beitritts-Anforderung ins Listing melden, damit der Anfragende
  // sie in der Suche sieht. Fehlend → der Server setzt 'displayName'.
  join_identity?: import('./spaces-domain').JoinIdentityRequirement;
}, auth: SpaceOwnerAuth): Promise<{ ok: boolean; al_id: string | null; fskLevels: FskLevel[] | null }> {
  try {
    // 1097: Ein geschlossenes Haus taucht nicht wieder im Verzeichnis auf.
    if (isSpaceDead(data.space_id)) return { ok: false, al_id: null, fskLevels: null };
    const timestamp = Date.now();
    const canonical = `register-space|${data.space_id}|${data.gruender_id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ ...data, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return { ok: false, al_id: null, fskLevels: null };
    // Aufgabe 359: Server liefert die öffentliche AL-H-ID des Hauses zurück.
    let al_id: string | null = null;
    // 1140: … und die Stufen-Menge, die er gespeichert hat. Der Kommentar im
    // Server sagte seit 524c „der Client übernimmt sie" — getan hat er es nie.
    let fskLevels: FskLevel[] | null = null;
    try {
      const json = await res.json();
      al_id = json?.al_id ?? null;
      fskLevels = normalizeFskLevels(json?.fsk_levels) ?? normalizeFskLevels(json?.fsk);
      // 1099d: Wurde die AL-H-ID zwangsgetauscht (2.1.19), reist der Grund in
      // DIESER Antwort mit — sie ist der einzige Kanal, den der Gründer für sein
      // Haus ohnehin regelmäßig anfragt, und er hat sie signiert. Hier
      // entgegengenommen und nicht am Aufrufer, weil beide Aufrufer (Heartbeat und
      // der Knopf in den Haus-Einstellungen) dieselbe Meldung bekommen sollen —
      // hinge sie am Aufrufer, fiele einer von beiden still durch.
      noteForcedSpaceAlIdNotice(data.space_id, data.name, json?.al_id_forced, al_id);
    } catch { /* ignore */ }
    return { ok: true, al_id, fskLevels };
  } catch {
    return { ok: false, al_id: null, fskLevels: null };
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
    // 404: the house is not listed (any more) — the goal "not in the directory"
    // holds, so that is a success, not a refusal.
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/**
 * 1153: Das Haus ist geschlossen — der Server soll alles Haus-Gebundene abbauen.
 *
 * Nicht dasselbe wie {@link unregisterPublicSpace}: das nimmt das Haus nur aus
 * der Suche, es lebt danach P2P weiter und behält Anker-Zeile und AL-H-ID (so
 * gewollt, 6.15 — eine Kennung muss einen Verzeichnis-Abgang samt Wiedereintritt
 * überstehen). Hier ist das Haus wirklich zu Ende: es folgt derselbe Abbau wie im
 * Pay- und im Erben-Tick, inklusive der AL-H-ID.
 *
 * Eigene kanonische Zeichenkette (`space-purge|…`), damit eine Unterschrift für
 * „nimm mich aus der Suche" nicht als „bau das Haus ab" zurückgespielt werden
 * kann.
 *
 * 2096: The answer is no longer a yes/no that gets discarded. The teardown is
 * held until it has arrived (`purgePending` in the death book, retried by
 * `flushSpacePurges`), so the caller has to tell three outcomes apart:
 *  - `done`: torn down now, or the server does not know the space (404). Both
 *    are the state we wanted.
 *  - `refused`: 403, the server holds somebody else as the founder. Asking again
 *    changes nothing, so the trying ends here.
 *  - `retry`: everything else (no network, clock skew, a server error). The
 *    teardown stays owed.
 */
export type SpacePurgeOutcome = 'done' | 'refused' | 'retry';

export async function purgeSpaceOnServer(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<SpacePurgeOutcome> {
  try {
    const timestamp = Date.now();
    const canonical = `space-purge|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/purge`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (res.ok || res.status === 404) return 'done';
    if (res.status === 403) return 'refused';
    return 'retry';
  } catch {
    return 'retry';
  }
}

// ── Externer CalDAV-ICS-Feed (Aufgabe 1161) ─────────────────────────────────
// Drittanbieter-Kalender-Apps (Apple, Google, Thunderbird) können einen
// öffentlichen Raum als read-only iCalendar abonnieren. Beim Aufklappen der
// Sektion LIEST fetchCaldavToken den Zustand (schreibt nie); der Toggle ruft
// enableCaldavToken auf, „Neu generieren" denselben Endpoint (Server vergibt
// frischen Token, alte URL geht ins 404), Toggle-off ruft disableCaldavToken.
// Die URL zum Reinkopieren in die Drittanbieter-App baut das UI selbst (siehe
// buildCaldavFeedUrl).

// 2944c #14: Der Server nimmt je Haus nur einen Zeitstempel an, der jünger ist
// als der zuletzt angenommene (Status, An, Aus teilen sich die Reihe). Zwei
// Aufträge in derselben Millisekunde bekämen sonst denselben → 409.
const lastCaldavTs = new Map<string, number>();
function nextCaldavTimestamp(spaceId: string): number {
  const ts = Math.max(Date.now(), (lastCaldavTs.get(spaceId) ?? 0) + 1);
  lastCaldavTs.set(spaceId, ts);
  return ts;
}

/**
 * Zustand des Feeds LESEN, ohne ihn zu erzeugen (Deckblatt 1182).
 *
 * Vorher wusste die Oberfläche nur, was in ihrem eigenen Sitzungs-Speicher
 * stand — der endet mit dem Tab. In jedem neuen Tab und auf jedem anderen
 * Gerät stand der Feed damit auf „aus", obwohl er lief und die alte Adresse
 * weiter auslieferte (S6). Nachfragen ging nicht: die einzige Adresse war
 * `enableCaldavToken`, und die legt bei fehlendem Token eins an.
 *
 * Rückgabe:
 *   { active, token } — geklärt: der Feed läuft (token gesetzt) oder nicht.
 *   null              — NICHT geklärt (Server nicht erreichbar, Nachweis
 *                       abgelehnt). Der Aufrufer darf daraus kein „aus"
 *                       machen, sondern muss sagen, dass er es nicht weiß.
 */
export async function fetchCaldavToken(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<{ active: boolean; token: string | null; public: boolean } | null> {
  try {
    const ts = nextCaldavTimestamp(spaceId);
    const canonical = `caldav-status|${spaceId}|${gruenderId}|${ts}`;
    const sig = await signData(auth.signingKey, canonical);
    // 2955cq: the proof in headers, not in the address.
    const params = new URLSearchParams({ gruender_id: gruenderId });
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token?${params}`, {
      headers: proofHeaders({ signature: sig, timestamp: ts, publicKeyJwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.ok !== true) return null;
    const token = typeof data.caldav_token === 'string' && data.caldav_token ? data.caldav_token : null;
    return { active: data.active === true && !!token, token, public: data.public !== false };
  } catch {
    return null;
  }
}

/**
 * Externen ICS-Feed aktivieren (idempotent — wenn schon vorhanden, kommt der
 * bestehende Token zurück). Mit `regenerate: true` immer einen frischen Token
 * vergeben — die alte URL bekommt danach 404.
 *
 * 2944c #14: Die Aktion (`keep`/`regenerate`) steht mit in der Signatur, damit
 * ein abgefangener Auftrag nicht zum Token-Tausch umgebaut werden kann; der
 * Server nimmt je Haus nur einen jüngeren Zeitstempel als den letzten an.
 */
export async function enableCaldavToken(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth, regenerate = false): Promise<string | null> {
  try {
    const timestamp = nextCaldavTimestamp(spaceId);
    const canonical = `caldav-enable|${spaceId}|${gruenderId}|${timestamp}|${regenerate ? 'regenerate' : 'keep'}`;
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
    const timestamp = nextCaldavTimestamp(spaceId);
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

    // 1057c: Der Server entscheidet die Alters-Obergrenze jetzt selbst und liest
    // sie am Konto-Anker — dafür muss er wissen, wer fragt. Der Session-Token ist
    // derselbe Ausweis wie bei `/space-sync` (ausgestellt beim signierten
    // WS-Login). Ohne ihn antwortet der Server 404 (2945ag: das Verzeichnis gibt
    // es nur in der App) und die Liste bleibt leer; `max_fsk` oben
    // ist seither nur noch der Filter-Wunsch der Oberfläche und kann die Grenze
    // ausschließlich verschärfen, nie lockern.
    const searchHeaders: Record<string, string> = {};
    const searchToken = getSessionToken();
    if (searchToken) searchHeaders['x-session-token'] = searchToken;

    const res = await fetch(url.toString(), { headers: searchHeaders });
    if (!res.ok) return [];
    const data = await res.json();
    const spaces = data.spaces ?? [];
    // 571 discover-Sonde: belegt „der Server beantwortet nur die öffentliche Suche
    // und speichert sie nicht" — nur Treffer-Zahl + ob ein Filter aktiv war, kein
    // Suchbegriff (der könnte verraten, wonach jemand sucht).
    logDiag(
      "discover",
      "public house search",
      `results=${spaces.length} filter=${params?.q ? "text" : params?.tag ? "tag" : "none"}`,
    );
    return spaces;
  } catch {
    return [];
  }
}

// ── 1617: Hier standen die Erben-Übergabe und der Server-Anker-Nachzug ──────
//
// Weg sind `fetchFounderDeletionStatus`, `acceptHeir`, `declineHeir`,
// `giveFounderAnchor`, `claimFounderAnchor` und `maybeClaimFounderAnchor` samt
// ihren Endpunkten (`/spaces/founder-deletion-status`, `heir-accept`,
// `heir-decline`, `founder-anchor` in beiden Modi). Aras (1617c): „nieder damit
// komplett und ein Button Gründer Übertragung beantragen."
//
// Der Anker wandert seitdem NUR über den freigegebenen Antrag — er wird auf dem
// Server geschwenkt (`moveFounderAnchor`), nicht von einem Gerät angefordert.
// Das ist der Punkt, nicht ein Umbau: `claim` war die offene Tür aus 1582, und
// `give` war die Selbst-Übergabe, die Aras ausdrücklich ersetzt hat.

/**
 * Spiegelt „was passiert, wenn der Gründer weg ist" auf den Server. Der Server
 * entscheidet das im Moment der Konto-Löschung und kennt die P2P-Haus-Daten
 * nicht — ohne diesen Aufruf bliebe seine Seite auf dem Standard stehen.
 */
export async function pushFounderGoneAction(
  spaceId: string, deviceId: string, action: 'transfer' | 'dissolve', auth: SpaceOwnerAuth,
): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `space-founder-gone-action|${spaceId}|${deviceId}|${action}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/founder-gone-action`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ device_id: deviceId, action, signature, timestamp, public_key_jwk: auth.publicKeyJwk }),
    });
    // 404 = der Server kennt das Haus nicht (keine Abo-Zeile) — dann gibt es dort
    // auch nichts zu entscheiden, das gilt als erledigt.
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

const GONE_ACTION_MIRROR_KEY = localKey("aregoland_space_gone_action_mirror", {
  stays: "transport",
  why: "Zuletzt an den Server gespiegelter Wert, damit nicht jeder Takt erneut sendet.",
});

/**
 * Spiegelt nur, wenn der Server-Stand vom lokalen abweicht — gemerkt wird der
 * zuletzt ERFOLGREICH gespiegelte Wert. Deckt damit auch den Fall ab, dass der
 * Aufruf beim Umstellen in der Oberfläche fehlschlug (offline, Server weg): der
 * nächste Takt holt ihn nach. Ohne den Merker würde jedes Haus bei jedem Takt
 * eine Signatur und einen Aufruf verbrennen.
 */
export async function maybeMirrorFounderGoneAction(
  spaceId: string, deviceId: string, action: 'transfer' | 'dissolve', auth: SpaceOwnerAuth,
): Promise<void> {
  let map: Record<string, string> = {};
  try { map = JSON.parse(readLocal(GONE_ACTION_MIRROR_KEY) ?? '{}'); } catch { map = {}; }
  if (map[spaceId] === action) return;
  if (!await pushFounderGoneAction(spaceId, deviceId, action, auth)) return;
  // 2912w: re-read after the await — another house's entry written meanwhile stays.
  let fresh: Record<string, string> = {};
  try { fresh = JSON.parse(readLocal(GONE_ACTION_MIRROR_KEY) ?? '{}'); } catch { fresh = {}; }
  fresh[spaceId] = action;
  writeLocal(GONE_ACTION_MIRROR_KEY, JSON.stringify(fresh));
}

/**
 * Alle einzigartigen Tags aus öffentlichen Spaces abrufen.
 * 2945ag: the directory answers only a proven app session — without the token
 * the server replies 404 like an unknown path, and this returns [].
 */
export async function fetchPublicTags(): Promise<string[]> {
  try {
    const res = await fetch(`${BASE}/spaces/tags`, { headers: spaceReadHeaders() });
    if (!res.ok) return [];
    const data = await res.json();
    return data.tags ?? [];
  } catch {
    return [];
  }
}

// ── Stiller Heartbeat (alle 3 Tage) ──────────────────────────────────────────

// { [spaceId]: lastHeartbeat ISO }
const HEARTBEAT_KEY = localKey("aregoland_space_heartbeats", {
  stays: "transport",
  why: "Zeitpunkt des letzten Haus-Lebenszeichens an den Server.",
});
const HEARTBEAT_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000; // 3 Tage

interface HeartbeatMap { [spaceId: string]: string }

function loadHeartbeats(): HeartbeatMap {
  try { return JSON.parse(readLocal(HEARTBEAT_KEY) ?? '{}'); } catch { return {}; }
}

function saveHeartbeats(map: HeartbeatMap) {
  writeLocal(HEARTBEAT_KEY, JSON.stringify(map));
}

/**
 * 2955fb: what the directory was last told about each house — a digest of the
 * listed fields. The 3-day throttle asked only „when", so a name, description
 * or tag changed after founding reached the search only at the next due
 * heartbeat (up to 3 days later, measured: tags never within the session). A
 * changed digest sends at once.
 */
const HEARTBEAT_LISTING_KEY = localKey("aregoland_space_heartbeat_listing", {
  stays: "transport",
  why: "Prüfsumme dessen, was das Verzeichnis zuletzt über das eigene Haus erfahren hat.",
});

function loadListingDigests(): HeartbeatMap {
  try { return JSON.parse(readLocal(HEARTBEAT_LISTING_KEY) ?? '{}'); } catch { return {}; }
}

/** Short, stable digest of the fields the directory lists (no content leaves the device through it). */
export function heartbeatListingDigest(data: {
  name: string; beschreibung: string; sprache: string; tags: string[]; fsk: number; join_identity?: string;
}): string {
  const text = JSON.stringify([data.name, data.beschreibung, data.sprache, [...data.tags].sort(), data.fsk, data.join_identity ?? '']);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + text.length.toString(36);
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
  // Aufgabe 415: Beitritts-Anforderung beim Heartbeat mit-aktualisieren, damit
  // eine geänderte Regel im Listing nachzieht (analog FSK).
  join_identity?: import('./spaces-domain').JoinIdentityRequirement;
}, auth: SpaceOwnerAuth): Promise<{ alId: string | null; fskLevels: FskLevel[] | null }> {
  const map = loadHeartbeats();
  const last = map[data.space_id];
  const digest = heartbeatListingDigest(data);
  // 2955fb: a changed listing goes out at once; an unchanged one keeps the 3-day rhythm.
  const listingUnchanged = loadListingDigests()[data.space_id] === digest;
  if (listingUnchanged && last && Date.now() - new Date(last).getTime() < HEARTBEAT_INTERVAL_MS) return { alId: null, fskLevels: null };

  const { ok, al_id, fskLevels } = await registerPublicSpace(data, auth);
  if (ok) {
    // 2912w: re-read after the await (parallel houses must not undo each other).
    const fresh = loadHeartbeats();
    fresh[data.space_id] = new Date().toISOString();
    saveHeartbeats(fresh);
    const digests = loadListingDigests();
    digests[data.space_id] = digest;
    writeLocal(HEARTBEAT_LISTING_KEY, JSON.stringify(digests));
  }
  // Aufgabe 359: AL-H-ID zurückgeben, damit der Aufrufer sie lokal halten kann.
  // 1140: dazu die Stufen-Menge, die der Server gespeichert hat.
  return ok ? { alId: al_id, fskLevels } : { alId: null, fskLevels: null };
}

// ── Beitrittsanfragen ────────────────────────────────────────────────────────

export interface JoinRequest {
  id: number;
  user_id: string;
  user_name: string;
  space_id: string;
  gruender_id: string;
  // 1220: `'pending'` = wartet auf die Entscheidung des Gründers.
  // `'answered'` = entschieden, aber die Antwort liegt noch beim Haus und
  // wartet darauf, dass das Gerät des Antragstellers sie abholt. Mit der
  // Quittung verschwindet die Zeile — und damit der Eintrag in der Liste.
  status: string;
  // 1220: Die getroffene Entscheidung, solange sie noch nicht abgeholt ist.
  // Nur bei `status === 'answered'` gesetzt.
  response_action?: 'approve' | 'reject' | null;
  erstellt_am: string;
  // 366u: verschlüsselter Namens-Blob (`enc:pw1:`). Bei neuen Anfragen liegt der
  // Name hier statt in `user_name`; `fetchJoinRequests` entsiegelt ihn in
  // `user_name` zurück, sodass der Aufrufer ihn wie gewohnt liest.
  sealed?: string | null;
  // Aufgabe 415: Art und Prüfgrad des im `sealed`-Blob mitgereisten Namens.
  // `name_kind`: 'displayName' (Anzeigename/Spitzname) oder 'fullName' (vom
  // Anfragenden für dieses Haus selbst eingetippter voller Name).
  // `name_verification`: 'self' (selbst angegeben, heute immer so) — vorbereitet
  // für 'eudi' (per EUDI-Wallet signiert/geprüft, später). Beide stecken im
  // verschlüsselten Blob, NICHT im Server-Klartext; `fetchJoinRequests` füllt sie.
  name_kind?: 'displayName' | 'fullName';
  name_verification?: 'self' | 'eudi';
  // 1291: Das Pre-Key-Bündel des Anfragenden, so wie es der Server opak
  // weitergereicht hat. UNGEPRÜFT — geprüft wird es gegen `user_id` DIESER Zeile
  // (`learnPeerBundleOffer`), erst dann darf es etwas bewirken (**S17**).
  user_bundle?: unknown;
  /**
   * 3329az: the server says this only to a founder who is the requester's own
   * guardian — the request came over the guardian path (his consent, or his
   * own invite code, 3329au). His device then takes his child in by itself.
   */
  guardian_path?: boolean;
  // 2952c: the requester's identity key and seal certificate as the server
  // passed them on — UNCHECKED; `fetchJoinRequests` learns them only through
  // the fingerprint check and `verifySealCert` against `user_id`.
  user_public_key_jwk?: unknown;
  user_seal_cert?: unknown;
  // 1101a: Öffentliche AL-ID des Anfragenden — die einzige Kennung, die der
  // Gründer zu sehen bekommt (die Geräte-ID steht nirgends mehr in der
  // Oberfläche). Sie steckt im verschlüsselten `sealed`-Blob, NICHT im
  // Server-Klartext: der Server soll auch hier nicht mitschreiben, wer sich für
  // wen interessiert (S2). Fehlt sie (Gründer-Schlüssel noch nicht gelernt →
  // kein Blob, oder Konto ohne vergebene AL-ID), zeigt die Oberfläche keine
  // Kennung — auf die Geräte-ID fällt sie NIE zurück.
  al_id?: string;
  /**
   * 3382af: the role the founder chose on the invite code this request came
   * with („Einladen als: Admin"), read by the server from the founder's own
   * code row. `null`/absent = guest. See {@link joinRequestRole}.
   */
  invite_role?: string | null;
}

/** 3382af: the role a request is taken in with — admin only when its invite said so, else guest. */
export function joinRequestRole(row: Pick<JoinRequest, 'invite_role'>): 'admin' | 'guest' {
  return row.invite_role === 'admin' ? 'admin' : 'guest';
}

/**
 * Beitrittsanfrage senden.
 *
 * 374 (Punkt 1, Grundsatz „Server nur Ciphertext"): Der eigene Anzeige-Name
 * reist NIE mehr im Klartext durch den Server. Die Anfrage geht namenlos raus
 * (`user_name: ''`). Zwei Wege, wie der Gründer den Namen bekommt:
 *   1. Ist der Identitäts-Schlüssel des Gründers live gelernt (beide schon mal
 *      gleichzeitig online gewesen, learned-identity-keys, self-zertifizierend),
 *      sealen wir den Namen für ihn (`enc:pw1:`/ECIES) — der Server sieht nur
 *      Ciphertext.
 *   2. Sonst reist die Anfrage namenlos, und der Gründer sieht nur die Kennung
 *      — KEIN Klartext-Rückfall. (Bis zum Wegfall des öffentlichen Verzeichnisses
 *      schlug er den Namen dort nach.)
 */
// Aufgabe 415: Nur die vier Server-Felder durchreichen. `name_kind`/
// `name_verification` sind reine Client-Metadaten und stecken (verschlüsselt) im
// `sealed`-Blob — sie sollen NICHT im Server-Klartext landen (sonst läse der
// Server mit, ob eine Klarnamen-Anfrage lief).
function stripJoinMeta(d: { user_id: string; user_name: string; space_id: string; gruender_id: string }) {
  return { user_id: d.user_id, user_name: d.user_name, space_id: d.space_id, gruender_id: d.gruender_id };
}

/**
 * Der für den Gründer verschlossene Namens-/Kennungs-Blob einer Beitrittsanfrage
 * (`enc:pw1:`). Herausgelöst aus {@link sendJoinRequest}, weil ihn seit 1129a ein
 * zweiter Weg braucht: Ein Kind unter FSK 12 stellt die Anfrage nicht selbst —
 * sein Verwalter tut es (`/child-settings/approve-space-join`) und reicht diesen
 * Blob unverändert durch. Er wird also auf dem KIND-Gerät gebaut (nur dort liegen
 * Name und AL-ID), reist verschlossen über den Verwalter und ist am Ende allein
 * für den Gründer lesbar.
 *
 * 415: Name + Art + Prüfgrad gemeinsam sealen. `displayName` bleibt als Schlüssel
 * erhalten (Rückwärts-Kompat: Alt-Gründer lesen ihn weiter).
 * 1101a: Die eigene AL-ID gehört in den Blob, auch wenn gar kein Name mitreist.
 * Sie ist kein Name, sondern die Kennung, die der Gründer in der Anfrage-Liste
 * sieht — vorher stand dort die rohe Geräte-ID.
 *
 * Leerer String, wenn nichts zu sealen ist oder der Schlüssel des Gründers noch
 * nicht gelernt wurde — der Gründer sieht dann nur die Kennung.
 */
export async function buildJoinSealed(data: {
  user_name: string;
  gruender_id: string;
  name_kind?: 'none' | 'displayName' | 'fullName';
  name_verification?: 'self' | 'eudi';
}): Promise<string> {
  const kind = data.name_kind ?? 'displayName';
  const verification = data.name_verification ?? 'self';
  const ownAlId = loadAlId();
  const sealName = kind !== 'none' && !!data.user_name;
  if (!sealName && !ownAlId) return '';
  const founderPubkey = getLearnedIdentityKey(data.gruender_id);
  if (!founderPubkey) return '';
  try {
    return await encryptStringForRecipient(
      data.gruender_id, founderPubkey,
      JSON.stringify({
        ...(sealName ? { displayName: data.user_name, name_kind: kind, name_verification: verification } : {}),
        ...(ownAlId ? { al_id: ownAlId } : {}),
      }),
    );
  } catch {
    return ''; // Sealen fehlgeschlagen → namenlos; der Gründer sieht nur die Kennung.
  }
}

/**
 * 2957ac: What an invite code seals (`enc:sc1:`, only the code holder opens it):
 * the house name, the founder's name, and the inviting device's public identity
 * key. The key is what {@link buildJoinSealed} needs to seal the joiner's name
 * and AL-ID for the founder. Without it, a fresh account joining by code had
 * never met the founder live, sealed nothing, and the founder saw „Unbekannt"
 * although the join dialog promised to hand the name over. The key is public
 * and self-certifying (its fingerprint is the device id), so carrying it costs
 * nothing; the server still sees only ciphertext.
 */
export function inviteSealedContent(spaceName: string, founderName: string, founderKey?: JsonWebKey | null): string {
  return JSON.stringify({ spaceName, founderName, ...(founderKey ? { founderKey } : {}) });
}

/**
 * 2957ac: Redeem side of {@link inviteSealedContent} — learns the founder's key
 * only when it self-certifies for the `founderId` the join request will go to
 * (`learnIdentityKeyFromPresence`); a key for anybody else is dropped. Old codes
 * carry no key: nothing is learned and the join runs as before.
 */
export async function learnFounderKeyFromInvite(founderId: unknown, founderKey: unknown): Promise<boolean> {
  if (typeof founderId !== 'string' || !founderId) return false;
  if (!founderKey || typeof founderKey !== 'object' || Array.isArray(founderKey)) return false;
  try {
    return await learnIdentityKeyFromPresence(founderId, founderKey as JsonWebKey);
  } catch {
    return false;
  }
}

/**
 * Warum eine Beitrittsanfrage nicht durchkam. Jeder Grund hat einen eigenen
 * Satz in der Oberfläche — welcher davon der Mensch selbst auflösen kann und
 * welcher bei uns liegt, steht dort (**P14**, `0 App Module.md` 0.1.56).
 */
export type JoinRequestResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'space_closed'    // das Haus ist geschlossen
        | 'needs_guardian'  // erst muss der Verwalter zustimmen
        | 'no_guardian'     // es gibt keinen Verwalter, der zustimmen könnte
        | 'declined'        // das Haus nimmt die Anfrage nicht an
        | 'identity'        // das Gerät konnte sich nicht ausweisen
        | 'offline'         // die Anfrage ist gar nicht erst rausgegangen
        | 'banned'          // 3299: the house banned this person — `notice` says until when and where objections go
        | 'server';         // liegt an uns
      code?: string;
      notice?: SpaceBanNotice;
    };

export async function sendJoinRequest(data: {
  user_id: string;
  user_name: string;
  space_id: string;
  gruender_id: string;
  // Aufgabe 415: Art des mitgereisten Namens. 'none' → gar kein Name (anonym,
  // nur die Geräte-ID); 'displayName' → Anzeigename (Default, heutiges
  // Verhalten); 'fullName' → vom Anfragenden eingetippter voller Name.
  name_kind?: 'none' | 'displayName' | 'fullName';
  // Aufgabe 415: Prüfgrad. Heute immer 'self' (selbst angegeben). 'eudi' ist für
  // die spätere geprüfte Variante reserviert.
  name_verification?: 'self' | 'eudi';
  /**
   * The invite code the join started from (code or QR). Travels as
   * `invite_code` in the JSON body so the server can consume a single-use
   * invite at this moment; it is NOT part of the signed canonical.
   */
  inviteCode?: string;
}, auth: {
  signingKey: SigningKey;
  publicKeyJwk: JsonWebKey;
}): Promise<JoinRequestResult> {
  try {
    // 1097: In ein geschlossenes Haus tritt niemand mehr ein. Greift auch, wenn
    // jemand einen alten Einladungs-Code oder QR einlöst, der noch herumliegt.
    if (isSpaceDead(data.space_id)) return { ok: false, reason: 'space_closed' };
    // Namenlos als Basis — der Name reist nie im Server-Klartext. Bei
    // Anforderung 'none' bleibt es dabei (der Gründer wollte keinen Namen).
    const sealed = await buildJoinSealed(data);
    // Aufgabe 1157: Eigentümer-Nachweis über die eigene Kennung, gleiche Bauart
    // wie beim Antworten (185e). Ohne ihn legte jeder, der eine fremde Kennung
    // kennt, in deren Namen eine Anfrage an ein erfundenes Haus an und trug sich
    // selbst als Gründer ein — und durfte sie dann als „Adressat" beantworten.
    // Signiert werden alle drei Felder, damit auch der Adressat feststeht.
    const timestamp = Date.now();
    const canonical = `join-request|${data.user_id}|${data.space_id}|${data.gruender_id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    // 1291: Das eigene Bündel beilegen. Es ist öffentliches Schlüssel-Material
    // und beweist sich selbst — der Gründer prüft es gegen die `user_id` SEINER
    // Zeile, nicht gegen etwas, das hier danebensteht (**S17**). Fehlt es
    // (Fingerabdruck-Konto ohne Geste), bleibt das Feld weg und der Erstkontakt
    // läuft wie bisher über die Meta-Leitung.
    const ownBundle = ownBundleOffer(
      { deviceId: data.user_id, publicKeyJwk: auth.publicKeyJwk },
      loadLocalSignalBundle(data.user_id),
    );
    // 2952c: on a keystore/passkey device the seal certificate goes along, so
    // the founder seals the answer to the key this device can open.
    // 3301 (H2b): never under a profile's id — its key is a software key that
    // needs none, and the page's cert there would link the two.
    const ownSealCert = furtherIdentityOfDevice(data.user_id) ? null : getOwnSealCert();
    const body = JSON.stringify({
      ...stripJoinMeta(data), user_name: '', ...(sealed ? { sealed } : {}),
      signature, timestamp, user_public_key_jwk: auth.publicKeyJwk,
      ...(ownSealCert ? { user_seal_cert: ownSealCert } : {}),
      ...(ownBundle ? { user_bundle: ownBundle } : {}),
      ...(data.inviteCode ? { invite_code: data.inviteCode } : {}),
    });
    // 1057c: Der Server weist eine Beitrittsanfrage ab, wenn die Stufe des
    // Anfragenden die des Hauses nicht erreicht. Er prüft die `user_id` aus dem
    // Body und — wenn ein Ausweis vorliegt — zusätzlich die Token-Identität, damit
    // ein angemeldetes Konto sich nicht hinter einer fremden ID versteckt.
    const joinToken = hausSessionToken(data.space_id); // 3301 (H1)
    const res = await fetch(`${BASE}/join-request`, {
      method: 'POST',
      headers: joinToken ? { ...JSON_HEADERS, 'x-session-token': joinToken } : JSON_HEADERS,
      body,
    });
    if (res.ok) return { ok: true };
    // Der Server SAGT, warum er ablehnt — bis hierher fiel das weg, und der
    // Anfragende bekam „konnte nicht gesendet werden. Bitte versuche es erneut",
    // also einen Rat, der bei jedem dieser Gründe ins Leere läuft. Ein „geht
    // nicht" ohne Grund ist keine Antwort (**P14**), darum reicht der Aufruf den
    // Grund nach oben durch.
    const fehler = await res.json().catch(() => ({})) as { error?: string };
    // 3299 (Aras 3217 Q113): a ban is SAID — the fact, its end, the house's
    // contact for objections. It no longer hides behind „declined".
    if (res.status === 403 && fehler.error === 'space_banned') {
      return { ok: false, reason: 'banned', notice: spaceBanNoticeFrom(fehler) ?? { bannedUntil: null, objectionContact: null } };
    }
    if (fehler.error === 'join_needs_guardian') return { ok: false, reason: 'needs_guardian' };
    if (fehler.error === 'join_no_guardian') return { ok: false, reason: 'no_guardian' };
    // Die Stufen-Absage (`fsk_zu_niedrig`) nennt der Server bewusst nicht beim
    // Namen — weder dem Betroffenen („du bist zu jung") noch dem Gründer (R4).
    // Das gilt hier weiter: sie fällt mit der Sperre in EINE Absage, die sagt,
    // dass das Haus nicht aufmacht, und nichts über die Person verrät.
    if (res.status === 403) return { ok: false, reason: 'declined' };
    if (res.status === 401) return { ok: false, reason: 'identity' };
    return { ok: false, reason: 'server', code: String(res.status) };
  } catch {
    // Kein Netz (oder abgebrochen) — das ist kein Nein des Hauses.
    return { ok: false, reason: 'offline' };
  }
}

/**
 * Ausstehende Anfragen für einen Gründer abrufen.
 *
 * Aufgabe 185e: Eigentümer-Nachweis. Der Server gibt die offenen Anfragen (inkl.
 * Nutzer-ID + Anzeigename der Anfragenden) nur noch gegen eine Signatur des
 * Gründers heraus — sonst läse jeder, der die Gründer-ID kennt, mit. Signatur
 * über `join-requests|<gruenderId>|<ts>`, mitgeschickt in den Headern
 * x-aregoland-signature/-timestamp/-pubkey (2955cq, `proofHeaders`) — nie in
 * der Adresse.
 */
export async function fetchJoinRequests(
  gruenderId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  openingKey?: JsonWebKey,
): Promise<JoinRequest[] | null> {
  try {
    const ts = Date.now();
    const canonical = `join-requests|${gruenderId}|${ts}`;
    const sig = await signData(signingKey, canonical);
    // 2955cq: the proof in headers, not in the address.
    const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(gruenderId)}`, {
      headers: proofHeaders({ signature: sig, timestamp: ts, publicKeyJwk }),
    });
    // null = "could not ask", never the same as "no requests" ([]).
    if (!res.ok) return null;
    const data = await res.json();
    const requests: JoinRequest[] = data.requests ?? [];
    // 2952c: learn the requester's key (fingerprint must be `user_id`) and then
    // its seal certificate (signature checked inside) — before the answer is
    // sealed (`respondJoinRequest` → `encryptStringForRecipient`).
    for (const r of requests) {
      const jwk = r.user_public_key_jwk;
      if (!r.user_id || !jwk || typeof jwk !== 'object') continue;
      if (!(await learnIdentityKeyFromPresence(r.user_id, jwk as JsonWebKey))) continue;
      if (r.user_seal_cert) await learnSealCert(r.user_id, jwk as JsonWebKey, r.user_seal_cert);
    }
    // 366u/374: verschlüsselte Namen entsiegeln — der Gründer ist der Empfänger.
    // Alt-Anfragen ohne `sealed` tragen den Namen weiter im `user_name`-Klartext.
    if (openingKey) {
      for (const r of requests) {
        if (typeof r.sealed === 'string' && r.sealed) {
          try {
            const json = await decryptStringFromSender(openingKey, gruenderId, r.sealed);
            const parsed = JSON.parse(json) as { displayName?: unknown; name_kind?: unknown; name_verification?: unknown; al_id?: unknown };
            if (typeof parsed.displayName === 'string' && parsed.displayName) r.user_name = parsed.displayName;
            // Aufgabe 415: Art + Prüfgrad mitlesen, damit die Gründer-UI „voller
            // Name (selbst angegeben)" o.ä. kennzeichnen kann.
            if (parsed.name_kind === 'displayName' || parsed.name_kind === 'fullName') r.name_kind = parsed.name_kind;
            if (parsed.name_verification === 'self' || parsed.name_verification === 'eudi') r.name_verification = parsed.name_verification;
            // 1101a: Die AL-ID des Anfragenden — was die Anfrage-Liste als
            // Kennung zeigt. Deckel wie im Roster (`MAX_AL_ID_LENGTH`), damit
            // ein Fremd-Client die Liste nicht mit einer Endlos-„Kennung"
            // sprengt.
            if (typeof parsed.al_id === 'string' && parsed.al_id.trim() && parsed.al_id.trim().length <= 64) {
              r.al_id = parsed.al_id.trim();
            }
          } catch { /* Blob unlesbar → namenlos, die Oberfläche zeigt die Kennung */ }
        }
      }
    }
    // 374 (Punkt 1): Namenlose Anfragen (kein `sealed`, Schlüssel des Gründers war
    // beim Senden noch nicht gelernt) bleiben namenlos — die Oberfläche zeigt die
    // Kennung. Das Nachschlagen im öffentlichen Verzeichnis ist mit ihm entfallen.
    return requests;
  } catch {
    return null;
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

    // 374 (Punkt 1): Haus-Name, Beschreibung und Gründer-Name reisen NIE im
    // Server-Klartext. Ist der Identitäts-Schlüssel des Anfragenden live gelernt
    // (learned-identity-keys, self-zertifizierend), sealen wir sie für ihn
    // (`enc:pw1:`/ECIES) — der Server sieht nur Ciphertext. Sonst geht die Antwort
    // namenlos raus; der Anfragende kennt den Haus-Namen ohnehin lokal (er hat die
    // Anfrage gestellt), den Gründer-Namen bringt der verschlüsselte Voll-Sync.
    // Beim ABLEHNEN gibt es keine Namen zu schützen (nur action), darum nur beim
    // Annehmen sealen.
    // 1291: Die Gegenrichtung. Sie reist AUCH bei einer Absage mit — das kostet
    // nichts und verrät nichts (öffentliches, selbst-beweisendes Material), und
    // wer abgelehnt wurde, fragt oft noch einmal an.
    const ownBundle = ownBundleOffer(
      { deviceId: data.gruender_id, publicKeyJwk: auth.publicKeyJwk },
      loadLocalSignalBundle(data.gruender_id),
    );
    // 2912w: an explicit whitelist instead of `...data` — a reject used to carry
    // the house name in clear, and the template went in clear on approve (the
    // requester never reads it from the answer). Names only travel sealed.
    let payload: Record<string, unknown> = {
      user_id: data.user_id, space_id: data.space_id, gruender_id: data.gruender_id, action: data.action,
      signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk,
      ...(ownBundle ? { gruender_bundle: ownBundle } : {}),
    };
    if (data.action === 'approve') {
      // Namenlose Basis — kein Klartext-Name über den Server.
      payload = { ...payload, space_name: '', space_description: '', gruender_name: '' };
      const requesterPubkey = getLearnedIdentityKey(data.user_id);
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
          payload = { ...payload, sealed };
        } catch { /* Sealen fehlgeschlagen → namenlos; der Gründer-Name kommt mit dem Voll-Sync */ }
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

// ── Einladungscodes (Card 6.14) ──────────────────────────────────────────────
//
// Eigentümer-Nachweis (1137): Die drei SCHREIBENDEN Invite-Endpoints prüften
// vorher gar nichts — der Absender behauptete im Body einfach, wer er ist. Wer
// eine Haus-Kennung kannte, legte Codes mit sich als `founderId` an (die
// Beitrittsanfrage des Einlösers ging dann an ihn); wer einen Code kannte,
// löschte ihn für alle; und der Heartbeat hielt fremde Codes beliebig lange am
// Leben. Jetzt signiert der Aufrufer wie bei der öffentlichen Raum-Suche
// (`SpaceOwnerAuth`, ±5 min), der Server prüft via `verifyIdentityOwnership`.
//
// Bewiesen wird die eigene ID, NICHT die Zugehörigkeit zum Haus: `founderId` ist
// immer die Geräte-ID des Aufrufers — beim Gründer wie bei einem Admin mit dem
// Recht `inviteMembers`. Der Server kennt keine Rollen; ein Gründer-Zwang nähme
// dem Admin sein gebautes Recht. Begründung in Card 6.14.
// `GET /invite/:code` braucht seit 2945t einen bewiesenen Aufrufer
// (`x-session-token`) und antwortet nur einem Konto, dessen Stufe das Haus
// zulässt; es läuft weiterhin direkt in `SpacesScreen.redeemInviteCode`.

/**
 * Einladungscode in der Server-Registry anlegen. `signature`/`timestamp` gehören
 * zu EINEM Aufruf, nicht zu einem Code — der Aufrufer signiert einmal und darf
 * damit die Kollisions-Schleife durchprobieren (Server antwortet 409 `code_taken`).
 * Der Code steht bewusst nicht im Signier-String: sonst verlangte jeder Versuch
 * bei Touch-Konten einen eigenen Fingerabdruck.
 */
export async function postInviteCode(data: {
  spaceId: string;
  founderId: string;
  role: string;
  expiresAt: string | null;
  singleUse: boolean;
  code: string;
  sealed: string;
  joinIdentity: import('./spaces-domain').JoinIdentityRequirement;
}, auth: SpaceOwnerAuth, signed: { signature: string; timestamp: number }): Promise<{ ok: boolean; status: number; code?: string; error?: string }> {
  try {
    const res = await fetch(`${BASE}/invite`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        ...data,
        // 366u: Klartext-Namen reisen leer mit — der Server sieht nur `sealed`.
        spaceName: '',
        founderName: '',
        signature: signed.signature,
        timestamp: signed.timestamp,
        founder_public_key_jwk: auth.publicKeyJwk,
      }),
    });
    if (!res.ok) {
      // 1133i: Der Grund der Ablehnung muss beim Aufrufer ankommen. Bei
      // `qr_only` (Haus unter FSK 16) ist die Antwort kein Fehler, sondern eine
      // Anweisung: statt des Kurzcodes den Vor-Ort-QR ausstellen.
      let error: string | undefined;
      try {
        const body = (await res.json()) as { error?: unknown };
        if (typeof body?.error === 'string') error = body.error;
      } catch { /* Antwort ohne JSON-Körper */ }
      return { ok: false, status: res.status, error };
    }
    const json = await res.json();
    return { ok: true, status: res.status, code: typeof json?.code === 'string' ? json.code : undefined };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Kanonischer Signier-String für `postInviteCode` — Spiegelbild des Servers. */
export function inviteCreateCanonical(spaceId: string, founderId: string, timestamp: number): string {
  return `invite-create|${spaceId}|${founderId}|${timestamp}`;
}

/**
 * Eigenen Einladungscode zurücknehmen. Der Server löscht nur, wenn die
 * nachgewiesene ID die `founder_id` der Code-Zeile ist (sonst 403). Heute ohne
 * Knopf in der Oberfläche — „Neu generieren" legt einen weiteren Code an und
 * lässt den alten auslaufen; der Helfer liegt hier, damit der Signier-String
 * nicht später an einer neuen Stelle von Hand nachgebaut wird.
 */
export async function revokeInviteCode(code: string, founderId: string, auth: SpaceOwnerAuth): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `invite-delete|${code}|${founderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, {
      method: 'DELETE',
      headers: JSON_HEADERS,
      body: JSON.stringify({ founderId, signature, timestamp, founder_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Lebenszeichen für alle eigenen Einladungscodes. Bleibt es aus, fallen sie nach
 * 3 Tagen aus der Nachschlage-Abfrage — bei einem Code ohne Ablaufdatum ist das
 * die einzige Bremse, darum darf sie nur der Aussteller selbst nachstellen.
 *
 * 3359: `'below-level'` — the server refused it because the account is below
 * the level that makes invite codes (`space:create`, 403 `fsk_zu_niedrig`).
 * That is an answer, not a failure: there is nothing of this account to keep
 * alive, and asking again at the next start only puts a 403 in the diagnosis.
 */
export type InviteHeartbeatOutcome = 'ok' | 'below-level' | 'failed';

export async function sendInviteHeartbeat(founderId: string, auth: SpaceOwnerAuth): Promise<InviteHeartbeatOutcome> {
  try {
    const timestamp = Date.now();
    const canonical = `invite-heartbeat|${founderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/invite/heartbeat`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ founderId, signature, timestamp, founder_public_key_jwk: auth.publicKeyJwk }),
    });
    if (res.ok) return 'ok';
    if (res.status === 403) {
      const err = await res.json().catch(() => null) as { error?: unknown } | null;
      if (err?.error === 'fsk_zu_niedrig') return 'below-level';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

// ── Lokale Beitrittsanfragen-Speicherung ─────────────────────────────────────

const PENDING_REQUESTS_KEY = localKey("aregoland_pending_join_requests", {
  stays: "transport",
  why: "Beleg, dass DIESES Gerät selbst angefragt hat; der Server führt die Anfrage.",
});

export interface PendingJoinRequest {
  space_id: string;
  space_name: string;
  gruender_id: string;
  sent_at: string;
  // 1220: Der Server hat gesagt, dass diese Anfrage beim Haus nicht mehr offen
  // ist (ISO-Zeitpunkt der Auskunft). Die Marke bleibt trotzdem LIEGEN: sie ist
  // seit 1157 der Beleg, dass wir selbst gefragt haben — nähme man sie weg,
  // liefe eine Zusage, die doch noch eintrifft, in den Empfangs-Riegel und wäre
  // endgültig verloren. Nur die Anzeige wechselt: aus dem Abzeichen „Angefragt"
  // wird der Grund plus der Beitreten-Knopf (**P14**).
  closed_at?: string;
}

/**
 * 2158t — read THROUGH the door (`readLocal`), not past it. The mark records
 * that this device itself asked — it unlocks nothing it has not been granted
 * (the 1409z reason for reading past the shelf does not apply). A mark the full
 * store only shelved is a real request: the server holds it, and a yes to it
 * arrives. Read raw, the guardian-yes path under a full store removed the wish
 * (read through the shelf) and wrote this mark to the shelf only — the device
 * then held neither anchor, and the founder's answer and first sync were
 * refused (`use-inbox-listener.ts`, `hasOwnJoinIntent`).
 */
export function loadPendingRequests(): PendingJoinRequest[] {
  try {
    const parsed: unknown = JSON.parse(readLocal(PENDING_REQUESTS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed as PendingJoinRequest[] : [];
  } catch { return []; }
}

export function savePendingRequest(req: PendingJoinRequest) {
  const list = loadPendingRequests().filter(r => r.space_id !== req.space_id);
  list.push(req);
  writeLocal(PENDING_REQUESTS_KEY, JSON.stringify(list));
}

export function removePendingRequest(spaceId: string) {
  const list = loadPendingRequests().filter(r => r.space_id !== spaceId);
  writeLocal(PENDING_REQUESTS_KEY, JSON.stringify(list));
}

/**
 * 2117 — The house of an approved join goes onto this device FIRST. The caller
 * removes the request mark, acknowledges the answer (after which the server
 * drops its copy) and tells the person only when this returns `true`.
 *
 * Until 2117 the house was written, the answer ignored, and all three followed
 * anyway: on a full device the spaces pot (one of the largest keys) did not
 * take the new house, the server's copy was acknowledged away, and the person
 * read „angenommen“ for a house that was nowhere (**P16**).
 *
 * `false` = the house lies nowhere. Nothing may be settled then: the answer
 * stays with the server and comes again on the next fetch, and the full device
 * is shown where the houses are (`SPACES_STORAGE_KEYS`, **P14**). `shelved`
 * counts as held — the pot is read through {@link readLocal}, so the next
 * delivery finds the house there as well, and the shelf survives a restart.
 *
 * `build` is only called when the house is not here yet. A house that is
 * already here is held.
 */
export function storeApprovedSpace(spaceId: string, build: () => object | null): boolean {
  // A pot that is not valid JSON, or not an array, must not throw out of
  // here: the caller would then treat the house as held and settle an answer
  // for a house that lies nowhere (the 2117 case on the throwing path).
  // `false` keeps the answer with the server; nothing is overwritten.
  try {
    const parsed: unknown = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
    if (!Array.isArray(parsed)) {
      console.warn('[2945] storeApprovedSpace: spaces pot is not a list — house not stored');
      return false;
    }
    const existing: unknown[] = parsed;
    if (existing.some((s) => (s as { id?: unknown })?.id === spaceId)) return true;
    const space = build();
    if (!space) return true;
    existing.push(space);
    return placeLocal(SPACES_KEY, JSON.stringify(existing)) !== "nowhere";
  } catch (err) {
    console.warn('[2945] storeApprovedSpace failed — house not stored', err);
    return false;
  }
}

/**
 * 1220 — Eine Antwort des Gründers, die beim Haus auf uns gewartet hat.
 *
 * Genau die Felder, die der Server tragen darf: die Entscheidung, wer sie
 * getroffen hat, und der für UNS verschlüsselte Blob. Haus-Name, Beschreibung
 * und Gründer-Name stehen nur in `sealed` — im Klartext hat der Server sie nie
 * gesehen (**S1**, 366u).
 */
export interface WaitingJoinResponse {
  space_id: string;
  action: 'approve' | 'reject';
  gruender_id: string;
  sealed?: string;
  // 1291: Das Pre-Key-Bündel des Antwortenden — ungeprüft, wie alles hier.
  gruender_bundle?: unknown;
}

/**
 * 1220 — Den eigenen Anfrage-Stand beim Server nachlesen.
 *
 * Zwei Dinge in einer Frage: welche eigenen Anfragen noch OFFEN sind, und welche
 * ANTWORTEN beim Haus auf dieses Gerät warten. Die Antwort wird nicht mehr genau
 * einmal zugestellt (das war der Fehler, den 1220 zumacht) — sie bleibt liegen,
 * bis sie abgeholt und quittiert ist.
 *
 * Eigentümer-Nachweis wie überall (185e/374): ohne ihn läse jeder, der eine
 * Kennung kennt, mit, in welche Häuser dieser Mensch gerade will.
 *
 * Rückgabe `null` heißt „nicht erfahren" (kein Netz, Nachweis abgelehnt, Antwort
 * unbrauchbar) — NICHT „nichts da". Der Unterschied ist der ganze Punkt: eine
 * abgerissene Verbindung darf keine wartende Anfrage für beendet erklären
 * (**S10** sinngemäß — keine Antwort ist kein Ergebnis).
 */
export async function fetchOwnJoinRequests(
  userId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
): Promise<{ openIds: string[]; responses: WaitingJoinResponse[] } | null> {
  try {
    const ts = Date.now();
    const canonical = `join-requests-mine|${userId}|${ts}`;
    const sig = await signData(signingKey, canonical);
    // 2955cq: the proof in headers, not in the address.
    const res = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(userId)}`, {
      headers: proofHeaders({ signature: sig, timestamp: ts, publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data?.space_ids)) return null;
    const openIds = data.space_ids.filter((id: unknown): id is string => typeof id === 'string');
    // `responses` fehlt bei einem Server, der 1220 noch nicht ausliefert — dann
    // ist die Liste leer und der Rest verhält sich wie vorher. Jeder Eintrag
    // wird einzeln geprüft: was der Server hier liefert, ist zwar unser eigener
    // Stand, aber ein kaputtes Feld darf nicht als Haus-Kennung durchgehen.
    const responses: WaitingJoinResponse[] = Array.isArray(data?.responses)
      ? data.responses.filter((r: unknown): r is WaitingJoinResponse => {
          const o = r as Record<string, unknown> | null;
          return !!o && typeof o.space_id === 'string' && !!o.space_id
            && (o.action === 'approve' || o.action === 'reject')
            && typeof o.gruender_id === 'string'
            && (o.sealed === undefined || typeof o.sealed === 'string');
            // `gruender_bundle` wird BEWUSST nicht mitgefiltert: ob es taugt,
            // entscheidet allein `learnPeerBundleOffer` gegen die erwartete
            // Kennung. Eine Form-Prüfung hier wäre eine zweite Stelle, die
            // dasselbe beurteilt (**A22**) — und die schwächere von beiden.
        })
      : [];
    return { openIds, responses };
  } catch {
    return null;
  }
}

/**
 * 1220 — Quittieren, dass eine wartende Antwort verarbeitet ist.
 *
 * Erst die Quittung löscht die Zeile beim Server („abgeholt heißt weg"). Bis
 * dahin liegt sie weiter da — ein Absturz zwischen Abholen und Anwenden kostet
 * die Zusage also nicht. Läuft absichtlich auch auf dem LIVE-Weg mit: dann ist
 * es dieselbe Quittung, nur früher.
 *
 * Fehler sind bewusst folgenlos (`false`): eine nicht angekommene Quittung
 * bedeutet nur, dass die Zeile bis zur Frist liegen bleibt und die Antwort beim
 * nächsten Mal noch einmal kommt — das Anlegen des Hauses ist dagegen gesichert.
 */
export async function ackJoinResponse(
  userId: string,
  spaceId: string,
  auth: { signingKey: SigningKey; publicKeyJwk: JsonWebKey },
): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `join-request-ack|${userId}|${spaceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/join-request/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: userId, space_id: spaceId,
        signature, timestamp, user_public_key_jwk: auth.publicKeyJwk,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 1220 — Die eigenen Marken gegen den Server abgleichen.
 *
 * Was der Server nicht mehr als offen führt, bekommt `closed_at`; was er (wieder)
 * führt, verliert es. Beides wird gespeichert, damit der Grund an der Kachel
 * stehen bleibt, bis er behoben ist (**P14**) — auch nach einem Neustart und
 * ohne zweite Server-Frage.
 *
 * Entfernt wird KEINE Marke: sie ist der 1157-Beleg für eine eintreffende Zusage
 * (siehe `closed_at` oben).
 *
 * Rückgabe: die Liste, wie sie danach gilt — oder `null`, wenn der Server nichts
 * gesagt hat. Dann bleibt alles, wie es war.
 */
export async function reconcilePendingRequests(
  userId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  /**
   * 3301 (H1): only the requests of these houses — the ones asked under THIS
   * identity. A request made under another identity is not this one's to close.
   */
  onlySpaceIds?: ReadonlySet<string>,
): Promise<PendingJoinRequest[] | null> {
  const list = loadPendingRequests();
  if (!list.length) return list;
  const stand = await fetchOwnJoinRequests(userId, signingKey, publicKeyJwk);
  if (!stand) return null;
  // 1220: Eine Anfrage, deren ANTWORT gerade beim Haus auf Abholung wartet, gilt
  // hier weiter als offen. Sonst stünde an der Kachel „nicht mehr offen, frag
  // erneut an", während die Zusage danebenliegt — der Mensch führe erneut an,
  // statt hereinzukommen. Abgeholt wird sie ohnehin gleich (der Empfangs-Weg
  // fragt beim Verbinden nach); danach ist die Marke ganz weg, nicht gestempelt.
  const open = new Set([...stand.openIds, ...stand.responses.map(r => r.space_id)]);
  let changed = false;
  const next = list.map(r => {
    if (onlySpaceIds && !onlySpaceIds.has(r.space_id)) return r;
    if (open.has(r.space_id)) {
      if (!r.closed_at) return r;
      // Wieder offen (eine erneute Anfrage kam durch, während die alte Marke
      // noch stand): dann ist der Grund erledigt und verschwindet.
      changed = true;
      const { closed_at: _closed, ...rest } = r;
      return rest;
    }
    if (r.closed_at) return r;
    changed = true;
    return { ...r, closed_at: new Date().toISOString() };
  });
  if (changed) writeLocal(PENDING_REQUESTS_KEY, JSON.stringify(next));
  return next;
}

// ── Zurückgehaltene Beitritts-Zusagen (1211) ─────────────────────────────────
//
// Seit 1157 zählt eine Zusage des Gründers nur, wenn auf diesem Gerät die Marke
// oben liegt — der Beleg, dass wir selbst gefragt haben. Für ein Kind unter
// FSK 12 entsteht diese Marke aber nicht beim Fragen, sondern erst, wenn die
// signierte Zustimmung seines Verwalters ankommt (`use-child-actions.ts`), und
// die reist über die Verwalter-Outbox: sie braucht Kind UND Verwalter
// gleichzeitig online (483h). Beim Server steht die Anfrage in diesem Fenster
// längst — der Verwalter hat sie mit seinem Zustimmen angelegt. Sagt der
// Gründer jetzt zu, trifft eine echte Zusage ein Gerät ohne Marke.
//
// Seit 1220 liegt die Antwort beim Server, bis sie quittiert ist — ohne Marke
// wird sie nicht angewendet und also auch nicht quittiert. Gehalten wird hier,
// DASS eine wartet; trifft die Zustimmung ein, holt das Gerät sie beim Server
// ab (1297). Angewendet wird nie der gehaltene Wortlaut: ein vor 1297
// gehaltener Rahmen kann aus dem offenen Inbox-Relay stammen.
//
// WARUM nicht einfach den Beitritts-Wunsch des Kindes als zweiten Beleg gelten
// lassen: Der Wunsch sagt „ich möchte", nicht „mein Verwalter ist
// einverstanden" — und er bleibt nach einer Ablehnung ABSICHTLICH stehen (das
// Kind soll das „nein" nicht vorgeführt bekommen, `space-join-guardian.ts`).
// Wer eine Zusage in den offenen Inbox-Relay legt, führte ein Kind damit an der
// Entscheidung seines Verwalters vorbei ins Haus — genau die Tür, die 1129a
// zuhält. Der Wunsch entscheidet hier deshalb nur, WELCHE Zusage überhaupt
// aufgehoben wird; aufgeschlossen wird allein mit der signierten Zustimmung.

const HELD_JOIN_RESPONSES_KEY = localKey("aregoland_held_join_responses", {
  stays: "transport",
  why: "Zurückgehaltene Beitritts-Zusage, die auf die Verwalter-Zustimmung wartet.",
});

/** Mehr offene Bitten hat kein Kind — die Grenze deckelt nur den Speicher. */
const HELD_JOIN_RESPONSES_MAX = 8;

/**
 * Danach ist eine gehaltene Zusage wertlos: der Server hat die beantwortete
 * Zeile nach derselben Frist geräumt (`JOIN_REQUEST_RETENTION_MS`), und wer
 * nach einem Monat noch keine Zustimmung hat, bekommt sie nicht mehr.
 */
const HELD_JOIN_RESPONSE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface HeldJoinResponse {
  space_id: string;
  held_at: number;
  /** Die Zusage, wie der Server sie herausgab. Seit 1297 nur noch Merker — eingelöst wird per Abholen. */
  msg: Record<string, unknown>;
}

function loadHeldJoinResponses(): HeldJoinResponse[] {
  try {
    const parsed: unknown = JSON.parse(readLocal(HELD_JOIN_RESPONSES_KEY) ?? '[]'); // 2912w: written via the door, read through it
    if (!Array.isArray(parsed)) return [];
    const oldestAllowed = Date.now() - HELD_JOIN_RESPONSE_TTL_MS;
    return parsed.filter((h): h is HeldJoinResponse =>
      !!h && typeof h === 'object'
      && typeof (h as HeldJoinResponse).space_id === 'string'
      && typeof (h as HeldJoinResponse).held_at === 'number'
      && (h as HeldJoinResponse).held_at >= oldestAllowed
      && !!(h as HeldJoinResponse).msg && typeof (h as HeldJoinResponse).msg === 'object');
  } catch {
    return [];
  }
}

function saveHeldJoinResponses(list: HeldJoinResponse[]): void {
  try {
    if (list.length) writeLocal(HELD_JOIN_RESPONSES_KEY, JSON.stringify(list));
    else localStorage.removeItem(HELD_JOIN_RESPONSES_KEY);
  } catch { /* Quota — eine gehaltene Zusage ist kein Grund, den Speicher zu sprengen */ }
}

/**
 * Hält eine Zusage zurück, bis die Verwalter-Zustimmung sie freischaltet.
 * Je Haus bleibt nur die jüngste liegen — eine ältere Antwort auf dieselbe
 * Anfrage ist überholt.
 */
export function holdJoinResponse(spaceId: string, msg: Record<string, unknown>): void {
  if (!spaceId) return;
  const list = loadHeldJoinResponses().filter(h => h.space_id !== spaceId);
  list.push({ space_id: spaceId, held_at: Date.now(), msg });
  saveHeldJoinResponses(list.slice(-HELD_JOIN_RESPONSES_MAX));
}

/**
 * The founder named by a held answer, without taking it out. The held answer
 * came from the server's own row (`pullJoinResponses`, signed request), so
 * its `gruender_id` is the founder the server registered for this request —
 * the anchor a child's wish needs before a first sync is admitted
 * (`space-sync-admission.ts`). `''` = nothing held.
 */
export function peekHeldJoinResponseFounder(spaceId: string): string {
  const hit = loadHeldJoinResponses().find(h => h.space_id === spaceId);
  const founder = hit?.msg?.gruender_id;
  return typeof founder === 'string' ? founder : '';
}

/** Nimmt die gehaltene Zusage heraus (und aus dem Speicher). `null` = keine da. */
export function takeHeldJoinResponse(spaceId: string): Record<string, unknown> | null {
  const list = loadHeldJoinResponses();
  const hit = list.find(h => h.space_id === spaceId);
  // Auch ohne Treffer zurückschreiben: `loadHeldJoinResponses` hat dabei
  // verfallene Einträge weggelassen, und das soll auch auf der Platte ankommen.
  saveHeldJoinResponses(list.filter(h => h.space_id !== spaceId));
  return hit ? hit.msg : null;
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
  /** 2702: the wish forum („Wünsche“). Opt-in — off unless the house switched it on. */
  wishes: boolean;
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
  // 1172c: `rewardAwards` = Belohnungs-Ledger des Kindes (Punkte/Serie werden
  // daraus abgeleitet). Ohne dieses Feld verließ die Bilanz nie das Gerät, auf
  // dem die Aufgabe abgehakt wurde. Der Empfänger vereinigt es über die
  // Vorkommens-`id` (`mergeSpaceMembers`) statt es zu ersetzen — ein Alt-Client
  // ohne das Feld löscht damit keine Punkte mehr.
  // `updatedAt` = Pro-Mitglied-Änderungsstempel (LWW-Anker des Roster-Merges,
  // siehe `mergeSpaceRoster` in spaces-domain.ts). Optional für Abwärtskompat —
  // fehlend zählt beim Empfänger als ältester Stand (Ersetzungs-Verhalten).
  // 863: `roleGrant` = Gründer-signierter Rollen-Nachweis dieses Mitglieds
  // (space-role-signature.ts). Optional/abwärtskompatibel — fehlt er, grandfathert
  // der Empfänger die lokal bekannten Rollen und verwirft eine ungeprüfte Elevation.
  // `lastSeen` = Lebenszeichen „zuletzt hier" (vom Mitglied selbst gesetzt,
  // beim Empfang monoton gemergt — `mergeSpaceRoster`). Reist mit dem Roster
  // mit, statt einen eigenen Sync auszulösen.
  // 880: `wake`/`wakeAt` = Weck-Wunsch des Mitglieds für dieses Haus (all/
  // mentions/muted) samt LWW-Stempel. Reist ebenfalls beiläufig im Roster mit;
  // der ABSENDER eines Haus-Ereignisses liest daraus, wen er wecken darf
  // (`space-wake.ts`) — am gesperrten Handy kann der Empfänger nicht mehr
  // filtern, weil der Weck-Ruf inhaltsfrei ist.
  // 1221: `memberDevices` = konto-signierte Geräte-Liste dieses Mitglieds. Der
  // Empfänger prüft die Kette lokal (`space-member-devices.ts`), bevor er sie
  // übernimmt — ungeprüft wird das Feld beim Merge abgeschnitten. Optional/
  // abwärtskompatibel: ohne das Feld ist es ein Ein-Geräte-Mitglied wie bisher.
  members: { deviceId: string; displayName: ShareableName; role: string; roles?: string[]; joinedAt?: string; updatedAt?: string; lastSeen?: string; wake?: import('./spaces-domain').SpaceWakePref; wakeAt?: string; is_child?: boolean; rewardAwards?: import('../types').RoomTaskAward[]; roleGrant?: import('./space-role-signature').RoleGrant; memberDevices?: import('./spaces-domain').SpaceMemberDevices }[];
  // Entfernungs-Tombstones des Rosters. Semantik der FELD-Anwesenheit: trägt
  // der Payload das Feld (auch leer), spricht der Sender Tombstones — der
  // Empfänger merged den Roster per Union + LWW + Tombstones statt zu ersetzen
  // (`mergeSpaceRoster`). Fehlt das Feld (Alt-Client), bleibt die Voll-
  // Ersetzung, sonst würde jede Alt-Entfernung (nur als Abwesenheit codiert)
  // unwirksam.
  removedMembers?: { deviceId: string; removedAt: string }[];
  channels: unknown[];
  customRoles: unknown[];
  // 925: Vom Gründer (oder einem Bevollmächtigten) signierter Nachweis über
  // GENAU diese Matrix. Optional/abwärtskompatibel — fehlt er, behält der
  // Empfänger seine lokale Matrix (`resolveIncomingRoleMatrix`), statt eine
  // ungeprüfte zu übernehmen.
  roleMatrix?: import('./space-role-matrix-signature').RoleMatrixGrant;
  // 1107: Vom Gründer signierter Nachweis über die AL-H-ID des Hauses. Er ist
  // der EINZIGE Weg, auf dem die Kennung zu einem Mitglied kommt — ein blankes
  // `alId`-Feld gibt es hier bewusst nicht (sonst könnte ein Mitglied allen
  // anderen eine fremde Haus-Kennung unterschieben). Optional/abwärtskompatibel:
  // fehlt er, behält der Empfänger seinen lokalen Nachweis, und ohne einen
  // solchen zeigt er gar keine Kennung (`spaceAlIdForDisplay`, fail-closed).
  alIdGrant?: import('./space-al-id-grant').SpaceAlIdGrant;
  // Aufgabe 213b: News-/Ankündigungs-/Event-Posts eines Raums (`space.posts`).
  // Vorher fehlte dieses Feld komplett — Posts wurden nie zwischen Mitgliedern
  // verteilt (jedes Mitglied sah nur selbst erstellte). Merge beim Empfänger:
  // Union per `post.id` mit Vereinigung der Sammel-Felder (upvotes, comments,
  // rsvp), siehe `mergeSpacePosts` in `spaces-domain.ts`.
  posts?: import('./spaces-domain').SpacePost[];
  tags: string[];
  // 1274: OPTIONAL, seit ein Nicht-Mitglied das Feld gar nicht mehr bekommt
  // (`guestSyncPayload` in spaces-domain.ts). Ein privates Haus, das einem
  // Fremden sagt „ich bin privat", hat schon zu viel gesagt. Fehlend heißt für
  // den Empfänger „keine Aussage" — er behält seinen lokalen Wert, und kennt er
  // das Haus noch nicht, gilt `private` (fail-closed).
  visibility?: string;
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
  rooms?: { id: string; spaceId: string; name: string; creatorId?: string; moderatorId?: string; memberIds: string[]; channels: unknown[]; createdAt: string; parentRoomId?: string; orgVisibility?: 'all' | 'house_members' | 'room_members' | 'none'; visibleRoles?: string[]; cloudFolderId?: string; cloudFolderSetAt?: string }[];
  // 814: Inline nur noch die Nicht-Bild-Anteile (Emoji-Icon + Banner-Farbe).
  // Bild-Icons kommen inline nur noch von Alt-Clients (Abwärtskompatibilität).
  // `textColor` ist die vom Haus gewählte Schriftfarbe auf seiner Farb-Fläche
  // (0.1.42). Weit getippt, weil hier fremde Daten ankommen — verengt wird sie
  // erst in `sanitizeAppearance` auf die zwei bekannten Wörter.
  // `look` ist der Haus-Look (0.1.54): Hintergrund + Akzentfarbe für die App
  // der Mitglieder. Ebenso weit getippt, verengt in `sanitizeSpaceLook`.
  appearance?: { icon?: { type: string; value: string }; banner?: { type: string; value: string }; textColor?: string; look?: { accent?: string; background?: string } };
  // 814: Refs auf die verschlüsselten Haus-Bilder im Objekt-Speicher —
  // Bild-Icon + Custom-Emoji-Bündel reisen NICHT mehr als Base64 im Payload,
  // der Empfänger lädt sie einmal pro Stand nach (space-image-transfer.ts).
  spaceImages?: import('./space-image-refs').SpaceImagesWire;
  versionMeta?: import('./gossip').SpaceVersionMeta;
  // Attachment-storage pointer of the house (non-secret folder id + provider
  // chain, `Space.attachmentCloudFolder`). `null` = cleared, missing = no
  // statement (older sender). Applied only from founder/admin senders.
  attachmentCloudFolder?: { folderId: string; providers: Array<{ position: number; provider: string }> } | null;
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
  // 1140: Die ganze Stufen-MENGE, `fsk` ist ihre Untergrenze. Nur vom Gründer
  // gesetzt (er allein bekommt sie vom Server über den Anker) und nur, wenn er
  // sie hat — sonst würde ein abgeleitetes `[18]` beim Mitglied eine echte,
  // schon angekommene Menge überschreiben.
  fskLevels?: FskLevel[];
  // 1151: Der vom Gründer unterschriebene Nachweis über die Stufen-Menge. Für
  // einen aktuellen Empfänger ist er die EINZIGE Quelle der Haus-Stufe: `fsk`/
  // `fskLevels` oben sind ungedeckt und werden dort nicht mehr gelesen (sie
  // stehen nur noch für Alt-Empfänger im Payload). Prüfung und Übernahme im
  // Empfangs-Gate `resolveIncomingSpaceFskGrant`.
  fskGrant?: import('./space-fsk-grant').SpaceFskGrant;
  // Aufgabe 415: Beitritts-Anforderung des Gründers (none/displayName/fullName),
  // LWW über versionMeta wie andere Space-Felder. Fehlend = 'displayName'.
  joinIdentityRequirement?: import('./spaces-domain').JoinIdentityRequirement;
  // Heartbeat des Gründers (alle 6h). Er trägt den Roster mit; empfangsseitig
  // wird er monoton gehalten. Seit 1617 löst er nichts mehr aus — die
  // Inaktivitäts-Nachfolge, die ihn als Zähler las, ist ausgebaut.
  founderLastSeen?: string;
  // Die Wahl „weitergeben oder auflösen". Reist mit, damit sie auf allen Geräten
  // des Gründers gleich steht; angewendet wird sie auf dem Server.
  // `heirOrder`, `heirEligibility` und `inactivitySuccessionDays` standen hier
  // bis 1617 daneben — ein Alt-Client schickt sie weiter, der Empfänger wirft
  // sie weg (`stripErbfolgeAltfelder`), statt sie zu übernehmen.
  founderGoneAction?: import('./space-founder-gone').FounderGoneAction;
  // Aufgabe 863: Vom abgebenden Gründer signierte manuelle Übergabe. Der Empfänger
  // akzeptiert einen `founderId`-Wechsel nur mit gültiger Übergabe ODER
  // re-derivierter Nachfolge (`resolveIncomingFounderId`).
  founderTransfer?: import('./space-role-signature').FounderTransfer;
  // 2957: the hand-over chain (oldest first, capped) — lets a device that
  // missed a hand-over follow later ones (`resolveIncomingFounderId`).
  founderTransferChain?: import('./space-role-signature').FounderTransfer[];
  // 2957: founder-signed folder restrictions of the house cloud.
  folderSharePolicies?: import('./space-cloud-folder-share-policy').SignedFolderSharePolicy[];
  // 863f: Vom Gründer signierte Rollen-Vollmachten (inkl. Widerrufe). Nur an
  // Mitglieder; beim Empfang verifiziert gemergt (`mergeRoleDelegations`).
  roleDelegations?: import('./space-role-signature').RoleDelegation[];
  // Aufgabe 1171b: Melde-Inbox des Raums. Sync wie andere Space-Felder
  // (LWW über versionMeta). Lokaler „seen"-Status pro Empfänger bleibt im
  // localStorage — wird nicht mitgesendet.
  reports?: SpaceReport[];
  // Aufgabe 1172a: Custom-Emojis pro Raum (Vereinslogo, Klassenmaskottchen).
  // 814: Neue Clients senden dieses Inline-Feld NICHT mehr (die Bilder reisen
  // als verschlüsseltes Bündel, `spaceImages.emojiBundle`) — es bleibt in der
  // Wire-Form, weil Alt-Clients es noch schicken und der Empfangs-Pfad es
  // weiter annimmt.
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
  // Warum es NICHT ok war — damit Aufrufer eine Server-ABLEHNUNG (rejected:
  // der Server hat aktiv Nein gesagt, z.B. 413 body_too_large) von einem
  // Netz-/Offline-Fehler (network: erneut versuchen lohnt) und einer fehlenden
  // libsignal-Session (no_session: Meta-WS-Probe holt nach) unterscheiden
  // können. Ein abgewiesener Sync war vorher von „gerade offline" nicht zu
  // unterscheiden — deshalb fiel der stumm verworfene Voll-Sync nie auf.
  reason?: 'rejected' | 'network' | 'no_session';
  /** HTTP-Status bei reason 'rejected' (413 = zu groß, 401 = Session abgelaufen …). */
  status?: number;
  softBlock?: {
    scope: string;
    scope_target: string;
    expires_at: string;
    reason: string;
  };
}

/**
 * 1221: Die weiteren Geräte des ANGESPROCHENEN Mitglieds — die Auffächerung, die
 * ein Haus auf alle eigenen Geräte bringt.
 *
 * Gelesen wird der lokale Haus-Bestand ROH (wie `space-wake.ts` und
 * `space-member-seen.ts` es tun), nicht über `spaces-domain` — dieses Modul hält
 * sich absichtlich aus dem großen Import-Ring heraus. Im Roster steht nur, was
 * die Empfangsprüfung durchlaufen hat (`space-member-devices.ts`); hier wird also
 * nichts geglaubt, was nicht vorher geprüft wurde.
 *
 * Das EIGENE Gerät fällt immer heraus — ein Sync an sich selbst wäre sinnlos.
 * Genau dadurch erreicht der Aufrufer die eigenen Geschwister, indem er die
 * eigene Mitglieds-ID adressiert wie jede andere.
 */
function siblingTargetsFor(spaceId: string, targetUserId: string, myDeviceId: string): string[] {
  try {
    const raw = JSON.parse(readLocal(SPACES_KEY) ?? '[]'); // 2912w: sees a shelved house too
    if (!Array.isArray(raw)) return [];
    const space = raw.find((s: any) => s?.id === spaceId);
    const members: any[] = Array.isArray(space?.members) ? space.members : [];
    const row = members.find((m: any) => m?.deviceId === targetUserId)
      ?? members.find((m: any) => Array.isArray(m?.memberDevices?.devices) && m.memberDevices.devices.some((d: any) => d?.deviceId === targetUserId));
    if (!row) return [];
    const all: string[] = [row.deviceId, ...(Array.isArray(row.memberDevices?.devices) ? row.memberDevices.devices.map((d: any) => d?.deviceId) : [])];
    const seen = new Set<string>([targetUserId, myDeviceId]);
    const out: string[] = [];
    for (const id of all) {
      if (typeof id !== 'string' || !id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 1221: Ein Paket an EIN weiteres Gerät desselben Mitglieds — derselbe Umschlag,
 * derselbe Endpunkt, eigener Ciphertext (E2E ist pro Empfänger). Best-effort:
 * der Rückgabewert von `sendSpaceSync` beschreibt weiter nur das adressierte
 * Gerät, damit kein Aufrufer seine Bedeutung neu deuten muss. Was hier nicht
 * ankommt, holt der nächste Sync nach (Versions-Probe beim Haus-Öffnen).
 */
async function postSpaceSyncEnvelope<T extends { space_id: string }>(
  myId: string,
  targetUserId: string,
  payload: T,
  headers: Record<string, string>,
  notice: boolean,
): Promise<void> {
  try {
    const enc = await encryptSpaceSync(myId, targetUserId, payload);
    if (!enc) return;
    await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ target_user_id: targetUserId, space_id: payload.space_id, enc, ...(notice ? { notice: true } : {}) }),
    });
  } catch { /* offline — nächster Sync holt es nach */ }
}

// 418f: generisch über jede `space_id`-tragende Nutzlast — derselbe opake
// Envelope-/Relay-Pfad trägt neben dem Voll-Sync auch den gewrappten
// Ordner-Schlüssel (`CloudFolderKeyMessage`). Der Server sieht weiterhin nur
// `space_id` (Routing/Enforcement) + Ciphertext.
export async function sendSpaceSync<T extends { space_id: string }>(
  targetUserId: string,
  payload: T,
  opts?: {
    /**
     * 1097: Nur die Todesnachricht selbst darf aus einem toten Haus heraus
     * (`space-death-sync.ts`). Ohne diese Ausnahme finge die Sperre genau die
     * Nachricht ab, die den Tod bekannt macht.
     */
    allowDead?: boolean;
    /**
     * 1221: KEINE Auffächerung auf die weiteren Geräte des Ziels.
     *
     * Für einen ZUSTAND ist die Auffächerung richtig — jedes meiner Geräte
     * braucht den Haus-Stand, die Nachweise, die Schlüssel. Für einen
     * PUNKT-ZU-PUNKT-STROM ist sie falsch, und zwar zweifach: die Bytes gingen
     * N-fach über die Leitung, und die Geschwister des Ziels würden auf einen
     * Handschlag antworten, der gar nicht ihnen galt (der Brücken-Relay kürt
     * einen Gewinner — mehrere Antworten zerlegen genau das). Gesetzt von
     * `space-cloud-relay.ts` und `cross-owner-delivery.ts`; beide adressieren
     * ein bestimmtes Gerät und halten dafür eine eigene, pro-Ziel serialisierte
     * libsignal-Kette.
     */
    noFanout?: boolean;
    /**
     * 2961an: the packet is a NOTICE — the removal notice (6.98) or the death
     * notice (6.87). Only such a packet passes a house ban at `/space-sync`,
     * because it must reach exactly the person the ban is about. The receiving
     * app takes nothing else out of a marked packet, so nothing but these two
     * may carry the mark.
     */
    notice?: boolean;
  },
): Promise<SpaceSyncResult> {
  try {
    // 1097: DIE Sende-Sperre für ein totes Haus — an EINER Stelle, weil hier
    // ALLES durchläuft, was ein Haus P2P verlässt: Voll-Sync, Rollen-/Rechte-
    // Nachweise, Weck-Wunsch, Lebenszeichen, Wolke-Schlüssel/Index/Relay,
    // Vollmachten, Cross-Owner-Zustellung. Ein Haus, das der Gründer geschlossen
    // hat, sendet damit nichts mehr — kein Sync, keine Aufnahme, keine Wolke.
    // `rejected` statt `network`, damit kein Aufrufer es für einen Netz-Fehler
    // hält und in eine Wiederhol-Schleife geht.
    if (!opts?.allowDead && isSpaceDead(payload.space_id)) {
      return { ok: false, reason: 'rejected' };
    }
    // 240e (Audit 6.65 B4): Identität über den `x-session-token` ausweisen
    // (beim signierten WS-Auth ausgestellt). Der frühere `x-aregoland-id`-Header
    // war frei fälschbar und konnte weggelassen werden, um die Soft-Block-/Bann-
    // Durchsetzung zu umgehen — der Server verlangt jetzt den Token (fail-closed).
    const headers: Record<string, string> = { ...JSON_HEADERS };
    const token = hausSessionToken(payload.space_id); // 3301 (H1): the Haus identity's bearer
    if (token) headers['x-session-token'] = token;

    // 366c: Hausstand E2E verschlüsseln (analog Buchungs-/Abwesenheits-Relay).
    // Der Server bekommt nur den opaken `enc`-Envelope + `space_id` (Routing und
    // Sperr-/Bann-/Soft-Block-Enforcement) zu sehen, nie den Klartext-Payload.
    const myId = hausIdentity(payload.space_id)?.deviceId ?? '';
    // 1221: Dasselbe Paket an die weiteren Geräte dieses Mitglieds. Nebenher und
    // ohne den Rückgabewert zu berühren — der beschreibt weiter GENAU das
    // adressierte Gerät, damit kein Aufrufer seine Bedeutung ändert. Jedes Gerät
    // bekommt seinen eigenen Umschlag (E2E pro Empfänger, wie gehabt).
    if (myId && !opts?.noFanout) {
      for (const sibling of siblingTargetsFor(payload.space_id, targetUserId, myId)) {
        void postSpaceSyncEnvelope(myId, sibling, payload, headers, !!opts?.notice);
      }
      // Adressiert der Aufrufer die EIGENE Mitglieds-ID (so erreicht er seine
      // Geschwister, ohne jede Schleife umzubauen), ist das Paket an sich selbst
      // erledigt — der eigene Stand ist ja der Absender.
      if (targetUserId === myId) return { ok: true };
    }
    const enc = myId ? await encryptSpaceSync(myId, targetUserId, payload) : null;
    if (!enc) {
      // Keine libsignal-Session zum Ziel aufbaubar (kein Pre-Key-Bundle) — Sync
      // überspringen statt im Klartext zu senden (Grundsatz 366). Nachgeholt
      // wird über die Meta-WS-Version-Probe beim nächsten Haus-Öffnen: der
      // Empfänger fordert erneut an, der Responder versucht sendSpaceSync neu.
      return { ok: false, reason: 'no_session' };
    }
    const body = JSON.stringify({ target_user_id: targetUserId, space_id: payload.space_id, enc, ...(opts?.notice ? { notice: true } : {}) });
    const res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers,
      body,
    });
    if (res.ok) return { ok: true };
    if (res.status === 403) {
      try {
        const data = await res.json();
        if (data?.error === 'soft_blocked') {
          return {
            ok: false,
            reason: 'rejected',
            status: res.status,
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
    // Aktive Server-Ablehnung (413 zu groß / 401 Session / 403 Bann …) laut
    // machen — die zentrale Stelle für ALLE Aufrufer, statt 11-fach kopierter
    // Auswertung. Genau dieses Schweigen (jede Aufrufstelle `.catch(() => {})`,
    // der Rückgabewert ungelesen) hat den stumm abgewiesenen Voll-Sync sechs
    // Wochen versteckt (Befund 814). Im Produktions-Build strippt esbuild
    // console.* — dort trägt die Netz-Sonde (Diagnose, diagnostics.ts), die
    // jeden fetch samt Status und gesendeten Bytes ohnehin mitschreibt.
    // Die space_id wird gekürzt (opake ID, shortId-Konvention aus diagnostics.ts
    // — hier inline, um keinen Import-Zyklus zu ziehen).
    const shortSpace = payload.space_id.length > 12 ? `${payload.space_id.slice(0, 12)}…` : payload.space_id;
    console.warn(`[space-sync] Server hat den Sync abgewiesen: HTTP ${res.status} (Body ${body.length} B, Ziel-Raum ${shortSpace})`);
    return { ok: false, reason: 'rejected', status: res.status };
  } catch {
    // Netz-/Offline-Fehler: Normalfall unterwegs, bewusst KEIN console-Lärm —
    // der Sync wird über die Meta-WS-Version-Probe nachgeholt.
    return { ok: false, reason: 'network' };
  }
}

/**
 * 2957cl: A member whose house is still the stump of the join answer
 * (`spaceAwaitsFounder`) asks the founder for the house state. Without it the
 * member depended on two things only: the founder's one send right after the
 * approval (live only, the server buffers no house frame — lost if the frame
 * came before the founder's bundle was learned, or while the inbox line was
 * down) and the meta-line probe, which only answers while the founder has
 * this very house open at the same moment. The founder's inbox answers the
 * request whenever his app runs (`space_sync_request` in
 * `use-inbox-listener.ts`, through `syncPayloadForRecipient`, sealed to us).
 *
 * Proven by the session token alone (`callerIsDevice`) — no fresh signature,
 * so no passkey touch on a repeated ask. Without a token nothing goes out.
 * `true` means taken by the server, not delivered (it relays only to a
 * founder online right now and answers the same either way).
 */
export async function requestSpaceSyncFromFounder(spaceId: string, founderId: string): Promise<boolean> {
  try {
    if (!spaceId || !founderId || isSpaceDead(spaceId)) return false;
    const requesterId = hausIdentity(spaceId)?.deviceId ?? '';
    const token = hausSessionToken(spaceId); // 3301 (H1)
    if (!requesterId || !token || requesterId === founderId) return false;
    const res = await fetch(`${BASE}/space-sync-request`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-session-token': token },
      body: JSON.stringify({ founder_id: founderId, requester_id: requesterId, space_id: spaceId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// 379c: Der Buchungs-Sync (Modul 6.12) lief früher als verschlüsselter Server-
// Bote über `POST /booking-relay`. Nach dem Server-Teardown ist dieser Pfad
// entfernt — der Sync läuft rein P2P über den DataChannel (booking-sync.ts →
// `aregoland-send-booking-relay` → use-calendar-sync-outbox.ts).

// 379d: Der Abwesenheits-Sync (Modul 6.11) lief früher als verschlüsselter
// Server-Bote über `POST /absence-relay`. Nach dem Server-Teardown ist dieser
// Pfad entfernt — der Sync läuft rein P2P über den DataChannel (absence-sync.ts
// → `aregoland-send-absence-relay` → use-calendar-sync-outbox.ts).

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
  // 1617 Schritt AJ: die Standzeit — gesetzt, wenn das Gründer-Konto weggefallen
  // ist und das Haus nur noch bis `grace_ends_at` läuft. `null`, wenn keine
  // Frist läuft (der Normalfall).
  //
  // Warum am ABO-Endpunkt und nicht an einem eigenen: die Frist steht an der
  // Abo-Zeile, und dieser Aufruf ist der eine, den jedes geöffnete Haus ohnehin
  // geht. Ein zweiter Endpunkt für dieselbe Zeile wäre eine zweite Stelle, die
  // dieselbe Frage beantwortet (**A13**).
  //
  // `grace_ends_at` rechnet der SERVER. Auf dem Gerät gerechnet („Anfang plus
  // 60 Tage") käme bei falsch gestellter Uhr ein anderer Tag heraus als der, an
  // dem wirklich abgebaut wird — die App verspräche etwas, das nicht stimmt
  // (**P16**). Fehlt der Wert, sagt die Anzeige das und erfindet keinen (0.1.65).
  founder_gone_at?: string | null;
  grace_ends_at?: string | null;
  // 1101c: Die AL-H-ID des Hauses. Sie hängt NICHT mehr am Verzeichnis-Eintrag —
  // jedes Haus bekommt seine Kennung, auch eins, das nie in der Suche steht.
  // `POST /spaces/:id/subscription` ist der Weg, den jedes eigene Haus beim
  // Mount ohnehin geht (Gründer-Anker), also vergibt der Server sie dort. Nur
  // in der Antwort des Init-Endpunkts gesetzt; `fetchSpaceSubscription` (Lesen
  // für Mitglieder) trägt sie nicht.
  al_id?: string | null;
  // 1140: Die per Hand freigegebene Stufen-MENGE des Hauses — genau derselbe
  // Gedanke wie bei der AL-H-ID eine Zeile höher: dieser Aufruf ist der einzige,
  // den JEDES eigene Haus geht (auch eins, das nie im Verzeichnis steht), also
  // ist er der Rückkanal der Freigabe. Ohne Freigabe steht `[18]` drin. Nur in
  // der Antwort des Init-Endpunkts gesetzt.
  fsk_levels?: FskLevel[];
  fsk?: number;
  // 1133g: Woher die Menge kommt — `true` = Hand-Freigabe, `false` = die Stufe
  // des Gründers bei der Gründung. Nur fürs Lebenszeichen: das hält eine
  // Freigabe am Leben, und nur eine Freigabe hat überhaupt eine Zeile, die
  // altern kann. Fehlt das Feld (Alt-Server), gilt der bisherige Stand.
  fsk_approved?: boolean;
  // 1156: Was der Gründer für dieses Haus BEANTRAGEN darf — die Gründungs-Stufe
  // des Hauses als Obergrenze, vereinigt mit dem, was das Haus schon trägt.
  //
  // 1266: Sie reist weiter hier und NICHT an `GET /fsk/status/:id`, aber aus
  // einem anderen Grund als damals. Der alte Grund war, dass jener Endpunkt ohne
  // Nachweis offen stand und eine Obergrenze dort die verdeckte Gründungs-Stufe
  // freigestellt hätte („der Gründer war zwölf", R4). Das ist erledigt: er
  // verlangt jetzt denselben Gründer-Nachweis. Geblieben ist der schlichte
  // Grund — dies ist die eine Antwort, aus der das Antrags-Formular sie liest.
  fsk_requestable?: FskLevel[];
}

const PAY_STATUSES: readonly SpaceSubscriptionState['pay_status'][] = ['trial', 'active', 'grace', 'suspended', 'deleted_pending'];

/**
 * Server answer → `SpaceSubscriptionState`, checked instead of cast. `null` =
 * not a state (wrong shape, unknown `pay_status`, or a row for another house).
 * Optional fields of the wrong type are dropped, never passed on.
 */
export function parseSpaceSubscriptionState(raw: unknown, expectedSpaceId?: string): SpaceSubscriptionState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!PAY_STATUSES.includes(o.pay_status as SpaceSubscriptionState['pay_status'])) return null;
  if (typeof o.space_id === 'string' && expectedSpaceId && o.space_id !== expectedSpaceId) return null;
  const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  const levels = (v: unknown): FskLevel[] | undefined =>
    (Array.isArray(v) ? (v.filter((x) => typeof x === 'number' && Number.isFinite(x)) as FskLevel[]) : undefined);
  const out: SpaceSubscriptionState = {
    space_id: typeof o.space_id === 'string' ? o.space_id : (expectedSpaceId ?? ''),
    gruender_id: typeof o.gruender_id === 'string' ? o.gruender_id : '',
    paid_until: strOrNull(o.paid_until),
    auto_renew: o.auto_renew === true,
    pay_status: o.pay_status as SpaceSubscriptionState['pay_status'],
  };
  if ('founder_gone_at' in o) out.founder_gone_at = strOrNull(o.founder_gone_at);
  if ('grace_ends_at' in o) out.grace_ends_at = strOrNull(o.grace_ends_at);
  if ('al_id' in o) out.al_id = strOrNull(o.al_id);
  const fl = levels(o.fsk_levels);
  if (fl) out.fsk_levels = fl;
  if (typeof o.fsk === 'number' && Number.isFinite(o.fsk)) out.fsk = o.fsk;
  if (typeof o.fsk_approved === 'boolean') out.fsk_approved = o.fsk_approved;
  const fr = levels(o.fsk_requestable);
  if (fr) out.fsk_requestable = fr;
  return out;
}

// Aufgabe 338a (Audit 6.59): Die Schreib-Endpoints des Raum-Abos (init, pay,
// auto-renew) verlangen jetzt einen Gründer-Nachweis (gleiche Mechanik wie
// 193b, siehe SpaceOwnerAuth) — sonst konnte ein Mitglied, das die gruender_id
// aus dem Space-Sync kennt, fremde Abo-Daten setzen, und init/pay legten für
// einen unbekannten Raum implizit eine Zeile mit frei wählbarer gruender_id an
// (Owner-Squatting).
//
// 1273 Schritt D: „Lesen bleibt ohne Nachweis" stimmt seitdem NICHT mehr.
// `fetchSpaceSubscription` schickt den `x-session-token` mit, und der Server
// antwortet nur dem Gründer und den Mitgliedern seiner Anwesenheits-Liste — die
// Antwort trug Gründer-Kennung, Gründungszeitpunkt und Zahl-Stand an jeden, der
// irgendeine Haus-Kennung kannte.

export type SpaceAnchorResult =
  | { ok: true; state: SpaceSubscriptionState }
  | { ok: false; reason: SpaceAnchorFailureReason; status?: number; code?: string };

/**
 * Aus der Server-Antwort wird der Grund, den der Gründer zu lesen bekommt.
 *
 * Sortiert wird NICHT nach HTTP-Status, sondern nach der Frage aus **P14**: wer
 * kann das auflösen? Ein 403 hat zwei völlig verschiedene Bedeutungen — „du bist
 * zu jung" (der Mensch holt sich seine Stufe) und „der Server führt einen
 * anderen Gründer". Beide als „verboten" zu zeigen wäre ein „geht nicht" ohne
 * Grund.
 *
 * `fremd` heißt dabei ausdrücklich NICHT „gestohlen". Dieselbe Antwort bekommt
 * der rechtmäßige **Erbe**, solange der Server den Anker noch nicht freigegeben
 * hat, und lokal sind die beiden Lagen nicht zu unterscheiden. Der angezeigte
 * Text sagt darum beides und behauptet keins von beiden (Card 6.112).
 *
 * Alles Unbekannte fällt bewusst nach unten — 403 ohne bekanntes Kürzel auf
 * `abgelehnt`, alles andere auf `nicht_erreichbar`. Ein unbekannter Fehler ist
 * kein Beleg dafür, dass das Haus jemand anderem gehört; `fremd` ist der einzige
 * Grund ohne Knopf, ihn zu raten wäre die schlimmere Falschaussage (**A17**:
 * ableiten ja, raten nie).
 */
function anchorReason(status: number, code: string | null): SpaceAnchorFailureReason {
  if (status === 403) {
    if (code === 'fsk_zu_niedrig') return 'zu_jung';
    // `fremd` wird POSITIV erkannt, nicht als Rest. Der Server sagt genau
    // diesen einen Satz, wenn er einen anderen Gründer führt
    // (`server.js`, Anker-Weg). Jedes andere 403 — ein Zwischenserver, ein
    // künftiger Riegel, eine Antwort ohne lesbaren Körper — fällt auf
    // `abgelehnt`: es ist eine Absage, aber kein Beleg dafür, dass jemand das
    // Haus hat. `fremd` behauptet genau das und ist der einzige Grund ohne
    // Knopf; ihn zu raten wäre die schlimmere Falschaussage (**A17**).
    return code === 'nicht der Gründer' ? 'fremd' : 'abgelehnt';
  }
  if (status === 401) return code === 'timestamp_skew' ? 'uhr_falsch' : 'abgelehnt';
  if (status === 400) return 'abgelehnt';
  return 'nicht_erreichbar';
}

/**
 * Legt eine Subscription-Zeile an (idempotent — bestehender Stand wird gelesen).
 *
 * 1101c: Das ist zugleich die Stelle, an der ein Haus seine **AL-H-ID** bekommt.
 * Der Gründer ruft sie beim Mount für JEDES seiner Häuser (ohne
 * Sichtbarkeits-Filter) — dadurch trägt jedes Haus seine Kennung ab seiner
 * Entstehung, nicht erst ab dem Verzeichnis-Eintrag. Die Antwort trägt sie in
 * `al_id`; ein Zwangstausch (2.1.19) kommt hier ebenfalls an, weil ein Haus
 * ohne Verzeichnis-Eintrag `POST /spaces` nie aufruft.
 *
 * **Sie gibt zurück, ob es geklappt hat — und wenn nicht, warum.** Vorher war
 * jeder Ausgang `null`: Netz weg, „gehört einem anderen" und „zu jung" fielen
 * auf denselben Wert, und beide Aufrufstellen lasen ihn als „nichts Neues vom
 * Server". Der Gründer erfuhr damit nie, dass sein Haus auf dem Server keinem
 * gehört (**P14**, **P16**). Der Fehlschlag wird hier zugleich abgelegt
 * (`space-anchor-failure.ts`) und ein gelungener Anker räumt ihn weg — an
 * dieser einen Stelle, damit keine Aufrufstelle es vergessen kann.
 */
export async function initSpaceSubscription(
  spaceId: string,
  gruenderId: string,
  auth: SpaceOwnerAuth,
  spaceName?: string,
  /** 2942bb: the house already carries its AL-H id, i.e. this call is a renewal. */
  opts: { anchoredBefore?: boolean } = {},
): Promise<SpaceAnchorResult> {
  try {
    const timestamp = Date.now();
    const canonical = `space-sub-init|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) {
      // Das Fehler-Kürzel des Servers, wenn es eins gibt. Es ist die einzige
      // Stelle, an der `zu_jung` von `fremd` zu unterscheiden ist — fehlt es
      // (Alt-Server, leerer Body), bleibt es beim gröberen Grund.
      const code = await res.json().then(j => (j && typeof j === 'object' && typeof j.error === 'string' ? j.error : null)).catch(() => null);
      let reason = anchorReason(res.status, code);
      // 2942bb: the server renews the founder's own house at any level (only
      // founding a NEW house needs space:create). A „too young" on a house that
      // is already anchored can only come from an older server — it is a
      // refusal, never „your level is not enough for this house" (that text
      // would tell the founder his registered house was never registered).
      if (reason === 'zu_jung' && opts.anchoredBefore) reason = 'abgelehnt';
      noteSpaceAnchorFailure(spaceId, spaceName, reason, res.status, code ?? undefined);
      return { ok: false, reason, status: res.status, ...(code ? { code } : {}) };
    }
    const json = await res.json();
    // Eine Antwort, die kein Objekt ist, ist kein Anker. Im Zweifel bleibt der
    // sichere Zustand stehen, nicht der freiere (**P16**) — sonst hätte ein
    // `null` vom Server denselben Ausgang wie ein gelungener Aufruf, und der
    // Hinweis verschwände, ohne dass irgendwo eine Zeile steht.
    if (!json || typeof json !== 'object') {
      noteSpaceAnchorFailure(spaceId, spaceName, 'nicht_erreichbar', res.status);
      return { ok: false, reason: 'nicht_erreichbar', status: res.status };
    }
    // 1099d: Tausch-Meldung ablegen wie im Verzeichnis-Pfad (`registerPublicSpace`).
    // Die Antwort NENNT den Gründer, den der Server führt — also wird er
    // gelesen, statt dem 200 zu glauben.
    //
    // Ohne diese Zeile hinge die ganze Zusicherung an EINEM Riegel: dem 403 am
    // Server, den es erst seit 1273 gibt. Fällt der aus (Rückfall, ein älterer
    // Server, ein Weg an ihm vorbei), käme ein `ok:true` zurück, der Hinweis
    // würde weggeräumt, und der Gründer läse „alles in Ordnung", während sein
    // Haus einem anderen gehört — genau der Befund, den dieser Hinweis
    // schließen soll. Zwei Wege zu derselben Aussage, und der zweite liegt hier
    // im Client, wo der Riegel nicht regressieren kann.
    //
    // `typeof`-Wache, weil ein Alt-Server das Feld weglassen könnte: fehlt es,
    // bleibt es beim bisherigen Verhalten statt in einen falschen `fremd`-Alarm
    // zu laufen (**A17**: ableiten ja, raten nie).
    if (typeof json.gruender_id === 'string' && json.gruender_id !== gruenderId) {
      noteSpaceAnchorFailure(spaceId, spaceName, 'fremd', res.status);
      return { ok: false, reason: 'fremd', status: res.status };
    }
    if (json.al_id_forced) {
      noteForcedSpaceAlIdNotice(spaceId, spaceName, json.al_id_forced, json.al_id ?? null);
    }
    // Der Anker steht — ein etwaiger alter Hinweis hat sich damit erledigt.
    clearSpaceAnchorFailure(spaceId);
    const state = parseSpaceSubscriptionState(json, spaceId);
    if (!state) {
      noteSpaceAnchorFailure(spaceId, spaceName, 'nicht_erreichbar', res.status);
      return { ok: false, reason: 'nicht_erreichbar', status: res.status };
    }
    return { ok: true, state };
  } catch {
    // Netz weg, abgebrochene Verbindung, unlesbare Antwort. Kein Schlucken mehr:
    // der Fehlschlag bleibt liegen und wird weiter versucht (**P16**).
    noteSpaceAnchorFailure(spaceId, spaceName, 'nicht_erreichbar');
    return { ok: false, reason: 'nicht_erreichbar' };
  }
}

/** Aktuelle Pay-Daten eines Raums lesen (für Mitglieder + Gründer). */
export async function fetchSpaceSubscription(spaceId: string): Promise<SpaceSubscriptionState | null> {
  try {
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, { headers: spaceReadHeaders(spaceId) });
    if (!res.ok) return null;
    return parseSpaceSubscriptionState(await res.json(), spaceId);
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
    return parseSpaceSubscriptionState(await res.json(), spaceId);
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
    return parseSpaceSubscriptionState(await res.json(), spaceId);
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
 *  ist ein monoton steigender Zeitstempel — der Server verwirft ältere.
 *  `false` heißt: die Liste ist NICHT beim Server — der Aufrufer darf den
 *  Stand nicht als publiziert verbuchen (Wiederholung nötig, SpacesScreen). */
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
    const body = JSON.stringify({
      space_id: spaceId,
      gruender_id: gruenderId,
      version,
      timestamp,
      acls,
      signature,
      gruender_public_key_jwk: auth.publicKeyJwk,
    });
    // x-session-token mitschicken (beim signierten WS-Auth ausgestellt, wie
    // sendSpaceSync): der Server öffnet das große Body-Limit (1 MiB) nur für
    // ausgewiesene Aufrufer — anonym bleiben 8 KiB, und die Allowlist eines
    // realistischen Hauses (Kanäle × Mitglieder) passt da nicht durch. Fehlt
    // der Token gerade (WS-Auth noch nicht durch), scheitert ein großer Push
    // mit 413 und die 60-s-Wiederholung (SpacesScreen) holt ihn nach.
    const headers: Record<string, string> = { ...JSON_HEADERS };
    const token = hausSessionToken(spaceId); // 3301 (H1)
    if (token) headers['x-session-token'] = token;
    const res = await fetch(`${BASE}/space-channel-acl`, {
      method: 'POST',
      headers,
      body,
    });
    if (!res.ok) {
      // Aktive Server-Ablehnung laut machen (Muster von sendSpaceSync, 815):
      // der Rechte-Push ist die zweite Schutzschicht der Kanal-Trennung —
      // genau sein client-seitig stilles Scheitern hat 816 aufgedeckt (Body
      // > 8 KiB → mehrdeutiger 400, den niemand auswertete; keine Allowlist
      // beim Server, Gate fail-open). Im Produktions-Build strippt esbuild
      // console.*; dort trägt die Netz-Sonde (diagnostics.ts), die jeden
      // fetch samt Status mitschreibt.
      const shortSpace = spaceId.length > 12 ? `${spaceId.slice(0, 12)}…` : spaceId;
      console.warn(`[channel-acl/182k] Server hat den Rechte-Push abgewiesen: HTTP ${res.status} (Body ${body.length} B, Raum ${shortSpace})`);
    }
    return res.ok;
  } catch {
    // Netz-/Offline-Fehler: Normalfall unterwegs, kein console-Lärm — der
    // Aufrufer wiederholt (publishedAclRef bleibt ungesetzt).
    return false;
  }
}

// ── FSK-Freischaltung ───────────────────────────────────────────────────────

// 366ad: Die FSK-Senkung ist NICHT mehr selbst-freischaltbar (kein Code, kein
// /fsk/redeem mehr). Eine Freigabe setzt allein die Kommandozentrale per Hand
// (MANUAL_FSK_APPROVALS im Server). Der Client hält eine gesetzte Freigabe nur
// noch per Lebenszeichen am Leben:
//
// Aufgabe 199d (Audit 6.22): Der Heartbeat verlangt einen Gründer-Nachweis —
// sonst könnte jeder, der eine space_id kennt, eine fremde Freigabe beliebig am
// Leben halten. Der Gründer signiert eine kanonische Zeichenkette; der Server
// bindet die gruender_id beim ersten Heartbeat und prüft sie danach.

/** FSK-Heartbeat senden (Client prüft alle 7 Tage; Server-Ablauffrist sind 30 Tage). */
export async function sendFskHeartbeat(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<boolean> {
  return (await postFskHeartbeat(spaceId, gruenderId, auth)) === 'ok';
}

/** 2955ea: `refused` = the server answered for good (no hand approval, revoked, not the founder). */
async function postFskHeartbeat(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<'ok' | 'refused' | 'failed'> {
  try {
    const timestamp = Date.now();
    const canonical = `fsk-heartbeat|${spaceId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/fsk/heartbeat`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ space_id: spaceId, gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    if (res.ok) return 'ok';
    return res.status === 403 || res.status === 404 || res.status === 410 ? 'refused' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Antwort von `GET /fsk/status/:id` (6.49). */
export interface FskApprovalStatus {
  /** true = das Haus darf unter FSK 18 (Hand-Freigabe + frisches Lebenszeichen). */
  approved: boolean;
  /** Die Stufe, die der Server durchsetzt — 18, wenn nichts (mehr) freigegeben ist. */
  fsk_stufe: number;
  /**
   * 1140: Die ganze freigegebene MENGE; `fsk_stufe` ist ihre Untergrenze.
   * Fehlend (Alt-Server) → aus `fsk_stufe` abgeleitet, also die geschlossene Menge.
   */
  fsk_stufen: FskLevel[];
  letzter_heartbeat: string | null;
  /** 1134a: Freigabe ist beim Gründer-Wechsel erloschen. */
  revoked: boolean;
}

/**
 * Fragt den Freigabe-Stand eines Hauses beim Server ab (1134a).
 *
 * Gebraucht wird vor allem `revoked`: wechselt ein Haus den Gründer, erlischt
 * die FSK-Freigabe sofort — der neue Gründer soll das an seinem Haus lesen
 * können und nicht vor einem Haus stehen, das ohne Grund auf FSK 18 gesprungen
 * ist. `null` bei Netz-/Serverfehler (der Aufrufer zeigt dann nichts an, statt
 * etwas Falsches zu behaupten).
 *
 * **1266: gründer-signiert.** Der Endpunkt stand bis dahin jedem offen, und was
 * er herausgab, war eine Alters-Auskunft über einen Dritten: eine Gründungs-Stufe
 * entsteht nur für Minderjährige, und `approved` sagt daneben, ob die Menge aus
 * einer Hand-Freigabe kommt oder eben von dort (**R4**). Da ein GET keinen Body
 * trägt, reisen `gruender_id`, `sig`, `ts` und der Public-Key als
 * Query-Parameter — dieselbe Bauart wie `fetchCaldavToken`. Unterschrieben wird
 * `fsk-status|<space_id>|<gruender_id>|<ts>`; der Server prüft
 * Schlüsselbesitz **und** dass diese Kennung dieses Haus gegründet hat.
 *
 * Wer nicht der Gründer ist, bekommt `null` — genau wie bei einem Netzfehler.
 * Das ist gewollt: es gibt hier nichts anzuzeigen, was er wissen dürfte.
 */
export async function fetchFskStatus(
  spaceId: string, gruenderId: string, auth: SpaceOwnerAuth,
): Promise<FskApprovalStatus | null> {
  if (!spaceId || !gruenderId) return null;
  try {
    const ts = Date.now();
    const canonical = `fsk-status|${spaceId}|${gruenderId}|${ts}`;
    const sig = await signData(auth.signingKey, canonical);
    const params = new URLSearchParams({
      gruender_id: gruenderId,
      sig,
      ts: String(ts),
      pubkey: JSON.stringify(auth.publicKeyJwk),
    });
    const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(spaceId)}?${params}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data !== 'object') return null;
    const fsk_stufe = typeof data.fsk_stufe === 'number' ? data.fsk_stufe : 18;
    return {
      approved: !!data.approved,
      fsk_stufe,
      fsk_stufen: normalizeFskLevels(data.fsk_stufen) ?? normalizeFskLevels(fsk_stufe) ?? [18],
      letzter_heartbeat: typeof data.letzter_heartbeat === 'string' ? data.letzter_heartbeat : null,
      revoked: !!data.revoked,
    };
  } catch {
    return null;
  }
}

const FSK_HEARTBEAT_KEY = localKey("aregoland_fsk_heartbeats", {
  stays: "transport",
  why: "Zeitpunkt des letzten Stufen-Lebenszeichens je Haus.",
});
const FSK_HEARTBEAT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // alle 7 Tage prüfen
// 2955ea: after a refusal (no approval row, revoked, not the founder) ask again
// only after this pause — an approval set by hand later is picked up within it.
const FSK_HEARTBEAT_REFUSED_RETRY_MS = 60 * 60 * 1000;
const fskHeartbeatRefusedAt = new Map<string, number>();
const fskHeartbeatInFlight = new Set<string>();

/** Prüft ob ein FSK-Heartbeat fällig ist und sendet ihn ggf. */
export async function maybeFskHeartbeat(spaceId: string, gruenderId: string, auth: SpaceOwnerAuth): Promise<void> {
  const map: Record<string, string> = (() => {
    try { return JSON.parse(readLocal(FSK_HEARTBEAT_KEY) ?? '{}'); } catch { return {}; }
  })();
  const last = map[spaceId];
  if (last && Date.now() - new Date(last).getTime() < FSK_HEARTBEAT_INTERVAL_MS) return;
  // 2955ea: a house without a hand approval answers 404 for good. Only a success
  // was remembered, so every render of the house asked again (measured: every
  // ~5 s, 28 times in one run). A refusal now holds the next try back too.
  const refusedAt = fskHeartbeatRefusedAt.get(spaceId);
  if (refusedAt && Date.now() - refusedAt < FSK_HEARTBEAT_REFUSED_RETRY_MS) return;
  if (fskHeartbeatInFlight.has(spaceId)) return;
  fskHeartbeatInFlight.add(spaceId);
  let result: 'ok' | 'refused' | 'failed';
  try { result = await postFskHeartbeat(spaceId, gruenderId, auth); } finally { fskHeartbeatInFlight.delete(spaceId); }
  if (result === 'refused') fskHeartbeatRefusedAt.set(spaceId, Date.now());
  if (result === 'ok') {
    // 2912w: re-read after the await (parallel houses must not undo each other).
    let fresh: Record<string, string> = {};
    try { fresh = JSON.parse(readLocal(FSK_HEARTBEAT_KEY) ?? '{}'); } catch { fresh = {}; }
    fresh[spaceId] = new Date().toISOString();
    writeLocal(FSK_HEARTBEAT_KEY, JSON.stringify(fresh));
  }
}

// ── Öffentliche URL — Antrag-Flow (Aufgabe 1178a) ──────────────────────────

// 1099f: `blocked` = die Wunsch-Adresse trifft eine der beiden AL-ID-Sperrlisten
// (2.1.14). Welche der beiden, sagt der Server bewusst nicht — wie beim Wunsch
// einer AL-ID (2.1.15) geht das den Fragenden nichts an.
export type UrlSlugReason = 'invalid_format' | 'reserved' | 'taken' | 'blocked';
const URL_SLUG_REASONS: readonly UrlSlugReason[] = ['invalid_format', 'reserved', 'taken', 'blocked'];

export interface SpaceUrlRequest {
  id: number;
  slug_wish: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  updated_at: string;
  // Aufgabe 1178b: Reject-Grund (vom Admin-Reject-Body) — wird im Settings-Tab
  // als Sub-Hinweis unter „Antrag abgelehnt" angezeigt.
  rejection_reason?: string | null;
  // Aufgabe 1421l: die angeschriebene Laufzeit der Webseite und ihr Ruhe-Stand.
  laeuft_bis?: string | null;
  ruht_seit?: string | null;
}

/** Server answer → `SpaceUrlRequest`, checked field by field. `null` = none / unreadable. */
function parseSpaceUrlRequest(raw: unknown): SpaceUrlRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'number' || typeof o.slug_wish !== 'string') return null;
  if (o.status !== 'pending' && o.status !== 'approved' && o.status !== 'rejected') return null;
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  return {
    id: o.id,
    slug_wish: o.slug_wish,
    status: o.status,
    created_at: str(o.created_at) ?? '',
    updated_at: str(o.updated_at) ?? '',
    rejection_reason: str(o.rejection_reason),
    laeuft_bis: str(o.laeuft_bis),
    ruht_seit: str(o.ruht_seit),
  };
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
    const res = await fetch(`${BASE}/space-url-active/${encodeURIComponent(spaceId)}`, { headers: spaceReadHeaders(spaceId) });
    if (!res.ok) return { active: false };
    const j: unknown = await res.json();
    if (!j || typeof j !== 'object') return { active: false };
    const o = j as Record<string, unknown>;
    if (o.active !== true) return { active: false };
    return {
      active: true,
      ...(typeof o.slug === 'string' && o.slug ? { slug: o.slug } : {}),
      ...(typeof o.granted_at === 'string' ? { granted_at: o.granted_at } : {}),
      ...(typeof o.url === 'string' && o.url ? { url: o.url } : {}),
    };
  } catch {
    return { active: false };
  }
}

/** Prüft, ob ein Slug für die öffentliche URL noch verfügbar ist. */
export async function checkUrlSlugAvailable(slug: string): Promise<{ available: boolean; reason?: UrlSlugReason }> {
  try {
    // 2961e: nur mit Sitzung (Gründer-Einstellungen, der Aufrufer ist angemeldet).
    const res = await fetch(`${BASE}/space-url-slug-available?slug=${encodeURIComponent(slug)}`, { headers: spaceReadHeaders() });
    if (!res.ok) return { available: false, reason: 'invalid_format' };
    const j: unknown = await res.json();
    if (!j || typeof j !== 'object') return { available: false, reason: 'invalid_format' };
    const o = j as Record<string, unknown>;
    const reason = URL_SLUG_REASONS.includes(o.reason as UrlSlugReason) ? (o.reason as UrlSlugReason) : undefined;
    // Only an explicit `true` counts as free; anything else is "not available".
    return o.available === true ? { available: true } : { available: false, ...(reason ? { reason } : {}) };
  } catch {
    return { available: false, reason: 'invalid_format' };
  }
}

/** Lädt den aktuellen URL-Antrag-Status für einen Raum (oder null). */
export async function fetchSpaceUrlRequest(spaceId: string): Promise<SpaceUrlRequest | null> {
  try {
    const res = await fetch(`${BASE}/space-url-request?space_id=${encodeURIComponent(spaceId)}`, { headers: spaceReadHeaders(spaceId) });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return parseSpaceUrlRequest(data && typeof data === 'object' ? (data as { request?: unknown }).request : null);
  } catch {
    return null;
  }
}

/**
 * Reicht einen URL-Antrag ein.
 *
 * 1422: Der Antrag ist gründer-signiert — wie der Schutz-Antrag seit 1206.
 * `gruender_id` war bis dahin eine blanke Behauptung, und `GET /spaces` gibt
 * Haus- und Gründer-Kennung jedes Hauses ohne Konto heraus: ein Fremder konnte
 * damit einen Antrag stellen, in dem alle Kennungen echt sind und nur das
 * Impressum ihm gehört (**S17**). Signiert wird mit der EIGENEN Identität; sie
 * ist die einzige, die wir beweisen können, und der Server hält sie gegen den
 * Gründer, den er zum Haus kennt.
 */
export async function submitSpaceUrlRequest(data: {
  space_id: string;
  gruender_id: string;
  slug_wish: string;
  impressum_name: string;
  impressum_address: string;
  impressum_contact: string;
  anmerkung?: string;
  platform?: string;
}, auth: SpaceOwnerAuth): Promise<{ ok: true; request_id: number } | { ok: false; error: string; reason?: UrlSlugReason }> {
  try {
    const timestamp = Date.now();
    const canonical = `space-url-request|${data.space_id}|${data.gruender_id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-url-request`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ ...data, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json.error || `http_${res.status}`, reason: json.reason };
    }
    return { ok: true, request_id: json.request_id };
  } catch (e: any) {
    return { ok: false, error: 'network_error' };
  }
}

/**
 * Hat der Text die Form einer E-Mail-Adresse? Geprüft wird nur die FORM:
 * genau ein @, keine Leerzeichen, rechts davon ein Punkt mit etwas dahinter.
 *
 * Bewusst freizügig — Umlaute und Apostroph sind in echten Adressen normal
 * (`info@münchen.de`, `o'neill@…`), und ob eine Adresse ernst gemeint ist,
 * kann niemand am Text sehen. Diese Prüfung steht bewusst so auch im
 * Signaling-Server (`/space-founder-transfer-request`): laufen die beiden
 * auseinander, sperrt die eine Seite, was die andere durchlässt — und der
 * Gründer bekommt eine Absage, die er sich nicht erklären kann (1103p).
 */
export function isEmailShaped(value: string): boolean {
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/u.test(value.trim());
}

/**
 * 1714 — Der Gründer stellt die FSK-Stufen seines Hauses selbst ein.
 *
 * Löst den Antrags-Weg für die Stufe ab (Aras, 1714q: „das der Haus selber
 * entscheiden kann, ohne den Weg zu mir").
 *
 * **Die Menge steht MIT in der unterschriebenen Zeile** — kanonisch, also
 * aufsteigend und doppelfrei, damit beide Seiten dieselbe Zeichenkette bilden.
 * Ohne sie wäre eine abgefangene Unterschrift für jede beliebige Menge gültig.
 * Eigener Verb-Teil (`space-fsk-set`), damit keine Unterschrift aus einem anderen
 * Verfahren derselben Kette hier durchgeht.
 *
 * **Nur der Gründer** — geprüft am Server (`isSpaceFounderActor`), nicht hier
 * (**S17**). Diese Funktion unterschreibt bloß.
 */
export async function setSpaceFskLevels(
  spaceId: string,
  gruenderId: string,
  levels: FskLevel[],
  auth: SpaceOwnerAuth,
): Promise<{ ok: true; fsk_stufen: FskLevel[] } | { ok: false; error: string }> {
  try {
    const menge = normalizeFskLevels(levels);
    if (!menge) return { ok: false, error: 'fsk_levels_invalid' };
    const timestamp = Date.now();
    const canonical = `space-fsk-set|${spaceId}|${gruenderId}|${timestamp}|${JSON.stringify(menge)}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/fsk/space-set`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        space_id: spaceId, gruender_id: gruenderId, fsk_stufen: menge,
        signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: json.error || `http_${res.status}` };
    return { ok: true, fsk_stufen: normalizeFskLevels(json.fsk_stufen) ?? menge };
  } catch {
    return { ok: false, error: 'offline' };
  }
}

/**
 * 4.11: Bulk-Lookup für den is_child-Backfill. Liefert pro angefragter
 * deviceId ein `true` (FSK 6/12 oder Verwalter eingetragen) oder `false`.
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
  deviceIds: string[],
): Promise<Record<string, boolean>> {
  return (await lookupIsChildOutcome(callerId, signingKey, deviceIds)).flags;
}

/**
 * `ok:false` = the server was not asked successfully (refused, offline,
 * unreadable) — worth a retry. `ok:true` with ids missing from `flags` = the
 * server answered and left those ids out on purpose (no shared house with the
 * caller): they stay unknown, no retry and never a cached `false`.
 */
async function lookupIsChildOutcome(
  callerId: string,
  signingKey: SigningKey,
  deviceIds: string[],
): Promise<{ ok: boolean; flags: Record<string, boolean> }> {
  if (!callerId || !Array.isArray(deviceIds) || deviceIds.length === 0) return { ok: true, flags: {} };
  // The server answers at most IS_CHILD_LOOKUP_CHUNK ids per call and drops
  // the rest without a word — a large roster left its tail "unknown" while the
  // caller saw a non-empty answer and set its done-marker. Ask in chunks; the
  // answer is all-or-nothing, so a caller that gets `{}` retries everything.
  const ids = Array.from(new Set(deviceIds.filter((id) => typeof id === 'string' && id)));
  const out: Record<string, boolean> = {};
  for (let i = 0; i < ids.length; i += IS_CHILD_LOOKUP_CHUNK) {
    const chunk = ids.slice(i, i + IS_CHILD_LOOKUP_CHUNK);
    try {
      const timestamp = Date.now();
      const canonical = `is-child-lookup|${callerId}|${timestamp}`;
      const signature = await signData(signingKey, canonical);
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { ...JSON_HEADERS, 'x-aregoland-id': callerId },
        body: JSON.stringify({ deviceIds: chunk, signature, timestamp }),
      });
      if (!res.ok) {
        // 429 (rate limit), 401 (clock skew / signature) and 5xx were all
        // silent before; the reason now stands in the console.
        const code = await res.json().then((j) => (j && typeof j === 'object' && typeof j.error === 'string' ? j.error : '')).catch(() => '');
        console.warn('[2945] is-child lookup refused', res.status, code);
        return { ok: false, flags: {} };
      }
      const data: unknown = await res.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        console.warn('[2945] is-child lookup: unreadable answer');
        return { ok: false, flags: {} };
      }
      // Only booleans for ids we asked about — anything else is not an answer.
      for (const id of chunk) {
        const v = (data as Record<string, unknown>)[id];
        if (typeof v === 'boolean') out[id] = v;
      }
    } catch (err) {
      console.warn('[2945] is-child lookup failed (offline?)', err);
      return { ok: false, flags: {} };
    }
  }
  return { ok: true, flags: out };
}

/** Server cap per `/is-child/lookup` call (`cleanIds.slice(0, 1000)` in server.js). */
const IS_CHILD_LOOKUP_CHUNK = 1000;

/** One pending retry per house after a failed enrichment (rate limit, offline). */
const isChildRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Past the server's one-minute rate window. */
const IS_CHILD_RETRY_MS = 65_000;
/**
 * Timer retries in a row per house before it waits for the next sync instead.
 * A permanent refusal (401, signature) must not re-arm every 65 s for ever.
 */
const IS_CHILD_RETRY_MAX = 3;
const isChildRetryCounts = new Map<string, number>();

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
    const raw = readLocal(SPACES_KEY);
    if (!raw) return false;
    const probe: any[] = JSON.parse(raw);
    const sp = Array.isArray(probe) ? probe.find((s) => s?.id === spaceId) : undefined;
    if (!sp || !Array.isArray(sp.members)) return false;
    const missing = sp.members
      .filter((m: any) => m && typeof m.deviceId === 'string' && typeof m.is_child !== 'boolean')
      .map((m: any) => m.deviceId as string);
    if (missing.length === 0) return false;
    const outcome = await lookupIsChildOutcome(callerId, signingKey, Array.from(new Set(missing)));
    if (outcome.ok) isChildRetryCounts.delete(spaceId);
    if (!outcome.ok) {
      // Not silent any more and not left to "the next sync, maybe": one retry
      // per house after the rate window, at most IS_CHILD_RETRY_MAX in a row.
      // The flag stays unknown meanwhile — never guessed.
      scheduleIsChildRetry(spaceId, callerId, signingKey);
      return false;
    }
    // Ids the server left out (no shared house) stay unknown — no retry loop.
    const result = outcome.flags;
    if (Object.keys(result).length === 0) return false;
    // Frisch nachladen — der Sync-Apply kann zwischenzeitlich geschrieben haben.
    const raw2 = readLocal(SPACES_KEY);
    const spaces2: any[] = raw2 ? JSON.parse(raw2) : probe;
    const sp2 = Array.isArray(spaces2) ? spaces2.find((s) => s?.id === spaceId) : undefined;
    if (!sp2 || !Array.isArray(sp2.members)) return false;
    let changed = false;
    for (const m of sp2.members) {
      if (
        m && typeof m.deviceId === 'string' && typeof m.is_child !== 'boolean'
        && Object.prototype.hasOwnProperty.call(result, m.deviceId)
      ) {
        m.is_child = !!result[m.deviceId];
        changed = true;
      }
    }
    if (changed) writeLocal(SPACES_KEY, JSON.stringify(spaces2));
    return changed;
  } catch (err) {
    console.warn('[2945] is-child enrichment failed', spaceId, err);
    return false;
  }
}

function scheduleIsChildRetry(spaceId: string, callerId: string, signingKey: SigningKey): void {
  if (isChildRetryTimers.has(spaceId) || typeof setTimeout !== 'function') return;
  const tries = isChildRetryCounts.get(spaceId) ?? 0;
  if (tries >= IS_CHILD_RETRY_MAX) return;
  isChildRetryCounts.set(spaceId, tries + 1);
  const timer = setTimeout(() => {
    isChildRetryTimers.delete(spaceId);
    void enrichSpaceIsChild(spaceId, callerId, signingKey).then((changed) => {
      if (changed) notifySpacesChanged();
    }).catch(() => {});
  }, IS_CHILD_RETRY_MS);
  isChildRetryTimers.set(spaceId, timer);
}

// ══ 1617 Schritt D: Gründer-Übertragung beantragen ═══════════════════════════
//
// Aras (1617c): „Wenn ein Gründer weg will, soll er dann das bei uns beantragen,
// nicht einfach selber machen. … Es geht um die Sicherheit z.b. eines Gemeindes,
// wir sollten es bestätigen und nicht bestätigung von App kommen."
//
// Vier Aufrufe, vier Schritte, und keiner lässt sich überspringen:
//   Antrag stellen → (ein Mensch bei uns gibt frei) → der künftige Gründer nimmt
//   selbst an → der Anker wandert. Dazu das Zurückziehen, solange nichts
//   passiert ist.

/** Was `GET /space-founder-transfer` über einen Antrag herausgibt. */
export interface FounderTransferRequest {
  id: number;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'completed';
  /** `abgebend` = ich habe ihn gestellt, `empfangend` = mir wird das Haus angeboten. */
  rolle: 'abgebend' | 'empfangend';
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  completed_at: string | null;
  rejection_reason: string | null;
  /**
   * Nur für den Abgebenden: die Kennung des künftigen Gründers. Daraus rechnet
   * seine App „beantragt für <Name>" aus der EIGENEN Mitglieder-Liste aus — den
   * Namen legt der Server dafür nicht ab (**R6**). Name, Institution,
   * Rückfrage-Adresse und Begründung liegen am Antrag auf dem Server und gehen
   * nicht an die App zurück; da liegt der Fall, und da liest ein Mensch.
   */
  neuer_gruender_id?: string;
  /**
   * Nur für den künftigen Gründer und nur bei `approved`: die vom abgebenden
   * Gründer unterschriebene P2P-Übergabe. Ohne sie verwerfen die Mitglieder den
   * `founderId`-Wechsel (863) — der neue Gründer hätte einen Server-Anker, den
   * sein eigenes Haus nicht kennt.
   */
  uebergabe?: import('./space-role-signature').FounderTransfer | null;
}

/**
 * Der Stand der Übertragung an diesem Haus — oder `null`.
 *
 * Der Server antwortet nur den beiden Beteiligten und jedem nur das, was ihn
 * angeht; ein unbeteiligtes Mitglied bekommt `null` und erfährt so wenig, ob es
 * einen Antrag gibt, wie ein Fremder. Gefragt wird nach der Sitzung, nicht nach
 * der aktuellen Gründerschaft — nach dem Vollzug ist der Antragsteller nicht
 * mehr Gründer und muss den Ausgang trotzdem lesen können (**S11**).
 */
export async function fetchFounderTransfer(spaceId: string): Promise<FounderTransferRequest | null> {
  try {
    const res = await fetch(`${BASE}/space-founder-transfer?space_id=${encodeURIComponent(spaceId)}`, {
      headers: spaceReadHeaders(spaceId),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.request ?? null;
  } catch {
    return null;
  }
}

/**
 * Stellt den Antrag. Gründer-signiert wie die beiden Antrags-Zwillinge
 * (1206/1422) — `gruender_id` wäre sonst eine blanke Behauptung, und
 * `GET /spaces` gibt Haus- und Gründer-Kennung jedes Hauses ohne Konto heraus.
 *
 * Der KÜNFTIGE Gründer steht mit im signierten String: sonst ließe sich eine
 * abgefangene Unterschrift auf einen anderen Empfänger umhängen.
 */
export async function submitFounderTransferRequest(data: {
  space_id: string;
  gruender_id: string;
  neuer_gruender_id: string;
  uebergabe: import('./space-role-signature').FounderTransfer;
  empfaenger_name: string;
  institution: string;
  email: string;
  begruendung: string;
  al_id?: string;
  platform?: string;
}, auth: SpaceOwnerAuth): Promise<
  | { ok: true; request_id: number }
  | { ok: false; error: string; fields?: string[]; field?: string }
> {
  try {
    const timestamp = Date.now();
    const canonical =
      `space-founder-transfer-request|${data.space_id}|${data.gruender_id}|${data.neuer_gruender_id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-founder-transfer-request`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ ...data, signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: json.error || `http_${res.status}`, fields: json.fields, field: json.field };
    return { ok: true, request_id: json.request_id };
  } catch {
    return { ok: false, error: 'network_error' };
  }
}

/** 3301 (U1b): what the server answers a founder's continuation. */
export type FounderContinueAnswer =
  | { ok: true; approval: import('@/app/lib/founder-transfer-approval').FounderTransferApproval }
  | { ok: false; error: string };

/**
 * 3301 (U1b part b, CEO 3301cl): the founder continues as another of HIS OWN
 * identities. Both identities sign
 * `space-founder-continue|<space>|<old>|<new>|<ts>` with their device keys;
 * the server checks that both stand under one person and that the old one is
 * the house's anchor, signs OUR approval of exactly this change and swings
 * the anchor (the FSK approval and invite codes go with it — same person).
 * The approval is what members check on the hand-over.
 */
export async function continueFounderOnServer(
  spaceId: string,
  from: { deviceId: string } & SpaceOwnerAuth,
  to: { deviceId: string } & SpaceOwnerAuth,
): Promise<FounderContinueAnswer> {
  try {
    const timestamp = Date.now();
    const canonical = `space-founder-continue|${spaceId}|${from.deviceId}|${to.deviceId}|${timestamp}`;
    const [old_signature, new_signature] = await Promise.all([signData(from.signingKey, canonical), signData(to.signingKey, canonical)]);
    const res = await fetch(`${BASE}/space-founder-continue`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        space_id: spaceId, old_id: from.deviceId, new_id: to.deviceId, timestamp,
        old_signature, old_public_key_jwk: from.publicKeyJwk,
        new_signature, new_public_key_jwk: to.publicKeyJwk,
      }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; approval?: unknown; error?: unknown };
    if (res.ok && data?.ok && data.approval && typeof data.approval === 'object') {
      return { ok: true, approval: data.approval as import('@/app/lib/founder-transfer-approval').FounderTransferApproval };
    }
    return { ok: false, error: typeof data?.error === 'string' ? data.error : `http_${res.status}` };
  } catch {
    return { ok: false, error: 'network_error' };
  }
}

/**
 * Zieht den eigenen Antrag zurück — auch einen schon freigegebenen, solange der
 * künftige Gründer noch nicht angenommen hat.
 *
 * Das ist die zweite Hälfte von **S11**: der Gründer sieht den Antrag an seinem
 * Haus, sobald er steht — auch einen, den er nicht gestellt hat —, und hat einen
 * Weg dagegen. Ohne ihn wäre die Freigabe eine Einbahnstraße.
 */
export async function withdrawFounderTransfer(
  spaceId: string, requestId: number, gruenderId: string, auth: SpaceOwnerAuth,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const timestamp = Date.now();
    const canonical = `space-founder-transfer-withdraw|${spaceId}|${requestId}|${gruenderId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-founder-transfer-withdraw`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        space_id: spaceId, request_id: requestId, gruender_id: gruenderId,
        signature, timestamp, gruender_public_key_jwk: auth.publicKeyJwk,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: json.error || `http_${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, error: 'network_error' };
  }
}

/**
 * Der künftige Gründer nimmt an. Erst dieser Aufruf lässt den Anker wandern.
 *
 * Warum er selbst unterschreiben MUSS (1521ag): Eine gespeicherte Kennung bei
 * der Eintragung aufzulösen wäre keine Prüfung — sie beantwortet nur, wer das
 * Etikett gerade hält. Eine Live-Unterschrift stellt den Menschen fest, nicht
 * das Etikett.
 *
 * Liefert die Übergabe-Urkunde gleich mit zurück, damit der Aufrufer sie ohne
 * zweiten Umlauf in sein Haus eintragen und an die Mitglieder weiterreichen
 * kann.
 */
export async function acceptFounderTransfer(
  spaceId: string, requestId: number, deviceId: string, auth: SpaceOwnerAuth,
): Promise<{ ok: true; uebergabe: import('./space-role-signature').FounderTransfer | null } | { ok: false; error: string }> {
  try {
    const timestamp = Date.now();
    const canonical = `space-founder-transfer-accept|${spaceId}|${requestId}|${deviceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-founder-transfer-accept`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        space_id: spaceId, request_id: requestId, device_id: deviceId,
        signature, timestamp, public_key_jwk: auth.publicKeyJwk,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: json.error || `http_${res.status}` };
    return { ok: true, uebergabe: json.uebergabe ?? null };
  } catch {
    return { ok: false, error: 'network_error' };
  }
}
