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
  const { locked, by, waitingHint, safeStateHint } = useGuardianLock("visible_spaces");
  // Als Zeichenkette, damit der Schnappschuss gleich bleibt, solange sich nichts
  // ändert (`useSyncExternalStore` vergleicht per Identität).
  const getSnapshot = useCallback(
    () => JSON.stringify(loadHiddenGuardianSpaces().map((s) => s.name || t("settings.guardianLock.spaceUnnamed"))),
    [t],
  );
  const names: string[] = JSON.parse(useSyncExternalStore(subscribe, getSnapshot, getSnapshot));
  const show = locked && names.length > 0;
  const spaces = names.map((name) => t("settings.guardianLock.spaceName", { name })).join(", ");

  // 1979f/0.1.89: Dieser Kasten IST der Kasten dieser Kategorie — für
  // `visible_spaces` steht er hier statt als `GuardianLockNotice`. Liegt ein
  // Paket, das diese Fassung nicht lesen kann, kommt sein Satz darum hierhin
  // und nicht in die Banner-Zeile. Er steht auch dann, wenn gerade kein Haus
  // ausgeblendet ist: der sichere Zustand kann hier das leere Feld sein, und
  // dann hat der Kasten für sich genommen nichts zu sagen — das Kind aber
  // sehr wohl etwas zu erfahren.
  // 1979ar: Hat die App hier selbst den strengsten Wert geschrieben (die leere
  // Liste, weil sie ein Verwalter-Paket nicht lesen konnte), dann sind ZWEI
  // Sätze dieses Kastens falsch: „Wieder einblenden kann nur dein Verwalter."
  // und der Name darunter. Falsch ist der erste auf die schlimmste Weise — die
  // App des Verwalters ist die neuere, alles was er schickt kommt unlesbar an,
  // und auflösen kann es allein das Update. **P18** verlangt den, der es
  // auflösen kann, und das ist hier das Kind. An ihre Stelle treten die zwei
  // Sätze aus 0.1.89, und der Kasten nennt niemanden.
  const eigenerStand = !!safeStateHint;
  return (
    <LiveRegion tone="polite" className={className}>
      {(show || waitingHint) && (
        <NoticeBox tone="warning" icon={<Lock size={16} aria-hidden="true" />}>
          {eigenerStand
            ? <p>{safeStateHint}</p>
            : show && (
              <p>{`${t("settings.guardianLock.visibleSpacesHidden", { count: names.length, spaces })} ${t("settings.guardianLock.visibleSpacesLift")} ${by ?? ""}`.trim()}</p>
            )}
          {waitingHint && <p className={(eigenerStand || show) ? "mt-1" : undefined}>{waitingHint}</p>}
        </NoticeBox>
      )}
    </LiveRegion>
  );
}
