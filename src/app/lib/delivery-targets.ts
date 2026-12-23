/**
 * Empfänger-Auffächerung — die EINE Tür zu „welche Geräte bekommen das hier
 * geschickt" (Aufgabe 1561).
 *
 * DAS PROBLEM. Der volle Personen-Index vereinigt über die BEHAUPTBARE
 * Kontakt-Geräte-Liste, und das ist Absicht: für Anzeige und Zuordnung ist eine
 * falsche Liste ärgerlich, nicht gefährlich (1500 hat ihn dafür Zeile für Zeile
 * so gelassen). An ihm hingen aber auch SENDE-ZIELE. Wer sich hineinvereinigt,
 * wurde damit zum Empfänger — ohne dass an dieser Stelle je eine Berechtigung
 * gefragt wurde. Einwärts fragt seit 1500b jede Prüfstelle den Beweis-Modus;
 * auswärts fragte niemand. Das ist **S13** („hinaus geht nichts über einen
 * Nutzer, egal wer fragt"), nicht S17.
 *
 * GEMESSEN, nicht abgeleitet (Tester, 1561e — echte P-256-Schlüssel, echte
 * Unterschriften, die echten Module, jeder Lauf zweimal mit frischen
 * Schlüsseln). Sechs Sende-Stellen, sechs Verfassungen: in JEDER
 * Angriffs-Verfassung stand der Angreifer im Ziel — Familien-Belohnung,
 * Verwalter-Liste des Kindes, Gruppen-Klingeln, Klingel-Abbruch, Nachliefern
 * des Aufgaben-Pakets, 1:1-Anruf. Mit dem Beweis-Modus ist in jeder Verfassung
 * jede Stelle sauber, und die ehrlichen Geräte bleiben stehen. Beim
 * Gruppen-Anruf blieb es dabei nicht beim Klingeln: die aufgelösten Ziele gehen
 * als `memberDeviceIds` in die Raum-Allowlist des Servers — der Fremde durfte
 * BEITRETEN, bekam über `e2ee.distribute` den Anruf-Schlüssel und sah die ganze
 * Teilnehmer-Liste.
 *
 * WARUM EINE TÜR UND NICHT SECHS RIEGEL. Die Liste der Stellen wuchs beim
 * ersten Nachzählen von vier auf fünf, beim Messen auf sieben — die achte
 * schreibt jemand nächste Woche (**A20**: die dritte Reparatur an derselben
 * Stelle repariert die falsche Sache). Hier steht darum die Bauform statt des
 * Stempels: eine Sende-Seite soll ihre Ziele GAR NICHT ERST aus dem vollen
 * Index holen können. Dieses Modul kennt keinen Schalter — es baut den Index
 * ausschließlich mit `provenOnly`, und es gibt keinen Weg, ihm etwas anderes zu
 * sagen. Dieselbe Form, die {@link space-member-devices} für die Haus-Liste
 * schon beantwortet hat (**A13**).
 *
 * UND SIE SITZT NICHT NUR AM INDEX. Die siebte Stelle, die der Tester gefunden
 * hat, fasste den Index gar nicht an: `resolveCallTargets` las die ROHE
 * Roster-Liste daneben. Gemessen an einem ganz normalen Konto — Mallory
 * schreibt die Kennung eines Unbeteiligten ohne jedes Zertifikat in seine
 * eigene Liste, und der Unbeteiligte stand in den Anruf-Zielen; `provenOnly` am
 * Index änderte daran nichts. Darum geht auch dieser Weg durch diese Tür
 * ({@link getAttestedContactDevices}).
 *
 * DER ANKER BLEIBT IMMER DRIN. Aufgefächert wird nur das, was ein anderer
 * BEHAUPTET hat — die Geräte-ID, an die der Aufrufer sich ohnehin richtet
 * (der Kontakt, das Kind, der Verwalter, das Mitglied), ist keine Behauptung
 * und steht unverändert im Ziel. Was ein Nutzer adressiert hat, wird also nie
 * unadressiert (**P16**); enger wird ausschließlich der Kreis der
 * Geschwister-Geräte, die niemand genannt hat.
 *
 * WAS DIE ENGE KOSTET (**P14**, gemessen 1561e). Ein EHRLICHES Zweitgerät ohne
 * beglaubigte Liste fällt aus dem Ziel — beim Verwalter fängt es der
 * Familien-Verbund (726), beim Gruppen-Bekannten der Gruppen-Beleg (1477); ein
 * normaler Kontakt ohne gemeinsame Gruppe hat keinen Träger. Es heilt, sobald
 * eine beglaubigte Liste ankommt — aber den Neustart überlebt nur das
 * BEWEISMATERIAL, nicht der Schluss daraus (1606m). Der liegt flüchtig in
 * {@link contact-device-rosters} (`provenAttested`, modul-privat, kein Setzer)
 * und wird einmal je Sitzung von `verifyStoredAttestations()` neu gerechnet
 * (App-Start). Bis das gelaufen ist, trägt keine Liste eine Berechtigung — was
 * dieses Startfenster kostet, hat sein eigenes Deckblatt (1624). Was NICHT
 * heilt: eine Gegenseite, die gar keine beglaubigte Liste schickt (834o,
 * 1221k). Der Erreichbarkeits-Preis hat sein eigenes Deckblatt (1562) und wird
 * dort entschieden, nicht hier.
 *
 * Aufgelöst ist die Abwägung nach **P16** + **P14**: eng senden, und ein Ziel,
 * das nicht erreicht wird, nicht als erreicht ausgeben. Auswärts IST das Paket
 * die Sache — wer hineinvereinigt ist, bekommt die Verwalter-Liste eines Kindes
 * oder seinen Taschengeld-Stand. Das ist nicht der Preis, das ist der Schaden.
 */

