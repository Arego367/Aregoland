import { useSyncExternalStore } from "react";
import { useTranslation } from "@/i18n/react";
import LiveRegion from "@/app/components/LiveRegion";
import { showCallerName } from "@/app/lib/notif-content";
import { getCallAnnouncement, subscribeCallAnnouncement } from "@/app/lib/call-announcement";

/**
 * Die Ansage des Anruf-Fensters — an der App-Wurzel, damit sie steht, BEVOR ein
 * Anruf beginnt (Card 0.1.64, Deckblatt 1745at). Warum nicht im Fenster selbst:
 * `src/app/lib/call-announcement.ts`. Genau EINMAL in `App.tsx` gerendert,
 * neben dem Anruf-Streifen und AUSSERHALB der Sperr-Abschirmung.
 *
 * **Zwei Rahmen, weil `tone` pro Rahmen fest ist** (Bauform E trägt nicht):
 *
 * - **Eingehend → `assertive`.** Der Mensch hat nichts ausgelöst, und der Anruf
 *   ist weg, wenn er vorbei ist; eine höfliche Ansage wartet, bis die
 *   Sprachausgabe fertig ist, und kann damit hinter dem Klingeln zu spät kommen.
 *   Angesagt wird, WER anruft und WIE — nicht das Möbelstück mit seinen Knöpfen:
 *   dieselbe Wahl wie beim Anruf-Streifen (`IncomingCallBanner`).
 * - **Eigener Anruf im Aufbau → `polite`** (Wählen, Klingeln, Verbindung wird
 *   hergestellt). Den hat der Mensch selbst angestoßen, er erwartet ihn; es ist
 *   eine Auskunft über den Fortgang und keine Absage (0.1.13). Ohne Namen: wen
 *   er anruft, weiß er.
 *
 * Im Gespräch (`active`) sagt dieser Baustein nichts — dort stünde die Dauer, und
 * die änderte sich im Sekundentakt.
 *
 * **S16:** Hinter einer Vollbild-Sperre fällt der Name weg, außer „Anruf: wer
 * anruft" erlaubt ihn — dieselbe Regel wie am Streifen und am Fenster. Hier ist
 * sie Pflicht und nicht Zierde: dieser Baustein liegt außerhalb der Abschirmung,
 * und was er sagt, sagt er auch dem, der das gesperrte Gerät in der Hand hält.
 */
export default function CallAnnouncer({ locked }: { locked: boolean }) {
  const { t } = useTranslation();
  const a = useSyncExternalStore(subscribeCallAnnouncement, getCallAnnouncement, getCallAnnouncement);
  const nameZeigen = !locked || showCallerName();

  const eingehend = a?.callState === "incoming";
  const fortgang =
    a?.callState === "dialing" ? t(a.remoteAcceptPending ? "call.acceptedConnecting" : "call.dialing")
    : a?.callState === "ringing" ? t(a.remoteAcceptPending ? "call.acceptedConnecting" : "call.ringing")
    : a?.callState === "connecting" ? t("call.connecting")
    : null;

  return (
    <>
      <LiveRegion tone="assertive" className="sr-only">
        {eingehend && nameZeigen && a.contactName && <p>{a.contactName}</p>}
        {eingehend && <p>{a.callType === "video" ? t("call.incomingVideo") : t("call.incomingAudio")}</p>}
      </LiveRegion>
      <LiveRegion tone="polite" className="sr-only">
        {fortgang && <p>{fortgang}</p>}
      </LiveRegion>
    </>
  );
}
