/**
 * Ein weiteres Gerät eines Kindes unter 12 — gehalten bis zum Ja des Verwalters
 * (1951b, Card „2 Account Module.md" 2.7.10, Regel in the former catalogue text (removed in 2608bz)
 * „An additional device is held until the guardian says yes").
 *
 * Drei Seiten, eine Datei:
 *
 *  * **Das Kind-Gerät, das den Code des neuen Geräts liest** (`A`). Bevor es den
 *    Konto-Anker zustellt, fragt es den Server ({@link requestDeviceHold}). Heißt
 *    die Antwort `pending`, geht der Anker NICHT hinaus — was einmal auf einem
 *    Gerät liegt, bleibt lesbar (S15), ein späteres Nein wäre wertlos. Das Gerät
 *    merkt sich das Ziel ({@link loadSentDeviceHolds}) und stellt nach dem Ja von
 *    derselben Stelle aus zu.
 *  * **Das wartende Gerät** (`N`). Es bekommt von `A` einen versiegelten Hinweis
 *    mit den Namen der Verwalter (nichts vom Konto sonst) und zeigt, worauf und
 *    auf wen es wartet ({@link loadDeviceHoldWaiting}) — auch nach einem
 *    Neustart. Beim Koppeln bekommt es eine neue Kennung und weist die alte per
 *    Unterschrift nach ({@link signDeviceHoldClaim}).
 *  * **Der Verwalter**. Er holt die wartenden Geräte seiner Kinder beim Server
 *    ({@link fetchChildDeviceHolds}) und sagt Ja oder Nein
 *    ({@link answerChildDeviceHold}). Die Liste liegt beim Server — wer beim
 *    Fragen offline war, sieht den Eintrag trotzdem (P16).
 *
 * Wer Ja sagen darf, entscheidet allein der Server am gespeicherten Verwalter
 * (S17); diese Datei trägt nur die Unterschriften hin.
 *
 * 4456d: the rules (the signed strings, which answers count, both stores,
 * which names a notice may carry, what a status changes, the nudge's gap,
 * how the guardian's list is read) run in the core (card 2, part
 * `deviceHold`, `core/src/cards/account/device_hold.rs`, start module). Here
 * stay the requests, signing and sealing, the names by card 4's rules, the
 * times, the timers and the events.
 */

import { loadIdentity, getSigningKey, getVerwalter, defaultDeviceName, buildWhoamiUrl, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import { encryptStringForRecipient, decryptStringFromSender, isEncryptedRecipientName } from "@/app/lib/cross-owner-crypto";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { guardianName, guardianShareableName } from "@/app/lib/guardian-name";
import type { ShareableName } from "@/app/lib/shareable-name";
import type { DeviceAddQr } from "@/app/lib/device-pairing";

/** The level the server asks of a guardian (server.js `GUARDIAN_MIN_FSK`). */
const GUARDIAN_LEVEL = 18;

/** Was der Server zu einem Gerät sagt (`POST /identity/device-hold`). */
export type DeviceHoldStatus = "free" | "pending" | "approved" | "linked" | "none";

/** Etwas an einer Freigabe hat sich geändert (Server-Weckruf oder eigene Handlung). */
export const DEVICE_HOLD_CHANGED_EVENT = "aregoland-device-hold-changed";
/** Die Liste des Verwalters hat sich geändert (Server-Weckruf). */
export const CHILD_DEVICE_HOLDS_CHANGED_EVENT = "aregoland-child-device-holds-changed";

/** Inbox-Relay-Typ des Hinweises von `A` an `N`. */
export const DEVICE_HOLD_NOTICE_TYPE = "device_hold_notice";

/** Der Anker ging nicht hinaus: das neue Gerät wartet auf den Verwalter. */
export class DeviceHeldError extends Error {
  constructor() { super("device_held_for_guardian"); }
}

function newTimestamp(): string {
  return new Date().toISOString();
}

function holdAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { deviceHold: question });
}
function holdAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { deviceHold: action });
}
/** The string a request signs (`kind` and its texts, the core's). */
function signedString(kind: string, ...args: string[]): string {
  return holdAsk<string>({ q: "signed", kind, args });
}

// ── Die Namen der Verwalter ─────────────────────────────────────────────────