import { getAccountRoster } from "@/app/lib/account-devices";
import { getAttestedContactDevices } from "@/app/lib/contact-device-rosters";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { bookNeed } from "@/app/lib/delivery-rest-rules";

/**
 * Der Beweis-Index, aber nur mit den Fragen, die eine Sende-Seite stellen darf.
 * Für Heiß-Pfade einmal bauen und mehrfach fragen, statt pro Ziel neu.
 */
export interface DeliveryIndex {
  /**
   * Alle Geräte, an die für DIESE Person gesendet werden darf — die gegebene ID
   * ist immer dabei (sie ist der Anker, keine Behauptung).
   */
  devicesOf(deviceId: string): string[];
  /**
   * Gehören beide Kennungen belegbar zum selben Konto? Für Stellen, die keine
   * Liste brauchen, sondern ein Ja/Nein („darf dieser Peer das noch
   * bekommen?").
   */
  sameAccount(a: string, b: string): boolean;
  /**
   * Hauptgerät-Marker, wie ihn die belegten Listen tragen. Reine Beschriftung
   * (Reihenfolge/Vorrang im UI) — er entscheidet über kein Ziel. Er steht hier,
   * damit ein Aufrufer ihn nicht daneben aus einer BEHAUPTETEN Quelle nachholen
   * muss; genau so kämen die Türen wieder herein, die 1561 zugemacht hat.
   */
  isMain(deviceId: string): boolean;
}

/** Der Index für eine Runde Zustellung. Kennt nur den Beweis-Modus. */
export function buildDeliveryIndex(): DeliveryIndex {
  const proven = buildPersonIndex({ provenOnly: true });
  return {
    // 4454ag: the fan-out and the one-person rule are the core's (card 0 part
    // `delivery`); the person index — who has which devices — is card 4's answer.
    devicesOf(deviceId) {
      if (!deviceId) return [];
      return deliveryAsk<string[]>({ q: "fanOut", anchors: [deviceId], book: { [deviceId]: { devices: proven.devicesOf(deviceId) } } });
    },
    sameAccount(a, b) {
      return deliveryAsk<boolean>({ q: "sameAccount", a: a ?? "", b: b ?? "", personA: a ? proven.personIdOf(a) : "", personB: b ? proven.personIdOf(b) : "" });
    },
    isMain(deviceId) {
      return !!deviceId && proven.isMain(deviceId);
    },
  };
}

