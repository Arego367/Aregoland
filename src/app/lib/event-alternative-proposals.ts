/**
 * Event-Alternative-Proposals — Storage + Helpers für Konflikt-Gegenvorschläge
 * (Welle D / 1080b).
 *
 * Empfangene Gegenvorschläge/Ablehnungen leben in einer Inbox. Der Organizer
 * eines konfliktbehafteten Termins sieht sie im Konflikt-Modal und entscheidet,
 * ob er den Vorschlag übernimmt (verschiebt) oder ignoriert.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { writeLocal, localKey } from "@/app/lib/local-store";
const INBOX_KEY = localKey("aregoland_calendar_alt_proposals_inbox", {
  stays: "unserved",
  why: "Gegenvorschläge kommen nur auf dem EINEN Ziel-Gerät an; nichts spiegelt sie zu meinen anderen Geräten.",
});

export type AltProposalKind = "counter" | "decline";

export interface ReceivedEventAlternativeProposal {
  proposalId: string;
  eventId: string;
  fromDeviceId: string;
  fromName: ShareableName;
  kind: AltProposalKind;
  counterDate?: string;
  counterStartTime?: string;
  counterDurationMinutes?: number;
  note?: string;
  receivedAt: string;
  /** vom Organizer verbraucht (übernommen/ignoriert) */
  resolved?: boolean;
}

function notifyChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-alt-proposals-changed"));
  }
}

export function loadAlternativeProposals(): ReceivedEventAlternativeProposal[] {
  try {
    const raw = JSON.parse(localStorage.getItem(INBOX_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

export function saveAlternativeProposals(items: ReceivedEventAlternativeProposal[]) {
  writeLocal(INBOX_KEY, JSON.stringify(items));
  notifyChange();
}

export function addEventAlternativeProposal(
  entry: Omit<ReceivedEventAlternativeProposal, "resolved">,
): ReceivedEventAlternativeProposal {
  const items = loadAlternativeProposals();
  const idx = items.findIndex((i) => i.proposalId === entry.proposalId);
  const record: ReceivedEventAlternativeProposal = { ...entry, resolved: false };
  if (idx >= 0) items[idx] = { ...items[idx], ...record };
  else items.push(record);
  saveAlternativeProposals(items);
  return record;
}

export function resolveAlternativeProposal(proposalId: string) {
  const items = loadAlternativeProposals();
  const idx = items.findIndex((i) => i.proposalId === proposalId);
  if (idx >= 0) {
    items[idx].resolved = true;
    saveAlternativeProposals(items);
  }
}

export function removeAlternativeProposal(proposalId: string) {
  const remaining = loadAlternativeProposals().filter((i) => i.proposalId !== proposalId);
  saveAlternativeProposals(remaining);
}

export function subscribeAltProposalsChanged(cb: () => void): () => void {
  const handler = () => cb();
  window.addEventListener("aregoland-alt-proposals-changed", handler);
  return () => window.removeEventListener("aregoland-alt-proposals-changed", handler);
}
