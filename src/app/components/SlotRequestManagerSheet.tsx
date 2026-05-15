/**
 * SlotRequestManagerSheet (1148f) — Bottom-Sheet-Manager für persönliche
 * Terminanfragen (gesendete Outbox + empfangene Inbox in einer Liste).
 *
 * Aufruf:
 *  - Plus-Dropdown im Alltag-Header → „Termin anfragen" (5.28)
 *  - Header-Inbox-Glocke (Badge mit pending-Count)
 *  - Outbox-Link im SlotRequestForm-Header (5.33)
 *
 * Foundation: EntityManagerSheet/EntityManagerRow (5.43).
 *
 * Liste: Outbox- und Inbox-Einträge kombiniert, sortiert nach createdAt
 * (sentAt bzw. receivedAt) absteigend. Status-Pille pro Eintrag.
 * Aufklapp:
 *   - Empfangene pending → „Annehmen" / „Ablehnen" / „Alternative vorschlagen"
 *     (Annehmen + Alternative öffnen SlotPickerModal; Ablehnen schickt
 *     direkt slot_response decline)
 *   - Gesendete pending → „Zurückziehen" (rein lokal — kein P2P-Paket)
 *   - Resolved → read-only-Anzeige
 *
 * „+ neue Anfrage" → öffnet das bestehende SlotRequestForm (Sub-Modal).
 */

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Calendar, Check, Clock, Inbox, Send, XCircle, ArrowRight, Undo2 } from "lucide-react";
import { EntityManagerSheet, EntityManagerRow } from "./EntityManagerSheet";
import { loadIdentity } from "@/app/auth/identity";
import {
  updateSlotOutboxStatus,
  updateSlotRequestStatus,
  type OutboxSlotRequest,
  type ReceivedSlotRequest,
  type SlotRequestStatus,
} from "@/app/lib/slot-requests";
import type { SlotResponseMessage } from "@/app/lib/p2p-manager";

// ── Combined-Item-Typ ──────────────────────────────────────────────────────

type ManagerItem =
  | { direction: "incoming"; createdAt: string; request: ReceivedSlotRequest }
  | { direction: "outgoing"; createdAt: string; entry: OutboxSlotRequest };

// ── Status-Pille ───────────────────────────────────────────────────────────

function statusToneClass(status: SlotRequestStatus): string {
  switch (status) {
    case "pending":
      return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    case "accepted":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
    case "declined":
      return "bg-rose-500/15 text-rose-300 border-rose-500/30";
    case "countered":
      return "bg-blue-500/15 text-blue-300 border-blue-500/30";
    case "withdrawn":
      return "bg-gray-500/15 text-gray-300 border-gray-500/30";
  }
}