/**
 * Die Verwalter dieses Kontos als NAME — nie als Kennung (P14). Dieselbe
 * Kaskade wie der Sperr-Hinweis ({@link guardianName}); wen dieses Gerät nicht
 * namentlich kennt, der fällt weg.
 */
export function accountGuardianNames(): string[] {
  const guardians = getVerwalter();
  return [...new Set(
    guardians
      .map((g) => guardianName(g, guardians.length === 1 ? guardians : []))
      .filter((n): n is string => !!n),
  )];
}

/**
 * Wie {@link accountGuardianNames}, aber für den Hinweis an das neue Gerät: der
 * geht hinaus, also die Sende-Fassung — nie mein Spitzname für den Verwalter.
 */
function accountGuardianShareableNames(): ShareableName[] {
  const guardians = getVerwalter();
  return [...new Set(
    guardians
      .map((g) => guardianShareableName(g, guardians.length === 1 ? guardians : []))
      .filter((n): n is ShareableName => !!n),
  )];
}

/**
 * Was im versiegelten Hinweis steht. Getypt, BEVOR es zu Text wird: ein
 * `JSON.stringify` über ein ungetyptes Objekt erreicht die Marke nicht (0.84) —
 * genau so ging hier mein Spitzname für den Verwalter hinaus (1727al).
 */
interface DeviceHoldNotice {
  v: 1;
  guardian_names: ShareableName[];
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** Namen als ein Stück Satz: „Tom" oder „Tom oder Ana"; `null` ohne Namen. */
export function joinGuardianNames(t: Translate, names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return names[0];
  return t("deviceTrust.guardianEither", { first: names[0], second: names[1] });
}

// ── A: das Kind-Gerät, das zustellen will ───────────────────────────────────

async function postDeviceHold(
  action: "request" | "status" | "withdraw",
  newDeviceId: string,
  extra: Record<string, unknown> = {},
): Promise<DeviceHoldStatus> {
  const self = loadIdentity();
  if (!self) throw new Error("device_hold_no_identity");
  const timestamp = newTimestamp();
  const signature = await signData(getSigningKey(self), signedString(action, self.deviceId, newDeviceId, timestamp));
  const resp = await fetch("/identity/device-hold", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action,
      device_id: self.deviceId,
      new_device_id: newDeviceId,
      signature,
      timestamp,
      public_key_jwk: self.publicKeyJwk,
      ...extra,
    }),
  });
  if (!resp.ok) throw new Error(`device_hold_http_${resp.status}`);
  const data = await resp.json() as { status?: unknown };
  const status = holdAsk<DeviceHoldStatus | null>({ q: "status", answer: data?.status ?? null });
  if (status !== null) return status;
  throw new Error("device_hold_bad_answer");
}

/** The stores the core writes (their keys are generated from these declarations). */
export const SENT_KEY = localKey("aregoland_device_holds_sent", {
  stays: "device",
  why: "Nur das Gerät, das den Code des neuen Geräts gelesen hat, kennt dessen öffentlichen Schlüssel und stellt nach dem Ja von hier aus zu.",
});

export interface SentDeviceHold {
  target: DeviceAddQr;
  requestedAt: number;
}

export function loadSentDeviceHolds(): SentDeviceHold[] {
  return JSON.parse(holdAsk<string>({ q: "sent" })) as SentDeviceHold[];
}

function rememberSentHold(target: DeviceAddQr): void {
  holdAct({ op: "rememberSent", target: JSON.stringify(target), at: Date.now() });
  window.dispatchEvent(new Event(DEVICE_HOLD_CHANGED_EVENT));
}

export function forgetSentDeviceHold(deviceId: string): void {
  if (!holdAct<{ changed: boolean }>({ op: "forgetSent", id: String(deviceId) }).changed) return;
  window.dispatchEvent(new Event(DEVICE_HOLD_CHANGED_EVENT));
}

/**
 * Die Frage VOR jeder Zustellung des eigenen Konto-Ankers. Gilt für jedes Konto
 * — ob ein Verwalter entscheidet, weiß allein der Server, nicht eine lokale
 * Stufe (S17). Ohne Antwort wirft sie, und dann geht nichts hinaus (S10).
 *
 * `pending`: das Ziel wird gemerkt, das neue Gerät bekommt den Hinweis, auf wen
 * es wartet, und die Funktion wirft {@link DeviceHeldError}.
 */
