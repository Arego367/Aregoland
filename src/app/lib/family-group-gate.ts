/**
 * 882: Die Empfangs-Entscheidung für eine eingehende Familien-Gruppe (11.15) —
 * als REINE Funktion, ohne React/localStorage/Roster-Import (wie
 * `group-message-guard.ts`), damit sie ohne Browser-Umgebung pur testbar ist.
 * Alles Umgebungs-Wissen (bin ich ein Kind, wer sind meine verknüpften Kinder,
 * was hat ein Kind über seine Verwalter gemeldet, welches Gerät spricht für
 * welches Konto) reicht der Aufrufer als Werte/Funktionen herein.
 *
 * Zwei Aufgaben in einer Entscheidung:
 *
 *  1. **Autorität** (unverändert streng): nur ein für MICH berechtigter Ersteller
 *     darf mein Familien-Momente-Publikum setzen. Sonst schöbe ein Fremder mir
 *     eine „Familie" unter, in die meine Familien-Momente fließen.
 *  2. **Warten statt stillem Verwerfen** (882): der Nachweis „der Ersteller ist
 *     Mit-Verwalter eines meiner Kinder" hängt an der vom KIND gesendeten
 *     Verwalter-Liste (`family_round.guardianIds`). Die reist auf einer EIGENEN
 *     Leitung (Kind → Verwalter) und kann NACH der Familien-Gruppe eintreffen.
 *     Traf sie zu spät ein, verwarf der Empfang die Gruppe endgültig: der
 *     Ersteller sendet sie nur beim eigenen App-Start / bei Kinder-Änderung
 *     erneut, der Empfänger fragt nie nach — ein legitimer Mit-Verwalter blieb
 *     ohne Familien-Gruppe (und seit 860b damit ohne Familien-Chat) hängen. Darum
 *     wartet so eine Gruppe im Wartetopf (`family-group.ts`) und wird mit GENAU
 *     DIESER Funktion erneut bewertet, sobald eine Runde eintrifft.
 *  3. **Fragen, wo der Nachweis nie entstehen kann** (882c): ein dauerhaft
 *     offlines/abgewandertes Kind liefert seine Verwalter-Liste nie mehr, und ein
 *     eingeladenes Mitglied ohne eigene Verknüpfung zum Kind (Oma, neuer Partner)
 *     hat gar keine Grundlage dafür. Für die entscheidet der MENSCH — `ask` führt
 *     ins bestehende Zustimmungs-Gate (`share-consent.ts`, 864): „X hat dich in
 *     seine Familie aufgenommen. Annehmen?" Ohne Ja passiert nichts.
 *
 * Die Autorität bleibt in allen Fällen streng: Prüfung 1, 2 und 4 (echter
 * Ersteller-Stand über eine verifizierte Leitung, eigene Mitgliedschaft) sind
 * harte Vorbedingungen. Nur Prüfung 3 — „darf dieser Ersteller MIR eine Familie
 * hinstellen?", ein Spam-Schutz — wird durch die Zustimmung des Menschen ersetzt.
 * Der Ersteller bleibt in jedem Fall die alleinige Autorität seiner Gruppe.
 */

/** Nur Kennung + Rolle zählen — passt auf `FamilyGroupMember`. */
export type FamilyGroupMemberRef = { deviceId: string; role: "guardian" | "child" };

/** Das Nötigste einer Familien-Gruppe für die Entscheidung. */
export type FamilyGroupRef = {
  id: string;
  creatorId: string;
  members: ReadonlyArray<FamilyGroupMemberRef>;
  updatedAt: string;
};

/**
 * `apply`  — übernehmen (LWW/Lösch-Notiz prüft der Speicher selbst).
 * `remove` — ich bin in dieser NEUEREN, autorisierten Fassung kein Mitglied mehr
 *            → lokale Gruppe fallen lassen (ich wurde entfernt).
 * `ask`    — echter Stand seines Erstellers, ich stehe als Mitglied drin, aber der
 *            Nachweis (3) fehlt → den MENSCHEN fragen (Zustimmung beim Teilen).
 * `drop`   — nichts tun (nicht autorisiert oder nichts zu tun).
 */
export type FamilyGroupVerdict = "apply" | "remove" | "ask" | "drop";

