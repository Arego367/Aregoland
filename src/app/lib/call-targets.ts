/**
 * Anruf-Ziele über mehrere Geräte — Multi-Device Phase 3 (Aufgabe 506).
 *
 * Heute geht ein 1:1-Anruf an GENAU EINE Pair-Room `sort([meinGerät, kontaktGerät])`
 * — es klingelt nur das eine bekannte (Haupt-)Gerät der Gegenseite. Damit ALLE
 * Geräte des Kontakts klingeln, fächert der Anrufer den Ruf über jede Geräte-ID aus
 * der vom Kontakt geteilten Geräte-Liste auf (Phase 2, {@link contact-device-rosters}):
 * eine eigene Pair-Room — und damit eine eigene WebRTC-Aushandlung — pro Ziel-Gerät.
 *
 * Dieses Modul ist die Grundlage des Fan-outs: es liefert die Ziel-Geräte samt ihrer
 * Pair-Rooms und stellt sicher, dass die Signaling-/P2P-Verbindung zu jedem Ziel-Gerät
 * steht (lazy mesh) — der eigentliche Ruf-Fan-out (first-answer-wins über die Ziele)
 * baut darauf auf.
 *
 * Die Pro-Gerät-Verschlüsselung (ECDH/Signal) macht der bestehende Pair-Room-Apparat
 * im {@link p2p-manager} selbst: jede Ziel-Room handelt ihre eigene geprüfte Session
 * aus. Hier wird daher KEIN Public-Key durchgereicht — nur die Geräte-IDs und ihre
 * Rooms.
 *
 * EISERNE REGEL: Der Server vermittelt nur (Signaling/Presence); die Geräte-Liste
 * stammt P2P vom Kontakt, nichts davon liegt auf dem Server.
 */

import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { buildDeliveryIndex, deliveryContactDevices } from "@/app/lib/delivery-targets";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { getGuardianTargetDeviceIds } from "@/app/lib/signal/guardian-targets";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/** Ein einzelnes Anruf-Ziel: ein Gerät der Gegenseite + die Pair-Room dorthin. */
export interface CallTarget {
  /** Geräte-ID des Ziel-Geräts der Gegenseite. */
  deviceId: string;
  /** Pair-Room `sort([meinGerät, Ziel-Gerät])` — eine WebRTC-Aushandlung je Room. */
  roomId: string;
  /** Hauptgerät-Marker der Gegenseite (aus der geteilten Liste). */
  isMain: boolean;
  /** Das bereits in `contacts` bekannte Gerät (die Pair-Room des offenen Chats). */
  isKnown: boolean;
}

/*
 * 4932d: what rings is the core's (card App part `calltargets`,
 * `core/src/cards/app/call_targets.rs`, card 0 0.134.8): the anchor first
 * — the known device, what the person called, no claim, so it stands in BOTH
 * sets and never falls away —, then its siblings in list order, then the
 * server-resolved live guardian/child devices (635, both sets: they come from
 * the own server, no peer can claim them); each device once, never an empty
 * id or this device, each with its pair room. The lists are other cards'
 * answers; they come with the question.
 */
function targetsAsk(a: Record<string, unknown>): CallTarget[] {
  return JSON.parse(queryCard<string>(CoreCard.App, { calltargets: { q: "collect", a: JSON.stringify(a) } })) as CallTarget[];
}

/**
 * Alle Anruf-Ziele für einen Kontakt: das bereits bekannte (Haupt-)Gerät
 * `contactDeviceId` PLUS die Geräte, die BELEGT zu ihm gehören. Hat der Kontakt
 * (noch) keine beglaubigte Liste geteilt, ist das bekannte Gerät das einzige
 * Ziel und der Fan-out fällt exakt auf das heutige Einzel-Geräte-Verhalten
 * zurück. Dedupe über die Geräte-ID. Das eigene Gerät (`myDeviceId`) wird nie
 * zum Ziel (man ruft sich nicht selbst an).
 *
 * Reihenfolge: das bekannte Gerät zuerst (stabiler Vorrang fürs UI / die
 * Primär-Verbindung), danach die übrigen Geräte in Listen-Reihenfolge.
 *
 * DIE VORGABE IST SEIT 1561 DIE ENGE (**S12**). Diese Funktion speist den
 * ausgehenden Anruf-Fan-out UND — über {@link message-fanout} — jede 1:1-Nachricht
 * und jede Datei. Sie zog ihre Geschwister-Geräte bis 1561 aus zwei behauptbaren
 * Quellen: der rohen Roster-Liste und dem vollen Personen-Index. Gemessen
 * (1561e): ein Angreifer, der sich hineinvereinigt, stand im Ziel — und bekam
 * damit nicht nur den Klingelton, sondern die Nachrichten. Wer den WEITEN Satz
 * wirklich braucht, nimmt {@link resolveAllKnownRooms} und sagt dazu, wofür.
 *
 * 538o („robust für 6 Geräte, alle online") bleibt erhalten, solange die Listen
 * beglaubigt sind: ein Gerät, das seine eigene Liste beim Empfänger gar nicht
 * zustellen kann, kommt weiter über den Beweis der Erstgeräte-Liste herein.
 */
