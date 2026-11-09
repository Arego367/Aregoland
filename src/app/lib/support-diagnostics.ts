/**
 * The diagnostics that go with ONE support message (3295, Aras: „ich wollte
 * damit Diagnose-Daten senden, das geht aber nicht").
 *
 * The person switches „Diagnose mitsenden" on in the support window; this
 * builds the text from every recording on this device that has entries — the
 * call diagnostics first, then each probe in `DIAG_PROBES` order — the same
 * text the diagnostics page shows and shares (`getCallDiagnosticsText`,
 * `getProbeText`). Nothing is gathered here that is not already in that
 * recording, and nothing goes without the switch: the switch IS the manual
 * sharing, for this one message only. The one other way out is the daily send
 * of the development phase (2166, diagnostics-auto-send.ts), which builds its
 * text here too — card 2.3.6.
 *
 * The text goes to our server with the message (support-message.ts) and lands
 * as `diagnose.txt` on the same Forgejo issue — for Aras, and since 3303j
 * also read by CC's support agent as data for its draft (card 2.3.9).
 */
import { DIAG_PROBES, getProbeText, probeCount } from "@/app/lib/diagnostics";
import { callDiagnosticsCount, getCallDiagnosticsText } from "@/app/lib/call-diagnostics";

/**
 * The most characters that go — `SUPPORT_DIAG_MAX` in
 * signaling-server/support-intake.js. Twelve full recordings are ~300 000.
 */
export const SUPPORT_DIAG_MAX = 500_000;

/** How many entries all recordings on this device hold together — with `since`, those after it. */
export function supportDiagnosticsCount(since = 0): number {
  return callDiagnosticsCount(since) + DIAG_PROBES.reduce((sum, id) => sum + probeCount(id, since), 0);
}

/**
 * 3630k: the headings a report carries — fixed, in German, whatever language
 * the app speaks. With the i18n title the same section read „Ryšys" on a
 * Lithuanian phone and „Connection" on an English one (#124, #127–#131,
 * 22.10.), and a reader matching sections across reports had to translate.
 * The page itself still shows the person's language.
 */
export const REPORT_TITLE_DE: Record<(typeof DIAG_PROBES)[number], string> = {
  connection: "Verbindung",
  delivery: "Zustellung",
  push: "Push-Zustellung",
  sync: "Geräte-Abgleich",
  day: "Alltag",
  guardian: "Verwalter-Brücke",
  chat: "Chat-Versand",
  cloud: "Wolke-Sicherung",
  discover: "Welt & Entdecken",
  network: "Server- & Netz-Anfragen",
  sensors: "Sensor-Zugriffe",
  speed: "Ladezeiten",
};

/**
 * Every recording with entries, one after the other, or "" when there is none.
 * `titleOf` gives a probe's heading (by default the fixed German one, 3630k). With `since`
 * (2166, the daily send) only the entries after it. Over the limit the oldest
 * part is cut, and the text says so in its first line.
 */
export function buildSupportDiagnostics(
  titleOf: (id: (typeof DIAG_PROBES)[number]) => string = (id) => REPORT_TITLE_DE[id],
  since = 0,
): string {
  const parts: string[] = [];
  if (callDiagnosticsCount(since) > 0) parts.push(getCallDiagnosticsText(since));
  for (const id of DIAG_PROBES) {
    if (probeCount(id, since) > 0) parts.push(getProbeText(id, titleOf(id), since));
  }
  const text = parts.join("\n\n");
  if (text.length <= SUPPORT_DIAG_MAX) return text;
  const mark = "(gekürzt: der älteste Teil passte nicht mehr)\n";
  return mark + text.slice(text.length - (SUPPORT_DIAG_MAX - mark.length));
}
