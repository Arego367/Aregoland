/**
 * Nest-Byte-Transport — reiner Gerät-zu-Gerät-Transport großer Datei-Bytes
 * (Fotos/Videos/Dokumente) für das Nest (Aufgabe 577h, Schicht 1, Weg B).
 *
 * OHNE Cloud-Anbieter, echtes Schicht-1-Nest: die Bytes fließen DIREKT zwischen den
 * eigenen Geräten. Der Server hilft NUR beim Sich-Finden (Paar-Raum-Signaling der
 * Mesh) und berührt die Bytes NIE — der einzige erlaubte Durchreich-Fall ist der
 * Live-Notweg (NAT/CGNAT, wie bei Anrufen), den die Mesh selbst handhabt.
 *
 * ZWEI Ziel-Arten:
 *  1. Browser-fähige eigene Geräte (Handy/Laptop) → über eine ZWEITE
 *     `DeviceSyncMesh`-Instanz (Paar-Raum-Präfix `nbrtc:`, eigenes Krypto-Material),
 *     getrennt vom Geräte-Sync. Anwendungs-Stückelung mit Backpressure, E2E pro Stück.
 *  2. Immer-an Nest-Speicher-Gerät (Daemon, 577c, Variante A) → es kann WebRTC von
 *     sich aus nicht initiieren; die Geräte laden die verschlüsselten Bytes DIREKT
 *     auf seine EIGENE erreichbare Adresse hoch — in Stücken und fortsetzbar
 *     (2916c, `nest-piece-client.ts`), ohne Größen-Grenze. Auth über ein aus dem
 *     Konto-Geheimnis (account-secret.ts, 662) abgeleitetes Bearer-Token — nur
 *     Konto-Geräte kennen es, der Server kann es nicht nachrechnen.
 *
 * WARTESCHLANGE (2916c): Was ein Nest nicht erreichte (aus, Netz weg, voll),
 * steht in `nest-upload-queue.ts` und wird erneut angeboten, sobald das Nest
 * wieder erreichbar sein könnte — App-Start, Netz zurück, Vordergrund, Nest-
 * Einstellungen gelesen, alle paar Minuten. Ein abgerissener Upload macht dort
 * weiter, wo das Nest steht.
 *
 * SPEICHER: eine Datei wird als `Blob` gereicht und nur stückweise gelesen
 * (`blob.slice`); im lokalen Bestand liegt sie als Blob (IndexedDB hält ihn auf
 * der Platte). Nie liegt ein großes Video am Stück im Arbeitsspeicher — außer
 * beim Empfang über die Mesh, der die Stücke noch sammelt.
 *
 * VERTEILUNG: Pro Datei fragt der Transport `routingPlan(area)` ab:
 *  - `emit=false` (`only-this`)  → nichts raus, lokal halten.
 *  - `emit=true`  (`all`)        → an alle Mit-Halter spiegeln, lokal behalten.
 *  - `drop=true`  (`not-this`)   → an die Halter schieben, NACH bestätigter Übergabe
 *                                  lokal löschen (sicheres Löschen, Schritt E).
 *
 * SICHERES LÖSCHEN: lokal erst löschen, wenn ein Halter den Empfang per Fingerabdruck
 * BESTÄTIGT hat (`nb_ack` mit ok=true, Hash geprüft) — nie blind.
 *
 * MOBILFUNK (939): Ein SELBSTTÄTIGES Anbieten (`offerObject(…, { auto: true })`,
 * Auto-Aufnahme) wartet aufs WLAN, solange „Auch im Mobilfunk hochladen" aus ist.
 * Gebremst wird erst die Verteil-Stufe — `hold` und `only-this` gehen nie ins Netz
 * und laufen darum ungebremst. Ein wartendes Element gilt als NICHT verteilt
 * (`confirmed: 0`), also greift das sichere Löschen unverändert: nichts wird lokal
 * weggeworfen.
 *
 * BROWSER-GRENZE (577k Punkt 4): die Byte-Bereiche gibt es nur in der nativen App.
 * Im Browser bleibt der Transport schlafend.
 */

import { setNestIdResolver } from "@/app/lib/nest/nest-seen";
import { getEudiHash, loadIdentity, readOwnClusterDevices } from "@/app/auth/identity";
import { ensureAccountSecret, getPrevAccountSecret } from "@/app/auth/account-secret";
import { isTauri } from "@/app/lib/tauri-bridge";
import { logDiag, shortId as diagShortId } from "@/app/lib/diagnostics";
import { DeviceSyncMesh } from "@/app/lib/device-sync-mesh";
import { enterTransferGate, type TransferKind } from "@/app/lib/transfer-gate";
import {
  deriveNestByteMaterial, sha256Hex, encryptString, decryptString,
  encryptBytes, decryptBytes, base64ToBytes, bytesToBase64,
  type NestByteMaterial,
} from "@/app/lib/nest/nest-byte-crypto";
import {
  areaForMime, type NestArea, type NestPlacementMap,
} from "@/app/lib/nest/nest-types";
import { routingPlan } from "@/app/lib/nest/nest-distribution";
// 851 Stufe 2 — Spiegelbild behalten statt löschen (not-this), 0.16 + 10.14.
import { makePreview, shouldMakePreview } from "@/app/lib/media-preview";
import { mayReplaceOriginalWithPreview } from "@/app/lib/media-reduce-consent";
import { putNestPreview, getNestPreview, dropNestPreview } from "@/app/lib/nest/nest-preview-store";
import { getNestPlacements, getNestKnownDeviceIds } from "@/app/lib/nest/nest-placement-sync";
import {
  putNestByteObject, getNestByteObject, hasNestByteObject, deleteNestByteObject,
} from "@/app/lib/nest/nest-byte-store";
// 939 — „Auch im Mobilfunk hochladen": bremst nur das SELBSTTÄTIGE Verteilen.
import { shouldDeferAutoUpload } from "@/app/lib/auto-upload-policy";
import { writeLocal, readLocal, localKey } from "@/app/lib/local-store";
import { nestFetch, NestUnreachableError, setNestLineRoute, setNestNetResolver, lineOnlyAddress } from "@/app/lib/nest/nest-auth";
import { setNestHomeResolver } from "@/app/lib/nest/nest-home-way";
import { sha256HexOfBlob } from "@/app/lib/sha256-stream";
import {
  NEST_WINDOW_CHUNKS, putNestWindow, getNestWindows, heldNestWindows, dropNestWindows, sweepNestWindows,
  windowBitmap, windowsFromBitmap,
} from "@/app/lib/nest/nest-partial-store";
import {
  uploadToNest, downloadFromNest, readNestRange, nestProvesHeld, openObjectMeta, type NestUploadOutcome, type NestPieceMaterial,
} from "@/app/lib/nest/nest-piece-client";
// 4307h: content sealed at rest — the keys stay on the account's devices.
import {
  nestRestAddress, nestRestFolderId, nestRestEntryId, nestRestSealMeta, nestRestOpenMeta, type NestRestKeys,
} from "@/app/lib/nest/nest-rest-crypto";
// 4307p: each Nest's own rest secret R (wrapped on the Nest, cached here).
import { nestRestKeysFor } from "@/app/lib/nest/nest-rest-secret";
import {
  enqueueNestUpload, loadNestQueue, removeNestQueueItem, dropNestQueueTarget, noteNestPeerTry,
  noteNestUploadId, noteNestUploadOutcome, type NestQueueItem,
} from "@/app/lib/nest/nest-upload-queue";
// 1830 — Rückholweg ohne Nest: Chat-Anhänge und Kreis-/Aufgaben-Anhänge
// (1759) von einem eigenen Gerät holen.
import { getChatMedia, getChatMediaBlob } from "@/app/lib/chat-media";
import { getAttachment } from "@/app/lib/group-attachments";
import { noteMediaHolding } from "@/app/lib/media-holders";
import { CoreCard, cardsReady, queryCard, queryCardOr, whenCards } from "@/app/lib/core/app-core";
import { SESSION_TOKEN_CHANGED_EVENT } from "@/app/auth/session-token";
import { diagErrorName } from "@/app/lib/diag-error";

// 5200c: the queue's rules (holder candidates and targets, an offer's end, one
// entry's round, waiting for Wi-Fi, the incoming transfers cleared, their caps
// and beats) are card 10's part `nestTransport` (cards module); this file keeps
// the sends, uploads, proofs, stores, the mesh's reach and the timers.
const rule = <T>(q: string, args: Record<string, unknown> = {}): T =>
  queryCard<T>(CoreCard.Cloud, { nestTransport: { q, ...args } });
const ruleJson = <T>(q: string, args: Record<string, unknown> = {}): T => JSON.parse(rule<string>(q, args)) as T;
const jt = (v: unknown): string => JSON.stringify(v ?? null);
interface QueueLimits { meshTarget: string; queueEveryMs: number; queueStartMs: number; maxIncoming: number; incomingStaleMs: number }
/** 939: does this file wait for Wi-Fi? Mobile data is asked only for what goes out by itself. */
const waitsForWifi = (auto: boolean): boolean => rule<boolean>("waitsForWifi", { auto, defer: auto ? shouldDeferAutoUpload() : false });

const ROOM_PREFIX = "nbrtc:";
// 5200d: the raw piece size (24,000 bytes before sealing), the offer's reply
// wait and the ack's wait are the core's (`rule("frame")`).
/** Backpressure: über dieser Puffer-Füllung pausieren, bis sie wieder abfließt. */
const BUFFER_HIGH = 256_000;
const BUFFER_LOW = 64_000;
/** The device-list seed's pace while the app is in front. */
const SEED_EVERY_MS = 60_000;
/** 3471: the device-list seed's pace while the app is in the background. */
const SEED_HIDDEN_MS = 5 * 60_000;
/** Medium holen (1830): so lange ohne jedes Lebenszeichen (Angebot, Stück,
 *  Absage) gilt die Anfrage als gescheitert. Jedes Stück setzt die Frist neu —
 *  ein großes Video darf dauern, eine stumme Leitung nicht. */
const MEDIA_IDLE_TIMEOUT_MS = 30_000;
/** 4220ax: how long a request over the line waits for the Nest's answer. */
const LINE_HTTP_TIMEOUT_MS = 120_000;
/**
 * 6380: a line request that goes this long without ANY frame from its Nest
 * means the line is dead though it counts open (WebKitGTK keeps such a
 * channel `open` for minutes) — the line is built anew at once.
 */
const LINE_SILENT_MS = 20_000;
/** 6380: a renewed line is not renewed again within this. */
const LINE_RENEW_GAP_MS = 60_000;
/**
 * 4220i: the original of a Kreis moment, asked by the MOMENT's id — each device
 * files a received medium under a fresh media id of its own (`moments.ts`), so
 * only the moment id is the same on two of my devices. The holder pot does not
 * list these; the answer is the proof, as for the others (1830f).
 */
export const MOMENT_HELD_PREFIX = "mom:";
/** 5200d: which store answers a media id — a chat medium (`cm-` + 16 hex), an
 *  attachment (`group-attachments.ts`) or a moment's original (4220i) — is the
 *  core's (`heldMedia`); `null` = not answered. */
type HeldKind = "chat" | "attachment" | "moment";
const heldMediaKind = (id: unknown): HeldKind | null => rule<HeldKind | null>("heldMedia", { id: jt(id) });
/** Was `mreq` beantwortet. Asked once the cards stand. */
function isHeldMediaId(id: unknown): id is string {
  return heldMediaKind(id) !== null;
}
/** Beim Lesen für die Mesh so viel auf einmal aus dem Blob holen (dann in
 *  CHUNK_RAW_BYTES-Stücke teilen) — ein `slice` je 24-KB-Stück wäre zäh. */
const MESH_READ_WINDOW_BYTES = 1024 * 1024;
// 5200c: the queue's mesh prefix (`mesh:<id>`), its beats and the incoming
// transfers' caps are the core's (`rule("limits")`).
/** Rückhol-HTTP-Anfragen (Liste/Objekt) hart deckeln, damit ein Speicher-Gerät,
 *  das die Verbindung annimmt aber nicht antwortet, die UI nicht hängen lässt (843). */
const RETRIEVE_FETCH_TIMEOUT_MS = 15_000;
// 4237t (CEO on 4237s): the Nest's address reaches the account's other devices
// — a value pot at the sync engine (`nest-endpoints-sync.ts`), so a Nest added
// on one device shows on all of them without typing it again.
const ENDPOINTS_KEY = localKey("aregoland_nest_endpoints", { travels: "pot", pot: "nest_endpoints" });
/** Fired after this device changed its Nest addresses (not after a synced list came in). */
export const NEST_ENDPOINTS_CHANGED_EVENT = "aregoland-nest-endpoints-changed";
/** 6280d: the stand-ins (own Nests of the account without an address here) changed. */
export const NEST_STAND_INS_EVENT = "aregoland-nest-stand-ins";
/**
 * 4307aq: a Nest confirmed it holds a new object (an upload ended — the button,
 * the automatic capture or the queue); `detail.area` names the area. The
 * area pages read their list again on it — before, „Hier liegt noch nichts"
 * stood after a put-up until the page was opened anew.
 */
export const NEST_OBJECTS_CHANGED_EVENT = "aregoland-nest-objects-changed";
/** 4352c: an own device became reachable on the byte mesh (`file-order-fetch.ts` listens). */
export const BYTE_MESH_PEER_UP_EVENT = "aregoland-byte-mesh-peer-up";
/** Fired after a list from another own device was taken (the UI re-reads). */
export const NEST_ENDPOINTS_SYNCED_EVENT = "aregoland-nest-endpoints-synced";
const CONFIRMED_KEY = localKey("aregoland_nest_byte_confirmed", {
  stays: "transport",
  why: "Wie viele Nest-Halter je Bereich die Bytes bestätigt haben, aus Sicht dieses Geräts.",
});

type ByteArea = Extract<NestArea, "photos" | "videos" | "documents">;

/**
 * Prüft + vereinheitlicht eine eingetippte Speicher-Geräte-Adresse: nur
 * `http`/`https`, ohne Schrägstrich am Ende (der Transport hängt den Pfad selbst
 * an). `null`, wenn es keine gültige Web-Adresse ist.
 *
 * Liegt hier statt in der Oberfläche, weil zwei Stellen dieselbe Schreibweise
 * brauchen: das Eintragen in den Einstellungen und die Konto-Rettung im
 * Onboarding. Zwei Schreibweisen derselben Adresse ergäben sonst zwei Einträge.
 */
export function normalizeNestEndpointUrl(raw: string): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    // 5200e: the form is the core's (`endpointUrl`); the platform parses. Read
    // through the closed answer: while the cards module loads, no address is taken.
    return queryCardOr<string | null, null>(CoreCard.Cloud, { nestTransport: { q: "endpointUrl", protocol: u.protocol, origin: u.origin, pathname: u.pathname } }, null);
  } catch {
    return null;
  }
}

/**
 * Blockiert der BROWSER diese Nest-Adresse, noch bevor irgendetwas losgeht
 * (2098br)? Eine `http://`-Adresse aus einer über `https` geladenen Seite ist
 * „gemischter Inhalt" — Chromium & Co. lassen die Anfrage gar nicht erst raus.
 * Der `fetch` wirft dann genau dasselbe wie bei einem toten Gerät, und die Karte
 * sagt „Nicht erreichbar", obwohl das Nest tadellos läuft. Genau die Sorte
 * Fehler, bei der man lange am Netzwerk sucht.
 *
 * Das lässt sich VORHER feststellen, ohne Probe-Anfrage — Schema gegen Schema.
 * Die Karte nennt dann den Grund, statt zu raten (**P14**).
 *
 * Die eingebettete Hülle (Tauri: `tauri://localhost`, `http://tauri.localhost`)
 * ist NICHT betroffen: eine Seite, die nicht über `https` geladen wurde,
 * beschränkt gemischte Inhalte nicht. Dort war der Grund die fehlende
 * CORS-Vorabfrage am Nest — und die ist am Gerät repariert.
 *
 * 4937al: a loopback address (`localhost`, `127.0.0.1`, `::1`,
 * `*.localhost`) is trusted by the browser and no mixed content — the same
 * exception `addressBlockedHere` (nest-auth.ts) makes before the fetch. Until
 * then this check said „blocked" for `http://127.0.0.1:8765` while the fetch
 * did go out: the card named a reason that was not the reason. (Not the
 * whole `addressBlockedHere`: its Tauri exception assumes a non-https page,
 * and the test app loads an https one.)
 */
export function nestUrlBlockedByPage(url: string): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.protocol !== "https:") return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:") return false;
    const host = u.hostname.replace(/^\[|\]$/g, "");
    return !(host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost"));
  } catch {
    return false;
  }
}

/** How long the „does anything answer?" check below may take. */
const NEST_ANSWER_PROBE_TIMEOUT_MS = 5_000;

/**
 * 4225: does ANYTHING answer at this Nest address, below the browser's CORS
 * rule? A `no-cors` request needs no preflight and no `Access-Control-Allow-
 * Origin` line: it resolves (with an unreadable answer) as soon as the device
 * answers at all, and throws only when nothing does. So after a failed Nest
 * call it tells „the Nest answers but the browser keeps its answers from the
 * app" (a Nest without the CORS answer of 2098br, or one that does not let
 * this app's origin in) apart from „the device does not answer". The answer
 * itself is never read — the check carries no account data and no token.
 */
