/**
 * Verwalter verworfen (1725, Karte 0.1.91) — der Vermerk, dass DIESES Gerät
 * einen Verwalter, den der Server nennt, mangels bezeugtem Anker nicht
 * übernommen hat.
 *
 * Ohne ihn kann die Karte „Deine Familie" zwei Zustände nicht auseinanderhalten:
 * „nie einen gehabt" und „einen gehabt, hier nicht bezeugt". Bis 1725 wusste es
 * nur die Entwickler-Konsole (`[834] … verworfen`), und das Kind las „Noch keine
 * Verwalter verknüpft." — das Gegenteil des Wahren (**P14**).
 *
 * Zwei Eingänge in denselben Zustand, beide schreiben hier:
 *  • `auth_ok` (`use-inbox-listener.ts`) — der Server nennt Verwalter, das
 *    Gerät kennt keinen davon als Anker.
 *  • `applyRecoverState` (`auth/identity.ts`) — dieselbe Filterung beim
 *    Wiederherstellen (1628).
 *
 * **Er schaltet nichts frei.** Der Vermerk ist eine Auskunft für die
 * Oberfläche, kein Anker: keine Stelle, die über Verwalter entscheidet, liest
 * ihn als Erlaubnis. Ein fehlender Anker sperrt, er entsperrt nicht.
 *
 * **Gerätelokal.** Er beschreibt, was dieses Gerät nicht bezeugen kann — ein
 * anderes Gerät desselben Kindes kann den Anker haben. Er geht nicht an den
 * Server (**S2**) und nicht an die eigenen Geräte.
 *
 * **Er geht wieder weg, sobald es stimmt:** jede bewiesene Server-Antwort
 * ersetzt ihn ganz (nennt der Server den Verwalter nicht mehr, oder ist er jetzt
 * bezeugt, ist er leer), und ein nachgereichter Anker holt den Verwalter
 * sofort zurück ({@link initGuardianDropRepair} in `guardian-drop.ts`).
 *
 * Bewusst importarm (nur Speicher-Tür und Anker-LESE-Seite): `auth/identity.ts`
 * schreibt hier, und ein Import zurück schlösse den Zyklus.
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { isGuardianAnchored } from "@/app/lib/guardian-anchors-read";

export const GUARDIAN_DROP_NOTE_KEY = localKey("aregoland_guardian_drop_note", {
  stays: "device",
  why: "Was DIESES Gerät nicht bezeugen konnte; ein anderes Gerät desselben Kindes kann den Anker haben.",
});

/** App-weites Signal: der Vermerk hat sich geändert. */
export const GUARDIAN_DROP_NOTE_EVENT = "aregoland-guardian-drop-note-changed";

/** Die verworfenen Verwalter-IDs — leer, wenn nichts vermerkt ist. */
export function loadDroppedGuardians(): string[] {
  // 3900t: the note's store and its rules are the core's (card 2, part `guardianNotes`).
  return queryCard<string[]>(CoreCard.Account, { guardianNotes: { q: "dropped" } });
}

function changed(did: boolean | "clear"): void {
  if (!did) return;
  if (did === "clear") {
    try { localStorage.removeItem(GUARDIAN_DROP_NOTE_KEY); } catch { /* Speicher gesperrt — dann gilt der Vermerk nur, solange er lag */ }
  }
  try { window.dispatchEvent(new Event(GUARDIAN_DROP_NOTE_EVENT)); } catch { /* SSR/Test */ }
}

/**
 * Die Verwalter, die der Server GERADE nennt, gegen den Anker halten und den
 * Vermerk damit ganz ersetzen. Nur aus einer bewiesenen Antwort rufen
 * (`auth_ok` mit `is_child`, `/recover`) — sie ist der Stand, nicht ein Zusatz.
 */
export function noteClaimedGuardians(claimed: readonly unknown[]): void {
  const anchored = claimCandidates(claimed).filter((g) => isGuardianAnchored(g));
  changed(actCard<boolean | "clear">(CoreCard.Account, { guardianNotes: { op: "noteClaimed", claimed, anchored } }));
}

/** The claimed guardians worth asking about: non-empty texts. */
export function claimCandidates(claimed: readonly unknown[]): string[] {
  return queryCard<string[]>(CoreCard.Account, { guardianNotes: { q: "claimCandidates", claimed: [...claimed] } });
}

/** Der Server meldet das Konto nicht (mehr) als Kind — nichts ist verworfen. */
export function clearDroppedGuardians(): void {
  changed(actCard<boolean | "clear">(CoreCard.Account, { guardianNotes: { op: "clearDropped" } }));
}

/** Dieser eine Verwalter ist erledigt — übernommen oder gelöst. */
export function forgetDroppedGuardian(guardianId: string): void {
  changed(actCard<boolean | "clear">(CoreCard.Account, { guardianNotes: { op: "forgetDropped", id: String(guardianId) } }));
}
