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
 *   - Gesendete pending → „Zurückziehen" (2944c #7: als `slot_withdraw` an den
 *     Empfänger; eine noch wartende Anfrage geht danach nicht mehr hinaus)
 *   - Resolved → read-only-Anzeige
 *
 * „+ neue Anfrage" → öffnet das bestehende SlotRequestForm (Sub-Modal).
 */

import { useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { Calendar, Check, Clock, Inbox, Send, XCircle, ArrowRight, Undo2 } from "lucide-react";
import Button from "./Button";
import { EntityManagerSheet, EntityManagerRow } from "./EntityManagerSheet";
import { loadIdentity } from "@/app/auth/identity";
import { resolvePeerLabel, ownShareableName } from "@/app/lib/app-helpers";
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
      return "bg-warning-soft text-warning border-warning/30";
    case "accepted":
      return "bg-accent-soft text-accent border-accent/30";
    case "declined":
      return "bg-danger-soft text-danger border-danger/30";
    case "countered":
      return "bg-accent-soft text-accent border-accent/30";
    case "withdrawn":
      return "bg-surface-2 text-fg-muted border-line";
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
                ? "bg-accent-soft border-accent/30 text-accent"
                : "bg-surface border-line text-fg-muted"
            }`}
          >
            <Calendar size={12} className="text-fg-muted shrink-0" />
            <span className="font-medium">{s.date}</span>
            <Clock size={12} className="text-fg-muted shrink-0" />
            <span>{s.start} – {s.end}</span>
            {isResolved && <Check size={12} className="ms-auto text-accent" />}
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
      <Inbox size={14} className="text-warning shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-fg truncate">
          {/* 1187: der mitgereiste Name kann die Kennung oder leer sein — auflösen. */}
          {resolvePeerLabel(request.requesterDeviceId, request.requesterName)}
        </div>
        <div className="text-xs text-fg-muted truncate">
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
      <Send size={14} className="text-accent shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-fg truncate">
          {resolvePeerLabel(entry.recipientDeviceId, entry.recipientName)}
        </div>
        <div className="text-xs text-fg-muted truncate">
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
    responderDeviceId: myIdentity.deviceId,
    // 1187: eigener Name, sonst AL-ID — nie die rohe Kennung, nie leer.
    responderName: ownShareableName(),
    kind: "decline",
  };
  window.dispatchEvent(
    new CustomEvent("aregoland-send-slot-response", {
      detail: { response, recipientDeviceId: request.requesterDeviceId },
    }),
  );
  updateSlotRequestStatus(request.requestId, "declined");
  return true;
}

// ── Props ───────────────────────────────────────────────────────────────────

export interface SlotRequestManagerSheetProps {
  inbox: ReceivedSlotRequest[];
  outbox: OutboxSlotRequest[];
  /** Öffnet den SlotPickerModal für eine empfangene Anfrage (Slot-Wahl / Gegenvorschlag). */
  onRespondIncoming: (request: ReceivedSlotRequest, mode: "choose" | "counter") => void;
  /** Öffnet den SlotPickerModal für die eigene gesendete Anfrage, um auf einen Gegenvorschlag zu reagieren (Ping-Pong, 172e). */
  onRespondOutgoing: (entry: OutboxSlotRequest, mode: "choose" | "counter") => void;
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
  onRespondIncoming,
  onRespondOutgoing,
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
    // 2944c #7: der Rückzug reist zum Empfänger. Vorher blieb er lokal — die
    // geparkte Anfrage ging trotzdem hinaus, der Empfänger konnte zusagen, und
    // seine Zusage verschluckte hier der `withdrawn`-Riegel.
    window.dispatchEvent(
      new CustomEvent("aregoland-send-slot-withdraw", {
        detail: { requestId: entry.requestId, recipientDeviceId: entry.recipientDeviceId },
      }),
    );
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
        <p className="text-sm text-fg-muted py-6 text-center">
          {t("calendar.slotRequestManager.empty")}
        </p>
      ) : (
        items.map((item) =>
          item.direction === "incoming" ? (
            <EntityManagerRow
              key={`in-${item.request.requestId}`}
              entryId={`termin-anfrage-ein:${item.request.requestId}`}
              preview={<IncomingPreview request={item.request} />}
              onDelete={() => onRemoveIncoming(item.request.requestId)}
              deleteTitle={t("calendar.slotRequestManager.deleteTitle")}
              deleteFinal={t("calendar.slotRequestManager.deleteFinalIncoming")}
              expandedContent={
                <IncomingDetails
                  request={item.request}
                  onChoose={() => onRespondIncoming(item.request, "choose")}
                  onDecline={() => handleDecline(item.request)}
                  onCounter={() => onRespondIncoming(item.request, "counter")}
                />
              }
            />
          ) : (
            <EntityManagerRow
              key={`out-${item.entry.requestId}`}
              entryId={`termin-anfrage-aus:${item.entry.requestId}`}
              preview={<OutgoingPreview entry={item.entry} />}
              onDelete={() => onRemoveOutgoing(item.entry.requestId)}
              deleteTitle={t("calendar.slotRequestManager.deleteTitle")}
              deleteFinal={t("calendar.slotRequestManager.deleteFinalOutgoing")}
              expandedContent={
                <OutgoingDetails
                  entry={item.entry}
                  onWithdraw={() => handleWithdraw(item.entry)}
                  onChoose={() => onRespondOutgoing(item.entry, "choose")}
                  onCounter={() => onRespondOutgoing(item.entry, "counter")}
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
  // Ping-Pong (172e): die Gegenseite hat zuletzt gekontert → ich bin am Zug.
  const isActionableCounter = request.status === "countered" && request.counterFromMe === false;
  // Ich habe zuletzt gekontert → warten auf die Gegenseite.
  const isWaitingCounter = request.status === "countered" && request.counterFromMe === true;
  const canAct = isPending || isActionableCounter;
  const allowCounter = request.allowCounter !== false;
  // Bei einem offenen Gegenvorschlag steht nur der eine vorgeschlagene Slot zur Wahl.
  const shownSlots = isActionableCounter && request.resolvedSlot ? [request.resolvedSlot] : request.candidates;
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-1.5">
          {t(isActionableCounter ? "calendar.slotRequestManager.counterSlot" : "calendar.slotRequestManager.proposedSlots")}
        </div>
        <SlotList slots={shownSlots} highlight={request.resolvedSlot ?? null} />
      </div>

      {request.note && (
        <div className="text-xs text-fg-muted bg-surface border border-line rounded-lg p-2.5">
          „{request.note}"
        </div>
      )}

      {canAct ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onChoose} className="flex-1 min-w-[120px] font-bold text-xs">
            <Check size={14} /> {t("calendar.slotRequestManager.accept")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={onDecline}
            className="flex-1 min-w-[100px] text-danger border border-line font-bold text-xs"
          >
            <XCircle size={14} /> {t("calendar.slotRequestManager.decline")}
          </Button>
          {allowCounter && (
            <Button
              size="sm"
              onClick={onCounter}
              className="flex-1 min-w-[140px] bg-warning-soft hover:bg-warning-soft text-warning border border-warning/30 focus-visible:ring-warning font-bold text-xs"
            >
              <ArrowRight className="rtl-mirror" size={14} /> {t("calendar.slotRequestManager.counter")}
            </Button>
          )}
        </div>
      ) : (
        <ResolvedNote status={request.status} resolvedSlot={request.resolvedSlot} waiting={isWaitingCounter} />
      )}
    </div>
  );
}

function OutgoingDetails({
  entry,
  onWithdraw,
  onChoose,
  onCounter,
}: {
  entry: OutboxSlotRequest;
  onWithdraw: () => void;
  onChoose: () => void;
  onCounter: () => void;
}) {
  const { t } = useTranslation();
  const isTerminal =
    entry.status === "accepted" || entry.status === "declined" || entry.status === "withdrawn";
  // Ping-Pong (172e): der Empfänger hat zuletzt gekontert → ich bin am Zug.
  const isActionableCounter = entry.status === "countered" && entry.counterFromMe === false;
  // Ich habe zuletzt gekontert → warten auf die Gegenseite.
  const isWaitingCounter = entry.status === "countered" && entry.counterFromMe === true;
  const allowCounter = entry.allowCounter !== false;
  // Bei einem offenen Gegenvorschlag steht nur der eine vorgeschlagene Slot zur Wahl.
  const shownSlots =
    entry.status === "countered" && entry.responseSlot ? [entry.responseSlot] : entry.candidates;
  const withdrawBtn = (
    <Button
      variant="secondary"
      size="sm"
      onClick={onWithdraw}
      block
      className="text-fg-muted border border-line font-bold text-xs"
    >
      <Undo2 size={14} /> {t("calendar.slotRequestManager.withdraw")}
    </Button>
  );
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-1.5">
          {t(entry.status === "countered" ? "calendar.slotRequestManager.counterSlot" : "calendar.slotRequestManager.proposedSlots")}
        </div>
        <SlotList slots={shownSlots} highlight={entry.responseSlot ?? null} />
      </div>

      {entry.note && (
        <div className="text-xs text-fg-muted bg-surface border border-line rounded-lg p-2.5">
          „{entry.note}"
        </div>
      )}

      {entry.responseNote && (
        <div className="text-xs text-fg-muted bg-surface border border-line rounded-lg p-2.5">
          <span className="font-bold text-fg-muted">
            {t("calendar.slotRequestManager.responseNote")}:
          </span>{" "}
          „{entry.responseNote}"
        </div>
      )}

      {isTerminal ? (
        <ResolvedNote status={entry.status} resolvedSlot={entry.responseSlot} />
      ) : isActionableCounter ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={onChoose} className="flex-1 min-w-[120px] font-bold text-xs">
              <Check size={14} /> {t("calendar.slotRequestManager.accept")}
            </Button>
            {allowCounter && (
              <Button
                size="sm"
                onClick={onCounter}
                className="flex-1 min-w-[140px] bg-warning-soft hover:bg-warning-soft text-warning border border-warning/30 focus-visible:ring-warning font-bold text-xs"
              >
                <ArrowRight className="rtl-mirror" size={14} /> {t("calendar.slotRequestManager.counter")}
              </Button>
            )}
          </div>
          {withdrawBtn}
        </div>
      ) : (
        // wartend: pending oder eigener offener Gegenvorschlag
        <div className="space-y-2">
          {isWaitingCounter && (
            <ResolvedNote status="countered" resolvedSlot={entry.responseSlot} waiting />
          )}
          {withdrawBtn}
        </div>
      )}
    </div>
  );
}

function ResolvedNote({
  status,
  resolvedSlot,
  waiting = false,
}: {
  status: SlotRequestStatus;
  resolvedSlot?: { date: string; start: string; end: string };
  /** Ping-Pong (172e): eigener Gegenvorschlag liegt bei der Gegenseite zur Antwort. */
  waiting?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <p className="text-xs text-fg-muted">
      {t(waiting ? "calendar.slotRequestManager.awaitingResponse" : `calendar.slotRequestManager.resolvedNote.${status}`)}
      {resolvedSlot && (
        <>
          {" "}
          <span className="text-fg-muted">
            {resolvedSlot.date} · {resolvedSlot.start} – {resolvedSlot.end}
          </span>
        </>
      )}
    </p>
  );
}