export async function requestDeviceHold(
  target: DeviceAddQr,
  opts: { keep?: boolean } = {},
): Promise<DeviceHoldStatus> {
  const status = await postDeviceHold("request", target.deviceId);
  if (status === "pending") {
    // `keep: false` — ein Nest-Speicher: er hat keinen Bildschirm für den
    // Hinweis, und sein Kopplungs-Code gilt nur einmal. Nach dem Ja wird er
    // mit einem neuen Code noch einmal gekoppelt.
    if (opts.keep !== false) {
      rememberSentHold(target);
      await sendHoldNotice(target);
    }
    throw new DeviceHeldError();
  }
  if (status === "linked") forgetSentDeviceHold(target.deviceId);
  return status;
}

/** Wie steht ein gemerktes Ziel? Legt nichts an. */
export function queryDeviceHold(newDeviceId: string): Promise<DeviceHoldStatus> {
  return postDeviceHold("status", newDeviceId);
}

/** Das Kind zieht die Frage zurück; das Ziel ist danach vergessen. */
export async function withdrawDeviceHold(newDeviceId: string): Promise<void> {
  await postDeviceHold("withdraw", newDeviceId);
  forgetSentDeviceHold(newDeviceId);
}

/**
 * Der Hinweis an das wartende Gerät: NUR die Namen der Verwalter, versiegelt
 * gegen dessen Schlüssel. Kein Anker, kein Konto-Geheimnis.
 */
async function sendHoldNotice(target: DeviceAddQr): Promise<void> {
  const self = loadIdentity();
  if (!self) return;
  try {
    const notice: DeviceHoldNotice = { v: 1, guardian_names: accountGuardianShareableNames() };
    const sealed = await encryptStringForRecipient(
      target.deviceId,
      target.sealPublicKeyJwk ?? target.publicKeyJwk,
      JSON.stringify(notice),
    );
    relayToInbox(target.deviceId, { type: DEVICE_HOLD_NOTICE_TYPE, sealed, from: self.deviceId });
  } catch {
    /* Ohne Hinweis zeigt das neue Gerät den Grund ohne Namen, sobald es fragt. */
  }
}

// ── N: das wartende Gerät ───────────────────────────────────────────────────

export const WAITING_KEY = localKey("aregoland_device_hold_waiting", {
  stays: "device",
  why: "Dieses Gerät gehört noch zu keinem Konto; es merkt sich nur, dass und auf wen es wartet, damit es das nach einem Neustart weiter sagt.",
});

export interface DeviceHoldWaiting {
  /** Die Kennung, unter der dieses Gerät wartet (die vor dem Koppeln). */
  deviceId: string;
  guardianNames: string[];
  since: number;
  approved: boolean;
}

export function loadDeviceHoldWaiting(): DeviceHoldWaiting | null {
  const text = holdAsk<string | null>({ q: "waiting", me: loadIdentity()?.deviceId ?? null, now: Date.now() });
  return text === null ? null : (JSON.parse(text) as DeviceHoldWaiting);
}

/** A change of the waiting entry is told (as the save did). */
function told(changed: boolean): void {
  if (changed) window.dispatchEvent(new Event(DEVICE_HOLD_CHANGED_EVENT));
}

/**
 * Endete das Warten zuletzt mit „nicht freigegeben"? Nur für diese Sitzung —
 * gespeichert wird davon nichts, auch kein Name. Das Koppeln nach dem Ja räumt
 * den Hinweis ebenfalls ab, ist aber kein Nein.
 */
let lastHoldDeclined = false;
export function holdEndedDeclined(): boolean {
  return lastHoldDeclined;
}

/** Das Gerät gehört jetzt zu einem Konto, oder es wartet nicht mehr. */
export function clearDeviceHoldWaiting(): void {
  told(holdAct<{ changed: boolean }>({ op: "clearWaiting" }).changed);
}

/**
 * Der Server hat das Koppeln angehalten (`device_held_for_guardian`) — ein
 * Gerät, das den Anker selbst mitbrachte (Konto-Rettung). Die Namen kennt es
 * nicht; ein vorhandener Hinweis bleibt, wie er ist.
 */
export function markOwnDeviceHeld(): void {
  told(holdAct<{ changed: boolean }>({ op: "markOwnHeld", me: loadIdentity()?.deviceId ?? null, now: Date.now() }).changed);
}

