/**
 * Was die Verwalter am Kind gesetzt haben — gehalten beim KIND und von dort an
 * jedes Gerät jedes bestätigten Verwalters zurückgemeldet (Deckblatt 1707).
 *
 * DER BEFUND (1707c/1707k). Zwei bestätigte Verwalter desselben Kindes konnten
 * am Server alles gleich (18 von 18), aber keiner SAH, was der andere gesetzt
 * hatte: Kind-Profil, Einstellungen, Kalender-Layer und Kontakt-Freigaben
 * reisten nur zum Kind und höchstens zu den eigenen Geräten. Der zweite
 * Verwalter las die AL-ID statt des Namens und fest verdrahtete Vorgabewerte
 * statt der gesetzten.
 *
 * WARUM DER WEG ÜBER DAS KIND LÄUFT und nicht direkt zwischen den Verwaltern.
 * Das Kind ist der eine Dritte, dem beide Verwalter schon vertrauen, mit dem
 * beide schon verschlüsselt reden und der ohnehin weiß, wer seine Verwalter
 * sind. Ein direkter Weg hätte zwischen den zwei Erwachsenen etwas aufbauen
 * müssen, das es heute nicht gibt: Schlüssel des anderen, seine Geräte-Liste,
 * ein Zeichen, wann er erreichbar ist. Getrennte Eltern sind der Regelfall, und
 * Aras hat über das Kind-Profil entschieden, nicht über eine Verbindung
 * zwischen den Eltern (1707g). Über das Kind erfährt ein Verwalter vom anderen
 * nichts als das, was dieser am Kind gesetzt hat — und das soll er sehen (1707e).
 *
 * WAS DAMIT ZUGLEICH STIMMT: Ein Verwalter sieht beim anderen genau den Stand,
 * den das Kind WIRKLICH übernommen hat — nicht eine Absicht, die unterwegs
 * hängt (**P16**). Hat A etwas gesetzt, während das Kind nicht erreichbar war,
 * steht es bei B, sobald das Kind es hat — und das ist derselbe Moment, ab dem
 * es beim Kind gilt. Die eigenen Geräte von A sehen es sofort (Geräte-Abgleich,
 * `guardian-mirror.ts`).
 *
 * WIDERRUF. Das Kind meldet nur an seine AKTUELLEN Verwalter — die Liste kommt
 * bei jedem Verbinden vom Server (`auth_ok.guardians`, **S17**). Wer als
 * Verwalter entfernt wird, bekommt ab da nichts mehr, und seine eigene App
 * nimmt nichts mehr an: angenommen wird nur für ein Kind, das in der
 * server-gelieferten Kind-Liste steht (`isMyChild`).
 *
 * WAS DAS KIND HIER HÄLT, UND WAS NICHT (**R2**). Ausschließlich, was ein
 * Verwalter geschickt und das Kind nach geprüfter Unterschrift übernommen hat:
 * das Profil, das ein Verwalter gesetzt hat, jede Einstellung, jede Freigabe und
 * jede Rücknahme. Was das Kind selbst tut — sein eigenes Profil bearbeiten,
 * ab 12 einen Kontakt entfernen — steht hier NIE und wird darum auch nie an
 * einen Verwalter gemeldet.
 *
 * KEINE ANZEIGE BEIM ABSENDER (**P9**). Weder der setzende Verwalter noch das
 * Kind erfährt, ob, wann oder auf welchem Gerät ein anderer Verwalter die
 * Rückmeldung bekommen hat. Es gibt keine Quittung; das Kind meldet erneut,
 * wann immer sich etwas ändert, wann immer es sich verbindet und wann immer ein
 * Verwalter-Gerät beim Verbinden fragt.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, getVerwalter, loadIdentity } from "@/app/auth/identity";
import { loadContacts, updateContactDisplayName } from "@/app/auth/contacts";
import { encryptForRecipient, decryptFromSender, isPwcv1Blob } from "@/app/lib/cross-owner-crypto";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { guardianDevicesFor } from "@/app/lib/guardian-relay-crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { localKey } from "@/app/lib/local-store";
import { getChildProfile, getChildPublicKey, isMyChild, loadChildProfiles } from "@/app/lib/guardian-children";
import { adoptReportedChildProfile } from "@/app/lib/child-profile-sync";
import { adoptReportedSetting, mirrorKeyFor, GUARDIAN_MIRROR_UPDATED_EVENT } from "@/app/lib/guardian-mirror";
import { adoptReportedGrant, openReleaseSealCerts, CALL_GRANTS_UPDATED_EVENT } from "@/app/lib/contact-grants";
import { childProfileDeliveryKey, childProfileReportDeliveryKey, contactDeliveryKey, dropSupersededGuardianDelivery, sendChildProfileDelivery, settingDeliveryKey } from "@/app/lib/guardian-delivery-outbox";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { isChildSelfDetermined, loadVerwalterApproved, isChildAccount } from "@/app/lib/child-lock";
import { contactGrantSubject } from "@/app/lib/guardian-grant-ledger";
import { loadGuardianQuietHours } from "@/app/lib/quiet-hours";
import { loadVisibleSpaceIds } from "@/app/lib/calendar-proposals";
import { currentGuardianRewardSetting, guardianRewardPayload } from "@/app/lib/task-rewards";
import type { ReleaseAnswer } from "@/app/lib/release-answer";
import { actCard, cardsReady, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

/** Was dieses Kind-Gerät von seinen Verwaltern übernommen hat. */
export const CHILD_GUARDIAN_STATE_KEY = localKey("aregoland_child_guardian_state", {
  travels: "guardian",
  how: "Jedes Gerät des Kindes bekommt die Verwalter-Zustellungen selbst und hält hier fest, was es davon übernommen hat.",
});

