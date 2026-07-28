/**
 * EIN Schalter je Gerät — „behalten" oder „nur Vorschau" (Aufgabe 851, Aras 851ap:
 * „Ja, nur noch ein Schalter. ZU viel Einstellungen will ich nicht.").
 *
 * Vorher stellte der Nutzer dieselbe Frage an ZWEI Stellen: den Wolke-Modus je
 * Gerät (`cloudDeviceMode` storage/mirror) und die Nest-Wahl je BEREICH
 * (`NestPlacement` all/only-this/not-this). Beide beantworten „hält dieses Gerät
 * die großen Sachen?" — nur gegen zwei verschiedene Töpfe (eigene Cloud vs. eigene
 * Geräte). Jetzt gibt es genau EINE Wahl pro Gerät, die beides treibt.
 *
 * WER IST DIE QUELLE: `cloudDeviceMode`. Grund ist keine Geschmacksfrage, sondern
 * die Reichweite — der Wolke-Modus liegt beim Server-Roster und lässt sich für
 * JEDES eigene Gerät setzen (`setCloudDeviceMode(zielGerät, …)`), die Nest-Wahl
 * dagegen nur für das EIGENE (`setOwnPlacement`; ein fremder Eintrag wird beim
 * Abgleich nie überschrieben). Ein Schalter, der nur lokal wirkt, könnte „mein
 * altes Tablet soll nur Vorschauen halten" gar nicht ausdrücken. Darum: der
 * Wolke-Modus ist die Wahl, und JEDES Gerät gleicht seine eigene Nest-Wahl daran
 * an ({@link reconcileOwnPlacements}) — beim Start und wenn die Wahl sich ändert.
 *
 * Die Nest-Karte bleibt dabei unverändert als P2P-Format bestehen: andere Geräte
 * lesen weiter `holderDeviceIds` und wissen, wer hält. Nur der Nutzer stellt sie
 * nicht mehr Bereich für Bereich ein.
 *
 * Die Bereichs-Feinheit (Fotos anders als Dokumente) fällt damit weg — bewusst
 * (851aq): für Kinder und Eltern war sie Ballast, der Standard „alles behalten"
 * trägt. „Nur dieses Gerät" (Privatsphäre) bleibt, aber als zurücktretende
 * Zusatz-Option, nicht als zweiter gleichrangiger Schalter.
 */

import { NEST_AREAS, isByteArea, type NestArea, type NestPlacement, type NestPlacementMap } from "@/app/lib/nest/nest-types";
import type { CloudDeviceMode, LinkedDevice } from "@/app/auth/identity";

/**
 * AUFBAU (wie bei `nest-distribution.ts`): Der obere Teil ist das reine „Gehirn"
 * — nur Rechnung, keine Seiteneffekte, keine schweren Importe, damit die
 * Überführungs-Regeln im Node-Test direkt prüfbar sind (`tests/device-keep-mode.smoke.mjs`).
 * Der untere Teil schreibt; er lädt Identität und Nest-Wahl per dynamischem Import,
 * weil `identity.ts` beim Modul-Laden `window` anfasst.
 */

/** Die EINE Wahl pro Gerät, die der Nutzer sieht. */
export type DeviceKeepMode = "keep" | "preview";

/** Wie die Wahl auf den Wolke-Modus abbildet (1:1). */
export function cloudModeForKeepMode(mode: DeviceKeepMode): CloudDeviceMode {
  return mode === "keep" ? "storage" : "mirror";
}

/**
 * Die Bereichs-Wahlen eines Geräts als Liste (leer, wenn nichts gespeichert ist —
 * dann gilt überall der Standard „alle behalten").
 */
function placementsOf(map: NestPlacementMap, deviceId: string): NestPlacement[] {
  const rec = map[deviceId]?.placements ?? {};
  return NEST_AREAS.map((a) => rec[a]).filter((p): p is NestPlacement => !!p);
}

/**
 * Hält dieses Gerät laut seiner Nest-Wahl noch GROSSE Sachen? `only-this` zählt
 * ausdrücklich als HALTEN (der Inhalt liegt hier, er wandert nur nicht weiter).
 *
 * Nur die BYTE-Bereiche (Fotos/Videos/Dokumente) zählen: „behalten / nur Vorschau"
 * ist die Frage nach den großen Inhalten. Menschen und Alltag stehen auch bei
 * „nur Vorschau" auf `all` (siehe {@link placementForArea}) — zählte man sie mit,
 * läse sich ein auf „nur Vorschau" gestelltes Gerät sofort wieder als „behalten",
 * und der nächste Abgleich machte die Wahl des Nutzers stillschweigend rückgängig.
 */
