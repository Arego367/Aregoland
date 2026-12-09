/**
 * „Emoji löschen?" — the two-stage delete question of a house's own emoji
 * (0 App Module 0.1.8 „Deleting asks twice", card 6.2). Stage 1 shows the
 * emoji's picture and its `:kürzel:`, stage 2 „Bist du sicher?" with the
 * sentence what is gone after. Its own component (5812cc) so the test-device
 * scenario `house.delete-stages` can open it with a made-up emoji, without a
 * house: what deleting does (the store, the bundle in house storage) stays
 * with the caller in `onConfirm`.
 */
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import { useTranslation } from "@/i18n/react";

export interface CustomEmojiDeleteTarget {
  shortcode: string;
  imageData: string;
}

export default function CustomEmojiDeleteDialog({
  target,
  onCancel,
  onConfirm,
}: {
  /** The emoji asked about; none = the question is closed. */
  target: CustomEmojiDeleteTarget | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      open={!!target}
      onOpenChange={(o) => { if (!o) onCancel(); }}
      title={t('spaces.customEmoji_confirmTitle')}
      description={target ? `:${target.shortcode}:` : ''}
      confirmLabel={t('spaces.customEmoji_confirmDelete')}
      cancelLabel={t('common.cancel')}
      variant="delete"
      finalDescription={t('spaces.customEmoji_confirmFinal', { shortcode: target?.shortcode ?? '' })}
      onConfirm={onConfirm}
    >
      {target && (
        <img src={target.imageData} alt={target.shortcode} className="w-12 h-12 object-contain" />
      )}
    </ConfirmDialog>
  );
}