// 3900am: the state's rules — its shape, newest wins per entry with the clamp
// on future stamps, the legacy move's merge, the report's signed body and its
// sealed plaintext, the admission of an opened report and the plan of adopting
// it, the legacy profile report — are the core's (card 2, part
// `guardianState`). The timers, the recipients and their keys, sealing and
// opening, the relay and carrying the adoption out stay here.
function stateAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianState: question });
}
function stateAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { guardianState: action });
}

export interface ChildGuardianState {
  profile?: { data: Record<string, unknown>; at: string };
  settings: Record<string, { payload: string; at: string }>;
  contacts: Record<string, { granted: boolean; at: string; name?: string; publicKeyJwk?: JsonWebKey; answer?: ReleaseAnswer; askedAt?: number }>;
  // Until 3791 a report also carried `calendarSubs` (the guardian-approved
  // calendar subscriptions). There are none any more; an older report that
  // still carries the field is read without it.
}

/** Der Wire-Typ der Rückmeldung und der der Nachfrage. */
export const CHILD_GUARDIAN_STATE_TYPE = "child_guardian_state";
export const GUARDIAN_PULL_CHILD_STATE_TYPE = "guardian_pull_child_state";

// ── Kind-Seite: festhalten ───────────────────────────────────────────────────

export function loadChildGuardianState(): ChildGuardianState {
  return JSON.parse(stateAsk<string>({ q: "state" })) as ChildGuardianState;
}

/**
 * Ist ein ankommendes Verwalter-Profil älter als das, was dieses Kind schon hat?
 * Dann wird es nicht übernommen: haben zwei Verwalter kurz nacheinander
 * geändert und kommt das ältere zuletzt an, bliebe sonst beim Kind das ältere
 * stehen, während beide Verwalter das neuere sehen.
 */
export function isGuardianProfileOutdated(at: string): boolean {
  return stateAsk<boolean>({ q: "outdated", at: String(at ?? "") });
}

/**
 * Ein übernommenes Verwalter-Profil festhalten und melden. `true`, wenn der
 * Stand danach dasteht — abgelegt oder schon von einem neueren überholt.
 */
export function recordGuardianProfile(profile: Record<string, unknown>, at: string): boolean {
  if (typeof at !== "string") return false;
  const out = stateAct<{ ok: boolean; send: boolean }>({ op: "recordProfile", profile: JSON.stringify(profile ?? {}), at });
  if (out.send) scheduleChildGuardianStateSend("change");
  return out.ok;
}

