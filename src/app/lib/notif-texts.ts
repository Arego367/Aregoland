/**
 * Pushes the notification texts of the current language into the background
 * paths (2958): the Android shell (SharedPreferences via the native bridge) and
 * the web service worker (IndexedDB). Both build notifications while the app is
 * closed and would otherwise only know the German.
 *
 * Runs at start and on every language change. Only keys the loaded bundle
 * really has are sent — on the first-start vocabulary (no language chosen yet)
 * that is none, and the receivers keep their German.
 *
 * Content-free: interface texts only, nothing about the user.
 */

import i18n, { i18nReady } from "@/i18n/i18n";
import { nativeSetNotifTexts } from "@/app/lib/native/bridge";
import { NOTIF_TEXT_DEFAULTS, NOTIF_TEXT_TABLE, type NotifTextKey, type NotifTexts } from "@/app/lib/notif-text-table";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { appLocale } from "@/app/lib/clock-format";

/** The texts of the loaded language, placeholders as `%1$s`. */
export function computeNotifTexts(): Partial<Record<NotifTextKey, string>> {
  const out: Partial<Record<NotifTextKey, string>> = {};
  for (const [key, src] of Object.entries(NOTIF_TEXT_TABLE) as [NotifTextKey, { i18n: string; arg?: string }][]) {
    if (!i18n.exists(src.i18n)) continue;
    const text = src.arg ? i18n.t(src.i18n, { [src.arg]: "%1$s" }) : i18n.t(src.i18n);
    if (typeof text === "string" && text.trim()) out[key] = text;
  }
  return out;
}

/**
 * 4454bd: lay pushed texts over the German defaults — the core's merge
 * (card 0 part `delivery`, `transport::delivery::tap`): only known keys, only
 * non-empty texts within the limit, a text whose German carries `%1$s` only
 * with it. The receivers get its outcome and take it as it is.
 */
export function mergeNotifTexts(pushed: unknown): NotifTexts {
  let text: string | undefined;
  try { text = JSON.stringify(pushed); } catch { text = undefined; }
  return deliveryAsk<NotifTexts>({ q: "ntTexts", defaults: Object.entries(NOTIF_TEXT_DEFAULTS), pushed: text ?? null });
}

/** The longest text a receiver accepts (the core's number). */
export function notifTextMax(): number {
  return deliveryAsk<number>({ q: "ntTextMax" });
}

export function syncNotifTextsToBackground(): void {
  const texts = mergeNotifTexts(computeNotifTexts());
  const payload = JSON.stringify(texts);
  try {
    // 6785: the shell writes weekdays and times itself — in the app's language, not the phone's.
    nativeSetNotifTexts(JSON.stringify({ ...texts, app_locale: appLocale() }));
  } catch {
    /* no native shell */
  }
  try {
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      void navigator.serviceWorker.ready.then((reg) => {
        reg.active?.postMessage({ type: "SET_NOTIF_TEXTS", texts: payload });
      });
    }
  } catch {
    /* no service worker */
  }
}

/** Push once the language is loaded, and again on every change. Returns the cleanup. */
export function setupNotifTextsSync(): () => void {
  let live = true;
  const onChange = () => {
    if (live) syncNotifTextsToBackground();
  };
  void i18nReady.then(onChange, () => {});
  i18n.on("languageChanged", onChange);
  return () => {
    live = false;
    i18n.off("languageChanged", onChange);
  };
}
