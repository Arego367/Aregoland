/**
 * Aregoland — DIE EINE TÜR: „Ist dieses Gerät noch Mitglied dieses Hauses?"
 *
 * Ein Rauswurf ist eine Entscheidung des Hauses (P11). Solange er nur dafür
 * sorgt, dass ein EHRLICHER Client aufhört zu senden, ist er ein Schalter und
 * kein Riegel (S12) — ein umgebauter Client schreibt weiter, und die
 * verbliebenen Mitglieder zeigen es an. Dieses Modul beantwortet die eine Frage,
 * an der sich das entscheidet, und zwar für JEDEN Weg, auf dem etwas von einem
 * anderen Gerät hereinkommt: Kanal-Nachricht, Raum-Aufgabe, alles Künftige.
 *
 * WARUM EIN MODUL UND NICHT JE WEG EINE ZEILE: Bis hierher stand die Frage
 * zweimal verschieden im Baum — im Kanal-Empfang als Rollen-Prüfung auf einem
 * Mitglieder-Stand, der beim Öffnen des Kanals eingefroren wurde, und im
 * Aufgaben-Empfang gar nicht (dort prüfte `acceptedForSpace`, ob ICH noch
 * Mitglied bin, nie ob der ABSENDER es ist). Zwei Wege, dieselbe fehlende
 * Frage; beim dritten hätte sie wieder gefehlt. Jetzt gibt es eine Stelle, die
 * sie stellt, und jede neue Empfangs-Art ruft sie auf, statt sie nachzubauen.
 *
 * IMMER FRISCH, NIE AUS EINEM SCHNAPPSCHUSS. Der Mitglieder-Stand wird bei
 * JEDER Frage aus dem Speicher gelesen. Genau daran scheiterte der Kanal-Weg:
 * seine Mitglieder-Liste stammte aus der Closure des Kanal-Öffnens, und die
 * frischt sich nicht auf — wer rausgeworfen wurde, WÄHREND der Kanal offen war,
 * kam bis zum nächsten Öffnen weiter durch.
 *
 * KEIN SERVER-HEBEL (S11). Gelesen wird ausschließlich der lokale Haus-Stand,
 * den dieses Gerät selbst geprüft hat (Roster-Merge mit Tombstones). Der Server
 * sagt hier nichts, und niemand kann diese Tür von außen aufhalten.
 *
 * WAS ES NICHT IST: Das ist die MITGLIEDS-Frage, nicht die Rollen-Frage. Ob ein
 * Mitglied einen bestimmten Kanal lesen oder beschreiben darf, entscheiden
 * weiterhin `canSeeChannel`/`canWriteChannel` an ihren Stellen. Hier steht die
 * gröbere, davor liegende Frage — wer gar nicht mehr dazugehört, kommt an der
 * Rollen-Frage nie an.
 */

import { houseGate, houseText as T } from "@/app/lib/core/house-core";

/**
 * 4010d: the door is the core's (`core/src/cards/house/gate.rs`, card 6 6.141
 * part 3d). It keeps its index against the RAW TEXT of `aregoland_spaces`, not
 * against an event: the house state is written at fifteen-odd places and not
 * each announces it — a cache an event must clear would be the bolt one forgets
 * at the next writer. A changed text builds it anew; unreadable state is „no
 * house known".
 */

/** Nur für Prüfläufe: den Zwischenspeicher vergessen — der Kern liest ihn an der Rohform, er kann nicht veralten. */
export function resetSpaceMemberGateCache(): void {
  /* nothing to forget: the core compares the raw text on every question */
}

/**
 * Die Frage. `true` heißt: dieses Gerät gehört im aktuell gespeicherten Stand
 * zu diesem Haus — als Mitglied, als Gründer oder als Geschwister-Gerät eines
 * Mitglieds (1221: ein Mensch schreibt vom PC statt vom Handy und ist derselbe).
 *
 * Ein unbekanntes Haus ergibt `false`. Das ist kein Sonderfall, sondern die
 * ehrliche Antwort: über ein Haus, das dieses Gerät nicht kennt, kann es keine
 * Mitgliedschaft feststellen — und Nicht-Wissen ist ein Nein (S10).
 */
export function isSpaceMemberDevice(
  spaceId: string | null | undefined,
  deviceId: string | null | undefined,
): boolean {
  return houseGate("isSpaceMemberDevice", { spaceId: T(spaceId), deviceId: T(deviceId) });
}

/**
 * Welches Haus besitzt diesen Kanal? `null` heißt: keins von denen, die dieses
 * Gerät kennt.
 */
export function spaceIdOfChannel(channelId: string | null | undefined): string | null {
  return houseGate("spaceIdOfChannel", { channelId: T(channelId) });
}