/** Hält dieses Kind-Gerät schon ein Profil, das ein Verwalter gesetzt hat? */
export function holdsGuardianProfile(): boolean {
  return stateAsk<boolean>({ q: "holds" });
}

/** Eine übernommene Verwalter-Einstellung (Klartext) festhalten und melden. */
export function recordGuardianSetting(kategorie: string, payload: string, at: string): void {
  if (!kategorie || typeof payload !== "string" || typeof at !== "string") return;
  if (stateAct<{ send: boolean }>({ op: "recordSetting", kategorie: String(kategorie), payload, at }).send) scheduleChildGuardianStateSend("change");
}

/** Eine übernommene Freigabe oder Rücknahme festhalten und melden. */
export function recordGuardianContact(
  contactId: string,
  granted: boolean,
  at: string,
  /** `fresh` (6682): the contact is new on this device — an earlier answer of the person counts no more. */
  extra: { name?: string; publicKeyJwk?: JsonWebKey | null; fresh?: boolean } = {},
): void {
  if (!contactId || typeof at !== "string") return;
  const out = stateAct<{ send: boolean }>({
    op: "recordContact", contact: String(contactId), granted: granted === true, at,
    ...(extra.name ? { name: String(extra.name) } : {}),
    ...(extra.publicKeyJwk ? { jwk: JSON.stringify(extra.publicKeyJwk) } : {}),
    ...(extra.fresh ? { fresh: true } : {}),
  });
  if (out.send) scheduleChildGuardianStateSend("change");
}

/** Das Kind ist eigenständig geworden — es gibt niemanden mehr, an den gemeldet wird. */
export function clearChildGuardianState(): void {
  stateAct({ op: "clear" });
}

// ── Kind-Seite: Umzug des Bestands von vor 1707 ──────────────────────────────

export const CHILD_GUARDIAN_STATE_MIGRATED_KEY = localKey("aregoland_child_guardian_state_migrated", {
  stays: "marker",
  why: "Einmal-Umzug: was Verwalter vor 1707 gesetzt hatten, steht im Verwalter-Stand dieses Geräts.",
});

/**
 * Was ein Verwalter VOR 1707 gesetzt hat, stand nirgends als Verwalter-Stand —
 * ohne Umzug sähe der zweite Verwalter es erst, wenn jemand es erneut setzt
 * (**S15**). Die Quelle ist dieses Kind-Gerät selbst, nicht ein Verwalter: ein
 * Verwalter-Gerät hält womöglich einen alten Wert, und ihn neu zuzustellen
 * überschriebe beim Kind, was ein anderer Verwalter inzwischen gesetzt hat.
 *
 * Übernommen wird nur, was nachweislich von einem Verwalter kam:
 *  - EINSTELLUNGEN, zu denen ein Verwalter-Merker steht (`guardian-locks.ts`,
 *    geschrieben nur bei einer echten Übernahme), mit dem Wert, der hier gilt,
 *    und dem Zeitpunkt des Merkers;
 *  - FREIGABEN, die als vom Verwalter genehmigt markiert sind und deren
 *    Kontakt noch da ist, mit dem Zeitpunkt aus dem Stand-Merker
 *    (`guardian-grant-ledger.ts`).
 * Das PROFIL nicht: im Bestand ist nicht zu unterscheiden, was ein Verwalter
 * gesetzt und was das Kind selbst geändert hat (**R2**). Es steht beim
 * zweiten Verwalter, sobald ein Verwalter das Profil wieder speichert.
 *
 * Ab 12 gilt keine Verwalter-Vorgabe mehr — dort gibt es nichts umzuziehen.
 */
