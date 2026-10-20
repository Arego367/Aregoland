/**
 * SpaceAttachmentStorageSection — Verwalter-UI: den Per-Haus-Anhang-Speicher
 * festlegen (Modell 2, Aufgabe 536k).
 *
 * Hintergrund (536i/536j): Raum-Aufgaben (RoomTasks) hängen am HAUS, nicht an
 * einem einzelnen Raum — ihre Anhänge haben deshalb keinen Raum-Ordner als Ziel.
 * Ein Verwalter legt hier EINEN Haus-Wolke-Ordner OHNE Raum-Bindung als
 * Anhang-Speicher fest. Genau dann erbt der Anhang KEINE fremden Raum-Rechte
 * (`evaluateRoomCloudAccess` liefert `no-room` → alle Haus-Mitglieder dürfen
 * laden) — das bildet das heutige haus-weite Zugriffsverhalten ab.
 *
 * Was passiert beim Festlegen:
 *  1. `setSpaceAttachmentFolder` schreibt die NICHT-geheime Provider-Kette des
 *     Ordners an den Space (synct P2P zu allen Mitgliedern). Geheimnisse bleiben
 *     client-seitig auf den Brücken-Geräten (eiserne Regel).
 *  2. Der Ordner-Schlüssel wird an ALLE Haus-Mitglieder verteilt
 *     (`distributeFolderKey`), damit jeder die Wolke-Ordner-Schicht erreicht.
 *
 * Auswahl nur unter Ordnern, die (a) KEINEM Raum zugeordnet sind und (b) eine
 * direkt-fähige Provider-Kette (custom-s3/webdav) tragen. Ohne solchen Ordner hat
 * das Haus keinen Speicher: Aregoland speichert nichts von Häusern (3475), also
 * gehen dann keine Nachweise, kein Haus-Bild und keine eigenen Emojis.
 *
 * Card 6.34c. Datenschicht (NICHT hier): lib/space-attachment-transfer.ts.
 */

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { HardDrive } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import {
  getSpaceAttachmentFolder,
  setSpaceAttachmentFolder,
} from "@/app/lib/space-attachment-transfer";
import { listSpaceFolders, getSpaceFolderProviderChain } from "@/app/lib/space-cloud-api";
import { resolveRoomForFolder } from "@/app/lib/space-room-cloud";
import { isDirectTransferSupported } from "@/app/lib/cloud-storage-adapter";
import { isNativeHttpAvailable } from "@/app/lib/native/http";
import { distributeFolderKey } from "@/app/lib/space-cloud-folder-key-sync";
import { loadLatestFolderKey } from "@/app/lib/space-cloud-folder-key-cache";
import { generateFolderKey } from "@/app/lib/space-cloud-folder-key";
import ActionRow from "../ActionRow";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";

interface EligibleFolder {
  id: string;
  name: string;
}

