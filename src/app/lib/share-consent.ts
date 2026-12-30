/**
 * Zustimmung beim Teilen (Aufgabe 864) — ein einheitliches Empfangs-Gate.
 *
 * Teilt jemand etwas MIT MIR (eine Liste, eine Aufgabe, „Wer bringt was", eine
 * Umfrage, Pinnwand, Kosten, Budget …), erscheint es ERST, nachdem ich
 * „Annehmen" getippt habe. Vorher wird es nur lokal geparkt und taucht nirgends
 * auf. So kann kein Kontakt mich ungefragt in Listen/Aufgaben/Termine spammen.
 *
 * Eine Ausnahme: mein eigener Verwalter (ich = sein Kind) — von ihm geht alles
 * SOFORT rein, ohne Abfrage, auf jeder FSK-Stufe. Alle anderen Richtungen
 * (Kontakt→Kontakt, Kind→Verwalter, Geschwister untereinander) fragen.
 * Eine zweite (3212j): was ein Mitglied einer Gruppe in deren Bereiche stellt
 * (Pinnwand, Umfrage, „Wer bringt was", Stundenplan, Kosten, Budget) — die
 * Gruppe beizutreten war die Zustimmung, wie bei Momenten.
 *
 * Kein Eigenbau je Feature: jedes teilbare Feature meldet nur EIN `apply`
 * (wie es das Geteilte nach der Annahme übernimmt) und EIN `isKnown` (kenne ich
 * dieses Objekt schon → dann ist es ein Update auf etwas bereits Angenommenes
 * und fließt ohne erneute Abfrage). Der Empfangs-Handler ruft `gateIncomingShare`
 * und übergibt das eigentliche Übernehmen erst dem „Annehmen".
 *
 * Rein lokal pro Gerät (wie `contact-requests.ts`) — kein Sync, kein P2P. Wird
 * das Objekt über den Geräte-Sync von einem anderen eigenen Gerät nachgezogen,
 * räumt `reconcilePendingShares()` die offene Abfrage wieder ab.
 *
 * 4458e: the rules run in the core (card 4, part `consent`,
 * `core/src/cards/people/consent.rs`, start module): the gate's order, the
 * parked questions and their caps, the decline notes, the guardian doors, a
 * child's invitation to its guardian, a withdrawal, a person's held shares,
 * the group areas and their group ids, which share of a reconcile is taken
 * over. The gate asks this file for what other cards know when it needs it
 * (`{need}`) — the sender's proof, the own account, the child lock, the
 * group's members, the sender's name — and for what the feature knows (its
 * handler's `isKnown`, `accumulate`). What stays here: the feature handlers
 * and their calls, the events, the question's text (i18n).
 */
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import { getVerwalter, loadIdentity } from "@/app/auth/identity";
import { isGuardianAnchored } from "@/app/lib/guardian-anchors";
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { isSenderAccountBound, isSenderAccountProven } from "@/app/lib/task-invitations";
import { isChildLocked, isChildAccount } from "@/app/lib/child-lock";
import { localKey } from "@/app/lib/local-store";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { resolveKnownShareableName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { CoreNotReady, cardsReady, whenCards } from "@/app/lib/core/app-core";

function ask<T>(q: string, args: Record<string, unknown> = {}): T {
  return peopleAsk<T>("consent", { q, ...args });
}

function act<T>(op: string, args: Record<string, unknown> = {}): T {
  return peopleAct<T>("consent", { op, ...args });
}

/** Feature-Kennung des Geteilten. */
export type ShareKind =
  | "shopping_list"
  | "bring_list"
  | "food_offer"
  | "poll"
  | "timetable"
  | "pinboard"
  | "cost"
  | "budget"
  | "points"
  | "task"
  | "task_list"
  | "calendar";

/** Eine geparkte, noch nicht angenommene Freigabe. */
export interface PendingShare {
  /** `${kind}:${objectId}` — stabil; ein Re-Announce ersetzt denselben Eintrag. */
  id: string;
  kind: ShareKind;
  /** Natürlicher Schlüssel des Objekts bzw. der Tafel (für Dedup + Ablehn-Notiz). */
  objectId: string;
  /** Aregoland-ID des Teilenden. */
  fromDeviceId: string;
  /** Anzeigename des Teilenden (beim Parken aufgelöst). */
  fromName: ShareableName;
  /** Konkreter Name des Geteilten (z.B. Listen-Titel); leer bei Tafel-Features. */
  title: string;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  receivedAt: number;
  /** Genug, um `apply`/`isKnown` beim Annehmen zu wiederholen. */
  payload: unknown;
}

/** Die Kennung einer Freigabe — eine Stelle, damit Aufrufer sie sicher treffen. */
export function shareIdOf(kind: ShareKind, objectId: string): string {
  return ask<string>("id", { kind, objectId });
}

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const PENDING_SHARES_KEY = localKey("aregoland_pending_shares", {
  travels: "sender",
  how: "Der Teilende stellt Freigaben jedem meiner Geräte zu.",
});
/** Exported for the scenario that takes its own note back out. */
export const DECLINED_SHARES_KEY = localKey("aregoland_declined_shares", {
  stays: "unserved",
  why: "Das Ablehnen einer Freigabe merkt sich nur dieses Gerät; die anderen fragen erneut.",
});
/** 4477adi: deleted by its sender before it came (core `consent`, `{id, from}`). Exported for its scenario. */
export const WITHDRAWN_SHARES_KEY = localKey("aregoland_withdrawn_shares", {
  stays: "unserved",
  why: "Der Teilende schickt seinen Rückzug jedem meiner Geräte; jedes merkt ihn sich selbst.",
});
// The decline notes' cap (500, FIFO) and refresh (not among the newest 50, 2950d) stand in the core.

export const PENDING_SHARES_EVENT = "aregoland-pending-shares-changed";
/** A share that newly waits, for the toast with accept/decline (`announceSoon`). */
export const PENDING_SHARE_ADDED_EVENT = "aregoland-pending-share-added";

// ── Feature-Register (apply + isKnown) ───────────────────────────────────────

export interface ShareHandler {
  /**
   * Übernimmt das Geteilte lokal (dieselbe Wirkung wie ohne Gate) — beim Annehmen.
   * 1988: also runs when `reconcilePendingShares` clears a prompt, with nobody
   * tapping anything — so nothing only a person may trigger; that goes in `onAccept`.
   */
  apply: (payload: unknown, share: PendingShare) => void;
  /**
   * 1988: optional feature action run ONLY on a tap of „Annehmen" (after `apply`),
   * never on a reconcile. The calendar sends its acceptance to the organizer here —
   * a prompt cleared after a device sync is no answer this person gave.
   */
  onAccept?: (payload: unknown) => void;
  /** Kenne ich dieses Objekt schon lokal? Dann ist es ein Update, kein neues Teilen. */
  isKnown: (payload: unknown) => boolean;
  /**
   * Für Features, die pro Paket EIN Teil-Element schicken (Kosten/Pinnwand/Budget:
   * je Ausgabe/Eintrag ein eigenes Paket), die aber unter EINER Gruppen-Abfrage
   * zusammenlaufen: mischt einen neuen Payload in den schon geparkten, statt ihn zu
   * ersetzen — sonst ginge jedes Element bis auf das letzte verloren. Ohne
   * `accumulate` gewinnt beim Re-Parken der letzte Payload (korrekt für Features,
   * deren Paket den VOLLEN Objekt-Stand trägt: Liste/Umfrage/Einkaufsliste/Aufgabe).
   */
  accumulate?: (existing: unknown, incoming: unknown) => unknown;
  /**
   * Optionale feature-eigene Aktion beim ABLEHNEN (zusätzlich zur generischen
   * Ablehn-Notiz). Gebraucht vom Kalender: eine abgelehnte Termin-Einladung muss
   * dem Organisator die Absage (RSVP `declined`) zurückmelden — die bestehende
   * Zu-/Absage bleibt erhalten, das Gate wird nur das Tor davor.
   */
  onDecline?: (payload: unknown) => void;
}

/** 7128: what the waiting shares brought here before their yes — each task's photo by its id. */
export function heldPhotos(): { share: string; task: string; photo: string }[] {
  return JSON.parse(ask<string>("photos")) as { share: string; task: string; photo: string }[];
}

let dropPhotos: ((named: { task: string; photo: string }[]) => void) | null = null;

/** 7128: how the photos a declined or withdrawn share named are deleted (the attachment store is not this file's). */
export function onHeldPhotosGone(fn: (named: { task: string; photo: string }[]) => void): void {
  dropPhotos = fn;
}

/** Runs what ends a waiting share without a yes; the photos it named go with it. */
function endingShare<T>(id: string, end: () => T): T {
  const had = heldPhotos().filter((p) => p.share === id);
  const r = end();
  if (getPendingShare(id)) return r;
  behind.delete(id);
  if (had.length > 0) dropPhotos?.(had);
  return r;
}

// ── What comes behind a waiting share (7128) ─────────────────────────────────

/** Per waiting share: the answers of others to it, by what they are about. Of this run only — no receipt goes out, so the sender still has each. */
const behind = new Map<string, Map<string, () => void>>();
const BEHIND_CAP = 100;

/**
 * An answer of another member (a state, a decision) for a task that still waits
 * for „Annehmen": kept until then and taken right after it, instead of only
 * with its sender's next try. `key` names what it is about; a newer one
 * replaces it. True when a waiting share carries the task: no receipt then.
 */
export function keepBehindShare(taskId: string, listId: string | undefined, key: string, take: () => void): boolean {
  const id = ask<string | null>("carrier", { taskId, ...(listId ? { listId } : {}) });
  if (!id) return false;
  const kept = behind.get(id) ?? new Map<string, () => void>();
  kept.delete(key);
  if (kept.size >= BEHIND_CAP) return true;
  kept.set(key, take);
  behind.set(id, kept);
  return true;
}

/** The share was taken over: now what waited behind it. */
function takeBehind(id: string): void {
  const kept = behind.get(id);
  behind.delete(id);
  for (const take of kept?.values() ?? []) {
    try { take(); } catch (err) { console.warn("[share-consent] an answer behind the share was not taken", err); }
  }
}

const handlers = new Map<ShareKind, ShareHandler>();

/** Ein Feature registriert, wie es Geteiltes übernimmt und wann es bereits bekannt ist. */
export function registerShareHandler(kind: ShareKind, handler: ShareHandler): void {
  handlers.set(kind, handler);
}

// ── Speicher ─────────────────────────────────────────────────────────────────

function emitChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new CustomEvent(PENDING_SHARES_EVENT)); } catch { /* noop */ }
}

