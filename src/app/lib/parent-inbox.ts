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

import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { markVerwalterApproved, isChildAccount, loadFskLevel, SELF_DETERMINATION_FSK } from "@/app/lib/child-lock";

import { guardianRelayPayloadFits } from "@/app/lib/guardian-relay-crypto";
import {
  queueGuardianRelay,
  enqueueSealedGuardianRelay,
  flushGuardianRelayOutbox,
  GUARDIAN_RELAY_STORE_KEY,
  type GuardianRelayQueued,
} from "@/app/lib/guardian-relay-outbox";
import { guardianNotifyTier } from "@/app/lib/guardian-notify-tier";
import { logGuardianOut } from "@/app/lib/guardian-bridge-diag";
import { writeLocal, localKey, localWriteFailure, readLocalList, writeLocalList } from "@/app/lib/local-store";
import {
  heldDeliveryKeys,
  spaceJoinDeliveryKey,
  groupJoinDeliveryKey,
  groupCreateDeliveryKey,
  contactDeliveryKey,
  calendarInviteDeliveryKey,
} from "@/app/lib/guardian-delivery-outbox";
import { definePot, registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";

const INBOX_KEY = localKey("aregoland_parent_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt jede Anfrage an JEDES Verwalter-Gerät.",
});

/** Längen-Grenzen der Bridge-Felder. Bis 812 kürzte der Server sie — er sieht sie jetzt nicht mehr. */
export const MAX_ID_LEN = 64;
const MAX_NAME_LEN = 80;
/**
 * 2950ah: a GROUP name is part of the roster digest the guardian signs
 * (`groupJoinRosterDigest`), and the child computes it from the full name it
 * holds. Cut to 80 here, a longer name gave the two sides different digests for
 * good. Same bound as the wire check (`acceptGroupName`, 200).
 */
const MAX_GROUP_NAME_LEN = 200;
const MAX_PROVIDER_LEN = 32;
/**
 * 1129a: Der für den Gründer verschlossene Namens-/Kennungs-Blob des Kindes
 * reist bei der Beitritts-Bitte mit durch — er steckt also IM Umschlag an die
 * Verwalter, und der Server verwirft jeden Umschlag über 8192 Zeichen (stumm,
 * `guardian_relay`). Verschlüsseln und base64 blähen auf, darum liegt die Grenze
 * hier deutlich darunter. Reale Blobs sind ein paar hundert Zeichen lang; die
 * Grenze greift nie, sie verhindert nur eine stumme Zustellung ins Nichts.
 */
const MAX_SEALED_LEN = 4096;
/**
 * 1291: Budget für den KLARTEXT einer Verwalter-Bitte, die einen versiegelten
 * Blob UND ein Pre-Key-Bündel trägt. Der Server deckelt den fertigen Umschlag
 * bei 8192 Zeichen und verwirft ihn sonst still; das Versiegeln bläht den
 * Klartext um grob ein Drittel auf und legt einen Kopf dazu. 5000 lässt damit
 * über tausend Zeichen Luft — und was nicht hineinpasst, ist das Bündel, nie
 * die Bitte.
 */
const MAX_RELAY_PLAIN_LEN = 5000;

function cap(value: unknown, max: number): string {
  return String(value ?? "").slice(0, max);
}

/**
 * 812 — Der gemeinsame Weg jeder Kind→Verwalter-Bridge. Die Nutzdaten werden für
 * jedes bekannte Verwalter-Gerät verschlossen und als EIN Wire-Typ
 * (`guardian_relay`) durch den Server gereicht: Er sieht nur gleich große,
 * verschlossene Umschläge — nicht mehr, WAS für eine Meldung es ist (Fremd-Anfrage,
 * Entscheidung, Haus-Beitritt, Cloud-Dienst), und nichts von ihrem Inhalt. Die
 * Fall-Unterscheidung (`t`) liegt IM Umschlag.
 *
 * `child_id` steckt mit im Umschlag: Der Server setzt es außen aus der
 * authentifizierten Sitzung; der Verwalter vergleicht beide und verwirft bei
 * Abweichung. Das hält ein Geschwister-Kind ab, sich für ein anderes Kind
 * auszugeben — gegen den Server trägt es nicht (Begründung bei
 * `handleGuardianRelay` in `use-child-actions.ts`).
 *
 * Fail-closed: Es geht NIE Klartext raus.
 *
 * 1885 — ONE DELIVERY, NO SECOND WAY. Everything that goes from here to the
 * guardians WAITS in `guardian-relay-outbox.ts` and goes out as soon as key and
 * connection are there (the iron rule verbatim: hold locally, send at the next
 * opportunity, then delete). These events happen exactly once; were the message
 * lost, the guardian would never learn of it (**P16**).
 *
 * Until 1885 the stranger request was the one exception (way B, 812h): straight
 * or decayed. Its reason — no stranger plaintext may rest on the child device
 * (302) — stands unchanged; what did not hold was the second half, „a persistent
 * stranger triggers it again". It waits SEALED instead
 * ({@link forwardStrangerRequestToGuardians}), so both hold at once.
 */
/**
 * WHERE the message lies after sending — the state, not the verdict (2158).
 *
 * 2025: the answer used to be discarded, and a caller could therefore write
 * down „the guardian was asked" for a message that never entered the queue — a
 * full storage, an envelope that does not fit. Nobody sees this queue, so
 * nothing ever noticed (**P16**). 2025 closed that for the two group callers;
 * 2158 for the other seven, which until then still wrote `void`.
 *
 * `silent` = nothing was meant to go (FSK 12+, see the first line of the body) —
 * not a failure, and nobody is told anything.
 */
export type GuardianRelaySent = GuardianRelayQueued | "silent";

/**
 * Does the message WAIT for the guardians? The verdict for a caller that only
 * has to keep the child from waiting in vain: `shelved` counts, because the
 * queue is read through the shelf and `runFlush` sends what lies there (1885k).
 *
 * NOT the verdict for a caller that writes a durable mark from the answer —
 * those take `stored` alone, see {@link requestGroupJoinApproval} and the
 * reason at `saveItems` in `guardian-relay-outbox.ts`.
 */
export function guardianRelayWaits(sent: GuardianRelaySent): boolean {
  return sent === "stored" || sent === "shelved";
}

/**
 * 2158 — THE REASON the child reads where its request did not go out, or `null`
 * when it waits (or when nothing was meant to go). One place for every screen
 * (**A22**), because the reason is the same wherever the child pressed.
 *
 * WHO CAN RESOLVE IT (**P14**), read off the store, not guessed: `nowhere` means
 * the key store refused AND the shelf could not take the queue either. Two
 * things make room: space on the device (only when the store is `full` — a
 * `blocked` browser keeps nothing whatever is cleared away), and the guardians
 * collecting what already waits here, which shrinks the queue. Neither
 * re-sends THIS request — nothing holds it — so the text asks for it again.
 * `refused` is an envelope the request does not fit into: nobody on the device
 * can resolve that, and the text says so instead of sending the child to clear
 * away space for nothing.
 */
export function guardianAskReasonKey(
  sent: GuardianRelaySent,
  /**
   * 2158t: the key whose refusal it was, when not the relay queue's — the
   * house join keeps its wish mark first, and when THAT lies nowhere the
   * request is not sent at all.
   */
  storeKey: string = GUARDIAN_RELAY_STORE_KEY,
): string | null {
  if (sent === "stored" || sent === "shelved" || sent === "silent") return null;
  if (sent === "refused") return "childLock.askRefused";
  return localWriteFailure(storeKey) === "blocked"
    ? "childLock.askNotStoredBlocked"
    : "childLock.askNotStoredFull";
}

function sendGuardianRelay(payload: Record<string, unknown>): GuardianRelaySent {
  // 873s (FSK-Treppe), seit 3023 ab FSK 12 (Aras 3022 Q27): ab dann geht an die
  // Verwalter GAR NICHTS mehr raus — es entsteht auch kein Signal. Die einzelnen
  // Auslöse-Stellen prüfen die Stufe schon; dies ist der zentrale Rückhalt, damit
  // eine neue Stelle die Regel nicht versehentlich umgeht. Ausgenommen:
  //  - die Fremd-Anfrage: sie entsteht nur für Kinder unter FSK 12 (dort
  //    entscheidet der Verwalter) und ist eine Freigabe-Anfrage;
  //  - die eigene Bitte des Kindes um ein Haus ÜBER seiner Stufe (2945ak): das
  //    Kind wählt selbst, den Verwalter zu fragen — keine Meldung über es. Ohne
  //    die Ausnahme stand sie ab 16 still als „silent" da, und das Kind wartete
  //    auf eine Antwort, um die nie gefragt wurde.
  const childsOwnAsk = payload.t === "space_join_request" && payload.above_level === true;
  if (payload.t !== "stranger_request" && !childsOwnAsk && guardianNotifyTier() === "none") return "silent";
  const sent = queueGuardianRelay(payload);
  // What lies on the shelf is sent from there exactly like what lies in the
  // key store (`readLocalList` reads the shelf first).
  if (sent === "stored" || sent === "shelved") void flushGuardianRelayOutbox();
  return sent;
}

