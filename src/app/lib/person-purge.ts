/**
 * Einen Menschen lokal restlos tilgen — die EINE Stelle (Aufgabe 1589).
 *
 * Bis hierher gab es diesen Griff genau einmal, als `purgeContactEverywhere` in
 * `App.tsx`, und er hing am Knopf „Kontakt entfernen". Das Entfernen eines
 * KINDES lief daran vorbei: Verwalter-Cache und Kind-Profil wurden geräumt, die
 * Kontakt-Zeilen blieben liegen. Aras hat genau das gemeldet (Support #122):
 * „ich habe beide Kinder entfernt und die sind bei mir dennoch sichtbar beim
 * erstellen von Gruppen z.B. Auch deren Alte Geräte Sichtbar." Die App hatte
 * „entfernt" gesagt, und es war nicht wahr (**P16**).
 *
 * Und in 1596 noch einmal aus der anderen Ecke: „Ist noch gespeichrt auf Handy
 * aber wird versteckt. Also getrennt aber die Daten sind immer noch da." Das
 * ist **R6** (nur so lange wie nötig) und **S12** (ein Schalter ist kein
 * Schutz) — was weg soll, muss weg sein, nicht ausgeblendet.
 *
 * **Warum eine gemeinsame Datei und nicht ein zweiter Aufräumer.** Zwei Wege,
 * die dasselbe tun sollen, laufen auseinander; der eine lernt einen neuen
 * Speicher dazu, der andere nicht, und der Unterschied fällt erst auf, wenn
 * jemand einen Rest sieht. Ein Speicher, der hier fehlt, fehlt jetzt in beiden
 * Wegen gleichzeitig — das ist der Punkt.
 *
 * **Was hier NICHT passiert:** nichts geht nach draußen, und nichts wird auf
 * einem fremden Gerät gelöscht. Das ist rein lokales Tilgen. Die Lösch-Notiz
 * (`removeContact` → `syncRemove`) reist zu den eigenen Schwester-Geräten,
 * damit der Eintrag dort nicht wieder aufersteht — sie ist ein Tombstone, kein
 * Auftrag an einen Fremden.
 *
 * 3641: **und die eigenen Geräte tilgen mit.** Aras entfernte Kontakte auf dem
 * Handy, der PC zeigte sie weiter — als orange „Unbekannt"-Zeilen. Die
 * Kontakt-Lösch-Notiz kam an, der Kontakt fiel drüben weg; Chat-Zeile, Verlauf
 * und Anruf-Log blieben, denn der Chat-Spiegel kennt kein Löschen. Die Person
 * stand so als Fremde weiter in Menschen. Darum reist das Tilgen selbst als
 * eigene Lösch-Notiz im Topf `person_removed` — NICHT die Kontakt-Notiz: die
 * entsteht auch beim blossen „aus Kontakten entfernen" im Haus (`space`), wo
 * die Unterhaltung bleiben soll.
 */

import { removeContact } from "@/app/auth/contacts";
import { loadIdentity } from "@/app/auth/identity";
import { definePot, registerSyncPot, syncRemove } from "@/app/lib/sync-engine";
import { deleteContactStatus, removePersistedChat, clearChatLocal } from "@/app/lib/chats";
import { forgetClearedHere } from "@/app/lib/chat-removals";
import { removeCallLogEntriesFor, clearCallsSeenFor, loadCallLog } from "@/app/lib/calls";
import { removeContactCategories, removeContactCategoriesLocal } from "@/app/lib/contact-categories";
import { foldWire, gatherPersonInputs, type PersonGathered } from "@/app/lib/person-identity";
import { deriveRoomId } from "@/app/auth/share";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { dropCallGrantsForChildren } from "@/app/lib/contact-grants";
import { forgetCoGuardianConsents } from "@/app/lib/co-guardian-consents";
import { forgetPeerDeviceNames } from "@/app/lib/peer-device-names";
import { forgetDeviceLastSeen } from "@/app/lib/device-last-seen";
import { removeContactRoster } from "@/app/lib/contact-device-rosters";
import { removeSharedContactProfile } from "@/app/lib/shared-contact-profiles";
import { clearGuardianTarget } from "@/app/lib/signal/guardian-targets";

