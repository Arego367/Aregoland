/**
 * SlotRequestForm — Empfänger-Picker, Kandidaten-Slots (Datum + Zeit-Range),
 * optional Notiz. Sender-Seite einer persönlichen Terminanfrage (1080a).
 *
 * Sendet `slot_request` über window-Event `aregoland-send-slot-request`.
 * Privacy: Empfänger-Kalender bleibt nie sichtbar.
 */

import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import * as Dialog from "@radix-ui/react-dialog";
import { X, Plus, Trash2, Calendar, Clock, UserPlus, Send, Inbox } from "lucide-react";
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
  const peopleContacts = allContacts.filter((c) => c.type !== "group" && c.aregolandId);

  const [recipient, setRecipient] = useState<StoredContact | null>(presetRecipient ?? null);
  const [pickerOpen, setPickerOpen] = useState(!presetRecipient);
  const [filter, setFilter] = useState("");
  const [candidates, setCandidates] = useState<CandidateDraft[]>([
    { id: newCandidateId(), date: todayStr(), start: "10:00", end: "11:00" },
  ]);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);

  const filteredContacts = peopleContacts.filter((c) =>
    c.displayName.toLowerCase().includes(filter.toLowerCase()) ||
    (c.aregolandId ?? "").toLowerCase().includes(filter.toLowerCase()),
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

  const canSend = !!recipient?.aregolandId && candidates.length > 0 &&
    candidates.every((c) => c.date && c.start && c.end && c.start < c.end);

  const handleSend = () => {
    if (!canSend || !recipient?.aregolandId || !myIdentity) return;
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
      requesterAregolandId: myIdentity.aregolandId,
      requesterName: myIdentity.displayName,
      candidates: slotCandidates,
      note: note.trim() || undefined,
    };
    addSlotOutboxEntry({
      requestId,
      recipientAregolandId: recipient.aregolandId,
      recipientName: recipient.displayName,
      candidates: slotCandidates,
      note: note.trim() || undefined,
    });
    window.dispatchEvent(new CustomEvent("aregoland-send-slot-request", {
      detail: { request, recipientAregolandId: recipient.aregolandId },
    }));
    onClose();
  };

  useEffect(() => {
    if (presetRecipient) setRecipient(presetRecipient);
  }, [presetRecipient]);

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-md max-h-[90vh] overflow-y-auto bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl">
          <Dialog.Title className="sr-only">{t("calendar.slotRequest.title")}</Dialog.Title>
          <div className="sticky top-0 bg-gray-900/95 backdrop-blur border-b border-gray-800 p-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-white">{t("calendar.slotRequest.title")}</h2>
            <button onClick={onClose} className="p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10">
              <X size={18} />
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
                  <input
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
                        key={c.id}
                        onClick={() => { setRecipient(c); setPickerOpen(false); setFilter(""); }}
                        className="w-full flex items-center gap-3 p-3 hover:bg-gray-700 transition-colors text-left border-b border-gray-700/50 last:border-0"
                      >
                        <div className="w-8 h-8 rounded-full bg-blue-600/20 flex items-center justify-center text-blue-400">
                          <UserPlus size={14} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-white font-medium truncate">{c.displayName}</p>
                          <p className="text-xs text-gray-500 truncate">{c.aregolandId}</p>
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
                      <input
                        type="date"
                        value={c.date}
                        onChange={(e) => updateCandidate(c.id, { date: e.target.value })}
                        className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock size={14} className="text-gray-400 shrink-0" />
                      <input
                        type="time"
                        value={c.start}
                        onChange={(e) => updateCandidate(c.id, { start: e.target.value })}
                        className="flex-1 bg-gray-900 rounded-lg px-2 py-1.5 text-sm text-white outline-none border border-gray-700"
                      />
                      <span className="text-xs text-gray-500">{t("calendar.slotRequest.until")}</span>
                      <input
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
                          <Trash2 size={14} />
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
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("calendar.slotRequest.notePlaceholder")}
                rows={2}
                className="w-full bg-gray-800 rounded-xl px-3 py-2 text-sm text-white outline-none border border-gray-700 resize-none"
              />
            </div>
          </div>

          <div className="sticky bottom-0 bg-gray-900/95 backdrop-blur border-t border-gray-800 p-4 flex gap-2">
            <button
              onClick={onClose}
              className="flex-1 px-4 py-2.5 bg-gray-800 hover:bg-gray-700 text-white rounded-xl font-medium border border-gray-700 transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              onClick={handleSend}
              disabled={!canSend || sending}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-semibold transition-colors"
            >
              <Send size={16} /> {t("calendar.slotRequest.send")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function addHour(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const next = (h + 1) % 24;
  return `${String(next).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
