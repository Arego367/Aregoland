/**
 * 1536 — DIE EINE STELLE, an der entschieden wird, was in einen Hausstand
 * HEREIN darf. Das Gegenstück zu `syncPayloadForRecipient` (1274), das
 * entscheidet, was hinausgeht.
 *
 * DER BEFUND (gemessen, Schritt C). Ein ankommender `space_sync` wurde
 * angewendet, ohne dass irgendwo gefragt wurde, ob der Absender überhaupt zu
 * diesem Haus gehört. Der Umschlag beglaubigt zwar, WER sendet (`encSender` aus
 * der libsignal-Sitzung, nicht fälschbar) — aber diese Kennung wurde eine Zeile
 * vor dem Merge fallen gelassen, und geglaubt wurde dem Rumpf (**S17**). Ein
 * Fremder mit einer EINSEITIGEN Leitung zum Ziel schrieb sich damit als `guest`
 * in dessen Roster; ab da beantwortete `isSpaceMemberDevice` — die Frage, an der
 * 1274 alles aufhängt — für ihn mit Ja, und er bekam beim nächsten Anklopfen den
 * vollen Hausstand: Stundenplan samt Klarnamen der Lehrkraft, Kind-Zeiten mit
 * Bus-Ankunft, Ferien, die damalige Erbfolge (29 Felder statt der Gast-Antwort;
 * seit 1617 sind es drei weniger — die Erbfolge ist ausgebaut). Der Filter
 * aus 1274 war nicht falsch — er hing nur an einer Angabe, die von außen
 * beschreibbar war.
 *
 * ZWEITE WIRKUNG, größer als die erste: Ohne `removedMembers`-Feld läuft der
 * Merge in den Alt-Sender-Pfad, der die Mitgliederliste ERSETZT statt sie zu
 * vereinigen. Eine einzige Nachricht eines Fremden warf den Gründer aus seinem
 * eigenen Haus, hielt über den Neustart, und danach bekamen die echten
 * Mitglieder nur noch die Gast-Antwort — ein Fremder legte mit einem Paket den
 * Haus-Abgleich still lahm.
 *
 * DER MASSSTAB. Ein Sync ändert meinen Hausstand nur, wenn der BEGLAUBIGTE
 * Absender bei MIR als Mitglied dieses Hauses steht. Alles, woran das hängt,
 * liegt lokal: mein Roster, mein Gründer-Anker, meine eigene Beitritts-Absicht,
 * mein eigener Konto-Schlüssel. Aus dem Paket wird nichts geglaubt.
 *
 * DER ERSTBEZUG ist der harte Fall, und er wird ZUGEMACHT statt aufgemacht: wer
 * ein Haus noch nicht kennt, hat keinen Roster, gegen den er prüfen könnte. Ein
 * Gate, das dafür aufgeht, wäre gar keines. Stattdessen hängt der Erstbezug an
 * zwei Dingen, die ich selbst in der Hand habe:
 *
 *  1. MEINE EIGENE BEITRITTS-ABSICHT — die offene Anfrage, die dieses Gerät
 *     beim Absenden hinterlegt hat (`savePendingRequest`), bzw. der Wunsch, der
 *     beim Kind unter FSK 12 auf die Verwalter-Zustimmung wartet
 *     (`hasSpaceJoinWish`). Genau der Anker, den 1157 schon für die
 *     Beitritts-Zusage benutzt. The intent is bound to the founder that was
 *     asked (`ownJoinFounderId`): only that device or a sibling its own
 *     account key vouches for carries the first sync, and the caller anchors
 *     the founder to it instead of to the body's `founderId`.
 *  2. MEIN EIGENES KONTO IST DRIN — im eingehenden Roster steht ein Mitglied,
 *     dessen konto-signierte Geräte-Liste (1221) MEIN Gerät aufführt und die
 *     gegen MEINEN Konto-Schlüssel aufgeht. Das ist die Verfassung „ich bin auf
 *     einem anderen Gerät längst Mitglied, dieses hier kennt das Haus nur noch
 *     nicht" — der Regelweg, auf dem ein Haus das frisch verknüpfte Zweitgerät
 *     erreicht (der Gründer fächert dorthin auf, `siblingTargetsFor`).
 *     Erfinden kann ein Fremder das nicht: `verifyMemberDevices` verlangt eine
 *     Unterschrift MEINES Konto-Schlüssels über die Liste, und jedes
 *     aufgeführte Gerät belegt seine Konto-Zugehörigkeit selbst.
 *
 * KEIN ABSENDER = KEIN DURCHLASS. Der Klartext-Pfad des Servers
 * (`{type:'space_sync', ...payload}`, wenn ein Aufrufer keinen `enc`-Umschlag
 * mitschickt) hat gar keine Absender-Kennung — nicht einmal eine behauptete.
 * Ein Riegel, der nur `encSender` prüft, ließe diese Tür sperrangelweit offen.
 * Unsere eigene App sendet NIE im Klartext (`sendSpaceSync` bricht ohne
 * libsignal-Sitzung mit `no_session` ab, Grundsatz 366) — der Pfad bedient also
 * niemanden, und fail-closed kostet nichts.
 *
 * STILL ABWEISEN (**S10**). Der Rückgabewert sagt nur diesem Gerät, was es tun
 * soll. Dem Absender geht daraufhin nichts zurück: eine Absage wäre selbst eine
 * Auskunft („dieses Haus gibt es" / „du stehst da nicht drin").
 *
 * WAS ES KOSTET, offen gesagt: Wer legitim beitritt, kann seinen eigenen
 * Beitritt einem Mitglied nicht mehr SELBST mitteilen — für dieses Mitglied ist
 * er ja noch keins. Getragen wird der Beitritt vom Gründer, der ihn annimmt: er
 * schreibt den Neuen in seinen Roster, erhöht die Haus-Version und syncht (der
 * Annahme-Pfad in `use-inbox-listener.ts`); von dort läuft der Neue über den
 * ohnehin fahrenden Abgleich zu allen. Der Union-Merge trägt einen fehlenden
 * Beitritt also weiter — nur eben zwischen Geräten, die einander schon kennen
 * (gemessen, 1536 Schritt C: genau so kam der Sync, der den fehlenden Beitritt
 * rettete). Bleibt der Gründer offline, erfährt ein Mitglied den Neuen später
 * statt sofort; das heilt sich beim nächsten Umlauf von selbst.
 *
 * WAS DER RIEGEL NICHT ANFASST: Der Union-Merge bleibt, wie er ist — er rettet
 * Beitritte und Entfernungen, die dem Empfänger fehlen, und läuft genau deshalb
 * am Versions-Gate vorbei (gemessen, dass er echte Arbeit macht). Hier wird
 * nicht entschieden, WAS gemergt wird, sondern nur, OB ein Absender überhaupt
 * etwas über dieses Haus zu sagen hat.
 */

