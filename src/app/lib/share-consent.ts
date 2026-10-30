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
 */
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import { getVerwalter, loadIdentity } from "@/app/auth/identity";
import { isGuardianAnchored } from "@/app/lib/guardian-anchors";
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { isSenderAccountBound, isSenderAccountProven } from "@/app/lib/task-invitations";
import { isChildLocked, isChildAccount } from "@/app/lib/child-lock";
import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { listGroupIds, loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { resolveKnownShareableName, resolvePeerLabel } from "@/app/lib/app-helpers";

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
  return `${kind}:${objectId}`;
}

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const PENDING_SHARES_KEY = localKey("aregoland_pending_shares", {
  travels: "sender",
  how: "Der Teilende stellt Freigaben jedem meiner Geräte zu.",
});
const PENDING_KEY = PENDING_SHARES_KEY;
const DECLINED_KEY = localKey("aregoland_declined_shares", {
  stays: "unserved",
  why: "Das Ablehnen einer Freigabe merkt sich nur dieses Gerät; die anderen fragen erneut.",
});
/** Deckel der Ablehn-Notizen (FIFO); alte Notizen laufen aus, ein viel späterer Re-Share kommt wieder durch. */
const DECLINED_CAP = 500;
/** 2950d: eine Notiz unter den jüngsten so vielen wird beim Treffer nicht umgeschrieben. */
const DECLINED_REFRESH_TAIL = 50;

export const PENDING_SHARES_EVENT = "aregoland-pending-shares-changed";
/** Ein neu geparktes Share (für die Sofort-Einblendung als Toast mit Zulassen/Ablehnen). */
export const PENDING_SHARE_ADDED_EVENT = "aregoland-pending-share-added";

// ── Feature-Register (apply + isKnown) ───────────────────────────────────────

interface ShareHandler {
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
  return readLocalList<PendingShare>(PENDING_KEY);
}

/**
 * 1445: `false` = die offenen Freigaben liegen nicht dauerhaft so da. Eine
 * eingegangene Freigabe, die still verschwindet, wird dem Menschen nie
 * vorgelegt — er sieht nicht einmal, dass ihm jemand etwas geschickt hat. Der
 * abgelehnte Stand bleibt darum diese Sitzung über lesbar (Nachhol-Brett in
 * `local-store.ts`).
 */
function savePendingShares(list: PendingShare[]): boolean {
  const ok = writeLocalList(PENDING_KEY, list);
  emitChanged();
  return ok;
}

export function getPendingShare(id: string): PendingShare | undefined {
  return loadPendingShares().find((s) => s.id === id);
}

/**
 * Offene Freigaben, deren Absender zum selben Konto wie `personDeviceId` gehört,
 * älteste zuerst. Die Menschen-Liste führt ein Multi-Gerät-Konto unter EINER
 * Vertreter-ID; teilt der Kontakt von einem anderen seiner Geräte, stimmt die
 * rohe `fromDeviceId` nicht mit der angetippten Zeilen-ID überein — darum
 * konto-gebunden matchen.
 */
export function pendingSharesFromPerson(personDeviceId: string): PendingShare[] {
  return loadPendingShares()
    .filter((s) => s.fromDeviceId === personDeviceId || isSenderAccountBound(s.fromDeviceId, personDeviceId))
    .sort((a, b) => a.receivedAt - b.receivedAt);
}

/**
 * 2076bf: the sharer withdrew something that still waits here for „Annehmen" —
 * a cancelled appointment, a withdrawn task or list whose invitation the consent
 * gate held. Only the sharer's own account may withdraw it: the held entry's
 * sender must be proven by the AUTHENTICATED line peer, never by a claimed id.
 * The entry goes (it is not a decline — nothing was refused, so no note is kept),
 * and `true` tells the caller the withdrawal is filed, so its receipt may go.
 *
 * Without this the withdrawal found no invitation, the receipt was held back for
 * good, the sender showed „Absage in Zustellung" for the whole deadline — and the
 * recipient could still accept the cancelled thing (measured at 2076bf).
 */
