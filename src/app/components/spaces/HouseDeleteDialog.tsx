/**
 * The house delete question (card 6 6.2, 0 App Module 0.1.8 „Deleting asks
 * twice"; 3276, 1617). Stage 1 asks „Möchtest du dieses Haus wirklich
 * löschen?" and offers handing the house over instead („Ja, übertragen" leads
 * to the hand-over); stage 2 „Bist du sicher?" says the house is closed for
 * everybody afterwards, and only its red yes deletes.
 *
 * Its own component since 6251p so the test-device scenario
 * `house.delete-stages` (step `house`) runs the very dialog the house
 * settings show; the look is unchanged.
 */
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import { ConfirmDialog } from "../ui/AppDialog";

export interface HouseDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The last failed delete, named in the dialog; `null` = none. */
  error: string | null;
  /** Stage 2's yes: delete the house. The dialog stays open until the caller closes it. */
  onConfirm: () => void;
  /** „Ja, übertragen": hand the house over instead. Absent where the house settings cannot be reached (5530dz). */
  onTransfer?: () => void;
}

export default function HouseDeleteDialog({ open, onOpenChange, error, onConfirm, onTransfer }: HouseDeleteDialogProps) {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('spaces.deleteConfirmTitle')}
      description={t('spaces.deleteConfirmDesc')}
      confirmLabel={t('spaces.deleteSpace')}
      cancelLabel={t('common.cancel')}
      variant="delete"
      finalDescription={t('spaces.deleteFinalDesc')}
      closeOnConfirm={false}
      error={error}
      onConfirm={onConfirm}
    >
      {onTransfer && <div className="rounded-xl bg-surface-2 p-3 space-y-2">
        <p className="text-sm text-fg">{t('spaces.deleteTransferTitle')}</p>
        <Button variant="secondary" size="sm" onClick={onTransfer}>
          {t('spaces.deleteTransferYes')}
        </Button>
      </div>}
    </ConfirmDialog>
  );
}
