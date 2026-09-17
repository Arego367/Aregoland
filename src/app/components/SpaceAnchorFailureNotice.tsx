import { useEffect, useState } from "react";
import { CloudOff, ShieldAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import StatusCard from "@/app/components/StatusCard";
import Button from "@/app/components/Button";
import LiveRegion from "@/app/components/LiveRegion";
import {
  loadSpaceAnchorFailure,
  subscribeSpaceAnchorFailures,
  type SpaceAnchorFailure,
  type SpaceAnchorFailureReason,
} from "@/app/lib/space-anchor-failure";

/**
 * „Dieses Haus steht auf dem Server nicht als deins" — die Absage des
 * Gründer-Ankers, an dem Haus, das sie betrifft.
 *
 * **Was hier vorher stand: nichts.** Der Anker lief in
 * `initSpaceSubscription(...).catch(() => {})`. Scheiterte er, sah das Haus
 * lokal fertig aus, während es auf dem Server keinem oder jemand anderem
 * gehörte — und der Gründer erfuhr es nie (Befund aus 1273). Das ist beides:
 * ein **P16**-Fall (was nicht wirklich abgelegt wurde, gilt als nicht
 * geschehen) und ein **P14**-Fall (ein „geht nicht" ohne Grund ist keine
 * Antwort).
 *
 * **Ein Zustand, keine Meldung.** Der Anker scheitert im Hintergrund, ohne dass
 * jemand gedrückt hat — eine Einblendung wäre weg, bevor jemand hinsieht. Die
 * Karte steht da und bleibt, bis der Anker WIRKLICH durchgeht (0.1.56, „Zustand
 * statt Handlung"). Sie lässt sich nicht wegtippen: „bleibt stehen, bis er
 * behoben ist" heißt auch, dass niemand sie wegklicken kann, solange sie
 * stimmt.
 *
 * **Der Grund entscheidet über den Knopf** (**P14**: wer kann das auflösen —
 * der Mensch oder wir?). Bei `fremd` führt kein erneuter Versuch zum Ziel: der
 * Server führt einen anderen Gründer, nur wir können die Kennung freigeben. Ein
 * Knopf, der sicher wieder scheitert, ist kein Ausweg, sondern eine Sackgasse —
 * darum steht er dort nicht, und der Text nennt stattdessen den Weg, der
 * wirklich hilft. Im Hintergrund wird trotzdem weiter versucht (**P16**), damit
 * das Haus von allein in Ordnung kommt, sobald wir den Anker freigegeben haben.
 *
 * Kein neuer Baustein, eine Zusammensetzung: kanonische Status-Karte
 * (`0 App Module.md` 0.1.13) mit dem kanonischen Knopf (0.1.7).
 */

/** Bei welchem Grund ein erneuter Versuch überhaupt etwas ausrichten kann. */
const RETRY_HELPS: Record<SpaceAnchorFailureReason, boolean> = {
  // Der Server führt einen ANDEREN Gründer. Ein Druck bringt nichts: helfen kann
  // nur, dass wir den Anker freigeben. Ein Knopf, der sicher wieder scheitert,
  // ist kein Ausweg.
  //
  // 1617: Hier stand eine zweite Lage — der Erbe, dessen Übernahme auf dem Gerät
  // schon galt, während der Server noch die Stille-Frist des alten Gründers
  // abwartete. Sie kam von allein in Ordnung, weil der Takt den Anker immer
  // wieder beanspruchte. Beides ist ausgebaut: es gibt keine Übernahme auf dem
  // Gerät mehr, und den Anker schwenkt der Server selbst, wenn ein Mensch bei
  // uns die Übertragung freigibt. Der angezeigte Text nennt darum nur noch den
  // einen Weg, der wirklich hilft (**P14**), statt eine Selbstheilung zu
  // versprechen, die niemand mehr einlöst (**P16**).
  fremd: false,
  // Sobald die Stufe steht, trägt derselbe Aufruf.
  zu_jung: true,
  // Uhr richtig gestellt, Nachweis wird wieder angenommen.
  uhr_falsch: true,
  // Nicht die Schuld des Menschen, aber ein Versuch kostet nichts und ein
  // vorübergehend abweisender Server nimmt ihn beim nächsten Mal an.
  abgelehnt: true,
  // Netz wieder da → geht sofort.
  nicht_erreichbar: true,
};

export default function SpaceAnchorFailureNotice({
  spaceId,
  onRetry,
  retrying,
  className,
}: {
  /** Das Haus, um das es geht. Der Hinweis steht an ihm, nicht über der Liste. */
  spaceId: string;
  /** Noch einmal ankern. Der Aufrufer hält den Weg (`syncSpaceAnchor`). */
  onRetry: () => void;
  /** Läuft gerade ein Versuch — der Knopf soll nicht zweimal gedrückt werden. */
  retrying?: boolean;
  className?: string;
}) {
  const [failure, setFailure] = useState<SpaceAnchorFailure | null>(() => loadSpaceAnchorFailure(spaceId));

  // Der Eintrag ändert sich ohne Render-Anlass: der Wiederholungs-Takt läuft im
  // Hintergrund weiter, auch während diese Karte steht. Ohne das Abo bliebe sie
  // stehen, nachdem der Anker längst durchgegangen ist.
  useEffect(() => {
    const lesen = () => setFailure(loadSpaceAnchorFailure(spaceId));
    lesen();
    return subscribeSpaceAnchorFailures(lesen);
  }, [spaceId]);

  // Der Melde-Bereich steht IMMER, auch ohne Fehlschlag — er ist darum leer
  // statt weg. Eine Sprachausgabe liest eine Live-Region nur vor, wenn sich
  // deren INHALT ändert, während sie schon im Baum steht; kommt sie zusammen
  // mit ihrem Text herein, sagt NVDA/JAWS/VoiceOver in aller Regel nichts.
  // Genau das ist hier der Regelfall: der Anker scheitert im Hintergrund, die
  // Karte erscheint mitten in der Sitzung (**R5**).
  //
  // Bis 1745y stand der Griff hier von Hand — zwei Zweige, beide mit der Rolle
  // an der Wurzel. Er ist herausgezogen in den Ansage-Bereich (0.1.64), weil er
  // nur in dieser einen Datei stand und der nächste Nachbau ihn darum nicht
  // hatte. Das `&&` im Rahmen ist die Schreibweise, die der Rahmen harmlos macht.
  //
  // `polite` (→ `role="status"`), NICHT `assertive`: die Karte taucht mitten in
  // der Sitzung auf, weil im Hintergrund etwas scheiterte — eine Sprachausgabe
  // soll das erfahren, aber nicht mitten im Wort unterbrochen werden (**R5**,
  // und **P13**: es informiert, es drängt nicht).
  return (
    <LiveRegion tone="polite">
      {failure && (
        <AnchorFailureCard
          reason={failure.reason}
          onRetry={onRetry}
          retrying={retrying}
          className={className}
        />
      )}
    </LiveRegion>
  );
}

function AnchorFailureCard({
  reason,
  onRetry,
  retrying,
  className,
}: {
  reason: SpaceAnchorFailureReason;
  onRetry: () => void;
  retrying?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const fremd = reason === "fremd";

  // Jeder Schlüssel steht als FESTER Text im Aufruf, nicht als
  // `t(`…_${reason}`)`. Ein gerechneter Schlüssel bleibt bei der Fehlenden-
  // Text-Messung draußen (`i18n-missing-keys.smoke.mjs`) — ein Vertipper
  // stünde dann wörtlich auf dem Schirm, und die Sprachausgabe läse ihn vor
  // (**R5**). Die paar Zeilen Wiederholung sind der Preis dafür, dass der
  // Deploy hier rot wird statt der Nutzer.
  const { title, body } = (() => {
    switch (reason) {
      case "fremd":
        return { title: t("spaces.anchorForeignTitle"), body: t("spaces.anchorForeignBody") };
      case "zu_jung":
        return { title: t("spaces.anchorPendingTitle"), body: t("spaces.anchorTooYoungBody") };
      case "uhr_falsch":
        return { title: t("spaces.anchorPendingTitle"), body: t("spaces.anchorClockBody") };
      case "abgelehnt":
        return { title: t("spaces.anchorPendingTitle"), body: t("spaces.anchorRejectedBody") };
      default:
        return { title: t("spaces.anchorPendingTitle"), body: t("spaces.anchorOfflineBody") };
    }
  })();

  return (
    <StatusCard
      tone={fremd ? "danger" : "warning"}
      icon={fremd ? <ShieldAlert size={18} aria-hidden="true" /> : <CloudOff size={18} aria-hidden="true" />}
      title={title}
      description={body}
      action={RETRY_HELPS[reason] ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={onRetry}
          disabled={retrying}
        >
          {retrying ? t("spaces.anchorRetrying") : t("spaces.anchorRetry")}
        </Button>
      ) : undefined}
      className={className}
    />
  );
}