/**
 * Die beiden Verwalter-Töpfe, die je Kind-Kennung ablegen und die bis 1589
 * NIRGENDS geräumt wurden — auch nicht beim Entfernen des Kindes. Sie sind
 * Nutzerdaten über einen Menschen, der nicht mehr da ist (**R6**), und sie
 * halten die alten Kennungen am Leben: `aregoland_child_guardian_settings` und
 * `aregoland_child_visible_spaces` (declared in `guardian-mirror.ts`).
 *
 * Bewusst hier und nicht in `guardian-children.ts`: Diese Datei ist der Ort,
 * an dem „ein Mensch ist weg" vollständig beantwortet wird. Wer einen weiteren
 * kind-bezogenen Topf anlegt, trägt ihn ein — dann räumen ihn beide Wege.
 * 3882d: the clearing runs in the core (card 4, `core/src/cards/people/persons.rs`,
 * an emptied pot goes — a `{}` would look like data); the pots are named there.
 */
export function toepfeRaeumen(ids: Iterable<string>): void {
  peopleAct("persons", { op: "kids", ids: [...ids] });
}

export interface PersonPurgeResult {
  /**
   * Alle Kennungen, die getilgt wurden — die angesprochene und jede weitere
   * Geräte-Kennung desselben Menschen. Der Aufrufer braucht sie für das, was
   * nur er kann (offene Räume trennen, React-Stände auffrischen).
   */
  deviceIds: string[];
}

/**
 * Tilgt einen Menschen lokal: Kontakt (mit Lösch-Notiz), geteilter Status,
 * Chat samt lokalem Verlauf, Anruf-Log, Kategorien — für JEDE Geräte-Kennung
 * dieses Menschen, nicht nur die angesprochene.
 *
 * `zusaetzlicheIds` ist für den Kind-Fall: Der Verwalter kennt die Geräte
 * seines Kindes aus `linked_children` (gleiche `group_id`), und die stehen
 * unter Umständen nicht alle im Personen-Index — ein Gerät, das nie einen
 * Kontakt-Eintrag bekam, faltet der Index nicht mit. Wer sie mitgibt, tilgt
 * auch die.
 *
 * Idempotent: zweimal aufgerufen ist so gut wie einmal. Das ist wichtig, weil
 * beim Entfernen eines Kindes ZWEI Wege laufen — der Knopf und der Server-Push
 * `child_unlinked`, der auch beim auslösenden Gerät ankommt.
 */
export function purgePersonLocally(
  contactId: string,
  opts: { meDeviceId?: string | null; zusaetzlicheIds?: readonly string[] } = {},
): PersonPurgeResult {
  // 1561 nahm hier den VOLLEN Index („gelöscht werden soll genau das, was der
  // Nutzer als EINEN Menschen gesehen hat"). 2943 (E LOW 13): Tilgen ist
  // zerstörend, und der volle Index vereinigt auch BEHAUPTETE Zugehörigkeit —
  // Ben trägt Annas Gerät in seine unbeglaubigte Liste, der Nutzer löscht Ben,
  // und Annas Kontakt, Chat und Verlauf wären mit weg. Darum nur bewiesene
  // Zugehörigkeit. Der Preis: ein Gerät, das nur behauptet dazugehörte, bleibt
  // als eigener Eintrag stehen und lässt sich dort einzeln löschen — ein Rest
  // ist reparierbar, ein fremder gelöschter Verlauf nicht.
  const targets = purgeTargets(contactId, opts.zusaetzlicheIds ?? [], gatherPersonInputs());
  // 3641: the own devices forget this person too (the removal note, see the head).
  runPurgePlan("person", targets, opts.meDeviceId ?? null);

  return { deviceIds: [...targets] };
}

/**
 * The ids a purge takes: the named one, every device of the same person in the
 * PROVEN index, the extra ones, never the empty id (3882d: the core's,
 * `persons.rs`).
 */
export function purgeTargets(contactId: string, extra: readonly string[], gathered: PersonGathered): Set<string> {
  return new Set(peopleAsk<string[]>("persons", {
    q: "targets", id: contactId, extra: [...extra], ...foldWire(gathered),
  }));
}