export function loadPendingShares(): PendingShare[] {
  return JSON.parse(ask<string>("list")) as PendingShare[];
}

/**
 * 1445: a parked question that silently disappears is never put before the
 * person; the refused list stays readable this session (the shelf in
 * `local-store.ts`). The core writes; this file sends the change event.
 */
function saved(r: { saved: boolean }): void {
  if (r.saved) emitChanged();
}

/** Native: `ShareNotices.SETTLE_SECONDS` (ShareConsent.kt), change both together. */
export const ANNOUNCE_AFTER_MS = 3_000;
/** Senders whose announcement is on its way. */
const settling = new Set<string>();

/**
 * 4477aeb: what was shared and deleted while this device was away comes in with
 * its withdrawal right behind it. So the announcement waits a moment and names
 * what of this sender still waits then; nothing waits any more = no toast.
 */
function announceSoon(from: string): void {
  if (typeof window === "undefined" || settling.has(from)) return;
  settling.add(from);
  window.setTimeout(() => {
    settling.delete(from);
    try {
      const share = pendingSharesFromPerson(from)[0];
      if (share) window.dispatchEvent(new CustomEvent(PENDING_SHARE_ADDED_EVENT, { detail: share }));
    } catch (err) {
      console.warn("[share-consent] a waiting share was not announced", err);
    }
  }, ANNOUNCE_AFTER_MS);
}

