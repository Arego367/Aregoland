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
import { founderAnchorOf, isMyBoundGroup, isOwnAnchor, verifyGroupFounderProof } from "@/app/lib/group-founder-binding";
import {
  loadGroupMembers, loadGroupMeta, saveGroupMembers, saveGroupMeta, type GroupMember,
} from "@/app/lib/menschen-group-members";
import { isSenderProvenByActorProof } from "@/app/lib/task-invitations";
import {
  chainExtends, handoverTip, sameHandoverLink, ownerHandoverCanonical, pickDefaultSuccessor, verifyOwnerHandoverChain,
  type GroupOwnerHandover,
} from "@/app/lib/group-owner-handover";
import { getAccountKeyLineage, getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { ensureAccountKeyCert, verifyAccountKeyCertificate } from "@/app/lib/account-key-cert";
import { getAccountRoster } from "@/app/lib/account-devices";
import { kreisDeviceId, kreisIdentity, kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { identitySiblingCerts } from "@/app/lib/identities/identity-account-key";
import { NO_NAME } from "@/app/lib/shareable-name";
import { loadLinkedChildPersons } from "@/app/lib/guardian-children";

/**
 * Die Antwort — und wenn sie nein sagt, WARUM. Der Grund ist nicht Zierat: an
 * ihm hängt, ob die Oberfläche schweigen darf (`someone-else` — die Gruppe
 * gehört jemand anderem, das ist der Normalfall) oder etwas sagen muss
 * (`device-gone` — wir können es nicht beantworten, **P14**).
 */
export type GroupOwnership =
  | { mine: true; via: "anchor" | "devices" | "handover" }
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
  pageDeviceId: string,
): Promise<GroupOwnership> {
  // 3301 (H5c): asked as the group's own identity — in a profile's group the
  // profile's device is „me", whatever the caller holds (it holds the page's).
  const myDeviceId = groupId ? (kreisDeviceId(groupId) ?? "") : pageDeviceId;
  if (!groupId || !myDeviceId) return { mine: false, reason: "someone-else" };

  // (1) Gebundene Kennung: der Anker entscheidet allein. Die Mitglieder-Liste
  // wird bewusst NICHT als zweite Quelle danebengestellt — sie ist die
  // schwächere Aussage, und wo eine kryptografische Antwort dasteht, hat eine
  // behauptbare daneben nichts zu suchen (**S17**).
  if (founderAnchorOf(groupId) !== null) {
    // 2950n: handed over — the end of the checked chain owns the group, the
    // anchor no longer does (the founder left). Same strength as the anchor:
    // every link is a signature the receiver checks itself.
    const chain = await checkedBoundHandover(groupId);
    if (chain) {
      const tip = handoverTip(chain)!;
      return tip === myDeviceId || isSenderProvenByActorProof(tip, myDeviceId)
        ? { mine: true, via: "handover" }
        : { mine: false, reason: "someone-else" };
    }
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

/**
 * 2950e: does the list of this OLD-kind group name an owner who is not me?
 * Then the owner role in my mirror is (at least partly) somebody else's word —
 * a list from the wire that named me owner beside its sender. Such a group is
 * never moved to a bound id under MY account on its own: the move would make
 * me the signed founder of a roster somebody else chose and announce it to
 * everyone on it. A group I founded myself names only me (`createGroup`).
 */
export function namesForeignOwner(groupId: string, myDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.role === "owner" && m.deviceId !== myDeviceId && !isSenderProvenByActorProof(m.deviceId, myDeviceId),
  );
}

// ── 2950n: owner succession ─────────────────────────────────────────────────
//
// Aras 2950n („b"): whoever owns the group and leaves while others stay hands
// it over — to a member she picks, without a pick to the member who has been in
// it longest, adults first. The artefact and its check are in
// `group-owner-handover.ts`; here is what needs the own keys (build) and what
// writes the mirror (adopt), because both answer „who owns the group".

/** The stored chain of a BOUND group, checked again against the anchor — or null. */
async function checkedBoundHandover(groupId: string): Promise<GroupOwnerHandover[] | null> {
  const anchor = founderAnchorOf(groupId);
  const proof = loadGroupMeta(groupId)?.founderProof;
  if (!anchor || !proof?.owner_handover?.length) return null;
  if (!(await verifyGroupFounderProof(proof, groupId))) return null;
  return verifyOwnerHandoverChain(proof.owner_handover, { groupId, anchor, root: proof.founder_member_id, known: proof.owner_handover });
}

/** Is this member entry me (this device, or a proven device of my account)? */
function isMine(deviceId: string, myDeviceId: string): boolean {
  return deviceId === myDeviceId || isSenderProvenByActorProof(deviceId, myDeviceId);
}

/** Members who could take over — everybody in the list who is not me. */
export function successorCandidates(groupId: string, myDeviceId: string): GroupMember[] {
  // 3301 (H5c): „me" is the group's own identity (a profile's entry is not a successor of mine).
  const me = kreisDeviceId(groupId) ?? myDeviceId;
  return loadGroupMembers(groupId).filter((m) => !isMine(m.deviceId, me));
}

/**
 * The successor without a pick: longest in the group (list order on the
 * owner's device), adults first. The only age known about another person is
 * that he is one of MY linked children — every device of each of them counts
 * (`loadLinkedChildPersons`). Rule and reason: `pickDefaultSuccessor`.
 */
export function defaultSuccessor(groupId: string, myDeviceId: string): GroupMember | null {
  const childDevices = new Set(loadLinkedChildPersons().flatMap((c) => c.deviceIds));
  const me = kreisDeviceId(groupId) ?? myDeviceId; // 3301 (H5c), as above
  return pickDefaultSuccessor(loadGroupMembers(groupId), {
    isLeaving: (id) => isMine(id, me),
    isKnownChild: (id) => childDevices.has(id),
  });
}

/**
 * Sign the handover to `successorId` and return the WHOLE chain to send — or
 * null when this device cannot sign it (not the owner, no account key, no
 * certificate of the owner entry's device). Null is said aloud by the caller:
 * leaving without a handover leaves the group without an owner (**P14**).
 *
 * Must run BEFORE the group is torn down (`removeGroupForMe`) — it reads meta
 * and members.
 */
export async function buildOwnerHandover(
  groupId: string,
  _pageDeviceId: string,
  successorId: string,
): Promise<GroupOwnerHandover[] | null> {
  // 3301 (H5c): handed over as the group's own identity, with its account key —
  // never the page's (the caller holds the page's id).
  const myDeviceId = kreisDeviceId(groupId) ?? "";
  if (!myDeviceId) return null;
  const as = myDeviceId;
  const further = kreisIdentityId(groupId);
  const meta = loadGroupMeta(groupId);
  const members = loadGroupMembers(groupId);
  if (!meta || !successorId || isMine(successorId, myDeviceId)) return null;
  if (!members.some((m) => m.deviceId === successorId)) return null;
  const accountKeyJwk = getAccountPublicKeyJwk(as);
  if (!accountKeyJwk) return null;

  const anchor = founderAnchorOf(groupId);
  let prior: GroupOwnerHandover[] = [];
  let fromId = "";
  if (anchor) {
    const chain = await checkedBoundHandover(groupId);
    if (chain) {
      prior = chain;
      fromId = handoverTip(chain)!;
      if (!isMine(fromId, myDeviceId)) return null;
    } else {
      if (!meta.founderProof || !(await isOwnAnchor(anchor, as))) return null;
      fromId = meta.founderProof.founder_member_id;
    }
  } else {
    const owner = members.find((m) => m.role === "owner" && isMine(m.deviceId, myDeviceId));
    if (!owner) return null;
    fromId = owner.deviceId;
    // The chain this device adopted ends at my entry — carry it on, so a
    // member whose mirror still names an earlier owner can follow it.
    if (handoverTip(meta.ownerHandover) === fromId) prior = meta.ownerHandover ?? [];
  }

  const core = {
    group_id: groupId,
    from_member_id: fromId,
    to_member_id: successorId,
    issued_at: Math.max(Date.now(), prior.length ? prior[prior.length - 1].issued_at : 0),
  };
  const anchorRoute = !!anchor && prior.length === 0;
  let route: Partial<GroupOwnerHandover> = {};
  if (anchorRoute) {
    const lineage = getAccountKeyLineage(as);
    route = lineage.length ? { account_key_lineage: lineage } : {};
  } else {
    // The device of my owner entry certified this account key — this device
    // itself, or another of my devices (account roster, as `buildGroupActorProof`).
    const me = kreisIdentity(groupId);
    let identityPublicKeyJwk: JsonWebKey | undefined;
    let cert: string | null | undefined;
    if (me?.deviceId === fromId) {
      identityPublicKeyJwk = me.publicKeyJwk;
      cert = await ensureAccountKeyCert({ allowTouch: false }, as);
    } else if (further) {
      // 3301 (H5c): another device of the profile — its sibling cert.
      const c = identitySiblingCerts(further).find((x) => x.deviceId === fromId);
      identityPublicKeyJwk = c?.publicKeyJwk;
      cert = c?.cert;
    } else {
      const d = getAccountRoster().find((x) => x.deviceId === fromId);
      identityPublicKeyJwk = d?.publicKeyJwk;
      cert = d?.accountKeyCert;
    }
    if (!identityPublicKeyJwk || !cert) return null;
    // Checked before it goes out — a link every receiver rejects is worse than none.
    if (!(await verifyAccountKeyCertificate({
      deviceId: fromId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert: cert,
    }))) return null;
    route = { from_identity_public_key_jwk: identityPublicKeyJwk, from_account_key_cert: cert };
  }
  const sig = await signWithAccountKey(ownerHandoverCanonical(core), as);
  if (!sig) return null;
  return [...prior, { v: 1, ...core, account_key_jwk: accountKeyJwk, ...route, sig }];
}

/**
 * Take a handover chain in (the `left` of the leaving owner carries it) — the
 * one writer of the succession on the receiving side. Checked first:
 *  - bound id: from the founder (anchor) to its end, against the stored, checked
 *    founder proof;
 *  - old kind: from the owner MY mirror names, link by link.
 * Then the end of the chain becomes `owner` in my mirror and everybody else
 * `member`; the chain is stored (bound: on the founder proof, so it travels on
 * to members who join later; old kind: `ownerHandover`). A chain that is not
 * longer than the one here changes nothing. Returns whether it was adopted.
 */
export async function adoptOwnerHandover(groupId: string, raw: unknown): Promise<boolean> {
  const meta = loadGroupMeta(groupId);
  if (!meta) return false;
  const members = loadGroupMembers(groupId);
  const anchor = founderAnchorOf(groupId);
  let tip: string | null;
  if (anchor) {
    const proof = meta.founderProof;
    if (!proof || !(await verifyGroupFounderProof(proof, groupId))) return false;
    const here = proof.owner_handover ?? [];
    const chain = await verifyOwnerHandoverChain(raw, { groupId, anchor, root: proof.founder_member_id, known: here });
    if (!chain || chain.length <= here.length || !chainExtends(chain, here)) return false;
    saveGroupMeta({ ...meta, founderProof: { ...proof, owner_handover: chain } });
    tip = handoverTip(chain);
  } else {
    const owners = new Set(members.filter((m) => m.role === "owner").map((m) => m.deviceId));
    const suffix = await verifyOwnerHandoverChain(raw, { groupId, anchor: null, isRoot: (id) => owners.has(id) });
    if (!suffix) return false;
    const here = meta.ownerHandover ?? [];
    // A suffix starts at the owner my mirror names, so every link in it must be
    // news. A link already stored here is a replay of a past handover: after
    // A→B→A, the old [A→B] again starts at the owner and would roll it back.
    if (suffix.some((l) => here.some((h) => sameHandoverLink(h, l)))) return false;
    saveGroupMeta({ ...meta, ownerHandover: [...here, ...suffix] });
    tip = handoverTip(suffix);
  }
  if (!tip) return true;
  const next = members.map((m) => ({ ...m, role: m.deviceId === tip ? "owner" as const : "member" as const }));
  // 2950x: the successor may not be in THIS roster yet (taken in while my copy
  // of that news is still on its way). Demoting everybody would leave the group
  // without an owner — for good in an old-kind group, whose chain checks start
  // from the owner the mirror names. The signed chain names the successor, so
  // the entry goes in as owner; its name follows with the member list
  // (`addGroupMember` keeps the role and takes the name).
  if (!next.some((m) => m.deviceId === tip)) next.push({ deviceId: tip, displayName: NO_NAME, role: "owner" });
  saveGroupMembers(groupId, next);
  return true;
}
