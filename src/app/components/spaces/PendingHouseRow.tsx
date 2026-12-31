/**
 * 5527q — THE UNFINISHED HOUSE IN THE HAUS LIST (designer order 5527p point 5,
 * Aras Q1786).
 *
 * A house is founded only once its server confirmed (5527f). Whoever leaves
 * the server pages before that keeps the house on this device
 * (`pending-houses.ts`), and it stands in the Haus list as a house row whose
 * state line is the Uhr with „Wartet auf seinen Server“ (0.1.68, as the
 * closing row of 0.1.90). Tap → CenteredAlertDialog: name, state line, what
 * happens next, „Server verbinden“ (back to the server page, every entry
 * kept), „Löschen“ (two-stage ConfirmDialog, 0.1.8) and „Schließen“.
 *
 * Deleting: the founder anchor at our server was written when he tapped
 * „Verbinden“ (`anchored`); then the house is taken off our server first
 * (`onDelete` throws when that did not go through — the house stays and the
 * line under the question says so).
 */
import { useState } from "react";
import { Clock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  ConfirmDialog,
} from "../ui/AppDialog";
import { HouseLettersCircle } from "../ClosingSpaceRow";
import type { PendingHouse } from "@/app/lib/pending-houses";

/** The Uhr and „Wartet auf seinen Server“ — also of a house that lost its server (`ServerlessHouse.tsx`). */
export function WaitingForServerLine({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={`flex items-center gap-1 text-xs text-fg-muted ${className ?? ""}`}>
      <Clock size={12} className="shrink-0" aria-hidden="true" />
      <span>{t("spaces.pendingHouseState")}</span>
    </span>
  );
}

export default function PendingHouseRow({
  pending,
  onConnect,
  onDelete,
}: {
  pending: PendingHouse;
  /** Back to „Server verbinden“ with every entry kept. */
  onConnect: () => void;
  /** Removes the unfinished house; throws when our server did not take it off. */
  onDelete: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const space = pending.space;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full text-start min-w-0 flex items-center gap-3 p-3 rounded-2xl border border-line bg-surface"
        data-pending-house={space.id}
      >
        <HouseLettersCircle id={space.id} name={space.name} size="row" />
        <div className="flex-1 min-w-0 flex flex-col justify-center">
          <h3 className="text-base font-bold truncate text-fg">{space.name}</h3>
          <WaitingForServerLine className="mt-1" />
        </div>
      </button>

      <CenteredAlertDialog open={open} onOpenChange={setOpen}>
        <div className="flex justify-center mb-3">
          <HouseLettersCircle id={space.id} name={space.name} size="sheet" />
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2 break-words">
          {space.name}
        </AlertDialogTitle>
        <AlertDialogDescription className="flex flex-col items-center gap-2 mb-5">
          <WaitingForServerLine />
          <span className="text-sm text-fg text-center leading-relaxed">{t("spaces.pendingHouseBody")}</span>
        </AlertDialogDescription>
        <div className="flex flex-col items-center gap-2 mb-5">
          <Button variant="primary" size="sm" onClick={() => { setOpen(false); onConnect(); }}>
            {t("spaces.pendingHouseConnect")}
          </Button>
          <Button variant="soft" tone="danger" size="sm" onClick={() => { setFailed(false); setAsking(true); }}>
            {t("common.delete")}
          </Button>
        </div>
        <AlertDialogCancel asChild>
          <Button variant="secondary" block>
            {t("common.close")}
          </Button>
        </AlertDialogCancel>
      </CenteredAlertDialog>

      <ConfirmDialog
        open={asking}
        onOpenChange={(o) => { if (!o && !busy) setAsking(false); }}
        layer="stacked"
        title={t("spaces.pendingHouseDeleteTitle")}
        description={t("spaces.pendingHouseDeleteBody", { name: space.name })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        busy={busy}
        closeOnConfirm={false}
        error={failed ? t("spaces.nodesErrorNetwork") : null}
        onConfirm={() => {
          setBusy(true);
          setFailed(false);
          onDelete()
            .then(() => { setAsking(false); setOpen(false); })
            .catch(() => setFailed(true))
            .finally(() => setBusy(false));
        }}
      />
    </>
  );
}