/**
 * Runs one purge as the core plans it: a person (`person` — the contact, its
 * categories and the removal note first), a dead device the sweep found
 * (`sweep`, `contact-tombstone-prune.ts`) or a sister device's removal note
 * (`sister`). Each clears the same scope of what lives on this device; only
 * the person purge sends anything (the categories and the note).
 */
export function runPurgePlan(mode: "person" | "sweep" | "sister", ids: ReadonlySet<string>, meDeviceId: string | null): void {
  // 4458ad: one scope, the core's (`purge.rs`, `plan`) — the union of the two
  // lists that had drifted apart (4458j); here only what each step calls.
  const set = new Set(ids);
  const steps = peopleAsk<[string, string | null][]>("purge", { q: "plan", mode, ids: [...ids], me: meDeviceId });
  for (const [op, id] of steps) {
    switch (op) {
      case "contact": removeContact(id!, mode === "sweep" ? "sweep" : "purge"); break;
      case "categories": removeContactCategories(id!); break;
      case "categoriesLocal": removeContactCategoriesLocal(id!); break;
      case "note": syncRemove(POT_PERSON_REMOVED, id!); break;
      case "status": deleteContactStatus(id!); break;
      case "chat": removePersistedChat(id!); break;
      case "callLog": removeCallLogEntriesFor(id!); break;
      case "callsSeen": clearCallsSeenFor(id!); break;
      case "pairRoom": clearChatLocal(deriveRoomId(meDeviceId!, id!)); forgetClearedHere(deriveRoomId(meDeviceId!, id!)); break;
      case "roster": removeContactRoster(id!); break;
      case "sharedProfile": removeSharedContactProfile(id!); break;
      case "guardianTarget": clearGuardianTarget(id!); break;
      // 2943: self-given device names and „zuletzt gesehen" are observations about one who is gone (R6).
      case "kids": toepfeRaeumen(set); break;
      case "deviceNames": forgetPeerDeviceNames(set); break;
      case "lastSeen": forgetDeviceLastSeen(set); break;
      // 1707: the contact grants per child; 4616a: a co-guardian yes for a removed child witnesses nothing.
      case "callGrants": dropCallGrantsForChildren((childId) => set.has(childId)); break;
      case "consents": forgetCoGuardianConsents({ drop: set }); break;
      default: throw new Error(`purge: unknown step ${op}`);
    }
  }
}

/**
 * 3641: the removal note of a purged person, between the own devices. The pot
 * carries no entries of its own — only its notes travel. Its state is what
 * this device still holds of a person (a 1:1 chat row, call log lines), each
 * stamped with its latest activity: a note reaching a device that was offline
 * (full state) clears what it covers, and a conversation newer than the
 * removal — the person was added again and wrote — is left standing.
 */
const POT_PERSON_REMOVED = definePot<PersonTrace>("person_removed");

export interface PersonTrace {
  id: string;
  at: string;
}

export function personTraces(): PersonTrace[] {
  // The 1:1 rows are the core's; the call log (its own card's store) is handed in.
  const calls = loadCallLog().map((c) => ({ contactId: c.contactId, timestamp: c.timestamp }));
  return JSON.parse(peopleAsk<string>("persons", { q: "traces", calls: JSON.stringify(calls) })) as PersonTrace[];
}

let personRemovedWired = false;

export function initPersonRemovedSync(): void {
  if (personRemovedWired) return;
  personRemovedWired = true;
  registerSyncPot<PersonTrace>({
    pot: POT_PERSON_REMOVED,
    idOf: (t) => t.id,
    updatedAtOf: (t) => t.at,
    // Never taken over: a trace is this device's own evidence, not data.
    applyUpsert: () => false,
    applyRemove: (id) => {
      const held = personTraces().some((t) => t.id === id);
      // Without a re-broadcast of the categories: the sister that purged sent them itself.
      runPurgePlan("sister", new Set([id]), loadIdentity()?.deviceId ?? null);
      if (held) {
        try { window.dispatchEvent(new CustomEvent("aregoland-contacts-changed")); } catch { /* no window */ }
      }
      return held;
    },
    readState: personTraces,
  });
}