export function resolveCallTargets(myDeviceId: string, contactDeviceId: string): CallTarget[] {
  // Die geteilte Liste dieses Kontakts, aber nur ihr beglaubigter Teil.
  const listed = deliveryContactDevices(contactDeviceId).map((d) => ({ deviceId: d.deviceId, isMain: d.isMain }));
  // 538o: zusätzlich die Geräte der PERSON über alle Listen hinweg — im
  // Beweis-Modus, also ohne die Behauptungen fremder Listen.
  const index = buildDeliveryIndex();
  const person = index.devicesOf(contactDeviceId).map((id) => ({ deviceId: id, isMain: index.isMain(id) }));
  return targetsAsk({ me: myDeviceId, contact: contactDeviceId, wide: false, listed, person, guardians: getGuardianTargetDeviceIds(contactDeviceId) });
}

/**
 * Der WEITE Satz: dieselben Rooms, aber über die Geräte-Listen, wie sie
 * ankommen — Behauptungen eingeschlossen.
 *
 * NICHT ZUM SENDEN. Es bleibt seit 1650 GENAU EINE Frage, für die der weite Satz
 * der richtige ist:
 *
 *  - **Das Aufräumen der Outbox** (Text-Korrektur, Löschen): dort wird eine
 *    wartende Nachricht aus Ziel-Rooms GERÄUMT. Ein Room zu viel zu räumen ist
 *    folgenlos; einen zu wenig nicht — ein vor 1561 eingereihter Eintrag käme
 *    sonst nie mehr weg und liefe beim nächsten Flush als alte Fassung hinaus
 *    (**S15**). Der weite Satz ist hier also nicht geduldet, sondern der
 *    RICHTIGE: gefragt wird „was könnte je hineingeraten sein", nicht „wer darf".
 *
 * DIE ZWEITE FRAGE IST WEG, UND DAS IST DIE KORREKTUR. Bis 1650 stand hier als
 * erster Punkt der Eingangs-Filter der nativen Hülle ({@link native-call-gate}),
 * mit der Begründung „einwärts, hier geht nichts hinaus" und dem ausdrücklichen
 * Zusatz, die Frage habe niemand gemessen (**A17**). Beides ist überholt:
 *
 *  - Es GING etwas hinaus. Der Satz speist über `allowedCallRooms` →
 *    `candidateRooms` die Auflösung eingehender Weckrufe, und deren Ergebnis
 *    geht in `requestDeliveryFrom` → `sendWakeup(…, 'deliver')`. Gefahren vom
 *    Tester (1650e, 57 Prüfungen, echter Signaling-Server): schreibt ein Kontakt
 *    die Kennung eines Unbeteiligten in seine eigene Liste, kommt der
 *    Rück-Weckruf bei diesem Unbeteiligten an; ohne die Behauptung kommt nichts
 *    an.
 *  - Und die Enge ist bezahlbar, anders als 1583e (Tester 1650h, 47 Prüfungen):
 *    der Anker fällt im Core (`call_targets.rs`, `collect`) nie weg, verloren geht nur ein
 *    Zusatz-Gerät ohne beglaubigte Liste.
 *
 * Der Eingang läuft darum seit 1650 über {@link resolveCallTargets}. Wer ihn
 * hierher zurückholt, öffnet den gemessenen Weg wieder.
 */
export function resolveAllKnownRooms(myDeviceId: string, contactDeviceId: string): CallTarget[] {
  // Die rohe Liste, wie sie ankam; was davon zählt, sagt der Core.
  const listed = getContactDevices(contactDeviceId).map((d) => ({ deviceId: d?.deviceId, isMain: d?.isMain }));
  const full = buildPersonIndex({
    provenOnly: false,
    claimsOk: "Eingangs-Filter und Outbox-Aufraeumen: hier geht nichts hinaus (1561)",
  });
  const person = full.devicesOf(contactDeviceId).map((d) => ({ deviceId: d.deviceId, isMain: d.isMain }));
  return targetsAsk({ me: myDeviceId, contact: contactDeviceId, wide: true, listed, person, guardians: getGuardianTargetDeviceIds(contactDeviceId) });
}

/**
 * Stellt sicher, dass die Signaling-/P2P-Verbindung zu jedem Ziel-Gerät steht
 * (lazy mesh) — Voraussetzung dafür, dass ein an die Ziel-Room gesendeter Anruf-Offer
 * dort auch einen Zuhörer findet. `connect` ist idempotent (P2PManager.connect): eine
 * bereits stehende Verbindung bleibt unangetastet, eine fehlende wird aufgebaut.
 */
export function ensureCallTargetsConnected(
  connect: (roomId: string) => void,
  // Nur die Room-Kennung — seit 1661 kommen die Ziele als `DeliveryTarget` aus
  // der Zeile `call`. Beide Formen tragen sie, und mehr braucht es hier nicht.
  targets: Array<{ roomId: string }>,
): void {
  for (const t of targets) connect(t.roomId);
}
