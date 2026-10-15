/**
 * „Automatisch senden" — the daily send of the diagnostics recordings, ONLY in
 * the development phase (2166, Aras: „Diese Automatische Sendung und das alle
 * eingeschaltet sind, darf nur in Entwicklung Phase drin sein").
 *
 * While `DEVELOPMENT_PHASE` stands, the switch on the Diagnose page is ON where
 * the person never chose; once a day this module sends what the recordings
 * gathered since the last send — the same text the page shows and the support
 * window's „Diagnose mitsenden" carries (`buildSupportDiagnostics`) — to
 * `POST /support/diagnostics`. The server lays it as `diagnose.txt` on an issue
 * titled „Diagnose (automatisch)" in the private support repo; CC does not
 * hand it to the support agent, the CEO reads it (card 2.3.6).
 *
 * WHAT TRAVELS: the recordings and nothing else — technical steps, no content,
 * IDs shortened, paths masked (diagnostics.ts), plus app version, platform and
 * language like a support message. No AL-ID, no text of the person; the
 * server names the device only by a short pseudonym. A child holds its own
 * switch like every probe; the recording says nothing about the child.
 *
 * When the phase ends `DEVELOPMENT_PHASE` goes to `false`: the switch is gone,
 * nothing is sent, nothing here runs. What else must change then: card 2.3.6.
 *
 * NOT A ROW IN `DELIVERY_RULES`: like the support message (support-message.ts)
 * this goes to our own server, not to another person's devices.
 */
import i18n from "@/i18n/i18n";
import { getSessionToken } from "@/app/auth/session-token";
import { getEditionInfo } from "@/app/lib/edition-version";
import { DEVELOPMENT_PHASE } from "@/app/lib/development-phase";
import { diagKey } from "@/app/lib/diagnostics";
import { buildSupportDiagnostics, supportDiagnosticsCount } from "@/app/lib/support-diagnostics";
import { readLocal, writeLocal } from "@/app/lib/local-store";

/** The bundle's commit (vite `define`), as in support-message.ts. */
declare const __GIT_HASH__: string;

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

const SWITCH_KEY = diagKey("auto_send");
/** When the last daily send arrived (epoch ms) — the next one carries only what came after. */
const SENT_AT_KEY = diagKey("auto_sent_at");

export const AUTO_SEND_EVERY_MS = 24 * 60 * 60_000;
/** How often an open app asks whether the day is over. */
const CHECK_EVERY_MS = 60 * 60_000;
/** The first look waits for the start to settle. */
const FIRST_CHECK_MS = 2 * 60_000;

/** Is the daily send on? Only in the development phase; there ON unless the person switched it off. */
export function isDiagnosticsAutoSendOn(): boolean {
  return DEVELOPMENT_PHASE && readLocal(SWITCH_KEY) !== "false";
}

export function setDiagnosticsAutoSend(on: boolean): void {
  writeLocal(SWITCH_KEY, on ? "true" : "false");
}

/** When the last send arrived, or `null`. */
export function lastDiagnosticsAutoSend(): number | null {
  const n = Number(readLocal(SENT_AT_KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export type AutoSendOutcome = "off" | "not-due" | "no-session" | "nothing-new" | "sent" | "failed";

let running: Promise<AutoSendOutcome> | null = null;

/**
 * One look: sends when the switch is on, a day has passed since the last send,
 * the app has a session and something new was recorded. Exported for the
 * check run; the app calls it through {@link startDiagnosticsAutoSend}.
 */
export function diagnosticsAutoSendTick(now: number = Date.now()): Promise<AutoSendOutcome> {
  if (!running) running = tick(now).finally(() => { running = null; });
  return running;
}

async function tick(now: number): Promise<AutoSendOutcome> {
  if (!isDiagnosticsAutoSendOn()) return "off";
  const last = lastDiagnosticsAutoSend() ?? 0;
  if (now - last < AUTO_SEND_EVERY_MS) return "not-due";
  const token = getSessionToken();
  if (!token) return "no-session";
  if (supportDiagnosticsCount(last) === 0) return "nothing-new";
  const diagnostics = buildSupportDiagnostics((id) => i18n.t(`settings.diagnostics.${id}.title`), last);
  const edition = await getEditionInfo().catch(() => null);
  let res: Response;
  try {
    res = await fetch(`${BASE}/support/diagnostics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token },
      body: JSON.stringify({
        diagnostics,
        version: [edition?.version, typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : ""].filter(Boolean).join("+"),
        platform: edition?.system ?? (edition ? "" : "web"),
        locale: i18n.language ?? "",
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return "failed";
  }
  // `daily_done`: this device already sent today (a second tab, a cleared
  // storage) — counted as sent, so the app does not ask again every hour.
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (res.ok || body?.error === "daily_done") {
    writeLocal(SENT_AT_KEY, String(now));
    return "sent";
  }
  return "failed";
}

let started = false;

/** Once at app start (main-app.tsx). In a build after the phase it does nothing. */
export function startDiagnosticsAutoSend(): void {
  if (!DEVELOPMENT_PHASE || started || typeof window === "undefined") return;
  started = true;
  const look = () => { void diagnosticsAutoSendTick(); };
  setTimeout(() => {
    look();
    setInterval(look, CHECK_EVERY_MS);
  }, FIRST_CHECK_MS);
}
