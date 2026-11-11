/**
 * Zustimmungen, die DIESES Verwalter-Gerät zu einem zweiten Verwalter gegeben
 * hat (1752) — das dauerhafte Gedächtnis des Zustimmungs-Wegs (1586).
 *
 * Wozu: Beim Ersetzen eines Kind-Handys reicht der Verwalter die Verwalter-
 * Kennungen des Kindes an das neue Handy weiter, und das macht daraus seinen
 * Anker-Satz (`guardian-witness.ts`). Weitergereicht wird nur, was dieses Gerät
 * selbst bezeugen kann. Einen Mit-Verwalter hat es hier wirklich einmal
 * gesehen: die Bitte trug die Unterschrift des Kindes über genau diese Kennung
 * (`acceptIncomingConsentRequest`), und der Mensch am Gerät hat zugestimmt.
 * Die Zustimmungs-Frage selbst läuft ab (`CHILD_LINK_REQUEST_TTL_MS`) — dieser
 * Merker bleibt.
 *
 * Gemerkt wird NUR ein Ja. Eine Ablehnung bezeugt nichts.
 *
 * Er erlaubt für sich genommen nichts: bezeugt heißt nicht „gilt". Weitergereicht
 * wird eine Kennung erst, wenn der Server sie AUCH als Verwalter nennt.
 *
 * 4456b: the rules (raw read, only a yes, the same pair once, at most 32) run
 * in the core (card 2, part `childConsent`, `core/src/cards/account/child_consent.rs`);
 * this file draws the time and hands in.
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

/** The store the core writes (its key is generated from this declaration). */
export const CO_GUARDIAN_CONSENTS_KEY = localKey("aregoland_co_guardian_consents", {
  stays: "device",
  why: "Was dieses Gerät beim Zustimmen selbst gesehen hat; ein anderes eigenes Gerät hat es nie bezeugt.",
});

export interface CoGuardianConsent {
  /** Das Kind-Gerät, das um Zustimmung gebeten hat. */
  childId: string;
  /** Der Mit-Verwalter, dem dieses Gerät zugestimmt hat. */
  guardianId: string;
  /** Zeitpunkt der Zustimmung (ISO). */
  at: string;
}

/**
 * Eine gegebene Zustimmung merken. `false` = sie liegt NICHT so da (1409m) — die
 * Zustimmung selbst gilt trotzdem; es fehlt dann nur später dieses Zeugnis.
 */
export function rememberCoGuardianConsent(childId: string, guardianId: string): boolean {
  const out = actCard<{ saved: boolean; stored: boolean }>(CoreCard.Account, {
    childConsent: { op: "rememberCoGuardian", child: String(childId ?? ""), guardian: String(guardianId ?? ""), at: new Date().toISOString() },
  });
  return out.saved && out.stored;
}

/** Die Mit-Verwalter, denen dieses Gerät für genau dieses Kind-Gerät zugestimmt hat. */
export function consentedCoGuardianIds(childId: string): string[] {
  return queryCard<string[]>(CoreCard.Account, { childConsent: { q: "coGuardians", child: String(childId ?? "") } });
}

/**
 * 4616a: the yeses of children that left this guardian go (R6) — a yes only
 * ever witnesses for this guardian's own child. `drop`: these children are
 * gone (a purge); `keep`: only these children stay (the linked list a proven
 * server answer gave). Device-only like the store itself; Konto zurücksetzen
 * and the account's end clear it with the whole storage.
 */
export function forgetCoGuardianConsents(opts: { drop?: Iterable<string>; keep?: Iterable<string> }): boolean {
  const out = actCard<{ changed: boolean }>(CoreCard.Account, {
    childConsent: {
      op: "forgetCoGuardianChildren",
      drop: [...(opts.drop ?? [])],
      ...(opts.keep ? { keep: [...opts.keep] } : {}),
    },
  });
  return out.changed;
}
