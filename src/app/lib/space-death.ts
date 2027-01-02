/**
 * Aregoland — Haus-Tod: die vom Gründer unterschriebene Todesnachricht (Card 6.87).
 *
 * PROBLEM: Löschte der Gründer sein Haus, starb es nur auf SEINEM Gerät
 * (`handleDeleteSpace`: lokal wegräumen + Verzeichnis-Eintrag abmelden). Jedes
 * Mitglied behielt seine Kopie und konnte darin weiter chatten, anrufen, syncen,
 * Leute aufnehmen — das Haus lief ohne seinen Gründer weiter. Grundsatz P11 sagt
 * das Gegenteil: Hausrecht hat der Gründer. Schließt er sein Haus, ist es zu.
 *
 * VERFAHREN — kein zweites Signatur-Verfahren, sondern dasselbe eine Ebene
 * weiter: die Konto-Schlüssel-Kette aus 834 (`verifyAccountKeyChain`), wie sie
 * schon der Rollen-/Gründer-Nachweis (6.76) und die Rechte-Matrix (6.79)
 * benutzen. Die Arego-ID IST der SHA-256-Fingerabdruck des öffentlichen
 * Schlüssels, `founder_id` bindet also selbst-zertifizierend an einen Schlüssel:
 * jedes Gerät prüft die Todesnachricht allein gegen den ihm lokal bekannten
 * Gründer — ohne Verzeichnis, ohne Server, ohne dass der Gründer online ist.
 *
 * NUR DER GRÜNDER — anders als bei Rollen und Rechte-Matrix gibt es hier KEINEN
 * Vollmacht-Pfad. Eine Vollmacht deckt Vergaben ab, die der Gründer ohnehin
 * jederzeit selbst zurücknehmen kann; das Ende des Hauses kann er nicht
 * zurücknehmen. Wer Rollen verwalten darf, darf darum nicht das Haus schließen
 * (P11: Hausrecht hat der Gründer, nicht seine Verwalter).
 *
 * FAIL-CLOSED an drei Stellen:
 *  - Ohne gültige Unterschrift des Gründers GENAU DIESES Hauses ist eine
 *    Todesnachricht kein Tod ({@link verifySpaceDeath}). Unsigniert, fremd
 *    signiert, für ein anderes Haus, vom abgelösten Gründer nach einer Übergabe —
 *    alles wird verworfen.
 *  - Kennt das Gerät das Haus gar nicht, gibt es nichts zu töten: dann fehlt der
 *    lokal vertraute Gründer, gegen den zu prüfen wäre, und die Nachricht fällt
 *    durch. Ein Fremder kann so keine Todesnachrichten für Häuser pflanzen, in
 *    denen er nichts zu suchen hat.
 *  - Scheitert das Unterschreiben auf dem Gründer-Gerät, wird NICHT gelöscht
 *    (Aufrufer-Seite, `handleDeleteSpace`) — genauso wie die manuelle
 *    Gründer-Übergabe abbricht, wenn sie nicht unterschrieben werden kann. Ein
 *    Tod, der nur lokal gilt, ist genau der Zustand, den dieses Modul abschafft.
 *
 * NICHT ÜBER DEN SERVER (S11). Es gibt keinen Endpoint, kein Feld und keinen
 * Verzeichnis-Zustand, mit dem sich ein Haus töten ließe — der Tod ist allein
 * diese unterschriebene Aussage, und sie reist P2P (`space-death-sync.ts`).
 * Hätten wir einen Server-Hebel, könnten wir jedes beliebige Haus abschalten;
 * genau den darf es nicht geben. Der bloße Verzeichnis-Abgang
 * (`DELETE /spaces/<id>`, 30-Tage-Inaktivität) bleibt, was er war: das Haus ist
 * dann nicht mehr auffindbar, lebt P2P aber weiter.
 *
 * WAS AUF DEN GERÄTEN LIEGT, BLEIBT LIEGEN. Der Tod nimmt dem Haus jede
 * Funktion, räumt aber kein fremdes Gerät auf: Verlauf, Beiträge und Dateien
 * bleiben lesbar stehen, bis das Mitglied sie selbst löscht. Wir moderieren
 * nicht und wir putzen nicht hinterher (P11).
 *
 * Der TRANSPORT (senden/empfangen/weitertragen) liegt bewusst nebenan in
 * `space-death-sync.ts` — dieses Modul darf `spaces-api.ts` nicht importieren
 * (das importiert seinerseits den Toten-Merker für seine Sende-Sperre, sonst
 * entstünde ein Import-Ring).
 */