export interface PendingChildRequest {
  /** Eindeutige ID der Anfrage (Server-generiert oder lokal Random). */
  id: string;
  /** Aregoland-ID des Kindes für das die Anfrage gilt. */
  childId: string;
  /** Aregoland-ID des Anfragenden. */
  fromDeviceId: string;
  /** Anzeigename des Anfragenden (kann unverifiziert sein). */
  fromDisplayName: ShareableName;
  /** Public-Key des Anfragenden — wird beim Annehmen als Kontakt am Kind gespeichert. */
  fromPublicKeyJwk?: JsonWebKey;
  /** Art der Anfrage: Nachricht, Anruf oder Kontakt-Verbindung (437). */
  kind: "message" | "call" | "connect";
  /** Bei kind="message": kurzer Vorschau-Text (optional). */
  preview?: string;
  /**
   * 1349e: true, wenn das KIND diese Bitte ausgelöst hat — es hat den Code des
   * anderen vor Ort gescannt. Die Gegenrichtung (jemand von draußen will an
   * das Kind heran) ist der Normalfall dieser Inbox und lässt das Feld weg.
   *
   * Der Unterschied gehört dem Verwalter, nicht der Mechanik: dieselbe Zeile
   * bedeutet einmal „ein Fremder klopft an" und einmal „dein Kind hat jemanden
   * getroffen und möchte ihn behalten". Wer beides gleich beschriftet, sagt
   * dem Verwalter in der Hälfte der Fälle etwas Falsches.
   */
  initiatedByChild?: boolean;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  receivedAt: number;
  /** 2943 D13: the child's relay_id — remembered once the request is answered. */
  relayId?: string;
  /**
   * 2958lw (0.1.88): accepted here, the yes waits in the delivery queue. The
   * card stays with „Antwort in Zustellung" instead of the two buttons and goes
   * with the child's receipt ({@link dropAnsweredChildRequests}).
   */
  answeredAt?: number;
}

/**
 * 2943 D13: The relay_ids of requests this device already answered (accepted
 * or rejected). The child re-sends a request until an ack arrives, and a copy
 * of the frame may come again; without this set an answered request would come
 * back into the inbox. Bounded (FIFO), so it never grows past a few KB.
 */
const ANSWERED_RELAY_KEY = localKey("aregoland_parent_inbox_answered", {
  stays: "transport",
  why: "Dedupe of relay_ids this guardian device already answered; every device keeps its own.",
});
const ANSWERED_RELAY_MAX = 300;

function answeredRelayIds(): string[] {
  return readLocalList<string>(ANSWERED_RELAY_KEY).filter((x) => typeof x === "string");
}

function rememberAnswered(entry: PendingChildRequest): void {
  if (!entry.relayId) return;
  const list = answeredRelayIds().filter((x) => x !== entry.relayId);
  list.push(entry.relayId);
  writeLocalList(ANSWERED_RELAY_KEY, list.slice(-ANSWERED_RELAY_MAX));
}

/** 2943 D13: was the request with this relay_id already answered here? */
export function isChildRequestAnswered(relayId: unknown): boolean {
  return typeof relayId === "string" && !!relayId
    && (answeredRelayIds().includes(relayId) || readRequestAnswers().some((a) => a.relayId === relayId));
}

// ── 2958ly: an answer on one guardian device clears the card on the others ──

/**
 * The child sends every request to EVERY guardian device, but the answer was
 * only known where it was given: the second device kept „Annehmen" /
 * „Ablehnen" for a request long decided. What travels now is only „this
 * request was answered, then" — never the answer itself (the grant travels in
 * its own pot, `call_grant`) — over the account's own sealed device sync.
 */
export interface ChildRequestAnswer {
  /** `${childId}|${fromDeviceId}` */
  id: string;
  childId: string;
  fromDeviceId: string;
  /** The child's relay_id of the answered request, when it had one. */
  relayId?: string;
  /** When it was answered (ISO) — the sync's comparison stamp. */
  answeredAt: string;
}

export const POT_CHILD_REQUEST_ANSWER = definePot<ChildRequestAnswer>("child_request_answer");

const REQUEST_ANSWERS_KEY = localKey("aregoland_parent_inbox_answers", {
  travels: "pot",
  pot: "child_request_answer",
});
const REQUEST_ANSWERS_MAX = 300;

function readRequestAnswers(): ChildRequestAnswer[] {
  return readLocalList<ChildRequestAnswer>(REQUEST_ANSWERS_KEY)
    .filter((a) => !!a && typeof a.id === "string" && typeof a.childId === "string" && typeof a.fromDeviceId === "string");
}

/** Store without sending; a newer answer for the same pair replaces the older. */
function storeRequestAnswer(a: ChildRequestAnswer): boolean {
  const list = readRequestAnswers();
  const old = list.find((x) => x.id === a.id);
  if (old && Date.parse(old.answeredAt) >= Date.parse(a.answeredAt) && old.relayId === a.relayId) return false;
  const rest = list.filter((x) => x.id !== a.id);
  rest.push(a);
  return writeLocalList(REQUEST_ANSWERS_KEY, rest.slice(-REQUEST_ANSWERS_MAX));
}

function noteRequestAnswered(entry: PendingChildRequest, at: number): void {
  const a: ChildRequestAnswer = {
    id: `${entry.childId}|${entry.fromDeviceId}`,
    childId: entry.childId,
    fromDeviceId: entry.fromDeviceId,
    ...(entry.relayId ? { relayId: entry.relayId } : {}),
    answeredAt: new Date(at).toISOString(),
  };
  if (storeRequestAnswer(a)) syncUpsert(POT_CHILD_REQUEST_ANSWER, a);
}

/**
 * An answer from a sister device: the open card for the same request goes.
 * Same request = same relay_id; without one, every open card of that sender
 * for that child that had arrived by the time of the answer. A card this
 * device answered itself is left alone (it carries its own delivery mark).
 */
export function dropRequestsAnsweredElsewhere(a: ChildRequestAnswer): boolean {
  const at = Date.parse(a.answeredAt);
  const list = loadPendingChildRequests();
  const rest = list.filter((r) => {
    if (r.answeredAt || r.childId !== a.childId || r.fromDeviceId !== a.fromDeviceId) return true;
    if (r.relayId && a.relayId) return r.relayId !== a.relayId;
    return !(Number.isFinite(at) && r.receivedAt <= at);
  });
  if (rest.length === list.length) return false;
  saveInbox(rest);
  return true;
}

let requestAnswerSyncWired = false;

/** Wired in `initGuardianMirrorSync`; only answers about this account's own children are taken. */
export function initChildRequestAnswerSync(isMyChild: (childId: string) => boolean): void {
  if (requestAnswerSyncWired) return;
  requestAnswerSyncWired = true;
  registerSyncPot<ChildRequestAnswer>({
    pot: POT_CHILD_REQUEST_ANSWER,
    idOf: (a) => (a && typeof a.id === "string" ? a.id : ""),
    updatedAtOf: (a) => String(a?.answeredAt ?? ""),
    accept: (a) => !!a && typeof a.fromDeviceId === "string" && typeof a.childId === "string"
      && a.id === `${a.childId}|${a.fromDeviceId}` && isMyChild(a.childId),
    applyUpsert: (a) => {
      const clean: ChildRequestAnswer = {
        id: a.id, childId: a.childId, fromDeviceId: a.fromDeviceId,
        ...(typeof a.relayId === "string" && a.relayId ? { relayId: a.relayId.slice(0, MAX_ID_LEN) } : {}),
        answeredAt: String(a.answeredAt ?? ""),
      };
      const stored = storeRequestAnswer(clean);
      const dropped = dropRequestsAnsweredElsewhere(clean);
      return stored || dropped;
    },
    applyRemove: () => false,
    readState: readRequestAnswers,
  });
}

export function loadPendingChildRequests(): PendingChildRequest[] {
  // 2912x: read through the door — the writes go through `writeLocal`, and a
  // value the store refused waits on the shelf that only `readLocal` sees.
  // A raw read returned the old list, and the next add/remove overwrote the
  // shelved request (a guardian request vanished, P16).
  return readLocalList(INBOX_KEY);
}

