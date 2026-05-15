/**
 * SlotPickerModal — Empfangs-Modal für persönliche Terminanfragen (1080a).
 *
 * Zeigt für jeden vom Sender vorgeschlagenen Slot:
 *  - Datum + Zeit-Range
 *  - Eigener TimeBlock-Hintergrund (aus `aregoland_calendar_time_blocks`),
 *    Block-Farbe nach `blockType`
 *  - Eigene Events (aus eigenem Kalender + Subscriptions) als Konflikt-Marker
 *  - Verfügbarkeits-Ampel: grün (verfügbar), gelb (kontextabhängig),
 *    rot (busy/Konflikt) — gespeist aus `blockTypeAvailability`.
 *
 * Drei Aktionen pro Slot:
 *  - „Slot wählen" → slot_response { kind: 'accept' }
 *  - „Ablehnen"    → slot_response { kind: 'decline' }
 *  - „Gegenvorschlag" → freier Range-Picker → kind: 'counter'
 *
 * Privacy: Das Modal lebt nur lokal — der Sender erfährt nie Details
 * über die Verfügbarkeits-Sicht des Empfängers.
 */

import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import * as Dialog from "@radix-ui/react-dialog";
import { X, Check, XCircle, Calendar, Clock, AlertCircle, ArrowRight } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { blockTypeAvailability } from "@/app/lib/block-dnd";
import { loadCalendarPriorities, updateSlotRequestStatus } from "@/app/lib/slot-requests";
import type {
  SlotCandidate,
  SlotResponseMessage,
} from "@/app/lib/p2p-manager";
import type {
  ReceivedSlotRequest,
} from "@/app/lib/slot-requests";
import type {
  TimeBlock,
  BlockType,
  CalendarEvent,
  CalendarLayer,
} from "@/app/types";

interface SlotPickerModalProps {
  request: ReceivedSlotRequest;
  /** Eigene TimeBlocks (aus CalendarScreen-State) */
  timeBlocks: TimeBlock[];
  /** Alle Events (eigener Kalender + Subscriptions) für Konflikt-Erkennung */
  allEvents: CalendarEvent[];
  /** Layer-Zuordnung pro Event-Layer-Key (für Prioritäts-Highlight) */
  layers: CalendarLayer[];
  /**
   * Initial direkt im Gegenvorschlag-Modus öffnen — vom Termin-Anfragen-Manager
   * (5.48) für die Aktion „Alternative vorschlagen" gesetzt.
   */
  initialCounterMode?: boolean;
  onClose: () => void;
}