export function getPendingShare(id: string): PendingShare | undefined {
  return (JSON.parse(ask<string>("get", { id })) as PendingShare | null) ?? undefined;
}

/**
 * Offene Freigaben, deren Absender zum selben Konto wie `personDeviceId` gehört,
 * älteste zuerst (die Menschen-Liste führt ein Multi-Gerät-Konto unter EINER
 * Vertreter-ID). Ob ein Absender konto-gebunden ist, sagt `task-invitations.ts`.
 */
export function pendingSharesFromPerson(personDeviceId: string): PendingShare[] {
  const bound = loadPendingShares().map((s) => s.fromDeviceId === personDeviceId || isSenderAccountBound(s.fromDeviceId, personDeviceId));
  return JSON.parse(ask<string>("fromPerson", { person: personDeviceId, bound })) as PendingShare[];
}

/**
 * 2076bf: the sharer withdrew something that still waits here for „Annehmen".
 * Only the sharer's own account may withdraw it — the held entry's sender
 * proven by the AUTHENTICATED line peer. The entry goes (no decline note), and
 * `true` tells the caller the withdrawal is filed, so its receipt may go.
 *
 * 4477adi: filed as well when nothing waits here — made and deleted while this
 * device was away, the sender's queue holds the withdrawal alone, and without a
 * receipt it stayed there for good. The core notes a deleted one under this
 * line, so the thing itself is dropped should it still come; `removed` leaves
 * no note (that person may be invited again). Ask only when the feature itself
 * knows nothing under this id.
 */
