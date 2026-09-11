/**
 * Der SENDE-RAUM — ein Paar-Raum, den ein Feature nicht selbst herstellen kann
 * (Deckblatt 1661, Schritt E).
 *
 * WOZU. Die Zustell-Tür ({@link delivery-pipeline}) beantwortet die fünf Fragen
 * einer Sendung an EINER Stelle. Solange ein Feature daneben aus einer
 * Geräte-Kennung selbst einen Paar-Raum ableiten und den Bytes-Weg direkt rufen
 * kann, ist die Tür eine BITTE und kein Riegel: sie hält, solange alle sie
 * benutzen, und der Nächste, der sie nicht kennt, geht daran vorbei. Genau diese
 * Bauform hat das Deckblatt eingesammelt — dieselben Menschen haben beides
 * geschrieben, der Unterschied lag nie an der Sorgfalt (**S12**: Schutz wird
 * unmöglich gemacht, nicht verboten).
 *
 * WIE. Die Sende-Wege des {@link P2PManager}, die zu den Zeilen der Tabelle
 * gehören, nehmen keinen `string` mehr, sondern diesen Typ. Er ist zur Laufzeit
 * DERSELBE String — die Marke lebt allein im Übersetzer und kostet kein Byte —,
 * aber es gibt keinen Weg, aus einer beliebigen Kennung einen zu bauen. Wer es
 * versucht, bekommt einen Übersetzungsfehler, keine Prüfung zur Laufzeit und
 * keine Zeile in der Doku. Dieselbe Form, mit der {@link delivery-targets} sein
 * Loch geschlossen hat: nicht ein Schalter, den man richtig stellen muss,
 * sondern ein Modul, dem man das Falsche gar nicht erst sagen kann (**A13**).
 *
 * ES GIBT GENAU ZWEI QUELLEN, und beide sind absichtlich schwer zu verwechseln:
 *
 *  1. **Die Tür.** {@link DeliveryTarget.roomId} trägt die Marke. Ein Ziel
 *     bekommt man nur aus `deliveryTargetsFor`/`deliver` — dort steht die Zeile
 *     der Sorte davor, also die Antwort auf „wer bekommt das".
 *  2. **{@link sendRoomForReplay} — das NACHLIEFERN**, seit 1825d nur noch
 *     über die Nachsende-Tür (`delivery-resend.ts`). Ein Raum, der schon
 *     einmal durch die Tür ging und in einer Warteschlange liegt, wird beim
 *     Verbinden erneut bedient. Das ist keine neue Ziel-Entscheidung, sondern
 *     die Wiederholung einer alten: die Tür hat diesen Raum vorgemerkt
 *     (`park`), der Nachlieferer liest ihn zurück. Ohne diesen Weg müsste
 *     entweder die Warteschlange die Marke mitspeichern (sie überlebt keinen
 *     Neustart — sie ist ein Typ, kein Wert) oder das Nachliefern durch die Tür,
 *     die dann ein zweites Mal auflösen würde und dabei eine ANDERE Menge
 *     liefern könnte als die, für die etwas geparkt wurde.
 *
 * WAS DAS NICHT LEISTET — benannt statt verschwiegen. Der zweite Weg ist ein
 * NAME, kein Riegel: wer `sendRoomForReplay` auf einen frisch abgeleiteten Raum
 * anwendet, kommt durch. Das ist eine Lüge, die dasteht und die man zählen kann
 * (`tests/send-room-riegel.smoke.mjs` nagelt die Aufruf-Stellen fest), aber der
 * Übersetzer fängt sie nicht. Unmöglich wäre sie erst, wenn die
 * Warteschlangen-Module selbst der einzige Erzeuger wären — dann bräuchte jede
 * von ihnen einen Beweis, dass ihr Eintrag wirklich aus einem `park` stammt, und
 * den hat heute keine. Das ist die eine Stelle, die dieser Schritt offen lässt.
 *
 * UND ER GILT NICHT FÜR ALLES. Gebrandet sind die Sende-Wege, die zu einer Zeile
 * in {@link DELIVERY_RULES} gehören. Sendungen ohne Zeile (Kontakt-Anfrage,
 * Verwalter-Bridge, Familien-Belohnung, Aufgaben-Status, Raum-Aufgaben) nehmen
 * weiter einen `string`: ihnen eine Marke zu geben hieße zu behaupten, die Tür
 * beantworte ihre fünf Fragen — und das tut sie nicht, weil niemand sie für sie
 * gemessen hat. Eine geratene Zeile ist schlimmer als keine (**A17**). Wer eine
 * davon durch die Tür schickt, misst ihre Spalten, trägt sie ein und brandet
 * dann ihren Weg mit.
 *
 * WAS DIE MARKE ABDECKT — als Beziehung, nicht als Zahl. **Jede Zeile, deren
 * Zustellung durch die Tür geht, hat einen markierten Weg** — entweder ihren
 * Bytes-Weg am {@link P2PManager} (`send`, `sendFile`, `sendCalendarInvite`,
 * `sendTask…`, `sendGroupText/File/Event` über `perMemberRoomIds`, die sechs
 * Bereichs-Wege, die vier Momente-Wege, `sendGroupCallRing`/`…Cancel`) oder,
 * wo die Zustellung der WECKRUF ist, {@link sendDeliveryWake} — der nimmt ein
 * {@link DeliveryTarget}, sein Raum trägt die Marke also ebenfalls. Das ist der
 * Fall des 1:1-Anrufs: seine Zeile stellt nichts als den Weckruf zu.
 *
 * Gemessen statt gezählt-aus-dem-Kopf: 20 Methoden nehmen `roomId: SendRoom`,
 * drei nehmen `perMemberRoomIds` mit markiertem Raum. Hier steht **keine Zahl
 * der abgedeckten ZEILEN** — sie war beim ersten Schreiben dieses Absatzes schon
 * falsch (»zwölf« neben einer Liste mit dreizehn Einträgen), und zwar aus genau
 * dem Grund, den die Tabelle selbst dokumentiert: eine falsche Aufzählung fällt
 * beim Lesen auf, eine falsche Summe sieht aus wie Ordnung (**A20**, 1661l).
 *
 * DREI STELLEN SIND NICHT ÜBER DIE MARKE ZU, und der Grund je Stück:
 *
 *  1. **`space` (das Haus).** Kein Geräte-Fanout beim Absender, die Sendung geht
 *     über den Server. Zu ist es trotzdem, nur anders: die Tür WIRFT für diese
 *     Zeile, statt still null Ziele zu liefern. Draußen bleiben soll es
 *     (1641v, 1646).
 *  2. **{@link P2PManager.sendCallSignal}.** WebRTC-Transport (Offer, Answer,
 *     Auflegen) — nicht die Zustellung, die die `call`-Zeile beschreibt; deren
 *     Zustellung ist der Weckruf, und der ist markiert (siehe oben). Die Räume
 *     dieser Signale kommen aus dem laufenden Anruf-Zustand, nicht aus einer
 *     Auflösung; sie zu branden hieße, den Anruf-Zustand mitzubranden. Dass der
 *     Transport beim Feature bleibt, ist in Schritt B/N entschieden.
 *  3. **{@link P2PManager.sendGroupCallKey}.** Der Anruf-Schlüssel wird von der
 *     E2EE-Schicht verteilt, die den Erzeuger als RÜCKRUF bekommt und ihn mit
 *     einer Geräte-Kennung aus dem laufenden Anruf ruft — auch beim ANNEHMEN, wo
 *     der Annehmende die Tür nie gefragt hat. Einen markierten Raum dort
 *     hindurchzufädeln ginge nur über einen Nachschlag, und ein Nachschlag, der
 *     im Zweifel nichts findet, wäre ein Riegel, der einen Anruf stumm macht.
 *     Das Klingeln selbst ist markiert; der Schlüssel ist Transport wie (2).
 *
 * Wer eine Sorte dazunimmt, prüft diese drei Stellen und nicht eine Zahl: die
 * Frage lautet „geht die Zustellung dieser Zeile durch die Tür?", und wenn ja,
 * trägt ihr Weg die Marke.
 */

