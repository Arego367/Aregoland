import { Lock } from "lucide-react";
import NoticeBox from "./NoticeBox";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import type { GuardianLockCategory } from "@/app/lib/guardian-locks";

/**
 * Sperr-Hinweis an einer vom Verwalter festgesetzten Einstellung (989).
 *
 * Steht unter dem gesperrten Schalter und sagt in einem Satz, was gilt und wer
 * es eingestellt hat („… Eingestellt von Mama."). Hat der Verwalter die
 * Kategorie NICHT gesetzt, rendert die Komponente nichts — die Seite sieht dann
 * aus wie bisher (kein stiller Sonderfall, aber auch kein Hinweis auf Vorrat).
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
  const { hint } = useGuardianLock(kategorie);
  if (!hint) return null;
  return (
    <NoticeBox tone="warning" icon={<Lock size={16} aria-hidden="true" />} className={className}>
      {hint}
    </NoticeBox>
  );
}