import { isSpaceMemberDevice, type SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { verifyMemberDevices } from "@/app/lib/space-member-devices";
import { resolveIncomingFounderId, type FounderTransfer } from "@/app/lib/space-role-signature";
import { activeNodeGrant, isNodeId, verifyIncomingNodeGrants, type NodeGrant } from "@/app/lib/node-grant";

/** Warum ein Sync durchgelassen bzw. abgewiesen wurde — für Prüfläufe und Diagnose. */
export type SpaceSyncAdmissionReason =
  /** Der beglaubigte Absender steht als Mitglied (oder als eines seiner Geräte) im lokalen Roster. */
  | "member"
  /** Der beglaubigte Absender ist der lokal verankerte Gründer, auch wenn der Roster ihn gerade nicht führt. */
  | "founder-anchor"
  /**
   * 3301 (U1b): the sender is the founder a hand-over the paket carries leads
   * to from the LOCAL founder — signed by him, with our approval (the same
   * check that makes the founder change itself). A founder who continues
   * under another of his identities sends as the new id before any member
   * knows it.
   */
  | "founder-transfer"
  /**
   * 3510dm: the sender is the house's node holding an active grant of the
   * founder this device knows (or, on a first sync, of the founder it asked;
   * the grant travels in the packet and is checked). It writes as the
   * founder's side.
   */
  | "house-node"
  /** Erstbezug: dieses Gerät hat den Beitritt selbst angestoßen (offene Anfrage / Wunsch beim Verwalter). */
  | "own-join-intent"
  /** Erstbezug: ein Mitglied dieses Hauses ist mein eigenes Konto (geprüfte Geräte-Liste nennt mich). */
  | "own-account-device"
  /** Kein beglaubigter Absender — Klartext-Pfad oder Umschlag ohne Sitzung. */
  | "no-sender"
  /** Haus bekannt, Absender steht nicht darin. */
  | "not-a-member"
  /** Haus unbekannt und kein eigener Anker, der den Erstbezug trüge. */
  | "unknown-space";

export interface SpaceSyncAdmission {
  ok: boolean;
  reason: SpaceSyncAdmissionReason;
  /**
   * Set with `own-join-intent`: the founder this device itself asked. The
   * caller anchors the first sync's founder to it instead of trusting the
   * `founderId` in the body.
   */
  anchoredFounderId?: string;
}

export interface SpaceSyncAdmissionInput {
  spaceId: string;
  /**
   * Die vom Umschlag BEGLAUBIGTE Absender-Kennung (`enc.sender_device_id`,
   * entschlüsselt nur mit passender 1:1-Sitzung). Leer heißt: keine — nicht
   * „unbekannt, nimm den aus dem Rumpf". Aus dem Rumpf kommt hier nie etwas.
   */
  senderDeviceId: string;
  /** Das eigene Gerät. */
  myDeviceId: string;
  /** Der eigene Konto-Schlüssel — der Anker für den Zweitgerät-Erstbezug. */
  myAccountKeyJwk: JsonWebKey | null;
  /** Der LOKALE Stand des Hauses, frisch gelesen. `undefined` = Erstbezug. */
  localSpace: { members?: readonly { deviceId: string; memberDevices?: SpaceMemberDevices }[]; founderId?: string; nodeGrants?: readonly NodeGrant[] } | undefined;
  /** Der Roster AUS DEM PAKET — nur für den Zweitgerät-Beweis, und der wird geprüft. */
  incomingMembers: readonly { deviceId: string; memberDevices?: SpaceMemberDevices }[] | undefined;
  /** Habe ich für dieses Haus selbst einen Beitritt angestoßen? */
  hasOwnJoinIntent: boolean;
  /**
   * The founder this device asked when it sent its own join request — taken
   * from the local request mark (`PendingJoinRequest.gruender_id`) or, for a
   * child's wish, from the server-held answer row. Only a sync from THIS
   * device (or a proven sibling of it) carries a first sync on the join
   * intent; an intent without a known founder carries nothing.
   */
  ownJoinFounderId?: string;
  /**
   * 3510dm: the node grants the packet carries — read only on a first sync
   * from a house node (`house-node`): the grant for that very node, active and
   * signed by the founder this device asked, admits it.
   */
  incomingNodeGrants?: unknown;
  /** 3301 (U1b): the paket's hand-over and chain, and the ones this device holds (the floor). */
  incomingTransfer?: FounderTransfer | null;
  incomingChain?: unknown;
  localTransfer?: FounderTransfer | null;
  localChain?: unknown;
  now?: number;
}

/**
 * Deckel für die Krypto beim Erstbezug. Ein unbekannter Absender kann einen
 * Roster beliebiger Länge schicken; jeder Geräte-Beweis kostet drei
 * Signatur-Prüfungen. Geprüft wird ohnehin nur, was überhaupt gewinnen kann
 * (nennt mein Gerät UND trägt meinen Konto-Schlüssel) — der Deckel ist der
 * Riegel dahinter, damit aus einem Erstbezug keine Rechenlast wird.
 *
 * Er kann keinen ehrlichen Erstbezug verhindern, auch wenn es beim ersten
 * Hinsehen so aussieht: Ein Angreifer, der acht erfundene Beweise VOR den
 * echten schiebt, kann das nur in SEINEM eigenen Paket — das Paket des
 * Gründers ist Ende-zu-Ende versiegelt und für ihn nicht anfassbar. Ein
 * vollgestopftes Paket weist damit nur sich selbst ab. Legitim kann ohnehin nur
 * EIN Mitglied meinen Konto-Schlüssel tragen: ich.
 */
export const MAX_OWN_DEVICE_PROOF_CHECKS = 8;

/** Kanonische Form eines öffentlichen Schlüssels — nur die Felder, die ihn ausmachen. */
function canonicalPublicKey(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return "";
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: (jwk as { x?: string }).x, y: (jwk as { y?: string }).y });
}