function saveInbox(list: PendingChildRequest[]): void {
  writeLocal(INBOX_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-parent-inbox-updated"));
}

/**
 * 2943 D13: Caps for what a child's device relays into the guardian's inbox.
 * A text never grows past {@link RELAYED_TEXT_MAX}; a list keeps at most
 * {@link INBOX_PER_CHILD_MAX} entries per child (the oldest go first) and
 * {@link INBOX_TOTAL_MAX} overall — a flood from one device fills no storage.
 */
const RELAYED_TEXT_MAX = 200;
const INBOX_PER_CHILD_MAX = 50;
const INBOX_TOTAL_MAX = 300;

/**
 * 2943 D13: an answered card swallows a repeated frame only while its yes still
 * waits here — that yes answers the repeat too. Once the child took it in, the
 * card is stale (the sweep, {@link dropAnsweredChildRequests}, runs only with
 * the family view open), and a frame now is a NEW request: swallowed, it would
 * be acked and never come again.
 */
function answerStillHeld(r: { childId: string; answeredAt?: number }, deliveryKey: string): boolean {
  return !!r.answeredAt && heldDeliveryKeys([r.childId]).has(deliveryKey);
}

function capText(v: unknown): string | undefined {
  return typeof v === "string" ? v.slice(0, RELAYED_TEXT_MAX) : undefined;
}

function capInbox<T extends { childId: string }>(list: T[]): T[] {
  const perChild = new Map<string, number>();
  const kept: T[] = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const n = perChild.get(list[i].childId) ?? 0;
    if (n >= INBOX_PER_CHILD_MAX || kept.length >= INBOX_TOTAL_MAX) continue;
    perChild.set(list[i].childId, n + 1);
    kept.push(list[i]);
  }
  return kept.reverse();
}

/**
 * Fügt eine neue Anfrage zur Inbox hinzu. Doppel-Anfragen vom selben Sender für dasselbe Kind werden zusammengefasst (jüngste gewinnt).
 * 2943 D13: `null` = this relay_id was already answered here; nothing is added
 * (the caller still acks, so the child stops re-sending).
 */
export function addPendingChildRequest(
  req: Omit<PendingChildRequest, "id" | "receivedAt"> & { id?: string; receivedAt?: number },
): PendingChildRequest | null {
  const relayId = typeof req.relayId === "string" && req.relayId ? req.relayId.slice(0, MAX_ID_LEN) : undefined;
  if (relayId && isChildRequestAnswered(relayId)) return null;
  const list = loadPendingChildRequests();
  // 2958lw: an answered card whose yes still waits here answers a repeat too —
  // the two buttons must not come back for it (as at the house-join inbox).
  const answered = list.find(
    (r) => r.childId === req.childId && r.fromDeviceId === req.fromDeviceId
      && answerStillHeld(r, contactDeliveryKey(r.fromDeviceId)),
  );
  if (answered) return answered;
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
    fromDisplayName: (capText(req.fromDisplayName) ?? "") as typeof req.fromDisplayName,
    fromPublicKeyJwk: req.fromPublicKeyJwk,
    kind: req.kind,
    preview: capText(req.preview),
    ...(req.initiatedByChild ? { initiatedByChild: true } : {}),
    ...(relayId ? { relayId } : {}),
  };
  filtered.push(entry);
  saveInbox(capInbox(filtered)); // 2943 D13
  return entry;
}

function removePendingChildRequest(id: string): void {
  const list = loadPendingChildRequests().filter((r) => r.id !== id);
  saveInbox(list);
}

/**
 * Verwalter nimmt die Anfrage an: Kontakt wird als guardian-genehmigt markiert und
 * Anfrage aus Inbox entfernt. Server-Push an das Kind-Gerät übernimmt Sub 1021m
 * (hier nur lokale Buchhaltung).
 */
export function acceptPendingChildRequest(id: string, now: number = Date.now()): PendingChildRequest | null {
  const list = loadPendingChildRequests();
  const entry = list.find((r) => r.id === id);
  if (!entry) return null;
  markVerwalterApproved(entry.fromDeviceId);
  rememberAnswered(entry); // 2943 D13
  noteRequestAnswered(entry, now); // 2958ly
  // 2958lw (0.1.88): the card stays, answered, until the child's receipt.
  if (!entry.answeredAt) saveInbox(list.map((r) => (r.id === id ? { ...r, answeredAt: now } : r)));
  return entry;
}

/** Verwalter lehnt die Anfrage ab: Anfrage verworfen, sonst keine Aktion. */
export function rejectPendingChildRequest(id: string, now: number = Date.now()): PendingChildRequest | null {
  const list = loadPendingChildRequests();
  const entry = list.find((r) => r.id === id);
  if (!entry) return null;
  rememberAnswered(entry); // 2943 D13
  noteRequestAnswered(entry, now); // 2958ly
  removePendingChildRequest(id);
  return entry;
}

/** A forwarded contact request per stranger, in memory: when it last went to
 *  the guardians (see `forwardStrangerRequestToGuardians`). */
const forwardedConnectAt = new Map<string, number>();
const CONNECT_FORWARD_GAP_MS = 24 * 60 * 60 * 1000;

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
 * 1885 — IT WAITS, SEALED. Until then it decayed when it could not go out right
 * now (way B, 812h): no key of a guardian, or the line just closed, and nobody
 * learned anything — not the child, not the guardian. The stranger got his
 * receipt all the same and cleared his queue, so there was no second attempt
 * either. Silent and permanent (**P16**), on the child-protection path (**R1**).
 *
 * The reason for the decay stands unchanged, and the new way keeps it: 302 says
 * no stranger plaintext may rest on the child device. So the request is sealed
 * for the guardian devices HERE, at arrival, and only the envelopes wait
 * ({@link enqueueSealedGuardianRelay}) — plus the stub the queue needs to manage
 * itself: kind, the sender's identifier, the moment. An identifier is neither a
 * name nor a text.
 *
 * Is there no guardian key at all right now, sealing is impossible, and then
 * only that stub waits — name and preview are gone. That case is measured
 * (1885d): the server hands out no guardian key (374), the child learns it live
 * from the presence signal, so only while the guardian is online — and nothing
 * on the way of an incoming stranger request depends on it.
 *
 * NOTHING CHANGES FOR THE SENDER. He gets his receipt unchanged and at once, in
 * both cases; were it withheld, exactly that would be the answer „a screened
 * account sits here" (**P9**, the oracle of 1816). This function therefore says
 * nothing about the outcome, and deliberately so.
 */
export function forwardStrangerRequestToGuardians(req: {
  fromDeviceId: string;
  fromDisplayName: ShareableName;
  fromPublicKeyJwk?: JsonWebKey;
  kind: "message" | "call" | "connect";
  preview?: string;
}, now = Date.now()): void {
  // The same contact request arrives again and again: without an answer from
  // the server the sender resends it at each of his connects and on a timer
  // while his app is open. The guardian gets it once a day per stranger, not
  // a notice per resend.
  if (req.kind === "connect") {
    const last = forwardedConnectAt.get(req.fromDeviceId);
    if (last !== undefined && now - last < CONNECT_FORWARD_GAP_MS) return;
    forwardedConnectAt.set(req.fromDeviceId, now);
  }
  // 873s: the stranger request is exempt from the tier — it only arises below
  // FSK 12 (that is what `isChildStrangerScreened` gates, 2943ai), and it is a request
  // for clearance, not an item of information.
  const fromDeviceId = cap(req.fromDeviceId, MAX_ID_LEN);
  // THE STUB — what stays readable on the child device. The moment travels with
  // it: without it the guardian sees a request from the stranger but not when he
  // knocked, and for the case without a key that is all there ever is.
  const stub = {
    t: "stranger_request",
    from_device_id: fromDeviceId,
    kind: req.kind,
    at: Date.now(),
  };
  void enqueueSealedGuardianRelay(stub, {
    ...stub,
    from_display_name: cap(req.fromDisplayName, MAX_NAME_LEN),
    from_public_key_jwk: req.fromPublicKeyJwk ?? null,
    preview: req.kind === "message" ? cap(req.preview, MAX_NAME_LEN) : undefined,
  }).then((queued) => {
    if (queued) void flushGuardianRelayOutbox();
    else forgetConnectForward(req, now);
  }, () => forgetConnectForward(req, now));
}

/**
 * The once-a-day mark is set before queueing, so a burst of resends cannot all
 * slip through while the first one is still being sealed. If that one never
 * got into the queue, the mark goes again — otherwise the guardian would miss
 * the request for a whole day.
 */
function forgetConnectForward(req: { fromDeviceId: string; kind: string }, at: number): void {
  if (req.kind === "connect" && forwardedConnectAt.get(req.fromDeviceId) === at) {
    forwardedConnectAt.delete(req.fromDeviceId);
  }
}

