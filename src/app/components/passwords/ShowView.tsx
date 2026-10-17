import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil, Sun } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { FullScreenDialog } from "../ui/AppDialog";
import QrCodeTile from "../QrCodeTile";
import BarcodeTile from "../BarcodeTile";
import LongValue from "../LongValue";
import { canRaiseBrightness, nativeSetFullBrightness } from "@/app/lib/native/bridge";
import type { VaultCardItem, VaultCode, VaultTicket } from "@/app/lib/passwords/cards";
import { qrFits } from "@/app/lib/qr-encode";

/**
 * Die Vorzeige-Ansicht (`0 App Module.md` 0.1.103, `Tickets-Karten-597.html`):
 * eine Kundenkarte an der Kasse, ein Ticket am Einlass. Immer weiß, egal welches
 * Theme — ein Scanner liest dunkel auf hell. Bearbeiten hinter dem Stift, Löschen
 * erst im Formular.
 */

const MUTED = "text-[#5f6368]";
/** Ab so viel Wischweg blättert ein Wischen — nur Abkürzung, die Knöpfe sind der Weg. */
const SWIPE_PX = 50;

function clock(time: string, locale: string): string {
  const [h, min] = time.split(":").map(Number);
  return new Date(2000, 0, 1, h, min).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

function CodeTile({ code, name }: { code: VaultCode; name: string }) {
  const { t } = useTranslation();
  // 3384k: a QR text too long for any QR (from an older device) shows only as text below — never a crash.
  if (code.format === "qr" && !qrFits(code.value, "M")) return null;
  if (code.format === "qr") return <QrCodeTile value={code.value} ariaLabel={t("passwords.showQrAria", { name })} className="mx-auto" />;
  return <BarcodeTile value={code.value} format={code.format} ariaLabel={t("passwords.showBarcodeAria", { name })} />;
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3 py-1.5">
      <span className={`w-14 shrink-0 text-sm ${MUTED}`}>{label}</span>
      <span className="text-sm font-semibold">{value}</span>
    </div>
  );
}

function TicketBody({ ticket }: { ticket: VaultTicket }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(0);
  const start = useRef<number | null>(null);
  const count = ticket.seats.length;
  const i = Math.min(page, count - 1);
  const go = (delta: number) => setPage((p) => Math.max(0, Math.min(count - 1, p + delta)));
  const [y, m, d] = ticket.date.split("-").map(Number);
  const when = [
    new Date(y, m - 1, d).toLocaleDateString(i18n.language, { weekday: "short", day: "numeric", month: "numeric", year: "numeric" }),
    ticket.time ? clock(ticket.time, i18n.language) : "",
    ticket.doors ? t("passwords.showDoors", { time: clock(ticket.doors, i18n.language) }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const seat = ticket.seats[i];

  return (
    <div className="space-y-4">
      <div
        onPointerDown={(e) => { start.current = e.clientX; }}
        onPointerUp={(e) => {
          if (start.current === null || count < 2) return;
          const dx = e.clientX - start.current;
          start.current = null;
          if (Math.abs(dx) >= SWIPE_PX) go(dx < 0 ? 1 : -1);
        }}
      >
        <CodeTile code={seat.code} name={ticket.name} />
      </div>
      {count > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={i === 0}
            aria-label={t("passwords.showPrev")}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          <span className="text-sm font-medium" aria-live="polite">{t("passwords.showPage", { n: i + 1, count })}</span>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={i === count - 1}
            aria-label={t("passwords.showNext")}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="divide-y divide-black/10">
        <Line label={t("passwords.showWhen")} value={when} />
        {ticket.place && <Line label={t("passwords.showWhere")} value={ticket.place} />}
        {seat.seat && <Line label={t("passwords.showSeat")} value={seat.seat} />}
      </div>
    </div>
  );
}

export default function ShowView({ item, onEdit, onClose }: { item: VaultCardItem; onEdit: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [bright, setBright] = useState(false);

  // Volle Helligkeit nur, wo die Hülle sie wirklich setzt — und zurück beim Schließen.
  useEffect(() => {
    if (!canRaiseBrightness()) return;
    let alive = true;
    void nativeSetFullBrightness(true).then((ok) => { if (alive) setBright(ok); });
    return () => {
      alive = false;
      void nativeSetFullBrightness(false);
    };
  }, []);

  return (
    <FullScreenDialog
      open
      onClose={onClose}
      surface="white"
      title={item.name}
      headerAction={
        <button
          type="button"
          onClick={onEdit}
          aria-label={t("common.edit")}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#111827] hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Pencil size={18} aria-hidden="true" />
        </button>
      }
    >
      <div className="space-y-4 pt-2">
        {item.kind === "card" ? (
          <>
            <CodeTile code={item.code} name={item.name} />
            <LongValue form="grouped" value={item.code.value} ariaLabel={t("passwords.showNumberAria", { name: item.name })} onWhite />
            <p className={`text-sm text-center ${MUTED}`}>{t("passwords.showReadOut")}</p>
          </>
        ) : (
          <TicketBody ticket={item} />
        )}
        {bright && (
          <p className={`flex items-center justify-center gap-1.5 text-sm ${MUTED}`}>
            <Sun size={15} aria-hidden="true" />
            {t("passwords.showBright")}
          </p>
        )}
      </div>
    </FullScreenDialog>
  );
}
