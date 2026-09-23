import { Lock } from "lucide-react";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import type { GuardianLockCategory } from "@/app/lib/guardian-locks";

/**
 * Sperr-Hinweis an einer vom Verwalter festgesetzten Einstellung (989).
 *
 * Steht unter dem gesperrten Schalter und sagt in einem Satz, was gilt und wer
 * es eingestellt hat („… Eingestellt von Mama."). Hat der Verwalter die
 * Kategorie NICHT gesetzt, steht nur der leere Ansage-Bereich — die Seite sieht
 * dann aus wie bisher (kein stiller Sonderfall, aber auch kein Hinweis auf Vorrat).
 *
 * Aussehen kommt unverändert aus dem kanonischen Baustein `NoticeBox` (0.1.12,
 * Ton „warning" + Schloss-Symbol) — hier steht nur, WANN er erscheint und WAS
 * drinsteht, damit nicht zehn Seiten denselben Kasten neu zusammenbauen. Der
 * Schalter daneben trägt sein eigenes `disabled` (Baustein-Regel: nie den
 * Klick still verschlucken).
 */
interface Props {
  kategorie: GuardianLockCategory;
  className?: string;
}

export default function GuardianLockNotice({ kategorie, className }: Props) {
  const { hint, waitingHint, safeStateHint } = useGuardianLock(kategorie);
  // 1979ar: Wo die App selbst den strengsten Wert geschrieben hat, steht IHR
  // Satz statt des Verwalter-Satzes — und kein Name. `hint` ist dort `null`
  // (der Hook entscheidet das an einer Stelle), hier wird nur gesetzt.
  const erster = safeStateHint ?? hint;
  // Der Rahmen steht immer (1745): `useGuardianLock` hört auf Ereignisse, die
  // Sperre kann also kommen, während das Kind schon auf der Seite ist — mit
  // `return null` davor käme der Hinweis samt Rolle herein und bliebe stumm.
  //
  // 1979f/0.1.89: EIN Kasten, zwei Sätze — erst was gilt, dann was unterwegs
  // ist. Kein zweiter Kasten daneben, in keinem Ton: zwei Kästen an einer
  // Einstellung sind drei Zustände übereinander, und die tragen zusammen
  // weniger als jeder für sich (0.1.59). Steht keine Sperre, trägt derselbe
  // Kasten den Warte-Satz allein; Symbol und Ton bleiben, wie sie sind — ein
  // zweites Symbol neben einem, das schon hilft, hilft nicht (0.1.69). Ruhig
  // und keine Absage auf einen Druck: der Zustand entstand im Hintergrund,
  // also `polite` wie die Nachbarn, kein Toast, kein `role="alert"`.
  return (
    <LiveRegion tone="polite" className={className}>
      {(erster || waitingHint) && (
        <NoticeBox tone="warning" icon={<Lock size={16} aria-hidden="true" />}>
          {erster && <p>{erster}</p>}
          {waitingHint && <p className={erster ? "mt-1" : undefined}>{waitingHint}</p>}
        </NoticeBox>
      )}
    </LiveRegion>
  );
}
