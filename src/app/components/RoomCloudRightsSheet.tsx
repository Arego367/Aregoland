/**
 * Aregoland — Raum-Wolke-Rechte (Aufgabe 524by)
 *
 * Oberfläche für den Gründer/Verwalter: pro Raum jedem Mitglied die drei
 * Häkchen sehen / hochladen / löschen setzen (Aras 524bo/524bs „diese Rollen
 * sind deine"). Jeder Raum hat seine eigene Wolke/seinen Ordner — hier wird
 * dem Raum ein Top-Ordner der Haus-Wolke zugewiesen (sonst greifen die Rechte
 * nicht, ehrlich als Hinweis benannt — Aras 524bq, keine Zukunfts-Versprechen).
 *
 * Layout = Struktur A (0 App Modul.md 0.1.5): senkrechte Liste aus
 * `CollapsibleSection variant="card"` (eine pro Raum) mit `SectionTile`,
 * darin nur kanonische Bausteine — `RadioCardGroup` (Ordner-Wahl),
 * `NoticeBox` (Hinweise), `SettingRow` (je ein Häkchen-Toggle), `ActionRow`
 * (Zugriff entfernen). Surface ist ein Verwaltungs-Dialog, wie die
 * Geschwister-Werkzeuge des Gründers im selben Haus-Wolke-Tab
 * (Verwalter-Rechte / Ordner-Freigabe).
 *
 * EISERNE REGEL: Die Rechte sind Haus-Wissen → sie liegen P2P im Haus
 * (`space-room-rights-sync.ts`, Haus-Sync), nie am Server. Durchgesetzt werden
 * sie am Brücken-Gerät (`space-room-cloud.ts`). Diese UI schreibt nur den
 * lokalen Record + Broadcast.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderLock, Folder, UserX, X } from 'lucide-react';
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
} from '@/app/components/ui/AppDialog';
import CollapsibleSection from '@/app/components/CollapsibleSection';
import SectionTile from '@/app/components/SectionTile';
import SettingRow from '@/app/components/SettingRow';
import RadioCardGroup from '@/app/components/RadioCardGroup';
import NoticeBox from '@/app/components/NoticeBox';
import ActionRow from '@/app/components/ActionRow';
import { loadSpaces, type Room, type SpaceMember } from '@/app/lib/spaces-domain';
import { getRoomEffectiveMembers } from '@/app/lib/room-membership';
import { listSpaceFolders, type SpaceCloudFolder } from '@/app/lib/space-cloud-api';
import { setRoomCloudFolder } from '@/app/lib/space-room-cloud';
import {
  getMemberRoomRights,
  setMemberRoomRights,
  removeMemberRoomRights,
  type RoomCloudRights,
} from '@/app/lib/space-room-rights-sync';

interface RoomCloudRightsSheetProps {
  open: boolean;
  onClose: () => void;
  spaceId: string;
  actorDeviceId: string;
}

const NO_FOLDER = '__none__';
const EMPTY_RIGHTS: RoomCloudRights = { canSee: false, canUpload: false, canDelete: false };

export default function RoomCloudRightsSheet({
  open,
  onClose,
  spaceId,
  actorDeviceId,
}: RoomCloudRightsSheetProps) {
  const { t } = useTranslation();

  const [topFolders, setTopFolders] = useState<SpaceCloudFolder[]>([]);
  const [openRoomId, setOpenRoomId] = useState<string | null>(null);
  // Zwingt das Neu-Lesen der Räume (Ordner-Zuordnung) und der Rechte-Records aus
  // der lokalen Ablage nach jeder Änderung / nach eingehendem P2P-Sync.
  const [tick, setTick] = useState(0);

  // Top-Ordner der Haus-Wolke laden (für die Raum→Ordner-Zuordnung). Ordner
  // brauchen keine Signatur (wie im SpaceCloudTab-Reload). Best-effort.
  useEffect(() => {
    if (!open || !actorDeviceId || !spaceId) return;
    let cancelled = false;
    void listSpaceFolders(actorDeviceId, spaceId, null)
      .then((list) => { if (!cancelled) setTopFolders(list); })
      .catch(() => { if (!cancelled) setTopFolders([]); });
    return () => { cancelled = true; };
  }, [open, actorDeviceId, spaceId]);

  // Trifft ein Rechte-Schnappschuss/Update über die Haus-Sync ein, neu lesen.
  useEffect(() => {
    if (!open) return;
    const onChanged = () => setTick((n) => n + 1);
    window.addEventListener('aregoland-space-room-rights-changed', onChanged);
    return () => window.removeEventListener('aregoland-space-room-rights-changed', onChanged);
  }, [open]);

  const space = useMemo(
    () => loadSpaces().find((s) => s.id === spaceId) ?? null,
    [spaceId, tick],
  );
  const rooms: Room[] = useMemo(() => space?.rooms ?? [], [space]);
  const members: SpaceMember[] = useMemo(() => space?.members ?? [], [space]);
  const founderId = space?.founderId ?? '';

  // Mitglieder, für die das Raster gilt: die effektiven Raum-Mitglieder ohne
  // Gründer und ohne den verwaltenden Aktor (beide sind Brücke/Verwalter und
  // dürfen ohnehin — `evaluateRoomCloudAccess` lässt sie immer durch).
  const roomMembers = useCallback(
    (roomId: string): SpaceMember[] =>
      getRoomEffectiveMembers(rooms, roomId, members).filter(
        (m) => m.deviceId && m.deviceId !== founderId && m.deviceId !== actorDeviceId,
      ),
    [rooms, members, founderId, actorDeviceId],
  );

  const folderOptions = useMemo(
    () => [
      { value: NO_FOLDER, label: t('spaceCloud.roomRights.noFolderOption') },
      ...topFolders.map((f) => ({ value: f.id, label: f.name })),
    ],
    [topFolders, t],
  );

  const handleAssignFolder = useCallback(
    (roomId: string, value: string) => {
      setRoomCloudFolder(spaceId, roomId, value === NO_FOLDER ? null : value);
      setTick((n) => n + 1);
    },
    [spaceId],
  );

  const handleToggleRight = useCallback(
    (roomId: string, deviceId: string, key: keyof RoomCloudRights, next: boolean) => {
      const current = getMemberRoomRights(spaceId, roomId, deviceId) ?? EMPTY_RIGHTS;
      setMemberRoomRights(spaceId, roomId, deviceId, {
        canSee: current.canSee,
        canUpload: current.canUpload,
        canDelete: current.canDelete,
        [key]: next,
      });
      setTick((n) => n + 1);
    },
    [spaceId],
  );

  const handleRemoveAccess = useCallback(
    (roomId: string, deviceId: string) => {
      removeMemberRoomRights(spaceId, roomId, deviceId);
      setTick((n) => n + 1);
    },
    [spaceId],
  );

  return (
    <CenteredDialog open={open} onClose={onClose} size="md" className="max-h-[85vh] flex flex-col">
      {/* Schließen sitzt im Kopf (0.1.8): jede Änderung greift sofort, es gibt
          keine Fuß-Aktion — und damit auch keinen Fuß-Knopf. */}
      <div className="flex items-start gap-2 mb-1">
        <DialogTitle className="flex-1 text-lg font-bold text-fg flex items-center gap-2">
          <FolderLock size={18} aria-hidden="true" className="text-icon-cyan" />
          {t('spaceCloud.roomRights.title')}
        </DialogTitle>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="shrink-0 min-h-[44px] min-w-[44px] -me-2 -mt-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <DialogDescription className="text-sm text-fg-muted mb-4">
        {t('spaceCloud.roomRights.desc')}
      </DialogDescription>

      <div className="flex-1 overflow-y-auto space-y-3">
        {rooms.length === 0 ? (
          <NoticeBox tone="info">{t('spaceCloud.roomRights.noRooms')}</NoticeBox>
        ) : (
          rooms.map((room) => {
            const memberList = roomMembers(room.id);
            const folderValue = room.cloudFolderId ?? NO_FOLDER;
            return (
              <CollapsibleSection
                key={room.id}
                variant="card"
                title={room.name}
                leading={<SectionTile icon={Folder} tone="cyan" />}
                isOpen={openRoomId === room.id}
                onToggle={() => setOpenRoomId((cur) => (cur === room.id ? null : room.id))}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">{t('spaceCloud.roomRights.roomIntro')}</p>

                  {/* Raum → Ordner-Zuordnung („dort ist dein Platz") */}
                  <RadioCardGroup
                    ariaLabel={t('spaceCloud.roomRights.folderLabel')}
                    value={folderValue}
                    onChange={(v) => handleAssignFolder(room.id, v)}
                    options={folderOptions}
                  />

                  {!room.cloudFolderId && (
                    <NoticeBox tone="warning">
                      {t('spaceCloud.roomRights.noFolderHint')}
                    </NoticeBox>
                  )}

                  <NoticeBox tone="info">{t('spaceCloud.roomRights.onlyThisRoom')}</NoticeBox>

                  {/* Pro Mitglied: drei Häkchen + Zugriff entfernen */}
                  {memberList.length === 0 ? (
                    <p className="text-xs text-fg-muted px-1">{t('spaceCloud.roomRights.noMembers')}</p>
                  ) : (
                    <ul className="space-y-3">
                      {memberList.map((m) => {
                        const rights = getMemberRoomRights(spaceId, room.id, m.deviceId);
                        const hasGrant = rights != null;
                        const r = rights ?? EMPTY_RIGHTS;
                        const name = m.displayName || m.deviceId;
                        return (
                          <li
                            key={m.deviceId}
                            className="rounded-xl border border-line p-3 space-y-2.5"
                          >
                            <div className="text-sm font-semibold text-fg truncate">{name}</div>
                            <SettingRow
                              title={t('spaceCloud.roomRights.canSee')}
                              checked={r.canSee}
                              onChange={(v) => handleToggleRight(room.id, m.deviceId, 'canSee', v)}
                            />
                            <SettingRow
                              title={t('spaceCloud.roomRights.canUpload')}
                              checked={r.canUpload}
                              onChange={(v) => handleToggleRight(room.id, m.deviceId, 'canUpload', v)}
                            />
                            <SettingRow
                              title={t('spaceCloud.roomRights.canDelete')}
                              checked={r.canDelete}
                              onChange={(v) => handleToggleRight(room.id, m.deviceId, 'canDelete', v)}
                            />
                            <ActionRow
                              icon={<UserX size={16} aria-hidden="true" />}
                              iconTone="danger"
                              title={t('spaceCloud.roomRights.removeAccess')}
                              actionLabel={t('spaceCloud.roomRights.remove')}
                              actionAriaLabel={t('spaceCloud.roomRights.removeAria', { name })}
                              onAction={() => handleRemoveAccess(room.id, m.deviceId)}
                              disabled={!hasGrant}
                              disabledHint={t('spaceCloud.roomRights.removeDisabledHint')}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </CollapsibleSection>
            );
          })
        )}
      </div>

    </CenteredDialog>
  );
}
