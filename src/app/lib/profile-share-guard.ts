/**
 * 1187f: Zwei Regeln für den `profile_share`-Empfang — wer darf sprechen, und
 * welche AL-ID darf übernommen werden.
 *
 * Anlass war die AL-ID: sie kam bisher NUR beim Hinzufügen eines Kontakts mit
 * (Koppel-Payload). Kam sie dort nicht mit, blieb sie für immer leer und die
 * Namens-Kaskade endete bei „Unbekannt", obwohl jeder Mensch eine AL-ID hat
 * (Aras: „Wie kann AL ID unbekannt sein? Das dürfte nicht gehen."). Den Server
 * dürfen wir nicht fragen — „welche AL-ID hat diese Geräte-ID?" verriete ihm,
 * wer sich für wen interessiert (S2, Card 1101a). Sie reist deshalb P2P im
 * geteilten Profil mit, wie im Haus-Roster (6.88).
 *
 * Damit wird der Kanal aber erstmals zum Träger einer KENNUNG — und dabei fiel
 * auf, dass er seinen Absender nie geprüft hat. Beide Regeln stehen darum hier,
 * bewusst OHNE React/localStorage/i18n-Import, damit sie pur testbar sind.
 *
 * 5455: both rules run in the core (card 4, part `profileShare`, queries
 * `sender` and `alId`; `core/src/cards/people/profile_share.rs`). The form
 * check stays here (`normalizeAlId`: NFC and the Latin script need Unicode
 * tables the core does not carry).
 */

import { normalizeAlId } from "@/app/auth/identity";
import { peopleAsk } from "@/app/lib/core/people-core";

/**
 * Darf dieses Paket für den behaupteten Absender sprechen?
 *
 * `senderDeviceId` ist ein SELBST-ANSPRUCH im Paket-Body (S17: was ein Aufrufer
 * über sich behauptet, gilt nicht). `transportPeer` ist das aus der
 * verschlüsselten Pair-Room aufgelöste Gegenüber — der Aufrufer holt es per
 * `getPeerIdFromRoomId(roomId, myDeviceId)`. Jedes Gerät sendet sein Profil über
 * seine EIGENE Pair-Room, also muss der behauptete Absender exakt der
 * Transport-Peer sein.
 *
 * Ohne diesen Riegel konnte ein verbundener Kontakt A ein `profile_share` mit
 * `senderDeviceId: B` schicken und damit Namen, Bild, Spitzname und Geburtstag
 * eines ANDEREN Kontakts setzen — und über `deleted: true` sogar dessen Eintrag
 * löschen bzw. ihn als „Gelöschtes Konto" markieren. Die Geräte-Liste auf
 * demselben Kanal macht es seit jeher richtig (`onDeviceRoster` liest den
 * Gegenüber aus der Room-ID und ignoriert das mitgeschickte Feld); derselbe
 * Riegel steht im Gruppen-Empfang (`group-message-guard.ts`, Riegel 1).
 */
export function isProfileShareSenderAuthorized(args: {
  transportPeer?: string | null;
  claimedSender?: string | null;
}): boolean {
  return peopleAsk<boolean>("profileShare", { q: "sender", peer: args.transportPeer ?? null, claimed: args.claimedSender ?? null });
}

/**
 * Welche AL-ID darf aus einem geteilten Profil in den Kontakt übernommen werden?
 * `null` = keine (Wert unbrauchbar, oder er darf den bekannten nicht ablösen).
 *
 * Drei Stufen:
 *
 *   (1) FORM — geprüft über die eine zentrale Prüfung ({@link normalizeAlId}).
 *       Der Wert kommt von außen; ohne Deckel schöbe ein Absender eine
 *       beliebig lange Zeichenkette in den Kontakt-Speicher.
 *   (2) NOCH KEINE BEKANNT — dann zählt sie in JEDEM Alter. Das ist der
 *       gemeldete Fall: irgendetwas Lesbares ist besser als „Unbekannt", und
 *       die AL-ID ist ein stabiler Anker, kein wechselnder Anzeigename. Ein
 *       älteres Paket trägt dieselbe Kennung wie ein neueres.
 *   (3) SCHON EINE BEKANNT — dann nur aus einem NEUEREN Profil (`fresher`, das
 *       Ergebnis der LWW-Prüfung beim Speichern). Sonst könnte ein
 *       zurückgespieltes altes Paket einen Zwangstausch (2.1.19) rückgängig
 *       machen und die abgelöste Nummer zurückholen. Ist die bekannte gleich
 *       der neuen, gibt es nichts zu tun.
 *
 * Was hier NICHT geprüft wird und auch nicht geprüft werden kann: ob die
 * Kennung dem Absender wirklich gehört. Es gibt keine Server-Auskunft dazu (das
 * ist der Punkt), also gilt dieselbe Vertrauensstufe wie für den Namen daneben
 * und wie für die AL-ID aus dem Koppel-Payload: der Kontakt sagt etwas über
 * SICH. Dass er dabei wirklich der Kontakt ist, sichert
 * {@link isProfileShareSenderAuthorized} — ohne den könnte er es über einen
 * anderen sagen, und DAS wäre eine Verwechslung von Menschen.
 */
export function acceptSharedAlId(args: {
  incoming: unknown;
  known?: string | null;
  fresher: boolean;
}): string | null {
  return peopleAsk<string | null>("profileShare", { q: "alId", incoming: normalizeAlId(args.incoming), known: args.known ?? null, fresher: args.fresher });
}