/**
 * Das Urteil samt der drei Tatsachen, die der Aufrufer außerhalb der reinen
 * Entscheidung braucht (Wartetopf, offene Abfrage, Entfernung).
 */
export interface FamilyGroupDecision {
  verdict: FamilyGroupVerdict;
  /** Prüfung 1+2: das Paket ist ein echter Stand seines Erstellers. */
  authentic: boolean;
  /** Prüfung 4: ich stehe in DIESER Fassung als Mitglied. */
  iAmMember: boolean;
  /**
   * Kann der fehlende Nachweis (3) überhaupt noch entstehen? Wahr, wenn eines
   * meiner verknüpften Kinder Mitglied ist (dann fehlt genau seine
   * Verwalter-Liste) oder ich ein Kind-Konto bin (dann fehlt mein eigener
   * Verwalter-Eintrag). Steuert allein den WARTETOPF — nicht die Abfrage:
   * gefragt wird immer, weil ein Gerät nicht wissen kann, ob das Kind je wieder
   * online kommt.
   */
  proofPossible: boolean;
}

/**
 * Prüfung (1)+(2) allein: Ist das Paket ein AUTHENTISCHER Stand seines
 * Erstellers — Absender konto-gebunden zum verifizierten Transport-Peer UND
 * Absender IST der Ersteller? Sagt NICHTS darüber, ob der Ersteller für mich
 * berechtigt ist; nur, dass die Aussage wirklich von ihm stammt.
 *
 * Der Aufrufer braucht das getrennt, um einen WARTENDEN Stand zu überholen: ein
 * authentischer neuerer Stand desselben Erstellers macht den wartenden alt —
 * auch der, der mich aus der Gruppe nimmt. Sonst könnte der Wartetopf eine
 * zurückgenommene Mitgliedschaft wiederbeleben (Entfernung muss sitzen).
 */
export function isAuthenticCreatorStatement(args: {
  group: FamilyGroupRef;
  senderDeviceId: string | undefined;
  transportPeer: string | null;
  bound: (claimedId: string, deviceId: string | null) => boolean;
}): boolean {
  const { group, senderDeviceId, transportPeer, bound } = args;
  if (!senderDeviceId || !transportPeer) return false;
  if (!bound(senderDeviceId, transportPeer)) return false;
  const creator = group?.creatorId;
  if (!creator) return false;
  return senderDeviceId === creator || bound(creator, senderDeviceId);
}