export async function nestAnswersBelowCors(url: string): Promise<boolean> {
  // 6615: an address that resolves nowhere answers nothing — not asked.
  if (lineOnlyAddress(url)) return false;
  try {
    const origin = new URL(url).origin;
    await fetch(`${origin}/nest/health`, {
      mode: "no-cors",
      cache: "no-store",
      signal: AbortSignal.timeout(NEST_ANSWER_PROBE_TIMEOUT_MS),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 4225 (card 10.25): what a thrown Nest call means. No open line, a timeout or
 * a cancel is „does not answer" without asking further; any other throw asks
 * `nestAnswersBelowCors` — the device answers below CORS → `refused` (it
 * answers but does not let the app in), nothing answers → `unreachable`.
 * The scenario connection.nest-refused walks this rule on stand-in addresses.
 */
export async function nestThrowState(err: unknown, url: string): Promise<"refused" | "unreachable"> {
  if (err instanceof NestUnreachableError) return "unreachable";
  if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) return "unreachable";
  return (await nestAnswersBelowCors(url)) ? "refused" : "unreachable";
}

/**
 * 6280d: the stand-ins for the account's storage devices `ids` that have no
 * entry in `stored` (own or guest, by id in either form) — `http://nest-<16
 * hex of the id>.local:8765`, the 6264i form, which resolves nowhere and is
 * reached over the line by id. Each id once.
 */
export function nestStandIns(stored: readonly NestDeviceEndpoint[], ids: readonly string[]): NestDeviceEndpoint[] {
  const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
  const known = new Set(stored.filter((e) => !!e.deviceId).map((e) => hex(e.deviceId!)));
  const out: NestDeviceEndpoint[] = [];
  for (const id of ids) {
    const h = hex(id);
    if (!h || known.has(h)) continue;
    known.add(h);
    out.push({ url: `http://nest-${h.toLowerCase().slice(0, 16)}.local:8765`, deviceId: id });
  }
  return out;
}

/** 6632: the address list without the Nests of these devices (id in either form); an entry without an id stays. */
export function nestsWithout(list: readonly NestDeviceEndpoint[], deviceIds: readonly string[]): NestDeviceEndpoint[] {
  const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
  const gone = new Set(deviceIds.map(hex));
  return list.filter((e) => !(e.deviceId && gone.has(hex(e.deviceId))));
}

/** Konfiguriertes immer-an Nest-Speicher-Gerät (Daemon-Adresse). */
export interface NestDeviceEndpoint {
  /** Geräte-ID des Nest-Speicher-Geräts (Konto-Roster), falls bekannt. */
  deviceId?: string;
  /** Erreichbare Basis-Adresse, z.B. `https://nest.example.com:8443`. */
  url: string;
  /**
   * 5738: a place on someone else's Nest (nest-invite.ts `acceptNestInvite`):
   * `deviceId` is the place's own id, `placeId` its id on that Nest, `ownerName`
   * the name the owner sent with the invitation. Kept together or not at all
   * (core `nestCard` `clean`). Absent on an own Nest.
   */
  guest?: true;
  placeId?: string;
  ownerName?: string;
  /**
   * 6264p: the own Nest's address on the internet, set on its page („Adresse
   * im Internet“, a Nest at a hoster). Tried when `url` (its home address)
   * cannot be fetched, before the line (`nest-auth.ts` overNet). Never on a
   * guest place (core `nestCard` `clean`).
   */
  netUrl?: string;
}

/** 5354a: one guest place as the owner sees it (daemon places.js `ownerView`). */
export interface NestGuestRow {
  id: string;
  name: string;
  child: boolean;
  state: "invited" | "active";
  /** 5675: ms of the wipe while the place leaves, else null. */
  leavingUntil: number | null;
  /** A child's place: share only, no used figure. */
  space: { share: number; used?: number | null };
  online: boolean;
}

/** 5354a: `GET /nest/guests`. */
export interface NestGuestsView {
  guestsMax: number;
  ceiling: number;
  limit: number | null;
  /** The shares of all places together (bytes). */
  shares: number;
  /** 5354g: what a new place gets without a share; null before Nest 1.59 or without a limit. */
  defaultShare: number | null;
  guests: NestGuestRow[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The guest list as the Nest answered it, rows it cannot read left out; null when it is no list. */
export function readNestGuestsView(raw: unknown): NestGuestsView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const guestsMax = num(r.guestsMax);
  const ceiling = num(r.ceiling);
  if (guestsMax == null || ceiling == null || !Array.isArray(r.guests)) return null;
  const guests: NestGuestRow[] = [];
  for (const g of r.guests as unknown[]) {
    if (!g || typeof g !== "object") continue;
    const x = g as Record<string, unknown>;
    const sp = (x.space && typeof x.space === "object" ? x.space : {}) as Record<string, unknown>;
    const share = num(sp.share);
    if (typeof x.id !== "string" || typeof x.name !== "string" || share == null) continue;
    if (x.state !== "invited" && x.state !== "active") continue;
    guests.push({
      id: x.id, name: x.name, child: x.child === true, state: x.state,
      leavingUntil: num(x.leavingUntil), space: { share, used: num(sp.used) }, online: x.online === true,
    });
  }
  return { guestsMax, ceiling, limit: num(r.limit), shares: num(r.shares) ?? 0, defaultShare: num(r.defaultShare), guests };
}

/**
 * 5355: `GET /nest/diag` (daemon nest-diag.js, card 10 10.85) — how the Nest
 * is, in labels, counts, sizes and times only. It stays on this device; it
 * leaves only by the owner's tap on „Diagnose jetzt senden".
 */
export interface NestDiag {
  version: string | null;
  /** The last start: when (ms) and why (`update` | `host` | `service`). */
  start: { at: number; reason: string } | null;
  host: { securityPending: number | null; reboot: boolean | null } | null;
  line: { online: boolean; lastOkAt: number | null } | null;
  mail: { count: number | null; waiting: number | null; refused: { total: number; top: string | null } };
  /** „Fundsachen": what the Nest keeps but cannot sort (today: mail rows that do not read). */
  found: { kind: "mail"; size: number; at: number | null; why: string }[];
  errors: { at: number; area: string; code: string }[];
}

const word = (v: unknown): string | null => (typeof v === "string" && /^[a-z_]{1,24}$/.test(v) ? v : null);

/** The answer as the Nest gave it, parts it cannot read left out; null when it is no diagnostics answer. */
export function readNestDiag(raw: unknown): NestDiag | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.ok !== true || r.v !== 1) return null;
  const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
  const st = obj(r.start);
  const startAt = num(st?.at);
  const startReason = word(st?.reason);
  const host = obj(r.host);
  const line = obj(r.line);
  const mail = obj(r.mail) ?? {};
  const refused = obj(mail.refused) ?? {};
  const found: NestDiag["found"] = [];
  for (const f of Array.isArray(r.found) ? r.found as unknown[] : []) {
    const x = obj(f);
    const size = num(x?.size);
    if (!x || x.kind !== "mail" || size == null) continue;
    found.push({ kind: "mail", size, at: num(x.at), why: word(x.why) ?? "unreadable" });
  }
  const errors: NestDiag["errors"] = [];
  for (const e of Array.isArray(r.errors) ? r.errors as unknown[] : []) {
    const x = obj(e);
    const at = num(x?.at);
    const area = word(x?.area);
    const code = word(x?.code);
    if (at == null || !area || !code) continue;
    errors.push({ at, area, code });
  }
  return {
    version: typeof r.version === "string" ? r.version.slice(0, 16) : null,
    start: startAt != null && startReason ? { at: startAt, reason: startReason } : null,
    host: host ? { securityPending: num(host.securityPending), reboot: typeof host.reboot === "boolean" ? host.reboot : null } : null,
    line: line ? { online: line.online === true, lastOkAt: num(line.lastOkAt) } : null,
    mail: { count: num(mail.count), waiting: num(mail.waiting), refused: { total: num(refused.total) ?? 0, top: word(refused.top) } },
    found,
    errors,
  };
}

/** Einstellungs-Stand eines Nest-Speicher-Geräts (588b, GET/PUT /nest/settings). */
export interface NestSettings {
  ok: boolean;
  /** Geräte-ID des Nests (zum Verknüpfen mit dem Konto-Roster). */
  deviceId: string | null;
  /** Geräte-Name (Default „Nest (<hostname>)", bis in der App gesetzt). */
  deviceName: string;
  /** Roh eingetipptes Speicher-Limit (z.B. „500 GB"); leer = kein Limit. */
  storageLimitRaw: string;
  /** Eingetipptes Limit in Bytes oder null (= freier Platz der Platte). */
  limitBytes: number | null;
  /** Physische Auslastung (Bytes). */
  usedBytes: number;
  /**
   * 5669: what this place may fill — on an own Nest the owner's room (limit −
   * the guests' shares), on a guest place the guest's share. Missing on a Nest
   * before 1.47. 5740: the guest's storage bar uses it as its cap.
   */
  ceilingBytes?: number | null;
  /** 5675: a guest place its owner ended — read-only until `until` (ms), then wiped; null otherwise. */
  leaving?: { until: number } | null;
  /** Freier Platz der Platte (Bytes) oder null. */
  diskFreeBytes: number | null;
  /** 4225v: the Nest's program version; missing on a Nest from before. */
  version?: string | null;
  /** 4225v: how big the disk is (Bytes) — the limit check; null on S3. */
  diskTotalBytes?: number | null;
  /** 4225v: the update mode and what the updater found; missing on a Nest from before. */
  update?: NestUpdateState;
  /** 5352: what the machine under the Nest says of itself; null/missing without an updater or before its first look. */
  host?: NestHostState | null;
  /** 5584: the call relay — the person's choice and what runs; missing on a Nest before 1.44. */
  relay?: NestRelayState;
  /** 4225w: per byte area what lies here (count + bytes); `folders` = the synced folders' content (4225z/A). */
  areas?: Partial<Record<ByteArea | "folders", { count: number; bytes: number }>>;
  /** 4225w: the account's sync pots (Profil, Menschen, Alltag) together, in bytes. */
  accountBytes?: number | null;
  /** 4225w: a sealed rescue vault lies on this Nest. */
  hasRecoveryVault?: boolean;
  /**
   * 4307h: 1 = this Nest keeps content sealed at rest only (`rest: 1`); missing
   * on a Nest from before — it gets no uploads („Nest bitte aktualisieren").
   */
  rest?: number;
  /** 4307h: count + sealed bytes of the sealed objects (the Nest knows no more of them). */
  sealed?: { count: number; bytes: number };
  /**
   * 4307i: what still lies there in plain from before 4307h — distinct
   * contents, folder files and folders. The account's devices reseal it; the
   * Nest card shows how much is left.
   */
  legacyLeft?: { objects: number | null; files: number | null; folders: number | null; contents?: number | null; rows?: number | null };
}

/** 4307h: what the transport talks to ONE Nest with — the byte material and that Nest's at-rest keys (4307p). */
type TransportMaterial = NestByteMaterial & NestPieceMaterial;
/** The same with the keys known (a sealed write or read needs them). */
type RestMaterial = NestByteMaterial & { rest: NestRestKeys };

/** 4225z/A: one file of a synced folder as the Nest lists it. */
export interface NestFolderEntry { path: string; hash: string; size: number; mtime: number }
/** 4225z/A: one synced folder on the Nest (GET /nest/folders). */
export interface NestFolderInfo { id: string; name: string | null; device: string | null; count: number; bytes: number; updatedAt: string }

export type NestUpdateMode = "sofort" | "geplant" | "nie";
export type NestUpdateEvery = "day" | "week";

/** 4225v: the `update` block of GET /nest/settings (daemon/nest/nest-update.js). */
export interface NestUpdateState {
  /** false = this Nest has no updater yet (set up before 4225v). */
  installed: boolean;
  mode: NestUpdateMode;
  every: NestUpdateEvery;
  /** 1 = Monday … 7 = Sunday. */
  day: number;
  /** HH:MM, the Nest's local time. */
  time: string;
  /** The waiting version, or null. */
  available: string | null;
  state: "idle" | "updating" | "failed" | "requested";
  lastUpdateAt: string | null;
  lastError: string | null;
  checkedAt: string | null;
  /** „Geplant" with a waiting version: when it comes. */
  nextAt: string | null;
  /** 5353: the owner's wish for the switch „Sicherheitsupdates des Servers" (absent on a Nest before 5353). What the host does is `host.auto`. */
  hostUpdates?: NestHostUpdates;
}

/** 5353: the distro's security auto-update under the Nest — wished on or off. */
export type NestHostUpdates = "on" | "off";

/** 5352: the `host` block of GET /nest/settings (daemon/nest/nest-update.js `hostStateForApp`). null = not known. */
export interface NestHostState {
  /** „Debian 12". */
  system: string | null;
  /** The distro's own security auto-update is on. */
  auto: boolean | null;
  /** How many security updates wait. */
  securityPending: number | null;
  /** Since when at least one waits (ISO). */
  securitySince: string | null;
  /** When the host's packages last changed (ISO). */
  lastUpdateAt: string | null;
  /** A reboot is needed for an update to take effect. */
  reboot: boolean | null;
  /** 5353: the switch the root updater last set the host to; null = never set (older updater, or a host it cannot set). */
  autoWant?: NestHostUpdates | null;
  /** 5353: why setting it failed last time. */
  autoError?: string | null;
  /** When the updater looked (ISO). */
  at: string | null;
}

/** 5584: one port line the Nest's call relay needs (daemon/nest/nest-relay.js `neededPorts`). */
export interface NestRelayNeed { port: string; protocol: "udp+tcp" | "tcp" | "udp"; what: "turn" | "turns" | "media" }

/** 5584: the `relay` block of GET /nest/settings (daemon/nest/nest-relay.js `relayStateForApp`, card 10.74). */
export interface NestRelayState {
  /** false = no updater on this Nest: nothing can apply the choice. */
  installed: boolean;
  choice: "use" | "off";
  port: number;
  tlsPort: number;
  minPort: number;
  maxPort: number;
  /** The four ports are the default ones. */
  defaults: boolean;
  needs: NestRelayNeed[];
  /** The updater has not applied the current choice yet. */
  pending: boolean;
  running: boolean;
  /** „Anrufe über dein Nest: Ja". */
  through: boolean;
  /** 5679: the outside check — null = not checked. */
  reachable?: boolean | null;
  closedPort?: number | null;
  publicIp: string | null;
  error: string | null;
  at: string | null;
}

/**
 * 5585: short-lived credentials for the own Nest's call relay
 * (`GET /nest/turn-credentials`, daemon/nest/nest-relay.js `nestTurnCredentials`,
 * card 10.74) — the same shape as our server's `/turn-credentials`, plus the
 * Nest's outside address. `no` names why the Nest gives none.
 */
export type NestTurnAnswer =
  | { kind: "ok"; username: string; credential: string; ttl: number; urls: string[]; stunUrls: string[]; publicIp: string }
  | { kind: "no"; reason: "relay_off" | "not_running" | "closed" | "no_address" | "no_secret" | "owner_only" | "old_nest" }
  | { kind: "unreachable" };

/** 5584: what the Nest page sends for the call relay (strict on the Nest: `bad_relay`). */
export interface NestRelayPatch {
  choice?: "use" | "off";
  port?: number;
  tlsPort?: number;
  minPort?: number;
  maxPort?: number;
  defaults?: boolean;
}

export interface NestUpdatePatch {
  mode?: NestUpdateMode;
  every?: NestUpdateEvery;
  day?: number;
  time?: string;
  hostUpdates?: NestHostUpdates;
}

/** Ein auf einem Nest-Speicher-Gerät liegendes Objekt (Rückhol-Liste, 843). */
export interface NestRemoteObject {
  hash: string;
  area: ByteArea;
  /** Anzeige-Name (kann leer sein bei Alt-Objekten ohne gespeicherten Namen). */
  name: string;
  mime: string;
  sizeBytes: number;
  storedAt: string;
  /** Woher (Endpunkt-Adresse) — für den Rückhol-Fetch. */
  source: string;
  /** Liegt der Inhalt schon lokal in diesem Gerät? (dann kein Zurückholen nötig). */
  local: boolean;
}

/** Ergebnis einer Verteilung (für Aufrufer/Tests — kein UI-Lärm). */
export interface NestOfferResult {
  hash: string;
  area: ByteArea;
  /** Anzahl Halter (Geräte + Speicher-Geräte), die den Empfang bestätigt haben. */
  confirmed: number;
  /** Lokal gelöscht (nur bei `not-this` nach bestätigter Übergabe). */
  droppedLocal: boolean;
  /** Lokal gehalten (`all`/`only-this`). */
  heldLocal: boolean;
  /**
   * 939 — Das Verteilen hat aufs WLAN gewartet („Auch im Mobilfunk hochladen"
   * ist aus, das Gerät hängt erkannt am Mobilfunk). KEIN Fehler: die Bytes
   * liegen lokal, es ist nur noch nichts rausgegangen. Der Aufrufer merkt sich
   * das Element und bietet es erneut an, sobald WLAN da ist.
   */
  deferred: boolean;
}

// ── Wire-Format (über die Mesh; alle Inhalte E2E-verschlüsselt) ──────────────

interface OuterFrame {
  /** `nb` = Nest-Byte-Steuernachricht, `nc` = Nest-Byte-Stück. */
  t: "nb" | "nc";
  sender: string;
  iv: string;
  ct: string;
}

type ControlMsg =
  // `mediaId` (1830): das Angebot beantwortet eine Medien-Anfrage (`mreq`).
  | { k: "offer"; id: string; hash: string; area: ByteArea; name: string; mime: string; size: number; chunks: number; mediaId?: string }
  | { k: "have"; id: string; hash: string }
  // `have`/`win` (2916g): welche Fenster à `win` Stücke der Empfänger schon
  // hält (Bitkarte base64) — der Sender lässt sie aus. Ältere Sender
  // ignorieren beides und schicken alles; ältere Empfänger schicken es nicht.
  | { k: "need"; id: string; have?: string; win?: number }
  | { k: "skip"; id: string }
  | { k: "ack"; id: string; hash: string; ok: boolean }
  // Rückhol-Richtung (843): dieses Gerät BITTET einen Halter um einen Inhalt
  // (Fingerabdruck). Hält der Empfänger ihn, antwortet er mit einem normalen
  // `offer` (→ need → Stücke → ack) — der bestehende Empfangs-Pfad greift.
  | { k: "req"; id: string; hash: string }
  // Rückholweg ohne Nest (1830): ein Gerät bittet um die Bytes eines
  // Chat-Anhangs oder eines Anhangs an einem Kreis-Eintrag bzw. einer
  // Freigabe-Aufgabe (1759), adressiert über die Kennung — die ist auf allen
  // eigenen Geräten dieselbe (der Eintrag trägt sie), ein Fingerabdruck steht
  // dort nie.
  // Wer ihn hat, antwortet mit einem normalen `offer` (mit `mediaId`); wer nicht,
  // sagt es (`mnone`), damit der Fragende nicht bis zur Frist wartet.
  | { k: "mreq"; id: string; mediaId: string }
  | { k: "mnone"; id: string; mediaId: string }
  // 4220ax: `http`/`http-r` (a request to a Nest over the line under the
  // account key) are gone with 6116co — the line carries the envelope v2
  // (`nb2`) instead; such a frame is dropped (`handleControl`).
  | { k: "http"; id: string }
  | { k: "http-r"; id: string };

interface ChunkPayload {
  id: string;
  idx: number;
  /** base64 iv + ct des Klartext-Stücks. */
  iv: string;
  ct: string;
}

interface PendingSend {
  hash: string;
  area: ByteArea;
  /** Halter-Peers, die `need` gesagt haben — warten auf Stücke + Ack. */
  reply: Map<string, (m: OfferReply) => void>;
  ackResolve: Map<string, (ok: boolean) => void>;
}

/** Antwort eines Halters auf ein Angebot. */
type OfferReply = { k: "have" } | { k: "skip" } | { k: "need"; have?: string; win?: number };

interface IncomingTransfer {
  offer: Extract<ControlMsg, { k: "offer" }>;
  area: ByteArea;
  parts: (Uint8Array | undefined)[];
  got: number;
  fromPeer: string;
  /** Zeit der letzten Aktivität (Offer/Chunk) — für die Verfalls-Eviction. */
  touched: number;
  /** Speichern, wenn dieses Gerät den Bereich normal HÄLT (`plan.hold`). Ein
   *  reiner Rückhol-Empfang (843, `wanted`, aber Bereich nicht gehalten) wird NUR
   *  an den Aufrufer durchgereicht, NICHT lokal abgelegt — das Placement bleibt
   *  unangetastet (getBytes liest, restoreObject legt selbst ab). */
  persist: boolean;
  /**
   * Fortsetzbarer Empfang (2916g, nur bei `persist` ohne Medien-Kennung): je
   * {@link NEST_WINDOW_CHUNKS} Stücke ein Fenster, fertige Fenster liegen in
   * `nest-partial-store` — im RAM steht nur, was gerade ankommt.
   */
  windows?: {
    /** Fenster, die schon auf der Platte liegen (auch aus früheren Anläufen). */
    stored: Set<number>;
    /** Fenster im Aufbau: Stück-Puffer. */
    open: Map<number, { parts: (Uint8Array | undefined)[]; got: number }>;
    count: number;
    /** Abarbeitung nacheinander — Stücke kommen schneller, als IndexedDB schreibt. */
    chain: Promise<void>;
    finished: boolean;
  };
}

/** Eine laufende Medien-Anfrage (1830). */
/** 4352c: what a media fetch hands back — the checked bytes as a Blob (on the disk for a big one). */
export interface HeldMediaBlob {
  blob: Blob;
  mime: string;
  /**
   * Set when the Blob stands on windows on the disk: call it once the medium
   * is filed elsewhere — it drops the windows (the stale-window sweep takes
   * them otherwise). The Blob must not be read after it.
   */
  done?: () => Promise<void>;
}

interface WantedMedia {
  resolve: (got: HeldMediaBlob | null) => void;
  promise: Promise<HeldMediaBlob | null>;
  timer: ReturnType<typeof setTimeout>;
  /** Gefragte Geräte — nur deren Angebot/Absage zählt. */
  asked: Set<string>;
  /** Geräte, die abgesagt haben. Alle abgesagt → sofort `null`. */
  refused: Set<string>;
  /** Von wem gerade empfangen wird (das erste Angebot gewinnt). */
  from: string | null;
  /** 4220i: the pieces in so far, for a full view that shows the transfer. */
  onProgress?: (got: number, total: number) => void;
}

// 4307i/5200o: how often a reseal round runs per Nest, its lease and its
// bounds are the core's (`rule("resealLimits")`).
interface ResealLimits { gapMs: number; leaseMs: number; items: number; bytes: number; againMs: number }

export class NestByteTransport {
  private mesh: DeviceSyncMesh | null = null;
  private material: NestByteMaterial | null = null;
  /** Konto-Geheimnis, aus dem `material` stammt — erkennt eine Rotation (685). */
  private materialSecret: string | null = null;
  /** Das Material VOR der letzten Rotation — nur zum Lesen, solange Geschwister
   *  noch mit dem alten Schlüssel schicken (wie device-sync, 2916f). */
  private prevMaterial: NestByteMaterial | null = null;
  /**
   * 4307h: (Nest keys, plain hash) → hash of its sealed object. Sealing is
   * deterministic under one Nest's keys (4307p: each Nest has its own), so the
   * value holds per Nest; it comes from this device's own sealing or a sealed
   * meta an account device wrote, and makes the held proof v2 possible.
   */
  private ctHashes = new Map<string, string>();
  /** 4307h: sealed metas opened (the sealed string → its object meta, or null). */
  private openedMetas = new Map<string, Awaited<ReturnType<typeof openObjectMeta>>>();
  /** 4307h: per Nest and folder, the paths its plain list from before still holds. */
  private legacyFolderPaths = new Map<string, Set<string>>();
  /** 4307i: Nests a reseal round runs on now, and when the last one ended. */
  private resealing = new Set<string>();
  private resealAt = new Map<string, number>();
  /** Läuft `start()` gerade? Zwei Aufrufe dürfen keine zwei Meshes bauen (2916f). */
  private starting: Promise<void> | null = null;
  private ownDeviceId: string | null = null;
  private stopped = true;
  private seedTimer: ReturnType<typeof setInterval> | null = null;
  /** 3471: when the device list was last asked (the background tick spaces it). */
  private lastSeedAt = 0;
  /** Laufende eigene Sendungen, je Offer-ID. */
  private pending = new Map<string, PendingSend>();
  /** Laufende Empfänge, je Offer-ID. */
  private incoming = new Map<string, IncomingTransfer>();
  /** Rückhol-Wünsche (843): Fingerabdruck → Resolver + laufendes Versprechen.
   *  Ein eingehendes `offer` für einen gewünschten Inhalt wird angenommen, auch
   *  wenn dieses Gerät den Bereich sonst nicht hält (bewusstes Zurückholen). */
  private wanted = new Map<string, {
    resolve: (bytes: Uint8Array | null) => void;
    timer: ReturnType<typeof setTimeout>;
    promise: Promise<Uint8Array | null>;
  }>();
  /** Medien-Anfragen (1830), je Kennung. */
  private wantedMedia = new Map<string, WantedMedia>();
  /** 4220ax: requests sent to a Nest over the line, waiting for their `http-r`. */
  /** 6116bg: envelopes v2 sent over the line (`nb2`), by rid — answered only by the Nest asked. */
  private lineSealed = new Map<string, { from: string; resolve: (r: { status: number; body: Uint8Array } | null) => void; timer: ReturnType<typeof setTimeout> }>();
  /** 6266a: secret hand-overs sent over the line (`nr`), by rid — answered only by the Nest asked. */
  private lineRotate = new Map<string, { from: string; resolve: (r: { status: number; body: Uint8Array } | null) => void; timer: ReturnType<typeof setTimeout> }>();
  /** 6380: per peer, when its last frame came — a line request's silence watch reads it. */
  private lastFrameAt = new Map<string, number>();
  /** 6380: per peer, when its line was last renewed for silence. */
  private renewedAt = new Map<string, number>();
  /** Nest-Warteschlange (2916c): Objekte, an denen gerade gearbeitet wird. */
  private inflight = new Map<string, Promise<number>>();
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private queueStartTimer: ReturnType<typeof setTimeout> | null = null;
  private draining: Promise<void> | null = null;
  private drainAgain = false;
  private onOnline = () => { void this.seedPeers(); this.kickQueue(); };
  /**
   * 6803: the device list is answered only to a session token, and a run has
   * none before its `auth_ok` (3359). The first seed often ran before it, got
   * no answer, and the line to the own Nest came up only with the next 60-s
   * tick: 61 s instead of 2 s after the start. As in device-sync (1840), a new
   * token asks at once; both share the one request (3390).
   */
  private onSessionToken = () => { void this.seedPeers(); };
  /** Back in front: the background pace may have left the list old (3471). */
  private onVisible = () => {
    if (document.visibilityState === "visible" && Date.now() - this.lastSeedAt >= SEED_EVERY_MS) void this.seedPeers();
  };
  /** 6803: when the device list last named this device, i.e. the peers were set by it (0 = not in this run). */
  peersSetAt = 0;

  // ── Lebenszyklus ────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    if (!this.stopped) return;
    if (!this.starting) this.starting = this.doStart().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async doStart(): Promise<void> {
    // 577k point 4 kept the browser out (it cannot reach a Nest's address at
    // home). 4354e: it reaches its Nest over the direct line now — `nestFetch`
    // takes only the line for such an address (`addressBlockedHere`); the
    // browser starts once a Nest is entered (`startNestByteTransport`).
    const eudi = getEudiHash();
    const identity = loadIdentity();
    if (!eudi || !identity) return;
    this.ownDeviceId = identity.deviceId;
    // Über ensureMaterial, damit das Geheimnis mitgemerkt wird und eine spätere
    // Rotation (685) erkannt wird — vorher blieb hier der alte Schlüssel stehen.
    const material = await this.ensureMaterial();
    if (!material) return;
    this.stopped = false;
    setNestLineRoute(
      (url, env) => this.sealedOverLine(url, env),
      (url, method, body, timeoutMs) => this.rotateOverLine(url, method, body, timeoutMs),
      (url) => this.lineStands(url),
    );
    // 4220bb: which Nest answered at an address — for its „zuletzt gesehen" (`nest-seen.ts`).
    setNestIdResolver((origin) => this.getShownEndpoints().find((ep) => { try { return new URL(ep.url).origin === origin; } catch { return false; } })?.deviceId ?? null);
    this.mesh = new DeviceSyncMesh({
      onFrame: (raw, fromPeer) => { void this.onFrame(raw, fromPeer); },
      // Ein eigenes Gerät ist (wieder) erreichbar → was es noch bekommen soll,
      // jetzt anbieten (2916g, dieselbe Warteschlange wie für die Nester).
      onPeerReachable: (peerId) => {
        // 7285: what went into the line before this one gets no answer any more.
        this.endLineWaits(peerId);
        this.kickQueue();
        // 4352c: an own device came up — a sister fetches the bytes of waiting files now.
        try { window.dispatchEvent(new Event(BYTE_MESH_PEER_UP_EVENT)); } catch { /* SSR/tests */ }
      },
    }, ROOM_PREFIX);
    this.mesh.start(material.channelId, this.ownDeviceId);
    // Before the first ask: a token that comes while it is out must not be missed.
    if (typeof window !== "undefined") {
      window.addEventListener(SESSION_TOKEN_CHANGED_EVENT, this.onSessionToken);
      window.addEventListener("online", this.onOnline);
      document.addEventListener("visibilitychange", this.onVisible);
    }
    await this.seedPeers();
    // Neu verknüpfte Geräte regelmäßig nachziehen (wie device-sync.maybeReseed).
    // 3471: in the background only every SEED_HIDDEN_MS, like device-sync since
    // 3435b — this was the second `/identity/list` a minute on an idle device
    // (#73, #78, #81). A new token, network back and coming to the front seed at once.
    this.seedTimer = setInterval(() => {
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      if (hidden && Date.now() - this.lastSeedAt < SEED_HIDDEN_MS) return;
      void this.seedPeers({ tick: true });
    }, SEED_EVERY_MS);
    this.seedTimer.unref?.();
    // Halbe Empfänge, die seit 7 Tagen nicht weiterkamen, wegräumen (2916g).
    void sweepNestWindows().catch(() => { /* nächster Start */ });
    // Nest-Warteschlange (2916c): beim Start, bei Netz-Rückkehr, regelmäßig.
    // 5200c: the beats are the core's (cards module).
    if (!cardsReady()) await whenCards();
    if (this.stopped) return;
    const beats = ruleJson<QueueLimits>("limits");
    this.queueStartTimer = setTimeout(() => this.kickQueue(), beats.queueStartMs);
    this.queueTimer = setInterval(() => this.kickQueue(), beats.queueEveryMs);
  }

  stop(): void {
    this.stopped = true;
    setNestLineRoute(null);
    setNestIdResolver(null);
    for (const r of this.lineSealed.values()) { clearTimeout(r.timer); r.resolve(null); }
    this.lineSealed.clear();
    for (const r of this.lineRotate.values()) { clearTimeout(r.timer); r.resolve(null); }
    this.lineRotate.clear();
    if (this.seedTimer) { clearInterval(this.seedTimer); this.seedTimer = null; }
    if (this.queueTimer) { clearInterval(this.queueTimer); this.queueTimer = null; }
    if (this.queueStartTimer) { clearTimeout(this.queueStartTimer); this.queueStartTimer = null; }
    if (typeof window !== "undefined") {
      window.removeEventListener(SESSION_TOKEN_CHANGED_EVENT, this.onSessionToken);
      window.removeEventListener("online", this.onOnline);
      document.removeEventListener("visibilitychange", this.onVisible);
    }
    if (this.mesh) { this.mesh.stop(); this.mesh = null; }
    // Laufende Sendungen sauber abschließen lassen (sonst hinge sendToPeer bis zum
    // Ack-Timeout): alle offenen Resolver negativ auflösen, dann erst leeren.
    for (const p of this.pending.values()) {
      for (const r of p.reply.values()) r({ k: "skip" });
      for (const r of p.ackResolve.values()) r(false);
    }
    this.pending.clear();
    this.incoming.clear();
    // Offene Rückhol-Wünsche (843) negativ auflösen, sonst hinge fetchViaMesh.
    for (const w of this.wanted.values()) { clearTimeout(w.timer); w.resolve(null); }
    this.wanted.clear();
    for (const w of this.wantedMedia.values()) { clearTimeout(w.timer); w.resolve(null); }
    this.wantedMedia.clear();
  }

  private async seedPeers(opts?: { tick?: boolean }): Promise<void> {
    if (this.stopped || !this.mesh) return;
    this.lastSeedAt = Date.now();
    try {
      // Cluster-relativ (683a): nur Geräte des eigenen Profil-Clusters — ein
      // abgespaltenes Profil wählt nicht die Paar-Räume des Haupt-Clusters an.
      // 3536i: the 60-s tick may share a recent answer with the device sync's tick.
      const { devices, self: ownEntry } = await readOwnClusterDevices(undefined, opts);
      // 1131a: Nur eine Antwort, in der das eigene Gerät steht, darf die Peer-Menge
      // setzen — `setPeers` baut weggefallene Leitungen ab. Ohne diesen Riegel riss
      // jeder Registry-Ausfall (leere Antwort im 60-s-Takt) alle Nest-Leitungen ab,
      // und ein aus der Registry entferntes Gerät hätte die Antwort über einen
      // FREMDEN Cluster auf die eigenen Geschwister angewandt. Keine Antwort
      // verkleinert nichts (S10) — die Leitungen bleiben, das nächste Intervall
      // versucht es erneut.
      if (ownEntry !== "listed") return;
      this.noteAccountNests(devices.filter((d) => d.isStorageDevice).map((d) => d.deviceId));
      if (this.stopped || !this.mesh) return;
      await this.mesh.setPeers(devices.map((d) => d.deviceId));
      this.peersSetAt = Date.now();
    } catch { /* best-effort — ohne Netz greift das nächste Intervall */ }
  }

  // ── Senden: eine neue/lokale Datei verteilen ─────────────────────────────────

  /**
   * Eine Datei ins Nest geben: lokal halten/spiegeln/wegschieben gemäß
   * `routingPlan(area)`. `area` wird aus dem MIME abgeleitet, falls nicht gesetzt.
   * Reines P2P — wartet NICHT ewig: erreichbare Halter bekommen die Bytes jetzt,
   * nicht erreichbare beim nächsten Treffen (erneuter Aufruf / Sync).
   *
   * `opts.auto` (939) markiert das SELBSTTÄTIGE Anbieten (Auto-Aufnahme). Nur
   * dort greift die Mobilfunk-Bremse — und zwar erst an der Verteil-Stufe: das
   * lokale Ablegen (`hold`) und „nur auf diesem Gerät behalten" (`emit=false`)
   * gehen nie ins Netz und dürfen darum nie warten. „In mein Nest legen" ist
   * eine bewusste Handlung des Nutzers und läuft immer.
   */
  async offerObject(input: {
    name: string; mime: string; blob: Blob; area?: ByteArea;
  }, opts: { auto?: boolean } = {}): Promise<NestOfferResult> {
    // 3835c: the queue below is the core's (cards module); 4459g: the area too.
    if (!cardsReady()) await whenCards();
    const area = input.area ?? areaForMime(input.mime);
    // Fingerabdruck mitlaufend (2916c) — die Datei kommt nie am Stück in den Speicher.
    const hash = await sha256HexOfBlob(input.blob);
    const map: NestPlacementMap = getNestPlacements();
    const known = this.knownHolderCandidates();
    const plan = routingPlan(map, area, this.ownDeviceId ?? "", known);

    // Lokal halten (all/only-this) — Inhalt inhalts-adressiert ablegen.
    if (plan.hold) {
      await putNestByteObject({
        hash, area, name: input.name, mime: input.mime,
        sizeBytes: input.blob.size, blob: input.blob,
        storedAt: new Date().toISOString(),
      });
    }

    // `only-this` (emit=false): nichts raus.
    if (!plan.emit) {
      return { hash, area, confirmed: 0, droppedLocal: false, heldLocal: plan.hold, deferred: false };
    }

    // 939 — Mobilfunk-Bremse GENAU HIER: alles darüber ist rein örtlich, ab hier
    // gehen Bytes ins Netz. Wartet es, bleibt `confirmedHolders` auf 0 — damit
    // greift unten von selbst der bestehende „kein Halter erreichbar"-Zweig:
    // lokal behalten, NIE blind löschen. Das sichere Löschen bleibt also
    // unangetastet, ohne dass es hier einen Sonderweg braucht.
    const deferred = waitsForWifi(opts.auto ?? false);

    // Die Nester, die diesen Bereich halten, kommen in die Warteschlange — auch
    // wenn es gleich klappt: steht der Eintrag, kann ein Abriss mitten im
    // Upload später weitermachen (2916c). Bei `deferred` holt ihn die
    // Warteschlange, sobald WLAN da ist.
    enqueueNestUpload({
      hash, area, name: input.name, mime: input.mime, sizeBytes: input.blob.size,
      auto: opts.auto ?? false, drop: plan.drop,
    }, this.queueTargetsFor(plan.targets));

    // An die Halter-Ziele verteilen (eigene Geräte über die Mesh + Nester).
    const confirmedHolders = deferred ? 0 : await this.distribute(hash, area, input, plan.targets);

    // Sicheres Löschen (not-this): lokal NUR löschen, wenn ein Halter bestätigt hat.
    // 5200c: what happens to the file here is the core's (`offerEnd`).
    const endArgs = { drop: plan.drop, hold: plan.hold, confirmed: confirmedHolders, consent: confirmedHolders > 0 && mayReplaceOriginalWithPreview() };
    let end = ruleJson<{ do: "none" | "askHad" | "keep" | "preview" | "store"; droppedLocal: boolean; heldLocal: boolean }>("offerEnd", endArgs);
    if (end.do === "askHad") end = ruleJson("offerEnd", { ...endArgs, had: await hasNestByteObject(hash) });
    if (end.do === "preview") {
      await this.dropToPreview(hash, input.mime, input.blob);
    } else if (end.do === "store") {
      await putNestByteObject({
        hash, area, name: input.name, mime: input.mime,
        sizeBytes: input.blob.size, blob: input.blob,
        storedAt: new Date().toISOString(),
      });
    }

    if (confirmedHolders > 0) this.recordConfirmed(area, confirmedHolders);
    // `keep` (940): bei `drop` ohne Erlaubnis bleibt das Objekt lokal liegen —
    // das ist ein Halten, auch wenn der Plan es nicht vorsah.
    return {
      hash, area, confirmed: confirmedHolders, droppedLocal: end.droppedLocal,
      heldLocal: end.heldLocal,
      deferred,
    };
  }

  /**
   * 851 Stufe 2: statt ganz zu löschen ein Spiegelbild behalten — ein Halter hat
   * das Volloriginal bestätigt (nie das einzige Exemplar weg), „Original laden"
   * holt es über den Rückholweg (restoreObject) zurück.
   */
  private async dropToPreview(hash: string, mime: string, blob: Blob): Promise<void> {
    if (shouldMakePreview(mime, blob.size)) {
      try {
        const preview = await makePreview(blob, mime);
        if (preview) await putNestPreview(hash, preview);
      } catch {
        /* Spiegelbild ist best effort */
      }
    }
    await deleteNestByteObject(hash);
  }

  /**
   * Die Nest-Adressen, die laut Verteilung HALTER sind (Geräte-ID ∈ targets).
   * NUR die — sonst zählte ein blinder Upload an ein nicht-zuständiges Gerät
   * als „Halter bestätigt" und ein `not-this`-Inhalt würde fälschlich lokal
   * gelöscht (sicheres Löschen, Schritt E). Endpunkte ohne bekannte Geräte-ID
   * werden übersprungen (kein Lösch-Beleg).
   */
  /**
   * 2949f (M7): The devices a plan may pick holders from — the account's own
   * devices AND every Nest whose id is bound to its address. A Nest is on
   * neither list the plan read before: it is not on the device mesh (the
   * roster fills there) and never writes a placement. So no Nest was ever a
   * holder, and no byte ever went to one over HTTP. With no placement of its
   * own it gets the default (`all`) — it holds every area.
   */
  private knownHolderCandidates(): string[] {
    return ruleJson<string[]>("candidates", { known: jt(getNestKnownDeviceIds()), eps: jt(this.getEndpoints()) });
  }

  /**
   * 2949f (M7): Bind the device id of every Nest address that has none yet.
   * Until now only opening its settings card did that — a Nest adopted in the
   * account recovery (onboarding) or never opened stayed unbound and was never
   * a target. `fetchNestSettings` binds on the way.
   */
  private bindingNow = new Set<string>();
  private bindUnboundEndpoints(): void {
    for (const ep of this.getEndpoints()) {
      if (ep.deviceId || this.bindingNow.has(ep.url)) continue;
      this.bindingNow.add(ep.url);
      void this.fetchNestSettings(ep.url).finally(() => this.bindingNow.delete(ep.url));
    }
  }

  private nestTargetsFor(targets: string[]): string[] {
    return ruleJson<string[]>("nestTargets", { targets: jt(targets), eps: jt(this.getEndpoints()) });
  }

  /**
   * Die Ziele eines Objekts in der Warteschlange: jedes Nest unter seiner
   * Adresse, jedes andere eigene Halter-Gerät als `mesh:<Geräte-ID>` (2916g) —
   * so wird auch ein Gerät, das gerade aus ist, beim nächsten Treffen bedient.
   */
  private queueTargetsFor(targets: string[]): string[] {
    return ruleJson<string[]>("queueTargets", { targets: jt(targets), eps: jt(this.getEndpoints()), own: jt(this.ownDeviceId) });
  }

  /** Verteilt eine Datei an die Halter-Geräte (Mesh) UND die Speicher-Geräte (HTTP) —
   *  über ihren Warteschlangen-Eintrag, derselbe Weg wie das spätere Erneut-Anbieten. */
  private async distribute(
    hash: string, _area: ByteArea,
    input: { name: string; mime: string; blob: Blob },
    _targets: string[],
  ): Promise<number> {
    return this.workQueueItem(hash, input.blob);
  }

  // ── Nest-Warteschlange (2916c) ───────────────────────────────────────────────

  /** Die Warteschlange bald abarbeiten (mehrfache Anstöße fallen zusammen). */
  kickQueue(): void {
    if (this.stopped) return;
    this.bindUnboundEndpoints();
    if (this.draining) { this.drainAgain = true; return; }
    this.draining = this.drainQueue().finally(() => {
      this.draining = null;
      if (this.drainAgain) { this.drainAgain = false; this.kickQueue(); }
    });
  }

  /** Alle Einträge der Reihe nach. Ein Nest, das gerade nicht antwortet oder
   *  „voll" sagt, wird in diesem Durchgang nicht weiter gefragt. */
  private async drainQueue(): Promise<void> {
    // 3835c: the queue is the core's (card 10, cards module) — a drain at the
    // start waits for the module instead of failing.
    if (!cardsReady()) await whenCards();
    const skip = new Set<string>();
    for (const item of loadNestQueue()) {
      if (this.stopped) return;
      if (waitsForWifi(item.auto)) continue; // 939: wartet aufs WLAN
      await this.workQueueItem(item.hash, null, skip);
    }
  }

  /**
   * Einen Eintrag an seine Nester bringen. Gibt zurück, wie viele Nester ihn
   * JETZT bestätigt haben. Läuft je Objekt nur einmal gleichzeitig.
   */
  private workQueueItem(hash: string, blob: Blob | null, skip: Set<string> = new Set()): Promise<number> {
    const running = this.inflight.get(hash);
    if (running) return running;
    const run = this.runQueueItem(hash, blob, skip).finally(() => this.inflight.delete(hash));
    this.inflight.set(hash, run);
    return run;
  }

  private async runQueueItem(hash: string, given: Blob | null, skip: Set<string>): Promise<number> {
    if (!cardsReady()) await whenCards();
    const item = loadNestQueue().find((i) => i.hash === hash);
    if (!item) return 0;
    if (!(await this.ensureMaterial())) return 0;
    // Die Bytes liegen lokal — oder nicht mehr (sicher gelöscht, weil ein anderer
    // Halter bestätigt hat): dann ist nichts mehr zu tun.
    const blob = given ?? (await getNestByteObject(hash))?.blob ?? null;
    if (!blob) { removeNestQueueItem(hash); return 0; }
    // Nur Ziele, die laut Verteilung (noch) Halter sind und eingetragen bleiben.
    const plan = routingPlan(getNestPlacements(), item.area, this.ownDeviceId ?? "", this.knownHolderCandidates());
    const due = this.queueTargetsFor(plan.targets);
    let confirmed = 0;
    // 5200c: what each address of the entry gets now is the core's (`queueSteps`).
    const steps = ruleJson<Array<{ url: string; do: "drop" | "skip" | "mesh" | "nest"; peer?: string }>>("queueSteps", {
      targets: jt(Object.keys(item.targets)), due: jt(due), skip: jt([...skip]),
    });
    for (const { url, do: what, peer } of steps) {
      if (what === "drop") { dropNestQueueTarget(hash, url); continue; }
      if (what === "skip") continue;
      // Eigenes Gerät über die Mesh (2916g): nur wenn es gerade erreichbar ist —
      // sonst bleibt es stehen bis zum nächsten Treffen (onPeerReachable).
      if (what === "mesh") {
        const peerId = peer!;
        if (!this.mesh?.isReachable(peerId)) continue;
        const sent = await this.sendToPeer(peerId, hash, item.area, { name: item.name, mime: item.mime, blob });
        if (sent) confirmed++;
        noteNestPeerTry(hash, url, sent);
        continue;
      }
      const mat = await this.matFor(url);
      if (!mat) { skip.add(url); continue; }
      const outcome = await this.uploadToNestDevice(url, item, blob, mat);
      // 2949f (M2): the upload is done on `ok` — but as a HOLDER (and with it as
      // permission to drop the original here) the Nest counts only with its
      // proof. A Nest from before 2949f keeps the original on this device.
      // 4307h: proof v2 over the sealed bytes this device sealed.
      const after = ruleJson<{ prove: boolean; skip: boolean }>("afterUpload", { kind: outcome.kind });
      if (after.prove && (await nestProvesHeld(url, mat, item.hash, (outcome.kind === "ok" ? outcome.ctHash : null) ?? (await this.ctOf(mat, item.hash))))) confirmed++;
      if (after.skip) skip.add(url);
    }
    if (confirmed > 0) this.recordConfirmed(item.area, confirmed);
    // `not-this`: kam es erst jetzt auf ein Nest, darf es lokal weichen — mit
    // denselben Riegeln wie beim ersten Anbieten (940: nichts wegnehmen ohne
    // Erlaubnis dieses Geräts). Beim ersten Anbieten entscheidet offerObject selbst.
    if (rule<boolean>("queueDrop", { confirmed, drop: item.drop, given: !!given, consent: mayReplaceOriginalWithPreview() })) {
      await this.dropToPreview(hash, item.mime, blob);
    }
    return confirmed;
  }

  /** Ein Objekt an EIN Nest (in Stücken, fortsetzbar) und den Stand im Eintrag festhalten. */
  private async uploadToNestDevice(
    url: string, item: NestQueueItem, blob: Blob, mat: TransportMaterial,
  ): Promise<NestUploadOutcome> {
    const pass = enterTransferGate("nest", "send");
    let outcome: NestUploadOutcome;
    try {
      outcome = await uploadToNest(url, mat, {
        hash: item.hash, area: item.area, name: item.name, mime: item.mime, blob,
        uploadId: item.targets[url]?.uploadId ?? null,
      }, {
        mayContinue: () => !this.stopped && !waitsForWifi(item.auto),
        onUploadId: (id) => noteNestUploadId(item.hash, url, id),
        beforePiece: (n) => pass.bytes(n),
      });
    } finally {
      pass.done();
    }
    if (outcome.kind === "ok" && outcome.ctHash) await this.noteCtHash(mat, item.hash, outcome.ctHash);
    if (outcome.kind !== "ok") logDiag("sync", "nest device upload", `result=${outcome.kind}${outcome.kind === "interrupted" && outcome.outdated ? " outdated" : ""}${outcome.kind === "interrupted" && outcome.why ? " " + outcome.why : ""}`); // 564b, 4465c
    // The target's state machine is the core's (3835c): ok = done there,
    // „voll" only while the Nest says it (2916d), rejected = from the start.
    noteNestUploadOutcome(item.hash, url, outcome);
    return outcome;
  }

  /** Eine Datei an EIN Mesh-Peer-Gerät schicken (Offer → Stücke → Ack). */
  private async sendToPeer(
    peerId: string, hash: string, area: ByteArea,
    input: { name: string; mime: string; blob: Blob },
    opts: { mediaId?: string; gate?: TransferKind } = {},
  ): Promise<boolean> {
    if (!this.mesh) return false;
    const id = crypto.randomUUID();
    const size = input.blob.size;
    // 5200d: the piece count and the waits are the core's.
    if (!cardsReady()) await whenCards();
    const frame = ruleJson<{ chunks: number; pieceBytes: number; replyWaitMs: number; ackWaitMs: number }>("frame", { size });
    const chunks = frame.chunks;
    const CHUNK_RAW_BYTES = frame.pieceBytes;
    const pending: PendingSend = { hash, area, reply: new Map(), ackResolve: new Map() };
    this.pending.set(id, pending);
    try {
      // Offer senden, auf have/need/skip warten.
      const replyP = new Promise<OfferReply>((resolve) => {
        pending.reply.set(peerId, resolve);
      });
      await this.sendControl(peerId, {
        k: "offer", id, hash, area, name: input.name, mime: input.mime,
        size, chunks,
        ...(opts.mediaId ? { mediaId: opts.mediaId } : {}),
      });
      const reply = await withTimeout<OfferReply>(replyP, frame.replyWaitMs, { k: "skip" });
      // 5200d: what the reply means is the core's — `done`: the holder has it
      // already (dedup), `refused`: it does not hold this area, `send`: the pieces,
      // `resume` (2916g): the windows it holds stay out.
      const meant = ruleJson<{ do: "done" | "refused" | "send"; resume: boolean }>("reply", {
        k: reply.k, have: jt(reply.k === "need" ? reply.have : null), win: jt(reply.k === "need" ? reply.win : null),
      });
      if (meant.do === "done") return true;
      if (meant.do === "refused") return false;
      const held = meant.resume && reply.k === "need" && reply.have
        ? windowsFromBitmap(reply.have, Math.ceil(chunks / NEST_WINDOW_CHUNKS))
        : new Set<number>();

      // need → Stücke streamen (mit Backpressure), dann auf Ack warten.
      // Durch die gemeinsame Schleuse (894): das Nest verteilt von selbst und
      // steht darum hinten an — ein Chat-Foto überholt es. Ein zurückgeholter
      // Anhang (1830) steht dort, wo sein Bereich steht: auf der anderen Seite
      // wartet ein Mensch vor der Stelle.
      const ackP = new Promise<boolean>((resolve) => { pending.ackResolve.set(peerId, resolve); });
      const pass = enterTransferGate(opts.gate ?? "nest", "send");
      // Aus dem Blob in Fenstern lesen (2916c) — nie die ganze Datei auf einmal.
      let window = new Uint8Array(0);
      let windowStart = 0;
      try {
        for (let i = 0; i < chunks; i++) {
          if (this.stopped) return false;
          if (held.has(Math.floor(i / NEST_WINDOW_CHUNKS))) continue;
          await this.waitForDrain(peerId);
          const from = i * CHUNK_RAW_BYTES;
          const to = Math.min(size, from + CHUNK_RAW_BYTES);
          if (to > windowStart + window.length || from < windowStart) {
            windowStart = from;
            window = new Uint8Array(await input.blob.slice(from, Math.min(size, from + MESH_READ_WINDOW_BYTES)).arrayBuffer());
          }
          const slice = window.subarray(from - windowStart, to - windowStart);
          const mat = await this.ensureMaterial();
          if (!mat) return false;
          const enc = await encryptBytes(mat.key, slice);
          // `ct` ist Base64-Text — seine Länge IST, was über die Leitung geht.
          await pass.bytes(enc.ct.length);
          await this.sendChunk(peerId, { id, idx: i, iv: enc.iv, ct: enc.ct });
        }
      } finally {
        pass.done();
      }
      // Der Empfänger setzt zusammen und prüft den Fingerabdruck über das Ganze —
      // bei einigen GB dauert das; die Frist wächst mit (grob 10 MB/s).
      return await withTimeout(ackP, frame.ackWaitMs, false);
    } catch {
      return false;
    } finally {
      this.pending.delete(id);
    }
  }

  private async waitForDrain(peerId: string): Promise<void> {
    if (!this.mesh?.hasDirectChannel(peerId)) return; // Notweg: WS puffert selbst
    if (this.mesh.channelBufferedAmount(peerId) <= BUFFER_HIGH) return;
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (this.stopped || !this.mesh || !this.mesh.hasDirectChannel(peerId) ||
            this.mesh.channelBufferedAmount(peerId) <= BUFFER_LOW) {
          clearInterval(timer);
          resolve();
        }
      }, 50);
    });
  }

  // ── Empfangen ────────────────────────────────────────────────────────────────

  private async onFrame(raw: string, fromPeer: string): Promise<void> {
    this.lastFrameAt.set(fromPeer, Date.now()); // 6380: the line to it lives
    // Kein Fehler im Empfang darf als unbehandelte Ablehnung hochgehen (2916f):
    // IndexedDB, Krypto oder ein schiefer Rahmen enden hier, mit Diagnose-Zeile.
    try {
      let outer: OuterFrame;
      try { outer = JSON.parse(raw); } catch { return; }
      if ((outer as unknown as { t?: unknown })?.t === "nb2") { this.onSealedAnswer(outer as unknown as Record<string, unknown>, fromPeer); return; }
      if ((outer as unknown as { t?: unknown })?.t === "nr") { this.onRotateAnswer(outer as unknown as Record<string, unknown>, fromPeer); return; }
      if (!outer || (outer.t !== "nb" && outer.t !== "nc") || outer.sender === this.ownDeviceId) return;
      const plain = await this.decryptFrame(outer.iv, outer.ct);
      if (plain === null) return;
      if (outer.t === "nb") {
        let msg: ControlMsg;
        try { msg = JSON.parse(plain); } catch { return; }
        await this.handleControl(msg, fromPeer);
      } else {
        let payload: ChunkPayload;
        try { payload = JSON.parse(plain); } catch { return; }
        await this.handleChunk(payload, fromPeer);
      }
    } catch (err) {
      logDiag("sync", "nest byte frame failed", diagErrorName(err));
    }
  }

  /** Mit dem aktuellen Schlüssel entschlüsseln, sonst mit dem vor der Rotation. */
  private async decryptFrame(iv: string, ct: string): Promise<string | null> {
    const mat = await this.ensureMaterial();
    if (!mat) return null;
    const plain = await decryptString(mat.key, iv, ct);
    if (plain !== null || !this.prevMaterial) return plain;
    return decryptString(this.prevMaterial.key, iv, ct);
  }

  /**
   * 6116bg: the envelope v2 to the Nest behind `url` over the line —
   * `{t:'nb2', sender, rid, env}` (Nest 1.82+). No account key: the envelope
   * is sealed to the Nest's identity, its answer comes back sealed as it is.
   * `null` = no line to that Nest, or no answer within LINE_HTTP_TIMEOUT_MS.
   */
  async sealedOverLine(url: string, envelope: Uint8Array): Promise<{ status: number; body: Uint8Array } | null> {
    if (this.stopped || !this.mesh || !this.ownDeviceId) return null;
    const u = new URL(url);
    const ep = this.getShownEndpoints().find((e) => { try { return !!e.deviceId && new URL(e.url).origin === u.origin; } catch { return false; } });
    if (!ep?.deviceId || !this.mesh.reachablePeerIds().includes(ep.deviceId)) return null;
    const rid = crypto.randomUUID().replace(/-/g, "");
    const answer = new Promise<{ status: number; body: Uint8Array } | null>((resolve) => {
      const timer = setTimeout(() => { this.lineSealed.delete(rid); resolve(null); }, LINE_HTTP_TIMEOUT_MS);
      (timer as { unref?: () => void }).unref?.();
      this.lineSealed.set(rid, { from: ep.deviceId!, resolve, timer });
    });
    this.mesh.sendTo(ep.deviceId, JSON.stringify({ t: "nb2", sender: this.ownDeviceId, rid, env: bytesToBase64(envelope) }));
    this.watchLineSilence(ep.deviceId);
    logDiag("sync", "nest over line", `peer=${diagShortId(ep.deviceId)} v=2`);
    return answer;
  }

  /**
   * 6266a: the secret hand-over (`GET`/`POST /nest/rotate`) to the Nest behind
   * `url` over the line — `{t:'nr', sender, rid, m, b}` (Nest 1.94+), plain
   * as at its address: after a rotation neither `nb` (the old account key) nor
   * `nb2` (a Nest identity key this device may never have learned) reaches it.
   * `null` = no line to that Nest, or no answer within `timeoutMs` (a Nest
   * from before 1.94 does not answer the frame at all).
   */
  async rotateOverLine(url: string, method: "GET" | "POST", body: string | null, timeoutMs: number): Promise<{ status: number; body: Uint8Array } | null> {
    if (this.stopped || !this.mesh || !this.ownDeviceId) return null;
    const u = new URL(url);
    const ep = this.getShownEndpoints().find((e) => { try { return !!e.deviceId && new URL(e.url).origin === u.origin; } catch { return false; } });
    if (!ep?.deviceId || !this.mesh.reachablePeerIds().includes(ep.deviceId)) return null;
    const rid = crypto.randomUUID().replace(/-/g, "");
    const answer = new Promise<{ status: number; body: Uint8Array } | null>((resolve) => {
      const timer = setTimeout(() => { this.lineRotate.delete(rid); resolve(null); }, timeoutMs);
      (timer as { unref?: () => void }).unref?.();
      this.lineRotate.set(rid, { from: ep.deviceId!, resolve, timer });
    });
    const b = body ? bytesToBase64(new TextEncoder().encode(body)) : "";
    this.mesh.sendTo(ep.deviceId, JSON.stringify({ t: "nr", sender: this.ownDeviceId, rid, m: method, b }));
    this.watchLineSilence(ep.deviceId);
    logDiag("sync", "nest over line", `peer=${diagShortId(ep.deviceId)} rotate=${method}`);
    return answer;
  }

  /**
   * 6380: a request just went to `peerId` over the line. When it still waits
   * after LINE_SILENT_MS and nothing at all came from that peer meanwhile, the
   * line is dead though it counts open (6380: kind2's line carried nothing for
   * 6.5 min, every request waited out its 120 s): the mesh builds it anew, and
   * the requests that went into the dead channel end now (`null`, as at their
   * timeout) — their answer can no longer come there.
   */
  private watchLineSilence(peerId: string): void {
    const sentAt = Date.now();
    const t = setTimeout(() => this.checkLineSilence(peerId, sentAt), LINE_SILENT_MS);
    (t as { unref?: () => void }).unref?.();
  }

  private checkLineSilence(peerId: string, sentAt: number): void {
    if (this.stopped || !this.mesh) return;
    if ((this.lastFrameAt.get(peerId) ?? 0) >= sentAt) return; // something came: the line lives
    const waits = [...this.lineSealed.values(), ...this.lineRotate.values()].some((r) => r.from === peerId);
    if (!waits) return; // answered meanwhile
    if (Date.now() - (this.renewedAt.get(peerId) ?? 0) < LINE_RENEW_GAP_MS) return;
    if (!this.mesh.renewLink(peerId)) return;
    this.renewedAt.set(peerId, Date.now());
    const ended = this.endLineWaits(peerId);
    logDiag("sync", "nest line silent", `peer=${diagShortId(peerId)} ms=${Date.now() - sentAt} ended=${ended}`);
  }

  /** Every request still waiting on the line to `peerId` ends without an answer; how many. */
  private endLineWaits(peerId: string): number {
    let ended = 0;
    for (const map of [this.lineSealed, this.lineRotate] as Array<Map<string, { from: string; resolve: (r: null) => void; timer: ReturnType<typeof setTimeout> }>>) {
      for (const [k, r] of map) {
        if (r.from !== peerId) continue;
        map.delete(k);
        clearTimeout(r.timer);
        r.resolve(null);
        ended++;
      }
    }
    return ended;
  }

  /** 7285: is the line to the own Nest behind `url` (its home or its internet address) open right now? */
  private lineStands(url: string): boolean {
    if (this.stopped || !this.mesh) return false;
    const origin = new URL(url).origin;
    const at = (u: string | undefined) => { try { return !!u && new URL(u).origin === origin; } catch { return false; } };
    const ep = this.getShownEndpoints().find((e) => !!e.deviceId && (at(e.url) || at(e.netUrl)));
    return !!ep?.deviceId && this.mesh.reachablePeerIds().includes(ep.deviceId);
  }

  /** 6266a: a Nest's `nr` answer — taken only from the Nest that was asked under that rid. */
  private onRotateAnswer(frame: Record<string, unknown>, fromPeer: string): void {
    const rid = typeof frame.rid === "string" ? frame.rid : "";
    const r = this.lineRotate.get(rid);
    if (!r || r.from !== fromPeer || frame.sender !== fromPeer) return;
    const status = Number(frame.status);
    if (!Number.isInteger(status) || status < 100 || status > 599 || typeof frame.b !== "string") return;
    let body: Uint8Array;
    try { body = frame.b ? base64ToBytes(frame.b) : new Uint8Array(0); } catch { return; }
    this.lineRotate.delete(rid);
    clearTimeout(r.timer);
    r.resolve({ status, body });
  }

  /** 6116bg: a Nest's `nb2` answer — taken only from the Nest that was asked under that rid. */
  private onSealedAnswer(frame: Record<string, unknown>, fromPeer: string): void {
    const rid = typeof frame.rid === "string" ? frame.rid : "";
    const r = this.lineSealed.get(rid);
    if (!r || r.from !== fromPeer || frame.sender !== fromPeer) return;
    const status = Number(frame.status);
    if (!Number.isInteger(status) || status < 100 || status > 599 || typeof frame.env !== "string") return;
    let body: Uint8Array;
    try { body = frame.env ? base64ToBytes(frame.env) : new Uint8Array(0); } catch { return; }
    this.lineSealed.delete(rid);
    clearTimeout(r.timer);
    r.resolve({ status, body });
  }

  private async handleControl(msg: ControlMsg, fromPeer: string): Promise<void> {
    // 5200d: what each frame may do is the core's (card 10 part `nestTransport`).
    if (!cardsReady()) await whenCards();
    // 6116co: the old request over the line under the account key and its answer — no longer sent, dropped.
    if (msg.k === "http" || msg.k === "http-r") return;
    // Antworten auf MEINE Offer (have/need/skip) + Ack.
    if (msg.k === "have" || msg.k === "skip") {
      this.pending.get(msg.id)?.reply.get(fromPeer)?.({ k: msg.k });
      return;
    }
    if (msg.k === "need") {
      this.pending.get(msg.id)?.reply.get(fromPeer)?.({ k: "need", have: msg.have, win: msg.win });
      return;
    }
    if (msg.k === "ack") {
      this.pending.get(msg.id)?.ackResolve.get(fromPeer)?.(msg.ok);
      return;
    }
    if (msg.k === "mnone") {
      const w = this.wantedMedia.get(msg.mediaId);
      if (!w || !rule<boolean>("refusalCounts", { via: "mnone", asked: w.asked.has(fromPeer), isFrom: w.from === fromPeer })) return;
      w.refused.add(fromPeer);
      if (rule<boolean>("allRefused", { refused: w.refused.size, of: w.asked.size })) this.resolveWantedMedia(msg.mediaId, null, "refused");
      return;
    }
    // Medien-Bitte (1830). Die Leitung ist mit dem Konto-Material
    // verschlüsselt — hier reden nur eigene Geräte, derselbe Kreis wie beim
    // Geräte-Abgleich, der den Eintrag selbst schon trägt.
    if (msg.k === "mreq") {
      const kind = heldMediaKind(msg.mediaId);
      if (kind === null) return;
      const held = await readHeldMedia(msg.mediaId, kind);
      if (!held) {
        // Stand dieses Gerät als Halter in der Liste, stimmt das nicht mehr
        // (reduziert, gelöscht, vor dem Anschluss verschwunden) — hier
        // berichtigen, statt die nächste Anfrage wieder herzulocken.
        if (kind !== "moment") noteMediaHolding(msg.mediaId, false);
        await this.sendControl(fromPeer, { k: "mnone", id: msg.id, mediaId: msg.mediaId });
        return;
      }
      // 4352c: hashed and sent from the Blob piecewise — a big medium never
      // lies whole in the working memory on the answering side either.
      if (!cardsReady()) await whenCards(); // 4459g: the area is the core's
      void this.sendToPeer(fromPeer, await sha256HexOfBlob(held.blob), areaForMime(held.mime), {
        name: msg.mediaId, mime: held.mime, blob: held.blob,
      }, { mediaId: msg.mediaId, gate: held.gate });
      return;
    }
    // Rückhol-Bitte (843): ein anderes Gerät fragt nach einem Inhalt. Habe ich
    // ihn, schicke ich ihn per normalem Offer-Weg zurück (offer → need → Stücke
    // → ack). Habe ich ihn nicht, ignoriere ich still — ein anderer Halter
    // antwortet. Kein neuer Vertrauens-Kreis: nur eigene Konto-Geräte reden hier.
    if (msg.k === "req") {
      const obj = await getNestByteObject(msg.hash);
      if (obj) {
        void this.sendToPeer(fromPeer, obj.hash, obj.area, {
          name: obj.name, mime: obj.mime, blob: obj.blob,
        });
      }
      return;
    }
    // Eingehende Offer eines anderen Geräts.
    if (msg.k === "offer" && msg.mediaId !== undefined) {
      // Antwort auf MEINE Medien-Bitte (1830) — nur von einem gefragten
      // Gerät, nur das erste Angebot, und nur in der Form, die ein Stück-Zähler
      // aus der Größe ergibt (sonst hielte ein falsches `chunks` den Empfang offen).
      const w = this.wantedMedia.get(msg.mediaId);
      // 5200d: `skip` unless asked from this device, the first offer, of the
      // form a piece count from its size gives; `windows` for a big medium
      // (4352c), `whole` otherwise.
      const take = ruleJson<{ do: "skip" | "windows" | "whole"; count?: number }>("mediaOffer", {
        wanted: !!w, asked: !!w && w.asked.has(fromPeer), from: jt(w ? w.from : null), by: fromPeer,
        size: jt(msg.size), chunks: jt(msg.chunks), hash: jt(msg.hash),
      });
      if (!w || take.do === "skip") {
        await this.sendControl(fromPeer, { k: "skip", id: msg.id });
        return;
      }
      w.from = fromPeer;
      this.touchWantedMedia(msg.mediaId);
      this.evictStaleIncoming();
      // 4352c: a big medium in windows on the disk (resumable, keyed by the
      // offered hash), assembled and checked in `finishWindowed`.
      if (take.do === "windows") {
        const count = take.count!;
        const stored = await heldNestWindows(msg.hash);
        this.incoming.set(msg.id, {
          offer: msg, area: msg.area, parts: [], got: 0, fromPeer, touched: Date.now(), persist: false,
          windows: { stored, open: new Map(), count, chain: Promise.resolve(), finished: false },
        });
        await this.sendControl(fromPeer, {
          k: "need", id: msg.id, have: windowBitmap(stored, count), win: NEST_WINDOW_CHUNKS,
        });
        if (stored.size >= count) await this.finishWindowed(msg.id, fromPeer);
        return;
      }
      this.incoming.set(msg.id, {
        offer: msg, area: msg.area, parts: new Array(msg.chunks), got: 0, fromPeer,
        touched: Date.now(),
        persist: false, // abgelegt wird im Speicher des Mediums, vom Aufrufer
      });
      await this.sendControl(fromPeer, { k: "need", id: msg.id });
      return;
    }
    if (msg.k === "offer") {
      // 5200d: the core checks the form (a wrong `chunks` would burst
      // `new Array(…)` or hold the transfer open, 2916f), then whether I hold
      // this area — or asked for the content back (843: `wanted`, taken despite a
      // `not-this`/`only-this` choice) —, then a duplicate (`have`, dedup).
      const shape = { size: jt(msg.size), chunks: jt(msg.chunks), hash: jt(msg.hash), area: jt(msg.area) };
      type OfferTake = { do: "skip" | "askPlan" | "askHave" | "have" | "windows" | "whole"; count?: number };
      let take = ruleJson<OfferTake>("offerIn", shape);
      if (take.do === "skip") { await this.sendControl(fromPeer, { k: "skip", id: msg.id }); return; }
      // 3835m: the placements are card 10's (cards module).
      const map = getNestPlacements();
      const known = getNestKnownDeviceIds();
      const plan = routingPlan(map, msg.area, this.ownDeviceId ?? "", known);
      const asked = { ...shape, hold: plan.hold, wanted: this.wanted.has(msg.hash) };
      take = ruleJson<OfferTake>("offerIn", asked);
      if (take.do === "skip") { await this.sendControl(fromPeer, { k: "skip", id: msg.id }); return; }
      take = ruleJson<OfferTake>("offerIn", { ...asked, have: await hasNestByteObject(msg.hash) });
      if (take.do === "have") {
        await this.sendControl(fromPeer, { k: "have", id: msg.id, hash: msg.hash });
        return;
      }
      // Sonst: Empfang vorbereiten + need. Vorher abgestandene Empfänge wegräumen
      // und den Deckel wahren (ein abgebrochener Sender darf nicht ewig RAM halten).
      this.evictStaleIncoming();
      if (take.do === "windows") {
        // Fortsetzbar (2916g): was aus einem früheren Anlauf schon liegt, meldet
        // die Antwort — der Sender schickt nur den Rest.
        const count = take.count!;
        const stored = await heldNestWindows(msg.hash);
        this.incoming.set(msg.id, {
          offer: msg, area: msg.area, parts: [], got: 0, fromPeer, touched: Date.now(), persist: true,
          windows: { stored, open: new Map(), count, chain: Promise.resolve(), finished: false },
        });
        await this.sendControl(fromPeer, {
          k: "need", id: msg.id, have: windowBitmap(stored, count), win: NEST_WINDOW_CHUNKS,
        });
        // Alles schon da (Abriss genau vor dem Ack): gleich zusammensetzen.
        if (stored.size >= count) await this.finishWindowed(msg.id, fromPeer);
        return;
      }
      this.incoming.set(msg.id, {
        offer: msg, area: msg.area, parts: new Array(msg.chunks), got: 0, fromPeer,
        touched: Date.now(),
        // Ein reiner Rückhol-Empfang (nur `wanted`) wird durchgereicht, nicht abgelegt.
        persist: false,
      });
      await this.sendControl(fromPeer, { k: "need", id: msg.id });
      return;
    }
  }

  private async handleChunk(payload: ChunkPayload, fromPeer: string): Promise<void> {
    const xfer = this.incoming.get(payload.id);
    if (!xfer || xfer.fromPeer !== fromPeer) return;
    if (!cardsReady()) await whenCards(); // 5200d: which pieces count is the core's
    if (xfer.windows) { await this.handleWindowedChunk(xfer, payload, fromPeer); return; }
    if (!rule<boolean>("chunkIn", { idx: jt(payload.idx), parts: xfer.parts.length })) return;
    const mat = await this.ensureMaterial();
    if (!mat) return;
    const bytes = (await decryptBytes(mat.key, payload.iv, payload.ct)) ??
      (this.prevMaterial ? await decryptBytes(this.prevMaterial.key, payload.iv, payload.ct) : null);
    if (!bytes) return;
    xfer.touched = Date.now();
    if (xfer.offer.mediaId) this.touchWantedMedia(xfer.offer.mediaId);
    if (xfer.parts[payload.idx] === undefined) {
      xfer.parts[payload.idx] = bytes;
      xfer.got++;
      if (xfer.offer.mediaId) this.wantedMedia.get(xfer.offer.mediaId)?.onProgress?.(xfer.got, xfer.parts.length);
    }
    if (xfer.got !== xfer.parts.length) return;
    // Vollständig → zusammensetzen, Fingerabdruck prüfen, speichern, ack.
    this.incoming.delete(payload.id);
    const full = concatBytes(xfer.parts as Uint8Array[]);
    const hash = await sha256Hex(full);
    // 5200d: the end is the core's — stored only when this device normally HOLDS
    // the area (`persist`; a pure fetch back, 843, goes to the caller and is not
    // stored, the placement stays) and the fingerprint holds; a failed store is no
    // ack, so the sender keeps it (safe deletion hangs on the ack).
    type End = { do: "store" | "end"; ok?: boolean; give?: "media" | "wanted" | null; failed?: boolean };
    const endArgs = { hashOk: hash === xfer.offer.hash, persist: xfer.persist, media: !!xfer.offer.mediaId, wanted: true };
    let end = ruleJson<End>("received", endArgs);
    if (end.do === "store") {
      let stored = true;
      try {
        await putNestByteObject({
          hash, area: xfer.area, name: xfer.offer.name, mime: xfer.offer.mime,
          sizeBytes: full.length, blob: new Blob([full as BlobPart], { type: xfer.offer.mime }),
          storedAt: new Date().toISOString(),
        });
        logDiag("sync", "nest byte received", `area=${xfer.area} from=${diagShortId(fromPeer)}`); // 564b
      } catch {
        stored = false; // z.B. IndexedDB-Quota
      }
      end = ruleJson<End>("received", { ...endArgs, stored });
    }
    // Rückhol-Wunsch (843) mit den geprüften Bytes erfüllen — ob abgelegt oder nicht.
    if (end.give === "media") this.resolveWantedMedia(xfer.offer.mediaId!, { blob: new Blob([full as BlobPart], { type: xfer.offer.mime }), mime: xfer.offer.mime }, "ok");
    else if (end.give === "wanted") this.resolveWanted(hash, full);
    // Ein gescheiterter Medien-Empfang (falscher Fingerabdruck) hält die Bitte
    // nicht mehr an diesem Gerät fest: es zählt als Absage, ein anderer Halter
    // darf liefern — statt 30 s stumm zu warten (2916f).
    if (end.failed) this.mediaDeliveryFailed(xfer.offer.mediaId!, fromPeer);
    await this.sendControl(fromPeer, { k: "ack", id: payload.id, hash: xfer.offer.hash, ok: !!end.ok });
  }

  /** A media transfer from this holder failed (wrong hash, disk full): it counts as its refusal. */
  private mediaDeliveryFailed(mediaId: string, fromPeer: string): void {
    const w = this.wantedMedia.get(mediaId);
    if (w && rule<boolean>("refusalCounts", { via: "failed", asked: w.asked.has(fromPeer), isFrom: w.from === fromPeer })) {
      w.from = null;
      w.refused.add(fromPeer);
      if (rule<boolean>("allRefused", { refused: w.refused.size, of: w.asked.size })) this.resolveWantedMedia(mediaId, null, "refused");
    }
  }

  /**
   * Ein Stück eines fortsetzbaren Empfangs (2916g): ins offene Fenster; ist das
   * Fenster voll, als EIN Blob auf die Platte und aus dem RAM. Sind alle Fenster
   * da, zusammensetzen und prüfen.
   */
  private async handleWindowedChunk(xfer: IncomingTransfer, payload: ChunkPayload, fromPeer: string): Promise<void> {
    const w = xfer.windows!;
    const chunks = xfer.offer.chunks;
    // 5200d: a piece in range, of a window not on the disk yet (sent twice), is the core's.
    const slot = ruleJson<{ take: boolean; win?: number; at?: number; size?: number }>("windowIn", {
      idx: jt(payload.idx), chunks, stored: jt([...w.stored]),
    });
    if (!slot.take) return;
    const win = slot.win!;
    const mat = await this.ensureMaterial();
    if (!mat) return;
    const bytes = (await decryptBytes(mat.key, payload.iv, payload.ct)) ??
      (this.prevMaterial ? await decryptBytes(this.prevMaterial.key, payload.iv, payload.ct) : null);
    if (!bytes) return;
    xfer.touched = Date.now();
    // 4352c: a fetched medium in windows — every piece is a sign of life.
    if (xfer.offer.mediaId) this.touchWantedMedia(xfer.offer.mediaId);
    w.chain = w.chain.then(async () => {
      if (w.finished || w.stored.has(win)) return;
      const size = slot.size!;
      let open = w.open.get(win);
      if (!open) { open = { parts: new Array(size), got: 0 }; w.open.set(win, open); }
      const at = slot.at!;
      if (open.parts[at] !== undefined) return;
      open.parts[at] = bytes;
      open.got++;
      if (open.got < size) return;
      await putNestWindow(xfer.offer.hash, win, new Blob(open.parts as BlobPart[]));
      w.open.delete(win);
      w.stored.add(win);
      if (w.stored.size >= w.count) await this.finishWindowed(payload.id, fromPeer);
    }).catch(() => {
      // Ablegen scheiterte (IndexedDB voll): NICHT bestätigen — der Sender behält
      // alles, der nächste Anlauf macht weiter, wo die Platte stand.
      w.finished = true;
      this.incoming.delete(payload.id);
      if (xfer.offer.mediaId) this.mediaDeliveryFailed(xfer.offer.mediaId, fromPeer);
      void this.sendControl(fromPeer, { k: "ack", id: payload.id, hash: xfer.offer.hash, ok: false });
    });
    await w.chain;
  }

  /** Alle Fenster da: zusammensetzen, Fingerabdruck über das Ganze, ablegen, Ack. */
  private async finishWindowed(id: string, fromPeer: string): Promise<void> {
    const xfer = this.incoming.get(id);
    if (!xfer?.windows || xfer.windows.finished) return;
    xfer.windows.finished = true;
    this.incoming.delete(id);
    const { hash, mime, name, size } = xfer.offer;
    const wins = await getNestWindows(hash);
    const parts: Blob[] = [];
    for (let i = 0; i < xfer.windows.count; i++) {
      const b = wins.get(i);
      if (b) parts.push(b);
    }
    const blob = new Blob(parts, { type: mime });
    // 5200d: the end is the core's — whole, the size right, then the
    // fingerprint over the whole (asked only then), then stored.
    type End = { do: "askHash" | "store" | "end"; ok?: boolean; give?: "media" | "wanted" | null; failed?: boolean; dropWindows?: boolean };
    const media = !!xfer.offer.mediaId;
    let endArgs: Record<string, unknown> = { parts: parts.length, count: xfer.windows.count, blobSize: blob.size, size, media, wanted: this.wanted.has(hash) };
    let end = ruleJson<End>("windowedEnd", endArgs);
    if (end.do === "askHash") {
      endArgs = { ...endArgs, hashOk: (await sha256HexOfBlob(blob)) === hash };
      end = ruleJson<End>("windowedEnd", endArgs);
    }
    if (end.do === "store") {
      let stored = true;
      try {
        await putNestByteObject({
          hash, area: xfer.area, name, mime, sizeBytes: blob.size, blob, storedAt: new Date().toISOString(),
        });
        logDiag("sync", "nest byte received", `area=${xfer.area} from=${diagShortId(fromPeer)}`); // 564b
      } catch {
        stored = false; // Speicher voll → nicht bestätigen, der Sender behält es
      }
      end = ruleJson<End>("windowedEnd", { ...endArgs, stored, wanted: this.wanted.has(hash) });
      if (end.give === "wanted") {
        try { this.resolveWanted(hash, new Uint8Array(await blob.arrayBuffer())); } catch { end = { ...end, ok: false, dropWindows: true }; }
      }
    }
    // 4352c: a fetched medium goes to the caller (it files it in its own
    // store) — never into the Nest objects. The Blob stands on the windows,
    // so they stay until the caller has filed it (`done`).
    if (end.give === "media") this.resolveWantedMedia(xfer.offer.mediaId!, { blob, mime, done: () => dropNestWindows(hash) }, "ok");
    // Fertig oder verdorben: der Zwischenstand geht in jedem Fall. Bei falschem
    // Fingerabdruck fängt der nächste Anlauf sauber von vorn an, statt die
    // falschen Fenster zu behalten.
    if (end.failed) this.mediaDeliveryFailed(xfer.offer.mediaId!, fromPeer);
    if (end.dropWindows) await dropNestWindows(hash).catch(() => { /* Aufräumen ist best effort */ });
    await this.sendControl(fromPeer, { k: "ack", id, hash, ok: !!end.ok });
  }

  /** Abgestandene/überzählige Empfänge wegräumen (Speicher-Schutz, Fund 577h-Audit). */
  private evictStaleIncoming(): void {
    // 5200c: which ones go is the core's (`evict`: stale ones, then the oldest
    // — first put in — until there is room again). Called once the cards stand.
    const ids = [...this.incoming.keys()];
    const gone = rule<number[]>("evict", { now: Date.now(), touched: jt(ids.map((id) => this.incoming.get(id)!.touched)) });
    for (const i of gone) this.incoming.delete(ids[i]);
  }

  // ── Wire-Helfer ──────────────────────────────────────────────────────────────

  private async sendControl(peerId: string, msg: ControlMsg): Promise<void> {
    if (!this.mesh || !this.ownDeviceId) return;
    const mat = await this.ensureMaterial();
    if (!mat) return;
    const enc = await encryptString(mat.key, JSON.stringify(msg));
    const frame: OuterFrame = { t: "nb", sender: this.ownDeviceId, iv: enc.iv, ct: enc.ct };
    this.mesh.sendTo(peerId, JSON.stringify(frame));
  }

  private async sendChunk(peerId: string, payload: ChunkPayload): Promise<void> {
    if (!this.mesh || !this.ownDeviceId) return;
    const mat = await this.ensureMaterial();
    if (!mat) return;
    const enc = await encryptString(mat.key, JSON.stringify(payload));
    const frame: OuterFrame = { t: "nc", sender: this.ownDeviceId, iv: enc.iv, ct: enc.ct };
    this.mesh.sendTo(peerId, JSON.stringify(frame));
  }

  // ── Speicher-Geräte-Adressen (lokal, P2P-synchronisierbar) ───────────────────

  /**
   * 6590: the Nests this device USES — the stored list plus the stand-ins for
   * the account's Nests it lacks (6280d). Every reader that talks to a Nest
   * (the mail round and the own card, the pots, bytes, recovery, the call
   * relay) reads this: a Nest the page shows as the person's own is also the
   * one the app works with. Before, the stand-in was only shown — Aras'
   * re-paired Nest stood „online" on the Geräte page while no round ever asked
   * it for mail and no card named it (6590). Whoever WRITES the list reads
   * {@link getStoredEndpoints}, so a stand-in never travels by accident.
   */
  getEndpoints(): NestDeviceEndpoint[] {
    const stored = this.getStoredEndpoints();
    return [...stored, ...nestStandIns(stored, this.standIns.map((e) => e.deviceId!))];
  }

  /** The list as stored on this device (and travelling to the sisters, 4237t) — for writers only (6590). */
  getStoredEndpoints(): NestDeviceEndpoint[] {
    // Durch die Lese-Tür (2916f): liegt die Adresse nach einem vollen Speicher
    // nur auf dem Nachhol-Brett, sieht der nächste Leser sie trotzdem.
    try {
      const arr = JSON.parse(readLocal(ENDPOINTS_KEY) ?? "[]");
      if (Array.isArray(arr)) return arr.filter((e) => e && typeof e.url === "string");
    } catch { /* leer */ }
    return [];
  }

  /**
   * 6280d (Aras Q1664–Q1667): every own Nest of the account has its full page
   * in the app, also where this device has no address for it (the list never
   * reached it, or lost it). Such a Nest gets a STAND-IN here: an address of
   * its own built from its id (the 6264i form `http://nest-<id>.local:8765`,
   * which resolves nowhere), reached over its line by id. Stand-ins live in
   * memory only and are never written to the list: the list travels to the
   * sister devices as a whole (last write wins), and a stand-in there would
   * replace a sister's real address. Filled from the account's device list
   * (`seedPeers`): since 6632 every storage device of the account, and
   * {@link getEndpoints} leaves out those with an entry here. A storage
   * device that is a guest place has its entry (`guest`) from the
   * invitation, so it never becomes a stand-in.
   */
  private standIns: NestDeviceEndpoint[] = [];

  /** The stored list plus the stand-ins for account Nests it lacks (6280d) — since 6590 the same as {@link getEndpoints}. */
  getShownEndpoints(): NestDeviceEndpoint[] {
    return this.getEndpoints();
  }

  /** 6280d: true = `url` is a stand-in, not a stored address. */
  isStandIn(url: string): boolean {
    return !this.getStoredEndpoints().some((e) => e.url === url) && this.standIns.some((e) => e.url === url);
  }

  /** 6280d: the account's storage devices as the server listed them (a
   *  cluster answer that lists this device — `self === "listed"`). */
  noteAccountNests(ids: string[]): void {
    this.accountListed = true;
    const next = nestStandIns([], ids);
    const key = (l: NestDeviceEndpoint[]) => l.map((e) => e.url).sort().join("|");
    if (key(next) === key(this.standIns)) return;
    this.standIns = next;
    // n = Nests this device has no entry for, account = all of the account (6775r).
    logDiag("sync", "nest stand-ins", `n=${nestStandIns(this.getStoredEndpoints(), ids).length} account=${next.length}`);
    if (typeof window !== "undefined") {
      try { window.dispatchEvent(new Event(NEST_STAND_INS_EVENT)); } catch { /* SSR/tests */ }
    }
  }

  /** 6632: has the server's device list been read in this run ({@link noteAccountNests})? */
  private accountListed = false;

  /** 6632: does this Nest stand in the account? Until the device list was read, every Nest counts as in it. */
  nestInAccount(deviceId: string | undefined): boolean {
    if (!this.accountListed || !deviceId) return true;
    const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
    return this.standIns.some((e) => hex(e.deviceId!) === hex(deviceId));
  }

  /**
   * 6632: devices that just left the account take their Nest addresses along —
   * called by the one removal way (`device-removal.ts`), so it holds for the
   * Nest page, the device list and the take-over by code alike. The shorter
   * list travels to the own devices.
   */
  dropNestsOf(deviceIds: readonly string[]): void {
    const list = this.getStoredEndpoints();
    const rest = nestsWithout(list, deviceIds);
    if (rest.length !== list.length) this.setEndpoints(rest);
    for (const id of deviceIds) this.forgetStandIn(id);
  }

  /** 6280d: the removed Nest leaves the stand-ins at once, not with the next list read. */
  forgetStandIn(deviceId: string): void {
    if (!this.accountListed) return; // nothing noted yet
    const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
    this.noteAccountNests(this.standIns.map((e) => e.deviceId!).filter((id) => hex(id) !== hex(deviceId)));
  }

  /** false = nicht abgelegt (Speicher voll/gesperrt) — die Oberfläche sagt es.
   *  4237t: a stored change goes to the account's other devices. */
  setEndpoints(endpoints: NestDeviceEndpoint[]): boolean {
    const ok = writeLocal(ENDPOINTS_KEY, JSON.stringify(endpoints));
    if (ok && typeof window !== "undefined") {
      try { window.dispatchEvent(new Event(NEST_ENDPOINTS_CHANGED_EVENT)); } catch { /* SSR/tests */ }
    }
    return ok;
  }

  /** 4237t: a list another own device sent — stored without sending it back. */
  applySyncedEndpoints(endpoints: NestDeviceEndpoint[]): boolean {
    return writeLocal(ENDPOINTS_KEY, JSON.stringify(endpoints));
  }

  /** Bindet die Geräte-ID an eine Endpunkt-Adresse (nach GET /nest/settings).
   *  Erst mit bekannter Geräte-ID lädt der Byte-Transport an dieses Speicher-Gerät
   *  (distribute prüft `ep.deviceId ∈ targets`). Persistiert nur bei Änderung. */
  private bindEndpointDeviceId(url: string, deviceId: string): void {
    const list = this.getStoredEndpoints();
    let changed = false;
    const next = list.map((e) => {
      if (e.url === url && e.deviceId !== deviceId) { changed = true; return { ...e, deviceId }; }
      return e;
    });
    if (changed) this.setEndpoints(next);
  }

  /**
   * 6209: a Nest just paired by its code (`nestDeviceId` from the code,
   * self-certified) gets the address entered on the same page when that
   * address has no id yet. Else an address this page cannot fetch (plain
   * http under an https page) never gets one: the id comes only from a direct
   * /nest/settings answer, the line route needs the id first — no line, no
   * mail, no own card. Only when exactly ONE address is unbound and none is
   * bound to this Nest yet; a later direct answer still rebinds it.
   * true = bound.
   */
  /**
   * 6264p: sets (or with null removes) the internet address of the own Nest
   * behind `url`. The list travels to the own devices. false = not stored.
   */
  setNetUrl(url: string, netUrl: string | null): boolean {
    const list = this.getStoredEndpoints();
    // 6280d: a stand-in becomes a stored entry once it carries an address
    // someone typed — that one is worth travelling; an empty field stores nothing.
    const standIn = this.isStandIn(url) ? this.standIns.find((e) => e.url === url) : undefined;
    if (standIn) return netUrl ? this.setEndpoints([...list, { ...standIn, netUrl }]) : true;
    if (!list.some((e) => e.url === url && !e.guest)) return false;
    return this.setEndpoints(list.map((e) => {
      if (e.url !== url) return e;
      const { netUrl: _old, ...rest } = e;
      void _old;
      return netUrl ? { ...rest, netUrl } : rest;
    }));
  }

  bindPairedNest(nestDeviceId: string): boolean {
    const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
    const list = this.getStoredEndpoints();
    if (list.some((e) => !!e.deviceId && hex(e.deviceId) === hex(nestDeviceId))) return false;
    const unbound = list.filter((e) => !e.deviceId);
    if (unbound.length !== 1) return false;
    this.bindEndpointDeviceId(unbound[0].url, nestDeviceId);
    logDiag("sync", "nest address bound at pairing", `peer=${diagShortId(nestDeviceId)}`);
    return true;
  }

  /**
   * 6264 (Aras Q1603): the app stores a just-paired Nest's address itself —
   * nobody types it. Called after {@link bindPairedNest}: when no address is
   * bound to this Nest yet, `http://<name or ip>:<port>` from the Nest's
   * pairing info (1.89+) goes into the list with the Nest's id, the name
   * first (it survives a new home-network address). A Nest before 1.89 says
   * nothing: `http://al-nest.local:8765`, its default; one another Nest holds
   * already: `http://nest-<id>.local:<port>`. An address that is
   * wrong or out of reach costs nothing — the fetch falls back to the line,
   * which finds the Nest by its id. The list travels to the own devices
   * (`setEndpoints`, pot `nest_endpoints`). true = stored.
   */
  storePairedNest(nestDeviceId: string, addr?: { name: string | null; ip: string | null; port: number }): boolean {
    const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
    const list = this.getStoredEndpoints();
    if (list.some((e) => !!e.deviceId && hex(e.deviceId) === hex(nestDeviceId))) return false;
    // Last: a name of this Nest's own (6264i) — it resolves nowhere, the
    // line finds the Nest by its id; else a second Nest whose only candidate
    // another Nest already holds would get no entry and no card.
    const hosts = [...(addr ? [addr.name, addr.ip] : ["al-nest.local"]), `nest-${hex(nestDeviceId).toLowerCase().slice(0, 16)}.local`];
    const port = addr?.port ?? 8765;
    for (const host of hosts) {
      if (!host) continue;
      const url = normalizeNestEndpointUrl(`http://${host}:${port}`);
      if (!url || list.some((e) => e.url === url)) continue;
      const ok = this.setEndpoints([...list, { url, deviceId: nestDeviceId }]);
      const way = host === hosts[hosts.length - 1] ? "own" : !addr ? "default" : host === addr.name ? "name" : "ip";
      logDiag("sync", "nest address stored at pairing", `peer=${diagShortId(nestDeviceId)} way=${way} ok=${ok}`);
      return ok;
    }
    logDiag("sync", "nest address not stored at pairing", `peer=${diagShortId(nestDeviceId)} why=taken`);
    return false;
  }

  // ── App-Einstellungen des Nests (588b) ───────────────────────────────────────
  // Geräte-Name + Speicher-Limit werden in der App gesetzt und über DENSELBEN
  // gekoppelten Kanal (Bearer-Token aus dem Konto-Geheimnis, verschlüsselter Body)
  // ans Nest geschickt — kein Server im Pfad. Material wird bei Bedarf abgeleitet,
  // damit die Einstellungs-UI auch ohne laufenden Byte-Transport funktioniert.

  private async ensureMaterial(): Promise<NestByteMaterial | null> {
    const eudi = getEudiHash();
    if (!eudi) return null;
    const secret = ensureAccountSecret();
    // Rotiert das Konto-Geheimnis in DERSELBEN Sitzung (685, nach dem Entfernen
    // eines Geräts), passte das einmal gemerkte Material nicht mehr: das Nest
    // rechnet den Bearer aus dem neuen Geheimnis und antwortet 401 — bis zum
    // nächsten App-Start, ohne dass jemand die Ursache sähe. Darum neu ableiten,
    // sobald sich das Geheimnis geändert hat.
    if (this.material && this.materialSecret === secret) return this.material;
    // Der alte Schlüssel bleibt zum LESEN: ein Geschwister, das die Rotation
    // noch nicht hat, schickt weiter damit (2916f). Geschrieben wird nur neu.
    if (this.material) this.prevMaterial = this.material;
    this.material = await deriveNestByteMaterial(eudi, secret);
    this.materialSecret = secret;
    return this.material;
  }

  /**
   * 4307p: the material for ONE Nest — the byte material and that Nest's
   * at-rest keys from its rest secret R (`nest-rest-secret.ts`; not from the
   * account secret, which rotates). `rest` null while R cannot be had: then
   * nothing goes up and only objects from before are read.
   */
  private async matFor(url: string): Promise<TransportMaterial | null> {
    const base = await this.ensureMaterial();
    if (!base || !this.materialSecret) return null;
    const rest = await nestRestKeysFor(url, base, this.materialSecret, getPrevAccountSecret());
    return { ...base, rest };
  }

  /**
   * 4354f: my own Nest `nestId` with its rest keys — where a large waiting
   * order's body lies sealed. `null` when its address or keys are not known here.
   */
  async restKeysOfNest(nestId: string): Promise<{ url: string; keys: NestRestKeys } | null> {
    const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
    const ep = this.getEndpoints().find((e) => !!e.deviceId && hex(e.deviceId) === hex(nestId));
    if (!ep) return null;
    const m = await this.restMatFor(ep.url);
    return m ? { url: ep.url, keys: m.rest } : null;
  }

  /**
   * 5146j: the key my Nest keeps for one line ref (made there when new) —
   * sealed both ways, as the mail round's `keepContactLines`. `devices` = the
   * device ids my Nest knocks under this key. null when my Nest is not
   * reachable, from before 5146, or answers no key.
   */
  async nestLineKey(nestId: string, ref: string, devices: string[]): Promise<string | null> {
    const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();
    const ep = this.getEndpoints().find((e) => !!e.deviceId && hex(e.deviceId) === hex(nestId));
    const mat = ep ? await this.ensureMaterial() : null;
    if (!ep || !mat) return null;
    try {
      const send = (vault: string | null) => nestFetch(ep.url.replace(/\/+$/, "") + "/nest/line/keys", {
        method: "POST", headers: { "Content-Type": "application/octet-stream" },
        body: new TextEncoder().encode(JSON.stringify({ refs: [ref], devices: { [ref]: devices }, ...(vault ? { vault } : {}) })) as BodyInit,
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      let res = await send(null);
      // 6191: a child's place (5673) opens its register only with the vault key — once more with it.
      const { asksLineVault, lineVaultOf } = await import("@/app/lib/nest/nest-card");
      if (await asksLineVault(res)) {
        const vault = await lineVaultOf(nestId);
        if (vault) res = await send(vault);
      }
      if (!res.ok) return null;
      const plain = new Uint8Array(await res.arrayBuffer());
      const key = plain ? (JSON.parse(new TextDecoder().decode(plain)) as { keys?: Record<string, string> }).keys?.[ref] : undefined;
      return typeof key === "string" ? key : null;
    } catch {
      return null;
    }
  }

  /** {@link matFor}, only when the keys are known. */
  private async restMatFor(url: string): Promise<RestMaterial | null> {
    const m = await this.matFor(url);
    return m && m.rest ? { ...m, rest: m.rest } : null;
  }

  /** Liest den aktuellen Einstellungs-Stand eines Nest-Speicher-Geräts
   *  (GET /nest/settings). null, wenn nicht erreichbar/kein Konto. Bindet
   *  nebenbei die Geräte-ID an die Adresse (für den Byte-Transport). */
  async fetchNestSettings(url: string): Promise<NestSettings | null> {
    const r = await this.fetchNestSettingsState(url);
    return r.kind === "ok" ? r.settings : null;
  }

  /**
   * 2949al: the same, telling „does not answer" from „answers, but does not let
   * this device in" (401 — after a device was removed, the Nest still holds the
   * old account secret). The Nest card shows the second as its own state with
   * „Schlüssel übergeben".
   *
   * 3361: `force` — the person opened the card; ask even while the Nest waits
   * out its unreachable backoff (`nest-auth.ts`).
   */
  async fetchNestSettingsState(url: string, opts: { force?: boolean } = {}): Promise<
    { kind: "ok"; settings: NestSettings } | { kind: "unauthorized" } | { kind: "refused" } | { kind: "notNest" } | { kind: "unreachable" }
  > {
    const mat = await this.ensureMaterial();
    if (!mat) return { kind: "unreachable" };
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/settings", {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, opts);
      // 5316: the address answers, but not as a Nest (no sealed door, no settings).
      if (res.status === 404) return { kind: "notNest" };
      if (!cardsReady()) await whenCards(); // 5200e: reading the answer is the core's
      let error: unknown = undefined;
      if (res.status === 401) {
        const body = await res.json().catch(() => null) as { error?: unknown } | null;
        error = body?.error;
      }
      const state = rule<"unauthorized" | "unreachable" | "read">("settingsState", { status: res.status, ok: res.ok, error: jt(error) });
      if (state === "unauthorized") return { kind: "unauthorized" };
      if (state === "unreachable") return { kind: "unreachable" };
      const s = await res.json() as NestSettings;
      // 5200e: the id to bind, the sealed areas to count (4307h: the Nest counts
      // only its plain objects from before), and whether plain content is left
      // (4307i, 4307s: every plain row; a count the Nest could not read counts).
      const read = ruleJson<{ ok: boolean; bind: string | null; rest: boolean; sealedAreas: boolean; reseal: boolean }>("settingsRead", { s: jt(s) });
      if (read.bind) this.bindEndpointDeviceId(url, read.bind);
      // 4307p: asking for the keys here also re-wraps the rest secret under a
      // rotated account secret at the first contact after the rotation.
      if (read.rest) {
        const rm = await this.restMatFor(url);
        if (read.sealedAreas && !(rm && await this.addSealedAreas(url, rm, s))) this.keepKnownAreas(url, s);
        // Resealed in the background, one device at a time, a round at most every 2 min.
        if (rm && read.reseal) this.kickReseal(url);
      }
      // Das Nest antwortet → was es noch bekommen soll, jetzt anbieten (2916c).
      this.kickQueue();
      return read.ok ? { kind: "ok", settings: s } : { kind: "unreachable" };
    } catch (err) {
      // 4225: a throw is not yet „does not answer". When the Nest answers but
      // the browser throws its answer away (no CORS line — a Nest from before
      // 2098br, or an origin it does not let in), the card must say so.
      return { kind: await nestThrowState(err, url) };
    }
  }

  /** Setzt Geräte-Name und/oder Speicher-Limit eines Nest-Speicher-Geräts
   *  (PUT /nest/settings, verschlüsselter Body). Gibt den neuen Stand zurück
   *  oder null bei Fehler/Nicht-erreichbar. */
  async pushNestSettings(
    url: string, patch: { deviceName?: string; storageLimitRaw?: string; update?: NestUpdatePatch },
  ): Promise<NestSettings | null> {
    const mat = await this.ensureMaterial();
    if (!mat) return null;
    try {
      // iv ‖ Chiffrat ‖ Tag — the piece seal of the core (3835k).
      const body = new TextEncoder().encode(JSON.stringify(patch));
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: body as BodyInit,
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (!res.ok) return null;
      const s = await res.json() as NestSettings;
      if (s && typeof s.deviceId === "string" && s.deviceId) this.bindEndpointDeviceId(url, s.deviceId);
      this.keepKnownAreas(url, s);
      // Ein neues (höheres) Limit kann einem vollen Nest wieder Platz geben —
      // die wartenden Dateien sofort anbieten, nicht erst beim nächsten Takt (2916d).
      this.kickQueue();
      return s;
    } catch {
      return null;
    }
  }

  /**
   * 5584: the call relay's choice — `PUT /nest/settings {relay}`. Unlike
   * {@link pushNestSettings} it tells a refused port set (`bad_relay`, 400)
   * apart from a Nest out of reach, so the page can say which it was.
   */
  async pushNestRelay(url: string, relay: NestRelayPatch): Promise<{ kind: "ok"; settings: NestSettings } | { kind: "bad" } | { kind: "failed" }> {
    const mat = await this.ensureMaterial();
    if (!mat) return { kind: "failed" };
    try {
      const body = new TextEncoder().encode(JSON.stringify({ relay }));
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: body as BodyInit,
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (res.status === 400) {
        const e = await res.json().catch(() => null) as { error?: string } | null;
        return e?.error === "bad_relay" ? { kind: "bad" } : { kind: "failed" };
      }
      if (!res.ok) return { kind: "failed" };
      const s = await res.json() as NestSettings;
      this.keepKnownAreas(url, s);
      return { kind: "ok", settings: s };
    } catch {
      return { kind: "failed" };
    }
  }

  /**
   * 5354a: the owner's guest list (`GET /nest/guests`, daemon places.js
   * `ownerView`): name, space, online — nothing of a guest's content. null:
   * out of reach, not the owner, or a Nest from before 1.47.
   */
  async fetchNestGuests(url: string): Promise<NestGuestsView | null> {
    const mat = await this.ensureMaterial();
    if (!mat) return null;
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/guests", {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken);
      if (!res.ok) return null;
      return readNestGuestsView(await res.json());
    } catch {
      return null;
    }
  }

  /**
   * 5355: the Nest's diagnostics (`GET /nest/diag`, the owner's door). null:
   * out of reach, a guest place, or a Nest from before 1.60.
   */
  async fetchNestDiag(url: string): Promise<NestDiag | null> {
    const mat = await this.ensureMaterial();
    if (!mat) return null;
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/diag", {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken);
      if (!res.ok) return null;
      return readNestDiag(await res.json());
    } catch {
      return null;
    }
  }

  /**
   * 5585: the own Nest's relay credentials (`GET /nest/turn-credentials`,
   * the owner's door, sealed answer). Over the Nest's line or its own address
   * — the one door `nestFetch`. A Nest from before 1.67 answers 404 (`old_nest`).
   */
  async fetchNestTurn(url: string): Promise<NestTurnAnswer> {
    const mat = await this.ensureMaterial();
    if (!mat) return { kind: "unreachable" };
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/turn-credentials", {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (res.status === 404) return { kind: "no", reason: "old_nest" };
      if (res.status === 403) return { kind: "no", reason: "owner_only" };
      if (!res.ok) return { kind: "unreachable" };
      const plain = new Uint8Array(await res.arrayBuffer());
      if (!plain) return { kind: "unreachable" };
      const a = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
      const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((u) => typeof u === "string");
      if (a.ok === true && typeof a.username === "string" && typeof a.credential === "string"
        && typeof a.ttl === "number" && strings(a.urls) && strings(a.stunUrls) && typeof a.publicIp === "string") {
        return { kind: "ok", username: a.username, credential: a.credential, ttl: a.ttl, urls: a.urls, stunUrls: a.stunUrls, publicIp: a.publicIp };
      }
      const reasons = ["relay_off", "not_running", "closed", "no_address", "no_secret"] as const;
      const r = reasons.find((x) => x === a.error);
      return r ? { kind: "no", reason: r } : { kind: "unreachable" };
    } catch {
      return { kind: "unreachable" };
    }
  }

  /**
   * 5354p: ends a guest place (`DELETE /nest/places/<id>`): an invitation is
   * withdrawn, an active place starts leaving (30 days read-only, then wiped,
   * 10.81). true on 200 and on 404 (gone already).
   */
  async removeNestPlace(url: string, placeId: string): Promise<boolean> {
    const mat = await this.ensureMaterial();
    if (!mat) return false;
    try {
      const res = await nestFetch(`${url.replace(/\/+$/, "")}/nest/places/${encodeURIComponent(placeId)}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken);
      return res.status === 200 || res.status === 404;
    } catch {
      return false;
    }
  }

  /** 5354a: „Höchstens so viele Gäste" (`PUT /nest/guests`, sealed) → the new list, or null. */
  async pushNestGuestsMax(url: string, guestsMax: number): Promise<NestGuestsView | null> {
    const mat = await this.ensureMaterial();
    if (!mat) return null;
    try {
      const body = new TextEncoder().encode(JSON.stringify({ guestsMax }));
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/guests", {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: body as BodyInit,
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (!res.ok) return null;
      return readNestGuestsView(await res.json());
    } catch {
      return null;
    }
  }

  /**
   * 4225v: „Jetzt aktualisieren" — `POST /nest/update/now`. The Nest lays the
   * request, its root updater starts at once. `"no_updater"` = a Nest set up
   * before 4225v (only the installer brings the updater).
   */
  async requestNestUpdateNow(url: string): Promise<"ok" | "no_updater" | "unreachable"> {
    const mat = await this.ensureMaterial();
    if (!mat) return "unreachable";
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/update/now", {
        method: "POST",
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { force: true });
      if (res.status === 409) return "no_updater";
      return res.ok ? "ok" : "unreachable";
    } catch {
      return "unreachable";
    }
  }

  /**
   * 6116br (card 10 10.94): restart or shut down the owner's own Nest
   * (`POST /nest/power/restart|shutdown`, Nest 1.83). The Nest only writes
   * the request; its root updater carries it out a few seconds later.
   * `"no_updater"` (409): no updater on that machine; `"old"` (404): a Nest
   * from before 1.83.
   */
  async requestNestPower(url: string, action: "restart" | "shutdown"): Promise<"ok" | "no_updater" | "old" | "unreachable"> {
    const mat = await this.ensureMaterial();
    if (!mat) return "unreachable";
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + `/nest/power/${action}`, {
        method: "POST",
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { force: true });
      if (res.status === 409) return "no_updater";
      if (res.status === 404) return "old";
      return res.ok ? "ok" : "unreachable";
    } catch {
      return "unreachable";
    }
  }

  /**
   * 6116i (card 10 10.95): hands the hash of a fresh emergency code to the
   * owner's own Nest (`POST /nest/emergency-code`, Nest 1.85) — the code stays
   * here. `{ until }` (ISO, the Nest's clock): the code holds until then, once.
   */
  async requestNestEmergencyCode(
    url: string, body: { salt: string; hash: string; iterations: number },
  ): Promise<{ until: string } | "no_updater" | "old" | "unreachable"> {
    const mat = await this.ensureMaterial();
    if (!mat) return "unreachable";
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/emergency-code", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new TextEncoder().encode(JSON.stringify(body)) as BodyInit,
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { force: true, plain: true });
      if (res.status === 409) return "no_updater";
      if (res.status === 404) return "old";
      if (!res.ok) return "unreachable";
      const r = await res.json().catch(() => null) as { until?: unknown } | null;
      return typeof r?.until === "string" ? { until: r.until } : "unreachable";
    } catch {
      return "unreachable";
    }
  }

  // ── Konto-Rettung hinterlegen (867) ─────────────────────────────────────────
  // Der Tresor ist SCHON verschlossen, wenn er hier ankommt (mit dem aus dem
  // EUDI-Nachweis abgeleiteten Schlüssel, `auth/eudi-recovery.ts`). Diese Methode
  // schiebt ihn nur über den gekoppelten Kanal ans Nest — die Transport-
  // Verschlüsselung außenrum ist dieselbe wie bei den Einstellungen. Das Nest
  // bekommt also einen Umschlag, den weder es noch der Server öffnen kann.

  /**
   * Legt den verschlossenen Rettungs-Tresor auf EINEM Nest ab
   * (`PUT /nest/recovery`). `"other_proof"` heißt: dort liegt schon eine Rettung
   * mit einem ANDEREN Nachweis — das Nest überschreibt sie nicht von selbst, weil
   * das den aufgeschriebenen Nachweis still wertlos machen würde.
   */
  async pushRecoveryVault(
    url: string, payload: { recoveryId: string; sealed: string; replace?: boolean },
  ): Promise<"ok" | "other_proof" | "failed"> {
    const mat = await this.ensureMaterial();
    if (!mat) return "failed";
    try {
      // iv ‖ Chiffrat ‖ Tag — the piece seal of the core (3835k).
      const body = new TextEncoder().encode(JSON.stringify(payload));
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/recovery", {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: body as BodyInit,
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (res.ok) return "ok";
      return res.status === 409 ? "other_proof" : "failed";
    } catch {
      return "failed";
    }
  }

  /**
   * Fragt EIN Nest, ob dort ein Rettungs-Tresor liegt und unter welcher Marke
   * (`GET /nest/recovery/state`). `null` = nicht erreichbar / kennt die Adresse
   * nicht (Nest-Stand vor 867).
   */
  async fetchRecoveryState(url: string): Promise<{ hasVault: boolean; recoveryId: string | null } | null> {
    const mat = await this.ensureMaterial();
    if (!mat) return null;
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/recovery/state", {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken);
      if (!res.ok) return null;
      const s = await res.json() as { hasVault?: unknown; recoveryId?: unknown };
      return {
        hasVault: s?.hasVault === true,
        recoveryId: typeof s?.recoveryId === "string" ? s.recoveryId : null,
      };
    } catch {
      return null;
    }
  }

  /** Wirft den Rettungs-Tresor auf EINEM Nest weg (`DELETE /nest/recovery`). */
  async dropRecoveryVault(url: string): Promise<boolean> {
    const mat = await this.ensureMaterial();
    if (!mat) return false;
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/recovery", {
        method: "DELETE",
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken);
      return res.ok;
    } catch {
      return false;
    }
  }

  // ── Sicher-Status (klein, kein Lärm — NICHT pro Datei) ───────────────────────

  /** Welche Halter-Geräte sind GERADE per Byte-Mesh erreichbar (echtes Wissen). */
  reachableHolders(holderIds: string[]): string[] {
    if (!this.mesh) return [];
    return holderIds.filter((id) => id !== this.ownDeviceId && this.mesh!.isReachable(id));
  }

  // ── Rückholweg (843): Liste + Zurückholen von den Nest-Speicher-Geräten ──────

  /**
   * Holt einen Inhalt aus dem Nest ZURÜCK und legt ihn lokal ab (IndexedDB) —
   * so liegt er wieder auf diesem Gerät. Liegt er schon lokal → sofort true.
   * Prüft den Fingerabdruck (in `fetchBytesFromNest`). true = liegt jetzt lokal.
   */
  async restoreObject(meta: { hash: string; area: ByteArea; name?: string; mime?: string }): Promise<boolean> {
    if (await hasNestByteObject(meta.hash)) return true;
    const blob = await this.fetchBytesFromNest(meta.hash, meta.mime);
    if (!blob) return false;
    try {
      await putNestByteObject({
        hash: meta.hash,
        area: meta.area,
        name: meta.name || meta.hash,
        mime: meta.mime || "application/octet-stream",
        sizeBytes: blob.size,
        blob,
        storedAt: new Date().toISOString(),
      });
      // 851 Stufe 2: Volloriginal ist wieder lokal → das Spiegelbild ist redundant.
      try { await dropNestPreview(meta.hash); } catch { /* egal */ }
      return true;
    } catch {
      return false; // z.B. IndexedDB-Quota
    }
  }

  /**
   * Liste dessen, was auf den eingetragenen Nest-Speicher-Geräten liegt
   * (GET /nest/objects), optional je Bereich. Dedupliziert über den
   * Fingerabdruck (erstes Vorkommen gewinnt) und markiert, was schon lokal liegt.
   * Neueste zuerst. Ohne Speicher-Gerät / ohne Konto: leere Liste.
   */
  async listNestObjects(area?: ByteArea): Promise<NestRemoteObject[]> {
    const mat = await this.ensureMaterial();
    if (!mat) return [];
    // Endpunkte PARALLEL fragen (jeder mit eigenem Timeout, Fehler → leer), damit
    // ein langsames Speicher-Gerät die anderen nicht ausbremst.
    const lists = await Promise.all(this.getEndpoints().map(async (ep) => {
      const m = await this.matFor(ep.url);
      return m ? this.fetchObjectList(ep, area, m) : [];
    }));
    // 5200e: the first copy of a content wins, newest first — the core's (`objectsMerge`).
    if (!cardsReady()) await whenCards();
    const out = ruleJson<NestRemoteObject[]>("objectsMerge", { lists: jt(lists) });
    await Promise.all(out.map(async (o) => { o.local = await hasNestByteObject(o.hash); }));
    return out;
  }

  // ── Synced folders (4225z/A; daemon/nest/folder-store.js, lib/nest/folder-sync.ts) ──
  // The plan is the core's (folder_sync.rs); these are only its hands on one Nest.

  // 4307h: sealed at rest. The plan keeps plain terms on this device —
  // `{path, hash, size, mtime}` —; on the Nest a folder is the HMAC of its id
  // (`nestRestFolderId`), an entry the HMAC of folder + path
  // (`nestRestEntryId`) with the object's address and a sealed meta. These
  // methods translate both ways. A folder's plain list from before (legacy,
  // under its plain id) is still read and still emptied, never written.

  /** GET /nest/folder/<id> as the Nest answers it (opened); null = not reachable. */
  private async folderGet(url: string, mat: TransportMaterial, nestId: string): Promise<{ sealed: unknown[]; entries: unknown[] } | null> {
    try {
      const res = await nestFetch(`${url.replace(/\/+$/, "")}/nest/folder/${encodeURIComponent(nestId)}`, {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (!res.ok) return null;
      const plain = new Uint8Array(await res.arrayBuffer());
      if (!plain) return null;
      const body = JSON.parse(new TextDecoder().decode(plain)) as { sealed?: unknown; entries?: unknown };
      return {
        sealed: Array.isArray(body.sealed) ? body.sealed : [],
        entries: Array.isArray(body.entries) ? body.entries : [],
      };
    } catch {
      return null;
    }
  }

  /** GET /nest/folder/<id> — the Nest's list of one folder; null = not reachable. */
  async folderEntries(url: string, folderId: string): Promise<NestFolderEntry[] | null> {
    const mat = await this.restMatFor(url);
    if (!mat) return null;
    const sealed = await this.folderGet(url, mat, await nestRestFolderId(mat.rest, folderId));
    if (!sealed) return null;
    const legacy = await this.folderGet(url, mat, folderId);
    if (!legacy) return null;
    if (!cardsReady()) await whenCards(); // 5200e: which entries count is the core's
    const metas: unknown[] = [];
    for (const raw of sealed.sealed as { id?: unknown; addr?: unknown; meta?: unknown }[]) {
      if (!rule<boolean>("folderRawOk", { raw: jt(raw) })) continue;
      const m = await nestRestOpenMeta<{ path?: unknown; size?: unknown; mtime?: unknown; hash?: unknown; ctHash?: unknown }>(mat.rest, raw.meta as string);
      if (!rule<boolean>("folderMetaOk", { m: jt(m) })) continue;
      // The entry must be the one for this path in this folder, naming this
      // content: a host that moves entries or metas around gets nothing in.
      if ((await nestRestEntryId(mat.rest, folderId, m!.path as string)) !== raw.id) continue;
      if ((await nestRestAddress(mat.rest, m!.hash as string)) !== raw.addr) continue;
      // The path rule is the core's (folder plan: a bad path goes to `refused`).
      metas.push(m);
    }
    // 5200e: the plain list from before first, the sealed entries over it by path, sorted.
    const got = ruleJson<{ entries: NestFolderEntry[]; legacyPaths: string[]; ct: { hash: string; ctHash: string }[] }>("folderEntries", {
      legacy: jt(legacy.entries), sealed: jt(metas),
    });
    this.legacyFolderPaths.set(`${url}\n${folderId}`, new Set(got.legacyPaths));
    for (const c of got.ct) await this.noteCtHash(mat, c.hash, c.ctHash);
    return got.entries;
  }

  /** GET /nest/folders — every synced folder this Nest holds (all devices). */
  async folderList(url: string): Promise<NestFolderInfo[] | null> {
    const mat = await this.restMatFor(url);
    if (!mat) return null;
    try {
      const res = await nestFetch(`${url.replace(/\/+$/, "")}/nest/folders`, {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (!res.ok) return null;
      const plain = new Uint8Array(await res.arrayBuffer());
      if (!plain) return null;
      const body = JSON.parse(new TextDecoder().decode(plain)) as { folders?: unknown };
      if (!Array.isArray(body.folders)) return null;
      if (!cardsReady()) await whenCards();
      // 5200e: which rows count and how one folder's rows merge is the core's.
      const rows: { f: unknown; m: unknown; idOk: boolean }[] = [];
      for (const f of body.folders as Record<string, unknown>[]) {
        const kind = rule<"legacy" | "sealed" | "skip">("folderRow", { f: jt(f) });
        if (kind === "skip") continue;
        if (kind === "legacy") { rows.push({ f, m: null, idOk: false }); continue; }
        const m = await nestRestOpenMeta<{ id?: unknown; name?: unknown; device?: unknown }>(mat.rest, f.meta as string);
        const idOk = !!m && typeof m.id === "string" && (await nestRestFolderId(mat.rest, m.id)) === f.id;
        rows.push({ f, m, idOk });
      }
      return ruleJson<NestFolderInfo[]>("folderList", { rows: jt(rows) });
    } catch {
      return null;
    }
  }

  /** One sealed or legacy folder change on the Nest; null = not reachable. */
  private async folderPut(url: string, mat: TransportMaterial, nestId: string, patch: unknown): Promise<{ put?: number; removed?: number; missing?: string[]; refused?: string[] } | null> {
    try {
      const body = new TextEncoder().encode(JSON.stringify(patch));
      const res = await nestFetch(`${url.replace(/\/+$/, "")}/nest/folder/${encodeURIComponent(nestId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: body as BodyInit,
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (!res.ok) return null;
      return await res.json() as { put?: number; removed?: number; missing?: string[]; refused?: string[] };
    } catch {
      return null;
    }
  }

  /** PUT /nest/folder/<id> — entries in or out; the Nest names what it refused. */
  async folderChange(url: string, folderId: string, patch: {
    name?: string; device?: string; put?: NestFolderEntry[]; remove?: string[];
  }): Promise<{ put: number; removed: number; missing: string[]; refused: string[] } | null> {
    const mat = await this.restMatFor(url);
    if (!mat) return null;
    if (!cardsReady()) await whenCards(); // 5200e: the change's rules are the core's
    const missing: string[] = [];
    const pathOf = new Map<string, string>();
    const put: { id: string; addr: string; meta: string }[] = [];
    for (const e of patch.put ?? []) {
      // The sealed hash must be known (this device sealed it, or an account
      // device's meta named it) — else the entry cannot be sealed: it waits.
      // 5224: awaited — an unknown sealed hash must hold the entry back.
      const ctHash = await this.ctOf(mat, e.hash);
      if (rule<boolean>("entryWaits", { known: !!ctHash })) { missing.push(e.path); continue; }
      const id = await nestRestEntryId(mat.rest, folderId, e.path);
      pathOf.set(id, e.path);
      put.push({
        id,
        addr: await nestRestAddress(mat.rest, e.hash),
        meta: await nestRestSealMeta(mat.rest, { v: 1, path: e.path, size: e.size, mtime: e.mtime, hash: e.hash, ctHash }),
      });
    }
    const remove: string[] = [];
    for (const path of patch.remove ?? []) {
      const id = await nestRestEntryId(mat.rest, folderId, path);
      pathOf.set(id, path);
      remove.push(id);
    }
    const meta = rule<boolean>("changeMeta", { name: patch.name !== undefined, device: patch.device !== undefined })
      ? await nestRestSealMeta(mat.rest, { v: 1, id: folderId, name: patch.name ?? null, device: patch.device ?? null })
      : undefined;
    const out = await this.folderPut(url, mat, await nestRestFolderId(mat.rest, folderId), { v: 2, meta, put, remove });
    if (!out) return null;
    let removed = out.removed ?? 0;
    // Paths the plain list from before still holds go out of it too (only
    // those — no path the Nest does not already know leaves this device).
    const known = this.legacyFolderPaths.get(`${url}\n${folderId}`);
    const legacyOut = ruleJson<string[]>("legacyOut", { remove: jt(patch.remove ?? []), known: jt(known ? [...known] : []) });
    if (legacyOut.length) {
      const old = await this.folderPut(url, mat, folderId, { remove: legacyOut });
      if (!old) return null;
      removed += old.removed ?? 0;
      for (const p of legacyOut) known?.delete(p);
    }
    // 5200e: the Nest's answer named by path (`changeResult`).
    return ruleJson("changeResult", { out: jt(out), missing: jt(missing), removed, pathOf: jt(Object.fromEntries(pathOf)) });
  }

  /** DELETE /nest/folder/<id> — the folder leaves the sync (its bytes too, where nothing else names them). */
  async folderDrop(url: string, folderId: string): Promise<boolean> {
    const mat = await this.restMatFor(url);
    if (!mat) return false;
    const drop = async (nestId: string) => {
      try {
        const res = await nestFetch(`${url.replace(/\/+$/, "")}/nest/folder/${encodeURIComponent(nestId)}`, {
          method: "DELETE",
          signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
        }, mat.authToken);
        return res.ok;
      } catch {
        return false;
      }
    };
    // The sealed folder, and the plain list from before under the plain id.
    const sealedOk = await drop(await nestRestFolderId(mat.rest, folderId));
    const legacyOk = await drop(folderId);
    this.legacyFolderPaths.delete(`${url}\n${folderId}`);
    if (!cardsReady()) await whenCards();
    return rule<boolean>("dropOk", { sealed: sealedOk, legacy: legacyOk });
  }

  /** A folder file's content into the Nest (area `folders`, in pieces); true = it arrived. */
  async folderUpload(url: string, job: { hash: string; name: string; mime: string; blob: Blob }): Promise<boolean> {
    const mat = await this.restMatFor(url);
    if (!mat) return false;
    const pass = enterTransferGate("nest", "send");
    try {
      const out = await uploadToNest(url, mat, { ...job, area: "folders" }, { beforePiece: (n) => pass.bytes(n) });
      // 5200e: it arrived only with the hash of its sealed bytes (the core's `folderArrived`).
      if (!cardsReady()) await whenCards();
      const arrived = rule<boolean>("folderArrived", { kind: out.kind, ctHash: jt(out.kind === "ok" ? out.ctHash : null) });
      if (arrived && out.kind === "ok" && out.ctHash) await this.noteCtHash(mat, job.hash, out.ctHash);
      return arrived;
    } finally {
      pass.done();
    }
  }

  /** The Nest's proof that it holds this content (the HMAC read-back, 2949f; v2 over the sealed bytes, 4307h). */
  async folderProves(url: string, hash: string): Promise<boolean> {
    const mat = await this.restMatFor(url);
    if (!mat) return false;
    return nestProvesHeld(url, mat, hash, await this.ctOf(mat, hash));
  }

  /** A folder file's content from the Nest, checked against its fingerprint. */
  async folderDownload(url: string, hash: string): Promise<Blob | null> {
    const mat = await this.matFor(url);
    if (!mat) return null;
    return downloadFromNest(url, mat, hash, { timeoutMs: RETRIEVE_FETCH_TIMEOUT_MS });
  }

  // ── 4307i: resealing what a Nest holds in plain from before 4307h ──────────
  // One round: take the Nest's lease (one device of the account at a time),
  // read its plain lists, and for each content: the old read (its plain hash
  // checked), the sealed upload, the held proof v2 — only then its folder
  // entries over into the sealed folder and out of the plain one, and the
  // plain object deleted (the Nest overwrites its bytes). Anything that fails
  // stays as it is for the next round; nothing goes before its sealed copy is
  // proven. Card 10 10.64 „Resealing".

  private kickReseal(url: string): void {
    // 5200o: one round at a time, at most every two minutes (the core's `resealGate`).
    if (!cardsReady()) { void whenCards().then(() => this.kickReseal(url)); return; }
    if (!rule<boolean>("resealGate", { resealing: this.resealing.has(url), at: jt(this.resealAt.get(url) ?? null), now: Date.now() })) return;
    this.resealing.add(url);
    void this.resealRound(url)
      .then((r) => {
        // Moving on and more is left: the next round by itself (resumable —
        // each content is done or untouched).
        if (rule<boolean>("resealAgain", { moved: r.moved, left: r.left, stopped: this.stopped })) {
          setTimeout(() => this.kickReseal(url), ruleJson<ResealLimits>("resealLimits").againMs);
        }
      })
      .catch(() => undefined)
      .finally(() => { this.resealing.delete(url); this.resealAt.set(url, Date.now()); });
  }

  /** One reseal round on one Nest; returns what it did (tests read it). */
  async resealRound(url: string): Promise<{ moved: number; failed: number; left: number; lease: boolean }> {
    const out = { moved: 0, failed: 0, left: 0, lease: false };
    if (shouldDeferAutoUpload()) return out; // 939: waits for Wi-Fi like every automatic upload
    const mat = await this.restMatFor(url);
    if (!mat) return out;
    if (!cardsReady()) await whenCards(); // 5200o: the round's rules are the core's
    const L = ruleJson<ResealLimits>("resealLimits");
    const b = url.replace(/\/+$/, "");
    const device = rule<string>("resealDevice", { id: jt(this.ownDeviceId) });
    const lease = async (ttlMs: number): Promise<boolean> => {
      try {
        const body = new TextEncoder().encode(JSON.stringify({ device, ttlMs }));
        const res = await nestFetch(`${b}/nest/legacy/lease`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: body as BodyInit,
          signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
        }, mat.authToken, { plain: true });
        return res.ok;
      } catch {
        return false;
      }
    };
    if (!(await lease(L.leaseMs))) return out;
    out.lease = true;
    try {
      const plainJson = async (path: string): Promise<Record<string, unknown> | null> => {
        try {
          const res = await nestFetch(`${b}${path}`, { signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS) }, mat.authToken, { plain: true });
          if (!res.ok) return null;
          const plain = new Uint8Array(await res.arrayBuffer());
          return plain ? JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown> : null;
        } catch {
          return null;
        }
      };
      // What lies there in plain: the object rows and every plain folder's entries.
      const objs = await plainJson("/nest/objects");
      const fl = await plainJson("/nest/folders");
      if (!objs || !fl) return out;
      interface Want { obj: { area: string; name: string; mime: string } | null; entries: { folder: string; name: string | null; device: string | null; path: string; size: number; mtime: number }[] }
      // 5200o: which plain folders and contents there are — a content kept on
      // its own wins over its folder-file row — is the core's (`plainFolders`, `resealWant`).
      const plainFolders = ruleJson<Array<Record<string, unknown>>>("plainFolders", { folders: jt(Array.isArray(fl.folders) ? fl.folders : []) });
      const bodies: Array<{ f: Record<string, unknown>; entries: unknown[] }> = [];
      for (const f of plainFolders) {
        const body = await plainJson(`/nest/folder/${encodeURIComponent(f.id as string)}`);
        if (!body) return out;
        bodies.push({ f, entries: Array.isArray(body.entries) ? body.entries : [] });
      }
      const want = new Map(ruleJson<Array<{ hash: string } & Want>>("resealWant", {
        objects: jt(Array.isArray(objs.objects) ? objs.objects : []), folders: jt(bodies),
      }).map((w) => [w.hash, { obj: w.obj, entries: w.entries } as Want]));
      let budget = L.bytes;
      let count = 0;
      for (const [hash, w] of want) {
        // 5200o: 40 contents and 512 MiB a round, mobile data waits, the lease runs on with the work (the core's).
        const next = ruleJson<{ do: "left" | "go"; lease: boolean }>("resealNext", {
          stopped: this.stopped, count, budget,
          defer: !(this.stopped || count >= L.items || budget <= 0) && shouldDeferAutoUpload(),
        });
        if (next.do === "left") { out.left++; continue; }
        // The lease runs on with the work; refused = another device took over.
        if (next.lease && !(await lease(L.leaseMs))) { out.left++; continue; }
        count++;
        const ok = await this.resealOne(url, mat, hash, w);
        const after = ruleJson<{ budget: number; moved: boolean }>("resealAfter", { done: ok.done, size: ok.size, budget });
        budget = after.budget;
        if (after.moved) out.moved++; else { out.failed++; out.left++; }
      }
      // Plain folders whose entries all moved: the empty list goes too.
      if (rule<boolean>("resealDropFolders", { left: out.left })) {
        for (const f of plainFolders) {
          try {
            await nestFetch(`${b}/nest/folder/${encodeURIComponent(f.id as string)}`, {
              method: "DELETE", signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
            }, mat.authToken);
          } catch { /* next round */ }
        }
      }
      logDiag("sync", "nest reseal", `moved=${out.moved} failed=${out.failed} left=${out.left}`);
      return out;
    } finally {
      await lease(0);
    }
  }

  /** One plain content moved; `done` only when its plain copy is gone. */
  private async resealOne(
    url: string, mat: RestMaterial, hash: string,
    w: { obj: { area: string; name: string; mime: string } | null; entries: { folder: string; name: string | null; device: string | null; path: string; size: number; mtime: number }[] },
  ): Promise<{ done: boolean; size: number }> {
    // 5200o: the order read → seal → prove → move → delete is the core's
    // (`resealChain`): every link must hold, or the plain copy stays as it is —
    // nothing goes before its sealed copy is proven.
    let blob: Blob | null = null;
    let ctHash = "";
    const b = url.replace(/\/+$/, "");
    const failed = () => ({ done: false, size: blob ? blob.size : 0 });
    for (const link of ruleJson<string[]>("resealChain")) {
      switch (link) {
        // 1. the old read (downloadFromNest: the sealed address first — a copy
        //    already sealed there counts too —, then the plain route; the plain
        //    hash is checked either way).
        case "read":
          blob = await downloadFromNest(url, mat, hash, { mime: w.obj?.mime || undefined, timeoutMs: RETRIEVE_FETCH_TIMEOUT_MS });
          if (!blob) return failed();
          break;
        // 2. sealed up — kept on its own (pinned) when a plain row of its own had it;
        //    its area, name, type and pin are the core's (`resealUpload`).
        case "seal": {
          const u = ruleJson<{ area: ByteArea | "folders"; name: string; mime: string; pin: boolean }>("resealUpload", {
            obj: jt(w.obj), firstPath: jt(w.entries[0]?.path ?? null), blobType: blob!.type,
          });
          const pass = enterTransferGate("nest", "send");
          let up: NestUploadOutcome;
          try {
            up = await uploadToNest(url, mat, { hash, area: u.area as never, name: u.name, mime: u.mime, blob: blob!, pin: u.pin }, {
              mayContinue: () => !this.stopped && !shouldDeferAutoUpload(),
              beforePiece: (n) => pass.bytes(n),
            });
          } finally {
            pass.done();
          }
          if (!rule<boolean>("resealSealed", { kind: up.kind, ctHash: jt(up.kind === "ok" ? up.ctHash : null) }) || up.kind !== "ok" || !up.ctHash) return failed();
          ctHash = up.ctHash;
          await this.noteCtHash(mat, hash, ctHash);
          break;
        }
        // 3. nothing goes before the Nest proves it holds exactly the sealed bytes.
        case "prove":
          if (!(await nestProvesHeld(url, mat, hash, ctHash))) return failed();
          break;
        // 4. its folder entries: into the sealed folder, then out of the plain one.
        case "move":
          for (const e of w.entries) {
            const put = await this.folderChange(url, e.folder, {
              name: e.name ?? undefined, device: e.device ?? undefined,
              put: [{ path: e.path, hash, size: e.size, mtime: e.mtime }],
            });
            if (!rule<boolean>("resealMoved", { put: jt(put) })) return failed();
            const gone = await this.folderPut(url, mat, e.folder, { remove: [e.path] });
            if (!gone) return failed();
          }
          break;
        // 5. the plain object deleted (the Nest overwrites its bytes first).
        case "delete":
          try {
            const res = await nestFetch(`${b}/nest/legacy/${hash}`, { method: "DELETE", signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS) }, mat.authToken);
            return { done: res.ok, size: blob!.size };
          } catch {
            return failed();
          }
        default:
          return failed(); // a link this file does not know: nothing goes
      }
    }
    return failed();
  }

  // ── 4307h: sealed metas ─────────────────────────────────────────────────────

  /** The ctHashes slot of one content under one Nest's keys (its address is unique to both). */
  private async ctSlot(mat: { rest: NestRestKeys | null }, hash: string): Promise<string | null> {
    return mat.rest ? nestRestAddress(mat.rest, hash) : null;
  }

  private async noteCtHash(mat: { rest: NestRestKeys | null }, hash: string, ctHash: string): Promise<void> {
    const slot = await this.ctSlot(mat, hash);
    if (!slot) return;
    if (this.ctHashes.size > 20_000) this.ctHashes.clear();
    this.ctHashes.set(slot, ctHash);
  }

  private async ctOf(mat: { rest: NestRestKeys | null }, hash: string): Promise<string | null> {
    const slot = await this.ctSlot(mat, hash);
    return slot ? this.ctHashes.get(slot) ?? null : null;
  }

  /** An object's sealed meta, opened (cached) and checked against its address; null when not. */
  private async openMeta(mat: TransportMaterial, addr: string, sealed: string): Promise<Awaited<ReturnType<typeof openObjectMeta>>> {
    if (!mat.rest) return null;
    const key = `${addr}\n${sealed}`;
    if (this.openedMetas.has(key)) return this.openedMetas.get(key) ?? null;
    const m = await openObjectMeta(mat.rest, addr, sealed);
    if (this.openedMetas.size > 20_000) this.openedMetas.clear();
    this.openedMetas.set(key, m);
    if (m) await this.noteCtHash(mat, m.hash, m.ctHash);
    return m;
  }

  /** The last full count per Nest address (plain and sealed), see {@link keepKnownAreas}. */
  private readonly knownAreas = new Map<string, NonNullable<NestSettings["areas"]>>();

  /**
   * 5201df: the Nest counts only its plain objects; the sealed ones the app adds
   * itself ({@link addSealedAreas}). An answer that did not get them — the one to
   * a changed setting, or a read whose list failed — keeps the last full count:
   * „0 B Dateien" for a moment reads as if the files were gone.
   */
  private keepKnownAreas(url: string, s: NestSettings | null): void {
    const known = this.knownAreas.get(url.replace(/\/+$/, ""));
    if (known && s && (Number(s.sealed?.count) || 0) > 0) s.areas = known;
  }

  /** Adds the sealed objects' areas (from their opened metas) to a Nest's `areas`. `false`: not counted. */
  private async addSealedAreas(url: string, mat: TransportMaterial, s: NestSettings): Promise<boolean> {
    try {
      const res = await nestFetch(url.replace(/\/+$/, "") + "/nest/objects", {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (!res.ok) return false;
      const plain = new Uint8Array(await res.arrayBuffer());
      const body = JSON.parse(new TextDecoder().decode(plain)) as { objects?: unknown };
      const areas: NonNullable<NestSettings["areas"]> = { ...(s.areas ?? {}) };
      if (!cardsReady()) await whenCards();
      for (const o of Array.isArray(body.objects) ? body.objects as Record<string, unknown>[] : []) {
        if (rule<string>("objectKind", { o: jt(o) }) !== "sealed") continue;
        const m = await this.openMeta(mat, o.addr as string, o.meta as string);
        if (!m) continue;
        // 5200e: the area a sealed object counts under is the core's (`objectArea`).
        const a = ruleJson<"photos" | "videos" | "documents" | "folders">("objectArea", { area: jt(m.area) });
        const had = areas[a] ?? { count: 0, bytes: 0 };
        areas[a] = { count: had.count + 1, bytes: had.bytes + (Number(m.size) || 0) };
      }
      s.areas = areas;
      this.knownAreas.set(url.replace(/\/+$/, ""), areas);
      return true;
    } catch {
      return false; // the last full count, else the plain counts stay
    }
  }

  /**
   * 4225x: the content of one object for showing or opening — from this device
   * when it lies here, else from the Nest (checked against its fingerprint on
   * the way). Nothing is put down on this device. null = not reachable.
   */
  async loadNestObjectBlob(hash: string, mime?: string): Promise<Blob | null> {
    try {
      const local = await getNestByteObject(hash);
      if (local?.blob) return local.blob;
    } catch { /* fall back to the Nest */ }
    return this.fetchBytesFromNest(hash, mime);
  }

  /**
   * 4307h: a plain byte range of an object from the Nest (video seek): only
   * the sealed pieces covering it are fetched and opened here; each opens
   * only as exactly that piece of that content. Tries every entered Nest.
   * null = not reachable or not there.
   */
  async loadNestObjectRange(hash: string, offset: number, length: number, plainSize?: number): Promise<Uint8Array | null> {
    if (!/^[0-9a-f]{64}$/.test(hash)) return null;
    for (const ep of this.getEndpoints()) {
      const mat = await this.matFor(ep.url);
      if (!mat) return null;
      const bytes = await readNestRange(ep.url, mat, hash, offset, length, { plainSize, timeoutMs: RETRIEVE_FETCH_TIMEOUT_MS });
      if (bytes) return bytes;
    }
    return null;
  }

  /** Holt einen Inhalt aus dem Nest (nicht lokal): erst HTTP-Speicher-Geräte —
   *  in Stücken, Fingerabdruck mitlaufend geprüft (2916c) —, sonst Mesh-Halter.
   *  null, wenn nicht erreichbar. */
  private async fetchBytesFromNest(hash: string, mime?: string): Promise<Blob | null> {
    if (!/^[0-9a-f]{64}$/.test(hash)) return null;
    for (const ep of this.getEndpoints()) {
      const mat = await this.matFor(ep.url);
      if (!mat) break;
      const blob = await downloadFromNest(ep.url, mat, hash, { mime, timeoutMs: RETRIEVE_FETCH_TIMEOUT_MS });
      if (blob) return blob;
    }
    const bytes = await this.fetchViaMesh(hash);
    return bytes ? new Blob([bytes as BlobPart], { type: mime || "application/octet-stream" }) : null;
  }

  /** GET /nest/objects an EINEM Speicher-Gerät: entschlüsseln + robust parsen. */
  private async fetchObjectList(
    ep: NestDeviceEndpoint, area: ByteArea | undefined, mat: TransportMaterial,
  ): Promise<NestRemoteObject[]> {
    try {
      const q = area ? "?area=" + encodeURIComponent(area) : "";
      const res = await nestFetch(ep.url.replace(/\/+$/, "") + "/nest/objects" + q, {
        signal: AbortSignal.timeout(RETRIEVE_FETCH_TIMEOUT_MS),
      }, mat.authToken, { plain: true });
      if (!res.ok) return [];
      const enc = new Uint8Array(await res.arrayBuffer());
      const plain = enc;
      if (!plain) return [];
      let payload: { objects?: unknown };
      try { payload = JSON.parse(new TextDecoder().decode(plain)); } catch { return []; }
      const raw = Array.isArray(payload.objects) ? payload.objects : [];
      const out: NestRemoteObject[] = [];
      if (!cardsReady()) await whenCards();
      for (const o of raw as Record<string, unknown>[]) {
        // 4307h: a sealed row — only its meta (opened here) says what it is.
        // 5200e: which rows count, their areas and fields are the core's (`objectRow`).
        const sealed = rule<"sealed" | "plain">("objectKind", { o: jt(o) }) === "sealed";
        const m = sealed ? await this.openMeta(mat, o.addr as string, o.meta as string) : null;
        const row = ruleJson<Omit<NestRemoteObject, "source" | "local"> | null>("objectRow", { o: jt(o), sealed, m: jt(m), area: jt(area ?? null) });
        if (row) out.push({ ...row, source: ep.url, local: false });
      }
      return out;
    } catch {
      return [];
    }
  }

  /** Rückhol-Bitte per Mesh an erreichbare Halter-Geräte; wartet auf den Empfang
   *  über den normalen Offer→Stück→Ack-Weg (handleChunk löst `wanted` auf).
   *
   *  1131n: Die Ziele kommen aus dem MESH, nicht aus einer frischen Registry-
   *  Abfrage. Zwei Gründe. Erstens war das hier die letzte Stelle im Nest, die
   *  die Registry-Antwort ungeprüft als Ziel-Maßstab nahm — fehlte der eigene
   *  Eintrag, lieferte die Kurzform den Haupt-Cluster-Rückfall, also fremde
   *  Kennungen (2.7.14). Zweitens hing ein rein-P2P-Weg damit am Server: war die
   *  Registry weg, kam eine leere Liste zurück und das Rückholen fiel aus,
   *  obwohl die Leitungen zu den eigenen Geräten offen standen (10.13: KEIN
   *  Server). Die Mesh-Peers sind ohnehin die cluster-richtige Menge — `seedPeers`
   *  setzt sie nur aus einer Antwort, in der das eigene Gerät steht. */
  private async fetchViaMesh(hash: string): Promise<Uint8Array | null> {
    if (!cardsReady()) await whenCards(); // 5200d: the waits are the core's
    if (this.stopped || !this.mesh || !this.material) return null;
    const existing = this.wanted.get(hash);
    if (existing) return existing.promise; // laufende Bitte teilen
    const peers = this.mesh.reachablePeerIds().filter((id) => id !== this.ownDeviceId);
    if (!peers.length) return null;
    let resolve!: (bytes: Uint8Array | null) => void;
    const promise = new Promise<Uint8Array | null>((r) => { resolve = r; });
    // 5200d: an offer's reply wait plus an ack's base wait (the core's `frame`).
    const waits = ruleJson<{ replyWaitMs: number; ackWaitMs: number }>("frame", { size: 0 });
    const timer = setTimeout(() => {
      const w = this.wanted.get(hash);
      if (w) { this.wanted.delete(hash); w.resolve(null); }
    }, waits.replyWaitMs + waits.ackWaitMs);
    timer.unref?.();
    this.wanted.set(hash, { resolve, timer, promise });
    const id = crypto.randomUUID();
    for (const p of peers) void this.sendControl(p, { k: "req", id, hash });
    return promise;
  }

  // ── Rückholweg ohne Nest (1830): Chat-Anhänge von eigenen Geräten ────────────

  /** Läuft der Byte-Transport (native App, Konto geladen)? Ohne ihn geht kein Holen. */
  isRunning(): boolean {
    return !this.stopped && !!this.mesh;
  }

  /**
   * Ist GERADE irgendein eigenes Gerät auf der Byte-Mesh erreichbar — egal, ob
   * es etwas meldet? Genau die Geräte, die {@link fetchHeldMedia} fragen würde.
   * Darum fragt die Fehlt-Stelle danach, wenn der Halter-Topf niemanden nennt:
   * gemeldet ist nicht dasselbe wie vorhanden (1830f).
   */
  hasReachableOwnDevice(): boolean {
    if (this.stopped || !this.mesh) return false;
    return this.mesh.reachablePeerIds().some((id) => id !== this.ownDeviceId);
  }

  /**
   * Holt die Bytes eines Mediums — Chat-Anhang, Anhang an einem
   * Kreis-Eintrag bzw. einer Freigabe-Aufgabe, oder (4220i) das Original eines
   * Moments über `mom:<Moment-Id>` — von einem eigenen Gerät, das sie hat —
   * ohne Nest, ohne Server. Gefragt werden ALLE gerade erreichbaren eigenen
   * Geräte, nicht nur die, die der Halter-Topf nennt: die Liste ist ein Hinweis
   * (ein Gerät mit älterer App-Fassung meldet sich dort nicht), die Antwort ist
   * der Beleg. Legt NICHTS ab — das tut der Aufrufer in seinem Speicher.
   *
   * `null`, sobald jedes gefragte Gerät abgesagt hat, keines erreichbar ist
   * oder die Leitung {@link MEDIA_IDLE_TIMEOUT_MS} lang stumm bleibt.
   * Der Fingerabdruck im Angebot wird gegen die empfangenen Bytes geprüft
   * (`handleChunk`): was unterwegs verfälscht wurde, kommt nie an.
   */
  fetchHeldMedia(
    mediaId: string,
    opts: { onProgress?: (got: number, total: number) => void } = {},
  ): Promise<{ bytes: Uint8Array; mime: string } | null> {
    return this.fetchHeldMediaBlob(mediaId, opts).then(async (got) => {
      if (!got) return null;
      const bytes = new Uint8Array(await got.blob.arrayBuffer());
      await got.done?.().catch(() => { /* the sweep takes the windows */ });
      return { bytes, mime: got.mime };
    });
  }

  /**
   * 4352c: the same fetch, handed back as a Blob — the way for a medium of any
   * size (a sister device fetching the bytes of a waiting file): from
   * 8 MiB on (the core's limit) it is received in windows on the disk
   * and assembled there, the hash checked over the whole.
   */
  fetchHeldMediaBlob(
    mediaId: string,
    opts: { onProgress?: (got: number, total: number) => void } = {},
  ): Promise<HeldMediaBlob | null> {
    // 5200d: which ids are answered is the core's.
    if (!cardsReady()) return whenCards().then(() => this.fetchHeldMediaBlob(mediaId, opts));
    if (this.stopped || !this.mesh || !this.material || !isHeldMediaId(mediaId)) {
      return Promise.resolve(null);
    }
    const existing = this.wantedMedia.get(mediaId);
    if (existing) {
      if (opts.onProgress) existing.onProgress = opts.onProgress;
      return existing.promise; // laufende Bitte teilen
    }
    const peers = this.mesh.reachablePeerIds().filter((id) => id !== this.ownDeviceId);
    if (!peers.length) return Promise.resolve(null);
    let resolve!: WantedMedia["resolve"];
    const promise = new Promise<HeldMediaBlob | null>((r) => { resolve = r; });
    const w: WantedMedia = {
      resolve, promise, asked: new Set(peers), refused: new Set(), from: null, onProgress: opts.onProgress,
      timer: setTimeout(() => this.resolveWantedMedia(mediaId, null, "idle"), MEDIA_IDLE_TIMEOUT_MS),
    };
    (w.timer as { unref?: () => void }).unref?.();
    this.wantedMedia.set(mediaId, w);
    const id = crypto.randomUUID();
    for (const p of peers) void this.sendControl(p, { k: "mreq", id, mediaId });
    return promise;
  }

  private touchWantedMedia(mediaId: string): void {
    const w = this.wantedMedia.get(mediaId);
    if (!w) return;
    clearTimeout(w.timer);
    w.timer = setTimeout(() => this.resolveWantedMedia(mediaId, null, "idle"), MEDIA_IDLE_TIMEOUT_MS);
    (w.timer as { unref?: () => void }).unref?.();
  }

  private resolveWantedMedia(
    mediaId: string,
    got: HeldMediaBlob | null,
    why: "ok" | "refused" | "idle" | "stopped" = "stopped",
  ): void {
    const w = this.wantedMedia.get(mediaId);
    if (!w) return;
    this.wantedMedia.delete(mediaId);
    clearTimeout(w.timer);
    // Diagnose (opt-in, auf dem Gerät): wie ein Holen ausging — ohne Kennung
    // des Mediums, mit gekürzter Geräte-Kennung des Lieferanten.
    logDiag("sync", "held media fetch",
      `result=${why} asked=${w.asked.size} refused=${w.refused.size}` +
      (w.from ? ` from=${diagShortId(w.from)}` : "") + (got ? ` bytes=${got.blob.size}` : ""));
    w.resolve(got);
  }

  /** Einen erfüllten Rückhol-Wunsch (843) auflösen. */
  private resolveWanted(hash: string, bytes: Uint8Array | null): void {
    const w = this.wanted.get(hash);
    if (w) { this.wanted.delete(hash); clearTimeout(w.timer); w.resolve(bytes); }
  }

  private recordConfirmed(area: ByteArea, count: number): void {
    try { window.dispatchEvent(new CustomEvent(NEST_OBJECTS_CHANGED_EVENT, { detail: { area } })); } catch { /* SSR/tests */ }
    try {
      const all = JSON.parse(readLocal(CONFIRMED_KEY) ?? "{}");
      all[area] = { count, at: new Date().toISOString() };
      writeLocal(CONFIRMED_KEY, JSON.stringify(all));
    } catch { /* best-effort */ }
  }
}

// ── Hilfsfunktionen ────────────────────────────────────────────────────────────

/**
 * Die Bytes eines Mediums, das dieses Gerät ganz hält — aus dem Speicher, zu dem
 * die Kennung gehört. `null` heißt „nicht hier": fehlt, nur Spiegelbild, oder
 * der Speicher ist zu.
 *
 * Ein Anhang wird über seine Kennung gelesen, nie über seinen Container: eine
 * Freigabe-Aufgabe, die auf dem fragenden Gerät schon liegt, muss hier nicht
 * liegen, und der Beweis ist die Kennung selbst (1759g).
 */
async function readHeldMedia(mediaId: string, kind: HeldKind): Promise<{ blob: Blob; mime: string; gate: TransferKind } | null> {
  // 5200d: which store (`kind`, from `heldMedia`), what counts as held there,
  // the type and the gate are the core's; the stores stay here.
  try {
    if (kind === "moment") {
      const m = await readHeldMomentOriginal(mediaId.slice(MOMENT_HELD_PREFIX.length));
      return m ? { blob: new Blob([m.bytes as BlobPart], { type: m.mime }), mime: m.mime, gate: m.gate } : null;
    }
    if (kind === "attachment") {
      const att = await getAttachment(mediaId);
      const comma = att?.dataUrl.indexOf(";base64,") ?? -1;
      const a = ruleJson<{ ok: boolean; mime: string; gate: TransferKind }>("attachmentMedia", { found: !!att, comma, mime: jt(att?.mime) });
      if (!att || !a.ok) return null;
      const bytes = base64ToBytes(att.dataUrl.slice(comma + ";base64,".length));
      // Derselbe Weg wie beim Fächern an die Mitglieder (`sendAttachment`).
      return { blob: new Blob([bytes as BlobPart], { type: a.mime }), mime: a.mime, gate: a.gate };
    }
    const media = await getChatMedia(mediaId);
    const blob = media ? await getChatMediaBlob(mediaId) : null;
    const c = ruleJson<{ ok: boolean; mime: string; gate: TransferKind }>("chatMedia", {
      found: !!media, blob: !!blob, mime: jt(media?.mime), blobType: jt(blob?.type), origin: jt(media?.origin),
    });
    if (!media || !blob || !c.ok) return null;
    // 4352c: the Blob itself — a big medium is read piecewise by the sender.
    return { blob, mime: c.mime, gate: c.gate };
  } catch {
    return null; // Speicher zu → wie „nicht hier"
  }
}

/**
 * 4220i: the ORIGINAL of a moment this device holds whole — never its small
 * version, never a medium moved to the own cloud (its record holds no bytes).
 * Loaded late: `moments.ts` sits in the big lib cycle (3421).
 */
export async function readHeldMomentOriginal(momentId: string): Promise<{ bytes: Uint8Array; mime: string; gate: TransferKind } | null> {
  if (!cardsReady()) await whenCards();
  const { loadMoments, momentHasMedia, isMomentRemoved } = await import("@/app/lib/moments");
  const { getMomentMedia } = await import("@/app/lib/moment-media");
  const moment = loadMoments().find((m) => m.id === momentId);
  // 5200d: only a moment's whole original — never its small version, never a
  // medium moved to the own cloud — is the core's rule (`momentOriginal`, `momentMedia`).
  const usable = rule<boolean>("momentOriginal", {
    found: !!moment, removed: !!moment && isMomentRemoved(moment), hasMedia: !!moment && momentHasMedia(moment),
    small: !!moment?.mediaSmall, mediaId: !!moment?.mediaId,
  });
  if (!moment || !usable) return null;
  const media = await getMomentMedia(moment.mediaId!);
  const dataUrl = media?.dataUrl ?? "";
  const comma = dataUrl.indexOf(";base64,");
  const mm = ruleJson<{ ok: boolean; mime: string }>("momentMedia", {
    found: !!media, inCloud: !!media?.inCloud, comma, head: comma < 0 ? "" : dataUrl.slice(5, comma), kind: jt(media?.kind),
  });
  if (!media || !mm.ok) return null;
  return { bytes: base64ToBytes(dataUrl.slice(comma + ";base64,".length)), mime: mm.mime, gate: "kreis" };
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve(fallback); } }, ms);
    void p.then((v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } }, () => {
      if (!done) { done = true; clearTimeout(timer); resolve(fallback); }
    });
  });
}