export function withdrawHeldShare(kind: ShareKind, objectId: string, transportPeerId: string | null, origin?: string): boolean {
  return endingShare(shareIdOf(kind, objectId), () => withdrawHeld(kind, objectId, transportPeerId, origin));
}

function withdrawHeld(kind: ShareKind, objectId: string, transportPeerId: string | null, origin?: string): boolean {
  const answers: Record<string, unknown> = {};
  for (let round = 0; round < 3; round++) {
    const r = act<{ done?: boolean; saved?: boolean; need?: string; from?: string }>("withdraw", { kind, objectId, peer: transportPeerId, ...(origin ? { origin } : {}), answers: JSON.stringify(answers) });
    if (!r.need) {
      if (r.saved) emitChanged();
      return !!r.done;
    }
    answers.proven = isSenderAccountProven(r.from as string, transportPeerId);
  }
  throw new Error("share consent: the core kept asking");
}

export function removePendingShare(id: string): void {
  saved(act<{ saved: boolean }>("remove", { id }));
}

// ── Verwalter-Ausnahme ───────────────────────────────────────────────────────

/**
 * Ist der Absender mein eigener Verwalter (und bin ich sein Kind)? Nur dann
 * geht Geteiltes ohne Abfrage sofort rein — auf jeder FSK-Stufe.
 *
 * Anker-fest (Aufgabe 834): `getVerwalter()` enthält nur out-of-band bezeugte
 * Verwalter-IDs. Zusätzlich wird der Anker geprüft. Der Verwalter darf auch von
 * einem verknüpften Zweitgerät senden — dann ist der Transport-Peer konto-
 * gebunden an die verankerte Verwalter-ID.
 */
