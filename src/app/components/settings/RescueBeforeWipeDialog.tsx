/**
 * 2099b — THE ONE RESCUE STEP THAT STANDS IN FRONT OF EVERY WIPE A PERSON
 * PRESSES.
 *
 * THE FINDING (measured at 2099c). Four places in the app destroy everything
 * that lies on this device, and not one of them offered a way to keep any of it
 * first: the account takeover (`ShowThisDeviceCodePanel`), "remove this device"
 * (`CloudDeviceBackupTab`), deleting the account (`DataDeletionSection` ->
 * `onResetAccount`), and the automatic reset. 2941f: "Lokal löschen"
 * (`DeleteRowLocalDelete`) is a wipe a person presses too and stands behind it
 * now, with `keepsAccount`. **G4** allows a rebuild to leave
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
 *
 * 2941at — EVERY PROFILE ON THE DEVICE, IN ONE ARCHIVE (Aras 2941as, B;
 * sheet `Designer/In-Bau/Sichern-andere-Profile-2941.html`). „Lokal löschen"
 * takes the sleeping and split-off profiles too, and a split-off one that
 * lives only here is gone for good. With `withOtherProfiles` the dialog lists
 * every profile as a row with a tick (0.1.38, list form), all ticked; the
 * main button saves the ticked ones in ONE file — no switching into each
 * profile, no reload in the middle of a wipe. Each sleeping profile stands in
 * a folder of its own and fetches its server part with its own identity
 * (`downloadGdprArchive`, `parts`).
 */
import { useEffect, useMemo, useState } from "react";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { useTranslation } from "@/i18n/react";
import { Download } from "lucide-react";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  type Layer,
} from "@/app/components/ui/AppDialog";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import MultiSelect from "../MultiSelect";
import FileSaveResult from "../FileSaveResult";
import type { FileSaveShown } from "@/app/lib/save-file";
import GdprExportDialog from "./GdprExportDialog";
import { loadIdentity } from "@/app/auth/identity";
import { loadCloudBackupStatus } from "@/app/lib/cloud-backup-status";
import { getActiveProfileId, listProfileStandIds, listProfiles, profileSnapshotPrefix, type ProfileMeta } from "@/app/lib/profiles";
import { snapshotPart, type GdprOtherChoice } from "@/app/lib/gdpr-export";

/** A folder name for a sleeping profile's part: its place in the list and a filename-safe name. */
function partFolder(index: number, name: string): string {
  const safe = name.normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  return `profil-${index}${safe ? `-${safe}` : ""}/`;
}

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
  /**
   * 2941f: the wipe in front of which this stands leaves the ACCOUNT on the
   * device — „Lokal löschen" keeps identity, account secret and account key.
   * Both notices below would then be false: the archive need not bring back an
   * account that stays, and the backup key comes from the account secret that
   * stays too (`cloud-crypto.ts`, 486a). So they are left out, not reworded.
   */
  keepsAccount?: boolean;
  /**
   * 2941at: the wipe takes the other profiles on this device too („Lokal
   * löschen"). The dialog then lists them all and saves the ticked ones in
   * one archive.
   */
  withOtherProfiles?: boolean;
}