/**
 * Der Hinweis von `A` ist angekommen. Übernommen wird er nur, wenn der Server
 * bestätigt, dass dieses Gerät wirklich wartet — sonst könnte jeder, der die
 * Kennung kennt, hier einen beliebigen Namen hinstellen (S13).
 */
export async function acceptDeviceHoldNotice(sealed: string): Promise<void> {
  const self = loadIdentity();
  if (!self || !isEncryptedRecipientName(sealed)) return;
  const openingKey = getOpeningKey(self);
  if (!openingKey) return;
  let names: string[] | null;
  try {
    names = holdAsk<string[] | null>({ q: "noticeNames", plain: await decryptStringFromSender(openingKey, self.deviceId, sealed) });
  } catch {
    return;
  }
  if (names === null) return;
  const status = await ownHoldStatus();
  if (status === null) return;
  told(holdAct<{ changed: boolean }>({ op: "acceptNotice", me: self.deviceId, names, status, now: Date.now() }).changed);
}

async function ownHoldStatus(): Promise<DeviceHoldStatus | null> {
  const self = loadIdentity();
  if (!self) return null;
  try {
    return await postDeviceHold("status", self.deviceId, { device_name: defaultDeviceName() });
  } catch {
    return null;
  }
}

/**
 * Das wartende Gerät fragt nach, wie es steht, und meldet dabei seinen Namen,
 * damit der Verwalter weiß, welches Gerät gemeint ist. `none` heißt: nicht
 * freigegeben (Nein, zurückgezogen oder abgelaufen) — der Hinweis mit den
 * Namen wird gelöscht, auf diesem Gerät bleibt nichts vom Konto. `null`: keine
 * Antwort, es bleibt, wie es ist.
 */
export async function refreshOwnDeviceHold(): Promise<DeviceHoldStatus | null> {
  const waiting = loadDeviceHoldWaiting();
  if (!waiting) return null;
  const status = await ownHoldStatus();
  if (status === null) return null;
  const out = holdAct<{ declined: boolean; changed: boolean }>({ op: "refresh", me: loadIdentity()?.deviceId ?? null, status, now: Date.now() });
  if (out.declined) lastHoldDeclined = true;
  told(out.changed);
  return status;
}

/**
 * Der Server hat geweckt: an einer Freigabe hat sich etwas geändert. Jede Seite
 * fragt selbst nach — das wartende Gerät nach sich, die Liste der gesendeten
 * Fragen beim Neuzeichnen, und ein schon gekoppeltes Gerät, das der Verwalter
 * eben freigegeben hat, holt seinen Vertrauensstatus aus `/whoami`.
 */
// 2943 C12: a wire nudge flood must not become a request flood (the gap is the core's).
let lastHoldNudgeAt = 0;
let trailingHoldNudge: ReturnType<typeof setTimeout> | null = null;

export function onDeviceHoldChanged(): void {
  const now = Date.now();
  const gap = holdAsk<{ go?: true; wait?: number }>({ q: "nudge", now, last: lastHoldNudgeAt });
  if (gap.wait !== undefined) {
    // One trailing run catches a real second change inside the gap.
    if (!trailingHoldNudge) {
      trailingHoldNudge = setTimeout(() => { trailingHoldNudge = null; onDeviceHoldChanged(); }, gap.wait);
    }
    return;
  }
  lastHoldNudgeAt = now;
  window.dispatchEvent(new Event(DEVICE_HOLD_CHANGED_EVENT));
  void refreshOwnDeviceHold();
  const self = loadIdentity();
  if (!self) return;
  void (async () => {
    try {
      const resp = await fetch(await buildWhoamiUrl(self));
      if (!resp.ok) return;
      const data = await resp.json() as { eudi_verified?: unknown };
      if (typeof data?.eudi_verified !== "boolean") return;
      const { setDeviceTrust } = await import("@/app/auth/device-trust");
      setDeviceTrust(data.eudi_verified);
    } catch { /* keine Antwort — der nächste Start gleicht ab */ }
  })();
}

/**
 * Die Unterschrift, mit der ein Gerät beim Koppeln seine alte Kennung nachweist
 * (`hold_claim` an `/identity/link`). `timestamp` ist der des Koppel-Aufrufs.
 */