export function withdrawHeldShare(kind: ShareKind, objectId: string, transportPeerId: string | null): boolean {
  if (!transportPeerId) return false;
  const id = shareIdOf(kind, objectId);
  const held = getPendingShare(id);
  if (!held) return false;
  if (!isSenderAccountProven(held.fromDeviceId, transportPeerId)) return false;
  removePendingShare(id);
  return true;
}

export function removePendingShare(id: string): void {
  const before = loadPendingShares();
  const after = before.filter((s) => s.id !== id);
  if (after.length === before.length) return;
  savePendingShares(after);
}

function loadDeclined(): string[] {
  return readLocalList<string>(DECLINED_KEY);
}

/**
 * Wurde das schon abgelehnt? Ein Treffer FRISCHT die Notiz auf (2950d): sie
 * rückt ans Ende des Deckels. Vorher lief eine Ablehnung nach 500 weiteren
 * einfach aus — auch die gegen einen Absender, der dieselbe Freigabe immer
 * wieder schickt, und der stand dann wieder als Abfrage da. Jetzt läuft nur
 * aus, was niemand mehr anbietet.
 */
function hasDeclined(id: string): boolean {
  const list = loadDeclined();
  const at = list.indexOf(id);
  if (at < 0) return false;
  // Nur umschreiben, wenn die Notiz im älteren Teil liegt — ein Absender, der
  // im Sekundentakt nachschickt, löst keinen Schreibvorgang je Paket aus.
  if (at < list.length - DECLINED_REFRESH_TAIL) addDeclined(id);
  return true;
}

function addDeclined(id: string): void {
  const list = loadDeclined().filter((x) => x !== id);
  list.push(id);
  // FIFO-Deckel — die ältesten Notizen fallen zuerst weg.
  //
  // 1445: Scheitert das Merken, ist die Folge dieselbe wie beim Herausfallen aus
  // dem Deckel — dieselbe Freigabe wird dem Menschen noch einmal vorgelegt. Das
  // ist die harmlose Richtung, und der Aufrufer könnte damit nichts anfangen.
  writeLocalList(DECLINED_KEY, list.slice(-DECLINED_CAP));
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
  if (!isChildAccount()) return false;
  const guardians = getVerwalter();
  if (guardians.length === 0) return false;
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
  return guardians.some((gid) => isGuardianAnchored(gid) && isSenderAccountProven(gid, peerId));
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
  return getVerwalter().includes(signerDeviceId) || isSenderMyGuardian(signerDeviceId, signerDeviceId);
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
  for (const g of getVerwalter()) {
    if (g === deviceId) return true;
    if (getContactDevices(g).some((d) => d?.deviceId === deviceId)) return true;
  }
  return false;
}

// ── Gruppen-Ausnahme (3212j) ─────────────────────────────────────────────────

/**
 * 3212j (CEO, 3212f b): the six group areas. Being in the group already was the
 * consent — as for moments — so what a fellow member puts there does not ask.
 * Shares between people (task, task_list, shopping_list) stay gated; a calendar
 * invitation from a fellow member goes in since 4113 ({@link isCalendarFromGroupMember}).
 */
const GROUP_AREA_KINDS: ReadonlySet<ShareKind> = new Set<ShareKind>(["pinboard", "poll", "bring_list", "food_offer", "timetable", "cost", "budget"]);

