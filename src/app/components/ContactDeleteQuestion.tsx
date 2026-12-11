/**
 * Deleting a contact asks twice in the page's bar (0.1.8 „Deleting asks
 * twice", 0.1.124; card 4 P71). One question for both places that delete a
 * contact: the contact's own page (`from: 'contact'`) and the 1:1 chat's
 * menu „Kontakt löschen" (`from: 'chat'`). Stage 1 — „Kontakt „<Name>“
 * löschen?" with what happens, „Abbrechen" and „Löschen"; stage 2 — „Bist du
 * sicher?" with what is gone after, „Ja, löschen" and „Abbrechen". The
 * scenario `house.delete-stages` (step `contact`) renders this component, so
 * what it checks is what both places show.
 */
import { useTranslation } from "@/i18n/react";
import { PageDeleteQuestion } from "./PageBar";

export type ContactDeleteFrom = 'contact' | 'chat';

const WORDS: Record<ContactDeleteFrom, { final: string; desc: string }> = {
  contact: { final: 'contactDetail.deleteFinal', desc: 'people.removeConfirmDesc' },
  chat: { final: 'chat.deleteContactDialog.final', desc: 'chat.deleteContactDialog.desc' },
};

export function contactDeleteWords(from: ContactDeleteFrom): { final: string; desc: string } {
  return WORDS[from];
}

export function ContactDeleteQuestion({ name, from, onConfirm, onCancel }: {
  name: string;
  from: ContactDeleteFrom;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const words = WORDS[from];
  return (
    <PageDeleteQuestion
      title={t('contactDetail.deleteTitle', { name })}
      finalDescription={t(words.final)}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <p className="text-sm text-fg-muted">{t(words.desc)}</p>
    </PageDeleteQuestion>
  );
}