export default function RescueBeforeWipeDialog({ open, onProceed, onCancel, layer, keepsAccount = false, withOtherProfiles = false }: Props) {
  const { t } = useTranslation();
  const [exportOpen, setExportOpen] = useState(false);
  // 2941bj: WHICH profiles went into the saved file (null = nothing saved in
  // this opening). „gesichert" holds only while every ticked profile is in it —
  // a profile ticked after the save is in no file. The dialog stays mounted
  // between openings, so an opening starts with nothing saved.
  const [savedFor, setSavedFor] = useState<string[] | null>(null);
  /** 7166: where the archive lies; null where the app does not learn it. */
  const [savedAs, setSavedAs] = useState<FileSaveShown | null>(null);
  useEffect(() => {
    if (open) { setSavedFor(null); setSavedAs(null); }
  }, [open]);

  // 2941at: the profiles of this device, the active one first — read once per
  // opening. Only a list with more than one profile becomes the choice.
  const profiles = useMemo<{ active: string | null; list: ProfileMeta[] }>(() => {
    if (!open || !withOtherProfiles) return { active: null, list: [] };
    try {
      const active = getActiveProfileId();
      // 3301 (H5f): only a profile that still lies in a stand of its own is a
      // part of its own — since the one view (H5e) a profile's data are in
      // the page's archive already.
      const stands = new Set(listProfileStandIds());
      const list = listProfiles().filter((p) => p.id === active || stands.has(p.id));
      return { active, list: [...list.filter((p) => p.id === active), ...list.filter((p) => p.id !== active)] };
    } catch {
      return { active: null, list: [] };
    }
  }, [open, withOtherProfiles]);
  const choosing = profiles.list.length > 1;
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => {
    if (open) setChosen(profiles.list.map((p) => p.id));
  }, [open, profiles]);

  const profileLabel = (p: ProfileMeta): string => {
    const name = p.name.trim() || t("settings.rescueProfileNoName");
    if (p.id === profiles.active) return t("settings.rescueProfileActive", { name });
    if (p.isSeparated) return t("settings.rescueProfileSeparated", { name });
    return t("settings.rescueProfileSleeping", { name });
  };

  const parts = useMemo(() => {
    if (!choosing) return undefined;
    const others: GdprOtherChoice[] = [];
    profiles.list.forEach((p, i) => {
      if (p.id === profiles.active || !chosen.includes(p.id)) return;
      others.push({ folder: partFolder(i + 1, p.name), source: snapshotPart(profileSnapshotPrefix(p.id)) });
    });
    // 2941bj: no known active id with 2+ profiles — the live profile still
    // stands in the unprefixed storage, so it goes in rather than being dropped.
    return { includeActive: profiles.active === null || chosen.includes(profiles.active), others };
  }, [choosing, profiles, chosen]);
  const allChosen = chosen.length === profiles.list.length;
  const exported = savedFor !== null && (!choosing || chosen.every((id) => savedFor.includes(id)));

  // Read once per opening, not per render: both reads go to the storage door,
  // and neither value changes while the dialog stands.
  const identity = useMemo(() => (open ? loadIdentity() : null), [open]);
  // 3835ai: the status is the core's (cards module): until it stands, no backup
  // counts as there — the dialog then offers the rescue rather than skip it.
  const [cardsUp, setCardsUp] = useState(cardsReady);
  useEffect(() => {
    if (!open || cardsUp) return;
    let alive = true;
    void whenCards().then(() => { if (alive) setCardsUp(true); });
    return () => { alive = false; };
  }, [open, cardsUp]);
  const cloudBackupExists = useMemo(
    () => (open && !keepsAccount && cardsUp ? loadCloudBackupStatus().lastCompleteAt !== null : false),
    [open, keepsAccount, cardsUp],
  );

  return (
    <>
      {/* delete-confirm-ok: Rettungs-Angebot nach der zweistufigen Frage, selbst keine Lösch-Frage */}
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

        {!keepsAccount && (
          <NoticeBox tone="info" className="mb-3">
            {t("settings.rescueBeforeWipeNotAccount")}
          </NoticeBox>
        )}

        {cloudBackupExists && (
          <NoticeBox tone="danger" className="mb-3">
            {t("settings.rescueBeforeWipeCloudSealed")}
          </NoticeBox>
        )}

        {/* The download leaves no trace in the app, so the result stays invisible
            and gets a standing confirmation instead of a toast (0 App Module.md
            0.1.20). In a browser it points at the file rather than claiming it
            arrived: the browser decides where a download lands, and we do not
            see it. An app knows the folder and names it (7166).
            It arrives after an action while the dialog stands, so the frame
            stands first and the box goes inside it (0.1.64). */}
        {choosing && (
          <div className="mb-3">
            <p className="text-sm text-fg-muted mb-2">{t("settings.rescueProfilesDesc")}</p>
            <MultiSelect
              form="list"
              ariaLabel={t("settings.rescueProfilesGroup")}
              options={profiles.list.map((p) => ({ value: p.id, label: profileLabel(p) }))}
              value={chosen}
              onChange={setChosen}
              summary={t("settings.rescueProfilesSummary", { count: chosen.length, total: profiles.list.length })}
            />
          </div>
        )}

        <LiveRegion tone="polite">
          {exported && !savedAs && (
            <NoticeBox tone="safe" className="mb-3">
              {t("settings.rescueBeforeWipeDone")}
            </NoticeBox>
          )}
        </LiveRegion>
        <FileSaveResult save={exported ? savedAs : null} className="mb-3" />

        <div className="flex flex-col gap-2">
          <Button variant="primary" block onClick={() => setExportOpen(true)} disabled={choosing && chosen.length === 0}>
            <Download size={16} aria-hidden="true" />
            {exported
              ? t("settings.rescueBeforeWipeSecureAgain")
              : choosing
                ? (allChosen ? t("settings.rescueProfilesSecureAll") : t("settings.rescueProfilesSecureChosen"))
                : t("settings.rescueBeforeWipeSecure")}
          </Button>
          <Button variant="danger" block onClick={onProceed}>
            {exported
              ? t("settings.rescueBeforeWipeProceedAfter")
              : choosing ? t("settings.rescueProfilesDeleteWithout") : t("settings.rescueBeforeWipeProceed")}
          </Button>
          <Button variant="secondary" block onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        </div>
      </CenteredAlertDialog>

      <GdprExportDialog
        open={exportOpen}
        identity={identity}
        parts={parts}
        onExported={(saved) => { setSavedFor(choosing ? chosen : []); setSavedAs(saved); }}
        layer="stacked"
        onClose={() => setExportOpen(false)}
      />
    </>
  );
}