interface SlotEvaluation {
  /** Hauptzustand des Slots: verfügbar, busy, kontextabhängig */
  state: "available" | "busy" | "context";
  /** Welcher TimeBlock deckt den Slot? (für Hintergrund-Farbe) */
  block: TimeBlock | null;
  /** Konflikte mit eigenen Events */
  conflicts: { event: CalendarEvent; layerKey: string; priority: number }[];
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map((n) => parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function eventLayerKey(ev: CalendarEvent): string {
  // Subscription-Events tragen ihren spaceId als Prefix in der ID
  // (z.B. "sub-<spaceId>-..." oder "space-<spaceId>-...").
  // Eigene Events haben keinen Layer-Bezug → Default-Bucket "personal".
  const m = /^(?:sub|space)-([^-]+)-/.exec(ev.id);
  if (m) return `sub:${m[1]}`;
  return "personal";
}

function durationMinutes(dur: CalendarEvent["duration"], custom?: number): number {
  switch (dur) {
    case "15min": return 15;
    case "30min": return 30;
    case "1h": return 60;
    case "2h": return 120;
    case "allday": return 24 * 60;
    case "custom": return custom ?? 60;
    default: return 60;
  }
}

function effectiveBlockType(b: TimeBlock): BlockType {
  return b.blockType ?? "buffer";
}

function blockColor(type: BlockType): { bg: string; ring: string; label: string } {
  switch (type) {
    case "fixed_meeting": return { bg: "bg-rose-500/15", ring: "ring-rose-500/40", label: "fixed_meeting" };
    case "sport_hobby":   return { bg: "bg-orange-500/15", ring: "ring-orange-500/40", label: "sport_hobby" };
    case "available":     return { bg: "bg-emerald-500/15", ring: "ring-emerald-500/40", label: "available" };
    case "work":          return { bg: "bg-blue-500/15", ring: "ring-blue-500/40", label: "work" };
    case "interruptible": return { bg: "bg-amber-500/15", ring: "ring-amber-500/40", label: "interruptible" };
    case "buffer":        return { bg: "bg-gray-600/20", ring: "ring-gray-500/30", label: "buffer" };
  }
}

function evaluateSlot(
  candidate: SlotCandidate,
  timeBlocks: TimeBlock[],
  allEvents: CalendarEvent[],
  layers: CalendarLayer[],
  priorities: string[],
): SlotEvaluation {
  const slotStart = timeToMinutes(candidate.start);
  const slotEnd = timeToMinutes(candidate.end);
  // Wochentag des Datums (TimeBlock.daysOfWeek: 0=Mo..6=So)
  const dt = new Date(`${candidate.date}T12:00:00`);
  const jsDay = dt.getDay();
  const tbDay = jsDay === 0 ? 6 : jsDay - 1;

  // 1) TimeBlock im Slot-Fenster finden (höchste Priorität gewinnt)
  const sortedBlocks = [...timeBlocks].sort(
    (a, b) => (a.priority ?? 0) - (b.priority ?? 0),
  );
  let block: TimeBlock | null = null;
  for (const b of sortedBlocks) {
    const days = b.daysOfWeek ?? [];
    if (!days.includes(tbDay)) continue;
    const bStart = timeToMinutes(b.startTime);
    const bEnd = timeToMinutes(b.endTime);
    if (bEnd <= slotStart || bStart >= slotEnd) continue;
    // Pausiert (Exception)?
    const paused = (b.exceptions ?? []).some(
      (ex) => candidate.date >= ex.startDate && candidate.date <= ex.endDate,
    );
    if (paused) continue;
    block = b;
    break;
  }

  // 2) Konflikt-Events finden (eigener Kalender)
  const conflicts: SlotEvaluation["conflicts"] = [];
  for (const ev of allEvents) {
    if (ev.date !== candidate.date) continue;
    if (ev.duration === "allday") {
      conflicts.push({
        event: ev,
        layerKey: eventLayerKey(ev),
        priority: priorities.indexOf(eventLayerKey(ev)),
      });
      continue;
    }
    const evStart = timeToMinutes(ev.startTime);
    const evEnd = evStart + durationMinutes(ev.duration, ev.customDurationMinutes);
    if (evEnd <= slotStart || evStart >= slotEnd) continue;
    conflicts.push({
      event: ev,
      layerKey: eventLayerKey(ev),
      priority: priorities.indexOf(eventLayerKey(ev)),
    });
  }
  // Höchste Priorität (kleinster Index >= 0) zuerst; "nicht in Liste" (-1) ans Ende
  conflicts.sort((a, b) => {
    const pa = a.priority < 0 ? 999 : a.priority;
    const pb = b.priority < 0 ? 999 : b.priority;
    return pa - pb;
  });

  if (conflicts.length > 0) return { state: "busy", block, conflicts };

  if (!block) return { state: "available", block: null, conflicts };
  const avail = blockTypeAvailability(effectiveBlockType(block));
  if (avail === "busy") return { state: "busy", block, conflicts };
  if (avail === "context") return { state: "context", block, conflicts };
  return { state: "available", block, conflicts };
}

function formatDateLabel(dateStr: string): string {
  try {
    const d = new Date(`${dateStr}T12:00:00`);
    return d.toLocaleDateString(undefined, { weekday: "short", day: "2-digit", month: "2-digit" });
  } catch { return dateStr; }
}

export default function SlotPickerModal({
  request,
  timeBlocks,
  allEvents,
  layers,
  initialCounterMode = false,
  onClose,
}: SlotPickerModalProps) {
  const { t } = useTranslation();
  const myIdentity = loadIdentity();
  const priorities = useMemo(() => loadCalendarPriorities(), []);

  const evaluations = useMemo(
    () => request.candidates.map((c) => evaluateSlot(c, timeBlocks, allEvents, layers, priorities)),
    [request.candidates, timeBlocks, allEvents, layers, priorities],
  );

  const [counterMode, setCounterMode] = useState(initialCounterMode);
  const [counterDate, setCounterDate] = useState(request.candidates[0]?.date ?? "");
  const [counterStart, setCounterStart] = useState(request.candidates[0]?.start ?? "10:00");
  const [counterEnd, setCounterEnd] = useState(request.candidates[0]?.end ?? "11:00");

  const sendResponse = (
    kind: "accept" | "decline" | "counter",
    chosenSlot?: SlotCandidate,
    counterSlot?: SlotCandidate,
  ) => {
    if (!myIdentity) return;
    const response: SlotResponseMessage = {
      _t: "slot_response",
      requestId: request.requestId,
      responderAregolandId: myIdentity.aregolandId,
      responderName: myIdentity.displayName,
      kind,
      chosenSlot,
      counterSlot,
    };
    window.dispatchEvent(new CustomEvent("aregoland-send-slot-response", {
      detail: { response, recipientAregolandId: request.requesterAregolandId },
    }));
    const status = kind === "accept" ? "accepted" : kind === "decline" ? "declined" : "countered";
    updateSlotRequestStatus(request.requestId, status, chosenSlot ?? counterSlot);
    onClose();
  };

  const handleAccept = (cand: SlotCandidate) => sendResponse("accept", cand);
  const handleDecline = () => sendResponse("decline");
  const handleCounter = () => {
    if (!counterDate || !counterStart || !counterEnd || counterStart >= counterEnd) return;
    sendResponse("counter", undefined, { date: counterDate, start: counterStart, end: counterEnd });
  };

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-md max-h-[90vh] overflow-y-auto bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl">
          <Dialog.Title className="sr-only">{t("calendar.slotPicker.title")}</Dialog.Title>
          <div className="sticky top-0 bg-gray-900/95 backdrop-blur border-b border-gray-800 p-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-white">{t("calendar.slotPicker.title")}</h2>
              <p className="text-xs text-gray-400">{t("calendar.slotPicker.from", { name: request.requesterName })}</p>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10">
              <X size={18} />
            </button>
          </div>

          <div className="p-4 space-y-4">
            {request.note && (
              <div className="bg-gray-800/50 border border-gray-700 rounded-xl p-3 text-sm text-gray-300">
                „{request.note}"
              </div>
            )}

            {!counterMode && (
              <div className="space-y-2">
                {request.candidates.map((cand, i) => {
                  const ev = evaluations[i];
                  const tone =
                    ev.state === "available" ? { dot: "bg-emerald-400", label: t("calendar.slotPicker.stateAvailable") } :
                    ev.state === "context" ? { dot: "bg-amber-400", label: t("calendar.slotPicker.stateContext") } :
                    { dot: "bg-rose-400", label: t("calendar.slotPicker.stateBusy") };
                  const blockClass = ev.block ? blockColor(effectiveBlockType(ev.block)) : null;
                  return (
                    <div key={i} className={`relative rounded-xl border border-gray-700 overflow-hidden ${blockClass?.bg ?? "bg-gray-800/50"}`}>
                      <div className="p-3">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Calendar size={14} className="text-gray-400 shrink-0" />
                            <span className="text-sm font-medium text-white truncate">{formatDateLabel(cand.date)}</span>
                            <Clock size={14} className="text-gray-400 shrink-0" />
                            <span className="text-sm text-gray-200">{cand.start} – {cand.end}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className={`w-2 h-2 rounded-full ${tone.dot}`} />
                            <span className="text-[10px] font-bold uppercase text-gray-300">{tone.label}</span>
                          </div>
                        </div>
                        {ev.block && (
                          <p className="text-[11px] text-gray-400 mb-1">
                            {t("calendar.slotPicker.inBlock", { name: ev.block.name })}
                          </p>
                        )}
                        {ev.conflicts.length > 0 && (
                          <div className="flex items-center gap-1 text-[11px] text-rose-300 mb-2">
                            <AlertCircle size={12} />
                            <span>
                              {t("calendar.slotPicker.conflicts", { count: ev.conflicts.length, title: ev.conflicts[0].event.title })}
                            </span>
                          </div>
                        )}
                        <button
                          onClick={() => handleAccept(cand)}
                          disabled={ev.state === "busy"}
                          className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium transition-colors"
                        >
                          <Check size={14} /> {t("calendar.slotPicker.choose")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {counterMode && (
              <div className="bg-gray-800/50 border border-gray-700 rounded-xl p-3 space-y-3">
                <p className="text-xs text-gray-400">{t("calendar.slotPicker.counterHint")}</p>
                <div className="flex items-center gap-2">
                  <Calendar size={14} className="text-gray-400 shrink-0" />
                  <input
                    type="date"
                    value={counterDate}
                    onChange={(e) => setCounterDate(e.target.value)}
                    className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Clock size={14} className="text-gray-400 shrink-0" />
                  <input
                    type="time"
                    value={counterStart}
                    onChange={(e) => setCounterStart(e.target.value)}
                    className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                  />
                  <span className="text-xs text-gray-500">{t("calendar.slotRequest.until")}</span>
                  <input
                    type="time"
                    value={counterEnd}
                    onChange={(e) => setCounterEnd(e.target.value)}
                    className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="sticky bottom-0 bg-gray-900/95 backdrop-blur border-t border-gray-800 p-4 flex flex-wrap gap-2">
            {!counterMode ? (
              <>
                <button
                  onClick={handleDecline}
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 bg-gray-800 hover:bg-gray-700 text-rose-400 rounded-xl border border-gray-700 text-sm font-medium transition-colors"
                >
                  <XCircle size={16} /> {t("calendar.slotPicker.decline")}
                </button>
                <button
                  onClick={() => setCounterMode(true)}
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 bg-amber-600/15 hover:bg-amber-600/25 text-amber-300 rounded-xl border border-amber-700/50 text-sm font-medium transition-colors"
                >
                  <ArrowRight size={16} /> {t("calendar.slotPicker.counter")}
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setCounterMode(false)}
                  className="flex-1 px-4 py-2.5 bg-gray-800 hover:bg-gray-700 text-white rounded-xl font-medium border border-gray-700 transition-colors"
                >
                  {t("common.cancel")}
                </button>
                <button
                  onClick={handleCounter}
                  disabled={!counterDate || !counterStart || !counterEnd || counterStart >= counterEnd}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-semibold transition-colors"
                >
                  <ArrowRight size={16} /> {t("calendar.slotPicker.sendCounter")}
                </button>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
