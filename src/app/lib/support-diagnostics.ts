/**
 * The diagnostics that go with ONE support message (3295, Aras: „ich wollte
 * damit Diagnose-Daten senden, das geht aber nicht").
 *
 * The person switches „Diagnose mitsenden" on in the support window; this
 * builds the text from every recording on this device that has entries — the
 * call diagnostics first, then each probe in `DIAG_PROBES` order — the same
 * text the diagnostics page shows and shares (`getCallDiagnosticsText`,
 * `getProbeText`). Nothing is gathered here that is not already in that
 * recording, and nothing goes without the switch: the iron line of the
 * diagnostics (card 2.3.6 — off by default, nothing leaves by itself) holds,
 * the switch IS the manual sharing, for this one message only.
 *
 * The text goes to our server with the message (support-message.ts) and lands
 * as `diagnose.txt` on the same Forgejo issue — for Aras, never for the model.
 */
import { DIAG_PROBES, getProbeText, probeCount } from "@/app/lib/diagnostics";
import { callDiagnosticsCount, getCallDiagnosticsText } from "@/app/lib/call-diagnostics";

/**
 * The most characters that go — `SUPPORT_DIAG_MAX` in
 * signaling-server/support-intake.js. Twelve full recordings are ~300 000.
 */
export const SUPPORT_DIAG_MAX = 500_000;

/** How many entries all recordings on this device hold together. */
export function supportDiagnosticsCount(): number {
  return callDiagnosticsCount() + DIAG_PROBES.reduce((sum, id) => sum + probeCount(id), 0);
}

/**
 * Every recording with entries, one after the other, or "" when there is none.
 * `titleOf` gives a probe's heading (the page's i18n title). Over the limit
 * the oldest part is cut, and the text says so in its first line.
 */
export function buildSupportDiagnostics(titleOf: (id: (typeof DIAG_PROBES)[number]) => string): string {
  const parts: string[] = [];
  if (callDiagnosticsCount() > 0) parts.push(getCallDiagnosticsText());
  for (const id of DIAG_PROBES) {
    if (probeCount(id) > 0) parts.push(getProbeText(id, titleOf(id)));
  }
  const text = parts.join("\n\n");
  if (text.length <= SUPPORT_DIAG_MAX) return text;
  const mark = "(gekürzt: der älteste Teil passte nicht mehr)\n";
  return mark + text.slice(text.length - (SUPPORT_DIAG_MAX - mark.length));
}
