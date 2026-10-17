import { useEffect, useState } from "react";
import { Check, Smartphone, TriangleAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { FullScreenDialog } from "../ui/AppDialog";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import NoticeBox from "../NoticeBox";
import SectionTile from "../SectionTile";
import LetterTile from "./LetterTile";
import { nativeOpenAutofillSettings } from "@/app/lib/native/bridge";
import { lastAutofillStore, pushAutofillItems } from "@/app/lib/passwords/autofill-sync";
import { useAutofillStatus } from "@/app/hooks/use-autofill-status";
import { isChromeAutofillTicked, setChromeAutofillTicked } from "@/app/lib/passwords/autofill-prefs";
import type { PasswordEntry } from "@/app/lib/passwords/entries";

/**
 * „Tresor-Einstellungen" (`Tresor-597.html` 9): the accordion card
 * „Automatisch ausfüllen", Android only. Step 1 ticks itself (Android tells
 * whether Aregoland is the chosen service); step 2 the person ticks, because
 * the app cannot see Chrome's setting; step 3 shows how a row looks.
 */

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span
        className={`w-7 h-7 rounded-full text-sm font-semibold flex items-center justify-center shrink-0 ${done ? "bg-safe-soft text-safe" : "bg-accent-soft text-accent"}`}
        aria-hidden="true"
      >
        {done ? <Check size={14} /> : n}
      </span>
      <div className="min-w-0 space-y-2">
        <p className="text-sm font-medium text-fg">{title}</p>
        {children}
      </div>
    </div>
  );
}

export default function AutofillSettingsSheet({ entries, onClose }: { entries: PasswordEntry[]; onClose: () => void }) {
  const { t } = useTranslation();
  const status = useAutofillStatus();
  const [open, setOpen] = useState(true);
  const [chrome, setChrome] = useState(() => isChromeAutofillTicked());
  const [preview, setPreview] = useState(false);
  const stored = lastAutofillStore();

  const android = !!status?.enabled;
  const noLock = status ? !status.screenLock || stored?.error === "autofill_no_screen_lock" : false;
  const summary = android && chrome ? t("passwords.autofillDone") : android ? t("passwords.autofillAndroidOnly") : t("passwords.autofillNotSet");
  const sample = entries.find((e) => e.url && (e.username || e.password)) ?? null;

  // Coming back from the screen-lock setting: hand the copy over again.
  useEffect(() => {
    if (status?.screenLock && stored?.error === "autofill_no_screen_lock") void pushAutofillItems();
  }, [status?.screenLock, stored?.error]);

  return (
    <FullScreenDialog open onClose={onClose} title={t("passwords.settingsTitle")}>
      <div className="space-y-3 max-w-2xl mx-auto">
        <CollapsibleSection
          variant="card"
          title={t("passwords.autofillTitle")}
          subtitle={summary}
          leading={<SectionTile icon={Smartphone} tone="blue" />}
          isOpen={open}
          onToggle={() => setOpen((v) => !v)}
        >
          <div className="p-3 space-y-4">
            <p className="text-xs text-fg-muted">{t("passwords.autofillIntro")}</p>
            {noLock && (
              <NoticeBox tone="warning" icon={<TriangleAlert size={16} aria-hidden="true" />}>
                {t("passwords.autofillNoScreenLock")}
              </NoticeBox>
            )}
            <Step n={1} done={android} title={t("passwords.autofillStep1")}>
              <p className="text-xs text-fg-muted">{android ? t("passwords.autofillStep1Done") : t("passwords.autofillStep1Todo")}</p>
              {!android && (
                <Button size="sm" onClick={() => void nativeOpenAutofillSettings()}>
                  {t("passwords.autofillOpenAndroid")}
                </Button>
              )}
            </Step>
            <Step n={2} done={chrome} title={t("passwords.autofillStep2")}>
              <p className="text-xs text-fg-muted">{t("passwords.autofillStep2Text")}</p>
              <Button
                size="sm"
                variant="secondary"
                aria-pressed={chrome}
                onClick={() => {
                  const next = !chrome;
                  setChromeAutofillTicked(next);
                  setChrome(next);
                }}
              >
                {chrome ? t("passwords.autofillStep2Undo") : t("passwords.autofillStep2Tick")}
              </Button>
            </Step>
            <Step n={3} done={false} title={t("passwords.autofillStep3")}>
              <p className="text-xs text-fg-muted">{t("passwords.autofillStep3Text")}</p>
              <Button size="sm" variant="soft" disabled={!android} onClick={() => setPreview((v) => !v)} aria-expanded={preview}>
                {t("passwords.autofillPreview")}
              </Button>
              {preview && (
                <div className="rounded-xl border border-line bg-surface-2 p-2 flex items-center gap-3" aria-label={t("passwords.autofillPreviewAria")}>
                  <LetterTile name={sample?.name ?? "GitHub"} tone={sample?.tone ?? "violet"} />
                  <span className="min-w-0">
                    <span className="block text-sm text-fg truncate">
                      {sample ? (sample.username ? `${sample.name} · ${sample.username}` : sample.name) : t("passwords.autofillPreviewSample")}
                    </span>
                    <span className="block text-xs text-fg-muted">{t("passwords.autofillSource")}</span>
                  </span>
                </div>
              )}
            </Step>
            <p className="text-xs text-fg-muted">{t("passwords.autofillOnlyWithAddress")}</p>
          </div>
        </CollapsibleSection>
      </div>
    </FullScreenDialog>
  );
}