export async function signDeviceHoldClaim(
  previous: UserIdentity,
  newDeviceId: string,
  eudiHash: string,
  timestamp: string,
): Promise<{ device_id: string; signature: string; public_key_jwk: JsonWebKey } | null> {
  if (previous.deviceId === newDeviceId) return null;
  try {
    const signature = await signData(getSigningKey(previous), signedString("claim", previous.deviceId, newDeviceId, eudiHash, timestamp));
    return { device_id: previous.deviceId, signature, public_key_jwk: previous.publicKeyJwk };
  } catch {
    return null;
  }
}

// ── Der Verwalter ───────────────────────────────────────────────────────────

export interface ChildDeviceHold {
  /** Die Kennung, unter der das Gerät wartet. */
  deviceId: string;
  /** Ein Gerät des Kind-Kontos (das älteste) — dafür steht der Name des Kindes. */
  childId: string;
  deviceName: string | null;
  requestedAt: string;
  /** `pending` wartet aufs Koppeln; `unconfirmed` ist schon gekoppelt, nie freigegeben. */
  state: "pending" | "unconfirmed";
}

/** 5734x: how often this page asked the server for the list (the test devices read it, card 11.47). */
let listAsks = 0;
export function childDeviceHoldListAsks(): number { return listAsks; }

async function postChildDeviceHolds(body: Record<string, unknown>, signed: (id: string, ts: string) => string): Promise<Response | null> {
  const self = loadIdentity();
  if (!self) return null;
  if (body.action === "list") listAsks++;
  const timestamp = newTimestamp();
  const signature = await signData(getSigningKey(self), signed(self.deviceId, timestamp));
  return fetch("/child-settings/device-holds", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...body,
      guardian_id: self.deviceId,
      signature,
      timestamp,
      guardian_public_key_jwk: self.publicKeyJwk,
    }),
  });
}

/** Die wartenden Geräte aller eigenen Kinder unter 12. `null`: keine Antwort. */
export async function fetchChildDeviceHolds(): Promise<ChildDeviceHold[] | null> {
  // 5734p/x: only a confirmed adult is anybody's guardian — the server answers
  // everyone else `403 guardian_not_confirmed` (`isConfirmedAdultAccount`,
  // account level >= GUARDIAN_MIN_FSK 18). A child that had just linked itself
  // in „Familie & Kinder“ asked anyway: the screen reads „child account?“ once
  // at mount, and the child flag itself reaches the page only seconds after
  // the link (5734x: 403 ~8 s after linking with the 5734p child check live).
  // The level is known from the start (0 for a fresh account, never above
  // the server-confirmed one), so it is the gate: below 18 nothing is asked.
  if (isChildAccount() || loadFskLevel() < GUARDIAN_LEVEL) return [];
  try {
    const resp = await postChildDeviceHolds({ action: "list" }, (id, ts) => signedString("list", id, ts));
    if (!resp) return null;
    if (resp.status === 403) return [];
    if (!resp.ok) return null;
    const data = await resp.json() as unknown;
    const list = holdAsk<string | null>({ q: "childHolds", data: data ?? null });
    return list === null ? null : (JSON.parse(list) as ChildDeviceHold[]);
  } catch {
    return null;
  }
}

export type ChildDeviceHoldAnswer = { ok: true } | { ok: false; error: string };

/** Ja oder Nein zu einem Gerät des Kindes. Der Server prüft, ob der Fragende darf. */
export async function answerChildDeviceHold(
  hold: { childId: string; deviceId: string },
  approve: boolean,
): Promise<ChildDeviceHoldAnswer> {
  try {
    const resp = await postChildDeviceHolds(
      { action: "answer", child_id: hold.childId, device_id: hold.deviceId, approve },
      (id, ts) => signedString("answer", id, hold.childId, hold.deviceId, approve ? "yes" : "no", ts),
    );
    if (!resp) return { ok: false, error: "no_identity" };
    if (!resp.ok) {
      let error = `http_${resp.status}`;
      try { const d = await resp.json(); if (typeof d?.error === "string") error = d.error; } catch { /* kein JSON */ }
      return { ok: false, error };
    }
    window.dispatchEvent(new Event(CHILD_DEVICE_HOLDS_CHANGED_EVENT));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `network:${(err as Error).message}` };
  }
}
