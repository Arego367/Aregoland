/**
 * The scenarios between test devices (3461g): who the partners are, sending
 * the test texts, waiting for the partner's answer. Every test text has one
 * form, `[Testlauf] <scenario> <nonce>`, answered by the partner's device
 * with `[Testlauf-Quittung] <nonce>` (partner-half.ts) — no content of a
 * person, only the proof that it arrived.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { fetchPartners, fetchRoles, type Partner } from '@/app/lib/testmode/roles-api';
import { heldRole } from '@/app/lib/testmode/test-mode-state';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { loadContacts } from '@/app/auth/contacts';
import { getSigningKey } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { CHATS_CHANGED_EVENT, loadHistory, loadPendingFiles, saveHistory } from '@/app/lib/chats';
import { clockStamp } from '@/app/lib/clock-format';
import { deleteMessageForBoth, fanOutFile, fanOutText } from '@/app/lib/message-fanout';

export { TEST_PREFIX, RECEIPT_PREFIX, newNonce, testText, readTestText, receiptText, testFileName, testDocumentName, readTestFileName } from '@/app/lib/testmode/test-text';
import { newNonce, receiptText, TEST_PNG_B64, TEST_PREFIX } from '@/app/lib/testmode/test-text';

let partnerCache: { at: number; list: Partner[] } | null = null;

const PARTNER_CACHE_MS = 5 * 60_000;
/**
 * 3754: a device id missing from the list is asked for again after this — a
 * role that just took a new account (`server-sender.mjs setup`) stood unknown
 * here for up to 5 minutes, and a child's stranger switch dropped its request.
 */
const PARTNER_MISS_MS = 30_000;

/** Is the cached list too old to answer — for `deviceId`, when it is not in it? */
export function partnerListStale(cache: { at: number; list: Partner[] } | null, now: number, deviceId?: string): boolean {
  if (!cache) return true;
  const age = now - cache.at;
  if (age >= PARTNER_CACHE_MS) return true;
  return deviceId !== undefined && age >= PARTNER_MISS_MS && !cache.list.some((p) => p.deviceId === deviceId);
}

/** The roles a scenario may ask: none asleep. */
const askable = (list: Partner[]): Partner[] => list.filter((p) => !p.asleep);

/**
 * The other roles' accounts a scenario may ask, at most 5 minutes old — with
 * `deviceId`, at most 30 seconds old when that device is not among them.
 */
export async function partners(now = Date.now(), deviceId?: string): Promise<Partner[]> {
  return askable(await knownRoles(now, deviceId));
}

/**
 * 7198: {@link partners} and the roles asleep — everyone this device answers.
 * A check wakes an asleep role for a while; it asks its partners like any role,
 * and with it missing here they took its texts and pictures and answered none:
 * kind2 read „android-erwachsen hat nicht geantwortet" from the hour its role
 * went to sleep (25.12.2026, 21:44Z).
 */
export async function knownRoles(now = Date.now(), deviceId?: string): Promise<Partner[]> {
  if (!partnerListStale(partnerCache, now, deviceId)) return partnerCache!.list;
  const list = partnerListAfterFetch(partnerCache, partnerCache ? await fetchPartners() : await fetchPartnersPatiently());
  if (!list) throw new Error('die Partner-Liste des Testservers ist nicht zu holen');
  if (list !== partnerCache?.list) partnerCache = { at: now, list };
  return list;
}

/**
 * 4873bt: the list as far as it is known right now — the cached one while
 * fresh, else ONE ask, without the patient retry of {@link partners}. The run
 * asks this before every scenario (how many partners there are); a refused
 * ask answers null („not known"), which keeps the partner capability, so a
 * scenario that needs partners still runs and waits in its own `partners()`
 * step — one that needs none starts at once.
 */
export async function partnersNow(
  now = Date.now(),
  ask: () => Promise<Partner[] | null> = fetchPartners,
): Promise<Partner[] | null> {
  if (!partnerListStale(partnerCache, now)) return askable(partnerCache!.list);
  const list = partnerListAfterFetch(partnerCache, await ask());
  if (list && list !== partnerCache?.list) partnerCache = { at: now, list };
  return list && askable(list);
}