function nestStillHolds(map: NestPlacementMap, deviceId: string): boolean {
  const rec = map[deviceId]?.placements ?? {};
  const byteAreas = NEST_AREAS.filter(isByteArea);
  // Ein Bereich ohne Eintrag steht auf dem Standard „alle behalten" → hält.
  return byteAreas.some((a) => {
    const p = rec[a];
    return p === undefined || p === "all" || p === "only-this";
  });
}

/**
 * Leitet die EINE Wahl aus dem heutigen Stand beider Achsen ab — die Überführung
 * bestehender Nutzer-Einstellungen (851aq: „niemandem darf still etwas umgeschaltet
 * werden oder verloren gehen; im Zweifel behalten").
 *
 * „nur Vorschau" NUR, wenn BEIDE Achsen schon heute nichts halten. Sobald eine der
 * beiden hält, gewinnt „behalten" — die sichere Seite: sie wirft nie ein lokales
 * Original weg. Der umgekehrte Kurzschluss („eine Achse sagt Vorschau → Vorschau")
 * würde bei einem Gerät mit Nest-Inhalten genau das tun.
 *
 * Preis dieser Richtung, bewusst in Kauf genommen: ein typisches Zweitgerät
 * (Wolke-Modus „Abbild", Nest auf Standard „alle behalten") landet auf „behalten"
 * und hält ab dann auch Wolke-Dateien lokal vor — begrenzt durch das Speicher-Limit
 * und die Räum-Reihenfolge (erst Wolke-Cache, dann Behaltenes).
 */
export function deriveKeepMode(
  explicitMode: CloudDeviceMode | undefined,
  resolvedMode: CloudDeviceMode,
  map: NestPlacementMap,
  deviceId: string,
): DeviceKeepMode {
  // 1) EINE ausdrückliche Wahl des Nutzers entscheidet ALLEIN — die Nest-Karte
  //    redet dann nicht mehr mit. Das ist der Kern: `reconcileOwnPlacements`
  //    SCHREIBT die Nest-Karte aus dieser Wahl. Läse die Wahl sie wieder als
  //    gleichrangige Zweitquelle, überstimmte der selbst geschriebene Zustand den
  //    Nutzer — „nur Vorschau" wäre nie erreichbar (die Wahl spränge sofort auf
  //    „behalten" zurück).
  if (explicitMode === "storage") return "keep";
  if (explicitMode === "mirror") return "preview";

  // 2) Kein ausdrücklicher Wert (Alt-Gerät, nie umgestellt) → ÜBERFÜHRUNG aus dem
  //    heutigen Stand beider Achsen. Nur hier zählt die Nest-Karte mit.
  if (resolvedMode === "storage") return "keep";
  return nestStillHolds(map, deviceId) ? "keep" : "preview";
}

/**
 * Ist für dieses Gerät die Privatsphäre-Option („bleibt nur auf diesem Gerät")
 * gesetzt? Wahr, sobald IRGENDEIN Bereich auf `only-this` steht.
 *
 * Bewusst „irgendein", nicht „alle": Wer heute auch nur einen Bereich als privat
 * markiert hat, soll ihn beim Umbau nicht stillschweigend verlieren — die Option
 * bleibt an, statt Daten ungefragt wieder wandern zu lassen. Das ist bei der
 * Privatsphäre die sichere Richtung (nichts verlässt das Gerät), so wie „behalten"
 * die sichere Richtung beim Speichern ist.
 */
export function derivePrivacyOnly(map: NestPlacementMap, deviceId: string): boolean {
  return placementsOf(map, deviceId).some((p) => p === "only-this");
}

