/**
 * GuardianCertBanner — Konto-Schlüssel-Beglaubigung nachholen (Aufgabe 834o/834n).
 *
 * Ein Fingerabdruck-Konto (Android-Keystore/Passkey) kann seinen touch-freien
 * Konto-Schlüssel nicht im Hintergrund beglaubigen. Ohne Beglaubigung verwirft das
 * Kind die geteilte Geräte-Liste des Verwalters auf der gebundenen Verwalter-Linie
 * (834o) — die Zweitgeräte des Verwalters (z.B. PC) kommen dann beim Kind nicht an.
 * Neu verknüpfte Kinder holen die Beglaubigung beim „Kind hinzufügen"-Tipp; für
 * BESTANDS-Verknüpfungen zeigt dieser Hinweis den einmaligen Bestätigungs-Weg.
 *
 * Zeigt nur, wenn (a) das Konto pro Signatur einen Touch verlangt, (b) es verknüpfte
 * Kinder hat und (c) noch keine gültige Beglaubigung vorliegt. Sonst rendert die
 * Komponente nichts (null) — sie kann daher gefahrlos oben in die Verwalter-Sicht
 * gesetzt werden. Software-Konten beglaubigen ohnehin touch-frei automatisch.
 * Nutzt ausschließlich kanonische Bausteine (NoticeBox, Button) aus „0 App Modul.md".
 */
import { useState } from "react";
import { ShieldCheck, ShieldAlert, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import NoticeBox from "../NoticeBox";
import Button from "../Button";
import { loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { ensureAccountKeyCert, getAccountKeyCertSig } from "@/app/lib/account-key-cert";

export default function GuardianCertBanner() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0); // erzwingt Neu-Auswertung nach dem Beglaubigen
  const [error, setError] = useState(false);

  void tick; // in den Render-Zweig gezogen, damit die Prüfung nach dem Tipp neu läuft
  const identity = loadIdentity();
  const needed =
    !!identity &&
    requiresTouchToSign(identity) &&
    loadLinkedChildren().length > 0 &&
    !getAccountKeyCertSig();
  if (!needed) return null;

  const handleConfirm = async () => {
    setBusy(true);
    setError(false);
    const sig = await ensureAccountKeyCert({ allowTouch: true });
    setBusy(false);
    if (!sig) setError(true); // Touch abgebrochen → Hinweis bleibt, erneut möglich
    setTick((v) => v + 1);
  };

  return (
    <NoticeBox tone="warning" icon={<ShieldAlert size={20} aria-hidden="true" />}>
      <p className="text-sm font-medium text-fg">{t("guardianCert.bannerTitle")}</p>
      <p className="mt-1 leading-relaxed">{t("guardianCert.bannerBody")}</p>
      {error && (
        <NoticeBox tone="danger" className="mt-3"><p role="alert">{t("guardianCert.error")}</p></NoticeBox>
      )}
      <Button variant="warn" onClick={handleConfirm} disabled={busy} block className="mt-3">
        {busy
          ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          : <ShieldCheck size={16} aria-hidden="true" />}
        {t("guardianCert.confirmBtn")}
      </Button>
    </NoticeBox>
  );
}