const PARTNER_RETRY_MS = 5_000;
const PARTNER_RETRY_BUDGET_MS = 35_000;

/**
 * 3924: with no list yet, a refused ask is asked again for a while. A landing
 * restarts the test server; kind's „partners" step asked in that minute, the
 * server gave nothing, and the scenario went red though the next run was green.
 * A fast refusal (the server down) is retried every 5 s; a slow one (no session
 * token, a 15 s timeout) uses up the budget and is not.
 */
export async function fetchPartnersPatiently(
  ask: () => Promise<Partner[] | null> = fetchPartners,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  clock: () => number = Date.now,
): Promise<Partner[] | null> {
  const start = clock();
  for (;;) {
    const list = await ask();
    if (list) return list;
    if (clock() - start + PARTNER_RETRY_MS >= PARTNER_RETRY_BUDGET_MS) return null;
    await sleep(PARTNER_RETRY_MS);
  }
}

/**
 * 3797: the list to go on with once the server was asked. When it gave none,
 * the last one it gave stays — a partner of a minute ago still is one. The
 * elternteil iPhone's line to the server's HTTP went quiet for minutes while
 * its chats still arrived; with the list gone after 5 minutes its partner half
 * answered nobody, and kind read „elternteil hat nicht geantwortet".
 */
export function partnerListAfterFetch(cache: { list: Partner[] } | null, fetched: Partner[] | null): Partner[] | null {
  return fetched ?? cache?.list ?? null;
}

/**
 * 3481: is `deviceId` another role's account? Only while this device holds a
 * role. A partner is no stranger: its contact request passes the own „Anfragen
 * erlauben" switch, which is off from 12 by default (2952jn) and would drop it.
 */
export async function isPartnerDevice(deviceId: string): Promise<boolean> {
  if (!heldRole()) return false;
  try { return (await knownRoles(Date.now(), deviceId)).some((p) => p.deviceId === deviceId); } catch { return false; }
}

export function isContact(deviceId: string): boolean {
  return loadContacts().some((c) => c.deviceId === deviceId);
}

/** The devices that are contacts — one read of the list for a loop over many (3796). */
export function contactIds(): Set<string> {
  return new Set(loadContacts().map((c) => c.deviceId));
}

/**
 * 6816c: which contact {@link partnerContact} takes — the first (a check, as
 * ever), any (an everyday act), or the one it took last (a red's repeat).
 */
type PartnerPick = 'first' | 'random' | 'same';
let partnerPick: PartnerPick = 'first';
let pickedLast: string | null = null;
export function setPartnerPick(pick: PartnerPick): void { partnerPick = pick; }

/** The partner that is already a contact — the one a scenario talks to. */
export async function partnerContact(): Promise<Partner> {
  // 3522bs: never a script role — its browser is off between device checks.
  const able = (await partners()).filter((x) => isContact(x.deviceId) && !isScriptRole(x.role));
  const p = partnerPick === 'random' ? able[Math.floor(Math.random() * able.length)]
    : (partnerPick === 'same' ? able.find((x) => x.deviceId === pickedLast) : undefined) ?? able[0];
  if (!p) throw new Error('kein Partner-Gerät ist Kontakt (erst „Kontakte“ unter Verbindung)');
  // 6991: picked to be asked — an invite or a queued order carries no test text.
  askedAt.set(p.deviceId, Date.now());
  pickedLast = p.deviceId;
  return p;
}

export function historyWith(peerId: string): ReturnType<typeof loadHistory> {
  const { identity } = getTestBridge();
  return loadHistory(deriveRoomId(identity.deviceId, peerId));
}

/**
 * 6932: when this device last asked a partner for something (a test text, a
 * test picture, or picked by {@link partnerContact}; receipts and trails answer, they do not ask) — partner-away.ts
 * reads which partners a red run depended on.
 */
const askedAt = new Map<string, number>();