/**
 * Welche Nest-Wahl gehört zu welchem Bereich, wenn Wahl + Privatsphäre feststehen?
 * Reine Rechnung (ohne I/O) — direkt testbar.
 *
 * * Privatsphäre an → ÜBERALL `only-this`: der Inhalt bleibt hier und geht nirgends
 *   hin (genau das setzt das Sende-Gate für Menschen/Alltag auch durch).
 * * sonst „behalten" → überall `all` (halten + für andere Geräte bereitstehen).
 * * sonst „nur Vorschau" → nur die BYTE-Bereiche (Fotos/Videos/Dokumente) auf
 *   `not-this`; Menschen/Alltag bleiben `all`. Grund: „nur Vorschau" meint die
 *   GROSSEN Sachen. Kontakte und Kalender sind winzig, haben gar keine Vorschau und
 *   reisen ohnehin über den normalen Abgleich — sie auf „hält hier nichts" zu
 *   setzen, spart kein Byte und ließe den Sicher-Status fälschlich „kein Gerät hält
 *   das" melden.
 */
export function placementForArea(area: NestArea, mode: DeviceKeepMode, privacyOnly: boolean): NestPlacement {
  if (privacyOnly) return "only-this";
  if (mode === "keep") return "all";
  return isByteArea(area) ? "not-this" : "all";
}

/**
 * Gleicht die Nest-Wahl DIESES Geräts an seine eine Wahl an (Wolke-Modus +
 * Privatsphäre). Schreibt nur, was sich wirklich ändert (`setOwnPlacement` ist bei
 * gleicher Wahl ohnehin ein No-Op, spart aber den LWW-Stempel + die Ansage).
 *
 * Läuft beim App-Start und immer dann, wenn die Wahl sich ändert — auch wenn sie
 * von einem ANDEREN Gerät aus gesetzt wurde (der Wolke-Modus reist über den Server,
 * die Nest-Wahl kann nur dieses Gerät selbst schreiben).
 */
export async function reconcileOwnPlacements(devices: LinkedDevice[]): Promise<void> {
  const { loadIdentity, resolveCloudDeviceMode, setCloudDeviceMode } = await import("@/app/auth/identity");
  const { getNestPlacements, setOwnPlacement } = await import("@/app/lib/nest/nest-placement-sync");
  const identity = loadIdentity();
  if (!identity) return;
  const own = devices.find((d) => d.deviceId === identity.deviceId);
  if (!own) return; // eigenes Gerät (noch) nicht im Roster → nichts umstellen
  const map = getNestPlacements();
  const resolved = resolveCloudDeviceMode(own);
  const mode = deriveKeepMode(own.cloudDeviceMode, resolved, map, identity.deviceId);

  // ÜBERFÜHRUNG EINMAL FESTSCHREIBEN: Hat dieses Gerät noch keine ausdrückliche
  // Wahl und weicht die überführte Wahl vom heutigen Wolke-Standard ab, wird sie
  // in den Roster geschrieben. Sonst zeigte die Oberfläche „Behalten", während der
  // Rest der App weiter den alten `mirror`-Standard sähe — und `media-mirror-reduce`
  // reduzierte auf genau diesem Gerät Chat-/Tagebuch-Originale aufs Spiegelbild.
  // Danach ist der Zustand überall derselbe und stabil.
  if (own.cloudDeviceMode === undefined && cloudModeForKeepMode(mode) !== resolved) {
    try {
      await setCloudDeviceMode(identity.deviceId, cloudModeForKeepMode(mode));
    } catch {
      /* offline — der nächste Start schreibt es fest */
    }
  }

  // Bereits als PRIVAT markierte Bereiche bleiben unangetastet: weder ausbreiten
  // (sonst fielen Kontakte/Kalender still vom Abgleich ab) noch wegnehmen (sonst
  // wanderte etwas, das der Nutzer bewusst hier behalten wollte). Nur der Schalter
  // selbst setzt/löscht sie (`setOwnPrivacyOnly`).
  const current = map[identity.deviceId]?.placements ?? {};
  for (const area of NEST_AREAS) {
    if (current[area] === "only-this") continue;
    setOwnPlacement(area, placementForArea(area, mode, false));
  }
}

/**
 * Setzt die EINE Wahl für ein Gerät (auch für ein fremdes eigenes Gerät): schreibt
 * den Wolke-Modus in den Geräte-Roster. Ist es das EIGENE Gerät, gleicht es die
 * Nest-Wahl gleich mit an; ein fremdes Gerät tut das selbst, sobald es die Änderung
 * sieht ({@link reconcileOwnPlacements}).
 *
 * Gibt die aktualisierte Geräte-Liste zurück (wie `setCloudDeviceMode`).
 */
