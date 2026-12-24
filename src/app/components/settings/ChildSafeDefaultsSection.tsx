/**
 * ChildSafeDefaultsSection — group „Schutz" with „Auf sichere Einstellungen
 * zurücksetzen" (child accounts from 12 only).
 *
 * 552k (DSA Art. 28 / EU-Kommission-Leitlinie C/2025/5519, 6.3.1.18):
 * Ein-Klick-Rücksetzung auf die sichersten Schutz-Einstellungen. 576a: lives on
 * Einstellungen → Menschen. 4987h (sheet Menschen-Kinder-Zuruecksetzen-Fassung3,
 * Aras 4987c/e): a sixth group after „Liste", built with the shared `Group`;
 * one secondary button like „Kontakt hinzufügen" — no collapsible, no
 * explanation sentence. The page shows it only from age level 12; a child at
 * 0/6 cannot switch anything unsafe on. What the reset sets lives in
 * `lib/child-safe-defaults.ts`; the confirm dialog names it.
 *
 * Reversibel → KEIN Doppel-Confirm wie beim Konto-Reset. Das Ergebnis meldet
 * die Gruppe über `onResult` an die Zeile darunter (InlineError im Tab).
 */

import { useState } from "react";
import { ShieldCheck, Loader2, RotateCcw } from "lucide-react";
import { resetToSafeChildDefaults, type SafeResetSwitches } from "@/app/lib/child-safe-defaults";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import Button from "../Button";
import { Group } from "./SettingsGroup";

interface Props {
  t: (key: string, opts?: Record<string, unknown>) => string;
  onResult: (msg: string, isError: boolean) => void;
  /** 6660: the test mode's stand-in switches; without it the device's own. */
  switches?: SafeResetSwitches;
}

export default function ChildSafeDefaultsSection({ t, onResult, switches }: Props) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    const { serverSynced } = await resetToSafeChildDefaults(switches);
    setBusy(false);
    setConfirmOpen(false);
    onResult(
      serverSynced ? t('settings.childSafeResetDone') : t('settings.childSafeResetPartial'),
      !serverSynced,
    );
  };

  return (
    <Group title={t('settings.menschenPage.groupProtection')}>
      <div className="p-3">
        <Button
          variant="secondary"
          block
          onClick={() => setConfirmOpen(true)}
          data-child-safe-reset
          className="whitespace-normal h-auto text-center"
        >
          <RotateCcw size={18} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0">{t('settings.childSafeResetTitle')}</span>
        </Button>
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
              {t('settings.childSafeResetConfirmWhat')}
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
    </Group>
  );
}
