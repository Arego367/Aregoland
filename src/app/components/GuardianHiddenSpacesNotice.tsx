import { useCallback, useSyncExternalStore } from "react";
import { Lock } from "lucide-react";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import { useTranslation } from "@/i18n/react";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import { loadHiddenGuardianSpaces } from "@/app/lib/calendar-proposals";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";
import { GUARDIAN_LOCKS_EVENT } from "@/app/lib/guardian-locks";

/**
 * Der Grund, warum einem Kind Haus-Termine fehlen (Deckblatt 1774, **P14**).
 *
 * Steht dort, wo die Termine fehlen — im Kalender selbst und über der
 * Ebenen-Liste in den Einstellungen — und sagt in drei kurzen Sätzen: welche
 * Häuser ausgeblendet sind, dass nur der Verwalter sie wieder einblenden kann,
 * und wer es eingestellt hat. Genannt werden nur Häuser, die WIRKLICH fehlen
 * (`loadHiddenGuardianSpaces`): ein Haus ohne Verwalter fehlt nie, und eine
 * Liste, die nichts ausblendet, ist keine Einschränkung.
 *
 * Aussehen aus dem kanonischen `NoticeBox` (0.1.12, Ton „warning" + Schloss),
 * wie `GuardianLockNotice` an den übrigen Verwalter-Kategorien. Der Rahmen steht
 * immer (1745): der Hinweis kann kommen, während das Kind schon hinsieht.
 */
interface Props {
  className?: string;
}

function subscribe(onChange: () => void): () => void {
  const events = [GUARDIAN_LOCKS_EVENT, SPACES_CHANGED_EVENT, "aregoland-child-settings-changed", "aregoland-fsk-updated", "aregoland-family-refresh"];
  for (const e of events) window.addEventListener(e, onChange);
  return () => { for (const e of events) window.removeEventListener(e, onChange); };
}

export default function GuardianHiddenSpacesNotice({ className }: Props) {
  const { t } = useTranslation();
  const { locked, by } = useGuardianLock("visible_spaces");
  // Als Zeichenkette, damit der Schnappschuss gleich bleibt, solange sich nichts
  // ändert (`useSyncExternalStore` vergleicht per Identität).
  const getSnapshot = useCallback(
    () => JSON.stringify(loadHiddenGuardianSpaces().map((s) => s.name || t("settings.guardianLock.spaceUnnamed"))),
    [t],
  );
  const names: string[] = JSON.parse(useSyncExternalStore(subscribe, getSnapshot, getSnapshot));
  const show = locked && names.length > 0;
  const spaces = names.map((name) => t("settings.guardianLock.spaceName", { name })).join(", ");

  return (
    <LiveRegion tone="polite" className={className}>
      {show && (
        <NoticeBox tone="warning" icon={<Lock size={16} aria-hidden="true" />}>
          {`${t("settings.guardianLock.visibleSpacesHidden", { count: names.length, spaces })} ${t("settings.guardianLock.visibleSpacesLift")} ${by ?? ""}`.trim()}
        </NoticeBox>
      )}
    </LiveRegion>
  );
}
