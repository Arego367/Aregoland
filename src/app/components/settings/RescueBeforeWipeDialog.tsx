/**
 * 2099b — THE ONE RESCUE STEP THAT STANDS IN FRONT OF EVERY WIPE A PERSON
 * PRESSES.
 *
 * THE FINDING (measured at 2099c). Four places in the app destroy everything
 * that lies on this device, and not one of them offered a way to keep any of it
 * first: the account takeover (`ShowThisDeviceCodePanel`), "remove this device"
 * (`CloudDeviceBackupTab`), deleting the account (`DataDeletionSection` ->
 * `onResetAccount`), and the automatic reset. **G4** allows a rebuild to leave
 * old data behind only "never deliberately, never silently, and the user must be
 * able to back themselves up beforehand" — and that third condition had no
 * implementation anywhere. **S15** says what once lies on a device stays
 * readable.
 *
 * WHY THIS IS ONE COMPONENT AND NOT FOUR DIALOGS (**A22**). Every one of these
 * paths has to say the same three things, and a sentence that stands in four
 * places is right until the first of them changes. So the mechanism is the
 * archive that already exists — `downloadGdprArchive` (`lib/gdpr-export.ts`),
 * driven by the dialog that already drives it (`GdprExportDialog`) — and this
 * file is only the step in front of it. No second export path was built
 * (**P2** and **A22**); the callers differ in nothing but when they open it.
 *
 * WHAT THE ARCHIVE DOES AND DOES NOT DO, AND WHY THAT HAS TO STAND HERE. It
 * carries what the person MADE — chats, contacts, dates, pictures, voice
 * messages. It carries neither the private key nor the account anchor: the
 * export strips both on purpose (`GDPR_IMPORT_EXCLUDED`, **S3** — the key does
 * not leave the device, **S17** — an anchor out of a file is a claim the caller
 * makes about itself). So it does not bring the ACCOUNT back, and the dialog
 * says so in the same breath as it offers it: a yes from the app has to be true
 * (**P16**), and a rescue that quietly reads as "everything will be fine" is the
 * worse lie of the two.
 *
 * THE CLOUD SENTENCE IS CONDITIONAL, AND THAT IS THE POINT. The wipe destroys
 * the account secret and the cloud master key, and those are the only keys to a
 * backup that may still be lying in the person's own cloud — the bytes survive
 * as a box nobody can open (2099c, point 4). That is worth a warning exactly
 * when such a backup exists, and `lastCompleteAt` is the honest test: a run only
 * counts as complete once it actually went through, and every package carries
 * the account keys (`ACCOUNT_KEYS`, `always: true`). Shown unconditionally the
 * sentence would be false for everybody who never switched the cloud sync on —
 * which is the default (`isCloudBackupEnabled` reads `=== 'true'`). Whether that
 * key can itself be rescued is a question of its own and stands at 2103; the
 * TELLING is this file's business either way.
 *
 * OFFERED, NEVER FORCED (**P4**). There are two exits and both are a press of
 * their own — declining is never the default, and the dialog never closes itself
 * into the destruction. `onCancel` backs out entirely and destroys nothing;
 * `onProceed` is the person saying "go on". The destructive button says which of
 * the two states it is in: before an archive it reads "without a backup", after
 * one it does not, because then it would be false.
 */
import { useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { AlertTriangle, Check, Download } from "lucide-react";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  type Layer,
} from "@/app/components/ui/AppDialog";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import GdprExportDialog from "./GdprExportDialog";
import { loadIdentity } from "@/app/auth/identity";
import { loadCloudBackupStatus } from "@/app/lib/cloud-backup-status";

interface Props {
  open: boolean;
  /**
   * The person declined the rescue, or took it and wants to go on. Either way
   * they pressed it: the caller destroys now.
   */
  onProceed: () => void;
  /** Back out. Nothing is destroyed, and the caller stays where it was. */
  onCancel: () => void;
  /**
   * 2099d: `"stacked"` when the caller is itself a full-screen surface. The
   * portal lands in the root stacking context, so a `base` dialog (content
   * `z-50`) would render BEHIND anything above that — invisible, not merely
   * ugly. `AccountEndedScreen` sits at `z-[55]` and passes it.
   */
  layer?: Layer;
}

export default function RescueBeforeWipeDialog({ open, onProceed, onCancel, layer }: Props) {
  const { t } = useTranslation();
  const [exportOpen, setExportOpen] = useState(false);
  const [exported, setExported] = useState(false);

  // Read once per opening, not per render: both reads go to the storage door,
  // and neither value changes while the dialog stands.
  const identity = useMemo(() => (open ? loadIdentity() : null), [open]);
  const cloudBackupExists = useMemo(
    () => (open ? loadCloudBackupStatus().lastCompleteAt !== null : false),
    [open],
  );

  return (
    <>
      <CenteredAlertDialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }} layer={layer}>
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl">
            <Download size={32} className="text-accent" aria-hidden="true" />
          </div>
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
          {t("settings.rescueBeforeWipeTitle")}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">
          {t("settings.rescueBeforeWipeDesc")}
        </AlertDialogDescription>

        <NoticeBox tone="info" className="mb-3">
          {t("settings.rescueBeforeWipeNotAccount")}
        </NoticeBox>

        {cloudBackupExists && (
          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />} className="mb-3">
            {t("settings.rescueBeforeWipeCloudSealed")}
          </NoticeBox>
        )}

        {/* The download leaves no trace in the app, so the result stays invisible
            and gets a standing confirmation instead of a toast (0 App Module.md
            0.1.20). It points at the file rather than claiming it arrived: the
            browser decides where a download lands, and we do not see it.
            It arrives after an action while the dialog stands, so the frame
            stands first and the box goes inside it (0.1.64). */}
        <LiveRegion tone="polite">
          {exported && (
            <NoticeBox tone="accent" icon={<Check size={14} aria-hidden="true" />} className="mb-3">
              {t("settings.rescueBeforeWipeDone")}
            </NoticeBox>
          )}
        </LiveRegion>

        <div className="flex flex-col gap-2">
          <Button variant="primary" block onClick={() => setExportOpen(true)}>
            <Download size={16} aria-hidden="true" />
            {exported ? t("settings.rescueBeforeWipeSecureAgain") : t("settings.rescueBeforeWipeSecure")}
          </Button>
          <Button variant="danger" block onClick={onProceed}>
            {exported ? t("settings.rescueBeforeWipeProceedAfter") : t("settings.rescueBeforeWipeProceed")}
          </Button>
          <Button variant="secondary" block onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        </div>
      </CenteredAlertDialog>

      <GdprExportDialog
        open={exportOpen}
        identity={identity}
        onExported={() => setExported(true)}
        layer="stacked"
        onClose={() => setExportOpen(false)}
      />
    </>
  );
}