/**
 * Liegt für dieses Gerät ein Entfernungs-Grabstein vor (`Space.removedMembers`)?
 * Das ist der BELEG einer Entfernung — im Unterschied zum blossen Fehlen im
 * Roster ([[6.23]]). Ein Re-Beitritt raeumt den Grabstein ab
 * (`clearRemovedMember`), er zeigt also immer auf den JETZIGEN Stand.
 */
export function isRemovedFromSpace(
  spaceId: string | null | undefined,
  deviceId: string | null | undefined,
): boolean {
  return houseGate("isRemovedFromSpace", { spaceId: T(spaceId), deviceId: T(deviceId) });
}

/**
 * Das Urteil für einen KANAL — die Form, die der Empfang braucht.
 *
 *  * `"member"`   — der Absender gehört zum Haus dieses Kanals.
 *  * `"removed"`  — er gehört nicht dazu, und ein Grabstein BELEGT die
 *                   Entfernung. Das ist der Rausgeworfene.
 *  * `"unknown"`  — er gehört nicht dazu, aber nichts belegt eine Entfernung.
 *  * `"no-space"` — kein bekanntes Haus besitzt diesen Kanal.
 *
 * WARUM `removed` UND `unknown` GETRENNT SIND, obwohl beide „kein Mitglied"
 * heissen: Fürs ANNEHMEN sind sie dasselbe — beide sind ein Nein, denn
 * Nicht-Wissen ist ein Nein (**S10**), und dabei bleibt es. Fürs WEGWERFEN von
 * Schlüsselmaterial sind sie es NICHT.
 *
 * `unknown` heisst nämlich auch: „mein Roster ist noch nicht so weit". Genau
 * das kommt vor und ist kein Fehler — ein frisch beigetretenes Mitglied und
 * ein frisch verknüpftes Geschwister-Gerät ([[6.100]]) verteilen ihren
 * Sender-Schlüssel, sobald SIE den Kanal öffnen, und der Beweis ihrer
 * Zugehörigkeit reist auf einem anderen Weg als der Schlüssel. Trifft der
 * Schlüssel zuerst ein und würde er dabei WEGGEWORFEN, wäre er dauerhaft weg:
 * nachgereicht wird er erst, wenn der Absender den Kanal das nächste Mal
 * öffnet. Aus einem gelösten Wettlauf würde so ein neuer.
 *
 * Der Riegel leidet darunter nicht. Unmöglich wird das Mitlesen durch das
 * VERWEIGERN, nicht durch das Wegwerfen — und verweigert wird bei `removed`
 * wie bei `unknown`. Das Wegwerfen ist das Aufräumen dahinter (**R6**), und
 * das hängt sich an den Beleg statt an eine Vermutung.
 *
 * `"no-space"` ist AUSDRÜCKLICH kein Nein. Zwei Fälle liegen darin, und in
 * beiden gibt es keine Mitgliedschaft, die etwas entscheiden könnte:
 *
 *  1. Ein Gruppen-Anruf (`call:group:<id>`). Der lebt nicht in einem Haus und
 *     hat seinen eigenen Teilnehmer-Kreis; ein Nein hier bräche jeden
 *     Gruppen-Anruf, ohne irgendetwas zu schützen.
 *  2. Ein Haus, das dieses Gerät gar nicht (mehr) hat. Dann bin ich selbst
 *     nicht darin, habe dort keinen Kanal offen und nichts zu entschlüsseln —
 *     es gibt niemanden, den ein Nein hier schützen würde.
 *
 * Wer einen neuen Kanal-Typ ANLEGT, der zu einem Haus gehört, muss ihn im
 * Haus-Stand führen — sonst landet er hier in `"no-space"` und ist ungeschützt.
 */
export type ChannelSenderVerdict = "member" | "removed" | "unknown" | "no-space";

export function judgeChannelSender(
  channelId: string | null | undefined,
  senderDeviceId: string | null | undefined,
): ChannelSenderVerdict {
  return houseGate("judgeChannelSender", { channelId: T(channelId), senderDeviceId: T(senderDeviceId) });
}

/**
 * Der Aufrufer-freundliche Name für „kein Mitglied dieses Hauses" — `removed`
 * ODER `unknown`. Wer ANNIMMT, fragt das hier; wer WEGWIRFT, fragt nach
 * `"removed"`. Die Unterscheidung steht damit an EINER Stelle, statt sich an
 * jeder Aufrufstelle als String-Vergleich zu wiederholen (und dort beim
 * nächsten neuen Urteilswert falsch zu werden).
 */
export function channelSenderIsOutsider(verdict: ChannelSenderVerdict): boolean {
  return houseGate("channelSenderIsOutsider", { verdict: T(verdict) });
}
