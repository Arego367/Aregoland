import { useEffect, useState } from "react";
import { AppWindow } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import { BannerEntry } from "./BannerRow";
import LiveRegion from "./LiveRegion";
import {
  SIGNALING_LINE_EVENT,
  isLineElsewhere,
  requestLineHere,
} from "@/app/lib/signaling-line-state";

/**
 * „Aregoland ist in einem anderen Fenster offen" (Aufgabe 1902, P14/P16).
 *
 * Ein Paar-Raum hat einen Platz je Gerät, und zwei Fenster desselben
 * Browser-Profils sind dasselbe Gerät. Darum hält nur eines die gemeinsame
 * Leitung (`signaling-mux.ts`, Web Locks); in diesem hier kommt über sie nichts
 * an und geht nichts hinaus. Das darf nicht still geschehen: der Hinweis sagt
 * es, solange es so ist, und trägt den einen Weg zurück — die Leitung hierher
 * holen. Das andere Fenster tritt dann zurück und zeigt denselben Hinweis.
 *
 * Band 1 der Zeile („es kommt nichts an", 0.1.79): der Zustand gilt auf jedem
 * Bildschirm und gehört keinem. Kein Kreuz — er ist nicht vorbei, bevor die
 * Leitung hier ist (**P16**). Er nennt keinen Menschen (**S16**).
 *
 * EAA wie `ProofMissingBanner`: der Ansage-Bereich steht immer, Icon
 * dekorativ, Knopf ≥ 44 px über `Button`.
 */
export default function LineElsewhereBanner() {
  const { t } = useTranslation();
  const [elsewhere, setElsewhere] = useState(() => isLineElsewhere());

  useEffect(() => {
    const handler = () => setElsewhere(isLineElsewhere());
    window.addEventListener(SIGNALING_LINE_EVENT, handler);
    handler();
    return () => window.removeEventListener(SIGNALING_LINE_EVENT, handler);
  }, []);

  return (
    <LiveRegion tone="polite">
      {elsewhere && (
        <BannerEntry
          id="line-elsewhere"
          tone="warning"
          icon={<AppWindow size={20} aria-hidden="true" />}
          title={t("settings.lineElsewhereTitle")}
          description={t("settings.lineElsewhereDesc")}
          actions={
            <Button size="sm" variant="secondary" onClick={requestLineHere}>
              {t("settings.lineElsewhereAction")}
            </Button>
          }
        />
      )}
    </LiveRegion>
  );
}