// ── Singleton ────────────────────────────────────────────────────────────────

let singleton: NestByteTransport | null = null;

export function getNestByteTransport(): NestByteTransport {
  if (!singleton) {
    const t = new NestByteTransport();
    singleton = t;
    // 6264p: the internet address of the Nest behind a home address.
    setNestNetResolver((origin) => t.getEndpoints().find((ep) => {
      try { return !ep.guest && new URL(ep.url).origin === origin; } catch { return false; }
    })?.netUrl ?? null);
    // 6775: which own Nest to look for in the home network (a guest place stands at someone else's home).
    setNestHomeResolver((origin) => t.getEndpoints().find((ep) => {
      try { return !ep.guest && new URL(ep.url).origin === origin; } catch { return false; }
    })?.deviceId ?? null);
  }
  return singleton;
}

/**
 * 4354e: in a browser the Nest's pieces wait until a Nest is entered — a
 * browser without one opens no line for it. `true` = wait: `start` then runs
 * once, as soon as an entered list (this device's or one synced from a sister)
 * names a Nest. The native app starts at once, as ever.
 */
export function waitForNestInBrowser(start: () => void): boolean {
  if (isTauri()) return false;
  if (getNestByteTransport().getEndpoints().length) return false;
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return true;
  const go = () => {
    if (!getNestByteTransport().getEndpoints().length) return;
    window.removeEventListener(NEST_ENDPOINTS_CHANGED_EVENT, go);
    window.removeEventListener(NEST_ENDPOINTS_SYNCED_EVENT, go);
    start();
  };
  window.addEventListener(NEST_ENDPOINTS_CHANGED_EVENT, go);
  window.addEventListener(NEST_ENDPOINTS_SYNCED_EVENT, go);
  return true;
}