/** The group a group-area payload belongs to — each kind carries it where its handler reads it. */
function groupIdOfPayload(kind: ShareKind, payload: unknown): string | null {
  const p = payload as {
    items?: { entry?: { groupId?: unknown }; item?: { groupId?: unknown } }[];
    list?: { groupId?: unknown }; offer?: { groupId?: unknown }; poll?: { groupId?: unknown }; plan?: { groupId?: unknown };
  } | null;
  if (!p) return null;
  const gid = kind === "pinboard" ? p.items?.[0]?.entry?.groupId
    : kind === "cost" || kind === "budget" ? p.items?.[0]?.item?.groupId
    : kind === "bring_list" ? p.list?.groupId
    : kind === "food_offer" ? p.offer?.groupId
    : kind === "poll" ? p.poll?.groupId
    : kind === "timetable" ? p.plan?.groupId
    : undefined;
  return typeof gid === "string" && gid ? gid : null;
}

/**
 * 4113 (CEO 4113d): a calendar invitation from a fellow member of one of my
 * groups goes straight in as an open invitation — joining the group was the
 * yes, and the invitation still asks Zusage/Absage. The invitation names no
 * group, so every group on this device counts whose membership of mine has not
 * ended and whose member list (this device's mirror) holds the sender — the
 * same member check as {@link isGroupAreaFromMember}. Before 4113 it parked
 * under „Mit dir geteilt" while the wake notice said „Neuer Termin", and the
 * member never found it (Aras, 4113a).
 */
function isCalendarFromGroupMember(kind: ShareKind, fromDeviceId: string): boolean {
  if (kind !== "calendar") return false;
  return isSenderInMyGroups(fromDeviceId, listGroupIds().map((gid) => ({
    ended: !!loadGroupMeta(gid)?.membershipEndedAt,
    memberIds: loadGroupMembers(gid).map((m) => m.deviceId),
  })));
}

/**
 * The rule of {@link isCalendarFromGroupMember} over given groups — the test
 * mode's `calendar.group-invite` drives it with example rosters, so nothing is
 * written into the device's groups. A member counts exactly or as a proven
 * device of the same account; a group whose membership of mine ended counts
 * for nothing.
 */
export function isSenderInMyGroups(
  fromDeviceId: string,
  groups: readonly { ended: boolean; memberIds: readonly string[] }[],
): boolean {
  if (!fromDeviceId) return false;
  return groups.some((g) => !g.ended
    && g.memberIds.some((id) => id === fromDeviceId || isSenderAccountProven(id, fromDeviceId)));
}

/**
 * Is this a group-area share from a member of that group, as THIS device's
 * member list says? The same member check the area handlers run
 * (`isBringSenderMember` & co.): the sender's device, or a device proven to be
 * of the same account.
 */
function isGroupAreaFromMember(kind: ShareKind, payload: unknown, fromDeviceId: string): boolean {
  if (!GROUP_AREA_KINDS.has(kind)) return false;
  const gid = groupIdOfPayload(kind, payload);
  if (!gid) return false;
  return loadGroupMembers(gid).some(
    (m) => m.deviceId === fromDeviceId || isSenderAccountProven(m.deviceId, fromDeviceId),
  );
}

// ── Das Gate ─────────────────────────────────────────────────────────────────

export type GateResult = "apply" | "held" | "dropped";

/** 2943: Deckel der geparkten Abfragen — je Absender und insgesamt. */
const MAX_PENDING_PER_SENDER = 10;
const MAX_PENDING_TOTAL = 100;

/**
 * Entscheidet beim Empfang, ob das Geteilte sofort übernommen (`apply`),
 * geparkt (`held`) oder still verworfen (`dropped`) wird.
 *
 * - `apply` — schon bekannt (Update auf Angenommenes) ODER vom eigenen Verwalter
 *   ODER (3212j) ein Gruppen-Bereich von einem Mitglied dieser Gruppe
 *   ODER (4113) eine Termin-Einladung von einem Mitglied einer meiner Gruppen.
 * - `dropped` — schon einmal abgelehnt (Ablehn-Notiz) ODER gesperrtes Kind
 *   (FSK unter 12) von einem Nicht-Verwalter: ein gesperrtes Kind kann keine
 *   Abfrage beantworten und bekommt Geteiltes nur vom Verwalter (wie bei
 *   Kontakt-Empfehlungen heute).
 * - `held` — sonst: geparkt, erscheint erst nach „Annehmen".
 *
 * Voraussetzung: der Aufrufer hat Absender-Bindung + Feature-Mitgliedschaft
 * bereits geprüft (wie bisher vor `applyReceived*`), damit kein gefälschtes
 * Paket geparkt wird.
 */
