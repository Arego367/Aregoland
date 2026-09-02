/**
 * GuardianCertBanner — „dein Kind erkennt deine anderen Geräte noch nicht"
 * (Aufgabe 834o/834n, app-weit seit 1562).
 *
 * Ein Fingerabdruck-Konto (Android-Keystore/Passkey) kann seinen touch-freien
 * Konto-Schlüssel nicht im Hintergrund beglaubigen. Ohne diese Beglaubigung
 * trägt die geteilte Geräte-Liste des Verwalters keinen Beweis — beim Kind
 * gilt dann nur noch sein ERSTgerät als Verwalter (Kanal-Gleichheit), sein
 * Zweitgerät nicht. Bei einem gesperrten Kind (FSK 6) gibt es dafür kein
 * „Annehmen": das Gate verwirft still (`gateIncomingShare` → `dropped`).
 * Der Verwalter schreibt vom PC, und beim Kind kommt nichts an — auf beiden
 * Seiten ohne ein Wort.
 *
 * WARUM APP-WEIT UND NICHT IN DEN EINSTELLUNGEN. Bis 1562 stand dieser Hinweis
 * an genau einer Stelle: in der Familien-Sicht. Wer sie nie öffnet, erfährt nie,
 * dass sein PC sein Kind nicht erreicht — und genau das verbietet **P14**: der
 * Grund steht dort, wo es nicht ging, bleibt stehen, bis er behoben ist, und
 * sagt, wer ihn auflösen kann. Hier kann ihn der Mensch auflösen, mit einem
 * Tipp. Derselbe Grund wie beim [[DeviceUnlistedBanner]] und beim
 * [[ProofMissingBanner]], und dieselbe Form.
 *
 * Ruhig (**P13**): steht still da, blinkt nicht, blockiert nichts, hat keinen
 * Schließen-Knopf. Kein Wegklicken und keine Frist, weil er ein ZUSTAND ist — er
 * endet von selbst, sobald die Beglaubigung vorliegt. Sperrt nichts; die App
 * läuft normal weiter, die Notfall-Hilfe bleibt erreichbar (**R3**).
 *
 * VIER Bedingungen, alle nötig — sonst rendert die Komponente nichts:
 *  1. Das Konto verlangt pro Signatur einen Touch. Software-Konten beglaubigen
 *     touch-frei beim ersten Versand und sehen diesen Hinweis nie.
 *  2. Es ist kein Kind-Konto. Ein Kind ist kein Verwalter; die Zeile stand
 *     vorher an der Render-Stelle in der Familien-Sicht und wandert mit hierher,
 *     damit der Umzug niemandem etwas Neues zeigt.
 *  3. Es hat verknüpfte Kinder — sonst gibt es keine Verwalter-Linie, auf der
 *     etwas verloren ginge.
 *  4. Es hat überhaupt ein WEITERES Gerät. Mit nur einem Gerät verwirft das
 *     Kind zwar die ganze Geräte-Liste (gemessen: die Verwalter-Linie verlangt
 *     die Kette, `handleIncomingDeviceRoster` → false) — aber der WEG zum Kind
 *     bleibt offen, das Erstgerät trägt über die Kanal-Gleichheit, ganz ohne
 *     Beweis (gemessen `apply` bei FSK 6). Verloren geht nur, was in der Liste
 *     mitreist (Geräte-Steckbriefe, vom Verwalter vergebene Namen), und davon
 *     redet dieser Text nicht: er verspricht, dass „deine anderen Geräte"
 *     ankommen. Für jemanden, der keine hat, wäre er schlicht falsch — und ein
 *     app-weiter Hinweis, der für die Hälfte nicht stimmt, wird Tapete.
 *     Kommt später ein Zweitgerät dazu, wächst die Liste, das Listen-Ereignis
 *     feuert, und der Hinweis erscheint von selbst. Rein lokal gelesen, kein
 *     Server wird gefragt (**S2**).
 *
 * Und der Tipp muss halten, was er sagt (**P16**): `ensureAccountKeyCert` zieht
 * seit 1562 den eigenen Listen-Eintrag im selben Zug nach und teilt die Liste
 * neu — vorher verschwand dieser Hinweis nach dem Tipp, während die Liste
 * weiter ohne Beweis hinausging (gemessen, 1562d).
 *
 * EAA: `role="status"`/`aria-live="polite"` (ein stehender Zustand, keine
 * Meldung über etwas gerade Geschehenes), Icons dekorativ, Knopf per
 * Enter/Space, Touch-Ziel ≥ 44 px über `Button`. Gebaut nur aus kanonischen
 * Bausteinen (StatusCard, NoticeBox, Button) aus „0 App Modul.md" — Schwester
 * des [[SpaceDeviceCertBanner]], das dasselbe für die Häuser tut.
 */
import { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import NoticeBox from "./NoticeBox";
import StatusCard from "./StatusCard";
import Button from "./Button";
import { loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { ACCOUNT_DEVICES_UPDATED_EVENT, getAccountRoster } from "@/app/lib/account-devices";
import { ensureAccountKeyCert, getAccountKeyCertSig } from "@/app/lib/account-key-cert";

/** Fehlt die Beglaubigung, und ginge dadurch wirklich etwas verloren? */
function certNeeded(): boolean {
  const identity = loadIdentity();
  if (!identity || !requiresTouchToSign(identity)) return false;
  if (isChildAccount()) return false;
  if (loadLinkedChildren().length === 0) return false;
  if (getAccountRoster().filter((d) => d.deviceId !== identity.deviceId).length === 0) return false;
  return !getAccountKeyCertSig();
}

export default function GuardianCertBanner() {
  const { t } = useTranslation();
  const [needed, setNeeded] = useState(certNeeded);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  // Der Zustand ändert sich, während die App läuft: ein Kind kommt dazu, ein
  // Zweitgerät wird verknüpft, die Beglaubigung entsteht (oder verfällt bei
  // einer Konto-Schlüssel-Konvergenz). Beide Ereignisse gibt es schon; hier
  // wird nur zugehört, damit der Hinweis von selbst kommt und geht.
  useEffect(() => {
    const handler = () => setNeeded(certNeeded());
    window.addEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, handler);
    window.addEventListener("aregoland-linked-children-updated", handler);
    return () => {
      window.removeEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, handler);
      window.removeEventListener("aregoland-linked-children-updated", handler);
    };
  }, []);

  if (!needed) return null;

  const handleConfirm = async () => {
    setBusy(true);
    setError(false);
    const sig = await ensureAccountKeyCert({ allowTouch: true });
    setBusy(false);
    if (!sig) setError(true); // Touch abgebrochen → Hinweis bleibt, erneut möglich
    setNeeded(certNeeded());
  };

  return (
    <div className="px-3 pt-3">
      <div role="status" aria-live="polite" className="max-w-2xl mx-auto">
        <StatusCard
          tone="warning"
          icon={<ShieldAlert size={20} aria-hidden="true" />}
          title={t("guardianCert.bannerTitle")}
          description={t("guardianCert.bannerBody")}
          action={
            <Button size="sm" variant="warn" onClick={handleConfirm} disabled={busy}>
              {busy
                ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                : <ShieldCheck size={16} aria-hidden="true" />}
              {t("guardianCert.confirmBtn")}
            </Button>
          }
        />
        {error && (
          <NoticeBox tone="danger" className="mt-2">
            <p role="alert">{t("guardianCert.error")}</p>
          </NoticeBox>
        )}
      </div>
    </div>
  );
}