/** Beim App-Start (nach startDeviceSync) aufrufen — im Browser erst mit eingetragenem Nest (4354e). */
export async function startNestByteTransport(): Promise<void> {
  if (waitForNestInBrowser(() => { void startNestByteTransport(); })) return;
  const t = getNestByteTransport();
  await t.start();
  // 4352c: with the mesh running, a sister device fetches the bytes of waiting
  // files. Loaded late: it reads the delivery queue (the big lib cycle, 3421).
  if (t.isRunning()) {
    void Promise.all([import("@/app/lib/file-order-fetch"), import("@/app/lib/nest/nest-transit")])
      .then(([m, transit]) => {
        // 4352d: the own Nest as byte source — only while a Nest is entered.
        const source = {
          isRunning: () => t.isRunning(),
          hasReachableOwnDevice: () => t.hasReachableOwnDevice(),
          fetchHeldMediaBlob: (id: string) => t.fetchHeldMediaBlob(id),
          nestBytes: (hash: string) => (t.getEndpoints().length ? transit.fetchTransitBytes(t, hash) : Promise.resolve(null)),
        };
        m.startFileOrderFetch(source, BYTE_MESH_PEER_UP_EVENT, async () => {
          if (t.getEndpoints().length) await transit.reconcileTransit(t, m.TRANSIT_POT);
        });
      })
      .catch(() => { /* the resend run still delivers what lies here */ });
  }
}