/**
 * Die Empfänger-Menge zu mehreren Ankern: jeder Anker selbst plus seine
 * belegten Geschwister-Geräte, ohne `exclude` (üblicherweise das eigene Gerät —
 * man schickt sich nichts selbst).
 *
 * Genau die Form, die die Familien-Belohnung, der Start-Abgleich der
 * Familien-Runde und das Gruppen-Klingeln alle drei von Hand nachbauten. Sie
 * steht hier einmal, damit die vierte Stelle sie nicht ein viertes Mal
 * nachbaut — und dabei den Beweis-Modus vergisst.
 */
export function deliveryFanOut(
  anchorDeviceIds: Iterable<string>,
  opts?: { exclude?: string },
): string[] {
  const anchors = [...anchorDeviceIds].filter((a) => !!a);
  const proven = buildPersonIndex({ provenOnly: true });
  const book = Object.fromEntries(anchors.map((a) => [a, { devices: proven.devicesOf(a) }]));
  return deliveryAsk<string[]>({ q: "fanOut", anchors, exclude: opts?.exclude ?? null, book });
}

/**
 * 6838: the devices of OTHER people among `ids`. A child's round names every
 * guardian, so my own account stands in it too — but my other devices get
 * pocket money and family points through the own-device sync, never as a
 * delivery order that waits for a receipt.
 */
export function othersOnly(ids: readonly string[], myDeviceId: string): string[] {
  const own = new Set([myDeviceId, ...getAccountRoster().map((d) => d.deviceId)]);
  return [...new Set(ids)].filter((id) => !!id && !own.has(id));
}

/**
 * 4454ag: what card 4 answers for the anchors of one delivery — the call
 * targets of each (`anchor-fanout`, through `call-targets.ts`) or each one's
 * person with its proven devices and main flags (`person-devices`) — the
 * `book` the core's fan-out (`targetsFor`) reads.
 */
export function deliveryBook(
  how: string,
  anchors: readonly string[],
  callTargets: (anchor: string) => ReadonlyArray<{ deviceId: string; isMain: boolean; isKnown: boolean }>,
): Record<string, { calls?: unknown[]; devices?: unknown[]; main?: boolean }> {
  const book: Record<string, { calls?: unknown[]; devices?: unknown[]; main?: boolean }> = {};
  // 5987i: which facts the way needs is the core's (`bookNeed`).
  const need = bookNeed(how);
  if (need === "calls") {
    for (const a of anchors) if (a) book[a] = { calls: callTargets(a).map((t) => ({ deviceId: t.deviceId, isMain: t.isMain, isKnown: t.isKnown })) };
  } else if (need === "devices") {
    const proven = buildPersonIndex({ provenOnly: true });
    for (const a of anchors) if (a) book[a] = { devices: proven.devicesOf(a), main: proven.isMain(a) };
  }
  return book;
}

/**
 * Die geteilten Geräte eines Kontakts, soweit sie ihren Beweis mitbringen —
 * der zweite Weg zu einer Auffächerung, der NICHT über den Index läuft
 * (`resolveCallTargets` las hier bis 1561 die rohe Liste).
 *
 * Liefert Kennung + Hauptgerät-Marker, weil die Anruf-Ziele beides brauchen.
 */
export function deliveryContactDevices(
  contactDeviceId: string,
): Array<{ deviceId: string; isMain: boolean }> {
  return getAttestedContactDevices(contactDeviceId)
    .filter((d) => !!d?.deviceId)
    .map((d) => ({ deviceId: d.deviceId, isMain: d.isMain === true }));
}
