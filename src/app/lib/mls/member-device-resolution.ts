/**
 * Konto→Geräte-Auflösung für den MLS-Fanout — aus dem Haus-Roster, nicht vom
 * Server (Aufgabe 1253).
 *
 * WAS AUFGELÖST WERDEN MUSS: Ein Mitglied steht mit genau EINER Geräte-ID in
 * `space.members`. Der MLS-Bootstrap muss aber jedes Gerät des Kontos als
 * eigenes Leaf aufnehmen und je ein Welcome dorthin schicken — sonst liest das
 * Zweitgerät eines Mitglieds im Haus nicht mit.
 *
 * WARUM NICHT MEHR DER SERVER: Bis 1253 fragte der Bootstrapper
 * `POST /mls/account-devices` — eine Geräte-ID rein, alle Geschwister raus. Damit
 * beantwortete der Server die Frage „welche Kennungen gehören derselben Person".
 * Eine einzelne Aregoland-ID ist öffentlich (Verzeichnis, Kontakt, QR); ihre
 * GRUPPIERUNG zu einem Konto ist es nicht. Der Ausweis-Riegel aus 1171L war eine
 * Zugriffsregel und kein Schutz — ein Konto entsteht selbst-zertifizierend auf
 * dem Gerät, ein Wegwerf-Konto genügte, und der Endpunkt fragte nie, ob
 * Fragender und Ziel etwas miteinander zu tun haben. S12 verlangt das Gegenteil:
 * Schutz wird unmöglich gemacht, nicht verboten.
 *
 * Dicht zu bekommen wäre er nur gewesen, wenn der Server geprüft hätte, ob beide
 * im selben Haus sind — und genau das weiß er nicht und soll es nicht wissen
 * (S2: die Mitgliedschaft privater Häuser liegt nicht auf dem Server). Ihm dieses
 * Wissen zu geben, um einen Datenschutz-Befund zu schließen, wäre der falsche
 * Weg gewesen.
 *
 * WOHER JETZT: Jedes Mitglied stellt seine Geräte-Liste selbst aus und
 * unterschreibt sie mit seinem Konto-Schlüssel ({@link space-member-devices},
 * 1221). Sie reist im verschlüsselten Haus-Sync mit und wird beim Empfang gegen
 * die Mitglieds-ID als Anker geprüft; was im Roster liegt, ist bereits geprüft
 * (`computeBestMemberDevices` + `applyMemberDevices`, fail-closed). Hier wird
 * darum GELESEN, nicht noch einmal geprüft — auch weil ein Beweis nach dem
 * Ausschluss eines Geräts absichtlich beschnitten im Roster liegt
 * (`narrowMemberDevices`) und seine Unterschrift dann nicht mehr aufgeht. Der
 * Roster ist die Autorität, nicht der einzelne Beweis-Blob.
 *
 * DER UNTERSCHIED, AUF DEN ES ANKOMMT: „hat geantwortet, ich bin allein" und
 * „hat noch nicht geantwortet" sehen im Roster verschieden aus, seit ein
 * Ein-Geräte-Mitglied die LEERE Liste unterschreibt (1253). Ohne diese
 * Unterscheidung wäre jedes Warten unsichtbar (P14) und das Entfernen
 * ausgetretener Geräte nie sicher: ein Leaf, das nicht im Soll-Satz steht, wäre
 * ununterscheidbar von einem, dessen Mitglied nur noch nichts gesagt hat.
 */

import type { SpaceMemberDevices } from "@/app/lib/spaces-domain";

/**
 * So viel von einem Mitglied, wie die Auflösung braucht. Bewusst STRUKTURELL
 * statt `Pick<SpaceMember, …>` — dieselbe Haltung wie in
 * {@link sender-key-distribution}: Aufrufer reichen schlankere eigene Formen
 * durch, und der Sync-Payload trägt sie ohnehin so.
 */
export interface ResolvableMember {
  deviceId: string;
  memberDevices?: Pick<SpaceMemberDevices, "devices"> | { devices?: readonly { deviceId?: string }[] };
}