/**
 * 1349e — Bridge (Kind-Seite): Ein Kind unter 12 hat den Kontakt-Code eines
 * anderen VOR ORT gescannt und möchte ihn behalten. Statt den Kontakt selbst
 * anzulegen (das darf es unter 12 nicht, Kind-Hardlock 437i), wird daraus eine
 * Bitte an seine Verwalter — dieselbe Bauform wie der Haus-Beitritts-Wunsch
 * (1129a).
 *
 * Bis hierher war das eine Sackgasse: der Scan lief bis zur Karte und endete an
 * einem abgeblendeten Knopf mit „bitte deinen Verwalter". Das Kind konnte den
 * Menschen vor sich also sehen, aber nichts weitergeben — der Verwalter erfuhr
 * nie, WEN es meinte, und musste den Kontakt aus dem Nichts selbst finden.
 *
 * Warum Weg B (lokal warten) und nicht wie `stranger_request` verfallen: das
 * ist eine EIGENE Meldung des Kindes, kein Fremd-Klartext (812h). Sie darf
 * nicht still verschwinden, weil gerade kein Netz da war — die beiden stehen
 * dann längst nicht mehr voreinander, und der Code ist eingelöst.
 *
 * Der Kontakt ist an dieser Stelle bereits eingelöst: das Kind hält Name und
 * Schlüssel schon, es fehlt nur die Zustimmung. Darum reist beides mit — die
 * Verwalter-Seite prüft es wie bei jeder Fremd-Anfrage (834R: der Umschlag ist
 * verschlossen, aber nicht signiert; entschieden wird per Hand).
 */
/**
 * 2158 — the answer goes to the scan screen, and `shelved` is enough there: the
 * screen writes nothing durable from it (its „asked" is screen state), it only
 * must not tell the child „your request is out" for a request that lies
 * nowhere. That is what it did until 2158.
 */
export function requestContactApproval(req: {
  fromDeviceId: string;
  fromDisplayName: ShareableName;
  fromPublicKeyJwk?: JsonWebKey;
}): GuardianRelaySent {
  return sendGuardianRelay({
    t: "contact_scan_request",
    from_device_id: cap(req.fromDeviceId, MAX_ID_LEN),
    from_display_name: cap(req.fromDisplayName, MAX_NAME_LEN),
    from_public_key_jwk: req.fromPublicKeyJwk ?? null,
  });
}

/**
 * 590b — Ein Kind hat eine eigene externe Cloud (Google Drive, NextCloud,
 * eigenes S3/WebDAV) angebunden. Das Kind-Gerät meldet den reinen Hinweis über die bereits
 * authentifizierte Inbox-WebSocket an den Server, der ihn via
 * pushToGuardianDevices an alle Verwalter-Geräte (online WS + Offline-Inbox)
 * auffächert, wo er als Log-Eintrag (ohne Aktion) landet.
 *
 * Gegated über notifyGuardiansIfChildCloudService — wird NUR bei FSK 0/6
 * gerufen, nie ab FSK 12 (Aras-Regel aus 590a, seit 3023 ab 12 statt ab 16). Touch-frei: child_id liest der
 * Server aus der Sitzung, keine ECDSA-Signatur (kein Passkey-Touch) pro Hinweis.
 * 812: Anbieter und Bezeichnung sind für die Verwalter-Geräte verschlossen.
 * If the socket is closed, the notice waits in the guardian queue
 * (guardian-relay-outbox) until it is acknowledged (the service already stands
 * locally on the child's device).
 */
function notifyGuardiansOfChildCloudService(d: { provider: string; label: string }): GuardianRelaySent {
  return sendGuardianRelay({
    t: "child_cloud_service_added",
    provider: cap(d.provider, MAX_PROVIDER_LEN),
    label: cap(d.label, MAX_NAME_LEN),
  });
}

/**
 * 590b — Gegatete Auslöse-Stelle, von den Cloud-Anbindungs-Pfaden gerufen
 * (createWalletAccount, saveLocalPkceAccount). Meldet den Verwaltern nur dann,
 * wenn das aktuelle Konto ein Kind unter FSK 12 ist (FSK 0/6). Erwachsene und
 * Kinder ab 12 lösen bewusst KEINEN Hinweis aus (Aras 590a; ab 12 statt ab 16
 * seit 3023, Aras 3022 Q27: ab 12 geht kein Hinweis mehr an einen Verwalter). Reine
 * Sichtbarkeit, kein Gate — der Dienst wird in jedem Fall angebunden.
 */
/**
 * 2158: returned, and nothing on the child's side turns on it — the service is
 * connected either way. Whether the guardians still learn of it is what the
 * child reads on its side of the family tab, for as long as this queue is
 * refused (`CHILD_REPORT_STORAGE_KEYS`).
 */
export function notifyGuardiansIfChildCloudService(provider: string, label: string): GuardianRelaySent {
  if (isChildAccount() && loadFskLevel() < SELF_DETERMINATION_FSK) {
    return notifyGuardiansOfChildCloudService({ provider, label });
  }
  return "silent";
}

// ── Haus-Beitritts-Bitten eines FSK-<12-Kindes (Aufgabe 1129a) ───────────────

const SPACE_JOIN_INBOX_KEY = localKey("aregoland_parent_space_join_inbox", {
  travels: "sender",
  how: "Die Haus-Beitrittsbitte des Kindes geht an jedes Verwalter-Gerät.",
});

/**
 * 1129a — FSK-Treppe (FSK 0/6): Ein Kind unter 12 tritt keinem Haus allein bei
 * (Aras 1104t). Es darf den Knopf drücken; daraus wird eine Bitte an seine
 * Verwalter. Diese Bitten sammelt das Verwalter-Gerät hier; der Verwalter stimmt
 * in FamilyTab zu oder verwirft. Erst nach signierter Zustimmung entsteht die Beitrittsanfrage — und
 * zwar am Server (`POST /child-settings/approve-space-join`), nicht hier.
 */
export interface PendingChildSpaceJoinRequest {
  /** Eindeutige ID der Bitte. */
  id: string;
  /** Aregoland-ID des Kindes, das beitreten möchte. */
  childId: string;
  /** Haus, dem das Kind beitreten möchte. */
  spaceId: string;
  /** Anzeigename des Hauses (kann leer sein). */
  spaceName: string;
  /** Gründer des Hauses — an ihn geht die Beitrittsanfrage. */
  gruenderId: string;
  /**
   * Der vom KIND für den Gründer verschlossene Namens-/Kennungs-Blob. Der
   * Verwalter reicht ihn beim Zustimmen unverändert weiter — lesen kann ihn nur
   * der Gründer, und die Verwalter-Signatur deckt ihn mit ab (811e).
   */
  sealed: string;
  /**
   * 1291: Das Pre-Key-Bündel des KINDES, für den Gründer. Es reist unverschlossen
   * (öffentliches, selbst-beweisendes Material) und steht bewusst AUSSERHALB der
   * Verwalter-Signatur: wer es austauscht, erreicht nichts — der Gründer prüft es
   * gegen die Kind-Kennung und verwirft alles andere. Wer es WEGLÄSST, drückt das
   * Kind auf den alten Weg zurück (Erstkontakt erst über die Meta-Leitung), und
   * genau das konnte er vorher auch.
   */
  bundle?: unknown;
  /**
   * 2945ao: the house lies above the child's level — the card says so. Comes
   * from the child's device (it learned it from the server's `needsGuardian`);
   * a display only, the server decides the level itself.
   */
  aboveLevel?: boolean;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  requestedAt: number;
  /**
   * 1979e (0.1.88): Wann der Verwalter diese Bitte beantwortet hat — sein Ja
   * liegt seitdem in der Zustell-Warteschlange und wartet auf die Quittung des
   * Kindes.
   *
   * Die Bitte fliegt beim Tippen NICHT mehr aus dem Postfach: 0.1.68 —
   * „verschwindet die Einladung im Moment des Tippens, ist das genau der Fall,
   * von dem nie jemand erfährt." Sie bleibt stehen, wo sie stand, die zwei
   * Knöpfe weichen der Zustands-Zeile, und sie geht, wenn die Quittung kommt.
   * Als OFFEN zählt sie dann nicht mehr — das Abzeichen zählt, was noch eine
   * Antwort will, und eine beantwortete Bitte will keine.
   */
  answeredAt?: number;
}

export function loadPendingChildSpaceJoinRequests(): PendingChildSpaceJoinRequest[] {
  return readLocalList(SPACE_JOIN_INBOX_KEY);
}

