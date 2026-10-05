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

import { appLocale } from "@/app/lib/clock-format";
import { useState, useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import { X, Check, XCircle, Calendar, Clock, AlertCircle, ArrowRight } from "lucide-react";
import Button from "./Button";
import TextField from "./TextField";
import { loadIdentity } from "@/app/auth/identity";
import { ownShareableName } from "@/app/lib/app-helpers";
import { blockTypeAvailability } from "@/app/lib/block-dnd";
import { resolveBlockOnDate } from "@/app/lib/block-substitute";
import { loadCalendarPriorities } from "@/app/lib/slot-requests";
import { addAcceptedSlotEvent } from "@/app/lib/calendar-events-store";
import type {
  SlotCandidate,
  SlotResponseMessage,
} from "@/app/lib/p2p-manager";
import type {
  TimeBlock,
  CalendarEvent,
} from "@/app/types";

interface SlotPickerModalProps {
  /** ID der zugehörigen Anfrage (gleich in beiden Richtungen). */
  requestId: string;
  /** Gegenseite, an die die Antwort geht. */
  peerDeviceId: string;
  /** Name der Gegenseite (für die „Von …"-Zeile). */
  peerName: string;
  /** Zur Auswahl stehende Slots (initiale Kandidaten bzw. der offene Gegenvorschlag). */
  candidates: SlotCandidate[];
  /** Optionale Notiz aus der Anfrage. */
  note?: string;
  /** Ob ein Gegenvorschlag erlaubt ist (Ping-Pong, 172e). */
  allowCounter: boolean;
  /** Eigene TimeBlocks (aus CalendarScreen-State) */
  timeBlocks: TimeBlock[];
  /**
   * Alle für die Kandidaten-Tage aufgefächerten Events (eigener Kalender mit
   * expandierten Serien + sichtbare Raum-/Abo-Events) für die Konflikt-Erkennung.
   */
  allEvents: CalendarEvent[];
  /**
   * Initial direkt im Gegenvorschlag-Modus öffnen — vom Termin-Anfragen-Manager
   * (5.48) für die Aktion „Alternative vorschlagen" gesetzt.
   */
  initialCounterMode?: boolean;
  /**
   * Wird nach dem Versenden aufgerufen, damit der Parent den Status im richtigen
   * Store (Inbox bzw. Outbox) persistiert. `slot` ist der gewählte bzw.
   * vorgeschlagene Slot (bei decline undefined).
   */
  onResponded: (kind: "accept" | "decline" | "counter", slot?: SlotCandidate) => void;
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

/**
 * Ebenen-Schlüssel eines Termins für die Prioritäten (`sub:<spaceId>`, wie in
 * `CalendarPrioritiesModal`). Haus-Termine tragen die Haus-Kennung in ihrer ID
 * (`sub-<spaceId>-<postId>` / `space-<spaceId>-<postId>`) — die Haus-Kennung
 * selbst enthält Bindestriche (`space-<rand>-<marker>`, space-id.ts), darum wird
 * gegen die bekannten Ebenen der Prioritäten-Liste gesucht (längste passt), statt
 * am ersten Bindestrich abzuschneiden (2944 e17: so griff keine Haus-Priorität).
 * Eigene Termine → "personal".
 */
function eventLayerKey(ev: CalendarEvent, priorities: string[]): string {
  const m = /^(?:sub|space)-(.+)$/.exec(ev.id);
  if (!m) return "personal";
  const rest = m[1];
  let best = "";
  for (const key of priorities) {
    if (!key.startsWith("sub:")) continue;
    const sid = key.slice(4);
    if (sid && sid.length > best.length && rest.startsWith(`${sid}-`)) best = sid;
  }
  // Kein bekanntes Haus: ohne Prioritäten-Eintrag (Index -1) — der Schlüssel
  // bleibt nur eindeutig.
  return best ? `sub:${best}` : `sub:${rest}`;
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

function effectiveBlockType(b: TimeBlock): string {
  return b.blockType ?? "buffer";
}

// Tint-Farben der bekannten eingebauten Typen; eigene/unbekannte Typen bekommen
// einen neutralen grauen Ton (die Verfügbarkeits-Ampel trägt die eigentliche Info).
function blockColor(type: string): { bg: string; ring: string; label: string } {
  switch (type) {
    case "fixed_meeting": return { bg: "bg-danger-soft", ring: "ring-danger/50", label: "fixed_meeting" };
    case "sport_hobby":   return { bg: "bg-warning-soft", ring: "ring-warning/50", label: "sport_hobby" };
    case "available":     return { bg: "bg-accent-soft", ring: "ring-accent/50", label: "available" };
    case "work":          return { bg: "bg-accent-soft", ring: "ring-accent/50", label: "work" };
    case "interruptible": return { bg: "bg-warning-soft", ring: "ring-warning/50", label: "interruptible" };
    default:              return { bg: "bg-surface-2", ring: "ring-line", label: type };
  }
}

function evaluateSlot(
  candidate: SlotCandidate,
  timeBlocks: TimeBlock[],
  allEvents: CalendarEvent[],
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
    // Pausiert? Dann gilt hier der Ersatz-Block mit seiner Verfügbarkeits-
    // Semantik (5.10.3) — oder gar keiner, wenn keiner eingetragen ist.
    const effective = resolveBlockOnDate(b, candidate.date, timeBlocks);
    if (!effective) continue;
    block = effective;
    break;
  }

  // 2) Konflikt-Events finden (eigener Kalender)
  const conflicts: SlotEvaluation["conflicts"] = [];
  for (const ev of allEvents) {
    if (ev.date !== candidate.date) continue;
    if (ev.duration === "allday") {
      conflicts.push({
        event: ev,
        layerKey: eventLayerKey(ev, priorities),
        priority: priorities.indexOf(eventLayerKey(ev, priorities)),
      });
      continue;
    }
    const evStart = timeToMinutes(ev.startTime);
    const evEnd = evStart + durationMinutes(ev.duration, ev.customDurationMinutes);
    if (evEnd <= slotStart || evStart >= slotEnd) continue;
    conflicts.push({
      event: ev,
      layerKey: eventLayerKey(ev, priorities),
      priority: priorities.indexOf(eventLayerKey(ev, priorities)),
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
    return d.toLocaleDateString(appLocale(), { weekday: "short", day: "2-digit", month: "2-digit" });
  } catch { return dateStr; }
}

export default function SlotPickerModal({
  requestId,
  peerDeviceId,
  peerName,
  candidates,
  note,
  allowCounter,
  timeBlocks,
  allEvents,
  initialCounterMode = false,
  onResponded,
  onClose,
}: SlotPickerModalProps) {
  const { t } = useTranslation();
  const myIdentity = loadIdentity();
  const priorities = useMemo(() => loadCalendarPriorities(), []);

  const evaluations = useMemo(
    () => candidates.map((c) => evaluateSlot(c, timeBlocks, allEvents, priorities)),
    [candidates, timeBlocks, allEvents, priorities],
  );

  // Gegenvorschlag-Modus nur, wenn überhaupt erlaubt.
  const [counterMode, setCounterMode] = useState(allowCounter && initialCounterMode);
  const [counterDate, setCounterDate] = useState(candidates[0]?.date ?? "");
  const [counterStart, setCounterStart] = useState(candidates[0]?.start ?? "10:00");
  const [counterEnd, setCounterEnd] = useState(candidates[0]?.end ?? "11:00");

  const sendResponse = (
    kind: "accept" | "decline" | "counter",
    chosenSlot?: SlotCandidate,
    counterSlot?: SlotCandidate,
  ) => {
    if (!myIdentity) return;
    // 2944c #8: wer zusagt, legt den Termin an; seine Kennung reist mit, und
    // die Gegenseite legt denselben Termin darunter ab.
    const eventId = kind === "accept" && chosenSlot
      ? addAcceptedSlotEvent({
        slot: chosenSlot, myDeviceId: myIdentity.deviceId,
        peerDeviceId, peerName, ...(note ? { note } : {}),
      })
      : undefined;
    const response: SlotResponseMessage = {
      _t: "slot_response",
      requestId,
      responderDeviceId: myIdentity.deviceId,
      // 1187: eigener Name, sonst AL-ID — nie die rohe Kennung, nie leer.
      responderName: ownShareableName(),
      kind,
      chosenSlot,
      counterSlot,
      ...(eventId ? { eventId } : {}),
    };
    window.dispatchEvent(new CustomEvent("aregoland-send-slot-response", {
      detail: { response, recipientDeviceId: peerDeviceId },
    }));
    onResponded(kind, chosenSlot ?? counterSlot);
    onClose();
  };

  const handleAccept = (cand: SlotCandidate) => sendResponse("accept", cand);
  const handleDecline = () => sendResponse("decline");
  const handleCounter = () => {
    if (!counterDate || !counterStart || !counterEnd || counterStart >= counterEnd) return;
    sendResponse("counter", undefined, { date: counterDate, start: counterStart, end: counterEnd });
  };

  return (
    <CenteredDialog open onClose={onClose} padding="none">
      <DialogTitle className="sr-only">{t("calendar.slotPicker.title")}</DialogTitle>
          <div className="sticky top-0 bg-background backdrop-blur border-b border-line p-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-fg">{t("calendar.slotPicker.title")}</h2>
              <p className="text-xs text-fg-muted">{t("calendar.slotPicker.from", { name: peerName })}</p>
            </div>
            <button onClick={onClose} aria-label={t("common.close")} className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-full text-fg-muted hover:text-fg hover:bg-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="p-4 space-y-4">
            {note && (
              <div className="bg-surface border border-line rounded-xl p-3 text-sm text-fg-muted">
                „{note}"
              </div>
            )}

            {!counterMode && (
              <div className="space-y-2">
                {candidates.map((cand, i) => {
                  const ev = evaluations[i];
                  const tone =
                    ev.state === "available" ? { dot: "bg-accent", label: t("calendar.slotPicker.stateAvailable") } :
                    ev.state === "context" ? { dot: "bg-warning", label: t("calendar.slotPicker.stateContext") } :
                    { dot: "bg-danger", label: t("calendar.slotPicker.stateBusy") };
                  const blockClass = ev.block ? blockColor(effectiveBlockType(ev.block)) : null;
                  return (
                    <div key={i} className={`relative rounded-xl border border-line overflow-hidden ${blockClass?.bg ?? "bg-surface"}`}>
                      <div className="p-3">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Calendar size={14} className="text-fg-muted shrink-0" />
                            <span className="text-sm font-medium text-fg truncate">{formatDateLabel(cand.date)}</span>
                            <Clock size={14} className="text-fg-muted shrink-0" />
                            <span className="text-sm text-fg-muted">{cand.start} – {cand.end}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className={`w-2 h-2 rounded-full ${tone.dot}`} />
                            <span className="text-[10px] font-bold uppercase text-fg-muted">{tone.label}</span>
                          </div>
                        </div>
                        {ev.block && (
                          <p className="text-[11px] text-fg-muted mb-1">
                            {t("calendar.slotPicker.inBlock", { name: ev.block.name })}
                          </p>
                        )}
                        {ev.conflicts.length > 0 && (
                          <div className="flex items-center gap-1 text-[11px] text-danger mb-2">
                            <AlertCircle size={12} />
                            <span>
                              {t("calendar.slotPicker.conflicts", { count: ev.conflicts.length, title: ev.conflicts[0].event.title })}
                            </span>
                          </div>
                        )}
                        <Button
                          size="sm"
                          onClick={() => handleAccept(cand)}
                          disabled={ev.state === "busy"}
                          block
                        >
                          <Check size={14} /> {t("calendar.slotPicker.choose")}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {counterMode && (
              <div className="bg-surface border border-line rounded-xl p-3 space-y-3">
                <p className="text-xs text-fg-muted">{t("calendar.slotPicker.counterHint")}</p>
                <TextField
                  form="date"
                  value={counterDate}
                  onChange={setCounterDate}
                  label={t("calendar.date")}
                  size="sm"
                />
                {/* Gleiche Zeile wie im Anfrage-Formular, gleicher Umbruch:
                    zwei Uhrzeit-Felder tragen je einen Uhr-Knopf und passen
                    auf Handy-Breite nicht nebeneinander — das zweite Feld ragte
                    aus dem Fenster. Das verbindende „bis" ist weg, „Von" und
                    „Bis" stehen schon an den Feldern. (Hier fiel es der Messung
                    nicht auf, weil der Gegenvorschlag zugeklappt startet.) */}
                <div className="flex flex-wrap items-end gap-2">
                  <TextField
                    form="time"
                    value={counterStart}
                    onChange={setCounterStart}
                    label={t("calendar.from")}
                    size="sm"
                    className="flex-1 basis-32"
                  />
                  <TextField
                    form="time"
                    value={counterEnd}
                    onChange={setCounterEnd}
                    label={t("calendar.to")}
                    size="sm"
                    className="flex-1 basis-32"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="sticky bottom-0 bg-background backdrop-blur border-t border-line p-4 flex flex-wrap gap-2">
            {!counterMode ? (
              <>
                <Button
                  variant="secondary"
                  onClick={handleDecline}
                  className="flex-1 text-danger border border-line"
                >
                  <XCircle size={16} /> {t("calendar.slotPicker.decline")}
                </Button>
                {allowCounter && (
                  <Button
                    onClick={() => setCounterMode(true)}
                    className="flex-1 bg-warning-soft hover:bg-warning-soft text-warning border border-warning/30 focus-visible:ring-warning"
                  >
                    <ArrowRight className="rtl-mirror" size={16} /> {t("calendar.slotPicker.counter")}
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  onClick={() => setCounterMode(false)}
                  className="flex-1 border border-line"
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  onClick={handleCounter}
                  disabled={!counterDate || !counterStart || !counterEnd || counterStart >= counterEnd}
                  className="flex-1 bg-warning hover:bg-warning focus-visible:ring-warning"
                >
                  <ArrowRight className="rtl-mirror" size={16} /> {t("calendar.slotPicker.sendCounter")}
                </Button>
              </>
            )}
          </div>
    </CenteredDialog>
  );
}