export function migrateLegacyGuardianState(): void {
  const facts = { child: isChildAccount(), guardians: getVerwalter().length, selfDetermined: isChildSelfDetermined() };
  const needs = stateAsk<{ skip?: string; settings?: { kategorie: string; at: string }[] }>({ q: "migrateNeeds", ...facts });
  if (needs.skip === "done" || needs.skip === "none") return;
  const settings: Record<string, string | null> = {};
  const contacts: Array<Record<string, unknown>> = [];
  if (needs.skip !== "self") {
    for (const n of needs.settings ?? []) settings[n.kategorie] = legacySettingPayload(n.kategorie, n.at);
    contacts.push(...legacyContacts());
  }
  stateAct({ op: "migrate", ...facts, settings, contacts: JSON.stringify(contacts) });
}

/** The approvals that move: only those whose contact is still there, with what is known of it. */
export function legacyContacts(): Array<Record<string, unknown>> {
  // 4456ar: which approvals move is the core's; the web reads the approvals, the contacts and each subject.
  const approved = loadVerwalterApproved().map(String);
  const subjects = Object.fromEntries(approved.map((id) => [id, contactGrantSubject(id)]));
  return JSON.parse(stateAsk<string>({ q: "legacyContacts", approved, contacts: JSON.stringify(loadContacts()), subjects })) as Array<Record<string, unknown>>;
}

/** Der Wert einer Kategorie, wie er hier gilt — in der Form, in der er zugestellt wird. */
export function legacySettingPayload(kategorie: string, at: string): string | null {
  // 4456ar: the value per category is the core's; it asks for what other parts hold.
  const facts: Record<string, unknown> = {};
  for (;;) {
    const out = stateAsk<{ value?: string | null; ask?: string }>({ q: "legacyPayload", kategorie: String(kategorie), at: String(at), ...facts });
    if (!out.ask) return out.value ?? null;
    // 2944q: only with a lock record, i.e. a guardian really set it here.
    if (out.ask === "rewards") facts.rewards = guardianRewardPayload(currentGuardianRewardSetting());
    else if (out.ask === "quiet") facts.quiet = JSON.stringify(loadGuardianQuietHours());
    else if (out.ask === "visible") facts.visible = loadVisibleSpaceIds() ?? null;
    else return null;
  }
}

// ── Kind-Seite: melden ───────────────────────────────────────────────────────

// 4456ar: the two waits are the core's (`guardianState`, q `schedule`): changes
// are coalesced (1.5 s); a report NOT from a change (connect, pull) keeps a
// minimum gap (30 s) — the pull comes over the open relay, and without the gap
// the child device could be made to send all the time from outside. A pull in
// the gap is not lost: it is served at the end of the gap.

let sendTimer: ReturnType<typeof setTimeout> | null = null;
let lastSentAt = 0;
/** Eine Nachfrage wartet mit — dann geht auch ein leerer Stand hinaus. */
let pullPending = false;

/**
 * When a send goes: a change is coalesced (it re-arms a waiting send), a
 * connect or pull keeps one that waits and else waits out the minimum gap
 * since the last send. `ignore` = a send already waits for it.
 */
export function sendSchedule(reason: "change" | "connect" | "pull", armed: boolean, lastSent: number, now: number): { ignore: boolean; wait: number } {
  const out = stateAsk<{ ignore: boolean; wait: number }>({ q: "schedule", reason: String(reason), armed, last: lastSent, now });
  return { ignore: out.ignore, wait: out.wait };
}

export function scheduleChildGuardianStateSend(reason: "change" | "connect" | "pull"): void {
  if (typeof window === "undefined") return;
  if (reason === "pull") pullPending = true;
  const plan = sendSchedule(reason, !!sendTimer, lastSentAt, Date.now());
  if (plan.ignore) return;
  if (sendTimer) clearTimeout(sendTimer);
  const wait = plan.wait;
  sendTimer = setTimeout(() => {
    sendTimer = null;
    const answerEmpty = pullPending;
    pullPending = false;
    void sendChildGuardianState({ answerEmpty });
  }, wait);
}

export interface GuardianRecipient { deviceId: string; jwk: JsonWebKey }

