import { Users, EyeOff, CheckCircle2 } from "lucide-react";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import type { ProfileMeta } from "@/app/lib/profiles";

interface ProfilePickerModalProps {
  profiles: ProfileMeta[];
  activeId: string | null;
  onPick: (profileId: string) => void;
}

/**
 * Profil-Wechsel-Dialog beim App-Start (1070 Sub c). Wird gezeigt wenn der
 * Nutzer mehrere Profile auf diesem Gerät hat. Versteckte Profile werden
 * ausgeblendet auf Geräten, wo sie nicht primär laufen — siehe Sub d.
 *
 * Container über AppDialog/CenteredDialog (Welle 4b, 1358) — vorher
 * eigenes Overlay mit `bg-black/80 backdrop-blur-md`, jetzt zentrale
 * Tokens (`bg-black/70 backdrop-blur-sm`, `bg-gray-900`, `rounded-2xl`).
 * Dismiss deaktiviert: Profil-Wahl ist Pflicht-Schritt.
 */
export default function ProfilePickerModal({ profiles, activeId, onPick }: ProfilePickerModalProps) {
  const visibleProfiles = profiles.filter(p => !p.isHidden || p.id === activeId);
  return (
    <CenteredDialog open onClose={() => {}} dismissable={false} size="md">
      <div className="flex items-center gap-3 mb-4">
        <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
          <Users size={22} aria-hidden="true" />
        </div>
        <DialogTitle className="text-lg font-bold text-white">Profil wählen</DialogTitle>
      </div>
      <p className="text-sm text-gray-400 mb-4">
        Du hast mehrere Profile auf diesem Gerät. Welches möchtest du diese Sitzung nutzen?
      </p>
      <div className="space-y-2">
        {visibleProfiles.map(p => {
          const isActive = p.id === activeId;
          return (
            <button
              key={p.id}
              onClick={() => onPick(p.id)}
              className={`w-full text-start px-4 py-3 rounded-xl border transition-colors flex items-center gap-3 ${isActive ? "bg-blue-600/20 border-blue-500/40 text-white" : "bg-gray-800 border-gray-700 hover:bg-gray-700 text-white"}`}
            >
              <div className={`p-2 rounded-lg shrink-0 ${isActive ? "bg-blue-500/20 text-blue-400" : p.isHidden ? "bg-purple-500/20 text-purple-400" : "bg-gray-700/60 text-gray-300"}`}>
                {p.isHidden ? <EyeOff size={18} aria-hidden="true" /> : <Users size={18} aria-hidden="true" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{p.name}</span>
                  {isActive && (
                    <span className="inline-flex items-center gap-1 text-xs bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full">
                      <CheckCircle2 size={11} aria-hidden="true" /> Zuletzt aktiv
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 font-mono truncate mt-0.5">…{p.aregolandId.slice(-12)}</p>
              </div>
            </button>
          );
        })}
      </div>
    </CenteredDialog>
  );
}