import { hausDeviceId } from '@/app/lib/identities/haus-identity';
import type { SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { readLocal, localKey } from "@/app/lib/local-store";
import { founderSiblingPersona } from "@/app/lib/founder-signing";
import { roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAct, houseRolesAsync, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4011e: the sentence, signing, the check and the death book run in the core
// (`core/src/cards/house/death.rs`); the house identity, the founder's device
// persona, the certificate, the signature and card 2's chain are answered
// here, and the events and the read cache of `isSpaceDead` stay here.
const T = houseText;

/**
 * The signing rules; the founder's other device names the founder member's
 * device list. Built at the call, not at load (the lib import cycle, 3421).
 */
const deathRules = (): HouseSyncRules => ({
  ...roleRules,
  sibling: (spaceId: string, founderId: string, founderDevices?: SpaceMemberDevices) =>
    JSON.stringify(founderSiblingPersona(spaceId, founderId, founderDevices)),
});

/** localStorage-Schlüssel des Toten-Buchs (Haus-ID → Todesnachweis). */
export const SPACE_DEATHS_KEY = localKey("aregoland_space_deaths", {
  travels: "space",
  how: "Die unterschriebene Todesnachricht eines Hauses reist im Haus-Abgleich.",
});

/** Custom-Event: ein Haus ist gestorben (UI/Listener hängen sich hier ein). */
export const SPACE_DIED_EVENT = "aregoland-space-died";

/**
 * 2096 (card 0.1.90): the death book changed: an acknowledgement came in, the
 * teardown went through, a row was hidden. The founder's list keeps a row for a
 * close that is not over yet, and that row has to go the moment it is.
 */
export const SPACE_DEATHS_CHANGED_EVENT = "aregoland-space-deaths-changed";

/**
 * Vom GRÜNDER unterschriebene Todesnachricht eines Hauses. Selbst-tragend: jeder
 * Empfänger prüft sie eigenständig gegen den ihm lokal bekannten `founderId`.
 *
 * Kein Ablauf und kein Widerruf — ein Haus wird nicht wieder lebendig. Es gibt
 * darum auch keinen LWW-Anker: `died_at` ist reine Chronik (wann der Gründer
 * geschlossen hat), keine Reihenfolge-Entscheidung.
 */
export interface SpaceDeath {
  v: 1;
  space_id: string;
  /** Der Gründer, der geschlossen hat — der Autoritäts-Anker der Prüfung. */
  founder_id: string;
  /** Zeitpunkt der Schließung (ms). Steht im Signier-String, also unverbiegbar. */
  died_at: number;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
}

/**
 * Gründer-Pfad: unterschreibt „Haus S ist geschlossen". `allowTouch` ist hier
 * IMMER angebracht — das Löschen ist eine bewusste, mehrstufig bestätigte
 * Bedien-Aktion, der einmalige Beglaubigungs-Touch auf einem Fingerabdruck-Konto
 * passt genau dorthin.
 *
 * Liefert null, wenn nicht unterschrieben werden kann (kein Konto-Schlüssel,
 * kein Zertifikat, Touch abgebrochen). Der Aufrufer löscht dann NICHT.
 *
 * 3305: FROM THE FOUNDER'S OTHER DEVICE. The founder is a person, not the one
 * device that made the house: a PC linked to the same account shows the
 * founder's controls, and closing has to work there too. That device signs
 * with the account key it shares with the founder device, and it carries the
 * founder device's own link to that key — the device key and certificate from
 * the account-signed device proof in the roster (`founderDevices`, 1221k).
 * The proof is then the same as if the founder device had signed: `founder_id`
 * stays the founder, and {@link verifySpaceDeath} needs no second path. Only a
 * device the proof lists may do this, and only while the proof names the
 * account key this device holds now; otherwise null, the caller does not close.
 */
export async function createSpaceDeath(args: {
  spaceId: string;
  allowTouch?: boolean;
  now?: number;
  /** The founder of the space, as the local space record knows it. */
  founderId?: string;
  /** The founder member's device proof; needed when this device is not `founderId`. */
  founderDevices?: SpaceMemberDevices;
}): Promise<SpaceDeath | null> {
  return houseRolesAsync<SpaceDeath | null>("createSpaceDeath", { args: T(args) }, deathRules());
}

/**
 * Empfänger-Prüfung gegen das ERWARTETE Haus und den lokal vertrauten Gründer.
 * `expected.founderId` ist immer der Gründer aus dem eigenen Haus-Stand — nie
 * einer, der mit der Nachricht mitreist. Ein leerer/fehlender erwarteter Gründer
 * lässt die Prüfung fail-closed durchfallen (wir kennen das Haus nicht).
 */
export async function verifySpaceDeath(
  death: SpaceDeath | null | undefined,
  expected: { spaceId: string; founderId: string | undefined },
): Promise<boolean> {
  return houseRolesAsync<boolean>("verifySpaceDeath", { death: T(death), expected: T(expected) }, roleRules);
}

// ── Das Toten-Buch (lokal) ────────────────────────────────────────────────────

/**
 * The book's rules (the core's, `death.rs`): rows under a house id that give
 * no valid record stay as they are, and their house counts as dead; an
 * unreadable book is kept under `__damaged` instead of being overwritten, and
 * every house its text names counts as dead (fail closed). A death that
 * vanishes without a proof would open the lock again — a read error must not.
 */

/**
 * Lese-Zwischenspeicher. {@link isSpaceDead} liegt auf JEDEM ausgehenden
 * Haus-Paket (`sendSpaceSync`) und auf jedem Empfang — es darf darum nicht bei
 * jedem Aufruf die Kern-Frage stellen. Zwischengespeichert wird gegen den ROHEN
 * String aus der Ablage: ändert ihn ein anderer Tab oder ein Schreiben, fällt
 * der Vergleich auf und wir fragen neu. Gelesen wird über `readLocal` — liegt
 * der Stand wegen vollen Speichers nur auf dem Nachhol-Brett, ist DAS das Buch
 * (P16).
 */
let cacheRaw: string | null | undefined;
let cacheDead = new Map<string, boolean>();

/** A writer of the book: its answer; the change event when it wrote, the death event when a house died now. */
function bookAct<R>(op: string, args: Record<string, string | undefined>, spaceId?: string): R {
  const w = houseRolesAct<{ ret: R; saved: boolean; died: boolean }>(op, args);
  if (w.saved) {
    try {
      window.dispatchEvent(new CustomEvent(SPACE_DEATHS_CHANGED_EVENT));
    } catch { /* no window (test/worker) */ }
  }
  if (w.died) {
    try {
      window.dispatchEvent(new CustomEvent(SPACE_DIED_EVENT, { detail: { spaceId } }));
    } catch { /* kein window (Test/Worker) */ }
  }
  return w.ret;
}

/**
 * Ist dieses Haus tot? DIE eine Frage, an der alle Sperren hängen — Senden,
 * Empfangen, Chat, Anruf, Beitritt, Oberfläche. Synchron und billig (s.o.).
 */
export function isSpaceDead(spaceId: string | undefined | null): boolean {
  if (!spaceId) return false;
  const raw = readLocal(SPACE_DEATHS_KEY);
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    cacheDead = new Map();
  }
  let dead = cacheDead.get(spaceId);
  if (dead === undefined) {
    dead = houseRoles<boolean>("isSpaceDead", { spaceId: T(spaceId) });
    cacheDead.set(spaceId, dead);
  }
  return dead;
}

/** 3505: every death this device holds a proof of (for the own devices' pot). */
export function listSpaceDeaths(): SpaceDeath[] {
  return houseRoles<SpaceDeath[]>("listSpaceDeaths", {});
}

/** Der Todesnachweis eines Hauses (zum Weiterreichen), oder null. */
export function getSpaceDeath(spaceId: string | undefined | null): SpaceDeath | null {
  return houseRoles<SpaceDeath | null>("getSpaceDeath", { spaceId: T(spaceId) });
}

/**
 * Trägt einen GEPRÜFTEN Nachweis ein. Idempotent: ein zweiter Nachweis für
 * dasselbe Haus ändert nichts — ein Haus stirbt einmal, und der zuerst
 * eingetragene Nachweis bleibt der maßgebliche (sonst könnte ein später
 * eingespielter, ebenfalls echter Nachweis den Weitertrage-Merker
 * zurücksetzen und bei jedem Start eine neue Runde auslösen).
 *
 * Liefert true, wenn das Haus JETZT neu gestorben ist (der Aufrufer schaltet
 * dann ab und trägt weiter), false, wenn es schon im Buch stand — oder wenn der
 * Eintrag NIRGENDS abgelegt werden konnte (Speicher voll, auch das
 * Nachhol-Brett): dann ist kein Tod verbucht, es feuert kein Ereignis, und der
 * Empfangs-Pfad quittiert nicht (der Absender wiederholt). Wer selbst schließt,
 * prüft danach {@link isSpaceDead}.
 *
 * NICHT gedeckelt, mit Absicht: ein Eintrag entsteht nur für ein Haus, das
 * dieses Gerät kennt, und nur mit der echten Unterschrift von dessen Gründer.
 * Es gibt also keinen Weg, das Buch von außen zu fluten — ein Deckel wäre
 * stattdessen ein Hebel, einen echten Tod wieder herauszudrängen.
 */
export function recordSpaceDeath(death: SpaceDeath): boolean {
  return bookAct<boolean>("recordSpaceDeath", { death: T(death) }, death?.space_id);
}

// ── Die Zustell-Outbox (1213) ─────────────────────────────────────────────────
//
// `forwardedAt` beantwortet „haben wir unsere Runde angestoßen?" — genau einmal
// pro Gerät. Die Outbox darunter beantwortet die andere Frage: „ist sie auch
// angekommen?". Beides muss getrennt bleiben: das Anstoßen darf sich nicht
// wiederholen (sonst startet jeder App-Start eine neue Verteil-Runde), das
// Zustellen dagegen MUSS sich wiederholen, bis es geklappt hat.

/** Wem wir den Tod dieses Hauses noch schulden. */
export function getDeathPending(spaceId: string | undefined | null): string[] {
  return houseRoles<string[]>("getDeathPending", { spaceId: T(spaceId) });
}

/**
 * Liegt überhaupt etwas an? Der Wiederhol-Takt fragt das bei jedem Tick — die
 * Antwort kostet einen Blick ins zwischengespeicherte Buch, keinen Verkehr.
 */
export function hasPendingSpaceDeaths(): boolean {
  return houseRoles<boolean>("hasPendingSpaceDeaths", {});
}

/**
 * 7387: every device some outbox waits for, with the moment (ms) it went into
 * one. The common stall check (`outbox-stall-check.ts`, card 0.80) weighs them
 * beside the rooms' peers.
 */
export function deathWaiting(): { peer: string; waited: number | null }[] {
  return houseRoles<{ peer: string; waited: number | null }[]>("deathWaiting", {});
}

/**
 * 7387: nobody waits for these devices any more (their account is gone, or they
 * were given up after 30 days): they leave every outbox. The death stays in the
 * book, so whoever comes back still gets it as the answer. Returns how many
 * deliveries ended.
 */
export function endDeathDeliveries(devices: readonly string[]): number {
  return devices.length ? bookAct<number>("endDeathDeliveries", { devices: T(devices) }) : 0;
}

// ── The held server teardown (2096) ───────────────────────────────────────────

/** Marks the teardown of a space this device closed as still owed to the server. */
export function setPurgePending(spaceId: string): void {
  bookAct("setPurgePending", { spaceId: T(spaceId) });
}

/** The server confirmed, or the trying ended: nothing more is owed. */
export function clearPurgePending(spaceId: string): void {
  bookAct("clearPurgePending", { spaceId: T(spaceId) });
}

/** Spaces whose teardown the server has not confirmed yet: the tick's work list. */
export function pendingSpacePurges(): string[] {
  return houseRoles<string[]>("pendingSpacePurges", {});
}

/** Is anything owed to the server? One look into the cached book, no traffic. */
export function hasPendingSpacePurges(): boolean {
  return houseRoles<boolean>("hasPendingSpacePurges", {});
}

// ── The founder's row for a close that is not over yet (2096, card 0.1.90) ────

/** Keeps name and list position of a space this device just closed. */
export function rememberClosedSpace(spaceId: string, name: string, listIndex: number): void {
  bookAct("rememberClosedSpace", { spaceId: T(spaceId), name: T(name), listIndex: T(listIndex) });
}

/** 3305: was the close of this space made on this device? */
export function isClosedHere(spaceId: string): boolean {
  return houseRoles<boolean>("isClosedHere", { spaceId: T(spaceId) });
}

/** Hides the row. Stops nothing: the outbox and the owed teardown go on. */
export function hideClosingSpace(spaceId: string): void {
  bookAct("hideClosingSpace", { spaceId: T(spaceId) });
}

export interface ClosingSpace {
  spaceId: string;
  /** `null` for a close made before the name was kept. */
  name: string | null;
  listIndex: number | null;
  /** Some member has not acknowledged yet. The count is deliberately not here (0.1.90, P9). */
  delivering: boolean;
  teardownOwed: boolean;
}

/**
 * The spaces THIS device closed whose close is not over there yet: a member is
 * still in the outbox, or the server teardown is still owed. A row goes by
 * itself once both are done. Hidden rows are left out.
 */
export function closingSpaces(myDeviceId: string | undefined | null): ClosingSpace[] {
  // 3301 (H1): the founder as this Haus knew me (a profile, or the main identity).
  return houseRoles<ClosingSpace[]>("closingSpaces", { myDeviceId: T(myDeviceId) }, {
    hausDeviceId: (spaceId: string) => hausDeviceId(spaceId) ?? null,
  });
}