export function isSenderMyGuardian(senderDeviceId: string, peerId: string | null): boolean {
  void senderDeviceId; // the claimed id alone never counts (below)
  const guardians = getVerwalter();
  // KANAL-GEBUNDEN: ein anerkannter (verankerter) Verwalter muss zum
  // AUTHENTIFIZIERTEN Transport-Peer gehören. Der im Paket behauptete
  // `senderDeviceId` allein genügt NICHT — sonst könnte ein Fremder, der die
  // Verwalter-Geräte-ID kennt (im Roster sichtbar), sich als Verwalter ausgeben
  // und den Bypass auslösen.
  //
  // UND BEWEIS-GEBUNDEN, nicht bloß kanal-gebunden. Die Kanal-Bindung schließt
  // den behaupteten ABSENDER; wer zum Verwalter-Gerät gehört, entschied bis
  // 1500b der volle Personen-Index — und der ist behauptbar. Gemessen (1501d)
  // gingen darüber DREI Wege auf, alle ohne eine einzige gefälschte
  // Unterschrift: das Verwalter-Gerät in die eigene Liste schreiben (1414bn),
  // die echte Verwalter-Liste über die eigene Leitung weiterreichen, und der
  // beim Erst-Koppeln erschlichene Konto-Schlüssel. Darum steht hier
  // {@link isSenderAccountProven} und nicht `isSenderAccountBound` — die
  // Fassung, die eine Behauptung von einem Beweis unterscheiden kann.
  //
  // NICHT AUF DIE BEQUEMERE FASSUNG ZURÜCKDREHEN, auch nicht, wenn ein
  // ehrlicher Verwalter am Zweitgerät durchfällt. Der Rückdreher ist wörtlich
  // der Stand aus 1501d (der Smoke, den er mit 8 Prüfungen rot machte, fiel im
  // Schnitt 2870a69d).
  //
  // WAS DAS ZWEITGERÄT TRÄGT — und was hier bis 1562 zu bequem stand. Der
  // Kommentar nannte den Familien-Verbund (726) als „den eigenen Weg" der
  // Restfläche. Das sagte einem späteren Leser eine Sicherheit zu, die niemand
  // gemessen hatte (**S7**). Der Stand jetzt, nach Messung:
  //  * Die beglaubigte Liste des Erstgeräts führt das Zweitgerät im
  //    Beweis-Modus mit (1500). Das ist der Träger, der tragen SOLL:
  //    kryptografisch, auf dem Gerät, unabhängig von Verbindung und Zufall.
  //    Fehlt die Beglaubigung, wird sie seit 1562 beschafft statt umgangen —
  //    der Hinweis dazu steht app-weit (`GuardianCertBanner`), und der Tipp
  //    zieht den eigenen Listen-Eintrag im selben Zug nach.
  //  * 726 trägt ebenfalls, ist aber die einzige nicht-kryptografische
  //    Eingabe, die der Beweis-Modus noch annimmt, und server-abhängig. Es
  //    bleibt, wie es ist; darauf GEBAUT wird nichts (**S9**, **S11**).
  //    SEIN FENSTER IST LEER — gemessen (1562ab), nicht mehr vermutet: Der
  //    Eintrag in die Zustelltabelle und das `auth_ok` liegen in EINEM
  //    synchronen Block ohne `await`, und beide hängen an derselben Bedingung
  //    (`authOwner`). Es gibt damit keinen Zustand „zustellbar, aber 726 noch
  //    nicht gesagt": wer kein 726 hat, bekommt auch kein Paket. 20 frische
  //    Anmeldungen im Rennen gegen eine gleichzeitige Zustellung, 0 Frames vor
  //    dem `auth_ok` — und das Instrument war vorher an einem echten
  //    `sym_pairing` nachgewiesen, die Null ist also eine Messung.
  //    GRENZE: gemessen ist der SERVER-Zustellweg. Dass der P2P-Weg dasselbe
  //    Bild ergibt, ist abgeleitet (ein Datenkanal braucht die Signalisierung
  //    über denselben Draht, und 726 ist nur nach einem Neuladen leer — das
  //    reißt jeden Datenkanal mit ab). Gelesen, nicht gefahren.
  //    Was 726 wirklich fehlen lässt, ist NICHT zeitlich: eine unbewiesene
  //    Anmeldung (dann kommt auch nichts an), ein Konto mit nur einem Gerät,
  //    und ein abgespaltenes Zweitgerät (Absicht).
  //  * Der Gruppen-Beleg (`group-actor-proof.ts`, 1477) trägt das ehrliche
  //    Zweitgerät allein — gemessen beim gesperrten Kind, ohne beglaubigte
  //    Liste und ohne 726 (1501k). Er hängt aber an einer gemeinsamen Gruppe:
  //    Glück, keine Reparatur.
  // Wer hier aufräumt, zählt also DREI Träger, nicht einen — und keiner davon
  // rechtfertigt, diese Zeile zu lockern.
  //
  // 4458e: the rule (a child account, an anchored guardian id proven to be
  // the peer) is the core's; this side hands in each guardian's anchor and
  // proof. It stays `isSenderAccountProven`, never the bound version.
  return isPeerGuardianOf(isChildAccount(), guardians, peerId);
}

/** The question of {@link isSenderMyGuardian} for given guardians — the test devices ask it for a made-up one (6912). */
export function isPeerGuardianOf(child: boolean, guardians: string[], peerId: string | null): boolean {
  return ask<boolean>("guardian", { child, guardians: guardianFacts(guardians, peerId) });
}

/** Each guardian id with its anchor and its proof against `other`. */
function guardianFacts(guardians: string[], other: string | null): string {
  return JSON.stringify(guardians.map((id) => ({ id, anchored: isGuardianAnchored(id), proven: isSenderAccountProven(id, other) })));
}

