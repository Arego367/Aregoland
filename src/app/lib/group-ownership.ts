/**
 * Die Eigentümer-Frage einer Kreis-Gruppe — konto-weit statt geräte-genau
 * (Aufgabe 1450, Card 11.41 im Kreis-Modul).
 *
 * WAS HIER FALSCH WAR. Der Mitglieds-Eintrag trägt eine GERÄTE-Kennung, und
 * `isGroupOwner` verglich sie Zeichen für Zeichen. Wer sein Handy ersetzt, saß
 * danach an einem Gerät, das seine eigene Gruppe nicht mehr als eigene erkannte:
 * kein Umbenennen, kein Aufnehmen, kein Entfernen, keine Gründer-Einstellungen.
 * Gemessen vom Tester (Deckblatt 1450) und von Aras erlebt (1597: Gruppe am
 * Handy angelegt, am PC nicht verwaltbar).
 *
 * Das war ein Ausreißer, keine Entscheidung — unsere Oberfläche war strenger als
 * unser eigenes Protokoll. Der Empfangs-Weg beurteilt Absender-Rechte längst
 * konto-gebunden (`isSenderAccountBound`, 1039g; 4.80), und die Gründer-Bindung
 * aus 1380 hängt am KONTO-Schlüssel, nicht am Gerät (11.35). Ein Umbenennen vom
 * Ersatzgerät hätten alle angenommen — es ließ sich nur nicht abschicken.
 *
 * ZWEI QUELLEN, IN DIESER REIHENFOLGE:
 *
 *  1. **Der Anker in der Kennung** (`isMyBoundGroup`, 11.35). Eine gebundene
 *     Kennung trägt den Fingerabdruck des Gründer-KONTO-Schlüssels. Der liegt
 *     auf jedem Gerät des Kontos, auch auf einem frisch eingerichteten, und
 *     niemand kann sich hineinbehaupten (**S17**). Wo die Kennung ihn hergibt,
 *     ist das die ganze Antwort — die Mitglieder-Liste wird gar nicht gefragt.
 *
 *  2. **Die eigene Geräte-Liste** (`isSenderProvenByActorProof`). Eine alte
 *     Kennung (`group-`, `fg-`) hat keinen Anker; es bleibt der Mitglieds-
 *     Eintrag, verglichen gegen die Geräte MEINES Kontos.
 *
 * WARUM `isSenderProvenByActorProof` UND NICHT `isSenderAccountProven`. Die
 * Zeile hier war GERÄTE-EXAKT, und für genau solche Zeilen steht bei
 * `isSenderAccountProven` eine gemessene Warnung (1477x): über den Personen-
 * Index gelockert trug sich eine Fremde bei einem Dritten wieder als Gründerin
 * einer alten Gruppe ein — der Phantom-Bootstrap aus 1414ay, den 1414bn
 * geschnitten hatte. Ein Index VEREINIGT, was über fremde Leitungen hereinkam;
 * das ist für die Anzeige richtig und als Berechtigung falsch. Die dritte
 * Fassung kommt ohne Index aus: exakte Gleichheit, die eigene Konto-Registry,
 * und ein an die Leitung gebundener Beleg. Keines davon kann eine Gegenseite von
 * außen setzen.
 *
 * WIE WEIT QUELLE 2 TRÄGT — gemessen, nicht angenommen (1450a, gegen 3a031315).
 * Gefragt war: erreicht die Geräte-Liste eines ERSATZgeräts die Kennung des
 * verlorenen Geräts, das es nie getroffen hat?
 *
 *   Registry-Antwort auf dem Ersatzgerät   self=listed, enthält A1: true
 *   getAccountRoster()                     [A2]        erreicht A1: FALSE
 *   loadOwnLinkedDeviceIds() (frisch)      []          erreicht A1: false
 *   loadOwnLinkedDeviceIds() nach Abgleich [A1]        erreicht A1: TRUE
 *   … nachdem A1 aus der Registry raus ist []          erreicht A1: FALSE
 *
 * Daraus zwei Dinge, die man den beiden Quellen nicht ansieht:
 *
 *  • **`getAccountRoster()` taugt hier NICHT.** Die Konto-Geräte-Liste lernt nur
 *    Geräte, die auf dem eigenen Kanal gesprochen haben (`mergeDevice`);
 *    `pruneUnlinked` streicht bloß, es trägt nie ein. Ein nie getroffenes Gerät
 *    steht dort nie. Die konto-weite „ich"-Sicht in `KreisScreen` steht auf
 *    dieser Quelle und beantwortet damit eine andere Frage als die hier.
 *  • **`loadOwnLinkedDeviceIds()` trägt**, weil `seedKnownDevices` die Liste aus
 *    der EUDI-Registry vorbefüllt (483g) — das Henne-Ei-Problem des P2P-Lernens
 *    ist dort gebrochen. Bedingung: der Geräte-Abgleich muss einmal gelaufen
 *    sein, und das alte Gerät muss noch verknüpft sein.
 *
 * RESTFLÄCHE (**P14**): Ist das alte Gerät ABGEMELDET (`/identity/unlink` —
 * genau das, was man mit einem verlorenen Handy tut), fällt es aus der Registry
 * und damit aus der Liste. Bei einer alten Kennung gibt es dann keine zweite
 * Quelle: dieses Gerät kann ehrlich nicht sagen, welcher Mitglieds-Eintrag ich
 * bin. Das wird als {@link GroupOwnership} mit `reason: "device-gone"`
 * zurückgegeben und an der Stelle HINGESCHRIEBEN, an der die Knöpfe fehlen —
 * ein Knopf, der einfach nicht da ist, ist die schlechteste der drei Antworten.
 * Auflösen kann es der Mensch (das alte Gerät wieder verknüpfen) oder der Umzug
 * auf eine gebundene Kennung, der den Anker nachrüstet (11.36).
 */
