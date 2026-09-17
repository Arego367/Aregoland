/**
 * Aregoland — Entwicklungs-Fenster (Card 9.7, Maßstab `0 App Module.md` 0.1.67)
 *
 * Geht AUF, wo sonst eine Bezahlung liefe: am Bezahl-Knopf, nie an der Funktion.
 * Es ist eine Entwarnung, keine Sperre — der Mensch greift nach etwas, und die
 * Antwort lautet „du musst nicht". Darum ist der Ton neutral, der einzige
 * hervorgehobene Knopf ist „Weiter" (die Sache läuft danach weiter), und das
 * Fenster merkt sich nichts: nach einem Bezahl-Knopf greift niemand
 * versehentlich zweimal.
 *
 * Was BEWUSST nicht drinsteht: IBAN, QR, Betrag. Die Spenden-Daten stehen im
 * Geld-Bereich, hier zeigt nur ein leiser Text-Link dorthin. Mehr Spende im
 * Fenster wäre Werbung im Moment des Zugreifens (P12, P13) — und kostet die
 * Spende, die sonst gekommen wäre.
 *
 * Das Fenster selbst ist für JEDE Stufe da. Der Verweis darin hängt an
 * `money:donate`, NICHT an `tile:money`: unter 12 ist die Kachel offen, der
 * Spenden-Teil aber nicht (Card 9.6) — der Verweis führte dort auf einen
 * Schirm, auf dem man nichts unterstützen kann. Also fehlt die Zeile unter 12
 * ganz (0.1.34, Katalog-Regel 1: kein toter Knopf, kein Grund, kein Alter).
 *
 * Der Satz im Text nennt die Entwicklungsphase beim Namen. Daran hängt die
 * Ausnahme im Preis-Wächter (`tests/no-price-claims.smoke.mjs`, VORLAEUFIG):
 * wer die Phase aus dem Satz streicht, macht ihn wieder rot.
 */
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle, DialogDescription } from "./ui/AppDialog";
import Button from "./Button";
import Badge from "./Badge";
import { hasFskFor, FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";

export interface DevPhaseWindowProps {
  open: boolean;
  /** „Weiter" — die Sache, nach der der Mensch gegriffen hat, läuft weiter. */
  onContinue: () => void;
  /** X, Esc, Klick daneben — und der Sprung in den Geld-Bereich. */
  onClose: () => void;
}

export default function DevPhaseWindow({ open, onContinue, onClose }: DevPhaseWindowProps) {
  const { t } = useTranslation();
  // Gleicher Draht wie im Geld-Schirm: `hasFskFor` liest den localStorage-
  // Spiegel, der für React nicht beobachtbar ist.
  const [supportVisible, setSupportVisible] = useState(() => hasFskFor("money:donate"));
  useEffect(() => {
    const apply = () => setSupportVisible(hasFskFor("money:donate"));
    apply();
    window.addEventListener(FSK_UPDATED_EVENT, apply);
    return () => window.removeEventListener(FSK_UPDATED_EVENT, apply);
  }, [open]);

  const openMoney = () => {
    onClose();
    // App.tsx hört darauf und wechselt in den Geld-Bereich.
    window.dispatchEvent(new CustomEvent("aregoland-open-money"));
  };

  return (
    <CenteredDialog open={open} onClose={onClose} size="sm" padding="none">
      <div className="flex items-start gap-2.5 px-4 pt-4">
        <Badge>{t("money.devWindowBadge")}</Badge>
        <span className="flex-1" />
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")} className="-mt-2 -me-2 text-fg-muted">
          <X size={16} aria-hidden="true" />
        </Button>
      </div>
      <DialogTitle className="mx-4 mt-2.5 text-lg font-semibold leading-snug text-fg">
        {t("money.devWindowTitle")}
      </DialogTitle>
      <DialogDescription className="mx-4 mt-2 text-sm leading-relaxed text-fg-muted">
        {t("money.devWindowBody")}
      </DialogDescription>
      <div className="flex flex-col gap-2 p-4">
        <Button block onClick={onContinue}>
          {t("money.devWindowContinue")}
        </Button>
        {supportVisible && (
          <button
            type="button"
            onClick={openMoney}
            className="inline-flex min-h-11 items-center justify-center text-sm text-accent underline underline-offset-2"
          >
            {t("money.devWindowSupport")}
          </button>
        )}
      </div>
    </CenteredDialog>
  );
}
