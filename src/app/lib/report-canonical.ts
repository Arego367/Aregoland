/**
 * The canonical form of a report and its fingerprint (3375bk) — pure, no
 * network, no identity, so the smoke can hold it against signaling's twin
 * (`reportCanonical` in signaling-server/report-intake.js) byte for byte.
 * Used by report-proof.ts.
 *
 * 3642bi: the form and the fingerprint are built in the core
 * (`core/src/cards/app/reports/canonical.rs`) — the cleaning of the words on
 * UTF-16 units, a cut that leaves half a surrogate pair, the device-id check.
 * What stays here is the platform's part: the SHA-256 of each medium's
 * original (reading a blob), handed in as `media`.
 */
import type { ReportItem, ReportReason, ReportTarget } from "@/app/lib/report-send";
import { reportsAsk, reportsReady } from "@/app/lib/reports-core";

export const REPORT_PROOF_VERSION = 1;

async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

type CanonicalInput = {
  target: ReportTarget; reasons: ReadonlyArray<ReportReason>; note: string; items: ReadonlyArray<ReportItem>;
};

/** The form and its fingerprint, from the core — each medium hashed here first. */
async function canonicalOf(input: CanonicalInput): Promise<{ canonical: string; fingerprint: string }> {
  // The rules are in the core's cards module (card 0.134.5): once it stands.
  await reportsReady();
  const items = [];
  for (const it of input.items) {
    const { blob, ...rest } = it;
    // A text message carries no medium; the core leaves `media` out for it.
    const media = it.kind === "text" || !blob ? null : await sha256Hex(await blob.arrayBuffer());
    items.push({ ...rest, media });
  }
  return reportsAsk({ q: "canonical", input: JSON.stringify({ target: input.target, reasons: input.reasons, note: input.note, items }) });
}

/** The canonical form — the same JSON text signaling builds from what arrives. */
export async function reportCanonical(input: CanonicalInput): Promise<string> {
  return (await canonicalOf(input)).canonical;
}

export async function reportFingerprint(input: CanonicalInput): Promise<string> {
  return (await canonicalOf(input)).fingerprint;
}
