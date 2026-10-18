/**
 * „Einstellungen fürs Melden" (3384, card 0.1.104): what a quick report takes
 * along. A report sent with only „Meldung senden" goes with these defaults —
 * from a message that message and, while „Nachrichten davor mitschicken" is
 * on, the 5 before it; a copy is kept while „Für mich speichern" is on. The
 * window behind the pencil starts from them too and may change them for one
 * report. The PIN for „Weitere Anliegen" is `reports-pin.ts`.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

const SETTINGS_KEY = localKey("aregoland_report_settings", {
  stays: "device",
  why: "Was dieses Gerät beim schnellen Melden mitgibt — die gespeicherten Meldungen liegen nur hier, also gehören auch ihre Voreinstellungen hierher.",
});

/** Fired when a setting changed (the window and the page follow it). */
export const REPORT_SETTINGS_EVENT = "aregoland-report-settings-changed";

export interface ReportSettings {
  /** „Für mich speichern" — on by default. */
  keepCopy: boolean;
  /** „Nachrichten davor mitschicken" — the 5 before a reported message, on by default. */
  sendEarlier: boolean;
}

const DEFAULTS: ReportSettings = { keepCopy: true, sendEarlier: true };

export function loadReportSettings(): ReportSettings {
  try {
    const v = JSON.parse(readLocal(SETTINGS_KEY) ?? "null") as Partial<ReportSettings> | null;
    return {
      keepCopy: typeof v?.keepCopy === "boolean" ? v.keepCopy : DEFAULTS.keepCopy,
      sendEarlier: typeof v?.sendEarlier === "boolean" ? v.sendEarlier : DEFAULTS.sendEarlier,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** @returns whether the store took it. */
export function saveReportSettings(patch: Partial<ReportSettings>): boolean {
  const next = { ...loadReportSettings(), ...patch };
  const ok = writeLocal(SETTINGS_KEY, JSON.stringify(next));
  try { window.dispatchEvent(new Event(REPORT_SETTINGS_EVENT)); } catch { /* tests */ }
  return ok;
}
