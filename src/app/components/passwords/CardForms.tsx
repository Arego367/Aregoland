import { useEffect, useRef, useState } from "react";
import { Check, Keyboard, Trash2, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, ConfirmDialog, DialogTitle, FullScreenDialog } from "../ui/AppDialog";
import Button from "../Button";
import TextField from "../TextField";
import ChoicePills from "../ChoicePills";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import InlineError from "../InlineError";
import ActionRow from "../ActionRow";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import {
  normalizeCode,
  type TicketSeat,
  type VaultCard,
  type VaultCardInput,
  type VaultCode,
  type VaultTicket,
  type VaultTicketInput,
} from "@/app/lib/passwords/cards";

/**
 * Kundenkarte und Ticket anlegen und bearbeiten (`Tickets-Karten-597.html`,
 * 0.1.103: Bearbeiten hinter dem Stift der Vorzeige-Ansicht, Löschen nur hier,
 * hinter der zweistufigen Lösch-Frage). Der Fehler steht am Feld (0.1.56).
 */

function SheetHead({ title, onClose }: { title: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between">
      <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
      <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
        <X size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}

function DeleteRow({ title, name, body, onDelete }: { title: string; name: string; body: string; onDelete: () => void }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <ActionRow
        icon={<Trash2 size={18} aria-hidden="true" />}
        iconTone="danger"
        title={title}
        subtitle={body}
        actionLabel={t("passwords.delete")}
        actionVariant="danger"
        onAction={() => setConfirm(true)}
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("passwords.deleteConfirmTitle", { name })}
        description={body}
        confirmLabel={t("passwords.delete")}
        variant="delete"
        onConfirm={onDelete}
      />
    </>
  );
}

type CardKind = "barcode" | "qr";

