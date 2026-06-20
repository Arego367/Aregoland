/**
 * SlotRequestForm — Empfänger-Picker, Kandidaten-Slots (Datum + Zeit-Range),
 * optional Notiz. Sender-Seite einer persönlichen Terminanfrage (1080a).
 *
 * Sendet `slot_request` über window-Event `aregoland-send-slot-request`.
 * Privacy: Empfänger-Kalender bleibt nie sichtbar.
 */

import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import { X, Plus, Trash2, Calendar, Clock, UserPlus, Send, Inbox, Repeat2 } from "lucide-react";
import Button from "./Button";
import Toggle from "./Toggle";
import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import { loadIdentity } from "@/app/auth/identity";
import { addSlotOutboxEntry } from "@/app/lib/slot-requests";
import type { SlotCandidate, SlotRequestMessage } from "@/app/lib/p2p-manager";

interface SlotRequestFormProps {
  presetRecipient?: StoredContact | null;
  outboxTotal?: number;
  outboxPendingCount?: number;
  onOpenOutbox?: () => void;
  onClose: () => void;
}

interface CandidateDraft {
  id: string;
  date: string;
  start: string;
  end: string;
}

function newCandidateId(): string {
  return `cand-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function SlotRequestForm({ presetRecipient, outboxTotal = 0, outboxPendingCount = 0, onOpenOutbox, onClose }: SlotRequestFormProps) {
  const { t } = useTranslation();
  const myIdentity = loadIdentity();
  const allContacts = loadContacts();
  // StoredContact ist immer ein 1:1-Kontakt (Gruppen leben in einem eigenen Store).
  const peopleContacts = allContacts.filter((c) => !!c.deviceId);

  const [recipient, setRecipient] = useState<StoredContact | null>(presetRecipient ?? null);
  const [pickerOpen, setPickerOpen] = useState(!presetRecipient);
  const [filter, setFilter] = useState("");
  const [candidates, setCandidates] = useState<CandidateDraft[]>([
    { id: newCandidateId(), date: todayStr(), start: "10:00", end: "11:00" },
  ]);
  const [note, setNote] = useState("");
  // Ping-Pong (172e): erlaubt der Steller dem Empfänger einen Gegenvorschlag?
  // Standard an — das freie Hin-und-Her ist der erwartete Normalfall.
  const [allowCounter, setAllowCounter] = useState(true);
  const [sending, setSending] = useState(false);

  const filteredContacts = peopleContacts.filter((c) =>
    c.displayName.toLowerCase().includes(filter.toLowerCase()) ||
    (c.deviceId ?? "").toLowerCase().includes(filter.toLowerCase()),
  );

  const addCandidate = () => {
    const last = candidates[candidates.length - 1];
    setCandidates([...candidates, {
      id: newCandidateId(),
      date: last?.date ?? todayStr(),
      start: last?.end ?? "10:00",
      end: addHour(last?.end ?? "10:00"),
    }]);
  };

  const updateCandidate = (id: string, patch: Partial<CandidateDraft>) => {
    setCandidates(candidates.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const removeCandidate = (id: string) => {
    if (candidates.length <= 1) return;
    setCandidates(candidates.filter((c) => c.id !== id));
  };

  const canSend = !!recipient?.deviceId && candidates.length > 0 &&
    candidates.every((c) => c.date && c.start && c.end && c.start < c.end);

  const handleSend = () => {
    if (!canSend || !recipient?.deviceId || !myIdentity) return;
    setSending(true);
    const requestId = `slotreq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const slotCandidates: SlotCandidate[] = candidates.map((c) => ({
      date: c.date,
      start: c.start,
      end: c.end,
    }));
    const request: SlotRequestMessage = {
      _t: "slot_request",
      requestId,
      requesterDeviceId: myIdentity.deviceId,
      requesterName: myIdentity.displayName,
      candidates: slotCandidates,
      note: note.trim() || undefined,
      allowCounter,
    };
    addSlotOutboxEntry({
      requestId,
      recipientDeviceId: recipient.deviceId,
      recipientName: recipient.displayName,
      candidates: slotCandidates,
      note: note.trim() || undefined,
      allowCounter,
    });
    window.dispatchEvent(new CustomEvent("aregoland-send-slot-request", {
      detail: { request, recipientDeviceId: recipient.deviceId },
    }));
    onClose();
  };

  useEffect(() => {
    if (presetRecipient) setRecipient(presetRecipient);
  }, [presetRecipient]);

  return (
    <CenteredDialog open onClose={onClose} padding="none">
      <DialogTitle className="sr-only">{t("calendar.slotRequest.title")}</DialogTitle>
          <div className="sticky top-0 bg-gray-900/95 backdrop-blur border-b border-gray-800 p-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-white">{t("calendar.slotRequest.title")}</h2>
            <button onClick={onClose} aria-label={t("common.close")} className="p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10">
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="p-4 space-y-4">
            {outboxTotal > 0 && onOpenOutbox && (
              <button
                onClick={onOpenOutbox}
                className="w-full flex items-center justify-between bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-gray-200 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Inbox size={16} className="text-blue-400" />
                  <span className="font-medium">{t("calendar.slotRequest.outboxTitle")}</span>
                </span>
                {outboxPendingCount > 0 && (
                  <span className="px-2 py-0.5 text-xs bg-blue-600 text-white rounded-full font-bold min-w-[20px] text-center">
                    {outboxPendingCount}
                  </span>
                )}
              </button>
            )}

            <p className="text-xs text-gray-400 leading-relaxed">
              {t("calendar.slotRequest.privacyHint")}
            </p>

            <div>
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2 block">
                {t("calendar.slotRequest.recipient")}
              </label>
              {!pickerOpen && recipient ? (
                <button
                  onClick={() => setPickerOpen(true)}
                  className="w-full flex items-center justify-between bg-gray-800 hover:bg-gray-700 rounded-xl p-3 border border-gray-700 transition-colors"
                >
                  <span className="text-white font-medium">{recipient.displayName}</span>
                  <span className="text-xs text-gray-400">{t("calendar.slotRequest.changeRecipient")}</span>
                </button>
              ) : (
                <div className="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
                  <input aria-label={t("calendar.slotRequest.searchContact")}
                    type="text"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder={t("calendar.slotRequest.searchContact")}
                    className="w-full bg-gray-900 px-3 py-2 text-sm text-white outline-none border-b border-gray-700"
                  />
                  <div className="max-h-48 overflow-y-auto">
                    {filteredContacts.length === 0 ? (
                      <p className="p-3 text-sm text-gray-500 text-center">{t("calendar.slotRequest.noContacts")}</p>
                    ) : filteredContacts.map((c) => (
                      <button
                        key={c.deviceId}
                        onClick={() => { setRecipient(c); setPickerOpen(false); setFilter(""); }}
                        className="w-full flex items-center gap-3 p-3 hover:bg-gray-700 transition-colors text-start border-b border-gray-700/50 last:border-0"
                      >
                        <div className="w-8 h-8 rounded-full bg-blue-600/20 flex items-center justify-center text-blue-400">
                          <UserPlus size={14} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-white font-medium truncate">{c.displayName}</p>
                          <p className="text-xs text-gray-500 truncate">{c.alId ?? c.deviceId}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                  {t("calendar.slotRequest.candidates")}
                </label>
                <button
                  onClick={addCandidate}
                  className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                >
                  <Plus size={14} /> {t("calendar.slotRequest.addSlot")}
                </button>
              </div>
              <div className="space-y-2">
                {candidates.map((c) => (
                  <div key={c.id} className="bg-gray-800 rounded-xl p-3 border border-gray-700 space-y-2">
                    <div className="flex items-center gap-2">
                      <Calendar size={14} className="text-gray-400 shrink-0" />
                      <input aria-label={t("calendar.date")}
                        type="date"
                        value={c.date}
                        onChange={(e) => updateCandidate(c.id, { date: e.target.value })}
                        className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock size={14} className="text-gray-400 shrink-0" />
                      <input aria-label={t("calendar.from")}
                        type="time"
                        value={c.start}
                        onChange={(e) => updateCandidate(c.id, { start: e.target.value })}
                        className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                      />
                      <span className="text-xs text-gray-500">{t("calendar.slotRequest.until")}</span>
                      <input aria-label={t("calendar.to")}
                        type="time"
                        value={c.end}
                        onChange={(e) => updateCandidate(c.id, { end: e.target.value })}
                        className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                      />
                      {candidates.length > 1 && (
                        <button
                          onClick={() => removeCandidate(c.id)}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-red-400 hover:bg-red-500/10 shrink-0"
                          aria-label={t("common.delete")}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2 block">
                {t("calendar.slotRequest.note")}
              </label>
              <textarea aria-label={t("calendar.slotRequest.notePlaceholder")}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("calendar.slotRequest.notePlaceholder")}
                rows={2}
                className="w-full bg-gray-800 rounded-xl px-3 py-2 text-sm text-white outline-none border border-gray-700 resize-none"
              />
            </div>

            <label className="flex items-start justify-between gap-3 bg-gray-800 rounded-xl px-3 py-2.5 border border-gray-700 cursor-pointer">
              <span className="flex items-start gap-2 min-w-0">
                <Repeat2 size={16} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-white">
                    {t("calendar.slotRequest.allowCounter")}
                  </span>
                  <span className="block text-xs text-gray-400">
                    {t("calendar.slotRequest.allowCounterHint")}
                  </span>
                </span>
              </span>
              <Toggle
                checked={allowCounter}
                onChange={setAllowCounter}
                tone="amber"
                aria-label={t("calendar.slotRequest.allowCounter")}
              />
            </label>
          </div>

          <div className="sticky bottom-0 bg-gray-900/95 backdrop-blur border-t border-gray-800 p-4 flex gap-2">
            <Button variant="secondary" onClick={onClose} className="flex-1 border border-gray-700">
              {t("common.cancel")}
            </Button>
            <Button onClick={handleSend} disabled={!canSend || sending} className="flex-1">
              <Send size={16} /> {t("calendar.slotRequest.send")}
            </Button>
          </div>
    </CenteredDialog>
  );
}

function addHour(time: string): string {
  const [h, m] = time.split(":").map(Number);
  // Eine Stunde drauf, aber am Tagesende kappen (sonst Überlauf z.B. 23:30 → 00:30,
  // was end < start ergäbe und das Senden blockiert).
  const total = Math.min(h * 60 + m + 60, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