/**
 * 3329: May the guardian yes signed by `signerDeviceId` count as my guardian's?
 * The anchored guardian device itself, or a device PROVEN to be of the same
 * account ({@link isSenderMyGuardian}, the same carriers).
 *
 * Only for a yes whose signature is checked against a key self-certifying for
 * `signerDeviceId` — that signature is what binds the id here, in place of the
 * transport peer. Until 3329 the group yes asked `getVerwalter().includes`
 * alone, so a yes given on the guardian's second device (Aras' PC, 2170 and
 * 3329c) was dropped as `not_my_guardian`, unacknowledged, and stood at
 * „Antwort in Zustellung" for good. Since 3329h every guardian package the
 * child checks this way asks it: contact approval and revoke, calendar
 * subscription and revoke, Haus join, the group yeses, the settings
 * (`guardian-setting-admission.ts`) and the ack of a package from 12 on.
 */
export function isMyGuardianDevice(signerDeviceId: string): boolean {
  if (!signerDeviceId) return false;
  const guardians = getVerwalter();
  return ask<boolean>("device", { signer: JSON.stringify(signerDeviceId), child: isChildAccount(), guardians: guardianFacts(guardians, signerDeviceId) });
}

/**
 * 3356c: Does a roster of one of my guardians NAME this device, proven or not?
 * Not a permission — {@link isMyGuardianDevice} stays the only door. It tells
 * „not proven yet" from „nobody I know": the proof of a guardian's device list
 * is this session's and is re-checked after every start, so a package from his
 * second device can arrive before it and be refused for a moment. Such a
 * refusal must not be answered as final.
 */
export function isClaimedGuardianDevice(deviceId: string): boolean {
  if (!deviceId) return false;
  const rosters = getVerwalter().map((g) => [g, getContactDevices(g).map((d) => d?.deviceId ?? null)]);
  return ask<boolean>("claimed", { id: JSON.stringify(deviceId), rosters: JSON.stringify(rosters) });
}

// ── Gruppen-Ausnahme (3212j) ─────────────────────────────────────────────────

/**
 * 3212j (CEO, 3212f b): the six group areas. Being in the group already was the
 * consent — as for moments — so what a fellow member puts there does not ask.
 * Shares between people (task, task_list, shopping_list) stay gated, and so
 * does a calendar invitation from a fellow member (4175, {@link groupMemberShareAnswer}).
 */
export function groupMemberShareAnswer(kind: ShareKind, senderIsMember: boolean): "apply" | "ask" {
  return ask<"apply" | "ask">("memberAnswer", { kind, member: senderIsMember });
}

/** The members of a group with their proofs against `fromDeviceId` — what the core asks for a group area. */
function membersAnswer(gid: string, fromDeviceId: string): { gid: string; list: { deviceId: string; proven: boolean }[] } {
  return { gid, list: loadGroupMembers(gid).map((m) => ({ deviceId: m.deviceId, proven: isSenderAccountProven(m.deviceId, fromDeviceId) })) };
}

/**
 * 4175 (Aras 4175e): a child under 12 is not asked — but an appointment
 * invitation it would drop goes to its guardian instead, when one is linked
 * and the child has not declined it here before. Asked only AFTER the gate
 * said `dropped`. Without a guardian it stays dropped.
 */
export function childInviteGoesToGuardian(kind: ShareKind, objectId: string): boolean {
  return act<boolean>("toGuardian", { kind, objectId, locked: isChildLocked(), guardians: getVerwalter().length });
}

// ── Das Gate ─────────────────────────────────────────────────────────────────

/** `full` (7128): too much waits here already — no refusal, the sender keeps it and tries again. */
export type GateResult = "apply" | "held" | "dropped" | "full";

/**
 * Entscheidet beim Empfang, ob das Geteilte sofort übernommen (`apply`),
 * geparkt (`held`) oder still verworfen (`dropped`) wird — die Reihenfolge
 * steht im Kern (`consent.rs`): bekannt von einem bewiesenen Absender, eigenes
 * Konto, eigener Verwalter, Ablehn-Notiz, Kindersperre, Gruppen-Bereich eines
 * Mitglieds (3212j; ein Termin fragt, 4175), Serien-Stück, die geparkte Frage
 * (nur derselbe Absender ergänzt), die Deckel (10 je Absender, 100 insgesamt:
 * `full`, der Absender behält es).
 *
 * Voraussetzung: der Aufrufer hat Absender-Bindung + Feature-Mitgliedschaft
 * bereits geprüft, damit kein gefälschtes Paket geparkt wird.
 */