export function askedPartnersSince(at: number): Set<string> {
  return new Set([...askedAt].filter(([, t]) => t >= at).map(([id]) => id));
}

export async function sendText(peerId: string, text: string): Promise<void> {
  await sendTextWithId(peerId, text);
}

/** 4892d: as {@link sendText}, answering the message id — the scenario reads its sending state (the one check) by it. */
export async function sendTextWithId(peerId: string, text: string): Promise<string> {
  const { manager, identity } = getTestBridge();
  const sentAt = Date.now();
  if (text.startsWith(`${TEST_PREFIX} `)) askedAt.set(peerId, sentAt);
  const msgId = `testlauf-${sentAt}-${newNonce()}`;
  // 3796h: into the own conversation first, as the chat does (896). The
  // partner half knows what it answered by its own texts there — without them
  // every page start (a new build reloads all devices) answered every test
  // text of the last 30 per partner again: kind parked ~290 sends in its start
  // minute, and safari-mac took ~150 new messages in its own.
  const room = deriveRoomId(identity.deviceId, peerId);
  saveHistory(room, [...loadHistory(room), { id: msgId, text, sender: 'me', timestamp: clockStamp(sentAt), at: sentAt, status: 'sent', type: 'text' }]);
  await fanOutText(manager, identity.deviceId, peerId, text, msgId, {
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    signingKey: getSigningKey(identity),
  }, sentAt);
  return msgId;
}

/**
 * Sends the 1×1 test picture under `fileName` (3461bl) — as base64, the way
 * the camera sends a small picture. 3716: a Blob without `mediaId` cannot be
 * parked, so a picture sent before the line stood (right after a page start)
 * was dropped instead of resent, and the scenario waited for a receipt that
 * could never come.
 */
export async function sendTestPicture(peerId: string, fileName: string, data: string = TEST_PNG_B64, mime: string = 'image/png'): Promise<string> {
  const { manager, identity } = getTestBridge();
  askedAt.set(peerId, Date.now());
  const msgId = `testlauf-${Date.now()}-${newNonce()}`;
  // 5365l: `data`/`mime` — a camera frame (media.chat-camera) instead of the 1×1 PNG.
  // 6251aq: a PDF (`TEST_PDF_B64`, 'application/pdf') the same way, as „Dokument" sends one.
  await fanOutFile(manager, identity.deviceId, peerId, data, fileName, mime, msgId, {
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    signingKey: getSigningKey(identity),
  });
  return msgId;
}

/** 6251aq: „Für beide löschen" of a message this device sent `peerId` — the chat menu's own way. */
export async function deleteForBothWith(peerId: string, msgId: string): Promise<boolean> {
  const { manager, identity } = getTestBridge();
  return deleteMessageForBoth(manager, identity.deviceId, peerId, msgId, {
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    signingKey: getSigningKey(identity),
  });
}

/**
 * 4108: what a missing picture receipt leaves to read — did the picture itself
 * arrive? A sent file lies in the resend queue until the partner's device
 * acknowledges it; still lying there, it never came over, gone, it arrived and
 * only the partner's answer is missing. 30.10 kind2's picture went to kind
 * seconds after kind started for a new build, and the red could not say which.
 * An empty text when the queue does not read.
 */
export async function pictureArrivalNote(peerId: string, fileNames: readonly string[]): Promise<string> {
  try {
    const { manager, identity } = getTestBridge();
    const room = deriveRoomId(identity.deviceId, peerId);
    const lying = (await loadPendingFiles(room)).filter((f) => fileNames.includes(f.fileName));
    const waiting = new Set(lying.map((f) => f.fileName)).size;
    if (waiting === 0) return fileNames.length === 1 ? '; das Bild kam dort an, nur die Antwort fehlt' : '; die Bilder kamen dort an, nur die Antworten fehlen';
    const head = fileNames.length === 1 ? '; das Bild kam dort nicht an, es liegt hier noch zum Nachsenden' : `; ${waiting} von ${fileNames.length} Bildern kamen dort nicht an, sie liegen hier noch zum Nachsenden`;
    return `${head}${lineNote(manager.getStatus(room), Math.max(...lying.map((f) => f.attempts ?? 0)))}`;
  } catch {
    return '';
  }
}

