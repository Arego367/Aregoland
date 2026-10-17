/**
 * The canonical form of a report and its fingerprint (3375bk) — pure, no
 * network, no identity, so the smoke can hold it against signaling's twin
 * (`reportCanonical` in signaling-server/report-intake.js) byte for byte.
 * Used by report-proof.ts.
 */
import type { ReportItem, ReportReason, ReportTarget } from "@/app/lib/report-send";

export const REPORT_PROOF_VERSION = 1;
const NAME_MAX = 80;
const TEXT_MAX = 4000;
const DEVICE_ID = /^AC-[0-9A-Fa-f-]{6,60}$/;

/** signaling's `clean` — line ends unified, control characters out, trimmed, cut. */
function clean(value: string | undefined | null, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max);
}
/** signaling's `oneLine`. */
function oneLine(value: string | undefined | null, max: number): string {
  return clean(value, max).replace(/\s+/g, " ");
}
function deviceIdOf(v: string | null | undefined): string | null {
  return typeof v === "string" && DEVICE_ID.test(v) ? v : null;
}

async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The canonical form — the same JSON text signaling builds from what arrives. */
export async function reportCanonical(input: {
  target: ReportTarget; reasons: ReadonlyArray<ReportReason>; note: string; items: ReadonlyArray<ReportItem>;
}): Promise<string> {
  const messages = [];
  for (const it of input.items) {
    const media = it.kind === "text" || !it.blob ? null : await sha256Hex(await it.blob.arrayBuffer());
    messages.push({
      mine: it.mine,
      name: it.mine ? "" : oneLine(it.name, NAME_MAX),
      deviceId: it.mine ? null : deviceIdOf(it.deviceId),
      at: it.at,
      kind: it.kind,
      text: clean(it.text, TEXT_MAX),
      media,
      reported: it.reported,
    });
  }
  const reasons: ReportReason[] = [];
  for (const r of input.reasons) if (!reasons.includes(r)) reasons.push(r);
  return JSON.stringify({
    v: REPORT_PROOF_VERSION,
    target: { kind: input.target.kind, name: oneLine(input.target.name, NAME_MAX), deviceId: deviceIdOf(input.target.deviceId) },
    reasons,
    note: clean(input.note, TEXT_MAX),
    messages,
  });
}

export async function reportFingerprint(input: Parameters<typeof reportCanonical>[0]): Promise<string> {
  return sha256Hex(new TextEncoder().encode(await reportCanonical(input)));
}
