/**
 * „Der Gründer dieses Hauses ist nicht mehr da" — der Kasten oben im
 * Übersichts-Tab.
 *
 * 1617 Schritt AJ, Entwurf des Designers (`Doku/Designer/…/Haus-ohne-Gruender-1617.html`),
 * Baustein-Regel in `0 App Module.md` **0.1.27**.
 *
 * WARUM `NoticeBox` (0.1.12) und NICHT die Status-Karte (0.1.13): In die
 * Status-Karte gehört, was im Hintergrund SCHEITERT — „mit dem Knopf, der es
 * auflöst". Hier scheitert nichts. Das Haus läuft, der Server hat getan, was er
 * tun soll, und es wird nie einen Knopf geben. Ein Kasten mit einem für immer
 * leeren Handlungs-Platz schickt den Leser suchen, wo nichts ist — genau die
 * Sackgasse, die **P14** vermeiden will. 0.1.12 zählt diesen Fall dagegen
 * ausdrücklich auf: ein Zustand, der gerade gilt und den der Nutzer wissen muss.
 *
 * WARUM `warning` und nicht `danger`: Der Ton misst, wie sehr es einen gerade
 * angeht (0.1.2). Hier läuft eine Frist ab, an deren Ende etwas verloren geht —
 * kaputt ist nichts. Rot hieße „handle jetzt", und es gibt nichts zu handeln;
 * dazu steht der Kasten ZWEI MONATE auf einer Seite, die einwandfrei arbeitet
 * (**P13**). `info` wäre die andere Richtung zu leise: am Ende steht der Verlust
 * eines ganzen Hauses.
 *
 * WARUM „auch du nicht" im Text: **P14** verlangt die Angabe, wer auflösen kann.
 * Die Antwort ist *niemand*, und der Leser muss das auf sich beziehen können —
 * sonst sucht er weiter den Knopf. Und „ist nicht mehr da" bleibt bewusst vage:
 * mehr dürfen wir über einen anderen Menschen nicht sagen (**P9**).
 *
 * EIN DATUM, KEIN COUNTDOWN. „Noch 47 Tage" ändert sich jeden Tag und drängt
 * (**P13**); ein Datum ist eine Tatsache, gegen die man planen kann. Es kommt
 * vom Server (`grace_ends_at`), nicht aus einer Rechnung auf dem Gerät — sonst
 * käme bei falsch gestellter Uhr ein anderer Tag heraus als der, an dem wirklich
 * abgebaut wird (**P16**).
 *
 * FEHLT DAS DATUM, wird kein Wert erfunden und auch nicht der ganze Kasten
 * weggelassen (0.1.65) — dann sagt der zweite Wortlaut, dass es auf diesem Gerät
 * nicht bekannt ist. Heute kommen Zustand und Datum immer zusammen an, der Zweig
 * wird also nie gezeichnet; er kostet nichts und hält für den Tag, an dem sich
 * das ändert.
 *
 * NICHT WEGTIPPBAR, KEIN TOAST (0.1.20/0.1.56): ein Toast ist weg, bevor der
 * Nutzer das nächste Mal hinsieht, der Zustand ist es nicht. Er geht von allein,
 * wenn das Haus fällt.
 */
import { appLocale } from "@/app/lib/clock-format";
import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Hourglass } from "lucide-react";
import NoticeBox from "./NoticeBox";
import {
  founderGoneFor,
  SPACE_FOUNDER_GONE_EVENT,
  type SpaceFounderGone,
} from "@/app/lib/space-founder-gone-status";

/**
 * Der Tag, an dem das Haus fällt — ausgeschrieben, in der Sprache des Geräts.
 *
 * Liefert `null` für alles, was kein lesbares Datum ergibt. Ein „Invalid Date"
 * auf dem Schirm wäre schlimmer als die ehrliche Auskunft „nicht bekannt", und
 * die Sprachausgabe läse es vor (**R5**).
 */
function tagAusIso(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return d.toLocaleDateString(appLocale(), { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return null;
  }
}

export default function SpaceFounderGoneNotice({
  spaceId,
  className,
}: {
  /** Das Haus, um das es geht. Der Hinweis steht an ihm, nicht über der Liste. */
  spaceId: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [stand, setStand] = useState<SpaceFounderGone | null>(() => founderGoneFor(spaceId));

  // Der Zustand kann mitten in der Sitzung eintreffen: der Rundruf kommt an,
  // während jemand im Haus ist.
  useEffect(() => {
    const lesen = () => setStand(founderGoneFor(spaceId));
    lesen();
    try { window.addEventListener(SPACE_FOUNDER_GONE_EVENT, lesen); } catch { /* SSR */ }
    return () => { try { window.removeEventListener(SPACE_FOUNDER_GONE_EVENT, lesen); } catch { /* SSR */ } };
  }, [spaceId]);

  // Bauform B (0.1.13/0.1.64): EIN Wurzel-Element über beide Zweige, die Rolle
  // sitzt darauf, leer heißt `sr-only` statt `null`. Eine Sprachausgabe liest
  // eine Live-Region nur vor, wenn sich deren INHALT ändert, während sie schon
  // im Baum steht; kommt sie zusammen mit ihrem Text herein, sagt sie in aller
  // Regel nichts. Genau daran ist `GuardianCertBanner` zweimal gescheitert.
  if (!stand) return <div role="status" aria-live="polite" className="sr-only" />;

  // Fester Schlüssel je Zweig, nicht gerechnet: ein gerechneter Schlüssel bleibt
  // bei der Fehlenden-Text-Messung draußen (`i18n-missing-keys.smoke.mjs`), ein
  // Vertipper stünde dann wörtlich auf dem Schirm (**R5**).
  const tag = tagAusIso(stand.graceEndsAt);
  const text = tag
    ? t("spaces.founderGoneNotice", { date: tag })
    : t("spaces.founderGoneNoticeNoDate");

  return (
    <div role="status" aria-live="polite" className={className}>
      <NoticeBox tone="warning" icon={<Hourglass size={16} aria-hidden="true" />}>
        {text}
      </NoticeBox>
    </div>
  );
}