export async function setDeviceKeepMode(targetDeviceId: string, mode: DeviceKeepMode): Promise<LinkedDevice[]> {
  const { loadIdentity, setCloudDeviceMode } = await import("@/app/auth/identity");
  const devices = await setCloudDeviceMode(targetDeviceId, cloudModeForKeepMode(mode));
  if (loadIdentity()?.deviceId === targetDeviceId) {
    await reconcileOwnPlacements(devices);
  }
  return devices;
}

/**
 * Beim App-Start einmal aufrufen (nach `initNestPlacementSync`). Gleicht die
 * Nest-Wahl dieses Geräts an seine eine Wahl an und hört danach darauf, dass die
 * Wahl sich ändert — auch wenn sie von einem ANDEREN Gerät aus gesetzt wurde.
 *
 * Das ist der Grund, warum es diesen Anschluss überhaupt braucht: der Wolke-Modus
 * reist über den Server-Roster und lässt sich für jedes eigene Gerät setzen, die
 * Nest-Wahl kann aber NUR das Gerät selbst schreiben. Ohne dieses Nachziehen bliebe
 * ein fern-umgestelltes Gerät in seiner alten Nest-Wahl hängen — der Schalter hätte
 * dort nur halb gewirkt.
 *
 * Best effort: scheitert der Roster-Abruf (offline), bleibt alles wie es ist und der
 * nächste Start bzw. die nächste Änderung versucht es erneut.
 */
let keepModeWired = false;

export function initDeviceKeepMode(): void {
  if (typeof window === "undefined" || keepModeWired) return;
  keepModeWired = true;
  const run = async () => {
    try {
      const { listLinkedDevices } = await import("@/app/auth/identity");
      await reconcileOwnPlacements(await listLinkedDevices());
    } catch {
      /* offline / Roster nicht erreichbar — nichts umstellen */
    }
  };
  void run();
  window.addEventListener("aregoland-cloud-device-mode-changed", (e) => {
    // Nur reagieren, wenn es um DIESES Gerät geht — sonst löste jede Änderung an
    // irgendeinem Gerät einen Roster-Abruf samt Schreib-Runde aus.
    const target = (e as CustomEvent<{ targetDeviceId?: string }>).detail?.targetDeviceId;
    if (target && target !== loadOwnDeviceId()) return;
    void run();
  });
}

/** Eigene Geräte-Kennung ohne schweren Import (nur fürs Ereignis-Filtern). */
function loadOwnDeviceId(): string | null {
  try {
    const raw = localStorage.getItem("aregoland_identity");
    return raw ? (JSON.parse(raw) as { deviceId?: string }).deviceId ?? null : null;
  } catch {
    return null;
  }
}

/**
 * Schaltet die Privatsphäre-Option dieses Geräts („bleibt nur auf diesem Gerät") —
 * die einzige Stelle, die `only-this` setzt oder löscht. Wirkt nur lokal: sie sagt,
 * dass von HIER nichts weiterwandert, und das kann kein anderes Gerät für dieses
 * entscheiden. `reconcileOwnPlacements` fasst bereits private Bereiche NICHT an,
 * damit die Wahl weder still ausgeweitet noch still zurückgenommen wird.
 */
export async function setOwnPrivacyOnly(on: boolean): Promise<void> {
  const { loadIdentity, listLinkedDevices, resolveCloudDeviceMode } = await import("@/app/auth/identity");
  const { getNestPlacements, setOwnPlacement } = await import("@/app/lib/nest/nest-placement-sync");
  const identity = loadIdentity();
  if (!identity) return;
  // Frischer Roster (nicht die womöglich veraltete Liste des Bildschirms) — sonst
  // leitete sich der Modus aus einem alten Wolke-Wert ab.
  const devices = await listLinkedDevices();
  const own = devices.find((d) => d.deviceId === identity.deviceId);
  if (!own) return;
  const map = getNestPlacements();
  const mode = deriveKeepMode(own.cloudDeviceMode, resolveCloudDeviceMode(own), map, identity.deviceId);
  for (const area of NEST_AREAS) {
    setOwnPlacement(area, placementForArea(area, mode, on));
  }
}