/**
 * 4121: a parked picture says what held it — the line or the resend. 30.10
 * edge-laptop sent its picture to freund 2 s after its own page start (freund
 * had started 5 s before it, same build); 300 s later it still lay here,
 * though freund ran its loop the whole time. `attempts` counts resends that
 * went out over a line without a receipt: none and no line = the line never
 * stood; none on a standing line = the resend never ran; some = it went over
 * and nothing came back.
 */
function lineNote(status: string, attempts: number): string {
  return ` (Leitung: ${status}, ${attempts}× nachgesendet ohne Quittung)`;
}

/**
 * Waits until `test()` holds — checked at once, on each of `events`, every 2 s
 * and once more when the time is up. 7037: 25.12. android-erwachsen's line came
 * up between the last tick and the end of the 90 s; `connection.pair-rooms`
 * then listed the open lines, found none and went red naming nobody.
 */
export function waitFor(test: () => boolean, events: string[], timeoutMs: number, signal: AbortSignal, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (test()) return resolve();
    const check = () => { if (test()) done(null); };
    const tick = setInterval(check, 2000);
    const timer = setTimeout(() => done(test() ? null : new Error(`${what} (${Math.round(timeoutMs / 1000)} s gewartet)`)), timeoutMs);
    const onAbort = () => done(new Error('abgebrochen'));
    function done(err: Error | null) {
      clearInterval(tick);
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, check);
      signal.removeEventListener('abort', onAbort);
      if (err) reject(err); else resolve();
    }
    for (const e of events) window.addEventListener(e, check);
    signal.addEventListener('abort', onAbort);
  });
}

/** Has the partner answered `nonce`? */
export function hasReceipt(peerId: string, nonce: string): boolean {
  const want = receiptText(nonce);
  return historyWith(peerId).some((m) => m.sender === 'them' && m.text.trim() === want);
}

export const CHAT_EVENTS = [CHATS_CHANGED_EVENT];

declare const __BUILD_COMMIT__: string;

/** How long a partner's receipt is waited for — and once more while the partner reloads for new code (4073). */
export const RECEIPT_WAIT_MS = 120_000;
export const RECEIPT_RELOAD_WAIT_MS = 180_000;

/**
 * The page commit a result's `version` names: after the last `+`, up to the
 * first space — 6480 adds the shell's own commit behind it
 * (`0.0.47+1a5dc71ac shell 593262452`, report.ts `editionFields`).
 */
export function bundleCommit(version: string | null | undefined): string {
  return (version ?? '').split('+').pop()!.trim().split(/\s+/)[0] ?? '';
}

/**
 * 4073: does the partner run another build than this page? `version` is the
 * build its last result named (`0.0.47+34ac227be`, web `34ac227be`, in a shell
 * since 6480 `0.0.47+34ac227be shell 593262452`), `own` this page's commit.
 * Unknown on either side = no.
 */
export function partnerOnOtherBuild(version: string | null | undefined, own: string): boolean {
  const theirs = bundleCommit(version);
  if (!theirs || !own || own === 'unknown') return false;
  return !(theirs.startsWith(own) || own.startsWith(theirs));
}

/**
 * 4083: the partner reloaded during the wait when its build differed from this
 * page's at either end of it. 29.10 freund still ran 34ac227be when elternteil
 * sent its pictures on 425bd60a9 at 17:23Z and named 425bd60a9 at 17:26:04Z —
 * nine seconds before the wait ended, so the end alone saw no reload.
 */
export function partnerReloadedDuringWait(before: string | null | undefined, after: string | null | undefined, own: string): boolean {
  return partnerOnOtherBuild(before, own) || partnerOnOtherBuild(after, own);
}

/** 4088: a page younger than this when its wait begins has only just built its lines. */
export const YOUNG_PAGE_MS = 60_000;

