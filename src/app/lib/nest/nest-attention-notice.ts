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
 *    shell's wake notice of kind `nest`, named here (`nativeEnrichWakeup`); the
 *    kind and the shells' close come with part 3 (5562).
 *
 * What this device announced lies only here (`aregoland_nest_attention_announced`).
 */
import i18n from "@/i18n/i18n";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { getNestByteTransport, type NestDeviceEndpoint, type NestSettings } from "@/app/lib/nest/nest-byte-transport";
import { nestFullReports } from "@/app/lib/nest/nest-upload-queue";
import { NEST_ATTENTION_HIDDEN_EVENT, nestAttentionKey, noteNestReasons, readNestHidden } from "@/app/lib/nest/nest-attention-sync";
import { attentionReasons } from "@/app/components/cloud/nest-state";
import { nestNoticeDecision, nestNoticeTag } from "@/app/components/cloud/nest-notice";
import { decideNotif } from "@/app/lib/notif-gate";
import { appIsVisible, closeAppNotifications, postAppNotification } from "@/app/lib/app-notification";
import { targetForNest } from "@/app/lib/notification-tap";
import { encodeNotificationTarget } from "@/app/lib/notification-target";
import { nativeEnrichWakeup } from "@/app/lib/native/bridge";

const ANNOUNCED_KEY = localKey("aregoland_nest_attention_announced", {
  stays: "marker",
  why: "Welche Nest-Gründe dieses Gerät schon gemeldet hat — damit dieselbe Meldung nicht jede Minute wiederkommt.",
});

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

/** Decide one Nest from what was last read and its hidden set now; post or close. */
function settle(nestKey: string, k: Known, hidden: readonly string[]): void {
  const before = readAnnouncedAll()[nestKey] ?? [];
  const d = nestNoticeDecision(k.keys, hidden, before);
  const tag = nestNoticeTag(nestKey);
  if (d.close) closeAppNotifications(tag);
  let keep = d.announced;
  if (d.post) {
    const gate = decideNotif("nest");
    if (gate.show) {
      const title = i18n.t("cloud.nestPage.noticeTitle");
      const target = targetForNest(nestKey);
      if (!appIsVisible()) nativeEnrichWakeup("nest", title, k.name, encodeNotificationTarget(target));
      postAppNotification(title, { body: k.name, icon: "/favicon.ico", tag, silent: !gate.sound }, target);
    } else if (gate.enabled) {
      // Quiet hours (or a quiet mode): not announced yet — it comes when they end.
      keep = before.filter((x) => k.keys.includes(x));
    }
  }
  if (keep.join("\n") !== before.join("\n")) writeAnnounced(nestKey, keep);
}

/** The Nest's name: what it reports, else its address. */
function nameOf(settings: NestSettings, url: string): string {
  return settings.deviceName?.trim() || url;
}

let running = false;

/**
 * One round over the Nests the bridge is about to sync (it leaves out a Nest in
 * its refusal pause). A Nest that does not answer keeps its last state — an
 * unanswered round neither posts nor closes.
 */
export async function checkNestAttention(endpoints: readonly NestDeviceEndpoint[]): Promise<void> {
  if (running) return;
  running = true;
  try {
    wireHiddenListener();
    const transport = getNestByteTransport();
    for (const ep of endpoints) {
      const r = await transport.fetchNestSettingsState(ep.url).catch(() => null);
      if (!r || r.kind !== "ok") continue;
      const nestKey = nestAttentionKey(ep.deviceId || r.settings.deviceId, ep.url);
      const full = !!nestFullReports().get(ep.url);
      const keys = attentionReasons(r.settings, full, (key, o) => i18n.t(key, o)).map((x) => x.key);
      const hidden = noteNestReasons(nestKey, ep.url, keys);
      const k: Known = { url: ep.url, name: nameOf(r.settings, ep.url), keys };
      known.set(nestKey, k);
      settle(nestKey, k, hidden);
    }
  } finally {
    running = false;
  }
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