function saveSpaceJoinInbox(list: PendingChildSpaceJoinRequest[]): void {
  writeLocal(SPACE_JOIN_INBOX_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-parent-space-join-inbox-updated"));
}

/** Fügt eine Beitritts-Bitte hinzu. Doppel-Bitten (Kind + Haus) werden zusammengefasst. */
export function addPendingChildSpaceJoinRequest(
  req: Omit<PendingChildSpaceJoinRequest, "id" | "requestedAt"> & { id?: string; requestedAt?: number },
): PendingChildSpaceJoinRequest {
  const list = loadPendingChildSpaceJoinRequests();
  const id = req.id ?? `joinreq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const requestedAt = req.requestedAt ?? Date.now();
  // 2943 D13: an already ANSWERED request for the same child and house stays
  // answered — a repeated frame must not bring the two buttons back.
  const answered = list.find(
    (r) => r.childId === req.childId && r.spaceId === req.spaceId && answerStillHeld(r, spaceJoinDeliveryKey(r.spaceId)),
  );
  if (answered) return answered;
  const filtered = list.filter((r) => !(r.childId === req.childId && r.spaceId === req.spaceId));
  const entry: PendingChildSpaceJoinRequest = {
    id,
    requestedAt,
    childId: req.childId,
    spaceId: req.spaceId,
    spaceName: capText(req.spaceName) ?? "",
    gruenderId: req.gruenderId,
    sealed: req.sealed,
    ...(req.bundle ? { bundle: req.bundle } : {}),
    ...(req.aboveLevel ? { aboveLevel: true } : {}),
  };
  filtered.push(entry);
  saveSpaceJoinInbox(capInbox(filtered));
  return entry;
}

/**
 * 1979e (0.1.88): Der Verwalter hat diese Bitte (Haus-Beitritt) beantwortet — sein Ja
 * liegt in der Zustell-Warteschlange. Die Karte bleibt stehen und trägt statt
 * der zwei Knöpfe die Zustands-Zeile; weg ist sie erst mit der Quittung
 * ({@link dropAnsweredChildRequests}).
 */
export function markPendingChildSpaceJoinRequestAnswered(id: string, now: number = Date.now()): void {
  const list = loadPendingChildSpaceJoinRequests();
  if (!list.some((r) => r.id === id && !r.answeredAt)) return;
  saveSpaceJoinInbox(list.map((r) => (r.id === id ? { ...r, answeredAt: now } : r)));
}

export function removePendingChildSpaceJoinRequest(id: string): void {
  const list = loadPendingChildSpaceJoinRequests().filter((r) => r.id !== id);
  saveSpaceJoinInbox(list);
}

/**
 * 1129a — Bridge (Kind-Seite): Ein FSK-<12-Kind möchte einem Haus beitreten.
 * Statt die Beitrittsanfrage zu stellen (der Server weist sie ab), schickt das
 * Kind-Gerät eine Bitte über die bereits authentifizierte Inbox-WebSocket an den
 * Server, der sie via pushToGuardianDevices an alle Verwalter-Geräte auffächert.
 * Touch-frei wie die Stranger-Bridge: `child_id` liest der Server aus der Sitzung.
 *
 * 812: Haus-ID, Haus-Name, Gründer-ID und der Namens-Blob sind für die
 * Verwalter-Geräte verschlossen — der Server sieht nur einen Umschlag.
 *
 * Wartet lokal, bis sie raus kann (Weg B, 812h): der Beitritts-Wunsch ist eine
 * EIGENE Meldung des Kindes, kein Fremd-Klartext — er darf also nicht still
 * verfallen, sonst drückt das Kind ohne Netz auf „Beitreten" und nie erfährt es
 * jemand.
 *
 * 2158 — the answer decides whether the house row says „waiting for your
 * guardians" (`addSpaceJoinWish`), and `shelved` is enough for it although that
 * mark is durable. The difference to the group callers, which need `stored`:
 * this mark does not wait for ever. Should the shelf be lost over a restart
 * without IndexedDB, the wish runs into its own reason at the row after
 * `SPACE_JOIN_WISH_UNANSWERED_MS` and the child can ask again (1515) — a late
 * reason, not a permanent false one. Refusing `shelved` instead would tell the
 * child „not sent" for a request that lies in the queue and goes out.
 */
export function requestSpaceJoinApproval(req: {
  spaceId: string;
  spaceName: string;
  gruenderId: string;
  sealed?: string;
  /** 1291: Das eigene Pre-Key-Bündel — der Verwalter reicht es nur durch. */
  bundle?: unknown;
  /** 2945ak/2945ao: the house lies above the child's level (server `needsGuardian`). */
  aboveLevel?: boolean;
}): GuardianRelaySent {
  // Der Blob wird NICHT gekürzt, sondern weggelassen, wenn er zu lang ist: ein
  // abgeschnittener Ciphertext ist für den Gründer unlesbarer Müll, und er
  // bemerkte es nicht. Ohne Blob reist die Anfrage namenlos, und der Gründer
  // sieht die Kennung (374; den Rückfall über das öffentliche Verzeichnis gibt
  // es mit ihm nicht mehr).
  const sealed = req.sealed && req.sealed.length <= MAX_SEALED_LEN ? req.sealed : "";
  // 1291: Das Bündel reist nur mit, solange der ganze Umschlag sicher unter den
  // Deckel des Verwalter-Relays passt (8192 Zeichen je versiegelter Umschlag,
  // `guardian_relay` im Server). Der Klartext wird beim Versiegeln länger — grob
  // vier Drittel plus Kopf —, also ist der Deckel hier bewusst deutlich kleiner
  // als 8192. Reisst er trotzdem, fällt nicht das Bündel weg, sondern die ganze
  // BITTE, still: der Server verwirft einen zu langen Umschlag ohne ein Wort.
  //
  // Das Bündel ist Beiwerk — es macht die Zustellung möglich, es ist keine
  // Bedingung für den Beitritt. Es fällt darum zuerst, und dann geht die Bitte
  // ohne es hinaus; das Kind steht dann auf dem Weg von vor 1291 (Erstkontakt
  // über die Meta-Leitung), nicht auf gar keinem. Dieselbe Reihenfolge wie am
  // Server (`joinBundleText`).
  let bundle: unknown;
  if (req.bundle) {
    try {
      const text = JSON.stringify(req.bundle);
      if (text && sealed.length + text.length <= MAX_RELAY_PLAIN_LEN) bundle = req.bundle;
    } catch { /* nicht darstellbar → ohne Bündel */ }
  }
  return sendGuardianRelay({
    t: "space_join_request",
    space_id: cap(req.spaceId, MAX_ID_LEN),
    space_name: cap(req.spaceName, MAX_NAME_LEN),
    gruender_id: cap(req.gruenderId, MAX_ID_LEN),
    sealed,
    ...(bundle ? { bundle } : {}),
    ...(req.aboveLevel ? { above_level: true } : {}),
  });
}

// ── 1730: A child under 12 is invited into a group ──────────────────────────
//
// Aras (1703x): „Natürlich soll es aufnehmen. […] Natürlich wenn es ein
// Verwalter hat, muss die Anfrage erst an Verwalter gehen." The invitation
// stays on the child device (`group-guardian-admission.ts`); what travels here
// is only what the guardian needs to decide: which group, who invites, who is in
// it. Same shape as the Haus join request (1129a).

const GROUP_JOIN_INBOX_KEY = localKey("aregoland_parent_group_join_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt die Gruppen-Einladung an jedes Verwalter-Gerät.",
});

/**
 * The most members that travel by name. The count travels in full either way,
 * so the guardian always sees how big the group is — this only bounds the
 * NAMES, and a list nobody can read to the end helps him decide nothing.
 *
 * 2025: THE REAL BOUND IS THE ENVELOPE, and it is asked, not guessed
 * ({@link guardianRelayPayloadFits}). This number stood beside a sentence about
 * „8192 characters" — the server's limit, not the envelope's 2044, four times
 * too generous. Sixteen members with umlauts in their names blew the envelope,
 * the seal threw, and the whole bridge of that child fell silent.
 */
const MAX_GROUP_MEMBERS_SHOWN = 16;
const MAX_MEMBER_NAME_LEN = 40;

export interface PendingChildGroupJoinMember {
  deviceId: string;
  /** Snapshot as the invitation carried it; the inbox resolves when rendering (0.1.60). */
  displayName: ShareableName;
}

export interface PendingChildGroupJoinRequest {
  /** Unique id of the request. */
  id: string;
  /** Aregoland-ID of the invited child device — the approval goes back to it. */
  childId: string;
  /** The group. */
  groupId: string;
  /** Group name as the invitation carried it (may be empty). */
  groupName: string;
  /** Who invited. */
  inviterId: string;
  inviterName: ShareableName;
  /** The other members, without the child, at most {@link MAX_GROUP_MEMBERS_SHOWN}. */
  members: PendingChildGroupJoinMember[];
  /** All members without the child, even those not listed by name. */
  memberCount: number;
  /**
   * 2950e: digest of the roster the child holds (`groupJoinRosterDigest`) —
   * the guardian's yes is signed over it, so it never takes in another list.
   * Absent on a request from an app before 2950.
   */
  rosterDigest?: string;
  /** Arrival time (Unix ms). */
  requestedAt: number;
  /**
   * 1979e (0.1.88): Wann der Verwalter diese Bitte beantwortet hat — sein Ja
   * liegt seitdem in der Zustell-Warteschlange und wartet auf die Quittung des
   * Kindes.
   *
   * Die Bitte fliegt beim Tippen NICHT mehr aus dem Postfach: 0.1.68 —
   * „verschwindet die Einladung im Moment des Tippens, ist das genau der Fall,
   * von dem nie jemand erfährt." Sie bleibt stehen, wo sie stand, die zwei
   * Knöpfe weichen der Zustands-Zeile, und sie geht, wenn die Quittung kommt.
   * Als OFFEN zählt sie dann nicht mehr — das Abzeichen zählt, was noch eine
   * Antwort will, und eine beantwortete Bitte will keine.
   */
  answeredAt?: number;
}

function capMembers(raw: unknown): PendingChildGroupJoinMember[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m): m is { device_id: unknown; display_name?: unknown } => !!m && typeof m === "object")
    .map((m) => ({ deviceId: cap(m.device_id, MAX_ID_LEN), displayName: wireName(cap(m.display_name, MAX_MEMBER_NAME_LEN)) }))
    .filter((m) => !!m.deviceId)
    .slice(0, MAX_GROUP_MEMBERS_SHOWN);
}

export function loadPendingChildGroupJoinRequests(): PendingChildGroupJoinRequest[] {
  return readLocalList(GROUP_JOIN_INBOX_KEY);
}

function saveGroupJoinInbox(list: PendingChildGroupJoinRequest[]): void {
  writeLocal(GROUP_JOIN_INBOX_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-parent-group-join-inbox-updated"));
}

/** Adds a request. One per child and group — a newer invitation replaces the older. */
export function addPendingChildGroupJoinRequest(
  req: Omit<PendingChildGroupJoinRequest, "id" | "requestedAt" | "members"> & {
    id?: string; requestedAt?: number; members?: unknown;
  },
): PendingChildGroupJoinRequest {
  const list = loadPendingChildGroupJoinRequests();
  // 2943 D13: answered stays answered on a repeated frame.
  const answered = list.find(
    (r) => r.childId === req.childId && r.groupId === req.groupId && answerStillHeld(r, groupJoinDeliveryKey(r.groupId)),
  );
  if (answered) return answered;
  const id = req.id ?? `groupreq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const members = capMembers(req.members);
  const entry: PendingChildGroupJoinRequest = {
    id,
    requestedAt: req.requestedAt ?? Date.now(),
    childId: req.childId,
    groupId: req.groupId,
    ...(typeof req.rosterDigest === "string" && /^[0-9a-f]{64}$/.test(req.rosterDigest) ? { rosterDigest: req.rosterDigest } : {}),
    groupName: req.groupName,
    inviterId: req.inviterId,
    inviterName: req.inviterName,
    members,
    memberCount: Math.max(members.length, Number.isFinite(req.memberCount) ? req.memberCount : 0),
  };
  const filtered = list.filter((r) => !(r.childId === req.childId && r.groupId === req.groupId));
  filtered.push(entry);
  saveGroupJoinInbox(capInbox(filtered));
  return entry;
}

/**
 * 1979e (0.1.88): Der Verwalter hat diese Bitte (Gruppen-Beitritt) beantwortet — sein Ja
 * liegt in der Zustell-Warteschlange. Die Karte bleibt stehen und trägt statt
 * der zwei Knöpfe die Zustands-Zeile; weg ist sie erst mit der Quittung
 * ({@link dropAnsweredChildRequests}).
 */
export function markPendingChildGroupJoinRequestAnswered(id: string, now: number = Date.now()): void {
  const list = loadPendingChildGroupJoinRequests();
  if (!list.some((r) => r.id === id && !r.answeredAt)) return;
  saveGroupJoinInbox(list.map((r) => (r.id === id ? { ...r, answeredAt: now } : r)));
}

export function removePendingChildGroupJoinRequest(id: string): void {
  saveGroupJoinInbox(loadPendingChildGroupJoinRequests().filter((r) => r.id !== id));
}

/**
 * 1730 — Bridge (child side): a child under 12 with a guardian was invited into
 * a group. The invitation itself stays on the child device; this asks the
 * guardians.
 *
 * Waits locally until it can go out (Weg B, 812h) — like the Haus join request.
 * The invitation came from a contact the child already has, it is not a
 * stranger's plaintext; lost without a network, the child would stay outside a
 * group its family meant it to be in, and nobody would know why.
 */
export function requestGroupJoinApproval(req: {
  groupId: string;
  groupName: string;
  inviterId: string;
  inviterName: ShareableName;
  members: ReadonlyArray<{ deviceId: string; displayName?: ShareableName }>;
  /** 2950e: what the guardian's yes will be bound to (`groupJoinRosterDigest`). */
  rosterDigest: string;
}): boolean {
  const members = req.members.slice(0, MAX_GROUP_MEMBERS_SHOWN).map((m) => ({
    device_id: cap(m.deviceId, MAX_ID_LEN),
    display_name: cap(m.displayName, MAX_MEMBER_NAME_LEN),
  }));
  const bauen = (n: number) => ({
    t: "group_join_request",
    group_id: cap(req.groupId, MAX_ID_LEN),
    group_name: cap(req.groupName, MAX_GROUP_NAME_LEN),
    inviter_id: cap(req.inviterId, MAX_ID_LEN),
    inviter_name: cap(req.inviterName, MAX_NAME_LEN),
    // Immer die volle Zahl — sie ist das, was der Verwalter über die Größe der
    // Gruppe wissen muss, und sie schrumpft nicht mit der Namensliste.
    member_count: req.members.length,
    members: members.slice(0, n),
    roster_digest: req.rosterDigest,
  });
  // 2025: SO VIELE NAMEN, WIE IN DEN UMSCHLAG PASSEN — und der Umschlag wird
  // gefragt, nicht geschätzt. Namen sind hier das Nachgiebige: ohne sie
  // entscheidet der Verwalter schlechter, ohne die BITTE entscheidet er gar
  // nicht. Darum fallen Namen, bis es passt, statt dass die Bitte fällt.
  for (let n = members.length; n >= 0; n--) {
    const payload = bauen(n);
    // Strict: `guardianAsked` is written from this, and it is DURABLE (2025).
    if (guardianRelayPayloadFits(payload)) return sendGuardianRelay(payload) === "stored";
  }
  // Nicht einmal ohne einen einzigen Namen — dann steht etwas anderes im Weg
  // (eine übergroße Gruppen-Kennung). Der Aufrufer sagt es (**P14**).
  return false;
}

// ── 1730o: A child under 12 wants to CREATE a group ─────────────────────────
//
// Aras (1730n): „Unter 12 durch Verwalter, über 12 selber" — for creating as
// for everything. The wish waits on the child device
// (`group-guardian-admission.ts`, `HeldGroupCreation`); what travels is what the
// guardian decides about: the name and who would be in it.

const GROUP_CREATE_INBOX_KEY = localKey("aregoland_parent_group_create_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt den Wunsch, eine Gruppe anzulegen, an jedes Verwalter-Gerät.",
});