/**
 * Reduziert ein lokal gehaltenes Nest-Objekt aufs Spiegelbild (Speicher-Limit-
 * Kopplung 851am): Poster/Vorschau erzeugen, dann die Bytes löschen. Der AUFRUFER
 * MUSS vorher bestätigt haben, dass das Volloriginal an einem erreichbaren
 * Behalten-Ort liegt — konkret auf einem immer-an Speicher-Gerät (via
 * `listNestObjects()` → Eintrag mit `local: true`, d.h. das Speicher-Gerät hält es
 * UND es liegt lokal). Sonst NIE aufrufen (eiserne Regel: nie das einzige Exemplar).
 * „Original laden" holt es später über `restoreObject` zurück.
 *
 * Gibt die freigemachten Bytes zurück; `0`, wenn nichts zu tun ist (nicht (mehr)
 * lokal, zu klein/kein Foto/Video, oder Spiegelbild nicht erzeugbar → dann bleibt
 * das Volloriginal liegen, nie ein toter Zustand ohne Anzeigbares).
 */
export async function reduceNestObjectToPreview(hash: string): Promise<number> {
  // 5200d: the order of the chain is the core's (`reduceChain`): every link
  // must hold, or the original stays — never a dead state without anything to show.
  if (!cardsReady()) await whenCards();
  let local: Awaited<ReturnType<typeof getNestByteObject>> = null;
  let preview: string | null = null;
  for (const link of ruleJson<string[]>("reduceChain")) {
    switch (link) {
      // 940: Ohne ausdrückliche Erlaubnis dieses Geräts wird NICHTS ersetzt (Riegel
      // am Ersetzer selbst, nicht nur beim Aufrufer).
      case "consent": if (!mayReplaceOriginalWithPreview()) return 0; break;
      case "local": local = await getNestByteObject(hash); if (!local) return 0; break; // nicht (mehr) lokal
      case "previewable": if (!shouldMakePreview(local!.mime, local!.sizeBytes)) return 0; break;
      case "make":
        try {
          preview = await makePreview(local!.blob, local!.mime);
        } catch {
          return 0; // Erzeugung scheiterte (kein Canvas o.Ä.) → NICHT löschen
        }
        if (!preview) return 0; // nicht vorschaubar → Original NICHT wegwerfen
        break;
      case "put":
        try {
          await putNestPreview(hash, preview!);
        } catch {
          return 0; // Spiegelbild nicht ablegbar → Original behalten
        }
        break;
      // Gegen-Prüfung, BEVOR das Original fällt: `putNestPreview` ist ein STILLER
      // No-Op, wenn gerade keine Identität geladen ist (owner === null) — dann läge
      // KEIN Spiegelbild vor. Nur löschen, wenn das Spiegelbild nachweislich abgelegt ist.
      case "verify": if (!(await getNestPreview(hash))) return 0; break;
      case "delete": await deleteNestByteObject(hash); break;
      default: return 0; // a link this file does not know: nothing goes
    }
  }
  return rule<number>("reduceFreed", { size: local!.sizeBytes, previewSize: new Blob([preview!]).size });
}
