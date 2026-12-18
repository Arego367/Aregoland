/**
 * „Dein Nest braucht deine Aufmerksamkeit" as a notification (5561, part 2 of
 * 5152; designer build order 5152j, Aras Q1220–Q1222; card 10 10.60).
 *
 * Until now the app asked a Nest's settings only while its Wolke page was
 * open. This light watcher rides in FRONT of the Nest sync bridge's minute
 * round (no timer and no wake-up of its own, rule 140): it reads each Nest's
 * settings, runs the page's `attentionReasons`, and posts one notice per Nest
 * when the box NEWLY shows (`nestNoticeDecision`, components/cloud/nest-notice.ts).
 *
 *  - Title „Dein Nest braucht deine Aufmerksamkeit", body the Nest's name —
 *    NEVER the reason (Q1220). Tag `nest-attention-<nestKey>`: a new one
 *    replaces the old. No button on it.
 *  - Tap → `{ screen: "nest", nestId }`: Wolke › that Nest's page at its box.
 *  - „Ausblenden" (here or on another own device, 5560) and reasons gone close
 *    it (`closeAppNotifications`). Swiping it away hides nothing.
 *  - Category `nest` of Einstellungen › Benachrichtigungen (`decideNotif`,
 *    quiet hours too). Off: nothing is posted, the box stays. In quiet hours
 *    the reason is not marked announced — it comes when they end.
 *  - The Android shell has no web `Notification`: there the notice is the
 *    shell's wake notice of kind `nest`, named here (`nativeEnrichWakeup`) and
 *    withdrawn when no Nest has an un-hidden reason left (`nativeWithdrawWakeup`).
 *    The iPhone app takes its delivered `nest` notices back the same way (5662).
 *  - 5562 (part 3): the Nest wakes this device through the server (kind `nest`);
 *    the shell has drawn its coarse „Dein Nest braucht deine Aufmerksamkeit"
 *    before the page could ask. `settleNestWake` asks the Nest at once and takes
 *    that coarse notice back when every reason is hidden here (or gone).
 *
 * What this device announced lies only here (`aregoland_nest_attention_announced`).
 *
 * 5740 (designer 5740f): a guest place (5738) is read with the guest's reasons
 * only (`full`, `leaving:<until>`) and named „Nest von {Name}". The same round
 * notes when this device saw a guest place leaving (`noteGuestPlace`) and takes
 * the place out of the Nest list once it is wiped (`guestPlaceGone`); the list
 * travels to the own devices by itself (pot `nest_endpoints`).
 */
import i18n from "@/i18n/i18n";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { getNestByteTransport, type NestDeviceEndpoint, type NestSettings } from "@/app/lib/nest/nest-byte-transport";
import { nestFullReports } from "@/app/lib/nest/nest-upload-queue";
import { nestMailReasons, nestMailView, readNestMail } from "@/app/lib/nest/nest-mail-state";
import { shownNestName } from "@/app/lib/nest/nest-name";
import { NEST_ATTENTION_HIDDEN_EVENT, nestAttentionKey, noteNestReasons, readNestHidden } from "@/app/lib/nest/nest-attention-sync";
import { attentionReasons, guestNestName, guestPlaceGone, guestPlaceOf, leavingUntil } from "@/app/components/cloud/nest-state";
import { nestNoticeDecision, nestNoticeTag } from "@/app/components/cloud/nest-notice";
import { decideNotif } from "@/app/lib/notif-gate";
import { appIsVisible, closeAppNotifications, postAppNotification } from "@/app/lib/app-notification";
import { targetForNest } from "@/app/lib/notification-tap";
import { encodeNotificationTarget } from "@/app/lib/notification-target";
import { nativeEnrichWakeup, nativeWithdrawWakeup } from "@/app/lib/native/bridge";

/** The tag of the shell's coarse notice for the wake kind `nest` (sw.ts tags by kind). */
const COARSE_TAG = "nest";

const ANNOUNCED_KEY = localKey("aregoland_nest_attention_announced", {
  stays: "marker",
  why: "Welche Nest-Gründe dieses Gerät schon gemeldet hat — damit dieselbe Meldung nicht jede Minute wiederkommt.",
});

const GUEST_LEAVING_KEY = localKey("aregoland_nest_guest_leaving", {
  stays: "marker",
  why: "Wann ein Gast-Platz auf einem fremden Nest gelöscht wird, wie dieses Gerät es zuletzt gelesen hat — damit es den Platz danach von selbst aus der Liste nimmt.",
});

