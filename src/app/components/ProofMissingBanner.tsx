import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import { BannerEntry } from "./BannerRow";
import LiveRegion from "./LiveRegion";
import {
  IDENTITY_PROOF_EVENT,
  didIdentityReproofFail,
  identityProofMissingCause,
  isIdentityProofMissing,
  isIdentityReproofRunning,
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
 * Zwei Gründe, zwei Texte (2998): fehlt nur das Antippen, bittet er darum;
 * hat das Gerät unterschrieben und der Server abgelehnt — oder braucht es gar
 * kein Antippen —, sagt er das und nennt, was der Mensch prüfen kann, statt zu
 * einer Bestätigung aufzufordern, die nichts ändert. Nach dem Tippen zeigt der
 * Knopf, dass geprüft wird, bis die Antwort da ist — kein toter Knopf (P14) —,
 * mindestens 1,5 s lang, und ein gescheiterter Anlauf wird vorn im Text
 * gesagt (2998j: eine Ablehnung kam in ~150 ms und war sonst nicht zu sehen).
 *
 * EAA: `role="status"`/`aria-live="polite"` (ein stehender Zustand, keine
 * Meldung über etwas gerade Geschehenes), Icon dekorativ, Knopf per
 * Enter/Space, Touch-Ziel ≥ 44 px über `Button`.
 */
export default function ProofMissingBanner() {
  const { t } = useTranslation();
  const [missing, setMissing] = useState(() => isIdentityProofMissing());
  const [cause, setCause] = useState(() => identityProofMissingCause());
  const [running, setRunning] = useState(() => isIdentityReproofRunning());
  const [failed, setFailed] = useState(() => didIdentityReproofFail());

  useEffect(() => {
    const handler = () => {
      setMissing(isIdentityProofMissing());
      setCause(identityProofMissingCause());
      setRunning(isIdentityReproofRunning());
      setFailed(didIdentityReproofFail());
    };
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
    <LiveRegion tone="polite">
      {missing && (
        // 1966ay: Ein Eintrag der Banner-Zeile, keine Karte mehr — Polsterung,
        // Breite und Rand trägt die Zeile (0.1.79).
        <BannerEntry
          id="proof-missing"
          tone="warning"
          icon={<ShieldAlert size={20} aria-hidden="true" />}
          title={t("settings.proofMissingTitle")}
          // 2998j: after a retry that ended without proof the notice says so
          // first — otherwise it looks exactly as before the tap.
          description={(failed ? `${t("settings.proofMissingRetryFailed")} ` : "")
            + t(cause === "touch" ? "settings.proofMissingDesc" : "settings.proofMissingRefusedDesc")}
          actions={
            <Button size="sm" variant="secondary" onClick={requestIdentityReproof} disabled={running}>
              {running
                ? t("settings.proofMissingRunning")
                : t(cause === "touch" ? "settings.proofMissingAction" : "settings.proofMissingRetry")}
            </Button>
          }
        />
      )}
    </LiveRegion>
  );
}
