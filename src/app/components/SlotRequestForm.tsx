/**
 * SlotRequestForm — Empfänger-Picker, Kandidaten-Slots (Datum + Zeit-Range),
 * optional Notiz. Sender-Seite einer persönlichen Terminanfrage (1080a).
 *
 * Sendet `slot_request` über window-Event `aregoland-send-slot-request`.
 * Privacy: Empfänger-Kalender bleibt nie sichtbar.
 */

import { useState, useEffect } from "react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import { CARD_EDGE } from "./AppHeader";
import { X, Plus, Trash2, UserPlus, Send, Inbox, Repeat2 } from "lucide-react";
import Button from "./Button";
import TextField from "./TextField";
import Toggle from "./Toggle";
import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import { resolvePeerLabel, resolvePeerName, ownShareableName } from "@/app/lib/app-helpers";
import { loadIdentity } from "@/app/auth/identity";
import { addSlotOutboxEntry } from "@/app/lib/slot-requests";
import { generateId } from "@/app/lib/random-id";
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

  // 732 (Forgejo #70): Mein eigener lokaler Spitzname gewinnt vor dem gespeicherten
  // Kontakt-Namen — in der Suche, in der Trefferliste und beim übernommenen
  // Empfänger. Der Spitzname bleibt dabei lokal: er landet nur im Outbox-Eintrag
  // (`aregoland_calendar_slot_outbox`, rein lokal, nicht gerätesynchron); die
  // gesendete Anfrage trägt nur `requesterName` (meinen eigenen Namen).
  //
  // 1187 (Forgejo #110): Der gespeicherte Kontakt-Name war der EINZIGE Rückfall —
  // trug er die Kennung (Konto ohne Namen auf der Gegenseite), stand sie hier als
  // Name des Menschen. Jetzt die volle Kaskade bis zur AL-ID und „Unbekannt".
  const contactName = (c: StoredContact) => resolvePeerLabel(c.deviceId, c.displayName);

  // Gesucht wird über den angezeigten Namen und die AL-ID — die Geräte-Kennung
  // ist nirgends sichtbar (1101a), also kann sie auch niemand eintippen.
  const filteredContacts = peopleContacts.filter((c) =>
    contactName(c).toLowerCase().includes(filter.toLowerCase()) ||
    (c.alId ?? "").toLowerCase().includes(filter.toLowerCase()),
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
    // 2944c #17: the request id lets an answer hit this request — not derivable.
    const requestId = generateId("slotreq");
    const slotCandidates: SlotCandidate[] = candidates.map((c) => ({
      date: c.date,
      start: c.start,
      end: c.end,
    }));
    const request: SlotRequestMessage = {
      _t: "slot_request",
      requestId,
      requesterDeviceId: myIdentity.deviceId,
      // 1187: nie die rohe Kennung und nie leer auf die Leitung — der eigene
      // Name, sonst die AL-ID (`ownShareableName`).
      requesterName: ownShareableName(),
      candidates: slotCandidates,
      note: note.trim() || undefined,
      allowCounter,
    };
    addSlotOutboxEntry({
      requestId,
      recipientDeviceId: recipient.deviceId,
      // Ein Schnappschuss ohne meinen Spitznamen — angezeigt wird beim Rendern
      // über `resolvePeerLabel` (0.1.60).
      recipientName: resolvePeerName(recipient.deviceId, recipient.displayName),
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
    // delete-confirm-ok: nimmt einen Vorschlag aus dem noch nicht gesendeten Formular, gespeichert ist nichts
    <CenteredDialog open onClose={onClose} padding="none">
      <DialogTitle className="sr-only">{t("calendar.slotRequest.title")}</DialogTitle>
          <div className="sticky top-0 bg-background backdrop-blur border-b border-line p-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-fg">{t("calendar.slotRequest.title")}</h2>
            <button onClick={onClose} aria-label={t("common.close")} className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-full text-fg-muted hover:text-fg hover:bg-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="p-4 space-y-4">
            {outboxTotal > 0 && onOpenOutbox && (
              <button
                onClick={onOpenOutbox}
                className="w-full min-h-[44px] flex items-center justify-between bg-surface hover:bg-surface-2 border border-line rounded-xl px-3 py-2.5 text-sm text-fg-muted transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Inbox size={16} className="text-accent" />
                  <span className="font-medium">{t("calendar.slotRequest.outboxTitle")}</span>
                </span>
                {outboxPendingCount > 0 && (
                  <span className="px-2 py-0.5 text-xs bg-accent text-accent-fg rounded-full font-bold min-w-[20px] text-center">
                    {outboxPendingCount}
                  </span>
                )}
              </button>
            )}

            <p className="text-xs text-fg-muted leading-relaxed">
              {t("calendar.slotRequest.privacyHint")}
            </p>

            <div>
              <label className="text-xs font-bold text-fg-muted uppercase tracking-wider mb-2 block">
                {t("calendar.slotRequest.recipient")}
              </label>
              {!pickerOpen && recipient ? (
                <button
                  onClick={() => setPickerOpen(true)}
                  className="w-full flex items-center justify-between bg-surface hover:bg-surface-2 rounded-xl p-3 border border-line transition-colors"
                >
                  <span className="text-fg font-medium">{contactName(recipient)}</span>
                  <span className="text-xs text-fg-muted">{t("calendar.slotRequest.changeRecipient")}</span>
                </button>
              ) : (
                <div className="bg-surface rounded-xl border border-line overflow-hidden">
                  <div className={`py-2 ${CARD_EDGE} border-b border-line`}>
                    <TextField
                      form="search"
                      value={filter}
                      onChange={setFilter}
                      ariaLabel={t("calendar.slotRequest.searchContact")}
                      placeholder={t("calendar.slotRequest.searchContact")}
                      size="sm"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto">
                    {filteredContacts.length === 0 ? (
                      <p className="p-3 text-sm text-fg-muted text-center">{t("calendar.slotRequest.noContacts")}</p>
                    ) : filteredContacts.map((c) => (
                      <button
                        key={c.deviceId}
                        onClick={() => { setRecipient(c); setPickerOpen(false); setFilter(""); }}
                        className="w-full flex items-center gap-3 p-3 hover:bg-surface-2 transition-colors text-start border-b border-line last:border-0"
                      >
                        <div className="w-8 h-8 rounded-full bg-accent-soft flex items-center justify-center text-accent">
                          <UserPlus size={14} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-fg font-medium truncate">{contactName(c)}</p>
                          {/* 1101a: Kennung = AL-ID. Kennt der Kontakt-Eintrag
                              keine (Bestandskontakt vor 359), bleibt die Zeile
                              leer — die Geräte-ID steht nirgends mehr in der
                              Oberfläche. */}
                          {c.alId && <p className="text-xs text-fg-muted truncate">{c.alId}</p>}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold text-fg-muted uppercase tracking-wider">
                  {t("calendar.slotRequest.candidates")}
                </label>
                {/* Noch einen Vorschlag anhängen ist eine leichte Aktion →
                    `ghost` (0.1.7). Vorher Akzent-Schrift, die ihre Fläche erst
                    beim Überfahren bekam — auf dem Handy also nie. */}
                <Button variant="ghost" size="sm" onClick={addCandidate} className="px-2 text-xs">
                  <Plus size={14} aria-hidden="true" /> {t("calendar.slotRequest.addSlot")}
                </Button>
              </div>
              <div className="space-y-2">
                {candidates.map((c) => (
                  <div key={c.id} className="bg-surface rounded-xl p-3 border border-line space-y-2">
                    <TextField
                      form="date"
                      value={c.date}
                      onChange={(v) => updateCandidate(c.id, { date: v })}
                      label={t("calendar.date")}
                      size="sm"
                    />
                    {/* Umbrechend statt starr nebeneinander: zwei Uhrzeit-Felder
                        tragen je ein Feld UND einen Uhr-Knopf und schrumpfen
                        darunter nicht weiter. Bei 390 px Handy-Breite ragte das
                        zweite Feld 68 px aus dem Fenster und sein Uhr-Knopf
                        stand ganz draußen — nicht mehr erreichbar. `basis` gibt
                        jedem Feld eine Mindest-Breite, ab der es in die nächste
                        Zeile rutscht statt sich zerdrücken zu lassen. */}
                    <div className="flex flex-wrap items-end gap-2">
                      <TextField
                        form="time"
                        value={c.start}
                        onChange={(v) => updateCandidate(c.id, { start: v })}
                        label={t("calendar.from")}
                        size="sm"
                        className="flex-1 basis-32"
                      />
                      {/* Das verbindende „bis" ist weg: es trug nur die
                          einzeilige Form. Sobald die Zeile umbricht, hängt es
                          am Ende der oberen Zeile und steht direkt über der
                          Beschriftung „Bis" — zweimal dasselbe Wort. Die beiden
                          Feld-Beschriftungen „Von" und „Bis" sagen es schon. */}
                      <TextField
                        form="time"
                        value={c.end}
                        onChange={(v) => updateCandidate(c.id, { end: v })}
                        label={t("calendar.to")}
                        size="sm"
                        className="flex-1 basis-32"
                      />
                      {candidates.length > 1 && (
                        <Button
                          variant="soft"
                          tone="danger"
                          size="icon"
                          onClick={() => removeCandidate(c.id)}
                          aria-label={t("common.delete")}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <TextField
              form="multiline"
              value={note}
              onChange={setNote}
              label={t("calendar.slotRequest.note")}
              placeholder={t("calendar.slotRequest.notePlaceholder")}
              rows={2}
              size="sm"
            />

            <label className="flex items-start justify-between gap-3 bg-surface rounded-xl px-3 py-2.5 border border-line cursor-pointer">
              <span className="flex items-start gap-2 min-w-0">
                <Repeat2 size={16} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-fg">
                    {t("calendar.slotRequest.allowCounter")}
                  </span>
                  <span className="block text-xs text-fg-muted">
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

          <div className="sticky bottom-0 bg-background backdrop-blur border-t border-line p-4 flex gap-2">
            <Button variant="secondary" onClick={onClose} className="flex-1 border border-line">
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
