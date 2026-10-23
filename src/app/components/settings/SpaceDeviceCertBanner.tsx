/**
 * SpaceDeviceCertBanner — der Grund, warum Häuser noch nicht auf allen eigenen
 * Geräten liegen (Aufgabe 1221o, Card 6.100).
 *
 * Ein Haus reist zu den eigenen Geräten über einen konto-signierten Geräte-Beweis.
 * Der hängt an der Konto-Schlüssel-Beglaubigung ({@link account-key-cert}) — und
 * die kann ein Fingerabdruck-Konto (Passkey; der Android-Keystore signiert seit 3712 still) nicht im
 * Hintergrund erzeugen: jede Signatur des Geräte-Schlüssels verlangt dort einen
 * Touch, und ein Hintergrund-Lauf darf kein Fingerabdruck-Fenster aufreißen.
 *
 * Ohne Beglaubigung passierte bis hierher NICHTS, und zwar lautlos: kein Beweis,
 * kein Sync, keine Meldung. Genau das hat Aras gemeldet („neues Haus erstellt, es
 * ist nicht an PC angekommen") — und genau dagegen steht **P14**: ein „geht
 * nicht" ohne Grund ist keine Antwort. Der Grund steht jetzt dort, wo es nicht
 * ging, bleibt stehen, bis er behoben ist, und sagt, wer ihn auflösen kann — hier
 * der Mensch, mit genau einem Tipp.
 *
 * Zeigt nur, wenn ALLE drei zutreffen: das Konto verlangt pro Signatur einen
 * Touch, es hat überhaupt ein weiteres Gerät (sonst gäbe es nichts zu
 * synchronisieren), und es liegt noch keine Beglaubigung vor. Sonst rendert die
 * Komponente nichts. Software-Konten holen sie beim App-Start still nach
 * (`initSpaceMemberDevices`) und sehen diesen Hinweis nie.
 *
 * EINMALIG, nicht pro Haus: die Beglaubigung gilt fürs ganze Konto. Nach dem Tipp
 * verschwindet der Hinweis, und der Abgleich stellt die Beweise für alle Häuser
 * aus. Gebaut nur aus kanonischen Bausteinen (NoticeBox, Button) aus
 * „0 App Module.md" — Vorbild ist {@link GuardianCertBanner}, das dasselbe für die
 * Verwalter-Linie tut.
 */
import { useState } from "react";
import { ShieldCheck, ShieldAlert, Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import Button from "../Button";
import { loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { ensureAccountKeyCert, getAccountKeyCertSig } from "@/app/lib/account-key-cert";
import { reconcileOwnMemberDevices } from "@/app/lib/space-member-devices-sync";

export default function SpaceDeviceCertBanner() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0); // erzwingt Neu-Auswertung nach dem Beglaubigen
  const [error, setError] = useState(false);

  void tick; // in den Render-Zweig gezogen, damit die Prüfung nach dem Tipp neu läuft
  const identity = loadIdentity();
  const needed =
    !!identity &&
    requiresTouchToSign(identity) &&
    // Nur ein Gerät: es gibt nichts zu synchronisieren, also auch nichts zu
    // erklären. Rein lokal gelesen — kein Server wird dafür gefragt (S2).
    getAccountRoster().filter(d => d.deviceId !== identity.deviceId).length > 0 &&
    !getAccountKeyCertSig();

  const handleConfirm = async () => {
    setBusy(true);
    setError(false);
    const sig = await ensureAccountKeyCert({ allowTouch: true });
    if (sig) {
      // Sofort nachziehen: die Häuser sollen nicht bis zum nächsten App-Start
      // warten, wenn der Mensch gerade bestätigt hat.
      await reconcileOwnMemberDevices({ allowTouch: true }).catch(() => {});
    }
    setBusy(false);
    if (!sig) setError(true); // Touch abgebrochen → Hinweis bleibt, erneut möglich
    setTick((v) => v + 1);
  };

  // Ansage-Bereiche stehen immer da, auch solange nichts fehlt (0.1.64): der
  // Hinweis erscheint gemessen mitten in der Sitzung — hinter `return null` und
  // ganz ohne Live-Region blieb er dabei stumm. Die Absage
  // steht als eigener Bereich DANEBEN, nicht im Hinweis: keine Region in einer Region.
  return (
    <>
      <LiveRegion tone="polite">
        {needed && (
          <NoticeBox tone="warning" icon={<ShieldAlert size={20} aria-hidden="true" />}>
            <p className="text-sm font-medium text-fg">{t("spaceDeviceCert.bannerTitle")}</p>
            <p className="mt-1 leading-relaxed">{t("spaceDeviceCert.bannerBody")}</p>
            <Button variant="warn" onClick={handleConfirm} disabled={busy} block className="mt-3">
              {busy
                ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                : <ShieldCheck size={16} aria-hidden="true" />}
              {t("spaceDeviceCert.confirmBtn")}
            </Button>
          </NoticeBox>
        )}
      </LiveRegion>
      <LiveRegion tone="assertive">
        {needed && error && (
          <NoticeBox tone="danger" className="mt-3"><p>{t("spaceDeviceCert.error")}</p></NoticeBox>
        )}
      </LiveRegion>
    </>
  );
}