/** New or edit customer card: name, number, kind of code. */
export function CardForm({
  card,
  prefill,
  onSave,
  onDelete,
  onClose,
}: {
  /** `null` = new card. */
  card: VaultCard | null;
  /** A new card from a wallet file (597bg) or a scanned barcode (597bf): what is already known. */
  prefill?: { name: string; code: VaultCode; source: "wallet" | "scan" };
  /** Returns false if the store did not take it — the sheet then stays open. */
  onSave: (input: VaultCardInput) => boolean;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const initial = card ?? prefill ?? null;
  const [name, setName] = useState(initial?.name ?? "");
  const [number, setNumber] = useState(initial?.code.value ?? "");
  const [kind, setKind] = useState<CardKind>(initial?.code.format === "qr" ? "qr" : "barcode");
  const [nameError, setNameError] = useState<string | undefined>();
  const [numberError, setNumberError] = useState<string | undefined>();

  const save = () => {
    const nameOk = !!name.trim();
    setNameError(nameOk ? undefined : t("passwords.cardNameMissing"));
    if (!number.trim()) {
      setNumberError(t("passwords.cardNumberMissing"));
      return;
    }
    // An unchanged number keeps the format it was read in; a changed one gets the one that fits.
    // 3384j: unchanged means as read — a scanned Code 128/39 value may carry spaces of its own.
    const unchanged = initial && initial.code.value === number && (initial.code.format === "qr") === (kind === "qr");
    const code: VaultCode | null = unchanged ? initial.code : normalizeCode(number, kind === "qr" ? "qr" : "barcode");
    setNumberError(code ? undefined : t("passwords.cardNumberNoBarcode"));
    if (!nameOk || !code) return;
    onSave({ name, code });
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 space-y-4">
        <SheetHead title={t("passwords.cardFormTitle")} onClose={onClose} />
        {!card && prefill && (
          <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
            {prefill.source === "scan" ? t("passwords.cardScanned") : t("passwords.walletTaken")}
          </NoticeBox>
        )}
        <TextField
          label={t("passwords.cardName")}
          value={name}
          onChange={(v) => { setName(v); if (nameError && v.trim()) setNameError(undefined); }}
          placeholder={t("passwords.cardNamePlaceholder")}
          error={nameError}
          required
        />
        <TextField
          label={t("passwords.cardNumber")}
          value={number}
          onChange={(v) => { setNumber(v); if (numberError) setNumberError(undefined); }}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          error={numberError}
          required
        />
        <div>
          <p className="text-xs font-medium text-fg-muted mb-1.5">{t("passwords.cardCodeKind")}</p>
          <ChoicePills
            ariaLabel={t("passwords.cardCodeKind")}
            options={[
              { value: "barcode", label: t("passwords.cardKindBarcode") },
              { value: "qr", label: t("passwords.cardKindQr") },
            ]}
            value={kind}
            onChange={(v) => { setKind(v); if (numberError) setNumberError(undefined); }}
          />
        </div>
        {card && onDelete && (
          <DeleteRow title={t("passwords.deleteCardTitle")} name={card.name} body={t("passwords.deleteCardConfirmBody")} onDelete={onDelete} />
        )}
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
          <Button className="flex-1" onClick={save}>{t("common.save")}</Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/**
 * New or edit ticket. New: the codes come from the scan or a wallet file, the
 * person writes or checks what and when. Doors (`doors`) are only kept, never
 * asked here.
 */
export function TicketForm({
  ticket,
  scanned,
  wallet,
  onSave,
  onDelete,
  onClose,
}: {
  /** `null` = new ticket from `scanned` or `wallet`. */
  ticket: VaultTicket | null;
  scanned?: VaultCode[];
  /** A new ticket from a wallet file (597bg): what the pass said, codes and seats included. */
  wallet?: Partial<VaultTicketInput> & { seats: TicketSeat[] };
  onSave: (input: VaultTicketInput) => boolean;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const from = ticket ?? wallet;
  const [name, setName] = useState(from?.name ?? "");
  const [date, setDate] = useState(from?.date ?? "");
  const [time, setTime] = useState(from?.time ?? "");
  const [place, setPlace] = useState(from?.place ?? "");
  const [seats, setSeats] = useState<TicketSeat[]>(() => from?.seats ?? (scanned ?? []).map((code) => ({ code })));
  const [nameError, setNameError] = useState<string | undefined>();
  const [dateError, setDateError] = useState<string | undefined>();

  const save = () => {
    const nameOk = !!name.trim();
    const dateOk = !!date;
    setNameError(nameOk ? undefined : t("passwords.ticketWhatMissing"));
    setDateError(dateOk ? undefined : t("passwords.ticketDateMissing"));
    if (!nameOk || !dateOk) return;
    onSave({ name, date, time: time || undefined, doors: from?.doors, place, seats });
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 space-y-4">
        <SheetHead title={t("passwords.ticketFormTitle")} onClose={onClose} />
        {!ticket && (
          <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
            {wallet ? t("passwords.walletTaken") : t("passwords.ticketScanned")}
          </NoticeBox>
        )}
        <TextField
          label={t("passwords.ticketWhat")}
          value={name}
          onChange={(v) => { setName(v); if (nameError && v.trim()) setNameError(undefined); }}
          placeholder={t("passwords.ticketWhatPlaceholder")}
          error={nameError}
          required
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            form="date"
            label={t("passwords.ticketDate")}
            value={date}
            onChange={(v) => { setDate(v); if (dateError && v) setDateError(undefined); }}
            error={dateError}
            required
          />
          <TextField form="time" label={t("passwords.ticketTime")} value={time} onChange={setTime} />
        </div>
        <TextField label={t("passwords.ticketPlace")} value={place} onChange={setPlace} />
        {seats.map((s, i) => (
          <TextField
            key={i}
            label={seats.length > 1 ? t("passwords.ticketSeatN", { n: i + 1 }) : t("passwords.ticketSeat")}
            value={s.seat ?? ""}
            onChange={(v) => setSeats((all) => all.map((x, k) => (k === i ? { ...x, seat: v } : x)))}
            placeholder={t("passwords.ticketSeatPlaceholder")}
          />
        ))}
        {ticket && onDelete && (
          <DeleteRow title={t("passwords.deleteTicketTitle")} name={ticket.name} body={t("passwords.deleteTicketConfirmBody")} onDelete={onDelete} />
        )}
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
          <Button className="flex-1" onClick={save}>{t("common.save")}</Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/**
 * „QR-Code vom Papier scannen": the camera; any QR that is not an Aregoland
 * code is the ticket's code (most are a link or a number). Aregoland's own
 * codes are named and refused, not taken as a ticket.
 */
export function TicketScanPage({ onCode, onClose }: { onCode: (code: VaultCode) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [refusal, setRefusal] = useState<string | null>(null);
  const restartRef = useRef<() => void>(() => {});
  const { cameraError, start, stop, restart } = useCodeScanner({
    regionId: "ticket-scan-region",
    noCameraText: t("passwords.scanNoCamera"),
    onMatch: (result) => {
      const raw = result.type === "unknown" ? result.raw : result.type === "link" ? result.url : null;
      const code = raw ? normalizeCode(raw, "qr") : null;
      if (code) {
        onCode(code);
        return;
      }
      setRefusal(t("passwords.ticketScanNotTicket"));
      restartRef.current();
    },
  });
  restartRef.current = restart;

  useEffect(() => {
    start();
    return () => stop();
    // Once per opening — `start`/`stop` are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <FullScreenDialog open onClose={onClose} title={t("passwords.ticketScanTitle")}>
      <div className="space-y-4 max-w-lg mx-auto">
        {/* bg-black bleibt: Fläche des Kamerabilds — Inhalt, keine Theme-Fläche (0.1.27). */}
        <div id="ticket-scan-region" className="w-full aspect-square rounded-2xl overflow-hidden bg-black" />
        <p className="text-sm text-fg-muted">{t("passwords.ticketScanHint")}</p>
        <LiveRegion tone="assertive">
          {cameraError && <NoticeBox tone="warning">{cameraError}</NoticeBox>}
        </LiveRegion>
        <InlineError>{refusal}</InlineError>
        <Button variant="secondary" block onClick={onClose}>
          {t("common.cancel")}
        </Button>
      </div>
    </FullScreenDialog>
  );
}

/**
 * „Strichcode der Karte scannen" (597bf): the camera in barcode mode — our own
 * reader (`lib/barcode-decode.ts`) for EAN-13/8, UPC-A, Code 128, Code 39 and
 * ITF. The number and its kind fill the card form; typing stays one tap away.
 */
export function CardScanPage({ onRead, onType, onClose }: { onRead: (code: VaultCode) => void; onType: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { cameraError, start, stop } = useCodeScanner({
    regionId: "card-scan-region",
    reads: "barcode",
    noCameraText: t("passwords.scanNoCamera"),
    onMatch: (result) => {
      if (result.type === "barcode") onRead({ value: result.read.value, format: result.read.format });
    },
  });

  useEffect(() => {
    start();
    return () => stop();
    // Once per opening — `start`/`stop` are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <FullScreenDialog open onClose={onClose} title={t("passwords.cardScanTitle")}>
      <div className="space-y-4 max-w-lg mx-auto">
        {/* bg-black bleibt: Fläche des Kamerabilds — Inhalt, keine Theme-Fläche (0.1.27). */}
        <div id="card-scan-region" className="w-full aspect-square rounded-2xl overflow-hidden bg-black" />
        <p className="text-sm text-fg-muted">{t("passwords.cardScanHint")}</p>
        <LiveRegion tone="assertive">
          {cameraError && <NoticeBox tone="warning">{cameraError}</NoticeBox>}
        </LiveRegion>
        <Button variant="secondary" block onClick={onType}>
          <Keyboard size={16} aria-hidden="true" />
          {t("passwords.addCardType")}
        </Button>
      </div>
    </FullScreenDialog>
  );
}