/**
 * The outer cap on how many members a wish to create may carry. ALL of them
 * travel — the guardian's yes is bound to exactly this list
 * (`groupCreationDigest`), so he has to see every one, not a shortened list.
 *
 * 2025: THIS NUMBER IS NOT THE LIMIT, only a bound on the list a person builds.
 * Whether a wish fits is asked of the envelope ({@link groupCreateWishFits}) —
 * thirty members do NOT „stay well below" it, as the sentence here used to
 * claim against the server's 8192: from nineteen on they burst it.
 */
export const MAX_GROUP_CREATE_MEMBERS = 30;

export interface PendingChildGroupCreateRequest {
  /** Unique id of the inbox entry. */
  id: string;
  /** Aregoland-ID of the child device that asked — the yes goes back to it. */
  childId: string;
  /** The wish on the child device (`HeldGroupCreation.requestId`). */
  requestId: string;
  groupName: string;
  /** Every member the child chose, the child itself not included. */
  members: PendingChildGroupJoinMember[];
  requestedAt: number;
  /**
   * 1979e (0.1.88): Wann der Verwalter diese Bitte beantwortet hat — sein Ja
   * liegt seitdem in der Zustell-Warteschlange und wartet auf die Quittung des
   * Kindes.
   *
   * Die Bitte fliegt beim Tippen NICHT mehr aus dem Postfach: 0.1.68 —
   * „verschwindet die Einladung im Moment des Tippens, ist das genau der Fall,
   * von dem nie jemand erfährt." Sie bleibt stehen, wo sie stand, die zwei
   * Knöpfe weichen der Zustands-Zeile, und sie geht, wenn die Quittung kommt.
   * Als OFFEN zählt sie dann nicht mehr — das Abzeichen zählt, was noch eine
   * Antwort will, und eine beantwortete Bitte will keine.
   */
  answeredAt?: number;
}

