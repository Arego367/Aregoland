// 1383 Phase 3: MyRooms-Tab aus SpacesScreen.tsx extrahiert.
// Listet alle Räume, in denen das aktive Mitglied Creator oder Moderator ist.
// Setzt activeTab/openRoom im Parent, um in den Chat-/Mitglieder-Tab zu wechseln.

import { LayoutGrid, Layers, Users, Hash, ChevronRight, Calendar } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Space, Room } from "@/app/lib/spaces-domain";
import { getRoomEffectiveMembers } from "@/app/lib/room-membership";

interface MyRoomsTabProps {
  selectedSpace: Space;
  myAregolandId: string;
  setActiveTab: (tab: "chats" | "members") => void;
  setOpenRoom: (room: Room) => void;
}

export default function MyRoomsTab({ selectedSpace, myAregolandId, setActiveTab, setOpenRoom }: MyRoomsTabProps) {
  const { t } = useTranslation();
  const myRoomsList = selectedSpace.rooms ?? [];
  const moderatedRooms = myRoomsList.filter(sr => sr.creatorId === myAregolandId || sr.moderatorId === myAregolandId);

  if (moderatedRooms.length === 0) {
    return (
      <div className="text-center py-12 text-gray-600">
        <LayoutGrid size={32} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
        <p className="text-sm">{t('spaces.myRoomsEmpty')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 mb-1 px-1">
        <LayoutGrid size={14} className="text-orange-400" aria-hidden="true" />
        <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider">{t('spaces.myRoomsTitle')}</h3>
        <span className="text-[10px] text-gray-600 ms-auto">{moderatedRooms.length} {t('spaces.myRoomsCount')}</span>
      </div>
      {moderatedRooms.map(sr => {
        const memberCount = getRoomEffectiveMembers(myRoomsList, sr.id, selectedSpace.members).length;
        const channelCount = (sr.channels ?? []).length;
        return (
          <div key={sr.id} className="bg-gray-800/50 rounded-xl border border-orange-500/20 hover:border-orange-500/40 transition-all overflow-hidden">
            <button
              onClick={() => { setActiveTab("chats"); setOpenRoom(sr); }}
              className="w-full flex items-center gap-3 p-3 text-start"
            >
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-600 to-red-500 flex items-center justify-center shrink-0">
                <Layers size={18} className="text-white" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <span className="text-sm font-bold truncate block">{sr.name}</span>
                <div className="flex items-center gap-3 text-[11px] text-gray-500 mt-0.5">
                  <span className="flex items-center gap-1"><Users size={10} aria-hidden="true" /> {memberCount}</span>
                  <span className="flex items-center gap-1"><Hash size={10} aria-hidden="true" /> {channelCount} {t('spaces.channels')}</span>
                </div>
              </div>
              <ChevronRight size={16} className="text-gray-600 shrink-0 rtl-mirror" aria-hidden="true" />
            </button>
            <div className="border-t border-gray-700/30 px-3 py-2 flex items-center gap-2">
              <button
                onClick={() => { setActiveTab("chats"); setOpenRoom(sr); }}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-blue-400 hover:bg-blue-500/10 rounded-lg transition-colors"
              >
                <Hash size={12} aria-hidden="true" /> {t('spaces.myRoomsChannels')}
              </button>
              <div className="w-px h-4 bg-gray-700/50" />
              <button
                onClick={() => { setActiveTab("members"); }}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-green-400 hover:bg-green-500/10 rounded-lg transition-colors"
              >
                <Users size={12} aria-hidden="true" /> {t('spaces.myRoomsMembers')}
              </button>
              <div className="w-px h-4 bg-gray-700/50" />
              <div className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-gray-600 cursor-default">
                <Calendar size={12} aria-hidden="true" /> {t('spaces.comingSoon')}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
