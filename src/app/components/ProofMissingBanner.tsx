import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import StatusCard from "./StatusCard";
import LiveRegion from "./LiveRegion";
import {
  IDENTITY_PROOF_EVENT,
  isIdentityProofMissing,
  requestIdentityReproof,
} from "@/app/lib/identity-proof-state";

/**
 * „Dieses Gerät ist nicht ausgewiesen — es kommt gerade nichts an"
 * (Aufgabe 1247, S6/P14).
 *
 * Seit 1247 stellt der Server nur noch an eine Sitzung zu, die ihre Aregoland-ID
 * bewiesen hat (sonst las jeder mit, der eine fremde ID kannte — S17). Gelingt
 * der Nachweis nicht, läuft die App weiter, aber Nachrichten und Kontakt-
 * Anfragen erreichen sie nicht mehr. Ein Ausfall dieser Größe darf nicht still
 * geschehen: der Hinweis nennt den Grund, bleibt stehen, bis er behoben ist, und
 * sagt, wer ihn auflösen kann — hier der Mensch, mit einer Bestätigung (P14).
 *
 * App-weit statt in den Einstellungen, aus demselben Grund wie beim
 * [[DeviceUnlistedBanner]]: wer nichts mehr empfängt, geht deswegen nicht von
 * selbst in die Einstellungen. Ruhig (P13) — steht still da, blinkt nicht,
 * blockiert nichts, hat keinen Schließen-Knopf.
 *
 * Kein Wegklicken und keine Frist, weil er ein ZUSTAND ist: er endet von selbst,
 * sobald ein Handshake wieder mit Nachweis durchgeht.
 *
 * Sperrt nichts. Die App läuft normal weiter, die Notfall-Hilfe bleibt
 * erreichbar (R3).
 *
 * EAA: `role="status"`/`aria-live="polite"` (ein stehender Zustand, keine
 * Meldung über etwas gerade Geschehenes), Icon dekorativ, Knopf per
 * Enter/Space, Touch-Ziel ≥ 44 px über `Button`.
 */
export default function ProofMissingBanner() {
  const { t } = useTranslation();
  const [missing, setMissing] = useState(() => isIdentityProofMissing());

  useEffect(() => {
    const handler = () => setMissing(isIdentityProofMissing());
    window.addEventListener(IDENTITY_PROOF_EVENT, handler);
    return () => window.removeEventListener(IDENTITY_PROOF_EVENT, handler);
  }, []);

  // Der Ansage-Bereich (0.1.64) steht IMMER, auch wenn nichts anzusagen ist —
  // leer statt weg. Bis 1745c stand hier `return null`, und die Rolle kam erst
  // mit dem Banner herein: eine Sprachausgabe liest eine Live-Region nur vor,
  // wenn sich ihr INHALT ändert, während sie schon im Baum steht, und so blieb
  // der Banner beim Erscheinen stumm (gemessen, 1745f). Er erscheint mitten in
  // der Sitzung, darum zählt das hier (**R5**). Kein `return null` davor.
  return (
    <LiveRegion tone="polite" className="px-3 pt-3">
      {missing && (
        <div className="max-w-2xl mx-auto">
          <StatusCard
            tone="warning"
            icon={<ShieldAlert size={20} aria-hidden="true" />}
            title={t("settings.proofMissingTitle")}
            description={t("settings.proofMissingDesc")}
            action={
              <Button size="sm" variant="secondary" onClick={requestIdentityReproof}>
                {t("settings.proofMissingAction")}
              </Button>
            }
          />
        </div>
      )}
    </LiveRegion>
  );
}