/**
 * 4088: did this page start just now — `ageMs` since its load
 * (`performance.now()`)? 29.10 freund's page started for ad7ac9117 at
 * 19:01:44Z and sent its picture one second later; grosseltern had taken the
 * same build at 19:01:30Z, so no build differed, and no receipt came within
 * the 120 s. The next pictures, two minutes on, were answered.
 */
export function pageJustStarted(ageMs: number): boolean {
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < YOUNG_PAGE_MS;
}

/**
 * Waits for the partner's receipt of `nonce`. 4073: a code delivery reloads
 * every test device, each at its own round — 29.10 elternteil already ran
 * 5059ca3d4 and sent its picture at 15:12Z, freund took the same build only at
 * 15:16Z, and no receipt came within the 120 s. When the wait ends
 * without it and the partner's last result still names another build, the
 * partner is reloading right then: the wait goes on once, the red names both
 * builds. A partner on this page's build gets no second wait.
 * 4080: several nonces (media.pictures) wait for all of them, the first wait
 * `firstMs` long — freund's three pictures went red the same way at 16:44Z.
 * 4088: a wait begun by a page that only just started gets the second wait
 * as well — after a code delivery both sides rebuild their line.
 */
export function waitForReceipt(
  p: Partner,
  nonces: string | readonly string[],
  signal: AbortSignal,
  what: string,
  firstMs: number = RECEIPT_WAIT_MS,
): Promise<void> {
  const all = typeof nonces === 'string' ? [nonces] : nonces;
  return waitForPartner(p, () => all.every((n) => hasReceipt(p.deviceId, n)), CHAT_EVENTS, signal, what, firstMs);
}

/** 6838: a wait that ends this much later than its time ran on a page the system had put to sleep. */
const SLEPT_MS = 15_000;

/**
 * Waits for anything the partner's device has to answer, with the second wait
 * `waitForReceipt` describes. 6838: this device asleep during the wait gets it
 * too — 23.12. the iPhone stood still inside family.pocket-receipt, its 120 s
 * ended after 206, and the partner had no line to answer on.
 */
export async function waitForPartner(
  p: Partner,
  test: () => boolean,
  events: string[],
  signal: AbortSignal,
  what: string,
  firstMs: number = RECEIPT_WAIT_MS,
): Promise<void> {
  const ageMs = typeof performance === 'undefined' ? Number.NaN : performance.now();
  const partnerBuild = async () => (await fetchRoles())?.find((r) => r.role === p.role)?.lastVersion ?? null;
  // 4083: the partner's build when the wait starts, read beside it — not in front of it.
  const before = partnerBuild().catch(() => null);
  const startedAt = Date.now();
  try {
    await waitFor(test, events, firstMs, signal, what);
    return;
  } catch (e) {
    if (signal.aborted) throw e;
    const tookMs = Date.now() - startedAt;
    const own = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '';
    const [was, theirs] = await Promise.all([before, partnerBuild().catch(() => null)]);
    if (test()) return;
    const first = `erst ${Math.round(firstMs / 1000)} s, dann`;
    if (partnerReloadedDuringWait(was, theirs, own)) {
      const ran = partnerOnOtherBuild(theirs, own) ? theirs : was;
      await waitFor(test, events, RECEIPT_RELOAD_WAIT_MS, signal,
        `${what}, auch nicht nach dem Neuladen dort (es lief ${ran === theirs ? 'zuletzt' : 'beim Senden'} auf ${ran}, dieses Gerät auf ${own}; ${first}`);
    } else if (pageJustStarted(ageMs)) {
      await waitFor(test, events, RECEIPT_RELOAD_WAIT_MS, signal,
        `${what}, auch nicht nach dem Start dieser Seite (sie war beim Senden ${Math.round(ageMs / 1000)} s alt; ${first}`);
    } else if (tookMs > firstMs + SLEPT_MS) {
      await waitFor(test, events, RECEIPT_RELOAD_WAIT_MS, signal,
        `${what}, auch nicht nach dem Aufwachen dieses Geräts (es schlief beim Warten ${Math.round((tookMs - firstMs) / 1000)} s; ${first}`);
    } else throw e;
  }
}