function StatusPill({ status }: { status: SlotRequestStatus }) {
  const { t } = useTranslation();
  return (
    <span
      className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${statusToneClass(status)}`}
    >
      {t(`calendar.slotRequestManager.status.${status}`)}
    </span>
  );
}

// ── Slot-Übersicht (read-only) ─────────────────────────────────────────────

function SlotList({
  slots,
  highlight,
}: {
  slots: { date: string; start: string; end: string }[];
  highlight?: { date: string; start: string; end: string } | null;
}) {
  return (
    <ul className="space-y-1.5">
      {slots.map((s, i) => {
        const isResolved =
          highlight &&
          highlight.date === s.date &&
          highlight.start === s.start &&
          highlight.end === s.end;
        return (
          <li
            key={i}
            className={`flex items-center gap-2 text-xs rounded-lg px-2.5 py-1.5 border ${
              isResolved
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                : "bg-gray-800/60 border-gray-700 text-gray-200"
            }`}
          >
            <Calendar size={12} className="text-gray-400 shrink-0" />
            <span className="font-medium">{s.date}</span>
            <Clock size={12} className="text-gray-400 shrink-0" />
            <span>{s.start} – {s.end}</span>
            {isResolved && <Check size={12} className="ml-auto text-emerald-300" />}
          </li>
        );
      })}
    </ul>
  );
}

// ── Preview-Rows ───────────────────────────────────────────────────────────

function IncomingPreview({ request }: { request: ReceivedSlotRequest }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Inbox size={14} className="text-amber-400 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-white truncate">{request.requesterName}</div>
        <div className="text-xs text-gray-400 truncate">
          {t("calendar.slotRequestManager.direction.incoming")} · {request.candidates.length}{" "}
          {t("calendar.slotRequest.candidates")}
        </div>
      </div>
      <StatusPill status={request.status} />
    </div>
  );
}

function OutgoingPreview({ entry }: { entry: OutboxSlotRequest }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Send size={14} className="text-blue-400 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-white truncate">{entry.recipientName}</div>
        <div className="text-xs text-gray-400 truncate">
          {t("calendar.slotRequestManager.direction.outgoing")} · {entry.candidates.length}{" "}
          {t("calendar.slotRequest.candidates")}
        </div>
      </div>
      <StatusPill status={entry.status} />
    </div>
  );
}

// ── Decline-Helper (P2P-Event dispatchen + lokalen Status setzen) ──────────

function sendDeclineResponse(request: ReceivedSlotRequest): boolean {
  const myIdentity = loadIdentity();
  if (!myIdentity) return false;
  const response: SlotResponseMessage = {
    _t: "slot_response",
    requestId: request.requestId,
    responderAregolandId: myIdentity.aregolandId,
    responderName: myIdentity.displayName,
    kind: "decline",
  };
  window.dispatchEvent(
    new CustomEvent("aregoland-send-slot-response", {
      detail: { response, recipientAregolandId: request.requesterAregolandId },
    }),
  );
  updateSlotRequestStatus(request.requestId, "declined");
  return true;
}

// ── Props ───────────────────────────────────────────────────────────────────

export interface SlotRequestManagerSheetProps {
  inbox: ReceivedSlotRequest[];
  outbox: OutboxSlotRequest[];
  /** Öffnet den SlotPickerModal für eine empfangene Anfrage (Slot-Wahl). */
  onOpenPicker: (request: ReceivedSlotRequest, mode: "choose" | "counter") => void;
  /** Öffnet das SlotRequestForm für eine neue Anfrage. */
  onOpenNewRequest: () => void;
  /** Wird nach lokaler Status-Änderung aufgerufen, damit der Parent die State refresht. */
  onChanged: () => void;
  /** Löscht eine Inbox- oder Outbox-Zeile lokal. */
  onRemoveIncoming: (requestId: string) => void;
  onRemoveOutgoing: (requestId: string) => void;
  onClose: () => void;
}

export default function SlotRequestManagerSheet({
  inbox,
  outbox,
  onOpenPicker,
  onOpenNewRequest,
  onChanged,
  onRemoveIncoming,
  onRemoveOutgoing,
  onClose,
}: SlotRequestManagerSheetProps) {
  const { t } = useTranslation();

  const items: ManagerItem[] = useMemo(() => {
    const incoming: ManagerItem[] = inbox.map((r) => ({
      direction: "incoming",
      createdAt: r.receivedAt,
      request: r,
    }));
    const outgoing: ManagerItem[] = outbox.map((o) => ({
      direction: "outgoing",
      createdAt: o.sentAt,
      entry: o,
    }));
    return [...incoming, ...outgoing].sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
    );
  }, [inbox, outbox]);

  const handleDecline = (req: ReceivedSlotRequest) => {
    if (sendDeclineResponse(req)) onChanged();
  };

  const handleWithdraw = (entry: OutboxSlotRequest) => {
    updateSlotOutboxStatus(entry.requestId, "withdrawn");
    onChanged();
  };

  return (
    <EntityManagerSheet
      title={t("calendar.slotRequestManager.title")}
      addLabel={t("calendar.slotRequestManager.add")}
      onAddClick={onOpenNewRequest}
      onClose={onClose}
    >
      {items.length === 0 ? (
        <p className="text-sm text-gray-500 py-6 text-center">
          {t("calendar.slotRequestManager.empty")}
        </p>
      ) : (
        items.map((item) =>
          item.direction === "incoming" ? (
            <EntityManagerRow
              key={`in-${item.request.requestId}`}
              preview={<IncomingPreview request={item.request} />}
              onDelete={() => onRemoveIncoming(item.request.requestId)}
              expandedContent={
                <IncomingDetails
                  request={item.request}
                  onChoose={() => onOpenPicker(item.request, "choose")}
                  onDecline={() => handleDecline(item.request)}
                  onCounter={() => onOpenPicker(item.request, "counter")}
                />
              }
            />
          ) : (
            <EntityManagerRow
              key={`out-${item.entry.requestId}`}
              preview={<OutgoingPreview entry={item.entry} />}
              onDelete={() => onRemoveOutgoing(item.entry.requestId)}
              expandedContent={
                <OutgoingDetails
                  entry={item.entry}
                  onWithdraw={() => handleWithdraw(item.entry)}
                />
              }
            />
          ),
        )
      )}
    </EntityManagerSheet>
  );
}

// ── Aufklapp-Details ───────────────────────────────────────────────────────

function IncomingDetails({
  request,
  onChoose,
  onDecline,
  onCounter,
}: {
  request: ReceivedSlotRequest;
  onChoose: () => void;
  onDecline: () => void;
  onCounter: () => void;
}) {
  const { t } = useTranslation();
  const isPending = request.status === "pending";
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">
          {t("calendar.slotRequestManager.proposedSlots")}
        </div>
        <SlotList slots={request.candidates} highlight={request.resolvedSlot ?? null} />
      </div>

      {request.note && (
        <div className="text-xs text-gray-300 bg-gray-800/50 border border-gray-700 rounded-lg p-2.5">
          „{request.note}"
        </div>
      )}

      {isPending ? (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={onChoose}
            className="flex-1 min-w-[120px] flex items-center justify-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold transition-colors"
          >
            <Check size={14} /> {t("calendar.slotRequestManager.accept")}
          </button>
          <button
            onClick={onDecline}
            className="flex-1 min-w-[100px] flex items-center justify-center gap-1.5 px-3 py-2 bg-gray-800 hover:bg-gray-700 text-rose-300 border border-gray-700 rounded-lg text-xs font-bold transition-colors"
          >
            <XCircle size={14} /> {t("calendar.slotRequestManager.decline")}
          </button>
          <button
            onClick={onCounter}
            className="flex-1 min-w-[140px] flex items-center justify-center gap-1.5 px-3 py-2 bg-amber-600/20 hover:bg-amber-600/30 text-amber-200 border border-amber-700/50 rounded-lg text-xs font-bold transition-colors"
          >
            <ArrowRight size={14} /> {t("calendar.slotRequestManager.counter")}
          </button>
        </div>
      ) : (
        <ResolvedNote status={request.status} resolvedSlot={request.resolvedSlot} />
      )}
    </div>
  );
}

function OutgoingDetails({
  entry,
  onWithdraw,
}: {
  entry: OutboxSlotRequest;
  onWithdraw: () => void;
}) {
  const { t } = useTranslation();
  const isPending = entry.status === "pending";
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">
          {t("calendar.slotRequestManager.proposedSlots")}
        </div>
        <SlotList slots={entry.candidates} highlight={entry.responseSlot ?? null} />
      </div>

      {entry.note && (
        <div className="text-xs text-gray-300 bg-gray-800/50 border border-gray-700 rounded-lg p-2.5">
          „{entry.note}"
        </div>
      )}

      {entry.responseNote && (
        <div className="text-xs text-gray-400 bg-gray-800/30 border border-gray-700/50 rounded-lg p-2.5">
          <span className="font-bold text-gray-300">
            {t("calendar.slotRequestManager.responseNote")}:
          </span>{" "}
          „{entry.responseNote}"
        </div>
      )}

      {isPending ? (
        <button
          onClick={onWithdraw}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-700 rounded-lg text-xs font-bold transition-colors"
        >
          <Undo2 size={14} /> {t("calendar.slotRequestManager.withdraw")}
        </button>
      ) : (
        <ResolvedNote status={entry.status} resolvedSlot={entry.responseSlot} />
      )}
    </div>
  );
}

function ResolvedNote({
  status,
  resolvedSlot,
}: {
  status: SlotRequestStatus;
  resolvedSlot?: { date: string; start: string; end: string };
}) {
  const { t } = useTranslation();
  return (
    <p className="text-xs text-gray-400">
      {t(`calendar.slotRequestManager.resolvedNote.${status}`)}
      {resolvedSlot && (
        <>
          {" "}
          <span className="text-gray-200">
            {resolvedSlot.date} · {resolvedSlot.start} – {resolvedSlot.end}
          </span>
        </>
      )}
    </p>
  );
}
