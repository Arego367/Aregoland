/**
 * ChildSafeDefaultsSection — Struktur-A-Karte „Auf sichere Einstellungen
 * zurücksetzen" (nur Kind-Konten).
 *
 * 552k (DSA Art. 28 / EU-Kommission-Leitlinie C/2025/5519, 6.3.1.18):
 * Ein-Klick-Rücksetzung auf die sichersten Schutz-Einstellungen. 576a: aus dem
 * aufgelösten Eintrag „Datenschutz & Sicherheit" (PrivacyTab) nach
 * Einstellungen → Menschen gezogen — die Werte, die hier zurückgesetzt werden
 * (nicht auffindbar, keine Anfragen/Nachrichten von Unbekannten), leben in
 * MenschenSettingsTab. Setzt zurück: alle Benachrichtigungen aus, nicht
 * auffindbar, keine Anfragen/Pakete von Unbekannten — Konto, Kontakte und
 * Nachrichten bleiben unangetastet. Die genaue Werte-Liste lebt in
 * `lib/child-safe-defaults.ts`.
 *
 * Reversibel → KEIN Doppel-Confirm wie beim Konto-Reset. Der Akkordeon-Zustand
 * wird vom Eltern-Tab (Struktur A, eine Karte offen) über `isOpen`/`onToggle`
 * gesteuert; das Ergebnis meldet die Karte über `onResult` an den Tab-Toast.
 */

import { useState } from "react";
import { ShieldCheck, Loader2, RotateCcw } from "lucide-react";
import { resetToSafeChildDefaults } from "@/app/lib/child-safe-defaults";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import NoticeBox from "../NoticeBox";
import ActionRow from "../ActionRow";

interface Props {
  t: (key: string, opts?: Record<string, unknown>) => string;
  isOpen: boolean;
  onToggle: () => void;
  onResult: (msg: string, isError: boolean) => void;
}

export default function ChildSafeDefaultsSection({ t, isOpen, onToggle, onResult }: Props) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    const { serverSynced } = await resetToSafeChildDefaults();
    setBusy(false);
    setConfirmOpen(false);
    onResult(
      serverSynced ? t('settings.childSafeResetDone') : t('settings.childSafeResetPartial'),
      !serverSynced,
    );
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t('settings.childSafeResetTitle')}
      leading={<SectionTile icon={ShieldCheck} tone="green" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t('settings.childSafeResetDesc')}</p>
        <NoticeBox tone="info" icon={<ShieldCheck size={16} aria-hidden="true" />}>
          {t('settings.childSafeResetNotice')}
        </NoticeBox>
        <SettingsCard padding="none" className="divide-y divide-line">
          <ActionRow
            icon={<RotateCcw size={16} aria-hidden="true" />}
            iconTone="accent"
            title={t('settings.childSafeResetTitle')}
            actionLabel={t('settings.childSafeResetBtn')}
            actionAriaLabel={t('settings.childSafeResetTitle')}
            actionVariant="primary"
            onAction={() => setConfirmOpen(true)}
          />
        </SettingsCard>
      </div>

      <CenteredAlertDialog open={confirmOpen} onOpenChange={(next) => { if (!busy) setConfirmOpen(next); }}>
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl">
            <ShieldCheck size={32} className="text-accent" aria-hidden="true" />
          </div>
        </div>
        {!busy ? (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.childSafeResetConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
              {t('settings.childSafeResetConfirmDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="primary" onClick={handleConfirm} block>
                {t('settings.childSafeResetConfirmBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block>
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        ) : (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.childSafeResetRunning')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-accent animate-spin" aria-hidden="true" />
            </div>
          </>
        )}
      </CenteredAlertDialog>
    </CollapsibleSection>
  );
}