/** Ergebnis der Auflösung eines Hauses. */
export interface SpaceDeviceResolution {
  /** Jede Geräte-ID, die in diesem Haus ein MLS-Leaf bekommen soll. */
  devices: string[];
  /**
   * Mitglieder, deren Geräte-Auskunft noch fehlt. Ihre weiteren Geräte fehlen
   * darum im Soll-Satz — sie lesen noch nicht mit, und das ist ein
   * WARTEZUSTAND, kein Ergebnis.
   */
  pending: string[];
  /**
   * Haben ALLE Mitglieder geantwortet? Nur dann ist der Soll-Satz vollständig
   * und ein Leaf außerhalb davon wirklich ausgetreten. Solange `false`, wird
   * nichts entfernt (586be bleibt fail-safe: lieber ein Leaf zu lange als ein
   * legitimes Zweitgerät aus dem Haus geworfen).
   */
  complete: boolean;
}

/**
 * Löst die Mitglieder eines Hauses in ihre Geräte auf — rein lokal, ohne einen
 * einzigen Server-Aufruf.
 *
 * Die Mitglieds-ID selbst zählt immer mit: sie steht im Roster, ist also nie
 * unbekannt. Nur die WEITEREN Geräte hängen am Beweis des Mitglieds.
 */
export function resolveSpaceMemberDevices(
  members: readonly (ResolvableMember | null | undefined)[] | undefined,
): SpaceDeviceResolution {
  const devices = new Set<string>();
  const pending: string[] = [];
  for (const m of members ?? []) {
    const memberId = m?.deviceId;
    if (typeof memberId !== "string" || !memberId) continue;
    devices.add(memberId);
    const proof = m?.memberDevices;
    if (!proof || !Array.isArray(proof.devices)) {
      // Kein Beweis = keine Auskunft. NICHT „ist eben allein": genau diese
      // Verwechslung soll die leere, unterschriebene Liste verhindern.
      if (!pending.includes(memberId)) pending.push(memberId);
      continue;
    }
    for (const d of proof.devices) {
      const id = d?.deviceId;
      if (typeof id === "string" && id) devices.add(id);
    }
  }
  return { devices: [...devices], pending, complete: pending.length === 0 };
}

/** Was der Abgleich tun soll — rein gerechnet, ohne MLS und ohne Speicher. */
export interface MlsMembershipPlan {
  /** Geräte, die ein Leaf bekommen sollen und noch keines haben. */
  missing: string[];
  /** Leaves, die aus der Gruppe fliegen sollen (586be, Forward Secrecy). */
  stale: string[];
}

/**
 * Die Entscheidung des Mitgliedschafts-Abgleichs (340c/586be) — als reine
 * Funktion, damit genau sie prüfbar ist und nicht nur ihr Drumherum.
 *
 * Der wichtige Satz steht in der einen Zeile bei `stale`: ENTFERNT WIRD NUR BEI
 * VOLLSTÄNDIGER AUFLÖSUNG. Fehlt auch nur eine Geräte-Liste, ist der Soll-Satz
 * lückenhaft, und ein Leaf außerhalb davon ist ununterscheidbar von einem
 * legitimen Zweitgerät, dessen Beweis nur noch nicht angekommen ist. Es
 * rauszuwerfen schnitte einen echten Menschen vom Haus-Chat ab — und zwar
 * lautlos. Lieber ein Leaf zu lange als das.
 */
export function planMlsMembership(args: {
  myDeviceId: string;
  resolution: SpaceDeviceResolution;
  currentLeaves: readonly string[];
}): MlsMembershipPlan {
  const soll = new Set(args.resolution.devices);
  const ist = new Set(args.currentLeaves);
  return {
    missing: args.resolution.devices.filter(id => id !== args.myDeviceId && !ist.has(id)),
    // 3510cq: a node's leaf goes as soon as the node is no longer in the set
    // (its grant went) — a node id is never a member's second device, so the
    // gap above cannot hide one.
    stale: args.currentLeaves.filter(id => id !== args.myDeviceId && !soll.has(id)
      && (args.resolution.complete || isNodeLeafId(id))),
  };
}

/** 3510cq: a house node's leaf id (the form of `isNodeId`, node-grant.ts — kept here, this file imports nothing). */
export function isNodeLeafId(id: string): boolean {
  return /^node-[A-Za-z0-9_-]{8,64}$/.test(id);
}

/**
 * 3510cq: the house's nodes join the set — each counts as one device, its own
 * leaf. They never make the resolution incomplete: a node has no device list.
 */
export function withHouseNodes(resolution: SpaceDeviceResolution, nodes: readonly string[] | undefined): SpaceDeviceResolution {
  const extra = (nodes ?? []).filter(id => isNodeLeafId(id) && !resolution.devices.includes(id));
  return extra.length ? { ...resolution, devices: [...resolution.devices, ...extra] } : resolution;
}