export default function SpaceAttachmentStorageSection({
  spaceId,
  memberDeviceIds,
}: {
  spaceId: string;
  /** Geräte-Ids ALLER Haus-Mitglieder — Empfänger der Ordner-Schlüssel-Verteilung. */
  memberDeviceIds: string[];
}) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [eligible, setEligible] = useState<EligibleFolder[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const identity = loadIdentity();
    const actor = identity?.deviceId ?? "";
    setError(null);
    const current = getSpaceAttachmentFolder(spaceId);
    setCurrentFolderId(current?.folderId ?? null);
    if (!actor) {
      setEligible([]);
      setLoading(false);
      return;
    }
    // Top-Ebene-Ordner, dann auf raumlos + direkt-fähig filtern. Die
    // Provider-Kette steht im lokalen Brücken-Geheimnis-Store (A6b) — auf einem
    // Verwalter-Gerät vorhanden, das den Speicher eingerichtet hat.
    const roots = await listSpaceFolders(actor, spaceId, null);
    const out: EligibleFolder[] = [];
    for (const f of roots) {
      if (resolveRoomForFolder(spaceId, f.id)) continue; // raum-gebunden → fremde Rechte
      const chain = await getSpaceFolderProviderChain(actor, spaceId, f.id);
      if (chain.providers.some((p) => isDirectTransferSupported(p.provider))) {
        out.push({ id: f.id, name: f.name });
      }
    }
    setEligible(out);
    setLoading(false);
  }, [spaceId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const designate = useCallback(
    async (folderId: string) => {
      const identity = loadIdentity();
      const actor = identity?.deviceId ?? "";
      if (!actor || !identity) return;
      setBusy(folderId);
      setError(null);
      const previousFolderId = getSpaceAttachmentFolder(spaceId)?.folderId ?? null;
      let changed = false;
      let distributed = false;
      try {
        changed = await setSpaceAttachmentFolder(actor, spaceId, folderId);
        // `false` means two things: nothing direct-capable, OR this folder is
        // already the one (unchanged). The second is the retry after a failed
        // key distribution — it must go on to the distribution below, not end
        // in "not direct-capable" (2949h).
        const alreadySet = getSpaceAttachmentFolder(spaceId)?.folderId === folderId;
        if (!changed && !alreadySet) {
          // In the browser a WebDAV folder is never direct-capable — that wording names S3 only.
          setError(t(isNativeHttpAvailable()
            ? "hausSettings.attachmentStorage.notDirectCapable"
            : "hausSettings.attachmentStorage.notDirectCapableBrowser"));
          return;
        }
        // Ordner-Schlüssel an alle Mitglieder verteilen (vorhandenen bevorzugen,
        // damit bereits abgelegte Anhänge lesbar bleiben; sonst neu erzeugen).
        let folderKey = await loadLatestFolderKey(spaceId, folderId);
        if (!folderKey) folderKey = generateFolderKey();
        await distributeFolderKey({
          spaceId,
          folderId,
          folderKey,
          recipientDeviceIds: memberDeviceIds.filter(Boolean),
          founderDeviceId: actor,
        });
        distributed = true;
        // A failed re-read is no failed designation — the folder is set.
        await reload().catch(() => undefined);
      } catch {
        // A folder that is set but whose key never went out would be a storage
        // nobody can read (2949h): a fresh designation is taken back.
        if (changed && !distributed) {
          try { await setSpaceAttachmentFolder(actor, spaceId, previousFolderId); } catch { /* stays as is */ }
          await reload().catch(() => undefined);
        }
        setError(t("hausSettings.attachmentStorage.saveError"));
      } finally {
        setBusy(null);
      }
    },
    [spaceId, memberDeviceIds, reload, t],
  );

  const clear = useCallback(async () => {
    const identity = loadIdentity();
    const actor = identity?.deviceId ?? "";
    if (!actor) return;
    setBusy("__clear__");
    setError(null);
    try {
      await setSpaceAttachmentFolder(actor, spaceId, null);
      await reload();
    } catch {
      setError(t("hausSettings.attachmentStorage.saveError"));
    } finally {
      setBusy(null);
    }
  }, [spaceId, reload, t]);

  const currentName = currentFolderId
    ? (eligible.find((f) => f.id === currentFolderId)?.name ?? currentFolderId)
    : null;

  return (
    <>
      <div className="h-px bg-line my-1" />
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <HardDrive size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
          <p className="text-sm font-medium text-fg">{t("hausSettings.attachmentStorage.label")}</p>
        </div>
        <p className="text-xs text-fg-muted leading-relaxed">
          {t("hausSettings.attachmentStorage.descOwn")}
        </p>

        {/* live-region-ok: „Lädt" steht schon beim Öffnen da (Anfangszustand) und verschwindet nur. */}
        {loading ? (
          <p className="text-xs text-fg-muted" aria-live="polite">
            {t("hausSettings.attachmentStorage.loading")}
          </p>
        ) : currentFolderId ? (
          <>
            <ActionRow
              icon={<HardDrive size={18} aria-hidden="true" />}
              iconTone="accent"
              title={currentName ?? ""}
              subtitle={t("hausSettings.attachmentStorage.configuredSubtitle")}
              actionLabel={t("hausSettings.attachmentStorage.clear")}
              actionAriaLabel={t("hausSettings.attachmentStorage.clearAria")}
              actionVariant="danger"
              onAction={() => void clear()}
              disabled={busy != null}
              className="bg-surface-2 rounded-lg"
            />
            <NoticeBox tone="accent">
              {t("hausSettings.attachmentStorage.activeOwn")}
            </NoticeBox>
          </>
        ) : (
          <>
            <NoticeBox tone="info">
              {t("hausSettings.attachmentStorage.noStorage")}
            </NoticeBox>
            {eligible.length === 0 ? (
              <NoticeBox tone="warning">
                {t(isNativeHttpAvailable()
                  ? "hausSettings.attachmentStorage.noEligibleFolder"
                  : "hausSettings.attachmentStorage.noEligibleFolderBrowser")}
              </NoticeBox>
            ) : (
              <ul className="space-y-1.5" aria-label={t("hausSettings.attachmentStorage.pickLabel")}>
                {eligible.map((f) => (
                  <li key={f.id}>
                    <ActionRow
                      icon={<HardDrive size={18} aria-hidden="true" />}
                      title={f.name}
                      actionLabel={t("hausSettings.attachmentStorage.designate")}
                      actionAriaLabel={t("hausSettings.attachmentStorage.designateAria", { name: f.name })}
                      onAction={() => void designate(f.id)}
                      disabled={busy != null}
                      className="bg-surface-2 rounded-lg"
                    />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
        <LiveRegion tone="assertive">
          {error && <NoticeBox tone="danger">{error}</NoticeBox>}
        </LiveRegion>
      </div>
    </>
  );
}
