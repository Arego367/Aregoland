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

import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getSigningKey, getVerwalter, loadIdentity } from "@/app/auth/identity";
import { loadContacts, updateContactDisplayName } from "@/app/auth/contacts";
import { encryptForRecipient, decryptFromSender, isPwcv1Blob } from "@/app/lib/cross-owner-crypto";
import { getLearnedIdentityKey, isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { getAttestedContactDevices } from "@/app/lib/contact-device-rosters";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { readLocal, writeLocal, dropLocal, localKey } from "@/app/lib/local-store";
import { getChildProfile, getChildPublicKey, isMyChild, loadChildProfiles, loadLinkedChildren } from "@/app/lib/guardian-children";
import { adoptReportedChildProfile } from "@/app/lib/child-profile-sync";
import { adoptReportedSetting, mirrorKeyFor, GUARDIAN_MIRROR_UPDATED_EVENT } from "@/app/lib/guardian-mirror";
import { adoptReportedGrant, CALL_GRANTS_UPDATED_EVENT } from "@/app/lib/contact-grants";
import { childProfileDeliveryKey, childProfileReportDeliveryKey, contactDeliveryKey, dropSupersededGuardianDelivery, loadGuardianDeliveries, sendChildProfileDelivery, settingDeliveryKey } from "@/app/lib/guardian-delivery-outbox";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { CHILD_ALLOW_LINKS_KEY, CHILD_CALL_VOTES_KEY, CHILD_ROOM_LIKES_KEY, CHILD_SPACE_SEARCH_KEY, CHILD_STRANGERS_KEY, CHILD_WORLD_MODE_KEY, isChildSelfDetermined, loadVerwalterApproved, isChildAccount } from "@/app/lib/child-lock";
import { GUARDIAN_LOCKS_KEY } from "@/app/lib/guardian-locks";
import { GUARDIAN_GRANT_LEDGER_KEY, contactGrantSubject } from "@/app/lib/guardian-grant-ledger";
import { loadGuardianQuietHours } from "@/app/lib/quiet-hours";
import { loadVisibleSpaceIds } from "@/app/lib/calendar-proposals";
import { guardianApprovedSubscriptions, isChildCalendarSubscribeBlocked } from "@/app/lib/calendar-subscriptions";
import { adoptReportedCalendarSubs } from "@/app/lib/guardian-child-calendar-subs";
import { currentGuardianRewardSetting, guardianRewardPayload } from "@/app/lib/task-rewards";

/** Was dieses Kind-Gerät von seinen Verwaltern übernommen hat. */
export const CHILD_GUARDIAN_STATE_KEY = localKey("aregoland_child_guardian_state", {
  travels: "guardian",
  how: "Jedes Gerät des Kindes bekommt die Verwalter-Zustellungen selbst und hält hier fest, was es davon übernommen hat.",
});

/** Die Profil-Felder, die ein Verwalter setzt — und nur die. */
const PROFILE_FIELDS = [
  "firstName", "lastName", "nickname", "status", "addresses", "socialLinks", "contactEntries", "avatarBase64",
] as const;

export interface ChildGuardianState {
  profile?: { data: Record<string, unknown>; at: string };
  settings: Record<string, { payload: string; at: string }>;
  contacts: Record<string, { granted: boolean; at: string; name?: string; publicKeyJwk?: JsonWebKey }>;
  /**
   * 2944c #20: the calendar subscriptions a guardian approved, as this device
   * holds them NOW — never kept in the stored state, filled in at send time
   * (`guardianApprovedSubscriptions`). `at` is the send time: a replayed older
   * report does not bring a revoked one back. A report WITHOUT this field comes
   * from a device that does not know the revoke (see guardian-child-calendar-subs.ts).
   */
  calendarSubs?: { at: string; subs: Array<{ spaceId: string; spaceName: string; at: string }> };
}

/** Domänen-Trenner der Kind-Unterschrift — mit keiner anderen verwechselbar. */
const STATE_DOMAIN = "aregoland-child-guardian-state:v1:";
/** Der Wire-Typ der Rückmeldung und der der Nachfrage. */
export const CHILD_GUARDIAN_STATE_TYPE = "child_guardian_state";
export const GUARDIAN_PULL_CHILD_STATE_TYPE = "guardian_pull_child_state";

/**
 * 2943 D14: a stamp is never later than now + {@link FUTURE_SKEW_MS}. A
 * future-dated `at` (a guardian device with a wrong clock, or a co-guardian
 * on purpose) would otherwise win every LWW comparison and freeze this value
 * against all later real changes; clamped, it holds at most for the skew.
 */
const FUTURE_SKEW_MS = 5 * 60_000;

function tsMs(iso: string | undefined): number {
  const n = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(n) ? Math.min(n, Date.now() + FUTURE_SKEW_MS) : 0;
}

function validIso(iso: unknown): iso is string {
  return typeof iso === "string" && Number.isFinite(Date.parse(iso));
}

// ── Kind-Seite: festhalten ───────────────────────────────────────────────────

export function loadChildGuardianState(): ChildGuardianState {
  try {
    const parsed = JSON.parse(readLocal(CHILD_GUARDIAN_STATE_KEY) ?? "{}");
    if (parsed && typeof parsed === "object") {
      return {
        profile: parsed.profile && typeof parsed.profile === "object" ? parsed.profile : undefined,
        settings: parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {},
        contacts: parsed.contacts && typeof parsed.contacts === "object" ? parsed.contacts : {},
      };
    }
  } catch { /* unlesbar → leer */ }
  return { settings: {}, contacts: {} };
}

function saveState(state: ChildGuardianState): boolean {
  return writeLocal(CHILD_GUARDIAN_STATE_KEY, JSON.stringify(state));
}

function isEmpty(state: ChildGuardianState): boolean {
  return !state.profile && Object.keys(state.settings).length === 0 && Object.keys(state.contacts).length === 0;
}

/**
 * Ist ein ankommendes Verwalter-Profil älter als das, was dieses Kind schon hat?
 * Dann wird es nicht übernommen: haben zwei Verwalter kurz nacheinander
 * geändert und kommt das ältere zuletzt an, bliebe sonst beim Kind das ältere
 * stehen, während beide Verwalter das neuere sehen.
 */
export function isGuardianProfileOutdated(at: string): boolean {
  const held = loadChildGuardianState().profile;
  return !!held && tsMs(held.at) > tsMs(at);
}

/**
 * Ein übernommenes Verwalter-Profil festhalten und melden. `true`, wenn der
 * Stand danach dasteht — abgelegt oder schon von einem neueren überholt.
 */
export function recordGuardianProfile(profile: Record<string, unknown>, at: string): boolean {
  if (!validIso(at)) return false;
  const state = loadChildGuardianState();
  if (state.profile && tsMs(state.profile.at) > tsMs(at)) return true;
  const data: Record<string, unknown> = {};
  for (const field of PROFILE_FIELDS) {
    if (profile[field] !== undefined) data[field] = profile[field];
  }
  state.profile = { data, at };
  if (!saveState(state)) return false;
  scheduleChildGuardianStateSend("change");
  return true;
}

/** Hält dieses Kind-Gerät schon ein Profil, das ein Verwalter gesetzt hat? */
export function holdsGuardianProfile(): boolean {
  return !!loadChildGuardianState().profile;
}

/** Eine übernommene Verwalter-Einstellung (Klartext) festhalten und melden. */
export function recordGuardianSetting(kategorie: string, payload: string, at: string): void {
  if (!kategorie || typeof payload !== "string" || !validIso(at)) return;
  const state = loadChildGuardianState();
  const held = state.settings[kategorie];
  if (held && tsMs(held.at) > tsMs(at)) return;
  if (held && held.at === at && held.payload === payload) return;
  state.settings[kategorie] = { payload, at };
  if (saveState(state)) scheduleChildGuardianStateSend("change");
}

/** Eine übernommene Freigabe oder Rücknahme festhalten und melden. */
export function recordGuardianContact(
  contactId: string,
  granted: boolean,
  at: string,
  extra: { name?: string; publicKeyJwk?: JsonWebKey | null } = {},
): void {
  if (!contactId || !validIso(at)) return;
  const state = loadChildGuardianState();
  const held = state.contacts[contactId];
  if (held && tsMs(held.at) > tsMs(at)) return;
  state.contacts[contactId] = granted
    ? { granted, at, ...(extra.name ? { name: extra.name } : {}), ...(extra.publicKeyJwk ? { publicKeyJwk: extra.publicKeyJwk } : {}) }
    : { granted, at };
  if (saveState(state)) scheduleChildGuardianStateSend("change");
}

/** Das Kind ist eigenständig geworden — es gibt niemanden mehr, an den gemeldet wird. */
export function clearChildGuardianState(): void {
  dropLocal(CHILD_GUARDIAN_STATE_KEY);
}

// ── Kind-Seite: Umzug des Bestands von vor 1707 ──────────────────────────────

const MIGRATED_KEY = localKey("aregoland_child_guardian_state_migrated", {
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
  if (readLocal(MIGRATED_KEY)) return;
  if (!isChildAccount() || getVerwalter().length === 0) return;
  if (isChildSelfDetermined()) { writeLocal(MIGRATED_KEY, "1"); return; }
  const state = loadChildGuardianState();

  let locks: Record<string, { at?: unknown }> = {};
  try { locks = JSON.parse(readLocal(GUARDIAN_LOCKS_KEY) ?? "{}") ?? {}; } catch { locks = {}; }
  for (const [kategorie, rec] of Object.entries(locks)) {
    if (state.settings[kategorie] || !rec || !validIso(rec.at)) continue;
    const payload = legacySettingPayload(kategorie, rec.at);
    if (payload !== null) state.settings[kategorie] = { payload, at: rec.at };
  }

  let ledger: Record<string, unknown> = {};
  try { ledger = JSON.parse(readLocal(GUARDIAN_GRANT_LEDGER_KEY) ?? "{}") ?? {}; } catch { ledger = {}; }
  const contacts = loadContacts();
  for (const contactId of loadVerwalterApproved()) {
    if (state.contacts[contactId]) continue;
    const contact = contacts.find((c) => c.deviceId === contactId);
    const ms = ledger[contactGrantSubject(contactId)];
    if (!contact || typeof ms !== "number" || !Number.isFinite(ms)) continue;
    state.contacts[contactId] = {
      granted: true,
      at: new Date(ms).toISOString(),
      ...(contact.displayName ? { name: contact.displayName } : {}),
      ...(contact.publicKeyJwk ? { publicKeyJwk: contact.publicKeyJwk } : {}),
    };
  }

  if (saveState(state)) writeLocal(MIGRATED_KEY, "1");
}

/** Der Wert einer Kategorie, wie er hier gilt — in der Form, in der er zugestellt wird. */
function legacySettingPayload(kategorie: string, at: string): string | null {
  const raw = (key: string) => localStorage.getItem(key);
  switch (kategorie) {
    case "language": return raw("aregoland_language") || null;
    case "start_screen": return raw("aregoland_start_screen") || null;
    case "world": return raw(CHILD_WORLD_MODE_KEY) || null;
    case "room_likes": return raw(CHILD_ROOM_LIKES_KEY) === "true" ? "true" : "false";
    // 556: default ON, like `space_search`.
    case "call_votes": return raw(CHILD_CALL_VOTES_KEY) === "false" ? "false" : "true";
    case "allow_links": return raw(CHILD_ALLOW_LINKS_KEY) === "true" ? "true" : "false";
    case "space_search": return raw(CHILD_SPACE_SEARCH_KEY) === "false" ? "false" : "true";
    case "strangers": return raw(CHILD_STRANGERS_KEY) === "false" ? "false" : "true";
    // 2944q: only with a lock record, i.e. a guardian really set it here.
    case "rewards": return guardianRewardPayload(currentGuardianRewardSetting());
    case "quiet_hours": return JSON.stringify(loadGuardianQuietHours());
    case "visible_spaces": {
      const ids = loadVisibleSpaceIds();
      return ids ? JSON.stringify(ids) : null;
    }
    case "notifications": {
      try {
        const n = JSON.parse(raw("aregoland_notifications") ?? "null");
        if (!n || typeof n !== "object") return null;
        return JSON.stringify({ push: !!n.push, messages: !!n.messages, calls: !!n.calls, sounds: !!n.sounds });
      } catch { return null; }
    }
    case "fsk": {
      const level = Number(raw("aregoland_guardian_fsk_last"));
      return level === 0 || level === 6 || level === 12 ? JSON.stringify({ level, ts: at }) : null;
    }
    default: return null;
  }
}

// ── Kind-Seite: melden ───────────────────────────────────────────────────────

/** Zusammenfassen mehrerer Änderungen kurz hintereinander. */
const COALESCE_MS = 1500;
/**
 * Mindestabstand für Meldungen, die NICHT aus einer Änderung kommen (Verbinden,
 * Nachfrage). Die Nachfrage kommt über den offenen Relay; ohne Abstand ließe
 * sich das Kind-Gerät von außen zum Dauersenden bringen. Eine Nachfrage im
 * Abstand geht nicht verloren — sie wird am Ende des Abstands bedient.
 */
const MIN_GAP_MS = 30_000;

let sendTimer: ReturnType<typeof setTimeout> | null = null;
let lastSentAt = 0;
/** Eine Nachfrage wartet mit — dann geht auch ein leerer Stand hinaus. */
let pullPending = false;

/** 2944c #20: the approved calendar subscriptions changed — report even an empty state. */
let calendarSubsChanged = false;

/** 2944c #20: an approved calendar subscription came or went on this device. */
export function noteApprovedCalendarSubsChanged(): void {
  calendarSubsChanged = true;
  scheduleChildGuardianStateSend("change");
}

export function scheduleChildGuardianStateSend(reason: "change" | "connect" | "pull"): void {
  if (typeof window === "undefined") return;
  if (reason === "pull") pullPending = true;
  if (sendTimer) {
    if (reason !== "change") return;
    clearTimeout(sendTimer);
  }
  const wait = reason === "change"
    ? COALESCE_MS
    : Math.max(COALESCE_MS, lastSentAt + MIN_GAP_MS - Date.now());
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
  const found = new Map<string, JsonWebKey>();
  const contacts = loadContacts();
  for (const guardianId of getVerwalter()) {
    if (!guardianId) continue;
    const direct = contacts.find((c) => c.deviceId === guardianId)?.publicKeyJwk ?? getLearnedIdentityKey(guardianId);
    if (direct && await isKeySelfCertifying(guardianId, direct)) found.set(guardianId, direct);
    for (const device of getAttestedContactDevices(guardianId)) {
      if (!device?.deviceId || !device.publicKeyJwk || found.has(device.deviceId)) continue;
      if (await isKeySelfCertifying(device.deviceId, device.publicKeyJwk)) found.set(device.deviceId, device.publicKeyJwk);
    }
  }
  return [...found].map(([deviceId, jwk]) => ({ deviceId, jwk }));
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
export async function sendChildGuardianState(opts: { answerEmpty?: boolean } = {}): Promise<number> {
  const identity = loadIdentity();
  if (!identity?.deviceId || !isChildAccount() || getVerwalter().length === 0) return 0;
  migrateLegacyGuardianState();
  const stored = loadChildGuardianState();
  // 2944c #20: under 12 the guardian-approved subscriptions travel along; from
  // 12 the child decides itself, and the empty list clears them at the guardian.
  const calendarSubs = isChildCalendarSubscribeBlocked() ? guardianApprovedSubscriptions() : [];
  const forceCalendar = calendarSubsChanged;
  if (isEmpty(stored) && calendarSubs.length === 0 && !forceCalendar && !opts.answerEmpty) return 0;
  const recipients = await childGuardianStateRecipients();
  if (!recipients.length) return 0;
  lastSentAt = Date.now();
  const sentAt = new Date().toISOString();
  const state: ChildGuardianState = { ...stored, calendarSubs: { at: sentAt, subs: calendarSubs } };
  const body = JSON.stringify({ child_id: identity.deviceId, sent_at: sentAt, state });
  let sig: string;
  try {
    sig = await signData(getSigningKey(identity), STATE_DOMAIN + body);
  } catch {
    return 0;
  }
  if (forceCalendar) calendarSubsChanged = false;
  const sealedPlain = new TextEncoder().encode(JSON.stringify({ body, sig, jwk: identity.publicKeyJwk }));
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
  if (!identity?.deviceId || msg?.child_id !== identity.deviceId || !isChildAccount()) return;
  scheduleChildGuardianStateSend("pull");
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
  const ids = [...new Set(loadLinkedChildren().map((c) => c.childId).filter(Boolean))];
  if (!ids.length) return;
  pulledConnections.add(connection);
  const pullId = neuePullKennung();
  for (const childId of ids) {
    relayToInbox(childId, { type: GUARDIAN_PULL_CHILD_STATE_TYPE, child_id: childId, pull_id: pullId });
  }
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
  let outer: { body?: unknown; sig?: unknown; jwk?: unknown };
  try {
    const bytes = base64ToBytes(msg.sealed);
    if (!isPwcv1Blob(bytes)) return { ok: false, reason: "unreadable" };
    const plain = await decryptFromSender(openingKey, identity.deviceId, new Blob([bytes]));
    outer = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (typeof outer?.body !== "string" || typeof outer.sig !== "string") return { ok: false, reason: "unreadable" };
  const known = getChildPublicKey(childId);
  const carried = outer.jwk && typeof outer.jwk === "object" ? outer.jwk as JsonWebKey : null;
  const key = known ?? (carried && await isKeySelfCertifying(childId, carried) ? carried : null);
  if (!key) return { ok: false, reason: "no-key" };
  const echt = await verifyAnyIdentitySignature(key, outer.sig, STATE_DOMAIN + outer.body).catch(() => false);
  if (!echt) return { ok: false, reason: "bad-signature" };
  let body: { child_id?: unknown; state?: unknown };
  try { body = JSON.parse(outer.body); } catch { return { ok: false, reason: "unreadable" }; }
  if (body?.child_id !== childId || !body.state || typeof body.state !== "object") return { ok: false, reason: "unreadable" };
  const raw = body.state as Partial<ChildGuardianState>;
  return {
    ok: true,
    childId,
    state: {
      profile: raw.profile && typeof raw.profile === "object" && raw.profile.data && validIso(raw.profile.at) ? raw.profile : undefined,
      settings: raw.settings && typeof raw.settings === "object" ? raw.settings : {},
      contacts: raw.contacts && typeof raw.contacts === "object" ? raw.contacts : {},
      ...(raw.calendarSubs && typeof raw.calendarSubs === "object" ? { calendarSubs: raw.calendarSubs } : {}),
    },
  };
}

/** Die geöffnete Rückmeldung in die eigenen Ablagen übernehmen. */
export function adoptChildGuardianState(childId: string, state: ChildGuardianState): void {
  let mirrorChanged = false;
  let grantsChanged = false;

  if (state.profile) {
    const data: Record<string, unknown> = {};
    for (const field of PROFILE_FIELDS) {
      if (state.profile.data[field] !== undefined) data[field] = state.profile.data[field];
    }
    // Die unterschriebene Meldung belegt, dass dieses Kind-Gerät das Profil vom
    // Zeitpunkt `at` hält — eine gehaltene Zustellung, die nicht neuer ist, ist
    // angekommen. So hängt „wartet noch" nicht allein an der Quittung.
    dropSupersededGuardianDelivery(childId, childProfileDeliveryKey(childId), state.profile.at);
    dropSupersededGuardianDelivery(childId, childProfileReportDeliveryKey(childId), state.profile.at);
    const storeKey = mirrorKeyFor(loadChildProfiles(), childId);
    if (adoptReportedChildProfile(childId, { ...data, updatedAt: state.profile.at }, storeKey)) {
      // Das Kind steht auch als Kontakt in der Menschen-Liste — dort denselben
      // Namen, wie beim setzenden Verwalter (448ay).
      const name = [data.firstName, data.lastName].filter((x) => typeof x === "string" && x).join(" ").trim()
        || (typeof data.nickname === "string" ? data.nickname.trim() : "");
      if (name) updateContactDisplayName(childId, name);
      window.dispatchEvent(new Event("aregoland-child-profile-updated"));
    }
  }

  for (const [kategorie, entry] of Object.entries(state.settings)) {
    if (!entry || typeof entry.payload !== "string" || !validIso(entry.at)) continue;
    if (adoptReportedSetting(childId, kategorie, entry.payload, entry.at)) mirrorChanged = true;
    // Was das Kind für diese Kategorie schon Neueres hat, muss dieses Gerät ihm
    // nicht mehr zustellen — sonst stellt es einen überholten Stand endlos zu.
    dropSupersededGuardianDelivery(childId, settingDeliveryKey(kategorie), entry.at);
  }

  for (const [contactId, entry] of Object.entries(state.contacts)) {
    if (!entry || typeof entry.granted !== "boolean" || !validIso(entry.at) || contactId === childId) continue;
    const changed = adoptReportedGrant({
      childId,
      contactId,
      granted: entry.granted,
      atMs: Date.parse(entry.at),
      contactDisplayName: typeof entry.name === "string" ? entry.name : undefined,
      contactPublicKeyJwk: entry.publicKeyJwk && typeof entry.publicKeyJwk === "object" ? entry.publicKeyJwk : undefined,
    });
    if (changed) grantsChanged = true;
    dropSupersededGuardianDelivery(childId, contactDeliveryKey(contactId), entry.at);
  }

  // 2944c #20: the approved calendar subscriptions this device holds (checked
  // and capped in guardian-child-calendar-subs.ts). Absent = older device.
  if (state.calendarSubs) adoptReportedCalendarSubs(childId, state.calendarSubs);

  if (mirrorChanged) window.dispatchEvent(new Event(GUARDIAN_MIRROR_UPDATED_EVENT));
  if (grantsChanged) window.dispatchEvent(new Event(CALL_GRANTS_UPDATED_EVENT));

  if (!state.profile) void resendLegacyProfileForReport(childId);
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
export async function resendLegacyProfileForReport(childId: string): Promise<boolean> {
  const row = loadLinkedChildren().find((c) => c.childId === childId);
  if (!row || (row.fsk_stufe ?? 0) >= 12) return false;
  const stored = getChildProfile(childId, { groupId: row.groupId ?? null, alId: row.alId ?? null });
  if (!stored) return false;
  const data: Record<string, unknown> = {};
  for (const field of PROFILE_FIELDS) {
    if (stored[field] !== undefined && stored[field] !== null && stored[field] !== "") data[field] = stored[field];
  }
  if (!Object.keys(data).length) return false;
  const held = loadGuardianDeliveries().some((i) =>
    i.childId === childId && (i.key === childProfileDeliveryKey(childId) || i.key === childProfileReportDeliveryKey(childId)));
  if (held) return false;
  const identity = loadIdentity();
  const childKey = getChildPublicKey(childId);
  if (!identity?.deviceId || !childKey) return false;
  const at = validIso(stored.updatedAt) ? stored.updatedAt : new Date(1).toISOString();
  let encrypted: string;
  try {
    encrypted = await encryptGuardianSettingPayload(childId, childKey, JSON.stringify({ ...data, updatedAt: at, reportOnly: true }));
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