export function decideIncomingFamilyGroup(args: {
  /** Die eingegangene Gruppe (Paket-Inhalt). */
  group: FamilyGroupRef;
  /** Lokal bekannte Fassung DERSELBEN Gruppen-Kennung (oder null). */
  localGroup: { creatorId: string; updatedAt: string } | null;
  /** Meine eigene Geräte-Kennung. */
  myDeviceId: string;
  /** Der im Paket behauptete Absender. */
  senderDeviceId: string | undefined;
  /**
   * Aus der Pair-Room aufgelöster, VERIFIZIERTER Peer (null = keine Pair-Room).
   * Beim erneuten Bewerten aus dem Wartetopf reicht der Aufrufer den beim Empfang
   * verifizierten Absender herein — der Transport war damals geprüft, er lässt
   * sich später nur nicht noch einmal live nachweisen.
   */
  transportPeer: string | null;
  /** Bin ich ein Kind-Konto? */
  iAmChild: boolean;
  /** Meine AKTUELLEN Verwalter (nur bei Kind-Konto belegt, `getVerwalter`). */
  myGuardianIds: ReadonlyArray<string>;
  /** Ist `deviceId` eines MEINER verknüpften Kinder (`isMyChild`)? */
  isMyChild: (deviceId: string) => boolean;
  /** Die vom KIND selbst gemeldete Verwalter-Liste (`getFamilyRound(child).guardianIds`). */
  guardiansOfChild: (childId: string) => ReadonlyArray<string>;
  /** Konto-Bindung: spricht `deviceId` für `claimedId` (`isSenderAccountBound`)? */
  bound: (claimedId: string, deviceId: string | null) => boolean;
}): FamilyGroupDecision {
  const { group, senderDeviceId, transportPeer, bound } = args;
  const nothing: FamilyGroupDecision = { verdict: "drop", authentic: false, iAmMember: false, proofPossible: false };
  // (1) Absender konto-gebunden zum verifizierten Transport-Peer (kein Spoofing)
  // UND (2) der Absender IST der Ersteller — nur dessen Autorität verteilt die
  // Gruppe. Beides steckt in `isAuthenticCreatorStatement`.
  if (!isAuthenticCreatorStatement({ group, senderDeviceId, transportPeer, bound })) return nothing;
  const creator = group.creatorId;
  // Fremd-Paket: die Mitglieder-Liste ist absender-kontrolliert und darf auch
  // ganz fehlen — dann gibt es weder Mitgliedschaft noch Nachweis (→ „drop"),
  // statt hier an einer Nicht-Liste zu scheitern.
  const members: ReadonlyArray<FamilyGroupMemberRef> = Array.isArray(group.members) ? group.members : [];

  const sameAccount = (a: string, b: string) => a === b || bound(a, b);
  // (3) Ist der Ersteller AUCH für mich berechtigt?
  //  - mein EIGENES Konto (Zweitgerät-Spiegel), ODER
  //  - ich bin ein Kind und er ist einer meiner AKTUELLEN Verwalter (ein
  //    Ex-Verwalter fällt raus — keine Neu-Injektion nach der Loslösung), ODER
  //  - ich bin ein Verwalter und er ist MIT-VERWALTER eines gemeinsamen Kindes
  //    der Gruppe (bewiesen über die vom Kind gesendete Verwalter-Liste), ODER
  //  - TOFU: ich kenne diese Gruppe schon von DEMSELBEN Ersteller.
  const creatorIsMe = bound(creator, args.myDeviceId);
  const creatorIsMyGuardian = args.iAmChild && args.myGuardianIds.some((g) => sameAccount(g, creator));
  const myChildMembers = members.filter((m) => m.role === "child" && args.isMyChild(m.deviceId));
  const creatorIsCoGuardian = myChildMembers.some((m) =>
    args.guardiansOfChild(m.deviceId).some((g) => sameAccount(g, creator)),
  );
  const knownFromCreator = !!args.localGroup && args.localGroup.creatorId === creator;
  const creatorAllowed = creatorIsMe || creatorIsMyGuardian || creatorIsCoGuardian || knownFromCreator;

  // (4) Ich (ein eigenes Gerät) muss selbst Mitglied sein.
  const iAmMember = members.some((m) => sameAccount(m.deviceId, args.myDeviceId));

  const proofPossible = myChildMembers.length > 0 || args.iAmChild;
  const facts = { authentic: true, iAmMember, proofPossible };

  if (creatorAllowed) {
    if (iAmMember) return { verdict: "apply", ...facts };
    // Nur bei NEUERER Fassung entfernt sie mich — ein stale-Paket nicht.
    const localTs = args.localGroup ? Date.parse(args.localGroup.updatedAt) || 0 : 0;
    const incomingTs = Date.parse(group.updatedAt) || 0;
    return { verdict: args.localGroup && incomingTs > localTs ? "remove" : "drop", ...facts };
  }

  // Nachweis (3) fehlt — aber das Paket ist echt und ich stehe drin. Statt still
  // zu verwerfen, entscheidet der MENSCH: „X hat dich in seine Familie
  // aufgenommen. Annehmen?" (Zustimmung beim Teilen, 864). Das ist derselbe
  // Grundsatz wie überall sonst — jemand stellt dir etwas hin, du entscheidest —
  // und der einzige Weg, der ohne Server-Wissen auskommt.
  //
  // Gefragt wird IMMER, wenn der Nachweis fehlt, nicht nur wenn er unmöglich ist:
  // ein Gerät kann nicht wissen, ob das Kind je wieder online kommt. Kommt der
  // Nachweis doch noch, heilt der Wartetopf still und die offene Frage verschwindet
  // von selbst (`proofPossible` steuert das Warten, nicht die Frage).
  //
  // Prüfung 1, 2 und 4 bleiben harte Vorbedingungen: ohne echten Ersteller-Stand
  // und ohne eigene Mitgliedschaft gibt es gar keine Frage.
  if (!iAmMember) return { verdict: "drop", ...facts };
  return { verdict: "ask", ...facts };
}