export function gateIncomingShare(input: {
  kind: ShareKind;
  objectId: string;
  fromDeviceId: string;
  peerId: string | null;
  /** Konkreter Name (z.B. Listen-Titel); leer bei Tafel-Features. */
  title: string;
  payload: unknown;
  /**
   * 3005t: a piece split from a calendar series this person took up
   * (`seriesInvitationOf`). It goes in without asking — but only after the
   * decline note and the child lock, like a group area below.
   */
  seriesPiece?: boolean;
}): GateResult {
  const handler = handlers.get(input.kind);
  const id = shareIdOf(input.kind, input.objectId);

  // 2943 (H MED 9): sender check BEFORE the "already known" shortcut. The
  // shortcut used to apply ANY payload that names a known object — whoever
  // sent it. It now only carries a sender whose claimed id is proven to be the
  // authenticated transport peer (same device or proven same account). An
  // unproven sender falls through to the normal gate below (own account,
  // guardian, declined, child lock, park for consent) instead of being applied.
  const senderProven = !!input.peerId && isSenderAccountProven(input.fromDeviceId, input.peerId);
  if (senderProven && handler && handler.isKnown(input.payload)) return "apply";
  // Vom eigenen Konto (verknüpftes Zweitgerät) nie fragen. Maßgeblich ist der
  // AUTHENTIFIZIERTE Transport-Peer, NICHT der behauptete `fromDeviceId` — sonst
  // löste ein Angreifer, der schlicht die eigene Geräte-ID einträgt, den Bypass aus.
  const myId = loadIdentity()?.deviceId;
  if (myId && input.peerId && isSenderAccountProven(myId, input.peerId)) return "apply";
  // Verwalter → eigenes Kind: „sofort rein" gilt absolut — VOR der Ablehn-Notiz, damit
  // eine frühere Ablehnung (z.B. der Gruppen-Tafel) einen Verwalter-Beitrag nicht blockt.
  if (isSenderMyGuardian(input.fromDeviceId, input.peerId)) return "apply";
  if (hasDeclined(id)) return "dropped";
  if (isChildLocked()) return "dropped";
  // 3212j: a group area from a member of that group goes straight in — after the
  // decline note (a no stays a no) and the child lock (a child under 12 gets
  // shared things from its guardian only), and only for a proven sender.
  if (senderProven && isGroupAreaFromMember(input.kind, input.payload, input.fromDeviceId)) return "apply";
  if (senderProven && isCalendarFromGroupMember(input.kind, input.fromDeviceId)) return "apply";

  if (senderProven && input.seriesPiece && input.kind === "calendar") return "apply";

  const list = loadPendingShares();
  const idx = list.findIndex((s) => s.id === id);
  if (idx >= 0) {
    // Re-Announce/Folge-Element derselben Sache: Inhalt frisch, aber die
    // Identität (wer, wann, welcher Titel) bleibt beim ERSTEN Teilen. Inkrementelle
    // Features (Kosten/Pinnwand/Budget) mischen den neuen Payload dazu, statt ihn zu
    // ersetzen — sonst ginge jedes Element bis auf das letzte verloren.
    const prev = list[idx];
    // 2943: nur DERSELBE Absender ergänzt seine geparkte Abfrage. Ein anderer
    // ersetzte sonst den Inhalt, während die Abfrage weiter den Namen des
    // ersten zeigt — „Annehmen" übernähme etwas, das niemand so angeboten hat.
    if (prev.fromDeviceId !== input.fromDeviceId) return "dropped";
    const mergedPayload = handler?.accumulate
      ? handler.accumulate(prev.payload, input.payload)
      : input.payload;
    list[idx] = { ...prev, payload: mergedPayload };
    savePendingShares(list);
    return "held";
  }

  // 2943: Die Warteschlange hat einen Deckel — je Absender und insgesamt. Ohne
  // ihn konnte ein Kontakt beliebig viele Abfragen parken (und je eine
  // Einblendung auslösen). Was darüber liegt, wird still verworfen, wie eine
  // Ablehnung; die geparkten bleiben unberührt.
  const fromSender = list.filter((s) => s.fromDeviceId === input.fromDeviceId).length;
  if (fromSender >= MAX_PENDING_PER_SENDER || list.length >= MAX_PENDING_TOTAL) return "dropped";

  const record: PendingShare = {
    id,
    kind: input.kind,
    objectId: input.objectId,
    fromDeviceId: input.fromDeviceId,
    // Ein Schnappschuss ohne meinen Spitznamen; angezeigt wird beim Rendern
    // (`pendingShareText`), damit mein Spitzname und ein später gelernter Name
    // greifen (0.1.60).
    fromName: resolveKnownShareableName(input.fromDeviceId) ?? NO_NAME,
    title: input.title,
    receivedAt: Date.now(),
    payload: input.payload,
  };
  list.push(record);
  savePendingShares(list);
  // 2943: eine Einblendung je Absender, solange von ihm schon etwas wartet —
  // die weiteren stehen im Dialog, nicht als Toast-Kette.
  if (typeof window !== "undefined" && fromSender === 0) {
    try { window.dispatchEvent(new CustomEvent(PENDING_SHARE_ADDED_EVENT, { detail: record })); } catch { /* noop */ }
  }
  return "held";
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

/** „Annehmen" — übernimmt das Geteilte und räumt die Abfrage weg. */
export function acceptPendingShare(id: string): boolean {
  const share = getPendingShare(id);
  if (!share) return false;
  const handler = handlers.get(share.kind);
  // 2950d: ohne Handler (Modul noch nicht geladen) wurde die Abfrage bis dahin
  // weggeräumt, ohne dass irgendetwas übernommen war — das Geteilte war still
  // verloren. Jetzt bleibt sie stehen; dasselbe, wenn das Übernehmen wirft.
  if (!handler) return false;
  try {
    handler.apply(share.payload, share);
  } catch {
    return false;
  }
  try { handler.onAccept?.(share.payload); } catch { /* übernommen ist es; die Rückmeldung holt der Absender nach */ }
  removePendingShare(id);
  return true;
}

/** „Ablehnen" — verwirft + merkt die Ablehnung (Re-Announce prompt nicht erneut).
 *  Feature-eigenes `onDecline` (z.B. Kalender: RSVP-Absage an den Organisator) läuft zuerst. */
export function declinePendingShare(id: string): void {
  const share = getPendingShare(id);
  if (share) handlers.get(share.kind)?.onDecline?.(share.payload);
  addDeclined(id);
  removePendingShare(id);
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
 */
export function reconcilePendingShares(): void {
  const list = loadPendingShares();
  const keep: PendingShare[] = [];
  let changed = false;
  const locked = isChildLocked();
  for (const s of list) {
    const handler = handlers.get(s.kind);
    // 3212j: a group area parked before the group exception, from a sender who is
    // a member of that group now, is taken over like a known one — no toast, the
    // question just goes. Its sender was line-checked when it was parked.
    // 4113: likewise a calendar invitation parked from someone who is (now) a
    // fellow group member — it goes in as an open invitation, nobody answers it.
    if (handler && (handler.isKnown(s.payload) || (!locked && (isGroupAreaFromMember(s.kind, s.payload, s.fromDeviceId)
      || isCalendarFromGroupMember(s.kind, s.fromDeviceId))))) {
      handler.apply(s.payload, s);
      changed = true;
    } else {
      keep.push(s);
    }
  }
  if (changed) savePendingShares(keep);
}
