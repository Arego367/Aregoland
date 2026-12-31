/**
 * 5530dz — A HOUSE WITHOUT A SERVER IN THE HAUS LIST (designer order 5530gn,
 * Aras Q2171; the rule stands in `house-without-server.ts`).
 *
 * The row looks like the unfinished house's (`PendingHouseRow.tsx`): the Uhr
 * and „Wartet auf seinen Server“, nothing of the house itself. A tap, and
 * every other way into the house, opens the window: founder and admin connect
 * a server from it, the founder also deletes the house (its settings are out
 * of reach), everybody else reads who can open it again.
 */
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel } from "../ui/AppDialog";
import { HouseLettersCircle } from "../ClosingSpaceRow";
import { WaitingForServerLine } from "./PendingHouseRow";

type House = { id: string; name: string };

export function ServerlessHouseRow({ house, onOpen }: { house: House; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full text-start min-w-0 flex items-center gap-3 p-3 rounded-2xl border border-line bg-surface"
      data-serverless-house={house.id}
    >
      <HouseLettersCircle id={house.id} name={house.name} size="row" />
      <div className="flex-1 min-w-0 flex flex-col justify-center">
        <h3 className="text-base font-bold truncate text-fg">{house.name}</h3>
        <WaitingForServerLine className="mt-1" />
      </div>
    </button>
  );
}

export function ServerlessHouseWindow({ house, onClose, onConnect, onDelete }: {
  /** The house whose window is open, null = none. */
  house: House | null;
  onClose: () => void;
  /** „Server verbinden“ — founder and admin only. */
  onConnect?: () => void;
  /** „Löschen“ of the whole house (its two-stage question) — founder only. */
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <CenteredAlertDialog open={!!house} onOpenChange={(o) => { if (!o) onClose(); }}>
      {house && (
        <>
          <div className="flex justify-center mb-3">
            <HouseLettersCircle id={house.id} name={house.name} size="sheet" />
          </div>
          <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2 break-words">{house.name}</AlertDialogTitle>
          <AlertDialogDescription className="flex flex-col items-center gap-2 mb-5">
            <WaitingForServerLine />
            <span className="text-sm text-fg text-center leading-relaxed">
              {t(onConnect ? "spaces.serverlessHouseBody" : "spaces.serverlessHouseBodyMember")}
            </span>
          </AlertDialogDescription>
          {(onConnect || onDelete) && (
            <div className="flex flex-col items-center gap-2 mb-5">
              {onConnect && <Button variant="primary" size="sm" onClick={onConnect}>{t("spaces.pendingHouseConnect")}</Button>}
              {onDelete && <Button variant="soft" tone="danger" size="sm" onClick={onDelete}>{t("common.delete")}</Button>}
            </div>
          )}
          <AlertDialogCancel asChild>
            <Button variant="secondary" block>{t("common.close")}</Button>
          </AlertDialogCancel>
        </>
      )}
    </CenteredAlertDialog>
  );
}