export function gateIncomingShare(input: {
  kind: ShareKind;
  objectId: string;
  fromDeviceId: string;
  peerId: string | null;
  /** Konkreter Name (z.B. Listen-Titel); leer bei Tafel-Features. */
  title: string;
  payload: unknown;
  /** 3005t: a piece split from a calendar series this person took up (`seriesInvitationOf`). */
  seriesPiece?: boolean;
}): GateResult {
  const handler = handlers.get(input.kind);
  const answers: Record<string, unknown> = {};
  const now = Date.now();
  for (let round = 0; round < 10; round++) {
    const r = act<{ result?: GateResult; saved?: boolean; added?: string | null; need?: string; gid?: string; prev?: string; from?: string }>("gate", {
      input: JSON.stringify(input), answers: JSON.stringify(answers), now,
    });
    if (r.result) {
      if (r.saved) emitChanged();
      // 2943: eine Einblendung je Absender, solange von ihm schon etwas wartet.
      if (r.added) announceSoon((JSON.parse(r.added) as PendingShare).fromDeviceId);
      return r.result;
    }
    switch (r.need) {
      case "proven": answers.proven = isSenderAccountProven(input.fromDeviceId, input.peerId); break;
      case "known": answers.known = !!handler && handler.isKnown(input.payload); break;
      case "own": { const myId = loadIdentity()?.deviceId; answers.own = !!(myId && input.peerId && isSenderAccountProven(myId, input.peerId)); break; }
      case "guardian": answers.guardian = isSenderMyGuardian(input.fromDeviceId, input.peerId); break;
      case "withdrew": answers.withdrew = { ...(answers.withdrew as object | undefined), [r.from as string]: isSenderAccountProven(r.from as string, input.peerId) }; break;
      case "locked": answers.locked = isChildLocked(); break;
      case "members": answers.members = membersAnswer(r.gid as string, input.fromDeviceId); break;
      case "merge": answers.merge = handler?.accumulate ? JSON.stringify(handler.accumulate(JSON.parse(r.prev as string), input.payload)) : null; break;
      // Ein Schnappschuss ohne meinen Spitznamen; angezeigt wird beim Rendern (0.1.60).
      case "name": answers.name = resolveKnownShareableName(input.fromDeviceId) ?? NO_NAME; break;
      default: throw new Error(`share consent: unknown question ${String(r.need)}`);
    }
  }
  throw new Error("share consent: the core kept asking");
}

/**
 * Der eine Satz „wer will was von dir" — für die Sofort-Einblendung UND den
 * Dialog, damit beide nie auseinanderlaufen. Die Übersetzer-Funktion reicht der
 * Aufrufer herein (diese Datei bleibt i18n-frei).
 */
export function pendingShareText(
  share: PendingShare,
  t: (key: string, vars?: Record<string, unknown>) => string,
): string {
  const kind = t(`shareConsent.kind_${share.kind}`);
  const from = resolvePeerLabel(share.fromDeviceId, share.fromName);
  return share.title
    ? t("shareConsent.bodyNamed", { from, kind, title: share.title })
    : t("shareConsent.body", { from, kind });
}

/**
 * What a tap of „Annehmen" came to (5156). `not-ready`: the feature's store lives
 * in the cards module, which was still loading — the question stays and the
 * caller waits for it ({@link whenCards}) and taps again for the person; before,
 * this was the same silent `false` as a real failure and the dialog stood inert.
 */
export type AcceptResult = "accepted" | "gone" | "no-handler" | "not-ready" | "failed";

/** „Annehmen" — übernimmt das Geteilte und räumt die Abfrage weg. */
export function acceptPendingShareResult(id: string): AcceptResult {
  const share = getPendingShare(id);
  if (!share) return "gone";
  const handler = handlers.get(share.kind);
  // 2950d: ohne Handler (Modul noch nicht geladen) wurde die Abfrage bis dahin
  // weggeräumt, ohne dass irgendetwas übernommen war — das Geteilte war still
  // verloren. Jetzt bleibt sie stehen; dasselbe, wenn das Übernehmen wirft.
  if (!handler) return "no-handler";
  try {
    handler.apply(share.payload, share);
  } catch (err) {
    return err instanceof CoreNotReady ? "not-ready" : "failed";
  }
  try { handler.onAccept?.(share.payload); } catch { /* übernommen ist es; die Rückmeldung holt der Absender nach */ }
  removePendingShare(id);
  takeBehind(id);
  return "accepted";
}

