import { Users, EyeOff, CheckCircle2 } from "lucide-react";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import { getProfileAlId, type ProfileMeta } from "@/app/lib/profiles";
import NoticeBox from "@/app/components/NoticeBox";
import LiveRegion from "@/app/components/LiveRegion";

interface ProfilePickerModalProps {
  profiles: ProfileMeta[];
  activeId: string | null;
  onPick: (profileId: string) => void;
  /** Why the last pick did not switch (2117, P14) — stays until the next pick. */
  error?: string;
}

/**
 * Profil-Wechsel-Dialog beim App-Start (1070 Sub c). Wird gezeigt wenn der
 * Nutzer mehrere Profile auf diesem Gerät hat. Versteckte Profile werden
 * ausgeblendet auf Geräten, wo sie nicht primär laufen — siehe Sub d.
 *
 * Container über AppDialog/CenteredDialog (Welle 4b, 1358) — vorher
 * eigenes Overlay mit `bg-black/80 backdrop-blur-md`, jetzt zentrale
 * Tokens (`bg-black/70 backdrop-blur-sm`, `bg-background`, `rounded-2xl`).
 * Dismiss deaktiviert: Profil-Wahl ist Pflicht-Schritt.
 */
export default function ProfilePickerModal({ profiles, activeId, onPick, error }: ProfilePickerModalProps) {
  const visibleProfiles = profiles.filter(p => !p.isHidden || p.id === activeId);
  return (
    <CenteredDialog open onClose={() => {}} dismissable={false} size="md">
      <div className="flex items-center gap-3 mb-4">
        <div className="bg-accent-soft p-2 rounded-lg text-accent">
          <Users size={22} aria-hidden="true" />
        </div>
        <DialogTitle className="text-lg font-bold text-fg">Profil wählen</DialogTitle>
      </div>
      <p className="text-sm text-fg-muted mb-4">
        Du hast mehrere Profile auf diesem Gerät. Welches möchtest du diese Sitzung nutzen?
      </p>
      {/* The announcement region stands before its content (0.1.64), the same
          way as in „Mein Konto → Profile“. */}
      <LiveRegion tone="assertive">
        {error && <NoticeBox tone="danger" className="mb-4">{error}</NoticeBox>}
      </LiveRegion>
      <div className="space-y-2">
        {visibleProfiles.map(p => {
          const isActive = p.id === activeId;
          return (
            <button
              key={p.id}
              onClick={() => onPick(p.id)}
              className={`w-full text-start px-4 py-3 rounded-xl border transition-colors flex items-center gap-3 ${isActive ? "bg-accent-soft border-accent/30 text-fg" : "bg-surface border-line hover:bg-surface-2 text-fg"}`}
            >
              <div className={`p-2 rounded-lg shrink-0 ${isActive ? "bg-accent-soft text-accent" : p.isHidden ? "bg-icon-violet-soft text-icon-violet" : "bg-surface-2 text-fg-muted"}`}>
                {p.isHidden ? <EyeOff size={18} aria-hidden="true" /> : <Users size={18} aria-hidden="true" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{p.name}</span>
                  {isActive && (
                    <span className="inline-flex items-center gap-1 text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full">
                      <CheckCircle2 size={11} aria-hidden="true" /> Zuletzt aktiv
                    </span>
                  )}
                </div>
                {/* 1101a: Hier stand das Ende der Geräte-ID („…3f9c2a1b"). Die
                    ist intern und steht nirgends mehr in der Oberfläche — zur
                    Unterscheidung dient die öffentliche AL-ID des Profils,
                    dieselbe Quelle wie in „Mein Konto → Profile". */}
                <p className="text-xs text-fg-muted font-mono truncate mt-0.5">{getProfileAlId(p.id) ?? ""}</p>
              </div>
            </button>
          );
        })}
      </div>
    </CenteredDialog>
  );
}