/**
 * Die Verwalter-Geräte, an die gemeldet wird: die verankerten Verwalter selbst
 * und die BELEGTEN weiteren Geräte aus ihrer geteilten Geräte-Liste. Eine
 * unbelegte Liste zählt nicht — sie ist eine Behauptung, und hier geht der Name
 * des Kindes hinaus (1561e). Jeder Schlüssel muss sich selbst auf seine Kennung
 * zertifizieren. Ein Zweitgerät, das hier fehlt, bekommt den Stand trotzdem:
 * vom Verwalter-Gerät, das ihn bekam, über den eigenen Geräte-Abgleich.
 */
export async function childGuardianStateRecipients(): Promise<GuardianRecipient[]> {
  return guardianDevicesFor<GuardianRecipient[]>("state"); // 4456ap: the core's one answer
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Den gehaltenen Stand an jedes Verwalter-Gerät melden: unterschrieben mit dem
 * Schlüssel dieses Kind-Geräts, verschlossen je Empfänger. Gibt zurück, an wie
 * viele Geräte etwas hinausging.
 *
 * Ohne gehaltenen Stand geht nichts hinaus — außer auf eine Nachfrage
 * (`answerEmpty`). Die leere Antwort ist die, an der ein Verwalter-Gerät
 * erkennt, dass sein Bestands-Profil hier nie als Verwalter-Stand angekommen
 * ist, und es nachreicht (`resendLegacyProfileForReport`). Ohne sie bliebe ein
 * Kind, für das vor dem Umbau nur das Profil gepflegt war, für immer stumm.
 */
/** Who may report at all: a child account with its own id and an anchored guardian. */
export function stateSendOpen(child: string, isChild: boolean, guardians: number): boolean {
  return stateAsk<boolean>({ q: "open", child: String(child ?? ""), isChild, guardians });
}

/** An empty state goes only as the answer to a pull. */
export function stateSendEmptyStop(child: string, answerEmpty: boolean): boolean {
  return stateAsk<boolean>({ q: "emptyStop", child: String(child), answerEmpty });
}

export async function sendChildGuardianState(opts: { answerEmpty?: boolean } = {}): Promise<number> {
  const identity = loadIdentity();
  if (!identity?.deviceId || !stateSendOpen(identity.deviceId, isChildAccount(), getVerwalter().length)) return 0;
  // 3897ad: the legacy reward value is read from card 5's settings, in the cards module.
  if (!cardsReady()) await whenCards();
  migrateLegacyGuardianState();
  if (stateSendEmptyStop(identity.deviceId, opts.answerEmpty === true)) return 0;
  const recipients = await childGuardianStateRecipients();
  if (!recipients.length) return 0;
  lastSentAt = Date.now();
  const sentAt = new Date().toISOString();
  const { body, data } = stateAsk<{ body: string; data: string }>({ q: "body", child: identity.deviceId, sentAt });
  let sig: string;
  try {
    sig = await signData(getSigningKey(identity), data);
  } catch {
    return 0;
  }
  const sealedPlain = new TextEncoder().encode(stateAsk<string>({ q: "sealed", body, sig, ...(identity.publicKeyJwk ? { jwk: JSON.stringify(identity.publicKeyJwk) } : {}) }));
  let sent = 0;
  for (const r of recipients) {
    try {
      const blob = await encryptForRecipient(r.deviceId, r.jwk, sealedPlain.buffer.slice(0) as ArrayBuffer);
      const sealed = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
      relayToInbox(r.deviceId, { type: CHILD_GUARDIAN_STATE_TYPE, child_id: identity.deviceId, sealed });
      sent++;
    } catch { /* dieses Gerät bekommt nichts — die übrigen trotzdem */ }
  }
  return sent;
}

/**
 * Kind-Seite: ein Verwalter-Gerät fragt beim Verbinden nach. Der Rahmen trägt
 * nichts, was geglaubt werden müsste — er stößt nur an, dass DIESES Gerät
 * seinen Stand an seine EIGENEN, verankerten Verwalter meldet, im Abstand.
 */
export function handleGuardianPullChildState(msg: { child_id?: unknown }): void {
  const identity = loadIdentity();
  if (!pullAnswered(msg?.child_id, String(identity?.deviceId ?? ""), isChildAccount())) return;
  scheduleChildGuardianStateSend("pull");
}

/** A guardian's pull is answered only for THIS child device, from a child account. */
export function pullAnswered(childId: unknown, me: string, isChild: boolean): boolean {
  return stateAsk<boolean>({ q: "pullAnswered", childId: childId ?? null, me: String(me), isChild });
}

// ── Verwalter-Seite: nachfragen ──────────────────────────────────────────────

const pulledConnections = new WeakSet<object>();

/**
 * Verwalter-Seite, beim Verbinden: jedes Gerät jedes eigenen Kindes fragt nach
 * seinem Stand. Deckt, was ein Verwalter verpasst hat, während er nicht
 * erreichbar war — und den frisch hinzugekommenen Verwalter, der noch gar
 * nichts hat.
 *
 * 1824i — EINMAL JE LEITUNG, NICHT EINMAL JE MINUTE. Hier stand `PULL_GAP_MS =
 * 60_000`, eine Uhr auf der Wanduhr: Wer innerhalb einer Minute zurückkam,
 * fragte nicht nach — und meldete sich damit auch beim Kind nicht an. Gemessen
 * (1824h): genau dann blieb eine wartende Kinderschutz-Meldung liegen, bis das
 * Kind zufällig neu verband, bei stehender Leitung also womöglich stundenlang.
 * Die Frage gehört an die LEITUNG, denn genau die ist der Anlass: eine neue
 * Verbindung heißt „ich war weg". Doppelte `auth_ok` auf derselben Leitung
 * fragen nur einmal; wie oft eine neue Leitung entstehen kann, begrenzt die
 * Wiederverbindungs-Treppe (1, 2, 5, 15, 60 s), nicht eine Zahl hier.
 *
 * `connection` ist irgendein Gegenstand, der für diese eine Leitung steht (die
 * WebSocket selbst). Der Vorrat ist schwach: geht die Leitung, geht der Eintrag.
 *
 * Die `pull_id` würfelt je Anmeldung EINE Kennung. Der Rahmen reist über
 * `relayToInbox` und kommt bis zu viermal an; das Kind erkennt daran die
 * Wiederholung und läuft nur einmal los (`noteGuardianReturned`).
 */
export function pullChildGuardianStates(connection: object): void {
  if (pulledConnections.has(connection)) return;
  const ids = pullTargets();
  if (!ids.length) return;
  pulledConnections.add(connection);
  const pullId = neuePullKennung();
  for (const childId of ids) {
    // 6682: beside the question, never believed as such — each certificate proves itself against its person's key.
    const certs = openReleaseSealCerts(childId);
    relayToInbox(childId, { ...pullFrame(childId, pullId), ...(Object.keys(certs).length ? { contact_seal_certs: certs } : {}) });
  }
}

/** Every linked child device, once. */
export function pullTargets(): string[] {
  return stateAsk<string[]>({ q: "pullTargets" });
}

/** The pull as it travels. */
export function pullFrame(childId: string, pullId: string): Record<string, unknown> {
  return JSON.parse(stateAsk<string>({ q: "pullFrame", child: String(childId), pullId: String(pullId) })) as Record<string, unknown>;
}

/** Eine Kennung je Anmeldung — nur zum Auseinanderhalten, kein Geheimnis. */
function neuePullKennung(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Verwalter-Seite: annehmen ────────────────────────────────────────────────

/** Warum eine Rückmeldung angenommen oder verworfen wurde — fürs Protokoll dieses Geräts. */
export type ChildStateAdmission = "ok" | "not-my-child" | "unreadable" | "no-key" | "bad-signature";

/**
 * Öffnet und prüft eine Rückmeldung. Angenommen wird nur, was
 *  - für ein Kind in MEINER server-gelieferten Kind-Liste ist,
 *  - sich mit meinem Schlüssel öffnen lässt (PWCv1 — das allein beweist nichts),
 *  - von genau diesem Kind-Gerät unterschrieben ist: der Schlüssel muss der
 *    bekannte des Kindes sein oder sich selbst auf die Kind-Kennung
 *    zertifizieren, und die Kennung im Unterschriebenen muss die im Rahmen sein.
 */
export async function openChildGuardianState(msg: { child_id?: unknown; sealed?: unknown }): Promise<
  { ok: true; childId: string; state: ChildGuardianState } | { ok: false; reason: ChildStateAdmission }
> {
  const childId = typeof msg?.child_id === "string" ? msg.child_id : "";
  if (!childId || !isMyChild(childId)) return { ok: false, reason: "not-my-child" };
  const identity = loadIdentity();
  // 2952: auf einem Keystore-Gerät öffnet der Siegel-Schlüssel.
  const openingKey = getOpeningKey(identity);
  if (!identity || !openingKey || typeof msg.sealed !== "string") return { ok: false, reason: "unreadable" };
  let outer: string;
  try {
    const bytes = base64ToBytes(msg.sealed);
    if (!isPwcv1Blob(bytes)) return { ok: false, reason: "unreadable" };
    const plain = await decryptFromSender(openingKey, identity.deviceId, new Blob([bytes]));
    outer = new TextDecoder().decode(plain);
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  const known = getChildPublicKey(childId);
  const out = stateAsk<{ reason?: ChildStateAdmission; state?: string }>({ q: "admit", child: childId, outer, ...(known ? { known: JSON.stringify(known) } : {}) });
  if (out.reason || out.state === undefined) return { ok: false, reason: out.reason ?? "unreadable" };
  return { ok: true, childId, state: JSON.parse(out.state) as ChildGuardianState };
}

/** Die geöffnete Rückmeldung in die eigenen Ablagen übernehmen. */
export function adoptChildGuardianState(childId: string, state: ChildGuardianState): void {
  let mirrorChanged = false;
  let grantsChanged = false;
  const plan = stateAsk<{
    profile: { data: string; at: string; name: string } | null;
    settings: { kategorie: string; payload: string; at: string }[];
    contacts: { contactId: string; granted: boolean; at: string; name?: string; jwk?: string; answer?: ReleaseAnswer; askedAt?: number }[];
  }>({ q: "adoptPlan", child: String(childId), state: JSON.stringify(state) });

  if (plan.profile) {
    const p = plan.profile;
    // Die unterschriebene Meldung belegt, dass dieses Kind-Gerät das Profil vom
    // Zeitpunkt `at` hält — eine gehaltene Zustellung, die nicht neuer ist, ist
    // angekommen. So hängt „wartet noch" nicht allein an der Quittung.
    dropSupersededGuardianDelivery(childId, childProfileDeliveryKey(childId), p.at);
    dropSupersededGuardianDelivery(childId, childProfileReportDeliveryKey(childId), p.at);
    const storeKey = mirrorKeyFor(loadChildProfiles(), childId);
    if (adoptReportedChildProfile(childId, { ...(JSON.parse(p.data) as Record<string, unknown>), updatedAt: p.at }, storeKey)) {
      // Das Kind steht auch als Kontakt in der Menschen-Liste — dort denselben
      // Namen, wie beim setzenden Verwalter (448ay).
      if (p.name) updateContactDisplayName(childId, p.name);
      window.dispatchEvent(new Event("aregoland-child-profile-updated"));
    }
  }

  for (const e of plan.settings) {
    if (adoptReportedSetting(childId, e.kategorie, e.payload, e.at)) mirrorChanged = true;
    // Was das Kind für diese Kategorie schon Neueres hat, muss dieses Gerät ihm
    // nicht mehr zustellen — sonst stellt es einen überholten Stand endlos zu.
    dropSupersededGuardianDelivery(childId, settingDeliveryKey(e.kategorie), e.at);
  }

  for (const e of plan.contacts) {
    const changed = adoptReportedGrant({
      childId,
      contactId: e.contactId,
      granted: e.granted,
      atMs: Date.parse(e.at),
      contactDisplayName: e.name,
      contactPublicKeyJwk: e.jwk === undefined ? undefined : (JSON.parse(e.jwk) as JsonWebKey),
      ...(e.answer ? { answer: e.answer } : {}),
      ...(e.askedAt ? { askedAt: e.askedAt } : {}),
    });
    if (changed) grantsChanged = true;
    dropSupersededGuardianDelivery(childId, contactDeliveryKey(e.contactId), e.at);
  }

  if (mirrorChanged) window.dispatchEvent(new Event(GUARDIAN_MIRROR_UPDATED_EVENT));
  if (grantsChanged) window.dispatchEvent(new Event(CALL_GRANTS_UPDATED_EVENT));

  if (!plan.profile) void resendLegacyProfileForReport(childId);
}

/**
 * Verwalter-Seite: das Bestands-Profil nachreichen (**S15**).
 *
 * Meldet ein Kind-Gerät einen Stand OHNE Profil, hält es kein einziges, das ein
 * Verwalter seit dem Umbau gesetzt hat. Liegt HIER eins, ist es eines von vor
 * dem Umbau — beim setzenden Verwalter sichtbar, bei den anderen nirgends. Dieses
 * Gerät reicht es dem Kind einmal nach, damit das Kind es festhält und meldet.
 *
 * Warum von hier und nicht vom Kind aus dessen eigenem Profil: im Profil des
 * Kindes steht auch, was es selbst gesetzt hat (Bild, Status, Adressen), und das
 * geht keinen Verwalter an (**R2**). Im Profil-Speicher eines Verwalters steht nur,
 * was ohnehin bei einem Verwalter angekommen ist — gesetzt von einem Verwalter
 * oder vom Kind ausdrücklich an seine Verwalter geschickt.
 *
 * Das Kind nimmt es nur als MELDUNG an (`reportOnly` im verschlossenen Profil,
 * nicht im Rahmen — umlegen kann es niemand): es hält es fest, wenn es noch kein
 * Verwalter-Profil hält, und fasst sein eigenes Profil NICHT an. Was der
 * Verwalter damals gesetzt hat, hat es übernommen, als es ankam; wartet eine
 * echte Zustellung noch, wird hier nichts nachgereicht, sie trägt es selbst.
 *
 * Den Setz-Zeitpunkt trägt der Eintrag (`updatedAt`); fehlt er, gilt der früheste
 * denkbare — jede Änderung eines Verwalters seit dem Umbau schlägt ihn.
 */
/** 1707: only a linked child under 12 gets the report — its row's group and AL-ID, or `null`. */
export function legacyResendRow(childId: string): { groupId: string | null; alId: string | null } | null {
  const out = stateAsk<{ groupId: string | null; alId: string | null } | null>({ q: "resendRow", child: String(childId) });
  return out === null ? null : { groupId: out.groupId, alId: out.alId };
}

/** 1707: a real profile delivery (or a report) still waits — it carries the profile itself. */
export function legacyResendHeld(childId: string): boolean {
  return stateAsk<boolean>({ q: "resendHeld", child: String(childId) });
}

export async function resendLegacyProfileForReport(childId: string): Promise<boolean> {
  const row = legacyResendRow(childId);
  if (!row) return false;
  const stored = getChildProfile(childId, { groupId: row.groupId, alId: row.alId });
  if (!stored) return false;
  const report = stateAsk<{ body: string; at: string } | null>({ q: "reportBody", stored: JSON.stringify(stored) });
  if (!report) return false;
  if (legacyResendHeld(childId)) return false;
  const identity = loadIdentity();
  const childKey = getChildPublicKey(childId);
  if (!identity?.deviceId || !childKey) return false;
  const at = report.at;
  let encrypted: string;
  try {
    encrypted = await encryptGuardianSettingPayload(childId, childKey, report.body);
  } catch {
    return false;
  }
  return sendChildProfileDelivery({ childId, from: identity.deviceId, encryptedProfile: encrypted, updatedAt: at, report: true });
}

/** Verwalter-Seite: der Inbox-Zweig. Still bei jeder Absage (**S10**). */
export async function handleChildGuardianState(msg: { child_id?: unknown; sealed?: unknown }): Promise<void> {
  const opened = await openChildGuardianState(msg);
  if (!opened.ok) {
    console.warn("[1707] child_guardian_state nicht übernommen —", opened.reason);
    return;
  }
  adoptChildGuardianState(opened.childId, opened.state);
}