/** {@link acceptPendingShareResult} as a yes/no — taken in or not. */
export function acceptPendingShare(id: string): boolean {
  return acceptPendingShareResult(id) === "accepted";
}

/** „Ablehnen" — verwirft + merkt die Ablehnung (Re-Announce prompt nicht erneut).
 *  Feature-eigenes `onDecline` (z.B. Kalender: RSVP-Absage an den Organisator) läuft zuerst.
 *  6912k: false — the feature's store is still loading (as `not-ready` above): the
 *  question stays, the caller waits for {@link whenCards} and declines again. */
export function declinePendingShare(id: string): boolean {
  const share = getPendingShare(id);
  try {
    if (share) handlers.get(share.kind)?.onDecline?.(share.payload);
  } catch (err) {
    if (err instanceof CoreNotReady) return false;
    throw err;
  }
  endingShare(id, () => saved(act<{ saved: boolean }>("decline", { id })));
  return true;
}

let reconcileWaits: Promise<void> | null = null;

/** Takes a waiting share over when its object is known by now; false: the question stays. */
function takeKnownShare(s: PendingShare, locked: boolean, by: ReadonlyMap<ShareKind, ShareHandler>): boolean {
  const handler = by.get(s.kind);
  // 3212j: a group area parked before the group exception, from a sender who is
  // a member of that group now, is taken over like a known one (the core decides).
  // 4175: a calendar invitation is no group area — it stays a question.
  const answers: Record<string, unknown> = {};
  for (let round = 0; round <= 3; round++) {
    const r = ask<{ apply?: boolean; need?: string; gid?: string }>("reconcileOne", { share: JSON.stringify(s), handled: !!handler, locked, answers: JSON.stringify(answers) });
    if (r.need === "known") { answers.known = handler!.isKnown(s.payload); continue; }
    if (r.need === "members") { answers.members = membersAnswer(r.gid as string, s.fromDeviceId); continue; }
    if (!r.apply) return false;
    handler!.apply(s.payload, s);
    return true;
  }
  throw new Error("share consent: the core kept asking");
}

/**
 * Räumt geparkte Abfragen ab, deren Objekt inzwischen bekannt ist — z.B. weil es
 * über den Geräte-Sync von einem anderen eigenen Gerät nachgezogen wurde (dort
 * hatte ich schon angenommen) ODER weil ich die zugehörige Liste angenommen habe
 * (ein separat geparktes Listen-Item gilt dann als bekannt). Vor dem Entfernen wird
 * `apply` NOCH EINMAL gerufen: für ein schon vorhandenes Objekt ist das ein
 * idempotenter LWW-No-op, für ein noch nicht materialisiertes Teil (Listen-Item)
 * legt es den fehlenden Stand an — so geht beim Abräumen nichts verloren.
 * „Bekannt" heißt immer schon zugestimmt (angenommen bzw. vom eigenen Gerät gesynct),
 * das Anwenden ohne erneute Abfrage ist also gedeckt. Idempotent; auf App-Fokus rufen.
 *
 * 6912k: App calls this in its first effect, before the cards module stands. A
 * handler that threw there (a waiting calendar invitation, `CoreNotReady`) took
 * the whole app down: a white screen at every start. So it waits for the module,
 * and a share that throws for any other reason keeps its question. `stands` and
 * `by` are for the test devices (waiting-share-check.ts), the app passes neither.
 */
export function reconcilePendingShares(stands: () => boolean = cardsReady, by: ReadonlyMap<ShareKind, ShareHandler> = handlers): void {
  const list = loadPendingShares();
  if (list.length === 0) return;
  if (!stands()) {
    reconcileWaits ??= whenCards().then(() => { reconcileWaits = null; reconcilePendingShares(cardsReady, by); })
      .catch((err: unknown) => { reconcileWaits = null; console.warn("[share] reconcile failed", err); });
    return;
  }
  const keep: PendingShare[] = [];
  const taken: string[] = [];
  const locked = isChildLocked();
  for (const s of list) {
    try {
      if (takeKnownShare(s, locked, by)) { taken.push(s.id); continue; }
    } catch (err) {
      console.warn(`[share] a waiting ${s.kind} share could not be checked`, err);
    }
    keep.push(s);
  }
  if (taken.length === 0) return;
  saved(act<{ saved: boolean }>("save", { list: JSON.stringify(keep) }));
  taken.forEach(takeBehind);
}
