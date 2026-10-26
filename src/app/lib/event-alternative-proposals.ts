/**
 * Event-Alternative-Proposals — Storage + Helpers für Konflikt-Gegenvorschläge
 * (Welle D / 1080b).
 *
 * Empfangene Gegenvorschläge/Ablehnungen leben in einer Inbox. Der Organizer
 * eines konfliktbehafteten Termins sieht sie im Konflikt-Modal und entscheidet,
 * ob er den Vorschlag übernimmt (verschiebt) oder ignoriert.
 *
 * 3897a: the inbox — read past the shelf, add with merge, resolve — runs in
 * the core (card 5, `core/src/cards/day/frame.rs`); this file is the adapter.
 * The change event stays here.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { localKey } from "@/app/lib/local-store";
import { actDay, askDay } from "@/app/lib/day-core";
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
  /** Bei einer Serie: das Vorkommen, das der Vorschlag verschiebt (Audit P6-3). */
  occurrenceDate?: string;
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

// Declared here for the door list (card 0.78); the core names the key itself.
void INBOX_KEY;

export function loadAlternativeProposals(): ReceivedEventAlternativeProposal[] {
  // Read past the shelf (`localStorage.getItem`), as before: a refused write is not read back.
  return askDay<ReceivedEventAlternativeProposal[]>("alt", "load", {});
}

export function saveAlternativeProposals(items: ReceivedEventAlternativeProposal[]) {
  actDay("alt", "save", { items });
  notifyChange();
}

export function addEventAlternativeProposal(
  entry: Omit<ReceivedEventAlternativeProposal, "resolved">,
): ReceivedEventAlternativeProposal {
  const record = actDay<ReceivedEventAlternativeProposal>("alt", "add", { entry });
  notifyChange();
  return record;
}

export function resolveAlternativeProposal(proposalId: string) {
  if (actDay<boolean>("alt", "resolve", { id: proposalId })) notifyChange();
}

export function subscribeAltProposalsChanged(cb: () => void): () => void {
  const handler = () => cb();
  window.addEventListener("aregoland-alt-proposals-changed", handler);
  return () => window.removeEventListener("aregoland-alt-proposals-changed", handler);
}