declare const SEND_ROOM_MARKE: unique symbol;

/**
 * Ein Paar-Raum, für den die Zustell-Frage „wer bekommt das" schon beantwortet
 * ist. Zur Laufzeit ein gewöhnlicher `roomId`-String.
 */
export type SendRoom = string & { readonly [SEND_ROOM_MARKE]: true };

/**
 * Ein Raum aus einer WARTESCHLANGE — die Wiederholung einer Zustellung, die
 * schon durch die Tür ging.
 *
 * SEIT 1825d RUFT DAS NUR NOCH EINE STELLE: die Nachsende-Tür
 * (`resendFromQueue` in `delivery-resend.ts`). Warteschlangen-Flush und
 * Delta-Rebuilder bekommen den markierten Raum dort im Rückruf — und die
 * Nachsende-Tür meldet jedes Nachsenden an die Diagnose. Vorher riefen drei
 * Dateien diese Funktion selbst, und ihr Nachsenden ging an der Diagnose
 * vorbei. Dass niemand sonst sie ruft, hält `tests/send-room-riegel.smoke.mjs`.
 *
 * NICHT für eine neue Sendung. Wer hier einen frisch abgeleiteten Raum
 * hineingibt, hat die Tür umgangen und behauptet dabei, es sei eine
 * Wiederholung. Der Übersetzer sieht das nicht — der Name schon.
 */
export function sendRoomForReplay(roomId: string): SendRoom {
  return roomId as SendRoom;
}
