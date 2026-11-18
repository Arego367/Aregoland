/**
 * Self-test wake-up — internal tool of the test mode (2955iu).
 *
 * 5036f (Aras Q915): the settings row „Test-Benachrichtigung" and its arrival
 * toast are gone everywhere. What stays is the path the test devices still
 * need: a signed wake-up to the own device (server → platform push → back to
 * the device), and a listener that notices it coming back. Nothing here shows
 * anything to a person.
 */

import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { loadNotifSettings, type NotifSettings } from "@/app/lib/notif-settings";
import {
  enabledTestKinds as enabledTestKindsPure,
  pickTestKind,
  type TestNotificationKind,
} from "@/app/lib/test-notification-kinds";
import { sendTestWakeup, type TestWakeupResult } from "@/app/lib/signal/push-wakeup";
import { logDiag } from "@/app/lib/diagnostics";

export { type TestNotificationKind } from "@/app/lib/test-notification-kinds";

/** Wie {@link enabledTestKindsPure}, aber mit den gespeicherten Schaltern. */
export function enabledTestKinds(notif: NotifSettings = loadNotifSettings()): TestNotificationKind[] {
  return enabledTestKindsPure(notif);
}

/**
 * Sends the self-test wake-up of `opts.kind` (or one drawn from the switched-on
 * kinds) to the own device; the server waits `opts.delayMs` (default 0).
 * Returns the kind and what the server said — the test mode names refusals.
 */
export async function sendTestNotification(
  opts: { kind?: string; delayMs?: number } = {},
): Promise<
  TestWakeupResult & { kind?: string; delayMs?: number }
> {
  const identity = loadIdentity();
  if (!identity) return { ok: false, reason: "no_identity" };
  const kind = opts.kind ?? pickTestKind(loadNotifSettings())?.kind;
  if (!kind) return { ok: false, reason: "all_off" };
  const delayMs = opts.delayMs ?? 0;
  armed = true;
  logDiag("push", "Test-Weckruf → Server", `typ=${kind} verzögerung=${delayMs}ms`);
  const result = await sendTestWakeup(
    identity.deviceId,
    getSigningKey(identity),
    identity.publicKeyJwk,
    kind,
    delayMs,
  );
  if (!result.ok) armed = false;
  return { ...result, kind, delayMs };
}

// ── Ankunft ─────────────────────────────────────────────────────────────────
//
// Der zurückkommende Weckruf erreicht die App auf zwei Wegen — native Hülle
// (window-Ereignis aus dem FCM-Dienst) und Service Worker (postMessage). Beide
// tragen den Typ und die Test-Markierung; hier laufen sie zusammen.

/** Läuft gerade ein Test? Nur damit eine fremde Meldung nichts auslöst. */
let armed = false;

/**
 * @param kind       gezogener Weck-Typ
 * @param appVisible War die App im Moment der Ankunft SICHTBAR? Dann haben Hülle
 *   und Service Worker bewusst KEINE System-Meldung gezeigt (die offene App
 *   meldet selbst) — die Seite muss das sagen, sonst hält der Nutzer den
 *   Sperrbildschirm für geprüft, obwohl er es nicht war.
 */
type ArrivalHandler = (kind: string, appVisible: boolean) => void;
const handlers = new Set<ArrivalHandler>();

/** Listen for the self-test coming back (the test mode reads it). */
export function onTestNotificationArrived(handler: ArrivalHandler): () => void {
  handlers.add(handler);
  return () => { handlers.delete(handler); };
}

function noteArrival(kind: string): void {
  if (!armed) return; // kein laufender Test → das war ein echter Weckruf
  armed = false;
  // Sichtbarkeit JETZT festhalten: genau sie entscheidet, ob eine System-Meldung
  // gezeigt wurde (Hülle: `isAppVisible`, Web: sichtbarer Client).
  const appVisible = typeof document !== "undefined" && document.visibilityState === "visible";
  logDiag("push", "Test-Weckruf angekommen", `typ=${kind} app-sichtbar=${appVisible ? "ja" : "nein"}`);
  for (const h of [...handlers]) h(kind, appVisible);
}

/**
 * Hängt die beiden Empfangswege an. Einmal beim Start aufrufen (main-app.tsx),
 * damit die Ankunft auch dann bemerkt wird, wenn der Nutzer die Einstellungen
 * inzwischen verlassen hat.
 */
export function initTestNotificationInbox(): () => void {
  // Native Hülle: der FCM-Dienst reicht die (inhaltsfreien) Routing-Felder
  // durch — `test` kommt dort als Zeichenkette '1' an (FCM-Datenfelder sind
  // immer Zeichenketten).
  const onNative = (ev: Event) => {
    const d = (ev as CustomEvent<{ _t?: string; kind?: string; test?: unknown }>).detail;
    if (!d || d._t !== "wakeup" || !d.test) return;
    noteArrival(typeof d.kind === "string" ? d.kind : "message");
  };
  window.addEventListener("aregolandnative:push-wakeup", onNative);

  const onSwMessage = (ev: MessageEvent) => {
    const data = ev.data as { type?: string; kind?: string; test?: unknown } | null;
    if (!data || typeof data !== "object" || data.type !== "push-wakeup" || !data.test) return;
    noteArrival(typeof data.kind === "string" ? data.kind : "message");
  };
  const swContainer = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
  swContainer?.addEventListener("message", onSwMessage);

  return () => {
    window.removeEventListener("aregolandnative:push-wakeup", onNative);
    swContainer?.removeEventListener("message", onSwMessage);
  };
}