import { founderAnchorOf, isMyBoundGroup } from "@/app/lib/group-founder-binding";
import { loadGroupMembers, loadGroupMeta, type GroupMember } from "@/app/lib/menschen-group-members";
import { isSenderProvenByActorProof } from "@/app/lib/task-invitations";

/**
 * Die Antwort — und wenn sie nein sagt, WARUM. Der Grund ist nicht Zierat: an
 * ihm hängt, ob die Oberfläche schweigen darf (`someone-else` — die Gruppe
 * gehört jemand anderem, das ist der Normalfall) oder etwas sagen muss
 * (`device-gone` — wir können es nicht beantworten, **P14**).
 */
export type GroupOwnership =
  | { mine: true; via: "anchor" | "devices" }
  | { mine: false; reason: "someone-else" | "device-gone" };

/**
 * Gehört mir einer dieser Mitglieds-Einträge? Die Liste wird ÜBERGEBEN, nicht
 * gelesen: die Antwort unten soll aus EINEM Stand kommen. Zweimal gelesen
 * könnte sich die Liste dazwischen ändern, und dann mischte die Antwort zwei
 * Stände — „ich bin nicht die Gründerin" aus dem einen, „ich stehe gar nicht
 * drin" aus dem anderen, was zusammen nie gegolten hat.
 */
function iAmInList(members: ReadonlyArray<GroupMember>, myDeviceId: string): boolean {
  return members.some(
    (m) => m.deviceId === myDeviceId || isSenderProvenByActorProof(m.deviceId, myDeviceId),
  );
}

/**
 * Bin ich die Gründerin dieser Gruppe? Die eine Stelle, die das beantwortet.
 *
 * `myDeviceId` ist die Kennung DIESES Geräts. Sie wird übergeben statt gelesen,
 * damit die Frage prüfbar bleibt (der Prüflauf stellt beide Geräte nebeneinander)
 * — und weil jeder Aufrufer sie ohnehin schon zur Hand hat.
 */
export async function groupOwnership(
  groupId: string,
  myDeviceId: string,
): Promise<GroupOwnership> {
  if (!groupId || !myDeviceId) return { mine: false, reason: "someone-else" };

  // (1) Gebundene Kennung: der Anker entscheidet allein. Die Mitglieder-Liste
  // wird bewusst NICHT als zweite Quelle danebengestellt — sie ist die
  // schwächere Aussage, und wo eine kryptografische Antwort dasteht, hat eine
  // behauptbare daneben nichts zu suchen (**S17**).
  if (founderAnchorOf(groupId) !== null) {
    return (await isMyBoundGroup(groupId))
      ? { mine: true, via: "anchor" }
      : { mine: false, reason: "someone-else" };
  }

  // (2) Alte Kennung: der Mitglieds-Eintrag, konto-weit gelesen. EINMAL gelesen
  // — beide Fragen unten (bin ich die Gründerin, stehe ich überhaupt drin)
  // müssen denselben Stand meinen.
  const members = loadGroupMembers(groupId);
  const owner = members.find((m) => m.role === "owner");
  if (owner) {
    if (owner.deviceId === myDeviceId) return { mine: true, via: "devices" };
    if (isSenderProvenByActorProof(owner.deviceId, myDeviceId)) return { mine: true, via: "devices" };
  }

  // Nein — aber welches Nein? Finde ich MICH SELBST in dieser Gruppe wieder, ist
  // es der Normalfall: sie gehört jemand anderem, ich bin Mitglied, es fehlt
  // nichts. Finde ich mich nicht, dann steht mein eigener Eintrag hier unter der
  // Kennung eines Geräts, das nicht mehr zu meinem Konto gehört — dann ist nicht
  // bloß offen, wem die Gruppe gehört, sondern wer ich hier überhaupt bin.
  //
  // Die Unterscheidung ist der Grund, warum der Hinweis kein Lärm wird: er
  // erscheint nur, wo die Frage wirklich unbeantwortbar ist, nicht bei jeder
  // Gruppe, die mir nicht gehört (**P13**).
  //
  // Er sagt dabei WENIGER, als man annehmen könnte, und das mit Absicht: dieselbe
  // Lage entsteht auch in der Gruppe eines Kontakts, der ich von meinem alten
  // Gerät aus beigetreten bin. Dort bin ich nach dem Wiederverbinden Mitglied und
  // nicht Gründerin — ein Text, der die Knöpfe verspricht, wäre dann gelogen
  // (**P16**).
  //
  // Eine leere Liste ist kein solcher Fall: dort ist nichts unklar, dort ist
  // nichts da (eine Gruppe ohne Mitglieder hat keine Gründerin, die ich sein
  // könnte).
  //
  // 0.1.78: missing because somebody TOOK ME OUT is the other way to be missing,
  // and there nothing is unclear — the group belongs to someone else and says
  // so in its own sentence (`group-membership-ended.ts`). The list is not read
  // a second time: the condition above already says I am not in it.
  if (members.length > 0 && !iAmInList(members, myDeviceId) && !loadGroupMeta(groupId)?.membershipEndedAt) {
    return { mine: false, reason: "device-gone" };
  }
  return { mine: false, reason: "someone-else" };
}
