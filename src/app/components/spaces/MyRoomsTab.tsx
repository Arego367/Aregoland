// 1383 Phase 3: MyRooms-Tab aus SpacesScreen.tsx extrahiert.
// Listet alle Räume, in denen das aktive Mitglied Creator oder Moderator ist.
// Sets activeTab/openRoom in the parent (chats) or opens the room-filtered members list.

import { LayoutGrid, Layers, Users, Hash, ChevronRight, Calendar } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { houseMyIds, leadsRoom, type Space, type Room } from "@/app/lib/spaces-domain";
import { getRoomEffectiveMembers } from "@/app/lib/room-membership";
import Button from "../Button";

interface MyRoomsTabProps {
  selectedSpace: Space;
  myDeviceId: string;
  setActiveTab: (tab: "chats" | "members") => void;
  setOpenRoom: (room: Room) => void;
  /** Opens the members tab filtered to this room (keeps the room context). */
  openRoomMembers: (room: Room) => void;
}

export default function MyRoomsTab({ selectedSpace, myDeviceId, setActiveTab, setOpenRoom, openRoomMembers }: MyRoomsTabProps) {
  const { t } = useTranslation();
  const myRoomsList = selectedSpace.rooms ?? [];
  const myIds = houseMyIds(selectedSpace, myDeviceId);
  const moderatedRooms = myRoomsList.filter(sr => leadsRoom(myIds, sr));

  if (moderatedRooms.length === 0) {
    return (
      <div className="text-center py-12 text-fg-muted">
        <LayoutGrid size={32} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
        <p className="text-sm">{t('spaces.myRoomsEmpty')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 mb-1 px-1">
        <LayoutGrid size={14} className="text-warning" aria-hidden="true" />
        <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('spaces.myRoomsTitle')}</h3>
        <span className="text-[10px] text-fg-muted ms-auto">{t('spaces.roomCount', { count: moderatedRooms.length })}</span>
      </div>
      {moderatedRooms.map(sr => {
        const memberCount = getRoomEffectiveMembers(myRoomsList, sr.id, selectedSpace.members).length;
        const channelCount = (sr.channels ?? []).length;
        return (
          <div key={sr.id} className="bg-surface rounded-xl border border-warning/30 hover:border-warning/30 transition-all overflow-hidden">
            <button
              onClick={() => { setActiveTab("chats"); setOpenRoom(sr); }}
              className="w-full flex items-center gap-3 p-3 text-start"
            >
              <div className="w-10 h-10 rounded-xl bg-icon-amber-solid text-white flex items-center justify-center shrink-0">
                <Layers size={18} className="text-fg" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <span className="text-sm font-bold truncate block">{sr.name}</span>
                <div className="flex items-center gap-3 text-[11px] text-fg-muted mt-0.5">
                  <span className="flex items-center gap-1"><Users size={10} aria-hidden="true" /> {memberCount}</span>
                  <span className="flex items-center gap-1"><Hash size={10} aria-hidden="true" /> {t('spaces.channelCount', { count: channelCount })}</span>
                </div>
              </div>
              <ChevronRight size={16} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
            </button>
            {/* Die zwei Sprung-Knöpfe sind leichte Aktionen → `ghost` (0.1.7).
                Vorher Akzent-Schrift ohne Fläche, die erst beim Überfahren eine
                bekam — auf dem Handy also nie: dort blieb nur farbige Schrift,
                und niemand sah, wo zu tippen ist. `text-[11px]` hält die Fuß-
                Leiste leiser als den Raum-Namen darüber. */}
            <div className="border-t border-line px-3 py-2 flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setActiveTab("chats"); setOpenRoom(sr); }}
                className="flex-1 min-w-0 whitespace-normal px-2 text-[11px]"
              >
                <Hash size={12} aria-hidden="true" /> {t('spaces.myRoomsChannels')}
              </Button>
              <div className="w-px h-4 bg-surface-2" />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openRoomMembers(sr)}
                className="flex-1 min-w-0 whitespace-normal px-2 text-[11px]"
              >
                <Users size={12} aria-hidden="true" /> {t('spaces.myRoomsMembers')}
              </Button>
              <div className="w-px h-4 bg-surface-2" />
              <div className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-fg-muted cursor-default">
                <Calendar size={12} aria-hidden="true" /> {t('spaces.comingSoon')}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
