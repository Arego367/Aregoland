/**
 * Aregoland — Verwalter-Rechte-Merker des Gründers (Aufgabe 418y, Delegation
 * Teil 2 / Schritt 4 von 4, Card 6.74 / 10.7).
 *
 * Der Server ist blind (Aras-Linie 418): er führt KEINE Rechte-/Rollen-Liste.
 * Welche Rollen der Gründer auf „darf verwalten" (`manage`) gestellt hat, ist
 * deshalb SEINE eigene Notiz — sie lebt lokal beim Gründer, nicht am Server. Die
 * echte Durchsetzung steckt allein im signierten Berechtigungs-Nachweis
 * (`space-cloud-delegation.ts`, Schritt 1), den jedes berechtigte Gerät bei der
 * Aktion vorlegt.
 *
 * Wozu der Merker:
 *  - Den Verwalter-Dialog mit der zuletzt gewählten Rollen-Auswahl vorbelegen.
 *  - Wissen, WEN bei der automatischen Erneuerung (Ablauf-Modell, Aras 418u) und
 *    bei Mitglieder-Beitritt erneut zu bedienen ist — damit das Recht bestehen
 *    bleibt, solange die Rolle im Merker steht. Entfernt der Gründer die Rolle,
 *    wird nicht mehr erneuert → der Nachweis läuft nach ≤ TTL ab (= „entziehen").
 *
 * Bewusst KEIN Schlüssel-/Signatur-Material — nur die Klartext-Auswahl (Rollen-
 * Namen, zuletzt bediente Geräte-IDs) plus die Ablauf-Zeit der letzten Ausgabe.
 * localStorage genügt; geht der Merker verloren (anderes Gerät, Neuinstallation),
 * bleiben bereits ausgestellte Nachweise gültig bis zu ihrem Ablauf — der Dialog
 * startet dann nur ohne Vorbelegung, und ohne Merker wird nicht mehr erneuert.
 */

import { localKeyFamily } from "@/app/lib/local-store";
import { actCard, queryCardOr, CoreCard } from "@/app/lib/core/app-core";

export interface DelegationPolicy {
  /** Rollen-Namen, die „darf verwalten" (`manage`) bekommen haben. */
  roles: string[];
  /** Geräte-IDs, an die zuletzt ein Nachweis zugestellt wurde (delivered) —
   *  damit Erneuerung/Beitritt erkennt, wer noch keinen hat. */
  issuedDeviceIds: string[];
  /** ISO-Datum der letzten Ausgabe. */
  lastIssuedAt: string;
  /** Ablauf-Zeitpunkt (epoch ms) der zuletzt ausgestellten Nachweise — steuert
   *  die automatische Erneuerung (vor Ablauf erneut verteilen). */
  expiresAt: number;
}

const delegationKey = localKeyFamily("aregoland_space_delegation:", {
  stays: "unserved",
  why: "Der Verwalter-Rechte-Merker des Gründers liegt nur auf dem Gerät, auf dem er ihn gesetzt hat.",
});

// 3835cr: the core keeps the founder's choice (part `houseKeys`, card 10
// 10.54) and names the key itself; declared here for the door list.
void delegationKey;

/** Liest den Merker (oder `null`); während das Karten-Modul lädt: keiner (kein Nachweis geht raus). */
export function loadDelegationPolicy(spaceId: string): DelegationPolicy | null {
  const text = queryCardOr<string | null, null>(CoreCard.Cloud, { houseKeys: { q: 'policy', spaceId } }, null);
  return text === null ? null : JSON.parse(text);
}

/**
 * What a save builds on (6916): the choice with a write a full store refused.
 * {@link loadDelegationPolicy} judges without it; a save built on that one
 * would bring back a role whose removal still waits.
 */
export function delegationPolicyToSave(spaceId: string): DelegationPolicy | null {
  const text = queryCardOr<string | null, null>(CoreCard.Cloud, { houseKeys: { q: 'policyToSave', spaceId } }, null);
  return text === null ? null : JSON.parse(text);
}

/** 7102k: fired after the note of a house was saved or cleared (`detail` = the house's id). */
const POLICY_CHANGED_EVENT = 'aregoland-space-delegation-policy-changed';
const changed = (spaceId: string) => { window.dispatchEvent(new CustomEvent<string>(POLICY_CHANGED_EVENT, { detail: spaceId })); };

/**
 * Hears every change of the note. The authorisation the others accept is signed
 * from it (`role-delegation-upkeep.ts`); without this it was signed only at the
 * next change of the houses. Answers the way to stop.
 */
export function onDelegationPolicyChange(hear: (spaceId: string) => void): () => void {
  const on = (e: Event) => hear((e as CustomEvent<string>).detail);
  window.addEventListener(POLICY_CHANGED_EVENT, on);
  return () => { window.removeEventListener(POLICY_CHANGED_EVENT, on); };
}

/** Speichert den Merker. */
export function saveDelegationPolicy(spaceId: string, policy: DelegationPolicy): void {
  actCard(CoreCard.Cloud, { houseKeys: { op: 'savePolicy', spaceId, policy: JSON.stringify(policy) } });
  changed(spaceId);
}

/** Entfernt den Merker (Delegation komplett widerrufen). */
export function clearDelegationPolicy(spaceId: string): void {
  actCard(CoreCard.Cloud, { houseKeys: { op: 'clearPolicy', spaceId } });
  changed(spaceId);
}