export function loadPendingChildGroupCreateRequests(): PendingChildGroupCreateRequest[] {
  return readLocalList(GROUP_CREATE_INBOX_KEY);
}

function saveGroupCreateInbox(list: PendingChildGroupCreateRequest[]): void {
  writeLocal(GROUP_CREATE_INBOX_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-parent-group-create-inbox-updated"));
}

/**
 * Adds a wish. One per child and wish. `null` when it carries more members than
 * a wish may — a yes to a list the guardian was shown only in part would be a
 * decision about people he never saw.
 */
export function addPendingChildGroupCreateRequest(req: {
  childId: string;
  requestId: string;
  groupName: string;
  members: unknown;
  id?: string;
  requestedAt?: number;
}): PendingChildGroupCreateRequest | null {
  if (!Array.isArray(req.members) || req.members.length > MAX_GROUP_CREATE_MEMBERS) return null;
  const members = req.members
    .filter((m): m is { device_id: unknown; display_name?: unknown } => !!m && typeof m === "object")
    .map((m) => ({ deviceId: cap(m.device_id, MAX_ID_LEN), displayName: wireName(cap(m.display_name, MAX_MEMBER_NAME_LEN)) }))
    .filter((m) => !!m.deviceId);
  if (members.length !== req.members.length) return null;
  const entry: PendingChildGroupCreateRequest = {
    id: req.id ?? `groupcreate_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    requestedAt: req.requestedAt ?? Date.now(),
    childId: req.childId,
    requestId: req.requestId,
    groupName: req.groupName,
    members,
  };
  const all = loadPendingChildGroupCreateRequests();
  // 2943 D13: answered stays answered on a repeated frame.
  const answered = all.find(
    (r) => r.childId === req.childId && r.requestId === req.requestId && answerStillHeld(r, groupCreateDeliveryKey(r.requestId)),
  );
  if (answered) return answered;
  const list = all.filter((r) => !(r.childId === req.childId && r.requestId === req.requestId));
  list.push(entry);
  saveGroupCreateInbox(capInbox(list));
  return entry;
}

/**
 * 1979e (0.1.88): Der Verwalter hat diese Bitte (Gruppe anlegen) beantwortet — sein Ja
 * liegt in der Zustell-Warteschlange. Die Karte bleibt stehen und trägt statt
 * der zwei Knöpfe die Zustands-Zeile; weg ist sie erst mit der Quittung
 * ({@link dropAnsweredChildRequests}).
 */
export function markPendingChildGroupCreateRequestAnswered(id: string, now: number = Date.now()): void {
  const list = loadPendingChildGroupCreateRequests();
  if (!list.some((r) => r.id === id && !r.answeredAt)) return;
  saveGroupCreateInbox(list.map((r) => (r.id === id ? { ...r, answeredAt: now } : r)));
}

export function removePendingChildGroupCreateRequest(id: string): void {
  saveGroupCreateInbox(loadPendingChildGroupCreateRequests().filter((r) => r.id !== id));
}

/**
 * 3382ao: the child withdrew its wish (`group_create_withdrawn`). Removes the
 * row bound to exactly this child and request id — the same pair
 * {@link addPendingChildGroupCreateRequest} files it under — whether or not it
 * was answered meanwhile: a withdrawn wish asks for nothing, and an answered
 * yes still waiting in the delivery queue finds no wish on the child device
 * (acknowledged there, so it ends by itself).
 */
export function withdrawPendingChildGroupCreateRequest(childId: string, requestId: string): void {
  const list = loadPendingChildGroupCreateRequests();
  const rest = list.filter((r) => !(r.childId === childId && r.requestId === requestId));
  if (rest.length !== list.length) saveGroupCreateInbox(rest);
}

/**
 * 1730o — Bridge (child side): a child under 12 with a guardian wants to create
 * a group. Waits locally until it can go out (Weg B, 812h) — the child's own
 * wish, lost without a network nobody would ever learn of it.
 */
export function requestGroupCreateApproval(req: {
  requestId: string;
  groupName: string;
  members: ReadonlyArray<{ deviceId: string; displayName: ShareableName }>;
}): boolean {
  // Hier wird NICHT gekürzt, anders als bei der Einladung nebenan: das Ja des
  // Verwalters ist an genau diese Liste gebunden (`groupCreationDigest`), eine
  // gekürzte wäre eine Entscheidung über Menschen, die er nie gesehen hat.
  // Passt sie nicht in den Umschlag, sagt das der Aufrufer — {@link groupCreateWishFits}
  // fragt dasselbe, bevor überhaupt ein Wunsch entsteht.
  // Strict for the same reason as the invitation: the held wish is durable.
  return sendGuardianRelay(buildGroupCreatePayload(req)) === "stored";
}

/**
 * 3382ao — Bridge (child side): the child took its wish to create a group back.
 * Dropping the queued request alone (`relayObjectGone`) only stops resending
 * it; a request the guardian already holds stayed in his inbox with working
 * buttons. This notice travels the same door as the wish and takes the row out
 * there. `false` = it did not reach the queue.
 */
export function sendGroupCreateWithdrawal(requestId: string): boolean {
  const sent = sendGuardianRelay({ t: "group_create_withdrawn", request_id: cap(requestId, MAX_ID_LEN) });
  return sent === "stored" || sent === "shelved";
}

function buildGroupCreatePayload(req: {
  requestId: string;
  groupName: string;
  members: ReadonlyArray<{ deviceId: string; displayName: ShareableName }>;
}): Record<string, unknown> {
  return {
    t: "group_create_request",
    request_id: cap(req.requestId, MAX_ID_LEN),
    group_name: cap(req.groupName, MAX_GROUP_NAME_LEN),
    members: req.members.map((m) => ({
      device_id: cap(m.deviceId, MAX_ID_LEN),
      display_name: cap(m.displayName, MAX_MEMBER_NAME_LEN),
    })),
  };
}

/**
 * 2025 — Passt dieser Anlege-Wunsch in einen Umschlag? Gefragt, BEVOR der Wunsch
 * entsteht: sonst stünde er auf dem Kind-Gerät und bäte um etwas, wovon der
 * Verwalter nie erführe.
 *
 * {@link MAX_GROUP_CREATE_MEMBERS} allein reichte dafür nicht — die Zahl stand
 * neben derselben falschen Grenze („8192") wie die Einladung und ließ dreißig
 * Mitglieder durch, von denen schon neunzehn den Umschlag sprengen.
 */
export function groupCreateWishFits(req: {
  requestId: string;
  groupName: string;
  members: ReadonlyArray<{ deviceId: string; displayName: ShareableName }>;
}): boolean {
  return guardianRelayPayloadFits(buildGroupCreatePayload(req));
}

/**
 * 1979e (0.1.88): Räumt jede beantwortete Bitte weg, deren Ja nicht mehr in der
 * Zustell-Warteschlange liegt — also angekommen und quittiert ist. „Zugestellt"
 * wird nicht angesagt: die Ankunft sagt das Verschwinden der Karte (0.1.68,
 * „Änderung ohne Bewegung").
 *
 * Gerufen wird das von der Familien-Sicht, sobald sich die Warteschlange ändert.
 * Es liest die gehaltenen Schlüssel OHNE Unterwegs-Spanne: eine gerade erst
 * beantwortete Bitte muss als „liegt hier" gelten, sonst flöge sie im selben
 * Atemzug weg, in dem sie beantwortet wurde.
 *
 * Kam das Ja gar nicht erst in die Warteschlange (der Server hat abgelehnt),
 * steht die Bitte NICHT auf `answeredAt` — die Annehmen-Griffe setzen den
 * Merker nur, wenn die Zustellung wirklich zustande kam, und die Karte behält
 * ihre Knöpfe samt Grund (**P14**).
 *
 * @returns wie viele Karten weggeräumt wurden.
 */
export function dropAnsweredChildRequests(
  childDeviceIds: readonly string[],
): number {
  // Ohne Geräte lässt sich gar nicht lesen, ob ein Ja noch hier liegt — und
  // „nicht gelesen" darf nie wie „nicht mehr da" aussehen. Genau das wäre der
  // erste Rendervorgang der Familien-Sicht, bevor die Kind-Liste geladen ist:
  // eine leere Liste ergäbe eine leere Schlüssel-Menge und räumte JEDE
  // beantwortete Karte weg. Im Zweifel bleibt der sichere Zustand stehen
  // (**P16**).
  if (!childDeviceIds.length) return 0;
  const held = heldDeliveryKeys(childDeviceIds);
  let weg = 0;
  const sweep = <T extends { id: string; childId: string; answeredAt?: number }>(
    list: T[],
    key: (r: T) => string,
    save: (rest: T[]) => void,
  ) => {
    const rest = list.filter((r) => !(r.answeredAt && !held.has(key(r))));
    if (rest.length === list.length) return;
    weg += list.length - rest.length;
    save(rest);
  };
  sweep(loadPendingChildRequests(), (r) => contactDeliveryKey(r.fromDeviceId), saveInbox); // 2958lw
  sweep(loadPendingChildSpaceJoinRequests(), (r) => spaceJoinDeliveryKey(r.spaceId), saveSpaceJoinInbox);
  sweep(loadPendingChildGroupJoinRequests(), (r) => groupJoinDeliveryKey(r.groupId), saveGroupJoinInbox);
  sweep(loadPendingChildGroupCreateRequests(), (r) => groupCreateDeliveryKey(r.requestId), saveGroupCreateInbox);
  sweep(loadPendingChildCalendarInviteRequests(), (r) => calendarInviteDeliveryKey(r.eventId), saveCalendarInviteInbox); // 4175
  return weg;
}

// ── 4175: an appointment invitation for a child under 12 ────────────────────
//
// Aras (4175e): „Beim Kinder unter 12 soll die Einladung an Elternteil gehen".
// The invitation waits on the child device (`calendar-guardian-hold.ts`); what
// travels is what the guardian decides about: the appointment, who invites,
// from which group. His yes is signed over the digest the child computed and
// comes back through the delivery queue; a no stays here — the child keeps
// nothing shown, and the inviter learns nothing (P9).

const CALENDAR_INVITE_INBOX_KEY = localKey("aregoland_parent_calendar_invite_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt die Termin-Einladung an jedes Verwalter-Gerät.",
});

const MAX_TITLE_LEN = 120;
const MAX_ADDRESS_LEN = 120;

export interface PendingChildCalendarInviteRequest {
  id: string;
  childId: string;
  eventId: string;
  title: string;
  date: string;
  startTime?: string;
  duration?: string;
  customDurationMinutes?: number;
  endDate?: string;
  address?: string;
  inviterId: string;
  inviterName: ShareableName;
  /** The child's one group the inviter is in, when it knows it (Q517). */
  groupName?: string;
  /** What the yes is signed over (`calendarInviteDigest`, computed on the child). */
  inviteDigest: string;
  requestedAt: number;
  /** 0.1.88: answered here — the yes waits in the delivery queue. */
  answeredAt?: number;
}

export function loadPendingChildCalendarInviteRequests(): PendingChildCalendarInviteRequest[] {
  return readLocalList<PendingChildCalendarInviteRequest>(CALENDAR_INVITE_INBOX_KEY)
    .filter((r) => !!r && typeof r.childId === "string" && typeof r.eventId === "string");
}

function saveCalendarInviteInbox(list: PendingChildCalendarInviteRequest[]): void {
  writeLocal(CALENDAR_INVITE_INBOX_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-parent-calendar-invite-inbox-updated"));
}

const optText = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v ? v.slice(0, max) : undefined;

/**
 * Files the request of one child about one appointment. A request about the
 * same version that was answered stays answered (a repeated frame); a changed
 * version is a new question and replaces the old card.
 */
export function addPendingChildCalendarInviteRequest(childId: string, msg: Record<string, unknown>): PendingChildCalendarInviteRequest | null {
  const eventId = cap(msg.event_id, MAX_ID_LEN);
  const inviterId = cap(msg.inviter_id, MAX_ID_LEN);
  const inviteDigest = typeof msg.invite_digest === "string" && /^[0-9a-f]{64}$/.test(msg.invite_digest) ? msg.invite_digest : "";
  const date = typeof msg.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(msg.date) ? msg.date : "";
  if (!childId || !eventId || !inviterId || !inviteDigest || !date) return null;
  const list = loadPendingChildCalendarInviteRequests();
  const same = list.find((r) => r.childId === childId && r.eventId === eventId);
  if (same && same.inviteDigest === inviteDigest) return same;
  const minutes = Number(msg.custom_duration_minutes);
  const entry: PendingChildCalendarInviteRequest = {
    id: `calreq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    childId,
    eventId,
    title: cap(msg.title, MAX_TITLE_LEN),
    date,
    ...(optText(msg.start_time, 5) ? { startTime: optText(msg.start_time, 5) } : {}),
    ...(optText(msg.duration, 16) ? { duration: optText(msg.duration, 16) } : {}),
    ...(Number.isFinite(minutes) && minutes > 0 ? { customDurationMinutes: Math.min(minutes, 60 * 24 * 31) } : {}),
    ...(optText(msg.end_date, 10) ? { endDate: optText(msg.end_date, 10) } : {}),
    ...(optText(msg.address, MAX_ADDRESS_LEN) ? { address: optText(msg.address, MAX_ADDRESS_LEN) } : {}),
    inviterId,
    inviterName: wireName(cap(msg.inviter_name, MAX_NAME_LEN)),
    ...(optText(msg.group_name, MAX_GROUP_NAME_LEN) ? { groupName: optText(msg.group_name, MAX_GROUP_NAME_LEN) } : {}),
    inviteDigest,
    requestedAt: Date.now(),
  };
  const rest = list.filter((r) => !(r.childId === childId && r.eventId === eventId));
  rest.push(entry);
  saveCalendarInviteInbox(capInbox(rest));
  return entry;
}

export function markPendingChildCalendarInviteRequestAnswered(id: string, now: number = Date.now()): void {
  const list = loadPendingChildCalendarInviteRequests();
  if (!list.some((r) => r.id === id && !r.answeredAt)) return;
  saveCalendarInviteInbox(list.map((r) => (r.id === id ? { ...r, answeredAt: now } : r)));
}

export function removePendingChildCalendarInviteRequest(id: string): void {
  saveCalendarInviteInbox(loadPendingChildCalendarInviteRequests().filter((r) => r.id !== id));
}

/** The organizer withdrew it (`calendar_invite_withdrawn`): the card goes, answered or not. */
export function withdrawPendingChildCalendarInviteRequest(childId: string, eventId: string): void {
  const list = loadPendingChildCalendarInviteRequests();
  const rest = list.filter((r) => !(r.childId === childId && r.eventId === eventId));
  if (rest.length !== list.length) saveCalendarInviteInbox(rest);
}

/**
 * 4175 — Bridge (child side): asks the guardians about one held invitation.
 * Waits locally until it can go out (Weg B, 812h), like the group invitation.
 * The place and then the title give way when the envelope is too small — the
 * day, the time and who invites never do.
 */
export function requestCalendarInviteApproval(inv: {
  eventId: string; title: string; date: string; startTime?: string; duration?: string;
  customDurationMinutes?: number; endDate?: string; address?: string;
  organizerDeviceId: string; organizerName: ShareableName; groupName?: string; digest: string;
}): boolean {
  const build = (title: string, address: string | undefined) => ({
    t: "calendar_invite_request",
    event_id: cap(inv.eventId, MAX_ID_LEN),
    title,
    date: inv.date,
    ...(inv.startTime ? { start_time: cap(inv.startTime, 5) } : {}),
    ...(inv.duration ? { duration: cap(inv.duration, 16) } : {}),
    ...(inv.customDurationMinutes ? { custom_duration_minutes: inv.customDurationMinutes } : {}),
    ...(inv.endDate ? { end_date: cap(inv.endDate, 10) } : {}),
    ...(address ? { address } : {}),
    inviter_id: cap(inv.organizerDeviceId, MAX_ID_LEN),
    inviter_name: cap(inv.organizerName, MAX_NAME_LEN),
    ...(inv.groupName ? { group_name: cap(inv.groupName, MAX_GROUP_NAME_LEN) } : {}),
    invite_digest: inv.digest,
  });
  const title = cap(inv.title, MAX_TITLE_LEN);
  const address = inv.address ? cap(inv.address, MAX_ADDRESS_LEN) : undefined;
  for (const payload of [build(title, address), build(title, undefined), build(cap(title, 40), undefined)]) {
    if (guardianRelayPayloadFits(payload)) return sendGuardianRelay(payload) === "stored";
  }
  return false;
}

/** 4175 — Bridge (child side): the organizer withdrew a held invitation; the guardian's card goes. */
export function sendCalendarInviteWithdrawal(eventId: string): boolean {
  const sent = sendGuardianRelay({ t: "calendar_invite_withdrawn", event_id: cap(eventId, MAX_ID_LEN) });
  return sent === "stored" || sent === "shelved";
}
