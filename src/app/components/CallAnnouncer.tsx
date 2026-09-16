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
 * Im Gespräch (`active`) sagt dieser Baustein zum Einzelanruf nichts — dort
 * stünde die Dauer, und die änderte sich im Sekundentakt.
 *
 * **Gruppenanruf → `polite`, im höflichen Rahmen** (1745ay): Beitreten, im Anruf,
 * Verlassen. Den Beitritt hat der Mensch selbst ausgelöst, er erwartet ihn und
 * weiß, wohin — Fortgang, keine Absage. Anders als beim Einzelanruf sagt er
 * einmal „du bist im Anruf": der Beitritt kann dauern oder scheitern, und wer
 * nicht auf den Schirm sieht, erführe sonst nicht, ob er geklappt hat. Mit dem
 * Gruppennamen, weil ein Gruppenanruf aus mehreren Häusern kommen kann — unter
 * demselben Sperr-Riegel wie ein Personenname. Ein EINGEHENDER Gruppenanruf
 * läuft über den Anruf-Streifen (`IncomingCallBanner`), nicht hier.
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

  const einzel = a?.kind === "direct" ? a : null;
  const gruppe = a?.kind === "group" ? a : null;

  const eingehend = einzel?.callState === "incoming";
  const fortgang =
    einzel?.callState === "dialing" ? t(einzel.remoteAcceptPending ? "call.acceptedConnecting" : "call.dialing")
    : einzel?.callState === "ringing" ? t(einzel.remoteAcceptPending ? "call.acceptedConnecting" : "call.ringing")
    : einzel?.callState === "connecting" ? t("call.connecting")
    : gruppe?.groupState === "joining" ? t("spaceCall.joining")
    : gruppe?.groupState === "active" ? t("spaceCall.joined")
    : gruppe?.groupState === "leaving" ? t("spaceCall.leaving")
    : null;

  return (
    <>
      <LiveRegion tone="assertive" className="sr-only">
        {eingehend && nameZeigen && einzel.contactName && <p>{einzel.contactName}</p>}
        {eingehend && <p>{einzel.callType === "video" ? t("call.incomingVideo") : t("call.incomingAudio")}</p>}
      </LiveRegion>
      <LiveRegion tone="polite" className="sr-only">
        {fortgang && gruppe && nameZeigen && gruppe.groupName && <p>{gruppe.groupName}</p>}
        {fortgang && <p>{fortgang}</p>}
      </LiveRegion>
    </>
  );
}