export async function admitSpaceSync(input: SpaceSyncAdmissionInput): Promise<SpaceSyncAdmission> {
  const sender = input.senderDeviceId;
  // Kein beglaubigter Absender → nichts ändert sich. Das ist der Klartext-Pfad
  // und der Umschlag ohne Sitzung; beides bedient keinen ehrlichen Sender.
  if (!sender) return { ok: false, reason: "no-sender" };

  const local = input.localSpace;
  if (local) {
    // Der Regelfall: das Haus ist bekannt, also gibt es einen Roster, gegen den
    // geprüft werden kann. `isSpaceMemberDevice` zählt ein Geschwister-Gerät als
    // sein Mitglied (1221) — ein Absender vom PC statt vom Handy prallt nicht ab.
    if (isSpaceMemberDevice(local.members, sender)) return { ok: true, reason: "member" };
    // Der Gründer-Anker daneben: er ist lokal und wird beim Empfang bewusst
    // NICHT roh aus dem Paket übernommen (863). Führt der Roster den Gründer
    // gerade nicht — etwa weil ein Alt-Payload ihn herausersetzt hat —, ist er
    // trotzdem der Letzte, dem dieses Gerät zuhören muss.
    if (local.founderId && local.founderId === sender) return { ok: true, reason: "founder-anchor" };
    // 3510dm: the house's own node with an active grant of the founder this
    // device knows — it writes as the founder's side (its sync over its Olm
    // line, `node-member-line.ts` → `house_sync`).
    if (isNodeId(sender) && local.founderId && activeNodeGrant({ id: input.spaceId, founderId: local.founderId, nodeGrants: local.nodeGrants }, sender)) {
      return { ok: true, reason: "house-node" };
    }
    // 3510gg: … or with a newer grant in the packet, signed by that same
    // founder — the founder paired the node while this device was away, or
    // this device laid the house before the node's grant reached it. Newest
    // per node wins over local and incoming together, so a withdrawal in the
    // packet takes the node's word away as well.
    if (isNodeId(sender) && local.founderId && input.incomingNodeGrants) {
      const fresh = await verifyIncomingNodeGrants({ spaceId: input.spaceId, founderId: local.founderId, local: local.nodeGrants ?? [], incoming: input.incomingNodeGrants, now: input.now });
      const known = Array.isArray(local.nodeGrants) ? local.nodeGrants : [];
      if (fresh.length && activeNodeGrant({ id: input.spaceId, founderId: local.founderId, nodeGrants: [...known, ...fresh] }, sender)) {
        return { ok: true, reason: "house-node" };
      }
    }
    if (local.founderId && (input.incomingTransfer || Array.isArray(input.incomingChain))) {
      const r = await resolveIncomingFounderId({
        spaceId: input.spaceId,
        localFounderId: local.founderId,
        incomingFounderId: sender,
        incomingTransfer: input.incomingTransfer,
        incomingChain: input.incomingChain,
        localTransfer: input.localTransfer,
        localChain: input.localChain,
        now: input.now ?? Date.now(),
      });
      if (r.changed && r.founderId === sender) return { ok: true, reason: "founder-transfer" };
    }
    return { ok: false, reason: "not-a-member" };
  }

  // ── Erstbezug: kein lokaler Stand, also kein Roster zum Prüfen ────────────
  // Zugemacht statt aufgemacht — es zählt nur, was ICH in der Hand habe.
  // The intent only carries a sync from the founder this device asked (or a
  // sibling device the founder's own account key vouches for). Without that
  // binding any stranger who knows the space id could deliver the first sync
  // and plant himself as the founder of this device's copy.
  const askedFounder = input.hasOwnJoinIntent ? (input.ownJoinFounderId ?? "") : "";
  if (askedFounder) {
    if (sender === askedFounder) {
      return { ok: true, reason: "own-join-intent", anchoredFounderId: askedFounder };
    }
    // 3510dm: the first sync from the house's node — its grant, active and
    // signed by the founder this device asked, travels in the packet.
    if (isNodeId(sender)) {
      const grants = await verifyIncomingNodeGrants({ spaceId: input.spaceId, founderId: askedFounder, local: [], incoming: input.incomingNodeGrants, now: input.now });
      if (activeNodeGrant({ id: input.spaceId, founderId: askedFounder, nodeGrants: grants }, sender)) {
        return { ok: true, reason: "house-node", anchoredFounderId: askedFounder };
      }
      return { ok: false, reason: "not-a-member" };
    }
    const founderEntry = (input.incomingMembers ?? []).find(m => m?.deviceId === askedFounder);
    const proof = founderEntry?.memberDevices;
    if (proof && Array.isArray(proof.devices) && proof.devices.some(d => d?.deviceId === sender)
      && await verifyMemberDevices(input.spaceId, askedFounder, proof, input.now)) {
      return { ok: true, reason: "own-join-intent", anchoredFounderId: askedFounder };
    }
  }

  const myAccountKey = canonicalPublicKey(input.myAccountKeyJwk);
  if (input.myDeviceId && myAccountKey) {
    let checks = 0;
    for (const member of input.incomingMembers ?? []) {
      if (checks >= MAX_OWN_DEVICE_PROOF_CHECKS) break;
      const proof = member?.memberDevices;
      if (!proof || !Array.isArray(proof.devices)) continue;
      // Billig vorsortieren: nur ein Beweis, der MEIN Gerät nennt und MEINEN
      // Konto-Schlüssel trägt, kann überhaupt aufgehen. Alles andere kostet
      // keine Krypto.
      if (!proof.devices.some(d => d?.deviceId === input.myDeviceId)) continue;
      if (canonicalPublicKey(proof.accountKeyJwk) !== myAccountKey) continue;
      checks += 1;
      // Und jetzt die volle Kette: die Unterschrift über die Liste muss von
      // meinem Konto-Schlüssel stammen. Die kann ein Fremder nicht leisten.
      if (await verifyMemberDevices(input.spaceId, member.deviceId, proof, input.now)) {
        return { ok: true, reason: "own-account-device" };
      }
    }
  }

  return { ok: false, reason: "unknown-space" };
}
