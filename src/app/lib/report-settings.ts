/**
 * „Einstellungen fürs Melden" (3384, card 0.1.104): what a quick report takes
 * along. A report sent with only „Meldung senden" goes with these defaults —
 * from a message that message and, while „Nachrichten davor mitschicken" is
 * on, the 5 before it; a copy is kept while „Für mich speichern" is on. The
 * window behind the pencil starts from them too and may change them for one
 * report. The PIN for „Weitere Anliegen" is `reports-pin.ts`.
 */
import { localKey } from "@/app/lib/local-store";
// 3642bi: loading and saving run in the core (`core/src/cards/app/reports.rs`).
import { jsonArg, reportsAct, reportsAskOr, reportsLoaded } from "@/app/lib/reports-core";

export const SETTINGS_KEY = localKey("aregoland_report_settings", {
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

/**
 * While the core's cards module still loads (card 0.134.5) nothing is
 * known yet: both off, so a report sent in that moment takes nothing along
 * the person did not tick — the window and the sheet read again once it
 * stands (CARDS_CORE_READY_EVENT).
 */
export const REPORT_SETTINGS_WHILE_LOADING: ReportSettings = { keepCopy: false, sendEarlier: false };

/** Both on by default; a stored value counts only when it is a boolean. */
export function loadReportSettings(): ReportSettings {
  return reportsAskOr<ReportSettings, ReportSettings>({ q: "settings" }, { ...REPORT_SETTINGS_WHILE_LOADING });
}

/** @returns whether the store took it. */
export function saveReportSettings(patch: Partial<ReportSettings>): boolean {
  // Not there yet: not taken, as a store that refuses (the switch stays).
  if (!reportsLoaded()) return false;
  const done = reportsAct<boolean>({ op: "settingsSave", patch: jsonArg(patch) });
  if (done.event) {
    try { window.dispatchEvent(new Event(REPORT_SETTINGS_EVENT)); } catch { /* tests */ }
  }
  return done.ret;
}