function readGuestLeaving(): Record<string, number> {
  try {
    const v = JSON.parse(readLocal(GUEST_LEAVING_KEY) || "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
    return out;
  } catch {
    return {};
  }
}

function writeGuestLeaving(id: string, until: number | null): void {
  const all = readGuestLeaving();
  if ((all[id] ?? null) === until) return;
  if (until == null) delete all[id];
  else all[id] = until;
  writeLocal(GUEST_LEAVING_KEY, JSON.stringify(all));
}

/** The id a guest place's marker is kept under — its Nest address and its id there. */
const guestId = (ep: NestDeviceEndpoint) => `${ep.url}#${ep.placeId ?? ""}`;

/**
 * 5740 item 6: after one settings read of a guest place — note its end when it
 * says so, and take it out of the Nest list once it is wiped (at its end, or
 * when it no longer answers its key after this device saw it leaving). Returns
 * whether it was taken out. An own Nest is never touched.
 */
export function noteGuestPlace(ep: NestDeviceEndpoint, r: { kind: string; settings?: NestSettings } | null, now = Date.now()): boolean {
  if (!guestPlaceOf(ep)) return false;
  const id = guestId(ep);
  const kind = r?.kind ?? "unreachable";
  const until = kind === "ok" ? leavingUntil(r?.settings) : null;
  if (kind === "ok") writeGuestLeaving(id, until);
  if (!guestPlaceGone(kind, until, readGuestLeaving()[id] ?? null, now)) return false;
  const transport = getNestByteTransport();
  const list = transport.getStoredEndpoints();
  const next = list.filter((e) => !(e.guest && e.url === ep.url && e.placeId === ep.placeId));
  if (next.length !== list.length && !transport.setEndpoints(next)) return false;
  writeGuestLeaving(id, null);
  return true;
}

/** What the watcher last read of one Nest. */
interface Known { url: string; name: string; keys: string[] }
const known = new Map<string, Known>();

function readAnnouncedAll(): Record<string, string[]> {
  try {
    const v = JSON.parse(readLocal(ANNOUNCED_KEY) || "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, string[]> = {};
    for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
      if (Array.isArray(list)) out[k] = list.filter((x): x is string => typeof x === "string");
    }
    return out;
  } catch {
    return {};
  }
}

function writeAnnounced(nestKey: string, keys: string[]): void {
  const all = readAnnouncedAll();
  if (keys.length === 0) delete all[nestKey];
  else all[nestKey] = keys;
  writeLocal(ANNOUNCED_KEY, JSON.stringify(all));
}

/** Does any Nest last read still have a reason that is not hidden on this device? */
function anyOpen(): boolean {
  for (const [nestKey, k] of known) {
    const hidden = readNestHidden(nestKey, k.url);
    if (k.keys.some((x) => !hidden.includes(x))) return true;
  }
  return false;
}

/**
 * 5665i: the Nest a tapped COARSE notice (the wake knows no Nest) should open.
 * The only Nest entered, else the one this device last saw with a reason not
 * hidden here, else the one it last announced; null = several and none known
 * (the Wolke list stays, the person picks).
 */
export function nestToOpenOnTap(endpoints: readonly NestDeviceEndpoint[]): NestDeviceEndpoint | null {
  if (endpoints.length === 1) return endpoints[0];
  const byKey = (nestKey: string) => endpoints.find((e) => nestAttentionKey(e.deviceId, e.url) === nestKey) ?? null;
  for (const [nestKey, k] of known) {
    const hidden = readNestHidden(nestKey, k.url);
    if (k.keys.some((x) => !hidden.includes(x)) && byKey(nestKey)) return byKey(nestKey);
  }
  for (const [nestKey, list] of Object.entries(readAnnouncedAll())) {
    if (list.length && byKey(nestKey)) return byKey(nestKey);
  }
  return null;
}

/** Take the shell's coarse `nest` notice back (web: its tag; Android: the kind's notice; iPhone: its delivered `nest` notices, 5662). */
function closeCoarse(): void {
  closeAppNotifications(COARSE_TAG);
  nativeWithdrawWakeup("nest");
}

/** Decide one Nest from what was last read and its hidden set now; post or close. Returns whether it posted. */
function settle(nestKey: string, k: Known, hidden: readonly string[]): boolean {
  const before = readAnnouncedAll()[nestKey] ?? [];
  const d = nestNoticeDecision(k.keys, hidden, before);
  const tag = nestNoticeTag(nestKey);
  let posted = false;
  if (d.close) {
    closeAppNotifications(tag);
    // Android keeps ONE notice for the kind `nest`: it goes only when no Nest has anything open.
    if (!anyOpen()) nativeWithdrawWakeup("nest");
  }
  let keep = d.announced;
  if (d.post) {
    const gate = decideNotif("nest");
    if (gate.show) {
      const title = i18n.t("cloud.nestPage.noticeTitle");
      const target = targetForNest(nestKey);
      if (!appIsVisible()) nativeEnrichWakeup("nest", title, k.name, encodeNotificationTarget(target));
      postAppNotification(title, { body: k.name, icon: "/favicon.ico", tag, silent: !gate.sound }, target);
      posted = true;
    } else if (gate.enabled) {
      // Quiet hours (or a quiet mode): not announced yet — it comes when they end.
      keep = before.filter((x) => k.keys.includes(x));
    }
  }
  if (keep.join("\n") !== before.join("\n")) writeAnnounced(nestKey, keep);
  return posted;
}

/** The Nest's name as everywhere else (6592, nest-name.ts): never its address; a guest place „Nest von {Name}" (5740). */
function nameOf(settings: NestSettings, ep: NestDeviceEndpoint): string {
  const guest = guestPlaceOf(ep);
  if (guest) return guestNestName(guest, (key, o) => i18n.t(key, o));
  return shownNestName(ep.deviceId || settings.deviceId, settings.deviceName, i18n.t("settings.deviceArtNest"));
}

/** What one round saw: how many Nests answered, and whether it posted a notice. */
export interface NestAttentionRound { answered: number; posted: boolean }

let running: Promise<NestAttentionRound> | null = null;

/**
 * One round over the Nests the bridge is about to sync (it leaves out a Nest in
 * its refusal pause). A Nest that does not answer keeps its last state — an
 * unanswered round neither posts nor closes. A call while a round runs waits
 * for that round instead of starting a second one.
 */
export function checkNestAttention(endpoints: readonly NestDeviceEndpoint[], notAsked: (ep: NestDeviceEndpoint) => boolean = () => false): Promise<NestAttentionRound> {
  if (running) return running;
  running = runRound(endpoints, notAsked).finally(() => { running = null; });
  return running;
}

/** `notAsked` (6590): a Nest in its refusal pause is not asked its settings — only its mail state counts. */
async function runRound(endpoints: readonly NestDeviceEndpoint[], notAsked: (ep: NestDeviceEndpoint) => boolean): Promise<NestAttentionRound> {
  const round: NestAttentionRound = { answered: 0, posted: false };
  wireHiddenListener();
  const transport = getNestByteTransport();
  for (const ep of endpoints) {
    const r = notAsked(ep) ? null : await transport.fetchNestSettingsState(ep.url).catch(() => null);
    // 5740: a guest place notes its end; once wiped it leaves the list (and is not read on).
    if (ep.guest && noteGuestPlace(ep, r)) continue;
    // 6590: the own Nest's mail state (this device's rounds) is the box's first
    // reason — and it counts also when the Nest does not answer its settings,
    // which is just when its mail is not picked up.
    const mail = ep.guest ? [] : nestMailReasons(nestMailView(readNestMail(ep.deviceId)), (key, o) => i18n.t(key, o)).map((x) => x.key);
    if (!r || r.kind !== "ok") {
      if (!mail.length || !ep.deviceId) continue;
      const nestKey = nestAttentionKey(ep.deviceId, ep.url);
      const before = known.get(nestKey);
      // Not answering: the other reasons stand as last seen, only the mail reason is new.
      const keys = [...mail, ...(before?.keys ?? []).filter((x) => !x.startsWith("mail:"))];
      const hidden = noteNestReasons(nestKey, ep.url, keys);
      const k: Known = { url: ep.url, name: before?.name ?? shownNestName(ep.deviceId, null, i18n.t("settings.deviceArtNest")), keys };
      known.set(nestKey, k);
      if (settle(nestKey, k, hidden)) round.posted = true;
      continue;
    }
    round.answered++;
    const nestKey = nestAttentionKey(ep.deviceId || r.settings.deviceId, ep.url);
    const full = !!nestFullReports().get(ep.url);
    const keys = [...mail, ...attentionReasons(r.settings, full, (key, o) => i18n.t(key, o), Date.now(), guestPlaceOf(ep)).map((x) => x.key)];
    const hidden = noteNestReasons(nestKey, ep.url, keys);
    const k: Known = { url: ep.url, name: nameOf(r.settings, ep), keys };
    known.set(nestKey, k);
    if (settle(nestKey, k, hidden)) round.posted = true;
  }
  return round;
}

/**
 * 5562: the Nest woke this device (wake kind `nest`). The shell drew its coarse
 * notice before the page could ask anything — now ask the Nest itself and run
 * the same decision. Nothing un-hidden left on this device → the coarse notice
 * goes. The page posted its own (named) notice → the coarse one goes too on the
 * web (on Android the enrich already replaced it). No Nest answered → it stays:
 * this device cannot tell, and the Nest said there is something new.
 */
export async function settleNestWake(endpoints: readonly NestDeviceEndpoint[]): Promise<NestAttentionRound> {
  const round = await checkNestAttention(endpoints);
  if (round.answered === 0) return round;
  if (!anyOpen()) closeCoarse();
  else if (round.posted) closeAppNotifications(COARSE_TAG);
  return round;
}

let listening = false;

/** „Ausblenden" here or arriving from another own device closes the notice at once. */
function wireHiddenListener(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener(NEST_ATTENTION_HIDDEN_EVENT, () => {
    for (const [nestKey, k] of known) settle(nestKey, k, readNestHidden(nestKey, k.url));
  });
}
