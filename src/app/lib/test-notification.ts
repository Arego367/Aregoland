/**
 * Test-Benachrichtigung — „kommt bei mir überhaupt etwas an?"
 *
 * Ein Knopf in den Benachrichtigungs-Einstellungen schickt eine ECHTE Meldung
 * an das eigene Gerät. Sie nimmt denselben Weg wie eine echte: Weckruf zum
 * Server → Plattform-Push → zurück aufs Gerät → Anzeige durch die native Hülle
 * bzw. den Service Worker. Eine lokal gemalte Einblendung wäre wertlos — sie
 * bewiese nur, dass die App noch läuft, und gäbe falsche Sicherheit.
 *
 * Drei Dinge machen den Test aussagekräftig:
 *  • Die Wartezeit liegt beim SERVER (`sendTestWakeup`, `delay_ms`), damit der
 *    Nutzer die App zumachen / das Handy sperren kann. Genau dieser Fall —
 *    Meldung am gesperrten Bildschirm — ist der, den sonst niemand allein prüfen
 *    kann; ein Zeitgeber in der App liefe nicht, weil das Handy sie einfriert.
 *  • Gezogen wird NUR aus eingeschalteten Kategorien. Zöge der Test eine
 *    abgeschaltete, käme nichts an und der Nutzer hielte den Test für kaputt,
 *    obwohl alles richtig funktioniert.
 *  • Die Meldung sagt, welcher Typ getestet wurde („Test-Benachrichtigung ·
 *    Neuer Termin"), damit sie niemand für eine echte hält.
 *
 * Kommt der Test an, während die App SICHTBAR ist, zeigt weder Hülle noch
 * Service Worker eine System-Meldung (das ist ihr normales Verhalten — die
 * offene App meldet selbst). Damit der Test dann nicht wie „nichts passiert"
 * aussieht, hört {@link initTestNotificationInbox} auf den zurückkommenden
 * Weckruf und meldet die Ankunft in die Oberfläche.
 */

import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { loadNotifSettings, type NotifSettings } from "@/app/lib/notif-settings";
import {
  TEST_NOTIFICATION_KINDS,
  enabledTestKinds as enabledTestKindsPure,
  pickTestKind,
  type TestNotificationKind,
} from "@/app/lib/test-notification-kinds";
import { sendTestWakeup, type TestWakeupResult } from "@/app/lib/signal/push-wakeup";
import { logDiag } from "@/app/lib/diagnostics";
import { showAppToast } from "@/app/lib/app-toast";
import i18n from "@/i18n/i18n";

/**
 * Wartezeit bis zum Versand. Lang genug, um die App zuzumachen und das Handy zu
 * sperren, kurz genug, dass niemand ratlos wartet. Der Server deckelt bei 30 s.
 */
export const TEST_NOTIFICATION_DELAY_MS = 10_000;

export { TEST_NOTIFICATION_KINDS, type TestNotificationKind } from "@/app/lib/test-notification-kinds";

/** Meldungstext eines Weck-Typs (für die Oberfläche). */
export function testKindLabel(kind: string): string {
  const found = TEST_NOTIFICATION_KINDS.find((k) => k.kind === kind);
  return found ? i18n.t(found.labelKey) : kind;
}

/** Wie {@link enabledTestKindsPure}, aber mit den gespeicherten Schaltern. */
export function enabledTestKinds(notif: NotifSettings = loadNotifSettings()): TestNotificationKind[] {
  return enabledTestKindsPure(notif);
}

/**
 * Test auslösen: zieht einen eingeschalteten Typ und lässt den Server den
 * Weckruf nach {@link TEST_NOTIFICATION_DELAY_MS} an das eigene Gerät schicken.
 *
 * Gibt zurück, welcher Typ gezogen wurde und was der Server gesagt hat — die
 * Oberfläche zeigt beides an (auch das „dieses Gerät ist gar nicht angemeldet",
 * das der wichtigste Befund überhaupt ist).
 */
export async function sendTestNotification(
  /** 2955iu: the test mode names the type and sends at once; the button draws and waits. */
  opts: { kind?: string; delayMs?: number } = {},
): Promise<
  TestWakeupResult & { kind?: string; delayMs?: number }
> {
  const identity = loadIdentity();
  if (!identity) return { ok: false, reason: "no_identity" };
  const kind = opts.kind ?? pickTestKind(loadNotifSettings())?.kind;
  if (!kind) return { ok: false, reason: "all_off" };
  const delayMs = opts.delayMs ?? TEST_NOTIFICATION_DELAY_MS;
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

/**
 * Ankunft mitbekommen (die Benachrichtigungs-Einstellungen zeigen sie an).
 * Solange mindestens ein Mithörer angemeldet ist, zeigt die Ankunft KEINE
 * Einblendung — die Seite sagt es dann selbst, doppelt wäre nur Lärm.
 */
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
  if (handlers.size > 0) {
    for (const h of [...handlers]) h(kind, appVisible);
    return;
  }
  // Niemand schaut auf die Einstellungs-Seite (Nutzer ist weitergezogen) —
  // dann sagt es die Einblendung.
  // Der Weckruf kommt ASYNCHRON an, oft Minuten später und auf einem anderen
  // Bildschirm — insofern ein Ereignis, kein unmittelbares Ergebnis eines
  // Knopfdrucks. Als Toast bleibt er darum erlaubt, muss aber an seine Stelle
  // führen (`0 App Module.md` 0.1.20): zurück in die Benachrichtigungs-
  // Einstellungen, wo der Test gestartet wurde und sein Ergebnis hingehört.
  showAppToast({
    text: i18n.t("settings.notifTestArrivedToast", { type: testKindLabel(kind) }),
    type: "success",
    onClick: () => window.dispatchEvent(new Event("aregoland-open-notifications")),
  });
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
